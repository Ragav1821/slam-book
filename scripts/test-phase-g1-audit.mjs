import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { createServerApp } from '../server.mjs';
import { createDatabaseLayer } from '../server/db/index.js';
import { createStorageLayer, sha256Hex } from '../server/storage/index.js';
import { parseAndValidateZipArchive } from '../server/backup/index.js';

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'slam-g1-audit-'));
const PNG_A_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+1fQAAAAASUVORK5CYII=';
const PNG_B_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACCKAoFF505WAAAAAElFTkSuQmCC';

after(() => {
  fs.rmSync(TEMP_DIR, { recursive: true, force: true });
});

async function listenApp(runtime) {
  return new Promise((resolve) => {
    const server = runtime.app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function createIsolatedApp(tag, { ownerPin = 'dubai' } = {}) {
  const prevPin = process.env.OWNER_PIN;
  process.env.OWNER_PIN = ownerPin;
  const db = await createDatabaseLayer({
    nodeEnv: 'development',
    dbPath: path.join(TEMP_DIR, `${tag}.db`),
    databaseUrl: '',
  });
  const storage = createStorageLayer({
    db,
    nodeEnv: 'development',
    provider: 'local',
    localStorageRoot: path.join(TEMP_DIR, `${tag}-storage`),
  });
  const runtime = await createServerApp({ nodeEnv: 'development', db, storage });
  const started = await listenApp(runtime);
  const loginRes = await (
    await fetch(`${started.baseUrl}/api/owner/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: ownerPin }),
    })
  ).json();

  if (prevPin === undefined) delete process.env.OWNER_PIN;
  else process.env.OWNER_PIN = prevPin;

  return {
    db,
    storage,
    runtime,
    baseUrl: started.baseUrl,
    ownerHeaders: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginRes.token}`,
    },
    async close() {
      await new Promise((r) => started.server.close(r));
      await runtime.close();
    },
  };
}

describe('Phase G.1 — Backup & Restore Reliability Audit', () => {
  it('1. preserves committed DB/Storage on Stage 3 failure and completes idempotently on retry', async () => {
    const source = await createIsolatedApp('s1-src');
    const target = await createIsolatedApp('s1-dst');
    const prevKey = process.env.BACKUP_ENCRYPTION_KEY;
    process.env.BACKUP_ENCRYPTION_KEY = 'g1-stage3-secret-key';

    try {
      const enter = await (
        await fetch(`${source.baseUrl}/api/visitors/enter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Stage3Friend' }),
        })
      ).json();
      await fetch(`${source.baseUrl}/api/visitors/${enter.entry.id}/lock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-visitor-token': enter.visitorToken },
        body: JSON.stringify({
          visitorName: 'Stage3Friend',
          pages: [{ id: 'p1', content: 'Stage 3 resilience note', memory: '', callMe: '', wish: '', sticker: '' }],
          photo: `data:image/png;base64,${PNG_A_B64}`,
        }),
      });

      const exportRes = await fetch(`${source.baseUrl}/api/owner/backups/export`, {
        method: 'POST',
        headers: source.ownerHeaders,
        body: JSON.stringify({ uploadToCloud: false }),
      });
      assert.equal(exportRes.status, 200);
      const archiveZip = Buffer.from(await exportRes.arrayBuffer());
      const archiveSha = sha256Hex(archiveZip);

      // Simulate Stage 3 Storage verification failure AFTER Stage 1 uploads & Stage 2 DB commit.
      // Stage 1 calls storage.exists once before DB commit; Stage 3 calls storage.exists after DB commit.
      const origExists = target.storage.exists;
      let existsCallCount = 0;
      target.storage.exists = async (args) => {
        existsCallCount++;
        if (existsCallCount >= 2) {
          throw new Error('Simulated Stage 3 verification storage outage');
        }
        return origExists(args);
      };

      try {
        const failRes = await fetch(`${target.baseUrl}/api/owner/restore/execute`, {
          method: 'POST',
          headers: {
            ...target.ownerHeaders,
            'Content-Type': 'application/zip',
            'x-restore-confirm': 'true',
            'x-expected-archive-sha256': archiveSha,
          },
          body: archiveZip,
        });
        assert.equal(failRes.status, 500);
      } finally {
        target.storage.exists = origExists;
      }

      // Confirm committed DB records AND uploaded Storage media were NOT rolled back or wiped!
      const committedVisitor = await target.db.visitors.findById(enter.entry.id);
      assert.ok(committedVisitor, 'Committed visitor must remain intact after Stage 3 failure');
      const committedMedia = await target.db.media.listVisitorMedia(enter.entry.id);
      assert.equal(committedMedia.length, 1);
      assert.equal(
        await target.storage.exists({
          bucket: committedMedia[0].storageBucket,
          path: committedMedia[0].storagePath,
        }),
        true
      );

      const failedRun = (await target.db.restores.listRecent(5))[0];
      assert.equal(failedRun.status, 'failed');
      assert.equal(failedRun.report.stageFailed, 'verifying');
      assert.equal(failedRun.report.dbCommitted, true);
      assert.equal(failedRun.report.compensatingCleanup.length, 0);

      const auditsBeforeRetry = (await target.db.audit.listRecent(20)).map((a) => a.action);
      assert.equal(auditsBeforeRetry.includes('owner_restore_failed'), true);
      assert.equal(auditsBeforeRetry.includes('owner_restore_completed'), false);

      // Retry the exact same restore archive now that Storage is healthy
      const retryRes = await fetch(`${target.baseUrl}/api/owner/restore/execute`, {
        method: 'POST',
        headers: {
          ...target.ownerHeaders,
          'Content-Type': 'application/zip',
          'x-restore-confirm': 'true',
          'x-expected-archive-sha256': archiveSha,
        },
        body: archiveZip,
      });
      assert.equal(retryRes.status, 200);
      const retryBody = await retryRes.json();
      assert.equal(retryBody.restored, true);
      assert.equal(retryBody.restoreRun.status, 'completed');

      // Zero duplicate visitor or media rows
      const allVisitors = await target.db.visitors.listAll();
      assert.equal(allVisitors.filter((v) => v.id === enter.entry.id).length, 1);
      const allMedia = await target.db.media.listAllMedia({ includeDeleted: true });
      assert.equal(allMedia.length, 1);

      const auditsAfterRetry = (await target.db.audit.listRecent(20)).map((a) => a.action);
      assert.equal(auditsAfterRetry.includes('owner_restore_completed'), true);
    } finally {
      if (prevKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
      else process.env.BACKUP_ENCRYPTION_KEY = prevKey;
      await source.close();
      await target.close();
    }
  });

  it('2. enforces data-only classification, requires encryption for full DR backup, and rejects bad keys without mutations', async () => {
    const app = await createIsolatedApp('s2-enc');
    const prevKey = process.env.BACKUP_ENCRYPTION_KEY;
    delete process.env.BACKUP_ENCRYPTION_KEY;

    try {
      // Seed visitor on source
      const vEnter = await (
        await fetch(`${app.baseUrl}/api/visitors/enter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'EncVisitor' }),
        })
      ).json();
      await fetch(`${app.baseUrl}/api/visitors/${vEnter.entry.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-visitor-token': vEnter.visitorToken },
        body: JSON.stringify({
          pages: [{ id: 'p1', content: 'Data-only note', memory: '', callMe: '', wish: '', sticker: '' }],
        }),
      });

      // Without BACKUP_ENCRYPTION_KEY: ordinary backup is explicitly classified data_only
      const dataOnlyExport = await fetch(`${app.baseUrl}/api/owner/backups/export`, {
        method: 'POST',
        headers: app.ownerHeaders,
        body: JSON.stringify({ uploadToCloud: false }),
      });
      assert.equal(dataOnlyExport.status, 200);
      assert.equal(dataOnlyExport.headers.get('x-backup-scope'), 'data_only');
      assert.equal(dataOnlyExport.headers.get('x-data-only'), 'true');
      const dataOnlyFiles = parseAndValidateZipArchive(Buffer.from(await dataOnlyExport.arrayBuffer()));
      const dataOnlyMeta = JSON.parse(dataOnlyFiles.get('metadata.json').toString('utf8'));
      assert.equal(dataOnlyMeta.backupScope, 'data_only');
      assert.equal(dataOnlyMeta.dataOnly, true);
      assert.equal(dataOnlyMeta.includesEncryptedSecrets, false);
      assert.equal(dataOnlyFiles.has('secrets.enc.json'), false);

      // Requesting full disaster-recovery backup without key MUST fail cleanly
      const beforeCloudCount = (await app.storage.list({ bucket: app.storage.buckets.backups })).length;
      const failDrRes = await fetch(`${app.baseUrl}/api/owner/backups`, {
        method: 'POST',
        headers: app.ownerHeaders,
        body: JSON.stringify({ backupScope: 'full_disaster_recovery' }),
      });
      assert.equal(failDrRes.status, 400);
      assert.equal((await app.storage.list({ bucket: app.storage.buckets.backups })).length, beforeCloudCount);
      assert.equal((await app.db.backups.listRecent(5))[0].status, 'failed');

      // Generate encrypted DR backup with explicit passphrase without touching global env
      const secretPass = 'super-secret-dr-passphrase-2026';
      const drExportRes = await fetch(`${app.baseUrl}/api/owner/backups/export`, {
        method: 'POST',
        headers: app.ownerHeaders,
        body: JSON.stringify({
          uploadToCloud: false,
          backupScope: 'full_disaster_recovery',
          encryptionKey: secretPass,
        }),
      });
      assert.equal(drExportRes.status, 200);
      assert.equal(drExportRes.headers.get('x-backup-scope'), 'full_disaster_recovery');
      assert.equal(drExportRes.headers.get('x-data-only'), 'false');
      const drZip = Buffer.from(await drExportRes.arrayBuffer());
      const drFiles = parseAndValidateZipArchive(drZip);
      assert.equal(drFiles.has('secrets.enc.json'), true);

      // Invalid decryption key on fresh target must reject cleanly with ZERO DB or Storage mutations
      const freshTarget = await createIsolatedApp('s2-dst');
      try {
        const beforeSettings = await freshTarget.db.settings.getSettings();
        const wrongKeyPass = 'wrong-decryption-key-attempt-xyz';
        const badRestoreRes = await fetch(`${freshTarget.baseUrl}/api/owner/restore/execute`, {
          method: 'POST',
          headers: {
            ...freshTarget.ownerHeaders,
            'Content-Type': 'application/zip',
            'x-restore-confirm': 'true',
            'x-expected-archive-sha256': sha256Hex(drZip),
            'x-decryption-key': wrongKeyPass,
            'x-restore-secrets': 'true',
            'x-confirm-auth-replace': 'true',
          },
          body: drZip,
        });
        assert.equal(badRestoreRes.status, 400);
        const badBody = await badRestoreRes.text();
        assert.equal(badBody.includes(wrongKeyPass), false, 'Error response must never echo passphrase');
        assert.equal(badBody.includes(beforeSettings.hmacSecret), false);

        assert.equal((await freshTarget.db.visitors.listAll()).length, 0);
        assert.equal((await freshTarget.storage.list({ bucket: freshTarget.storage.buckets.media })).length, 0);
        const afterSettings = await freshTarget.db.settings.getSettings();
        assert.equal(afterSettings.hmacSecret, beforeSettings.hmacSecret);
        assert.equal(afterSettings.pinHash, beforeSettings.pinHash);

        const auditsText = JSON.stringify(await app.db.audit.listRecent(50));
        assert.equal(auditsText.includes(secretPass), false, 'Audit logs must never record encryption key');
      } finally {
        await freshTarget.close();
      }
    } finally {
      if (prevKey !== undefined) process.env.BACKUP_ENCRYPTION_KEY = prevKey;
      await app.close();
    }
  });

  it('3. maintains snapshot consistency under concurrent media update and fails cleanly on concurrent deletion', async () => {
    const app = await createIsolatedApp('s3-snap');
    try {
      const enter = await (
        await fetch(`${app.baseUrl}/api/visitors/enter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'ConcurrentVictim' }),
        })
      ).json();
      const putRes = await (
        await fetch(`${app.baseUrl}/api/visitors/${enter.entry.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'x-visitor-token': enter.visitorToken },
          body: JSON.stringify({
            pages: [{ id: 'p1', content: 'Snap photo', memory: '', callMe: '', wish: '', sticker: '' }],
            photo: `data:image/png;base64,${PNG_A_B64}`,
          }),
        })
      ).json();
      const assetId = putRes.entry.photo.split('/').pop();
      const assetRow = await app.db.media.findById(assetId);

      // (a) Concurrent photo update (replacing PNG_A with PNG_B) while backup runs in parallel
      const [concurrentBackupRes, updateRes] = await Promise.all([
        fetch(`${app.baseUrl}/api/owner/backups/export`, {
          method: 'POST',
          headers: app.ownerHeaders,
          body: JSON.stringify({ uploadToCloud: false }),
        }),
        fetch(`${app.baseUrl}/api/visitors/${enter.entry.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'x-visitor-token': enter.visitorToken },
          body: JSON.stringify({
            pages: [{ id: 'p1', content: 'Updated concurrently', memory: '', callMe: '', wish: '', sticker: '' }],
            photo: `data:image/png;base64,${PNG_B_B64}`,
          }),
        }),
      ]);
      assert.equal(updateRes.status, 200);
      if (concurrentBackupRes.status === 200) {
        // Archive succeeded -> every visitor reference, media metadata row, and physical binary MUST match cleanly
        const zipFiles = parseAndValidateZipArchive(Buffer.from(await concurrentBackupRes.arrayBuffer()));
        const snapVisitors = JSON.parse(zipFiles.get('data/visitors.json').toString('utf8'));
        const snapMedia = JSON.parse(zipFiles.get('data/media_assets.json').toString('utf8'));
        const snapManifest = JSON.parse(zipFiles.get('manifest.json').toString('utf8'));
        const snapVisitor = snapVisitors.find((v) => v.id === enter.entry.id);
        assert.ok(snapVisitor?.photoAssetId);
        const referencedAsset = snapMedia.find((m) => m.id === snapVisitor.photoAssetId);
        assert.ok(referencedAsset);
        const archivedBytes = zipFiles.get(referencedAsset.archivePath);
        assert.ok(archivedBytes);
        assert.equal(sha256Hex(archivedBytes), referencedAsset.sha256);
        assert.equal(archivedBytes.length, referencedAsset.byteSize);
        for (const f of snapManifest.files) {
          assert.equal(sha256Hex(zipFiles.get(f.path)), f.sha256);
        }
      } else {
        // Or if old asset was purged mid-snapshot download, backup must fail cleanly (404/500) rather than return partial ZIP
        assert.equal(concurrentBackupRes.status >= 400, true);
      }

      // (b) Re-fetch current active asset, then simulate concurrent physical deletion right as backup downloads it
      const updatedBook = await (await fetch(`${app.baseUrl}/api/book`, { headers: app.ownerHeaders })).json();
      const currentEntry = updatedBook.entries.find((e) => e.id === enter.entry.id);
      const currentAssetId = currentEntry?.photo?.split('/').pop() || assetRow.id;
      const currentAssetRow = await app.db.media.findById(currentAssetId);

      const origDownload = app.storage.download;
      let deletedConcurrently = false;
      app.storage.download = async (args) => {
        if (!deletedConcurrently && args.path === currentAssetRow.storagePath) {
          deletedConcurrently = true;
          await app.storage.delete({ bucket: currentAssetRow.storageBucket, path: currentAssetRow.storagePath });
        }
        return origDownload(args);
      };

      const beforeArchives = (await app.storage.list({ bucket: app.storage.buckets.backups })).length;
      try {
        const res = await fetch(`${app.baseUrl}/api/owner/backups`, {
          method: 'POST',
          headers: app.ownerHeaders,
          body: JSON.stringify({ backupType: 'manual_cloud' }),
        });
        assert.equal(res.status, 404);
      } finally {
        app.storage.download = origDownload;
      }

      // Backup must fail cleanly with zero partial ZIP in cloud bucket
      assert.equal((await app.storage.list({ bucket: app.storage.buckets.backups })).length, beforeArchives);
      const lastRun = (await app.db.backups.listRecent(5))[0];
      assert.equal(lastRun.status, 'failed');
      const audits = await app.db.audit.listRecent(10);
      assert.equal(audits.some((a) => a.action === 'owner_backup_failed'), true);
    } finally {
      await app.close();
    }
  });

  it('4. restores cover photos & display settings safely, blocks unauthorized secret replacement, and rolls back failed decryption cleanly', async () => {
    const source = await createIsolatedApp('s4-src', { ownerPin: 'old-pin' });
    const target = await createIsolatedApp('s4-dst', { ownerPin: 'target-pin-999' });
    const drKey = 'auth-rotation-recovery-key-999';

    try {
      // Rotate PIN AND save cover photo on source
      const rotRes = await fetch(`${source.baseUrl}/api/owner/settings`, {
        method: 'PUT',
        headers: source.ownerHeaders,
        body: JSON.stringify({
          ownerName: 'SourceRotatedOwner',
          ownerPhotos: [{ id: 'cover-1', url: `data:image/png;base64,${PNG_B_B64}`, caption: 'Campus Cover' }],
          newPin: 'rotated-pin-777',
        }),
      });
      assert.equal(rotRes.status, 200);
      const rotBody = await rotRes.json();
      assert.equal(rotBody.ownerPhotos.length, 1);
      const sourceSettings = await source.db.settings.getSettings();
      assert.ok(sourceSettings.pinHash);
      assert.ok(sourceSettings.pinSalt);

      // Export encrypted backup
      const drExport = await fetch(`${source.baseUrl}/api/owner/backups/export`, {
        method: 'POST',
        headers: source.ownerHeaders,
        body: JSON.stringify({ uploadToCloud: false, backupScope: 'full_disaster_recovery', encryptionKey: drKey }),
      });
      assert.equal(drExport.status, 200);
      const drZip = Buffer.from(await drExport.arrayBuffer());
      const drSha = sha256Hex(drZip);

      // Set target custom owner name first to verify restoreSettings=false does NOT silently overwrite ownerName
      await fetch(`${target.baseUrl}/api/owner/settings`, {
        method: 'PUT',
        headers: target.ownerHeaders,
        body: JSON.stringify({ ownerName: 'TargetCustomOwner' }),
      });
      const initialTargetSettings = await target.db.settings.getSettings();

      // (a) Failed decryption with wrong key (even with restoreSettings=true & confirmReplaceAuthSecrets=true) must leave DB & auth unchanged
      const failedDecryptRes = await fetch(`${target.baseUrl}/api/owner/restore/execute`, {
        method: 'POST',
        headers: {
          ...target.ownerHeaders,
          'Content-Type': 'application/zip',
          'x-restore-confirm': 'true',
          'x-expected-archive-sha256': drSha,
          'x-decryption-key': 'wrong-key-must-not-mutate',
          'x-restore-settings': 'true',
          'x-restore-secrets': 'true',
          'x-confirm-auth-replace': 'true',
        },
        body: drZip,
      });
      assert.equal(failedDecryptRes.status, 400);
      const afterFailedDecrypt = await target.db.settings.getSettings();
      assert.equal(afterFailedDecrypt.ownerName, 'TargetCustomOwner');
      assert.equal(afterFailedDecrypt.ownerPhotos.length, 0);
      assert.equal(afterFailedDecrypt.pinHash, initialTargetSettings.pinHash);
      assert.equal(afterFailedDecrypt.hmacSecret, initialTargetSettings.hmacSecret);
      assert.equal((await target.db.media.listAllMedia({ includeDeleted: true })).length, 0);

      // (b) Explicit restoreSettings=true + restoreSecrets=false restores ownerName + cover photo reference & bytes while preserving target PIN/HMAC
      const settingsOnlyRes = await fetch(`${target.baseUrl}/api/owner/restore/execute`, {
        method: 'POST',
        headers: {
          ...target.ownerHeaders,
          'Content-Type': 'application/zip',
          'x-restore-confirm': 'true',
          'x-expected-archive-sha256': drSha,
          'x-restore-settings': 'true',
          'x-restore-secrets': 'false',
        },
        body: drZip,
      });
      assert.equal(settingsOnlyRes.status, 200);
      const afterSettingsOnly = await target.db.settings.getSettings();
      assert.equal(afterSettingsOnly.ownerName, 'SourceRotatedOwner');
      assert.equal(afterSettingsOnly.ownerPhotos.length, 1);
      assert.equal(afterSettingsOnly.ownerPhotos[0].caption, 'Campus Cover');
      assert.equal(afterSettingsOnly.pinSalt, initialTargetSettings.pinSalt);
      assert.equal(afterSettingsOnly.pinHash, initialTargetSettings.pinHash);
      assert.equal(afterSettingsOnly.hmacSecret, initialTargetSettings.hmacSecret);

      // Verify restored cover photo is actually served via /api/book -> /api/media/:assetId
      const targetBook = await (await fetch(`${target.baseUrl}/api/book`, { headers: target.ownerHeaders })).json();
      assert.equal(targetBook.ownerPhotos.length, 1);
      const coverFetch = await fetch(`${target.baseUrl}${targetBook.ownerPhotos[0].url}`, {
        headers: target.ownerHeaders,
      });
      assert.equal(coverFetch.status, 200);
      assert.deepEqual(Buffer.from(await coverFetch.arrayBuffer()), Buffer.from(PNG_B_B64, 'base64'));

      // (c) Replacing auth secrets WITHOUT explicit secondary authorization flag MUST fail with 403
      const unauthSecretReplace = await fetch(`${target.baseUrl}/api/owner/restore/execute`, {
        method: 'POST',
        headers: {
          ...target.ownerHeaders,
          'Content-Type': 'application/zip',
          'x-restore-confirm': 'true',
          'x-expected-archive-sha256': drSha,
          'x-decryption-key': drKey,
          'x-restore-secrets': 'true',
        },
        body: drZip,
      });
      assert.equal(unauthSecretReplace.status, 403);
      const unchangedAfterDenied = await target.db.settings.getSettings();
      assert.equal(unchangedAfterDenied.hmacSecret, initialTargetSettings.hmacSecret);
      assert.equal(unchangedAfterDenied.pinHash, initialTargetSettings.pinHash);

      // (d) Replacing auth secrets WITH valid key + explicit secondary authorization succeeds & restores PIN + HMAC
      const authorizedReplace = await fetch(`${target.baseUrl}/api/owner/restore/execute`, {
        method: 'POST',
        headers: {
          ...target.ownerHeaders,
          'Content-Type': 'application/zip',
          'x-restore-confirm': 'true',
          'x-expected-archive-sha256': drSha,
          'x-decryption-key': drKey,
          'x-restore-secrets': 'true',
          'x-confirm-auth-replace': 'true',
        },
        body: drZip,
      });
      assert.equal(authorizedReplace.status, 200);
      const restoredSettings = await target.db.settings.getSettings();
      assert.equal(restoredSettings.pinSalt, sourceSettings.pinSalt);
      assert.equal(restoredSettings.pinHash, sourceSettings.pinHash);
      assert.equal(restoredSettings.hmacSecret, sourceSettings.hmacSecret);

      // Verify restored rotated PIN works on target!
      const restoredPinLogin = await fetch(`${target.baseUrl}/api/owner/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: 'rotated-pin-777' }),
      });
      assert.equal(restoredPinLogin.status, 200);
    } finally {
      await source.close();
      await target.close();
    }
  });
});
