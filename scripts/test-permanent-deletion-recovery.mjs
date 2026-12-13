import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createServerApp } from '../server.mjs';
import { createDatabaseLayer } from '../server/db/index.js';
import { createStorageLayer, sha256Hex } from '../server/storage/index.js';

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'slam-f1-perm-del-'));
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

describe('Phase F.1 — Recoverable Permanent Deletion & Partial Failure States', () => {
  let db;
  let storage;
  let runtime;
  let httpServer;
  let baseUrl;
  let ownerHeaders;
  const prevPin = process.env.OWNER_PIN;

  before(async () => {
    process.env.OWNER_PIN = 'dubai';
    db = await createDatabaseLayer({
      nodeEnv: 'development',
      dbPath: path.join(TEMP_DIR, 'f1.db'),
      databaseUrl: '',
    });
    storage = createStorageLayer({
      db,
      nodeEnv: 'development',
      provider: 'local',
      localStorageRoot: path.join(TEMP_DIR, 'f1-storage'),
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
    await new Promise((r) => (httpServer ? httpServer.close(r) : r()));
    await runtime?.close();
  });

  async function seedVisitorWithTwoMedia(name) {
    const entered = await (
      await fetch(`${baseUrl}/api/visitors/enter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
    ).json();
    const visitorId = entered.entry.id;

    // Upload M1 via normal visitor API
    const put1 = await (
      await fetch(`${baseUrl}/api/visitors/${visitorId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-visitor-token': entered.visitorToken },
        body: JSON.stringify({
          pages: [{ id: 'p1', content: `Note by ${name}`, memory: '', callMe: '', wish: '', sticker: '' }],
          photo: `data:image/png;base64,${PNG_A_B64}`,
        }),
      })
    ).json();
    const m1Id = put1.entry.photo.split('/').pop();

    // Attach second distinct media object M2 for the same visitor to test partial multi-object deletion
    const bufB = Buffer.from(PNG_B_B64, 'base64');
    const m2Id = crypto.randomUUID();
    const m2Path = `visitors/${visitorId}/${m2Id}.png`;
    await storage.upload({
      bucket: storage.buckets.media,
      path: m2Path,
      body: bufB,
      contentType: 'image/png',
    });
    const m2 = await db.media.createMedia({
      id: m2Id,
      ownerScope: 'visitor',
      visitorId,
      storageBucket: storage.buckets.media,
      storagePath: m2Path,
      mimeType: 'image/png',
      byteSize: bufB.length,
      sha256: sha256Hex(bufB),
    });

    await fetch(`${baseUrl}/api/owner/visitors/${visitorId}`, {
      method: 'DELETE',
      headers: ownerHeaders,
    });

    return { visitorId, visitorToken: entered.visitorToken, m1Id, m2Id: m2.id, m2Path };
  }

  it('preserves DB records when storage fails before deleting any object, then recovers cleanly', async () => {
    const { visitorId, m1Id, m2Id } = await seedVisitorWithTwoMedia('FailBeforeAny');
    const origDelete = storage.delete;

    storage.delete = async () => {
      const e = new Error('Storage completely unreachable');
      e.status = 503;
      throw e;
    };

    try {
      const res = await fetch(`${baseUrl}/api/owner/visitors/${visitorId}/permanent`, {
        method: 'DELETE',
        headers: ownerHeaders,
        body: JSON.stringify({ confirm: true }),
      });
      assert.equal(res.status, 503);
    } finally {
      storage.delete = origDelete;
    }

    // Confirm zero DB rows removed and per-asset failure states recorded
    const visitorRow = await db.visitors.findById(visitorId, { includeDeleted: true });
    assert.ok(visitorRow, 'Visitor record must remain intact');
    const assets = await db.media.listVisitorMedia(visitorId, { includeDeleted: true });
    assert.equal(assets.length, 2);
    assert.ok(assets.every((a) => a.deletionState === 'delete_failed'));
    assert.ok(assets.every((a) => /Storage completely unreachable/.test(a.deletionError || '')));

    const trash = await (await fetch(`${baseUrl}/api/owner/trash`, { headers: ownerHeaders })).json();
    const entry = trash.entries.find((e) => e.id === visitorId);
    assert.equal(entry.permanentDeletePending, true);
    assert.equal(entry.hasDeletedMedia, false);

    // Since no media was deleted from storage, ordinary restore verifies SHA-256 and succeeds
    const restoreRes = await fetch(`${baseUrl}/api/owner/visitors/${visitorId}/restore`, {
      method: 'POST',
      headers: ownerHeaders,
    });
    assert.equal(restoreRes.status, 200);

    const restoredM1 = await db.media.findById(m1Id, { includeDeleted: true });
    const restoredM2 = await db.media.findById(m2Id, { includeDeleted: true });
    assert.equal(restoredM1.deletionState, 'restored_verified');
    assert.equal(restoredM2.deletionState, 'restored_verified');
    assert.equal(restoredM1.deletedAt, null);
  });

  it('tracks partial storage deletion, blocks ordinary restore, and allows restore after verified media recovery', async () => {
    const { visitorId, m1Id, m2Id, m2Path } = await seedVisitorWithTwoMedia('PartialDeleteRecover');
    const m1 = await db.media.findById(m1Id, { includeDeleted: true });
    const origDelete = storage.delete;

    // Allow deletion of M1 to succeed physically, then fail on M2
    storage.delete = async (args) => {
      if (args.path === m2Path) {
        const e = new Error('Simulated timeout on second object');
        e.status = 503;
        throw e;
      }
      return origDelete(args);
    };

    try {
      const res = await fetch(`${baseUrl}/api/owner/visitors/${visitorId}/permanent`, {
        method: 'DELETE',
        headers: ownerHeaders,
        body: JSON.stringify({ confirm: true }),
      });
      assert.equal(res.status, 503);
    } finally {
      storage.delete = origDelete;
    }

    // M1 must be gone from storage & marked storage_deleted; M2 still in storage & marked delete_failed
    assert.equal(await storage.exists({ bucket: m1.storageBucket, path: m1.storagePath }), false);
    assert.equal(await storage.exists({ bucket: m1.storageBucket, path: m2Path }), true);

    const m1After = await db.media.findById(m1Id, { includeDeleted: true });
    const m2After = await db.media.findById(m2Id, { includeDeleted: true });
    assert.equal(m1After.deletionState, 'storage_deleted');
    assert.equal(m2After.deletionState, 'delete_failed');
    assert.ok(await db.visitors.findById(visitorId, { includeDeleted: true }), 'Visitor DB row preserved');

    // Ordinary single & bulk restore must refuse while M1 is missing (409 / conflict)
    const blockedRestore = await fetch(`${baseUrl}/api/owner/visitors/${visitorId}/restore`, {
      method: 'POST',
      headers: ownerHeaders,
    });
    assert.equal(blockedRestore.status, 409);

    const blockedBulk = await (
      await fetch(`${baseUrl}/api/owner/visitors/restore-bulk`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ ids: [visitorId] }),
      })
    ).json();
    assert.equal(blockedBulk.restored.length, 0);
    assert.equal(blockedBulk.conflicts.length, 1);

    // Corrupted backup bytes must fail SHA-256 verification during recover-media
    const badRecover = await fetch(`${baseUrl}/api/owner/visitors/${visitorId}/recover-media`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ assetId: m1Id, dataBase64: PNG_B_B64 }),
    });
    assert.equal(badRecover.status >= 400, true);
    assert.equal((await db.media.findById(m1Id, { includeDeleted: true })).deletionState, 'storage_deleted');

    // Verified backup bytes pass SHA-256 check, restore storage object, and mark restored_verified
    const goodRecover = await fetch(`${baseUrl}/api/owner/visitors/${visitorId}/recover-media`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ assetId: m1Id, dataBase64: PNG_A_B64 }),
    });
    assert.equal(goodRecover.status, 200);
    assert.equal((await db.media.findById(m1Id, { includeDeleted: true })).deletionState, 'restored_verified');

    // Now visitor restore succeeds cleanly and media endpoint returns original image
    const okRestore = await fetch(`${baseUrl}/api/owner/visitors/${visitorId}/restore`, {
      method: 'POST',
      headers: ownerHeaders,
    });
    assert.equal(okRestore.status, 200);
    const imgRes = await fetch(`${baseUrl}/api/media/${m1Id}`, { headers: ownerHeaders });
    assert.equal(imgRes.status, 200);
    assert.deepEqual(Buffer.from(await imgRes.arrayBuffer()), Buffer.from(PNG_A_B64, 'base64'));
  });

  it('supports idempotent retry after partial storage failure, DB cleanup failure, and repeated post-completion retries', async () => {
    const { visitorId, m1Id, m2Path } = await seedVisitorWithTwoMedia('RetryAndDbFail');
    const origDelete = storage.delete;

    // Step 1: Partial failure (M1 deleted, M2 fails)
    storage.delete = async (args) => {
      if (args.path === m2Path) {
        const e = new Error('Storage M2 transient failure');
        e.status = 503;
        throw e;
      }
      return origDelete(args);
    };
    try {
      const r1 = await fetch(`${baseUrl}/api/owner/visitors/${visitorId}/permanent`, {
        method: 'DELETE',
        headers: ownerHeaders,
        body: JSON.stringify({ confirm: true }),
      });
      assert.equal(r1.status, 503);
    } finally {
      storage.delete = origDelete;
    }

    // Step 2: Simulate DB cleanup failure AFTER Storage deletion of M2 succeeds!
    const origPermDelVisitor = db.visitors.permanentlyDeleteVisitor;
    db.visitors.permanentlyDeleteVisitor = async () => {
      throw new Error('Simulated DB cleanup failure after storage delete');
    };
    try {
      const r2 = await fetch(`${baseUrl}/api/owner/visitors/${visitorId}/permanent`, {
        method: 'DELETE',
        headers: ownerHeaders,
        body: JSON.stringify({ confirm: true }),
      });
      assert.equal(r2.status, 500);
    } finally {
      db.visitors.permanentlyDeleteVisitor = origPermDelVisitor;
    }

    // Visitor + both media rows (now both storage_deleted) must still be preserved in DB!
    assert.ok(await db.visitors.findById(visitorId, { includeDeleted: true }));
    const afterDbFailAssets = await db.media.listVisitorMedia(visitorId, { includeDeleted: true });
    assert.equal(afterDbFailAssets.length, 2);
    assert.ok(afterDbFailAssets.every((a) => a.deletionState === 'storage_deleted'));

    // Step 3: Safe retry completes DB cleanup without failing on already-deleted storage objects
    const r3 = await fetch(`${baseUrl}/api/owner/visitors/${visitorId}/permanent`, {
      method: 'DELETE',
      headers: ownerHeaders,
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(r3.status, 200);
    assert.equal((await r3.json()).permanentlyDeleted, true);
    assert.equal(await db.visitors.findById(visitorId, { includeDeleted: true }), null);
    assert.equal((await db.media.listVisitorMedia(visitorId, { includeDeleted: true })).length, 0);

    // Step 4: Repeated retry after successful completion is idempotent (200) while unknown UUID stays 404
    const r4 = await fetch(`${baseUrl}/api/owner/visitors/${visitorId}/permanent`, {
      method: 'DELETE',
      headers: ownerHeaders,
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(r4.status, 200);
    assert.equal((await r4.json()).alreadyCompleted, true);

    const unknownRes = await fetch(`${baseUrl}/api/owner/visitors/${crypto.randomUUID()}/permanent`, {
      method: 'DELETE',
      headers: ownerHeaders,
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(unknownRes.status, 404);

    // Verify full audit log trail
    const audits = await db.audit.listRecent(100);
    const visitorAudits = audits.filter((a) => a.targetId === visitorId).map((a) => a.action);
    assert.ok(visitorAudits.includes('owner_permanent_delete_pending'));
    assert.ok(visitorAudits.includes('owner_permanent_delete_failed'));
    assert.ok(visitorAudits.includes('owner_permanent_delete_retried'));
    assert.ok(visitorAudits.includes('owner_permanent_delete'));
    assert.equal(Boolean(m1Id), true);
  });
});
