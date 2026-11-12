import { useEffect } from "react";
import { X } from "lucide-react";
import { serif } from "./styles.js";



const variants = {
  primary: "bg-indigo-950 text-white hover:bg-indigo-900 shadow-sm",
  accent: "bg-amber-500 text-indigo-950 hover:bg-amber-400 shadow-sm",
  success: "bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm",
  secondary: "bg-white text-stone-700 border border-stone-300 hover:bg-stone-50 shadow-sm",
  ghost: "text-stone-600 hover:bg-stone-100",
  danger: "bg-white text-rose-700 border border-rose-200 hover:bg-rose-50",
  dangerSolid: "bg-rose-600 text-white hover:bg-rose-700 shadow-sm",
};

const sizes = {
  sm: "px-2.5 py-1.5 text-xs gap-1.5",
  md: "px-3.5 py-2 text-sm gap-2",
  lg: "px-5 py-3 text-base gap-2",
};

export function Button({ variant = "secondary", size = "md", icon: Icon, children, className = "", ...props }) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex items-center justify-center rounded-lg font-medium transition disabled:opacity-40 disabled:pointer-events-none ${variants[variant]} ${sizes[size]} ${className}`}
    >
      {Icon && <Icon className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} strokeWidth={2} />}
      {children}
    </button>
  );
}

export function IconButton({ icon: Icon, label, tone = "default", ...props }) {
  const toneCls = tone === "danger" ? "hover:text-rose-600 hover:bg-rose-50" : "hover:text-indigo-900 hover:bg-indigo-50";
  return (
    <button type="button" aria-label={label} title={label} {...props} className={`rounded-md p-1.5 text-stone-400 transition ${toneCls} disabled:opacity-30`}>
      <Icon className="h-4 w-4" />
    </button>
  );
}

export function Field({ label, hint, children, className = "" }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-xs font-medium text-stone-600">
        {label}
        {hint && <span className="ml-1 font-normal text-stone-400">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function Card({ children, className = "", title, actions, subtitle }) {
  return (
    <section className={`rounded-2xl border border-stone-200 bg-white p-5 shadow-sm ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title && <h2 className="text-lg font-semibold text-stone-900" style={serif}>{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-stone-500">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatCard({ label, value, sub, tone = "default", icon: Icon }) {
  const tones = {
    default: "text-stone-900",
    good: "text-emerald-700",
    bad: "text-rose-700",
    accent: "text-amber-700",
  };
  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</p>
        {Icon && <Icon className="h-4 w-4 text-stone-400" />}
      </div>
      <p className={`mt-1 text-2xl ${tones[tone]}`} style={serif}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-stone-500">{sub}</p>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {Icon && (
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600">
          <Icon className="h-6 w-6" />
        </div>
      )}
      <p className="font-medium text-stone-800">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-stone-500">{children}</div>}
    </div>
  );
}

export function Badge({ children, tone = "default" }) {
  const tones = {
    default: "bg-stone-100 text-stone-700",
    good: "bg-emerald-50 text-emerald-700",
    warn: "bg-amber-50 text-amber-800",
    bad: "bg-rose-50 text-rose-700",
    info: "bg-indigo-50 text-indigo-800",
  };
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

export function Modal({ open, title, onClose, children, footer, width = "max-w-lg" }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4 backdrop-blur-sm no-print" onMouseDown={onClose}>
      <div className={`w-full ${width} max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4">
          <h3 className="text-lg font-semibold" style={serif}>{title}</h3>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-stone-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

// A confirm dialog that replaces window.confirm (which can steal focus from
// the scanner input in Electron).
export function ConfirmDialog({ state, onClose }) {
  if (!state) return null;
  return (
    <Modal
      open
      title={state.title || "Are you sure?"}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant={state.danger ? "dangerSolid" : "primary"}
            autoFocus
            onClick={() => {
              onClose();
              state.onConfirm();
            }}
          >
            {state.confirmLabel || "Confirm"}
          </Button>
        </>
      }
    >
      <p className="text-sm text-stone-600">{state.message}</p>
    </Modal>
  );
}
