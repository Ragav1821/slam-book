import { createClient } from '@supabase/supabase-js';
import { assertSha256, sha256Hex } from './checksum.js';
import {
  sanitizeStoragePath,
  StorageConfigError,
  StorageConflictError,
  StorageError,
  StorageNotFoundError,
  StorageValidationError,
} from './config.js';

function mapSupabaseStorageError(err, fallbackMsg) {
  const status = Number(err?.statusCode || err?.status || 500);
  const msg = String(err?.message || fallbackMsg || 'Supabase storage error.');
  if (status === 404 || /not found/i.test(msg)) {
    return new StorageNotFoundError(msg, { cause: err });
  }
  if (status === 409 || /already exists/i.test(msg)) {
    return new StorageConflictError(msg, { cause: err });
  }
  return new StorageError(msg, { status, cause: err });
}

export function createSupabaseStorageAdapter(config) {
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
    throw new StorageConfigError('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  }

  const allowedBuckets = new Set([config.mediaBucket, config.backupBucket]);
  const client = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  function validateBucketAndPath(bucket, rawPath) {
    if (!allowedBuckets.has(bucket)) {
      throw new StorageValidationError(`Unauthorized storage bucket: ${bucket}`);
    }
    return sanitizeStoragePath(rawPath);
  }

  return {
    provider: 'supabase',

    async upload({ bucket, path: rawPath, body, contentType, upsert = false }) {
      const safePath = validateBucketAndPath(bucket, rawPath);
      const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
      if (buffer.length === 0) {
        throw new StorageValidationError('Cannot upload empty payload.');
      }

      const digest = sha256Hex(buffer);
      const { error } = await client.storage.from(bucket).upload(safePath, buffer, {
        contentType: contentType || 'application/octet-stream',
        upsert: Boolean(upsert),
      });

      if (error) {
        throw mapSupabaseStorageError(error, `Failed to upload ${bucket}/${safePath}`);
      }

      return {
        bucket,
        path: safePath,
        byteSize: buffer.length,
        sha256: digest,
        contentType: contentType || 'application/octet-stream',
      };
    },

    async download({ bucket, path: rawPath, expectedSha256 }) {
      const safePath = validateBucketAndPath(bucket, rawPath);
      const { data, error } = await client.storage.from(bucket).download(safePath);
      if (error) {
        throw mapSupabaseStorageError(error, `Failed to download ${bucket}/${safePath}`);
      }
      if (!data) {
        throw new StorageNotFoundError(`Object not found: ${bucket}/${safePath}`);
      }

      const buffer = Buffer.from(await data.arrayBuffer());
      if (expectedSha256) {
        assertSha256(buffer, expectedSha256, `${bucket}/${safePath}`);
      }

      return {
        bucket,
        path: safePath,
        buffer,
        byteSize: buffer.length,
        sha256: sha256Hex(buffer),
        contentType: data.type || 'application/octet-stream',
      };
    },

    async delete({ bucket, path: rawPath }) {
      const safePath = validateBucketAndPath(bucket, rawPath);
      const { data, error } = await client.storage.from(bucket).remove([safePath]);
      if (error) {
        const mapped = mapSupabaseStorageError(error, `Failed to delete ${bucket}/${safePath}`);
        if (mapped instanceof StorageNotFoundError) {
          return { deleted: false, bucket, path: safePath };
        }
        throw mapped;
      }
      return {
        deleted: Array.isArray(data) && data.length > 0,
        bucket,
        path: safePath,
      };
    },

    async exists({ bucket, path: rawPath }) {
      const safePath = validateBucketAndPath(bucket, rawPath);
      const folder = safePath.includes('/') ? safePath.slice(0, safePath.lastIndexOf('/')) : '';
      const fileName = safePath.includes('/') ? safePath.slice(safePath.lastIndexOf('/') + 1) : safePath;
      const { data, error } = await client.storage.from(bucket).list(folder, {
        search: fileName,
        limit: 50,
      });
      if (error) {
        throw mapSupabaseStorageError(error, `Failed to check existence for ${bucket}/${safePath}`);
      }
      return Array.isArray(data) && data.some((item) => item.name === fileName);
    },

    async getMetadata({ bucket, path: rawPath }) {
      const safePath = validateBucketAndPath(bucket, rawPath);
      const folder = safePath.includes('/') ? safePath.slice(0, safePath.lastIndexOf('/')) : '';
      const fileName = safePath.includes('/') ? safePath.slice(safePath.lastIndexOf('/') + 1) : safePath;
      const { data, error } = await client.storage.from(bucket).list(folder, {
        search: fileName,
        limit: 50,
      });
      if (error) {
        throw mapSupabaseStorageError(error, `Failed to get metadata for ${bucket}/${safePath}`);
      }
      const match = Array.isArray(data) ? data.find((item) => item.name === fileName) : null;
      if (!match) return null;
      return {
        bucket,
        path: safePath,
        byteSize: Number(match.metadata?.size ?? 0),
        contentType: match.metadata?.mimetype || 'application/octet-stream',
        sha256: null,
        updatedAt: match.updated_at || match.created_at || null,
      };
    },

    async createSignedUrl({ bucket, path: rawPath, expiresInSeconds = 120 }) {
      const safePath = validateBucketAndPath(bucket, rawPath);
      const ttl = Math.max(15, Math.min(3600, Number(expiresInSeconds) || 120));
      const { data, error } = await client.storage.from(bucket).createSignedUrl(safePath, ttl);
      if (error) {
        throw mapSupabaseStorageError(error, `Failed to sign URL for ${bucket}/${safePath}`);
      }
      if (!data?.signedUrl) {
        throw new StorageError('Supabase did not return a signed URL.');
      }
      return {
        signedUrl: data.signedUrl,
        expiresInSeconds: ttl,
      };
    },

    async list({ bucket, prefix = '', limit = 1000 }) {
      if (!allowedBuckets.has(bucket)) {
        throw new StorageValidationError(`Unauthorized storage bucket: ${bucket}`);
      }
      const cleanPrefix = prefix ? sanitizeStoragePath(prefix.replace(/\/+$/, '')) : '';
      const maxItems = Math.max(1, Math.min(5000, Number(limit) || 1000));
      const results = [];

      async function walk(folderPath) {
        if (results.length >= maxItems) return;
        const { data, error } = await client.storage.from(bucket).list(folderPath, {
          limit: Math.min(1000, maxItems - results.length),
          sortBy: { column: 'name', order: 'asc' },
        });
        if (error) {
          throw mapSupabaseStorageError(error, `Failed to list ${bucket}/${folderPath}`);
        }
        for (const item of data || []) {
          if (results.length >= maxItems) break;
          const itemRel = folderPath ? `${folderPath}/${item.name}` : item.name;
          if (!item.id) {
            await walk(itemRel);
          } else {
            results.push({
              path: itemRel,
              byteSize: Number(item.metadata?.size ?? 0),
              contentType: item.metadata?.mimetype || 'application/octet-stream',
              updatedAt: item.updated_at || item.created_at || null,
            });
          }
        }
      }

      await walk(cleanPrefix);
      return results;
    },
  };
}
