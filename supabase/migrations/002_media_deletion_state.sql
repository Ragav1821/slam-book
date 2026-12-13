-- Phase F.1: Track per-media deletion and verification states for recoverable permanent deletion

BEGIN;

ALTER TABLE public.media_assets
  ADD COLUMN IF NOT EXISTS deletion_state TEXT NOT NULL DEFAULT 'active';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'media_assets_deletion_state_chk'
      AND conrelid = 'public.media_assets'::regclass
  ) THEN
    ALTER TABLE public.media_assets
      ADD CONSTRAINT media_assets_deletion_state_chk
      CHECK (
        deletion_state IN (
          'active',
          'pending_delete',
          'storage_deleted',
          'delete_failed',
          'restored_verified'
        )
      );
  END IF;
END $$;

ALTER TABLE public.media_assets
  ADD COLUMN IF NOT EXISTS deletion_error TEXT;

ALTER TABLE public.media_assets
  ADD COLUMN IF NOT EXISTS deletion_updated_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS media_assets_deletion_state_idx
  ON public.media_assets (visitor_id, deletion_state)
  WHERE deletion_state <> 'active';

COMMIT;
