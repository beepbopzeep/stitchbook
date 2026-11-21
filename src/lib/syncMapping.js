// Translates between the app's data (camelCase, see helpers.js) and the
// cloud API (snake_case, see cloud/src), and turns local edits into events.
// Everything here is pure so it can be tested without a browser.

import { normalizeItem, normalizeSale } from "./helpers.js";

const ATTRS = ["name", "category", "type", "cloth", "color", "border", "print", "size", "lot"];
const DETAIL_ATTRS = ["category", "type", "cloth", "color", "border", "print", "size", "lot"];

const newId = () => crypto.randomUUID();
const ev = (type, data) => ({ id: newId(), type, ts: new Date().toISOString(), data });

// ---------- Local → cloud ----------

export function itemAddedEvent(item) {
  const data = { sku: item.sku, quantity: item.quantity, cost_price: item.costPrice, selling_price: item.sellingPrice, created_at: item.createdAt };
  for (const a of ATTRS) data[a] = item[a];
  return ev("item_added", data);
}

// Compares an item before and after an edit and returns the events that
// describe it. Stock goes as a +/- change so it never overwrites sales made
// on another laptop.
export function itemEditEvents(before, after) {
  const out = [];
  const fields = {};
  for (const a of ATTRS) if ((before[a] || "") !== (after[a] || "")) fields[a] = after[a];
  if (Object.keys(fields).length) out.push(ev("item_updated", { sku: before.sku, fields }));
  if (before.sellingPrice !== after.sellingPrice || before.costPrice !== after.costPrice) {
    out.push(ev("price_changed", { sku: before.sku, selling_price: after.sellingPrice, cost_price: after.costPrice }));
  }
  const delta = after.quantity - before.quantity;
  if (delta) out.push(ev("stock_adjusted", { sku: before.sku, delta }));
  return out;
}

export const stockAdjustedEvent = (sku, delta) => ev("stock_adjusted", { sku, delta });
export const itemArchivedEvent = (sku) => ev("item_archived", { sku });
export const returnedEvent = (lineId, qty) => ev("returned", { return_id: newId(), sale_line_id: lineId, qty });
export const saleVoidedEvent = (lineId) => ev("sale_voided", { sale_line_id: lineId });

export function soldEvent(line) {
  const details = {};
  for (const a of DETAIL_ATTRS) details[a] = line[a] || "";
  return ev("sold", {
    line: {
      id: line.id,
      sale_id: line.saleId,
      bill_no: line.billNo === null || line.billNo === undefined ? null : String(line.billNo),
      ts: line.timestamp,
      event: line.event,
      sku: line.sku,
      name: line.name,
      qty: line.qty,
      unit_price: line.unitPrice,
      cost_price: line.costPrice,
      discount: line.discount,
      payment_method: line.paymentMethod,
      customer_name: line.customerName,
      customer_phone: line.customerPhone,
      note: line.note,
      details,
    },
  });
}

// SKUs and sale lines that still have changes waiting in the outbox. Pulled
// data for these is skipped until the outbox is empty, so a pull can never
// undo a change the laptop made but hasn't sent yet.
export function pendingKeys(outboxEvents) {
  const skus = new Set();
  const lines = new Set();
  for (const e of outboxEvents) {
    const d = e.data || {};
    if (d.sku) skus.add(d.sku);
    if (d.line) {
      skus.add(d.line.sku);
      lines.add(d.line.id);
    }
    if (d.sale_line_id) lines.add(d.sale_line_id);
  }
  return { skus, lines };
}

// ---------- Cloud → local ----------

export function itemFromCloud(snap) {
  return normalizeItem({
    sku: snap.sku,
    category: snap.category,
    type: snap.type,
    cloth: snap.cloth,
    color: snap.color,
    border: snap.border,
    print: snap.print,
    size: snap.size,
    lot: snap.lot,
    name: snap.name,
    costPrice: snap.cost_price,
    sellingPrice: snap.selling_price,
    quantity: snap.quantity,
    held: snap.held,
    createdAt: snap.created_at,
  });
}

// A bill number from the cloud: "MAC-12" stays a string, a legacy numeric
// bill becomes a number again, missing stays null.
function billNoFromCloud(v) {
  if (v === null || v === undefined || v === "") return null;
  return /^\d+$/.test(String(v)) ? Number(v) : String(v);
}

export function saleFromCloud(snap, previous) {
  const details = typeof snap.details === "string" ? safeJson(snap.details) : snap.details || {};
  return normalizeSale({
    ...details,
    id: snap.id,
    saleId: snap.sale_id,
    billNo: billNoFromCloud(snap.bill_no),
    timestamp: snap.ts,
    event: snap.event,
    sku: snap.sku,
    name: snap.name,
    qty: snap.qty,
    unitPrice: snap.unit_price,
    costPrice: snap.cost_price,
    discount: snap.discount,
    returnedQty: snap.returned_qty,
    // Keep the dated return list the app already had for this line.
    returns: previous?.returns || [],
    paymentMethod: snap.payment_method,
    customerName: snap.customer_name,
    customerPhone: snap.customer_phone,
    note: snap.note,
    source: snap.source,
    cloudStatus: snap.status,
  });
}

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

// Applies pulled events (oldest first) to the local lists. Archived items
// leave the stock list; voided sale lines leave the sales list.
export function mergeCloudEvents(inventory, sales, events, pending = { skus: new Set(), lines: new Set() }) {
  const items = new Map(inventory.map((i) => [i.sku, i]));
  const lines = new Map(sales.map((s) => [s.id, s]));
  let changed = false;
  for (const e of events) {
    const r = e.result || {};
    if (r.item && !pending.skus.has(r.item.sku)) {
      if (r.item.archived) items.delete(r.item.sku);
      else items.set(r.item.sku, itemFromCloud(r.item));
      changed = true;
    }
    if (r.sale && !pending.lines.has(r.sale.id)) {
      if (r.sale.status === "voided") lines.delete(r.sale.id);
      else {
        const prev = lines.get(r.sale.id);
        const next = saleFromCloud(r.sale, prev);
        // A return made on this laptop keeps its date; one made elsewhere gets the event time.
        if (prev && next.returnedQty > (prev.returnedQty || 0) && next.returns.length === (prev.returns || []).length) {
          next.returns = [...next.returns, { at: e.server_ts, qty: next.returnedQty - (prev.returnedQty || 0) }];
        }
        lines.set(r.sale.id, next);
      }
      changed = true;
    }
  }
  if (!changed) return null;
  return { inventory: [...items.values()], sales: [...lines.values()].sort((a, b) => (a.timestamp < b.timestamp ? -1 : 1)) };
}

// Stock refresh: the cloud's list wins for every SKU without unsent changes.
// SKUs the cloud no longer has (and that aren't waiting to be sent) are dropped.
export function mergeCloudItems(inventory, cloudItems, pending = { skus: new Set() }) {
  const cloud = new Map(cloudItems.map((i) => [i.sku, i]));
  const out = [];
  for (const local of inventory) {
    if (pending.skus.has(local.sku)) out.push(local);
    else if (cloud.has(local.sku) && !cloud.get(local.sku).archived) out.push(itemFromCloud(cloud.get(local.sku)));
  }
  const have = new Set(out.map((i) => i.sku));
  for (const c of cloudItems) if (!c.archived && !have.has(c.sku) && !pending.skus.has(c.sku)) out.push(itemFromCloud(c));
  return out;
}

export function fromSnapshot(snapshot) {
  const inventory = snapshot.items.filter((i) => !i.archived).map(itemFromCloud);
  const byLine = new Map();
  for (const r of snapshot.returns || []) {
    if (!byLine.has(r.sale_line_id)) byLine.set(r.sale_line_id, []);
    byLine.get(r.sale_line_id).push({ at: r.ts, qty: r.qty });
  }
  const sales = snapshot.sales
    .filter((s) => s.status !== "voided")
    .map((s) => saleFromCloud(s, { returns: byLine.get(s.id) || [] }))
    .sort((a, b) => (a.timestamp < b.timestamp ? -1 : 1));
  return { inventory, sales };
}

// "#12" for old numeric bills, "MAC-12" for synced ones.
export function billLabel(billNo) {
  if (billNo === null || billNo === undefined || billNo === "") return "—";
  return typeof billNo === "number" || /^\d+$/.test(String(billNo)) ? `#${billNo}` : String(billNo);
}
