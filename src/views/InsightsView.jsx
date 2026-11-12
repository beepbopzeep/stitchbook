import { useMemo, useState } from "react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from "recharts";
import { BarChart3, TrendingUp, IndianRupee, Percent, ShoppingBag, Receipt, Layers } from "lucide-react";
import { ATTRIBUTES, fmt, lineNet, groupBills, dayKey, formatDate, str } from "../lib/helpers.js";
import { Card, EmptyState, StatCard, Badge } from "../components/ui.jsx";
import { inputAutoCls, serif } from "../components/styles.js";

const DIMENSIONS = [...ATTRIBUTES, { key: "event", label: "Event" }, { key: "paymentMethod", label: "Payment" }];
const METRICS = [
  { key: "revenue", label: "Revenue", color: "#d97706", money: true },
  { key: "profit", label: "Profit", color: "#15803d", money: true },
  { key: "units", label: "Pieces sold", color: "#1e1b4b", money: false },
];

const tooltipStyle = { borderRadius: 12, border: "1px solid #e7e5e4", fontSize: 12 };

export default function InsightsView({ sales, inventory }) {
  const [eventFilter, setEventFilter] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [dimension, setDimension] = useState("type");
  const [metric, setMetric] = useState("revenue");

  const events = useMemo(() => Array.from(new Set(sales.map((s) => s.event))).sort(), [sales]);

  const filtered = useMemo(
    () =>
      sales.filter((s) => {
        if (eventFilter !== "all" && s.event !== eventFilter) return false;
        const t = new Date(s.timestamp);
        if (from && t < new Date(`${from}T00:00:00`)) return false;
        if (to && t > new Date(`${to}T23:59:59`)) return false;
        return true;
      }),
    [sales, eventFilter, from, to]
  );

  const totals = useMemo(() => {
    let revenue = 0;
    let cost = 0;
    let units = 0;
    let discount = 0;
    filtered.forEach((s) => {
      const n = lineNet(s);
      revenue += n.revenue;
      cost += n.cost;
      units += n.units;
      discount += s.discount || 0;
    });
    const bills = groupBills(filtered).filter((b) => b.units > 0).length;
    const profit = revenue - cost;
    return { revenue, cost, profit, units, discount, bills, avgBill: bills ? revenue / bills : 0, margin: revenue ? (profit / revenue) * 100 : 0 };
  }, [filtered]);

  const daily = useMemo(() => {
    const map = new Map();
    filtered.forEach((s) => {
      const k = dayKey(s.timestamp);
      const n = lineNet(s);
      const cur = map.get(k) || { day: k, label: formatDate(s.timestamp).replace(/ \d{4}$/, ""), revenue: 0, profit: 0, units: 0 };
      cur.revenue += n.revenue;
      cur.profit += n.profit;
      cur.units += n.units;
      map.set(k, cur);
    });
    return Array.from(map.values()).sort((a, b) => a.day.localeCompare(b.day)).slice(-30);
  }, [filtered]);

  const breakdown = useMemo(() => {
    const map = {};
    filtered.forEach((s) => {
      const k = str(s[dimension]) || "Unspecified";
      if (!map[k]) map[k] = { name: k, units: 0, revenue: 0, profit: 0 };
      const n = lineNet(s);
      map[k].units += n.units;
      map[k].revenue += n.revenue;
      map[k].profit += n.profit;
    });
    const isAttr = ATTRIBUTES.some((a) => a.key === dimension);
    const stockBy = {};
    if (isAttr) {
      inventory.forEach((i) => {
        const k = str(i[dimension]) || "Unspecified";
        stockBy[k] = (stockBy[k] || 0) + i.quantity;
      });
    }
    return Object.values(map)
      .map((r) => {
        const inStock = isAttr ? stockBy[r.name] || 0 : null;
        return {
          ...r,
          margin: r.revenue ? (r.profit / r.revenue) * 100 : 0,
          inStock,
          sellThrough: isAttr && r.units + inStock > 0 ? (r.units / (r.units + inStock)) * 100 : null,
        };
      })
      .sort((a, b) => b[metric] - a[metric]);
  }, [filtered, dimension, metric, inventory]);

  const lots = useMemo(() => {
    const map = {};
    const ensure = (k) => {
      if (!map[k]) map[k] = { lot: k, sold: 0, inStock: 0, revenue: 0, profit: 0, invested: 0 };
      return map[k];
    };
    sales.forEach((s) => {
      const r = ensure(str(s.lot) || "No lot");
      const n = lineNet(s);
      r.sold += n.units;
      r.revenue += n.revenue;
      r.profit += n.profit;
      r.invested += n.cost;
    });
    inventory.forEach((i) => {
      const r = ensure(str(i.lot) || "No lot");
      r.inStock += i.quantity;
      r.invested += i.costPrice * i.quantity;
    });
    return Object.values(map)
      .map((r) => ({ ...r, sellThrough: r.sold + r.inStock ? (r.sold / (r.sold + r.inStock)) * 100 : 0, roi: r.invested ? (r.profit / r.invested) * 100 : 0 }))
      .sort((a, b) => b.sellThrough - a.sellThrough);
  }, [sales, inventory]);

  const bestSellers = useMemo(() => {
    const map = {};
    filtered.forEach((s) => {
      const n = lineNet(s);
      if (!map[s.sku]) map[s.sku] = { sku: s.sku, name: s.name || s.sku, detail: [s.color, s.print].filter(Boolean).join(" · "), units: 0, revenue: 0 };
      map[s.sku].units += n.units;
      map[s.sku].revenue += n.revenue;
    });
    return Object.values(map).filter((r) => r.units > 0).sort((a, b) => b.units - a.units || b.revenue - a.revenue).slice(0, 8);
  }, [filtered]);

  const slowMovers = useMemo(() => {
    const sold = new Set(filtered.filter((s) => lineNet(s).units > 0).map((s) => s.sku));
    return inventory
      .filter((i) => i.quantity > 0 && !sold.has(i.sku))
      .sort((a, b) => b.costPrice * b.quantity - a.costPrice * a.quantity)
      .slice(0, 8);
  }, [filtered, inventory]);

  const metricDef = METRICS.find((m) => m.key === metric);
  const dimDef = DIMENSIONS.find((d) => d.key === dimension);

  if (sales.length === 0) {
    return (
      <div className="space-y-6">
        <h2 className="text-2xl font-semibold" style={serif}>Insights</h2>
        <Card>
          <EmptyState icon={BarChart3} title="No sales yet">Once you start billing, this page shows what sells, which lots move fastest and where your profit comes from.</EmptyState>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold" style={serif}>Insights</h2>
          <p className="text-sm text-stone-500">What sold, what didn't, and which lots to buy again. Returns and discounts are already taken out.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={eventFilter} onChange={(e) => setEventFilter(e.target.value)} className={`${inputAutoCls}`}>
            <option value="all">All events</option>
            {events.map((e) => (
              <option key={e} value={e}>{e}</option>
            ))}
          </select>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`${inputAutoCls}`} aria-label="From date" />
          <span className="text-stone-400">–</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`${inputAutoCls}`} aria-label="To date" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Revenue" value={fmt(totals.revenue)} icon={IndianRupee} />
        <StatCard label="Profit" value={fmt(totals.profit)} tone={totals.profit < 0 ? "bad" : "good"} icon={TrendingUp} />
        <StatCard label="Margin" value={`${totals.margin.toFixed(1)}%`} icon={Percent} />
        <StatCard label="Pieces sold" value={totals.units} icon={ShoppingBag} />
        <StatCard label="Bills" value={totals.bills} icon={Receipt} />
        <StatCard label="Avg bill" value={fmt(totals.avgBill)} sub={totals.discount ? `${fmt(totals.discount)} given in discounts` : undefined} icon={Layers} />
      </div>

      {daily.length > 1 && (
        <Card title="Day by day" subtitle={daily.length === 30 ? "Last 30 selling days" : undefined}>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={daily} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v) => `₹${v >= 1000 ? `${Math.round(v / 1000)}k` : v}`} />
              <Tooltip formatter={(v, n) => [fmt(v), n === "revenue" ? "Revenue" : "Profit"]} contentStyle={tooltipStyle} cursor={{ fill: "#f5f5f4" }} />
              <Bar dataKey="revenue" fill="#d97706" radius={[4, 4, 0, 0]} />
              <Bar dataKey="profit" fill="#15803d" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
      )}

      <Card
        title={`${metricDef.label} by ${dimDef.label.toLowerCase()}`}
        actions={
          <>
            <select value={dimension} onChange={(e) => setDimension(e.target.value)} className={`${inputAutoCls}`}>
              {DIMENSIONS.map((d) => (
                <option key={d.key} value={d.key}>By {d.label.toLowerCase()}</option>
              ))}
            </select>
            <div className="flex rounded-lg border border-stone-300 bg-white p-0.5 text-xs font-medium shadow-sm">
              {METRICS.map((m) => (
                <button key={m.key} onClick={() => setMetric(m.key)} className={`rounded-md px-2.5 py-1.5 ${metric === m.key ? "bg-indigo-950 text-white" : "text-stone-600 hover:bg-stone-100"}`}>
                  {m.label}
                </button>
              ))}
            </div>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <ResponsiveContainer width="100%" height={Math.max(220, Math.min(breakdown.length, 12) * 34)}>
            <BarChart data={breakdown.slice(0, 12)} layout="vertical" margin={{ top: 0, right: 16, left: 8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" horizontal={false} />
              <XAxis type="number" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v) => (metricDef.money ? `₹${v >= 1000 ? `${Math.round(v / 1000)}k` : v}` : v)} />
              <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
              <Tooltip formatter={(v) => [metricDef.money ? fmt(v) : v, metricDef.label]} contentStyle={tooltipStyle} cursor={{ fill: "#f5f5f4" }} />
              <Bar dataKey={metric} radius={[0, 4, 4, 0]}>
                {breakdown.slice(0, 12).map((r, i) => (
                  <Cell key={r.name} fill={metricDef.color} fillOpacity={1 - i * 0.05} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <div className="max-h-[420px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
                  <th className="py-2 pr-3 font-medium">{dimDef.label}</th>
                  <th className="py-2 pr-3 text-right font-medium">Sold</th>
                  <th className="py-2 pr-3 text-right font-medium">Revenue</th>
                  <th className="py-2 pr-3 text-right font-medium">Profit</th>
                  <th className="py-2 pr-3 text-right font-medium">Margin</th>
                  {breakdown.some((r) => r.sellThrough !== null) &&<th className="py-2 text-right font-medium" title="Pieces sold ÷ (sold + still in stock)">Sell-through</th>}
                </tr>
              </thead>
              <tbody>
                {breakdown.map((r) => (
                  <tr key={r.name} className="border-b border-stone-100">
                    <td className="py-2 pr-3 font-medium">{r.name}</td>
                    <td className="py-2 pr-3 text-right">{r.units}</td>
                    <td className="py-2 pr-3 text-right">{fmt(r.revenue)}</td>
                    <td className={`py-2 pr-3 text-right ${r.profit < 0 ? "text-rose-600" : "text-emerald-700"}`}>{fmt(r.profit)}</td>
                    <td className="py-2 pr-3 text-right text-stone-500">{r.margin.toFixed(0)}%</td>
                    {r.sellThrough !== null && (
                      <td className="py-2 text-right">
                        <Badge tone={r.sellThrough >= 60 ? "good" : r.sellThrough >= 30 ? "warn" : "bad"}>{r.sellThrough.toFixed(0)}%</Badge>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      <Card title="Lot performance" subtitle="All-time. Sell-through = pieces sold ÷ pieces bought. Use it to decide which lots to buy again.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-stone-200 text-left text-xs uppercase tracking-wide text-stone-500">
                <th className="py-2 pr-3 font-medium">Lot</th>
                <th className="py-2 pr-3 text-right font-medium">Sold</th>
                <th className="py-2 pr-3 text-right font-medium">In stock</th>
                <th className="py-2 pr-3 font-medium">Sell-through</th>
                <th className="py-2 pr-3 text-right font-medium">Invested</th>
                <th className="py-2 pr-3 text-right font-medium">Revenue</th>
                <th className="py-2 pr-3 text-right font-medium">Profit</th>
                <th className="py-2 text-right font-medium" title="Profit so far ÷ total cost of the lot">Return on cost</th>
              </tr>
            </thead>
            <tbody>
              {lots.map((l) => (
                <tr key={l.lot} className="border-b border-stone-100">
                  <td className="py-2 pr-3 font-medium">{l.lot}</td>
                  <td className="py-2 pr-3 text-right">{l.sold}</td>
                  <td className="py-2 pr-3 text-right">{l.inStock}</td>
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-28 overflow-hidden rounded-full bg-stone-100">
                        <div className={`h-full rounded-full ${l.sellThrough >= 60 ? "bg-emerald-500" : l.sellThrough >= 30 ? "bg-amber-500" : "bg-rose-400"}`} style={{ width: `${Math.min(100, l.sellThrough)}%` }} />
                      </div>
                      <span className="text-xs text-stone-600">{l.sellThrough.toFixed(0)}%</span>
                    </div>
                  </td>
                  <td className="py-2 pr-3 text-right text-stone-500">{fmt(l.invested)}</td>
                  <td className="py-2 pr-3 text-right">{fmt(l.revenue)}</td>
                  <td className={`py-2 pr-3 text-right ${l.profit < 0 ? "text-rose-600" : "text-emerald-700"}`}>{fmt(l.profit)}</td>
                  <td className="py-2 text-right">{l.roi.toFixed(0)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Best sellers" subtitle="Top pieces in the selected period">
          {bestSellers.length === 0 ? (
            <p className="text-sm text-stone-500">Nothing sold in this period.</p>
          ) : (
            <ol className="space-y-2">
              {bestSellers.map((r, i) => (
                <li key={r.sku} className="flex items-center gap-3 text-sm">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-100 text-xs font-semibold text-amber-800">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{r.name}</span>
                    <span className="block truncate text-xs text-stone-500"><span className="font-mono">{r.sku}</span>{r.detail && ` · ${r.detail}`}</span>
                  </span>
                  <span className="text-right">
                    <span className="block font-medium">{r.units} pc</span>
                    <span className="text-xs text-stone-500">{fmt(r.revenue)}</span>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <Card title="Slow movers" subtitle="In stock but no sales in the selected period — ordered by money tied up">
          {slowMovers.length === 0 ? (
            <p className="text-sm text-stone-500">Every item in stock has sold at least once. 🎉</p>
          ) : (
            <ul className="space-y-2">
              {slowMovers.map((i) => (
                <li key={i.sku} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium">{i.name}</span>
                    <span className="block truncate text-xs text-stone-500"><span className="font-mono">{i.sku}</span>{[i.color, i.print, i.lot].filter(Boolean).length > 0 && ` · ${[i.color, i.print, i.lot].filter(Boolean).join(" · ")}`}</span>
                  </span>
                  <span className="text-right">
                    <span className="block">{i.quantity} pc</span>
                    <span className="text-xs text-rose-600">{fmt(i.costPrice * i.quantity)} tied up</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
