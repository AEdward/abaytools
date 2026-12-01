#!/usr/bin/env node
// Downloads pinned engine binaries into src-tauri/binaries as <name>-<target-triple>[.exe]
// (the names Tauri expects for sidecars). Every archive is verified against its SHA-256.
//
//   node scripts/fetch-binaries.mjs            # binaries for this machine
//   node scripts/fetch-binaries.mjs --triple x86_64-pc-windows-msvc
//   node scripts/fetch-binaries.mjs --force    # re-download even if present
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, copyFileSync, readdirSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "src-tauri", "binaries");
const manifest = JSON.parse(readFileSync(join(root, "scripts", "binaries.json"), "utf8"));

function hostTriple() {
  const { platform, arch } = process;
  if (platform === "win32" && arch === "x64") return "x86_64-pc-windows-msvc";
  if (platform === "darwin") return arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
  throw new Error(`Unsupported host ${platform}/${arch}`);
}

const args = process.argv.slice(2);
const triple = args.includes("--triple") ? args[args.indexOf("--triple") + 1] : hostTriple();
const force = args.includes("--force");
const exe = triple.includes("windows") ? ".exe" : "";

async function sha256(file) {
  const h = createHash("sha256");
  await pipeline((await import("node:fs")).createReadStream(file), h);
  return h.digest("hex");
}

/** Finds `rel` (e.g. "bin/ffmpeg.exe") anywhere below `dir`; archives wrap files in a versioned folder. */
function findFile(dir, rel) {
  const direct = join(dir, rel);
  if (existsSync(direct)) return direct;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      const hit = findFile(p, rel);
      if (hit) return hit;
    }
  }
  return null;
}

// On Windows, use the built-in bsdtar: a GNU tar earlier on PATH (Git Bash) cannot read zips or C: paths.
function tarPath() {
  return process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
}

/** Download with 3 attempts: GitHub release downloads drop now and then. */
async function download(url, dest) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
      return;
    } catch (e) {
      if (attempt >= 3) throw new Error(`download failed after 3 attempts: ${e.message}`);
      console.log(`  retrying (${e.message})...`);
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
}

const archives = manifest.archives.filter((a) => a.triple === triple);
if (archives.length === 0) {
  console.error(`No pinned binaries for ${triple} yet. See scripts/binaries.json.`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

for (const a of archives) {
  const stamp = join(outDir, `.${a.id}.sha256`);
  // Either single sidecar files (`files`, named <name>-<triple>) or a whole folder (`dir` + `from`)
  // for engines that need their DLLs/dylibs next to them.
  const targets = a.dir ? [join(outDir, a.dir)] : Object.keys(a.files).map((name) => join(outDir, `${name}-${triple}${exe}`));
  if (!force && targets.every(existsSync) && existsSync(stamp) && readFileSync(stamp, "utf8").trim() === a.sha256) {
    console.log(`${a.id}: up to date`);
    continue;
  }
  const work = mkdtempSync(join(tmpdir(), "abay-bin-"));
  try {
    const archive = join(work, "archive" + (a.url.endsWith(".zip") ? ".zip" : a.url.endsWith(".tgz") ? ".tgz" : ".tar.xz"));
    console.log(`${a.id}: downloading ${a.url}`);
    await download(a.url, archive);
    const got = await sha256(archive);
    if (got !== a.sha256) throw new Error(`SHA-256 mismatch for ${a.id}: expected ${a.sha256}, got ${got}`);
    const unpacked = join(work, "x");
    mkdirSync(unpacked);
    // bsdtar (Windows 10+, macOS) reads both zip and tar.xz. Arguments as an array, no shell.
    execFileSync(tarPath(), ["-xf", archive, "-C", unpacked], { stdio: "inherit" });
    if (a.dir) {
      const src = findFile(unpacked, a.from);
      if (!src || !statSync(src).isDirectory()) throw new Error(`${a.from}/ not found in ${a.id}`);
      const dest = join(outDir, a.dir);
      rmSync(dest, { recursive: true, force: true });
      mkdirSync(dest, { recursive: true });
      for (const name of readdirSync(src)) {
        const p = join(src, name);
        if (statSync(p).isFile()) copyFileSync(p, join(dest, name));
      }
      console.log(`  -> ${dest}${sep}`);
    }
    for (const [name, rel] of Object.entries(a.files ?? {})) {
      const src = findFile(unpacked, rel);
      if (!src) throw new Error(`${rel} not found in ${a.id}`);
      const dest = join(outDir, `${name}-${triple}${exe}`);
      copyFileSync(src, dest);
      if (!exe) chmodSync(dest, 0o755);
      console.log(`  -> ${dest}`);
    }
    writeFileSync(stamp, a.sha256 + "\n");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
