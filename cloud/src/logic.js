// Pure stock / conflict rules. Nothing here touches the database, so every
// decision the server makes can be unit-tested with plain objects.
//
// Shapes (snake_case, as stored in D1):
//   item        { sku, quantity, archived, ...attributes }
//   reservation { id, order_id, sku, qty, expires_at|null, status, created_at }
//   sale line   { id, sale_id, sku, qty, stock_applied, returned_qty, status, ... }

export const RESERVATION_MINUTES = 15;

export const ITEM_TEXT_FIELDS = ["name", "category", "type", "cloth", "color", "border", "print", "size", "lot", "description", "image_url"];
export const ITEM_MONEY_FIELDS = ["cost_price", "selling_price"];

export function str(v) {
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

export function money(v) {
  const n = typeof v === "number" ? v : Number(str(v).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? Math.max(0, Math.round(n * 100) / 100) : 0;
}

export function wholeNumber(v) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? n : 0;
}

export function addMinutes(iso, minutes) {
  return new Date(new Date(iso).getTime() + minutes * 60000).toISOString();
}

// A reservation holds stock while it is active and not past its expiry.
export function isLive(reservation, now) {
  return reservation.status === "active" && (!reservation.expires_at || reservation.expires_at > now);
}

export function reservedQty(reservations, sku, now, exceptOrderId = null) {
  return reservations
    .filter((r) => r.sku === sku && r.order_id !== exceptOrderId && isLive(r, now))
    .reduce((sum, r) => sum + r.qty, 0);
}

export function availableQty(item, reservations, now) {
  if (!item || item.archived) return 0;
  return Math.max(0, item.quantity - reservedQty(reservations, item.sku, now));
}

// What the website shows: sold = none left, reserved = held by a checkout.
export function itemStatus(quantity, available) {
  if (quantity <= 0) return "sold";
  if (available <= 0) return "reserved";
  return "in_stock";
}

// Cleans item fields sent by a device or the admin page. Quantity is never
// taken from here: it only changes through sales, returns and adjustments.
export function cleanItemFields(raw = {}) {
  const out = {};
  for (const f of ITEM_TEXT_FIELDS) if (raw[f] !== undefined) out[f] = str(raw[f]);
  for (const f of ITEM_MONEY_FIELDS) if (raw[f] !== undefined) out[f] = money(raw[f]);
  if (raw.website_visible !== undefined) out.website_visible = raw.website_visible ? 1 : 0;
  return out;
}

// When stock drops below what live reservations need, the newest
// reservations lose their hold and are flagged for a refund/cancel.
function squeezeReservations(sku, quantity, reservations, now) {
  const live = reservations.filter((r) => r.sku === sku && isLive(r, now)).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  let held = live.reduce((s, r) => s + r.qty, 0);
  const bumped = [];
  while (held > quantity && live.length) {
    const r = live.pop();
    held -= r.qty;
    bumped.push(r);
  }
  return bumped;
}

// ---------- Stall / device events ----------

// A sale already happened in the real world, so it is always recorded.
// The server only decides how much stock it takes and whether to flag it.
export function applySold(item, reservations, line, now) {
  const qty = Math.max(1, wholeNumber(line.qty));
  const sale = { ...line, qty, returned_qty: 0 };
  if (!item || item.archived) {
    return {
      item,
      sale: { ...sale, stock_applied: 0, status: "conflict" },
      conflicts: [{ kind: "unknown_sku", message: `Sold ${line.sku}, which isn't in the stock list.` }],
      bumped: [],
    };
  }
  const applied = Math.min(qty, item.quantity);
  const next = { ...item, quantity: item.quantity - applied };
  const conflicts = [];
  if (applied < qty) {
    conflicts.push({
      kind: "oversold",
      message:
        `${line.sku} on bill ${line.bill_no || "(no number)"} was sold, but ${item.quantity ? `only ${item.quantity} was` : "none were"} left in stock — ` +
        "it was probably also sold on the other laptop or the website. Check which sale is real and delete the other bill (that won't add stock back).",
    });
  }
  const bumped = squeezeReservations(item.sku, next.quantity, reservations, now);
  for (const r of bumped) {
    conflicts.push({
      kind: "stall_vs_web",
      order_id: r.order_id,
      message: `${line.sku} was sold at the stall while a website order was holding it. That order needs to be cancelled or refunded.`,
    });
  }
  return { item: next, sale: { ...sale, stock_applied: applied, status: applied < qty ? "conflict" : "ok" }, conflicts, bumped };
}

export function applyReturn(item, line, qty) {
  if (!line || line.status === "voided") return { error: "That sale line doesn't exist or was deleted." };
  const n = Math.min(Math.max(0, wholeNumber(qty)), line.qty - line.returned_qty);
  if (n <= 0) return { error: "Nothing left to return on that line." };
  return {
    qty: n,
    item: item ? { ...item, quantity: item.quantity + n, archived: 0 } : null,
    sale: { ...line, returned_qty: line.returned_qty + n },
  };
}

// Deleting a bill line (a billing mistake). Only the pieces it actually took
// out of stock, minus any already returned, go back.
export function applyVoid(item, line) {
  if (!line) return { error: "That sale line doesn't exist." };
  if (line.status === "voided") return { noop: true, item, sale: line };
  const restock = Math.max(0, line.stock_applied - line.returned_qty);
  return {
    restock,
    item: item ? { ...item, quantity: item.quantity + restock } : null,
    sale: { ...line, status: "voided" },
  };
}

export function applyStockAdjust(item, reservations, delta, now) {
  if (!item) return { error: "Unknown SKU." };
  const d = wholeNumber(delta);
  const quantity = Math.max(0, item.quantity + d);
  const next = { ...item, quantity };
  const bumped = squeezeReservations(item.sku, quantity, reservations, now);
  return {
    item: next,
    clamped: item.quantity + d < 0,
    bumped,
    conflicts: bumped.map((r) => ({
      kind: "stall_vs_web",
      order_id: r.order_id,
      message: `Stock of ${item.sku} was reduced while a website order was holding it. That order needs to be cancelled or refunded.`,
    })),
  };
}

export function applyItemAdded(existing, raw, now) {
  const fields = cleanItemFields(raw);
  const quantity = Math.max(0, wholeNumber(raw.quantity));
  if (existing && !existing.archived) {
    return {
      item: existing,
      conflicts: [{ kind: "sku_exists", message: `Another device already added ${existing.sku}. The second one was not saved — give it a new SKU.` }],
    };
  }
  const base = existing || { sku: str(raw.sku), created_at: str(raw.created_at) || now, website_visible: 0, description: "", image_url: "" };
  return { item: { ...base, ...fields, quantity, archived: 0, updated_at: now }, conflicts: [] };
}

export function applyItemUpdated(existing, raw, now) {
  if (!existing) return { error: "Unknown SKU." };
  return { item: { ...existing, ...cleanItemFields(raw), updated_at: now } };
}

export function applyItemArchived(existing, now) {
  if (!existing) return { error: "Unknown SKU." };
  return { item: { ...existing, archived: 1, updated_at: now } };
}

// ---------- Website orders ----------

// All-or-nothing: either every line in the cart is held, or nothing is.
export function planReservation(itemsBySku, reservations, cart, now, method) {
  const merged = new Map();
  for (const line of cart) {
    const sku = str(line.sku);
    merged.set(sku, (merged.get(sku) || 0) + Math.max(1, wholeNumber(line.qty)));
  }
  const unavailable = [];
  const lines = [];
  for (const [sku, qty] of merged) {
    const item = itemsBySku.get(sku);
    if (!item || item.archived || !item.website_visible || availableQty(item, reservations, now) < qty) {
      unavailable.push(sku);
      continue;
    }
    lines.push({ sku, qty, unit_price: item.selling_price });
  }
  if (unavailable.length || !lines.length) return { ok: false, unavailable };
  const expires_at = method === "razorpay" ? addMinutes(now, RESERVATION_MINUTES) : null;
  const amount = lines.reduce((s, l) => s + l.unit_price * l.qty, 0);
  return { ok: true, lines, amount: Math.round(amount * 100) / 100, expires_at };
}

// Turns an order's reservations into sales. A reservation that lapsed (e.g. a
// Razorpay payment that arrived late) still converts if the piece is free;
// otherwise it becomes a conflict so the money can be refunded.
export function planConfirm(order, orderReservations, itemsBySku, allReservations, now) {
  const items = new Map(itemsBySku);
  const sales = [];
  const conflicts = [];
  const reservationUpdates = [];
  for (const r of orderReservations) {
    if (r.status === "converted") continue;
    const item = items.get(r.sku);
    // Pieces held by *other* orders are off limits; this order's own hold
    // (live or lapsed) doesn't count against it.
    const others = reservedQty(allReservations, r.sku, now, order.id);
    const free = item && !item.archived ? item.quantity - others : 0;
    if (free >= r.qty) {
      items.set(r.sku, { ...item, quantity: item.quantity - r.qty });
      reservationUpdates.push({ id: r.id, status: "converted" });
      sales.push({ reservation: r, stock_applied: r.qty });
    } else {
      reservationUpdates.push({ id: r.id, status: "conflict" });
      conflicts.push({
        kind: "paid_but_unavailable",
        sku: r.sku,
        order_id: order.id,
        message: `Order ${order.bill_no} was confirmed but ${r.sku} is no longer available. Refund or replace it.`,
      });
    }
  }
  return { items, sales, conflicts, reservationUpdates, status: conflicts.length ? "conflict" : "paid" };
}

export function planCancel(orderReservations) {
  return orderReservations.filter((r) => r.status === "active").map((r) => ({ id: r.id, status: "released" }));
}
