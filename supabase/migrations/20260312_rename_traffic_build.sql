-- Rename early_traffic_build → traffic_build
-- Traffic build detection now runs 24/7, not just early morning hours

ALTER TABLE IF EXISTS public.early_traffic_build RENAME TO traffic_build;

-- Rename any indexes that reference the old name
ALTER INDEX IF EXISTS early_traffic_build_pkey RENAME TO traffic_build_pkey;

-- Update RLS policies (drop old, create new on renamed table)
DROP POLICY IF EXISTS "early_traffic_build_public_select" ON public.traffic_build;
DROP POLICY IF EXISTS "early_traffic_build_admin_select" ON public.traffic_build;

CREATE POLICY "traffic_build_public_select"
ON public.traffic_build
FOR SELECT
TO anon, authenticated
USING (true);
