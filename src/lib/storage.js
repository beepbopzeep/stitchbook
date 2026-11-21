// Offline storage backed by IndexedDB.
// A single connection is reused, and writes resolve only once the
// transaction has actually committed to disk.

const DATABASE_NAME = "stitchbook-offline";
const DATABASE_VERSION = 1;
const DATA_STORE = "app-data";

let dbPromise = null;

function openDatabase() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DATA_STORE)) {
        request.result.createObjectStore(DATA_STORE, { keyPath: "key" });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // If the connection is closed unexpectedly, open a fresh one next time.
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });
  return dbPromise;
}

export async function readData(key) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DATA_STORE, "readonly");
    const req = tx.objectStore(DATA_STORE).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => reject(req.error);
  });
}

export async function writeData(key, value) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DATA_STORE, "readwrite");
    tx.objectStore(DATA_STORE).put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

// Data saved by earlier builds that used a `window.storage` shim.
export async function readLegacyData(key) {
  if (!window.storage?.get) return null;
  try {
    const record = await window.storage.get(key, false);
    return record?.value ? JSON.parse(record.value) : null;
  } catch {
    return null;
  }
}

export async function loadKey(key) {
  let value = await readData(key);
  if (value === null) {
    value = await readLegacyData(key);
    if (value !== null) await writeData(key, value);
  }
  return value;
}

// Ask the browser not to evict our data under storage pressure.
export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
  } catch {
    // Not critical.
  }
}

// Every record in the database, read straight from IndexedDB (not from app
// state), plus anything still left in the legacy `window.storage` shim.
export async function exportAllRaw() {
  const db = await openDatabase();
  const records = await new Promise((resolve, reject) => {
    const tx = db.transaction(DATA_STORE, "readonly");
    const req = tx.objectStore(DATA_STORE).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const legacy = {};
  for (const key of ["inventory", "sales", "settings"]) {
    const value = await readLegacyData(key);
    if (value !== null) legacy[key] = value;
  }
  return {
    app: "stitchbook",
    kind: "raw-idb",
    dbName: DATABASE_NAME,
    dbVersion: db.version,
    exportedAt: new Date().toISOString(),
    records,
    legacy,
  };
}

// Turns a raw export back into the shape the normal restore expects.
export function rawExportToBackup(raw) {
  const byKey = Object.fromEntries((raw.records || []).map((r) => [r.key, r.value]));
  const pick = (key) => byKey[key] ?? raw.legacy?.[key] ?? null;
  return { exportedAt: raw.exportedAt, inventory: pick("inventory") || [], sales: pick("sales") || [], settings: pick("settings") || {} };
}
