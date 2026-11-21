#!/usr/bin/env node
// One-time import of Stitchbook data (an "Export full database" file, or an
// older "Download backup" file) into the cloud database.
//
//   node scripts/import.mjs <export.json> [more.json…]            → local test database
//   node scripts/import.mjs <export.json> --remote                 → the real database (asks first)
//   node scripts/import.mjs <export.json> --sql-only               → just write the SQL file
//   add --persist-to=<dir> to use a throwaway local database folder
//
// Stock levels in the export already include the effect of past sales, so
// sales are stored as history and stock is NOT reduced again. The event log
// gets a matching `item_added` per item (with the stock it had before those
// sales) and a `sold` / `returned` event per sale, at their original times.
//
// The generated SQL holds your business data, so it goes to cloud/exports/,
// which is git-ignored.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeItem, normalizeSale } from "../../src/lib/helpers.js";

const CLOUD = join(dirname(fileURLToPath(import.meta.url)), "..");
const DB_NAME = "stitchbook";

const args = process.argv.slice(2);
const files = args.filter((a) => !a.startsWith("--"));
const remote = args.includes("--remote");
const sqlOnly = args.includes("--sql-only");
// For testing against a throwaway local database folder.
const persistTo = args.find((a) => a.startsWith("--persist-to="))?.split("=")[1];
if (!files.length) {
  console.error("Usage: node scripts/import.mjs <export.json> [--remote | --sql-only]");
  process.exit(1);
}

// ---------- Read & merge exports ----------

function readExport(path) {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  if (raw.kind === "raw-idb") {
    const byKey = Object.fromEntries((raw.records || []).map((r) => [r.key, r.value]));
    const pick = (k) => byKey[k] ?? raw.legacy?.[k] ?? [];
    return { inventory: pick("inventory"), sales: pick("sales") };
  }
  if (Array.isArray(raw.inventory) && Array.isArray(raw.sales)) return raw;
  throw new Error(`${path} isn't a Stitchbook export or backup.`);
}

const items = new Map();
const sales = new Map();
const problems = [];
for (const file of files) {
  const data = readExport(file);
  for (const raw of data.inventory) {
    const item = normalizeItem(raw);
    if (!item.sku) {
      problems.push(`${file}: an item has no SKU (${item.name})`);
      continue;
    }
    const prev = items.get(item.sku);
    if (prev && JSON.stringify({ ...prev, createdAt: 0 }) !== JSON.stringify({ ...item, createdAt: 0 })) {
      problems.push(`SKU ${item.sku} is different in two files — fix one of them first.`);
    }
    items.set(item.sku, item);
  }
  for (const raw of data.sales) {
    const s = normalizeSale(raw);
    if (!s.id || !s.sku || !s.timestamp) {
      problems.push(`${file}: a sale line is missing its id, SKU or time.`);
      continue;
    }
    sales.set(s.id, s);
  }
}
for (const s of sales.values()) {
  if (!items.has(s.sku)) problems.push(`Sale ${s.id} is for ${s.sku}, which isn't in the stock list.`);
}
if (problems.length) {
  console.error("Not importing — please sort these out first:\n  " + problems.join("\n  "));
  process.exit(1);
}

// ---------- Build SQL ----------

const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const row = (table, obj) => `INSERT INTO ${table} (${Object.keys(obj).join(", ")}) VALUES (${Object.values(obj).map(q).join(", ")});`;
const importedAt = new Date().toISOString();

// Pieces each SKU had before the exported sales (stock now + kept sales).
const soldKept = new Map();
for (const s of sales.values()) soldKept.set(s.sku, (soldKept.get(s.sku) || 0) + s.qty - s.returnedQty);

const toItemRow = (i, quantity) => ({
  sku: i.sku,
  name: i.name,
  category: i.category,
  type: i.type,
  cloth: i.cloth,
  color: i.color,
  border: i.border,
  print: i.print,
  size: i.size,
  lot: i.lot,
  cost_price: i.costPrice,
  selling_price: i.sellingPrice,
  quantity,
  website_visible: 0,
  description: "",
  image_url: "",
  archived: 0,
  created_at: i.createdAt,
  updated_at: importedAt,
});

const statements = [];
const timeline = [];
const running = new Map();

for (const i of items.values()) {
  statements.push(row("items", toItemRow(i, i.quantity)));
  const start = i.quantity + (soldKept.get(i.sku) || 0);
  running.set(i.sku, start);
  timeline.push({ at: i.createdAt, order: 0, kind: "item", i, start });
}
for (const s of sales.values()) {
  const details = { category: s.category, type: s.type, cloth: s.cloth, color: s.color, border: s.border, print: s.print, size: s.size, lot: s.lot };
  const saleRow = {
    id: s.id,
    sale_id: s.saleId,
    bill_no: s.billNo ? String(s.billNo) : null,
    source: "import",
    device_id: null,
    order_id: null,
    ts: s.timestamp,
    event: s.event,
    sku: s.sku,
    name: s.name || "",
    qty: s.qty,
    stock_applied: s.qty,
    returned_qty: s.returnedQty,
    unit_price: s.unitPrice,
    cost_price: s.costPrice,
    discount: s.discount,
    payment_method: s.paymentMethod,
    customer_name: s.customerName || "",
    customer_phone: s.customerPhone || "",
    note: s.note || "",
    details: JSON.stringify(details),
    status: "ok",
  };
  statements.push(row("sales", saleRow));
  timeline.push({ at: s.timestamp, order: 1, kind: "sold", s, saleRow });
  (s.returns || []).forEach((r, n) => {
    const rid = `${s.id}-return-${n}`;
    statements.push(row("returns", { id: rid, sale_line_id: s.id, qty: r.qty, ts: r.at, device_id: null }));
    timeline.push({ at: r.at, order: 2, kind: "returned", s, r, rid });
  });
  // Older builds counted returns without keeping a `returns` list.
  const listed = (s.returns || []).reduce((n, r) => n + r.qty, 0);
  if (s.returnedQty > listed) {
    const rid = `${s.id}-return-legacy`;
    const r = { qty: s.returnedQty - listed, at: s.timestamp };
    statements.push(row("returns", { id: rid, sale_line_id: s.id, qty: r.qty, ts: r.at, device_id: null }));
    timeline.push({ at: r.at, order: 2, kind: "returned", s, r, rid });
  }
}

// History events, oldest first, each with the item as it was afterwards.
timeline.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.order - b.order));
const event = (e) => statements.push(row("events", { ...e, device_id: "import", client_ts: e.client_ts, server_ts: importedAt }));
for (const t of timeline) {
  if (t.kind === "item") {
    const snap = { ...toItemRow(t.i, t.start), held: 0 };
    event({ id: `import-item-${t.i.sku}`, type: "item_added", sku: t.i.sku, payload: JSON.stringify({ sku: t.i.sku, quantity: t.start, imported: true }), result: JSON.stringify({ status: "applied", item: snap }), client_ts: t.at });
  } else {
    const sku = t.s.sku;
    const qty = running.get(sku) + (t.kind === "sold" ? -t.s.qty : t.r.qty);
    running.set(sku, qty);
    const snap = { ...toItemRow(items.get(sku), qty), held: 0 };
    if (t.kind === "sold") {
      event({ id: `import-sold-${t.s.id}`, type: "sold", sku, payload: JSON.stringify({ imported: true }), result: JSON.stringify({ status: "applied", item: snap, sale: { ...t.saleRow, details: JSON.parse(t.saleRow.details) } }), client_ts: t.at });
    } else {
      event({ id: `import-${t.rid}`, type: "returned", sku, payload: JSON.stringify({ sale_line_id: t.s.id, qty: t.r.qty, imported: true }), result: JSON.stringify({ status: "applied", qty: t.r.qty, item: snap }), client_ts: t.at });
    }
  }
}
for (const [sku, qty] of running) {
  if (qty !== items.get(sku).quantity) throw new Error(`Internal check failed for ${sku}: history ends at ${qty}, stock is ${items.get(sku).quantity}.`);
}

const totals = {
  items: items.size,
  pieces: [...items.values()].reduce((n, i) => n + i.quantity, 0),
  sales: sales.size,
  returns: statements.filter((s) => s.startsWith("INSERT INTO returns")).length,
  events: statements.filter((s) => s.startsWith("INSERT INTO events")).length,
};

mkdirSync(join(CLOUD, "exports"), { recursive: true });
const sqlPath = join(CLOUD, "exports", `import-${importedAt.replace(/[:.]/g, "-")}.sql`);
writeFileSync(sqlPath, statements.join("\n") + "\n");
console.log(`Prepared: ${totals.items} items (${totals.pieces} pieces in stock), ${totals.sales} sale lines, ${totals.returns} returns, ${totals.events} history events.`);
console.log(`SQL file: ${sqlPath}`);
if (sqlOnly) process.exit(0);

// ---------- Run it ----------

const target = remote ? "--remote" : "--local";
const extra = persistTo && !remote ? ["--persist-to", persistTo] : [];
const wrangler = (...a) => execFileSync("npx", ["wrangler", "d1", "execute", DB_NAME, target, ...extra, ...a], { cwd: CLOUD, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const query = (sql) => JSON.parse(wrangler("--json", "--command", sql))[0].results;

const existing = query("SELECT (SELECT COUNT(*) FROM items) AS items, (SELECT COUNT(*) FROM sales) AS sales")[0];
if (existing.items || existing.sales) {
  console.error(`The ${remote ? "REAL" : "local"} database already has ${existing.items} items and ${existing.sales} sales. The import only runs on an empty database — nothing was changed.`);
  process.exit(1);
}

if (remote) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`Import into the REAL cloud database? Type "import" to continue: `);
  rl.close();
  if (answer.trim() !== "import") {
    console.log("Cancelled — nothing was changed.");
    process.exit(0);
  }
}

console.log(`Importing into the ${remote ? "real" : "local test"} database…`);
wrangler("--file", sqlPath, "--yes");

// ---------- Check ----------

const after = query(
  "SELECT (SELECT COUNT(*) FROM items) AS items, (SELECT COALESCE(SUM(quantity), 0) FROM items) AS pieces, (SELECT COUNT(*) FROM sales) AS sales, (SELECT COUNT(*) FROM returns) AS returns, (SELECT COUNT(*) FROM events) AS events"
)[0];
const ok = ["items", "pieces", "sales", "returns", "events"].every((k) => after[k] === totals[k]);
console.log(`In the database now: ${after.items} items (${after.pieces} pieces), ${after.sales} sale lines, ${after.returns} returns, ${after.events} events.`);
console.log(ok ? "✅ Everything matches the export." : "❌ Counts don't match the export — tell Claude before using the cloud data.");
process.exit(ok ? 0 : 1);
