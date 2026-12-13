import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const LIVE_URL = String(process.env.LIVE_URL || '').trim().replace(/\/+$/, '');
const OWNER_PIN = String(process.env.SLAMBOOK_OWNER_PIN || '').trim();
const EXPORT_DIR = path.resolve(process.env.EXPORT_DIR || 'recovery-export');

if (!LIVE_URL || !/^https?:\/\//i.test(LIVE_URL)) {
  console.error('Missing or invalid LIVE_URL environment variable.');
  process.exit(1);
}

if (!OWNER_PIN) {
  console.error('Missing SLAMBOOK_OWNER_PIN environment variable.');
  process.exit(1);
}

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/mp4': 'mp4',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function safeSegment(value, fallback = 'item') {
  const cleaned = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function decodeDataUrl(dataUrl) {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) {
    throw new Error('Unsupported data URL format (expected base64 image/media URI).');
  }
  const mime = match[1].toLowerCase().trim();
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0) {
    throw new Error(`Decoded empty payload for MIME type ${mime}.`);
  }
  const ext = MIME_TO_EXT[mime] || mime.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin';
  return { mime, ext, buffer };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function wakeAndCheckHealth() {
  const maxAttempts = 12;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchWithTimeout(`${LIVE_URL}/api/health`, { method: 'GET' }, 20000);
      if (res.ok) {
        const body = await res.json().catch(() => null);
        if (body && body.ok === true) {
          console.log(`Health check passed on attempt ${attempt}/${maxAttempts}.`);
          return;
        }
      }
      console.log(`Health check returned HTTP ${res.status} (attempt ${attempt}/${maxAttempts}).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`Waiting for service wake-up (attempt ${attempt}/${maxAttempts}): ${msg}`);
    }
    if (attempt < maxAttempts) {
      await sleep(8000);
    }
  }
  throw new Error(`Service at ${LIVE_URL} did not become healthy after ${maxAttempts} attempts.`);
}

async function fetchBinaryAsset(urlPathOrFull, bearerToken, allowMissing = false) {
  const targetUrl = /^https?:\/\//i.test(urlPathOrFull)
    ? urlPathOrFull
    : `${LIVE_URL}${urlPathOrFull.startsWith('/') ? '' : '/'}${urlPathOrFull}`;

  const headers = {};
  if (targetUrl.startsWith(LIVE_URL) && bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  const res = await fetchWithTimeout(targetUrl, { method: 'GET', headers }, 30000);
  if (res.status === 404 && allowMissing) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch media ${urlPathOrFull}: HTTP ${res.status}`);
  }
  const arrayBuf = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);
  if (buffer.length === 0) {
    throw new Error(`Downloaded media ${urlPathOrFull} was empty (0 bytes).`);
  }
  const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const urlExt = path.extname(new URL(targetUrl).pathname).replace('.', '').toLowerCase();
  const ext = MIME_TO_EXT[contentType] || urlExt || 'bin';
  return { mime: contentType || 'application/octet-stream', ext, buffer, sourceUrl: targetUrl };
}

function writeExportFile(relPath, contentBuffer, category, recordedFiles) {
  const absPath = path.join(EXPORT_DIR, relPath);
  ensureDir(path.dirname(absPath));
  fs.writeFileSync(absPath, contentBuffer);
  recordedFiles.push({
    path: relPath.replace(/\\/g, '/'),
    category,
    bytes: contentBuffer.length,
    sha256: sha256Hex(contentBuffer),
  });
  return absPath;
}

async function materializeMedia({ source, bearerToken, targetBaseRel, category, recordedFiles, allowMissing = false }) {
  if (!source || typeof source !== 'string') return null;

  if (source.startsWith('data:')) {
    const decoded = decodeDataUrl(source);
    const relPath = `${targetBaseRel}.${decoded.ext}`;
    writeExportFile(relPath, decoded.buffer, category, recordedFiles);
    return {
      file: relPath.replace(/\\/g, '/'),
      mime: decoded.mime,
      bytes: decoded.buffer.length,
      sha256: sha256Hex(decoded.buffer),
      sourceType: 'data-uri',
    };
  }

  const downloaded = await fetchBinaryAsset(source, bearerToken, allowMissing);
  if (!downloaded) return null;
  const relPath = `${targetBaseRel}.${downloaded.ext}`;
  writeExportFile(relPath, downloaded.buffer, category, recordedFiles);
  return {
    file: relPath.replace(/\\/g, '/'),
    mime: downloaded.mime,
    bytes: downloaded.buffer.length,
    sha256: sha256Hex(downloaded.buffer),
    sourceType: 'remote-url',
    sourcePath: source,
  };
}

async function run() {
  fs.rmSync(EXPORT_DIR, { recursive: true, force: true });
  ensureDir(EXPORT_DIR);
  ensureDir(path.join(EXPORT_DIR, 'media'));

  await wakeAndCheckHealth();

  // Read-only owner login
  const loginRes = await fetchWithTimeout(
    `${LIVE_URL}/api/owner/login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: OWNER_PIN }),
    },
    20000
  );

  if (!loginRes.ok) {
    const errBody = await loginRes.json().catch(() => ({}));
    throw new Error(
      `Owner authentication failed (HTTP ${loginRes.status}): ${errBody?.error || 'Unauthorized'}`
    );
  }

  const loginData = await loginRes.json();
  const token = typeof loginData?.token === 'string' ? loginData.token : '';
  if (!token) {
    throw new Error('Owner authentication succeeded without returning a session token.');
  }

  // Verify owner token
  const verifyRes = await fetchWithTimeout(
    `${LIVE_URL}/api/owner/verify`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    },
    15000
  );
  if (!verifyRes.ok) {
    throw new Error(`Owner token verification failed (HTTP ${verifyRes.status}).`);
  }

  // Retrieve full Slam Book payload as owner (read-only)
  const bookRes = await fetchWithTimeout(
    `${LIVE_URL}/api/book`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    },
    30000
  );
  if (!bookRes.ok) {
    throw new Error(`Failed to fetch /api/book (HTTP ${bookRes.status}).`);
  }

  const book = await bookRes.json();
  if (book?.isOwner !== true || !Array.isArray(book?.entries)) {
    throw new Error('Live API did not return unredacted owner book data (isOwner !== true). Aborting safely.');
  }

  const recordedFiles = [];
  const exportedAt = new Date().toISOString();

  // Export visitor records & decode/download every visitor photo
  const exportedVisitors = [];
  for (let i = 0; i < book.entries.length; i++) {
    const entry = book.entries[i];
    if (entry?.canRead !== true) {
      throw new Error(`Visitor entry #${i + 1} (${entry?.id}) was redacted; cannot perform complete recovery.`);
    }

    let exportedPhoto = null;
    if (entry.photo) {
      const safeId = safeSegment(entry.id, `visitor-${i + 1}`);
      exportedPhoto = await materializeMedia({
        source: entry.photo,
        bearerToken: token,
        targetBaseRel: `media/visitors/${safeId}`,
        category: 'visitor-photo',
        recordedFiles,
        allowMissing: false,
      });
    }

    exportedVisitors.push({
      id: entry.id,
      name: entry.name,
      nickname: entry.nickname || '',
      pages: Array.isArray(entry.pages) ? entry.pages : [],
      pageCount: entry.pageCount,
      locked: Boolean(entry.locked),
      createdAt: entry.createdAt,
      hasPhoto: Boolean(entry.photo),
      exportedPhoto,
    });
  }

  // Export owner custom cover photos
  const exportedOwnerPhotos = [];
  const rawOwnerPhotos = Array.isArray(book.ownerPhotos) ? book.ownerPhotos : [];
  for (let i = 0; i < rawOwnerPhotos.length; i++) {
    const photo = rawOwnerPhotos[i];
    const safeId = safeSegment(photo?.id, `owner-photo-${i + 1}`);
    const exportedMedia = photo?.url
      ? await materializeMedia({
          source: photo.url,
          bearerToken: token,
          targetBaseRel: `media/owner-cover/${safeId}`,
          category: 'owner-cover-photo',
          recordedFiles,
          allowMissing: false,
        })
      : null;
    exportedOwnerPhotos.push({
      id: photo?.id || `owner-photo-${i + 1}`,
      caption: photo?.caption || '',
      exportedMedia,
    });
  }

  // Export default static cover photo (/owner-photo.jpg) if hosted
  const defaultCoverMedia = await materializeMedia({
    source: '/owner-photo.jpg',
    bearerToken: token,
    targetBaseRel: 'media/owner-cover/default-owner-photo',
    category: 'owner-default-cover',
    recordedFiles,
    allowMissing: true,
  });

  // Export static gallery manifest (/owner-photos/manifest.json) and photos if hosted
  const exportedGalleryPhotos = [];
  const manifestRes = await fetchWithTimeout(`${LIVE_URL}/owner-photos/manifest.json`, { method: 'GET' }, 15000);
  if (manifestRes.ok) {
    const rawManifest = await manifestRes.json().catch(() => null);
    const items = Array.isArray(rawManifest)
      ? rawManifest
      : Array.isArray(rawManifest?.photos)
        ? rawManifest.photos
        : [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const src = typeof item?.src === 'string' ? item.src : '';
      if (!src) continue;
      const baseName = safeSegment(path.basename(src, path.extname(src)), `gallery-${i + 1}`);
      const exportedMedia = await materializeMedia({
        source: src,
        bearerToken: token,
        targetBaseRel: `media/owner-gallery/${baseName}`,
        category: 'owner-gallery-photo',
        recordedFiles,
        allowMissing: false,
      });
      exportedGalleryPhotos.push({
        src,
        caption: item?.caption || '',
        width: item?.width || null,
        height: item?.height || null,
        exportedMedia,
      });
    }
  }

  // Export custom opening video assets if present
  const exportedCustomVideos = [];
  if (book.customVideo?.available) {
    for (const [kind, urlVal] of [
      ['webm', book.customVideo.webmUrl],
      ['mov', book.customVideo.movUrl],
      ['mp4', book.customVideo.mp4Url],
    ]) {
      if (urlVal) {
        const exportedMedia = await materializeMedia({
          source: urlVal,
          bearerToken: token,
          targetBaseRel: `media/custom-video/book-open-${kind}`,
          category: 'owner-opening-video',
          recordedFiles,
          allowMissing: false,
        });
        exportedCustomVideos.push({ format: kind, url: urlVal, exportedMedia });
      }
    }
  }

  // Write visitors.json & settings.json (strictly excluding secrets)
  writeExportFile(
    'visitors.json',
    Buffer.from(JSON.stringify(exportedVisitors, null, 2) + '\n', 'utf8'),
    'data',
    recordedFiles
  );

  const settingsPayload = {
    exportedAt,
    liveUrl: LIVE_URL,
    ownerName: book.ownerName || '',
    ownerPhotos: exportedOwnerPhotos,
    defaultCoverPhoto: defaultCoverMedia,
    ownerGalleryPhotos: exportedGalleryPhotos,
    customVideo: {
      available: Boolean(book.customVideo?.available),
      assets: exportedCustomVideos,
    },
  };
  writeExportFile(
    'settings.json',
    Buffer.from(JSON.stringify(settingsPayload, null, 2) + '\n', 'utf8'),
    'data',
    recordedFiles
  );

  const lockedCount = exportedVisitors.filter((v) => v.locked).length;
  const unlockedCount = exportedVisitors.length - lockedCount;
  const visitorsWithPhotoCount = exportedVisitors.filter((v) => Boolean(v.exportedPhoto)).length;
  const mediaFiles = recordedFiles.filter((f) => f.path.startsWith('media/'));

  const reportLines = [
    '# Slam Book Live Recovery Report',
    '',
    `- **Exported at (UTC)**: ${exportedAt}`,
    `- **Source URL**: ${LIVE_URL}`,
    `- **Owner Name**: ${book.ownerName || '(unset)'}`,
    `- **Owner Auth Verified**: yes (\`/api/owner/login\`, \`/api/owner/verify\`, \`/api/book\` with \`isOwner: true\`)`,
    '',
    '## Summary Counts',
    `- **Total visitor records in live DB**: ${exportedVisitors.length}`,
    `- **Locked entries**: ${lockedCount}`,
    `- **Unlocked drafts**: ${unlockedCount}`,
    `- **Visitor photos exported**: ${visitorsWithPhotoCount}`,
    `- **Owner custom cover photos**: ${exportedOwnerPhotos.length}`,
    `- **Default cover portrait**: ${defaultCoverMedia ? defaultCoverMedia.file : 'not present'}`,
    `- **Owner gallery memories**: ${exportedGalleryPhotos.length}`,
    `- **Custom opening videos**: ${exportedCustomVideos.length}`,
    `- **Total binary media files**: ${mediaFiles.length}`,
    '',
  ];

  if (exportedVisitors.length === 0) {
    reportLines.push(
      '## Empty Visitor Database Notice',
      '- The live `/api/book` endpoint authenticated cleanly as Owner and returned `0` visitor records.',
      '- Because the live Render Free deployment runs on ephemeral SQLite without a Persistent Disk or Supabase PostgreSQL, any entries submitted before the most recent Render sleep/restart/redeploy were lost when that container was replaced.',
      ''
    );
  } else {
    reportLines.push('## Recovered Visitors', '');
    for (const v of exportedVisitors) {
      reportLines.push(
        `- **${v.name}** (\`${v.id}\`) — ${v.locked ? 'Locked' : 'Draft'}, ${v.pageCount} page(s), created \`${v.createdAt}\`, photo: ${v.exportedPhoto ? v.exportedPhoto.file : 'none'}`
      );
    }
    reportLines.push('');
  }

  reportLines.push(
    '## API & Storage Scope Limitations',
    '- The live application exposes no SQLite binary download or deleted-record (Trash) API; export reflects all rows currently present in the running container SQLite database.',
    '- No secrets (`SLAMBOOK_OWNER_PIN`, bearer tokens, `pin_hash`, `pin_salt`, `hmac_secret`) are included in this archive.',
    ''
  );

  writeExportFile(
    'recovery-report.md',
    Buffer.from(reportLines.join('\n'), 'utf8'),
    'report',
    recordedFiles
  );

  const manifest = {
    schemaVersion: 1,
    exportedAt,
    liveUrl: LIVE_URL,
    ownerVerified: true,
    counts: {
      visitorsTotal: exportedVisitors.length,
      visitorsLocked: lockedCount,
      visitorsUnlocked: unlockedCount,
      visitorsWithPhoto: visitorsWithPhotoCount,
      ownerCoverPhotos: exportedOwnerPhotos.length,
      defaultCoverPresent: Boolean(defaultCoverMedia),
      ownerGalleryPhotos: exportedGalleryPhotos.length,
      customVideos: exportedCustomVideos.length,
      mediaFilesTotal: mediaFiles.length,
      totalFiles: recordedFiles.length + 1,
    },
    files: recordedFiles,
  };

  const manifestBuffer = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(EXPORT_DIR, 'manifest.json'), manifestBuffer);

  // Validate every exported file and checksum before artifact upload
  const requiredTopLevel = ['visitors.json', 'settings.json', 'manifest.json', 'recovery-report.md'];
  for (const reqFile of requiredTopLevel) {
    const abs = path.join(EXPORT_DIR, reqFile);
    if (!fs.existsSync(abs) || fs.statSync(abs).size === 0) {
      throw new Error(`Validation failed: missing or empty ${reqFile}`);
    }
  }

  for (const fileMeta of manifest.files) {
    const abs = path.join(EXPORT_DIR, fileMeta.path);
    if (!fs.existsSync(abs)) {
      throw new Error(`Validation failed: listed file missing (${fileMeta.path})`);
    }
    const raw = fs.readFileSync(abs);
    if (raw.length !== fileMeta.bytes) {
      throw new Error(`Validation failed: byte size mismatch for ${fileMeta.path}`);
    }
    const actualSha = sha256Hex(raw);
    if (actualSha !== fileMeta.sha256) {
      throw new Error(`Validation failed: SHA-256 mismatch for ${fileMeta.path}`);
    }
    const textCheck = fileMeta.category === 'data' || fileMeta.category === 'report' ? raw.toString('utf8') : '';
    if (textCheck && textCheck.includes(token)) {
      throw new Error(`Safety check failed: session token detected in ${fileMeta.path}`);
    }
    if (fileMeta.path === 'settings.json') {
      const parsedSettings = JSON.parse(textCheck);
      for (const forbiddenKey of ['pin', 'pin_hash', 'pinHash', 'pin_salt', 'pinSalt', 'hmac_secret', 'hmacSecret', 'token']) {
        if (forbiddenKey in parsedSettings) {
          throw new Error(`Safety check failed: forbidden key ${forbiddenKey} found in settings.json`);
        }
      }
    }
  }

  console.log(
    `Recovery export validated: ${exportedVisitors.length} visitor(s), ${mediaFiles.length} media file(s).`
  );
}

run().catch((err) => {
  const safeMsg = (err instanceof Error ? err.message : String(err)).split(OWNER_PIN).join('[REDACTED]');
  console.error('RECOVERY FAILED:', safeMsg);
  process.exit(1);
});
