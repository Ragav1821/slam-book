import path from 'node:path';

export const ALLOWED_IMAGE_MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

export const ALLOWED_VIDEO_MIME_TO_EXT = {
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/mp4': 'mp4',
};

export const VIDEO_EXT_TO_MIME = {
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp4: 'video/mp4',
};

export const ALLOWED_BACKUP_MIME_TYPES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/octet-stream',
  'application/json',
]);

export function sanitizeStorageErrorText(input) {
  return String(input || '')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED_JWT]')
    .replace(/\bhttps:\/\/[a-z0-9-]+\.supabase\.co[^\s'"`]*/gi, '[REDACTED_SUPABASE_URL]')
    .replace(/(token|signature|sig|apikey|key)=([^&\s]+)/gi, '$1=[REDACTED]');
}

export class StorageError extends Error {
  constructor(message, { code = 'STORAGE_ERROR', status = 500, cause } = {}) {
    super(sanitizeStorageErrorText(message));
    this.name = this.constructor.name;
    this.code = code;
    this.status = status;
    if (cause) {
      this.causeMessage = sanitizeStorageErrorText(cause instanceof Error ? cause.message : String(cause));
    }
  }
}

export class StorageConfigError extends StorageError {
  constructor(message, options = {}) {
    super(message, { code: 'STORAGE_CONFIG_ERROR', status: 500, ...options });
  }
}

export class StorageValidationError extends StorageError {
  constructor(message, status = 400, options = {}) {
    super(message, { code: 'STORAGE_VALIDATION_ERROR', status, ...options });
  }
}

export class StorageNotFoundError extends StorageError {
  constructor(message = 'Stored object not found.', options = {}) {
    super(message, { code: 'STORAGE_NOT_FOUND', status: 404, ...options });
  }
}

export class StorageForbiddenError extends StorageError {
  constructor(message = 'You do not have permission to access this media.', options = {}) {
    super(message, { code: 'STORAGE_FORBIDDEN', status: 403, ...options });
  }
}

export class StorageConflictError extends StorageError {
  constructor(message = 'Storage object already exists.', options = {}) {
    super(message, { code: 'STORAGE_CONFLICT', status: 409, ...options });
  }
}

export function sanitizeStoragePath(rawPath) {
  if (typeof rawPath !== 'string') {
    throw new StorageValidationError('Storage path must be a non-empty string.');
  }
  const normalized = rawPath.trim();
  if (!normalized || normalized.includes('\0') || normalized.includes('\\')) {
    throw new StorageValidationError('Invalid storage path.');
  }
  if (normalized.startsWith('/') || normalized.startsWith('.') || /^[a-z]+:/i.test(normalized)) {
    throw new StorageValidationError('Storage path must be relative without protocol or leading slash.');
  }
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || !/^[a-zA-Z0-9._-]+$/.test(seg)) {
      throw new StorageValidationError(`Unsafe storage path segment: "${seg}"`);
    }
  }
  return segments.join('/');
}

export function resolveStorageConfig(overrides = {}) {
  const nodeEnv = String(overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development').trim() || 'development';
  const isProduction = nodeEnv === 'production';

  const supabaseUrl = String(overrides.supabaseUrl ?? process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const supabaseServiceRoleKey = String(
    overrides.supabaseServiceRoleKey ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''
  ).trim();

  const mediaBucket = String(overrides.mediaBucket ?? process.env.SUPABASE_MEDIA_BUCKET ?? 'slambook-media').trim();
  const backupBucket = String(overrides.backupBucket ?? process.env.SUPABASE_BACKUP_BUCKET ?? 'slambook-backups').trim();

  const defaultDbDir = path.dirname(path.resolve(String(process.env.DB_PATH || './data/slam.db')));
  const localStorageRoot = path.resolve(
    String(overrides.localStorageRoot ?? process.env.LOCAL_STORAGE_DIR ?? path.join(defaultDbDir, 'storage'))
  );

  if (isProduction) {
    if (!supabaseUrl || !supabaseServiceRoleKey) {
      throw new StorageConfigError(
        'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when NODE_ENV=production.'
      );
    }
    if (!/^https:\/\//i.test(supabaseUrl)) {
      throw new StorageConfigError('SUPABASE_URL must be a valid HTTPS URL in production.');
    }
  }

  const provider = isProduction
    ? 'supabase'
    : overrides.provider || (supabaseUrl && supabaseServiceRoleKey ? 'supabase' : 'local');

  if (provider === 'supabase' && (!supabaseUrl || !supabaseServiceRoleKey)) {
    throw new StorageConfigError('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for Supabase storage.');
  }

  const maxImageBytes = Number(overrides.maxImageBytes ?? process.env.MAX_IMAGE_UPLOAD_BYTES ?? 5 * 1024 * 1024);
  const maxVideoBytes = Number(overrides.maxVideoBytes ?? process.env.MAX_VIDEO_UPLOAD_BYTES ?? 50 * 1024 * 1024);
  // Configurable application backup limit (note: Supabase storage_setup.sql defaults slambook-backups bucket cap to 100 MB unless raised in Supabase Dashboard).
  const maxBackupBytes = Number(overrides.maxBackupBytes ?? process.env.MAX_BACKUP_UPLOAD_BYTES ?? 100 * 1024 * 1024);

  return {
    nodeEnv,
    isProduction,
    provider,
    supabaseUrl,
    supabaseServiceRoleKey,
    mediaBucket,
    backupBucket,
    localStorageRoot,
    maxImageBytes,
    maxVideoBytes,
    maxBackupBytes,
    signedUrlSecret: String(overrides.signedUrlSecret ?? process.env.STORAGE_SIGNED_URL_SECRET ?? ''),
  };
}
