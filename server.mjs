import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express from 'express';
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

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3001);
const DB_PATH = path.resolve(process.env.DB_PATH || './data/slam.db');
const DATA_DIR = path.dirname(DB_PATH);
const PUBLIC_DIR = path.resolve('public');
const ASSETS_DIR = path.join(PUBLIC_DIR, 'assets');
const UPLOADED_ASSETS_DIR = path.join(DATA_DIR, 'assets');
const DIST_DIR = path.resolve('dist');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADED_ASSETS_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    owner_name TEXT NOT NULL,
    pin_salt TEXT NOT NULL,
    pin_hash TEXT NOT NULL,
    hmac_secret TEXT NOT NULL,
    owner_photos_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS visitors (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_normalized TEXT NOT NULL UNIQUE,
    nickname TEXT,
    pages_json TEXT NOT NULL,
    photo TEXT,
    created_at TEXT NOT NULL,
    locked INTEGER NOT NULL DEFAULT 0
  );
`);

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

function safeParseJson(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function ensureSettings() {
  const existing = db.prepare('SELECT * FROM settings WHERE id = 1').get();
  if (existing) {
    // Migrate legacy default owner name & placeholder SVGs once if untouched
    let changed = false;
    let ownerName = existing.owner_name;
    if (ownerName === 'Aanya') {
      ownerName = (process.env.OWNER_NAME || BOOK_CONFIG.ownerName).trim() || BOOK_CONFIG.ownerName;
      changed = true;
    }
    const existingPhotos = safeParseJson(existing.owner_photos_json, []);
    const filteredPhotos = Array.isArray(existingPhotos)
      ? existingPhotos.filter((p) => p && typeof p.id === 'string' && !p.id.startsWith('default-'))
      : [];
    if (Array.isArray(existingPhotos) && filteredPhotos.length !== existingPhotos.length) {
      changed = true;
    }
    if (changed) {
      db.prepare('UPDATE settings SET owner_name = ?, owner_photos_json = ?, updated_at = ? WHERE id = 1').run(
        ownerName,
        JSON.stringify(filteredPhotos),
        new Date().toISOString()
      );
      return db.prepare('SELECT * FROM settings WHERE id = 1').get();
    }
    return existing;
  }

  const ownerName = (process.env.OWNER_NAME || BOOK_CONFIG.ownerName).trim() || BOOK_CONFIG.ownerName;
  const hmacSecret = crypto.randomBytes(32).toString('hex');
  const ownerPhotos = JSON.stringify([]);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO settings (id, owner_name, pin_salt, pin_hash, hmac_secret, owner_photos_json, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?)`
  ).run(ownerName, '', '', hmacSecret, ownerPhotos, now);

  return db.prepare('SELECT * FROM settings WHERE id = 1').get();
}

const initialSettings = ensureSettings();
if (!String(process.env.OWNER_PIN || '').trim() && !initialSettings.pin_hash) {
  console.warn('[WARN] OWNER_PIN is not set; Owner Mode login is disabled until OWNER_PIN is configured.');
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
  if (!token || typeof token !== 'string') return null;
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
      nameNormalized: visitor.name_normalized,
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

function isOwnerRequest(req) {
  const settings = ensureSettings();
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return false;
  const data = verifyToken(auth.slice(7).trim(), settings.hmac_secret);
  return Boolean(data && data.role === 'owner');
}

function getVisitorSession(req) {
  const settings = ensureSettings();
  const headerToken = typeof req.headers['x-visitor-token'] === 'string'
    ? req.headers['x-visitor-token'].trim()
    : '';
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies.slam_visitor || '';
  const token = headerToken || cookieToken;
  const data = verifyToken(token, settings.hmac_secret);
  if (data && data.role === 'visitor' && typeof data.id === 'string') {
    return { id: data.id, nameNormalized: String(data.nameNormalized || '') };
  }
  return null;
}

function setVisitorCookie(req, res, token) {
  const secureFlag = IS_PRODUCTION || req.secure ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `slam_visitor=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}${secureFlag}`
  );
}

function clearVisitorCookie(req, res) {
  const secureFlag = IS_PRODUCTION || req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `slam_visitor=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`);
}

function detectCustomVideos() {
  const checkFile = (filename) => {
    const uploadedPath = path.join(UPLOADED_ASSETS_DIR, filename);
    if (fs.existsSync(uploadedPath)) return `/api/assets/${filename}`;
    const publicPath = path.join(ASSETS_DIR, filename);
    if (fs.existsSync(publicPath)) return `/assets/${filename}`;
    return null;
  };
  const webmUrl = checkFile('book-open.webm');
  const movUrl = checkFile('book-open.mov');
  const mp4Url = checkFile('book-open.mp4');
  return {
    available: Boolean(webmUrl || movUrl || mp4Url),
    webmUrl,
    movUrl,
    mp4Url,
  };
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

function formatEntryForViewer(row, { isOwner, visitorSession }) {
  const pages = safeParseJson(row.pages_json, []);
  const locked = Boolean(row.locked);
  const isSelf = Boolean(visitorSession && visitorSession.id === row.id);

  // Author always sees their own content (even after locking); owner sees everything.
  if (isOwner || isSelf) {
    return {
      id: row.id,
      name: row.name,
      nickname: row.nickname || '',
      pages: pages.length ? pages : sanitizePages([]),
      photo: row.photo || null,
      createdAt: row.created_at,
      locked,
      pageCount: Math.max(1, pages.length),
      canRead: true,
    };
  }

  // Never send another user's text, answers, emoji, photo, or nickname to non-owners.
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    pageCount: Math.max(1, pages.length),
    locked: true,
    canRead: false,
  };
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));
app.use('/api/assets', express.static(UPLOADED_ASSETS_DIR));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/book', (req, res) => {
  const settings = ensureSettings();
  const isOwner = isOwnerRequest(req);
  const visitorSession = getVisitorSession(req);
  const rows = db.prepare('SELECT * FROM visitors ORDER BY created_at ASC').all();

  const entries = rows.map((row) =>
    formatEntryForViewer(row, { isOwner, visitorSession })
  );

  const activeVisitor = visitorSession
    ? rows.find((r) => r.id === visitorSession.id)
    : null;

  res.json({
    ownerName: settings.owner_name,
    ownerPhotos: safeParseJson(settings.owner_photos_json, []),
    customVideo: detectCustomVideos(),
    isOwner,
    activeVisitorId: activeVisitor ? activeVisitor.id : null,
    entries,
  });
});

app.post('/api/visitors/enter', (req, res) => {
  const settings = ensureSettings();
  const displayName = cleanDisplayName(req.body?.name);
  if (!displayName) {
    return res.status(400).json({ error: 'Please type your name to open the slam book.' });
  }
  const normalized = normalizeName(displayName);
  const nickname = typeof req.body?.nickname === 'string' ? req.body.nickname.trim().slice(0, 80) : '';

  const existing = db
    .prepare('SELECT * FROM visitors WHERE name_normalized = ?')
    .get(normalized);

  if (existing) {
    if (!existing.locked && nickname) {
      const pages = safeParseJson(existing.pages_json, sanitizePages([]));
      if (pages[0] && !pages[0].callMe) {
        pages[0].callMe = nickname;
      }
      db.prepare('UPDATE visitors SET nickname = ?, pages_json = ? WHERE id = ?').run(
        nickname,
        JSON.stringify(pages),
        existing.id
      );
    }
    const refreshed = db.prepare('SELECT * FROM visitors WHERE id = ?').get(existing.id);
    const visitorToken = signVisitorToken(refreshed, settings.hmac_secret);
    setVisitorCookie(req, res, visitorToken);
    const isOwner = isOwnerRequest(req);
    return res.json({
      returning: true,
      alreadyLocked: Boolean(refreshed.locked),
      visitorToken,
      entry: formatEntryForViewer(refreshed, {
        isOwner,
        visitorSession: { id: refreshed.id, nameNormalized: refreshed.name_normalized },
      }),
    });
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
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

  db.prepare(
    `INSERT INTO visitors (id, name, name_normalized, nickname, pages_json, photo, created_at, locked)
     VALUES (?, ?, ?, ?, ?, NULL, ?, 0)`
  ).run(id, displayName, normalized, nickname || null, JSON.stringify(initialPages), now);

  const created = db.prepare('SELECT * FROM visitors WHERE id = ?').get(id);
  const visitorToken = signVisitorToken(created, settings.hmac_secret);
  setVisitorCookie(req, res, visitorToken);
  return res.status(201).json({
    returning: false,
    alreadyLocked: false,
    visitorToken,
    entry: formatEntryForViewer(created, {
      isOwner: false,
      visitorSession: { id: created.id, nameNormalized: created.name_normalized },
    }),
  });
});

app.post('/api/visitors/logout', (req, res) => {
  clearVisitorCookie(req, res);
  return res.json({ ok: true });
});

app.put('/api/visitors/:id', (req, res) => {
  const { id } = req.params;
  const visitorSession = getVisitorSession(req);
  const isOwner = isOwnerRequest(req);
  const existing = db.prepare('SELECT * FROM visitors WHERE id = ?').get(id);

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
  const pages = req.body?.pages ? sanitizePages(req.body.pages) : safeParseJson(existing.pages_json, sanitizePages([]));
  let photo = existing.photo;
  if (req.body?.photo === null) {
    photo = null;
  } else if (typeof req.body?.photo === 'string' && req.body.photo.startsWith('data:image/')) {
    if (req.body.photo.length > 4_000_000) {
      return res.status(413).json({ error: 'Photo is too large. Please pick a smaller image.' });
    }
    photo = req.body.photo;
  }

  db.prepare(
    'UPDATE visitors SET nickname = ?, pages_json = ?, photo = ? WHERE id = ?'
  ).run(nickname || null, JSON.stringify(pages), photo, id);

  const updated = db.prepare('SELECT * FROM visitors WHERE id = ?').get(id);
  return res.json({
    entry: formatEntryForViewer(updated, {
      isOwner,
      visitorSession,
    }),
  });
});

app.post('/api/visitors/:id/lock', (req, res) => {
  const { id } = req.params;
  const visitorSession = getVisitorSession(req);
  const isOwner = isOwnerRequest(req);
  const existing = db.prepare('SELECT * FROM visitors WHERE id = ?').get(id);

  if (!existing) {
    return res.status(404).json({ error: 'Entry not found.' });
  }
  if (existing.locked) {
    return res.status(409).json({ error: 'Entry is already locked.' });
  }
  if (!isOwner && (!visitorSession || visitorSession.id !== existing.id)) {
    return res.status(403).json({ error: 'You can only lock your own slam book page.' });
  }

  const pages = req.body?.pages
    ? sanitizePages(req.body.pages)
    : safeParseJson(existing.pages_json, sanitizePages([]));
  const nickname =
    typeof req.body?.nickname === 'string'
      ? req.body.nickname.trim().slice(0, 80)
      : existing.nickname || '';

  let photo = existing.photo;
  if (req.body?.photo === null) {
    photo = null;
  } else if (typeof req.body?.photo === 'string' && req.body.photo.startsWith('data:image/')) {
    photo = req.body.photo;
  }

  const hasAnyContent =
    Boolean(photo) ||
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

  db.prepare(
    'UPDATE visitors SET nickname = ?, pages_json = ?, photo = ?, locked = 1 WHERE id = ?'
  ).run(nickname || null, JSON.stringify(pages), photo, id);

  const updated = db.prepare('SELECT * FROM visitors WHERE id = ?').get(id);
  return res.json({
    entry: formatEntryForViewer(updated, {
      isOwner,
      visitorSession,
    }),
  });
});

app.post('/api/owner/login', (req, res) => {
  const settings = ensureSettings();
  const pin = String(req.body?.pin || '').trim();
  if (!pin) {
    return res.status(400).json({ error: 'Enter the owner PIN.' });
  }
  const envPin = String(process.env.OWNER_PIN || '').trim();
  const hasCustomDbPin = Boolean(settings.pin_salt && settings.pin_hash);
  if (!hasCustomDbPin && !envPin) {
    return res.status(503).json({
      error: 'Owner PIN is not configured. Set the OWNER_PIN environment variable on the server.',
    });
  }
  const valid = hasCustomDbPin
    ? verifyPin(pin, settings.pin_salt, settings.pin_hash)
    : verifyEnvPin(pin, envPin);
  if (!valid) {
    return res.status(401).json({ error: 'Incorrect owner PIN.' });
  }
  const token = signOwnerToken(settings.hmac_secret);
  return res.json({ token, ownerName: settings.owner_name });
});

app.get('/api/owner/verify', (req, res) => {
  const isOwner = isOwnerRequest(req);
  if (!isOwner) return res.status(401).json({ valid: false });
  return res.json({ valid: true });
});

app.delete('/api/owner/visitors/:id', (req, res) => {
  if (!isOwnerRequest(req)) {
    return res.status(401).json({ error: 'Owner authentication required.' });
  }
  const { id } = req.params;
  const info = db.prepare('DELETE FROM visitors WHERE id = ?').run(id);
  if (info.changes === 0) {
    return res.status(404).json({ error: 'Entry not found.' });
  }
  return res.json({ deleted: true, id });
});

app.put('/api/owner/settings', (req, res) => {
  if (!isOwnerRequest(req)) {
    return res.status(401).json({ error: 'Owner authentication required.' });
  }
  const settings = ensureSettings();
  const ownerName =
    typeof req.body?.ownerName === 'string' && req.body.ownerName.trim()
      ? req.body.ownerName.trim().slice(0, 40)
      : settings.owner_name;

  let ownerPhotos = safeParseJson(settings.owner_photos_json, []);
  if (Array.isArray(req.body?.ownerPhotos)) {
    ownerPhotos = req.body.ownerPhotos
      .slice(0, 6)
      .filter((p) => p && typeof p.url === 'string' && p.url.startsWith('data:image/'))
      .map((p, i) => ({
        id: typeof p.id === 'string' ? p.id : `owner-photo-${i + 1}`,
        url: p.url,
        caption: typeof p.caption === 'string' ? p.caption.slice(0, 60) : '',
      }));
  }

  let pinSalt = settings.pin_salt;
  let pinHash = settings.pin_hash;
  if (typeof req.body?.newPin === 'string' && req.body.newPin.trim().length >= 4) {
    pinSalt = crypto.randomBytes(16).toString('hex');
    pinHash = hashPin(req.body.newPin.trim(), pinSalt);
  }

  db.prepare(
    `UPDATE settings
     SET owner_name = ?, pin_salt = ?, pin_hash = ?, owner_photos_json = ?, updated_at = ?
     WHERE id = 1`
  ).run(ownerName, pinSalt, pinHash, JSON.stringify(ownerPhotos), new Date().toISOString());

  return res.json({
    ownerName,
    ownerPhotos,
    pinUpdated: Boolean(req.body?.newPin && req.body.newPin.trim().length >= 4),
  });
});

app.post(
  '/api/owner/video/:ext',
  express.raw({ type: '*/*', limit: '50mb' }),
  (req, res) => {
    if (!isOwnerRequest(req)) {
      return res.status(401).json({ error: 'Owner authentication required.' });
    }
    const ext = req.params.ext;
    if (!['webm', 'mov', 'mp4'].includes(ext)) {
      return res.status(400).json({ error: 'Video must be .webm, .mov, or .mp4' });
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: 'Empty video file.' });
    }
    fs.writeFileSync(path.join(UPLOADED_ASSETS_DIR, `book-open.${ext}`), req.body);
    return res.json({ uploaded: true, customVideo: detectCustomVideos() });
  }
);

app.delete('/api/owner/video', (req, res) => {
  if (!isOwnerRequest(req)) {
    return res.status(401).json({ error: 'Owner authentication required.' });
  }
  for (const ext of ['webm', 'mov', 'mp4']) {
    const file = path.join(UPLOADED_ASSETS_DIR, `book-open.${ext}`);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }
  return res.json({ cleared: true, customVideo: detectCustomVideos() });
});

if (fs.existsSync(PUBLIC_DIR)) {
  app.use(express.static(PUBLIC_DIR));
}

app.all('/api/{*splat}', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

if ((IS_PRODUCTION || fs.existsSync(DIST_DIR)) && fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Slam Book server listening on http://0.0.0.0:${PORT}`);
});
