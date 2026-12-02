// Mock license server (spec §7.4). Same contract the real Laravel server must implement.
// DEV ONLY: signs with dev-private-key.pem, whose public key is DEV_PUBLIC_KEY in
// src-tauri/src/license/public_key.rs. Run: npm start (in this folder). Port 8787.
//
// Test keys:
//   TEST-ALL       suite, every tool, 1-year subscription
//   TEST-PDF       PDF Toolkit only, 1-year subscription
//   TEST-LIFETIME  suite, never expires, never needs validation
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
const privateKey = createPrivateKey(readFileSync(new URL("./dev-private-key.pem", import.meta.url)));

const KEYS = {
  "TEST-ALL": { plan: "suite", products: ["*"], years: 1 },
  "TEST-PDF": { plan: "pdf", products: ["pdf"], years: 1 },
  "TEST-LIFETIME": { plan: "suite-lifetime", products: ["*"], years: null },
  "TEST-EXPIRED": { error: "expired" },
  "TEST-REVOKED": { error: "revoked" },
};

/** key -> Map(device_id -> device_name). In memory: restarting the server frees all devices. */
const devices = new Map();

function issue(key, deviceId) {
  const k = KEYS[key];
  const now = new Date();
  const expires = k.years ? new Date(now.getTime() + k.years * 365 * 24 * 3600 * 1000) : null;
  // Key order and format are what gets signed; the app verifies these exact bytes.
  const license = JSON.stringify({
    key,
    plan: k.plan,
    products: k.products,
    expires_at: expires && expires.toISOString().replace(/\.\d{3}Z$/, "Z"),
    device_id: deviceId,
    issued_at: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    validate_after: k.years ? new Date(now.getTime() + VALIDATE_AFTER_SECS * 1000).toISOString().replace(/\.\d{3}Z$/, "Z") : null,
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
