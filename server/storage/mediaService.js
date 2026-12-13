import crypto from 'node:crypto';
import { decodeBase64DataUrl, sha256Hex } from './checksum.js';
import {
  ALLOWED_BACKUP_MIME_TYPES,
  ALLOWED_IMAGE_MIME_TO_EXT,
  ALLOWED_VIDEO_MIME_TO_EXT,
  StorageForbiddenError,
  StorageNotFoundError,
  StorageValidationError,
  VIDEO_EXT_TO_MIME,
} from './config.js';

function sanitizeIdSegment(val) {
  const clean = String(val || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean) {
    throw new StorageValidationError('Invalid identifier segment for storage path.');
  }
  return clean;
}

export function createMediaService({ storage, db, config }) {
  function buildImageStoragePath(ownerScope, assetId, ext, visitorId = null) {
    if (ownerScope === 'visitor') {
      return `visitors/${sanitizeIdSegment(visitorId)}/${assetId}.${ext}`;
    }
    if (ownerScope === 'owner_cover') {
      return `owner/cover/${assetId}.${ext}`;
    }
    if (ownerScope === 'owner_album') {
      return `owner/album/${assetId}.${ext}`;
    }
    if (ownerScope === 'other') {
      return `owner/other/${assetId}.${ext}`;
    }
    throw new StorageValidationError(`Unsupported image owner scope: ${ownerScope}`);
  }

  async function findExistingDuplicateAsset({ ownerScope, visitorId, sha256, tx }) {
    if (!db?.media) return null;
    const candidates =
      ownerScope === 'visitor' && visitorId
        ? await db.media.listVisitorMedia(visitorId, { includeDeleted: false }, tx)
        : await db.media.listOwnerMedia(ownerScope, { includeDeleted: false }, tx);

    for (const candidate of candidates) {
      if (candidate.sha256 === sha256 && candidate.storageBucket === config.mediaBucket) {
        const stillStored = await storage.exists({
          bucket: candidate.storageBucket,
          path: candidate.storagePath,
        });
        if (stillStored) return candidate;
      }
    }
    return null;
  }

  async function uploadBase64Image({
    ownerScope,
    visitorId = null,
    dataUrl,
    caption = null,
    sortOrder = 0,
    tx = null,
  }) {
    if (!db?.media) {
      throw new Error('Database media repository is required for media metadata persistence.');
    }
    if (ownerScope === 'visitor' && !visitorId) {
      throw new StorageValidationError('visitorId is required for visitor photo uploads.');
    }

    const decoded = decodeBase64DataUrl(dataUrl, ALLOWED_IMAGE_MIME_TO_EXT);
    if (decoded.buffer.length > config.maxImageBytes) {
      throw new StorageValidationError(
        `Image exceeds maximum allowed size (${config.maxImageBytes} bytes).`,
        413
      );
    }

    const digest = sha256Hex(decoded.buffer);
    const duplicate = await findExistingDuplicateAsset({ ownerScope, visitorId, sha256: digest, tx });
    if (duplicate) {
      return { asset: duplicate, deduplicated: true };
    }

    const assetId = crypto.randomUUID();
    const storagePath = buildImageStoragePath(ownerScope, assetId, decoded.ext, visitorId);

    const uploaded = await storage.upload({
      bucket: config.mediaBucket,
      path: storagePath,
      body: decoded.buffer,
      contentType: decoded.mimeType,
      upsert: false,
      metadata: { ownerScope, visitorId: visitorId || undefined },
    });

    try {
      const asset = await db.media.createMedia(
        {
          id: assetId,
          ownerScope,
          visitorId,
          sortOrder,
          storageBucket: uploaded.bucket,
          storagePath: uploaded.path,
          mimeType: uploaded.contentType,
          byteSize: uploaded.byteSize,
          sha256: uploaded.sha256,
          caption,
        },
        tx
      );
      return { asset, deduplicated: false };
    } catch (err) {
      // Compensating cleanup: never leave an orphaned storage object if metadata write fails
      await storage.delete({ bucket: uploaded.bucket, path: uploaded.path }).catch(() => undefined);
      throw err;
    }
  }

  async function uploadOpeningVideo({ ext, buffer, mimeType = null, tx = null }) {
    if (!db?.media) {
      throw new Error('Database media repository is required for media metadata persistence.');
    }
    const cleanExt = String(ext || '').toLowerCase().trim();
    const expectedMime = VIDEO_EXT_TO_MIME[cleanExt];
    if (!expectedMime) {
      throw new StorageValidationError('Video must be .webm, .mov, or .mp4.', 415);
    }
    const resolvedMime = (mimeType || expectedMime).toLowerCase().split(';')[0].trim();
    if (!ALLOWED_VIDEO_MIME_TO_EXT[resolvedMime]) {
      throw new StorageValidationError(`Unsupported video MIME type: ${resolvedMime}`, 415);
    }

    const rawBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (rawBuffer.length === 0) {
      throw new StorageValidationError('Empty video file.', 400);
    }
    if (rawBuffer.length > config.maxVideoBytes) {
      throw new StorageValidationError(
        `Video exceeds maximum allowed size (${config.maxVideoBytes} bytes).`,
        413
      );
    }

    const digest = sha256Hex(rawBuffer);
    const duplicate = await findExistingDuplicateAsset({
      ownerScope: 'opening_video',
      visitorId: null,
      sha256: digest,
      tx,
    });
    if (duplicate) {
      return { asset: duplicate, deduplicated: true };
    }

    const assetId = crypto.randomUUID();
    const storagePath = `owner/video/book-open-${assetId}.${cleanExt}`;

    const uploaded = await storage.upload({
      bucket: config.mediaBucket,
      path: storagePath,
      body: rawBuffer,
      contentType: resolvedMime,
      upsert: false,
      metadata: { ownerScope: 'opening_video', ext: cleanExt },
    });

    try {
      const asset = await db.media.createMedia(
        {
          id: assetId,
          ownerScope: 'opening_video',
          visitorId: null,
          sortOrder: 0,
          storageBucket: uploaded.bucket,
          storagePath: uploaded.path,
          mimeType: uploaded.contentType,
          byteSize: uploaded.byteSize,
          sha256: uploaded.sha256,
        },
        tx
      );
      return { asset, deduplicated: false };
    } catch (err) {
      await storage.delete({ bucket: uploaded.bucket, path: uploaded.path }).catch(() => undefined);
      throw err;
    }
  }

  async function assertMediaAccess({ assetId, isOwner = false, visitorSession = null }) {
    if (!db?.media) {
      throw new Error('Database media repository is required.');
    }
    const asset = await db.media.findById(assetId, { includeDeleted: false });
    if (!asset) {
      throw new StorageNotFoundError('Media asset not found.');
    }

    if (asset.ownerScope === 'visitor') {
      const isMatchingVisitor = Boolean(visitorSession && visitorSession.id === asset.visitorId);
      if (!isOwner && !isMatchingVisitor) {
        throw new StorageForbiddenError('You can only view your own slam book photo.');
      }
      if (!isOwner && db.visitors && asset.visitorId) {
        const activeVisitor = await db.visitors.findById(asset.visitorId, { includeDeleted: false });
        if (!activeVisitor) {
          throw new StorageForbiddenError('Media asset belongs to an unavailable entry.');
        }
      }
    }

    return asset;
  }

  async function retrieveAuthorizedMedia({ assetId, isOwner = false, visitorSession = null }) {
    const asset = await assertMediaAccess({ assetId, isOwner, visitorSession });
    const downloaded = await storage.download({
      bucket: asset.storageBucket,
      path: asset.storagePath,
      expectedSha256: asset.sha256,
    });
    return {
      asset,
      buffer: downloaded.buffer,
      headers: {
        'Content-Type': asset.mimeType,
        'Content-Length': String(downloaded.buffer.length),
        'Cache-Control': 'private, max-age=300, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      },
    };
  }

  async function createAuthorizedSignedUrl({
    assetId,
    isOwner = false,
    visitorSession = null,
    expiresInSeconds = 120,
  }) {
    const asset = await assertMediaAccess({ assetId, isOwner, visitorSession });
    return storage.createSignedUrl({
      bucket: asset.storageBucket,
      path: asset.storagePath,
      expiresInSeconds,
    });
  }

  async function permanentlyDeleteAsset(assetId, tx = null) {
    if (!db?.media) {
      throw new Error('Database media repository is required.');
    }
    const existing = await db.media.findById(assetId, { includeDeleted: true }, tx);
    if (!existing) return null;
    await db.media.permanentlyDeleteMedia(assetId, tx);
    await storage.delete({ bucket: existing.storageBucket, path: existing.storagePath });
    return existing;
  }

  async function uploadBackupArchive({
    kind = 'manual',
    filename,
    buffer,
    contentType = 'application/zip',
  }) {
    const folder = kind === 'daily' ? 'daily' : 'manual';
    const cleanName = String(filename || `backup-${Date.now()}.zip`).replace(/[^a-zA-Z0-9._-]/g, '-');
    const cleanType = String(contentType || 'application/zip').toLowerCase().split(';')[0].trim();
    if (!ALLOWED_BACKUP_MIME_TYPES.has(cleanType)) {
      throw new StorageValidationError(`Unsupported backup archive MIME type: ${cleanType}`, 415);
    }

    const rawBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    if (rawBuffer.length === 0) {
      throw new StorageValidationError('Backup archive cannot be empty.');
    }
    if (rawBuffer.length > config.maxBackupBytes) {
      throw new StorageValidationError(
        `Backup archive exceeds configured MAX_BACKUP_UPLOAD_BYTES (${config.maxBackupBytes} bytes).`,
        413
      );
    }

    return storage.upload({
      bucket: config.backupBucket,
      path: `backups/${folder}/${cleanName}`,
      body: rawBuffer,
      contentType: cleanType,
      upsert: false,
    });
  }

  async function downloadBackupArchive({ path: storagePath, expectedSha256 }) {
    return storage.download({
      bucket: config.backupBucket,
      path: storagePath,
      expectedSha256,
    });
  }

  async function listBackups(prefix = 'backups') {
    return storage.list({ bucket: config.backupBucket, prefix });
  }

  return {
    uploadBase64Image,
    uploadOpeningVideo,
    assertMediaAccess,
    retrieveAuthorizedMedia,
    createAuthorizedSignedUrl,
    permanentlyDeleteAsset,
    uploadBackupArchive,
    downloadBackupArchive,
    listBackups,
  };
}
