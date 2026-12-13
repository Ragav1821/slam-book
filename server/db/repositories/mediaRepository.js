import crypto from 'node:crypto';

function toIsoOrNull(val) {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

const MEDIA_SELECT_COLS =
  'id, owner_scope, visitor_id, sort_order, storage_bucket, storage_path, mime_type, byte_size, sha256, caption, created_at, deleted_at, deletion_state, deletion_error, deletion_updated_at';

function mapMediaRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    visitorId: row.visitor_id ?? null,
    sortOrder: Number(row.sort_order ?? 0),
    storageBucket: String(row.storage_bucket),
    storagePath: String(row.storage_path),
    mimeType: String(row.mime_type),
    byteSize: Number(row.byte_size ?? 0),
    sha256: String(row.sha256),
    caption: row.caption ?? null,
    createdAt: toIsoOrNull(row.created_at),
    deletedAt: toIsoOrNull(row.deleted_at),
    deletionState: String(row.deletion_state || 'active'),
    deletionError: row.deletion_error ?? null,
    deletionUpdatedAt: toIsoOrNull(row.deletion_updated_at),
  };
}

export function createMediaRepository(adapter) {
  const exec = (tx) => tx || adapter;

  async function createMedia(input, tx) {
    const id = String(input.id || crypto.randomUUID());
    const ownerScope = String(input.ownerScope);
    const visitorId = input.visitorId ? String(input.visitorId) : null;
    const sortOrder = Number(input.sortOrder ?? 0);
    const storageBucket = String(input.storageBucket);
    const storagePath = String(input.storagePath);
    const mimeType = String(input.mimeType);
    const byteSize = Number(input.byteSize);
    const sha256 = String(input.sha256).toLowerCase();
    const caption = input.caption ? String(input.caption) : null;
    const createdAt = toIsoOrNull(input.createdAt) || new Date().toISOString();

    const res = await exec(tx).query(
      `INSERT INTO media_assets (
         id, owner_scope, visitor_id, sort_order, storage_bucket, storage_path, mime_type, byte_size, sha256, caption, created_at, deletion_state
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'active')
       RETURNING ${MEDIA_SELECT_COLS}`,
      [id, ownerScope, visitorId, sortOrder, storageBucket, storagePath, mimeType, byteSize, sha256, caption, createdAt]
    );
    return mapMediaRow(res.rows[0]);
  }

  async function findById(id, { includeDeleted = false } = {}, tx) {
    const filter = includeDeleted ? '' : 'AND deleted_at IS NULL';
    const res = await exec(tx).query(
      `SELECT ${MEDIA_SELECT_COLS}
       FROM media_assets
       WHERE id = $1 ${filter}`,
      [String(id)]
    );
    return mapMediaRow(res.rows[0]);
  }

  async function listVisitorMedia(visitorId, { includeDeleted = false } = {}, tx) {
    const filter = includeDeleted ? '' : 'AND deleted_at IS NULL';
    const res = await exec(tx).query(
      `SELECT ${MEDIA_SELECT_COLS}
       FROM media_assets
       WHERE visitor_id = $1 ${filter}
       ORDER BY created_at DESC`,
      [String(visitorId)]
    );
    return res.rows.map(mapMediaRow);
  }

  async function listOwnerMedia(ownerScope = null, { includeDeleted = false } = {}, tx) {
    const filter = includeDeleted ? '' : 'AND deleted_at IS NULL';
    if (ownerScope) {
      const res = await exec(tx).query(
        `SELECT ${MEDIA_SELECT_COLS}
         FROM media_assets
         WHERE owner_scope = $1 ${filter}
         ORDER BY sort_order ASC, created_at ASC`,
        [String(ownerScope)]
      );
      return res.rows.map(mapMediaRow);
    }

    const res = await exec(tx).query(
      `SELECT ${MEDIA_SELECT_COLS}
       FROM media_assets
       WHERE owner_scope <> 'visitor' ${filter}
       ORDER BY sort_order ASC, created_at ASC`
    );
    return res.rows.map(mapMediaRow);
  }

  async function listAllMedia({ includeDeleted = true } = {}, tx) {
    const filter = includeDeleted ? '' : 'WHERE deleted_at IS NULL';
    const res = await exec(tx).query(
      `SELECT ${MEDIA_SELECT_COLS}
       FROM media_assets
       ${filter}
       ORDER BY created_at ASC, sort_order ASC, id ASC`
    );
    return res.rows.map(mapMediaRow);
  }

  async function findByBucketPath(storageBucket, storagePath, tx) {
    const res = await exec(tx).query(
      `SELECT ${MEDIA_SELECT_COLS}
       FROM media_assets
       WHERE storage_bucket = $1 AND storage_path = $2`,
      [String(storageBucket), String(storagePath)]
    );
    return mapMediaRow(res.rows[0]);
  }

  async function restoreMediaRecord(input, tx) {
    const id = String(input.id);
    const ownerScope = String(input.ownerScope);
    const visitorId = input.visitorId ? String(input.visitorId) : null;
    const sortOrder = Number(input.sortOrder ?? 0);
    const storageBucket = String(input.storageBucket);
    const storagePath = String(input.storagePath);
    const mimeType = String(input.mimeType);
    const byteSize = Number(input.byteSize);
    const sha256 = String(input.sha256).toLowerCase();
    const caption = input.caption ? String(input.caption) : null;
    const createdAt = toIsoOrNull(input.createdAt) || new Date().toISOString();
    const deletedAt = toIsoOrNull(input.deletedAt);
    const deletionState = String(input.deletionState || 'active');
    const deletionError = input.deletionError ? String(input.deletionError) : null;
    const deletionUpdatedAt = toIsoOrNull(input.deletionUpdatedAt);

    const res = await exec(tx).query(
      `INSERT INTO media_assets (
         id, owner_scope, visitor_id, sort_order, storage_bucket, storage_path, mime_type, byte_size, sha256, caption,
         created_at, deleted_at, deletion_state, deletion_error, deletion_updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
       RETURNING ${MEDIA_SELECT_COLS}`,
      [
        id,
        ownerScope,
        visitorId,
        sortOrder,
        storageBucket,
        storagePath,
        mimeType,
        byteSize,
        sha256,
        caption,
        createdAt,
        deletedAt,
        deletionState,
        deletionError,
        deletionUpdatedAt,
      ]
    );
    return mapMediaRow(res.rows[0]);
  }

  async function markPendingDelete(id, pendingAt = new Date().toISOString(), tx) {
    const stamp = toIsoOrNull(pendingAt) || new Date().toISOString();
    const res = await exec(tx).query(
      `UPDATE media_assets
       SET deleted_at = COALESCE(deleted_at, $1),
           deletion_state = CASE WHEN deletion_state = 'storage_deleted' THEN 'storage_deleted' ELSE 'pending_delete' END,
           deletion_error = NULL,
           deletion_updated_at = $1
       WHERE id = $2
       RETURNING ${MEDIA_SELECT_COLS}`,
      [stamp, String(id)]
    );
    return mapMediaRow(res.rows[0]);
  }

  async function markStorageDeleted(id, timestamp = new Date().toISOString(), tx) {
    const stamp = toIsoOrNull(timestamp) || new Date().toISOString();
    const res = await exec(tx).query(
      `UPDATE media_assets
       SET deleted_at = COALESCE(deleted_at, $1),
           deletion_state = 'storage_deleted',
           deletion_error = NULL,
           deletion_updated_at = $1
       WHERE id = $2
       RETURNING ${MEDIA_SELECT_COLS}`,
      [stamp, String(id)]
    );
    return mapMediaRow(res.rows[0]);
  }

  async function markDeleteFailed(id, errorMessage, timestamp = new Date().toISOString(), tx) {
    const stamp = toIsoOrNull(timestamp) || new Date().toISOString();
    const cleanErr = String(errorMessage || 'Storage deletion failed').slice(0, 500);
    const res = await exec(tx).query(
      `UPDATE media_assets
       SET deleted_at = COALESCE(deleted_at, $1),
           deletion_state = 'delete_failed',
           deletion_error = $2,
           deletion_updated_at = $1
       WHERE id = $3
       RETURNING ${MEDIA_SELECT_COLS}`,
      [stamp, cleanErr, String(id)]
    );
    return mapMediaRow(res.rows[0]);
  }

  async function markRestoredVerified(id, timestamp = new Date().toISOString(), tx) {
    const stamp = toIsoOrNull(timestamp) || new Date().toISOString();
    const res = await exec(tx).query(
      `UPDATE media_assets
       SET deleted_at = NULL,
           deletion_state = 'restored_verified',
           deletion_error = NULL,
           deletion_updated_at = $1
       WHERE id = $2
       RETURNING ${MEDIA_SELECT_COLS}`,
      [stamp, String(id)]
    );
    return mapMediaRow(res.rows[0]);
  }

  async function softDeleteMedia(id, deletedAt = new Date().toISOString(), tx) {
    return markPendingDelete(id, deletedAt, tx);
  }

  async function restoreVisitorMedia(visitorId, tx) {
    const stamp = new Date().toISOString();
    const res = await exec(tx).query(
      `UPDATE media_assets
       SET deleted_at = NULL,
           deletion_state = 'restored_verified',
           deletion_error = NULL,
           deletion_updated_at = $1
       WHERE visitor_id = $2 AND deleted_at IS NOT NULL AND deletion_state <> 'storage_deleted'
       RETURNING ${MEDIA_SELECT_COLS}`,
      [stamp, String(visitorId)]
    );
    return res.rows.map(mapMediaRow);
  }

  async function permanentlyDeleteMedia(id, tx) {
    const res = await exec(tx).query(
      `DELETE FROM media_assets
       WHERE id = $1
       RETURNING ${MEDIA_SELECT_COLS}`,
      [String(id)]
    );
    return mapMediaRow(res.rows[0]);
  }

  return {
    createMedia,
    findById,
    findByBucketPath,
    listVisitorMedia,
    listOwnerMedia,
    listAllMedia,
    restoreMediaRecord,
    markPendingDelete,
    markStorageDeleted,
    markDeleteFailed,
    markRestoredVerified,
    softDeleteMedia,
    restoreVisitorMedia,
    permanentlyDeleteMedia,
  };
}
