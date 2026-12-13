import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { createServerApp } from '../server.mjs';
import { createDatabaseLayer } from '../server/db/index.js';
import { createStorageLayer, sha256Hex } from '../server/storage/index.js';
import {
  buildZipArchive,
  decryptSecretsPayload,
  parseAndValidateZipArchive,
} from '../server/backup/index.js';

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'slam-phase-g-'));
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

describe('Phase G — Full Backup, Private Cloud Backup, Validated Restore & Retention', () => {
  let db;
  let storage;
  let runtime;
  let httpServer;
  let baseUrl;
  let ownerHeaders;
  const prevPin = process.env.OWNER_PIN;
  const prevBackupKey = process.env.BACKUP_ENCRYPTION_KEY;

  before(async () => {
    process.env.OWNER_PIN = 'dubai';
    process.env.BACKUP_ENCRYPTION_KEY = 'test-backup-secret-passphrase-for-aes256gcm';
    db = await createDatabaseLayer({
      nodeEnv: 'development',
      dbPath: path.join(TEMP_DIR, 'g.db'),
      databaseUrl: '',
    });
    storage = createStorageLayer({
      db,
      nodeEnv: 'development',
      provider: 'local',
      localStorageRoot: path.join(TEMP_DIR, 'g-storage'),
    });
    runtime = await createServerApp({ nodeEnv: 'development', db, storage });
    const started = await listenApp(runtime);
    httpServer = started.server;
    baseUrl = started.baseUrl;

    const loginRes = await (
      await fetch(`${baseUrl}/api/owner/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: 'dubai' }),
      })
    ).json();
    ownerHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginRes.token}`,
    };
  });

  after(async () => {
    if (prevPin === undefined) delete process.env.OWNER_PIN;
    else process.env.OWNER_PIN = prevPin;
    if (prevBackupKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
    else process.env.BACKUP_ENCRYPTION_KEY = prevBackupKey;
    await new Promise((r) => (httpServer ? httpServer.close(r) : r()));
    await runtime?.close();
  });

  it('requires owner authentication on all backup & restore endpoints', async () => {
    const visitorRes = await (
      await fetch(`${baseUrl}/api/visitors/enter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'AuthProbeVisitor' }),
      })
    ).json();
    const visitorHeaders = {
      'Content-Type': 'application/json',
      'x-visitor-token': visitorRes.visitorToken,
    };

    const routes = [
      ['GET', '/api/owner/backups'],
      ['POST', '/api/owner/backups'],
      ['POST', '/api/owner/backups/export'],
      ['POST', '/api/owner/backups/prune'],
      ['POST', '/api/owner/restore/validate'],
      ['POST', '/api/owner/restore/execute'],
    ];

    for (const [method, url] of routes) {
      const rAnon = await fetch(`${baseUrl}${url}`, { method });
      assert.equal(rAnon.status, 401, `${method} ${url} must reject anonymous`);
      const rVisitor = await fetch(`${baseUrl}${url}`, {
        method,
        headers: visitorHeaders,
        body: method === 'GET' ? undefined : JSON.stringify({}),
      });
      assert.equal(rVisitor.status, 401, `${method} ${url} must reject visitor`);
    }

    // Remove temporary probe visitor so dataset stays clean
    await fetch(`${baseUrl}/api/owner/visitors/${visitorRes.entry.id}`, {
      method: 'DELETE',
      headers: ownerHeaders,
    });
    await fetch(`${baseUrl}/api/owner/visitors/${visitorRes.entry.id}/permanent`, {
      method: 'DELETE',
      headers: ownerHeaders,
      body: JSON.stringify({ confirm: true }),
    });
  });

  it('creates complete ZIP + private cloud backup, verifies manifest/SHA-256, and excludes plaintext secrets', async () => {
    // Seed active visitor with locked note & photo
    const aliceEnter = await (
      await fetch(`${baseUrl}/api/visitors/enter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'AliceActive', nickname: 'Ali' }),
      })
    ).json();
    await fetch(`${baseUrl}/api/visitors/${aliceEnter.entry.id}/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-visitor-token': aliceEnter.visitorToken },
      body: JSON.stringify({
        visitorName: 'AliceActive',
        nickname: 'Ali',
        pages: [{ id: 'p1', content: 'Alice permanent memory', memory: 'Campus', callMe: 'Ali', wish: 'Shine', sticker: '✨' }],
        photo: `data:image/png;base64,${PNG_A_B64}`,
      }),
    });

    // Seed trashed visitor with photo
    const bobEnter = await (
      await fetch(`${baseUrl}/api/visitors/enter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'BobTrashed' }),
      })
    ).json();
    await fetch(`${baseUrl}/api/visitors/${bobEnter.entry.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-visitor-token': bobEnter.visitorToken },
      body: JSON.stringify({
        pages: [{ id: 'p1', content: 'Bob in trash', memory: '', callMe: '', wish: '', sticker: '' }],
        photo: `data:image/png;base64,${PNG_B_B64}`,
      }),
    });
    await fetch(`${baseUrl}/api/owner/visitors/${bobEnter.entry.id}`, {
      method: 'DELETE',
      headers: ownerHeaders,
    });

    // Upload owner cover photo & opening video
    await fetch(`${baseUrl}/api/owner/settings`, {
      method: 'PUT',
      headers: ownerHeaders,
      body: JSON.stringify({
        ownerName: 'VIJAYARAGAVAN',
        ownerPhotos: [{ id: 'c1', url: `data:image/png;base64,${PNG_A_B64}`, caption: 'Cover 1' }],
      }),
    });
    const vidRes = await fetch(`${baseUrl}/api/owner/video/mp4`, {
      method: 'POST',
      headers: { ...ownerHeaders, 'Content-Type': 'video/mp4' },
      body: Buffer.from('FAKE_MP4_HEADER_BYTES_0123456789'),
    });
    assert.equal(vidRes.status, 200);

    // Create private cloud backup
    const createRes = await fetch(`${baseUrl}/api/owner/backups`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ backupType: 'manual_cloud', triggerSource: 'manual_owner' }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const run = created.backupRun;
    assert.equal(run.status, 'completed');
    assert.equal(run.storageBucket, storage.buckets.backups);
    assert.match(run.storagePath, /^backups\/manual\/slambook-\d{4}-\d{2}-\d{2}-.+\.zip$/);
    assert.equal(run.visitorsActiveCount >= 1, true);
    assert.equal(run.visitorsTrashedCount >= 1, true);
    assert.equal(run.mediaCount >= 3, true);
    assert.match(run.archiveSha256, /^[a-f0-9]{64}$/);

    // Download ZIP from private cloud endpoint and inspect structure + checksums
    const dlRes = await fetch(`${baseUrl}/api/owner/backups/${run.id}/download`, {
      headers: { Authorization: ownerHeaders.Authorization },
    });
    assert.equal(dlRes.status, 200);
    const zipBuf = Buffer.from(await dlRes.arrayBuffer());
    assert.equal(sha256Hex(zipBuf), run.archiveSha256);

    const files = parseAndValidateZipArchive(zipBuf);
    const metadata = JSON.parse(files.get('metadata.json').toString('utf8'));
    const manifest = JSON.parse(files.get('manifest.json').toString('utf8'));
    const settingsJson = JSON.parse(files.get('data/settings.json').toString('utf8'));
    const visitorsJson = JSON.parse(files.get('data/visitors.json').toString('utf8'));
    const mediaJson = JSON.parse(files.get('data/media_assets.json').toString('utf8'));
    const secretsEnvelope = JSON.parse(files.get('secrets.enc.json').toString('utf8'));

    assert.equal(metadata.schemaVersion, '1.0.0');
    assert.equal(metadata.includesEncryptedSecrets, true);
    assert.equal(settingsJson.hmacSecret, undefined);
    assert.equal(settingsJson.pinHash, undefined);
    assert.equal(settingsJson.pinSalt, undefined);
    assert.ok(visitorsJson.some((v) => v.id === aliceEnter.entry.id && v.locked === true));
    assert.ok(visitorsJson.some((v) => v.id === bobEnter.entry.id && v.deletedAt !== null));
    assert.ok(mediaJson.some((m) => m.ownerScope === 'opening_video' && m.inArchive));
    assert.ok(mediaJson.some((m) => m.ownerScope === 'owner_cover' && m.inArchive));

    for (const item of manifest.files) {
      const f = files.get(item.path);
      assert.ok(f, `Manifest file missing: ${item.path}`);
      assert.equal(sha256Hex(f), item.sha256);
    }

    // Encrypted secrets envelope verifies with correct key and rejects wrong key
    const decrypted = decryptSecretsPayload(
      secretsEnvelope,
      process.env.BACKUP_ENCRYPTION_KEY,
      { backupId: metadata.backupId, backupSchema: metadata.backupSchema }
    );
    assert.ok(decrypted.hmacSecret.length >= 32);
    assert.throws(() =>
      decryptSecretsPayload(secretsEnvelope, 'wrong-passphrase', {
        backupId: metadata.backupId,
        backupSchema: metadata.backupSchema,
      })
    );
  });

  it('cleans up cloud upload if upload or post-upload verification fails', async () => {
    const origDownload = storage.download;
    const beforeCount = (await storage.list({ bucket: storage.buckets.backups })).length;

    // Upload succeeds, post-upload verification of the backup ZIP fails!
    storage.download = async (args) => {
      if (args.bucket === storage.buckets.backups) {
        throw new Error('Simulated cloud backup checksum mismatch after upload');
      }
      return origDownload(args);
    };

    try {
      const res = await fetch(`${baseUrl}/api/owner/backups`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ backupType: 'manual_cloud' }),
      });
      assert.equal(res.status, 500);
    } finally {
      storage.download = origDownload;
    }

    // Orphaned incomplete backup must be removed from bucket & recorded as failed
    const afterCount = (await storage.list({ bucket: storage.buckets.backups })).length;
    assert.equal(afterCount, beforeCount);
    const runs = await db.backups.listRecent(10);
    assert.equal(runs[0].status, 'failed');
    assert.match(runs[0].errorDetails, /checksum mismatch/i);
  });

  it('rejects corrupted archives, unsafe paths, missing media, and unmanifested entries', async () => {
    const exportRes = await fetch(`${baseUrl}/api/owner/backups/export`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ uploadToCloud: false }),
    });
    assert.equal(exportRes.status, 200);
    const goodZip = Buffer.from(await exportRes.arrayBuffer());

    // 1. Corrupt compressed payload bytes (fails deflate / CRC-32 / SHA-256 verification)
    const badZipPayload = Buffer.from(goodZip);
    badZipPayload[55] ^= 0xff;
    badZipPayload[65] ^= 0xff;
    const rBad = await fetch(`${baseUrl}/api/owner/restore/validate`, {
      method: 'POST',
      headers: { ...ownerHeaders, 'Content-Type': 'application/zip' },
      body: badZipPayload,
    });
    assert.equal(rBad.status, 400);

    // Also reject truncated / corrupted ZIP central directory
    const rTrunc = await fetch(`${baseUrl}/api/owner/restore/validate`, {
      method: 'POST',
      headers: { ...ownerHeaders, 'Content-Type': 'application/zip' },
      body: goodZip.subarray(0, goodZip.length - 10),
    });
    assert.equal(rTrunc.status, 400);

    // 2. Reject missing manifested media file
    const parsedMap = parseAndValidateZipArchive(goodZip);
    const mediaPath = [...parsedMap.keys()].find((k) => k.startsWith('media/'));
    assert.ok(mediaPath);
    const withoutMedia = buildZipArchive(
      [...parsedMap.entries()]
        .filter(([name]) => name !== mediaPath)
        .map(([name, data]) => ({ name, data }))
    );
    const rMissing = await fetch(`${baseUrl}/api/owner/restore/validate`, {
      method: 'POST',
      headers: { ...ownerHeaders, 'Content-Type': 'application/zip' },
      body: withoutMedia,
    });
    assert.equal(rMissing.status, 400);

    // 3. Reject unexpected extra unmanifested file
    const withExtra = buildZipArchive([
      ...[...parsedMap.entries()].map(([name, data]) => ({ name, data })),
      { name: 'unexpected.exe', data: Buffer.from('MZ') },
    ]);
    const rExtra = await fetch(`${baseUrl}/api/owner/restore/validate`, {
      method: 'POST',
      headers: { ...ownerHeaders, 'Content-Type': 'application/zip' },
      body: withExtra,
    });
    assert.equal(rExtra.status, 400);

    // 4. Reject path traversal construction
    assert.throws(() =>
      buildZipArchive([{ name: '../escape.txt', data: Buffer.from('bad') }])
    );
  });

  it('supports dry-run restore, non-overwriting duplicate skipping, partial failure recovery, and fresh-DB restore', async () => {
    // Export full backup from populated runtime A
    const exportRes = await fetch(`${baseUrl}/api/owner/backups/export`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ uploadToCloud: false }),
    });
    assert.equal(exportRes.status, 200);
    const backupZip = Buffer.from(await exportRes.arrayBuffer());
    const archiveSha = sha256Hex(backupZip);

    // Execute against SAME populated runtime -> dry run skips existing IDs without mutating!
    const drySame = await (
      await fetch(`${baseUrl}/api/owner/restore/validate`, {
        method: 'POST',
        headers: { ...ownerHeaders, 'Content-Type': 'application/zip' },
        body: backupZip,
      })
    ).json();
    assert.equal(drySame.valid, true);
    assert.equal(drySame.summary.visitorsToRestoreCount, 0);
    assert.equal(drySame.summary.visitorsSkippedCount >= 2, true);

    // Executing without confirm=true must reject with 400
    const noConfirmRes = await fetch(`${baseUrl}/api/owner/restore/execute`, {
      method: 'POST',
      headers: {
        ...ownerHeaders,
        'Content-Type': 'application/zip',
        'x-expected-archive-sha256': archiveSha,
      },
      body: backupZip,
    });
    assert.equal(noConfirmRes.status, 400);

    // Spin up fresh isolated runtime B containing a pre-existing visitor colliding by NAME with AliceActive!
    const targetDb = await createDatabaseLayer({
      nodeEnv: 'development',
      dbPath: path.join(TEMP_DIR, 'target.db'),
      databaseUrl: '',
    });
    const targetStorage = createStorageLayer({
      db: targetDb,
      nodeEnv: 'development',
      provider: 'local',
      localStorageRoot: path.join(TEMP_DIR, 'target-storage'),
    });
    const targetRuntime = await createServerApp({
      nodeEnv: 'development',
      db: targetDb,
      storage: targetStorage,
    });
    const targetStarted = await listenApp(targetRuntime);

    try {
      const tLogin = await (
        await fetch(`${targetStarted.baseUrl}/api/owner/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: 'dubai' }),
        })
      ).json();
      const tHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tLogin.token}`,
      };

      // Pre-create a different AliceActive record on target so restore must skip duplicate name without overwriting!
      const preAlice = await (
        await fetch(`${targetStarted.baseUrl}/api/visitors/enter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'AliceActive' }),
        })
      ).json();
      await fetch(`${targetStarted.baseUrl}/api/visitors/${preAlice.entry.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-visitor-token': preAlice.visitorToken },
        body: JSON.stringify({
          pages: [{ id: 'keep', content: 'DO NOT OVERWRITE EXISTING ALICE', memory: '', callMe: '', wish: '', sticker: '' }],
        }),
      });

      // Dry-run sees AliceActive skipped, BobTrashed queued for restore
      const dryTarget = await (
        await fetch(`${targetStarted.baseUrl}/api/owner/restore/validate`, {
          method: 'POST',
          headers: { ...tHeaders, 'Content-Type': 'application/zip' },
          body: backupZip,
        })
      ).json();
      assert.equal(dryTarget.valid, true);
      assert.equal(dryTarget.summary.visitorsSkippedCount, 1);
      assert.equal(dryTarget.summary.visitorsToRestoreCount >= 1, true);
      assert.equal(await targetDb.visitors.findByNormalizedName('bobtrashed', { includeDeleted: true }), null);

      // Simulate Stage 2 DB commit failure after Stage 1 uploaded media -> compensating cleanup + retryable state
      const origWithTx = targetDb.withTransaction;
      targetDb.withTransaction = async () => {
        throw new Error('Simulated Stage 2 DB failure during restore');
      };
      try {
        const failExec = await fetch(`${targetStarted.baseUrl}/api/owner/restore/execute`, {
          method: 'POST',
          headers: {
            ...tHeaders,
            'Content-Type': 'application/zip',
            'x-restore-confirm': 'true',
            'x-expected-archive-sha256': archiveSha,
          },
          body: backupZip,
        });
        assert.equal(failExec.status, 500);
      } finally {
        targetDb.withTransaction = origWithTx;
      }

      // Compensating cleanup must have wiped Stage 1 newly uploaded media files from target storage
      const afterFailStorageObjects = await targetStorage.list({ bucket: targetStorage.buckets.media });
      assert.equal(afterFailStorageObjects.length, 0);
      const runsAfterFail = await targetDb.restores.listRecent(5);
      assert.equal(runsAfterFail[0].status, 'failed');
      assert.equal(runsAfterFail[0].report.retryable, true);

      // Safe retry after transient DB issue succeeds cleanly!
      const okExec = await fetch(`${targetStarted.baseUrl}/api/owner/restore/execute`, {
        method: 'POST',
        headers: {
          ...tHeaders,
          'Content-Type': 'application/zip',
          'x-restore-confirm': 'true',
          'x-expected-archive-sha256': archiveSha,
          'x-restore-settings': 'true',
        },
        body: backupZip,
      });
      assert.equal(okExec.status, 200);
      const execData = await okExec.json();
      assert.equal(execData.restored, true);
      assert.equal(execData.summary.recordsSkipped, 1);
      assert.equal(execData.summary.recordsRestored >= 1, true);

      // Existing Alice was NOT overwritten
      const preservedAlice = await targetDb.visitors.findById(preAlice.entry.id);
      assert.equal(preservedAlice.pages[0].content, 'DO NOT OVERWRITE EXISTING ALICE');

      // Trashed Bob WAS restored with original deleted_at and photo asset
      const restoredBob = await targetDb.visitors.findByNormalizedName('bobtrashed', { includeDeleted: true });
      assert.ok(restoredBob);
      assert.ok(restoredBob.deletedAt);
      assert.ok(restoredBob.photoAssetId);
      const bobPhoto = await fetch(`${targetStarted.baseUrl}/api/media/${restoredBob.photoAssetId}`, {
        headers: { Authorization: tHeaders.Authorization },
      });
      assert.equal(bobPhoto.status, 200);
      assert.deepEqual(Buffer.from(await bobPhoto.arrayBuffer()), Buffer.from(PNG_B_B64, 'base64'));
    } finally {
      await new Promise((r) => targetStarted.server.close(r));
      await targetRuntime.close();
    }
  });

  it('enforces configurable backup retention policy and executes daily-backup CLI runner cleanly', async () => {
    // Seed 2 old completed cloud backup runs (> 40 days old) + 1 fresh run via daily runner
    for (let i = 0; i < 2; i++) {
      const oldCreated = await runtime.backup.createFullBackup({
        backupType: 'daily_automated',
        triggerSource: 'github_actions',
        uploadToCloud: true,
      });
      const oldIso = new Date(Date.now() - (45 + i) * 24 * 60 * 60 * 1000).toISOString();
      await db.query('UPDATE backup_runs SET started_at = $1, completed_at = $1 WHERE id = $2', [
        oldIso,
        oldCreated.backupRun.id,
      ]);
    }

    const cliOut = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['scripts/run-daily-backup.mjs'], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          LIVE_URL: baseUrl,
          SLAMBOOK_OWNER_PIN: 'dubai',
          BACKUP_RETENTION_DAYS: '30',
          BACKUP_MIN_KEEP: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => (stdout += d.toString()));
      child.stderr.on('data', (d) => (stderr += d.toString()));
      child.on('exit', (code) => {
        if (code === 0) resolve(stdout);
        else reject(new Error(`run-daily-backup exited with ${code}: ${stderr || stdout}`));
      });
    });

    assert.match(cliOut, /DAILY_BACKUP_SUCCEEDED/);
    const jsonPart = cliOut.slice(cliOut.indexOf('{'));
    const parsed = JSON.parse(jsonPart);
    assert.equal(parsed.status, 'completed');
    assert.equal(parsed.backupType, 'daily_automated');
    assert.equal(parsed.retention.prunedCount >= 2, true);
    assert.equal(parsed.retention.failedCount, 0);

    // Ensure at least keepLatest (1) cloud backup archive still exists in storage
    const remaining = await storage.list({ bucket: storage.buckets.backups });
    assert.equal(remaining.length >= 1, true);
  });
});
