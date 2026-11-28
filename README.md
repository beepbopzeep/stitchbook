# Stitchbook

Inventory, billing and sales insights for a pop-up clothing shop. Runs fully offline as a desktop app (Windows and macOS) built with React, Vite and Electron.

## What it does

- **Bill a sale** — scan a barcode (any USB/Bluetooth scanner) or search by name, adjust quantity, give a bargain price on a piece, apply a ₹ or % discount, pick Cash / UPI / Card, work out change, and print a receipt. `Ctrl + Enter` completes the sale.
- **Import sale photos** — for stalls without the laptop: photograph the label of each piece you sell, then at home pick all the photos (Bill a sale → Import sale photos). Each label is read by its barcode, or by the printed SKU if the barcode won't read, entirely offline. Review the list, change the price of anything you discounted (quick −10/20/30% buttons), set Cash/UPI, join pieces into one bill if one customer bought them, and save. Unreadable photos, unknown SKUs, pieces already sold and repeat photos are flagged for you to fix first. Sales are dated when each photo was taken.
- **Inventory** — add / edit / duplicate items, quick +/- stock, search, filter by any attribute, sort, low-stock and sold-out views, stock value at cost and MRP. Import from Excel (existing SKUs are restocked, not duplicated) and export to Excel.
- **Sales & returns** — every bill with filters by event, payment and date. Return individual pieces (they go straight back into stock) or delete a mistaken bill.
- **Insights** — revenue, profit, margin, average bill, day-by-day chart, breakdown by any attribute with sell-through %, lot performance (which lots to buy again), best sellers and slow movers.
- **Barcode labels** — print Code 128 price tags on A4 label sheets (24 or 40 per page) or thermal rolls (50×25 / 38×25 mm).
- **Settings & backup** — shop details for receipts, bill numbering, low-stock level, one-click backup / restore (JSON) so data can move between computers.

Keyboard: `Ctrl/⌘ + 1…6` switches pages.

## Install on Windows (x64)

Download from the repository's **Releases** page (or the latest **Actions → Build Windows app** run):

- `Stitchbook-Setup-<version>-x64.exe` — normal installer (Start-menu + desktop shortcut).
- `Stitchbook-Portable-<version>-x64.exe` — no install, just double-click (handy on a borrowed laptop).

The app isn't code-signed, so Windows SmartScreen may say "Windows protected your PC" the first time: click **More info → Run anyway**.

## Develop

```bash
npm install
npm run electron:dev   # Vite + Electron with hot reload
npm run dev            # browser only
npm run lint
```

## Build installers

```bash
npm run dist:mac       # macOS .dmg (on a Mac)
npm run dist:win       # Windows x64 installer + portable .exe
```

Building the Windows version on macOS/Linux needs Wine (`brew install --cask wine-stable`). The easiest route is GitHub Actions: push a tag like `v1.0.1` and the **Build Windows app** workflow attaches the `.exe` files to a new release.

Output goes to `release/`.

## Data

Everything is stored locally (IndexedDB inside the app's data folder — `%APPDATA%\Stitchbook` on Windows, `~/Library/Application Support/Stitchbook` on macOS). Use **Settings & backup → Download backup** after every event.
