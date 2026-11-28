// Pure logic for "Import sale photos": matching what was read off a label to
// an inventory SKU, flagging rows that need a fix, and turning the reviewed
// rows into bills. No browser APIs here, so it can be tested in Node.

import { cartLine, str } from "./helpers.js";

// Characters OCR commonly mixes up on printed labels. Both sides of a
// comparison are folded the same way, so "AKWOO12" matches "AKW0012".
const CONFUSABLE = { O: "0", Q: "0", D: "0", I: "1", L: "1", "|": "1", S: "5", B: "8", Z: "2", G: "6" };

export function normalizeSku(value) {
  return str(value).toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function foldSku(value) {
  return normalizeSku(value)
    .split("")
    .map((c) => CONFUSABLE[c] || c)
    .join("");
}

function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

// Lookup tables built once per inventory.
export function buildSkuIndex(inventory) {
  const exact = new Map();
  const folded = new Map();
  inventory.forEach((item) => {
    const n = normalizeSku(item.sku);
    if (!n) return;
    exact.set(n, item.sku);
    const f = foldSku(item.sku);
    folded.set(f, folded.has(f) && folded.get(f) !== item.sku ? null : item.sku); // null = ambiguous
  });
  return { exact, folded, all: Array.from(folded.keys()).map((f) => [f, folded.get(f)]) };
}

// A value read from a barcode: exact match only (barcodes don't misread).
export function matchBarcodeValue(value, index) {
  return index.exact.get(normalizeSku(value)) || null;
}

// Candidate strings from OCR text: each word, and each pair / triple of
// neighbouring words joined (OCR often splits "AKW 0012" or "SAR - 001").
function ocrCandidates(text) {
  const words = str(text)
    .toUpperCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Z0-9|-]/g, ""))
    .filter(Boolean);
  const out = new Set();
  for (let i = 0; i < words.length; i += 1) {
    let joined = "";
    for (let k = 0; k < 3 && i + k < words.length; k += 1) {
      joined += words[i + k];
      // Joined fragments of noise can look like a short SKU, so only trust
      // joins that are reasonably long.
      if (k === 0 || normalizeSku(joined).length >= 5) out.add(joined);
    }
  }
  return Array.from(out);
}

// Finds SKUs in OCR text. Returns [{ sku, confidence: "text" | "guess" }]:
//  - "text": the label text matches the SKU (allowing for look-alike letters)
//  - "guess": one character off — shown to the user to confirm
export function matchOcrText(text, index) {
  const sure = new Set();
  const guesses = new Map();
  for (const cand of ocrCandidates(text)) {
    if (normalizeSku(cand).length < 3) continue;
    const hit = index.exact.get(normalizeSku(cand)) || index.folded.get(foldSku(cand));
    if (hit) {
      sure.add(hit);
      continue;
    }
    const f = foldSku(cand);
    if (f.length < 5) continue;
    const close = index.all.filter(([key, sku]) => sku && editDistance(f, key, 1) <= 1);
    if (close.length === 1) guesses.set(close[0][1], (guesses.get(close[0][1]) || 0) + 1);
  }
  if (sure.size) return Array.from(sure).map((sku) => ({ sku, confidence: "text" }));
  if (guesses.size === 1) return [{ sku: Array.from(guesses.keys())[0], confidence: "guess" }];
  return [];
}

// Rounds a discounted price to a tidy number (nearest ₹10).
export function discounted(listPrice, percent) {
  return Math.max(0, Math.round((listPrice * (100 - percent)) / 100 / 10) * 10);
}

// Problems on each row. A row with any `blocking` problem must be fixed or
// removed before the import can be confirmed.
//
// row: { id, sku, readStatus, confidence, confirmed, repeatOk, fileKey }
//   readStatus: "reading" | "ok" | "unreadable" | "unknown" | "heic" | "error"
export function rowIssues(rows, inventory) {
  const bySku = new Map(inventory.map((i) => [i.sku, i]));
  const result = new Map();
  const seenPerSku = new Map();
  const filesSeen = new Map();

  rows.forEach((row) => {
    const issues = [];
    const add = (code, message, blocking = true) => issues.push({ code, message, blocking });
    const item = row.sku ? bySku.get(row.sku) : null;

    if (row.readStatus === "reading") add("reading", "Still reading…");
    else if (!row.sku) {
      if (row.readStatus === "heic") add("heic", "HEIC photo — the app can't open it. Type the SKU, or set the iPhone camera to Most Compatible.");
      else if (row.readStatus === "error") add("error", "Couldn't open this image. Type the SKU from the photo.");
      else if (row.readStatus === "unknown") add("unknown", `Read "${row.rawValue}", but no item has that SKU. Type the right SKU.`);
      else add("unreadable", "Couldn't read a SKU. Type it from the photo.");
    } else if (!item) {
      add("unknown", `No item with SKU "${row.sku}" in inventory.`);
    } else {
      const n = (seenPerSku.get(row.sku) || 0) + 1;
      seenPerSku.set(row.sku, n);
      if (item.quantity <= 0) add("soldout", "Already sold — none left in stock.");
      else if (n > item.quantity) add("overstock", `More photos of this SKU than pieces in stock (${item.quantity}).`);
      else if (n > 1 && !row.repeatOk) add("repeat", "Same SKU as another photo — a second piece, or the same photo twice?");
      if (row.confidence === "guess" && !row.confirmed) add("guess", "Best guess from the label text — check it against the photo.");
      if (item.held > 0 && item.quantity - item.held < n) add("held", "A website order is holding this piece. The sale will still be saved.", false);
    }

    if (row.fileKey) {
      const first = filesSeen.get(row.fileKey);
      if (first !== undefined && first !== row.photoIndex) add("samefile", "This photo was added twice.");
      else filesSeen.set(row.fileKey, row.photoIndex);
    }
    result.set(row.id, issues);
  });
  return result;
}

export function hasBlocking(issuesById) {
  for (const list of issuesById.values()) if (list.some((i) => i.blocking)) return true;
  return false;
}

// Turns reviewed rows (already in time order) into bills. A row with
// `joinPrevious` goes on the same bill as the row above it.
export function buildBills(rows, inventory, { event, note = "From sale photos" } = {}) {
  const bySku = new Map(inventory.map((i) => [i.sku, i]));
  const bills = [];
  rows.forEach((row) => {
    const item = bySku.get(row.sku);
    if (!item) return;
    const line = { ...cartLine(item), unitPrice: Math.max(0, Number(row.soldPrice) || 0) };
    const last = bills[bills.length - 1];
    if (row.joinPrevious && last) {
      const same = last.lines.find((l) => l.sku === item.sku && l.unitPrice === line.unitPrice);
      if (same) same.qty += 1;
      else last.lines.push(line);
    } else {
      bills.push({ timestamp: row.takenAt, paymentMethod: row.paymentMethod || "Cash", event, note, lines: [line] });
    }
  });
  return bills;
}

// Sorts rows by the time the photo was taken; rows from the same photo stay
// together in the order their barcodes were found.
export function sortRows(rows) {
  return [...rows].sort((a, b) => {
    const ta = Date.parse(a.takenAt) || 0;
    const tb = Date.parse(b.takenAt) || 0;
    if (ta !== tb) return ta - tb;
    if (a.photoIndex !== b.photoIndex) return a.photoIndex - b.photoIndex;
    return (a.subIndex || 0) - (b.subIndex || 0);
  });
}
