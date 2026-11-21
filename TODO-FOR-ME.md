# Things I need you to do

## Done
- [x] Mac data exported (21 Nov 2026). Backups are in `~/Documents/Stitchbook Backups/`.
- [x] Website deployed with stall sync (22 Nov 2026). Shoppers still see "Coming soon".
- [x] Mac data imported into the store (22 Nov 2026). 392 items, all hidden drafts; every SKU was checked against the export.
- [x] Stitchbook 1.1.0 installed on this Mac. The old 1.0.0 app is in the Trash; empty it once 1.1.0 works.

## Now
- [ ] **Pair this Mac.**
  1. Open `alankritha.in/admin`, go to **Stall sync**, and click **Make a pairing code**.
  2. Open Stitchbook, go to **Settings & backup → Cloud sync**, enter the code and click **Connect**.
  3. It asks to replace the laptop's data with the cloud copy. Click **Back up & connect**. A backup file goes to Downloads first.
  4. You should see **Synced** in the sidebar, with 392 items.

## Next
- [ ] **Windows laptop** (next session with Claude):
  1. Zip its old data folder as an archive. Close Stitchbook, press `Win + R`, type `%APPDATA%`, right-click **Stitchbook** → Send to → Compressed (zipped) folder, and keep the zip.
  2. Install Stitchbook 1.1.0 with the setup `.exe`.
  3. Pair it the same way as the Mac. It replaces its old data with the cloud copy.
  - Until then, **don't bill on Windows**.
- [ ] **Run `TEST-PLAN.md`** once both laptops are paired, before a real event (about 45 minutes).
- [ ] **Nightly backup secrets.** The backup job is already on GitHub and only needs these.
  1. Cloudflare dashboard → your profile → **API Tokens** → Create Token → **Create Custom Token**. Name it "D1 backup". Permissions: **Account → D1 → Edit**. Create it and copy the token. **Don't paste it in chat.**
  2. Copy your **Account ID**, shown on the right of the Workers & Pages overview.
  3. GitHub → `beepbopzeep/alankritha` → Settings → Secrets and variables → Actions → **New repository secret**: add `CLOUDFLARE_API_TOKEN` (the token) and `CLOUDFLARE_ACCOUNT_ID` (the ID).
  4. GitHub → Actions → "Nightly database backup" → **Run workflow**, once to check it ends green.

## When you're ready to sell online
- [ ] For each item you want online: in admin → Products → Draft, add photos and set it to **Active**.
- [ ] 61 imported items have no website category (frocks, hand-bags, skirts, pants, sets). Set one, or add categories, in the admin.
- [ ] Razorpay keys go in the website admin (Settings → Payments). Never paste them in chat.
- [ ] Open the store in admin → Settings → Launch.
