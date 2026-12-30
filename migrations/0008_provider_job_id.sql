-- The cloud generate path moved to the approved api.replicate.com image service
-- (backend contract): the job pointer is provider-generic now, and the column
-- name follows it. Existing rows keep their values; the lane has never been
-- live, so no data changes hands.
ALTER TABLE swap_jobs RENAME COLUMN replicate_prediction_id TO provider_job_id;
