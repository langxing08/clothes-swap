-- Clothes Swap: record which uploaded files were kept for quality testing.
-- The switch beside the upload control (on by default, /privacy/) stores the
-- visitor's uploads in R2 MEDIA for at most 7 days; cleanup verifies deletion.
-- Applied with: npx wrangler d1 migrations apply DB --env preview --remote (and --env production).

ALTER TABLE generations ADD COLUMN upload_keys TEXT;
