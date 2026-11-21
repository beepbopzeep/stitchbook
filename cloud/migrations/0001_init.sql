-- Stitchbook cloud database (Cloudflare D1 / SQLite).
-- Times are ISO-8601 UTC strings. Money is in rupees (REAL, 2 decimals).

-- One row per SKU. `quantity` is pieces physically in stock. Pieces held by
-- active reservations are subtracted at read time (see `available` in db.js),
-- so an expired reservation frees its piece without any clean-up job.
CREATE TABLE items (
  sku             TEXT PRIMARY KEY,
  name            TEXT NOT NULL DEFAULT '',
  category        TEXT NOT NULL DEFAULT '',
  type            TEXT NOT NULL DEFAULT '',
  cloth           TEXT NOT NULL DEFAULT '',
  color           TEXT NOT NULL DEFAULT '',
  border          TEXT NOT NULL DEFAULT '',
  print           TEXT NOT NULL DEFAULT '',
  size            TEXT NOT NULL DEFAULT '',
  lot             TEXT NOT NULL DEFAULT '',
  cost_price      REAL NOT NULL DEFAULT 0,
  selling_price   REAL NOT NULL DEFAULT 0,
  quantity        INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  website_visible INTEGER NOT NULL DEFAULT 0,
  description     TEXT NOT NULL DEFAULT '',
  image_url       TEXT NOT NULL DEFAULT '',
  archived        INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

-- One row per sale line (one SKU on one bill), from the stall or the website.
-- `stock_applied` is how many pieces this line actually took out of stock:
-- less than `qty` when the line was a conflict (sold more than was there).
CREATE TABLE sales (
  id             TEXT PRIMARY KEY,
  sale_id        TEXT NOT NULL,
  bill_no        TEXT,
  source         TEXT NOT NULL CHECK (source IN ('stall', 'web', 'import')),
  device_id      TEXT,
  order_id       TEXT,
  ts             TEXT NOT NULL,
  event          TEXT NOT NULL DEFAULT '',
  sku            TEXT NOT NULL,
  name           TEXT NOT NULL DEFAULT '',
  qty            INTEGER NOT NULL CHECK (qty > 0),
  stock_applied  INTEGER NOT NULL DEFAULT 0,
  returned_qty   INTEGER NOT NULL DEFAULT 0,
  unit_price     REAL NOT NULL DEFAULT 0,
  cost_price     REAL NOT NULL DEFAULT 0,
  discount       REAL NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT '',
  customer_name  TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  note           TEXT NOT NULL DEFAULT '',
  details        TEXT NOT NULL DEFAULT '{}', -- item attributes at time of sale (JSON)
  status         TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'conflict', 'voided'))
);
CREATE INDEX sales_sale_id ON sales (sale_id);
CREATE INDEX sales_sku ON sales (sku);

CREATE TABLE returns (
  id           TEXT PRIMARY KEY,
  sale_line_id TEXT NOT NULL REFERENCES sales (id),
  qty          INTEGER NOT NULL CHECK (qty > 0),
  ts           TEXT NOT NULL,
  device_id    TEXT
);
CREATE INDEX returns_line ON returns (sale_line_id);

-- Website orders. Razorpay orders expire after 15 minutes unless paid;
-- UPI-manual and COD orders hold their pieces until confirmed or cancelled.
CREATE TABLE orders (
  id               TEXT PRIMARY KEY,
  bill_no          TEXT NOT NULL UNIQUE,
  method           TEXT NOT NULL CHECK (method IN ('razorpay', 'upi', 'cod')),
  status           TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'cancelled', 'expired', 'conflict')),
  amount           REAL NOT NULL,
  customer         TEXT NOT NULL DEFAULT '{}', -- JSON: name, phone, email, address
  razorpay_order_id   TEXT,
  razorpay_payment_id TEXT,
  created_at       TEXT NOT NULL,
  expires_at       TEXT,
  updated_at       TEXT NOT NULL
);

CREATE TABLE reservations (
  id         TEXT PRIMARY KEY,
  order_id   TEXT NOT NULL REFERENCES orders (id),
  sku        TEXT NOT NULL,
  qty        INTEGER NOT NULL CHECK (qty > 0),
  unit_price REAL NOT NULL,
  -- NULL = held until confirmed/cancelled (UPI, COD).
  expires_at TEXT,
  status     TEXT NOT NULL CHECK (status IN ('active', 'converted', 'released', 'expired', 'conflict')),
  created_at TEXT NOT NULL
);
CREATE INDEX reservations_active ON reservations (sku, status);

-- Append-only history. Every change to stock, prices or sales is one row.
-- `id` is the client's UUID, so pushing the same event twice is harmless.
-- `item` / `sale` hold the row as it looked *after* the change, so devices
-- can apply pulled events without re-running the server's logic.
CREATE TABLE events (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  id         TEXT NOT NULL UNIQUE,
  type       TEXT NOT NULL,
  sku        TEXT,
  device_id  TEXT,
  payload    TEXT NOT NULL DEFAULT '{}',
  result     TEXT NOT NULL DEFAULT '{}',
  client_ts  TEXT,
  server_ts  TEXT NOT NULL
);
CREATE INDEX events_sku ON events (sku);

-- Things that need a human decision: double sales, stall-vs-website clashes,
-- late payments for released items, SKU collisions.
CREATE TABLE conflicts (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  sku         TEXT,
  event_id    TEXT,
  sale_line_id TEXT,
  order_id    TEXT,
  message     TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  resolved_at TEXT,
  resolution  TEXT
);

CREATE TABLE devices (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  platform    TEXT NOT NULL CHECK (platform IN ('mac', 'win', 'other')),
  bill_prefix TEXT NOT NULL,
  key_hash    TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL,
  last_seen   TEXT,
  revoked_at  TEXT
);

CREATE TABLE pairing_codes (
  code_hash  TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL,
  used_at    TEXT,
  device_id  TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Rate limiting (failed admin logins, checkouts per IP). Old rows are
-- deleted as new ones are added.
CREATE TABLE rate_hits (
  bucket TEXT NOT NULL,
  at     TEXT NOT NULL
);
CREATE INDEX rate_hits_bucket ON rate_hits (bucket, at);

-- Small key/value table: the write lock token and the website bill counter.
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO meta (key, value) VALUES ('lock', 'init'), ('web_bill_no', '0');

-- Used only to abort a batch when another request changed data first
-- (see commit() in db.js): inserting NULL here fails and rolls back.
CREATE TABLE lock_guard (
  token TEXT NOT NULL
);
