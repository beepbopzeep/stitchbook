# Things I need you to do

## Now — before step 2 starts
- [x] ~~Export the Mac database~~. Claude did this from a copy of the installed app's data on 2026-11-21. The files are in `~/Documents/Stitchbook Backups/`:
  - `stitchbook-db-export-2026-11-21_2109.json`: 392 items, 13 sale lines, settings
  - `stitchbook-indexeddb-folder-2026-11-21_2109.zip`: raw copy of the data folder, including the dev/test copy
- [ ] **Copy both files somewhere off this Mac** (Google Drive and phone). They contain customer names and phone numbers, so don't put them in git or send them to anyone.
- [ ] **Windows laptop: back up the data folder before installing the new Stitchbook.** You don't need the new .exe for this.
  1. Close Stitchbook on Windows.
  2. Press `Win + R`, type `%APPDATA%`, and press Enter.
  3. Find the folder **`Stitchbook`** (and **`stichbook-app`**, if it's there). Right-click → *Send to* → *Compressed (zipped) folder*.
  4. Copy the zip(s) to this Mac (Google Drive or a USB stick), e.g. into `~/Documents/Stitchbook Backups/windows/`, then tell me. I'll read them the same way I read the Mac data, without changing anything.
  - If neither folder exists, Windows has no Stitchbook data. Just tell me "Windows is empty".

## Later (I'll add exact steps when we get there)
- [ ] Clone the website next to this repo: `git clone https://github.com/beepbopzeep/alankritha ~/alankritha` (needed for step 5).
- [ ] `npx wrangler login` and create the D1 database (step 2).
- [ ] Add Razorpay keys as Cloudflare secrets (step 5). Never paste them in chat.
- [ ] Add GitHub secrets for the nightly backup (step 8).
- [ ] Test the Windows installer (step 9).
