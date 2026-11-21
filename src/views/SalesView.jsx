import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Download, Printer, RotateCcw, Search, Trash2, History, X } from "lucide-react";
import { groupBills, fmt, formatDateTime, lineNet, downloadSheet, stamp, itemDetail, PAYMENT_METHODS } from "../lib/helpers.js";
import { Badge, Button, Card, EmptyState, Field, Modal } from "../components/ui.jsx";
import { inputCls, serif } from "../components/styles.js";
import { billLabel } from "../lib/syncMapping.js";

export default function SalesView({ sales, returnLine, deleteBill, printReceipt }) {
  const [query, setQuery] = useState("");
  const [eventFilter, setEventFilter] = useState("all");
  const [payFilter, setPayFilter] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [open, setOpen] = useState(() => new Set());
  const [returning, setReturning] = useState(null);
  const [returnQty, setReturnQty] = useState(1);

  const events = useMemo(() => Array.from(new Set(sales.map((s) => s.event))).sort(), [sales]);
  const bills = useMemo(() => groupBills(sales).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)), [sales]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return bills.filter((b) => {
      if (eventFilter !== "all" && b.event !== eventFilter) return false;
      if (payFilter !== "all" && b.paymentMethod !== payFilter) return false;
      const t = new Date(b.timestamp);
      if (from && t < new Date(`${from}T00:00:00`)) return false;
      if (to && t > new Date(`${to}T23:59:59`)) return false;
      if (!q) return true;
      const hay = [b.billNo, b.customerName, b.customerPhone, b.event, ...b.lines.flatMap((l) => [l.sku, l.name, l.color, l.type])].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }, [bills, query, eventFilter, payFilter, from, to]);

  const totals = filtered.reduce(
    (acc, b) => ({ net: acc.net + b.net, bills: acc.bills + 1, returned: acc.returned + b.returned }),
    { net: 0, bills: 0, returned: 0 }
  );

  function toggle(id) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function exportSales() {
    const ids = new Set(filtered.map((b) => b.saleId));
    downloadSheet(
      sales
        .filter((s) => ids.has(s.saleId || s.id))
        .map((s) => {
          const n = lineNet(s);
          return {
            "Bill #": s.billNo ?? "",
            Date: new Date(s.timestamp).toLocaleString("en-IN"),
            Event: s.event,
            Payment: s.paymentMethod,
            Customer: s.customerName || "",
            Phone: s.customerPhone || "",
            SKU: s.sku,
            Category: s.category,
            Type: s.type,
            Cloth: s.cloth,
            Colour: s.color,
            Border: s.border,
            Print: s.print,
            Size: s.size,
            Lot: s.lot,
            Qty: s.qty,
            Returned: s.returnedQty || 0,
            "Unit price": s.unitPrice,
            "Cost price": s.costPrice,
            Discount: s.discount || 0,
            "Net revenue": Math.round(n.revenue * 100) / 100,
            Profit: Math.round(n.profit * 100) / 100,
          };
        }),
      "Sales",
      `stitchbook-sales-${stamp()}.xlsx`
    );
  }

  const hasFilters = query || eventFilter !== "all" || payFilter !== "all" || from || to;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold" style={serif}>Sales & returns</h2>
          <p className="text-sm text-stone-500">Every bill you've rung up. Open a bill to return a piece — it goes straight back into stock.</p>
        </div>
        <Button icon={Download} onClick={exportSales} disabled={!filtered.length}>Export to Excel</Button>
      </div>

      <Card>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <div className="relative col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Bill #, customer, phone, SKU…" className={`${inputCls} pl-9`} />
          </div>
          <select value={eventFilter} onChange={(e) => setEventFilter(e.target.value)} className={inputCls}>
            <option value="all">All events</option>
            {events.map((e) => (
              <option key={e} value={e}>{e}</option>
            ))}
          </select>
          <select value={payFilter} onChange={(e) => setPayFilter(e.target.value)} className={inputCls}>
            <option value="all">All payments</option>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} aria-label="From date" />
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} aria-label="To date" />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-stone-600">
          <p>
            <b>{totals.bills}</b> bills · <b>{fmt(totals.net)}</b> net
            {totals.returned > 0 && <> · {totals.returned} piece{totals.returned === 1 ? "" : "s"} returned</>}
          </p>
          {hasFilters && (
            <Button size="sm" variant="ghost" icon={X} onClick={() => { setQuery(""); setEventFilter("all"); setPayFilter("all"); setFrom(""); setTo(""); }}>
              Clear filters
            </Button>
          )}
        </div>
      </Card>

      <Card className="p-0">
        {filtered.length === 0 ? (
          <EmptyState icon={History} title={sales.length ? "No bills match" : "No sales yet"}>
            {sales.length ? "Try changing the filters." : "Completed bills will appear here."}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-stone-100">
            {filtered.map((b) => {
              const isOpen = open.has(b.saleId);
              return (
                <li key={b.saleId}>
                  <button onClick={() => toggle(b.saleId)} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-stone-50">
                    {isOpen ? <ChevronDown className="h-4 w-4 text-stone-400" /> : <ChevronRight className="h-4 w-4 text-stone-400" />}
                    <span className="w-16 font-mono text-xs text-stone-500">{billLabel(b.billNo)}</span>
                    <span className="w-44 text-xs text-stone-500">{formatDateTime(b.timestamp)}</span>
                    <span className="min-w-0 flex-1 truncate text-sm">
                      <span className="font-medium">{b.lines.map((l) => l.type || l.sku).join(", ")}</span>
                      <span className="text-stone-500"> · {b.event}</span>
                      {b.customerName && <span className="text-stone-500"> · {b.customerName}</span>}
                    </span>
                    <Badge tone="info">{b.paymentMethod}</Badge>
                    {b.returned > 0 && <Badge tone="warn">{b.returned} returned</Badge>}
                    <span className="w-24 text-right font-semibold">{fmt(b.net)}</span>
                  </button>
                  {isOpen && (
                    <div className="bg-stone-50/70 px-5 pb-4 pl-12">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                            <th className="py-2 pr-3 font-medium">Item</th>
                            <th className="py-2 pr-3 text-right font-medium">Qty</th>
                            <th className="py-2 pr-3 text-right font-medium">Price</th>
                            <th className="py-2 pr-3 text-right font-medium">Discount</th>
                            <th className="py-2 pr-3 text-right font-medium">Net</th>
                            <th className="py-2 pr-3 text-right font-medium">Profit</th>
                            <th className="py-2" />
                          </tr>
                        </thead>
                        <tbody>
                          {b.lines.map((l) => {
                            const n = lineNet(l);
                            const remaining = l.qty - (l.returnedQty || 0);
                            return (
                              <tr key={l.id} className="border-t border-stone-200/70">
                                <td className="py-2 pr-3">
                                  <p className="font-medium">{l.name || l.sku}</p>
                                  <p className="text-xs text-stone-500"><span className="font-mono">{l.sku}</span>{itemDetail(l) && ` · ${itemDetail(l)}`}</p>
                                </td>
                                <td className="py-2 pr-3 text-right">
                                  {l.qty}
                                  {l.returnedQty > 0 && <span className="block text-xs text-amber-700">−{l.returnedQty} returned</span>}
                                </td>
                                <td className="py-2 pr-3 text-right">{fmt(l.unitPrice)}</td>
                                <td className="py-2 pr-3 text-right text-stone-500">{l.discount ? `−${fmt(l.discount)}` : "—"}</td>
                                <td className="py-2 pr-3 text-right">{fmt(n.revenue)}</td>
                                <td className={`py-2 pr-3 text-right ${n.profit < 0 ? "text-rose-600" : "text-emerald-700"}`}>{fmt(n.profit)}</td>
                                <td className="py-2 text-right">
                                  <Button
                                    size="sm"
                                    icon={RotateCcw}
                                    disabled={remaining <= 0}
                                    onClick={() => {
                                      setReturning(l);
                                      setReturnQty(1);
                                    }}
                                  >
                                    Return
                                  </Button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-stone-500">
                          {b.customerPhone && <>Phone {b.customerPhone} · </>}Gross {fmt(b.gross)}{b.discount > 0 && <> · Discount {fmt(b.discount)}</>} · Profit {fmt(b.profit)}
                        </p>
                        <div className="flex gap-2">
                          <Button size="sm" icon={Printer} onClick={() => printReceipt(b)}>Print receipt</Button>
                          <Button size="sm" variant="danger" icon={Trash2} onClick={() => deleteBill(b.saleId)}>Delete bill</Button>
                        </div>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Modal
        open={!!returning}
        onClose={() => setReturning(null)}
        title="Return item"
        footer={
          <>
            <Button variant="ghost" onClick={() => setReturning(null)}>Cancel</Button>
            <Button
              variant="primary"
              icon={RotateCcw}
              onClick={() => {
                returnLine(returning.id, returnQty);
                setReturning(null);
              }}
            >
              Return & restock
            </Button>
          </>
        }
      >
        {returning && (
          <div className="space-y-4 text-sm">
            <p>
              <b>{returning.name || returning.sku}</b> <span className="font-mono text-xs text-stone-500">{returning.sku}</span>
              <br />
              <span className="text-stone-500">Bill {billLabel(returning.billNo)} · sold at {fmt(returning.unitPrice)}</span>
            </p>
            <Field label={`Pieces to return (max ${returning.qty - (returning.returnedQty || 0)})`}>
              <input
                type="number"
                min="1"
                max={returning.qty - (returning.returnedQty || 0)}
                value={returnQty}
                onChange={(e) => setReturnQty(Math.max(1, Math.min(returning.qty - (returning.returnedQty || 0), Math.floor(Number(e.target.value) || 1))))}
                className={inputCls}
              />
            </Field>
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
              Refund about {fmt(lineNet({ ...returning, returnedQty: 0 }).revenue / returning.qty * returnQty)}. The piece{returnQty === 1 ? "" : "s"} will show up in stock again.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
