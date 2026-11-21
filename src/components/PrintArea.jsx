import { fmtExact, formatDateTime, lineNet } from "../lib/helpers.js";
import { billLabel } from "../lib/syncMapping.js";
import { PriceLabel } from "./Label.jsx";

function Receipt({ bill, settings }) {
  return (
    <div style={{ width: "72mm", margin: "0 auto", fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontSize: 11, color: "#000" }}>
      <div style={{ textAlign: "center", marginBottom: 6 }}>
        <div style={{ fontSize: 15, fontWeight: 700 }}>{settings.shopName || "Stitchbook"}</div>
        {settings.tagline && <div>{settings.tagline}</div>}
        {settings.address && <div style={{ whiteSpace: "pre-line" }}>{settings.address}</div>}
        {settings.phone && <div>Ph: {settings.phone}</div>}
        {settings.gstin && <div>GSTIN: {settings.gstin}</div>}
      </div>
      <div style={{ borderTop: "1px dashed #000", borderBottom: "1px dashed #000", padding: "4px 0", marginBottom: 4 }}>
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          <span>Bill {billLabel(bill.billNo)}</span>
          <span>{formatDateTime(bill.timestamp)}</span>
        </div>
        <div>{bill.event}</div>
        {bill.customerName && <div>Customer: {bill.customerName}{bill.customerPhone ? ` (${bill.customerPhone})` : ""}</div>}
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <tbody>
          {bill.lines.map((l) => {
            const kept = l.qty - (l.returnedQty || 0);
            return (
              <tr key={l.id}>
                <td style={{ padding: "2px 0", verticalAlign: "top" }}>
                  {l.name || l.sku}
                  <div style={{ fontSize: 9 }}>
                    {l.sku} · {l.qty} × {fmtExact(l.unitPrice)}
                    {l.returnedQty > 0 && ` (returned ${l.returnedQty})`}
                  </div>
                </td>
                <td style={{ textAlign: "right", verticalAlign: "top", whiteSpace: "nowrap" }}>{fmtExact(l.unitPrice * kept)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div style={{ borderTop: "1px dashed #000", marginTop: 4, paddingTop: 4 }}>
        {(() => {
          const gross = bill.lines.reduce((s, l) => s + l.unitPrice * (l.qty - (l.returnedQty || 0)), 0);
          const net = bill.lines.reduce((s, l) => s + lineNet(l).revenue, 0);
          const disc = gross - net;
          return (
            <>
              {disc > 0.009 && (
                <>
                  <div style={{ display: "flex", justifyContent: "space-between" }}><span>Subtotal</span><span>{fmtExact(gross)}</span></div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}><span>Discount</span><span>−{fmtExact(disc)}</span></div>
                </>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, fontWeight: 700 }}>
                <span>TOTAL</span>
                <span>{fmtExact(net)}</span>
              </div>
              <div>Paid by {bill.paymentMethod}</div>
            </>
          );
        })()}
      </div>
      {settings.receiptFooter && <div style={{ textAlign: "center", marginTop: 8, whiteSpace: "pre-line" }}>{settings.receiptFooter}</div>}
    </div>
  );
}

export default function PrintArea({ job, settings }) {
  if (!job) return null;
  if (job.kind === "receipt") {
    return (
      <div className="print-only">
        <style>{"@page { margin: 4mm; }"}</style>
        <Receipt bill={job.bill} settings={settings} />
      </div>
    );
  }
  if (job.kind === "labels") {
    const { layout, labels } = job;
    return (
      <div className="print-only">
        <style>{`@page { size: ${layout.page}; margin: 0; }`}</style>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${layout.cols}, ${layout.width})`,
            gridAutoRows: layout.height,
            justifyContent: "center",
            padding: layout.pad,
          }}
        >
          {labels.map((item, idx) =>
            item ? (
              <div key={idx} style={{ breakInside: "avoid", pageBreakInside: "avoid", ...(layout.thermal ? { breakAfter: "page" } : {}) }}>
                <PriceLabel item={item} shopName={settings.shopName} options={layout.options} layout={layout} />
              </div>
            ) : (
              <div key={idx} />
            )
          )}
        </div>
      </div>
    );
  }
  return null;
}
