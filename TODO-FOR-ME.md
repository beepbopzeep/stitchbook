# Things I need you to do

## Now — before step 2 starts
- [ ] **Export the database on the Mac.** Open Stitchbook → Settings → Backup & restore → **Export full database**. Keep the `stitchbook-db-export-….json` file somewhere safe (e.g. Google Drive and your phone).
- [ ] **Do the same on the Windows laptop** if it has any data. That export will need a build that includes this change. If Windows has no real data, just tell me.
- [ ] Also click **Download backup** once on each laptop, as a second copy in the old format.
- [ ] Tell me when you have the files. Don't send me their contents. I only need to know the record counts the toast showed.

## Later (I'll add exact steps when we get there)
- [ ] Clone the website next to this repo: `git clone https://github.com/beepbopzeep/alankritha ~/alankritha` (needed for step 5).
- [ ] `npx wrangler login` and create the D1 database (step 2).
- [ ] Add Razorpay keys as Cloudflare secrets (step 5). Never paste them in chat.
- [ ] Add GitHub secrets for the nightly backup (step 8).
- [ ] Test the Windows installer (step 9).
