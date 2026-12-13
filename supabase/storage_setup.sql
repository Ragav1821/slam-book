-- Phase B: Supabase Storage Private Buckets Setup
-- Creates private buckets `slambook-media` and `slambook-backups` (public = false).
-- Note: Direct client roles (anon/authenticated) receive zero public access.
-- All server access uses SUPABASE_SERVICE_ROLE_KEY strictly on the Node backend.

BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'slambook-media',
  'slambook-media',
  false,
  52428800,
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/webm',
    'video/quicktime',
    'video/mp4'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'slambook-backups',
  'slambook-backups',
  false,
  104857600,
  ARRAY[
    'application/zip',
    'application/x-zip-compressed',
    'application/octet-stream',
    'application/json'
  ]
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Restrict direct client role access to private buckets if this role owns storage.objects.
-- On Supabase hosted instances where storage.objects is owned by supabase_storage_admin,
-- RLS on storage.objects is already enabled by default (default-deny when no permissive policies exist).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    BEGIN
      DROP POLICY IF EXISTS deny_client_roles_slambook_buckets ON storage.objects;
      CREATE POLICY deny_client_roles_slambook_buckets ON storage.objects
        AS RESTRICTIVE
        FOR ALL
        TO anon, authenticated
        USING (bucket_id NOT IN ('slambook-media', 'slambook-backups'))
        WITH CHECK (bucket_id NOT IN ('slambook-media', 'slambook-backups'));
    EXCEPTION
      WHEN insufficient_privilege THEN
        RAISE NOTICE 'Skipping storage.objects policy creation (insufficient_privilege); default-deny RLS remains enforced for private buckets.';
    END;
  END IF;
END $$;

COMMIT;
