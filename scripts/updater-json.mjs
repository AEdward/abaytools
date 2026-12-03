// After `tauri build` (with tauri.release.conf.json): renames the NSIS installer to a stable,
// space-free name and writes that app's update feed, so every app in one GitHub release has its
// own files. Usage: node scripts/updater-json.mjs <flavor|suite> <version> <download-base-url>
// `{slug}` in the base URL is replaced, e.g. https://abaytools.com/downloads/{slug}
// Prints the paths to upload, one per line.
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FLAVORS } from "./flavors.mjs";

/** Slug used in file names and the update address (abaytools.com/downloads/<slug>/latest.json). */
export function slugFor(flavor) {
  if (flavor === "suite") return "all-in-one";
  const f = FLAVORS[flavor];
  if (!f) throw new Error(`Unknown flavor "${flavor}"`);
  return f.slug;
}

/** The Tauri updater's static JSON format for one Windows installer. */
export function feed({ version, signature, url, date }) {
  return { version, notes: "", pub_date: date, platforms: { "windows-x86_64": { signature, url } } };
}

function main() {
  const [flavor, rawVersion, base] = process.argv.slice(2);
  if (!flavor || !rawVersion || !base) throw new Error("usage: updater-json.mjs <flavor> <version> <download-base-url>");
  const version = rawVersion.replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+([-.+][0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`Bad version "${rawVersion}"`);
  const slug = slugFor(flavor);
  const dir = join(fileURLToPath(new URL("..", import.meta.url)), "src-tauri", "target", "release", "bundle", "nsis");
  const exe = readdirSync(dir).find((f) => f.endsWith(`_${version}_x64-setup.exe`));
  if (!exe) throw new Error(`No ${version} installer in ${dir}`);
  const name = `abay-${slug}_${version}_x64-setup.exe`;
  renameSync(join(dir, exe), join(dir, name));
  renameSync(join(dir, `${exe}.sig`), join(dir, `${name}.sig`));
  const signature = readFileSync(join(dir, `${name}.sig`), "utf8").trim();
  const json = join(dir, `${slug}-latest.json`);
  const url = `${base.replaceAll("{slug}", slug).replace(/\/$/, "")}/${name}`;
  writeFileSync(json, JSON.stringify(feed({ version, signature, url, date: new Date().toISOString() }), null, 2) + "\n");
  console.log([join(dir, name), json].join("\n"));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
