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
  if (platform === "linux" && arch === "x64") return "x86_64-unknown-linux-gnu";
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
async function download(url, dest, tries = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
      return;
    } catch (e) {
      if (attempt >= tries) throw new Error(`download failed after ${tries} attempts: ${e.message}`);
      console.log(`  retrying (${e.message})...`);
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
}

/**
 * Our copy of every pinned download (scripts/mirror-engines.mjs keeps it filled), tried first:
 * upstream autobuilds get deleted over time. ABAY_ENGINE_MIRROR="" turns it off.
 */
const MIRROR = process.env.ABAY_ENGINE_MIRROR ?? "https://downloads.abaytools.com/engines";

/** Mirror address of a pinned file: its SHA-256 plus the original file name. Pure. */
export function mirrorUrl(url, sha, base = MIRROR) {
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "file");
  return `${base.replace(/\/$/, "")}/${sha}-${name}`;
}

/** Downloads `url` (our mirror first) to `dest` and checks its SHA-256. */
async function fetchVerified(url, dest, sha, id) {
  if (MIRROR) {
    try {
      await download(mirrorUrl(url, sha), dest, 1);
      if ((await sha256(dest)) === sha) {
        console.log(`${id}: from the mirror`);
        return;
      }
    } catch {
      // Not mirrored yet: fall back to the original address.
    }
  }
  console.log(`${id}: downloading ${url}`);
  await download(url, dest);
  const got = await sha256(dest);
  if (got !== sha) throw new Error(`SHA-256 mismatch for ${id}: expected ${sha}, got ${got}`);
}

/**
 * 7-Zip (Windows only), for archives tar cannot open (e.g. the NSIS installer Tesseract ships in;
 * the installer itself is never run, only unpacked). Cached in binaries/.tools.
 */
async function sevenZip() {
  const dir = join(outDir, ".tools");
  const exe7z = join(dir, "7z", "7z.exe");
  if (existsSync(exe7z)) return exe7z;
  mkdirSync(dir, { recursive: true });
  const t = manifest.tools;
  const zr = join(dir, "7zr.exe");
  const full = join(dir, "7z-setup.exe");
  await fetchVerified(t["7zr"].url, zr, t["7zr"].sha256, "7zr");
  await fetchVerified(t["7z"].url, full, t["7z"].sha256, "7z");
  // The full 7-Zip installer is a 7z archive; the small 7zr unpacks it (no install).
  execFileSync(zr, ["x", "-y", `-o${join(dir, "7z")}`, full], { stdio: "ignore" });
  return exe7z;
}

const archives = manifest.archives.filter((a) => a.triple === triple);
if (archives.length === 0) {
  console.error(`No pinned binaries for ${triple} yet. See scripts/binaries.json.`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

for (const a of archives) {
  if (a.kind === "build") {
    // Compiled from pinned source by its own script (e.g. scripts/build-whisper-linux.sh).
    console.log(`${a.id}: built by a separate script, skipped here`);
    continue;
  }
  const stamp = join(outDir, `.${a.id}.sha256`);
  if (a.kind === "file") {
    // A single data file (e.g. OCR language data) placed at `dest`.
    const dest = join(outDir, a.dest);
    if (!force && existsSync(dest) && existsSync(stamp) && readFileSync(stamp, "utf8").trim() === a.sha256) {
      console.log(`${a.id}: up to date`);
      continue;
    }
    mkdirSync(dirname(dest), { recursive: true });
    await fetchVerified(a.url, dest + ".part", a.sha256, a.id);
    rmSync(dest, { force: true });
    copyFileSync(dest + ".part", dest);
    rmSync(dest + ".part");
    writeFileSync(stamp, a.sha256 + "\n");
    console.log(`  -> ${dest}`);
    continue;
  }
  // Either single sidecar files (`files`, named <name>-<triple>) or a whole folder (`dir` + `from`)
  // for engines that need their DLLs/dylibs next to them.
  const targets = a.dir ? [join(outDir, a.dir)] : Object.keys(a.files).map((name) => join(outDir, `${name}-${triple}${exe}`));
  if (!force && targets.every(existsSync) && existsSync(stamp) && readFileSync(stamp, "utf8").trim() === a.sha256) {
    console.log(`${a.id}: up to date`);
    continue;
  }
  const work = mkdtempSync(join(tmpdir(), "abay-bin-"));
  try {
    const archive = join(work, "archive" + (a.url.endsWith(".zip") ? ".zip" : a.url.endsWith(".tgz") ? ".tgz" : a.url.endsWith(".exe") ? ".exe" : ".tar.xz"));
    await fetchVerified(a.url, archive, a.sha256, a.id);
    const unpacked = join(work, "x");
    mkdirSync(unpacked);
    // bsdtar (Windows 10+, macOS) reads both zip and tar.xz. Arguments as an array, no shell.
    if (a.extract === "7z") {
      execFileSync(await sevenZip(), ["x", "-y", `-o${unpacked}`, archive], { stdio: "ignore" });
    } else if (archive.endsWith(".zip") && process.platform === "linux") {
      // GNU tar cannot read zips.
      execFileSync("unzip", ["-q", archive, "-d", unpacked], { stdio: "inherit" });
    } else {
      execFileSync(tarPath(), ["-xf", archive, "-C", unpacked], { stdio: "inherit" });
    }
    if (a.dir) {
      const src = findFile(unpacked, a.from);
      if (!src || !statSync(src).isDirectory()) throw new Error(`${a.from}/ not found in ${a.id}`);
      const dest = join(outDir, a.dir);
      rmSync(dest, { recursive: true, force: true });
      mkdirSync(dest, { recursive: true });
      // `include`: optional filename patterns to keep (e.g. the program and its DLLs, not training tools).
      const keep = (name) => !a.include || a.include.some((re) => new RegExp(re, "i").test(name));
      for (const name of readdirSync(src)) {
        const p = join(src, name);
        if (statSync(p).isFile() && keep(name)) copyFileSync(p, join(dest, name));
      }
      // `extra`: individual files from elsewhere in the archive, source -> destination inside the folder.
      for (const [from, to] of Object.entries(a.extra ?? {})) {
        const p = join(src, from);
        if (!existsSync(p)) throw new Error(`${from} not found in ${a.id}`);
        mkdirSync(dirname(join(dest, to)), { recursive: true });
        copyFileSync(p, join(dest, to));
        if (!exe) chmodSync(join(dest, to), 0o755);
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
