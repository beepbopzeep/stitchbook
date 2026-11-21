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
- [ ] **Going live (later, I'll walk you through it and ask first at each step):**
  1. I merge the website branch `stitchbook-sync` into `main` and push. Cloudflare then redeploys alankritha.in automatically. **This changes the live site, so I'll ask before doing it.**
  2. You open `https://alankritha.in/admin` once. That upgrades the database.
  3. Run the one-time import of the Mac data. It needs `npx wrangler login` once (a browser login to Cloudflare), then:
     `cd ~/alankritha && node scripts/import-stitchbook.mjs "$HOME/Documents/Stitchbook Backups/stitchbook-db-export-2026-11-21_2109.json" --remote`
     It asks you to type `import`, and says whether every count matched. **Don't bill on the Mac between the export and this step** (or export again first).
  4. Install the new Stitchbook on each laptop, then pair it from Settings → Cloud sync with a code from Admin → Stall sync.
  - Note: if Cloudflare is set to build **non-production branches**, pushing the branch on its own would run it against the live database. I won't push without asking. Before that, we'll check this setting in Cloudflare (Workers & Pages → alankritha → Settings → Builds).
- [ ] **Try the sync screens** (optional, any time). It's all local, nothing goes online: ask me to start the local cloud and the app, then pair from Settings → Cloud sync.
- [ ] **Test the Windows installer (step 9).** After I push (I'll ask first): GitHub → `stichbook-app` repo → Actions → "Build Windows app" → Run workflow. Download the `.exe` from the run's Artifacts, install it on Windows, and pair it.
- [ ] **Run `TEST-PLAN.md`** once after going live, before a real event.
