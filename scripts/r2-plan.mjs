// Plans an upload of one published release to Cloudflare R2 and keeps the bucket under its
// free 10 GB: only the files the website and the apps need are kept, one version at a time.
//
//   node scripts/r2-plan.mjs <release-files-dir> <existing.json>   -> plan JSON on stdout
// existing.json: [{ "key": "all-in-one/abay-all-in-one_x64-setup.exe", "size": 123 }, ...]
// (from `aws s3api list-objects-v2`). Exit code 1 when the new version would not fit.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Stay under R2's free 10 GB with room to spare. */
export const LIMIT_BYTES = 9 * 1024 ** 3;

/**
 * Release asset name -> bucket key, or null for files the bucket does not need
 * (.sig files: signatures live inside latest.json; *-linux.json: merged into latest.json).
 */
export function keyFor(name) {
  const feed = name.match(/^(.+)-latest\.json$/);
  if (feed) return `${feed[1]}/latest.json`;
  const pkg = name.match(/^abay-(.+?)(_x64-setup\.exe|_amd64\.AppImage|_amd64\.deb|\.x86_64\.rpm)$/);
  return pkg ? `${pkg[1]}/${name}` : null;
}

/** Engine copies (scripts/mirror-engines.mjs): never deleted by a release, but they use space. */
export const KEEP_PREFIX = "engines/";

/**
 * existing: [{key,size}] in the bucket; incoming: [{name,size,path}] from the release.
 * Returns uploads (packages first, feeds last, so an app never sees a feed before its file),
 * deletes (old leftovers) and the size after; `fits` is false over the limit.
 */
export function plan(existing, incoming, limit = LIMIT_BYTES) {
  const uploads = incoming
    .map((f) => ({ ...f, key: keyFor(f.name) }))
    .filter((f) => f.key)
    .sort((a, b) => Number(a.key.endsWith("latest.json")) - Number(b.key.endsWith("latest.json")) || a.key.localeCompare(b.key));
  const keep = new Set(uploads.map((u) => u.key));
  // Only the apps in this release are touched: a journal-only release must not delete the others.
  const folders = new Set(uploads.map((u) => u.key.split("/")[0]));
  const deletes = existing.filter((o) => folders.has(o.key.split("/")[0]) && !keep.has(o.key) && !o.key.startsWith(KEEP_PREFIX)).map((o) => o.key);
  const engines = existing.filter((o) => o.key.startsWith(KEEP_PREFIX)).reduce((n, o) => n + o.size, 0);
  // Other apps' files stay in the bucket and still count.
  const gone = new Set(deletes);
  const others = existing.filter((o) => !o.key.startsWith(KEEP_PREFIX) && !keep.has(o.key) && !gone.has(o.key)).reduce((n, o) => n + o.size, 0);
  const totalAfter = engines + others + uploads.reduce((n, u) => n + u.size, 0);
  // While uploading, replaced files still count until overwritten: the peak is the larger of the two.
  const peak = Math.max(totalAfter, engines + others + existing.filter((o) => keep.has(o.key)).reduce((n, o) => n + o.size, 0));
  return { uploads, deletes, totalAfter, peak, fits: totalAfter <= limit && peak <= limit };
}

function main() {
  const [dir, existingFile] = process.argv.slice(2);
  if (!dir || !existingFile) throw new Error("usage: r2-plan.mjs <release-files-dir> <existing.json>");
  const raw = readFileSync(existingFile, "utf8").trim();
  const existing = (raw ? JSON.parse(raw) : []).map((o) => ({ key: o.Key ?? o.key, size: Number(o.Size ?? o.size) }));
  const incoming = readdirSync(dir).map((name) => ({ name, path: join(dir, name), size: statSync(join(dir, name)).size }));
  const p = plan(existing, incoming);
  console.log(JSON.stringify(p, null, 2));
  if (!p.fits) {
    console.error(`This release needs ${(p.totalAfter / 1024 ** 3).toFixed(2)} GB; the limit is ${(LIMIT_BYTES / 1024 ** 3).toFixed(0)} GB. Nothing was uploaded.`);
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
