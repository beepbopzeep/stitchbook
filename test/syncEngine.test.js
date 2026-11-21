// The background sync engine (src/lib/sync.js) against an in-memory fake of
// the website's /api/stitchbook, with a fake IndexedDB.
import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.window = Object.assign(new EventTarget(), { indexedDB: globalThis.indexedDB });

// ---------- fake server ----------
const server = {
  down: false,
  revoked: false,
  pushSizes: [],
  received: [],
  events: [],
  conflicts: [],
  addEvent(result) {
    this.events.push({ seq: this.events.length + 1, id: crypto.randomUUID(), type: "x", server_ts: new Date().toISOString(), result });
  },
};
const API = "https://store.test/api/stitchbook";
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
globalThis.fetch = async (url, opts = {}) => {
  if (server.down) throw new TypeError("Failed to fetch");
  const u = new URL(url);
  const path = u.pathname.replace("/api/stitchbook", "");
  if (path === "/pair") {
    const b = JSON.parse(opts.body);
    if (b.code !== "GOOD-CODE") return json({ error: "That code is wrong, used or expired." }, 400);
    server.revoked = false;
    return json({ device: { id: "dev1", name: b.name, platform: "mac", bill_prefix: "MAC" }, key: "secret-key", lastBillNo: 4 });
  }
  if (opts.headers?.Authorization !== "Bearer secret-key" || server.revoked) return json({ error: "Not connected", code: "device_revoked" }, 401);
  if (path === "/sync/push") {
    const { events } = JSON.parse(opts.body);
    server.pushSizes.push(events.length);
    const results = events.map((e) => {
      server.received.push(e);
      if (e.type === "sold" && e.data.line.sku === "DUP") {
        server.conflicts.push({ id: `c${server.conflicts.length}`, kind: "oversold", message: "sold twice" });
        return { id: e.id, status: "conflict" };
      }
      if (e.type === "returned" && e.data.qty > 5) return { id: e.id, status: "rejected", message: "Nothing left to return." };
      return { id: e.id, status: "applied" };
    });
    return json({ results });
  }
  if (path === "/sync/pull") {
    const since = Number(u.searchParams.get("since"));
    return json({ events: server.events.filter((e) => e.seq > since), lastSeq: server.events.length || since, more: false });
  }
  if (path === "/sync/snapshot") return json({ lastSeq: server.events.length, items: [], sales: [], returns: [] });
  if (path === "/device/me") return json({ device: { id: "dev1" }, lastBillNo: 4 });
  if (path === "/device/disconnect") return json({ ok: true });
  if (path === "/sync/conflicts") return json({ conflicts: server.conflicts });
  if (path.startsWith("/sync/conflicts/")) {
    server.conflicts = server.conflicts.filter((c) => !path.includes(c.id));
    return json({ ok: true });
  }
  return json({ error: "not found" }, 404);
};

const { sync } = await import("../src/lib/sync.js");
const m = await import("../src/lib/syncMapping.js");
const { normalizeItem, normalizeSale } = await import("../src/lib/helpers.js");

let inventory = [];
let sales = [];
const applied = [];
await sync.start(
  async (events, pending) => {
    applied.push(events.length);
    const out = m.mergeCloudEvents(inventory, sales, events, pending);
    if (out) ({ inventory, sales } = out);
  },
  async (items, pending) => {
    inventory = m.mergeCloudItems(inventory, items, pending);
  },
);

// The engine may already be mid-sync (it starts one right after pairing): wait it out.
const idle = async () => {
  while (sync.running) await new Promise((r) => setTimeout(r, 5));
};
const syncNow = async () => {
  await idle();
  await sync.syncNow();
  await idle();
};

const line = (sku, n) =>
  normalizeSale({ id: crypto.randomUUID(), saleId: crypto.randomUUID(), billNo: `MAC-${n}`, timestamp: new Date().toISOString(), sku, qty: 1, unitPrice: 1000 });

test("a wrong code leaves the laptop unpaired", async () => {
  await assert.rejects(sync.pair({ apiUrl: API, code: "BAD", name: "Mac" }), /wrong, used or expired/);
  assert.equal(sync.getState().connection, null);
});

test("pairing stores the device and carries on bill numbers", async () => {
  const out = await sync.pair({ apiUrl: API + "/", code: "GOOD-CODE", name: "Mac" });
  await sync.finishPairing(out.snapshot);
  assert.equal(out.lastBillNo, 4);
  assert.equal(sync.getState().connection.prefix, "MAC");
  assert.equal(sync.getState().connection.apiUrl, API, "trailing slash removed");
});

test("offline: changes queue up; online: sent in batches of at most 8, in order", async () => {
  server.down = true;
  const lines = Array.from({ length: 19 }, (_, i) => line("AK1", 10 + i));
  await sync.enqueue(lines.map(m.soldEvent));
  await syncNow();
  assert.equal(sync.getState().status, "offline");
  assert.equal(sync.getState().pending, 19);

  server.down = false;
  server.pushSizes = [];
  server.received = [];
  await syncNow();
  assert.equal(sync.getState().status, "synced");
  assert.equal(sync.getState().pending, 0);
  assert.deepEqual(server.pushSizes, [8, 8, 3]);
  assert.deepEqual(server.received.map((e) => e.data.line.bill_no), lines.map((l) => l.billNo), "oldest first");
});

test("a double sale comes back as a conflict the laptop can see and resolve", async () => {
  await sync.enqueue([m.soldEvent(line("DUP", 50))]);
  await syncNow();
  assert.equal(sync.getState().conflicts.length, 1);
  await sync.resolveConflict(sync.getState().conflicts[0].id, "checked");
  assert.equal(sync.getState().conflicts.length, 0);
});

test("a change the server refuses is removed from the queue and listed", async () => {
  await sync.enqueue([m.returnedEvent("some-line", 9)]);
  await syncNow();
  assert.equal(sync.getState().pending, 0);
  assert.match(sync.getState().rejected[0].message, /Nothing left/);
});

test("changes made elsewhere are pulled and saved", async () => {
  server.addEvent({ item: { sku: "AKW1", name: "Web saree", quantity: 2, held: 1, cost_price: 0, selling_price: 3000, archived: 0, created_at: "2026-11-01T00:00:00Z" } });
  await syncNow();
  const it = inventory.find((i) => i.sku === "AKW1");
  assert.equal(it.quantity, 2);
  assert.equal(it.held, 1);
});

test("disconnected from the admin page: shows revoked, keeps unsent changes for re-pairing", async () => {
  server.revoked = true;
  inventory = [...inventory, normalizeItem({ sku: "NEW1", type: "Saree", sellingPrice: 100, quantity: 1 })];
  await sync.enqueue([m.itemAddedEvent(inventory.at(-1))]);
  await syncNow();
  assert.equal(sync.getState().status, "revoked");
  assert.equal(sync.getState().pending, 1);

  await idle();
  await sync.disconnect({ keepOutbox: true });
  assert.equal(sync.getState().pending, 1);
  server.received = [];
  const out = await sync.pair({ apiUrl: API, code: "GOOD-CODE", name: "Mac" });
  await sync.finishPairing(out.snapshot);
  assert.equal(server.received[0]?.type, "item_added", "kept change sent before the snapshot");
  assert.equal(sync.getState().pending, 0);
});

test("disconnect from the app forgets the key and the queue", async () => {
  server.down = true;
  await sync.enqueue([m.stockAdjustedEvent("AKW1", 1)]);
  await idle();
  await sync.disconnect();
  assert.equal(sync.getState().connection, null);
  assert.equal(sync.getState().pending, 0);
  server.down = false;
});
