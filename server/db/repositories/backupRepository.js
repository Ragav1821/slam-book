import crypto from 'node:crypto';

function toIsoOrNull(val) {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

function mapBackupRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    backupType: String(row.backup_type),
    triggerSource: String(row.trigger_source),
    status: String(row.status),
    storageBucket: row.storage_bucket ?? null,
    storagePath: row.storage_path ?? null,
    visitorsActiveCount: Number(row.visitors_active_count ?? 0),
    visitorsTrashedCount: Number(row.visitors_trashed_count ?? 0),
    mediaCount: Number(row.media_count ?? 0),
    archiveByteSize: row.archive_byte_size !== null && row.archive_byte_size !== undefined
      ? Number(row.archive_byte_size)
      : null,
    archiveSha256: row.archive_sha256 ?? null,
    errorDetails: row.error_details ?? null,
    startedAt: toIsoOrNull(row.started_at),
    completedAt: toIsoOrNull(row.completed_at),
  };
}

export function createBackupRepository(adapter) {
  const exec = (tx) => tx || adapter;

  async function createBackupRun(input, tx) {
    const id = String(input.id || crypto.randomUUID());
    const startedAt = toIsoOrNull(input.startedAt) || new Date().toISOString();
    const res = await exec(tx).query(
      `INSERT INTO backup_runs (
         id, backup_type, trigger_source, status, storage_bucket, storage_path,
         visitors_active_count, visitors_trashed_count, media_count, started_at
       )
       VALUES ($1, $2, $3, 'started', $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        id,
        String(input.backupType),
        String(input.triggerSource),
        input.storageBucket ?? null,
        input.storagePath ?? null,
        Number(input.visitorsActiveCount ?? 0),
        Number(input.visitorsTrashedCount ?? 0),
        Number(input.mediaCount ?? 0),
        startedAt,
      ]
    );
    return mapBackupRow(res.rows[0]);
  }

  async function updateBackupStatus(id, patch, tx) {
    const completedAt =
      patch.completedAt !== undefined
        ? toIsoOrNull(patch.completedAt)
        : patch.status === 'completed' || patch.status === 'failed'
          ? new Date().toISOString()
          : null;

    const res = await exec(tx).query(
      `UPDATE backup_runs
       SET status = COALESCE($1, status),
           storage_bucket = COALESCE($2, storage_bucket),
           storage_path = COALESCE($3, storage_path),
           visitors_active_count = COALESCE($4, visitors_active_count),
           visitors_trashed_count = COALESCE($5, visitors_trashed_count),
           media_count = COALESCE($6, media_count),
           archive_byte_size = COALESCE($7, archive_byte_size),
           archive_sha256 = COALESCE($8, archive_sha256),
           error_details = COALESCE($9, error_details),
           completed_at = COALESCE($10, completed_at)
       WHERE id = $11
       RETURNING *`,
      [
        patch.status ?? null,
        patch.storageBucket ?? null,
        patch.storagePath ?? null,
        patch.visitorsActiveCount ?? null,
        patch.visitorsTrashedCount ?? null,
        patch.mediaCount ?? null,
        patch.archiveByteSize ?? null,
        patch.archiveSha256 ? String(patch.archiveSha256).toLowerCase() : null,
        patch.errorDetails ?? null,
        completedAt,
        String(id),
      ]
    );
    return mapBackupRow(res.rows[0]);
  }

  async function clearStorageReference(id, note = 'Expired archive pruned by retention policy', tx) {
    const res = await exec(tx).query(
      `UPDATE backup_runs
       SET storage_bucket = NULL,
           storage_path = NULL,
           error_details = $1
       WHERE id = $2
       RETURNING *`,
      [String(note).slice(0, 500), String(id)]
    );
    return mapBackupRow(res.rows[0]);
  }

  async function findById(id, tx) {
    const res = await exec(tx).query('SELECT * FROM backup_runs WHERE id = $1', [String(id)]);
    return mapBackupRow(res.rows[0]);
  }

  async function listRecent(limit = 20, tx) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 20));
    const res = await exec(tx).query(
      'SELECT * FROM backup_runs ORDER BY started_at DESC LIMIT $1',
      [safeLimit]
    );
    return res.rows.map(mapBackupRow);
  }

  return {
    createBackupRun,
    updateBackupStatus,
    clearStorageReference,
    findById,
    listRecent,
  };
}
