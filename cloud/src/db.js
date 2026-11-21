// D1 access: row loading, row writing, and the write lock.

import { isLive, itemStatus, reservedQty } from "./logic.js";

export const nowIso = () => new Date().toISOString();
export const uuid = () => crypto.randomUUID();

export async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomToken(bytes = 32) {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ---------- Write lock ----------
//
// Every request that changes stock reads data, decides in JS (logic.js), then
// writes everything in ONE D1 batch (a batch is a single transaction). To stop
// two requests from deciding on the same stale data, each batch first swaps
// the `lock` token in `meta` from the value it read to a new one. If someone
// else swapped it in between, the guard insert below gets NULL, violates
// NOT NULL, and the whole batch rolls back — then we re-read and try again.

class LockLost extends Error {}

export async function locked(db, work, attempts = 6) {
  for (let i = 0; i < attempts; i++) {
    const token = await db.prepare("SELECT value FROM meta WHERE key = 'lock'").first("value");
    const now = nowIso();
    const tx = new Tx(db, now);
    await sweepExpired(tx);
    const result = await work(tx);
    if (!tx.statements.length) return result;
    const next = uuid();
    try {
      await db.batch([
        db.prepare("UPDATE meta SET value = ?1 WHERE key = 'lock' AND value = ?2").bind(next, token),
        db.prepare("INSERT INTO lock_guard (token) VALUES ((SELECT value FROM meta WHERE key = 'lock' AND value = ?1))").bind(next),
        db.prepare("DELETE FROM lock_guard"),
        ...tx.statements,
      ]);
      return result;
    } catch (err) {
      if (!String(err?.message || err).includes("lock_guard")) throw err;
      await new Promise((r) => setTimeout(r, 20 + Math.random() * 80 * (i + 1)));
    }
  }
  throw new LockLost("The server is busy — please try again.");
}

// Collects reads (with a per-request cache) and writes for one locked batch.
export class Tx {
  constructor(db, now) {
    this.db = db;
    this.now = now;
    this.statements = [];
    this.items = new Map();
    this.reservations = null;
  }

  write(sql, ...params) {
    this.statements.push(this.db.prepare(sql).bind(...params));
  }

  async item(sku) {
    if (!this.items.has(sku)) {
      this.items.set(sku, await this.db.prepare("SELECT * FROM items WHERE sku = ?1").bind(sku).first());
    }
    return this.items.get(sku);
  }

  async itemsBySku(skus) {
    for (const sku of skus) await this.item(sku);
    return new Map(skus.map((s) => [s, this.items.get(s)]));
  }

  // All reservations still marked active (expired ones are filtered by isLive).
  async activeReservations() {
    if (!this.reservations) {
      const { results } = await this.db.prepare("SELECT * FROM reservations WHERE status = 'active'").all();
      this.reservations = results;
    }
    return this.reservations;
  }

  setReservationStatus(id, status) {
    this.write("UPDATE reservations SET status = ?1 WHERE id = ?2", status, id);
    if (this.reservations) this.reservations = this.reservations.map((r) => (r.id === id ? { ...r, status } : r));
  }

  async line(id) {
    return this.db.prepare("SELECT * FROM sales WHERE id = ?1").bind(id).first();
  }

  // Snapshot of an item as devices see it after this batch.
  snapshot(item) {
    if (!item) return null;
    return { ...item, held: reservedQty(this.reservations || [], item.sku, this.now) };
  }

  putItem(item) {
    this.items.set(item.sku, item);
    this.write(
      `INSERT INTO items (sku, name, category, type, cloth, color, border, print, size, lot, cost_price, selling_price,
         quantity, website_visible, description, image_url, archived, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
       ON CONFLICT (sku) DO UPDATE SET name = ?2, category = ?3, type = ?4, cloth = ?5, color = ?6, border = ?7, print = ?8,
         size = ?9, lot = ?10, cost_price = ?11, selling_price = ?12, quantity = ?13, website_visible = ?14,
         description = ?15, image_url = ?16, archived = ?17, updated_at = ?19`,
      item.sku, item.name || "", item.category || "", item.type || "", item.cloth || "", item.color || "", item.border || "",
      item.print || "", item.size || "", item.lot || "", item.cost_price || 0, item.selling_price || 0, item.quantity,
      item.website_visible ? 1 : 0, item.description || "", item.image_url || "", item.archived ? 1 : 0,
      item.created_at || this.now, this.now
    );
  }

  putSale(s) {
    this.write(
      `INSERT INTO sales (id, sale_id, bill_no, source, device_id, order_id, ts, event, sku, name, qty, stock_applied,
         returned_qty, unit_price, cost_price, discount, payment_method, customer_name, customer_phone, note, details, status)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)
       ON CONFLICT (id) DO UPDATE SET returned_qty = ?13, stock_applied = ?12, status = ?22`,
      s.id, s.sale_id, s.bill_no ?? null, s.source, s.device_id ?? null, s.order_id ?? null, s.ts, s.event || "", s.sku,
      s.name || "", s.qty, s.stock_applied, s.returned_qty || 0, s.unit_price || 0, s.cost_price || 0, s.discount || 0,
      s.payment_method || "", s.customer_name || "", s.customer_phone || "", s.note || "",
      typeof s.details === "string" ? s.details : JSON.stringify(s.details || {}), s.status
    );
  }

  conflict(c, extra = {}) {
    const id = uuid();
    this.write(
      `INSERT INTO conflicts (id, kind, sku, event_id, sale_line_id, order_id, message, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      id, c.kind, c.sku ?? extra.sku ?? null, extra.event_id ?? null, c.sale_line_id ?? extra.sale_line_id ?? null,
      c.order_id ?? null, c.message, this.now
    );
    return { id, ...c };
  }

  event({ id = uuid(), type, sku = null, device_id = null, payload = {}, result = {}, client_ts = null }) {
    this.write(
      `INSERT INTO events (id, type, sku, device_id, payload, result, client_ts, server_ts) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      id, type, sku, device_id, JSON.stringify(payload), JSON.stringify(result), client_ts, this.now
    );
    return id;
  }
}

// Marks lapsed Razorpay holds as expired (and their orders, if nothing else
// is still held), so the log and every device see the piece come back.
async function sweepExpired(tx) {
  const active = await tx.activeReservations();
  const lapsed = active.filter((r) => !isLive(r, tx.now));
  if (!lapsed.length) return;
  const orders = new Set();
  for (const r of lapsed) {
    tx.setReservationStatus(r.id, "expired");
    orders.add(r.order_id);
  }
  for (const orderId of orders) {
    tx.write("UPDATE orders SET status = 'expired', updated_at = ?1 WHERE id = ?2 AND status = 'pending'", tx.now, orderId);
  }
  for (const r of lapsed) {
    const item = await tx.item(r.sku);
    tx.event({ type: "reservation_expired", sku: r.sku, payload: { reservation_id: r.id, order_id: r.order_id }, result: { item: tx.snapshot(item) } });
  }
}

export function publicItem(item, held) {
  const available = Math.max(0, item.quantity - held);
  return {
    sku: item.sku,
    name: item.name,
    category: item.category,
    type: item.type,
    cloth: item.cloth,
    color: item.color,
    border: item.border,
    print: item.print,
    size: item.size,
    price: item.selling_price,
    description: item.description,
    image_url: item.image_url,
    available,
    status: itemStatus(item.quantity, available),
  };
}
