# Supabase Schema, Storage & Backup Architecture

## Migrations
1. `supabase/migrations/001_initial_schema.sql`:
   - `app_settings`: Singleton configuration row (`id = 1`) holding owner display name, PIN salt/hash, `hmac_secret`, and `owner_photos_json` (JSONB array).
   - `visitors`: Visitor slam book records (`id TEXT PRIMARY KEY` preserving UUID strings, `pages_json JSONB`, `photo_asset_id UUID` FK, `locked`, `deleted_at` soft deletion). Active visitor uniqueness is enforced by partial unique index `visitors_active_name_normalized_uidx` (`WHERE deleted_at IS NULL`).
   - `media_assets`: Metadata + SHA-256 checksums for uploaded binary assets (`visitor`, `owner_cover`, `owner_album`, `opening_video`, `other`). Soft-deleting a visitor does **not** set `deleted_at` or delete `media_assets`; physical Storage deletion happens only on explicit authenticated permanent deletion.
   - `audit_logs`: Immutable action trail (never logs PINs, passwords, tokens, or secrets).
   - `backup_runs` & `restore_runs`: Execution logs, counts, sizes, and SHA-256 checksums for manual, daily automated, and pre-migration backups/restores.
2. `supabase/storage_setup.sql`:
   - Creates two **private** buckets (`public = false`): `slambook-media` and `slambook-backups`.
   - Configurable limits: `MAX_IMAGE_UPLOAD_BYTES` (default 5 MB), `MAX_VIDEO_UPLOAD_BYTES` (default 50 MB), and `MAX_BACKUP_UPLOAD_BYTES` (default 100 MB). Note that `storage_setup.sql` currently sets `slambook-backups.file_size_limit = 104857600` (100 MB); if backup archives grow beyond 100 MB (e.g., many high-res videos or photos), raise both `slambook-backups.file_size_limit` in Supabase Storage settings and `MAX_BACKUP_UPLOAD_BYTES` in environment config.
   - The existing `50` static gallery images in `public/owner-photos/` remain served directly from `public/` and are intentionally not duplicated into Storage unless owner-uploaded.

## Encrypted Backup & Restore Strategy
- **Ordinary downloadable backups** (`GET /api/owner/backup`) export visitor entries, trashed entries, media bytes + SHA-256 manifest, and non-secret owner display metadata (`ownerName`, `ownerPhotos`), while **excluding authentication secrets** (`pin_hash`, `pin_salt`, `hmac_secret`, `SUPABASE_SERVICE_ROLE_KEY`).
- **Encrypted full disaster-recovery backups**:
  - When `BACKUP_ENCRYPTION_KEY` is configured on the server/CI runner, automated/cloud recovery snapshots encrypt the archive envelope with **AES-256-GCM** using a per-archive random salt + `scrypt` key derivation (storing an authenticated `.enc` payload in private bucket `slambook-backups`).
  - Keeping `hmac_secret` and `pin_hash` exclusively inside encrypted backups (or re-derived from `OWNER_PIN` + fresh `hmac_secret` on plain restore) prevents plaintext exposure if a downloaded ZIP is shared or misplaced.

## Verification
- Offline static check: `node scripts/verify-supabase-schema.mjs --offline`
- Live PostgreSQL check (once `DATABASE_URL` and `pg` are configured in Phase C): `node scripts/verify-supabase-schema.mjs`
