-- Clothes Swap: the account and usage tables the swap tool needs.
-- Applied with: npx wrangler d1 migrations apply DB --env preview --remote (and --env production).

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_google_sub ON sessions (google_sub);

-- One row per visitor, kind and period: daily (anonymous), monthly (signed in), pack (one-time).
CREATE TABLE IF NOT EXISTS usage_counters (
  subject TEXT NOT NULL,
  kind TEXT NOT NULL,
  period_start TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (subject, kind, period_start)
);

-- One row per swap: who asked, where the PNG lives in R2 MEDIA, when it dies (7 days).
CREATE TABLE IF NOT EXISTS generations (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  status TEXT NOT NULL,
  r2_key TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_generations_subject ON generations (subject, created_at);
CREATE INDEX IF NOT EXISTS idx_generations_expiry ON generations (expires_at);
