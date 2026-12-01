-- CONNECTLY Operational Tables Schema Reconciliation Migration
-- Safe idempotent migration reconciling early 20261125000000 UUID/constraint definitions
-- with the TEXT-keyed operational schema in supabase/schema.sql and runtime adapters.

DO $$
BEGIN
  -- 1. scheduled_reminders: convert UUID PK -> TEXT if initialized from 20261125000000
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'scheduled_reminders'
      AND column_name = 'id' AND data_type = 'uuid'
  ) THEN
    ALTER TABLE public.scheduled_reminders
      ALTER COLUMN id DROP DEFAULT,
      ALTER COLUMN id TYPE TEXT USING id::text;
  END IF;

  -- 2. livekit_revocation_events: allow TEXT ids and nullable room_name / participant_identity
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'livekit_revocation_events'
      AND column_name = 'id' AND data_type = 'uuid'
  ) THEN
    ALTER TABLE public.livekit_revocation_events
      ALTER COLUMN id DROP DEFAULT,
      ALTER COLUMN id TYPE TEXT USING id::text;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'livekit_revocation_events'
      AND column_name = 'room_name' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.livekit_revocation_events ALTER COLUMN room_name DROP NOT NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'livekit_revocation_events'
      AND column_name = 'participant_identity' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.livekit_revocation_events ALTER COLUMN participant_identity DROP NOT NULL;
  END IF;

  -- 3. livekit_eviction_jobs: allow TEXT ids, nullable room_name/participant_identity, uppercase statuses
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'livekit_eviction_jobs'
      AND column_name = 'id' AND data_type = 'uuid'
  ) THEN
    ALTER TABLE public.livekit_eviction_jobs
      ALTER COLUMN id DROP DEFAULT,
      ALTER COLUMN id TYPE TEXT USING id::text;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'livekit_eviction_jobs'
      AND column_name = 'room_name' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.livekit_eviction_jobs ALTER COLUMN room_name DROP NOT NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'livekit_eviction_jobs'
      AND column_name = 'participant_identity' AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.livekit_eviction_jobs ALTER COLUMN participant_identity DROP NOT NULL;
  END IF;
  ALTER TABLE public.livekit_eviction_jobs
    DROP CONSTRAINT IF EXISTS livekit_eviction_jobs_status_check;

  -- 4. security_audit_entries: allow TEXT id and arbitrary operator user_id strings without FK failure
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'security_audit_entries'
      AND column_name = 'id' AND data_type = 'uuid'
  ) THEN
    ALTER TABLE public.security_audit_entries
      ALTER COLUMN id DROP DEFAULT,
      ALTER COLUMN id TYPE TEXT USING id::text;
  END IF;
  ALTER TABLE public.security_audit_entries
    DROP CONSTRAINT IF EXISTS security_audit_entries_user_id_fkey;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'security_audit_entries'
      AND column_name = 'user_id' AND data_type = 'uuid'
  ) THEN
    ALTER TABLE public.security_audit_entries
      ALTER COLUMN user_id TYPE TEXT USING user_id::text;
  END IF;
END $$;
