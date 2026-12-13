import crypto from 'node:crypto';

function toIsoOrNull(val) {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

function parseReport(val) {
  if (val && typeof val === 'object' && !Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

function mapRestoreRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    restoreSource: String(row.restore_source),
    sourceFilename: row.source_filename ?? null,
    archiveSha256: row.archive_sha256 ?? null,
    status: String(row.status),
    recordsRestored: Number(row.records_restored ?? 0),
    recordsSkipped: Number(row.records_skipped ?? 0),
    mediaRestored: Number(row.media_restored ?? 0),
    settingsUpdated: Boolean(row.settings_updated),
    report: parseReport(row.report),
    errorDetails: row.error_details ?? null,
    startedAt: toIsoOrNull(row.started_at),
    completedAt: toIsoOrNull(row.completed_at),
  };
}

export function createRestoreRepository(adapter) {
  const exec = (tx) => tx || adapter;

  async function createRestoreRun(input, tx) {
    const id = String(input.id || crypto.randomUUID());
    const startedAt = toIsoOrNull(input.startedAt) || new Date().toISOString();
    const res = await exec(tx).query(
      `INSERT INTO restore_runs (
         id, restore_source, source_filename, archive_sha256, status, started_at
       )
       VALUES ($1, $2, $3, $4, 'started', $5)
       RETURNING *`,
      [
        id,
        String(input.restoreSource),
        input.sourceFilename ?? null,
        input.archiveSha256 ? String(input.archiveSha256).toLowerCase() : null,
        startedAt,
      ]
    );
    return mapRestoreRow(res.rows[0]);
  }

  async function updateRestoreStatus(id, patch, tx) {
    const completedAt =
      patch.completedAt !== undefined
        ? toIsoOrNull(patch.completedAt)
        : patch.status === 'completed' || patch.status === 'failed'
          ? new Date().toISOString()
          : null;

    const res = await exec(tx).query(
      `UPDATE restore_runs
       SET status = COALESCE($1, status),
           records_restored = COALESCE($2, records_restored),
           records_skipped = COALESCE($3, records_skipped),
           media_restored = COALESCE($4, media_restored),
           settings_updated = COALESCE($5, settings_updated),
           report = COALESCE($6, report),
           error_details = COALESCE($7, error_details),
           completed_at = COALESCE($8, completed_at)
       WHERE id = $9
       RETURNING *`,
      [
        patch.status ?? null,
        patch.recordsRestored ?? null,
        patch.recordsSkipped ?? null,
        patch.mediaRestored ?? null,
        patch.settingsUpdated ?? null,
        patch.report ? JSON.stringify(patch.report) : null,
        patch.errorDetails ?? null,
        completedAt,
        String(id),
      ]
    );
    return mapRestoreRow(res.rows[0]);
  }

  async function findById(id, tx) {
    const res = await exec(tx).query('SELECT * FROM restore_runs WHERE id = $1', [String(id)]);
    return mapRestoreRow(res.rows[0]);
  }

  async function listRecent(limit = 20, tx) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 20));
    const res = await exec(tx).query(
      'SELECT * FROM restore_runs ORDER BY started_at DESC LIMIT $1',
      [safeLimit]
    );
    return res.rows.map(mapRestoreRow);
  }

  return {
    createRestoreRun,
    updateRestoreStatus,
    findById,
    listRecent,
  };
}
