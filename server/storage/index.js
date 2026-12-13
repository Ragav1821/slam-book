import { resolveStorageConfig } from './config.js';
import { createLocalStorageAdapter } from './localStorage.js';
import { createMediaService } from './mediaService.js';
import { createSupabaseStorageAdapter } from './supabaseStorage.js';

export * from './checksum.js';
export * from './config.js';

export function createStorageLayer({ db = null, ...overrides } = {}) {
  const config = resolveStorageConfig(overrides);
  const adapter =
    config.provider === 'supabase'
      ? createSupabaseStorageAdapter(config)
      : createLocalStorageAdapter(config);

  const media = db ? createMediaService({ storage: adapter, db, config }) : null;

  return {
    provider: adapter.provider,
    config: {
      provider: config.provider,
      mediaBucket: config.mediaBucket,
      backupBucket: config.backupBucket,
      localStorageRoot: config.provider === 'local' ? config.localStorageRoot : null,
      maxImageBytes: config.maxImageBytes,
      maxVideoBytes: config.maxVideoBytes,
      maxBackupBytes: config.maxBackupBytes,
    },
    buckets: {
      media: config.mediaBucket,
      backups: config.backupBucket,
    },
    upload: (args) => adapter.upload(args),
    download: (args) => adapter.download(args),
    delete: (args) => adapter.delete(args),
    exists: (args) => adapter.exists(args),
    getMetadata: (args) => adapter.getMetadata(args),
    createSignedUrl: (args) => adapter.createSignedUrl(args),
    list: (args) => adapter.list(args),
    media,
  };
}
