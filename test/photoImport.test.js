// "Import sale photos": matching labels to SKUs, flagging rows, making bills.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBills, buildSkuIndex, discounted, hasBlocking, matchBarcodeValue, matchOcrText, rowIssues, sortRows } from "../src/lib/photoImport.js";
import { normalizeItem } from "../src/lib/helpers.js";

const item = (sku, quantity = 1, extra = {}) => normalizeItem({ sku, type: "Saree", cloth: "Silk", sellingPrice: 2000, costPrice: 1000, quantity, ...extra });
const inventory = [item("SAR-001"), item("SAR-002"), item("AKW0012", 3), item("KUR-010", 0), item("DUP-7", 1, { held: 1 })];
const index = buildSkuIndex(inventory);

test("a barcode matches its SKU exactly, ignoring case and punctuation", () => {
  assert.equal(matchBarcodeValue("SAR-001", index), "SAR-001");
  assert.equal(matchBarcodeValue("sar001", index), "SAR-001");
  assert.equal(matchBarcodeValue("8901234567890", index), null, "a maker's barcode isn't one of ours");
});

test("OCR text finds the SKU, even with look-alike letters or split words", () => {
  assert.deepEqual(matchOcrText("ALANKRITHA\nSAR-002\n₹2,000", index), [{ sku: "SAR-002", confidence: "text" }]);
  assert.deepEqual(matchOcrText("AKWOO12", index), [{ sku: "AKW0012", confidence: "text" }], "O read instead of 0");
  assert.deepEqual(matchOcrText("AKW 0012", index), [{ sku: "AKW0012", confidence: "text" }], "split by a space");
  assert.deepEqual(matchOcrText("SAR - 001", index), [{ sku: "SAR-001", confidence: "text" }]);
});

test("OCR one character off is only a guess, and only when unambiguous", () => {
  assert.deepEqual(matchOcrText("AKW0013", index), [{ sku: "AKW0012", confidence: "guess" }]);
  // SAR-003 is one off from both SAR-001 and SAR-002 — don't pick one.
  assert.deepEqual(matchOcrText("SAR-003", index), []);
  assert.deepEqual(matchOcrText("nothing useful here", index), []);
});

test("quick discounts round to ₹10", () => {
  assert.equal(discounted(2000, 10), 1800);
  assert.equal(discounted(1450, 10), 1310);
  assert.equal(discounted(999, 20), 800);
});

const row = (id, sku, extra = {}) => ({ id, sku, readStatus: sku ? "ok" : "unreadable", photoIndex: id, fileKey: `f${id}`, takenAt: `2026-11-20T10:0${id}:00Z`, soldPrice: 2000, ...extra });
const codes = (issues, id) => (issues.get(id) || []).map((i) => i.code);

test("rows are flagged: unreadable, unknown, already sold, repeat, over stock, same file", () => {
  const rows = [
    row(1, ""),
    row(2, "XYZ-999"),
    row(3, "KUR-010"),
    row(4, "SAR-001"),
    row(5, "SAR-001"),
    row(6, "AKW0012"),
    row(7, "AKW0012"),
    row(8, "SAR-002", { fileKey: "f4" }),
  ];
  const issues = rowIssues(rows, inventory);
  assert.deepEqual(codes(issues, 1), ["unreadable"]);
  assert.deepEqual(codes(issues, 2), ["unknown"]);
  assert.deepEqual(codes(issues, 3), ["soldout"]);
  assert.deepEqual(codes(issues, 4), []);
  assert.deepEqual(codes(issues, 5), ["overstock"], "only 1 in stock");
  assert.deepEqual(codes(issues, 6), []);
  assert.deepEqual(codes(issues, 7), ["repeat"], "3 in stock, but ask if it's the same photo twice");
  assert.deepEqual(codes(issues, 8), ["samefile"]);
  assert.equal(hasBlocking(issues), true);
});

test("confirmed repeats, confirmed guesses and website holds don't block", () => {
  const rows = [row(1, "AKW0012"), row(2, "AKW0012", { repeatOk: true }), row(3, "SAR-002", { confidence: "guess", confirmed: true }), row(4, "DUP-7")];
  const issues = rowIssues(rows, inventory);
  assert.deepEqual(codes(issues, 2), []);
  assert.deepEqual(codes(issues, 3), []);
  assert.deepEqual(codes(issues, 4), ["held"]);
  assert.equal(hasBlocking(issues), false);
  assert.equal(hasBlocking(rowIssues([row(1, "SAR-001", { confidence: "guess" })], inventory)), true, "an unconfirmed guess blocks");
});

test("several barcodes from one photo are not flagged as the same file", () => {
  const rows = [row(1, "SAR-001", { fileKey: "x", photoIndex: 0 }), row(2, "SAR-002", { fileKey: "x", photoIndex: 0, subIndex: 1 })];
  assert.equal(hasBlocking(rowIssues(rows, inventory)), false);
});

test("bills: one per row, or joined to the row above; price as entered", () => {
  const rows = [
    row(1, "SAR-001", { soldPrice: 1800, paymentMethod: "UPI" }),
    row(2, "SAR-002", { soldPrice: "1500", joinPrevious: true, paymentMethod: "Cash" }),
    row(3, "AKW0012", { paymentMethod: "Cash" }),
    row(4, "AKW0012", { joinPrevious: true }),
  ];
  const bills = buildBills(rows, inventory, { event: "Flea market" });
  assert.equal(bills.length, 2);
  assert.equal(bills[0].paymentMethod, "UPI", "a joined bill takes the first piece's payment");
  assert.equal(bills[0].timestamp, rows[0].takenAt);
  assert.deepEqual(bills[0].lines.map((l) => [l.sku, l.unitPrice, l.qty]), [["SAR-001", 1800], ["SAR-002", 1500]].map(([s, p]) => [s, p, 1]));
  assert.equal(bills[0].lines[0].listPrice, 2000);
  assert.equal(bills[0].lines[0].costPrice, 1000);
  assert.deepEqual(bills[1].lines.map((l) => [l.sku, l.qty]), [["AKW0012", 2]], "same SKU and price on one bill becomes qty 2");
  assert.equal(bills[1].event, "Flea market");
});

test("rows sort by photo time, labels from one photo stay together", () => {
  const sorted = sortRows([
    row(1, "A", { takenAt: "2026-11-20T12:00:00Z", photoIndex: 0 }),
    row(2, "B", { takenAt: "2026-11-20T09:00:00Z", photoIndex: 1, subIndex: 1 }),
    row(3, "C", { takenAt: "2026-11-20T09:00:00Z", photoIndex: 1, subIndex: 0 }),
  ]);
  assert.deepEqual(sorted.map((r) => r.id), [3, 2, 1]);
});
