import crypto from 'node:crypto';
import path from 'node:path';
import { sanitizeStoragePath, sha256Hex } from '../storage/index.js';
import {
  encryptSecretsPayload,
  resolveConfiguredBackupEncryptionKey,
} from './crypto.js';
import { buildZipArchive } from './zip.js';

export const BACKUP_FORMAT = 'digital-slam-book-backup';
export const BACKUP_SCHEMA_VERSION = '1.0.0';
export const BACKUP_SCHEMA_ID = 'slambook-backup-v1';

const VALID_BACKUP_TYPES = new Set([
  'manual_zip',
  'manual_cloud',
  'daily_automated',
  'pre_migration',
]);

const VALID_TRIGGER_SOURCES = new Set([
  'manual_owner',
  'github_actions',
  'pre_migration',
  'system',
]);

export function sanitizeBackupArchiveError(err) {
  const msg = err instanceof Error ? err.message : String(err || 'Backup failed.');
  return String(msg)
    .replace(/\bpostgres(?:ql)?:\/\/[^\s'"`]+/gi, '[REDACTED_DATABASE_URL]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED_JWT]')
    .slice(0, 500);
}

export function createBackupService({ db, storage }) {
  function getRetentionPolicy() {
    const retentionDays = Math.max(1, Math.min(3650, Number(process.env.BACKUP_RETENTION_DAYS || 30)));
    const keepLatest = Math.max(1, Math.min(365, Number(process.env.BACKUP_MIN_KEEP || 7)));
    return {
      retentionDays,
      keepLatest,
      maxBackupBytes: storage.config.maxBackupBytes,
      encryptionConfigured: Boolean(resolveConfiguredBackupEncryptionKey()),
    };
  }

  async function captureConsistentSnapshot() {
    return db.withTransaction(async (tx) => {
      if (db.dialect === 'postgres') {
        // Guarantee a single repeatable snapshot across settings, visitors, and media_assets.
        await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      }
      const settings = await db.settings.initializeSettings({}, tx);
      const visitors = await db.visitors.listAll(tx);
      const mediaAssets = await db.media.listAllMedia({ includeDeleted: true }, tx);
      return { settings, visitors, mediaAssets };
    });
  }

  async function createFullBackup({
    backupType = 'manual_cloud',
    triggerSource = 'manual_owner',
    uploadToCloud = true,
    encryptionKey = null,
    requireEncryptedSecrets = false,
  } = {}) {
    const safeType = VALID_BACKUP_TYPES.has(backupType) ? backupType : 'manual_cloud';
    const safeTrigger = VALID_TRIGGER_SOURCES.has(triggerSource) ? triggerSource : 'manual_owner';
    const backupId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const dateStamp = createdAt.slice(0, 10);
    const folder = safeType === 'daily_automated' ? 'daily' : 'manual';
    const targetStoragePath = uploadToCloud
      ? sanitizeStoragePath(`backups/${folder}/slambook-${dateStamp}-${backupId}.zip`)
      : null;

    let backupRun = await db.backups.createBackupRun({
      id: backupId,
      backupType: safeType,
      triggerSource: safeTrigger,
      storageBucket: uploadToCloud ? storage.buckets.backups : null,
      storagePath: targetStoragePath,
      visitorsActiveCount: 0,
      visitorsTrashedCount: 0,
      mediaCount: 0,
      startedAt: createdAt,
    });

    let uploadedToBucket = false;

    try {
      const effectiveKey = resolveConfiguredBackupEncryptionKey(encryptionKey);
      const includesEncryptedSecrets = Boolean(effectiveKey);
      if (requireEncryptedSecrets && !includesEncryptedSecrets) {
        const err = new Error(
          'Full disaster-recovery backup requires BACKUP_ENCRYPTION_KEY or an explicit encryption key.'
        );
        err.status = 400;
        throw err;
      }
      const backupScope = includesEncryptedSecrets ? 'full_disaster_recovery' : 'data_only';

      const snapshot = await captureConsistentSnapshot();
      const activeVisitors = snapshot.visitors.filter((v) => !v.deletedAt);
      const trashedVisitors = snapshot.visitors.filter((v) => Boolean(v.deletedAt));

      const visitorIdSet = new Set(snapshot.visitors.map((v) => v.id));
      const mediaIdSet = new Set(snapshot.mediaAssets.map((m) => m.id));
      for (const v of snapshot.visitors) {
        if (v.photoAssetId && !mediaIdSet.has(v.photoAssetId)) {
          throw new Error(`Snapshot consistency check failed: missing photo asset ${v.photoAssetId} for visitor ${v.id}.`);
        }
      }

      const mediaEntries = [];
      const exportedMediaRows = [];
      for (const asset of snapshot.mediaAssets) {
        if (asset.ownerScope === 'visitor' && (!asset.visitorId || !visitorIdSet.has(asset.visitorId))) {
          throw new Error(`Snapshot consistency check failed: orphan visitor media ${asset.id}.`);
        }
        const cleanStoragePath = sanitizeStoragePath(asset.storagePath);
        const archivePath = `media/${cleanStoragePath}`;
        const hasPhysicalBytes = asset.deletionState !== 'storage_deleted';

        if (hasPhysicalBytes) {
          const downloaded = await storage.download({
            bucket: asset.storageBucket,
            path: cleanStoragePath,
            expectedSha256: asset.sha256,
          });
          if (downloaded.byteSize !== Number(asset.byteSize)) {
            throw new Error(
              `Snapshot consistency check failed: byte size mismatch for media asset ${asset.id}.`
            );
          }
          mediaEntries.push({
            name: archivePath,
            data: downloaded.buffer,
          });
        }

        exportedMediaRows.push({
          id: asset.id,
          ownerScope: asset.ownerScope,
          visitorId: asset.visitorId,
          sortOrder: asset.sortOrder,
          storageBucket: asset.storageBucket,
          storagePath: cleanStoragePath,
          archivePath: hasPhysicalBytes ? archivePath : null,
          inArchive: hasPhysicalBytes,
          mimeType: asset.mimeType,
          byteSize: asset.byteSize,
          sha256: asset.sha256,
          caption: asset.caption,
          createdAt: asset.createdAt,
          deletedAt: asset.deletedAt,
          deletionState: asset.deletionState,
          deletionError: asset.deletionError,
          deletionUpdatedAt: asset.deletionUpdatedAt,
        });
      }

      const metadata = {
        format: BACKUP_FORMAT,
        schemaVersion: BACKUP_SCHEMA_VERSION,
        backupSchema: BACKUP_SCHEMA_ID,
        backupId,
        backupType: safeType,
        backupScope,
        dataOnly: !includesEncryptedSecrets,
        triggerSource: safeTrigger,
        createdAt,
        sourceDialect: db.dialect,
        storageProvider: storage.provider,
        includesEncryptedSecrets,
        counts: {
          activeVisitors: activeVisitors.length,
          trashedVisitors: trashedVisitors.length,
          visitorsTotal: snapshot.visitors.length,
          mediaRecords: exportedMediaRows.length,
          archivedMediaFiles: mediaEntries.length,
          ownerPhotos: Array.isArray(snapshot.settings.ownerPhotos)
            ? snapshot.settings.ownerPhotos.length
            : 0,
        },
      };

      // Ordinary backups NEVER store plaintext PIN hashes, salts, or HMAC signing keys.
      const sanitizedSettings = {
        id: snapshot.settings.id,
        ownerName: snapshot.settings.ownerName,
        ownerPhotos: snapshot.settings.ownerPhotos,
        updatedAt: snapshot.settings.updatedAt,
      };

      const exportedVisitors = snapshot.visitors.map((v) => ({
        id: v.id,
        name: v.name,
        nameNormalized: v.nameNormalized,
        nickname: v.nickname,
        pages: Array.isArray(v.pages) ? v.pages : [],
        cardConfig: v.cardConfig && typeof v.cardConfig === 'object' ? v.cardConfig : null,
        photoAssetId: v.photoAssetId,
        createdAt: v.createdAt,
        updatedAt: v.updatedAt,
        locked: Boolean(v.locked),
        deletedAt: v.deletedAt,
      }));

      const rawFiles = [
        { name: 'metadata.json', data: Buffer.from(JSON.stringify(metadata, null, 2), 'utf8') },
        { name: 'data/settings.json', data: Buffer.from(JSON.stringify(sanitizedSettings, null, 2), 'utf8') },
        { name: 'data/visitors.json', data: Buffer.from(JSON.stringify(exportedVisitors, null, 2), 'utf8') },
        {
          name: 'data/media_assets.json',
          data: Buffer.from(JSON.stringify(exportedMediaRows, null, 2), 'utf8'),
        },
      ];

      if (includesEncryptedSecrets) {
        const encryptedEnvelope = encryptSecretsPayload(
          {
            pinSalt: snapshot.settings.pinSalt,
            pinHash: snapshot.settings.pinHash,
            hmacSecret: snapshot.settings.hmacSecret,
          },
          effectiveKey,
          { backupId, backupSchema: BACKUP_SCHEMA_ID }
        );
        rawFiles.push({
          name: 'secrets.enc.json',
          data: Buffer.from(JSON.stringify(encryptedEnvelope, null, 2), 'utf8'),
        });
      }

      rawFiles.push(...mediaEntries);

      const manifestFiles = rawFiles.map((file) => ({
        path: file.name,
        byteSize: file.data.length,
        sha256: sha256Hex(file.data),
      }));

      const manifest = {
        schemaVersion: BACKUP_SCHEMA_VERSION,
        backupSchema: BACKUP_SCHEMA_ID,
        backupId,
        generatedAt: createdAt,
        files: manifestFiles,
      };

      const allArchiveEntries = [
        ...rawFiles,
        { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') },
      ];

      const archiveBuffer = buildZipArchive(allArchiveEntries, {
        maxArchiveBytes: storage.config.maxBackupBytes,
        timestamp: new Date(createdAt),
      });
      const archiveSha256 = sha256Hex(archiveBuffer);
      const archiveByteSize = archiveBuffer.length;

      if (uploadToCloud && targetStoragePath) {
        await storage.upload({
          bucket: storage.buckets.backups,
          path: targetStoragePath,
          body: archiveBuffer,
          contentType: 'application/zip',
          upsert: false,
          metadata: {
            backupId,
            backupType: safeType,
            triggerSource: safeTrigger,
          },
        });
        uploadedToBucket = true;

        // Post-upload SHA-256 verification against the private backup bucket.
        await storage.download({
          bucket: storage.buckets.backups,
          path: targetStoragePath,
          expectedSha256: archiveSha256,
        });
      }

      backupRun = await db.backups.updateBackupStatus(backupId, {
        status: 'completed',
        storageBucket: uploadToCloud ? storage.buckets.backups : null,
        storagePath: targetStoragePath,
        visitorsActiveCount: activeVisitors.length,
        visitorsTrashedCount: trashedVisitors.length,
        mediaCount: mediaEntries.length,
        archiveByteSize,
        archiveSha256,
        completedAt: new Date().toISOString(),
      });

      await db.audit
        .recordEvent({
          actorType: safeTrigger === 'github_actions' ? 'system' : 'owner',
          actorId: safeTrigger === 'github_actions' ? 'github_actions' : 'owner',
          action: 'owner_backup_created',
          targetType: 'backup_run',
          targetId: backupId,
          details: {
            backupType: safeType,
            backupScope,
            dataOnly: !includesEncryptedSecrets,
            triggerSource: safeTrigger,
            uploadToCloud: Boolean(uploadToCloud),
            archiveByteSize,
            archiveSha256,
            activeVisitors: activeVisitors.length,
            trashedVisitors: trashedVisitors.length,
            mediaCount: mediaEntries.length,
            includesEncryptedSecrets,
          },
        })
        .catch(() => undefined);

      return {
        backupRun,
        archiveBuffer,
        filename: `slambook-backup-${dateStamp}-${backupId.slice(0, 8)}.zip`,
        metadata,
        manifest,
      };
    } catch (err) {
      if (uploadedToBucket && targetStoragePath) {
        await storage
          .delete({ bucket: storage.buckets.backups, path: targetStoragePath })
          .catch(() => undefined);
      }
      const errMsg = sanitizeBackupArchiveError(err);
      await db.backups
        .updateBackupStatus(backupId, {
          status: 'failed',
          errorDetails: errMsg,
          completedAt: new Date().toISOString(),
        })
        .catch(() => undefined);

      await db.audit
        .recordEvent({
          actorType: safeTrigger === 'github_actions' ? 'system' : 'owner',
          actorId: safeTrigger === 'github_actions' ? 'github_actions' : 'owner',
          action: 'owner_backup_failed',
          targetType: 'backup_run',
          targetId: backupId,
          details: {
            backupType: safeType,
            triggerSource: safeTrigger,
            error: errMsg,
          },
        })
        .catch(() => undefined);

      throw err;
    }
  }

  async function downloadCloudBackup(backupId) {
    const run = await db.backups.findById(backupId);
    if (!run || run.status !== 'completed' || !run.storageBucket || !run.storagePath) {
      const err = new Error('Completed cloud backup archive not found.');
      err.status = 404;
      throw err;
    }

    const downloaded = await storage.download({
      bucket: run.storageBucket,
      path: run.storagePath,
      expectedSha256: run.archiveSha256 || undefined,
    });

    return {
      backupRun: run,
      buffer: downloaded.buffer,
      filename: path.posix.basename(run.storagePath),
    };
  }

  async function applyRetentionPolicy({
    retentionDays = null,
    keepLatest = null,
    dryRun = false,
  } = {}) {
    const policy = getRetentionPolicy();
    const effectiveDays = Math.max(1, Number(retentionDays || policy.retentionDays));
    const effectiveKeep = Math.max(1, Number(keepLatest || policy.keepLatest));
    const cutoffMs = Date.now() - effectiveDays * 24 * 60 * 60 * 1000;

    const recentRuns = await db.backups.listRecent(200);
    const storedCompleted = recentRuns
      .filter((r) => r.status === 'completed' && r.storageBucket && r.storagePath)
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());

    const candidates = storedCompleted.slice(effectiveKeep).filter((run) => {
      const ts = new Date(run.completedAt || run.startedAt).getTime();
      return Number.isFinite(ts) && ts < cutoffMs;
    });

    const prunedIds = [];
    const failed = [];

    for (const run of candidates) {
      if (dryRun) {
        prunedIds.push(run.id);
        continue;
      }
      try {
        await storage.delete({
          bucket: run.storageBucket,
          path: run.storagePath,
        });
        await db.backups.clearStorageReference(
          run.id,
          `Pruned from backup bucket by retention policy (older than ${effectiveDays} days).`
        );
        prunedIds.push(run.id);
      } catch (err) {
        failed.push({
          id: run.id,
          error: sanitizeBackupArchiveError(err),
        });
      }
    }

    if (!dryRun && prunedIds.length > 0) {
      await db.audit
        .recordEvent({
          actorType: 'system',
          actorId: 'retention',
          action: 'owner_backup_retention_pruned',
          targetType: 'backup_runs',
          targetId: 'retention',
          details: {
            retentionDays: effectiveDays,
            keepLatest: effectiveKeep,
            prunedCount: prunedIds.length,
            prunedIds,
          },
        })
        .catch(() => undefined);
    }

    return {
      retentionDays: effectiveDays,
      keepLatest: effectiveKeep,
      dryRun: Boolean(dryRun),
      evaluatedCount: storedCompleted.length,
      prunedCount: prunedIds.length,
      prunedIds,
      failed,
    };
  }

  return {
    getRetentionPolicy,
    createFullBackup,
    downloadCloudBackup,
    applyRetentionPolicy,
  };
}
