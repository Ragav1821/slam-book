import pg from 'pg';
import { DatabaseConnectionError, normalizeDbError } from './errors.js';

const { Pool } = pg;

export function createPostgresAdapter(config) {
  let pool = null;

  function buildExecutor(queryable) {
    return {
      dialect: 'postgres',
      async query(text, values = []) {
        try {
          // Omit statement `name` so PgBouncer / Supabase Transaction Pooler works cleanly.
          const res = await queryable.query({ text, values });
          return {
            rows: res.rows || [],
            rowCount: typeof res.rowCount === 'number' ? res.rowCount : (res.rows?.length ?? 0),
          };
        } catch (err) {
          throw normalizeDbError(err);
        }
      },
    };
  }

  return {
    dialect: 'postgres',

    async connect() {
      if (pool) return;
      const nextPool = new Pool({
        connectionString: config.databaseUrl,
        ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
        max: config.poolMax,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: config.connectionTimeoutMs,
      });

      nextPool.on('error', (err) => {
        const normalized = normalizeDbError(err);
        console.error('[DB Pool Error]', normalized.message);
      });

      try {
        const client = await nextPool.connect();
        try {
          await client.query({ text: 'SELECT 1', values: [] });
        } finally {
          client.release();
        }
        pool = nextPool;
      } catch (err) {
        await nextPool.end().catch(() => undefined);
        const normalized = normalizeDbError(err);
        throw new DatabaseConnectionError(
          `Failed to connect to PostgreSQL database: ${normalized.message}`,
          { cause: err }
        );
      }
    },

    async healthCheck() {
      if (!pool) throw new DatabaseConnectionError('PostgreSQL pool is not initialized.');
      const executor = buildExecutor(pool);
      await executor.query('SELECT 1');
      return true;
    },

    async query(text, values = []) {
      if (!pool) throw new DatabaseConnectionError('PostgreSQL pool is not initialized.');
      return buildExecutor(pool).query(text, values);
    },

    async withTransaction(fn) {
      if (!pool) throw new DatabaseConnectionError('PostgreSQL pool is not initialized.');
      let client;
      try {
        client = await pool.connect();
      } catch (err) {
        throw normalizeDbError(err);
      }

      const txExecutor = buildExecutor(client);
      try {
        await client.query({ text: 'BEGIN', values: [] });
        const result = await fn(txExecutor);
        await client.query({ text: 'COMMIT', values: [] });
        return result;
      } catch (err) {
        await client.query({ text: 'ROLLBACK', values: [] }).catch(() => undefined);
        throw normalizeDbError(err);
      } finally {
        client.release();
      }
    },

    async close() {
      if (!pool) return;
      const closing = pool;
      pool = null;
      await closing.end();
    },
  };
}
