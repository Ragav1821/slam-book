import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assertSha256, sha256Hex } from './checksum.js';
import {
  sanitizeStoragePath,
  StorageConflictError,
  StorageNotFoundError,
  StorageValidationError,
} from './config.js';

export function createLocalStorageAdapter(config) {
  const allowedBuckets = new Set([config.mediaBucket, config.backupBucket]);

  function resolveBucketRoot(bucket) {
    if (!allowedBuckets.has(bucket)) {
      throw new StorageValidationError(`Unauthorized storage bucket: ${bucket}`);
    }
    return path.resolve(config.localStorageRoot, bucket);
  }

  function resolveObjectPaths(bucket, rawPath) {
    const bucketRoot = resolveBucketRoot(bucket);
    const safeRel = sanitizeStoragePath(rawPath);
    const absFile = path.resolve(bucketRoot, safeRel);
    if (absFile !== bucketRoot && !absFile.startsWith(bucketRoot + path.sep)) {
      throw new StorageValidationError('Resolved path escaped local storage root.');
    }
    const metaRoot = path.join(bucketRoot, '.meta');
    const absMeta = path.resolve(metaRoot, `${safeRel}.json`);
    if (!absMeta.startsWith(metaRoot + path.sep)) {
      throw new StorageValidationError('Resolved metadata path escaped local storage root.');
    }
    return { bucketRoot, safeRel, absFile, absMeta };
  }

  function readMetaFile(absMeta) {
    try {
      return JSON.parse(fs.readFileSync(absMeta, 'utf8'));
    } catch {
      return null;
    }
  }

  return {
    provider: 'local',

    async upload({ bucket, path: rawPath, body, contentType, upsert = false, metadata = {} }) {
      const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
      if (buffer.length === 0) {
        throw new StorageValidationError('Cannot upload empty payload.');
      }

      const { safeRel, absFile, absMeta } = resolveObjectPaths(bucket, rawPath);
      fs.mkdirSync(path.dirname(absFile), { recursive: true });
      fs.mkdirSync(path.dirname(absMeta), { recursive: true });

      const digest = sha256Hex(buffer);
      try {
        // Use exclusive creation (`wx`) by default so existing objects are never overwritten silently.
        fs.writeFileSync(absFile, buffer, { flag: upsert ? 'w' : 'wx' });
      } catch (err) {
        if (err && err.code === 'EEXIST') {
          throw new StorageConflictError(`Object already exists at ${bucket}/${safeRel}`);
        }
        throw err;
      }

      const now = new Date().toISOString();
      const metaPayload = {
        bucket,
        path: safeRel,
        contentType: contentType || 'application/octet-stream',
        byteSize: buffer.length,
        sha256: digest,
        updatedAt: now,
        metadata,
      };
      fs.writeFileSync(absMeta, JSON.stringify(metaPayload, null, 2));

      return {
        bucket,
        path: safeRel,
        byteSize: buffer.length,
        sha256: digest,
        contentType: metaPayload.contentType,
      };
    },

    async download({ bucket, path: rawPath, expectedSha256 }) {
      const { safeRel, absFile, absMeta } = resolveObjectPaths(bucket, rawPath);
      if (!fs.existsSync(absFile)) {
        throw new StorageNotFoundError(`Stored object not found: ${bucket}/${safeRel}`);
      }
      const buffer = fs.readFileSync(absFile);
      if (expectedSha256) {
        assertSha256(buffer, expectedSha256, `${bucket}/${safeRel}`);
      }
      const meta = readMetaFile(absMeta);
      return {
        bucket,
        path: safeRel,
        buffer,
        byteSize: buffer.length,
        sha256: sha256Hex(buffer),
        contentType: meta?.contentType || 'application/octet-stream',
      };
    },

    async delete({ bucket, path: rawPath }) {
      const { safeRel, absFile, absMeta } = resolveObjectPaths(bucket, rawPath);
      if (!fs.existsSync(absFile)) {
        if (fs.existsSync(absMeta)) fs.unlinkSync(absMeta);
        return { deleted: false, bucket, path: safeRel };
      }
      fs.unlinkSync(absFile);
      if (fs.existsSync(absMeta)) fs.unlinkSync(absMeta);
      return { deleted: true, bucket, path: safeRel };
    },

    async exists({ bucket, path: rawPath }) {
      const { absFile } = resolveObjectPaths(bucket, rawPath);
      return fs.existsSync(absFile);
    },

    async getMetadata({ bucket, path: rawPath }) {
      const { safeRel, absFile, absMeta } = resolveObjectPaths(bucket, rawPath);
      if (!fs.existsSync(absFile)) return null;
      const stat = fs.statSync(absFile);
      const meta = readMetaFile(absMeta);
      return {
        bucket,
        path: safeRel,
        byteSize: stat.size,
        contentType: meta?.contentType || 'application/octet-stream',
        sha256: meta?.sha256 || null,
        updatedAt: meta?.updatedAt || stat.mtime.toISOString(),
      };
    },

    async createSignedUrl({ bucket, path: rawPath, expiresInSeconds = 120 }) {
      const { safeRel, absFile } = resolveObjectPaths(bucket, rawPath);
      if (!fs.existsSync(absFile)) {
        throw new StorageNotFoundError(`Cannot create signed URL for missing object: ${bucket}/${safeRel}`);
      }
      const ttl = Math.max(15, Math.min(3600, Number(expiresInSeconds) || 120));
      const exp = Date.now() + ttl * 1000;
      const payload = Buffer.from(JSON.stringify({ bucket, path: safeRel, exp })).toString('base64url');
      const secret = config.signedUrlSecret || 'local-dev-ephemeral-secret';
      const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
      return {
        signedUrl: `/api/media/local-signed?token=${payload}.${sig}`,
        expiresInSeconds: ttl,
      };
    },

    async list({ bucket, prefix = '', limit = 1000 }) {
      const bucketRoot = resolveBucketRoot(bucket);
      if (!fs.existsSync(bucketRoot)) return [];

      const cleanPrefix = prefix ? sanitizeStoragePath(prefix.replace(/\/+$/, '')) : '';
      const results = [];
      const maxItems = Math.max(1, Math.min(5000, Number(limit) || 1000));

      function walk(currentDir) {
        if (results.length >= maxItems) return;
        for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
          if (results.length >= maxItems) break;
          if (entry.name === '.meta') continue;
          const abs = path.join(currentDir, entry.name);
          if (entry.isDirectory()) {
            walk(abs);
          } else if (entry.isFile()) {
            const rel = path.relative(bucketRoot, abs).replace(/\\/g, '/');
            if (!cleanPrefix || rel === cleanPrefix || rel.startsWith(`${cleanPrefix}/`)) {
              const stat = fs.statSync(abs);
              const meta = readMetaFile(path.join(bucketRoot, '.meta', `${rel}.json`));
              results.push({
                path: rel,
                byteSize: stat.size,
                contentType: meta?.contentType || 'application/octet-stream',
                updatedAt: meta?.updatedAt || stat.mtime.toISOString(),
              });
            }
          }
        }
      }

      walk(bucketRoot);
      results.sort((a, b) => a.path.localeCompare(b.path));
      return results;
    },
  };
}
