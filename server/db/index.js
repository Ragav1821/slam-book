import { resolveDbConfig } from './config.js';
import { createPostgresAdapter } from './postgres.js';
import { createSqliteAdapter } from './sqlite.js';
import { createAuditRepository } from './repositories/auditRepository.js';
import { createBackupRepository } from './repositories/backupRepository.js';
import { createMediaRepository } from './repositories/mediaRepository.js';
import { createRestoreRepository } from './repositories/restoreRepository.js';
import { createSettingsRepository } from './repositories/settingsRepository.js';
import { createVisitorsRepository } from './repositories/visitorsRepository.js';

export * from './errors.js';
export { resolveDbConfig } from './config.js';

export async function createDatabaseLayer(overrides = {}) {
  const config = resolveDbConfig(overrides);
  const adapter =
    config.dialect === 'postgres' ? createPostgresAdapter(config) : createSqliteAdapter(config);

  await adapter.connect();
  await adapter.healthCheck();

  const settings = createSettingsRepository(adapter);
  const visitors = createVisitorsRepository(adapter);
  const media = createMediaRepository(adapter);
  const audit = createAuditRepository(adapter);
  const backups = createBackupRepository(adapter);
  const restores = createRestoreRepository(adapter);

  return {
    dialect: adapter.dialect,
    config: {
      nodeEnv: config.nodeEnv,
      isProduction: config.isProduction,
      dialect: config.dialect,
      dbPath: config.dialect === 'sqlite' ? config.dbPath : null,
      databaseSsl: config.dialect === 'postgres' ? config.databaseSsl : null,
    },
    healthCheck: () => adapter.healthCheck(),
    query: (text, values) => adapter.query(text, values),
    withTransaction: (fn) => adapter.withTransaction(fn),
    close: () => adapter.close(),
    settings,
    visitors,
    media,
    audit,
    backups,
    restores,
  };
}

let sharedDbPromise = null;

export async function initDatabase(overrides = {}) {
  if (!sharedDbPromise) {
    sharedDbPromise = createDatabaseLayer(overrides).catch((err) => {
      sharedDbPromise = null;
      throw err;
    });
  }
  return sharedDbPromise;
}

export async function closeDatabase() {
  if (!sharedDbPromise) return;
  const instance = await sharedDbPromise;
  sharedDbPromise = null;
  await instance.close();
}
