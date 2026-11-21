import { useEffect, useMemo, useRef, useState } from "react";
import { Barcode, X, Minus, Plus, ShoppingBag, Printer, CheckCircle2, Trash2, User, Phone, MapPin } from "lucide-react";
import { PAYMENT_METHODS, fmt, itemLabel, itemDetail, str, num, groupBills, todayKey, dayKey } from "../lib/helpers.js";
import { Button, Card, Field, EmptyState } from "../components/ui.jsx";
import { inputCls, serif } from "../components/styles.js";
import { billLabel } from "../lib/syncMapping.js";

export default function BillingView({ inventory, sales, cart, setCart, eventName, setEventName, completeSale, printReceipt, settings, billPrefix }) {
  const [scan, setScan] = useState("");
  const [scanError, setScanError] = useState("");
  const [discountMode, setDiscountMode] = useState("amount");
  const [discountValue, setDiscountValue] = useState("");
  const [payment, setPayment] = useState("Cash");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [cashGiven, setCashGiven] = useState("");
  const [lastBill, setLastBill] = useState(null);
  const [highlight, setHighlight] = useState(0);
  const scanRef = useRef(null);
  const busy = useRef(false);

  const focusScan = () => setTimeout(() => scanRef.current?.focus(), 0);

  useEffect(() => {
    focusScan();
  }, []);

  const gross = cart.reduce((s, c) => s + c.unitPrice * c.qty, 0);
  const discount = Math.round(Math.min(gross, Math.max(0, discountMode === "percent" ? (gross * num(discountValue)) / 100 : num(discountValue))));
  const total = Math.round((gross - discount) * 100) / 100;
  const pieces = cart.reduce((s, c) => s + c.qty, 0);
  const change = payment === "Cash" && num(cashGiven) > 0 ? num(cashGiven) - total : null;

  const suggestions = useMemo(() => {
    const q = scan.trim().toLowerCase();
    if (q.length < 2) return [];
    return inventory
      .filter((i) => [i.sku, i.name, i.type, i.cloth, i.category, i.color, i.print, i.border, i.lot].join(" ").toLowerCase().includes(q))
      .sort((a, b) => (b.quantity > 0) - (a.quantity > 0))
      .slice(0, 8);
  }, [scan, inventory]);

  const todayStats = useMemo(() => {
    const today = todayKey();
    const bills = groupBills(sales.filter((s) => dayKey(s.timestamp) === today));
    return { bills: bills.length, revenue: bills.reduce((s, b) => s + b.net, 0), pieces: bills.reduce((s, b) => s + b.units, 0) };
  }, [sales]);

  function addItem(item) {
    const inCart = cart.find((c) => c.sku === item.sku);
    const qtyInCart = inCart ? inCart.qty : 0;
    if (qtyInCart + 1 > item.quantity) {
      setScanError(item.quantity === 0 ? `${item.sku} is sold out` : `Only ${item.quantity} of ${item.sku} in stock`);
      setScan("");
      return;
    }
    if (inCart) {
      setCart(cart.map((c) => (c.sku === item.sku ? { ...c, qty: c.qty + 1 } : c)));
    } else {
      setCart([
        ...cart,
        {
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
        },
      ]);
    }
    setLastBill(null);
    setScanError("");
    setScan("");
    setHighlight(0);
    focusScan();
  }

  function handleScanSubmit() {
    const code = scan.trim();
    if (!code) return;
    const exact = inventory.find((i) => i.sku.toLowerCase() === code.toLowerCase());
    if (exact) {
      addItem(exact);
      return;
    }
    if (suggestions.length) {
      addItem(suggestions[Math.min(highlight, suggestions.length - 1)]);
      return;
    }
    setScanError(`No item with SKU "${code}"`);
    setScan("");
  }

  function adjustQty(sku, delta) {
    const line = cart.find((c) => c.sku === sku);
    const item = inventory.find((i) => i.sku === sku);
    if (!line || !item) return;
    const next = line.qty + delta;
    if (next <= 0) {
      setCart(cart.filter((c) => c.sku !== sku));
      return;
    }
    if (next > item.quantity) {
      setScanError(`Only ${item.quantity} of ${item.sku} in stock`);
      return;
    }
    setCart(cart.map((c) => (c.sku === sku ? { ...c, qty: next } : c)));
  }

  function setLinePrice(sku, value) {
    setCart(cart.map((c) => (c.sku === sku ? { ...c, unitPrice: Math.max(0, num(value)) } : c)));
  }

  function finish() {
    if (busy.current || cart.length === 0) return;
    busy.current = true;
    const bill = completeSale({ discountAmount: discount, paymentMethod: payment, customerName, customerPhone });
    busy.current = false;
    if (bill) {
      setLastBill(bill);
      setDiscountValue("");
      setCustomerName("");
      setCustomerPhone("");
      setCashGiven("");
      setPayment("Cash");
      focusScan();
    }
  }

  function clearCart() {
    setCart([]);
    setDiscountValue("");
    focusScan();
  }

  // Ctrl/Cmd + Enter completes the sale from anywhere on this page.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        finish();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold" style={serif}>Bill a sale</h2>
          <p className="text-sm text-stone-500">Scan a tag or search by name. Press Enter to add, Ctrl + Enter to complete.</p>
        </div>
        <div className="flex gap-4 text-right text-sm">
          <div>
            <p className="text-xs text-stone-500">Today</p>
            <p className="font-semibold" style={serif}>{fmt(todayStats.revenue)}</p>
          </div>
          <div>
            <p className="text-xs text-stone-500">Bills</p>
            <p className="font-semibold" style={serif}>{todayStats.bills}</p>
          </div>
          <div>
            <p className="text-xs text-stone-500">Pieces</p>
            <p className="font-semibold" style={serif}>{todayStats.pieces}</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          <Card>
            <Field label="Event / stall" className="mb-4">
              <div className="relative">
                <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input value={eventName} onChange={(e) => setEventName(e.target.value)} placeholder="e.g. Sunday Flea Market, Koramangala" list="event-options" className={`${inputCls} pl-9`} />
                <datalist id="event-options">
                  {Array.from(new Set(sales.map((s) => s.event))).map((ev) => (
                    <option key={ev} value={ev} />
                  ))}
                </datalist>
              </div>
            </Field>
            <label className="mb-1 block text-xs font-medium text-stone-600">Scan barcode or type SKU / name</label>
            <div className="relative">
              <div className="flex items-center gap-3 rounded-xl border-2 border-indigo-900/80 bg-white px-4 py-3 shadow-sm focus-within:ring-4 focus-within:ring-indigo-100">
                <Barcode className="h-6 w-6 shrink-0 text-indigo-900" />
                <input
                  ref={scanRef}
                  value={scan}
                  onChange={(e) => {
                    setScan(e.target.value);
                    setHighlight(0);
                    if (scanError) setScanError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !(e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      handleScanSubmit();
                    } else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setHighlight((h) => Math.min(h + 1, suggestions.length - 1));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setHighlight((h) => Math.max(h - 1, 0));
                    } else if (e.key === "Escape") {
                      setScan("");
                    }
                  }}
                  placeholder="SKU, or start typing a name…"
                  className="w-full bg-transparent text-lg outline-none placeholder:text-stone-400"
                  autoComplete="off"
                  spellCheck={false}
                />
                {scan && (
                  <button onClick={() => { setScan(""); focusScan(); }} className="text-stone-400 hover:text-stone-700" aria-label="Clear">
                    <X className="h-5 w-5" />
                  </button>
                )}
              </div>
              {suggestions.length > 0 && (
                <ul className="absolute left-0 right-0 z-20 mt-1 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xl">
                  {suggestions.map((s, idx) => (
                    <li key={s.sku}>
                      <button
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => addItem(s)}
                        onMouseEnter={() => setHighlight(idx)}
                        className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm ${idx === highlight ? "bg-amber-50" : ""} ${s.quantity === 0 ? "opacity-50" : ""}`}
                      >
                        <span>
                          <span className="font-medium">{itemLabel(s)}</span>
                          <span className="ml-2 font-mono text-xs text-stone-400">{s.sku}</span>
                          <span className="block text-xs text-stone-500">{itemDetail(s)}</span>
                        </span>
                        <span className="text-right">
                          <span className="block font-medium">{fmt(s.sellingPrice)}</span>
                          <span className="text-xs text-stone-500">{s.quantity === 0 ? "sold out" : `${s.quantity} left`}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {scanError && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{scanError}</p>}
            {inventory.length === 0 && <p className="mt-3 text-sm text-stone-500">Add items in Inventory first — there's nothing to sell yet.</p>}
          </Card>

          {lastBill && (
            <Card className="border-emerald-200 bg-emerald-50/60">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="h-8 w-8 text-emerald-600" />
                  <div>
                    <p className="font-semibold text-emerald-900">Bill {billLabel(lastBill.billNo)} saved</p>
                    <p className="text-sm text-emerald-800">
                      {fmt(lastBill.net)} · {lastBill.units} piece{lastBill.units === 1 ? "" : "s"} · {lastBill.paymentMethod}
                    </p>
                  </div>
                </div>
                <Button variant="secondary" icon={Printer} onClick={() => printReceipt(lastBill)}>Print receipt</Button>
              </div>
            </Card>
          )}

          <Card title="Customer" subtitle="Optional — handy for returns and repeat buyers">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Name" className={`${inputCls} pl-9`} />
              </div>
              <div className="relative">
                <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="Phone" inputMode="tel" className={`${inputCls} pl-9`} />
              </div>
            </div>
          </Card>
        </div>

        <div className="lg:col-span-2">
          <div className="sticky top-6 rounded-2xl border border-stone-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4">
              <h3 className="text-lg font-semibold" style={serif}>Current bill</h3>
              <div className="flex items-center gap-2">
                <span className="text-xs text-stone-500">{billLabel(billPrefix ? `${billPrefix}-${settings.nextBillNo || 1}` : settings.nextBillNo || 1)}</span>
                {cart.length > 0 && (
                  <button onClick={clearCart} className="text-xs text-stone-400 hover:text-rose-600" title="Clear bill">
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {cart.length === 0 ? (
              <EmptyState icon={ShoppingBag} title="No items yet">Scan or search to start a bill.</EmptyState>
            ) : (
              <div className="divide-y divide-stone-100">
                {cart.map((c) => (
                  <div key={c.sku} className="px-5 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{c.name}</p>
                        <p className="truncate text-xs text-stone-500">
                          <span className="font-mono">{c.sku}</span>
                          {itemDetail(c) && ` · ${itemDetail(c)}`}
                        </p>
                      </div>
                      <button onClick={() => setCart(cart.filter((x) => x.sku !== c.sku))} className="text-stone-300 hover:text-rose-600" aria-label="Remove">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex items-center rounded-lg border border-stone-300">
                        <button onClick={() => adjustQty(c.sku, -1)} className="px-2 py-1 text-stone-600 hover:bg-stone-100" aria-label="One less">
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-8 text-center text-sm font-medium">{c.qty}</span>
                        <button onClick={() => adjustQty(c.sku, 1)} className="px-2 py-1 text-stone-600 hover:bg-stone-100" aria-label="One more">
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="flex items-center gap-1 text-xs text-stone-500">
                        <span>@ ₹</span>
                        <input
                          type="number"
                          min="0"
                          value={c.unitPrice}
                          onChange={(e) => setLinePrice(c.sku, e.target.value)}
                          className={`w-20 rounded-md border px-2 py-1 text-right text-sm ${c.unitPrice !== c.listPrice ? "border-amber-400 bg-amber-50" : "border-stone-200"}`}
                          title="Edit to give a bargain price on this piece"
                        />
                      </div>
                      <span className="w-20 text-right text-sm font-semibold">{fmt(c.unitPrice * c.qty)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-3 border-t border-stone-100 bg-stone-50/60 px-5 py-4">
              <div className="flex items-center justify-between text-sm">
                <span className="text-stone-600">Subtotal ({pieces} pc)</span>
                <span>{fmt(gross)}</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-stone-600">Discount</span>
                <div className="flex items-center gap-1">
                  <div className="flex rounded-md border border-stone-300 bg-white text-xs">
                    <button onClick={() => setDiscountMode("amount")} className={`px-2 py-1 ${discountMode === "amount" ? "bg-indigo-950 text-white" : ""}`}>₹</button>
                    <button onClick={() => setDiscountMode("percent")} className={`px-2 py-1 ${discountMode === "percent" ? "bg-indigo-950 text-white" : ""}`}>%</button>
                  </div>
                  <input type="number" min="0" value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} placeholder="0" className="w-20 rounded-md border border-stone-300 bg-white px-2 py-1 text-right text-sm" />
                </div>
              </div>
              {discount > 0 && (
                <div className="flex justify-between text-xs text-emerald-700">
                  <span>You save</span>
                  <span>−{fmt(discount)}</span>
                </div>
              )}
              <div className="flex items-baseline justify-between border-t border-dashed border-stone-300 pt-3">
                <span className="font-semibold">Total</span>
                <span className="text-3xl font-semibold text-indigo-950" style={serif}>{fmt(total)}</span>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-medium text-stone-600">Payment</p>
                <div className="grid grid-cols-4 gap-1.5">
                  {PAYMENT_METHODS.map((m) => (
                    <button
                      key={m}
                      onClick={() => setPayment(m)}
                      className={`rounded-lg border py-1.5 text-sm font-medium transition ${payment === m ? "border-indigo-950 bg-indigo-950 text-white" : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"}`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
              {payment === "Cash" && cart.length > 0 && (
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-stone-600">Cash received</span>
                  <input type="number" min="0" value={cashGiven} onChange={(e) => setCashGiven(e.target.value)} placeholder="₹" className="w-24 rounded-md border border-stone-300 bg-white px-2 py-1 text-right text-sm" />
                </div>
              )}
              {change !== null && (
                <div className={`flex justify-between rounded-lg px-3 py-2 text-sm font-medium ${change >= 0 ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>
                  <span>{change >= 0 ? "Return change" : "Still due"}</span>
                  <span>{fmt(Math.abs(change))}</span>
                </div>
              )}

              <Button variant="success" size="lg" className="w-full" onClick={finish} disabled={cart.length === 0}>
                Complete sale · {fmt(total)}
              </Button>
              {str(eventName) === "" && cart.length > 0 && (
                <p className="text-center text-xs text-amber-700">Tip: set the event name so insights can compare events.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
