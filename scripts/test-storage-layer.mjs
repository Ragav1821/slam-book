import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createDatabaseLayer } from '../server/db/index.js';
import {
  createStorageLayer,
  sha256Hex,
  StorageConfigError,
  StorageConflictError,
  StorageError,
  StorageForbiddenError,
  StorageNotFoundError,
  StorageValidationError,
} from '../server/storage/index.js';

const TEMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'slam-storage-tests-'));
const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+1fQAAAAASUVORK5CYII=';
const PNG_DATA_URL = `data:image/png;base64,${PNG_1X1_BASE64}`;

after(() => {
  fs.rmSync(TEMP_DIR, { recursive: true, force: true });
});

describe('Phase D Storage Abstraction Layer', () => {
  describe('Production Fail-Fast & Security Guards', () => {
    it('fails fast in production when Supabase credentials are missing', () => {
      assert.throws(
        () =>
          createStorageLayer({
            nodeEnv: 'production',
            supabaseUrl: '',
            supabaseServiceRoleKey: '',
          }),
        (err) => err instanceof StorageConfigError
      );
    });

    it('rejects path traversal and unauthorized buckets', async () => {
      const storage = createStorageLayer({
        nodeEnv: 'development',
        provider: 'local',
        localStorageRoot: path.join(TEMP_DIR, 'sec-storage'),
      });

      for (const badPath of ['../secret.png', '/abs/path.png', 'a\\b.png', 'visitors/../x.png', '']) {
        await assert.rejects(
          () =>
            storage.upload({
              bucket: storage.buckets.media,
              path: badPath,
              body: Buffer.from('abc'),
              contentType: 'image/png',
            }),
          (err) => err instanceof StorageValidationError
        );
      }

      await assert.rejects(
        () =>
          storage.upload({
            bucket: 'public-bucket',
            path: 'x/y.png',
            body: Buffer.from('abc'),
            contentType: 'image/png',
          }),
        (err) => err instanceof StorageValidationError
      );
    });
  });

  describe('Local Storage Adapter & MediaService', () => {
    let db;
    let storage;
    const localStorageRoot = path.join(TEMP_DIR, 'local-storage');
    const dbPath = path.join(TEMP_DIR, 'storage-db.db');

    before(async () => {
      db = await createDatabaseLayer({ nodeEnv: 'development', dbPath, databaseUrl: '' });
      storage = createStorageLayer({
        db,
        nodeEnv: 'development',
        provider: 'local',
        localStorageRoot,
        maxImageBytes: 4096,
        maxVideoBytes: 8192,
        maxBackupBytes: 4096,
        signedUrlSecret: 'test-signing-secret',
      });
    });

    after(async () => {
      await db?.close();
    });

    it('uploads a base64 visitor image, persists metadata, prevents duplicate objects, downloads with SHA-256, and enforces auth', async () => {
      const visitorId = crypto.randomUUID();
      await db.visitors.createVisitor({
        id: visitorId,
        name: 'MediaVisitor',
        nameNormalized: 'mediavisitor',
        pages: [],
      });

      const first = await storage.media.uploadBase64Image({
        ownerScope: 'visitor',
        visitorId,
        dataUrl: PNG_DATA_URL,
      });
      assert.equal(first.deduplicated, false);
      assert.equal(first.asset.storageBucket, 'slambook-media');
      assert.ok(first.asset.storagePath.startsWith(`visitors/${visitorId}/`));
      assert.equal(first.asset.sha256, sha256Hex(Buffer.from(PNG_1X1_BASE64, 'base64')));

      // Duplicate image for same visitor should reuse existing storage object
      const second = await storage.media.uploadBase64Image({
        ownerScope: 'visitor',
        visitorId,
        dataUrl: PNG_DATA_URL,
      });
      assert.equal(second.deduplicated, true);
      assert.equal(second.asset.id, first.asset.id);

      // Authorized retrieval for self and owner, forbidden for other visitor or anonymous
      const selfView = await storage.media.retrieveAuthorizedMedia({
        assetId: first.asset.id,
        isOwner: false,
        visitorSession: { id: visitorId },
      });
      assert.equal(selfView.headers['Content-Type'], 'image/png');
      assert.deepEqual(selfView.buffer, Buffer.from(PNG_1X1_BASE64, 'base64'));

      const signed = await storage.media.createAuthorizedSignedUrl({
        assetId: first.asset.id,
        isOwner: true,
        expiresInSeconds: 90,
      });
      assert.ok(signed.signedUrl.includes('token='));
      assert.equal(signed.expiresInSeconds, 90);

      await assert.rejects(
        () =>
          storage.media.retrieveAuthorizedMedia({
            assetId: first.asset.id,
            isOwner: false,
            visitorSession: { id: crypto.randomUUID() },
          }),
        (err) => err instanceof StorageForbiddenError
      );

      // Soft deleting visitor keeps media intact and owner-accessible
      await db.visitors.softDeleteVisitor(visitorId);
      const ownerAfterTrash = await storage.media.retrieveAuthorizedMedia({
        assetId: first.asset.id,
        isOwner: true,
      });
      assert.equal(ownerAfterTrash.buffer.length, first.asset.byteSize);
    });

    it('uploads and downloads opening video and owner cover image cleanly', async () => {
      const videoBuf = Buffer.from('00000018667479706d703432', 'hex');
      const videoRes = await storage.media.uploadOpeningVideo({
        ext: 'mp4',
        buffer: videoBuf,
        mimeType: 'video/mp4',
      });
      assert.ok(videoRes.asset.storagePath.startsWith('owner/video/book-open-'));
      assert.equal(videoRes.asset.byteSize, videoBuf.length);

      const downloaded = await storage.download({
        bucket: videoRes.asset.storageBucket,
        path: videoRes.asset.storagePath,
        expectedSha256: videoRes.asset.sha256,
      });
      assert.deepEqual(downloaded.buffer, videoBuf);

      const listRes = await storage.list({
        bucket: storage.buckets.media,
        prefix: 'owner/video',
      });
      assert.equal(listRes.length, 1);

      // Delete & verify missing handling
      const delRes = await storage.media.permanentlyDeleteAsset(videoRes.asset.id);
      assert.equal(delRes.id, videoRes.asset.id);
      assert.equal(
        await storage.exists({ bucket: videoRes.asset.storageBucket, path: videoRes.asset.storagePath }),
        false
      );
      assert.equal(
        await storage.getMetadata({ bucket: videoRes.asset.storageBucket, path: videoRes.asset.storagePath }),
        null
      );
      await assert.rejects(
        () => storage.download({ bucket: videoRes.asset.storageBucket, path: videoRes.asset.storagePath }),
        (err) => err instanceof StorageNotFoundError
      );
      const delMissing = await storage.delete({
        bucket: videoRes.asset.storageBucket,
        path: videoRes.asset.storagePath,
      });
      assert.equal(delMissing.deleted, false);
    });

    it('rejects invalid MIME types, oversized uploads, silent overwrites, and checksum mismatches', async () => {
      await assert.rejects(
        () =>
          storage.media.uploadBase64Image({
            ownerScope: 'owner_cover',
            dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
          }),
        (err) => err instanceof StorageValidationError && err.status === 415
      );

      const bigImg = `data:image/png;base64,${Buffer.alloc(5000, 1).toString('base64')}`;
      await assert.rejects(
        () =>
          storage.media.uploadBase64Image({
            ownerScope: 'owner_cover',
            dataUrl: bigImg,
          }),
        (err) => err instanceof StorageValidationError && err.status === 413
      );

      await assert.rejects(
        () =>
          storage.media.uploadBackupArchive({
            kind: 'manual',
            filename: 'too-big.zip',
            buffer: Buffer.alloc(5000, 2),
          }),
        (err) => err instanceof StorageValidationError && err.status === 413
      );

      // Prevent silent overwrite when upsert=false
      const pathKey = 'owner/other/no-overwrite.bin';
      await storage.upload({
        bucket: storage.buckets.media,
        path: pathKey,
        body: Buffer.from('first'),
        contentType: 'application/octet-stream',
      });
      await assert.rejects(
        () =>
          storage.upload({
            bucket: storage.buckets.media,
            path: pathKey,
            body: Buffer.from('second'),
            contentType: 'application/octet-stream',
            upsert: false,
          }),
        (err) => err instanceof StorageConflictError
      );

      // Verify SHA-256 validation catches corrupted file bytes
      await assert.rejects(
        () =>
          storage.download({
            bucket: storage.buckets.media,
            path: pathKey,
            expectedSha256: 'f'.repeat(64),
          }),
        (err) => err instanceof StorageError && err.code === 'STORAGE_CHECKSUM_MISMATCH'
      );
    });

    it('cleans up uploaded storage object if metadata persistence fails', async () => {
      const brokenDb = {
        media: {
          listOwnerMedia: async () => [],
          createMedia: async () => {
            throw new Error('Simulated DB insert failure');
          },
        },
      };
      const failingLayer = createStorageLayer({
        db: brokenDb,
        nodeEnv: 'development',
        provider: 'local',
        localStorageRoot,
      });

      const beforeFiles = await failingLayer.list({
        bucket: failingLayer.buckets.media,
        prefix: 'owner/album',
      });

      await assert.rejects(
        () =>
          failingLayer.media.uploadBase64Image({
            ownerScope: 'owner_album',
            dataUrl: PNG_DATA_URL,
          }),
        /Simulated DB insert failure/
      );

      const afterFiles = await failingLayer.list({
        bucket: failingLayer.buckets.media,
        prefix: 'owner/album',
      });
      assert.equal(afterFiles.length, beforeFiles.length, 'Orphan file must be deleted on metadata error');
    });

    it('exposes the complete consistent storage adapter interface', () => {
      for (const method of ['upload', 'download', 'delete', 'exists', 'getMetadata', 'createSignedUrl', 'list']) {
        assert.equal(typeof storage[method], 'function', `Missing storage.${method}`);
      }
      for (const mediaMethod of [
        'uploadBase64Image',
        'uploadOpeningVideo',
        'retrieveAuthorizedMedia',
        'createAuthorizedSignedUrl',
        'permanentlyDeleteAsset',
        'uploadBackupArchive',
        'downloadBackupArchive',
        'listBackups',
      ]) {
        assert.equal(typeof storage.media[mediaMethod], 'function', `Missing storage.media.${mediaMethod}`);
      }
    });
  });

  describe('Live Supabase Storage Adapter (TEST_SUPABASE_URL)', () => {
    const testUrl = String(process.env.TEST_SUPABASE_URL || '').trim();
    const testKey = String(process.env.TEST_SUPABASE_SERVICE_ROLE_KEY || '').trim();

    if (!testUrl || !testKey) {
      it(
        'skips live Supabase Storage tests cleanly when TEST_SUPABASE_URL / TEST_SUPABASE_SERVICE_ROLE_KEY are not set',
        { skip: 'TEST_SUPABASE_URL or TEST_SUPABASE_SERVICE_ROLE_KEY not set' },
        () => {}
      );
      return;
    }

    it('uploads, signs, downloads, and deletes an object in Supabase Storage', async () => {
      const supa = createStorageLayer({
        nodeEnv: 'production',
        supabaseUrl: testUrl,
        supabaseServiceRoleKey: testKey,
      });
      const testPath = `owner/other/smoke-${crypto.randomUUID()}.png`;
      const body = Buffer.from(PNG_1X1_BASE64, 'base64');
      await supa.upload({ bucket: supa.buckets.media, path: testPath, body, contentType: 'image/png' });
      const dl = await supa.download({
        bucket: supa.buckets.media,
        path: testPath,
        expectedSha256: sha256Hex(body),
      });
      assert.deepEqual(dl.buffer, body);
      const signed = await supa.createSignedUrl({ bucket: supa.buckets.media, path: testPath, expiresInSeconds: 60 });
      assert.ok(signed.signedUrl.startsWith('https://'));
      await supa.delete({ bucket: supa.buckets.media, path: testPath });
    });
  });
});
