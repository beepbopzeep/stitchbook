# Things I need you to do

## Now — before step 2 starts
- [x] ~~Export the Mac database~~. Claude did this from a copy of the installed app's data on 2026-11-21. The files are in `~/Documents/Stitchbook Backups/`:
  - `stitchbook-db-export-2026-11-21_2109.json`: 392 items, 13 sale lines, settings
  - `stitchbook-indexeddb-folder-2026-11-21_2109.zip`: raw copy of the data folder, including the dev/test copy
- [ ] **Copy both files somewhere off this Mac** (Google Drive and phone). They contain customer names and phone numbers, so don't put them in git or send them to anyone.
- [ ] **Windows laptop:** does it have any real sales or stock that isn't on the Mac? If it does, tell me, and I'll get you a build with the export button (or a manual way to copy its data). If it doesn't, just say "Windows is empty".

## Later (I'll add exact steps when we get there)
- [ ] Clone the website next to this repo: `git clone https://github.com/beepbopzeep/alankritha ~/alankritha` (needed for step 5).
- [ ] `npx wrangler login` and create the D1 database (step 2).
- [ ] Add Razorpay keys as Cloudflare secrets (step 5). Never paste them in chat.
- [ ] Add GitHub secrets for the nightly backup (step 8).
- [ ] Test the Windows installer (step 9).
