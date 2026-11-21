# Things I need you to do

## Done
- [x] Mac data exported (21 Nov 2026). Backups are in `~/Documents/Stitchbook Backups/`.
- [x] Website deployed with stall sync (22 Nov 2026). Shoppers still see "Coming soon".
- [x] Mac data imported into the store (22 Nov 2026). 392 items, all hidden drafts; every SKU was checked against the export.
- [x] Stitchbook 1.1.0 installed on this Mac and paired as "My Mac" (bills MAC-…). The old 1.0.0 app is in the Trash; empty it once 1.1.0 works.
- [x] Windows installer built (GitHub Actions; tests run first). Installers are in `~/Documents/Stitchbook Installers/`.

## Next
- [ ] **Windows laptop.** The installer is ready: `~/Documents/Stitchbook Installers/Stitchbook-Setup-1.1.0-x64.exe`.
  1. Copy it to the Windows laptop (Google Drive, WhatsApp to yourself, or a USB stick).
  2. On Windows, close the old Stitchbook. Optionally keep an archive of its old data: press `Win + R`, type `%APPDATA%`, right-click **Stitchbook** → Send to → Compressed (zipped) folder.
  3. Double-click the setup file. Windows may show **"Windows protected your PC"**, because the app isn't signed by a paid certificate. Click **More info → Run anyway**.
  4. Follow the installer (Next → Install). It adds a desktop and Start-menu shortcut, and installs over the old version.
  5. Open Stitchbook → **Settings & backup → Cloud sync**. Use a new code from admin → Stall sync, name the laptop "Windows laptop", and click **Connect → Back up & connect**. Its old data is replaced by the cloud copy, and its bills will be numbered **WIN-…**.
  6. The sidebar should show **Synced** with 392 items.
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
