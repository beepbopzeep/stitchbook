import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import * as XLSX from "xlsx";
import { Tag, Plus, Trash2, Pencil, Upload, Download, Barcode, Package, Receipt, BarChart3, X, Search } from "lucide-react";

const EMPTY_ITEM = { sku: "", category: "", type: "", cloth: "", color: "", border: "", print: "", sellingPrice: "", costPrice: "", quantity: "", size: "", lot: "" };
const inputCls = "w-full border border-stone-300 px-2 py-1.5 text-sm focus:outline-none focus:border-indigo-900 bg-white";
const serif = { fontFamily: "'Fraunces', ui-serif, Georgia, serif" };
const DATABASE_NAME = "stitchbook-offline";
const DATABASE_VERSION = 1;
const DATA_STORE = "app-data";

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DATA_STORE)) {
        request.result.createObjectStore(DATA_STORE, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readOfflineData(key) {
  const db = await openDatabase();
  const transaction = db.transaction(DATA_STORE, "readonly");
  const record = await requestResult(transaction.objectStore(DATA_STORE).get(key));
  return record ? record.value : null;
}

async function writeOfflineData(key, value) {
  const db = await openDatabase();
  const transaction = db.transaction(DATA_STORE, "readwrite");
  await requestResult(transaction.objectStore(DATA_STORE).put({ key, value }));
}

async function readLegacyData(key) {
  if (!window.storage?.get) return null;
  const record = await window.storage.get(key, false);
  return record?.value ? JSON.parse(record.value) : null;
}

function fmt(n) {
  return `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

function itemLabel(item) {
  return [item.type, item.cloth, item.category].filter(Boolean).join(" · ") || item.sku;
}

function uniqueFieldValues(list, key) {
  return Array.from(new Set(list.map((item) => String(item[key] || "").trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
}

function generateSku(type, list) {
  const prefix = (type || "ITM").trim().slice(0, 3).toUpperCase() || "ITM";
  let n = list.filter((i) => i.sku.startsWith(prefix + "-")).length + 1;
  let sku = `${prefix}-${String(n).padStart(3, "0")}`;
  while (list.some((i) => i.sku === sku)) {
    n += 1;
    sku = `${prefix}-${String(n).padStart(3, "0")}`;
  }
  return sku;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="block text-xs text-stone-500 mb-1">{label}</span>
      {children}
    </label>
  );
}

function StatCard({ label, value, accent }) {
  return (
    <div className="bg-white border border-stone-200 p-4">
      <p className="text-xs text-stone-500 mb-1">{label}</p>
      <p className={`text-xl ${accent || ""}`} style={serif}>{value}</p>
    </div>
  );
}

function ChartCard({ title, children }) {
  return (
    <div className="bg-white border border-stone-200 p-4">
      <p className="text-sm font-medium mb-2">{title}</p>
      <ResponsiveContainer width="100%" height={220}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}

export default function Stitchbook() {
  const [inventory, setInventory] = useState([]);
  const [sales, setSales] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [activeTab, setActiveTab] = useState("inventory");
  const [newItem, setNewItem] = useState(EMPTY_ITEM);
  const [editingSku, setEditingSku] = useState(null);
  const [cart, setCart] = useState([]);
  const [eventName, setEventName] = useState("");
  const [scanInput, setScanInput] = useState("");
  const [scanError, setScanError] = useState("");
  const [analyticsEventFilter, setAnalyticsEventFilter] = useState("all");
  const [stockSearch, setStockSearch] = useState("");
  const [stockCategory, setStockCategory] = useState("");
  const [stockType, setStockType] = useState("");
  const [stockCloth, setStockCloth] = useState("");
  const [stockColor, setStockColor] = useState("");
  const [stockBorder, setStockBorder] = useState("");
  const [stockPrint, setStockPrint] = useState("");
  const [stockSize, setStockSize] = useState("");
  const [stockLot, setStockLot] = useState("");
  const [toast, setToast] = useState(null);
  const scanRef = useRef(null);
  const toastTimer = useRef(null);
  const fileRef = useRef(null);

  useEffect(() => {
    (async () => {
      try {
        let inv = await readOfflineData("inventory");
        if (inv === null) {
          inv = await readLegacyData("inventory");
          if (inv !== null) await writeOfflineData("inventory", inv);
        }
        if (inv !== null) setInventory(inv);
      } catch {
        // The app remains usable if the browser blocks local storage.
      }
      try {
        let sl = await readOfflineData("sales");
        if (sl === null) {
          sl = await readLegacyData("sales");
          if (sl !== null) await writeOfflineData("sales", sl);
        }
        if (sl !== null) setSales(sl);
      } catch {
        // The app remains usable if the browser blocks local storage.
      }
      setLoaded(true);
    })();
  }, []);

  useEffect(() => {
    if (activeTab === "billing" && scanRef.current) scanRef.current.focus();
  }, [activeTab, cart]);

  function showToast(message, type = "success") {
    setToast({ message, type });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3000);
  }

  async function persistInventory(next) {
    setInventory(next);
    try {
      await writeOfflineData("inventory", next);
    } catch {
      showToast("Could not save inventory changes", "error");
    }
  }

  async function persistSales(next) {
    setSales(next);
    try {
      await writeOfflineData("sales", next);
    } catch {
      showToast("Could not save the sale — note it down as backup", "error");
    }
  }

  function handleFormChange(field, value) {
    setNewItem((prev) => ({ ...prev, [field]: value }));
  }

  function startEdit(item) {
    setNewItem({ ...EMPTY_ITEM, ...item, costPrice: String(item.costPrice), sellingPrice: String(item.sellingPrice), quantity: String(item.quantity) });
    setEditingSku(item.sku);
  }

  function cancelEdit() {
    setNewItem(EMPTY_ITEM);
    setEditingSku(null);
  }

  function handleSubmitItem(e) {
    e.preventDefault();
    if (!newItem.type.trim() || newItem.sellingPrice === "" || newItem.quantity === "") {
      showToast("Fill in at least type, price and quantity", "error");
      return;
    }
    const cleanSku = newItem.sku.trim();
    if (editingSku) {
      if (cleanSku && cleanSku !== editingSku && inventory.some((i) => i.sku === cleanSku)) {
        showToast("That SKU is already used by another item", "error");
        return;
      }
      const finalSku = cleanSku || editingSku;
      const updated = inventory.map((i) =>
        i.sku === editingSku
          ? {
              sku: finalSku,
              name: itemLabel(newItem),
              category: newItem.category.trim(),
              type: newItem.type.trim(),
              cloth: newItem.cloth.trim(),
              color: newItem.color.trim(),
              border: newItem.border.trim(),
              print: newItem.print.trim(),
              size: newItem.size.trim(),
              lot: newItem.lot.trim(),
              costPrice: Number(newItem.costPrice) || 0,
              sellingPrice: Number(newItem.sellingPrice) || 0,
              quantity: Number(newItem.quantity) || 0,
            }
          : i
      );
      persistInventory(updated);
      showToast("Item updated", "success");
    } else {
      const sku = cleanSku || generateSku(newItem.type, inventory);
      if (inventory.some((i) => i.sku === sku)) {
        showToast("That SKU already exists — use a different one", "error");
        return;
      }
      const item = {
        sku,
        name: itemLabel(newItem),
        category: newItem.category.trim(),
        type: newItem.type.trim(),
        cloth: newItem.cloth.trim(),
        color: newItem.color.trim(),
        border: newItem.border.trim(),
        print: newItem.print.trim(),
        size: newItem.size.trim(),
        lot: newItem.lot.trim(),
        costPrice: Number(newItem.costPrice) || 0,
        sellingPrice: Number(newItem.sellingPrice) || 0,
        quantity: Number(newItem.quantity) || 0,
      };
      persistInventory([...inventory, item]);
      showToast(`Added ${itemLabel(item)} (${sku})`, "success");
    }
    setNewItem(EMPTY_ITEM);
    setEditingSku(null);
  }

  function handleDeleteItem(sku) {
    if (!window.confirm("Remove this item from inventory? Past sales records won't be affected.")) return;
    persistInventory(inventory.filter((i) => i.sku !== sku));
  }

  function handleDeleteStock() {
    if (inventory.length === 0) return;
    if (!window.confirm("Delete all current stock? Past sales records won't be affected. This cannot be undone.")) return;
    persistInventory([]);
    setCart([]);
    cancelEdit();
    showToast("All stock deleted", "success");
  }

  async function handleImportFile(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });
      let working = [...inventory];
      let added = 0;
      const get = (row, names) => {
        for (const n of names) {
          const key = Object.keys(row).find((k) => k.trim().toLowerCase() === n);
          if (key !== undefined && String(row[key]).trim() !== "") return row[key];
        }
        return "";
      };
      rows.forEach((row) => {
        const type = String(get(row, ["type"]) || "").trim();
        const category = String(get(row, ["category"]) || "").trim();
        const cloth = String(get(row, ["cloth", "fabric"]) || "").trim();
        const color = String(get(row, ["colour", "color"]) || "").trim();
        const border = String(get(row, ["border", "pattern", "design"]) || "").trim();
        const print = String(get(row, ["print"]) || "").trim();
        const size = String(get(row, ["size"]) || "").trim();
        const lot = String(get(row, ["lot", "lot number"]) || "").trim();
        const named = String(get(row, ["name", "item", "item name"]) || "").trim();
        const costPrice = Number(get(row, ["cost price", "costprice", "cost"]) || 0);
        const sellingPrice = Number(get(row, ["selling price", "sellingprice", "price", "mrp"]) || 0);
        const quantity = Number(get(row, ["quantity", "qty", "stock"]) || 0);
        let sku = String(get(row, ["sku"]) || "").trim();
        const isEmptyRow = !type && !category && !cloth && !color && !border && !print && !size && !lot && !named && !sku && !costPrice && !sellingPrice && !quantity;
        if (isEmptyRow) return;
        if (!sku || working.some((i) => i.sku === sku)) sku = generateSku(type, working);
        const item = {
          sku,
          category,
          type,
          cloth,
          color,
          border,
          print,
          size,
          lot,
          costPrice,
          sellingPrice,
          quantity,
        };
        item.name = named || itemLabel(item);
        working.push(item);
        added += 1;
      });
      persistInventory(working);
      showToast(added === 0 ? "No items found in that sheet" : `Added ${added} item${added === 1 ? "" : "s"} to current stock`, "success");
    } catch {
      showToast("Could not read that file — check it matches the template", "error");
    }
    e.target.value = "";
  }

  function exportInventory() {
    const ws = XLSX.utils.json_to_sheet(
      inventory.map((i) => ({
        SKU: i.sku,
        Category: i.category,
        Type: i.type,
        Cloth: i.cloth,
        Colour: i.color,
        Border: i.border,
        Print: i.print,
        Price: i.sellingPrice,
        Cost: i.costPrice,
        Quantity: i.quantity,
        Size: i.size,
        Lot: i.lot,
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Inventory");
    const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    downloadBlob(new Blob([out], { type: "application/octet-stream" }), "stitchbook-inventory.xlsx");
  }

  function downloadTemplate() {
    const ws = XLSX.utils.json_to_sheet([
      { SKU: "", Category: "Women", Type: "Kurta", Cloth: "Cotton", Colour: "Maroon", Border: "Zari", Print: "Block print", Price: 899, Cost: 400, Quantity: 5, Size: "M", Lot: "AW-01" },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Template");
    const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    downloadBlob(new Blob([out], { type: "application/octet-stream" }), "stitchbook-template.xlsx");
  }

  function exportSales() {
    const ws = XLSX.utils.json_to_sheet(
      sales.map((s) => ({
        Date: new Date(s.timestamp).toLocaleString("en-IN"),
        Event: s.event,
        SKU: s.sku,
        Category: s.category,
        Type: s.type,
        Cloth: s.cloth,
        Colour: s.color,
        Border: s.border,
        Print: s.print,
        Lot: s.lot,
        Size: s.size,
        Qty: s.qty,
        "Unit Price": s.unitPrice,
        "Cost Price": s.costPrice,
        Revenue: s.unitPrice * s.qty,
        Profit: (s.unitPrice - s.costPrice) * s.qty,
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Sales");
    const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    downloadBlob(new Blob([out], { type: "application/octet-stream" }), "stitchbook-sales.xlsx");
  }

  function handleScanSubmit() {
    const code = scanInput.trim();
    if (!code) return;
    const item = inventory.find((i) => i.sku.toLowerCase() === code.toLowerCase());
    if (!item) {
      setScanError(`No item with SKU "${code}"`);
      setScanInput("");
      return;
    }
    const inCart = cart.find((c) => c.sku === item.sku);
    const qtyInCart = inCart ? inCart.qty : 0;
    if (qtyInCart + 1 > item.quantity) {
      setScanError(`Only ${item.quantity} left in stock for ${[item.print, item.category, item.color].filter(Boolean).join(" · ") || item.sku}`);
      setScanInput("");
      return;
    }
    if (inCart) {
      setCart(cart.map((c) => (c.sku === item.sku ? { ...c, qty: c.qty + 1 } : c)));
    } else {
      setCart([...cart, { sku: item.sku, name: itemLabel(item), category: item.category, type: item.type, cloth: item.cloth, color: item.color, border: item.border, print: item.print, lot: item.lot, size: item.size, unitPrice: item.sellingPrice, costPrice: item.costPrice, qty: 1 }]);
    }
    setScanError("");
    setScanInput("");
  }

  function adjustCartQty(sku, delta) {
    const line = cart.find((c) => c.sku === sku);
    const invItem = inventory.find((i) => i.sku === sku);
    if (!line || !invItem) return;
    const nextQty = line.qty + delta;
    if (nextQty <= 0) {
      setCart(cart.filter((c) => c.sku !== sku));
      return;
    }
    if (nextQty > invItem.quantity) {
      setScanError(`Only ${invItem.quantity} left in stock for ${[invItem.print, invItem.category, invItem.color].filter(Boolean).join(" · ") || invItem.sku}`);
      return;
    }
    setCart(cart.map((c) => (c.sku === sku ? { ...c, qty: nextQty } : c)));
  }

  function removeCartLine(sku) {
    setCart(cart.filter((c) => c.sku !== sku));
  }

  const cartTotal = cart.reduce((s, c) => s + c.unitPrice * c.qty, 0);

  function handleCompleteSale() {
    if (cart.length === 0) return;
    const timestamp = new Date().toISOString();
    const saleId = crypto.randomUUID();
    const ev = eventName.trim() || "Unspecified event";
    const newSales = cart.map((c, index) => ({
      id: `${saleId}-${index}`,
      saleId,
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
    }));
    const nextInventory = inventory.map((i) => {
      const c = cart.find((x) => x.sku === i.sku);
      return c ? { ...i, quantity: i.quantity - c.qty } : i;
    });
    persistInventory(nextInventory);
    persistSales([...sales, ...newSales]);
    const total = cartTotal;
    setCart([]);
    showToast(`Sale recorded — ${fmt(total)}`, "success");
  }

  function undoCompletedSale(saleKey) {
    const saleLines = sales.filter((sale) => (sale.saleId || sale.id) === saleKey);
    if (saleLines.length === 0) {
      showToast("That sale can no longer be undone", "error");
      return;
    }

    const returnedQtyBySku = saleLines.reduce((totals, sale) => {
      totals[sale.sku] = (totals[sale.sku] || 0) + sale.qty;
      return totals;
    }, {});
    const knownSkus = new Set(inventory.map((item) => item.sku));
    const restoredInventory = inventory.map((item) =>
      returnedQtyBySku[item.sku]
        ? { ...item, quantity: Number(item.quantity) + returnedQtyBySku[item.sku] }
        : item
    );

    saleLines.forEach((sale) => {
      if (!knownSkus.has(sale.sku)) {
        restoredInventory.push({
          sku: sale.sku,
          name: sale.name,
          category: sale.category || "",
          type: sale.type || "",
          cloth: sale.cloth || "",
          color: sale.color || "",
          border: sale.border || "",
          print: sale.print || "",
          sellingPrice: sale.unitPrice,
          costPrice: sale.costPrice,
          quantity: returnedQtyBySku[sale.sku],
          size: sale.size || "",
          lot: sale.lot || "",
        });
      }
    });

    persistInventory(restoredInventory);
    persistSales(sales.filter((sale) => (sale.saleId || sale.id) !== saleKey));
    showToast("Sale undone — stock restored", "success");
  }

  function handleResetAll() {
    if (!window.confirm("This clears all inventory and sales data. This cannot be undone. Continue?")) return;
    persistInventory([]);
    persistSales([]);
    setCart([]);
    showToast("All data cleared", "success");
  }

  function clearStockFilters() {
    setStockSearch("");
    setStockCategory("");
    setStockType("");
    setStockCloth("");
    setStockColor("");
    setStockBorder("");
    setStockPrint("");
    setStockSize("");
    setStockLot("");
  }

  const stockCategoryOptions = useMemo(() => uniqueFieldValues(inventory, "category"), [inventory]);
  const stockTypeOptions = useMemo(() => uniqueFieldValues(inventory, "type"), [inventory]);
  const stockClothOptions = useMemo(() => uniqueFieldValues(inventory, "cloth"), [inventory]);
  const stockColorOptions = useMemo(() => uniqueFieldValues(inventory, "color"), [inventory]);
  const stockBorderOptions = useMemo(() => uniqueFieldValues(inventory, "border"), [inventory]);
  const stockPrintOptions = useMemo(() => uniqueFieldValues(inventory, "print"), [inventory]);
  const stockSizeOptions = useMemo(() => uniqueFieldValues(inventory, "size"), [inventory]);
  const stockLotOptions = useMemo(() => uniqueFieldValues(inventory, "lot"), [inventory]);

  const hasStockFilters = Boolean(
    stockSearch.trim() || stockCategory || stockType || stockCloth || stockColor || stockBorder || stockPrint || stockSize || stockLot
  );

  const filteredInventory = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return inventory.filter((item) => {
      if (stockCategory && item.category !== stockCategory) return false;
      if (stockType && item.type !== stockType) return false;
      if (stockCloth && item.cloth !== stockCloth) return false;
      if (stockColor && item.color !== stockColor) return false;
      if (stockBorder && item.border !== stockBorder) return false;
      if (stockPrint && item.print !== stockPrint) return false;
      if (stockSize && item.size !== stockSize) return false;
      if (stockLot && item.lot !== stockLot) return false;
      if (!q) return true;
      const haystack = [item.sku, item.name, item.category, item.type, item.cloth, item.color, item.border, item.print, item.size, item.lot]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [inventory, stockSearch, stockCategory, stockType, stockCloth, stockColor, stockBorder, stockPrint, stockSize, stockLot]);

  const events = useMemo(() => Array.from(new Set(sales.map((s) => s.event))), [sales]);
  const filteredSales = useMemo(
    () => (analyticsEventFilter === "all" ? sales : sales.filter((s) => s.event === analyticsEventFilter)),
    [sales, analyticsEventFilter]
  );
  const totals = useMemo(() => {
    let revenue = 0;
    let cost = 0;
    let units = 0;
    filteredSales.forEach((s) => {
      revenue += s.unitPrice * s.qty;
      cost += s.costPrice * s.qty;
      units += s.qty;
    });
    const profit = revenue - cost;
    return { revenue, cost, profit, units, margin: revenue ? (profit / revenue) * 100 : 0 };
  }, [filteredSales]);

  const aggregateBy = useCallback((key) => {
    const map = {};
    filteredSales.forEach((s) => {
      const k = s[key] && s[key].trim() ? s[key] : "Unspecified";
      if (!map[k]) map[k] = { name: k, units: 0, revenue: 0, profit: 0 };
      map[k].units += s.qty;
      map[k].revenue += s.unitPrice * s.qty;
      map[k].profit += (s.unitPrice - s.costPrice) * s.qty;
    });
    return Object.values(map).sort((a, b) => b.revenue - a.revenue);
  }, [filteredSales]);

  const byCategory = useMemo(() => aggregateBy("category"), [aggregateBy]);
  const byType = useMemo(() => aggregateBy("type"), [aggregateBy]);
  const byCloth = useMemo(() => aggregateBy("cloth"), [aggregateBy]);
  const byColor = useMemo(() => aggregateBy("color"), [aggregateBy]);
  const byBorder = useMemo(() => aggregateBy("border"), [aggregateBy]);
  const byPrint = useMemo(() => aggregateBy("print"), [aggregateBy]);

  if (!loaded) {
    return <div className="min-h-screen flex items-center justify-center bg-stone-50 text-stone-500 text-sm">Loading your stall data…</div>;
  }

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,600&family=Inter:wght@400;500;600&display=swap" />

      <header className="bg-indigo-950 text-stone-50 px-4 sm:px-8 py-5">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Tag className="w-6 h-6 text-amber-400" strokeWidth={1.75} />
            <h1 className="text-2xl" style={{ ...serif, fontWeight: 600 }}>Stitchbook</h1>
          </div>
          <p className="hidden sm:block text-sm text-stone-300">Inventory, billing &amp; sales insight for your stall</p>
        </div>
        <nav className="max-w-6xl mx-auto flex gap-1 mt-4">
          {[
            { id: "inventory", label: "Inventory", icon: Package },
            { id: "billing", label: "Bill a sale", icon: Receipt },
            { id: "analytics", label: "Analytics", icon: BarChart3 },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === t.id ? "bg-amber-500 text-indigo-950" : "text-stone-300 hover:bg-indigo-900"
              }`}
            >
              <t.icon className="w-4 h-4" strokeWidth={1.75} />
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="max-w-6xl mx-auto p-4 sm:p-8">
        {activeTab === "inventory" && (
          <div className="space-y-6">
            <form onSubmit={handleSubmitItem} className="bg-white border border-stone-200 border-t-4 border-t-amber-500 p-4 sm:p-6">
              <h2 className="text-lg font-semibold mb-4" style={serif}>{editingSku ? `Edit item — ${editingSku}` : "Add an item"}</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Field label="SKU (optional)"><input value={newItem.sku} onChange={(e) => handleFormChange("sku", e.target.value)} placeholder="auto-generated" className={inputCls} /></Field>
                <Field label="Category"><input value={newItem.category} onChange={(e) => handleFormChange("category", e.target.value)} placeholder="Women, Men…" className={inputCls} /></Field>
                <Field label="Type">
                  <input value={newItem.type} onChange={(e) => handleFormChange("type", e.target.value)} placeholder="Kurta, Saree…" list="type-options" className={inputCls} />
                </Field>
                <Field label="Cloth"><input value={newItem.cloth} onChange={(e) => handleFormChange("cloth", e.target.value)} placeholder="Cotton, Silk…" className={inputCls} /></Field>
                <Field label="Colour"><input value={newItem.color} onChange={(e) => handleFormChange("color", e.target.value)} className={inputCls} /></Field>
                <Field label="Border"><input value={newItem.border} onChange={(e) => handleFormChange("border", e.target.value)} className={inputCls} /></Field>
                <Field label="Print"><input value={newItem.print} onChange={(e) => handleFormChange("print", e.target.value)} className={inputCls} /></Field>
                <Field label="Size"><input value={newItem.size} onChange={(e) => handleFormChange("size", e.target.value)} className={inputCls} /></Field>
                <Field label="Lot"><input value={newItem.lot} onChange={(e) => handleFormChange("lot", e.target.value)} className={inputCls} /></Field>
                <Field label="Cost"><input type="number" value={newItem.costPrice} onChange={(e) => handleFormChange("costPrice", e.target.value)} className={inputCls} /></Field>
                <Field label="Price"><input type="number" value={newItem.sellingPrice} onChange={(e) => handleFormChange("sellingPrice", e.target.value)} className={inputCls} /></Field>
                <Field label="Quantity"><input type="number" value={newItem.quantity} onChange={(e) => handleFormChange("quantity", e.target.value)} className={inputCls} /></Field>
              </div>
              <datalist id="type-options">
                {Array.from(new Set(inventory.map((i) => i.type))).map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <div className="flex gap-2 mt-4">
                <button type="submit" className="flex items-center gap-1.5 bg-indigo-950 text-stone-50 px-4 py-2 text-sm font-medium hover:bg-indigo-900">
                  {editingSku ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  {editingSku ? "Save changes" : "Add item"}
                </button>
                {editingSku && (
                  <button type="button" onClick={cancelEdit} className="px-4 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100">Cancel</button>
                )}
              </div>
            </form>

            <div className="bg-white border border-stone-200 p-4 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h2 className="text-lg font-semibold" style={serif}>
                  Current stock ({hasStockFilters ? `${filteredInventory.length} of ${inventory.length}` : inventory.length})
                </h2>
                <div className="flex flex-wrap gap-2">
                  <button onClick={downloadTemplate} className="text-xs font-medium text-stone-600 border border-stone-300 px-3 py-1.5 hover:bg-stone-100">Download Excel template</button>
                  <button onClick={() => fileRef.current && fileRef.current.click()} className="flex items-center gap-1.5 text-xs font-medium text-stone-600 border border-stone-300 px-3 py-1.5 hover:bg-stone-100"><Upload className="w-3.5 h-3.5" />Add Excel to stock</button>
                  <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleImportFile} className="hidden" />
                  <button onClick={exportInventory} disabled={inventory.length === 0} className="flex items-center gap-1.5 text-xs font-medium text-stone-600 border border-stone-300 px-3 py-1.5 hover:bg-stone-100 disabled:opacity-40"><Download className="w-3.5 h-3.5" />Export Excel</button>
                  <button onClick={handleDeleteStock} disabled={inventory.length === 0} className="flex items-center gap-1.5 text-xs font-medium text-rose-700 border border-rose-300 px-3 py-1.5 hover:bg-rose-50 disabled:opacity-40"><Trash2 className="w-3.5 h-3.5" />Delete stock</button>
                </div>
              </div>

              {inventory.length > 0 && (
                <div className="space-y-3 mb-4">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-stone-400 pointer-events-none" />
                    <input
                      value={stockSearch}
                      onChange={(e) => setStockSearch(e.target.value)}
                      placeholder="Search by SKU, name, category, colour, size…"
                      className={`${inputCls} pl-8 pr-8`}
                    />
                    {stockSearch && (
                      <button type="button" onClick={() => setStockSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-stone-400 hover:text-stone-700" aria-label="Clear search">
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      { label: "Category", value: stockCategory, set: setStockCategory, options: stockCategoryOptions, all: "All categories" },
                      { label: "Type", value: stockType, set: setStockType, options: stockTypeOptions, all: "All types" },
                      { label: "Cloth", value: stockCloth, set: setStockCloth, options: stockClothOptions, all: "All cloth" },
                      { label: "Colour", value: stockColor, set: setStockColor, options: stockColorOptions, all: "All colours" },
                      { label: "Border", value: stockBorder, set: setStockBorder, options: stockBorderOptions, all: "All borders" },
                      { label: "Print", value: stockPrint, set: setStockPrint, options: stockPrintOptions, all: "All prints" },
                      { label: "Size", value: stockSize, set: setStockSize, options: stockSizeOptions, all: "All sizes" },
                      { label: "Lot", value: stockLot, set: setStockLot, options: stockLotOptions, all: "All lots" },
                    ].map((filter) => (
                      <label key={filter.label} className="block">
                        <span className="block text-xs text-stone-500 mb-1">{filter.label}</span>
                        <select value={filter.value} onChange={(e) => filter.set(e.target.value)} className={inputCls}>
                          <option value="">{filter.all}</option>
                          {filter.options.map((option) => (
                            <option key={option} value={option}>{option}</option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  {hasStockFilters && (
                    <button type="button" onClick={clearStockFilters} className="text-xs font-medium text-stone-600 hover:text-indigo-900">Clear filters</button>
                  )}
                </div>
              )}

              {inventory.length === 0 ? (
                <p className="text-sm text-stone-500 py-8 text-center">No items yet — add your first item above, or import your Excel sheet.</p>
              ) : filteredInventory.length === 0 ? (
                <p className="text-sm text-stone-500 py-8 text-center">No items match your search. Try a different term or clear the filters.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-stone-500 border-b border-stone-200">
                        <th className="py-2 pr-3 font-medium">SKU</th>
                        <th className="py-2 pr-3 font-medium">Category</th>
                        <th className="py-2 pr-3 font-medium">Type</th>
                        <th className="py-2 pr-3 font-medium">Cloth</th>
                        <th className="py-2 pr-3 font-medium">Colour</th>
                        <th className="py-2 pr-3 font-medium">Border</th>
                        <th className="py-2 pr-3 font-medium">Print</th>
                        <th className="py-2 pr-3 font-medium text-right">Price</th>
                        <th className="py-2 pr-3 font-medium text-right">Cost</th>
                        <th className="py-2 pr-3 font-medium text-right">Quantity</th>
                        <th className="py-2 pr-3 font-medium">Size</th>
                        <th className="py-2 pr-3 font-medium">Lot</th>
                        <th className="py-2 pr-3 font-medium"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredInventory.map((i) => (
                        <tr key={i.sku} className="border-b border-stone-100">
                          <td className="py-2 pr-3 font-mono text-xs text-stone-500">{i.sku}</td>
                          <td className="py-2 pr-3">{i.category}</td>
                          <td className="py-2 pr-3">{i.type}</td>
                          <td className="py-2 pr-3">{i.cloth}</td>
                          <td className="py-2 pr-3">{i.color}</td>
                          <td className="py-2 pr-3">{i.border}</td>
                          <td className="py-2 pr-3">{i.print}</td>
                          <td className="py-2 pr-3 text-right">{fmt(i.sellingPrice)}</td>
                          <td className="py-2 pr-3 text-right">{fmt(i.costPrice)}</td>
                          <td className={`py-2 pr-3 text-right ${i.quantity <= 2 ? "text-rose-600 font-semibold" : ""}`}>{i.quantity}</td>
                          <td className="py-2 pr-3">{i.size}</td>
                          <td className="py-2 pr-3">{i.lot}</td>
                          <td className="py-2 pr-3 text-right whitespace-nowrap">
                            <button onClick={() => startEdit(i)} className="p-1 text-stone-400 hover:text-indigo-900"><Pencil className="w-4 h-4" /></button>
                            <button onClick={() => handleDeleteItem(i.sku)} className="p-1 text-stone-400 hover:text-rose-600"><Trash2 className="w-4 h-4" /></button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <p className="text-xs text-stone-400 text-center max-w-2xl mx-auto">
              Print each SKU as a QR code or barcode label using your label printer's own app, and stick it on the garment tag. Any USB or Bluetooth scanner works here — it just "types" the SKU into the scan box on the Bill a sale tab, so no special integration is needed.
            </p>
            <div className="text-center">
              <button onClick={handleResetAll} className="text-xs text-stone-400 hover:text-rose-600 underline">Reset all data</button>
            </div>
          </div>
        )}

        {activeTab === "billing" && (
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
            <div className="lg:col-span-3 space-y-4">
              <div className="bg-white border border-stone-200 border-t-4 border-t-amber-500 p-4 sm:p-6">
                <label className="block text-xs text-stone-500 mb-1">Event / stall name (optional)</label>
                <input value={eventName} onChange={(e) => setEventName(e.target.value)} placeholder="e.g. Sunday Flea Market, Koramangala" className={inputCls + " mb-4"} />
                <label className="block text-xs text-stone-500 mb-1">Scan or type SKU, then press Enter</label>
                <div className="flex items-center gap-2 border border-stone-300 focus-within:border-indigo-900 px-3 py-2 bg-white">
                  <Barcode className="w-5 h-5 text-stone-400 shrink-0" />
                  <input
                    ref={scanRef}
                    value={scanInput}
                    onChange={(e) => setScanInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleScanSubmit();
                      }
                    }}
                    placeholder="SKU"
                    className="w-full outline-none text-sm"
                    autoFocus
                  />
                </div>
                {scanError && <p className="text-xs text-rose-600 mt-2">{scanError}</p>}
                {inventory.length === 0 && <p className="text-xs text-stone-400 mt-3">Add items in the Inventory tab first — there's nothing to sell yet.</p>}
              </div>
            </div>

            <div className="lg:col-span-2">
              <div className="bg-white border border-stone-200 p-4 sm:p-6">
                <h2 className="text-lg font-semibold mb-3" style={serif}>Current sale</h2>
                {cart.length === 0 ? (
                  <p className="text-sm text-stone-500 py-6 text-center">Scan or type a SKU to start a sale.</p>
                ) : (
                  <div className="space-y-3">
                    {cart.map((c) => (
                      <div key={c.sku} className="flex items-start justify-between gap-2 text-sm border-b border-stone-100 pb-2">
                        <div>
                          <p className="font-medium">{[c.print, c.category].filter(Boolean).join(" · ") || c.sku}</p>
                          <p className="text-xs text-stone-500">{[c.color, c.type, c.size].filter(Boolean).join(" · ")}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button onClick={() => adjustCartQty(c.sku, -1)} className="w-6 h-6 border border-stone-300 text-stone-600">−</button>
                          <span className="w-5 text-center">{c.qty}</span>
                          <button onClick={() => adjustCartQty(c.sku, 1)} className="w-6 h-6 border border-stone-300 text-stone-600">+</button>
                          <span className="w-16 text-right">{fmt(c.unitPrice * c.qty)}</span>
                          <button onClick={() => removeCartLine(c.sku)} className="text-stone-400 hover:text-rose-600"><X className="w-4 h-4" /></button>
                        </div>
                      </div>
                    ))}
                    <div className="flex items-center justify-between pt-2 text-base font-semibold">
                      <span>Total</span>
                      <span style={serif}>{fmt(cartTotal)}</span>
                    </div>
                    <button onClick={handleCompleteSale} className="w-full bg-emerald-700 text-white py-2.5 text-sm font-medium hover:bg-emerald-800 mt-2">Complete sale</button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === "analytics" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <select value={analyticsEventFilter} onChange={(e) => setAnalyticsEventFilter(e.target.value)} className={inputCls + " w-auto"}>
                <option value="all">All events</option>
                {events.map((ev) => (
                  <option key={ev} value={ev}>{ev}</option>
                ))}
              </select>
              <button onClick={exportSales} disabled={sales.length === 0} className="flex items-center gap-1.5 text-xs font-medium text-stone-600 border border-stone-300 px-3 py-1.5 hover:bg-stone-100 disabled:opacity-40"><Download className="w-3.5 h-3.5" />Export sales to Excel</button>
            </div>

            {filteredSales.length === 0 ? (
              <div className="bg-white border border-stone-200 p-10 text-center text-sm text-stone-500">No sales recorded yet — completed sales will show up here.</div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <StatCard label="Revenue" value={fmt(totals.revenue)} />
                  <StatCard label="Profit" value={fmt(totals.profit)} accent="text-emerald-700" />
                  <StatCard label="Margin" value={`${totals.margin.toFixed(1)}%`} />
                  <StatCard label="Items sold" value={totals.units} />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <ChartCard title="Revenue by category">
                    <BarChart data={byCategory} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="revenue" fill="#d97706" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Revenue by type">
                    <BarChart data={byType} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="revenue" fill="#d97706" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Units sold by cloth">
                    <BarChart data={byCloth} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="units" fill="#1e3a5f" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Units sold by colour">
                    <BarChart data={byColor} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="units" fill="#1e3a5f" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Units sold by border / pattern">
                    <BarChart data={byBorder} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="units" fill="#0f766e" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Units sold by print">
                    <BarChart data={byPrint} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="units" fill="#0f766e" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Profit by category">
                    <BarChart data={byCategory} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="profit" fill="#15803d" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Profit by type">
                    <BarChart data={byType} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="profit" fill="#15803d" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Revenue by cloth">
                    <BarChart data={byCloth} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="revenue" fill="#d97706" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Revenue by colour">
                    <BarChart data={byColor} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="revenue" fill="#d97706" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Revenue by border / pattern">
                    <BarChart data={byBorder} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="revenue" fill="#d97706" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Revenue by print">
                    <BarChart data={byPrint} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="revenue" fill="#d97706" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Profit by cloth">
                    <BarChart data={byCloth} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="profit" fill="#15803d" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Profit by colour">
                    <BarChart data={byColor} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="profit" fill="#15803d" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Profit by border / pattern">
                    <BarChart data={byBorder} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="profit" fill="#15803d" />
                    </BarChart>
                  </ChartCard>
                  <ChartCard title="Profit by print">
                    <BarChart data={byPrint} margin={{ top: 5, right: 10, left: -10, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => fmt(v)} />
                      <Bar dataKey="profit" fill="#15803d" />
                    </BarChart>
                  </ChartCard>
                </div>

                <div className="bg-white border border-stone-200 p-4 sm:p-6">
                  <h2 className="text-lg font-semibold mb-3" style={serif}>Sales history ({filteredSales.length})</h2>
                  <div className="overflow-x-auto max-h-96 overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-white">
                        <tr className="text-left text-stone-500 border-b border-stone-200">
                          <th className="py-2 pr-3 font-medium">Date</th>
                          <th className="py-2 pr-3 font-medium">Event</th>
                          <th className="py-2 pr-3 font-medium">Item</th>
                          <th className="py-2 pr-3 font-medium">Colour</th>
                          <th className="py-2 pr-3 font-medium text-right">Qty</th>
                          <th className="py-2 pr-3 font-medium text-right">Revenue</th>
                          <th className="py-2 pr-3 font-medium text-right">Profit</th>
                          <th className="py-2 pr-3 font-medium"><span className="sr-only">Actions</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...filteredSales].reverse().map((s) => (
                          <tr key={s.id} className="border-b border-stone-100">
                            <td className="py-2 pr-3 text-xs text-stone-500">{new Date(s.timestamp).toLocaleDateString("en-IN")}</td>
                            <td className="py-2 pr-3">{s.event}</td>
                            <td className="py-2 pr-3">{[s.print, s.category, s.color].filter(Boolean).join(" · ") || s.sku}</td>
                            <td className="py-2 pr-3">{s.color}</td>
                            <td className="py-2 pr-3 text-right">{s.qty}</td>
                            <td className="py-2 pr-3 text-right">{fmt(s.unitPrice * s.qty)}</td>
                            <td className="py-2 pr-3 text-right text-emerald-700">{fmt((s.unitPrice - s.costPrice) * s.qty)}</td>
                            <td className="py-2 pr-3 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm("Delete this completed sale and restore its stock?")) {
                                    undoCompletedSale(s.saleId || s.id);
                                  }
                                }}
                                className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-800"
                                aria-label={`Delete sale for ${s.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" /> Delete sale
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </main>

      {toast && (
        <div className={`fixed bottom-4 right-4 px-4 py-3 text-sm font-medium shadow-lg border max-w-sm ${toast.type === "error" ? "bg-rose-50 text-rose-800 border-rose-300" : "bg-emerald-50 text-emerald-800 border-emerald-300"}`}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
