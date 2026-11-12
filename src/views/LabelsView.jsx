import { useMemo, useState } from "react";
import { Printer, Plus, Search, Trash2, QrCode, Minus, PackagePlus } from "lucide-react";
import { fmt, itemLabel, itemDetail } from "../lib/helpers.js";
import { Button, Card, EmptyState, Field, IconButton } from "../components/ui.jsx";
import { inputCls, serif } from "../components/styles.js";
import { PriceLabel } from "../components/Label.jsx";
import { LABEL_LAYOUTS } from "../components/layouts.js";

export default function LabelsView({ inventory, settings, queue, setQueue, printLabels }) {
  const [search, setSearch] = useState("");
  const [layoutId, setLayoutId] = useState("a4_24");
  const [skip, setSkip] = useState(0);
  const [options, setOptions] = useState({ shop: true, name: true, details: true, price: true });
  const layout = LABEL_LAYOUTS[layoutId];

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return inventory.filter((i) => [i.sku, i.name, i.type, i.color, i.lot, i.print].join(" ").toLowerCase().includes(q)).slice(0, 8);
  }, [search, inventory]);

  const rows = queue
    .map((q) => ({ ...q, item: inventory.find((i) => i.sku === q.sku) }))
    .filter((r) => r.item);
  const totalLabels = rows.reduce((s, r) => s + r.copies, 0);

  function add(item, copies = 1) {
    setQueue((prev) => (prev.some((q) => q.sku === item.sku) ? prev : [...prev, { sku: item.sku, copies }]));
    setSearch("");
  }

  function setCopies(sku, copies) {
    setQueue((prev) => prev.map((q) => (q.sku === sku ? { ...q, copies: Math.max(1, Math.min(500, copies)) } : q)));
  }

  function print() {
    const labels = [];
    if (!layout.thermal) for (let i = 0; i < skip; i += 1) labels.push(null);
    rows.forEach((r) => {
      for (let i = 0; i < r.copies; i += 1) labels.push(r.item);
    });
    printLabels(labels, { ...layout, options });
  }

  const perPage = layout.thermal ? 1 : layout.cols * (layout.id === "a4_24" ? 8 : 10);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold" style={serif}>Barcode labels</h2>
          <p className="text-sm text-stone-500">Print price tags with scannable barcodes. Stick them on the garment tag and scan at the bill desk.</p>
        </div>
        <Button variant="primary" icon={Printer} onClick={print} disabled={!totalLabels}>
          Print {totalLabels || ""} label{totalLabels === 1 ? "" : "s"}
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <Card
            title="Label sheet"
            subtitle="Copies default to the quantity in stock"
            actions={
              <>
                <Button size="sm" icon={PackagePlus} onClick={() => setQueue(inventory.filter((i) => i.quantity > 0).map((i) => ({ sku: i.sku, copies: i.quantity })))} disabled={!inventory.length}>
                  All in-stock items
                </Button>
                {queue.length > 0 && <Button size="sm" variant="ghost" onClick={() => setQueue([])}>Clear</Button>}
              </>
            }
          >
            <div className="relative mb-4">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find an item to add…" className={`${inputCls} pl-9`} />
              {matches.length > 0 && (
                <ul className="absolute left-0 right-0 z-10 mt-1 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xl">
                  {matches.map((m) => (
                    <li key={m.sku}>
                      <button onClick={() => add(m, Math.max(1, m.quantity))} className="flex w-full items-center justify-between px-4 py-2 text-left text-sm hover:bg-amber-50">
                        <span>
                          {itemLabel(m)} <span className="font-mono text-xs text-stone-400">{m.sku}</span>
                        </span>
                        <Plus className="h-4 w-4 text-stone-400" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {rows.length === 0 ? (
              <EmptyState icon={QrCode} title="No labels queued">Search for items above, use “All in-stock items”, or tick items on the Inventory page and choose “Add to label sheet”.</EmptyState>
            ) : (
              <ul className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <li key={r.sku} className="flex items-center gap-3 py-2.5 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{itemLabel(r.item)}</span>
                      <span className="block truncate text-xs text-stone-500"><span className="font-mono">{r.sku}</span>{itemDetail(r.item) && ` · ${itemDetail(r.item)}`} · {fmt(r.item.sellingPrice)}</span>
                    </span>
                    <div className="flex items-center rounded-lg border border-stone-300">
                      <button onClick={() => setCopies(r.sku, r.copies - 1)} className="px-2 py-1 text-stone-600 hover:bg-stone-100" aria-label="Fewer"><Minus className="h-3.5 w-3.5" /></button>
                      <input type="number" min="1" value={r.copies} onChange={(e) => setCopies(r.sku, Math.floor(Number(e.target.value) || 1))} className="w-12 text-center text-sm outline-none" />
                      <button onClick={() => setCopies(r.sku, r.copies + 1)} className="px-2 py-1 text-stone-600 hover:bg-stone-100" aria-label="More"><Plus className="h-3.5 w-3.5" /></button>
                    </div>
                    <IconButton icon={Trash2} tone="danger" label="Remove" onClick={() => setQueue((prev) => prev.filter((q) => q.sku !== r.sku))} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-6 lg:col-span-2">
          <Card title="Layout">
            <div className="space-y-3">
              <Field label="Label paper">
                <select value={layoutId} onChange={(e) => setLayoutId(e.target.value)} className={inputCls}>
                  {Object.values(LABEL_LAYOUTS).map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </Field>
              {!layout.thermal && (
                <Field label="Skip labels at the start" hint="to reuse a part-used sheet">
                  <input type="number" min="0" max={perPage - 1} value={skip} onChange={(e) => setSkip(Math.max(0, Math.min(perPage - 1, Math.floor(Number(e.target.value) || 0))))} className={inputCls} />
                </Field>
              )}
              <div className="grid grid-cols-2 gap-2 text-sm">
                {[
                  ["shop", "Shop name"],
                  ["name", "Item name"],
                  ["details", "Colour / size"],
                  ["price", "Price"],
                ].map(([k, label]) => (
                  <label key={k} className="flex items-center gap-2">
                    <input type="checkbox" checked={options[k]} onChange={(e) => setOptions({ ...options, [k]: e.target.checked })} className="accent-indigo-900" />
                    {label}
                  </label>
                ))}
              </div>
              {!layout.thermal && totalLabels > 0 && (
                <p className="text-xs text-stone-500">{Math.ceil((totalLabels + skip) / perPage)} sheet{Math.ceil((totalLabels + skip) / perPage) === 1 ? "" : "s"} of {perPage}</p>
              )}
            </div>
          </Card>
          <Card title="Preview">
            <div className="flex justify-center rounded-xl bg-stone-100 p-6">
              <div className="shadow-md ring-1 ring-stone-200">
                <PriceLabel
                  item={rows[0]?.item || { sku: "SAR-001", type: "Saree", cloth: "Silk", category: "Women", color: "Maroon", border: "Zari", sellingPrice: 2499 }}
                  shopName={settings.shopName}
                  options={options}
                  layout={layout}
                />
              </div>
            </div>
            <p className="mt-3 text-xs text-stone-500">In the print dialog set margins to “None” and scale to 100% so labels line up with the sheet.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
