# Test plan: try the sync with fake sales before you rely on it

Do this once after going live, before a real event. It takes about 45 minutes. You need:
- both laptops, paired (Settings → Cloud sync), with **Stitchbook open on both**;
- your phone, for the website;
- the website admin open on one of the laptops (alankritha.in/admin).

Use only the test items below, so no real stock is touched. Clean up at the end (section H).

**How to read each step.** "→" is what you should see. Allow up to 30 seconds for the other laptop to catch up, or click the sync arrow in its sidebar. If anything doesn't match, note the step number and what you saw, and tell Claude.

---

## A. Set up the test items
1. On the **Mac**, Inventory → Add item: SKU `TEST-01`, type Saree, price ₹100, quantity **1**. Add `TEST-02` the same way with quantity **2**.
   → Within a few seconds the Mac's sidebar shows **Synced**.
2. On **Windows**, search Inventory for `TEST`.
   → Both items are there, with quantities 1 and 2.
3. In the website admin → Products → Draft, open `TEST-01`, set Status to **Active**, and save. Do the same for `TEST-02`.
   → On your phone, alankritha.in/shop shows both items (no photo is fine).

## B. A normal stall sale
4. On the **Mac**, bill `TEST-02` (Cash).
   → The bill is numbered **MAC-…**, and the sidebar goes from "1 waiting" to **Synced**.
5. On **Windows**:
   → `TEST-02` shows 1 in stock, and Sales lists the MAC bill.
6. In the website admin → Products:
   → `TEST-02` shows 1 in stock.

## C. Offline sale, then back online
7. Turn **Wi-Fi off on the Mac**. Bill `TEST-02` again.
   → The bill saves normally, and the sidebar shows **Offline · 1 waiting**.
8. Wait one minute, then turn Wi-Fi back on.
   → Within about 30 seconds the sidebar shows **Synced**, and Windows shows `TEST-02` at **0**.
9. On your phone, open `TEST-02`.
   → It shows **Sold out**.

## D. The same saree sold on both laptops while offline
10. Turn **Wi-Fi off on both laptops**. Bill `TEST-01` on the Mac, then bill `TEST-01` on Windows.
    → Both bills save, and both sidebars show "Offline · 1 waiting".
11. Turn Wi-Fi back on, first on the Mac, then on Windows.
    → Both show Synced. A red **"1 sale conflict to check"** appears on the laptops and under admin → **Stall sync → Needs your attention**. It names the second bill (WIN-…). Stock stays at 0, not −1.
12. On the laptop that made the second bill, open Sales and delete that bill. Then click **Mark as sorted** on the conflict.
    → The stock is still 0. Deleting the duplicate doesn't add a piece back.

## E. A return
13. On the **Mac**, Sales → find the MAC bill for `TEST-01` → Return 1.
    → `TEST-01` goes back to 1 on both laptops, in the admin, and as "in stock" on your phone.

## F. Website buyer vs stall
14. On your **phone**, buy `TEST-01` with **Cash on Delivery** (use your own name and number).
    → The laptops show `TEST-01` with **1 held** (website order).
15. On **Windows**, bill `TEST-01` anyway.
    → The bill saves, with a warning that it was held by a website order. A conflict appears naming the website order, and the order in admin → Orders has a note saying it was sold at the stall.
16. In admin → Orders, **cancel** that website order.
    → Stock stays at **0**. The piece went to the stall, so cancelling doesn't create a phantom piece.
17. On the **Mac**, Inventory → `TEST-02` → + 1 (stock back to 1). On your phone, buy `TEST-02` with **UPI** and don't pay.
    → The laptops show it as held. In admin → Orders, click **Mark as paid**.
    → Within 30 seconds the laptops' Sales list shows a bill **WEB-…**, and the held count is gone.

## G. Razorpay hold expiry (only once Razorpay is set up, in **test mode**)
18. On your phone, start buying a test item with Razorpay, then close the payment window without paying.
    → The item is held, and is freed again within 15 minutes, or at once if you close the window. The laptops show it back in stock.

## H. Disconnect, reconnect, clean up
19. In admin → Stall sync, click **Disconnect** on Windows.
    → Within 30 seconds Windows shows **Disconnected — pair again**. Its data stays on the laptop.
20. Make a new pairing code there and connect Windows again (Settings → Cloud sync).
    → It asks to replace its data with the cloud copy, saves a backup file first, then shows Synced.
21. Clean up:
    - Delete the test bills on the laptops (Sales → delete bill).
    - Cancel any test orders in admin → Orders.
    - Archive `TEST-01` and `TEST-02` in admin → Products. They disappear from both laptops.
    - Mark any remaining test conflicts as sorted.

---

## What the automated tests already cover
These run without you, but they can't replace sections A–H on real laptops, a real phone and the live site.
- **Stitchbook:** `npm test`, 16 tests of the offline queue, batching, the disconnected key, and never overwriting unsent changes. They also run before every Windows build on GitHub.
- **Website:** `npm test`, 11 tests of the stock and conflict rules. `npm run test:sync` (in the website folder) plays sections B–H against a local copy of the store, including a last-piece race between a website checkout and a stall sale.
