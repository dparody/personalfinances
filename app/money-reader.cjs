const path = require("node:path"),
  fs = require("node:fs"),
  zlib = require("node:zlib"),
  { spawn } = require("node:child_process");
const limit = 128 * 1024 * 1024;
const readerDir = path.join(path.dirname(__dirname), "reader");
const exe =
  process.platform === "win32"
    ? path.join(readerDir, "jre", "bin", "java.exe")
    : "/usr/bin/java";
const libs = [
  "jackcess-4.0.7.jar",
  "jackcess-encrypt-4.0.3.jar",
  "commons-lang3-3.18.0.jar",
  "commons-logging-1.3.5.jar",
  "bcprov-jdk18on-1.81.jar",
];
const available = () =>
  [
    exe,
    path.join(readerDir, "MoneyReader.class"),
    ...libs.map((n) => path.join(readerDir, "lib", n)),
  ].every((p) => fs.existsSync(p));
function failure(code, signal, details, timeout, tooBig) {
  // Classify errors in memory. Java diagnostics can contain private database data.
  let reason;
  if (timeout)
    reason =
      "TIMEOUT · The local reader exceeded three minutes. Close other applications and try again.";
  else if (tooBig)
    reason = "SIZE · The converted data exceeds the supported limit.";
  else if (
    /outofmemory|could not reserve enough|insufficient memory|out of memory/i.test(
      details,
    )
  )
    reason = "MEMORY · Close other applications and check available memory.";
  else if (
    /NoClassDefFoundError|classnotfound|could not find or load|UnsupportedClassVersion|NoSuchMethodError/i.test(
      details,
    )
  )
    reason =
      "FILES · Reader files are missing or incompatible. Extract the complete ZIP to a short local path.";
  else if (
    /PasswordRequired|InvalidPassword|incorrect password|password required|password-protected/i.test(
      details,
    )
  )
    reason =
      "PASSWORD · The reader reports a Money password requirement. Import a compatible unprotected copy.";
  else if (/EOFException|broken pipe|pipe has been ended/i.test(details))
    reason =
      "STREAM · The local reader received incomplete data. Check the file and retry.";
  else if (/accessdenied|permission denied|access is denied/i.test(details))
    reason =
      "ACCESS · The system blocked a required reader file. Check permissions on the extracted folder.";
  else if (
    /SecurityException|cannot authenticate|NoSuchProvider|NoSuchAlgorithm/i.test(
      details,
    )
  )
    reason =
      "PROVIDER · A Java security library could not initialise. Extract the complete original ZIP.";
  else if (/Incomplete table/i.test(details))
    reason = "TABLE · A database table was incomplete. Try another backup.";
  else if (/unsupported|Invalid database|not a valid database/i.test(details))
    reason = "FORMAT · This Money database layout could not be read.";
  else if ([0xc0000135, 0xc000007b, 0xc0000142].includes(code >>> 0))
    reason =
      "RUNTIME · The Windows reader runtime could not start. Extract all files including resources/reader.";
  else {
    const tag = details.match(
      /(?:^|[. ])([A-Za-z]{1,48}(?:Exception|Error))(?=:|\s|$)/m,
    )?.[1];
    reason =
      "READER · " +
      (tag || signal || "Process exit") +
      " (" +
      String(code) +
      "). Check that the complete ZIP is extracted to a local folder.";
  }
  return Error("Money import failed · " + reason + " No records were saved.");
}
function cabinet(b) {
  const need = (ok) => {
    if (!ok)
      throw Error(
        "Incomplete or incompatible Money backup. Choose a single-volume Microsoft Money .mbf file.",
      );
  };
  const u32 = (i) => {
    need(i >= 0 && i + 4 <= b.length);
    return b.readUInt32LE(i);
  };
  const u16 = (i) => {
    need(i >= 0 && i + 2 <= b.length);
    return b.readUInt16LE(i);
  };
  need(
    b.length >= 72 &&
      b.length <= limit &&
      b.toString("ascii", 0, 4) === "MSCF" &&
      u32(8) === b.length &&
      u16(26) === 1 &&
      u16(28) === 1 &&
      u16(30) === 0,
  );
  const file = u32(16),
    size = u32(file),
    blocks = u16(40),
    method = u16(42);
  need(
    size <= limit &&
      size > 0 &&
      u32(file + 4) === 0 &&
      u16(file + 8) === 0 &&
      blocks > 0 &&
      [0, 1].includes(method),
  );
  const db = Buffer.alloc(size);
  let p = u32(36),
    written = 0;
  for (let i = 0; i < blocks; i++) {
    const checksum = u32(p),
      n = u16(p + 4),
      plain = u16(p + 6),
      end = p + 8 + n;
    need(
      end <= b.length && plain <= 32768 && plain > 0 && written + plain <= size,
    );
    if (checksum) {
      let acc = 0,
        k = p + 4,
        tail = 0;
      for (; k + 4 <= end; k += 4) acc ^= u32(k);
      for (; k < end; k++) tail = (tail << 8) | b[k];
      need((acc ^ tail) >>> 0 === checksum);
    }
    let bytes = b.subarray(p + 8, end);
    if (method === 1) {
      need(bytes[0] === 67 && bytes[1] === 75);
      bytes = zlib.inflateRawSync(bytes.subarray(2), {
        maxOutputLength: 32768,
        dictionary: db.subarray(Math.max(0, written - 32768), written),
      });
    }
    need(bytes.length === plain);
    bytes.copy(db, written);
    written += plain;
    p = end;
  }
  need(written === size && db.toString("ascii", 4, 19) === "MSISAM Database");
  return db;
}
async function read(source) {
  const db = cabinet(source);
  if (!available())
    throw Error(
      "Money reader missing. Extract the complete Home Finances ZIP, including resources/reader.",
    );
  const data = await new Promise((resolve, reject) => {
    const child = spawn(
      exe,
      [
        "-Duser.timezone=UTC",
        "-Duser.language=en",
        "-Duser.country=GB",
        "-Dfile.encoding=UTF-8",
        "-XX:-CreateCoredumpOnCrash",
        "-XX:-UsePerfData",
        "-Xmx640m",
        "-cp",
        [".", ...libs.map((n) => "lib/" + n)].join(path.delimiter),
        "MoneyReader",
        String(db.length),
      ],
      {
        cwd: readerDir,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    let size = 0,
      details = "",
      timeout = false;
    const parts = [];
    const deadline = setTimeout(() => {
      timeout = true;
      child.kill();
    }, 180000);
    child.stderr.on("data", (b) => {
      details = (details + b.toString("utf8")).slice(-16384);
    });
    child.on("error", (err) => {
      clearTimeout(deadline);
      reject(
        Error(
          "Money reader could not start (" +
            (err.code || "LAUNCH") +
            "). Extract the full application locally, including the reader folder. No records were saved.",
        ),
      );
    });
    child.stdin.on("error", () => {});
    child.stdout.on("data", (b) => {
      size += b.length;
      if (size > limit) child.kill();
      else parts.push(b);
    });
    child.on("close", (code, signal) => {
      clearTimeout(deadline);
      if (code === 0 && !timeout && size > 0 && size <= limit)
        resolve(Buffer.concat(parts));
      else reject(failure(code, signal, details, timeout, size > limit));
    });
    child.stdin.end(db);
  });
  let tables, schema;
  try {
    [tables, schema] = JSON.parse(
      zlib.gunzipSync(data, { maxOutputLength: 256 * 1024 * 1024 }),
    );
  } catch {
    throw Error(
      "Money import failed · OUTPUT · The reader returned incomplete data. No records were saved.",
    );
  }
  return { tables, schema, archive: data.toString("base64") };
}
module.exports = { available, read, cabinet };
