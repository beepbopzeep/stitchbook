// Reads SKU labels from photos, fully offline:
//   1. barcode (ZXing, WebAssembly) — tried first, at two sizes
//   2. printed text (Tesseract.js OCR) — only when no barcode matched
// All the engine files ship inside the app (see vite.config.js → public/ocr),
// so nothing is downloaded.

import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import zxingWasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { buildSkuIndex, matchBarcodeValue, matchOcrText } from "./photoImport.js";

prepareZXingModule({
  overrides: {
    locateFile: (path, prefix) => (path.endsWith(".wasm") ? new URL(zxingWasmUrl, document.baseURI).href : prefix + path),
  },
});

const ocrBase = () => new URL("ocr/", document.baseURI).href;

export function isHeic(file) {
  return /image\/hei[cf]/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);
}

// Draws the photo onto a canvas no bigger than `maxSide` on its long edge.
// createImageBitmap honours the photo's EXIF rotation.
async function drawScaled(source, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, w, h);
  return { canvas, ctx, w, h };
}

function canvasToBlob(canvas, type = "image/jpeg", quality = 0.8) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

async function photoTime(file) {
  try {
    const { default: exifr } = await import("exifr/dist/lite.esm.mjs");
    // (Passing a list of tags fails in the bundled lite build, so read the defaults.)
    const tags = await exifr.parse(file, { gps: false, ifd1: false, interop: false });
    const d = tags?.DateTimeOriginal || tags?.CreateDate;
    if (d instanceof Date && !Number.isNaN(d.getTime())) return { takenAt: d.toISOString(), timeSource: "photo" };
  } catch {
    // No EXIF (screenshots, messaging apps strip it) — fall back below.
  }
  return { takenAt: new Date(file.lastModified || Date.now()).toISOString(), timeSource: "file" };
}

// ---------- OCR (lazy: only started when a photo has no readable barcode) ----------
let ocrWorkerPromise = null;
let ocrWhitelist = "";

async function getOcrWorker(whitelist) {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const { createWorker, OEM } = await import("tesseract.js");
      const base = ocrBase();
      const worker = await createWorker("eng", OEM.LSTM_ONLY, {
        workerPath: `${base}worker.min.js`,
        corePath: base,
        langPath: base,
        workerBlobURL: false,
        cacheMethod: "none",
        gzip: true,
      });
      return worker;
    })();
    ocrWorkerPromise.catch(() => {
      ocrWorkerPromise = null;
    });
  }
  const worker = await ocrWorkerPromise;
  if (whitelist !== ocrWhitelist) {
    await worker.setParameters({ tessedit_char_whitelist: whitelist, tessedit_pageseg_mode: "11", preserve_interword_spaces: "1" });
    ocrWhitelist = whitelist;
  }
  return worker;
}

export async function stopOcr() {
  const p = ocrWorkerPromise;
  ocrWorkerPromise = null;
  ocrWhitelist = "";
  if (p) {
    try {
      await (await p).terminate();
    } catch {
      // already gone
    }
  }
}

function whitelistFor(inventory) {
  const chars = new Set(" ");
  inventory.forEach((i) => String(i.sku || "").toUpperCase().split("").forEach((c) => chars.add(c)));
  return Array.from(chars).join("");
}

// Reads one photo. Returns
//   { thumbUrl, takenAt, timeSource, status, found: [{ sku, confidence, via }], rawValue, ocrText }
// status: "ok" | "unreadable" | "unknown" | "heic" | "error"
export async function readLabelPhoto(file, inventory, index = buildSkuIndex(inventory)) {
  const time = await photoTime(file);
  if (isHeic(file)) return { ...time, status: "heic", found: [], thumbUrl: null };

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ...time, status: "error", found: [], thumbUrl: null };
  }

  try {
    const thumb = await drawScaled(bitmap, 320);
    const thumbUrl = URL.createObjectURL(await canvasToBlob(thumb.canvas));

    // 1. Barcodes. Most phone photos read fine at ~1600 px; a small label far
    //    from the camera needs the bigger pass.
    const barcodeValues = [];
    for (const size of [1600, 3000]) {
      const { ctx, w, h } = await drawScaled(bitmap, size);
      const results = await readBarcodes(ctx.getImageData(0, 0, w, h), {
        tryHarder: true,
        tryRotate: true,
        tryInvert: true,
        tryDownscale: true,
        maxNumberOfSymbols: 12,
      });
      results.filter((r) => r.isValid && r.text).forEach((r) => barcodeValues.push(r.text));
      if (barcodeValues.length) break;
    }
    const found = [];
    const seen = new Set();
    barcodeValues.forEach((v) => {
      const sku = matchBarcodeValue(v, index);
      if (sku && !seen.has(sku)) {
        seen.add(sku);
        found.push({ sku, confidence: "barcode", via: "barcode" });
      }
    });
    if (found.length) return { ...time, thumbUrl, status: "ok", found };

    // 2. Printed text.
    let ocrText = "";
    try {
      const worker = await getOcrWorker(whitelistFor(inventory));
      const { canvas } = await drawScaled(bitmap, 2000);
      const { data } = await worker.recognize(canvas);
      ocrText = data.text || "";
    } catch (err) {
      console.error("OCR failed", err);
    }
    const textHits = matchOcrText(ocrText, index).map((h) => ({ ...h, via: "text" }));
    if (textHits.length) return { ...time, thumbUrl, status: "ok", found: textHits, ocrText };
    if (barcodeValues.length) return { ...time, thumbUrl, status: "unknown", found: [], rawValue: barcodeValues[0], ocrText };
    return { ...time, thumbUrl, status: "unreadable", found: [], ocrText };
  } finally {
    bitmap.close?.();
  }
}
