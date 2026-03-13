-- Ensure the unique constraint exists for curate-routes upsert:
--   on_conflict=origin_bucket,run_date
-- Using CREATE UNIQUE INDEX IF NOT EXISTS for idempotency.

CREATE UNIQUE INDEX IF NOT EXISTS curation_runs_origin_bucket_run_date_idx
  ON public.curation_runs (origin_bucket, run_date);
