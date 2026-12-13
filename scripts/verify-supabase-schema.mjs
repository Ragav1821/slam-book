import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_PATH = path.resolve('supabase/migrations/001_initial_schema.sql');
const MIGRATION_002_PATH = path.resolve('supabase/migrations/002_media_deletion_state.sql');
const STORAGE_PATH = path.resolve('supabase/storage_setup.sql');
const ENV_EXAMPLE_PATH = path.resolve('.env.example');

const EXPECTED_TABLES = [
  'app_settings',
  'visitors',
  'media_assets',
  'audit_logs',
  'backup_runs',
  'restore_runs',
];

const EXPECTED_INDEXES = [
  'visitors_active_name_normalized_uidx',
  'visitors_active_created_idx',
  'visitors_trash_deleted_idx',
  'visitors_locked_active_idx',
  'visitors_photo_asset_idx',
  'media_assets_bucket_path_uidx',
  'media_assets_visitor_idx',
  'media_assets_scope_order_idx',
  'audit_logs_created_idx',
  'audit_logs_action_created_idx',
  'audit_logs_target_idx',
  'backup_runs_started_idx',
  'backup_runs_status_idx',
  'restore_runs_started_idx',
  'restore_runs_status_idx',
];

const EXPECTED_BUCKETS = ['slambook-media', 'slambook-backups'];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function validateSqlStatic() {
  assert(fs.existsSync(MIGRATION_PATH), `Missing ${MIGRATION_PATH}`);
  assert(fs.existsSync(MIGRATION_002_PATH), `Missing ${MIGRATION_002_PATH}`);
  assert(fs.existsSync(STORAGE_PATH), `Missing ${STORAGE_PATH}`);
  assert(fs.existsSync(ENV_EXAMPLE_PATH), `Missing ${ENV_EXAMPLE_PATH}`);

  const schemaSql = fs.readFileSync(MIGRATION_PATH, 'utf8');
  const schema002Sql = fs.readFileSync(MIGRATION_002_PATH, 'utf8');
  const storageSql = fs.readFileSync(STORAGE_PATH, 'utf8');
  const envExample = fs.readFileSync(ENV_EXAMPLE_PATH, 'utf8');

  // Check balanced BEGIN / COMMIT & parentheses
  assert(/\bBEGIN\s*;/.test(schemaSql) && /\bCOMMIT\s*;/.test(schemaSql), '001_initial_schema.sql must wrap DDL in BEGIN/COMMIT.');
  assert(/\bBEGIN\s*;/.test(schema002Sql) && /\bCOMMIT\s*;/.test(schema002Sql), '002_media_deletion_state.sql must wrap DDL in BEGIN/COMMIT.');
  assert(/\bBEGIN\s*;/.test(storageSql) && /\bCOMMIT\s*;/.test(storageSql), 'storage_setup.sql must wrap statements in BEGIN/COMMIT.');
  for (const stateVal of ['active', 'pending_delete', 'storage_deleted', 'delete_failed', 'restored_verified']) {
    assert(schema002Sql.includes(`'${stateVal}'`), `002_media_deletion_state.sql missing deletion_state '${stateVal}'`);
  }

  for (const tbl of EXPECTED_TABLES) {
    assert(
      new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}\\b`).test(schemaSql),
      `Missing table definition public.${tbl}`
    );
    assert(
      new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY\\s*;`).test(schemaSql),
      `Missing RLS enablement for public.${tbl}`
    );
    assert(
      new RegExp(`CREATE POLICY deny_client_roles_${tbl} ON public\\.${tbl}\\b`).test(schemaSql),
      `Missing restrictive deny policy for public.${tbl}`
    );
  }

  // Check key structural requirements
  assert(/id TEXT PRIMARY KEY/.test(schemaSql), 'visitors.id must be TEXT PRIMARY KEY.');
  assert(/pages_json JSONB NOT NULL/.test(schemaSql), 'visitors.pages_json must be JSONB.');
  assert(/deleted_at TIMESTAMPTZ/.test(schemaSql), 'Soft deletion column deleted_at missing.');
  assert(
    /CREATE UNIQUE INDEX IF NOT EXISTS visitors_active_name_normalized_uidx[\s\S]*?WHERE deleted_at IS NULL/m.test(
      schemaSql
    ),
    'Partial unique index visitors_active_name_normalized_uidx must filter WHERE deleted_at IS NULL.'
  );
  assert(/ADD CONSTRAINT visitors_photo_asset_fk[\s\S]*?FOREIGN KEY \(photo_asset_id\)[\s\S]*?ON DELETE SET NULL/m.test(schemaSql), 'Missing FK visitors_photo_asset_fk.');
  assert(/visitor_id TEXT REFERENCES public\.visitors\(id\) ON DELETE CASCADE/.test(schemaSql), 'Missing FK media_assets.visitor_id -> visitors.id.');

  for (const idx of EXPECTED_INDEXES) {
    assert(new RegExp(`\\b${idx}\\b`).test(schemaSql), `Missing index ${idx}`);
  }

  for (const bucket of EXPECTED_BUCKETS) {
    assert(storageSql.includes(`'${bucket}'`), `Missing bucket '${bucket}' in storage_setup.sql`);
  }
  assert(/public\s*=\s*false/i.test(storageSql), 'Storage buckets must be configured with public = false.');

  for (const key of [
    'OWNER_PIN=',
    'DATABASE_URL=',
    'SUPABASE_URL=',
    'SUPABASE_SERVICE_ROLE_KEY=',
    'SUPABASE_MEDIA_BUCKET=',
    'SUPABASE_BACKUP_BUCKET=',
  ]) {
    assert(envExample.includes(key), `.env.example missing ${key}`);
  }

  console.log('OFFLINE_SCHEMA_CHECK_PASSED', {
    tables: EXPECTED_TABLES.length,
    indexes: EXPECTED_INDEXES.length,
    buckets: EXPECTED_BUCKETS.length,
  });
}

async function validateLivePostgres() {
  const dbUrl = String(process.env.DATABASE_URL || '').trim();
  if (!dbUrl) {
    console.log('SKIPPED_LIVE_PG_CHECK: DATABASE_URL is not set.');
    return;
  }

  let pg;
  try {
    pg = await import('pg');
  } catch {
    console.log('SKIPPED_LIVE_PG_CHECK: "pg" package is not installed yet (planned for Phase C).');
    return;
  }

  const Client = pg.default?.Client || pg.Client;
  const client = new Client({
    connectionString: dbUrl,
    ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
  });

  await client.connect();
  try {
    const tablesRes = await client.query(
      `SELECT c.relname AS name, c.relrowsecurity AS rls_enabled
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY($1::text[])`,
      [EXPECTED_TABLES]
    );
    assert(
      tablesRes.rows.length === EXPECTED_TABLES.length,
      `Expected ${EXPECTED_TABLES.length} tables, found ${tablesRes.rows.map((r) => r.name).join(', ')}`
    );
    for (const row of tablesRes.rows) {
      assert(row.rls_enabled === true, `RLS is NOT enabled on public.${row.name}`);
    }

    const colCheck = await client.query(
      `SELECT table_name, column_name, data_type
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'visitors'
         AND column_name IN ('id', 'pages_json', 'deleted_at', 'photo_asset_id')`
    );
    const colMap = Object.fromEntries(colCheck.rows.map((r) => [r.column_name, r.data_type]));
    assert(colMap.id === 'text', `visitors.id expected text, got ${colMap.id}`);
    assert(colMap.pages_json === 'jsonb', `visitors.pages_json expected jsonb, got ${colMap.pages_json}`);
    assert(Boolean(colMap.deleted_at), 'visitors.deleted_at missing');

    const idxRes = await client.query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1::text[])`,
      [EXPECTED_INDEXES]
    );
    assert(
      idxRes.rows.length === EXPECTED_INDEXES.length,
      `Missing expected indexes: found ${idxRes.rows.length}/${EXPECTED_INDEXES.length}`
    );
    const activeNameIdx = idxRes.rows.find((r) => r.indexname === 'visitors_active_name_normalized_uidx');
    assert(/WHERE \(deleted_at IS NULL\)/i.test(activeNameIdx?.indexdef || ''), 'Partial unique index predicate mismatch');

    const fkRes = await client.query(
      `SELECT conname FROM pg_constraint WHERE contype = 'f' AND conname IN ('visitors_photo_asset_fk', 'media_assets_visitor_id_fkey')`
    );
    assert(fkRes.rows.length === 2, `Expected 2 visitor/media foreign keys, found ${fkRes.rows.length}`);

    const privRes = await client.query(
      `SELECT table_name, grantee, privilege_type
       FROM information_schema.role_table_grants
       WHERE table_schema = 'public' AND table_name = ANY($1::text[]) AND grantee IN ('anon', 'authenticated')`,
      [EXPECTED_TABLES]
    );
    assert(privRes.rows.length === 0, `Unexpected grants to anon/authenticated: ${JSON.stringify(privRes.rows)}`);

    const policyRes = await client.query(
      `SELECT tablename, policyname, permissive
       FROM pg_policies
       WHERE schemaname = 'public' AND tablename = ANY($1::text[])`,
      [EXPECTED_TABLES]
    );
    assert(policyRes.rows.length >= EXPECTED_TABLES.length, 'Missing RLS policies on public tables.');

    const bucketRes = await client.query(
      `SELECT id, public FROM storage.buckets WHERE id = ANY($1::text[])`,
      [EXPECTED_BUCKETS]
    );
    assert(bucketRes.rows.length === EXPECTED_BUCKETS.length, 'Missing private storage buckets in storage.buckets.');
    for (const b of bucketRes.rows) {
      assert(b.public === false, `Bucket ${b.id} must have public = false.`);
    }

    console.log('LIVE_PG_SCHEMA_VERIFIED', {
      tables: tablesRes.rows.length,
      indexes: idxRes.rows.length,
      foreignKeys: fkRes.rows.length,
      policies: policyRes.rows.length,
      buckets: bucketRes.rows.map((b) => ({ id: b.id, public: b.public })),
    });
  } finally {
    await client.end();
  }
}

async function main() {
  const mode = process.argv.includes('--offline') ? 'offline' : 'auto';
  validateSqlStatic();
  if (mode !== 'offline') {
    await validateLivePostgres();
  }
}

main().catch((err) => {
  console.error('SCHEMA_VERIFICATION_FAILED:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
