import { createBackupService } from './backupService.js';
import { createRestoreService } from './restoreService.js';

export * from './backupService.js';
export * from './crypto.js';
export * from './restoreService.js';
export * from './zip.js';

export function createBackupLayer({ db, storage }) {
  const backup = createBackupService({ db, storage });
  const restore = createRestoreService({ db, storage });

  return {
    ...backup,
    ...restore,
  };
}
