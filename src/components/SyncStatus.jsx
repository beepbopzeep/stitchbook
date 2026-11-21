import { AlertTriangle, CloudOff, Cloud, CloudCheck, RefreshCw } from "lucide-react";

// Sidebar pill: "Synced", "3 waiting", "Offline · 3 waiting", "2 conflicts"…
export default function SyncStatus({ state, onOpen, onSyncNow }) {
  if (!state.ready || !state.connection) return null;
  const { status, pending, conflicts } = state;
  const waiting = pending > 0 ? `${pending} waiting` : "";

  let tone = "bg-emerald-500/15 text-emerald-200";
  let Icon = CloudCheck;
  let label = "Synced";
  if (status === "revoked") {
    tone = "bg-rose-500/20 text-rose-200";
    Icon = CloudOff;
    label = "Disconnected — pair again";
  } else if (status === "offline") {
    tone = "bg-stone-500/25 text-stone-200";
    Icon = CloudOff;
    label = waiting ? `Offline · ${waiting}` : "Offline";
  } else if (status === "error") {
    tone = "bg-amber-500/15 text-amber-200";
    Icon = AlertTriangle;
    label = waiting ? `Sync problem · ${waiting}` : "Sync problem";
  } else if (status === "syncing") {
    tone = "bg-indigo-400/20 text-indigo-100";
    Icon = RefreshCw;
    label = waiting ? `Syncing · ${waiting}` : "Syncing…";
  } else if (waiting) {
    tone = "bg-indigo-400/20 text-indigo-100";
    Icon = Cloud;
    label = waiting;
  }

  return (
    <div className="space-y-1.5">
      <div className={`flex items-center gap-2 rounded-xl px-3 py-2 ${tone}`}>
        <Icon className={`h-4 w-4 shrink-0 ${status === "syncing" ? "animate-spin" : ""}`} />
        <button onClick={onOpen} className="flex-1 truncate text-left font-medium" title={state.error || "Cloud sync settings"}>
          {label}
        </button>
        {status !== "revoked" && status !== "syncing" && (
          <button onClick={onSyncNow} className="opacity-70 hover:opacity-100" title="Sync now" aria-label="Sync now">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {conflicts.length > 0 && (
        <button onClick={onOpen} className="flex w-full items-center gap-2 rounded-xl bg-rose-500/20 px-3 py-2 text-left font-medium text-rose-100 hover:bg-rose-500/30">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {conflicts.length} sale conflict{conflicts.length === 1 ? "" : "s"} to check
        </button>
      )}
    </div>
  );
}
