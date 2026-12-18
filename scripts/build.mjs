import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import extract from "@electron-internal/extract-zip";
import { createPackage } from "@electron/asar";
import { Resvg } from "@resvg/resvg-js";
import pngToIco from "png-to-ico";
import { NtExecutable, NtExecutableResource } from "pe-library";
import { Data, Resource } from "resedit";

process.chdir(path.resolve(import.meta.dirname, ".."));
const meta = createRequire(import.meta.url)("../package.json");
const target = process.argv[2];
if (!["windows", "reader"].includes(target))
  throw Error("Use npm run setup:reader or npm run build:win.");
const cache = path.resolve(".cache");
const jreName = "OpenJDK21U-jre_x64_windows_hotspot_21.0.13.1_2.zip";
const electronName =
  "electron-v" + meta.devDependencies.electron + "-win32-x64.zip";
const jre = [
  "https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/" +
    jreName,
  "e15ee1e54a5a3b38027a09cedfa87bc3348d7dd3ce50866dd3d9671d7fffc6c1",
];
const electron = [
  "https://github.com/electron/electron/releases/download/v" +
    meta.devDependencies.electron +
    "/" +
    electronName,
  "995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3",
];
const maven = "https://repo.maven.apache.org/maven2/";
const jars = [
  [
    "com/healthmarketscience/jackcess/jackcess/4.0.7/jackcess-4.0.7.jar",
    "ca9df6790d20e188709801176ef9c4f1d336d505baed670487998f7efb3c6497",
  ],
  [
    "com/healthmarketscience/jackcess/jackcess-encrypt/4.0.3/jackcess-encrypt-4.0.3.jar",
    "d40a7871ac1dc6343cd2e433c3ee484eb59cdff728b7a1e22dcfc8b3f400a18a",
  ],
  [
    "org/apache/commons/commons-lang3/3.18.0/commons-lang3-3.18.0.jar",
    "4eeeae8d20c078abb64b015ec158add383ac581571cddc45c68f0c9ae0230720",
  ],
  [
    "commons-logging/commons-logging/1.3.5/commons-logging-1.3.5.jar",
    "6d7a744e4027649fbb50895df9497d109f98c766a637062fe8d2eabbb3140ba4",
  ],
  [
    "org/bouncycastle/bcprov-jdk18on/1.81/bcprov-jdk18on-1.81.jar",
    "249f396412b0c0ce67f25c8197da757b241b8be3ec4199386c00704a2457459b",
  ],
].map(([p, hash]) => [maven + p, hash]);

function run(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw Error(cmd + " failed. Check the prerequisites in README.md.");
}
function asset([url, expected]) {
  const name = path.basename(url),
    file = path.join(cache, name);
  if (!fs.existsSync(file)) {
    const tmp = file + ".part";
    run(process.platform === "win32" ? "curl.exe" : "curl", [
      "--disable",
      "--fail",
      "--location",
      "--show-error",
      "--silent",
      "--retry",
      "3",
      "--proto",
      "=https",
      "--proto-redir",
      "=https",
      "--output",
      tmp,
      url,
    ]);
    if (
      createHash("sha256").update(fs.readFileSync(tmp)).digest("hex") !==
      expected
    )
      throw Error("Download failed SHA-256 verification for " + name);
    fs.renameSync(tmp, file);
  }
  if (
    createHash("sha256").update(fs.readFileSync(file)).digest("hex") !==
    expected
  )
    throw Error(
      "Invalid cached dependency. Remove .cache/" + name + " and retry.",
    );
  return file;
}
function copy(src, dest) {
  if (!fs.lstatSync(src).isFile())
    throw Error("Expected a regular file at " + src);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}
function brand(folder) {
  const exe = NtExecutable.from(
    fs.readFileSync(path.join(folder, "electron.exe")),
    { ignoreCert: true },
  );
  const resources = NtExecutableResource.from(exe);
  const image = new Resvg(fs.readFileSync("app/ui/mark.svg"), {
    fitTo: { mode: "width", value: 256 },
  })
    .render()
    .asPng();
  return pngToIco(image).then((bytes) => {
    const icon = Data.IconFile.from(bytes);
    for (const g of Resource.IconGroupEntry.fromEntries(resources.entries))
      Resource.IconGroupEntry.replaceIconsForResource(
        resources.entries,
        g.id,
        g.lang,
        icon.icons.map((i) => i.data),
      );
    const name = meta.productName,
      version = meta.version;
    for (const vi of Resource.VersionInfo.fromEntries(resources.entries)) {
      for (const lang of vi.getAllLanguagesForStringValues()) {
        vi.setStringValues(lang, {
          FileDescription: meta.description,
          ProductName: name,
          CompanyName: name,
          InternalName: name,
          OriginalFilename: name + ".exe",
          ProductVersion: version,
          FileVersion: version,
        });
      }
      const [major, minor, patch] = version.split(".").map(Number);
      vi.setFileVersion(major, minor, patch, 0, 1033);
      vi.setProductVersion(major, minor, patch, 0, 1033);
      vi.outputToResourceEntries(resources.entries);
    }
    resources.outputResource(exe);
    fs.writeFileSync(
      path.join(folder, name + ".exe"),
      Buffer.from(exe.generate()),
    );
    fs.unlinkSync(path.join(folder, "electron.exe"));
  });
}
async function makeReader(dest, temp) {
  fs.mkdirSync(dest, { recursive: true });
  const libs = jars.map(asset).map((file) => {
    const jar = path.join(dest, "lib", path.basename(file));
    copy(file, jar);
    return jar;
  });
  run("java", ["scripts/Compile.java", libs.join(path.delimiter), dest]);
  if (target === "windows" || process.platform === "win32") {
    const unpack = path.join(temp, "java");
    fs.mkdirSync(unpack);
    await extract(asset(jre), { dir: unpack });
    const jreDir = path.join(dest, "jre");
    if (fs.existsSync(jreDir))
      throw Error(
        "Move the existing generated reader/jre directory aside before reinstalling the reader.",
      );
    fs.renameSync(path.join(unpack, "jdk-21.0.13.1+2-jre"), jreDir);
  }
  if (target === "windows") {
    for (const file of [
      "MoneyReader.java",
      "NOTICE.txt",
      "licenses/Apache-2.0.txt",
      "licenses/BouncyCastle.html",
    ])
      copy(path.join("reader", file), path.join(dest, file));
  }
}
async function windows(temp) {
  const output = path.resolve("dist", meta.productName);
  if (fs.existsSync(output))
    throw Error(
      "Move the previous dist/Home Finances folder aside before rebuilding.",
    );
  const folder = path.join(temp, "windows");
  fs.mkdirSync(folder);
  await extract(asset(electron), { dir: folder });
  const resources = path.join(folder, "resources");
  fs.rmSync(path.join(resources, "default_app.asar"), { force: true });
  const src = path.join(temp, "app");
  // Never package the working tree, user data or a previous build.
  for (const file of [
    "main.cjs",
    "money-reader.cjs",
    "migration.cjs",
    "storage.cjs",
    "preload.cjs",
    "ui/index.html",
    "ui/app.js",
    "ui/ledger.js",
    "ui/ofx.js",
    "ui/icons.js",
    "ui/style.css",
    "ui/mark.svg",
    "ui/inter.woff2",
    "ui/Inter-LICENSE.txt",
    "ui/Lucide-LICENSE.txt",
  ]) {
    copy(path.join("app", file), path.join(src, file));
  }
  const { name, productName, version, description, type } = meta;
  fs.writeFileSync(
    path.join(src, "package.json"),
    JSON.stringify({
      name,
      productName,
      version,
      description,
      type,
      main: "main.cjs",
    }),
  );
  await createPackage(src, path.join(resources, "app.asar"));
  await makeReader(path.join(resources, "reader"), temp);
  await brand(folder);
  copy("README.md", path.join(folder, "README.md"));
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.renameSync(folder, output);
  console.log("Built " + output);
}

fs.mkdirSync(cache, { recursive: true });
const temp = fs.mkdtempSync(path.join(cache, "stage-"));
try {
  if (target === "reader") await makeReader(path.resolve("reader"), temp);
  else await windows(temp);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
