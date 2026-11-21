> **Superseded (22 Nov 2026).** The sync API now lives inside the website (repo `beepbopzeep/alankritha`, branch `stitchbook-sync`, `src/lib/sync/`). This folder is kept only until you OK deleting it. Nothing uses it.

# Stitchbook cloud API

A Cloudflare Worker and D1 database shared by both Stitchbook laptops and alankritha.in. It runs on the free plan only.

## Run it locally (no Cloudflare account needed)

```sh
cd cloud
npm install
cp .dev.vars.example .dev.vars      # local admin password; git-ignored
npm run db:migrate:local
npm run dev                         # http://127.0.0.1:8787
```

## How it works

- **Stock** is the `quantity` of each SKU. Pieces held by live website reservations are subtracted when stock is read, so a lapsed 15-minute Razorpay hold frees its piece without any clean-up job. Lapsed holds are also marked `expired` on the next write, so the history shows it.
- **Every change is an event** in the `events` table, which is append-only. Laptops push their events, each with a UUID, so re-sending one is harmless. They pull everyone else's events by `seq`. Each event stores the item and sale row as they were after the change.
- **One write at a time.** Each change reads, decides (in `src/logic.js`), and writes in a single D1 batch, which is one transaction. A lock token in `meta` makes a batch roll back and retry if another request wrote first (`locked()` in `src/db.js`).
- **Sales are never rejected.** A stall sale has already happened, so it is always recorded. If there wasn't enough stock, the sale is marked `conflict` and a row is added to `conflicts` for you to sort out. If the sale took a piece a website order was holding, that order is flagged.

## Endpoints

| Who | Endpoint | What |
|---|---|---|
| Laptop | `POST /pair` | `{code, name, platform: mac\|win}` → `{device, key, lastBillNo}` |
| Laptop | `GET /device/me`, `POST /device/disconnect` | Device info / revoke its own key |
| Laptop | `POST /sync/push` | `{events: [{id, type, ts, data}]}`. Up to 100 at a time, applied in order |
| Laptop | `GET /sync/pull?since=SEQ` | Events after `SEQ` (`more: true` → keep pulling) |
| Laptop | `GET /sync/snapshot` | Everything, for a newly paired laptop |
| Laptop | `GET /sync/conflicts`, `POST /sync/conflicts/:id/resolve` | Open conflicts |
| Website | `GET /public/items` | Items shown on the site: price, `available`, `status` (`in_stock`/`reserved`/`sold`). Never the cost price |
| Website | `POST /checkout/reserve` | `{method: razorpay\|upi\|cod, items:[{sku, qty}], customer}` → order with a `WEB-n` bill no |
| Website | `GET /checkout/orders/:id` | Order status |
| Admin | `POST /admin/login` | `{password}` → token (7 days). 10 wrong tries locks the IP out for 15 minutes |
| Admin | `POST /admin/pairing-codes` | One-time code, valid 15 minutes |
| Admin | `GET /admin/devices`, `DELETE /admin/devices/:id` | List / disconnect laptops |
| Admin | `GET/POST /admin/items`, `PATCH /admin/items/:sku`, `POST /admin/items/:sku/adjust` | Products, including `website_visible`, `image_url` and `description` |
| Admin | `GET /admin/orders`, `POST /admin/orders/:id/confirm\|cancel` | UPI received / COD delivered / cancel |
| Admin | `GET /admin/conflicts`, `POST /admin/conflicts/:id/resolve`, `GET /admin/events` | Conflicts and history |

Device event types: `item_added`, `item_updated`, `price_changed`, `stock_adjusted` (`delta`, never an absolute number), `item_archived`, `sold`, `returned`, `sale_voided`.

The Razorpay order and webhook endpoints are added in step 5.
