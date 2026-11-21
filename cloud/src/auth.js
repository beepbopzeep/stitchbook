// Device keys, pairing codes, the admin login and simple rate limits.

import { nowIso, randomToken, sha256, uuid } from "./db.js";
import { addMinutes } from "./logic.js";

export const PAIRING_CODE_MINUTES = 15;
export const ADMIN_SESSION_DAYS = 7;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I

export function bearer(c) {
  const h = c.req.header("Authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

export function clientIp(c) {
  return c.req.header("CF-Connecting-IP") || "local";
}

// Returns true if `bucket` has had fewer than `limit` hits in `minutes`.
// Records a hit when `record` is set.
export async function rateLimit(db, bucket, limit, minutes, record = true) {
  const now = nowIso();
  const since = addMinutes(now, -minutes);
  await db.prepare("DELETE FROM rate_hits WHERE bucket = ?1 AND at < ?2").bind(bucket, since).run();
  const count = await db.prepare("SELECT COUNT(*) AS n FROM rate_hits WHERE bucket = ?1").bind(bucket).first("n");
  if (count >= limit) return false;
  if (record) await db.prepare("INSERT INTO rate_hits (bucket, at) VALUES (?1, ?2)").bind(bucket, now).run();
  return true;
}

function sameDigest(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- Pairing ----------

export function normalizeCode(code) {
  return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export async function createPairingCode(db) {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const code = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
  const now = nowIso();
  const expires_at = addMinutes(now, PAIRING_CODE_MINUTES);
  await db
    .prepare("INSERT INTO pairing_codes (code_hash, expires_at, created_at) VALUES (?1, ?2, ?3)")
    .bind(await sha256(code), expires_at, now)
    .run();
  return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expires_at };
}

const PREFIX = { mac: "MAC", win: "WIN", other: "DEV" };

export async function pairDevice(db, { code, name, platform }) {
  const now = nowIso();
  const codeHash = await sha256(normalizeCode(code));
  const row = await db.prepare("SELECT * FROM pairing_codes WHERE code_hash = ?1").bind(codeHash).first();
  if (!row || row.used_at || row.expires_at < now) return { error: "That code is wrong, used or expired. Make a new one on the website admin page." };

  const plat = ["mac", "win"].includes(platform) ? platform : "other";
  const key = randomToken(32);
  const device = { id: uuid(), name: String(name || "").trim().slice(0, 60) || `${PREFIX[plat]} laptop`, platform: plat, bill_prefix: PREFIX[plat] };
  // The code is marked used in the same batch, and only if still unused,
  // so one code can never pair two devices.
  const [mark] = await db.batch([
    db.prepare("UPDATE pairing_codes SET used_at = ?1, device_id = ?2 WHERE code_hash = ?3 AND used_at IS NULL").bind(now, device.id, codeHash),
  ]);
  if (!mark.meta.changes) return { error: "That code was just used. Make a new one." };
  await db
    .prepare("INSERT INTO devices (id, name, platform, bill_prefix, key_hash, created_at, last_seen) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)")
    .bind(device.id, device.name, device.platform, device.bill_prefix, await sha256(key), now)
    .run();
  return { device, key, lastBillNo: await lastBillNo(db, device.bill_prefix) };
}

// Highest number already used with a prefix, so a re-paired laptop carries on
// from MAC-41 instead of starting at MAC-1 again.
export async function lastBillNo(db, prefix) {
  const n = await db
    .prepare("SELECT MAX(CAST(SUBSTR(bill_no, ?2) AS INTEGER)) AS n FROM sales WHERE bill_no LIKE ?1")
    .bind(`${prefix}-%`, prefix.length + 2)
    .first("n");
  return n || 0;
}

export async function deviceFromKey(db, key) {
  if (!key) return null;
  const device = await db.prepare("SELECT * FROM devices WHERE key_hash = ?1 AND revoked_at IS NULL").bind(await sha256(key)).first();
  if (!device) return null;
  const now = nowIso();
  if (!device.last_seen || device.last_seen < addMinutes(now, -5)) {
    await db.prepare("UPDATE devices SET last_seen = ?1 WHERE id = ?2").bind(now, device.id).run();
  }
  return device;
}

export async function revokeDevice(db, id) {
  const r = await db.prepare("UPDATE devices SET revoked_at = ?1 WHERE id = ?2 AND revoked_at IS NULL").bind(nowIso(), id).run();
  return r.meta.changes > 0;
}

// ---------- Admin login ----------
// One password, set with `wrangler secret put ADMIN_PASSWORD`. Ten wrong
// tries from one IP locks that IP out for 15 minutes.

export async function adminLogin(db, env, ip, password) {
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 12) {
    return { status: 503, error: "The admin password isn't set up yet (see TODO-FOR-ME.md)." };
  }
  if (!(await rateLimit(db, `login:${ip}`, 10, 15, false))) {
    return { status: 429, error: "Too many wrong passwords. Wait 15 minutes and try again." };
  }
  const ok = sameDigest(await sha256(String(password || "")), await sha256(env.ADMIN_PASSWORD));
  if (!ok) {
    await rateLimit(db, `login:${ip}`, 10, 15, true);
    return { status: 401, error: "Wrong password." };
  }
  const token = randomToken(32);
  const now = nowIso();
  const expires_at = addMinutes(now, ADMIN_SESSION_DAYS * 24 * 60);
  await db.prepare("DELETE FROM admin_sessions WHERE expires_at < ?1").bind(now).run();
  await db.prepare("INSERT INTO admin_sessions (token_hash, created_at, expires_at) VALUES (?1, ?2, ?3)").bind(await sha256(token), now, expires_at).run();
  return { status: 200, token, expires_at };
}

export async function adminFromToken(db, token) {
  if (!token) return false;
  const row = await db.prepare("SELECT expires_at FROM admin_sessions WHERE token_hash = ?1").bind(await sha256(token)).first();
  return !!row && row.expires_at > nowIso();
}

export async function adminLogout(db, token) {
  await db.prepare("DELETE FROM admin_sessions WHERE token_hash = ?1").bind(await sha256(token)).run();
}
