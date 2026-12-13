import path from 'node:path';
import { DatabaseConfigError } from './errors.js';

export function resolveDbConfig(overrides = {}) {
  const nodeEnv = String(overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development').trim() || 'development';
  const isProduction = nodeEnv === 'production';

  const databaseUrl = String(overrides.databaseUrl ?? process.env.DATABASE_URL ?? '').trim();
  const dbPathRaw = String(overrides.dbPath ?? process.env.DB_PATH ?? './data/slam.db').trim() || './data/slam.db';
  const dbPath = path.resolve(dbPathRaw);

  const sslRaw = overrides.databaseSsl ?? process.env.DATABASE_SSL;
  const databaseSsl = sslRaw === undefined ? true : String(sslRaw).toLowerCase() !== 'false';

  if (isProduction) {
    if (!databaseUrl) {
      throw new DatabaseConfigError(
        'DATABASE_URL environment variable is required when NODE_ENV=production. Refusing to fall back to local SQLite.'
      );
    }
    if (!/^postgres(?:ql)?:\/\//i.test(databaseUrl)) {
      throw new DatabaseConfigError('DATABASE_URL must be a valid PostgreSQL connection URI.');
    }
  }

  const dialect = isProduction
    ? 'postgres'
    : overrides.dialect || (databaseUrl ? 'postgres' : 'sqlite');

  if (dialect === 'postgres' && !databaseUrl) {
    throw new DatabaseConfigError('DATABASE_URL is required for PostgreSQL mode.');
  }

  return {
    nodeEnv,
    isProduction,
    dialect,
    databaseUrl,
    databaseSsl,
    dbPath,
    poolMax: Number(overrides.poolMax ?? process.env.DB_POOL_MAX ?? 10),
    connectionTimeoutMs: Number(overrides.connectionTimeoutMs ?? process.env.DB_CONNECT_TIMEOUT_MS ?? 10000),
  };
}
