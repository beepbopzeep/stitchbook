import { useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { Plus, Pencil, Trash2, Upload, Download, Search, X, Copy, QrCode, FileSpreadsheet, Package, Filter, ArrowUpDown, ArrowUp, ArrowDown, Minus, Boxes, IndianRupee, AlertTriangle } from "lucide-react";
import { ATTRIBUTES, fmt, str, num, uniqueFieldValues, itemLabel, downloadSheet, stamp } from "../lib/helpers.js";
import { Button, Card, Field, IconButton, Modal, StatCard, EmptyState, Badge } from "../components/ui.jsx";
import { inputCls } from "../components/styles.js";

const EMPTY_FORM = { sku: "", category: "", type: "", cloth: "", color: "", border: "", print: "", size: "", lot: "", costPrice: "", sellingPrice: "", quantity: "" };

const IMPORT_ALIASES = {
  sku: ["sku", "code", "barcode", "item code"],
  category: ["category"],
  type: ["type", "item type"],
  cloth: ["cloth", "fabric", "material"],
  color: ["colour", "color"],
  border: ["border", "pattern", "design"],
  print: ["print"],
  size: ["size"],
  lot: ["lot", "lot number", "lot no", "batch"],
  name: ["name", "item", "item name"],
  costPrice: ["cost price", "costprice", "cost", "cp", "purchase price"],
  sellingPrice: ["selling price", "sellingprice", "price", "mrp", "sp"],
  quantity: ["quantity", "qty", "stock", "units"],
};

function readRow(row, names) {
  const keys = Object.keys(row);
  for (const n of names) {
    const key = keys.find((k) => k.trim().toLowerCase() === n);
    if (key !== undefined && str(row[key]) !== "") return row[key];
  }
  return "";
}

const COLUMNS = [
  { key: "sku", label: "SKU" },
  { key: "type", label: "Item" },
  { key: "color", label: "Details" },
  { key: "lot", label: "Lot" },
  { key: "sellingPrice", label: "Price", right: true },
  { key: "costPrice", label: "Cost", right: true },
  { key: "margin", label: "Margin", right: true },
  { key: "quantity", label: "Stock", right: true },
];

export default function InventoryView({ inventory, settings, saveItem, deleteItem, deleteAllStock, adjustStock, importItems, addToLabels, showToast }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingSku, setEditingSku] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formError, setFormError] = useState("");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});
  const [showFilters, setShowFilters] = useState(false);
  const [stockStatus, setStockStatus] = useState("all");
  const [sort, setSort] = useState({ key: "sku", dir: "asc" });
  const [selected, setSelected] = useState(() => new Set());
  const fileRef = useRef(null);
  const threshold = Number(settings.lowStockThreshold ?? 2);

  const options = useMemo(() => {
    const o = {};
    ATTRIBUTES.forEach((a) => {
      o[a.key] = uniqueFieldValues(inventory, a.key);
    });
    return o;
  }, [inventory]);

  const summary = useMemo(() => {
    let units = 0;
    let costValue = 0;
    let retailValue = 0;
    let low = 0;
    let out = 0;
    inventory.forEach((i) => {
      units += i.quantity;
      costValue += i.costPrice * i.quantity;
      retailValue += i.sellingPrice * i.quantity;
      if (i.quantity === 0) out += 1;
      else if (i.quantity <= threshold) low += 1;
    });
    return { units, costValue, retailValue, low, out };
  }, [inventory, threshold]);

  const activeFilterCount = Object.values(filters).filter(Boolean).length;
  const hasFilters = Boolean(search.trim() || activeFilterCount || stockStatus !== "all");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = inventory.filter((item) => {
      for (const [k, v] of Object.entries(filters)) if (v && item[k] !== v) return false;
      if (stockStatus === "low" && !(item.quantity > 0 && item.quantity <= threshold)) return false;
      if (stockStatus === "out" && item.quantity !== 0) return false;
      if (stockStatus === "in" && item.quantity === 0) return false;
      if (!q) return true;
      return [item.sku, item.name, ...ATTRIBUTES.map((a) => item[a.key])].join(" ").toLowerCase().includes(q);
    });
    const dir = sort.dir === "asc" ? 1 : -1;
    const val = (i) => (sort.key === "margin" ? i.sellingPrice - i.costPrice : i[sort.key]);
    return [...list].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
      return String(va ?? "").localeCompare(String(vb ?? ""), undefined, { numeric: true }) * dir;
    });
  }, [inventory, search, filters, stockStatus, threshold, sort]);

  function openNew() {
    setForm(EMPTY_FORM);
    setEditingSku(null);
    setFormError("");
    setFormOpen(true);
  }

  function openEdit(item) {
    setForm({ ...EMPTY_FORM, ...item, costPrice: String(item.costPrice), sellingPrice: String(item.sellingPrice), quantity: String(item.quantity) });
    setEditingSku(item.sku);
    setFormError("");
    setFormOpen(true);
  }

  function openDuplicate(item) {
    setForm({ ...EMPTY_FORM, ...item, sku: "", costPrice: String(item.costPrice), sellingPrice: String(item.sellingPrice), quantity: "1" });
    setEditingSku(null);
    setFormError("");
    setFormOpen(true);
  }

  function submit(e, keepOpen = false) {
    e?.preventDefault();
    const err = saveItem(form, editingSku);
    if (err) {
      setFormError(err);
      return;
    }
    if (keepOpen && !editingSku) {
      // Keep the descriptive fields for fast entry of similar pieces.
      setForm((f) => ({ ...f, sku: "", color: "", quantity: "1" }));
      setFormError("");
      return;
    }
    setFormOpen(false);
    setEditingSku(null);
    setForm(EMPTY_FORM);
  }

  async function handleImportFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });
      const items = [];
      rows.forEach((row) => {
        const out = {};
        Object.entries(IMPORT_ALIASES).forEach(([field, names]) => {
          out[field] = readRow(row, names);
        });
        ["costPrice", "sellingPrice", "quantity"].forEach((k) => {
          out[k] = num(out[k]);
        });
        Object.keys(out).forEach((k) => {
          if (typeof out[k] !== "number") out[k] = str(out[k]);
        });
        const empty = Object.values(out).every((v) => v === "" || v === 0);
        if (!empty) items.push(out);
      });
      if (!items.length) {
        showToast("No items found in that sheet — check the column headings match the template", "error");
        return;
      }
      const { added, restocked } = importItems(items);
      const parts = [];
      if (added) parts.push(`added ${added} new item${added === 1 ? "" : "s"}`);
      if (restocked) parts.push(`restocked ${restocked} existing SKU${restocked === 1 ? "" : "s"}`);
      showToast(`Import done — ${parts.join(", ")}`);
    } catch {
      showToast("Could not read that file — check it matches the template", "error");
    }
  }

  function exportInventory() {
    downloadSheet(
      inventory.map((i) => ({
        SKU: i.sku,
        Category: i.category,
        Type: i.type,
        Cloth: i.cloth,
        Colour: i.color,
        Border: i.border,
        Print: i.print,
        Size: i.size,
        Lot: i.lot,
        Cost: i.costPrice,
        Price: i.sellingPrice,
        Quantity: i.quantity,
        "Stock value (cost)": i.costPrice * i.quantity,
      })),
      "Inventory",
      `stitchbook-inventory-${stamp()}.xlsx`
    );
  }

  function downloadTemplate() {
    downloadSheet(
      [
        { SKU: "", Category: "Women", Type: "Saree", Cloth: "Silk", Colour: "Maroon", Border: "Zari", Print: "Plain", Size: "Free", Lot: "LOT-01", Cost: 1200, Price: 2499, Quantity: 3 },
        { SKU: "", Category: "Women", Type: "Kurta", Cloth: "Cotton", Colour: "Indigo", Border: "", Print: "Block print", Size: "M", Lot: "LOT-01", Cost: 400, Price: 899, Quantity: 5 },
      ],
      "Template",
      "stitchbook-template.xlsx"
    );
  }

  function toggleSort(key) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "quantity" ? "asc" : "asc" }));
  }

  function toggleSelect(sku) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(sku)) next.delete(sku);
      else next.add(sku);
      return next;
    });
  }

  const allVisibleSelected = filtered.length > 0 && filtered.every((i) => selected.has(i.sku));
  const selectedItems = inventory.filter((i) => selected.has(i.sku));

  function clearFilters() {
    setSearch("");
    setFilters({});
    setStockStatus("all");
  }

  const marginPreview = num(form.sellingPrice) - num(form.costPrice);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold" style={{ fontFamily: "'Fraunces', serif" }}>Inventory</h2>
          <p className="text-sm text-stone-500">Everything you're carrying to the next event.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button icon={FileSpreadsheet} onClick={downloadTemplate} size="sm">Template</Button>
          <Button icon={Upload} onClick={() => fileRef.current?.click()} size="sm">Import Excel</Button>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleImportFile} className="hidden" />
          <Button icon={Download} onClick={exportInventory} disabled={!inventory.length} size="sm">Export</Button>
          <Button variant="primary" icon={Plus} onClick={openNew}>Add item</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Items (SKUs)" value={inventory.length} sub={`${summary.units} pieces in stock`} icon={Package} />
        <StatCard label="Stock value (cost)" value={fmt(summary.costValue)} icon={IndianRupee} />
        <StatCard label="Stock value (MRP)" value={fmt(summary.retailValue)} sub={`Potential profit ${fmt(summary.retailValue - summary.costValue)}`} tone="good" icon={Boxes} />
        <StatCard label="Needs restock" value={summary.low + summary.out} sub={`${summary.out} sold out · ${summary.low} running low`} tone={summary.low + summary.out ? "bad" : "default"} icon={AlertTriangle} />
      </div>

      <Card>
        {inventory.length === 0 ? (
          <EmptyState icon={Package} title="No stock yet">
            Add your first item, or download the Excel template, fill in your lot and import it.
            <div className="mt-4 flex justify-center gap-2">
              <Button variant="primary" icon={Plus} onClick={openNew}>Add item</Button>
              <Button icon={Upload} onClick={() => fileRef.current?.click()}>Import Excel</Button>
            </div>
          </EmptyState>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="relative min-w-[240px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search SKU, type, colour, lot…" className={`${inputCls} pl-9 pr-8`} />
                {search && (
                  <button onClick={() => setSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-stone-400 hover:text-stone-700" aria-label="Clear search">
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className="flex rounded-lg border border-stone-300 bg-white p-0.5 text-xs font-medium shadow-sm">
                {[
                  ["all", "All"],
                  ["in", "In stock"],
                  ["low", "Low"],
                  ["out", "Sold out"],
                ].map(([id, label]) => (
                  <button key={id} onClick={() => setStockStatus(id)} className={`rounded-md px-2.5 py-1.5 ${stockStatus === id ? "bg-indigo-950 text-white" : "text-stone-600 hover:bg-stone-100"}`}>
                    {label}
                  </button>
                ))}
              </div>
              <Button icon={Filter} size="sm" onClick={() => setShowFilters((v) => !v)} variant={showFilters || activeFilterCount ? "primary" : "secondary"}>
                Filters{activeFilterCount ? ` (${activeFilterCount})` : ""}
              </Button>
              {hasFilters && (
                <Button size="sm" variant="ghost" onClick={clearFilters}>Clear</Button>
              )}
            </div>

            {showFilters && (
              <div className="mb-3 grid grid-cols-2 gap-2 rounded-xl bg-stone-50 p-3 sm:grid-cols-4">
                {ATTRIBUTES.map((a) => (
                  <Field key={a.key} label={a.label}>
                    <select value={filters[a.key] || ""} onChange={(e) => setFilters((f) => ({ ...f, [a.key]: e.target.value }))} className={inputCls}>
                      <option value="">All {a.plural}</option>
                      {options[a.key].map((o) => (
                        <option key={o} value={o}>{o}</option>
                      ))}
                    </select>
                  </Field>
                ))}
              </div>
            )}

            {selected.size > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-indigo-50 px-3 py-2 text-sm text-indigo-900">
                <span className="font-medium">{selected.size} selected</span>
                <Button size="sm" icon={QrCode} onClick={() => { addToLabels(selectedItems.map((i) => ({ sku: i.sku, copies: Math.max(1, i.quantity) }))); setSelected(new Set()); }}>
                  Add to label sheet
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear selection</Button>
              </div>
            )}

            <p className="mb-2 text-xs text-stone-500">
              Showing {filtered.length} of {inventory.length} items
            </p>

            {filtered.length === 0 ? (
              <EmptyState icon={Search} title="Nothing matches">Try a different search or clear the filters.</EmptyState>
            ) : (
              <div className="-mx-5 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-y border-stone-200 bg-stone-50 text-left text-xs uppercase tracking-wide text-stone-500">
                      <th className="w-10 py-2.5 pl-5">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={() =>
                            setSelected((prev) => {
                              const next = new Set(prev);
                              if (allVisibleSelected) filtered.forEach((i) => next.delete(i.sku));
                              else filtered.forEach((i) => next.add(i.sku));
                              return next;
                            })
                          }
                          aria-label="Select all"
                          className="accent-indigo-900"
                        />
                      </th>
                      {COLUMNS.map((c) => (
                        <th key={c.key} className={`py-2.5 pr-3 font-medium ${c.right ? "text-right" : ""}`}>
                          <button onClick={() => toggleSort(c.key)} className={`inline-flex items-center gap-1 hover:text-stone-900 ${c.right ? "flex-row-reverse" : ""}`}>
                            {c.label}
                            {sort.key === c.key ? (sort.dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3 opacity-30" />}
                          </button>
                        </th>
                      ))}
                      <th className="py-2.5 pr-5"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((i) => {
                      const margin = i.sellingPrice - i.costPrice;
                      const marginPct = i.sellingPrice ? (margin / i.sellingPrice) * 100 : 0;
                      return (
                        <tr key={i.sku} className={`border-b border-stone-100 hover:bg-amber-50/40 ${selected.has(i.sku) ? "bg-indigo-50/50" : ""}`}>
                          <td className="py-2.5 pl-5">
                            <input type="checkbox" checked={selected.has(i.sku)} onChange={() => toggleSelect(i.sku)} aria-label={`Select ${i.sku}`} className="accent-indigo-900" />
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-xs text-stone-500">{i.sku}</td>
                          <td className="py-2.5 pr-3">
                            <p className="font-medium text-stone-900">{itemLabel(i)}</p>
                          </td>
                          <td className="py-2.5 pr-3 text-stone-600">
                            <div className="flex flex-wrap gap-1">
                              {[i.color, i.border, i.print, i.size].filter(Boolean).map((d, idx) => (
                                <span key={idx} className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">{d}</span>
                              ))}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 text-xs text-stone-500">{i.lot}</td>
                          <td className="py-2.5 pr-3 text-right font-medium">{fmt(i.sellingPrice)}</td>
                          <td className="py-2.5 pr-3 text-right text-stone-500">{fmt(i.costPrice)}</td>
                          <td className={`py-2.5 pr-3 text-right text-xs ${margin < 0 ? "text-rose-600" : "text-emerald-700"}`}>{i.sellingPrice ? `${marginPct.toFixed(0)}%` : "—"}</td>
                          <td className="py-2.5 pr-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button onClick={() => adjustStock(i.sku, -1)} disabled={i.quantity === 0} className="rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 disabled:opacity-30" aria-label="Decrease stock">
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="min-w-[2.5rem] text-center">
                                {i.quantity === 0 ? <Badge tone="bad">0</Badge> : i.quantity <= threshold ? <Badge tone="warn">{i.quantity}</Badge> : <span className="font-medium">{i.quantity}</span>}
                              </span>
                              <button onClick={() => adjustStock(i.sku, 1)} className="rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700" aria-label="Increase stock">
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-5 text-right">
                            <IconButton icon={QrCode} label="Add to label sheet" onClick={() => addToLabels([{ sku: i.sku, copies: Math.max(1, i.quantity) }])} />
                            <IconButton icon={Copy} label="Duplicate" onClick={() => openDuplicate(i)} />
                            <IconButton icon={Pencil} label="Edit" onClick={() => openEdit(i)} />
                            <IconButton icon={Trash2} label="Delete" tone="danger" onClick={() => deleteItem(i.sku)} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-stone-500">
        <p className="max-w-2xl">
          Tip: print barcode labels from the <b>Barcode labels</b> page. Any USB or Bluetooth scanner works — it just types the SKU into the scan box on the billing page.
          Importing a sheet with an existing SKU adds to that item's stock instead of duplicating it.
        </p>
        <Button size="sm" variant="danger" icon={Trash2} onClick={deleteAllStock} disabled={!inventory.length}>Delete all stock</Button>
      </div>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingSku ? `Edit ${editingSku}` : "Add an item"}
        width="max-w-2xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setFormOpen(false)}>Cancel</Button>
            {!editingSku && <Button onClick={(e) => submit(e, true)}>Save & add another</Button>}
            <Button variant="primary" icon={editingSku ? Pencil : Plus} onClick={(e) => submit(e)}>{editingSku ? "Save changes" : "Add item"}</Button>
          </>
        }
      >
        <form onSubmit={(e) => submit(e)} className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Type" hint="required">
              <input autoFocus value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} placeholder="Saree, Kurta…" list="opt-type" className={inputCls} />
            </Field>
            <Field label="SKU" hint="leave blank to auto-generate">
              <input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder="auto" className={`${inputCls} font-mono`} />
            </Field>
            {ATTRIBUTES.filter((a) => a.key !== "type").map((a) => (
              <Field key={a.key} label={a.label}>
                <input value={form[a.key]} onChange={(e) => setForm({ ...form, [a.key]: e.target.value })} list={`opt-${a.key}`} className={inputCls} />
              </Field>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-3 rounded-xl bg-stone-50 p-3">
            <Field label="Cost price (₹)">
              <input type="number" min="0" step="any" value={form.costPrice} onChange={(e) => setForm({ ...form, costPrice: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Selling price (₹)" hint="required">
              <input type="number" min="0" step="any" value={form.sellingPrice} onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })} className={inputCls} />
            </Field>
            <Field label="Quantity" hint="required">
              <input type="number" min="0" step="1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} className={inputCls} />
            </Field>
            {form.sellingPrice !== "" && form.costPrice !== "" && (
              <p className={`col-span-3 text-xs ${marginPreview < 0 ? "text-rose-600" : "text-emerald-700"}`}>
                Margin {fmt(marginPreview)} per piece{num(form.sellingPrice) ? ` (${((marginPreview / num(form.sellingPrice)) * 100).toFixed(0)}%)` : ""}
              </p>
            )}
          </div>
          {formError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{formError}</p>}
          <button type="submit" className="hidden" />
          {ATTRIBUTES.map((a) => (
            <datalist key={a.key} id={`opt-${a.key}`}>
              {options[a.key].map((o) => (
                <option key={o} value={o} />
              ))}
            </datalist>
          ))}
        </form>
      </Modal>
    </div>
  );
}
