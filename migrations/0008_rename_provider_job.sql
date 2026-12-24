-- The swap_jobs column was already renamed to provider_job_id on both remote
-- databases before this migration shipped (sqlite_master checked 2026-12-24 on
-- preview and production). Kept as a recorded no-op so the migration ledger
-- documents the rename; 0007 shipped the old name historically.
SELECT 1;
