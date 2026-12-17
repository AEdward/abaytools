// After `tauri build` (with tauri.release.conf.json): renames the NSIS installer to a stable,
// space-free name and writes that app's update feed, so every app in one GitHub release has its
// own files. Usage: node scripts/updater-json.mjs <flavor|suite> <version> <download-base-url>
// `{slug}` in the base URL is replaced, e.g. https://downloads.abaytools.com/{slug}
// File names carry no version, so download links never change (the feed holds the version).
// Prints the paths to upload, one per line.
// Linux: `... <flavor> <version> <base> linux` renames the AppImage (+ .sig), .deb and .rpm and writes
// <slug>-linux.json; `merge <windows.json> <linux.json>` then combines both into one feed on stdout.
import { readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FLAVORS } from "./flavors.mjs";

/** Slug used in file names and the update address (downloads.abaytools.com/<slug>/latest.json). */
export function slugFor(flavor) {
  if (flavor === "suite") return "all-in-one";
  const f = FLAVORS[flavor];
  if (!f) throw new Error(`Unknown flavor "${flavor}"`);
  return f.slug;
}

/** Stable, version-free download names for one app (the website links to these). */
export function fileNames(slug) {
  return { exe: `abay-${slug}_x64-setup.exe`, appimage: `abay-${slug}_amd64.AppImage`, deb: `abay-${slug}_amd64.deb`, rpm: `abay-${slug}.x86_64.rpm` };
}

/** The Tauri updater's static JSON format for one installer (Windows NSIS or Linux AppImage). */
export function feed({ version, signature, url, date, platform = "windows-x86_64" }) {
  return { version, notes: "", pub_date: date, platforms: { [platform]: { signature, url } } };
}

/** One feed with every platform; versions must match (same release). */
export function mergeFeeds(...feeds) {
  const [first] = feeds;
  for (const f of feeds) if (f.version !== first.version) throw new Error(`version mismatch: ${f.version} vs ${first.version}`);
  return { ...first, platforms: Object.assign({}, ...feeds.map((f) => f.platforms)) };
}

function linux(slug, version, base) {
  const bundle = join(fileURLToPath(new URL("..", import.meta.url)), "src-tauri", "target", "release", "bundle");
  const find = (sub, suffix) => {
    const f = readdirSync(join(bundle, sub)).find((n) => n.includes(version) && n.endsWith(suffix));
    if (!f) throw new Error(`No ${version} ${suffix} in ${sub}`);
    return join(bundle, sub, f);
  };
  const out = [];
  const move = (from, name) => {
    const to = join(dirname(from), name);
    renameSync(from, to);
    out.push(to);
    return to;
  };
  const app = find("appimage", ".AppImage");
  const appName = fileNames(slug).appimage;
  move(app, appName);
  const sig = move(`${app}.sig`, `${appName}.sig`);
  move(find("deb", ".deb"), fileNames(slug).deb);
  move(find("rpm", ".rpm"), fileNames(slug).rpm);
  const url = `${base.replaceAll("{slug}", slug).replace(/\/$/, "")}/${appName}`;
  const json = join(bundle, `${slug}-linux.json`);
  const signature = readFileSync(sig, "utf8").trim();
  writeFileSync(json, JSON.stringify(feed({ version, signature, url, date: new Date().toISOString(), platform: "linux-x86_64" }), null, 2) + "\n");
  console.log([...out, json].join("\n"));
}

function main() {
  if (process.argv[2] === "merge") {
    const feeds = process.argv.slice(3).map((f) => JSON.parse(readFileSync(f, "utf8")));
    console.log(JSON.stringify(mergeFeeds(...feeds), null, 2));
    return;
  }
  const [flavor, rawVersion, base, platform] = process.argv.slice(2);
  if (!flavor || !rawVersion || !base) throw new Error("usage: updater-json.mjs <flavor> <version> <download-base-url>");
  const version = rawVersion.replace(/^([a-z-]+-)?v/, ""); // v1.0.4 or journal-v1.0.4
  if (!/^\d+\.\d+\.\d+([-.+][0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`Bad version "${rawVersion}"`);
  const slug = slugFor(flavor);
  if (platform === "linux") return linux(slug, version, base);
  const dir = join(fileURLToPath(new URL("..", import.meta.url)), "src-tauri", "target", "release", "bundle", "nsis");
  const exe = readdirSync(dir).find((f) => f.endsWith(`_${version}_x64-setup.exe`));
  if (!exe) throw new Error(`No ${version} installer in ${dir}`);
  const name = fileNames(slug).exe;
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
