export function sanitizeConnectionString(input) {
  return String(input || '').replace(
    /\b(?:postgres(?:ql)?|supabase):\/\/[^\s'"`]+/gi,
    '[REDACTED_DATABASE_URL]'
  );
}

export class DatabaseError extends Error {
  constructor(message, { code = 'DB_ERROR', status = 500, cause } = {}) {
    super(sanitizeConnectionString(message));
    this.name = this.constructor.name;
    this.code = code;
    this.status = status;
    if (cause) {
      this.causeMessage = sanitizeConnectionString(cause instanceof Error ? cause.message : String(cause));
    }
  }
}

export class DatabaseConfigError extends DatabaseError {
  constructor(message, options = {}) {
    super(message, { code: 'DB_CONFIG_ERROR', status: 500, ...options });
  }
}

export class DatabaseConnectionError extends DatabaseError {
  constructor(message, options = {}) {
    super(message, { code: 'DB_CONNECTION_ERROR', status: 503, ...options });
  }
}

export class UniqueConstraintError extends DatabaseError {
  constructor(message = 'Record violates unique constraint.', options = {}) {
    super(message, { code: 'DB_UNIQUE_VIOLATION', status: 409, ...options });
  }
}

export class ForeignKeyConstraintError extends DatabaseError {
  constructor(message = 'Referenced record does not exist.', options = {}) {
    super(message, { code: 'DB_FOREIGN_KEY_VIOLATION', status: 400, ...options });
  }
}

export class NotFoundError extends DatabaseError {
  constructor(message = 'Record not found.', options = {}) {
    super(message, { code: 'DB_NOT_FOUND', status: 404, ...options });
  }
}

export function normalizeDbError(err) {
  if (err instanceof DatabaseError) return err;
  // Preserve non-DB domain errors (e.g. StorageError 413/415/503) thrown inside transactions
  if (err && typeof err.status === 'number' && err.status >= 400 && err.status < 600 && !err.code?.startsWith?.('SQLITE_')) {
    return err;
  }

  const rawCode = String(err?.code || '');
  const rawMsg = sanitizeConnectionString(err instanceof Error ? err.message : String(err));

  if (
    rawCode === '23505' ||
    rawCode === 'SQLITE_CONSTRAINT_UNIQUE' ||
    rawCode === 'SQLITE_CONSTRAINT_PRIMARYKEY' ||
    /UNIQUE constraint failed/i.test(rawMsg)
  ) {
    return new UniqueConstraintError('A record with this unique key already exists.', { cause: err });
  }

  if (
    rawCode === '23503' ||
    rawCode === 'SQLITE_CONSTRAINT_FOREIGNKEY' ||
    /FOREIGN KEY constraint failed/i.test(rawMsg)
  ) {
    return new ForeignKeyConstraintError('Referenced record does not exist.', { cause: err });
  }

  if (
    rawCode.startsWith('08') ||
    rawCode === '28P01' ||
    rawCode === '28000' ||
    ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'EHOSTUNREACH', 'ECONNRESET'].includes(rawCode)
  ) {
    return new DatabaseConnectionError('Unable to connect to the database.', { cause: err });
  }

  return new DatabaseError(rawMsg || 'Unexpected database operation failure.', { cause: err });
}
