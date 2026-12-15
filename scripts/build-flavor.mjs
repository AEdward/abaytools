// Builds one standalone app: `npm run build:flavor -- <flavor> [extra tauri build args]`.
// Writes src-tauri/tauri.<flavor>.conf.json and runs `tauri build --config` with ABAY_FLAVOR set,
// which the frontend (vite.config.ts) and the backend (src-tauri/src/flavor.rs) both read.
// `--config-only` writes the file without building.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { FLAVORS, flavorConfig } from "./flavors.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [flavor, ...rest] = process.argv.slice(2);
const configOnly = rest.includes("--config-only");
const extra = rest.filter((a) => a !== "--config-only");

const base = JSON.parse(readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"));
let config;
try {
  config = flavorConfig(flavor, base, { helpers: !configOnly });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
for (const src of configOnly ? [] : Object.keys(FLAVORS[flavor].helpers ?? {})) {
  if (!existsSync(join(root, "src-tauri", src))) {
    console.error(`Missing src-tauri/${src}. Build it first (see docs/RELEASING.md).`);
    process.exit(1);
  }
}
const file = `tauri.${flavor}.conf.json`;
writeFileSync(join(root, "src-tauri", file), JSON.stringify(config, null, 2) + "\n");
console.log(`Wrote src-tauri/${file} (${config.productName})`);
if (configOnly) process.exit(0);

// Arguments as an array, no shell string; npx resolves the local tauri CLI.
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const r = spawnSync(npx, ["tauri", "build", "--config", join("src-tauri", file), ...extra], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, ABAY_FLAVOR: flavor },
  shell: process.platform === "win32", // .cmd files need a shell on Windows; args are fixed above
});
process.exit(r.status ?? 1);
