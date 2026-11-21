import { useState } from "react";
import { AlertTriangle, CloudCheck, Link2, RefreshCw, Unplug } from "lucide-react";
import { DEFAULT_API_URL, sync } from "../lib/sync.js";
import { formatDateTime } from "../lib/helpers.js";
import { Button, Card, Field } from "./ui.jsx";
import { inputCls } from "./styles.js";

const STATUS_TEXT = {
  synced: "Up to date",
  syncing: "Syncing…",
  offline: "Offline — changes are saved here and will sync when the internet is back",
  error: "Couldn't sync — will keep trying",
  revoked: "Disconnected from the website admin page",
};

const defaultName = () => (/mac/i.test(navigator.platform || navigator.userAgent) ? "Mac laptop" : "Windows laptop");

export default function CloudSyncCard({ syncState, connectCloud, disconnectCloud, showToast }) {
  const [apiUrl, setApiUrl] = useState(DEFAULT_API_URL);
  const [code, setCode] = useState("");
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const { connection, status, pending, lastSyncAt, error, conflicts, rejected } = syncState;

  if (!syncState.ready) return null;

  async function resolve(id) {
    try {
      await sync.resolveConflict(id, "Checked on " + (connection?.name || "laptop"));
    } catch (err) {
      showToast(`Couldn't mark it sorted: ${err.message}`, "error");
    }
  }

  if (!connection) {
    const canPair = apiUrl.trim() && code.replace(/[^a-z0-9]/gi, "").length === 8 && !busy;
    return (
      <Card title="Cloud sync" actions={<Link2 className="h-5 w-5 text-stone-300" />}>
        <p className="text-sm text-stone-600">
          Connect this laptop to share stock and sales with the other laptop and alankritha.in. Get a one-time code from the website admin page
          (Devices → New pairing code). It works for 15 minutes.
        </p>
        {pending > 0 && <p className="mt-2 text-xs text-amber-700">{pending} change(s) from before the last disconnect will be sent when you connect.</p>}
        <div className="mt-4 space-y-3">
          <Field label="Pairing code">
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABCD-EFGH" className={`${inputCls} font-mono tracking-widest`} />
          </Field>
          <Field label="Name for this laptop">
            <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Server address" hint="leave as is unless told otherwise">
            <input value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} placeholder="https://…" className={`${inputCls} font-mono text-xs`} />
          </Field>
        </div>
        <div className="mt-4 flex justify-end">
          <Button variant="primary" icon={Link2} disabled={!canPair} onClick={() => connectCloud({ apiUrl, code, name }, setBusy)}>
            {busy ? "Connecting…" : "Connect"}
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card title="Cloud sync" actions={<CloudCheck className={`h-5 w-5 ${status === "synced" ? "text-emerald-500" : "text-stone-300"}`} />}>
      <p className="text-sm text-stone-700">
        Connected as <span className="font-medium">{connection.name}</span> · bills numbered <span className="font-mono">{connection.prefix}-…</span>
      </p>
      <p className={`mt-1 text-sm ${status === "error" || status === "revoked" ? "text-rose-700" : "text-stone-500"}`}>
        {STATUS_TEXT[status] || ""}
        {pending > 0 && ` · ${pending} change${pending === 1 ? "" : "s"} waiting`}
      </p>
      {error && status !== "synced" && <p className="mt-1 text-xs text-stone-500">{error}</p>}
      <p className="mt-1 text-xs text-stone-400">{lastSyncAt ? `Last synced ${formatDateTime(lastSyncAt)}` : "Not synced yet"}</p>

      {conflicts.length > 0 && (
        <div className="mt-4 space-y-2">
          <p className="flex items-center gap-1.5 text-sm font-medium text-rose-800">
            <AlertTriangle className="h-4 w-4" /> Needs your attention
          </p>
          {conflicts.map((c) => (
            <div key={c.id} className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
              <p>{c.message}</p>
              <div className="mt-2 flex items-center justify-between text-xs text-rose-700">
                <span>{formatDateTime(c.created_at)}</span>
                <Button size="sm" onClick={() => resolve(c.id)}>Mark as sorted</Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {rejected.length > 0 && (
        <details className="mt-3 text-xs text-stone-500">
          <summary className="cursor-pointer">{rejected.length} change(s) the cloud didn't accept</summary>
          <ul className="mt-1 list-disc pl-5">
            {rejected.map((r, i) => (
              <li key={i}>{r.type}: {r.message}</li>
            ))}
          </ul>
        </details>
      )}

      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {status !== "revoked" && (
          <Button icon={RefreshCw} onClick={() => sync.syncNow()} disabled={status === "syncing"}>Sync now</Button>
        )}
        <Button variant="danger" icon={Unplug} onClick={disconnectCloud}>
          {status === "revoked" ? "Forget connection" : "Disconnect"}
        </Button>
      </div>
    </Card>
  );
}
