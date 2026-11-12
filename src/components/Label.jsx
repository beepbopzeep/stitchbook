import { useEffect, useRef } from "react";
import JsBarcode from "jsbarcode";
import { fmt, itemDetail, itemLabel } from "../lib/helpers.js";


export function BarcodeSvg({ value, height = 40, width = 1.4, fontSize = 11, displayValue = true }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current || !value) return;
    try {
      JsBarcode(ref.current, value, { format: "CODE128", height, width, fontSize, margin: 0, displayValue, font: "monospace", textMargin: 1 });
    } catch {
      // Unsupported characters — leave blank.
    }
  }, [value, height, width, fontSize, displayValue]);
  return <svg ref={ref} className="max-w-full" />;
}

export function PriceLabel({ item, shopName, options, layout }) {
  const small = layout && (layout.id === "a4_40" || layout.id === "thermal_38x25");
  return (
    <div
      className="flex flex-col items-center justify-center overflow-hidden bg-white text-center text-black"
      style={{ width: layout?.width || "70mm", height: layout?.height || "37mm", padding: "1.5mm 2mm", boxSizing: "border-box" }}
    >
      {options.shop && shopName && <div style={{ fontSize: small ? 7 : 8, letterSpacing: 1, textTransform: "uppercase", fontWeight: 600 }}>{shopName}</div>}
      {options.name && <div style={{ fontSize: small ? 8 : 10, fontWeight: 600, lineHeight: 1.1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" }}>{itemLabel(item)}</div>}
      {options.details && itemDetail(item) && <div style={{ fontSize: small ? 7 : 8, lineHeight: 1.1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" }}>{itemDetail(item)}</div>}
      <div style={{ marginTop: "0.8mm", maxWidth: "100%" }}>
        <BarcodeSvg value={item.sku} height={small ? 22 : 30} width={small ? 1.1 : 1.3} fontSize={small ? 9 : 10} />
      </div>
      {options.price && <div style={{ fontSize: small ? 11 : 13, fontWeight: 700, lineHeight: 1.1 }}>{fmt(item.sellingPrice)}</div>}
    </div>
  );
}
