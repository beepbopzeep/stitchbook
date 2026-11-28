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

## Step 4 — sync in Stitchbook (2026-11-21)
- **Every change is saved on the laptop first**, then queued in an outbox (in the same local database) and sent in the background. The laptop syncs every 30 seconds, about 2 seconds after each change, and when the internet comes back. After repeated failures it waits longer, up to 5 minutes.
- **The laptop never pulls cloud data over changes it hasn't sent yet.** Those SKUs and sale lines are left alone until the outbox is empty.
- **Pairing replaces the laptop's data with the cloud copy**, and downloads a backup file of the old data first. If the laptop has data, it asks before doing this.
- **While connected:**
  - **SKUs can't be renamed**, because the other laptop and the website know items by SKU. Add a new item instead.
  - **"Restore from backup" and "Reset all data" are blocked.** The cloud would immediately undo them. Disconnect first.
  - **Removing an item or "Delete all stock" also removes items from the cloud**, the other laptop and the website. The confirm message says so.
- **Bill numbers:** the existing counter in Settings keeps counting. Once connected, bills print as `MAC-<n>` or `WIN-<n>`. On pairing the counter continues after the highest number the cloud has for that prefix. Old bills keep their numbers or "—".
- **"Disconnect" in the app** revokes the key on the server and throws away unsent changes, after warning you how many there are. **A laptop disconnected from the admin page** shows "Disconnected — pair again" and keeps its unsent changes. They're sent first when it's paired again.
- **The device key is stored in the laptop's local database**, not in the backup export. A stronger option is Electron's secure storage, which needs a small preload bridge. That's optional hardening for later.
- **The packaged app's security policy now allows exactly two outside addresses:** `https://*.workers.dev` and `https://api.alankritha.in`.
- **If you bill a saree a website order is holding**, the app still saves the bill and shows a warning toast, and the cloud flags the web order.
- **I added `fake-indexeddb` (test-only)** so the sync engine can be tested outside a browser.

## Design change — one system, inside the website (2026-11-22)
You chose this after I found that the website already has its own database, checkout, stock holds and admin login.
- **The sync API now lives in the website** (`alankritha.in/api/stitchbook`). It is on branch `stitchbook-sync` in the website repo; `main` and the live site are untouched. My separate step-2 API (`cloud/`) was deleted on 2026-11-22 with your OK; it's still in git history (commit 2507876).
- **There is one stock number per size**, the website's own. Each website size has a SKU. Your 392 Stitchbook SKUs become hidden **draft** products, and website products got SKUs `AKW0001`… automatically.
- **Shared details** (name, colour, border, fabric/cloth, price, size) live on the website product, so an edit on either side shows on both. **Stall-only details** (type, your stall category, print, lot, cost price) are kept separately, and shoppers never see cost price.
- **Website categories are matched by name.** Any "Kurti…" goes under Kurtas, and "Duppatta"/"Dupatta" under Dupattas. Items with no matching website category stay uncategorised (61 of them: frocks, hand-bags, skirts, pants, sets). You can set them, or add categories, in the admin.
- **Several SKUs can share one website product** (for example a kurta in S/M/L). Changing the name or price on one changes it for all of them, because the website keeps one price per product.
- **The laptops count a held piece as still here**, but show it as "held". A website order holds its pieces until it is paid; COD orders hold them until shipped. Paid orders show on the laptops as bills `WEB-<order number>`.
- **If the stall sells a piece a website order is holding, the stall sale counts.** The order gets a note and a conflict to cancel or refund it. Cancelling that order does not put back a piece that is no longer there.
- **Unpaid Razorpay orders release their pieces after 15 minutes**, as you asked; the website had 1 hour. A payment that arrives later is still recorded and flagged.
- **Fixed in the website admin:** editing a stock number used to save the absolute number, undoing any sale made while the form was open. It now saves the difference.
- **Admin login is the website's existing one.** Pairing codes, laptops and conflicts are on a new admin page, **Stall sync**. No separate password or Cloudflare database is needed.
- **Free-plan fit:** the website's limit is 50 database queries per request, so laptops send at most 8 changes per request.
- **Safety net:** every 6 hours each laptop refreshes all stock levels from the website, in case an update was ever missed.
- **The packaged app may connect only to** `https://alankritha.in` and `https://www.alankritha.in`.

## Steps 7–9 (2026-11-22)
- **Tests use Node's built-in test runner** in both repos, so there are no new test libraries. Stitchbook: `npm test` (16 tests). Website: `npm test` (11 tests of the stock and conflict rules) and `npm run test:sync` (end-to-end against a throwaway local copy of the store, including a last-piece race).
- **`TEST-PLAN.md` is a hands-on checklist** with fake items (TEST-01, TEST-02) for you to run once after going live.
- **Nightly backup is a GitHub Actions job in the website repo**, at 03:00 India time, kept 30 days. It covers every table except photos and short-lived login and rate-limit rows. Photos could exceed GitHub's free 500 MB, so for them, Cloudflare's free 7-day Time Travel is the backup. I tested a backup restored into an empty database: all 17 tables matched. Scheduled runs only start once the workflow is on `main`.
- **The Windows build now runs the tests first**, so a failing test stops the installer. It also now uses Node 24 instead of 22, because 24 is what every test ran on here; I couldn't download Node 22 to check it. The Windows installer build itself isn't tested yet, because it can only run on GitHub.

## Import sale photos (2026-11-28)
- **You chose photo import with list prices pre-filled**, editable per piece. Option D (a phone billing app) and handwritten prices on the label were discussed and left for later.
- **Reading is barcode first (ZXing, WebAssembly), then OCR (Tesseract.js) on the printed SKU** only if no barcode matched. OCR text is matched only against SKUs in your inventory, allowing for look-alike characters (O/0, I/1, S/5, B/8). A match that is one character off is shown as a "best guess" that you must confirm.
- **Everything ships inside the app**: the OCR engine and English data are copied from `node_modules` into `public/ocr` at build time (git-ignored). The installer grows by about 13 MB. Nothing is downloaded; I checked with all network requests blocked.
- **The security policy now allows `'wasm-unsafe-eval'`** (WebAssembly only, not JavaScript `eval`) and workers from the app's own files. No new outside addresses.
- **One bill per piece by default.** Tick "Same bill as above" to put a customer's pieces on one bill. A joined bill uses the first piece's payment method.
- **Sales are dated when the photo was taken** (EXIF). Photos without that (screenshots, WhatsApp copies) use the file's date and say "(file date)".
- **Blocking until fixed or removed:** unreadable photo, unknown SKU, already sold, more photos than stock, an unconfirmed guess, the same file added twice, and a second photo of a SKU with more than one in stock (you choose "another piece" or remove). A website hold is only a warning, as in normal billing.
- **HEIC (iPhone default) can't be opened.** Those rows say so and you can still type the SKU. Set iPhone → Settings → Camera → Formats → Most Compatible.
- **Photos are never stored**, only small thumbnails in memory while reviewing.
- **Saving goes through the same code as a normal bill** (`recordBills` in `stitchbook.jsx`; the till now uses it too). Bill numbers, stock and cloud sync behave exactly as for a bill made at the till. Each line gets the note "From sale photos".
