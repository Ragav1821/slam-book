import type { BookResponse, CustomVideoInfo, OwnerPhoto, SlamPage, VisitorEntry } from '../types';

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
    if (token) localStorage.setItem(OWNER_TOKEN_KEY, token);
    else localStorage.removeItem(OWNER_TOKEN_KEY);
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
  payload: { visitorName: string; nickname?: string; pages: SlamPage[]; photo?: string | null }
): Promise<{ entry: VisitorEntry }> {
  return apiFetch(`/api/visitors/${encodeURIComponent(id)}/lock`, {
    method: 'POST',
    body: JSON.stringify(payload),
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

export async function deleteVisitorEntry(id: string): Promise<{ deleted: boolean; id: string }> {
  return apiFetch(`/api/owner/visitors/${encodeURIComponent(id)}`, {
    method: 'DELETE',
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

export { compressImageFile } from '../utils/image';
