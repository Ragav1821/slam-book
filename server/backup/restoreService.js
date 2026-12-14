import crypto from 'node:crypto';
import {
  ALLOWED_IMAGE_MIME_TO_EXT,
  ALLOWED_VIDEO_MIME_TO_EXT,
  sanitizeStoragePath,
  sha256Hex,
} from '../storage/index.js';
import {
  BACKUP_FORMAT,
  BACKUP_SCHEMA_ID,
  BACKUP_SCHEMA_VERSION,
  sanitizeBackupArchiveError,
} from './backupService.js';
import { decryptSecretsPayload, resolveConfiguredBackupEncryptionKey } from './crypto.js';
import { parseAndValidateZipArchive, sanitizeArchiveEntryPath } from './zip.js';

const UUID_OR_ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const VALID_OWNER_SCOPES = new Set(['visitor', 'owner_cover', 'owner_album', 'opening_video', 'other']);
const VALID_DELETION_STATES = new Set([
  'active',
  'pending_delete',
  'storage_deleted',
  'delete_failed',
  'restored_verified',
]);
const ALLOWED_TOP_JSON = new Set([
  'metadata.json',
  'manifest.json',
  'data/settings.json',
  'data/visitors.json',
  'data/media_assets.json',
  'secrets.enc.json',
]);

export class BackupValidationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'BackupValidationError';
    this.status = status;
  }
}

function parseJsonEntry(filesMap, entryName) {
  const buf = filesMap.get(entryName);
  if (!buf) {
    throw new BackupValidationError(`Missing required backup file: ${entryName}`, 400);
  }
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new BackupValidationError(`Malformed JSON in backup file: ${entryName}`, 400);
  }
}

function isAllowedMime(mimeType) {
  const lower = String(mimeType || '').toLowerCase().trim();
  return Boolean(ALLOWED_IMAGE_MIME_TO_EXT[lower] || ALLOWED_VIDEO_MIME_TO_EXT[lower]);
}

function isSafeArchiveEntryType(entryPath) {
  if (ALLOWED_TOP_JSON.has(entryPath)) return true;
  if (!entryPath.startsWith('media/')) return false;
  const ext = entryPath.split('.').pop()?.toLowerCase() || '';
  return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'webm', 'mov', 'mp4'].includes(ext);
}

export function createRestoreService({ db, storage }) {
  async function validateBackupArchive(
    zipBuffer,
    { decryptionKey = null, requireValidSecretsDecryption = false } = {}
  ) {
    if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length === 0) {
      throw new BackupValidationError('Backup ZIP payload is empty.', 400);
    }

    const archiveSha256 = sha256Hex(zipBuffer);
    const filesMap = parseAndValidateZipArchive(zipBuffer, {
      maxArchiveBytes: storage.config.maxBackupBytes,
    });

    for (const entryPath of filesMap.keys()) {
      if (!isSafeArchiveEntryType(entryPath)) {
        throw new BackupValidationError(`Unexpected or unsafe file type in backup: ${entryPath}`, 400);
      }
    }

    const metadata = parseJsonEntry(filesMap, 'metadata.json');
    const manifest = parseJsonEntry(filesMap, 'manifest.json');
    const settings = parseJsonEntry(filesMap, 'data/settings.json');
    const visitors = parseJsonEntry(filesMap, 'data/visitors.json');
    const mediaAssets = parseJsonEntry(filesMap, 'data/media_assets.json');

    if (!metadata || typeof metadata !== 'object' || metadata.format !== BACKUP_FORMAT) {
      throw new BackupValidationError('Unsupported backup archive format.', 400);
    }
    if (metadata.schemaVersion !== BACKUP_SCHEMA_VERSION || metadata.backupSchema !== BACKUP_SCHEMA_ID) {
      throw new BackupValidationError(
        `Incompatible backup schema version (${metadata.schemaVersion || 'unknown'}).`,
        400
      );
    }
    if (!metadata.backupId || typeof metadata.backupId !== 'string') {
      throw new BackupValidationError('Backup metadata is missing backupId.', 400);
    }

    if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.files)) {
      throw new BackupValidationError('Malformed backup manifest.json.', 400);
    }
    if (manifest.backupId !== metadata.backupId) {
      throw new BackupValidationError('Manifest backupId does not match metadata.json.', 400);
    }

    // Strict manifest completeness & SHA-256 verification across EVERY archive entry.
    const manifestedPaths = new Set();
    for (const rec of manifest.files) {
      if (!rec || typeof rec.path !== 'string' || !SHA256_RE.test(String(rec.sha256 || ''))) {
        throw new BackupValidationError('Invalid entry in manifest.json.', 400);
      }
      const safePath = sanitizeArchiveEntryPath(rec.path);
      if (manifestedPaths.has(safePath)) {
        throw new BackupValidationError(`Duplicate manifest entry: ${safePath}`, 400);
      }
      manifestedPaths.add(safePath);

      const buf = filesMap.get(safePath);
      if (!buf) {
        throw new BackupValidationError(`Missing file listed in manifest: ${safePath}`, 400);
      }
      if (buf.length !== Number(rec.byteSize)) {
        throw new BackupValidationError(`Byte size mismatch for archived file: ${safePath}`, 400);
      }
      if (sha256Hex(buf) !== String(rec.sha256).toLowerCase()) {
        throw new BackupValidationError(`SHA-256 verification failed for archived file: ${safePath}`, 400);
      }
    }

    for (const archiveEntryPath of filesMap.keys()) {
      if (archiveEntryPath === 'manifest.json') continue;
      if (!manifestedPaths.has(archiveEntryPath)) {
        throw new BackupValidationError(
          `Incomplete manifest: archive contains unverified file "${archiveEntryPath}".`,
          400
        );
      }
    }

    if (!settings || typeof settings !== 'object' || typeof settings.ownerName !== 'string' || !settings.ownerName.trim()) {
      throw new BackupValidationError('Malformed data/settings.json in backup archive.', 400);
    }
    if (!Array.isArray(visitors)) {
      throw new BackupValidationError('data/visitors.json must be an array.', 400);
    }
    if (!Array.isArray(mediaAssets)) {
      throw new BackupValidationError('data/media_assets.json must be an array.', 400);
    }

    // Reject plaintext secrets if someone tampered with settings.json.
    if (settings.pinHash || settings.pinSalt || settings.hmacSecret) {
      throw new BackupValidationError('Rejected archive containing unencrypted authentication secrets.', 400);
    }

    // Validate visitors list integrity
    const visitorById = new Map();
    const activeNormalizedNames = new Set();
    for (const v of visitors) {
      if (!v || typeof v.id !== 'string' || !UUID_OR_ID_RE.test(v.id)) {
        throw new BackupValidationError('Invalid visitor ID in backup archive.', 400);
      }
      if (visitorById.has(v.id)) {
        throw new BackupValidationError(`Duplicate visitor ID in archive: ${v.id}`, 400);
      }
      if (typeof v.name !== 'string' || !v.name.trim()) {
        throw new BackupValidationError(`Visitor ${v.id} is missing display name.`, 400);
      }
      const norm = String(v.nameNormalized || v.name).trim().replace(/\s+/g, ' ').toLowerCase();
      if (!v.deletedAt) {
        if (activeNormalizedNames.has(norm)) {
          throw new BackupValidationError(`Archive contains duplicate active visitor name: "${v.name}".`, 400);
        }
        activeNormalizedNames.add(norm);
      }
      if (!Array.isArray(v.pages)) {
        throw new BackupValidationError(`Visitor ${v.id} pages field must be an array.`, 400);
      }
      visitorById.set(v.id, { ...v, nameNormalized: norm });
    }

    // Validate media assets, ownership relationships, and physical bytes inside media/
    const assetById = new Map();
    const expectedArchiveMediaPaths = new Set();

    for (const m of mediaAssets) {
      if (!m || typeof m.id !== 'string' || !UUID_OR_ID_RE.test(m.id)) {
        throw new BackupValidationError('Invalid media asset ID in backup archive.', 400);
      }
      if (assetById.has(m.id)) {
        throw new BackupValidationError(`Duplicate media asset ID in archive: ${m.id}`, 400);
      }
      if (!VALID_OWNER_SCOPES.has(m.ownerScope)) {
        throw new BackupValidationError(`Invalid media ownerScope: ${m.ownerScope}`, 400);
      }
      if (!VALID_DELETION_STATES.has(m.deletionState || 'active')) {
        throw new BackupValidationError(`Invalid media deletionState: ${m.deletionState}`, 400);
      }
      if (!isAllowedMime(m.mimeType)) {
        throw new BackupValidationError(`Disallowed media MIME type in archive: ${m.mimeType}`, 400);
      }
      if (!SHA256_RE.test(String(m.sha256 || '').toLowerCase())) {
        throw new BackupValidationError(`Invalid SHA-256 metadata for media asset ${m.id}.`, 400);
      }

      const cleanStoragePath = sanitizeStoragePath(m.storagePath);
      if (m.ownerScope === 'visitor') {
        if (!m.visitorId || !visitorById.has(m.visitorId)) {
          throw new BackupValidationError(
            `Orphaned visitor media asset ${m.id}: referenced visitor does not exist in archive.`,
            400
          );
        }
      }

      const deletionState = String(m.deletionState || 'active');
      if (deletionState !== 'storage_deleted') {
        const expectedArchivePath = sanitizeArchiveEntryPath(m.archivePath || `media/${cleanStoragePath}`);
        const mediaBuf = filesMap.get(expectedArchivePath);
        if (!mediaBuf) {
          throw new BackupValidationError(
            `Missing media file in archive for asset ${m.id} (${expectedArchivePath}).`,
            400
          );
        }
        if (mediaBuf.length !== Number(m.byteSize) || sha256Hex(mediaBuf) !== m.sha256.toLowerCase()) {
          throw new BackupValidationError(`Corrupted media bytes for asset ${m.id}.`, 400);
        }
        expectedArchiveMediaPaths.add(expectedArchivePath);
      }

      assetById.set(m.id, {
        ...m,
        storagePath: cleanStoragePath,
        deletionState,
        archivePath: deletionState !== 'storage_deleted'
          ? sanitizeArchiveEntryPath(m.archivePath || `media/${cleanStoragePath}`)
          : null,
      });
    }

    for (const entryPath of filesMap.keys()) {
      if (entryPath.startsWith('media/') && !expectedArchiveMediaPaths.has(entryPath)) {
        throw new BackupValidationError(
          `Archive contains unreferenced media file "${entryPath}".`,
          400
        );
      }
    }

    // Validate every visitor's photoAssetId points to a matching visitor-owned media asset
    for (const v of visitorById.values()) {
      if (v.photoAssetId) {
        const linked = assetById.get(v.photoAssetId);
        if (!linked || linked.ownerScope !== 'visitor' || linked.visitorId !== v.id) {
          throw new BackupValidationError(
            `Broken media relationship: visitor ${v.id} photoAssetId ${v.photoAssetId} does not belong to that visitor.`,
            400
          );
        }
      }
    }

    // Inspect optional encrypted secrets envelope (never returns decrypted secrets to caller!)
    let secretsStatus = 'not_included';
    let decryptedSecrets = null;
    if (filesMap.has('secrets.enc.json')) {
      const envelope = parseJsonEntry(filesMap, 'secrets.enc.json');
      const hasExplicitKey =
        decryptionKey !== null && decryptionKey !== undefined && String(decryptionKey).trim() !== '';
      const effectiveKey = resolveConfiguredBackupEncryptionKey(decryptionKey);
      if (effectiveKey) {
        try {
          decryptedSecrets = decryptSecretsPayload(envelope, effectiveKey, {
            backupId: metadata.backupId,
            backupSchema: metadata.backupSchema,
          });
          secretsStatus = 'encrypted_verified';
        } catch (err) {
          if (hasExplicitKey || requireValidSecretsDecryption) {
            throw err;
          }
          secretsStatus = 'encrypted_key_required';
        }
      } else {
        secretsStatus = 'encrypted_key_required';
      }
    }

    return {
      valid: true,
      archiveSha256,
      archiveByteSize: zipBuffer.length,
      metadata,
      manifest,
      settings,
      visitors: [...visitorById.values()],
      mediaAssets: [...assetById.values()],
      filesMap,
      secretsStatus,
      decryptedSecrets,
    };
  }

  async function buildRestorePlan(validated, tx = null) {
    const existingSettings = await db.settings.initializeSettings({}, tx);
    const existingVisitors = await db.visitors.listAll(tx);
    const existingMedia = await db.media.listAllMedia({ includeDeleted: true }, tx);

    const existingVisitorIds = new Set(existingVisitors.map((v) => v.id));
    const existingActiveByName = new Map(
      existingVisitors
        .filter((v) => !v.deletedAt)
        .map((v) => [v.nameNormalized, v])
    );

    const existingMediaIds = new Set(existingMedia.map((m) => m.id));
    const existingMediaByBucketPath = new Map(
      existingMedia.map((m) => [`${m.storageBucket}::${m.storagePath}`, m])
    );

    const visitorsToRestore = [];
    const visitorsSkipped = [];
    const eligibleVisitorIds = new Set();

    for (const v of validated.visitors) {
      if (existingVisitorIds.has(v.id)) {
        visitorsSkipped.push({
          id: v.id,
          name: v.name,
          reason: 'already_exists_id',
          message: `Visitor ID "${v.id}" already exists in the database.`,
        });
        continue;
      }
      if (!v.deletedAt && existingActiveByName.has(v.nameNormalized)) {
        visitorsSkipped.push({
          id: v.id,
          name: v.name,
          reason: 'already_exists_active_name',
          message: `Active visitor "${v.name}" already exists.`,
        });
        continue;
      }
      visitorsToRestore.push(v);
      eligibleVisitorIds.add(v.id);
    }

    const mediaToRestore = [];
    const mediaSkipped = [];

    for (const m of validated.mediaAssets) {
      // Only restore visitor media when that visitor is actually being restored (or is already the exact same visitor ID without conflict).
      if (m.ownerScope === 'visitor' && !eligibleVisitorIds.has(m.visitorId)) {
        mediaSkipped.push({
          id: m.id,
          storagePath: m.storagePath,
          reason: 'visitor_skipped',
        });
        continue;
      }
      const targetBucket = storage.buckets.media;
      if (existingMediaIds.has(m.id)) {
        mediaSkipped.push({
          id: m.id,
          storagePath: m.storagePath,
          reason: 'already_exists_asset_id',
        });
        continue;
      }
      if (existingMediaByBucketPath.has(`${targetBucket}::${m.storagePath}`)) {
        mediaSkipped.push({
          id: m.id,
          storagePath: m.storagePath,
          reason: 'already_exists_storage_path',
        });
        continue;
      }
      mediaToRestore.push({
        ...m,
        targetBucket,
      });
    }

    const warnings = [];
    const dataOnly = !validated.metadata.includesEncryptedSecrets;
    const backupScope =
      validated.metadata.backupScope || (dataOnly ? 'data_only' : 'full_disaster_recovery');

    if (visitorsSkipped.length > 0) {
      warnings.push(
        `${visitorsSkipped.length} visitor record(s) matched existing entries and will be skipped without overwriting.`
      );
    }
    if (dataOnly) {
      warnings.push('Data-only backup: contains no authentication secrets; current server PIN and HMAC keys stay unchanged.');
    } else if (validated.secretsStatus === 'encrypted_key_required') {
      warnings.push(
        'Backup contains encrypted PIN/HMAC secrets; without the decryption key, current server PIN and signing keys remain unchanged.'
      );
    }

    return {
      existingSettings,
      visitorsToRestore,
      visitorsSkipped,
      mediaToRestore,
      mediaSkipped,
      warnings,
      summary: {
        backupId: validated.metadata.backupId,
        backupCreatedAt: validated.metadata.createdAt,
        backupScope,
        dataOnly,
        includesEncryptedSecrets: !dataOnly,
        archiveSha256: validated.archiveSha256,
        archiveByteSize: validated.archiveByteSize,
        totalVisitorsInArchive: validated.visitors.length,
        visitorsToRestoreCount: visitorsToRestore.length,
        visitorsSkippedCount: visitorsSkipped.length,
        mediaToRestoreCount: mediaToRestore.length,
        mediaPhysicalUploadsCount: mediaToRestore.filter((m) => m.deletionState !== 'storage_deleted').length,
        mediaSkippedCount: mediaSkipped.length,
        secretsStatus: validated.secretsStatus,
      },
    };
  }

  async function runRestore({
    zipBuffer,
    restoreSource = 'uploaded_zip',
    sourceFilename = null,
    dryRun = true,
    confirm = false,
    expectedArchiveSha256 = null,
    decryptionKey = null,
    restoreSettings = false,
    restoreEncryptedSecrets = false,
    confirmReplaceAuthSecrets = false,
  }) {
    const validated = await validateBackupArchive(zipBuffer, {
      decryptionKey,
      requireValidSecretsDecryption: Boolean(restoreEncryptedSecrets),
    });
    if (
      expectedArchiveSha256 &&
      String(expectedArchiveSha256).trim().toLowerCase() !== validated.archiveSha256
    ) {
      throw new BackupValidationError(
        'Backup archive checksum changed since validation; please re-validate before restoring.',
        409
      );
    }

    const dryPlan = await buildRestorePlan(validated);

    if (dryRun) {
      return {
        dryRun: true,
        valid: true,
        summary: dryPlan.summary,
        visitorsToRestore: dryPlan.visitorsToRestore.map((v) => ({
          id: v.id,
          name: v.name,
          locked: v.locked,
          deletedAt: v.deletedAt,
          pageCount: v.pages.length,
          hasPhoto: Boolean(v.photoAssetId),
        })),
        visitorsSkipped: dryPlan.visitorsSkipped,
        mediaToRestoreCount: dryPlan.mediaToRestore.length,
        mediaSkippedCount: dryPlan.mediaSkipped.length,
        secretsStatus: validated.secretsStatus,
        warnings: dryPlan.warnings,
      };
    }

    if (confirm !== true) {
      throw new BackupValidationError(
        'Explicit confirmation (confirm: true) is required to execute restoration.',
        400
      );
    }

    if (restoreEncryptedSecrets) {
      if (validated.secretsStatus !== 'encrypted_verified') {
        throw new BackupValidationError(
          'Cannot restore encrypted secrets without a verified secrets.enc.json and decryption key.',
          400
        );
      }
      const targetHasExistingAuth = Boolean(
        dryPlan.existingSettings.hmacSecret || dryPlan.existingSettings.pinHash
      );
      if (targetHasExistingAuth && confirmReplaceAuthSecrets !== true) {
        throw new BackupValidationError(
          'Explicit secondary authorization (confirmReplaceAuthSecrets: true) is required before replacing existing authentication secrets.',
          403
        );
      }
    }

    const restoreId = crypto.randomUUID();
    await db.restores.createRestoreRun({
      id: restoreId,
      restoreSource,
      sourceFilename: sourceFilename ? String(sourceFilename).slice(0, 200) : null,
      archiveSha256: validated.archiveSha256,
    });

    const newlyUploadedStorageObjects = [];
    let currentStage = 'staging_media';
    let dbCommitted = false;

    try {
      // Stage 1: Stage missing media binaries into Storage and verify uploaded SHA-256.
      const mediaPrepared = [];
      for (const asset of dryPlan.mediaToRestore) {
        if (asset.deletionState === 'storage_deleted') {
          mediaPrepared.push({ asset, uploadedNew: false, existingVerified: false });
          continue;
        }

        const buf = validated.filesMap.get(asset.archivePath);
        const alreadyExists = await storage.exists({
          bucket: asset.targetBucket,
          path: asset.storagePath,
        });

        if (alreadyExists) {
          await storage.download({
            bucket: asset.targetBucket,
            path: asset.storagePath,
            expectedSha256: asset.sha256,
          });
          mediaPrepared.push({ asset, uploadedNew: false, existingVerified: true });
        } else {
          await storage.upload({
            bucket: asset.targetBucket,
            path: asset.storagePath,
            body: buf,
            contentType: asset.mimeType,
            upsert: false,
            metadata: {
              restoreId,
              assetId: asset.id,
              ownerScope: asset.ownerScope,
            },
          });
          newlyUploadedStorageObjects.push({
            bucket: asset.targetBucket,
            path: asset.storagePath,
          });
          await storage.download({
            bucket: asset.targetBucket,
            path: asset.storagePath,
            expectedSha256: asset.sha256,
          });
          mediaPrepared.push({ asset, uploadedNew: true, existingVerified: true });
        }
      }

      // Stage 2: Atomic database transaction preserving IDs, timestamps, pages, and deletion states.
      currentStage = 'committing_db';
      const commitResult = await db.withTransaction(async (tx) => {
        const txPlan = await buildRestorePlan(validated, tx);
        const restoredVisitors = [];
        const txSkipped = [...txPlan.visitorsSkipped];
        const restoredMedia = [];

        const visitorMediaByVisitor = new Map();
        const ownerMedia = [];
        const allowedMediaIds = new Set(txPlan.mediaToRestore.map((m) => m.id));

        for (const m of txPlan.mediaToRestore) {
          if (m.ownerScope === 'visitor') {
            if (!visitorMediaByVisitor.has(m.visitorId)) visitorMediaByVisitor.set(m.visitorId, []);
            visitorMediaByVisitor.get(m.visitorId).push(m);
          } else {
            ownerMedia.push(m);
          }
        }

        for (const v of txPlan.visitorsToRestore) {
          // Insert visitor row with photoAssetId=null first to satisfy circular FK cleanly.
          await db.visitors.createVisitor(
            {
              id: v.id,
              name: v.name,
              nameNormalized: v.nameNormalized,
              nickname: v.nickname,
              pages: v.pages,
              cardConfig: v.cardConfig && typeof v.cardConfig === 'object' ? v.cardConfig : null,
              photoAssetId: null,
              createdAt: v.createdAt,
              updatedAt: v.updatedAt,
              locked: Boolean(v.locked),
              deletedAt: v.deletedAt,
            },
            tx
          );

          const vMedia = visitorMediaByVisitor.get(v.id) || [];
          for (const asset of vMedia) {
            const createdAsset = await db.media.restoreMediaRecord(
              {
                ...asset,
                storageBucket: asset.targetBucket,
              },
              tx
            );
            restoredMedia.push(createdAsset);
          }

          if (v.photoAssetId && allowedMediaIds.has(v.photoAssetId)) {
            await db.visitors.setPhotoAssetId(v.id, v.photoAssetId, tx);
          }

          restoredVisitors.push(v);
        }

        for (const asset of ownerMedia) {
          const createdAsset = await db.media.restoreMediaRecord(
            {
              ...asset,
              storageBucket: asset.targetBucket,
            },
            tx
          );
          restoredMedia.push(createdAsset);
        }

        let settingsUpdated = false;
        const shouldHydrateEmptyPhotos =
          txPlan.existingSettings.ownerPhotos.length === 0 &&
          Array.isArray(validated.settings.ownerPhotos) &&
          validated.settings.ownerPhotos.length > 0;

        if (Boolean(restoreSettings) || shouldHydrateEmptyPhotos || restoreEncryptedSecrets) {
          await db.settings.applyBackupSettingsSnapshot(
            {
              ownerName: Boolean(restoreSettings) ? validated.settings.ownerName : undefined,
              ownerPhotos:
                Boolean(restoreSettings) || shouldHydrateEmptyPhotos
                  ? validated.settings.ownerPhotos
                  : undefined,
              pinSalt: restoreEncryptedSecrets ? validated.decryptedSecrets?.pinSalt : undefined,
              pinHash: restoreEncryptedSecrets ? validated.decryptedSecrets?.pinHash : undefined,
              hmacSecret: restoreEncryptedSecrets ? validated.decryptedSecrets?.hmacSecret : undefined,
              restoreSecrets: Boolean(restoreEncryptedSecrets),
            },
            tx
          );
          settingsUpdated = true;
        }

        return {
          restoredVisitors,
          skippedVisitors: txSkipped,
          restoredMedia,
          settingsUpdated,
        };
      });

      dbCommitted = true;

      // Stage 3: Verify Storage + DB consistency across restored & previously committed archive assets.
      currentStage = 'verifying';
      const verifiedAssetMap = new Map(commitResult.restoredMedia.map((m) => [m.id, m]));
      for (const archiveAsset of validated.mediaAssets) {
        if (verifiedAssetMap.has(archiveAsset.id)) continue;
        const existingDbAsset = await db.media.findById(archiveAsset.id, { includeDeleted: true });
        if (existingDbAsset) {
          verifiedAssetMap.set(existingDbAsset.id, existingDbAsset);
        }
      }
      for (const m of verifiedAssetMap.values()) {
        if (m.deletionState !== 'storage_deleted') {
          const exists = await storage.exists({
            bucket: m.storageBucket,
            path: m.storagePath,
          });
          if (!exists) {
            throw new Error(`Post-restore media verification failed for asset ${m.id}.`);
          }
        }
      }

      await db.audit
        .recordEvent({
          actorType: 'owner',
          actorId: 'owner',
          action: 'owner_restore_completed',
          targetType: 'restore_run',
          targetId: restoreId,
          details: {
            restoreSource,
            backupId: validated.metadata.backupId,
            backupScope: dryPlan.summary.backupScope,
            archiveSha256: validated.archiveSha256,
            recordsRestored: commitResult.restoredVisitors.length,
            recordsSkipped: commitResult.skippedVisitors.length,
            mediaRestored: commitResult.restoredMedia.length,
            settingsUpdated: commitResult.settingsUpdated,
            authSecretsReplaced: Boolean(restoreEncryptedSecrets),
          },
        })
        .catch(() => undefined);

      const report = {
        stage: 'completed',
        backupId: validated.metadata.backupId,
        backupCreatedAt: validated.metadata.createdAt,
        restoredVisitorIds: commitResult.restoredVisitors.map((v) => v.id),
        skippedVisitors: commitResult.skippedVisitors,
        mediaRestoredCount: commitResult.restoredMedia.length,
        physicalMediaUploaded: mediaPrepared.filter((x) => x.uploadedNew).length,
        secretsStatus: validated.secretsStatus,
      };

      const completedRun = await db.restores.updateRestoreStatus(restoreId, {
        status: 'completed',
        recordsRestored: commitResult.restoredVisitors.length,
        recordsSkipped: commitResult.skippedVisitors.length,
        mediaRestored: commitResult.restoredMedia.length,
        settingsUpdated: commitResult.settingsUpdated,
        report,
        completedAt: new Date().toISOString(),
      });

      return {
        dryRun: false,
        restored: true,
        restoreRun: completedRun,
        summary: {
          ...dryPlan.summary,
          recordsRestored: commitResult.restoredVisitors.length,
          recordsSkipped: commitResult.skippedVisitors.length,
          mediaRestored: commitResult.restoredMedia.length,
          settingsUpdated: commitResult.settingsUpdated,
        },
        skippedVisitors: commitResult.skippedVisitors,
        warnings: dryPlan.warnings,
      };
    } catch (err) {
      const cleanupResults = [];
      if (!dbCommitted && newlyUploadedStorageObjects.length > 0) {
        for (const obj of newlyUploadedStorageObjects) {
          try {
            await storage.delete(obj);
            cleanupResults.push({ ...obj, cleanedUp: true });
          } catch (cleanupErr) {
            cleanupResults.push({
              ...obj,
              cleanedUp: false,
              error: sanitizeBackupArchiveError(cleanupErr),
            });
          }
        }
      }

      const errMsg = sanitizeBackupArchiveError(err);
      await db.restores
        .updateRestoreStatus(restoreId, {
          status: 'failed',
          errorDetails: errMsg,
          report: {
            stageFailed: currentStage,
            dbCommitted,
            retryable: true,
            compensatingCleanup: cleanupResults,
          },
          completedAt: new Date().toISOString(),
        })
        .catch(() => undefined);

      await db.audit
        .recordEvent({
          actorType: 'owner',
          actorId: 'owner',
          action: 'owner_restore_failed',
          targetType: 'restore_run',
          targetId: restoreId,
          details: {
            restoreSource,
            stageFailed: currentStage,
            dbCommitted,
            error: errMsg,
          },
        })
        .catch(() => undefined);

      throw err;
    }
  }

  return {
    validateBackupArchive,
    runRestore,
  };
}
