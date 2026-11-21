# Things I need you to do

## Now — before step 2 starts
- [x] ~~Export the Mac database~~. Claude did this from a copy of the installed app's data on 2026-11-21. The files are in `~/Documents/Stitchbook Backups/`:
  - `stitchbook-db-export-2026-11-21_2109.json`: 392 items, 13 sale lines, settings
  - `stitchbook-indexeddb-folder-2026-11-21_2109.zip`: raw copy of the data folder, including the dev/test copy
- [ ] **Copy both files somewhere off this Mac** (Google Drive and phone). They contain customer names and phone numbers, so don't put them in git or send them to anyone.
- [ ] **Windows laptop: zip its data folder as an archive, but don't delete anything.** The Mac data is the master copy. Windows will be overwritten with the cloud data when it's paired in step 4, so there's no need to delete it by hand.
  1. Close Stitchbook on Windows.
  2. Press `Win + R`, type `%APPDATA%`, and press Enter.
  3. Right-click the **`Stitchbook`** folder (and **`stichbook-app`**, if it's there) → *Send to* → *Compressed (zipped) folder*. Keep the zip on Google Drive.
  4. Until it's paired, **don't record sales on Windows**. Anything sold there wouldn't reach the Mac or the cloud.

## Later (I'll add exact steps when we get there)
- [ ] Clone the website next to this repo: `git clone https://github.com/beepbopzeep/alankritha ~/alankritha` (needed for step 5).
- [ ] **Cloudflare setup (needed before anything goes live, but not now).** In Terminal:
  1. `cd ~/stichbook-app/cloud && npx wrangler login`. A browser opens; log in to your Cloudflare account.
  2. `npx wrangler d1 create stitchbook`, then tell me it worked. I'll copy the `database_id` it prints into `cloud/wrangler.toml`. The id isn't secret.
  3. `npx wrangler secret put ADMIN_PASSWORD`, and type a long password (12+ characters) when asked. Put it in your password manager, and **don't send it to me**.
  - I'll ask before running the migration on the real database or deploying.
- [ ] **Import the Mac data into the real cloud database.** Do this after the Cloudflare setup above, and only when I say it's ready. I'll walk you through it. The command will be:
  `cd ~/stichbook-app/cloud && npm run db:migrate:remote && node scripts/import.mjs "$HOME/Documents/Stitchbook Backups/stitchbook-db-export-2026-11-21_2109.json" --remote`
  It asks you to type `import` before changing anything, and prints ✅ if every count matches. **Don't bill on the Mac between the export and the import.** If you do, export again first.
- [ ] Add Razorpay keys as Cloudflare secrets (step 5). Never paste them in chat.
- [ ] Add GitHub secrets for the nightly backup (step 8).
- [ ] **Try the sync screens** (optional, any time). It's all local, nothing goes online: ask me to start the local cloud and the app, then pair from Settings → Cloud sync.
- [ ] Test the Windows installer (step 9).
