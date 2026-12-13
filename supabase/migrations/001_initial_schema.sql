-- Phase B: Digital Slam Book Initial PostgreSQL Schema for Supabase
-- Strictly preserves visitor UUIDs as TEXT, stores pages_json as JSONB,
-- supports soft deletion via deleted_at (without deleting media),
-- and enforces strict Row Level Security (no anonymous/public access).

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Singleton owner/application settings
CREATE TABLE IF NOT EXISTS public.app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  owner_name TEXT NOT NULL CHECK (char_length(btrim(owner_name)) BETWEEN 1 AND 80),
  pin_salt TEXT NOT NULL DEFAULT '',
  pin_hash TEXT NOT NULL DEFAULT '',
  hmac_secret TEXT NOT NULL CHECK (char_length(hmac_secret) >= 32),
  owner_photos_json JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(owner_photos_json) = 'array'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Visitor slam book entries (UUID strings preserved as TEXT)
CREATE TABLE IF NOT EXISTS public.visitors (
  id TEXT PRIMARY KEY CHECK (char_length(btrim(id)) > 0),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  name_normalized TEXT NOT NULL CHECK (char_length(btrim(name_normalized)) BETWEEN 1 AND 80),
  nickname TEXT CHECK (nickname IS NULL OR char_length(nickname) <= 80),
  pages_json JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(pages_json) = 'array'),
  photo_asset_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ
);

-- Partial unique index: active visitor names must be unique while trashed rows do not collide
CREATE UNIQUE INDEX IF NOT EXISTS visitors_active_name_normalized_uidx
  ON public.visitors (name_normalized)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS visitors_active_created_idx
  ON public.visitors (created_at ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS visitors_trash_deleted_idx
  ON public.visitors (deleted_at DESC)
  WHERE deleted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS visitors_locked_active_idx
  ON public.visitors (locked, created_at ASC)
  WHERE deleted_at IS NULL;

-- 3. Uploaded media metadata (actual binary bytes live in private Supabase Storage)
CREATE TABLE IF NOT EXISTS public.media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_scope TEXT NOT NULL
    CHECK (owner_scope IN ('visitor', 'owner_cover', 'owner_album', 'opening_video', 'other')),
  visitor_id TEXT REFERENCES public.visitors(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  storage_bucket TEXT NOT NULL CHECK (char_length(btrim(storage_bucket)) > 0),
  storage_path TEXT NOT NULL CHECK (char_length(btrim(storage_path)) > 0),
  mime_type TEXT NOT NULL CHECK (char_length(btrim(mime_type)) > 0),
  byte_size BIGINT NOT NULL CHECK (byte_size >= 0),
  sha256 TEXT NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  caption TEXT CHECK (caption IS NULL OR char_length(caption) <= 120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT media_assets_visitor_scope_chk CHECK (
    (owner_scope = 'visitor' AND visitor_id IS NOT NULL)
    OR owner_scope <> 'visitor'
  )
);

-- Link visitors.photo_asset_id -> media_assets.id (idempotent for repeatable runs)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'visitors_photo_asset_fk'
      AND conrelid = 'public.visitors'::regclass
  ) THEN
    ALTER TABLE public.visitors
      ADD CONSTRAINT visitors_photo_asset_fk
      FOREIGN KEY (photo_asset_id)
      REFERENCES public.media_assets(id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS visitors_photo_asset_idx
  ON public.visitors (photo_asset_id)
  WHERE photo_asset_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS media_assets_bucket_path_uidx
  ON public.media_assets (storage_bucket, storage_path);

CREATE INDEX IF NOT EXISTS media_assets_visitor_idx
  ON public.media_assets (visitor_id, created_at DESC)
  WHERE visitor_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS media_assets_scope_order_idx
  ON public.media_assets (owner_scope, sort_order ASC, created_at ASC)
  WHERE deleted_at IS NULL;

-- 4. Audit logs (never store raw PINs, tokens, or cryptographic secrets in details)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type TEXT NOT NULL CHECK (actor_type IN ('owner', 'visitor', 'system', 'migration')),
  actor_id TEXT,
  action TEXT NOT NULL CHECK (char_length(btrim(action)) BETWEEN 1 AND 80),
  target_type TEXT CHECK (target_type IS NULL OR char_length(target_type) <= 60),
  target_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(details) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS audit_logs_created_idx
  ON public.audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_action_created_idx
  ON public.audit_logs (action, created_at DESC);

CREATE INDEX IF NOT EXISTS audit_logs_target_idx
  ON public.audit_logs (target_type, target_id, created_at DESC)
  WHERE target_id IS NOT NULL;

-- 5. Backup execution tracking
CREATE TABLE IF NOT EXISTS public.backup_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  backup_type TEXT NOT NULL
    CHECK (backup_type IN ('manual_zip', 'manual_cloud', 'daily_automated', 'pre_migration')),
  trigger_source TEXT NOT NULL
    CHECK (trigger_source IN ('manual_owner', 'github_actions', 'pre_migration', 'system')),
  status TEXT NOT NULL CHECK (status IN ('started', 'completed', 'failed')),
  storage_bucket TEXT,
  storage_path TEXT,
  visitors_active_count INTEGER NOT NULL DEFAULT 0 CHECK (visitors_active_count >= 0),
  visitors_trashed_count INTEGER NOT NULL DEFAULT 0 CHECK (visitors_trashed_count >= 0),
  media_count INTEGER NOT NULL DEFAULT 0 CHECK (media_count >= 0),
  archive_byte_size BIGINT CHECK (archive_byte_size IS NULL OR archive_byte_size >= 0),
  archive_sha256 TEXT CHECK (archive_sha256 IS NULL OR archive_sha256 ~ '^[a-f0-9]{64}$'),
  error_details TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS backup_runs_started_idx
  ON public.backup_runs (started_at DESC);

CREATE INDEX IF NOT EXISTS backup_runs_status_idx
  ON public.backup_runs (status, started_at DESC);

-- 6. Restore execution tracking
CREATE TABLE IF NOT EXISTS public.restore_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restore_source TEXT NOT NULL
    CHECK (restore_source IN ('uploaded_zip', 'cloud_backup', 'sqlite_migration')),
  source_filename TEXT,
  archive_sha256 TEXT CHECK (archive_sha256 IS NULL OR archive_sha256 ~ '^[a-f0-9]{64}$'),
  status TEXT NOT NULL CHECK (status IN ('started', 'completed', 'failed')),
  records_restored INTEGER NOT NULL DEFAULT 0 CHECK (records_restored >= 0),
  records_skipped INTEGER NOT NULL DEFAULT 0 CHECK (records_skipped >= 0),
  media_restored INTEGER NOT NULL DEFAULT 0 CHECK (media_restored >= 0),
  settings_updated BOOLEAN NOT NULL DEFAULT FALSE,
  report JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(report) = 'object'),
  error_details TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS restore_runs_started_idx
  ON public.restore_runs (started_at DESC);

CREATE INDEX IF NOT EXISTS restore_runs_status_idx
  ON public.restore_runs (status, started_at DESC);

-- Automatic updated_at maintenance
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_app_settings_updated_at ON public.app_settings;
CREATE TRIGGER trg_app_settings_updated_at
  BEFORE UPDATE ON public.app_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_visitors_updated_at ON public.visitors;
CREATE TRIGGER trg_visitors_updated_at
  BEFORE UPDATE ON public.visitors
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Strict Row Level Security (RLS) on all six tables
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visitors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backup_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restore_runs ENABLE ROW LEVEL SECURITY;

-- Revoke all direct table privileges from Supabase public/API client roles
REVOKE ALL ON TABLE
  public.app_settings,
  public.visitors,
  public.media_assets,
  public.audit_logs,
  public.backup_runs,
  public.restore_runs
FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE
      public.app_settings,
      public.visitors,
      public.media_assets,
      public.audit_logs,
      public.backup_runs,
      public.restore_runs
    FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE
      public.app_settings,
      public.visitors,
      public.media_assets,
      public.audit_logs,
      public.backup_runs,
      public.restore_runs
    FROM authenticated;
  END IF;
END $$;

-- Explicit restrictive deny policies for anon and authenticated roles (defense-in-depth)
DROP POLICY IF EXISTS deny_client_roles_app_settings ON public.app_settings;
DROP POLICY IF EXISTS deny_client_roles_visitors ON public.visitors;
DROP POLICY IF EXISTS deny_client_roles_media_assets ON public.media_assets;
DROP POLICY IF EXISTS deny_client_roles_audit_logs ON public.audit_logs;
DROP POLICY IF EXISTS deny_client_roles_backup_runs ON public.backup_runs;
DROP POLICY IF EXISTS deny_client_roles_restore_runs ON public.restore_runs;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE POLICY deny_client_roles_app_settings ON public.app_settings
      AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
    CREATE POLICY deny_client_roles_visitors ON public.visitors
      AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
    CREATE POLICY deny_client_roles_media_assets ON public.media_assets
      AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
    CREATE POLICY deny_client_roles_audit_logs ON public.audit_logs
      AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
    CREATE POLICY deny_client_roles_backup_runs ON public.backup_runs
      AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
    CREATE POLICY deny_client_roles_restore_runs ON public.restore_runs
      AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
  END IF;
END $$;

COMMIT;
