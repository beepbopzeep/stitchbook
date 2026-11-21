// Website orders: reserve on checkout, then confirm (paid / delivered) or
// cancel. Each function runs inside locked().

import { planCancel, planConfirm, planReservation, str } from "./logic.js";
import { uuid } from "./db.js";

export const PAYMENT_METHODS = ["razorpay", "upi", "cod"];
const METHOD_LABEL = { razorpay: "Razorpay", upi: "UPI", cod: "Cash on delivery" };

function cleanCustomer(raw = {}) {
  return {
    name: str(raw.name).slice(0, 120),
    phone: str(raw.phone).replace(/[^0-9+]/g, "").slice(0, 16),
    email: str(raw.email).slice(0, 160),
    address: str(raw.address).slice(0, 600),
    pincode: str(raw.pincode).replace(/[^0-9]/g, "").slice(0, 6),
  };
}

export function validateCheckout(body) {
  if (!body || typeof body !== "object") return "Request body is missing.";
  if (!PAYMENT_METHODS.includes(body.method)) return "Choose a payment method.";
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 20) return "Your cart is empty.";
  const c = cleanCustomer(body.customer);
  if (!c.name || c.phone.length < 10 || !c.address) return "Name, phone number and address are required.";
  return null;
}

export async function reserveOrder(tx, body) {
  const active = await tx.activeReservations();
  const skus = [...new Set(body.items.map((l) => str(l.sku)))];
  const items = await tx.itemsBySku(skus);
  const plan = planReservation(items, active, body.items, tx.now, body.method);
  if (!plan.ok) return { ok: false, unavailable: plan.unavailable };

  const n = Number(await tx.db.prepare("SELECT value FROM meta WHERE key = 'web_bill_no'").first("value")) + 1;
  tx.write("UPDATE meta SET value = ?1 WHERE key = 'web_bill_no'", String(n));
  const order = {
    id: uuid(),
    bill_no: `WEB-${n}`,
    method: body.method,
    status: "pending",
    amount: plan.amount,
    customer: cleanCustomer(body.customer),
    created_at: tx.now,
    expires_at: plan.expires_at,
  };
  tx.write(
    `INSERT INTO orders (id, bill_no, method, status, amount, customer, created_at, expires_at, updated_at)
     VALUES (?1, ?2, ?3, 'pending', ?4, ?5, ?6, ?7, ?6)`,
    order.id, order.bill_no, order.method, order.amount, JSON.stringify(order.customer), tx.now, order.expires_at
  );
  for (const line of plan.lines) {
    const r = { id: uuid(), order_id: order.id, sku: line.sku, qty: line.qty, unit_price: line.unit_price, expires_at: plan.expires_at, status: "active", created_at: tx.now };
    tx.write(
      `INSERT INTO reservations (id, order_id, sku, qty, unit_price, expires_at, status, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'active', ?7)`,
      r.id, r.order_id, r.sku, r.qty, r.unit_price, r.expires_at, r.created_at
    );
    tx.reservations.push(r);
    tx.event({ type: "reserved", sku: line.sku, payload: { order_id: order.id, bill_no: order.bill_no, qty: line.qty }, result: { item: tx.snapshot(items.get(line.sku)) } });
  }
  return { ok: true, order: { ...order, lines: plan.lines } };
}

async function loadOrder(tx, orderId) {
  const order = await tx.db.prepare("SELECT * FROM orders WHERE id = ?1").bind(orderId).first();
  if (!order) return null;
  const { results } = await tx.db.prepare("SELECT * FROM reservations WHERE order_id = ?1").bind(orderId).all();
  return { order: { ...order, customer: JSON.parse(order.customer || "{}") }, reservations: results };
}

// Called by the admin page (UPI received / COD delivered) and, in step 5, by
// the Razorpay webhook. Confirming twice is harmless.
export async function confirmOrder(tx, orderId, { paymentId = null } = {}) {
  const loaded = await loadOrder(tx, orderId);
  if (!loaded) return { ok: false, error: "Order not found." };
  const { order, reservations } = loaded;
  if (order.status === "paid") return { ok: true, order, already: true };
  if (order.status === "cancelled") return { ok: false, error: "That order was cancelled." };

  const all = await tx.activeReservations();
  const items = await tx.itemsBySku([...new Set(reservations.map((r) => r.sku))]);
  const plan = planConfirm(order, reservations, items, all, tx.now);

  for (const u of plan.reservationUpdates) tx.setReservationStatus(u.id, u.status);
  plan.sales.forEach(({ reservation: r, stock_applied }, i) => {
    const item = plan.items.get(r.sku);
    tx.putItem(item);
    const sale = {
      id: `${order.id}-${i}`,
      sale_id: order.id,
      bill_no: order.bill_no,
      source: "web",
      order_id: order.id,
      ts: tx.now,
      event: "Website",
      sku: r.sku,
      name: item.name,
      qty: r.qty,
      stock_applied,
      returned_qty: 0,
      unit_price: r.unit_price,
      cost_price: item.cost_price,
      payment_method: METHOD_LABEL[order.method],
      customer_name: order.customer.name,
      customer_phone: order.customer.phone,
      details: { category: item.category, type: item.type, cloth: item.cloth, color: item.color, border: item.border, print: item.print, size: item.size, lot: item.lot },
      status: "ok",
    };
    tx.putSale(sale);
    tx.event({ type: "sold", sku: r.sku, payload: { order_id: order.id }, result: { status: "applied", item: tx.snapshot(item), sale } });
  });
  const conflicts = plan.conflicts.map((c) => tx.conflict(c));
  tx.write(
    "UPDATE orders SET status = ?1, razorpay_payment_id = COALESCE(?2, razorpay_payment_id), updated_at = ?3 WHERE id = ?4",
    plan.status, paymentId, tx.now, order.id
  );
  return { ok: true, order: { ...order, status: plan.status }, conflicts };
}

export async function cancelOrder(tx, orderId) {
  const loaded = await loadOrder(tx, orderId);
  if (!loaded) return { ok: false, error: "Order not found." };
  const { order, reservations } = loaded;
  if (order.status === "paid") return { ok: false, error: "That order is already paid — record a return instead." };
  await tx.activeReservations();
  for (const u of planCancel(reservations)) {
    tx.setReservationStatus(u.id, u.status);
    const r = reservations.find((x) => x.id === u.id);
    tx.event({ type: "reservation_released", sku: r.sku, payload: { order_id: order.id }, result: { item: tx.snapshot(await tx.item(r.sku)) } });
  }
  tx.write("UPDATE orders SET status = 'cancelled', updated_at = ?1 WHERE id = ?2", tx.now, order.id);
  return { ok: true, order: { ...order, status: "cancelled" } };
}
