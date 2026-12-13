import crypto from 'node:crypto';
import { BOOK_CONFIG } from '../../../shared/bookConfig.js';

function parseJsonArray(val) {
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

function toIso(val) {
  if (!val) return new Date().toISOString();
  return val instanceof Date ? val.toISOString() : String(val);
}

function mapSettingsRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    ownerName: String(row.owner_name || ''),
    pinSalt: String(row.pin_salt || ''),
    pinHash: String(row.pin_hash || ''),
    hmacSecret: String(row.hmac_secret || ''),
    ownerPhotos: parseJsonArray(row.owner_photos_json),
    updatedAt: toIso(row.updated_at),
  };
}

export function createSettingsRepository(adapter) {
  const exec = (tx) => tx || adapter;

  async function getSettings(tx) {
    const res = await exec(tx).query(
      'SELECT id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at FROM app_settings WHERE id = 1'
    );
    return mapSettingsRow(res.rows[0]);
  }

  async function initializeSettings(defaults = {}, tx) {
    const run = async (trx) => {
      const existing = await getSettings(trx);
      const now = new Date().toISOString();
      const targetOwnerDefault =
        String(defaults.ownerName || process.env.OWNER_NAME || BOOK_CONFIG.ownerName).trim() ||
        BOOK_CONFIG.ownerName;

      if (existing) {
        let changed = false;
        let ownerName = existing.ownerName;
        if (ownerName === 'Aanya') {
          ownerName = targetOwnerDefault;
          changed = true;
        }
        const filteredPhotos = existing.ownerPhotos.filter(
          (p) => p && typeof p.id === 'string' && !p.id.startsWith('default-')
        );
        if (filteredPhotos.length !== existing.ownerPhotos.length) {
          changed = true;
        }
        if (changed) {
          const upd = await trx.query(
            `UPDATE app_settings
             SET owner_name = $1, owner_photos_json = $2, updated_at = $3
             WHERE id = 1
             RETURNING id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at`,
            [ownerName, JSON.stringify(filteredPhotos), now]
          );
          return mapSettingsRow(upd.rows[0]);
        }
        return existing;
      }

      const hmacSecret =
        typeof defaults.hmacSecret === 'string' && defaults.hmacSecret.length >= 32
          ? defaults.hmacSecret
          : crypto.randomBytes(32).toString('hex');
      const pinSalt = typeof defaults.pinSalt === 'string' ? defaults.pinSalt : '';
      const pinHash = typeof defaults.pinHash === 'string' ? defaults.pinHash : '';
      const ownerPhotos = Array.isArray(defaults.ownerPhotos) ? defaults.ownerPhotos : [];

      await trx.query(
        `INSERT INTO app_settings (id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at)
         VALUES (1, $1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [targetOwnerDefault, pinSalt, pinHash, hmacSecret, JSON.stringify(ownerPhotos), now]
      );

      return getSettings(trx);
    };

    return tx ? run(tx) : adapter.withTransaction(run);
  }

  async function updateOwnerName(ownerName, tx) {
    const clean = String(ownerName || '').trim().slice(0, 80);
    const now = new Date().toISOString();
    const res = await exec(tx).query(
      `UPDATE app_settings
       SET owner_name = $1, updated_at = $2
       WHERE id = 1
       RETURNING id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at`,
      [clean, now]
    );
    return mapSettingsRow(res.rows[0]);
  }

  async function updateOwnerPhotos(ownerPhotos, tx) {
    const list = Array.isArray(ownerPhotos) ? ownerPhotos : [];
    const now = new Date().toISOString();
    const res = await exec(tx).query(
      `UPDATE app_settings
       SET owner_photos_json = $1, updated_at = $2
       WHERE id = 1
       RETURNING id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at`,
      [JSON.stringify(list), now]
    );
    return mapSettingsRow(res.rows[0]);
  }

  async function updatePin({ pinSalt, pinHash }, tx) {
    const now = new Date().toISOString();
    const res = await exec(tx).query(
      `UPDATE app_settings
       SET pin_salt = $1, pin_hash = $2, updated_at = $3
       WHERE id = 1
       RETURNING id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at`,
      [String(pinSalt || ''), String(pinHash || ''), now]
    );
    return mapSettingsRow(res.rows[0]);
  }

  async function updateSettings({ ownerName, ownerPhotos, pinSalt, pinHash }, tx) {
    const run = async (trx) => {
      const current = await initializeSettings({}, trx);
      const nextName =
        typeof ownerName === 'string' && ownerName.trim()
          ? ownerName.trim().slice(0, 80)
          : current.ownerName;
      const nextPhotos = Array.isArray(ownerPhotos) ? ownerPhotos : current.ownerPhotos;
      const nextSalt = typeof pinSalt === 'string' ? pinSalt : current.pinSalt;
      const nextHash = typeof pinHash === 'string' ? pinHash : current.pinHash;
      const now = new Date().toISOString();

      // Never modify hmac_secret on routine settings updates
      const res = await trx.query(
        `UPDATE app_settings
         SET owner_name = $1, owner_photos_json = $2, pin_salt = $3, pin_hash = $4, updated_at = $5
         WHERE id = 1
         RETURNING id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at`,
        [nextName, JSON.stringify(nextPhotos), nextSalt, nextHash, now]
      );
      return mapSettingsRow(res.rows[0]);
    };

    return tx ? run(tx) : adapter.withTransaction(run);
  }

  async function applyBackupSettingsSnapshot(
    { ownerName, ownerPhotos, pinSalt, pinHash, hmacSecret, restoreSecrets = false },
    tx
  ) {
    const run = async (trx) => {
      const current = await initializeSettings({}, trx);
      const nextName =
        typeof ownerName === 'string' && ownerName.trim()
          ? ownerName.trim().slice(0, 80)
          : current.ownerName;
      const nextPhotos = Array.isArray(ownerPhotos) ? ownerPhotos : current.ownerPhotos;
      const nextSalt = restoreSecrets && typeof pinSalt === 'string' ? pinSalt : current.pinSalt;
      const nextHash = restoreSecrets && typeof pinHash === 'string' ? pinHash : current.pinHash;
      const nextHmac =
        restoreSecrets && typeof hmacSecret === 'string' && hmacSecret.length >= 32
          ? hmacSecret
          : current.hmacSecret;
      const now = new Date().toISOString();

      const res = await trx.query(
        `UPDATE app_settings
         SET owner_name = $1, owner_photos_json = $2, pin_salt = $3, pin_hash = $4, hmac_secret = $5, updated_at = $6
         WHERE id = 1
         RETURNING id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at`,
        [nextName, JSON.stringify(nextPhotos), nextSalt, nextHash, nextHmac, now]
      );
      return mapSettingsRow(res.rows[0]);
    };

    return tx ? run(tx) : adapter.withTransaction(run);
  }

  return {
    getSettings,
    initializeSettings,
    updateOwnerName,
    updateOwnerPhotos,
    updatePin,
    updateSettings,
    applyBackupSettingsSnapshot,
  };
}
