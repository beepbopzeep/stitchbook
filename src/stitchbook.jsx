import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Tag, Package, Receipt, BarChart3, History, QrCode, Settings as SettingsIcon, AlertTriangle, CheckCircle2, X } from "lucide-react";
import { loadKey, writeData, requestPersistentStorage, exportAllRaw } from "./lib/storage.js";
import { DEFAULT_SETTINGS, normalizeItem, normalizeSale, generateSku, itemLabel, fmt, str, groupBills, downloadBlob, stamp } from "./lib/helpers.js";
import { sync, useSync } from "./lib/sync.js";
import {
  billLabel,
  fromSnapshot,
  itemAddedEvent,
  itemArchivedEvent,
  itemEditEvents,
  mergeCloudEvents,
  mergeCloudItems,
  returnedEvent,
  saleVoidedEvent,
  soldEvent,
  stockAdjustedEvent,
} from "./lib/syncMapping.js";
import SyncStatus from "./components/SyncStatus.jsx";
import { ConfirmDialog } from "./components/ui.jsx";
import { serif } from "./components/styles.js";
import InventoryView from "./views/InventoryView.jsx";
import BillingView from "./views/BillingView.jsx";
import SalesView from "./views/SalesView.jsx";
import InsightsView from "./views/InsightsView.jsx";
import LabelsView from "./views/LabelsView.jsx";
import SettingsView from "./views/SettingsView.jsx";
import PrintArea from "./components/PrintArea.jsx";
import PhotoImport from "./components/PhotoImport.jsx";

const NAV = [
  { id: "billing", label: "Bill a sale", icon: Receipt, key: "1" },
  { id: "inventory", label: "Inventory", icon: Package, key: "2" },
  { id: "sales", label: "Sales & returns", icon: History, key: "3" },
  { id: "insights", label: "Insights", icon: BarChart3, key: "4" },
  { id: "labels", label: "Barcode labels", icon: QrCode, key: "5" },
  { id: "settings", label: "Settings & backup", icon: SettingsIcon, key: "6" },
];

const MOD_KEY = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent) ? "⌘" : "Ctrl ";

function restockFromLine(prevInventory, line, qty) {
  if (qty <= 0) return prevInventory;
  if (prevInventory.some((i) => i.sku === line.sku)) {
    return prevInventory.map((i) => (i.sku === line.sku ? { ...i, quantity: i.quantity + qty } : i));
  }
  return [
    ...prevInventory,
    normalizeItem({
      sku: line.sku,
      name: line.name,
      category: line.category,
      type: line.type,
      cloth: line.cloth,
      color: line.color,
      border: line.border,
      print: line.print,
      size: line.size,
      lot: line.lot,
      sellingPrice: line.unitPrice,
      costPrice: line.costPrice,
      quantity: qty,
    }),
  ];
}

// Drops cart lines whose item was deleted and caps quantities at what's in stock.
function reconcileCart(cart, inventory) {
  const next = [];
  let changed = false;
  cart.forEach((line) => {
    const item = inventory.find((i) => i.sku === line.sku);
    const qty = item ? Math.min(line.qty, item.quantity) : 0;
    if (qty !== line.qty) changed = true;
    if (qty > 0) next.push(qty === line.qty ? line : { ...line, qty });
  });
  return changed ? next : cart;
}

export default function Stitchbook() {
  const [inventory, setInventory] = useState([]);
  const [sales, setSales] = useState([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState("billing");
  const [rawCart, setCart] = useState([]);
  const [eventName, setEventName] = useState("");
  const [toast, setToast] = useState(null);
  const [confirmState, setConfirmState] = useState(null);
  const [printJob, setPrintJob] = useState(null);
  const [labelQueue, setLabelQueue] = useState([]);
  const [photoImportOpen, setPhotoImportOpen] = useState(false);
  const toastTimer = useRef(null);
  const [openedAt] = useState(() => Date.now());
  const cart = useMemo(() => reconcileCart(rawCart, inventory), [rawCart, inventory]);
  const syncState = useSync();
  const paired = !!syncState.connection;
  // Latest lists for code that runs outside a render (sync callbacks).
  const inventoryRef = useRef(inventory);
  const salesRef = useRef(sales);
  useEffect(() => {
    inventoryRef.current = inventory;
    salesRef.current = sales;
  }, [inventory, sales]);

  const showToast = useCallback((message, type = "success") => {
    setToast({ message, type, id: Date.now() });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), type === "error" ? 5000 : 3000);
  }, []);

  const confirm = useCallback((opts) => setConfirmState(opts), []);

  // ---------- Load ----------
  useEffect(() => {
    (async () => {
      requestPersistentStorage();
      try {
        const [inv, sl, st] = await Promise.all([loadKey("inventory"), loadKey("sales"), loadKey("settings")]);
        if (Array.isArray(inv)) setInventory(inv.map(normalizeItem));
        if (Array.isArray(sl)) setSales(sl.map(normalizeSale));
        if (st && typeof st === "object") {
          setSettings({ ...DEFAULT_SETTINGS, ...st });
          if (st.defaultEvent) setEventName(st.defaultEvent);
        }
      } catch (err) {
        setLoadError(String(err?.message || err));
      }
      setLoaded(true);
    })();
  }, []);

  // ---------- Persist (after load, whenever data changes) ----------
  useEffect(() => {
    if (!loaded) return;
    writeData("inventory", inventory).catch(() => showToast("Could not save inventory changes", "error"));
  }, [inventory, loaded, showToast]);

  useEffect(() => {
    if (!loaded) return;
    writeData("sales", sales).catch(() => showToast("Could not save sales — write this bill down as a backup", "error"));
  }, [sales, loaded, showToast]);

  useEffect(() => {
    if (!loaded) return;
    writeData("settings", settings).catch(() => showToast("Could not save settings", "error"));
  }, [settings, loaded, showToast]);

  // ---------- Cloud sync ----------
  // Changes pulled from the cloud are written to disk *before* the engine
  // moves its cursor on, so a crash can't skip them.
  const applyRemote = useCallback(async (events, pending) => {
    const merged = mergeCloudEvents(inventoryRef.current, salesRef.current, events, pending);
    if (!merged) return;
    await writeData("inventory", merged.inventory);
    await writeData("sales", merged.sales);
    inventoryRef.current = merged.inventory;
    salesRef.current = merged.sales;
    setInventory((prev) => mergeCloudEvents(prev, [], events, pending)?.inventory ?? prev);
    setSales((prev) => mergeCloudEvents([], prev, events, pending)?.sales ?? prev);
  }, []);

  const applyCloudItems = useCallback(async (items, pending) => {
    const next = mergeCloudItems(inventoryRef.current, items, pending);
    await writeData("inventory", next);
    inventoryRef.current = next;
    setInventory((prev) => mergeCloudItems(prev, items, pending));
  }, []);

  useEffect(() => {
    if (loaded) sync.start(applyRemote, applyCloudItems);
  }, [loaded, applyRemote, applyCloudItems]);

  // Every change also goes to the outbox when this laptop is connected.
  const record = useCallback((events) => {
    sync.enqueue(events).catch(() => showToast("Couldn't queue this change for the cloud — it's saved on this laptop", "error"));
  }, [showToast]);

  const connectCloud = useCallback(
    ({ apiUrl, code, name }, setBusy) => {
      const hasData = inventoryRef.current.length > 0 || salesRef.current.length > 0;
      const go = async () => {
        setBusy(true);
        try {
          if (hasData) {
            const raw = await exportAllRaw();
            downloadBlob(new Blob([JSON.stringify(raw, null, 2)], { type: "application/json" }), `stitchbook-before-cloud-${stamp()}.json`);
          }
          const { snapshot, lastBillNo } = await sync.pair({ apiUrl, code, name });
          const data = fromSnapshot(snapshot);
          await writeData("inventory", data.inventory);
          await writeData("sales", data.sales);
          inventoryRef.current = data.inventory;
          salesRef.current = data.sales;
          setInventory(data.inventory);
          setSales(data.sales);
          setCart([]);
          setSettings((prev) => ({ ...prev, nextBillNo: lastBillNo + 1 }));
          await sync.finishPairing(snapshot);
          showToast(`Connected — ${data.inventory.length} items and ${groupBills(data.sales).length} bills from the cloud`);
        } catch (err) {
          showToast(`Couldn't connect: ${err.message}`, "error");
        } finally {
          setBusy(false);
        }
      };
      if (!hasData) return go();
      confirm({
        title: "Replace this laptop's data with the cloud copy?",
        message: `Once connected, the cloud is the master copy. This laptop's ${inventoryRef.current.length} items and ${salesRef.current.length} sale lines will be replaced by what's in the cloud. A backup file of the current data is downloaded first.`,
        confirmLabel: "Back up & connect",
        onConfirm: go,
      });
    },
    [confirm, showToast]
  );

  const disconnectCloud = useCallback(() => {
    const { pending: waiting, status } = sync.getState();
    if (status === "revoked") {
      // Already cut off by the admin page: keep unsent changes for the next pairing.
      confirm({
        title: "Forget this connection?",
        message: `This laptop was disconnected from the website admin page.${
          waiting ? ` Its ${waiting} unsent change${waiting === 1 ? "" : "s"} will be sent after you connect again.` : ""
        } Get a new code to connect again.`,
        confirmLabel: "Forget connection",
        onConfirm: async () => {
          await sync.disconnect({ keepOutbox: true });
          showToast("Connection forgotten — enter a new code to reconnect");
        },
      });
      return;
    }
    confirm({
      title: "Disconnect from the cloud?",
      message:
        (waiting
          ? `${waiting} change${waiting === 1 ? " hasn't" : "s haven't"} reached the cloud yet and will be lost. `
          : "") + "Your data stays on this laptop, but it stops syncing. To connect again you'll need a new code from the website admin page.",
      confirmLabel: "Disconnect",
      danger: true,
      onConfirm: async () => {
        await sync.disconnect();
        showToast("Disconnected from the cloud");
      },
    });
  }, [confirm, showToast]);

  // ---------- Keyboard shortcuts: Ctrl/Cmd + 1..6 ----------
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const nav = NAV.find((n) => n.key === e.key);
      if (nav) {
        e.preventDefault();
        setView(nav.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---------- Printing ----------
  useEffect(() => {
    if (!printJob) return undefined;
    const t = setTimeout(() => {
      window.print();
      setPrintJob(null);
    }, 150);
    return () => clearTimeout(t);
  }, [printJob]);

  // ---------- Inventory actions ----------
  const saveItem = useCallback(
    (form, originalSku) => {
      const cleanSku = str(form.sku);
      if (!str(form.type)) return "Type is required";
      if (str(form.sellingPrice) === "") return "Selling price is required";
      if (str(form.quantity) === "") return "Quantity is required";
      if (Number(form.sellingPrice) < 0 || Number(form.costPrice) < 0 || Number(form.quantity) < 0) return "Prices and quantity can't be negative";
      const clash = (sku) => inventory.some((i) => i.sku.toLowerCase() === sku.toLowerCase() && i.sku !== originalSku);

      if (originalSku) {
        const finalSku = cleanSku || originalSku;
        if (clash(finalSku)) return "That SKU is already used by another item";
        if (paired && finalSku !== originalSku) return "SKUs can't be changed while connected to the cloud — add a new item instead";
        const existing = inventory.find((i) => i.sku === originalSku);
        const item = normalizeItem({ ...form, sku: finalSku, name: "", createdAt: existing?.createdAt, held: existing?.held });
        if (paired && existing) record(itemEditEvents(existing, item));
        setInventory((prev) => prev.map((i) => (i.sku === originalSku ? item : i)));
        if (finalSku !== originalSku) {
          setCart((prev) => prev.map((c) => (c.sku === originalSku ? { ...c, sku: finalSku } : c)));
        }
        showToast(`Updated ${itemLabel(item)}`);
        return null;
      }
      const sku = cleanSku || generateSku(form.type, inventory);
      if (clash(sku)) return "That SKU already exists — use a different one";
      const item = normalizeItem({ ...form, sku, name: "" });
      if (paired) record([itemAddedEvent(item)]);
      setInventory((prev) => [...prev, item]);
      showToast(`Added ${itemLabel(item)} (${sku})`);
      return null;
    },
    [inventory, showToast, paired, record]
  );

  const deleteItem = useCallback(
    (sku) => {
      confirm({
        title: "Remove item?",
        message: `Remove ${sku} from inventory? Past sales records won't be affected.${paired ? " It's also removed from the cloud, the other laptop and the website." : ""}`,
        confirmLabel: "Remove",
        danger: true,
        onConfirm: () => {
          if (paired) record([itemArchivedEvent(sku)]);
          setInventory((prev) => prev.filter((i) => i.sku !== sku));
          showToast(`Removed ${sku}`);
        },
      });
    },
    [confirm, showToast, paired, record]
  );

  const deleteAllStock = useCallback(() => {
    confirm({
      title: "Delete all stock?",
      message: `This removes every item from inventory. Past sales records won't be affected. Consider taking a backup first (Settings & backup).${
        paired ? " You're connected to the cloud, so every item is also removed from the other laptop and the website." : ""
      }`,
      confirmLabel: "Delete all stock",
      danger: true,
      onConfirm: () => {
        if (paired) record(inventoryRef.current.map((i) => itemArchivedEvent(i.sku)));
        setInventory([]);
        setCart([]);
        showToast("All stock deleted");
      },
    });
  }, [confirm, showToast, paired, record]);

  const adjustStock = useCallback(
    (sku, delta) => {
      const current = inventoryRef.current.find((i) => i.sku === sku);
      const real = current ? Math.max(0, current.quantity + delta) - current.quantity : 0;
      if (paired && real) record([stockAdjustedEvent(sku, real)]);
      setInventory((prev) => prev.map((i) => (i.sku === sku ? { ...i, quantity: Math.max(0, i.quantity + delta) } : i)));
    },
    [paired, record]
  );

  // rows: array of plain objects already mapped to item fields.
  // Rows whose SKU already exists are treated as a restock (quantity added).
  const importItems = useCallback(
    (rows) => {
      let added = 0;
      let restocked = 0;
      const working = [...inventory];
      const events = [];
      rows.forEach((row) => {
        const sku = str(row.sku);
          const idx = sku ? working.findIndex((i) => i.sku.toLowerCase() === sku.toLowerCase()) : -1;
          if (idx >= 0) {
            const cur = working[idx];
            working[idx] = {
              ...cur,
              quantity: cur.quantity + Math.max(0, Math.floor(Number(row.quantity) || 0)),
              sellingPrice: Number(row.sellingPrice) > 0 ? Number(row.sellingPrice) : cur.sellingPrice,
              costPrice: Number(row.costPrice) > 0 ? Number(row.costPrice) : cur.costPrice,
            };
            events.push(...itemEditEvents(cur, working[idx]));
            restocked += 1;
            return;
          }
          const item = normalizeItem({ ...row, sku: sku || generateSku(row.type, working) });
        working.push(item);
        events.push(itemAddedEvent(item));
        added += 1;
      });
      if (paired) record(events);
      setInventory(working);
      return { added, restocked };
    },
    [inventory, paired, record]
  );

  // ---------- Billing ----------
  // Saves one or more bills. Used by the till (one bill from the cart) and by
  // "Import sale photos" (many bills at once, with the times the photos were
  // taken). Each bill: { lines: [cart-style line], discountAmount,
  // paymentMethod, timestamp?, event?, customerName?, customerPhone?, note? }
  const recordBills = useCallback(
    (bills) => {
      const list = bills.filter((b) => b.lines.length > 0);
      if (list.length === 0) return [];
      // Final stock check, across every bill together.
      const wanted = new Map();
      list.forEach((b) => b.lines.forEach((l) => wanted.set(l.sku, (wanted.get(l.sku) || 0) + l.qty)));
      for (const [sku, qty] of wanted) {
        const item = inventory.find((i) => i.sku === sku);
        if (!item || item.quantity < qty) {
          showToast(`Not enough stock for ${sku}`, "error");
          return null;
        }
      }

      const now = new Date().toISOString();
      let billCounter = settings.nextBillNo || 1;
      const allLines = [];
      list.forEach((b) => {
        const lineItems = b.lines;
        const gross = lineItems.reduce((s, c) => s + c.unitPrice * c.qty, 0);
        const discount = Math.min(Math.max(0, Number(b.discountAmount) || 0), gross);
        const timestamp = b.timestamp || now;
        const saleId = crypto.randomUUID();
        const billNo = paired ? `${syncState.connection.prefix}-${billCounter}` : billCounter;
        billCounter += 1;
        const ev = str(b.event ?? eventName) || "Unspecified event";

        // Split the bill discount across lines in proportion to their value.
        let allocated = 0;
        lineItems.forEach((c, index) => {
          const lineGross = c.unitPrice * c.qty;
          let lineDiscount = gross ? Math.round((discount * lineGross * 100) / gross) / 100 : 0;
          if (index === lineItems.length - 1) lineDiscount = Math.round((discount - allocated) * 100) / 100;
          allocated += lineDiscount;
          allLines.push(
            normalizeSale({
              id: `${saleId}-${index}`,
              saleId,
              billNo,
              timestamp,
              event: ev,
              sku: c.sku,
              name: c.name,
              category: c.category,
              type: c.type,
              cloth: c.cloth,
              color: c.color,
              border: c.border,
              print: c.print,
              lot: c.lot,
              size: c.size,
              qty: c.qty,
              unitPrice: c.unitPrice,
              costPrice: c.costPrice,
              discount: lineDiscount,
              returnedQty: 0,
              paymentMethod: b.paymentMethod,
              customerName: str(b.customerName),
              customerPhone: str(b.customerPhone),
              note: str(b.note),
            })
          );
        });
      });

      setInventory((prev) => prev.map((i) => (wanted.has(i.sku) ? { ...i, quantity: Math.max(0, i.quantity - wanted.get(i.sku)) } : i)));
      if (paired) record(allLines.map(soldEvent));
      setSales((prev) => [...prev, ...allLines]);
      setSettings((prev) => ({ ...prev, nextBillNo: billCounter }));

      const heldForWeb = Array.from(wanted).filter(([sku, qty]) => {
        const item = inventory.find((i) => i.sku === sku);
        return item && item.held > 0 && item.quantity - item.held < qty;
      });
      if (heldForWeb.length) {
        showToast(`Saved — but ${heldForWeb.map(([sku]) => sku).join(", ")} was held by a website order. Check Cloud sync in Settings.`, "error");
      }
      return groupBills(allLines);
    },
    [inventory, settings.nextBillNo, eventName, showToast, paired, syncState.connection, record]
  );

  const completeSale = useCallback(
    ({ discountAmount, paymentMethod, customerName, customerPhone, note }) => {
      if (cart.length === 0) return null;
      const saved = recordBills([{ lines: cart, discountAmount, paymentMethod, customerName, customerPhone, note }]);
      if (!saved || !saved.length) return null;
      setCart([]);
      const bill = saved[0];
      const held = cart.some((c) => {
        const item = inventory.find((i) => i.sku === c.sku);
        return item && item.held > 0 && item.quantity - item.held < c.qty;
      });
      if (!held) showToast(`Bill ${billLabel(bill.billNo)} saved — ${fmt(bill.net)}`);
      return bill;
    },
    [cart, inventory, recordBills, showToast]
  );

  // ---------- Returns & deletions ----------
  const returnLine = useCallback(
    (lineId, qty) => {
      const line = sales.find((s) => s.id === lineId);
      if (!line) return;
      const canReturn = line.qty - (line.returnedQty || 0);
      const n = Math.min(canReturn, Math.max(0, Math.floor(qty)));
      if (n <= 0) return;
      if (paired) record([returnedEvent(lineId, n)]);
      setSales((prev) =>
        prev.map((s) =>
          s.id === lineId
            ? { ...s, returnedQty: (s.returnedQty || 0) + n, returns: [...(s.returns || []), { at: new Date().toISOString(), qty: n }] }
            : s
        )
      );
      setInventory((prev) => restockFromLine(prev, line, n));
      showToast(`Returned ${n} × ${line.sku} — back in stock`);
    },
    [sales, showToast, paired, record]
  );

  const deleteBill = useCallback(
    (saleId) => {
      const lines = sales.filter((s) => (s.saleId || s.id) === saleId);
      if (!lines.length) return;
      confirm({
        title: `Delete bill${lines[0].billNo ? ` ${billLabel(lines[0].billNo)}` : ""}?`,
        message: "This deletes the whole bill (use this for mistakes) and puts every item that wasn't already returned back into stock.",
        confirmLabel: "Delete bill & restock",
        danger: true,
        onConfirm: () => {
          if (paired) record(lines.map((l) => saleVoidedEvent(l.id)));
          setInventory((prev) => lines.reduce((acc, l) => restockFromLine(acc, l, l.qty - (l.returnedQty || 0)), prev));
          setSales((prev) => prev.filter((s) => (s.saleId || s.id) !== saleId));
          showToast("Bill deleted — stock restored");
        },
      });
    },
    [sales, confirm, showToast, paired, record]
  );

  // ---------- Backup ----------
  const restoreBackup = useCallback(
    (data) => {
      if (paired) {
        showToast("Disconnect from the cloud (Settings → Cloud sync) before restoring a backup — the cloud copy would undo it", "error");
        return;
      }
      if (!data || !Array.isArray(data.inventory) || !Array.isArray(data.sales)) {
        showToast("That file isn't a Stitchbook backup", "error");
        return;
      }
      confirm({
        title: "Restore backup?",
        message: `This replaces everything currently in the app with the backup (${data.inventory.length} items, ${data.sales.length} sale lines${data.exportedAt ? `, saved ${new Date(data.exportedAt).toLocaleString("en-IN")}` : ""}).`,
        confirmLabel: "Replace with backup",
        danger: true,
        onConfirm: () => {
          setInventory(data.inventory.map(normalizeItem));
          setSales(data.sales.map(normalizeSale));
          setSettings({ ...DEFAULT_SETTINGS, ...(data.settings || {}) });
          setCart([]);
          showToast("Backup restored");
        },
      });
    },
    [confirm, showToast, paired]
  );

  const resetAll = useCallback(() => {
    if (paired) {
      showToast("Disconnect from the cloud (Settings → Cloud sync) before erasing this laptop's data", "error");
      return;
    }
    confirm({
      title: "Reset all data?",
      message: "This clears all inventory, sales and settings. It cannot be undone — take a backup first if you might need the data.",
      confirmLabel: "Erase everything",
      danger: true,
      onConfirm: () => {
        setInventory([]);
        setSales([]);
        setSettings(DEFAULT_SETTINGS);
        setCart([]);
        showToast("All data cleared");
      },
    });
  }, [confirm, showToast, paired]);

  const lowStockCount = useMemo(
    () => inventory.filter((i) => i.quantity <= (settings.lowStockThreshold ?? 2)).length,
    [inventory, settings.lowStockThreshold]
  );

  const backupDays = settings.lastBackupAt ? Math.floor((openedAt - new Date(settings.lastBackupAt).getTime()) / 86400000) : null;
  const backupStale = (inventory.length > 0 || sales.length > 0) && (backupDays === null || backupDays >= 7);

  if (!loaded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stone-50 text-sm text-stone-500">
        <Tag className="mr-2 h-5 w-5 animate-pulse text-amber-500" /> Loading your stall data…
      </div>
    );
  }

  const common = { inventory, sales, settings, showToast, confirm };

  return (
    <div className="flex h-screen bg-stone-100 text-stone-900">
      <aside className="no-print flex w-60 shrink-0 flex-col bg-indigo-950 text-stone-200">
        <div className="flex items-center gap-2.5 px-5 pb-4 pt-6">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500 text-indigo-950">
            <Tag className="h-5 w-5" strokeWidth={2} />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-xl leading-tight text-white" style={{ ...serif, fontWeight: 600 }}>Stitchbook</h1>
            <p className="truncate text-[11px] text-indigo-300">{settings.shopName && settings.shopName !== "Stitchbook" ? settings.shopName : "Pop-up shop manager"}</p>
          </div>
        </div>
        <nav className="mt-2 flex-1 space-y-1 px-3">
          {NAV.map((n) => {
            const active = view === n.id;
            return (
              <button
                key={n.id}
                onClick={() => setView(n.id)}
                className={`group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition ${
                  active ? "bg-white/10 text-white" : "text-indigo-200 hover:bg-white/5 hover:text-white"
                }`}
              >
                <n.icon className={`h-4.5 w-4.5 ${active ? "text-amber-400" : "text-indigo-300 group-hover:text-amber-300"}`} strokeWidth={1.9} />
                <span className="flex-1">{n.label}</span>
                {n.id === "billing" && cart.length > 0 && (
                  <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-semibold text-indigo-950">{cart.reduce((s, c) => s + c.qty, 0)}</span>
                )}
                {n.id === "inventory" && lowStockCount > 0 && (
                  <span className="rounded-full bg-rose-500/90 px-1.5 text-[11px] font-semibold text-white" title="Low stock items">{lowStockCount}</span>
                )}
                {n.id === "labels" && labelQueue.length > 0 && (
                  <span className="rounded-full bg-indigo-400/40 px-1.5 text-[11px] font-semibold text-white">{labelQueue.length}</span>
                )}
                <span className="hidden text-[10px] text-indigo-400 xl:inline">{MOD_KEY}{n.key}</span>
              </button>
            );
          })}
        </nav>
        <div className="space-y-2 px-4 pb-5 text-xs text-indigo-300">
          <SyncStatus state={syncState} onOpen={() => setView("settings")} onSyncNow={() => sync.syncNow()} />
          {backupStale && (
            <button onClick={() => setView("settings")} className="flex w-full items-start gap-2 rounded-xl bg-amber-500/15 p-3 text-left text-amber-200 hover:bg-amber-500/25">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{backupDays === null ? "No backup taken yet." : `Last backup ${backupDays} days ago.`} Back up your data.</span>
            </button>
          )}
          <p>{inventory.length} items · {groupBills(sales).length} bills</p>
        </div>
      </aside>

      <main className="no-print flex-1 overflow-y-auto">
        {loadError && (
          <div className="m-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
            Couldn't open saved data ({loadError}). Changes may not be saved — restore from a backup in Settings.
          </div>
        )}
        <div className="mx-auto max-w-7xl p-6 lg:p-8">
          {view === "billing" && (
            <BillingView
              {...common}
              cart={cart}
              setCart={setCart}
              eventName={eventName}
              setEventName={setEventName}
              completeSale={completeSale}
              openPhotoImport={() => setPhotoImportOpen(true)}
              billPrefix={syncState.connection?.prefix}
              printReceipt={(bill) => setPrintJob({ kind: "receipt", bill })}
              active={view === "billing"}
            />
          )}
          {view === "inventory" && (
            <InventoryView
              {...common}
              saveItem={saveItem}
              deleteItem={deleteItem}
              deleteAllStock={deleteAllStock}
              adjustStock={adjustStock}
              importItems={importItems}
              addToLabels={(items) => {
                setLabelQueue((prev) => {
                  const next = [...prev];
                  items.forEach((it) => {
                    const ex = next.find((q) => q.sku === it.sku);
                    if (ex) ex.copies = Math.max(ex.copies, it.copies || 1);
                    else next.push({ sku: it.sku, copies: it.copies || 1 });
                  });
                  return next;
                });
                showToast(`${items.length} item${items.length === 1 ? "" : "s"} added to the label sheet`);
              }}
            />
          )}
          {view === "sales" && (
            <SalesView {...common} returnLine={returnLine} deleteBill={deleteBill} printReceipt={(bill) => setPrintJob({ kind: "receipt", bill })} />
          )}
          {view === "insights" && <InsightsView {...common} />}
          {view === "labels" && (
            <LabelsView {...common} queue={labelQueue} setQueue={setLabelQueue} printLabels={(labels, layout) => setPrintJob({ kind: "labels", labels, layout })} />
          )}
          {view === "settings" && (
            <SettingsView
              {...common}
              setSettings={setSettings}
              restoreBackup={restoreBackup}
              resetAll={resetAll}
              syncState={syncState}
              connectCloud={connectCloud}
              disconnectCloud={disconnectCloud}
            />
          )}
        </div>
      </main>

      {photoImportOpen && (
        <PhotoImport
          inventory={inventory}
          sales={sales}
          settings={settings}
          eventName={eventName}
          recordBills={recordBills}
          onClose={() => setPhotoImportOpen(false)}
        />
      )}

      <PrintArea job={printJob} settings={settings} inventory={inventory} />

      {toast && (
        <div
          key={toast.id}
          className={`no-print fixed bottom-5 right-5 z-50 flex max-w-sm items-start gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg ${
            toast.type === "error" ? "border-rose-200 bg-rose-50 text-rose-800" : "border-emerald-200 bg-white text-emerald-800"
          }`}
          role="status"
        >
          {toast.type === "error" ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
          <span className="flex-1">{toast.message}</span>
          <button onClick={() => setToast(null)} className="text-stone-400 hover:text-stone-700" aria-label="Dismiss">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <ConfirmDialog state={confirmState} onClose={() => setConfirmState(null)} />
    </div>
  );
}
