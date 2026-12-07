// Mock license server (spec §7.4). Same contract the real Laravel server must implement.
// DEV ONLY: signs with dev-private-key.pem, whose public key is DEV_PUBLIC_KEY in
// src-tauri/src/license/public_key.rs. Run: npm start (in this folder). Port 8787.
//
// One subscription unlocks every tool in Abay All-in-One Tools. Plans: 1, 3, 6, 12 months.
// Test keys:
//   TEST-1M / TEST-3M / TEST-6M / TEST-1Y   active Pro subscriptions of that length
//   TEST-BASIC     active Basic subscription (1 year)
//   TEST-LIFETIME  Pro with no end date
//   TEST-SHORT     ends 2 minutes after activation (try "ended" + renew quickly)
//   TEST-EXPIRED   refused: expired
//   TEST-REVOKED   refused: revoked
// Each key works on at most 2 devices.
//
// Sign in (POST /api/login): test@abaytools.com / test1234 -> TEST-1Y,
// ended@abaytools.com / test1234 -> no active subscription.
// Dev only: POST /dev/renew {"key","months"} extends a key, like paying on the website.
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
  "TEST-BASIC": { plan: "1y", months: 12, tier: "basic" },
  "TEST-LIFETIME": { plan: "lifetime", lifetime: true },
  "TEST-SHORT": { plan: "1m", minutes: 2 },
  "TEST-EXPIRED": { error: "expired" },
  "TEST-REVOKED": { error: "revoked" },
};

/** key -> Map(device_id -> device_name). In memory: restarting the server frees all devices. */
const devices = new Map();
/** key -> end date. Set on first activation, moved by renewals (same key, later end date). */
const ends = new Map();
const USERS = {
  "test@abaytools.com": { password: "test1234", key: "TEST-1Y" },
  "ended@abaytools.com": { password: "test1234", key: null },
};

/** Renewal rule: time is added to the current end date, or from today if it already ended. */
function renew(key, months) {
  const now = new Date();
  const from = ends.has(key) && ends.get(key) > now ? new Date(ends.get(key)) : now;
  from.setUTCMonth(from.getUTCMonth() + months);
  ends.set(key, from);
  return from;
}

function issue(key, deviceId) {
  const k = KEYS[key];
  const now = new Date();
  if (!ends.has(key) && !k.lifetime) {
    const first = new Date(now);
    if (k.minutes) first.setTime(now.getTime() + k.minutes * 60_000);
    else first.setUTCMonth(first.getUTCMonth() + k.months);
    ends.set(key, first);
  }
  const expires = k.lifetime ? null : ends.get(key);
  // Key order and format are what gets signed; the app verifies these exact bytes.
  const license = JSON.stringify({
    app: APP,
    key,
    plan: k.plan,
    products: ["*"],
    expires_at: expires ? expires.toISOString().replace(/\.\d{3}Z$/, "Z") : null,
    device_id: deviceId,
    issued_at: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    validate_after: new Date(now.getTime() + VALIDATE_AFTER_SECS * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"),
    tier: k.tier ?? "pro",
  });
  return { license, signature: sign(null, Buffer.from(license), privateKey).toString("base64") };
}

/** Shared checks; returns an error response body or null. */
function refuse(key, res) {
  const k = KEYS[key];
  if (!k) return res.status(404).json({ error: "invalid_key" }), true;
  if (k.error) return res.status(403).json({ error: k.error }), true;
  if (ends.has(key) && ends.get(key) <= new Date()) return res.status(403).json({ error: "expired" }), true;
  return false;
}

/** Shared by activate and login: device limit, then a signed license. */
function activateKey(key, device_id, device_name, res) {
  if (refuse(key, res)) return;
  const list = devices.get(key) ?? new Map();
  if (!list.has(device_id) && list.size >= MAX_DEVICES) return res.status(409).json({ error: "device_limit", manage_url: MANAGE_URL });
  list.set(device_id, String(device_name ?? "unknown"));
  devices.set(key, list);
  console.log(`activate ${key} on ${device_name} (${list.size}/${MAX_DEVICES})`);
  res.json(issue(key, device_id));
}

const app = express();
app.use(express.json({ limit: "10kb" }));

app.post("/api/activate", (req, res) => {
  const { key, device_id, device_name } = req.body ?? {};
  if (typeof key !== "string" || typeof device_id !== "string") return res.status(400).json({ error: "bad_request" });
  activateKey(key, device_id, device_name, res);
});

app.post("/api/login", (req, res) => {
  const { email, password, device_id, device_name } = req.body ?? {};
  const u = USERS[String(email ?? "").toLowerCase()];
  if (!u || u.password !== password) return res.status(401).json({ error: "invalid_credentials" });
  if (!u.key) return res.status(404).json({ error: "no_subscription" });
  activateKey(u.key, device_id, device_name, res);
});

app.post("/dev/renew", (req, res) => {
  const { key, months = 1 } = req.body ?? {};
  if (!KEYS[key] || KEYS[key].error) return res.status(404).json({ error: "invalid_key" });
  const end = renew(key, Number(months));
  console.log(`renew ${key} +${months} months -> ${end.toISOString()}`);
  res.json({ key, expires_at: end.toISOString() });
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
