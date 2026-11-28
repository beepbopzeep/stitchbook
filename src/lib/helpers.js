import * as XLSX from "xlsx";

export const ATTRIBUTES = [
  { key: "category", label: "Category", plural: "categories" },
  { key: "type", label: "Type", plural: "types" },
  { key: "cloth", label: "Cloth", plural: "cloth" },
  { key: "color", label: "Colour", plural: "colours" },
  { key: "border", label: "Border", plural: "borders" },
  { key: "print", label: "Print", plural: "prints" },
  { key: "size", label: "Size", plural: "sizes" },
  { key: "lot", label: "Lot", plural: "lots" },
];

export const PAYMENT_METHODS = ["Cash", "UPI", "Card", "Other"];

export const DEFAULT_SETTINGS = {
  shopName: "Stitchbook",
  tagline: "",
  phone: "",
  address: "",
  gstin: "",
  receiptFooter: "Thank you for shopping with us!",
  lowStockThreshold: 2,
  nextBillNo: 1,
  lastBackupAt: null,
  defaultEvent: "",
};

export function str(v) {
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

// Parses numbers the way people type them in sheets: "₹1,299", " 450 ", "12.5".
export function num(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const cleaned = str(v).replace(/[^0-9.-]/g, "");
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

export function money(v) {
  return Math.max(0, Math.round(num(v) * 100) / 100);
}

export function qtyInt(v) {
  return Math.max(0, Math.floor(num(v)));
}

export function fmt(n) {
  return `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

export function fmtExact(n) {
  const v = Math.round(Number(n || 0) * 100) / 100;
  const digits = Number.isInteger(v) ? 0 : 2;
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function itemLabel(item) {
  return [item.type, item.cloth, item.category].map(str).filter(Boolean).join(" · ") || str(item.sku);
}

export function itemDetail(item) {
  return [item.color, item.border, item.print, item.size].map(str).filter(Boolean).join(" · ");
}

// A bill line for one piece of an item, at its list price.
export function cartLine(item) {
  return {
    sku: item.sku,
    name: itemLabel(item),
    category: item.category,
    type: item.type,
    cloth: item.cloth,
    color: item.color,
    border: item.border,
    print: item.print,
    lot: item.lot,
    size: item.size,
    unitPrice: item.sellingPrice,
    listPrice: item.sellingPrice,
    costPrice: item.costPrice,
    qty: 1,
  };
}

export function uniqueFieldValues(list, key) {
  return Array.from(new Set(list.map((item) => str(item[key])).filter(Boolean))).sort((a, b) => a.localeCompare(b));
}

export function generateSku(type, list) {
  const prefix = str(type).replace(/[^a-z0-9]/gi, "").slice(0, 3).toUpperCase() || "ITM";
  const taken = new Set(list.map((i) => str(i.sku).toUpperCase()));
  let n = list.filter((i) => str(i.sku).toUpperCase().startsWith(prefix + "-")).length + 1;
  let sku = `${prefix}-${String(n).padStart(3, "0")}`;
  while (taken.has(sku)) {
    n += 1;
    sku = `${prefix}-${String(n).padStart(3, "0")}`;
  }
  return sku;
}

export function normalizeItem(raw) {
  const item = {
    sku: str(raw.sku),
    category: str(raw.category),
    type: str(raw.type),
    cloth: str(raw.cloth),
    color: str(raw.color),
    border: str(raw.border),
    print: str(raw.print),
    size: str(raw.size),
    lot: str(raw.lot),
    costPrice: money(raw.costPrice),
    sellingPrice: money(raw.sellingPrice),
    quantity: qtyInt(raw.quantity),
    // Pieces a website checkout is holding (cloud sync only; 0 otherwise).
    held: qtyInt(raw.held),
    createdAt: raw.createdAt || new Date().toISOString(),
  };
  item.name = str(raw.name) || itemLabel(item);
  return item;
}

export function normalizeSale(raw) {
  const qty = Math.max(1, qtyInt(raw.qty) || 1);
  return {
    ...raw,
    sku: str(raw.sku),
    saleId: raw.saleId || raw.id,
    event: str(raw.event) || "Unspecified event",
    qty,
    unitPrice: money(raw.unitPrice),
    costPrice: money(raw.costPrice),
    discount: money(raw.discount),
    returnedQty: Math.min(qty, qtyInt(raw.returnedQty)),
    paymentMethod: str(raw.paymentMethod) || "Cash",
  };
}

// Values for one sale line after discounts and returns.
export function lineNet(s) {
  const qty = s.qty || 0;
  const kept = Math.max(0, qty - (s.returnedQty || 0));
  const gross = (s.unitPrice || 0) * qty;
  const lineRevenue = gross - (s.discount || 0);
  const revenue = qty ? (lineRevenue * kept) / qty : 0;
  const cost = (s.costPrice || 0) * kept;
  return { units: kept, revenue, cost, profit: revenue - cost };
}

export function dayKey(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function todayKey() {
  return dayKey(Date.now());
}

export function formatDateTime(ts) {
  return new Date(ts).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function formatDate(ts) {
  return new Date(ts).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSheet(rows, sheetName, filename) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  downloadBlob(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename);
}

export function stamp() {
  return new Date().toISOString().slice(0, 10);
}

// Groups flat sale lines into bills.
export function groupBills(sales) {
  const map = new Map();
  sales.forEach((s) => {
    const key = s.saleId || s.id;
    if (!map.has(key)) {
      map.set(key, {
        saleId: key,
        billNo: s.billNo,
        timestamp: s.timestamp,
        event: s.event,
        paymentMethod: s.paymentMethod,
        customerName: s.customerName || "",
        customerPhone: s.customerPhone || "",
        lines: [],
      });
    }
    map.get(key).lines.push(s);
  });
  return Array.from(map.values()).map((bill) => {
    let gross = 0;
    let discount = 0;
    let net = 0;
    let profit = 0;
    let units = 0;
    let returned = 0;
    bill.lines.forEach((l) => {
      gross += l.unitPrice * l.qty;
      discount += l.discount || 0;
      const n = lineNet(l);
      net += n.revenue;
      profit += n.profit;
      units += n.units;
      returned += l.returnedQty || 0;
    });
    return { ...bill, gross, discount, net, profit, units, returned };
  });
}
