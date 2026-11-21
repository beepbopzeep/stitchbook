# Decisions made without asking

Newest at the bottom. Tell me if you want any of these changed.

## Step 1 — backup
- The app already had a "Download backup" button, but it saves what's loaded into the app, not the database itself. I added a separate **Export full database** button. It reads every record straight out of IndexedDB (`stitchbook-offline` / `app-data`), plus any leftover legacy `window.storage` data. It still works if the app failed to load the data.
- "Restore from backup" accepts both the old backup format and the new full-database export.

## Agreed with you (recorded here for reference)
- Items keep a quantity. A saree with qty 1 behaves as in_stock / reserved / sold.
- Bill numbers are prefixed per source: `MAC-`, `WIN-`, `WEB-`.
- Background sync polls every 30 seconds or more, plus once when the internet comes back and once right after a sale.
- Admin login: Cloudflare Access only if the free Zero Trust plan needs no card. Otherwise I'll build a simple login into the Worker. I'll check this at the start of step 2.

## Planned (from the approved plan)
- The Cloudflare Worker lives in `cloud/` inside this repo and uses the Hono router.
- Expired reservations are freed lazily on the next request, so no cron job is needed.
- If a sale loses a conflict, the server still records it and flags it rather than rejecting it, because the saree has physically gone.
- The device key is stored in IndexedDB.
- Nightly D1 backup runs through GitHub Actions as a workflow artifact. R2 is skipped because enabling it needs a card.

## Step 1 — the export itself (2026-11-21)
- I exported the Mac data myself, so you didn't have to run anything. I copied the installed app's data folder to a scratch folder and read the copy with a hidden Electron window. The live data was never opened or changed.
- The installed app (`file://`) and the dev server (`localhost:5173`) keep **separate** databases. The real data is the installed app's. The dev one is only kept in the raw zip.
- What I found for the import: all 13 existing sale lines (8 bills, 16 Oct 2026) have **no bill number**, and `nextBillNo` is 1. On import they'll be stored without a number (shown as "legacy"), and new Mac bills start at `MAC-1`. 8 SKUs have quantity > 1.

## Windows data (2026-11-21)
- You confirmed the Mac has the correct stock. The **Mac export is the only data imported to the cloud**. The Windows data is archived as a zip, not imported.
- Pairing a laptop that already has local data will warn you, then replace its local stock and sales with the cloud copy. You won't have to wipe Windows by hand, and nothing gets deleted without that confirmation.
