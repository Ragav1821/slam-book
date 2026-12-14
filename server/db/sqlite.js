import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DatabaseConnectionError, normalizeDbError } from './errors.js';

function bindValue(val) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object' && !Buffer.isBuffer(val) && !(val instanceof Uint8Array)) {
    return JSON.stringify(val);
  }
  return val;
}

function translatePgQueryToSqlite(sql, params) {
  const expandedParams = [];
  let out = '';
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
      continue;
    }

    if (!inSingleQuote && ch === '$') {
      const match = /^\$([1-9][0-9]*)/.exec(sql.slice(i));
      if (match) {
        const paramIdx = Number(match[1]) - 1;
        expandedParams.push(bindValue(params[paramIdx]));
        out += '?';
        i += match[0].length - 1;
        continue;
      }
    }

    out += ch;
  }

  return {
    sql: out.replace(/::(?:jsonb|timestamptz|text|uuid|boolean|integer|bigint)\b/gi, ''),
    params: expandedParams,
  };
}

function runNonDestructiveSqliteMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      owner_name TEXT NOT NULL,
      pin_salt TEXT NOT NULL DEFAULT '',
      pin_hash TEXT NOT NULL DEFAULT '',
      hmac_secret TEXT NOT NULL,
      owner_photos_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      owner_scope TEXT NOT NULL CHECK (owner_scope IN ('visitor', 'owner_cover', 'owner_album', 'opening_video', 'other')),
      visitor_id TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      storage_bucket TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
      sha256 TEXT NOT NULL,
      caption TEXT,
      created_at TEXT NOT NULL,
      deleted_at TEXT,
      deletion_state TEXT NOT NULL DEFAULT 'active',
      deletion_error TEXT,
      deletion_updated_at TEXT
    );

    CREATE UNIQUE INDEX IF NOT EXISTS media_assets_bucket_path_uidx
      ON media_assets (storage_bucket, storage_path);
    CREATE INDEX IF NOT EXISTS media_assets_visitor_idx
      ON media_assets (visitor_id, created_at DESC)
      WHERE visitor_id IS NOT NULL AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS media_assets_scope_order_idx
      ON media_assets (owner_scope, sort_order ASC, created_at ASC)
      WHERE deleted_at IS NULL;

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_type TEXT NOT NULL CHECK (actor_type IN ('owner', 'visitor', 'system', 'migration')),
      actor_id TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      details TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs (created_at DESC);
    CREATE INDEX IF NOT EXISTS audit_logs_action_created_idx ON audit_logs (action, created_at DESC);

    CREATE TABLE IF NOT EXISTS backup_runs (
      id TEXT PRIMARY KEY,
      backup_type TEXT NOT NULL,
      trigger_source TEXT NOT NULL,
      status TEXT NOT NULL,
      storage_bucket TEXT,
      storage_path TEXT,
      visitors_active_count INTEGER NOT NULL DEFAULT 0,
      visitors_trashed_count INTEGER NOT NULL DEFAULT 0,
      media_count INTEGER NOT NULL DEFAULT 0,
      archive_byte_size INTEGER,
      archive_sha256 TEXT,
      error_details TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS restore_runs (
      id TEXT PRIMARY KEY,
      restore_source TEXT NOT NULL,
      source_filename TEXT,
      archive_sha256 TEXT,
      status TEXT NOT NULL,
      records_restored INTEGER NOT NULL DEFAULT 0,
      records_skipped INTEGER NOT NULL DEFAULT 0,
      media_restored INTEGER NOT NULL DEFAULT 0,
      settings_updated INTEGER NOT NULL DEFAULT 0,
      report TEXT NOT NULL DEFAULT '{}',
      error_details TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT
    );
  `);

  // Ensure media_assets has deletion_state tracking columns when upgrading existing SQLite DBs
  const mediaCols = db.prepare('PRAGMA table_info(media_assets)').all().map((c) => c.name);
  if (!mediaCols.includes('deletion_state')) {
    db.exec(`ALTER TABLE media_assets ADD COLUMN deletion_state TEXT NOT NULL DEFAULT 'active';`);
  }
  if (!mediaCols.includes('deletion_error')) {
    db.exec(`ALTER TABLE media_assets ADD COLUMN deletion_error TEXT;`);
  }
  if (!mediaCols.includes('deletion_updated_at')) {
    db.exec(`ALTER TABLE media_assets ADD COLUMN deletion_updated_at TEXT;`);
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS media_assets_deletion_state_idx
      ON media_assets (visitor_id, deletion_state)
      WHERE deletion_state <> 'active';
  `);

  // Non-destructively copy singleton settings from legacy `settings` table if present
  const legacySettingsExists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'")
    .get();
  if (legacySettingsExists) {
    db.exec(`
      INSERT OR IGNORE INTO app_settings (id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at)
      SELECT id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at
      FROM settings
      WHERE id = 1;
    `);
  }

  // Ensure visitors table supports deleted_at, updated_at, photo_asset_id & partial unique index
  const visitorsExists = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'visitors'")
    .get();

  if (!visitorsExists) {
    db.exec(`
      CREATE TABLE visitors (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        name_normalized TEXT NOT NULL,
        nickname TEXT,
        pages_json TEXT NOT NULL DEFAULT '[]',
        card_config_json TEXT,
        photo TEXT,
        photo_asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        locked INTEGER NOT NULL DEFAULT 0,
        deleted_at TEXT
      );
    `);
  } else {
    const cols = db.prepare('PRAGMA table_info(visitors)').all().map((c) => c.name);
    const hasInlineUnique = Boolean(
      db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND tbl_name = 'visitors' AND name = 'sqlite_autoindex_visitors_2'")
        .get()
    );
    const needsRebuild =
      hasInlineUnique ||
      !cols.includes('deleted_at') ||
      !cols.includes('updated_at') ||
      !cols.includes('photo_asset_id');

    if (!needsRebuild && !cols.includes('card_config_json')) {
      db.exec('ALTER TABLE visitors ADD COLUMN card_config_json TEXT;');
    }

    if (needsRebuild) {
      db.exec('PRAGMA foreign_keys = OFF;');
      db.exec('BEGIN IMMEDIATE;');
      try {
        const beforeCount = db.prepare('SELECT COUNT(*) AS c FROM visitors').get().c;
        const photoSelect = cols.includes('photo') ? 'photo' : 'NULL';
        const assetSelect = cols.includes('photo_asset_id') ? 'photo_asset_id' : 'NULL';
        const updatedSelect = cols.includes('updated_at') ? 'updated_at' : 'created_at';
        const deletedSelect = cols.includes('deleted_at') ? 'deleted_at' : 'NULL';
        const cardConfigSelect = cols.includes('card_config_json') ? 'card_config_json' : 'NULL';

        db.exec(`
          CREATE TABLE visitors_migrated (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            name_normalized TEXT NOT NULL,
            nickname TEXT,
            pages_json TEXT NOT NULL DEFAULT '[]',
            card_config_json TEXT,
            photo TEXT,
            photo_asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            locked INTEGER NOT NULL DEFAULT 0,
            deleted_at TEXT
          );
          INSERT INTO visitors_migrated (
            id, name, name_normalized, nickname, pages_json, card_config_json, photo, photo_asset_id, created_at, updated_at, locked, deleted_at
          )
          SELECT
            id, name, name_normalized, nickname, pages_json, ${cardConfigSelect}, ${photoSelect}, ${assetSelect}, created_at, ${updatedSelect}, locked, ${deletedSelect}
          FROM visitors;
        `);

        const afterCount = db.prepare('SELECT COUNT(*) AS c FROM visitors_migrated').get().c;
        if (beforeCount !== afterCount) {
          throw new Error(`Visitor row count mismatch during SQLite migration (${beforeCount} != ${afterCount})`);
        }

        db.exec('DROP TABLE visitors; ALTER TABLE visitors_migrated RENAME TO visitors; COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      } finally {
        db.exec('PRAGMA foreign_keys = ON;');
      }
    }
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS visitors_active_name_normalized_uidx
      ON visitors (name_normalized)
      WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS visitors_active_created_idx
      ON visitors (created_at ASC)
      WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS visitors_trash_deleted_idx
      ON visitors (deleted_at DESC)
      WHERE deleted_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS visitors_locked_active_idx
      ON visitors (locked, created_at ASC)
      WHERE deleted_at IS NULL;
  `);
}

export function createSqliteAdapter(config) {
  let db = null;
  let txQueue = Promise.resolve();

  function runQuery(text, values = []) {
    if (!db) throw new DatabaseConnectionError('SQLite database is not initialized.');
    try {
      const { sql, params } = translatePgQueryToSqlite(text, values);
      const stmt = db.prepare(sql);
      const trimmed = sql.trimStart().toUpperCase();
      const returnsRows =
        trimmed.startsWith('SELECT') ||
        trimmed.startsWith('PRAGMA') ||
        trimmed.startsWith('WITH') ||
        /\bRETURNING\b/i.test(sql);

      if (returnsRows) {
        const rows = stmt.all(...params);
        return { rows, rowCount: rows.length };
      }

      const info = stmt.run(...params);
      return {
        rows: [],
        rowCount: typeof info?.changes === 'number' ? info.changes : 0,
      };
    } catch (err) {
      throw normalizeDbError(err);
    }
  }

  const executor = {
    dialect: 'sqlite',
    async query(text, values = []) {
      return runQuery(text, values);
    },
  };

  return {
    dialect: 'sqlite',

    async connect() {
      if (db) return;
      try {
        fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
        const instance = new DatabaseSync(config.dbPath);
        instance.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;');
        runNonDestructiveSqliteMigrations(instance);
        db = instance;
      } catch (err) {
        throw normalizeDbError(err);
      }
    },

    async healthCheck() {
      if (!db) throw new DatabaseConnectionError('SQLite database is not initialized.');
      runQuery('SELECT 1');
      return true;
    },

    async query(text, values = []) {
      return runQuery(text, values);
    },

    async withTransaction(fn) {
      if (!db) throw new DatabaseConnectionError('SQLite database is not initialized.');
      const run = async () => {
        runQuery('BEGIN IMMEDIATE');
        try {
          const result = await fn(executor);
          runQuery('COMMIT');
          return result;
        } catch (err) {
          try {
            runQuery('ROLLBACK');
          } catch {
            // ignore rollback errors
          }
          throw normalizeDbError(err);
        }
      };

      const next = txQueue.then(run, run);
      txQueue = next.catch(() => undefined);
      return next;
    },

    async close() {
      if (!db) return;
      const closing = db;
      db = null;
      try {
        closing.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      } catch {
        // best-effort checkpoint
      }
      closing.close();
    },
  };
}
