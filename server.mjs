import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import { createDatabaseLayer, UniqueConstraintError } from './server/db/index.js';
import { createStorageLayer, StorageError, assertSha256 } from './server/storage/index.js';
import {
  BackupCryptoError,
  BackupValidationError,
  ZipValidationError,
  createBackupLayer,
} from './server/backup/index.js';
import { BOOK_CONFIG } from './shared/bookConfig.js';

function loadDotEnv() {
  const envPath = path.resolve('.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

const PUBLIC_DIR = path.resolve('public');
const ASSETS_DIR = path.join(PUBLIC_DIR, 'assets');
const DIST_DIR = path.resolve('dist');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hashPin(pin, salt) {
  return crypto.scryptSync(String(pin), salt, 32).toString('hex');
}

function verifyPin(pin, salt, expectedHex) {
  if (!salt || !expectedHex) return false;
  const actual = Buffer.from(hashPin(pin, salt), 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function verifyEnvPin(pin, envPin) {
  const actualDigest = crypto.createHash('sha256').update(String(pin)).digest();
  const expectedDigest = crypto.createHash('sha256').update(String(envPin)).digest();
  return crypto.timingSafeEqual(actualDigest, expectedDigest);
}

function normalizeName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function cleanDisplayName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 48);
}

function signToken(data, hmacSecret) {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  const sig = crypto.createHmac('sha256', hmacSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token, hmacSecret) {
  if (!token || typeof token !== 'string' || !hmacSecret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', hmacSecret).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof data.exp === 'number' && data.exp > Date.now()) {
      return data;
    }
    return null;
  } catch {
    return null;
  }
}

function signOwnerToken(hmacSecret) {
  return signToken(
    { role: 'owner', iat: Date.now(), exp: Date.now() + 1000 * 60 * 60 * 24 * 7 },
    hmacSecret
  );
}

function signVisitorToken(visitor, hmacSecret) {
  return signToken(
    {
      role: 'visitor',
      id: visitor.id,
      nameNormalized: visitor.nameNormalized,
      iat: Date.now(),
      exp: Date.now() + 1000 * 60 * 60 * 24 * 30,
    },
    hmacSecret
  );
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx <= 0) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  });
  return out;
}

function sanitizePages(pages) {
  if (!Array.isArray(pages) || pages.length === 0) {
    return [{ id: crypto.randomUUID(), content: '', memory: '', callMe: '', wish: '', sticker: '' }];
  }
  return pages.slice(0, 12).map((p, idx) => ({
    id: typeof p?.id === 'string' && p.id ? p.id.slice(0, 64) : `page-${idx + 1}`,
    content: typeof p?.content === 'string' ? p.content.slice(0, 4000) : '',
    memory: typeof p?.memory === 'string' ? p.memory.slice(0, 500) : '',
    callMe: typeof p?.callMe === 'string' ? p.callMe.slice(0, 120) : '',
    wish: typeof p?.wish === 'string' ? p.wish.slice(0, 500) : '',
    sticker: typeof p?.sticker === 'string' ? p.sticker.slice(0, 16) : '',
  }));
}

function formatEntryForViewer(visitor, { isOwner, visitorSession }) {
  const pages = Array.isArray(visitor.pages) && visitor.pages.length
    ? visitor.pages
    : sanitizePages([]);
  const locked = Boolean(visitor.locked);
  const isSelf = Boolean(visitorSession && visitorSession.id === visitor.id);

  if (isOwner || isSelf) {
    const photoUrl = visitor.photoAssetId
      ? `/api/media/${visitor.photoAssetId}`
      : visitor.photoLegacy || null;
    return {
      id: visitor.id,
      name: visitor.name,
      nickname: visitor.nickname || '',
      pages,
      cardConfig: visitor.cardConfig || null,
      photo: photoUrl,
      createdAt: visitor.createdAt,
      locked,
      pageCount: Math.max(1, pages.length),
      canRead: true,
    };
  }

  return {
    id: visitor.id,
    name: visitor.name,
    createdAt: visitor.createdAt,
    pageCount: Math.max(1, pages.length),
    locked: true,
    canRead: false,
  };
}

function extractAssetIdFromMediaUrl(url) {
  if (typeof url !== 'string') return null;
  const match = /^\/api\/media\/([0-9a-f-]{36})(?:\/.*|\?.*)?$/i.exec(url.trim());
  return match ? match[1] : null;
}

function mapHttpError(err) {
  if (err && typeof err.status === 'number' && err.status >= 400 && err.status < 600) {
    return { status: err.status, message: err.message || 'Request failed.' };
  }
  return { status: 500, message: err instanceof Error ? err.message : 'Internal server error.' };
}

function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || typeof rangeHeader !== 'string') return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return { invalid: true };
  const [, rawStart, rawEnd] = match;

  if (rawStart === '' && rawEnd === '') return { invalid: true };

  let start;
  let end;
  if (rawStart === '') {
    const suffixLength = Number(rawEnd);
    if (!Number.isFinite(suffixLength) || suffixLength <= 0) return { invalid: true };
    start = Math.max(0, totalSize - suffixLength);
    end = totalSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? totalSize - 1 : Number(rawEnd);
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
    return { invalid: true };
  }

  end = Math.min(end, totalSize - 1);
  return { start, end };
}

export async function createServerApp(options = {}) {
  const db = options.db || (await createDatabaseLayer(options.dbOverrides || {}));
  const storage =
    options.storage ||
    createStorageLayer({
      db,
      ...(options.storageOverrides || {}),
    });
  const backup = options.backup || createBackupLayer({ db, storage });

  const isProduction = (options.nodeEnv ?? process.env.NODE_ENV) === 'production';
  const legacyAssetsDir = path.join(
    path.dirname(path.resolve(String(options.dbOverrides?.dbPath ?? process.env.DB_PATH ?? './data/slam.db'))),
    'assets'
  );

  const initialSettings = await db.settings.initializeSettings();
  if (!String(process.env.OWNER_PIN || '').trim() && !initialSettings.pinHash) {
    console.warn('[WARN] OWNER_PIN is not set; Owner Mode login is disabled until OWNER_PIN is configured.');
  }

  function appendCookie(res, cookieStr) {
    const existing = res.getHeader('Set-Cookie');
    if (!existing) {
      res.setHeader('Set-Cookie', cookieStr);
    } else if (Array.isArray(existing)) {
      res.setHeader('Set-Cookie', [...existing, cookieStr]);
    } else {
      res.setHeader('Set-Cookie', [String(existing), cookieStr]);
    }
  }

  function setVisitorCookie(req, res, token) {
    const secureFlag = isProduction || req.secure ? '; Secure' : '';
    appendCookie(
      res,
      `slam_visitor=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}${secureFlag}`
    );
  }

  function clearVisitorCookie(req, res) {
    const secureFlag = isProduction || req.secure ? '; Secure' : '';
    appendCookie(res, `slam_visitor=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`);
  }

  function setOwnerMediaCookie(req, res, token) {
    const secureFlag = isProduction || req.secure ? '; Secure' : '';
    appendCookie(
      res,
      `slam_owner=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 7}${secureFlag}`
    );
  }

  function clearOwnerMediaCookie(req, res) {
    const secureFlag = isProduction || req.secure ? '; Secure' : '';
    appendCookie(res, `slam_owner=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`);
  }

  async function resolveAuth(req, { allowOwnerCookie = false } = {}) {
    const settings = await db.settings.initializeSettings();
    const cookies = parseCookies(req.headers.cookie);

    const auth = req.headers.authorization || '';
    let isOwner = false;
    if (auth.startsWith('Bearer ')) {
      const data = verifyToken(auth.slice(7).trim(), settings.hmacSecret);
      isOwner = Boolean(data && data.role === 'owner');
    } else if (allowOwnerCookie && cookies.slam_owner) {
      const data = verifyToken(cookies.slam_owner, settings.hmacSecret);
      isOwner = Boolean(data && data.role === 'owner');
    }

    const headerToken =
      typeof req.headers['x-visitor-token'] === 'string' ? req.headers['x-visitor-token'].trim() : '';
    const cookieToken = cookies.slam_visitor || '';
    const rawVisitorToken = headerToken || cookieToken;
    const visitorData = verifyToken(rawVisitorToken, settings.hmacSecret);
    const visitorSession =
      visitorData && visitorData.role === 'visitor' && typeof visitorData.id === 'string'
        ? { id: visitorData.id, nameNormalized: String(visitorData.nameNormalized || '') }
        : null;

    return { settings, isOwner, visitorSession };
  }

  async function detectCustomVideos() {
    const videoAssets = await db.media.listOwnerMedia('opening_video');
    let webmUrl = null;
    let movUrl = null;
    let mp4Url = null;

    for (const asset of videoAssets) {
      const url = `/api/media/${asset.id}`;
      if (asset.mimeType === 'video/webm' || asset.storagePath.endsWith('.webm')) webmUrl = url;
      else if (asset.mimeType === 'video/quicktime' || asset.storagePath.endsWith('.mov')) movUrl = url;
      else if (asset.mimeType === 'video/mp4' || asset.storagePath.endsWith('.mp4')) mp4Url = url;
    }

    const checkLegacyOrPublic = (filename) => {
      if (db.dialect === 'sqlite' && fs.existsSync(path.join(legacyAssetsDir, filename))) {
        return `/api/assets/${filename}`;
      }
      if (fs.existsSync(path.join(ASSETS_DIR, filename))) {
        return `/assets/${filename}`;
      }
      return null;
    };

    webmUrl = webmUrl || checkLegacyOrPublic('book-open.webm');
    movUrl = movUrl || checkLegacyOrPublic('book-open.mov');
    mp4Url = mp4Url || checkLegacyOrPublic('book-open.mp4');

    return {
      available: Boolean(webmUrl || movUrl || mp4Url),
      webmUrl,
      movUrl,
      mp4Url,
    };
  }

  function formatOwnerPhotosForBook(ownerPhotos) {
    if (!Array.isArray(ownerPhotos)) return [];
    return ownerPhotos.map((p, idx) => ({
      id: p?.id || `owner-photo-${idx + 1}`,
      url: p?.assetId ? `/api/media/${p.assetId}` : p?.url || '',
      caption: p?.caption || '',
    }));
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));
  if (db.dialect === 'sqlite' && fs.existsSync(legacyAssetsDir)) {
    app.use('/api/assets', express.static(legacyAssetsDir));
  }

  const asyncHandler = (fn) => (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      await db.healthCheck();
      res.json({ ok: true, dialect: db.dialect, storage: storage.provider });
    })
  );

  app.get(
    '/api/book',
    asyncHandler(async (req, res) => {
      const { settings, isOwner, visitorSession } = await resolveAuth(req);
      const entriesList = await db.visitors.listActive();

      const entries = entriesList.map((row) =>
        formatEntryForViewer(row, { isOwner, visitorSession })
      );
      const activeVisitor = visitorSession
        ? entriesList.find((r) => r.id === visitorSession.id)
        : null;

      res.json({
        ownerName: settings.ownerName,
        ownerPhotos: formatOwnerPhotosForBook(settings.ownerPhotos),
        customVideo: await detectCustomVideos(),
        isOwner,
        activeVisitorId: activeVisitor ? activeVisitor.id : null,
        entries,
      });
    })
  );

  app.post(
    '/api/visitors/enter',
    asyncHandler(async (req, res) => {
      const displayName = cleanDisplayName(req.body?.name);
      if (!displayName) {
        return res.status(400).json({ error: 'Please type your name to open the slam book.' });
      }

      const normalized = normalizeName(displayName);
      const nickname = typeof req.body?.nickname === 'string' ? req.body.nickname.trim().slice(0, 80) : '';
      const { settings, isOwner } = await resolveAuth(req);

      let result;
      try {
        result = await db.withTransaction(async (tx) => {
          const existing = await db.visitors.findByNormalizedName(normalized, { includeDeleted: false }, tx);
          if (existing) {
            let finalRow = existing;
            if (!existing.locked && nickname) {
              const nextPages =
                existing.pages.length > 0 ? existing.pages.map((p) => ({ ...p })) : sanitizePages([]);
              if (nextPages[0] && !nextPages[0].callMe) {
                nextPages[0].callMe = nickname;
              }
              finalRow = await db.visitors.updateVisitorContent(
                existing.id,
                { nickname, pages: nextPages },
                tx
              );
            }
            return { returning: true, entry: finalRow };
          }

          const initialPages = sanitizePages([
            {
              id: crypto.randomUUID(),
              content: '',
              memory: '',
              callMe: nickname,
              wish: '',
              sticker: '',
            },
          ]);

          const created = await db.visitors.createVisitor(
            {
              id: crypto.randomUUID(),
              name: displayName,
              nameNormalized: normalized,
              nickname: nickname || null,
              pages: initialPages,
              locked: false,
            },
            tx
          );

          await db.audit.recordEvent(
            {
              actorType: 'visitor',
              actorId: created.id,
              action: 'visitor_create',
              targetType: 'visitor',
              targetId: created.id,
              details: { name: created.name, hasNickname: Boolean(nickname) },
            },
            tx
          );

          return { returning: false, entry: created };
        });
      } catch (err) {
        // Recover gracefully if two simultaneous first-time logins raced on the same name
        if (err instanceof UniqueConstraintError) {
          const raced = await db.visitors.findByNormalizedName(normalized, { includeDeleted: false });
          if (raced) {
            result = { returning: true, entry: raced };
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }

      const visitorToken = signVisitorToken(result.entry, settings.hmacSecret);
      setVisitorCookie(req, res, visitorToken);

      return res.status(result.returning ? 200 : 201).json({
        returning: result.returning,
        alreadyLocked: Boolean(result.entry.locked),
        visitorToken,
        entry: formatEntryForViewer(result.entry, {
          isOwner,
          visitorSession: { id: result.entry.id, nameNormalized: result.entry.nameNormalized },
        }),
      });
    })
  );

  app.post('/api/visitors/logout', (req, res) => {
    clearVisitorCookie(req, res);
    return res.json({ ok: true });
  });

  async function resolveVisitorPhotoUpdate({ reqBodyPhoto, existingVisitor, tx }) {
    if (reqBodyPhoto === null) {
      return {
        photoAssetId: null,
        clearPhoto: true,
        assetToCleanupAfterCommit: existingVisitor.photoAssetId || null,
        uploadedAssetForRollback: null,
      };
    }

    if (typeof reqBodyPhoto === 'string' && reqBodyPhoto.startsWith('data:image/')) {
      if (reqBodyPhoto.length > 4_000_000) {
        const err = new Error('Photo is too large. Please pick a smaller image.');
        err.status = 413;
        throw err;
      }
      const { asset, deduplicated } = await storage.media.uploadBase64Image({
        ownerScope: 'visitor',
        visitorId: existingVisitor.id,
        dataUrl: reqBodyPhoto,
        tx,
      });
      const oldId =
        existingVisitor.photoAssetId && existingVisitor.photoAssetId !== asset.id
          ? existingVisitor.photoAssetId
          : null;
      return {
        photoAssetId: asset.id,
        clearPhoto: false,
        assetToCleanupAfterCommit: oldId,
        uploadedAssetForRollback: deduplicated
          ? null
          : { storageBucket: asset.storageBucket, storagePath: asset.storagePath },
      };
    }

    return {
      photoAssetId: undefined,
      clearPhoto: false,
      assetToCleanupAfterCommit: null,
      uploadedAssetForRollback: null,
    };
  }

  app.put(
    '/api/visitors/:id',
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { isOwner, visitorSession } = await resolveAuth(req);
      const existing = await db.visitors.findById(id, { includeDeleted: false });

      if (!existing) {
        return res.status(404).json({ error: 'Entry not found.' });
      }
      if (existing.locked) {
        return res.status(403).json({ error: 'This slam book entry is already locked.' });
      }
      if (!isOwner && (!visitorSession || visitorSession.id !== existing.id)) {
        return res.status(403).json({ error: 'You can only edit your own slam book page.' });
      }

      const nickname =
        typeof req.body?.nickname === 'string'
          ? req.body.nickname.trim().slice(0, 80)
          : existing.nickname || '';
      const pages = req.body?.pages ? sanitizePages(req.body.pages) : existing.pages;

      let cleanupAfterCommit = null;
      let uploadedForRollback = null;

      try {
        const updated = await db.withTransaction(async (tx) => {
          const photoPlan = await resolveVisitorPhotoUpdate({
            reqBodyPhoto: req.body?.photo,
            existingVisitor: existing,
            tx,
          });
          uploadedForRollback = photoPlan.uploadedAssetForRollback;
          cleanupAfterCommit = photoPlan.assetToCleanupAfterCommit;

          const row = await db.visitors.updateVisitorContent(
            id,
            {
              nickname: nickname || null,
              pages,
              photoAssetId: photoPlan.photoAssetId,
              photoLegacy: photoPlan.photoAssetId !== undefined ? null : undefined,
              clearPhoto: photoPlan.clearPhoto,
            },
            tx
          );

          await db.audit.recordEvent(
            {
              actorType: isOwner ? 'owner' : 'visitor',
              actorId: isOwner ? 'owner' : existing.id,
              action: 'visitor_update',
              targetType: 'visitor',
              targetId: existing.id,
              details: {
                pageCount: pages.length,
                hasPhoto: Boolean(row.photoAssetId || row.photoLegacy),
              },
            },
            tx
          );

          return row;
        });

        if (cleanupAfterCommit) {
          await storage.media.permanentlyDeleteAsset(cleanupAfterCommit).catch(() => undefined);
        }

        return res.json({
          entry: formatEntryForViewer(updated, { isOwner, visitorSession }),
        });
      } catch (err) {
        if (uploadedForRollback) {
          await storage
            .delete({
              bucket: uploadedForRollback.storageBucket,
              path: uploadedForRollback.storagePath,
            })
            .catch(() => undefined);
        }
        throw err;
      }
    })
  );

  function sanitizeCardConfig(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const cleanStr = (v, max = 80) =>
      typeof v === 'string' ? v.trim().slice(0, max) : '';
    const cleanInt = (v, fallback = 0, min = 0, max = 1000) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
    };

    const sigRaw = typeof raw.signatureDataUrl === 'string' ? raw.signatureDataUrl.trim() : '';
    const signatureDataUrl =
      sigRaw &&
      /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(sigRaw) &&
      sigRaw.length <= 450000
        ? sigRaw
        : null;

    const rawTrack = raw.spotifyTrack && typeof raw.spotifyTrack === 'object' ? raw.spotifyTrack : {};
    const rawUrl = cleanStr(rawTrack.url, 320);
    const safeUrl =
      rawUrl && /^https:\/\/open\.spotify\.com\//i.test(rawUrl) ? rawUrl : '';
    const rawArtwork = cleanStr(rawTrack.artworkUrl, 500);
    const safeArtwork =
      rawArtwork && /^https?:\/\//i.test(rawArtwork) ? rawArtwork : undefined;

    const emblemRaw = typeof raw.emblem === 'object' && raw.emblem ? raw.emblem.id : raw.emblem;
    const moodRaw = typeof raw.mood === 'object' && raw.mood ? raw.mood.id : raw.mood;
    const sealRaw = typeof raw.waxSeal === 'object' && raw.waxSeal ? raw.waxSeal.id : raw.waxSeal;
    const quoteStyleRaw =
      typeof raw.quoteStyle === 'object' && raw.quoteStyle ? raw.quoteStyle.id : raw.quoteStyle;

    return {
      themeId: cleanStr(raw.themeId, 40) || 'vintage-cream-gold',
      emblemId: cleanStr(raw.emblemId || emblemRaw, 40) || 'twin-stars',
      borderPatternIndex: cleanInt(raw.borderPatternIndex, 0, 0, 20),
      illustrationIndex: cleanInt(raw.illustrationIndex, 0, 0, 20),
      typographyId: cleanStr(raw.typographyId, 40) || 'editorial-serif',
      quoteStyleId: cleanStr(raw.quoteStyleId || quoteStyleRaw, 40) || 'warm',
      quoteIndex: cleanInt(raw.quoteIndex, 0, 0, 500),
      moodId: cleanStr(raw.moodId || moodRaw, 40) || 'coffee',
      sealId: cleanStr(raw.sealId || sealRaw, 40) || 'star',
      threeWordTag: cleanStr(raw.threeWordTag || raw.threeWords, 80),
      signatureDataUrl,
      spotifyTrack: {
        trackId: cleanStr(rawTrack.trackId, 80),
        url: safeUrl,
        title: cleanStr(rawTrack.title, 140),
        artist: cleanStr(rawTrack.artist, 140),
        ...(cleanStr(rawTrack.language, 30) ? { language: cleanStr(rawTrack.language, 30) } : {}),
        ...(cleanStr(rawTrack.note, 240) ? { note: cleanStr(rawTrack.note, 240) } : {}),
        ...(safeArtwork ? { artworkUrl: safeArtwork } : {}),
      },
    };
  }

  app.put(
    '/api/visitors/:id/card',
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { isOwner, visitorSession } = await resolveAuth(req);
      const existing = await db.visitors.findById(id, { includeDeleted: false });

      if (!existing) {
        return res.status(404).json({ error: 'Entry not found.' });
      }
      if (!isOwner && (!visitorSession || visitorSession.id !== existing.id)) {
        return res.status(403).json({ error: 'You can only customize your own greeting card.' });
      }

      const rawConfig = req.body && typeof req.body === 'object' && 'cardConfig' in req.body
        ? req.body.cardConfig
        : req.body;
      const sanitized = sanitizeCardConfig(rawConfig);
      if (!sanitized) {
        return res.status(400).json({ error: 'Invalid greeting card configuration payload.' });
      }

      const updated = await db.withTransaction(async (tx) => {
        const row = await db.visitors.updateVisitorCardConfig(id, sanitized, tx);
        await db.audit.recordEvent(
          {
            actorType: isOwner ? 'owner' : 'visitor',
            actorId: isOwner ? 'owner' : existing.id,
            action: 'visitor_card_update',
            targetType: 'visitor',
            targetId: existing.id,
            details: {
              themeId: sanitized.themeId,
              emblemId: sanitized.emblemId,
              hasSignature: Boolean(sanitized.signatureDataUrl),
              songTrackId: sanitized.spotifyTrack?.trackId || '',
            },
          },
          tx
        );
        return row;
      });

      return res.json({
        entry: formatEntryForViewer(updated, { isOwner, visitorSession }),
      });
    })
  );

  app.post(
    '/api/visitors/:id/lock',
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { isOwner, visitorSession } = await resolveAuth(req);
      const existing = await db.visitors.findById(id, { includeDeleted: false });

      if (!existing) {
        return res.status(404).json({ error: 'Entry not found.' });
      }
      if (existing.locked) {
        return res.status(409).json({ error: 'Entry is already locked.' });
      }
      if (!isOwner && (!visitorSession || visitorSession.id !== existing.id)) {
        return res.status(403).json({ error: 'You can only lock your own slam book page.' });
      }

      const pages = req.body?.pages ? sanitizePages(req.body.pages) : existing.pages;
      const nickname =
        typeof req.body?.nickname === 'string'
          ? req.body.nickname.trim().slice(0, 80)
          : existing.nickname || '';

      const willHavePhoto =
        req.body?.photo === null
          ? false
          : typeof req.body?.photo === 'string' && req.body.photo.startsWith('data:image/')
            ? true
            : Boolean(existing.photoAssetId || existing.photoLegacy);

      const hasAnyContent =
        willHavePhoto ||
        Boolean(nickname) ||
        pages.some(
          (p) =>
            p.content.trim().length > 0 ||
            p.memory.trim().length > 0 ||
            p.callMe.trim().length > 0 ||
            p.wish.trim().length > 0
        );

      if (!hasAnyContent) {
        return res.status(400).json({ error: 'Write at least a short note or add a photo before locking!' });
      }

      const incomingCardConfig =
        req.body?.cardConfig !== undefined ? sanitizeCardConfig(req.body.cardConfig) : undefined;

      let cleanupAfterCommit = null;
      let uploadedForRollback = null;

      try {
        const updated = await db.withTransaction(async (tx) => {
          const photoPlan = await resolveVisitorPhotoUpdate({
            reqBodyPhoto: req.body?.photo,
            existingVisitor: existing,
            tx,
          });
          uploadedForRollback = photoPlan.uploadedAssetForRollback;
          cleanupAfterCommit = photoPlan.assetToCleanupAfterCommit;

          const row = await db.visitors.lockVisitor(
            id,
            {
              nickname: nickname || null,
              pages,
              ...(incomingCardConfig ? { cardConfig: incomingCardConfig } : {}),
              photoAssetId: photoPlan.photoAssetId,
              photoLegacy: photoPlan.photoAssetId !== undefined ? null : undefined,
              clearPhoto: photoPlan.clearPhoto,
            },
            tx
          );

          await db.audit.recordEvent(
            {
              actorType: isOwner ? 'owner' : 'visitor',
              actorId: isOwner ? 'owner' : existing.id,
              action: 'visitor_lock',
              targetType: 'visitor',
              targetId: existing.id,
              details: {
                pageCount: pages.length,
                hasPhoto: Boolean(row.photoAssetId || row.photoLegacy),
              },
            },
            tx
          );

          return row;
        });

        if (cleanupAfterCommit) {
          await storage.media.permanentlyDeleteAsset(cleanupAfterCommit).catch(() => undefined);
        }

        return res.json({
          entry: formatEntryForViewer(updated, { isOwner, visitorSession }),
        });
      } catch (err) {
        if (uploadedForRollback) {
          await storage
            .delete({
              bucket: uploadedForRollback.storageBucket,
              path: uploadedForRollback.storagePath,
            })
            .catch(() => undefined);
        }
        throw err;
      }
    })
  );

  function sanitizeCardConfig(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const cleanStr = (v, max = 80) =>
      typeof v === 'string' ? v.trim().slice(0, max) : '';
    const cleanInt = (v, fallback = 0, min = 0, max = 1000) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
    };

    const sigRaw = typeof raw.signatureDataUrl === 'string' ? raw.signatureDataUrl.trim() : '';
    const signatureDataUrl =
      sigRaw &&
      /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(sigRaw) &&
      sigRaw.length <= 450000
        ? sigRaw
        : null;

    const rawTrack = raw.spotifyTrack && typeof raw.spotifyTrack === 'object' ? raw.spotifyTrack : {};
    const rawUrl = cleanStr(rawTrack.url, 320);
    const safeUrl =
      rawUrl && /^https:\/\/open\.spotify\.com\//i.test(rawUrl) ? rawUrl : '';
    const rawArtwork = cleanStr(rawTrack.artworkUrl, 500);
    const safeArtwork =
      rawArtwork && /^https?:\/\//i.test(rawArtwork) ? rawArtwork : undefined;

    const emblemRaw = typeof raw.emblem === 'object' && raw.emblem ? raw.emblem.id : raw.emblem;
    const moodRaw = typeof raw.mood === 'object' && raw.mood ? raw.mood.id : raw.mood;
    const sealRaw = typeof raw.waxSeal === 'object' && raw.waxSeal ? raw.waxSeal.id : raw.waxSeal;
    const quoteStyleRaw =
      typeof raw.quoteStyle === 'object' && raw.quoteStyle ? raw.quoteStyle.id : raw.quoteStyle;

    return {
      themeId: cleanStr(raw.themeId, 40) || 'vintage-cream-gold',
      emblemId: cleanStr(raw.emblemId || emblemRaw, 40) || 'twin-stars',
      borderPatternIndex: cleanInt(raw.borderPatternIndex, 0, 0, 20),
      illustrationIndex: cleanInt(raw.illustrationIndex, 0, 0, 20),
      typographyId: cleanStr(raw.typographyId, 40) || 'editorial-serif',
      quoteStyleId: cleanStr(raw.quoteStyleId || quoteStyleRaw, 40) || 'warm',
      quoteIndex: cleanInt(raw.quoteIndex, 0, 0, 500),
      moodId: cleanStr(raw.moodId || moodRaw, 40) || 'coffee',
      sealId: cleanStr(raw.sealId || sealRaw, 40) || 'star',
      threeWordTag: cleanStr(raw.threeWordTag || raw.threeWords, 80),
      signatureDataUrl,
      spotifyTrack: {
        trackId: cleanStr(rawTrack.trackId, 80),
        url: safeUrl,
        title: cleanStr(rawTrack.title, 140),
        artist: cleanStr(rawTrack.artist, 140),
        ...(cleanStr(rawTrack.language, 30) ? { language: cleanStr(rawTrack.language, 30) } : {}),
        ...(cleanStr(rawTrack.note, 240) ? { note: cleanStr(rawTrack.note, 240) } : {}),
        ...(safeArtwork ? { artworkUrl: safeArtwork } : {}),
      },
    };
  }

  app.put(
    '/api/visitors/:id/card',
    asyncHandler(async (req, res) => {
      const { id } = req.params;
      const { isOwner, visitorSession } = await resolveAuth(req);
      const existing = await db.visitors.findById(id, { includeDeleted: false });

      if (!existing) {
        return res.status(404).json({ error: 'Entry not found.' });
      }
      if (!isOwner && (!visitorSession || visitorSession.id !== existing.id)) {
        return res.status(403).json({ error: 'You can only customize your own greeting card.' });
      }

      const rawConfig = req.body && typeof req.body === 'object' && 'cardConfig' in req.body
        ? req.body.cardConfig
        : req.body;
      const sanitized = sanitizeCardConfig(rawConfig);
      if (!sanitized) {
        return res.status(400).json({ error: 'Invalid greeting card configuration payload.' });
      }

      const updated = await db.withTransaction(async (tx) => {
        const row = await db.visitors.updateVisitorCardConfig(id, sanitized, tx);
        await db.audit.recordEvent(
          {
            actorType: isOwner ? 'owner' : 'visitor',
            actorId: isOwner ? 'owner' : existing.id,
            action: 'visitor_card_update',
            targetType: 'visitor',
            targetId: existing.id,
            details: {
              themeId: sanitized.themeId,
              emblemId: sanitized.emblemId,
              hasSignature: Boolean(sanitized.signatureDataUrl),
              songTrackId: sanitized.spotifyTrack?.trackId || '',
            },
          },
          tx
        );
        return row;
      });

      return res.json({
        entry: formatEntryForViewer(updated, { isOwner, visitorSession }),
      });
    })
  );

  app.post(
    '/api/owner/login',
    asyncHandler(async (req, res) => {
      const settings = await db.settings.initializeSettings();
      const pin = String(req.body?.pin || '').trim();
      if (!pin) {
        return res.status(400).json({ error: 'Enter the owner PIN.' });
      }

      const envPin = String(process.env.OWNER_PIN || '').trim();
      const hasCustomDbPin = Boolean(settings.pinSalt && settings.pinHash);
      if (!hasCustomDbPin && !envPin) {
        return res.status(503).json({
          error: 'Owner PIN is not configured. Set the OWNER_PIN environment variable on the server.',
        });
      }

      const valid = hasCustomDbPin
        ? verifyPin(pin, settings.pinSalt, settings.pinHash)
        : verifyEnvPin(pin, envPin);

      if (!valid) {
        return res.status(401).json({ error: 'Incorrect owner PIN.' });
      }

      const token = signOwnerToken(settings.hmacSecret);
      setOwnerMediaCookie(req, res, token);
      return res.json({ token, ownerName: settings.ownerName });
    })
  );

  app.post('/api/owner/logout', (req, res) => {
    clearOwnerMediaCookie(req, res);
    return res.json({ ok: true });
  });

  app.get(
    '/api/owner/verify',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) return res.status(401).json({ valid: false });
      return res.json({ valid: true });
    })
  );

  // Soft delete (moves visitor to Trash while retaining media intact)
  app.delete(
    '/api/owner/visitors/:id',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }

      const { id } = req.params;
      const trashed = await db.withTransaction(async (tx) => {
        const row = await db.visitors.softDeleteVisitor(id, undefined, tx);
        if (!row) return null;
        await db.audit.recordEvent(
          {
            actorType: 'owner',
            actorId: 'owner',
            action: 'owner_soft_delete',
            targetType: 'visitor',
            targetId: row.id,
            details: { name: row.name },
          },
          tx
        );
        return row;
      });

      if (!trashed) {
        return res.status(404).json({ error: 'Entry not found.' });
      }
      return res.json({ deleted: true, softDeleted: true, id, deletedAt: trashed.deletedAt });
    })
  );

  async function verifyVisitorMediaForRestore(visitor) {
    const assets = await db.media.listVisitorMedia(visitor.id, { includeDeleted: true });
    const storageDeletedAssets = assets.filter((a) => a.deletionState === 'storage_deleted');
    if (storageDeletedAssets.length > 0) {
      await db.audit
        .recordEvent({
          actorType: 'owner',
          actorId: 'owner',
          action: 'owner_restore_blocked_missing_media',
          targetType: 'visitor',
          targetId: visitor.id,
          details: {
            name: visitor.name,
            missingAssetIds: storageDeletedAssets.map((a) => a.id),
          },
        })
        .catch(() => undefined);

      const err = new Error(
        `Cannot restore "${visitor.name}" because ${storageDeletedAssets.length} media object(s) were already deleted from storage. Recover missing media from a verified backup or retry permanent deletion.`
      );
      err.status = 409;
      throw err;
    }

    // Verify all linked media objects still exist in storage and pass SHA-256 before restoring
    const assetsToVerify = assets.filter(
      (a) => a.id === visitor.photoAssetId || a.deletionState !== 'active'
    );
    const verifiedIds = [];
    for (const asset of assetsToVerify) {
      try {
        await storage.download({
          bucket: asset.storageBucket,
          path: asset.storagePath,
          expectedSha256: asset.sha256,
        });
        if (asset.deletionState !== 'active' || asset.deletedAt) {
          verifiedIds.push(asset.id);
        }
      } catch (err) {
        await db.audit
          .recordEvent({
            actorType: 'owner',
            actorId: 'owner',
            action: 'owner_restore_blocked_missing_media',
            targetType: 'visitor',
            targetId: visitor.id,
            details: {
              name: visitor.name,
              missingAssetIds: [asset.id],
              reason: err instanceof Error ? err.message : String(err),
            },
          })
          .catch(() => undefined);

        const conflict = new Error(
          `Cannot restore "${visitor.name}" because media verification failed (${err instanceof Error ? err.message : 'missing object'}). Recover from a verified backup first.`
        );
        conflict.status = 409;
        throw conflict;
      }
    }
    return verifiedIds;
  }

  app.get(
    '/api/owner/trash',
    asyncHandler(async (req, res) => {
      const { isOwner, visitorSession } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      const trashedRows = await db.visitors.listTrash();
      const entries = await Promise.all(
        trashedRows.map(async (row) => {
          const visitorMedia = await db.media.listVisitorMedia(row.id, { includeDeleted: true });
          const permanentDeletePending = visitorMedia.some(
            (m) => m.deletionState !== 'active' && m.deletionState !== 'restored_verified'
          );
          const hasDeletedMedia = visitorMedia.some((m) => m.deletionState === 'storage_deleted');
          return {
            ...formatEntryForViewer(row, { isOwner: true, visitorSession }),
            deletedAt: row.deletedAt,
            permanentDeletePending,
            hasDeletedMedia,
            mediaDeletionStates: visitorMedia.map((m) => ({
              id: m.id,
              deletionState: m.deletionState,
              deletionError: m.deletionError,
            })),
          };
        })
      );
      return res.json({ entries });
    })
  );

  app.post(
    '/api/owner/visitors/:id/recover-media',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      const { id } = req.params;
      const visitor = await db.visitors.findById(id, { includeDeleted: true });
      if (!visitor) {
        return res.status(404).json({ error: 'Visitor entry not found.' });
      }

      const assetId = String(req.body?.assetId || visitor.photoAssetId || '').trim();
      if (!assetId) {
        return res.status(400).json({ error: 'assetId is required for media recovery.' });
      }
      const asset = await db.media.findById(assetId, { includeDeleted: true });
      if (!asset || asset.visitorId !== visitor.id) {
        return res.status(404).json({ error: 'Media asset not found for this visitor.' });
      }

      const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64.trim() : '';
      if (dataBase64) {
        const cleanB64 = dataBase64.startsWith('data:')
          ? dataBase64.slice(dataBase64.indexOf(',') + 1)
          : dataBase64;
        const buf = Buffer.from(cleanB64, 'base64');
        assertSha256(buf, asset.sha256, `recovery payload for ${asset.id}`);
        await storage.upload({
          bucket: asset.storageBucket,
          path: asset.storagePath,
          body: buf,
          contentType: asset.mimeType,
          upsert: true,
        });
      }

      // Verify restored object exists in Storage and matches expected SHA-256 checksum
      await storage.download({
        bucket: asset.storageBucket,
        path: asset.storagePath,
        expectedSha256: asset.sha256,
      });

      const updatedAsset = await db.withTransaction(async (tx) => {
        const row = await db.media.markRestoredVerified(asset.id, undefined, tx);
        await db.audit.recordEvent(
          {
            actorType: 'owner',
            actorId: 'owner',
            action: 'owner_media_restored_verified',
            targetType: 'media_asset',
            targetId: asset.id,
            details: { visitorId: visitor.id, sha256: asset.sha256 },
          },
          tx
        );
        return row;
      });

      return res.json({
        recovered: true,
        verifiedSha256: asset.sha256,
        asset: updatedAsset,
      });
    })
  );

  app.post(
    '/api/owner/visitors/:id/restore',
    asyncHandler(async (req, res) => {
      const { isOwner, visitorSession } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      const { id } = req.params;
      const target = await db.visitors.findById(id, { includeDeleted: true });
      if (!target || !target.deletedAt) {
        return res.status(404).json({ error: 'Trashed entry not found.' });
      }

      const verifiedMediaIds = await verifyVisitorMediaForRestore(target);

      const restored = await db.withTransaction(async (tx) => {
        const row = await db.visitors.restoreVisitor(id, tx);
        if (!row) return null;
        for (const mediaId of verifiedMediaIds) {
          await db.media.markRestoredVerified(mediaId, undefined, tx);
        }
        await db.audit.recordEvent(
          {
            actorType: 'owner',
            actorId: 'owner',
            action: 'owner_restore',
            targetType: 'visitor',
            targetId: row.id,
            details: { name: row.name, verifiedMediaCount: verifiedMediaIds.length },
          },
          tx
        );
        return row;
      });

      if (!restored) {
        return res.status(404).json({ error: 'Trashed entry not found.' });
      }
      return res.json({
        restored: true,
        entry: formatEntryForViewer(restored, { isOwner: true, visitorSession }),
      });
    })
  );

  app.post(
    '/api/owner/visitors/restore-bulk',
    asyncHandler(async (req, res) => {
      const { isOwner, visitorSession } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String).filter(Boolean))] : [];
      if (ids.length === 0) {
        return res.status(400).json({ error: 'Provide at least one trashed visitor ID to restore.' });
      }

      const eligibleIds = [];
      const mediaVerifiedByVisitor = new Map();
      const preConflicts = [];

      for (const id of ids) {
        const target = await db.visitors.findById(id, { includeDeleted: true });
        if (!target || !target.deletedAt) continue;
        try {
          const verifiedIds = await verifyVisitorMediaForRestore(target);
          eligibleIds.push(id);
          mediaVerifiedByVisitor.set(id, verifiedIds);
        } catch (err) {
          preConflicts.push({
            id,
            reason: err instanceof Error ? err.message : 'Media verification failed.',
          });
        }
      }

      const result = await db.withTransaction(async (tx) => {
        const out =
          eligibleIds.length > 0
            ? await db.visitors.restoreMany(eligibleIds, tx)
            : { restored: [], conflicts: [] };
        for (const restoredRow of out.restored) {
          for (const mediaId of mediaVerifiedByVisitor.get(restoredRow.id) || []) {
            await db.media.markRestoredVerified(mediaId, undefined, tx);
          }
        }
        if (out.restored.length > 0) {
          await db.audit.recordEvent(
            {
              actorType: 'owner',
              actorId: 'owner',
              action: 'owner_restore_bulk',
              targetType: 'visitor',
              details: {
                restoredCount: out.restored.length,
                conflictCount: out.conflicts.length + preConflicts.length,
              },
            },
            tx
          );
        }
        return out;
      });

      return res.json({
        restored: result.restored.map((row) =>
          formatEntryForViewer(row, { isOwner: true, visitorSession })
        ),
        conflicts: [...preConflicts, ...result.conflicts],
      });
    })
  );

  async function permanentlyDeleteSingleVisitorWithMedia(id) {
    // Phase 1: Check existing row (or prior completed audit record for idempotency), then mark pending.
    const pendingState = await db.withTransaction(async (tx) => {
      const existing = await db.visitors.findById(id, { includeDeleted: true }, tx);
      if (!existing) {
        return { missing: true };
      }

      if (!existing.deletedAt) {
        await db.visitors.softDeleteVisitor(id, undefined, tx);
      }

      const assets = await db.media.listVisitorMedia(id, { includeDeleted: true }, tx);
      const isRetry = assets.some((a) =>
        ['pending_delete', 'storage_deleted', 'delete_failed'].includes(a.deletionState)
      );
      const pendingAt = new Date().toISOString();
      const updatedAssets = [];
      for (const asset of assets) {
        if (asset.deletionState === 'storage_deleted') {
          updatedAssets.push(asset);
        } else {
          updatedAssets.push(await db.media.markPendingDelete(asset.id, pendingAt, tx));
        }
      }

      await db.audit.recordEvent(
        {
          actorType: 'owner',
          actorId: 'owner',
          action: isRetry ? 'owner_permanent_delete_retried' : 'owner_permanent_delete_pending',
          targetType: 'visitor',
          targetId: existing.id,
          details: {
            name: existing.name,
            mediaIds: updatedAssets.map((a) => a.id),
            alreadyDeletedIds: updatedAssets
              .filter((a) => a.deletionState === 'storage_deleted')
              .map((a) => a.id),
          },
        },
        tx
      );

      return { missing: false, existing, assets: updatedAssets };
    });

    if (pendingState.missing) {
      const recentAudits = await db.audit.listRecent(300);
      const alreadyDone = recentAudits.some(
        (a) => a.action === 'owner_permanent_delete' && a.targetId === String(id)
      );
      if (alreadyDone) {
        return { alreadyCompleted: true };
      }
      return { notFound: true };
    }

    // Phase 2: Delete each Storage object individually and persist per-object outcomes immediately.
    const outcomes = [];
    let firstFailureError = null;

    for (const asset of pendingState.assets) {
      if (asset.deletionState === 'storage_deleted') {
        outcomes.push({
          mediaId: asset.id,
          storagePath: asset.storagePath,
          outcome: 'already_storage_deleted',
        });
        continue;
      }

      try {
        const res = await storage.delete({ bucket: asset.storageBucket, path: asset.storagePath });
        await db.media.markStorageDeleted(asset.id);
        outcomes.push({
          mediaId: asset.id,
          storagePath: asset.storagePath,
          outcome: res?.deleted ? 'storage_deleted' : 'already_missing_in_storage',
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await db.media.markDeleteFailed(asset.id, errMsg).catch(() => undefined);
        outcomes.push({
          mediaId: asset.id,
          storagePath: asset.storagePath,
          outcome: 'delete_failed',
          error: errMsg,
        });
        if (!firstFailureError) firstFailureError = err;
      }
    }

    if (firstFailureError) {
      await db.audit
        .recordEvent({
          actorType: 'owner',
          actorId: 'owner',
          action: 'owner_permanent_delete_failed',
          targetType: 'visitor',
          targetId: id,
          details: {
            name: pendingState.existing.name,
            phase: 'storage_delete',
            outcomes,
          },
        })
        .catch(() => undefined);
      throw firstFailureError;
    }

    // Phase 3: Confirm every associated media asset is `storage_deleted`, then remove DB records atomically.
    try {
      const removed = await db.withTransaction(async (tx) => {
        const currentAssets = await db.media.listVisitorMedia(id, { includeDeleted: true }, tx);
        const notConfirmed = currentAssets.filter((a) => a.deletionState !== 'storage_deleted');
        if (notConfirmed.length > 0) {
          throw new Error(
            `Cannot finalize DB cleanup: ${notConfirmed.length} media asset(s) not confirmed deleted.`
          );
        }
        for (const asset of currentAssets) {
          await db.media.permanentlyDeleteMedia(asset.id, tx);
        }
        const deletedRow = await db.visitors.permanentlyDeleteVisitor(id, tx);
        if (!deletedRow) return null;
        await db.audit.recordEvent(
          {
            actorType: 'owner',
            actorId: 'owner',
            action: 'owner_permanent_delete',
            targetType: 'visitor',
            targetId: deletedRow.id,
            details: {
              name: deletedRow.name,
              mediaCount: currentAssets.length,
              outcomes,
            },
          },
          tx
        );
        return deletedRow;
      });

      return { deleted: Boolean(removed), entry: removed, outcomes };
    } catch (err) {
      await db.audit
        .recordEvent({
          actorType: 'owner',
          actorId: 'owner',
          action: 'owner_permanent_delete_failed',
          targetType: 'visitor',
          targetId: id,
          details: {
            name: pendingState.existing.name,
            phase: 'db_cleanup',
            outcomes,
            error: err instanceof Error ? err.message : String(err),
          },
        })
        .catch(() => undefined);
      throw err;
    }
  }

  app.delete(
    '/api/owner/visitors/:id/permanent',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      const confirmed = req.body?.confirm === true || req.query?.confirm === 'true';
      if (!confirmed) {
        return res.status(400).json({
          error: 'Explicit confirmation (confirm=true) is required for permanent deletion.',
        });
      }

      const result = await permanentlyDeleteSingleVisitorWithMedia(req.params.id);
      if (result.alreadyCompleted) {
        return res.json({ permanentlyDeleted: true, alreadyCompleted: true, id: req.params.id });
      }
      if (result.notFound) {
        return res.status(404).json({ error: 'Visitor entry not found.' });
      }
      return res.json({ permanentlyDeleted: true, id: req.params.id });
    })
  );

  app.post(
    '/api/owner/visitors/permanent-delete-bulk',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      if (req.body?.confirm !== true) {
        return res.status(400).json({
          error: 'Explicit confirmation (confirm: true) is required for bulk permanent deletion.',
        });
      }
      const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String).filter(Boolean))] : [];
      if (ids.length === 0) {
        return res.status(400).json({ error: 'Provide at least one visitor ID to permanently delete.' });
      }

      const deletedIds = [];
      const failed = [];
      for (const id of ids) {
        try {
          const outcome = await permanentlyDeleteSingleVisitorWithMedia(id);
          if (outcome.notFound) {
            failed.push({ id, error: 'Visitor entry not found.' });
          } else {
            deletedIds.push(id);
          }
        } catch (err) {
          failed.push({ id, error: err instanceof Error ? err.message : 'Deletion failed.' });
        }
      }

      return res.json({ deletedIds, failed });
    })
  );

  app.put(
    '/api/owner/settings',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }

      const currentSettings = await db.settings.initializeSettings();
      const nextOwnerName =
        typeof req.body?.ownerName === 'string' && req.body.ownerName.trim()
          ? req.body.ownerName.trim().slice(0, 40)
          : currentSettings.ownerName;

      const previousAssetIds = new Set(
        (currentSettings.ownerPhotos || [])
          .map((p) => p?.assetId || extractAssetIdFromMediaUrl(p?.url))
          .filter(Boolean)
      );

      let nextOwnerPhotos = currentSettings.ownerPhotos;
      const newlyUploadedAssetIds = [];

      try {
        if (Array.isArray(req.body?.ownerPhotos)) {
          nextOwnerPhotos = [];
          const incoming = req.body.ownerPhotos.slice(0, 6);
          for (let idx = 0; idx < incoming.length; idx++) {
            const item = incoming[idx];
            if (!item || typeof item.url !== 'string') continue;
            const caption = typeof item.caption === 'string' ? item.caption.slice(0, 60) : '';

            if (item.url.startsWith('data:image/')) {
              const { asset, deduplicated } = await storage.media.uploadBase64Image({
                ownerScope: 'owner_cover',
                dataUrl: item.url,
                caption,
                sortOrder: idx,
              });
              if (!deduplicated) newlyUploadedAssetIds.push(asset.id);
              nextOwnerPhotos.push({
                id: asset.id,
                assetId: asset.id,
                url: `/api/media/${asset.id}`,
                caption,
              });
            } else {
              const existingAssetId = item.assetId || extractAssetIdFromMediaUrl(item.url);
              if (existingAssetId) {
                const foundAsset = await db.media.findById(existingAssetId, { includeDeleted: false });
                if (foundAsset && foundAsset.ownerScope === 'owner_cover') {
                  nextOwnerPhotos.push({
                    id: item.id || foundAsset.id,
                    assetId: foundAsset.id,
                    url: `/api/media/${foundAsset.id}`,
                    caption,
                  });
                }
              }
            }
          }
        }

        let newPinSalt;
        let newPinHash;
        const pinUpdated =
          typeof req.body?.newPin === 'string' && req.body.newPin.trim().length >= 4;
        if (pinUpdated) {
          newPinSalt = crypto.randomBytes(16).toString('hex');
          newPinHash = hashPin(req.body.newPin.trim(), newPinSalt);
        }

        const saved = await db.withTransaction(async (tx) => {
          const row = await db.settings.updateSettings(
            {
              ownerName: nextOwnerName,
              ownerPhotos: nextOwnerPhotos,
              pinSalt: newPinSalt,
              pinHash: newPinHash,
            },
            tx
          );

          await db.audit.recordEvent(
            {
              actorType: 'owner',
              actorId: 'owner',
              action: 'owner_settings_update',
              targetType: 'settings',
              targetId: '1',
              details: {
                ownerName: row.ownerName,
                ownerPhotoCount: nextOwnerPhotos.length,
                pinUpdated,
              },
            },
            tx
          );

          return row;
        });

        const retainedIds = new Set(nextOwnerPhotos.map((p) => p.assetId).filter(Boolean));
        for (const oldAssetId of previousAssetIds) {
          if (!retainedIds.has(oldAssetId)) {
            await storage.media.permanentlyDeleteAsset(oldAssetId).catch(() => undefined);
          }
        }

        return res.json({
          ownerName: saved.ownerName,
          ownerPhotos: formatOwnerPhotosForBook(saved.ownerPhotos),
          pinUpdated,
        });
      } catch (err) {
        for (const newAssetId of newlyUploadedAssetIds) {
          await storage.media.permanentlyDeleteAsset(newAssetId).catch(() => undefined);
        }
        throw err;
      }
    })
  );

  app.post(
    '/api/owner/video/:ext',
    express.raw({ type: '*/*', limit: '50mb' }),
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      const ext = String(req.params.ext || '').toLowerCase();
      if (!['webm', 'mov', 'mp4'].includes(ext)) {
        return res.status(400).json({ error: 'Video must be .webm, .mov, or .mp4' });
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'Empty video file.' });
      }

      const previousVideos = await db.media.listOwnerMedia('opening_video');
      const { asset } = await storage.media.uploadOpeningVideo({
        ext,
        buffer: req.body,
        mimeType: req.headers['content-type'],
      });

      await db.audit.recordEvent({
        actorType: 'owner',
        actorId: 'owner',
        action: 'owner_video_upload',
        targetType: 'media_asset',
        targetId: asset.id,
        details: { ext, byteSize: asset.byteSize },
      });

      // Replace prior videos of the same extension cleanly after new upload succeeds
      for (const oldAsset of previousVideos) {
        if (oldAsset.id !== asset.id && oldAsset.storagePath.endsWith(`.${ext}`)) {
          await storage.media.permanentlyDeleteAsset(oldAsset.id).catch(() => undefined);
        }
      }

      return res.json({ uploaded: true, customVideo: await detectCustomVideos() });
    })
  );

  app.delete(
    '/api/owner/video',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }

      const existingVideos = await db.media.listOwnerMedia('opening_video');
      for (const videoAsset of existingVideos) {
        await storage.media.permanentlyDeleteAsset(videoAsset.id);
      }

      for (const ext of ['webm', 'mov', 'mp4']) {
        const file = path.join(legacyAssetsDir, `book-open.${ext}`);
        if (fs.existsSync(file)) fs.unlinkSync(file);
      }

      await db.audit.recordEvent({
        actorType: 'owner',
        actorId: 'owner',
        action: 'owner_video_delete',
        targetType: 'media_asset',
        details: { clearedCount: existingVideos.length },
      });

      return res.json({ cleared: true, customVideo: await detectCustomVideos() });
    })
  );

  const requireOwnerMiddleware = asyncHandler(async (req, res, next) => {
    const { isOwner } = await resolveAuth(req);
    if (!isOwner) {
      return res.status(401).json({ error: 'Owner authentication required.' });
    }
    return next();
  });

  async function extractRestoreInput(req) {
    if (Buffer.isBuffer(req.body)) {
      const rawName =
        typeof req.headers['x-archive-filename'] === 'string'
          ? path.basename(req.headers['x-archive-filename']).slice(0, 120)
          : 'backup.zip';
      return {
        zipBuffer: req.body,
        restoreSource: 'uploaded_zip',
        sourceFilename: rawName || 'backup.zip',
        confirm: req.headers['x-restore-confirm'] === 'true',
        expectedArchiveSha256:
          typeof req.headers['x-expected-archive-sha256'] === 'string'
            ? req.headers['x-expected-archive-sha256'].trim()
            : null,
        decryptionKey:
          typeof req.headers['x-decryption-key'] === 'string' ? req.headers['x-decryption-key'] : null,
        restoreSettings: req.headers['x-restore-settings'] === 'true',
        restoreEncryptedSecrets: req.headers['x-restore-secrets'] === 'true',
        confirmReplaceAuthSecrets: req.headers['x-confirm-auth-replace'] === 'true',
      };
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const cloudBackupId = typeof body.cloudBackupId === 'string' ? body.cloudBackupId.trim() : '';
    let zipBuffer;
    let restoreSource = 'uploaded_zip';
    let sourceFilename =
      typeof body.filename === 'string' ? path.basename(body.filename).slice(0, 120) : 'backup.zip';

    if (cloudBackupId) {
      if (!UUID_RE.test(cloudBackupId)) {
        throw new BackupValidationError('Invalid cloudBackupId.', 400);
      }
      const downloaded = await backup.downloadCloudBackup(cloudBackupId);
      zipBuffer = downloaded.buffer;
      restoreSource = 'cloud_backup';
      sourceFilename = downloaded.filename;
    } else if (typeof body.archiveBase64 === 'string' && body.archiveBase64.trim()) {
      zipBuffer = Buffer.from(body.archiveBase64.trim(), 'base64');
    } else {
      throw new BackupValidationError('Provide a backup ZIP file or cloudBackupId.', 400);
    }

    return {
      zipBuffer,
      restoreSource,
      sourceFilename,
      confirm: body.confirm === true,
      expectedArchiveSha256:
        typeof body.expectedArchiveSha256 === 'string' ? body.expectedArchiveSha256.trim() : null,
      decryptionKey: typeof body.decryptionKey === 'string' ? body.decryptionKey : null,
      restoreSettings: Boolean(body.restoreSettings),
      restoreEncryptedSecrets: Boolean(body.restoreEncryptedSecrets),
      confirmReplaceAuthSecrets: body.confirmReplaceAuthSecrets === true,
    };
  }

  // Phase G: Full Backup, Private Cloud Backup & Validated Restore endpoints (Owner-only)
  app.get(
    '/api/owner/backups',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      const [backupRuns, restoreRuns] = await Promise.all([
        db.backups.listRecent(30),
        db.restores.listRecent(20),
      ]);
      return res.json({
        backupRuns,
        restoreRuns,
        policy: backup.getRetentionPolicy(),
      });
    })
  );

  app.post(
    '/api/owner/backups',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      const backupType =
        req.body?.backupType === 'daily_automated' ? 'daily_automated' : 'manual_cloud';
      const triggerSource =
        req.body?.triggerSource === 'github_actions' ? 'github_actions' : 'manual_owner';
      const requireEncryptedSecrets =
        req.body?.backupScope === 'full_disaster_recovery' ||
        req.body?.requireEncryptedSecrets === true;

      const created = await backup.createFullBackup({
        backupType,
        triggerSource,
        uploadToCloud: true,
        encryptionKey: typeof req.body?.encryptionKey === 'string' ? req.body.encryptionKey : null,
        requireEncryptedSecrets,
      });

      let retention = null;
      if (req.body?.applyRetention === true) {
        retention = await backup.applyRetentionPolicy({
          retentionDays: req.body?.retentionDays,
          keepLatest: req.body?.keepLatest,
        });
      }

      return res.status(201).json({
        created: true,
        backupRun: created.backupRun,
        backupScope: created.metadata.backupScope,
        dataOnly: created.metadata.dataOnly,
        includesEncryptedSecrets: created.metadata.includesEncryptedSecrets,
        retention,
      });
    })
  );

  app.post(
    '/api/owner/backups/export',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      const uploadToCloud = Boolean(req.body?.uploadToCloud);
      const requireEncryptedSecrets =
        req.body?.backupScope === 'full_disaster_recovery' ||
        req.body?.requireEncryptedSecrets === true;
      const created = await backup.createFullBackup({
        backupType: uploadToCloud ? 'manual_cloud' : 'manual_zip',
        triggerSource: 'manual_owner',
        uploadToCloud,
        encryptionKey: typeof req.body?.encryptionKey === 'string' ? req.body.encryptionKey : null,
        requireEncryptedSecrets,
      });

      res.set({
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${created.filename}"`,
        'Content-Length': String(created.archiveBuffer.length),
        'Cache-Control': 'no-store',
        'X-Backup-Id': created.backupRun.id,
        'X-Archive-Sha256': created.backupRun.archiveSha256 || '',
        'X-Backup-Scope': created.metadata.backupScope,
        'X-Data-Only': String(Boolean(created.metadata.dataOnly)),
      });
      return res.send(created.archiveBuffer);
    })
  );

  app.get(
    '/api/owner/backups/:id/download',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req, { allowOwnerCookie: true });
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      const { id } = req.params;
      if (!UUID_RE.test(id)) {
        return res.status(400).json({ error: 'Invalid backup ID.' });
      }

      const downloaded = await backup.downloadCloudBackup(id);
      res.set({
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${downloaded.filename}"`,
        'Content-Length': String(downloaded.buffer.length),
        'Cache-Control': 'no-store',
        'X-Backup-Id': downloaded.backupRun.id,
        'X-Archive-Sha256': downloaded.backupRun.archiveSha256 || '',
      });
      return res.send(downloaded.buffer);
    })
  );

  app.post(
    '/api/owner/backups/prune',
    asyncHandler(async (req, res) => {
      const { isOwner } = await resolveAuth(req);
      if (!isOwner) {
        return res.status(401).json({ error: 'Owner authentication required.' });
      }
      const result = await backup.applyRetentionPolicy({
        retentionDays: req.body?.retentionDays,
        keepLatest: req.body?.keepLatest,
        dryRun: Boolean(req.body?.dryRun),
      });
      return res.json(result);
    })
  );

  const restoreBinaryParser = express.raw({
    type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
    limit: storage.config.maxBackupBytes,
  });

  app.post(
    '/api/owner/restore/validate',
    requireOwnerMiddleware,
    restoreBinaryParser,
    asyncHandler(async (req, res) => {
      const input = await extractRestoreInput(req);
      const result = await backup.runRestore({
        ...input,
        dryRun: true,
        confirm: false,
      });
      return res.json(result);
    })
  );

  app.post(
    '/api/owner/restore/execute',
    requireOwnerMiddleware,
    restoreBinaryParser,
    asyncHandler(async (req, res) => {
      const input = await extractRestoreInput(req);
      const result = await backup.runRestore({
        ...input,
        dryRun: false,
      });
      return res.json(result);
    })
  );

  // Authenticated media proxy with HTTP Range support for video playback
  app.get(
    '/api/media/:assetId',
    asyncHandler(async (req, res) => {
      const { assetId } = req.params;
      if (!UUID_RE.test(assetId)) {
        return res.status(400).json({ error: 'Invalid media asset ID.' });
      }

      const { isOwner, visitorSession } = await resolveAuth(req, { allowOwnerCookie: true });
      if (!isOwner && !visitorSession) {
        return res.status(401).json({ error: 'Authentication required to access media.' });
      }

      const { buffer, headers } = await storage.media.retrieveAuthorizedMedia({
        assetId,
        isOwner,
        visitorSession,
      });

      const totalSize = buffer.length;
      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const range = parseByteRange(rangeHeader, totalSize);
        if (range?.invalid) {
          res.setHeader('Content-Range', `bytes */${totalSize}`);
          return res.status(416).end();
        }
        const chunk = buffer.subarray(range.start, range.end + 1);
        res.status(206);
        res.set({
          ...headers,
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${range.start}-${range.end}/${totalSize}`,
          'Content-Length': String(chunk.length),
        });
        return res.send(chunk);
      }

      res.set({
        ...headers,
        'Accept-Ranges': 'bytes',
      });
      return res.send(buffer);
    })
  );

  app.get(
    '/api/media/:assetId/signed-url',
    asyncHandler(async (req, res) => {
      const { assetId } = req.params;
      if (!UUID_RE.test(assetId)) {
        return res.status(400).json({ error: 'Invalid media asset ID.' });
      }

      const { isOwner, visitorSession } = await resolveAuth(req, { allowOwnerCookie: true });
      if (!isOwner && !visitorSession) {
        return res.status(401).json({ error: 'Authentication required to access media.' });
      }

      const signed = await storage.media.createAuthorizedSignedUrl({
        assetId,
        isOwner,
        visitorSession,
        expiresInSeconds: 120,
      });

      res.set('Cache-Control', 'no-store');
      return res.json(signed);
    })
  );

  if (fs.existsSync(PUBLIC_DIR)) {
    app.use(express.static(PUBLIC_DIR));
  }

  app.all('/api/{*splat}', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if ((isProduction || fs.existsSync(DIST_DIR)) && fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  app.use((err, _req, res, _next) => {
    if (
      err instanceof StorageError ||
      err instanceof BackupValidationError ||
      err instanceof BackupCryptoError ||
      err instanceof ZipValidationError
    ) {
      return res.status(err.status || 400).json({ error: err.message });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Payload is too large.' });
    }
    const { status, message } = mapHttpError(err);
    if (status >= 500) {
      console.error('[API Error]', message);
    }
    return res.status(status).json({ error: message });
  });

  return {
    app,
    db,
    storage,
    backup,
    async close() {
      await db.close();
    },
  };
}

async function startServer() {
  const port = Number(process.env.PORT || 3001);
  let runtime;
  try {
    runtime = await createServerApp();
  } catch (err) {
    console.error('[FATAL] Failed to initialize server dependencies:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  const server = runtime.app.listen(port, '0.0.0.0', () => {
    console.log(
      `Slam Book server listening on http://0.0.0.0:${port} (db=${runtime.db.dialect}, storage=${runtime.storage.provider})`
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down cleanly...`);
    server.close(async () => {
      try {
        await runtime.close();
      } finally {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

const isEntryModule =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntryModule) {
  void startServer();
}
