-- Fix: origin_bucket was globally unique, preventing multiple users from
-- saving the same origin location.  Change to per-user uniqueness.

ALTER TABLE public.saved_origins
  DROP CONSTRAINT IF EXISTS saved_origins_origin_bucket_key;

DROP INDEX IF EXISTS saved_origins_origin_bucket_key;

-- Each user may have at most one row per origin_bucket
CREATE UNIQUE INDEX IF NOT EXISTS saved_origins_user_bucket_idx
  ON public.saved_origins (user_id, origin_bucket);
