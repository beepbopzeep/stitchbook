// Applies one event pushed by a paired device. Each call runs inside
// locked(), so it reads current data and writes atomically.

import {
  applyItemAdded,
  applyItemArchived,
  applyItemUpdated,
  applyReturn,
  applySold,
  applyStockAdjust,
  applyVoid,
  money,
  str,
  wholeNumber,
} from "./logic.js";

export const DEVICE_EVENT_TYPES = ["item_added", "item_updated", "price_changed", "stock_adjusted", "item_archived", "sold", "returned", "sale_voided"];

const SALE_TEXT = ["sale_id", "bill_no", "event", "name", "payment_method", "customer_name", "customer_phone", "note"];

function cleanLine(raw, device) {
  const line = { id: str(raw.id), sku: str(raw.sku), ts: str(raw.ts) };
  for (const f of SALE_TEXT) line[f] = str(raw[f]);
  line.sale_id = line.sale_id || line.id;
  line.bill_no = line.bill_no || null;
  line.qty = Math.max(1, wholeNumber(raw.qty));
  line.unit_price = money(raw.unit_price);
  line.cost_price = money(raw.cost_price);
  line.discount = money(raw.discount);
  line.details = raw.details && typeof raw.details === "object" ? raw.details : {};
  line.source = "stall";
  line.device_id = device.id;
  line.order_id = null;
  return line;
}

export function validateEvent(ev) {
  if (!ev || typeof ev !== "object") return "Event must be an object.";
  if (typeof ev.id !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(ev.id)) return "Event id must be a UUID.";
  if (!DEVICE_EVENT_TYPES.includes(ev.type)) return `Unknown event type ${ev.type}.`;
  if (!ev.data || typeof ev.data !== "object") return "Event data is missing.";
  return null;
}

// Website orders that lost their piece to a stall sale or a stock cut.
function bump(tx, reservations) {
  for (const r of reservations) {
    tx.setReservationStatus(r.id, "conflict");
    tx.write("UPDATE orders SET status = 'conflict', updated_at = ?1 WHERE id = ?2 AND status = 'pending'", tx.now, r.order_id);
  }
}

export async function applyDeviceEvent(tx, device, ev) {
  const seen = await tx.db.prepare("SELECT seq, result FROM events WHERE id = ?1").bind(ev.id).first();
  if (seen) return { ...JSON.parse(seen.result), id: ev.id, seq: seen.seq, duplicate: true };

  const d = ev.data;
  const base = { id: ev.id, type: ev.type, device_id: device.id, client_ts: str(ev.ts) || null, payload: d };
  const reject = (message, sku = null) => {
    const result = { status: "rejected", message };
    tx.event({ ...base, sku, result });
    return { id: ev.id, ...result };
  };
  const finish = (sku, result) => {
    tx.event({ ...base, sku, result });
    return { id: ev.id, ...result };
  };
  const conflictsFor = (list, extra) => list.map((c) => tx.conflict(c, { ...extra, event_id: ev.id }));

  switch (ev.type) {
    case "item_added": {
      const sku = str(d.sku);
      if (!sku) return reject("SKU is required.");
      const existing = await tx.item(sku);
      const out = applyItemAdded(existing, d, tx.now);
      if (out.conflicts.length) {
        const conflicts = conflictsFor(out.conflicts, { sku });
        return finish(sku, { status: "conflict", item: tx.snapshot(existing), conflicts });
      }
      tx.putItem(out.item);
      return finish(sku, { status: "applied", item: tx.snapshot(out.item) });
    }

    case "item_updated":
    case "price_changed": {
      const sku = str(d.sku);
      const fields = ev.type === "price_changed" ? { selling_price: d.selling_price, cost_price: d.cost_price } : d.fields || {};
      const out = applyItemUpdated(await tx.item(sku), fields, tx.now);
      if (out.error) return reject(out.error, sku);
      tx.putItem(out.item);
      return finish(sku, { status: "applied", item: tx.snapshot(out.item) });
    }

    case "stock_adjusted": {
      const sku = str(d.sku);
      await tx.activeReservations();
      const out = applyStockAdjust(await tx.item(sku), tx.reservations, d.delta, tx.now);
      if (out.error) return reject(out.error, sku);
      bump(tx, out.bumped);
      tx.putItem(out.item);
      const conflicts = conflictsFor(out.conflicts, { sku });
      return finish(sku, { status: conflicts.length ? "conflict" : "applied", clamped: out.clamped, item: tx.snapshot(out.item), conflicts });
    }

    case "item_archived": {
      const sku = str(d.sku);
      const out = applyItemArchived(await tx.item(sku), tx.now);
      if (out.error) return reject(out.error, sku);
      tx.putItem(out.item);
      return finish(sku, { status: "applied", item: tx.snapshot(out.item) });
    }

    case "sold": {
      const line = cleanLine(d.line || {}, device);
      if (!line.id || !line.sku || !line.ts) return reject("Sale line needs id, sku and ts.", line.sku || null);
      if (await tx.line(line.id)) return reject("That sale line was already recorded.", line.sku);
      await tx.activeReservations();
      const item = await tx.item(line.sku);
      const out = applySold(item, tx.reservations, line, tx.now);
      bump(tx, out.bumped);
      if (out.item && out.item !== item) tx.putItem(out.item);
      tx.putSale(out.sale);
      const conflicts = conflictsFor(out.conflicts, { sku: line.sku, sale_line_id: line.id });
      return finish(line.sku, { status: conflicts.length ? "conflict" : "applied", item: tx.snapshot(out.item), sale: out.sale, conflicts });
    }

    case "returned": {
      const line = await tx.line(str(d.sale_line_id));
      const item = line ? await tx.item(line.sku) : null;
      const out = applyReturn(item, line, d.qty);
      if (out.error) return reject(out.error, line?.sku || null);
      if (out.item) tx.putItem(out.item);
      tx.putSale(out.sale);
      const returnId = str(d.return_id) || ev.id;
      tx.write(
        "INSERT INTO returns (id, sale_line_id, qty, ts, device_id) VALUES (?1, ?2, ?3, ?4, ?5)",
        returnId, line.id, out.qty, str(ev.ts) || tx.now, device.id
      );
      return finish(line.sku, { status: "applied", qty: out.qty, item: tx.snapshot(out.item), sale: out.sale });
    }

    case "sale_voided": {
      const line = await tx.line(str(d.sale_line_id));
      const item = line ? await tx.item(line.sku) : null;
      const out = applyVoid(item, line);
      if (out.error) return reject(out.error);
      if (out.noop) return finish(line.sku, { status: "applied", item: tx.snapshot(item), sale: line });
      if (out.item) tx.putItem(out.item);
      tx.putSale(out.sale);
      return finish(line.sku, { status: "applied", item: tx.snapshot(out.item), sale: out.sale });
    }
  }
  return reject("Unhandled event type.");
}
