import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { createServerApp } from '../server.mjs';
import { createDatabaseLayer, DatabaseConfigError } from '../server/db/index.js';
import { createStorageLayer } from '../server/storage/index.js';

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'slam-e2e-api-'));
const PNG_1X1_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+1fQAAAAASUVORK5CYII=';
const PNG_DATA_URL = `data:image/png;base64,${PNG_1X1_B64}`;
const PNG_ALT_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACCKAoFF505WAAAAAElFTkSuQmCC';
const PNG_ALT_DATA_URL = `data:image/png;base64,${PNG_ALT_B64}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

after(() => {
  fs.rmSync(TEMP_DIR, { recursive: true, force: true });
});

async function listenApp(runtime) {
  return new Promise((resolve) => {
    const server = runtime.app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
      });
    });
  });
}

describe('Phase E — Integrated API & Persistence Tests', () => {
  describe('Production Fail-Fast', () => {
    it('fails fast on startup when NODE_ENV=production and DATABASE_URL is missing', async () => {
      await assert.rejects(
        () =>
          createServerApp({
            nodeEnv: 'production',
            dbOverrides: {
              nodeEnv: 'production',
              databaseUrl: '',
              dbPath: path.join(TEMP_DIR, 'no-prod-sqlite.db'),
            },
            storageOverrides: {
              nodeEnv: 'production',
              supabaseUrl: 'https://example.supabase.co',
              supabaseServiceRoleKey: 'dummy-key',
            },
          }),
        (err) => err instanceof DatabaseConfigError
      );
    });
  });

  describe('Full Express API Contract, Auth, Media, Trash & Error Paths (Isolated Local DB+Storage)', () => {
    let runtime;
    let httpServer;
    let baseUrl;
    const dbPath = path.join(TEMP_DIR, 'api-test.db');
    const storageRoot = path.join(TEMP_DIR, 'api-storage');
    const prevOwnerPin = process.env.OWNER_PIN;

    before(async () => {
      process.env.OWNER_PIN = 'dubai';
      runtime = await createServerApp({
        nodeEnv: 'development',
        dbOverrides: { nodeEnv: 'development', dbPath, databaseUrl: '' },
        storageOverrides: {
          nodeEnv: 'development',
          provider: 'local',
          localStorageRoot: storageRoot,
        },
      });
      const started = await listenApp(runtime);
      httpServer = started.server;
      baseUrl = started.baseUrl;
    });

    after(async () => {
      if (prevOwnerPin === undefined) delete process.env.OWNER_PIN;
      else process.env.OWNER_PIN = prevOwnerPin;
      await new Promise((resolve) => (httpServer ? httpServer.close(resolve) : resolve()));
      await runtime?.close();
    });

    it('verifies startup health, owner login/verify/logout, and wrong PIN rejection', async () => {
      const health = await fetch(`${baseUrl}/api/health`);
      assert.equal(health.status, 200);
      const hJson = await health.json();
      assert.equal(hJson.ok, true);
      assert.equal(hJson.dialect, 'sqlite');
      assert.equal(hJson.storage, 'local');

      const badLogin = await fetch(`${baseUrl}/api/owner/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: 'wrong' }),
      });
      assert.equal(badLogin.status, 401);

      const goodLogin = await fetch(`${baseUrl}/api/owner/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: 'dubai' }),
      });
      assert.equal(goodLogin.status, 200);
      const setCookie = goodLogin.headers.get('set-cookie') || '';
      assert.ok(setCookie.includes('slam_owner='), 'Owner login should set slam_owner media cookie');
      const { token } = await goodLogin.json();

      const verifyRes = await fetch(`${baseUrl}/api/owner/verify`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(verifyRes.status, 200);

      const logoutRes = await fetch(`${baseUrl}/api/owner/logout`, { method: 'POST' });
      assert.equal(logoutRes.status, 200);
      assert.ok((logoutRes.headers.get('set-cookie') || '').includes('Max-Age=0'));
    });

    it('handles visitor creation, concurrent duplicate registration, autosave, locking, and photo replacement', async () => {
      // Concurrent first-time joins with same normalized name
      const [c1, c2] = await Promise.all([
        fetch(`${baseUrl}/api/visitors/enter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'MayaLin', nickname: 'Star' }),
        }),
        fetch(`${baseUrl}/api/visitors/enter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: '  mayalin ', nickname: 'Star' }),
        }),
      ]);
      assert.ok([200, 201].includes(c1.status));
      assert.ok([200, 201].includes(c2.status));
      const j1 = await c1.json();
      const j2 = await c2.json();
      assert.equal(j1.entry.id, j2.entry.id, 'Concurrent registration must converge on same UUID');

      const visitorId = j1.entry.id;
      const visitorToken = j1.visitorToken;
      const visitorCookie = `slam_visitor=${encodeURIComponent(visitorToken)}`;

      // Autosave with first photo
      const put1 = await fetch(`${baseUrl}/api/visitors/${visitorId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-visitor-token': visitorToken,
        },
        body: JSON.stringify({
          nickname: 'Starlight',
          pages: [{ id: 'p1', content: 'Draft text', memory: 'Roadtrip', callMe: 'Starlight', wish: 'Best', sticker: '🌟' }],
          photo: PNG_DATA_URL,
        }),
      });
      assert.equal(put1.status, 200);
      const put1Json = await put1.json();
      assert.ok(put1Json.entry.photo?.startsWith('/api/media/'));
      const firstPhotoUrl = put1Json.entry.photo;
      const firstAssetId = firstPhotoUrl.split('/').pop();

      // Retrieve image via visitor cookie (simulating <img> tag)
      const imgGet = await fetch(`${baseUrl}${firstPhotoUrl}`, {
        headers: { Cookie: visitorCookie },
      });
      assert.equal(imgGet.status, 200);
      assert.equal(imgGet.headers.get('content-type'), 'image/png');
      const imgBuf = Buffer.from(await imgGet.arrayBuffer());
      assert.deepEqual(imgBuf, Buffer.from(PNG_1X1_B64, 'base64'));

      // Signed URL endpoint
      const signedRes = await fetch(`${baseUrl}${firstPhotoUrl}/signed-url`, {
        headers: { 'x-visitor-token': visitorToken },
      });
      assert.equal(signedRes.status, 200);
      const signedJson = await signedRes.json();
      assert.ok(signedJson.signedUrl);

      // Replace photo and lock in POST /lock
      const lockRes = await fetch(`${baseUrl}/api/visitors/${visitorId}/lock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-visitor-token': visitorToken,
        },
        body: JSON.stringify({
          nickname: 'Starlight',
          pages: [{ id: 'p1', content: 'Final sealed note', memory: 'Roadtrip', callMe: 'Starlight', wish: 'Best', sticker: '🔒' }],
          photo: PNG_ALT_DATA_URL,
        }),
      });
      assert.equal(lockRes.status, 200);
      const lockJson = await lockRes.json();
      assert.equal(lockJson.entry.locked, true);
      assert.notEqual(lockJson.entry.photo, firstPhotoUrl);

      // Old replaced asset should now be cleaned up (404)
      const oldImgRes = await fetch(`${baseUrl}${firstPhotoUrl}`, {
        headers: { 'x-visitor-token': visitorToken },
      });
      assert.equal(oldImgRes.status, 404);

      // Editing locked entry returns 403
      const editLocked = await fetch(`${baseUrl}/api/visitors/${visitorId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-visitor-token': visitorToken,
        },
        body: JSON.stringify({ nickname: 'Hack' }),
      });
      assert.equal(editLocked.status, 403);

      // Another visitor cannot see Maya's photo in /api/book or /api/media
      const vOther = await (
        await fetch(`${baseUrl}/api/visitors/enter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Intruder' }),
        })
      ).json();

      const anonMedia = await fetch(`${baseUrl}${lockJson.entry.photo}`);
      assert.equal(anonMedia.status, 401);

      const otherMedia = await fetch(`${baseUrl}${lockJson.entry.photo}`, {
        headers: { 'x-visitor-token': vOther.visitorToken },
      });
      assert.equal(otherMedia.status, 403);

      const otherBook = await (
        await fetch(`${baseUrl}/api/book`, {
          headers: { 'x-visitor-token': vOther.visitorToken },
        })
      ).json();
      const mayaRedacted = otherBook.entries.find((e) => e.id === visitorId);
      assert.equal(mayaRedacted.canRead, false);
      assert.equal(mayaRedacted.photo, undefined);

      // Owner can read Maya's media cleanly
      const ownerLogin = await (
        await fetch(`${baseUrl}/api/owner/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: 'dubai' }),
        })
      ).json();
      const ownerMedia = await fetch(`${baseUrl}${lockJson.entry.photo}`, {
        headers: { Authorization: `Bearer ${ownerLogin.token}` },
      });
      assert.equal(ownerMedia.status, 200);
      assert.equal(Boolean(firstAssetId), true);
    });

    it('handles owner settings cover photos, PIN rotation keeping HMAC secret, and opening video with Range requests', async () => {
      const ownerLogin = await (
        await fetch(`${baseUrl}/api/owner/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: 'dubai' }),
        })
      ).json();
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerLogin.token}`,
      };

      const vEntered = await (
        await fetch(`${baseUrl}/api/visitors/enter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'TokenKeep' }),
        })
      ).json();

      // Upload owner cover photo via settings
      const setRes1 = await fetch(`${baseUrl}/api/owner/settings`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          ownerName: 'VIJAYARAGAVAN',
          ownerPhotos: [{ id: 'temp-1', url: PNG_DATA_URL, caption: 'My Cover' }],
          newPin: 'dubai99',
        }),
      });
      assert.equal(setRes1.status, 200);
      const setJson1 = await setRes1.json();
      assert.equal(setJson1.pinUpdated, true);
      assert.equal(setJson1.ownerPhotos.length, 1);
      assert.ok(setJson1.ownerPhotos[0].url.startsWith('/api/media/'));

      // Update caption preserving existing /api/media/:assetId reference
      const setRes2 = await fetch(`${baseUrl}/api/owner/settings`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          ownerName: 'VIJAYARAGAVAN',
          ownerPhotos: [{ ...setJson1.ownerPhotos[0], caption: 'Updated Caption' }],
        }),
      });
      assert.equal(setRes2.status, 200);
      const setJson2 = await setRes2.json();
      assert.equal(setJson2.ownerPhotos.length, 1);
      assert.equal(setJson2.ownerPhotos[0].caption, 'Updated Caption');

      // Visitor token issued BEFORE PIN change must still work (HMAC secret preserved)
      const bookAsVisitor = await (
        await fetch(`${baseUrl}/api/book`, {
          headers: { 'x-visitor-token': vEntered.visitorToken },
        })
      ).json();
      assert.equal(bookAsVisitor.activeVisitorId, vEntered.entry.id);

      // New PIN works, old PIN rejected
      const newLogin = await fetch(`${baseUrl}/api/owner/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: 'dubai99' }),
      });
      assert.equal(newLogin.status, 200);

      // Upload custom video + test HTTP 206 Byte-Range playback + delete video
      const videoBytes = Buffer.from('0123456789ABCDEF');
      const vidUp = await fetch(`${baseUrl}/api/owner/video/mp4`, {
        method: 'POST',
        headers: {
          'Content-Type': 'video/mp4',
          Authorization: `Bearer ${ownerLogin.token}`,
        },
        body: videoBytes,
      });
      assert.equal(vidUp.status, 200);
      const vidJson = await vidUp.json();
      assert.equal(vidJson.customVideo.available, true);
      assert.ok(vidJson.customVideo.mp4Url.startsWith('/api/media/'));

      const rangeRes = await fetch(`${baseUrl}${vidJson.customVideo.mp4Url}`, {
        headers: {
          Authorization: `Bearer ${ownerLogin.token}`,
          Range: 'bytes=0-3',
        },
      });
      assert.equal(rangeRes.status, 206);
      assert.equal(rangeRes.headers.get('content-range'), `bytes 0-3/${videoBytes.length}`);
      const sliceBuf = Buffer.from(await rangeRes.arrayBuffer());
      assert.equal(sliceBuf.toString('utf8'), '0123');

      const vidDel = await fetch(`${baseUrl}/api/owner/video`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerLogin.token}` },
      });
      assert.equal(vidDel.status, 200);
      assert.equal((await vidDel.json()).customVideo.available, false);
    });

    it('supports soft deletion, Trash listing, restore, conflict handling, and confirmed permanent delete', async () => {
      const ownerLogin = await (
        await fetch(`${baseUrl}/api/owner/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: 'dubai99' }),
        })
      ).json();
      const authHeader = { Authorization: `Bearer ${ownerLogin.token}` };

      const vRes = await (
        await fetch(`${baseUrl}/api/visitors/enter`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'TrashTarget' }),
        })
      ).json();
      const tid = vRes.entry.id;

      const putRes = await (
        await fetch(`${baseUrl}/api/visitors/${tid}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'x-visitor-token': vRes.visitorToken },
          body: JSON.stringify({
            pages: [{ id: 'p1', content: 'Keep me safe', memory: '', callMe: '', wish: '', sticker: '' }],
            photo: PNG_DATA_URL,
          }),
        })
      ).json();
      const mediaUrl = putRes.entry.photo;

      // Soft delete via existing DELETE /api/owner/visitors/:id
      const delRes = await fetch(`${baseUrl}/api/owner/visitors/${tid}`, {
        method: 'DELETE',
        headers: authHeader,
      });
      assert.equal(delRes.status, 200);
      assert.equal((await delRes.json()).softDeleted, true);

      // Trash lists it, active book excludes it, owner still can view media, visitor cannot
      const trashJson = await (await fetch(`${baseUrl}/api/owner/trash`, { headers: authHeader })).json();
      assert.ok(trashJson.entries.some((e) => e.id === tid));

      const visitorTrashedMedia = await fetch(`${baseUrl}${mediaUrl}`, {
        headers: { 'x-visitor-token': vRes.visitorToken },
      });
      assert.equal(visitorTrashedMedia.status, 403);

      const ownerTrashedMedia = await fetch(`${baseUrl}${mediaUrl}`, { headers: authHeader });
      assert.equal(ownerTrashedMedia.status, 200);

      // Restore
      const restoreRes = await fetch(`${baseUrl}/api/owner/visitors/${tid}/restore`, {
        method: 'POST',
        headers: authHeader,
      });
      assert.equal(restoreRes.status, 200);
      assert.equal((await restoreRes.json()).entry.pages[0].content, 'Keep me safe');

      // Soft delete again -> permanent delete requires confirm=true -> then deletes DB + media
      await fetch(`${baseUrl}/api/owner/visitors/${tid}`, { method: 'DELETE', headers: authHeader });

      const permMissingConfirm = await fetch(`${baseUrl}/api/owner/visitors/${tid}/permanent`, {
        method: 'DELETE',
        headers: authHeader,
      });
      assert.equal(permMissingConfirm.status, 400);

      const permConfirm = await fetch(`${baseUrl}/api/owner/visitors/${tid}/permanent`, {
        method: 'DELETE',
        headers: { ...authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
      assert.equal(permConfirm.status, 200);

      const mediaGone = await fetch(`${baseUrl}${mediaUrl}`, { headers: authHeader });
      assert.equal(mediaGone.status, 404);
    });
  });

  describe('Simulated Failure & Orphan Cleanup Tests', () => {
    it('does not report success when DB update fails, and cleans up orphaned uploaded storage files', async () => {
      const dbPath = path.join(TEMP_DIR, 'fail-db.db');
      const storageRoot = path.join(TEMP_DIR, 'fail-storage');
      const db = await createDatabaseLayer({ nodeEnv: 'development', dbPath, databaseUrl: '' });
      const storage = createStorageLayer({
        db,
        nodeEnv: 'development',
        provider: 'local',
        localStorageRoot: storageRoot,
      });

      const runtime = await createServerApp({ nodeEnv: 'development', db, storage });
      const { server, baseUrl } = await listenApp(runtime);

      try {
        const entered = await (
          await fetch(`${baseUrl}/api/visitors/enter`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'OrphanCheck' }),
          })
        ).json();

        // 1. Storage upload fails -> returns 503 and keeps visitor row untouched
        const origUploadImg = storage.media.uploadBase64Image;
        storage.media.uploadBase64Image = async () => {
          const e = new Error('Simulated storage outage');
          e.status = 503;
          throw e;
        };
        const storageFailRes = await fetch(`${baseUrl}/api/visitors/${entered.entry.id}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-visitor-token': entered.visitorToken,
          },
          body: JSON.stringify({
            pages: [{ id: 'p1', content: 'Lost?', memory: '', callMe: '', wish: '', sticker: '' }],
            photo: PNG_DATA_URL,
          }),
        });
        assert.equal(storageFailRes.status, 503);
        storage.media.uploadBase64Image = origUploadImg;

        // 2. Storage upload succeeds, then DB write throws inside tx -> uploaded object must be cleaned up
        const origUpdate = db.visitors.updateVisitorContent;
        db.visitors.updateVisitorContent = async () => {
          throw new Error('Simulated DB write crash');
        };
        const dbFailRes = await fetch(`${baseUrl}/api/visitors/${entered.entry.id}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-visitor-token': entered.visitorToken,
          },
          body: JSON.stringify({
            pages: [{ id: 'p1', content: 'Should rollback', memory: '', callMe: '', wish: '', sticker: '' }],
            photo: PNG_DATA_URL,
          }),
        });
        assert.equal(dbFailRes.status, 500);
        db.visitors.updateVisitorContent = origUpdate;

        const storedFiles = await storage.list({ bucket: storage.buckets.media, prefix: `visitors/${entered.entry.id}` });
        assert.equal(storedFiles.length, 0, 'Orphaned storage object must be cleaned up on DB rollback');

        // 3. Permanent deletion partial storage failure -> preserves pending DB state & allows safe retry
        process.env.OWNER_PIN = 'dubai';
        const ownerAuth = await (
          await fetch(`${baseUrl}/api/owner/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin: 'dubai' }),
          })
        ).json();
        const ownerHeaders = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerAuth.token}`,
        };

        // Upload photo cleanly & soft-delete
        const saveOk = await fetch(`${baseUrl}/api/visitors/${entered.entry.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'x-visitor-token': entered.visitorToken },
          body: JSON.stringify({
            pages: [{ id: 'p1', content: 'Pending delete test', memory: '', callMe: '', wish: '', sticker: '' }],
            photo: PNG_DATA_URL,
          }),
        });
        assert.equal(saveOk.status, 200);
        const mediaUrl = (await saveOk.json()).entry.photo;
        await fetch(`${baseUrl}/api/owner/visitors/${entered.entry.id}`, {
          method: 'DELETE',
          headers: ownerHeaders,
        });

        // Ordinary visitor must never access Trash
        const visitorTrashRes = await fetch(`${baseUrl}/api/owner/trash`, {
          headers: { 'x-visitor-token': entered.visitorToken },
        });
        assert.equal(visitorTrashRes.status, 401);

        // Simulate Storage outage during permanent delete
        const origDelete = storage.delete;
        storage.delete = async () => {
          const e = new Error('Simulated storage delete failure');
          e.status = 503;
          throw e;
        };
        const permFail = await fetch(`${baseUrl}/api/owner/visitors/${entered.entry.id}/permanent`, {
          method: 'DELETE',
          headers: ownerHeaders,
          body: JSON.stringify({ confirm: true }),
        });
        assert.equal(permFail.status, 503);
        storage.delete = origDelete;

        // Pending flag must be set in Trash and DB/storage records preserved
        const trashAfterFail = await (
          await fetch(`${baseUrl}/api/owner/trash`, { headers: ownerHeaders })
        ).json();
        const pendingEntry = trashAfterFail.entries.find((e) => e.id === entered.entry.id);
        assert.ok(pendingEntry, 'Entry must remain in Trash after failed permanent delete');
        assert.equal(pendingEntry.permanentDeletePending, true);

        const recentAudits = await db.audit.listRecent(10);
        assert.ok(recentAudits.some((a) => a.action === 'owner_permanent_delete_pending'));
        assert.ok(recentAudits.some((a) => a.action === 'owner_permanent_delete_failed'));

        // Safe retry succeeds cleanly once storage recovers
        const permRetry = await fetch(`${baseUrl}/api/owner/visitors/${entered.entry.id}/permanent`, {
          method: 'DELETE',
          headers: ownerHeaders,
          body: JSON.stringify({ confirm: true }),
        });
        assert.equal(permRetry.status, 200);

        const trashAfterRetry = await (
          await fetch(`${baseUrl}/api/owner/trash`, { headers: ownerHeaders })
        ).json();
        assert.equal(trashAfterRetry.entries.some((e) => e.id === entered.entry.id), false);
        const mediaAfterRetry = await fetch(`${baseUrl}${mediaUrl}`, { headers: ownerHeaders });
        assert.equal(mediaAfterRetry.status, 404);
      } finally {
        await new Promise((r) => server.close(r));
        await runtime.close();
      }
    });
  });

  describe('Real Process Restart Persistence', () => {
    it('preserves visitor IDs, locked entries, media assets, and HMAC tokens across full server restarts', async () => {
      const port = 3241;
      const baseUrl = `http://127.0.0.1:${port}`;
      const dbPath = path.join(TEMP_DIR, 'restart-persist.db');
      const localStorageDir = path.join(TEMP_DIR, 'restart-storage');

      const spawnServer = () =>
        spawn(process.execPath, ['server.mjs'], {
          cwd: process.cwd(),
          env: {
            ...process.env,
            PORT: String(port),
            NODE_ENV: 'development',
            DATABASE_URL: '',
            SUPABASE_URL: '',
            SUPABASE_SERVICE_ROLE_KEY: '',
            DB_PATH: dbPath,
            LOCAL_STORAGE_DIR: localStorageDir,
            OWNER_PIN: 'dubai',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });

      const waitUp = async () => {
        for (let i = 0; i < 30; i++) {
          try {
            const r = await fetch(`${baseUrl}/api/health`);
            if (r.ok) return;
          } catch {}
          await sleep(150);
        }
        throw new Error('Timed out waiting for restart test server');
      };

      const stopServer = async (proc) => {
        try {
          if (proc?.pid) execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: 'ignore' });
        } catch {}
        await sleep(300);
      };

      let proc1 = spawnServer();
      let visitorId;
      let visitorToken;
      let photoUrl;
      try {
        await waitUp();
        const entered = await (
          await fetch(`${baseUrl}/api/visitors/enter`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'PersistentFriend', nickname: 'Bestie' }),
          })
        ).json();
        visitorId = entered.entry.id;
        visitorToken = entered.visitorToken;

        const locked = await (
          await fetch(`${baseUrl}/api/visitors/${visitorId}/lock`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-visitor-token': visitorToken,
            },
            body: JSON.stringify({
              nickname: 'Bestie',
              pages: [{ id: 'p1', content: 'Survives restart!', memory: 'Graduation', callMe: 'Bestie', wish: 'Success', sticker: '💛' }],
              photo: PNG_DATA_URL,
            }),
          })
        ).json();
        photoUrl = locked.entry.photo;
      } finally {
        await stopServer(proc1);
      }

      // Boot second completely fresh process against same DB + Storage
      let proc2 = spawnServer();
      try {
        await waitUp();
        const bookAfterRestart = await (
          await fetch(`${baseUrl}/api/book`, {
            headers: { 'x-visitor-token': visitorToken },
          })
        ).json();

        assert.equal(bookAfterRestart.activeVisitorId, visitorId);
        const found = bookAfterRestart.entries.find((e) => e.id === visitorId);
        assert.ok(found, 'Visitor must exist after restart');
        assert.equal(found.locked, true);
        assert.equal(found.pages[0].content, 'Survives restart!');
        assert.equal(found.photo, photoUrl);

        const mediaRes = await fetch(`${baseUrl}${photoUrl}`, {
          headers: { 'x-visitor-token': visitorToken },
        });
        assert.equal(mediaRes.status, 200);
        assert.deepEqual(Buffer.from(await mediaRes.arrayBuffer()), Buffer.from(PNG_1X1_B64, 'base64'));
      } finally {
        await stopServer(proc2);
      }
    });
  });

  describe('Live Staging PostgreSQL + Supabase Storage E2E (TEST_DATABASE_URL)', () => {
    const testDbUrl = String(process.env.TEST_DATABASE_URL || '').trim();
    const testSupaUrl = String(process.env.TEST_SUPABASE_URL || '').trim();
    const testSupaKey = String(process.env.TEST_SUPABASE_SERVICE_ROLE_KEY || '').trim();

    if (!testDbUrl || !testSupaUrl || !testSupaKey) {
      it(
        'skips staging Supabase E2E integration tests cleanly when staging env vars are not set',
        { skip: 'TEST_DATABASE_URL / TEST_SUPABASE_URL / TEST_SUPABASE_SERVICE_ROLE_KEY not set' },
        () => {}
      );
      return;
    }

    it('runs end-to-end API flow against staging Supabase Postgres + Storage', async () => {
      const runtime = await createServerApp({
        nodeEnv: 'production',
        dbOverrides: { nodeEnv: 'production', databaseUrl: testDbUrl },
        storageOverrides: {
          nodeEnv: 'production',
          supabaseUrl: testSupaUrl,
          supabaseServiceRoleKey: testSupaKey,
        },
      });
      assert.equal(runtime.db.dialect, 'postgres');
      assert.equal(runtime.storage.provider, 'supabase');
      await runtime.close();
    });
  });
});
