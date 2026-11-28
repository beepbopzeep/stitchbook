import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Camera, CheckCircle2, ImageOff, ImagePlus, Link2, Loader2, Trash2, X, ZoomIn } from "lucide-react";
import { PAYMENT_METHODS, fmt, itemDetail, itemLabel, str } from "../lib/helpers.js";
import { billLabel } from "../lib/syncMapping.js";
import { buildBills, buildSkuIndex, discounted, hasBlocking, matchBarcodeValue, rowIssues, sortRows } from "../lib/photoImport.js";
import { Badge, Button, Field, IconButton, Modal } from "./ui.jsx";
import { inputAutoCls, inputCls, serif } from "./styles.js";

const QUICK_DISCOUNTS = [10, 20, 30];
let nextId = 1;

function fileKey(file) {
  return `${file.name}|${file.size}|${file.lastModified}`;
}

function formatTime(iso) {
  const d = new Date(iso);
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export default function PhotoImport({ inventory, sales, settings, eventName, recordBills, onClose }) {
  const [rows, setRows] = useState([]);
  const [progress, setProgress] = useState(null); // { done, total }
  const [event, setEvent] = useState(eventName || settings.defaultEvent || "");
  const [defaultPayment, setDefaultPayment] = useState("Cash");
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [zoom, setZoom] = useState(null); // { url, row }
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);
  const [saved, setSaved] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef(null);
  const cancelled = useRef(false);
  const photoCount = useRef(0);
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  const bySku = useMemo(() => new Map(inventory.map((i) => [i.sku, i])), [inventory]);
  const skuIndex = useMemo(() => buildSkuIndex(inventory), [inventory]);
  const issues = useMemo(() => rowIssues(rows, inventory), [rows, inventory]);
  const blocked = hasBlocking(issues);
  const problemCount = rows.filter((r) => (issues.get(r.id) || []).some((i) => i.blocking)).length;
  const reading = !!progress;

  // Free thumbnails and stop OCR when the screen closes.
  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
      rowsRef.current.forEach((r) => r.thumbUrl && URL.revokeObjectURL(r.thumbUrl));
      import("../lib/labelReader.js").then((m) => m.stopOcr());
    };
  }, []);

  const updateRow = useCallback((id, patch) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...(typeof patch === "function" ? patch(r) : patch) } : r)));
  }, []);

  async function addPhotos(fileList) {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name));
    if (!files.length || reading) return;
    const { readLabelPhoto } = await import("../lib/labelReader.js");
    const placeholders = files.map((file) => ({
      id: nextId++,
      photoIndex: photoCount.current++,
      subIndex: 0,
      file,
      fileKey: fileKey(file),
      takenAt: new Date(file.lastModified || Date.now()).toISOString(),
      readStatus: "reading",
      sku: "",
      paymentMethod: defaultPayment,
    }));
    setRows((prev) => [...prev, ...placeholders]);
    setProgress({ done: 0, total: files.length });

    for (let n = 0; n < placeholders.length; n += 1) {
      if (cancelled.current) return;
      const ph = placeholders[n];
      let res;
      try {
        res = await readLabelPhoto(ph.file, inventory, skuIndex);
      } catch (err) {
        console.error("Reading photo failed", err);
        res = { status: "error", found: [], takenAt: ph.takenAt, timeSource: "file" };
      }
      if (cancelled.current) {
        if (res.thumbUrl) URL.revokeObjectURL(res.thumbUrl);
        return;
      }
      const base = { ...ph, takenAt: res.takenAt, timeSource: res.timeSource, thumbUrl: res.thumbUrl, rawValue: res.rawValue, ocrText: res.ocrText };
      const made = res.found.length
        ? res.found.map((f, i) => ({
            ...base,
            id: i === 0 ? ph.id : nextId++,
            subIndex: i,
            readStatus: "ok",
            sku: f.sku,
            confidence: f.confidence,
            via: f.via,
            soldPrice: bySku.get(f.sku)?.sellingPrice ?? 0,
          }))
        : [{ ...base, readStatus: res.status, sku: "" }];
      setRows((prev) => sortRows(prev.flatMap((r) => (r.id === ph.id ? made : [r]))));
      setProgress({ done: n + 1, total: files.length });
    }
    setProgress(null);
  }

  function setSku(row, text) {
    const sku = matchBarcodeValue(text, skuIndex) || str(text).toUpperCase();
    const item = bySku.get(sku);
    updateRow(row.id, (r) => ({
      sku: sku || "",
      readStatus: sku ? "ok" : r.readStatus === "ok" ? "unreadable" : r.readStatus,
      confidence: "manual",
      confirmed: true,
      soldPrice: r.priceTouched && r.sku === sku ? r.soldPrice : item?.sellingPrice ?? 0,
      priceTouched: r.sku === sku ? r.priceTouched : false,
    }));
  }

  function removeRow(row) {
    setRows((prev) => {
      const left = prev.filter((r) => r.id !== row.id);
      const stillUsed = left.some((r) => r.thumbUrl === row.thumbUrl);
      if (row.thumbUrl && !stillUsed) URL.revokeObjectURL(row.thumbUrl);
      return left;
    });
  }

  function addAnotherFromPhoto(row) {
    setRows((prev) =>
      sortRows([
        ...prev,
        { ...row, id: nextId++, subIndex: (row.subIndex || 0) + 0.5, sku: "", readStatus: "unreadable", confidence: "manual", soldPrice: 0, priceTouched: false, joinPrevious: true, repeatOk: false },
      ])
    );
  }

  function changeDefaultPayment(method) {
    setDefaultPayment(method);
    setRows((prev) => prev.map((r) => (r.paymentTouched ? r : { ...r, paymentMethod: method })));
  }

  function openZoom(row) {
    if (row.readStatus === "heic") return;
    setZoom({ url: URL.createObjectURL(row.file), row });
  }
  function closeZoom() {
    if (zoom) URL.revokeObjectURL(zoom.url);
    setZoom(null);
  }

  const ready = rows.filter((r) => r.sku && bySku.has(r.sku));
  const listTotal = ready.reduce((s, r) => s + (bySku.get(r.sku)?.sellingPrice || 0), 0);
  const soldTotal = ready.reduce((s, r) => s + (Number(r.soldPrice) || 0), 0);
  const bills = useMemo(() => buildBills(rows.filter((r) => r.sku && bySku.has(r.sku)), inventory, { event }), [rows, inventory, event, bySku]);

  function save() {
    setConfirmSave(false);
    const result = recordBills(bills);
    if (!result) return; // stock check failed; a toast explains why
    rows.forEach((r) => r.thumbUrl && URL.revokeObjectURL(r.thumbUrl));
    setSaved({ bills: result, total: result.reduce((s, b) => s + b.net, 0) });
    setRows([]);
  }

  function requestClose() {
    if (rows.length && !saved) setConfirmClose(true);
    else onClose();
  }

  const visible = onlyProblems ? rows.filter((r) => (issues.get(r.id) || []).some((i) => i.blocking)) : rows;
  const knownEvents = useMemo(() => Array.from(new Set(sales.map((s) => s.event))), [sales]);

  return (
    <div className="no-print fixed inset-0 z-40 flex flex-col bg-stone-50">
      <SkuOptions inventory={inventory} />
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 bg-white px-6 py-4">
        <div>
          <h2 className="text-2xl font-semibold" style={serif}>Import sale photos</h2>
          <p className="text-sm text-stone-500">Pick photos of the labels of pieces you sold. Each one is matched to inventory — check the list, change prices you discounted, then save.</p>
        </div>
        <Button variant="ghost" icon={X} onClick={requestClose}>Close</Button>
      </header>

      {saved ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <CheckCircle2 className="h-12 w-12 text-emerald-600" />
          <p className="text-xl font-semibold" style={serif}>
            {saved.bills.length} sale{saved.bills.length === 1 ? "" : "s"} saved — {fmt(saved.total)}
          </p>
          <p className="text-sm text-stone-500">
            Bills {billLabel(saved.bills[0].billNo)}
            {saved.bills.length > 1 ? ` to ${billLabel(saved.bills[saved.bills.length - 1].billNo)}` : ""}. Stock is updated, and they're in Sales &amp; returns.
          </p>
          <div className="mt-2 flex gap-2">
            <Button variant="secondary" icon={ImagePlus} onClick={() => setSaved(null)}>Import more</Button>
            <Button variant="primary" onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-4 border-b border-stone-200 bg-white px-6 py-3">
            <Field label="Event / stall" className="min-w-64 flex-1">
              <input value={event} onChange={(e) => setEvent(e.target.value)} placeholder="e.g. Sunday Flea Market" list="photo-event-options" className={inputCls} />
              <datalist id="photo-event-options">
                {knownEvents.map((ev) => <option key={ev} value={ev} />)}
              </datalist>
            </Field>
            <Field label="Paid by" hint="(default — change per sale below)">
              <select value={defaultPayment} onChange={(e) => changeDefaultPayment(e.target.value)} className={inputAutoCls}>
                {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}
              </select>
            </Field>
            <input ref={fileInput} type="file" accept="image/*,.heic,.heif" multiple className="hidden" onChange={(e) => { addPhotos(e.target.files); e.target.value = ""; }} />
            <Button variant={rows.length ? "secondary" : "primary"} icon={ImagePlus} onClick={() => fileInput.current?.click()} disabled={reading}>
              {rows.length ? "Add more photos" : "Choose photos"}
            </Button>
            {rows.length > 0 && (
              <label className="flex items-center gap-2 pb-2 text-sm text-stone-600">
                <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
                Only show ones to fix ({problemCount})
              </label>
            )}
          </div>

          <div
            className={`flex-1 overflow-y-auto px-6 py-4 ${dragOver ? "bg-amber-50" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); addPhotos(e.dataTransfer.files); }}
          >
            {progress && (
              <div className="mb-4 rounded-xl border border-indigo-100 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
                <div className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" /> Reading photo {Math.min(progress.done + 1, progress.total)} of {progress.total}…
                  <span className="text-indigo-600">Photos without a clear barcode take a few seconds longer.</span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-indigo-100">
                  <div className="h-full bg-indigo-700 transition-all" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
                </div>
              </div>
            )}

            {rows.length === 0 ? (
              <EmptyPicker onPick={() => fileInput.current?.click()} />
            ) : (
              <div className="space-y-2">
                {visible.map((row) => {
                  const idx = rows.indexOf(row);
                  const prev = rows[idx - 1];
                  return (
                    <PhotoRow
                      key={row.id}
                      row={row}
                      item={bySku.get(row.sku)}
                      issues={issues.get(row.id) || []}
                      canJoin={idx > 0}
                      joinedPayment={row.joinPrevious ? paymentOfBillHead(rows, idx) : null}
                      prevSamePhoto={prev && prev.fileKey === row.fileKey}
                      onSku={(t) => setSku(row, t)}
                      onPatch={(p) => updateRow(row.id, p)}
                      onRemove={() => removeRow(row)}
                      onZoom={() => openZoom(row)}
                      onAddAnother={() => addAnotherFromPhoto(row)}
                    />
                  );
                })}
                {onlyProblems && visible.length === 0 && <p className="py-8 text-center text-sm text-stone-500">Nothing left to fix.</p>}
              </div>
            )}
          </div>

          {rows.length > 0 && (
            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 bg-white px-6 py-3">
              <div className="flex flex-wrap gap-5 text-sm">
                <span><span className="text-stone-500">Pieces</span> <b>{ready.length}</b></span>
                <span><span className="text-stone-500">Bills</span> <b>{bills.length}</b></span>
                <span><span className="text-stone-500">List price</span> <b>{fmt(listTotal)}</b></span>
                {listTotal !== soldTotal && <span><span className="text-stone-500">Discounts</span> <b className="text-amber-700">{fmt(listTotal - soldTotal)}</b></span>}
                <span><span className="text-stone-500">Total</span> <b className="text-lg" style={serif}>{fmt(soldTotal)}</b></span>
              </div>
              <div className="flex items-center gap-3">
                {problemCount > 0 && (
                  <span className="flex items-center gap-1.5 text-sm text-rose-700">
                    <AlertTriangle className="h-4 w-4" /> {problemCount} to fix or remove first
                  </span>
                )}
                <Button variant="success" size="lg" disabled={blocked || reading || ready.length === 0} onClick={() => setConfirmSave(true)}>
                  Save {ready.length} sale{ready.length === 1 ? "" : "s"}
                </Button>
              </div>
            </footer>
          )}
        </>
      )}

      <Modal open={!!zoom} title={zoom?.row.sku || "Photo"} onClose={closeZoom} width="max-w-4xl">
        {zoom && <img src={zoom.url} alt="Label" className="mx-auto max-h-[75vh] object-contain" />}
      </Modal>

      <Modal
        open={confirmSave}
        title="Save these sales?"
        onClose={() => setConfirmSave(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmSave(false)}>Back</Button>
            <Button variant="success" autoFocus onClick={save}>Save {bills.length} bill{bills.length === 1 ? "" : "s"}</Button>
          </>
        }
      >
        <p className="text-sm text-stone-600">
          {ready.length} piece{ready.length === 1 ? "" : "s"} for {fmt(soldTotal)} will be marked sold under <b>{event.trim() || "Unspecified event"}</b>, dated when each photo was taken. Stock goes down straight away
. You can still return or delete any of them later in Sales &amp; returns.
        </p>
      </Modal>

      <Modal
        open={confirmClose}
        title="Close without saving?"
        onClose={() => setConfirmClose(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmClose(false)}>Keep reviewing</Button>
            <Button variant="dangerSolid" onClick={onClose}>Close and discard</Button>
          </>
        }
      >
        <p className="text-sm text-stone-600">The {rows.length} photo{rows.length === 1 ? "" : "s"} you added haven't been saved as sales. Nothing has changed in your stock yet.</p>
      </Modal>
    </div>
  );
}

function paymentOfBillHead(rows, idx) {
  let i = idx;
  while (i > 0 && rows[i].joinPrevious) i -= 1;
  return rows[i].paymentMethod;
}

function EmptyPicker({ onPick }) {
  return (
    <div className="mx-auto mt-6 max-w-2xl rounded-2xl border-2 border-dashed border-stone-300 bg-white p-8 text-center">
      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600">
        <Camera className="h-6 w-6" />
      </div>
      <p className="font-medium text-stone-800">Drop photos here, or choose them</p>
      <p className="mt-1 text-sm text-stone-500">You can pick a whole event's photos at once. Everything is read on this computer — no internet needed.</p>
      <Button variant="primary" icon={ImagePlus} className="mt-4" onClick={onPick}>Choose photos</Button>
      <div className="mt-6 rounded-xl bg-stone-50 p-4 text-left text-sm text-stone-600">
        <p className="mb-1 font-medium text-stone-800">For photos that read first time</p>
        <ul className="list-disc space-y-0.5 pl-5">
          <li>Fill the frame with the label, and hold the phone flat-on to it.</li>
          <li>Keep the barcode sharp — tap the screen to focus. Avoid shiny glare on plastic tags.</li>
          <li>One photo per piece sold. Several labels in one photo also works.</li>
          <li>iPhone: set Settings → Camera → Formats → <b>Most Compatible</b>, so photos are JPEG.</li>
        </ul>
      </div>
    </div>
  );
}

function PhotoRow({ row, item, issues, canJoin, joinedPayment, prevSamePhoto, onSku, onPatch, onRemove, onZoom, onAddAnother }) {
  const blocking = issues.filter((i) => i.blocking);
  const notes = issues.filter((i) => !i.blocking);
  const isReading = row.readStatus === "reading";
  const list = item?.sellingPrice ?? 0;
  const price = Number(row.soldPrice) || 0;
  const offPct = list > 0 && price !== list ? Math.round(((list - price) / list) * 100) : 0;

  const commitSku = (text) => {
    if (text.trim().toUpperCase() !== (row.sku || "").toUpperCase()) onSku(text);
  };
  const setPrice = (v) => onPatch({ soldPrice: v, priceTouched: true });

  return (
    <div className={`rounded-xl border bg-white p-3 shadow-sm ${blocking.length ? "border-rose-300" : "border-stone-200"} ${row.joinPrevious ? "ml-8" : ""}`}>
      <div className="flex flex-wrap items-start gap-4">
        <button type="button" onClick={onZoom} className="group relative h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-stone-100" title="Click to enlarge" disabled={!row.thumbUrl}>
          {row.thumbUrl ? (
            <>
              <img src={row.thumbUrl} alt="" className="h-full w-full object-cover" />
              <span className="absolute inset-0 hidden items-center justify-center bg-black/30 text-white group-hover:flex"><ZoomIn className="h-5 w-5" /></span>
            </>
          ) : isReading ? (
            <Loader2 className="m-auto h-5 w-5 animate-spin text-stone-400" />
          ) : (
            <ImageOff className="m-auto h-5 w-5 text-stone-400" />
          )}
        </button>

        <div className="min-w-56 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <input
              key={row.sku}
              defaultValue={row.sku}
              onBlur={(e) => commitSku(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && commitSku(e.currentTarget.value)}
              list="photo-sku-options"
              placeholder="Type SKU"
              disabled={isReading}
              className={`w-36 rounded-md border px-2 py-1 font-mono text-sm ${blocking.length ? "border-rose-300" : "border-stone-300"}`}
              spellCheck={false}
            />
            {row.via === "barcode" && row.confidence !== "manual" && <Badge tone="good">barcode</Badge>}
            {row.via === "text" && row.confidence === "text" && <Badge tone="info">read from text</Badge>}
            {row.confidence === "guess" && !row.confirmed && <Badge tone="warn">best guess</Badge>}
            {row.confidence === "manual" && row.sku && <Badge>typed</Badge>}
            <span className="text-xs text-stone-400" title={row.timeSource === "photo" ? "When the photo was taken" : "Photo has no capture time — using the file's date"}>
              {formatTime(row.takenAt)}{row.timeSource === "file" ? " (file date)" : ""}
            </span>
          </div>
          {item ? (
            <p className="mt-1 text-sm">
              <span className="font-medium">{itemLabel(item)}</span>
              {itemDetail(item) && <span className="text-stone-500"> · {itemDetail(item)}</span>}
              <span className="ml-2 text-xs text-stone-400">{item.quantity} in stock</span>
            </p>
          ) : (
            !isReading && <p className="mt-1 text-sm text-stone-400">No item matched yet</p>
          )}
          {issues.map((i) => (
            <div key={i.code} className={`mt-1.5 flex flex-wrap items-center gap-2 text-xs ${i.blocking ? "text-rose-700" : "text-amber-700"}`}>
              <AlertTriangle className="h-3.5 w-3.5" /> {i.message}
              {i.code === "guess" && <button className="font-medium underline" onClick={() => onPatch({ confirmed: true })}>It's right</button>}
              {i.code === "repeat" && (
                <>
                  <button className="font-medium underline" onClick={() => onPatch({ repeatOk: true })}>It's another piece</button>
                  <button className="font-medium underline" onClick={onRemove}>Remove this one</button>
                </>
              )}
              {(i.code === "soldout" || i.code === "overstock" || i.code === "samefile") && <button className="font-medium underline" onClick={onRemove}>Remove</button>}
            </div>
          ))}
          {notes.length === 0 && blocking.length === 0 && prevSamePhoto && <p className="mt-1 text-xs text-stone-400">Another label in the same photo</p>}
        </div>

        {item && (
          <div className="flex flex-col items-end gap-1.5">
            <div className="flex items-center gap-2 text-sm">
              <span className="text-stone-500">List {fmt(list)}</span>
              <span className="text-stone-400">→</span>
              <span className="text-stone-600">Sold ₹</span>
              <input
                type="number"
                min="0"
                value={row.soldPrice}
                onChange={(e) => setPrice(e.target.value)}
                onFocus={(e) => e.target.select()}
                className={`w-24 rounded-md border px-2 py-1 text-right text-sm font-semibold ${price !== list ? "border-amber-400 bg-amber-50" : "border-stone-300"}`}
              />
            </div>
            <div className="flex items-center gap-1">
              {offPct !== 0 && <span className="mr-1 text-xs text-amber-700">{offPct > 0 ? `${offPct}% off` : `${-offPct}% above list`}</span>}
              <QuickBtn active={price === list} onClick={() => setPrice(list)}>List</QuickBtn>
              {QUICK_DISCOUNTS.map((p) => (
                <QuickBtn key={p} active={price === discounted(list, p) && price !== list} onClick={() => setPrice(discounted(list, p))}>−{p}%</QuickBtn>
              ))}
            </div>
          </div>
        )}

        <div className="flex w-64 flex-col items-end gap-1.5">
          {joinedPayment ? (
            <span className="py-1 text-xs text-stone-500">Paid by {joinedPayment}</span>
          ) : (
            <select value={row.paymentMethod} onChange={(e) => onPatch({ paymentMethod: e.target.value, paymentTouched: true })} className="rounded-md border border-stone-300 px-2 py-1 text-sm" disabled={isReading}>
              {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}
            </select>
          )}
          <div className="flex items-center gap-1">
            {canJoin && (
              <label className="flex items-center gap-1 text-xs text-stone-500" title="Put this piece on the same bill as the one above (one customer)">
                <input type="checkbox" checked={!!row.joinPrevious} onChange={(e) => onPatch({ joinPrevious: e.target.checked })} />
                <Link2 className="h-3.5 w-3.5" /> Same bill as above
              </label>
            )}
            {row.thumbUrl && <IconButton icon={ImagePlus} label="Another label in this photo" onClick={onAddAnother} />}
            <IconButton icon={Trash2} label="Remove" tone="danger" onClick={onRemove} />
          </div>
        </div>
      </div>
    </div>
  );
}

function QuickBtn({ active, onClick, children }) {
  return (
    <button type="button" onClick={onClick} className={`rounded-md border px-2 py-0.5 text-xs ${active ? "border-indigo-900 bg-indigo-950 text-white" : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"}`}>
      {children}
    </button>
  );
}

function SkuOptions({ inventory }) {
  return (
    <datalist id="photo-sku-options">
      {inventory.map((i) => (
        <option key={i.sku} value={i.sku}>{`${itemLabel(i)} · ${fmt(i.sellingPrice)}${i.quantity === 0 ? " · sold out" : ""}`}</option>
      ))}
    </datalist>
  );
}
