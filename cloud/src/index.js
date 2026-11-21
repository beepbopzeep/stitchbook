// Stitchbook cloud API (Cloudflare Worker + D1).
//
//   /pair, /device/*, /sync/*  — paired Stitchbook laptops (device key)
//   /public/*, /checkout/*     — the website (no login)
//   /admin/*                   — the website admin page (admin password)

import { Hono } from "hono";
import { cors } from "hono/cors";
import { locked, nowIso, publicItem } from "./db.js";
import { applyDeviceEvent, validateEvent } from "./events.js";
import { cancelOrder, confirmOrder, reserveOrder, validateCheckout } from "./orders.js";
import { reservedQty, str } from "./logic.js";
import {
  adminFromToken,
  adminLogin,
  adminLogout,
  bearer,
  clientIp,
  createPairingCode,
  deviceFromKey,
  lastBillNo,
  pairDevice,
  rateLimit,
  revokeDevice,
} from "./auth.js";

const app = new Hono();

// Everything is authorised with a bearer token (never a cookie), so allowing
// any origin can't be used to act on someone's behalf. The Electron app
// sends `Origin: null`, which a fixed list would block.
app.use("*", cors({ origin: "*", allowHeaders: ["Authorization", "Content-Type"], allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"] }));

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Something went wrong on the server." }, 500);
});

async function body(c) {
  try {
    return await c.req.json();
  } catch {
    return {};
  }
}

const parseJson = (s, fallback) => {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};

app.get("/", (c) => c.json({ ok: true, service: "stitchbook-api", time: nowIso() }));

// ---------- Pairing & device ----------

app.post("/pair", async (c) => {
  if (!(await rateLimit(c.env.DB, `pair:${clientIp(c)}`, 10, 15))) return c.json({ error: "Too many tries. Wait 15 minutes." }, 429);
  const out = await pairDevice(c.env.DB, await body(c));
  return out.error ? c.json({ error: out.error }, 400) : c.json(out);
});

const device = async (c, next) => {
  const d = await deviceFromKey(c.env.DB, bearer(c));
  if (!d) return c.json({ error: "This device is not connected. Pair it again from Settings.", code: "device_revoked" }, 401);
  c.set("device", d);
  await next();
};

app.get("/device/me", device, async (c) => {
  const d = c.get("device");
  return c.json({ device: { id: d.id, name: d.name, platform: d.platform, bill_prefix: d.bill_prefix }, lastBillNo: await lastBillNo(c.env.DB, d.bill_prefix) });
});

app.post("/device/disconnect", device, async (c) => {
  await revokeDevice(c.env.DB, c.get("device").id);
  return c.json({ ok: true });
});

// ---------- Sync ----------

const MAX_PUSH = 100;

app.post("/sync/push", device, async (c) => {
  const { events } = await body(c);
  if (!Array.isArray(events) || events.length > MAX_PUSH) return c.json({ error: `Send between 1 and ${MAX_PUSH} events.` }, 400);
  const results = [];
  // One at a time, in the order the device made them.
  for (const ev of events) {
    const problem = validateEvent(ev);
    if (problem) {
      results.push({ id: ev?.id ?? null, status: "invalid", message: problem });
      continue;
    }
    results.push(await locked(c.env.DB, (tx) => applyDeviceEvent(tx, c.get("device"), ev)));
  }
  return c.json({ results });
});

app.get("/sync/pull", device, async (c) => {
  const since = Math.max(0, Number(c.req.query("since")) || 0);
  const limit = Math.min(1000, Math.max(1, Number(c.req.query("limit")) || 500));
  const { results } = await c.env.DB.prepare(
    "SELECT seq, id, type, sku, device_id, result, server_ts FROM events WHERE seq > ?1 ORDER BY seq LIMIT ?2"
  ).bind(since, limit + 1).all();
  const more = results.length > limit;
  const events = results.slice(0, limit).map((e) => ({ ...e, result: parseJson(e.result, {}) }));
  return c.json({ events, lastSeq: events.length ? events[events.length - 1].seq : since, more });
});

// Everything a newly paired laptop needs. `lastSeq` is read first, so any
// change made while this runs is pulled again afterwards (applying an
// event twice is harmless).
app.get("/sync/snapshot", device, async (c) => {
  const db = c.env.DB;
  const lastSeq = (await db.prepare("SELECT MAX(seq) AS s FROM events").first("s")) || 0;
  const [items, sales, returns, reservations] = await Promise.all([
    db.prepare("SELECT * FROM items").all(),
    db.prepare("SELECT * FROM sales").all(),
    db.prepare("SELECT * FROM returns").all(),
    db.prepare("SELECT * FROM reservations WHERE status = 'active'").all(),
  ]);
  const now = nowIso();
  return c.json({
    lastSeq,
    items: items.results.map((i) => ({ ...i, held: reservedQty(reservations.results, i.sku, now) })),
    sales: sales.results.map((s) => ({ ...s, details: parseJson(s.details, {}) })),
    returns: returns.results,
  });
});

const openConflicts = (db) => db.prepare("SELECT * FROM conflicts WHERE resolved_at IS NULL ORDER BY created_at").all();

async function resolveConflict(c) {
  const { resolution } = await body(c);
  const r = await c.env.DB.prepare("UPDATE conflicts SET resolved_at = ?1, resolution = ?2 WHERE id = ?3 AND resolved_at IS NULL")
    .bind(nowIso(), str(resolution).slice(0, 500) || "Marked as sorted", c.req.param("id"))
    .run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "Already resolved or not found." }, 404);
}

app.get("/sync/conflicts", device, async (c) => c.json({ conflicts: (await openConflicts(c.env.DB)).results }));
app.post("/sync/conflicts/:id/resolve", device, resolveConflict);

// ---------- Website: public ----------

app.get("/public/items", async (c) => {
  const db = c.env.DB;
  const [items, reservations] = await Promise.all([
    db.prepare("SELECT * FROM items WHERE website_visible = 1 AND archived = 0 ORDER BY created_at DESC").all(),
    db.prepare("SELECT * FROM reservations WHERE status = 'active'").all(),
  ]);
  const now = nowIso();
  c.header("Cache-Control", "public, max-age=15");
  return c.json({ items: items.results.map((i) => publicItem(i, reservedQty(reservations.results, i.sku, now))) });
});

app.post("/checkout/reserve", async (c) => {
  if (!(await rateLimit(c.env.DB, `checkout:${clientIp(c)}`, 5, 60))) {
    return c.json({ error: "Too many orders from this connection. Please call or WhatsApp us." }, 429);
  }
  const b = await body(c);
  const problem = validateCheckout(b);
  if (problem) return c.json({ error: problem }, 400);
  const out = await locked(c.env.DB, (tx) => reserveOrder(tx, b));
  if (!out.ok) return c.json({ error: "Some items were just sold or are in someone else's checkout.", unavailable: out.unavailable }, 409);
  const { id, bill_no, method, amount, expires_at, lines } = out.order;
  return c.json({ order: { id, bill_no, method, amount, expires_at, lines } });
});

app.get("/checkout/orders/:id", async (c) => {
  const o = await c.env.DB.prepare("SELECT id, bill_no, method, status, amount, expires_at FROM orders WHERE id = ?1").bind(c.req.param("id")).first();
  return o ? c.json({ order: o }) : c.json({ error: "Order not found." }, 404);
});

// ---------- Admin ----------

app.post("/admin/login", async (c) => {
  const out = await adminLogin(c.env.DB, c.env, clientIp(c), (await body(c)).password);
  return out.error ? c.json({ error: out.error }, out.status) : c.json({ token: out.token, expires_at: out.expires_at });
});

const admin = async (c, next) => {
  if (!(await adminFromToken(c.env.DB, bearer(c)))) return c.json({ error: "Please log in again.", code: "admin_login" }, 401);
  await next();
};

app.post("/admin/logout", admin, async (c) => {
  await adminLogout(c.env.DB, bearer(c));
  return c.json({ ok: true });
});

app.post("/admin/pairing-codes", admin, async (c) => c.json(await createPairingCode(c.env.DB)));

app.get("/admin/devices", admin, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, name, platform, bill_prefix, created_at, last_seen, revoked_at FROM devices ORDER BY created_at DESC").all();
  return c.json({ devices: results });
});

app.delete("/admin/devices/:id", admin, async (c) =>
  (await revokeDevice(c.env.DB, c.req.param("id"))) ? c.json({ ok: true }) : c.json({ error: "Already disconnected or not found." }, 404)
);

app.get("/admin/items", admin, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT * FROM items ORDER BY created_at DESC").all();
  return c.json({ items: results });
});

// Admin product changes go through the same event rules as the laptops, so
// they land in the log and reach every device.
const ADMIN = { id: "admin" };
const adminEvent = (c, type, data) =>
  locked(c.env.DB, (tx) => applyDeviceEvent(tx, ADMIN, { id: crypto.randomUUID(), type, ts: nowIso(), data }));

function eventResponse(c, result) {
  return result.status === "rejected" ? c.json({ error: result.message }, 400) : c.json(result);
}

app.post("/admin/items", admin, async (c) => eventResponse(c, await adminEvent(c, "item_added", await body(c))));
app.patch("/admin/items/:sku", admin, async (c) => eventResponse(c, await adminEvent(c, "item_updated", { sku: c.req.param("sku"), fields: await body(c) })));
app.post("/admin/items/:sku/adjust", admin, async (c) =>
  eventResponse(c, await adminEvent(c, "stock_adjusted", { sku: c.req.param("sku"), delta: (await body(c)).delta }))
);

app.get("/admin/orders", admin, async (c) => {
  const status = c.req.query("status");
  const stmt = status
    ? c.env.DB.prepare("SELECT * FROM orders WHERE status = ?1 ORDER BY created_at DESC LIMIT 200").bind(status)
    : c.env.DB.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 200");
  const { results: orders } = await stmt.all();
  const { results: lines } = await c.env.DB.prepare("SELECT * FROM reservations WHERE order_id IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(orders.map((o) => o.id)))
    .all();
  return c.json({ orders: orders.map((o) => ({ ...o, customer: parseJson(o.customer, {}), lines: lines.filter((l) => l.order_id === o.id) })) });
});

app.post("/admin/orders/:id/confirm", admin, async (c) => {
  const out = await locked(c.env.DB, (tx) => confirmOrder(tx, c.req.param("id")));
  return out.ok ? c.json(out) : c.json({ error: out.error }, 400);
});

app.post("/admin/orders/:id/cancel", admin, async (c) => {
  const out = await locked(c.env.DB, (tx) => cancelOrder(tx, c.req.param("id")));
  return out.ok ? c.json(out) : c.json({ error: out.error }, 400);
});

app.get("/admin/conflicts", admin, async (c) => c.json({ conflicts: (await openConflicts(c.env.DB)).results }));
app.post("/admin/conflicts/:id/resolve", admin, resolveConflict);

app.get("/admin/events", admin, async (c) => {
  const since = Math.max(0, Number(c.req.query("since")) || 0);
  const { results } = await c.env.DB.prepare("SELECT * FROM events WHERE seq > ?1 ORDER BY seq DESC LIMIT 200").bind(since).all();
  return c.json({ events: results.map((e) => ({ ...e, payload: parseJson(e.payload, {}), result: parseJson(e.result, {}) })) });
});

export default app;
