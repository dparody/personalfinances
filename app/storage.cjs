const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { randomUUID, randomBytes } = crypto;
function requireTrue(x, msg) {
  if (!x) throw Error(msg);
}
function write(file, bytes) {
  const tmp = file + "." + randomUUID() + ".tmp";
  fs.writeFileSync(tmp, bytes, { mode: 0o600, flush: true, flag: "wx" });
  fs.renameSync(tmp, file);
}
function key(password, salt) {
  requireTrue(
    typeof password === "string" && password.length >= 10,
    "Use a backup password of at least 10 characters.",
  );
  return crypto.scryptSync(password, salt, 32, {
    N: 65536,
    r: 8,
    p: 1,
    maxmem: 128 * 1024 * 1024,
  });
}
function pack(db, password) {
  const salt = randomBytes(16),
    iv = randomBytes(12),
    cipher = crypto.createCipheriv("aes-256-gcm", key(password, salt), iv);
  const data = Buffer.concat([
    cipher.update(JSON.stringify(db)),
    cipher.final(),
  ]);
  return Buffer.concat([
    Buffer.from("HBR1"),
    salt,
    iv,
    cipher.getAuthTag(),
    data,
  ]);
}
function unpack(b, password) {
  requireTrue(
    b.subarray(0, 4).toString() === "HBR1",
    "Invalid Home Finances backup.",
  );
  const cipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key(password, b.subarray(4, 20)),
    b.subarray(20, 32),
  );
  cipher.setAuthTag(b.subarray(32, 48));
  try {
    return JSON.parse(
      Buffer.concat([cipher.update(b.subarray(48)), cipher.final()]).toString(),
    );
  } catch {
    throw Error("Incorrect password or damaged backup.");
  }
}
function store(dir, codec, check) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = (id) => {
    requireTrue(/^[0-9a-f-]{36}$/.test(id), "Unknown instance.");
    return path.join(dir, id + ".ledger");
  };
  const read = (id) => {
    const obj = JSON.parse(codec.decryptString(fs.readFileSync(file(id))));
    requireTrue(obj.id === id, "Instance mismatch.");
    return obj;
  };
  function save(obj) {
    check(obj.db);
    const p = file(obj.id);
    const data = codec.encryptString(JSON.stringify(obj));
    if (fs.existsSync(p)) write(p + ".previous", fs.readFileSync(p));
    write(p, data);
  }
  function list() {
    return fs
      .readdirSync(dir)
      .filter((s) => s.endsWith(".ledger") && s !== "test.ledger")
      .map((s) => {
        const id = s.slice(0, -7);
        try {
          const { name, db } = read(id);
          return {
            id,
            name,
            money: !!db.money,
            modified: fs.statSync(file(id)).mtimeMs,
          };
        } catch {
          return { id, name: "Unreadable instance", error: true };
        }
      });
  }
  function create(name, db) {
    const id = randomUUID();
    name = name.trim();
    requireTrue(
      name &&
        name.length <= 48 &&
        !list().some((x) => x.name.toLowerCase() === name.toLowerCase()),
      "Choose a unique instance name (1–48 characters).",
    );
    requireTrue(!fs.existsSync(file(id)), "Instance already exists.");
    save({ id, name, db, rev: 1 });
    return id;
  }
  function open(id) {
    const obj = read(id);
    check(obj.db);
    return { id, name: obj.name, db: obj.db, rev: obj.rev, list: list() };
  }
  function commit(id, rev, db) {
    const obj = read(id);
    requireTrue(
      obj.rev === rev,
      "This ledger changed. Reopen it before editing.",
    );
    save({ id, name: obj.name, rev: rev + 1, db });
    return rev + 1;
  }
  const backupDir = path.join(dir, "Backups");
  const zlib = require("node:zlib");
  function snapshots() {
    return fs.existsSync(backupDir)
      ? fs
          .readdirSync(backupDir)
          .filter((n) =>
            /^(?:Harbour|MyMoney|HomeFinances)-[0-9TZ.-]+-[0-9a-f]{8}\.hbrsnap$/.test(
              n,
            ),
          )
          .sort((a, b) =>
            a
              .slice(a.indexOf("-") + 1)
              .localeCompare(b.slice(b.indexOf("-") + 1)),
          )
          .reverse()
      : [];
  }
  function readSnapshot(name) {
    requireTrue(snapshots().includes(name), "Backup unavailable.");
    const compressed = codec.decryptString(
      fs.readFileSync(path.join(backupDir, name)),
    );
    const data = JSON.parse(
      zlib.gunzipSync(Buffer.from(compressed, "base64")).toString(),
    );
    requireTrue(
      data.version === 1 && Array.isArray(data.items),
      "Invalid backup.",
    );
    return data.items;
  }
  function snapshot() {
    const items = list().map(({ id }) => {
      const { name, db, rev } = read(id);
      return { id, name, db, rev };
    });
    requireTrue(
      items.length > 0 && fs.existsSync(path.join(dir, "harbour.key")),
      "Data folder unavailable.",
    );
    for (const x of items) check(x.db);
    const time = new Date().toISOString().replaceAll(":", "-");
    const name =
      "HomeFinances-" + time + "-" + randomUUID().slice(0, 8) + ".hbrsnap";
    const payload = zlib
      .gzipSync(JSON.stringify({ version: 1, items }))
      .toString("base64");
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const target = path.join(backupDir, name);
    write(target, codec.encryptString(payload));
    requireTrue(
      codec.decryptString(fs.readFileSync(target)) === payload,
      "Backup verification failed.",
    );
    return name;
  }
  // Navigation is private and independent of ledger revisions and portable backups.
  const stateFile = path.join(dir, "workspace.state");
  function resume() {
    let saved = {};
    if (fs.existsSync(stateFile)) {
      try {
        saved =
          JSON.parse(codec.decryptString(fs.readFileSync(stateFile))) || {};
      } catch {
        /* A lost preference must never make the ledger inaccessible. */
      }
    }
    const instances = list().sort((a, b) => b.modified - a.modified);
    const active =
      instances.find((x) => !x.error && x.id === saved.active) ||
      instances.find((x) => !x.error);
    requireTrue(
      !instances.length || active,
      "No instance could be opened. Check your data folder and encryption key.",
    );
    return {
      active: active?.id || null,
      views: saved.views && typeof saved.views === "object" ? saved.views : {},
      window: saved.window,
    };
  }
  function remember(state) {
    requireTrue(
      state.active && fs.existsSync(file(state.active)),
      "Instance unavailable.",
    );
    write(stateFile, codec.encryptString(JSON.stringify(state)));
  }
  return {
    resume,
    remember,
    list,
    open,
    commit,
    create,
    snapshot,
    snapshots,
    readSnapshot,
    has: (id) => fs.existsSync(file(id)),
  };
}
async function localCodec(dir, system) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(dir, "harbour.key");
  if (!fs.existsSync(keyPath)) {
    requireTrue(
      !fs.readdirSync(dir).some((x) => x.endsWith(".ledger")),
      "The ledger key is missing. Recover the original key or restore an encrypted backup in a fresh Windows profile.",
    );
    const wrapped = await system.encryptStringAsync(
      crypto.randomBytes(32).toString("hex"),
    );
    write(keyPath, wrapped);
  }
  const secret = Buffer.from(
    (await system.decryptStringAsync(fs.readFileSync(keyPath))).result,
    "hex",
  );
  requireTrue(secret.length === 32, "Unable to read the ledger key.");
  return {
    encryptString(str) {
      const iv = randomBytes(12),
        cipher = crypto.createCipheriv("aes-256-gcm", secret, iv);
      const data = Buffer.concat([cipher.update(str), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]);
    },
    decryptString(bytes) {
      const cipher = crypto.createDecipheriv(
        "aes-256-gcm",
        secret,
        bytes.subarray(0, 12),
      );
      cipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([
        cipher.update(bytes.subarray(28)),
        cipher.final(),
      ]).toString();
    },
  };
}
module.exports = { store, pack, unpack, write, localCodec };
