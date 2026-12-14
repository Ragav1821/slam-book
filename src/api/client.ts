import type {
  BackupRetentionPolicy,
  BackupRunInfo,
  BookResponse,
  CustomVideoInfo,
  OwnerPhoto,
  RestoreDryRunResult,
  RestoreExecuteResult,
  RestoreRunInfo,
  SlamPage,
  TrashedVisitorEntry,
  VisitorCardConfig,
  VisitorEntry,
} from '../types';

const OWNER_TOKEN_KEY = 'slambook_owner_token';
const VISITOR_NAME_KEY = 'slambook_visitor_name';
const VISITOR_TOKEN_KEY = 'slambook_visitor_token';

export function getSavedOwnerToken(): string | null {
  try {
    return localStorage.getItem(OWNER_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSavedOwnerToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(OWNER_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(OWNER_TOKEN_KEY);
      if (typeof fetch === 'function') {
        fetch('/api/owner/logout', { method: 'POST', credentials: 'same-origin' }).catch(
          () => undefined
        );
      }
    }
  } catch {
    // ignore
  }
}

export function getSavedVisitorName(): string {
  try {
    return localStorage.getItem(VISITOR_NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function setSavedVisitorName(name: string): void {
  try {
    if (name) localStorage.setItem(VISITOR_NAME_KEY, name);
    else localStorage.removeItem(VISITOR_NAME_KEY);
  } catch {
    // ignore
  }
}

export function getSavedVisitorToken(): string | null {
  try {
    return localStorage.getItem(VISITOR_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setSavedVisitorToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(VISITOR_TOKEN_KEY, token);
    else localStorage.removeItem(VISITOR_TOKEN_KEY);
  } catch {
    // ignore
  }
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const ownerToken = getSavedOwnerToken();
  const visitorToken = getSavedVisitorToken();
  const headers = new Headers(options.headers || {});
  if (ownerToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${ownerToken}`);
  }
  if (visitorToken && !headers.has('x-visitor-token')) {
    headers.set('x-visitor-token', visitorToken);
  }
  if (!(options.body instanceof ArrayBuffer) && !(options.body instanceof Blob) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function fetchBook(): Promise<BookResponse> {
  return apiFetch<BookResponse>('/api/book');
}

export async function fetchGalleryManifest(): Promise<OwnerPhoto[]> {
  try {
    const res = await fetch('/owner-photos/manifest.json', { cache: 'no-cache' });
    if (!res.ok) return [];
    const raw: unknown = await res.json();
    const list = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && Array.isArray((raw as { photos?: unknown }).photos)
        ? (raw as { photos: unknown[] }).photos
        : [];
    const photos: OwnerPhoto[] = [];
    list.forEach((item, idx) => {
      if (typeof item === 'string' && item.trim()) {
        const clean = item.trim().replace(/^\/+/, '');
        const url = clean.startsWith('http') || clean.startsWith('owner-photos/')
          ? (clean.startsWith('http') ? clean : `/${clean}`)
          : `/owner-photos/${clean.split('/').map(encodeURIComponent).join('/')}`;
        photos.push({ id: `manifest-${idx}`, url, caption: '' });
      } else if (item && typeof item === 'object') {
        const rec = item as { file?: unknown; src?: unknown; url?: unknown; caption?: unknown };
        const rawRef =
          (typeof rec.src === 'string' && rec.src) ||
          (typeof rec.url === 'string' && rec.url) ||
          (typeof rec.file === 'string' && rec.file) ||
          '';
        if (!rawRef.trim()) return;
        const clean = rawRef.trim();
        const url =
          clean.startsWith('/') || clean.startsWith('http') || clean.startsWith('data:')
            ? clean
            : `/owner-photos/${clean.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/')}`;
        photos.push({
          id: `manifest-${idx}`,
          url,
          caption: typeof rec.caption === 'string' ? rec.caption.trim() : '',
        });
      }
    });
    return photos;
  } catch {
    return [];
  }
}

export async function enterVisitor(
  name: string,
  nickname?: string
): Promise<{ returning: boolean; alreadyLocked: boolean; visitorToken: string; entry: VisitorEntry }> {
  const res = await apiFetch<{
    returning: boolean;
    alreadyLocked: boolean;
    visitorToken: string;
    entry: VisitorEntry;
  }>('/api/visitors/enter', {
    method: 'POST',
    body: JSON.stringify({ name, nickname }),
  });
  if (res.visitorToken) {
    setSavedVisitorToken(res.visitorToken);
  }
  return res;
}

export async function logoutVisitorSession(): Promise<void> {
  setSavedVisitorToken(null);
  await apiFetch('/api/visitors/logout', { method: 'POST' }).catch(() => undefined);
}

export async function saveVisitorDraft(
  id: string,
  payload: { visitorName: string; nickname?: string; pages: SlamPage[]; photo?: string | null }
): Promise<{ entry: VisitorEntry }> {
  return apiFetch(`/api/visitors/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function lockVisitorEntry(
  id: string,
  payload: {
    visitorName: string;
    nickname?: string;
    pages: SlamPage[];
    photo?: string | null;
    cardConfig?: VisitorCardConfig;
  }
): Promise<{ entry: VisitorEntry }> {
  return apiFetch(`/api/visitors/${encodeURIComponent(id)}/lock`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function saveVisitorCardConfig(
  id: string,
  cardConfig: VisitorCardConfig
): Promise<{ entry: VisitorEntry }> {
  return apiFetch(`/api/visitors/${encodeURIComponent(id)}/card`, {
    method: 'PUT',
    body: JSON.stringify({ cardConfig }),
  });
}

export async function loginOwner(pin: string): Promise<{ token: string; ownerName: string }> {
  const res = await apiFetch<{ token: string; ownerName: string }>('/api/owner/login', {
    method: 'POST',
    body: JSON.stringify({ pin }),
  });
  setSavedOwnerToken(res.token);
  return res;
}

export async function verifyOwnerSession(): Promise<boolean> {
  const token = getSavedOwnerToken();
  if (!token) return false;
  try {
    await apiFetch('/api/owner/verify');
    return true;
  } catch {
    setSavedOwnerToken(null);
    return false;
  }
}

export async function deleteVisitorEntry(id: string): Promise<{ deleted: boolean; softDeleted?: boolean; id: string }> {
  return apiFetch(`/api/owner/visitors/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function fetchOwnerTrash(): Promise<{ entries: TrashedVisitorEntry[] }> {
  return apiFetch<{ entries: TrashedVisitorEntry[] }>('/api/owner/trash');
}

export async function restoreVisitorEntry(
  id: string
): Promise<{ restored: boolean; entry: VisitorEntry }> {
  return apiFetch(`/api/owner/visitors/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
  });
}

export async function restoreVisitorEntriesBulk(
  ids: string[]
): Promise<{ restored: VisitorEntry[]; conflicts: Array<{ id: string; reason: string }> }> {
  return apiFetch('/api/owner/visitors/restore-bulk', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
}

export async function permanentlyDeleteVisitorEntry(
  id: string
): Promise<{ permanentlyDeleted: boolean; id: string }> {
  return apiFetch(`/api/owner/visitors/${encodeURIComponent(id)}/permanent`, {
    method: 'DELETE',
    body: JSON.stringify({ confirm: true }),
  });
}

export async function permanentlyDeleteVisitorEntriesBulk(
  ids: string[]
): Promise<{ deletedIds: string[]; failed: Array<{ id: string; error: string }> }> {
  return apiFetch('/api/owner/visitors/permanent-delete-bulk', {
    method: 'POST',
    body: JSON.stringify({ ids, confirm: true }),
  });
}

export async function updateOwnerSettings(payload: {
  ownerName?: string;
  ownerPhotos?: OwnerPhoto[];
  newPin?: string;
}): Promise<{ ownerName: string; ownerPhotos: OwnerPhoto[]; pinUpdated: boolean }> {
  return apiFetch('/api/owner/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function uploadOpeningVideo(
  file: File
): Promise<{ uploaded: boolean; customVideo: CustomVideoInfo }> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (!ext || !['webm', 'mov', 'mp4'].includes(ext)) {
    throw new Error('Please choose a .webm (VP9 alpha) or .mov/.mp4 (HEVC alpha) video.');
  }
  const buffer = await file.arrayBuffer();
  return apiFetch(`/api/owner/video/${ext}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: buffer,
  });
}

export async function clearOpeningVideo(): Promise<{ cleared: boolean; customVideo: CustomVideoInfo }> {
  return apiFetch('/api/owner/video', { method: 'DELETE' });
}

export async function fetchOwnerBackups(): Promise<{
  backupRuns: BackupRunInfo[];
  restoreRuns: RestoreRunInfo[];
  policy: BackupRetentionPolicy;
}> {
  return apiFetch('/api/owner/backups');
}

export async function createCloudBackup(): Promise<{
  created: boolean;
  backupRun: BackupRunInfo;
}> {
  return apiFetch('/api/owner/backups', {
    method: 'POST',
    body: JSON.stringify({ backupType: 'manual_cloud', triggerSource: 'manual_owner' }),
  });
}

function extractFilenameFromDisposition(headerVal: string | null, fallback: string): string {
  if (!headerVal) return fallback;
  const match = /filename="([^"]+)"/i.exec(headerVal);
  return match?.[1] || fallback;
}

async function fetchOwnerZipDownload(
  url: string,
  options: RequestInit,
  fallbackFilename: string
): Promise<{ blob: Blob; filename: string; archiveSha256: string }> {
  const ownerToken = getSavedOwnerToken();
  const headers = new Headers(options.headers || {});
  if (ownerToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${ownerToken}`);
  }
  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  });
  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson?.error || `Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const filename = extractFilenameFromDisposition(res.headers.get('Content-Disposition'), fallbackFilename);
  const archiveSha256 = res.headers.get('X-Archive-Sha256') || '';
  return { blob, filename, archiveSha256 };
}

export async function exportFreshBackupZip(): Promise<{
  blob: Blob;
  filename: string;
  archiveSha256: string;
}> {
  return fetchOwnerZipDownload(
    '/api/owner/backups/export',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadToCloud: false }),
    },
    'slambook-backup.zip'
  );
}

export async function downloadCloudBackupZip(id: string): Promise<{
  blob: Blob;
  filename: string;
  archiveSha256: string;
}> {
  return fetchOwnerZipDownload(
    `/api/owner/backups/${encodeURIComponent(id)}/download`,
    { method: 'GET' },
    `slambook-backup-${id.slice(0, 8)}.zip`
  );
}

export async function validateRestoreBackup(params: {
  file?: File | null;
  cloudBackupId?: string | null;
  decryptionKey?: string;
  restoreSettings?: boolean;
  restoreEncryptedSecrets?: boolean;
}): Promise<RestoreDryRunResult> {
  if (params.file) {
    const buffer = await params.file.arrayBuffer();
    const headers: Record<string, string> = {
      'Content-Type': 'application/zip',
      'x-archive-filename': params.file.name || 'backup.zip',
      'x-restore-settings': params.restoreSettings ? 'true' : 'false',
      'x-restore-secrets': params.restoreEncryptedSecrets ? 'true' : 'false',
    };
    if (params.decryptionKey) {
      headers['x-decryption-key'] = params.decryptionKey;
    }
    return apiFetch('/api/owner/restore/validate', {
      method: 'POST',
      headers,
      body: buffer,
    });
  }
  return apiFetch('/api/owner/restore/validate', {
    method: 'POST',
    body: JSON.stringify({
      cloudBackupId: params.cloudBackupId,
      decryptionKey: params.decryptionKey || undefined,
      restoreSettings: Boolean(params.restoreSettings),
      restoreEncryptedSecrets: Boolean(params.restoreEncryptedSecrets),
    }),
  });
}

export async function executeRestoreBackup(params: {
  file?: File | null;
  cloudBackupId?: string | null;
  expectedArchiveSha256: string;
  confirm: boolean;
  decryptionKey?: string;
  restoreSettings?: boolean;
  restoreEncryptedSecrets?: boolean;
  confirmReplaceAuthSecrets?: boolean;
}): Promise<RestoreExecuteResult> {
  if (params.file) {
    const buffer = await params.file.arrayBuffer();
    const headers: Record<string, string> = {
      'Content-Type': 'application/zip',
      'x-archive-filename': params.file.name || 'backup.zip',
      'x-restore-confirm': params.confirm ? 'true' : 'false',
      'x-expected-archive-sha256': params.expectedArchiveSha256,
      'x-restore-settings': params.restoreSettings ? 'true' : 'false',
      'x-restore-secrets': params.restoreEncryptedSecrets ? 'true' : 'false',
      'x-confirm-auth-replace': params.confirmReplaceAuthSecrets ? 'true' : 'false',
    };
    if (params.decryptionKey) {
      headers['x-decryption-key'] = params.decryptionKey;
    }
    return apiFetch('/api/owner/restore/execute', {
      method: 'POST',
      headers,
      body: buffer,
    });
  }
  return apiFetch('/api/owner/restore/execute', {
    method: 'POST',
    body: JSON.stringify({
      cloudBackupId: params.cloudBackupId,
      expectedArchiveSha256: params.expectedArchiveSha256,
      confirm: params.confirm,
      decryptionKey: params.decryptionKey || undefined,
      restoreSettings: Boolean(params.restoreSettings),
      restoreEncryptedSecrets: Boolean(params.restoreEncryptedSecrets),
      confirmReplaceAuthSecrets: Boolean(params.confirmReplaceAuthSecrets),
    }),
  });
}

export { compressImageFile } from '../utils/image';
