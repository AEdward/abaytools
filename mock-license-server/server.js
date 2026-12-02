// Mock license server (spec §7.4). Same contract the real Laravel server must implement.
// DEV ONLY: signs with dev-private-key.pem, whose public key is DEV_PUBLIC_KEY in
// src-tauri/src/license/public_key.rs. Run: npm start (in this folder). Port 8787.
//
// One subscription unlocks every tool in Abay All-in-One Tools. Plans: 1, 3, 6, 12 months.
// Test keys:
//   TEST-1M / TEST-3M / TEST-6M / TEST-1Y   active subscriptions of that length
//   TEST-EXPIRED   refused: expired
//   TEST-REVOKED   refused: revoked
// Each key works on at most 2 devices.
//
// Env: VALIDATE_AFTER_SECS (default 7 days) to test background validation quickly.

import express from "express";
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const PORT = Number(process.env.PORT ?? 8787);
const VALIDATE_AFTER_SECS = Number(process.env.VALIDATE_AFTER_SECS ?? 7 * 24 * 3600);
const MAX_DEVICES = 2;
const MANAGE_URL = "https://abaytools.com/account/devices";
// The real server also checks the request's app (keys are per product on abaytools.com).
const privateKey = createPrivateKey(readFileSync(new URL("./dev-private-key.pem", import.meta.url)));

const APP = "allinone";
const KEYS = {
  "TEST-1M": { plan: "1m", months: 1 },
  "TEST-3M": { plan: "3m", months: 3 },
  "TEST-6M": { plan: "6m", months: 6 },
  "TEST-1Y": { plan: "1y", months: 12 },
  "TEST-EXPIRED": { error: "expired" },
  "TEST-REVOKED": { error: "revoked" },
};

/** key -> Map(device_id -> device_name). In memory: restarting the server frees all devices. */
const devices = new Map();

function issue(key, deviceId) {
  const k = KEYS[key];
  const now = new Date();
  const expires = new Date(now);
  expires.setUTCMonth(expires.getUTCMonth() + k.months);
  // Key order and format are what gets signed; the app verifies these exact bytes.
  const license = JSON.stringify({
    app: APP,
    key,
    plan: k.plan,
    products: ["*"],
    expires_at: expires.toISOString().replace(/\.\d{3}Z$/, "Z"),
    device_id: deviceId,
    issued_at: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    validate_after: new Date(now.getTime() + VALIDATE_AFTER_SECS * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"),
  });
  return { license, signature: sign(null, Buffer.from(license), privateKey).toString("base64") };
}

/** Shared checks; returns an error response body or null. */
function refuse(key, res) {
  const k = KEYS[key];
  if (!k) return res.status(404).json({ error: "invalid_key" }), true;
  if (k.error) return res.status(403).json({ error: k.error }), true;
  return false;
}

const app = express();
app.use(express.json({ limit: "10kb" }));

app.post("/api/activate", (req, res) => {
  const { key, device_id, device_name } = req.body ?? {};
  if (typeof key !== "string" || typeof device_id !== "string") return res.status(400).json({ error: "bad_request" });
  if (refuse(key, res)) return;
  const list = devices.get(key) ?? new Map();
  if (!list.has(device_id) && list.size >= MAX_DEVICES) return res.status(409).json({ error: "device_limit", manage_url: MANAGE_URL });
  list.set(device_id, String(device_name ?? "unknown"));
  devices.set(key, list);
  console.log(`activate ${key} on ${device_name} (${list.size}/${MAX_DEVICES})`);
  res.json(issue(key, device_id));
});

app.post("/api/validate", (req, res) => {
  const { key, device_id } = req.body ?? {};
  if (refuse(key, res)) return;
  if (!devices.get(key)?.has(device_id)) return res.status(404).json({ error: "invalid_key" });
  console.log(`validate ${key}`);
  res.json(issue(key, device_id));
});

app.post("/api/deactivate", (req, res) => {
  const { key, device_id } = req.body ?? {};
  devices.get(key)?.delete(device_id);
  console.log(`deactivate ${key}`);
  res.json({ ok: true });
});

app.listen(PORT, "127.0.0.1", () => console.log(`mock license server on http://localhost:${PORT}`));
