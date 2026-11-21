import { useRef, useState } from "react";
import { Download, Upload, Save, ShieldCheck, Trash2, Store, Database } from "lucide-react";
import { exportAllRaw, rawExportToBackup } from "../lib/storage.js";
import { downloadBlob, formatDateTime, stamp } from "../lib/helpers.js";
import { Button, Card, Field } from "../components/ui.jsx";
import { inputCls, serif } from "../components/styles.js";
import CloudSyncCard from "../components/CloudSyncCard.jsx";

export default function SettingsView({ inventory, sales, settings, setSettings, restoreBackup, resetAll, showToast, syncState, connectCloud, disconnectCloud }) {
  const prefix = syncState.connection?.prefix;
  const [draft, setDraft] = useState(settings);
  const fileRef = useRef(null);
  const dirty = JSON.stringify({ ...draft, lastBackupAt: null }) !== JSON.stringify({ ...settings, lastBackupAt: null });

  function save() {
    setSettings((prev) => ({
      ...prev,
      ...draft,
      lowStockThreshold: Math.max(0, Math.floor(Number(draft.lowStockThreshold) || 0)),
      nextBillNo: Math.max(1, Math.floor(Number(draft.nextBillNo) || 1)),
      lastBackupAt: prev.lastBackupAt,
    }));
    showToast("Settings saved");
  }

  function backup() {
    const data = { app: "stitchbook", version: 2, exportedAt: new Date().toISOString(), inventory, sales, settings };
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `stitchbook-backup-${stamp()}.json`);
    const now = new Date().toISOString();
    setSettings((prev) => ({ ...prev, lastBackupAt: now }));
    setDraft((d) => ({ ...d, lastBackupAt: now }));
    showToast("Backup downloaded — keep a copy on your phone or Google Drive too");
  }

  async function exportDatabase() {
    try {
      const data = await exportAllRaw();
      downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `stitchbook-db-export-${stamp()}.json`);
      showToast(`Full database exported (${data.records.length} records) — keep this file safe`);
    } catch (err) {
      showToast(`Couldn't export the database: ${err?.message || err}`, "error");
    }
  }

  async function onRestoreFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      restoreBackup(data?.kind === "raw-idb" ? rawExportToBackup(data) : data);
    } catch {
      showToast("Couldn't read that backup file", "error");
    }
  }

  const set = (k) => (e) => setDraft({ ...draft, [k]: e.target.value });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold" style={serif}>Settings & backup</h2>
        <p className="text-sm text-stone-500">Your shop details appear on receipts and labels. {prefix ? "Data is saved on this computer and synced with the cloud." : "Everything is stored on this computer only."}</p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Shop details" actions={<Store className="h-5 w-5 text-stone-300" />}>
          <div className="space-y-3">
            <Field label="Shop name"><input value={draft.shopName} onChange={set("shopName")} className={inputCls} /></Field>
            <Field label="Tagline" hint="optional"><input value={draft.tagline} onChange={set("tagline")} placeholder="Handloom sarees & more" className={inputCls} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Phone"><input value={draft.phone} onChange={set("phone")} className={inputCls} /></Field>
              <Field label="GSTIN" hint="optional"><input value={draft.gstin} onChange={set("gstin")} className={inputCls} /></Field>
            </div>
            <Field label="Address" hint="optional"><textarea value={draft.address} onChange={set("address")} rows={2} className={inputCls} /></Field>
            <Field label="Receipt footer"><textarea value={draft.receiptFooter} onChange={set("receiptFooter")} rows={2} className={inputCls} /></Field>
          </div>
        </Card>

        <div className="space-y-6">
          <CloudSyncCard syncState={syncState} connectCloud={connectCloud} disconnectCloud={disconnectCloud} showToast={showToast} />

          <Card title="Billing & stock">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Next bill number" hint={prefix ? `printed as ${prefix}-${draft.nextBillNo || 1}` : undefined}><input type="number" min="1" value={draft.nextBillNo} onChange={set("nextBillNo")} className={inputCls} /></Field>
              <Field label="Low-stock warning at" hint="pieces"><input type="number" min="0" value={draft.lowStockThreshold} onChange={set("lowStockThreshold")} className={inputCls} /></Field>
              <Field label="Default event name" hint="pre-filled on the billing page" className="col-span-2"><input value={draft.defaultEvent} onChange={set("defaultEvent")} className={inputCls} /></Field>
            </div>
            <div className="mt-4 flex justify-end">
              <Button variant="primary" icon={Save} onClick={save} disabled={!dirty}>Save settings</Button>
            </div>
          </Card>

          <Card title="Backup & restore" actions={<ShieldCheck className="h-5 w-5 text-emerald-500" />}>
            <p className="text-sm text-stone-600">
              {prefix ? "The cloud keeps a copy too, but a backup file is still your safety net." : "Your data lives only on this computer."} Download a backup after every event and keep it somewhere safe — you can restore it on any computer running Stitchbook (Mac or Windows).
            </p>
            <p className="mt-2 text-xs text-stone-500">
              {settings.lastBackupAt ? `Last backup: ${formatDateTime(settings.lastBackupAt)}` : "No backup taken yet."} · {inventory.length} items · {sales.length} sale lines
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="primary" icon={Download} onClick={backup}>Download backup</Button>
              <Button icon={Database} onClick={exportDatabase}>Export full database</Button>
              <Button icon={Upload} onClick={() => fileRef.current?.click()}>Restore from backup</Button>
              <input ref={fileRef} type="file" accept=".json,application/json" onChange={onRestoreFile} className="hidden" />
            </div>
          </Card>

          <Card title="Danger zone">
            <p className="mb-3 text-sm text-stone-600">Erase all inventory, sales and settings from this computer.</p>
            <Button variant="danger" icon={Trash2} onClick={resetAll}>Reset all data</Button>
          </Card>
        </div>
      </div>
    </div>
  );
}
