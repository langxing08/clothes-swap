-- Clothes Swap: image fingerprint dedupe cache (owner cost hardening, 2026-12).
-- The same person + garment + prompt + quality submitted again returns the
-- stored result with no second provider call; rows die with the 7-day R2
-- retention. Applied with: npx wrangler d1 migrations apply DB --env preview
-- --remote (and --env production).

CREATE TABLE IF NOT EXISTS fingerprint_cache (
  fp TEXT PRIMARY KEY,
  result_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fingerprint_cache_created ON fingerprint_cache (created_at);
