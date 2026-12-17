-- 0007: the paid cloud lane's tables (backend contract). usage_counts holds
-- the contract shape (user_id, period, used, pack_remaining); swap_jobs holds
-- one row per cloud swap — no R2: the inputs go to Replicate as data URIs and
-- the result lives at the provider's own URL until the job expires (7 days).
CREATE TABLE IF NOT EXISTS usage_counts (
  user_id TEXT NOT NULL,
  period TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  pack_remaining INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, period)
);
CREATE TABLE IF NOT EXISTS swap_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing',
  replicate_prediction_id TEXT,
  result_url TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_swap_jobs_user ON swap_jobs (user_id);
CREATE INDEX IF NOT EXISTS idx_swap_jobs_expiry ON swap_jobs (expires_at);
CREATE INDEX IF NOT EXISTS idx_usage_counts_user_period ON usage_counts (user_id, period);
