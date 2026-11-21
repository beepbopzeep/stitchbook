// Translation between the app's data and the cloud's, and turning edits into events.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  billLabel,
  fromSnapshot,
  itemEditEvents,
  mergeCloudEvents,
  mergeCloudItems,
  pendingKeys,
  saleFromCloud,
  soldEvent,
} from "../src/lib/syncMapping.js";
import { normalizeItem, normalizeSale } from "../src/lib/helpers.js";

const cloudItem = (sku, quantity, extra = {}) => ({
  sku, name: `Item ${sku}`, category: "Saree", type: "", cloth: "Silk", color: "Red", border: "", print: "", size: "", lot: "",
  cost_price: 1000, selling_price: 2500, quantity, held: 0, archived: 0, created_at: "2026-10-01T00:00:00Z", ...extra,
});
const local = (sku, quantity, extra = {}) => normalizeItem({ sku, name: `Item ${sku}`, type: "", category: "Saree", sellingPrice: 2500, costPrice: 1000, quantity, ...extra });
const none = { skus: new Set(), lines: new Set() };

test("an edit becomes item_updated / price_changed / stock_adjusted (as a difference)", () => {
  const before = local("AK1", 3);
  const after = { ...before, color: "Blue", sellingPrice: 2800, quantity: 5 };
  const events = itemEditEvents(before, after);
  assert.deepEqual(events.map((e) => e.type), ["item_updated", "price_changed", "stock_adjusted"]);
  assert.deepEqual(events[0].data.fields, { color: "Blue" });
  assert.equal(events[2].data.delta, 2);
  assert.equal(itemEditEvents(before, { ...before }).length, 0, "no change, no event");
});

test("a sale line keeps its bill number and details", () => {
  const line = normalizeSale({ id: "l1", saleId: "s1", billNo: "MAC-7", timestamp: "2026-11-01T10:00:00Z", sku: "AK1", qty: 1, unitPrice: 2500, type: "Long", category: "Kurti" });
  const e = soldEvent(line);
  assert.equal(e.type, "sold");
  assert.equal(e.data.line.bill_no, "MAC-7");
  assert.equal(e.data.line.details.category, "Kurti");
});

test("pulled events update stock, add other laptops' sales, and drop voided lines", () => {
  const inv = [local("AK1", 1), local("AK2", 2)];
  const sale = { id: "w1", sale_id: "w", bill_no: "WEB-AK123", source: "web", ts: "2026-11-02T00:00:00Z", sku: "AK2", name: "x", qty: 1, returned_qty: 0, unit_price: 2500, cost_price: 1000, discount: 0, payment_method: "UPI", details: {}, status: "ok" };
  let out = mergeCloudEvents(inv, [], [{ result: { item: cloudItem("AK2", 1), sale } }], none);
  assert.equal(out.inventory.find((i) => i.sku === "AK2").quantity, 1);
  assert.equal(out.sales[0].billNo, "WEB-AK123");
  out = mergeCloudEvents(out.inventory, out.sales, [{ result: { sale: { ...sale, status: "voided" } } }], none);
  assert.equal(out.sales.length, 0);
  out = mergeCloudEvents(out.inventory, [], [{ result: { item: cloudItem("AK1", 1, { archived: 1 }) } }], none);
  assert.equal(out.inventory.some((i) => i.sku === "AK1"), false, "archived items leave the stock list");
});

test("pulled data never overwrites a change that hasn't been sent yet", () => {
  const inv = [local("AK1", 0)]; // sold here, not sent yet
  const pending = pendingKeys([{ type: "sold", data: { line: { id: "l9", sku: "AK1" } } }]);
  assert.equal(mergeCloudEvents(inv, [], [{ result: { item: cloudItem("AK1", 1) } }], pending), null);
});

test("a return made elsewhere gets a dated entry", () => {
  const prev = saleFromCloud({ id: "l1", sale_id: "s", ts: "2026-11-01T00:00:00Z", sku: "AK1", qty: 1, returned_qty: 0, unit_price: 1, cost_price: 0, discount: 0 });
  const out = mergeCloudEvents([], [prev], [{ server_ts: "2026-11-05T00:00:00Z", result: { sale: { id: "l1", sale_id: "s", ts: "2026-11-01T00:00:00Z", sku: "AK1", qty: 1, returned_qty: 1, unit_price: 1, cost_price: 0, discount: 0, status: "ok" } } }], none);
  assert.deepEqual(out.sales[0].returns, [{ at: "2026-11-05T00:00:00Z", qty: 1 }]);
});

test("stock refresh: cloud wins except for unsent changes; removed SKUs go", () => {
  const inv = [local("AK1", 9), local("AK2", 0), local("GONE", 1)];
  const pending = { skus: new Set(["AK2"]), lines: new Set() };
  const out = mergeCloudItems(inv, [cloudItem("AK1", 1), cloudItem("AK2", 1), cloudItem("NEW", 4)], pending);
  assert.equal(out.find((i) => i.sku === "AK1").quantity, 1);
  assert.equal(out.find((i) => i.sku === "AK2").quantity, 0, "unsent change kept");
  assert.ok(out.some((i) => i.sku === "NEW"));
  assert.equal(out.some((i) => i.sku === "GONE"), false);
});

test("snapshot: held pieces kept, returns attached, voided lines skipped", () => {
  const snap = {
    items: [cloudItem("AK1", 2, { held: 1 }), cloudItem("OLD", 1, { archived: 1 })],
    sales: [
      { id: "l1", sale_id: "s", bill_no: null, ts: "2026-10-16T00:00:00Z", sku: "AK1", qty: 1, returned_qty: 1, unit_price: 1, cost_price: 0, discount: 0, status: "ok" },
      { id: "l2", sale_id: "s", bill_no: "3", ts: "2026-10-16T00:00:00Z", sku: "AK1", qty: 1, returned_qty: 0, unit_price: 1, cost_price: 0, discount: 0, status: "voided" },
    ],
    returns: [{ sale_line_id: "l1", qty: 1, ts: "2026-10-20T00:00:00Z" }],
  };
  const { inventory, sales } = fromSnapshot(snap);
  assert.equal(inventory.length, 1);
  assert.equal(inventory[0].held, 1);
  assert.equal(sales.length, 1);
  assert.deepEqual(sales[0].returns, [{ at: "2026-10-20T00:00:00Z", qty: 1 }]);
});

test("bill labels", () => {
  assert.equal(billLabel(12), "#12");
  assert.equal(billLabel("12"), "#12");
  assert.equal(billLabel("MAC-4"), "MAC-4");
  assert.equal(billLabel(null), "—");
});
