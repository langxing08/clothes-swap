-- Clothes Swap: the new pricing contract (Free runs on-device at $0 with no
-- cloud uses; Pro $5/month with 13 cloud uses; Pro yearly $50/year with 13
-- cloud uses a month; 3 Swap Pack $2.99 once with 3 uses that never expire)
-- plus the entitlements table the payment webhook writes one row into per
-- purchase, and backend/entitlement.mjs is the only reader of.
-- Applied with: npx wrangler d1 migrations apply DB --env preview --remote (and --env production).

CREATE TABLE IF NOT EXISTS entitlements (
  subject TEXT NOT NULL,
  tier TEXT NOT NULL,
  order_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (subject, order_id)
);
CREATE INDEX IF NOT EXISTS idx_entitlements_subject ON entitlements (subject, tier);

-- Re-seed the shared plan facts (the old rows carried prices the contract no
-- longer has: Pro $10, Studio $22, Swap Pack $10/40).
DELETE FROM plans;
INSERT INTO plans (tier, price, generations, period) VALUES
  ('free', 0, 0, 'on-device'),
  ('pack', 2.99, 3, 'one-time'),
  ('pro', 5, 13, 'month'),
  ('pro-annual', 50, 156, 'year');
