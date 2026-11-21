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

## Step 2 — cloud API (2026-11-21)
- **Admin login: built into the API, not Cloudflare Access.** Cloudflare's Zero Trust pages say the free plan needs no card, but its billing docs say a payment method is needed for purchases. I couldn't confirm either way, so I followed your fallback. It uses one admin password stored as a Cloudflare secret and 7-day login tokens. Ten wrong tries locks that internet connection out for 15 minutes.
- **The laptop that made a sale never has it rejected.** It is always recorded, because the saree has already gone. If there wasn't enough stock, it's flagged as a conflict.
  - **Stall vs website:** if the stall sells a piece that a website order is holding, the stall sale counts and the website order is flagged "conflict" so you can refund or cancel it.
  - **Sold twice while offline:** the second sale is recorded but takes no stock and is flagged "oversold". Deleting that line later doesn't create phantom stock.
- **Stock edits from a laptop are sent as "+2" / "−1", not "set to 5".** That way a stale laptop can't overwrite sales made elsewhere.
- **The same SKU added on both laptops while offline:** the second one is flagged, not saved. It needs a new SKU.
- **Imported and new items are hidden from the website by default.** You switch each one on in the admin page, ideally after adding a photo.
- **Website checkout limits:** 5 orders per hour per internet connection. UPI/COD orders hold their pieces until you confirm or cancel them, as you asked. Because of that, someone could hold stock with fake COD orders. I'll suggest adding Cloudflare Turnstile (free, a bot check) to checkout in step 5.
- **Website bill numbers** are `WEB-1`, `WEB-2`… and are counted on the server. Laptops use `MAC-`/`WIN-` by platform, and a re-paired laptop continues from its highest number.
- **Disconnecting a laptop revokes its key but keeps its record and history.** Nothing is deleted.
- **Hono pinned at 4.13.19, Wrangler at 4.166.0.** I allowed the install scripts of `esbuild` and `workerd` (Wrangler's build and runtime binaries) in `cloud/package.json`.

## Step 3 — import (2026-11-21)
- **Only the Mac export is imported.** The import refuses to run on a database that already has items or sales, so it can't happen twice.
- **Stock is imported exactly as it is now.** Your stock levels already account for past sales, so the 13 old sales go in as history and don't reduce stock again. The history log still adds up: each item starts with the stock it had before those sales, and each sale takes it down to today's number. The script checks this for every SKU.
- **Old sales get the source "import"**, with no bill number (they never had one) and no device. They can still be returned from the app as normal.
- **Every item starts hidden from the website.** That's 392 items.
- **The generated SQL holds your business data**, so it is written to `cloud/exports/`, which is git-ignored. I deleted the copies from my test runs.
- **Shop settings stay on each laptop, not in the cloud.** That covers the shop name, receipt footer, low-stock warning and so on. Sync is only for stock and sales.
