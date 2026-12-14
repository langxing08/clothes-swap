-- Clothes Swap: the commerce, contact and aggregate-event tables.
-- The pricing contract's tiers are seeded so /api/pay/plan and the Worker share one source of truth.
-- Buying itself is paused (publicSalesAllowed: false): no products, no checkout, no webhook until the owner turns sales on.

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL,
  plan TEXT NOT NULL,
  amount REAL NOT NULL,
  status TEXT NOT NULL,
  waffo_ref TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_google_sub ON orders (google_sub, created_at);

CREATE TABLE IF NOT EXISTS plans (
  tier TEXT PRIMARY KEY,
  price REAL NOT NULL,
  generations INTEGER NOT NULL,
  period TEXT NOT NULL
);
INSERT OR REPLACE INTO plans (tier, price, generations, period) VALUES
  ('free', 0, 30, 'month'),
  ('pro', 10, 80, 'month'),
  ('pro-yearly', 100, 960, 'year'),
  ('studio', 22, 200, 'month'),
  ('studio-yearly', 220, 2400, 'year'),
  ('swap-pack', 10, 40, 'one-time');

CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  ip_hash TEXT,
  created_at TEXT NOT NULL
);

-- Aggregate measurement only: name, path, small props. Never a sid, attempt id or checkout reference.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT,
  created_at TEXT NOT NULL
);
