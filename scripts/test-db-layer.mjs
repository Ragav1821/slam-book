import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import {
  createDatabaseLayer,
  DatabaseConfigError,
  DatabaseConnectionError,
  NotFoundError,
  UniqueConstraintError,
} from '../server/db/index.js';

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'slam-db-tests-'));

after(() => {
  fs.rmSync(TEMP_DIR, { recursive: true, force: true });
});

function runSharedRepositorySuite(getDb, suiteLabel) {
  it(`${suiteLabel}: initializes singleton settings and preserves hmacSecret`, async () => {
    const db = getDb();
    const s1 = await db.settings.initializeSettings({ ownerName: 'Aanya' });
    assert.ok(s1.hmacSecret.length >= 32);

    const s2 = await db.settings.initializeSettings({ ownerName: 'VIJAYARAGAVAN' });
    assert.equal(s2.ownerName, 'VIJAYARAGAVAN');
    assert.equal(s2.hmacSecret, s1.hmacSecret);

    const updatedName = await db.settings.updateOwnerName('RAGAV');
    assert.equal(updatedName.ownerName, 'RAGAV');
    assert.equal(updatedName.hmacSecret, s1.hmacSecret);

    const updatedPhotos = await db.settings.updateOwnerPhotos([
      { id: 'cover-1', assetId: crypto.randomUUID(), caption: 'Cover' },
    ]);
    assert.equal(updatedPhotos.ownerPhotos.length, 1);
    assert.equal(updatedPhotos.hmacSecret, s1.hmacSecret);

    const updatedPin = await db.settings.updatePin({ pinSalt: 'salt123', pinHash: 'hash456' });
    assert.equal(updatedPin.pinSalt, 'salt123');
    assert.equal(updatedPin.pinHash, 'hash456');
    assert.equal(updatedPin.hmacSecret, s1.hmacSecret);
  });

  it(`${suiteLabel}: supports visitor create, lookup, update, lock, and media preservation`, async () => {
    const db = getDb();
    const visitorId = crypto.randomUUID();
    const createdAt = '2026-12-10T10:00:00.000Z';

    const created = await db.visitors.createVisitor({
      id: visitorId,
      name: 'Alice Wonder',
      nameNormalized: 'alice wonder',
      nickname: 'Ally',
      pages: [{ id: 'p1', content: 'Initial note', memory: '', callMe: 'Ally', wish: '', sticker: '✨' }],
      createdAt,
      locked: false,
    });
    assert.equal(created.id, visitorId);
    assert.equal(created.locked, false);
    assert.equal(created.deletedAt, null);

    const byId = await db.visitors.findById(visitorId);
    const byName = await db.visitors.findByNormalizedName('alice wonder');
    assert.equal(byId?.id, visitorId);
    assert.equal(byName?.id, visitorId);

    const mediaId = crypto.randomUUID();
    const mediaRow = await db.media.createMedia({
      id: mediaId,
      ownerScope: 'visitor',
      visitorId,
      storageBucket: 'slambook-media',
      storagePath: `visitors/${visitorId}/${mediaId}.jpg`,
      mimeType: 'image/jpeg',
      byteSize: 2048,
      sha256: 'a'.repeat(64),
    });
    assert.equal(mediaRow.visitorId, visitorId);

    const updated = await db.visitors.updateVisitorContent(visitorId, {
      nickname: 'Wonderland',
      pages: [
        { id: 'p1', content: 'Updated note', memory: 'Campfire', callMe: 'Wonderland', wish: 'Shine', sticker: '🌿' },
      ],
      photoAssetId: mediaId,
    });
    assert.equal(updated.nickname, 'Wonderland');
    assert.equal(updated.photoAssetId, mediaId);
    assert.equal(updated.pages[0].content, 'Updated note');

    const locked = await db.visitors.lockVisitor(visitorId, {
      pages: [
        { id: 'p1', content: 'Final sealed note', memory: 'Campfire', callMe: 'Wonderland', wish: 'Shine', sticker: '🔒' },
      ],
    });
    assert.equal(locked.locked, true);
    assert.equal(locked.pages[0].content, 'Final sealed note');

    const active = await db.visitors.listActive();
    assert.ok(active.some((v) => v.id === visitorId));
  });

  it(`${suiteLabel}: enforces active-only duplicate unique constraint, soft delete, Trash, and restore`, async () => {
    const db = getDb();
    const id1 = crypto.randomUUID();
    await db.visitors.createVisitor({
      id: id1,
      name: 'Karthik',
      nameNormalized: 'karthik',
      pages: [{ id: 'p1', content: 'Note 1', memory: '', callMe: '', wish: '', sticker: '' }],
    });

    await assert.rejects(
      () =>
        db.visitors.createVisitor({
          id: crypto.randomUUID(),
          name: '  karthik  ',
          nameNormalized: 'karthik',
          pages: [],
        }),
      (err) => err instanceof UniqueConstraintError
    );

    const mediaId = crypto.randomUUID();
    await db.media.createMedia({
      id: mediaId,
      ownerScope: 'visitor',
      visitorId: id1,
      storageBucket: 'slambook-media',
      storagePath: `visitors/${id1}/${mediaId}.png`,
      mimeType: 'image/png',
      byteSize: 1024,
      sha256: 'b'.repeat(64),
    });

    const trashed = await db.visitors.softDeleteVisitor(id1);
    assert.ok(trashed?.deletedAt);
    assert.equal(await db.visitors.findById(id1), null);
    assert.ok(await db.visitors.findById(id1, { includeDeleted: true }));

    // Soft deletion must keep associated media intact
    const visitorMedia = await db.media.listVisitorMedia(id1);
    assert.equal(visitorMedia.length, 1);

    const trashList = await db.visitors.listTrash();
    assert.ok(trashList.some((v) => v.id === id1));

    // A new active visitor with the same name can join while the previous one is in Trash
    const id2 = crypto.randomUUID();
    await db.visitors.createVisitor({
      id: id2,
      name: 'Karthik',
      nameNormalized: 'karthik',
      pages: [],
    });

    // Restoring id1 while id2 is active must throw UniqueConstraintError cleanly
    await assert.rejects(
      () => db.visitors.restoreVisitor(id1),
      (err) => err instanceof UniqueConstraintError
    );

    // Permanently delete id2, then restore id1 cleanly
    const deleted2 = await db.visitors.permanentlyDeleteVisitor(id2);
    assert.equal(deleted2?.id, id2);

    const restored = await db.visitors.restoreVisitor(id1);
    assert.equal(restored?.id, id1);
    assert.equal(restored?.deletedAt, null);
    assert.equal(restored?.pages[0].content, 'Note 1');

    // Verify missing visitor update throws NotFoundError
    await assert.rejects(
      () => db.visitors.updateVisitorContent('nonexistent-id', { nickname: 'x' }),
      (err) => err instanceof NotFoundError
    );
  });

  it(`${suiteLabel}: supports bulk restore, audit redaction, backup_runs, restore_runs, and transaction rollback`, async () => {
    const db = getDb();
    const b1 = crypto.randomUUID();
    const b2 = crypto.randomUUID();
    await db.visitors.createVisitor({ id: b1, name: 'BulkOne', nameNormalized: 'bulkone', pages: [] });
    await db.visitors.createVisitor({ id: b2, name: 'BulkTwo', nameNormalized: 'bulktwo', pages: [] });
    await db.visitors.softDeleteVisitor(b1);
    await db.visitors.softDeleteVisitor(b2);

    const bulkRes = await db.visitors.restoreMany([b1, b2]);
    assert.equal(bulkRes.restored.length, 2);
    assert.equal(bulkRes.conflicts.length, 0);

    const txFailId = crypto.randomUUID();
    await assert.rejects(async () => {
      await db.withTransaction(async (tx) => {
        await db.visitors.createVisitor(
          { id: txFailId, name: 'RollbackUser', nameNormalized: 'rollbackuser', pages: [] },
          tx
        );
        await db.audit.recordEvent(
          {
            actorType: 'visitor',
            actorId: txFailId,
            action: 'visitor_enter',
            targetType: 'visitor',
            targetId: txFailId,
            details: { note: 'should rollback' },
          },
          tx
        );
        throw new Error('Forced failure inside transaction');
      });
    });

    assert.equal(await db.visitors.findById(txFailId, { includeDeleted: true }), null);

    // Audit secret redaction check
    const auditRow = await db.audit.recordEvent({
      actorType: 'owner',
      action: 'settings_update',
      details: {
        ownerPin: 'dubai',
        token: 'secret-jwt',
        safeField: 'updated_owner_name',
      },
    });
    assert.equal('ownerPin' in auditRow.details, false);
    assert.equal('token' in auditRow.details, false);
    assert.equal(auditRow.details.safeField, 'updated_owner_name');

    const backup = await db.backups.createBackupRun({
      backupType: 'manual_zip',
      triggerSource: 'manual_owner',
      storageBucket: 'slambook-backups',
      storagePath: 'backups/manual/test.zip',
      visitorsActiveCount: 3,
    });
    assert.equal(backup.status, 'started');
    const backupDone = await db.backups.updateBackupStatus(backup.id, {
      status: 'completed',
      archiveByteSize: 12345,
      archiveSha256: 'c'.repeat(64),
    });
    assert.equal(backupDone.status, 'completed');
    assert.equal(backupDone.archiveByteSize, 12345);

    const restore = await db.restores.createRestoreRun({
      restoreSource: 'uploaded_zip',
      sourceFilename: 'backup.zip',
      archiveSha256: 'd'.repeat(64),
    });
    assert.equal(restore.status, 'started');
    const restoreDone = await db.restores.updateRestoreStatus(restore.id, {
      status: 'completed',
      recordsRestored: 2,
      recordsSkipped: 1,
      mediaRestored: 1,
      report: { skippedNames: ['Alice'] },
    });
    assert.equal(restoreDone.status, 'completed');
    assert.equal(restoreDone.recordsRestored, 2);
    assert.deepEqual(restoreDone.report, { skippedNames: ['Alice'] });
  });
}

describe('Phase C Database Abstraction Layer', () => {
  describe('Production Fail-Fast & Error Sanitization', () => {
    it('throws DatabaseConfigError when NODE_ENV=production and DATABASE_URL is missing', async () => {
      const noDbPath = path.join(TEMP_DIR, 'should-not-exist.db');
      await assert.rejects(
        () =>
          createDatabaseLayer({
            nodeEnv: 'production',
            databaseUrl: '',
            dbPath: noDbPath,
          }),
        (err) => err instanceof DatabaseConfigError
      );
      assert.equal(fs.existsSync(noDbPath), false, 'Must not fall back to creating SQLite in production');
    });

    it('throws sanitized DatabaseConnectionError when PostgreSQL connection fails', async () => {
      const secretPass = 'superSecretPgPass999';
      await assert.rejects(
        () =>
          createDatabaseLayer({
            nodeEnv: 'production',
            databaseUrl: `postgresql://postgres:${secretPass}@127.0.0.1:1/postgres`,
            databaseSsl: false,
            connectionTimeoutMs: 1200,
          }),
        (err) => {
          assert.ok(err instanceof DatabaseConnectionError);
          assert.equal(err.message.includes(secretPass), false, 'Must not leak password');
          assert.equal((err.causeMessage || '').includes(secretPass), false, 'Must not leak URI in cause');
          return true;
        }
      );
    });
  });

  describe('SQLite Adapter & Non-Destructive Legacy Upgrade', () => {
    let db;
    const dbPath = path.join(TEMP_DIR, 'phase-c-unit.db');

    before(async () => {
      db = await createDatabaseLayer({ nodeEnv: 'development', dbPath, databaseUrl: '' });
    });

    after(async () => {
      await db?.close();
    });

    it('connects cleanly to SQLite', async () => {
      assert.equal(db.dialect, 'sqlite');
      assert.equal(await db.healthCheck(), true);
    });

    runSharedRepositorySuite(() => db, 'SQLite');

    it('non-destructively upgrades legacy SQLite settings/visitors without losing rows or hmac_secret', async () => {
      const legacyPath = path.join(TEMP_DIR, 'legacy-copy.db');
      const rawDb = new DatabaseSync(legacyPath);
      const legacySecret = 'f'.repeat(64);
      const legacyId = crypto.randomUUID();
      rawDb.exec(`
        CREATE TABLE settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          owner_name TEXT NOT NULL,
          pin_salt TEXT NOT NULL,
          pin_hash TEXT NOT NULL,
          hmac_secret TEXT NOT NULL,
          owner_photos_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE visitors (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          name_normalized TEXT NOT NULL UNIQUE,
          nickname TEXT,
          pages_json TEXT NOT NULL,
          photo TEXT,
          created_at TEXT NOT NULL,
          locked INTEGER NOT NULL DEFAULT 0
        );
      `);
      rawDb
        .prepare(
          'INSERT INTO settings (id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?)'
        )
        .run('VIJAYARAGAVAN', 's1', 'h1', legacySecret, '[]', '2026-12-12T00:00:00.000Z');
      rawDb
        .prepare(
          'INSERT INTO visitors (id, name, name_normalized, nickname, pages_json, photo, created_at, locked) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          legacyId,
          'ExistingFriend',
          'existingfriend',
          'Champ',
          JSON.stringify([{ id: 'p1', content: 'Kept safely', memory: '', callMe: 'Champ', wish: '', sticker: '' }]),
          null,
          '2026-12-12T01:00:00.000Z',
          1
        );
      rawDb.close();

      const upgraded = await createDatabaseLayer({ nodeEnv: 'development', dbPath: legacyPath, databaseUrl: '' });
      try {
        const s = await upgraded.settings.getSettings();
        assert.equal(s?.hmacSecret, legacySecret);
        assert.equal(s?.ownerName, 'VIJAYARAGAVAN');

        const v = await upgraded.visitors.findById(legacyId);
        assert.equal(v?.name, 'ExistingFriend');
        assert.equal(v?.locked, true);
        assert.equal(v?.pages[0].content, 'Kept safely');

        // Confirm soft deletion + partial unique index works after legacy rebuild
        await upgraded.visitors.softDeleteVisitor(legacyId);
        const replacement = await upgraded.visitors.createVisitor({
          id: crypto.randomUUID(),
          name: 'ExistingFriend',
          nameNormalized: 'existingfriend',
          pages: [],
        });
        assert.ok(replacement.id !== legacyId);
      } finally {
        await upgraded.close();
      }
    });
  });

  describe('PostgreSQL Adapter (TEST_DATABASE_URL)', () => {
    const testPgUrl = String(process.env.TEST_DATABASE_URL || '').trim();
    if (!testPgUrl) {
      it('skips live PostgreSQL tests cleanly when TEST_DATABASE_URL is not configured', { skip: 'TEST_DATABASE_URL not set' }, () => {});
      return;
    }

    let pgDb;

    before(async () => {
      pgDb = await createDatabaseLayer({
        nodeEnv: 'production',
        databaseUrl: testPgUrl,
        databaseSsl: process.env.DATABASE_SSL !== 'false',
      });
    });

    after(async () => {
      await pgDb?.close();
    });

    it('connects cleanly to test PostgreSQL', async () => {
      assert.equal(pgDb.dialect, 'postgres');
      assert.equal(await pgDb.healthCheck(), true);
    });

    runSharedRepositorySuite(() => pgDb, 'PostgreSQL');
  });

  describe('Repository Interface Consistency', () => {
    it('exposes identical repository namespaces and methods on the database layer', async () => {
      const dbPath = path.join(TEMP_DIR, 'iface-check.db');
      const db = await createDatabaseLayer({ nodeEnv: 'development', dbPath, databaseUrl: '' });
      try {
        const expectedShape = {
          settings: ['getSettings', 'initializeSettings', 'updateOwnerName', 'updateOwnerPhotos', 'updatePin', 'updateSettings'],
          visitors: [
            'createVisitor',
            'findById',
            'findByNormalizedName',
            'listActive',
            'listTrash',
            'listAll',
            'updateVisitorContent',
            'lockVisitor',
            'softDeleteVisitor',
            'restoreVisitor',
            'restoreMany',
            'permanentlyDeleteVisitor',
            'permanentlyDeleteMany',
          ],
          media: ['createMedia', 'findById', 'listVisitorMedia', 'listOwnerMedia', 'softDeleteMedia', 'permanentlyDeleteMedia'],
          audit: ['recordEvent', 'listRecent'],
          backups: ['createBackupRun', 'updateBackupStatus', 'findById', 'listRecent'],
          restores: ['createRestoreRun', 'updateRestoreStatus', 'findById', 'listRecent'],
        };

        for (const [repoName, methods] of Object.entries(expectedShape)) {
          assert.ok(db[repoName], `Missing repository ${repoName}`);
          for (const method of methods) {
            assert.equal(typeof db[repoName][method], 'function', `Missing ${repoName}.${method}`);
          }
        }
      } finally {
        await db.close();
      }
    });
  });
});
