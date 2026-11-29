-- CONNECTLY Security Hardening Migration
-- 1. Lock down SECURITY DEFINER helper RPC against anon/authenticated PostgREST invocation
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'rls_auto_enable'
  ) THEN
    REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM anon;
    REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM authenticated;
    GRANT EXECUTE ON FUNCTION public.rls_auto_enable() TO postgres, service_role;
  END IF;
END $$;

-- 2. Enforce RLS and explicit backend-only service_role policies across all application tables
--    (Blocks all direct anon/authenticated PostgREST access while allowing trusted server service_role.)
DO $$
DECLARE
  tbl TEXT;
  app_tables TEXT[] := ARRAY[
    'users',
    'user_preferences',
    'auth_sessions',
    'meetings',
    'meeting_participants',
    'chat_messages',
    'shared_files',
    'whiteboards',
    'whiteboard_operations',
    'notifications',
    'scheduled_reminders',
    'meeting_realtime_events',
    'livekit_revocation_events',
    'livekit_revocation_state',
    'livekit_eviction_jobs',
    'security_audit_entries'
  ];
BEGIN
  FOREACH tbl IN ARRAY app_tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS service_role_full_access ON public.%I', tbl);
      EXECUTE format(
        'CREATE POLICY service_role_full_access ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
        tbl
      );
    END IF;
  END LOOP;
END $$;

-- 3. Ensure storage bucket remains strictly private with 25 MB upload size cap
UPDATE storage.buckets
SET public = false,
    file_size_limit = 26214400
WHERE id = 'connectly-files';
