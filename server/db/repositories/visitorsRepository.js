import crypto from 'node:crypto';
import { NotFoundError, UniqueConstraintError } from '../errors.js';

function parsePages(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function parseCardConfig(val) {
  if (val && typeof val === 'object' && !Array.isArray(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function toIsoOrNull(val) {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

function mapVisitorRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    name: String(row.name),
    nameNormalized: String(row.name_normalized),
    nickname: row.nickname ?? null,
    pages: parsePages(row.pages_json),
    cardConfig: parseCardConfig(row.card_config_json),
    photoAssetId: row.photo_asset_id ?? null,
    photoLegacy: row.photo ?? null,
    createdAt: toIsoOrNull(row.created_at),
    updatedAt: toIsoOrNull(row.updated_at),
    locked: Boolean(row.locked),
    deletedAt: toIsoOrNull(row.deleted_at),
  };
}

export function createVisitorsRepository(adapter) {
  const exec = (tx) => tx || adapter;

  const baseSelect = `
    SELECT id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id,
           ${adapter.dialect === 'sqlite' ? 'photo,' : 'NULL AS photo,'}
           created_at, updated_at, locked, deleted_at
    FROM visitors
  `;

  async function createVisitor(input, tx) {
    const id = String(input.id || crypto.randomUUID());
    const name = String(input.name || '').trim();
    const nameNormalized = String(input.nameNormalized || name).trim().toLowerCase();
    const nickname = input.nickname ? String(input.nickname) : null;
    const pages = Array.isArray(input.pages) ? input.pages : [];
    const cardConfig = parseCardConfig(input.cardConfig);
    const photoAssetId = input.photoAssetId ?? null;
    const photoLegacy = input.photoLegacy ?? null;
    const createdAt = toIsoOrNull(input.createdAt) || new Date().toISOString();
    const updatedAt = toIsoOrNull(input.updatedAt) || createdAt;
    const locked = Boolean(input.locked);
    const deletedAt = toIsoOrNull(input.deletedAt);

    if (adapter.dialect === 'sqlite') {
      const res = await exec(tx).query(
        `INSERT INTO visitors (
           id, name, name_normalized, nickname, pages_json, card_config_json, photo, photo_asset_id, created_at, updated_at, locked, deleted_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, photo, created_at, updated_at, locked, deleted_at`,
        [
          id,
          name,
          nameNormalized,
          nickname,
          JSON.stringify(pages),
          cardConfig ? JSON.stringify(cardConfig) : null,
          photoLegacy,
          photoAssetId,
          createdAt,
          updatedAt,
          locked,
          deletedAt,
        ]
      );
      return mapVisitorRow(res.rows[0]);
    }

    const res = await exec(tx).query(
      `INSERT INTO visitors (
         id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, created_at, updated_at, locked, deleted_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, NULL AS photo, created_at, updated_at, locked, deleted_at`,
      [
        id,
        name,
        nameNormalized,
        nickname,
        JSON.stringify(pages),
        cardConfig ? JSON.stringify(cardConfig) : null,
        photoAssetId,
        createdAt,
        updatedAt,
        locked,
        deletedAt,
      ]
    );
    return mapVisitorRow(res.rows[0]);
  }

  async function findById(id, { includeDeleted = false } = {}, tx) {
    const filter = includeDeleted ? '' : 'AND deleted_at IS NULL';
    const res = await exec(tx).query(
      `${baseSelect} WHERE id = $1 ${filter}`,
      [String(id)]
    );
    return mapVisitorRow(res.rows[0]);
  }

  async function findByNormalizedName(nameNormalized, { includeDeleted = false } = {}, tx) {
    const clean = String(nameNormalized || '').trim().toLowerCase();
    const filter = includeDeleted ? '' : 'AND deleted_at IS NULL';
    const res = await exec(tx).query(
      `${baseSelect} WHERE name_normalized = $1 ${filter} ORDER BY created_at ASC LIMIT 1`,
      [clean]
    );
    return mapVisitorRow(res.rows[0]);
  }

  async function listActive(tx) {
    const res = await exec(tx).query(
      `${baseSelect} WHERE deleted_at IS NULL ORDER BY created_at ASC`
    );
    return res.rows.map(mapVisitorRow);
  }

  async function listTrash(tx) {
    const res = await exec(tx).query(
      `${baseSelect} WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`
    );
    return res.rows.map(mapVisitorRow);
  }

  async function listAll(tx) {
    const res = await exec(tx).query(`${baseSelect} ORDER BY created_at ASC`);
    return res.rows.map(mapVisitorRow);
  }

  async function updateVisitorContent(id, patch = {}, tx) {
    const run = async (trx) => {
      const current = await findById(id, { includeDeleted: false }, trx);
      if (!current) {
        throw new NotFoundError('Visitor entry not found.');
      }

      const nickname =
        patch.nickname !== undefined ? (patch.nickname ? String(patch.nickname) : null) : current.nickname;
      const pages = Array.isArray(patch.pages) ? patch.pages : current.pages;
      const photoAssetId = patch.clearPhoto
        ? null
        : patch.photoAssetId !== undefined
          ? patch.photoAssetId
          : current.photoAssetId;
      const now = new Date().toISOString();

      if (adapter.dialect === 'sqlite') {
        const photoLegacy = patch.clearPhoto
          ? null
          : patch.photoLegacy !== undefined
            ? patch.photoLegacy
            : current.photoLegacy;
        const res = await trx.query(
          `UPDATE visitors
           SET nickname = $1, pages_json = $2, photo = $3, photo_asset_id = $4, updated_at = $5
           WHERE id = $6 AND deleted_at IS NULL
           RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, photo, created_at, updated_at, locked, deleted_at`,
          [nickname, JSON.stringify(pages), photoLegacy, photoAssetId, now, String(id)]
        );
        return mapVisitorRow(res.rows[0]);
      }

      const res = await trx.query(
        `UPDATE visitors
         SET nickname = $1, pages_json = $2, photo_asset_id = $3, updated_at = $4
         WHERE id = $5 AND deleted_at IS NULL
         RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, NULL AS photo, created_at, updated_at, locked, deleted_at`,
        [nickname, JSON.stringify(pages), photoAssetId, now, String(id)]
      );
      return mapVisitorRow(res.rows[0]);
    };

    return tx ? run(tx) : adapter.withTransaction(run);
  }

  async function updateVisitorCardConfig(id, cardConfig, tx) {
    const normalized = parseCardConfig(cardConfig);
    const now = new Date().toISOString();
    const res = await exec(tx).query(
      `UPDATE visitors
       SET card_config_json = $1, updated_at = $2
       WHERE id = $3 AND deleted_at IS NULL
       RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, ${
         adapter.dialect === 'sqlite' ? 'photo,' : 'NULL AS photo,'
       } created_at, updated_at, locked, deleted_at`,
      [normalized ? JSON.stringify(normalized) : null, now, String(id)]
    );
    const row = mapVisitorRow(res.rows[0]);
    if (!row) {
      throw new NotFoundError('Visitor entry not found.');
    }
    return row;
  }

  async function lockVisitor(id, patch = {}, tx) {
    const run = async (trx) => {
      const current = await findById(id, { includeDeleted: false }, trx);
      if (!current) {
        throw new NotFoundError('Visitor entry not found.');
      }

      const nickname =
        patch.nickname !== undefined ? (patch.nickname ? String(patch.nickname) : null) : current.nickname;
      const pages = Array.isArray(patch.pages) ? patch.pages : current.pages;
      const cardConfig =
        patch.cardConfig !== undefined ? parseCardConfig(patch.cardConfig) : current.cardConfig;
      const photoAssetId = patch.clearPhoto
        ? null
        : patch.photoAssetId !== undefined
          ? patch.photoAssetId
          : current.photoAssetId;
      const now = new Date().toISOString();

      if (adapter.dialect === 'sqlite') {
        const photoLegacy = patch.clearPhoto
          ? null
          : patch.photoLegacy !== undefined
            ? patch.photoLegacy
            : current.photoLegacy;
        const res = await trx.query(
          `UPDATE visitors
           SET nickname = $1, pages_json = $2, card_config_json = $3, photo = $4, photo_asset_id = $5, locked = 1, updated_at = $6
           WHERE id = $7 AND deleted_at IS NULL
           RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, photo, created_at, updated_at, locked, deleted_at`,
          [
            nickname,
            JSON.stringify(pages),
            cardConfig ? JSON.stringify(cardConfig) : null,
            photoLegacy,
            photoAssetId,
            now,
            String(id),
          ]
        );
        return mapVisitorRow(res.rows[0]);
      }

      const res = await trx.query(
        `UPDATE visitors
         SET nickname = $1, pages_json = $2, card_config_json = $3, photo_asset_id = $4, locked = TRUE, updated_at = $5
         WHERE id = $6 AND deleted_at IS NULL
         RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, NULL AS photo, created_at, updated_at, locked, deleted_at`,
        [
          nickname,
          JSON.stringify(pages),
          cardConfig ? JSON.stringify(cardConfig) : null,
          photoAssetId,
          now,
          String(id),
        ]
      );
      return mapVisitorRow(res.rows[0]);
    };

    return tx ? run(tx) : adapter.withTransaction(run);
  }

  async function softDeleteVisitor(id, deletedAt = new Date().toISOString(), tx) {
    const stamp = toIsoOrNull(deletedAt) || new Date().toISOString();
    const res = await exec(tx).query(
      `UPDATE visitors
       SET deleted_at = $1, updated_at = $1
       WHERE id = $2 AND deleted_at IS NULL
       RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, ${
         adapter.dialect === 'sqlite' ? 'photo,' : 'NULL AS photo,'
       } created_at, updated_at, locked, deleted_at`,
      [stamp, String(id)]
    );
    return mapVisitorRow(res.rows[0]);
  }

  async function restoreVisitor(id, tx) {
    const run = async (trx) => {
      const target = await findById(id, { includeDeleted: true }, trx);
      if (!target || !target.deletedAt) {
        return null;
      }

      const conflict = await findByNormalizedName(target.nameNormalized, { includeDeleted: false }, trx);
      if (conflict && conflict.id !== target.id) {
        throw new UniqueConstraintError(
          `Cannot restore "${target.name}" because an active entry with the same name already exists.`
        );
      }

      const now = new Date().toISOString();
      const res = await trx.query(
        `UPDATE visitors
         SET deleted_at = NULL, updated_at = $1
         WHERE id = $2 AND deleted_at IS NOT NULL
         RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, ${
           adapter.dialect === 'sqlite' ? 'photo,' : 'NULL AS photo,'
         } created_at, updated_at, locked, deleted_at`,
        [now, String(id)]
      );
      return mapVisitorRow(res.rows[0]);
    };

    return tx ? run(tx) : adapter.withTransaction(run);
  }

  async function restoreMany(ids, tx) {
    const uniqueIds = [...new Set((ids || []).map(String).filter(Boolean))];
    const run = async (trx) => {
      const restored = [];
      const conflicts = [];
      for (const id of uniqueIds) {
        try {
          const item = await restoreVisitor(id, trx);
          if (item) restored.push(item);
        } catch (err) {
          if (err instanceof UniqueConstraintError) {
            conflicts.push({ id, reason: err.message });
          } else {
            throw err;
          }
        }
      }
      return { restored, conflicts };
    };

    return tx ? run(tx) : adapter.withTransaction(run);
  }

  async function setPhotoAssetId(id, photoAssetId, tx) {
    const res = await exec(tx).query(
      `UPDATE visitors
       SET photo_asset_id = $1
       WHERE id = $2
       RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, ${
         adapter.dialect === 'sqlite' ? 'photo,' : 'NULL AS photo,'
       } created_at, updated_at, locked, deleted_at`,
      [photoAssetId ?? null, String(id)]
    );
    return mapVisitorRow(res.rows[0]);
  }

  async function permanentlyDeleteVisitor(id, tx) {
    const res = await exec(tx).query(
      `DELETE FROM visitors
       WHERE id = $1
       RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, ${
         adapter.dialect === 'sqlite' ? 'photo,' : 'NULL AS photo,'
       } created_at, updated_at, locked, deleted_at`,
      [String(id)]
    );
    return mapVisitorRow(res.rows[0]);
  }

  async function permanentlyDeleteMany(ids, tx) {
    const uniqueIds = [...new Set((ids || []).map(String).filter(Boolean))];
    if (uniqueIds.length === 0) return [];
    const placeholders = uniqueIds.map((_, i) => `$${i + 1}`).join(', ');
    const res = await exec(tx).query(
      `DELETE FROM visitors
       WHERE id IN (${placeholders})
       RETURNING id, name, name_normalized, nickname, pages_json, card_config_json, photo_asset_id, ${
         adapter.dialect === 'sqlite' ? 'photo,' : 'NULL AS photo,'
       } created_at, updated_at, locked, deleted_at`,
      uniqueIds
    );
    return res.rows.map(mapVisitorRow);
  }

  return {
    createVisitor,
    findById,
    findByNormalizedName,
    listActive,
    listTrash,
    listAll,
    updateVisitorContent,
    updateVisitorCardConfig,
    lockVisitor,
    softDeleteVisitor,
    restoreVisitor,
    restoreMany,
    setPhotoAssetId,
    permanentlyDeleteVisitor,
    permanentlyDeleteMany,
  };
}
