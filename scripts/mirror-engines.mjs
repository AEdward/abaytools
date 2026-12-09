// Copies every pinned engine download (scripts/binaries.json) that our mirror does not have yet
// into ./mirror/<sha256>-<name>, checked against its SHA-256. The mirror-engines workflow then
// uploads that folder to R2 (downloads.abaytools.com/engines). Run: node scripts/mirror-engines.mjs
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIRROR = process.env.ABAY_ENGINE_MIRROR || "https://downloads.abaytools.com/engines";

/** Every pinned file: archives, single files, the whisper source and the 7-Zip tools. Pure. */
export function pinned(manifest) {
  const list = manifest.archives.map((a) => ({ id: a.id, url: a.url, sha256: a.sha256 }));
  for (const [id, t] of Object.entries(manifest.tools ?? {})) list.push({ id, url: t.url, sha256: t.sha256 });
  return list;
}

/** `<sha256>-<original file name>`: unique per content, readable. Pure. */
export function mirrorName(url, sha) {
  return `${sha}-${decodeURIComponent(new URL(url).pathname.split("/").pop() || "file")}`;
}

async function sha256(file) {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), h);
  return h.digest("hex");
}

async function main() {
  const manifest = JSON.parse(readFileSync(join(root, "scripts", "binaries.json"), "utf8"));
  const out = join(root, "mirror");
  mkdirSync(out, { recursive: true });
  let added = 0;
  for (const f of pinned(manifest)) {
    const name = mirrorName(f.url, f.sha256);
    const head = await fetch(`${MIRROR}/${name}`, { method: "HEAD" }).catch(() => null);
    if (head?.ok) {
      console.log(`${f.id}: already mirrored`);
      continue;
    }
    console.log(`${f.id}: downloading ${f.url}`);
    const res = await fetch(f.url);
    if (!res.ok || !res.body) throw new Error(`${f.id}: HTTP ${res.status} (upstream file gone? restore it from a backup)`);
    const dest = join(out, name);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
    const got = await sha256(dest);
    if (got !== f.sha256) {
      rmSync(dest);
      throw new Error(`${f.id}: SHA-256 mismatch (expected ${f.sha256}, got ${got})`);
    }
    added++;
  }
  console.log(`${added} new file(s) in mirror/`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
