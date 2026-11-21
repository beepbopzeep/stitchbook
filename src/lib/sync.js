// Background sync with the Stitchbook cloud API.
//
// Local first: every change is saved on this laptop and its event is put in
// the outbox (IndexedDB). This engine sends the outbox when it can, then
// pulls everything that happened elsewhere. It checks every 30 seconds, when
// the internet comes back, and shortly after each change.

import { useSyncExternalStore } from "react";
import { addToOutbox, clearOutbox, countOutbox, readOutbox, readSyncMeta, removeFromOutbox, writeSyncMeta } from "./storage.js";
import { pendingKeys } from "./syncMapping.js";

// The website (alankritha.in) hosts the sync API. VITE_SYNC_API_URL overrides it for testing.
export const DEFAULT_API_URL = import.meta.env?.VITE_SYNC_API_URL || "https://alankritha.in/api/stitchbook";
const POLL_MS = 30_000;
const MAX_BACKOFF_MS = 5 * 60_000;
// The website may make at most 50 database queries per request; each event costs a few.
const PUSH_BATCH = 8;
// Full stock refresh, as a safety net in case an update was ever missed.
const REFRESH_ITEMS_MS = 6 * 60 * 60_000;
const REQUEST_TIMEOUT_MS = 20_000;

class SyncError extends Error {
  constructor(message, { code = "", offline = false } = {}) {
    super(message);
    this.code = code;
    this.offline = offline;
  }
}

function detectPlatform() {
  const p = (navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || "").toLowerCase();
  if (p.includes("mac")) return "mac";
  if (p.includes("win")) return "win";
  return "other";
}

class SyncEngine {
  constructor() {
    this.state = {
      ready: false,
      connection: null, // { deviceId, name, platform, prefix, apiUrl } (the key is kept out of state)
      status: "off", // off | syncing | synced | offline | error | revoked
      pending: 0,
      lastSyncAt: null,
      error: "",
      conflicts: [],
      rejected: [], // recent events the server refused (shown in Settings)
    };
    this.listeners = new Set();
    this.key = null;
    this.timer = null;
    this.running = false;
    this.again = false;
    this.failures = 0;
    this.applyRemote = null;
    this.applyItems = null;
    this.lastItemsRefresh = 0;
  }

  // ---------- state for React ----------

  subscribe = (fn) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = () => this.state;

  set(partial) {
    this.state = { ...this.state, ...partial };
    this.listeners.forEach((fn) => fn());
  }

  // ---------- lifecycle ----------

  // `applyRemote(events, pending)` must save pulled changes locally and
  // resolve once they're on disk — only then does the pull cursor move on.
  // `applyItems(items, pending)` replaces local stock levels with the cloud's.
  async start(applyRemote, applyItems) {
    this.applyRemote = applyRemote;
    this.applyItems = applyItems;
    if (this.started) return;
    this.started = true;
    const saved = await readSyncMeta("connection");
    const pending = await countOutbox();
    if (saved?.key) {
      this.key = saved.key;
      const connection = { ...saved };
      delete connection.key;
      delete connection.revoked;
      this.set({ ready: true, connection, pending, status: saved.revoked ? "revoked" : "syncing" });
      if (!saved.revoked) this.schedule(500);
    } else {
      this.set({ ready: true, pending });
    }
    window.addEventListener("online", () => this.schedule(500));
    window.addEventListener("offline", () => this.state.connection && this.set({ status: "offline" }));
  }

  schedule(ms) {
    clearTimeout(this.timer);
    if (!this.state.connection || this.state.status === "revoked") return;
    this.timer = setTimeout(() => this.syncNow(), ms);
  }

  // ---------- local changes ----------

  async enqueue(events) {
    if (!this.state.connection || !events.length) return;
    await addToOutbox(events);
    this.set({ pending: await countOutbox() });
    this.schedule(1500);
  }

  // ---------- network ----------

  async request(method, path, body, { auth = true, apiUrl = this.state.connection?.apiUrl } = {}) {
    if (!apiUrl) throw new SyncError("No server address set.");
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(apiUrl.replace(/\/+$/, "") + path, {
        method,
        headers: { "Content-Type": "application/json", ...(auth && this.key ? { Authorization: `Bearer ${this.key}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch {
      throw new SyncError("Can't reach the cloud — no internet?", { offline: true });
    } finally {
      clearTimeout(t);
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new SyncError(json.error || `Server error (${res.status})`, { code: json.code || "" });
    return json;
  }

  // ---------- the sync round ----------

  async syncNow() {
    if (!this.state.connection || this.state.status === "revoked") return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    clearTimeout(this.timer);
    if (navigator.onLine === false) {
      this.set({ status: "offline" });
      this.running = false;
      this.schedule(POLL_MS);
      return;
    }
    this.set({ status: "syncing" });
    try {
      const sentAll = await this.push();
      if (sentAll) await this.pull();
      if (sentAll && Date.now() - this.lastItemsRefresh > REFRESH_ITEMS_MS) await this.refreshItems();
      await this.refreshConflicts();
      this.failures = 0;
      this.set({ status: "synced", lastSyncAt: new Date().toISOString(), error: "", pending: await countOutbox() });
    } catch (err) {
      this.failures += 1;
      if (err.code === "device_revoked") {
        await this.markRevoked();
      } else {
        this.set({ status: err.offline ? "offline" : "error", error: err.message, pending: await countOutbox() });
      }
    } finally {
      this.running = false;
    }
    if (this.again) {
      this.again = false;
      this.schedule(200);
    } else {
      this.schedule(Math.min(MAX_BACKOFF_MS, POLL_MS * 2 ** Math.max(0, this.failures - 1)));
    }
  }

  // Sends the outbox oldest first. Returns true when it's empty.
  async push() {
    for (;;) {
      const batch = await readOutbox(PUSH_BATCH);
      if (!batch.length) return true;
      const { results } = await this.request("POST", "/sync/push", { events: batch.map((b) => b.event) });
      const byId = new Map(results.map((r) => [r.id, r]));
      const done = [];
      const rejected = [];
      for (const row of batch) {
        const r = byId.get(row.event.id);
        if (!r) continue;
        done.push(row.n);
        if (r.status === "rejected" || r.status === "invalid") rejected.push({ at: new Date().toISOString(), type: row.event.type, message: r.message });
      }
      if (!done.length) return false;
      await removeFromOutbox(done);
      this.set({ pending: await countOutbox(), rejected: [...rejected, ...this.state.rejected].slice(0, 20) });
      if (done.length < batch.length) return false;
    }
  }

  async pull() {
    let since = (await readSyncMeta("cursor")) || 0;
    for (;;) {
      const { events, lastSeq, more } = await this.request("GET", `/sync/pull?since=${since}`);
      if (events.length) {
        const pending = pendingKeys((await readOutbox(1000)).map((b) => b.event));
        await this.applyRemote?.(events, pending);
      }
      since = lastSeq;
      await writeSyncMeta("cursor", since);
      if (!more) return;
    }
  }

  async refreshItems() {
    const { items } = await this.request("GET", "/sync/snapshot?only=items");
    const pending = pendingKeys((await readOutbox(1000)).map((b) => b.event));
    await this.applyItems?.(items, pending);
    this.lastItemsRefresh = Date.now();
  }

  async refreshConflicts() {
    const { conflicts } = await this.request("GET", "/sync/conflicts");
    this.set({ conflicts });
  }

  async resolveConflict(id, resolution) {
    await this.request("POST", `/sync/conflicts/${encodeURIComponent(id)}/resolve`, { resolution });
    await this.refreshConflicts();
  }

  async markRevoked() {
    const saved = await readSyncMeta("connection");
    if (saved) await writeSyncMeta("connection", { ...saved, revoked: true });
    this.set({ status: "revoked", error: "This laptop was disconnected from the cloud.", pending: await countOutbox() });
  }

  // ---------- pairing ----------

  // Step 1: exchange the one-time code for a device key. Step 2 (in the
  // app): replace local data with `snapshot`. Step 3: finishPairing().
  async pair({ apiUrl, code, name }) {
    const url = apiUrl.trim().replace(/\/+$/, "");
    const platform = detectPlatform();
    const out = await this.request("POST", "/pair", { code, name, platform }, { auth: false, apiUrl: url });
    this.key = out.key;
    const connection = { deviceId: out.device.id, name: out.device.name, platform: out.device.platform, prefix: out.device.bill_prefix, apiUrl: url };
    await writeSyncMeta("connection", { ...connection, key: out.key });
    await writeSyncMeta("cursor", 0);
    this.set({ connection, status: "syncing", error: "", conflicts: [] });
    try {
      // Anything left in the outbox from before a disconnect goes first, so
      // it's in the snapshot.
      await this.push();
      const snapshot = await this.request("GET", "/sync/snapshot");
      const me = await this.request("GET", "/device/me");
      return { snapshot, lastBillNo: me.lastBillNo };
    } catch (err) {
      // Half-paired is worse than not paired: undo and let the person retry.
      await this.disconnect({ keepOutbox: true });
      throw err;
    }
  }

  async finishPairing(snapshot) {
    await writeSyncMeta("cursor", snapshot.lastSeq);
    this.lastItemsRefresh = Date.now();
    this.syncNow();
  }

  // keepOutbox: unsent changes stay and go out after the next pairing.
  async disconnect({ keepOutbox = false } = {}) {
    try {
      if (this.state.status !== "revoked") await this.request("POST", "/device/disconnect");
    } catch {
      // Offline: the key is forgotten here anyway; remove the laptop from the admin page too.
    }
    clearTimeout(this.timer);
    this.key = null;
    if (!keepOutbox) await clearOutbox();
    await writeSyncMeta("connection", null);
    await writeSyncMeta("cursor", null);
    this.set({ connection: null, status: "off", pending: await countOutbox(), error: "", conflicts: [], rejected: [], lastSyncAt: null });
  }
}

export const sync = new SyncEngine();

export function useSync() {
  return useSyncExternalStore(sync.subscribe, sync.getState);
}
