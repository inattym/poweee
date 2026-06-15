-- Allow read access to system_settings for anon/authenticated roles.
--
-- The original policy granted ALL (read + write) only to service_role. In any
-- deployment where the server falls back to the anon key (SUPABASE_SERVICE_ROLE_KEY
-- not set), the kill-switch read was RLS-blocked and the pause check failed open,
-- letting paid Google calls continue. Reads of feature flags are not sensitive,
-- so allow them publicly while keeping writes service-role only.

-- Public read of feature flags.
CREATE POLICY "read_settings_all_roles" ON public.system_settings
  FOR SELECT
  USING (true);

-- Restrict the existing broad policy to writes only (drop + recreate).
DROP POLICY IF EXISTS "service_role_all" ON public.system_settings;

CREATE POLICY "service_role_write" ON public.system_settings
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');
