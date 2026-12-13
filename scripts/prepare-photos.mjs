import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const args = process.argv.slice(2);
const TODAY_FLAG = args.includes('--today');
const DATE_ARG = args.find((a) => a.startsWith('--date='))?.slice(7) || '';
const POSITIONAL_DIR = args.find((a) => !a.startsWith('--'));

const SOURCE_DIR = path.resolve(
  POSITIONAL_DIR || process.env.IMAGE_FOLDER_PATH || 'images'
);
const OUT_DIR = path.resolve('public', 'owner-photos');
const MANIFEST_PATH = path.join(OUT_DIR, 'manifest.json');

function toLocalDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const TARGET_DATE_KEY = DATE_ARG || (TODAY_FLAG ? toLocalDateKey(new Date()) : '');

const IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.heic',
  '.heif',
  '.avif',
  '.gif',
  '.tiff',
  '.tif',
  '.bmp',
]);

async function main() {
  let entries;
  try {
    entries = await fs.readdir(SOURCE_DIR, { withFileTypes: true });
  } catch (err) {
    console.error(`Cannot read source folder "${SOURCE_DIR}":`, err instanceof Error ? err.message : err);
    process.exit(1);
  }

  const entriesWithStats = await Promise.all(
    entries
      .filter((e) => e.isFile())
      .map(async (e) => {
        const st = await fs.stat(path.join(SOURCE_DIR, e.name));
        return {
          name: e.name,
          mtimeMs: st.mtimeMs,
          dateKey: toLocalDateKey(st.mtime),
        };
      })
  );

  await fs.mkdir(OUT_DIR, { recursive: true });

  const seenHashes = new Set();
  const photos = [];
  let files = [];

  if (TARGET_DATE_KEY) {
    // Load existing manifest so existing 01..50 photos & captions stay untouched
    try {
      const existingManifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
      if (Array.isArray(existingManifest?.photos)) {
        photos.push(...existingManifest.photos);
      }
    } catch {
      // ignore if manifest does not exist yet
    }

    // Hash older files in SOURCE_DIR so duplicates already present are skipped safely
    for (const item of entriesWithStats) {
      if (item.dateKey !== TARGET_DATE_KEY) {
        try {
          const oldBuf = await fs.readFile(path.join(SOURCE_DIR, item.name));
          seenHashes.add(crypto.createHash('sha256').update(oldBuf).digest('hex'));
        } catch {
          // ignore unreadable older files
        }
      }
    }

    files = entriesWithStats
      .filter((item) => item.dateKey === TARGET_DATE_KEY)
      .sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
      .map((item) => item.name);
  } else {
    // Full rebuild: remove previously generated numbered .webp files in public/owner-photos
    const existingOut = await fs.readdir(OUT_DIR, { withFileTypes: true });
    await Promise.all(
      existingOut
        .filter((e) => e.isFile() && /^\d+\.webp$/i.test(e.name))
        .map((e) => fs.unlink(path.join(OUT_DIR, e.name)))
    );

    files = entriesWithStats
      .map((item) => item.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  }

  let nextNumber = 0;
  for (const existing of photos) {
    const m = /\/(\d+)\.webp$/i.exec(String(existing?.src || ''));
    if (m) nextNumber = Math.max(nextNumber, Number(m[1]));
  }
  nextNumber = Math.max(nextNumber, photos.length);

  const skipped = [];
  const unsupportedHeic = [];
  let addedCount = 0;

  for (const name of files) {
    const ext = path.extname(name).toLowerCase();
    const srcPath = path.join(SOURCE_DIR, name);

    if (!IMAGE_EXTS.has(ext)) {
      skipped.push({ name, reason: `non-image (${ext || 'no extension'})` });
      continue;
    }

    let buf;
    try {
      buf = await fs.readFile(srcPath);
    } catch (err) {
      skipped.push({
        name,
        reason: `unreadable (${err instanceof Error ? err.message : 'read error'})`,
      });
      continue;
    }

    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    if (seenHashes.has(hash)) {
      skipped.push({ name, reason: 'duplicate (matching file hash)' });
      continue;
    }

    const nextIndex = nextNumber + 1;
    const outFileName = `${String(nextIndex).padStart(2, '0')}.webp`;
    const outPath = path.join(OUT_DIR, outFileName);

    try {
      const info = await sharp(buf, { failOn: 'error' })
        .rotate()
        .resize({
          width: 1000,
          height: 1000,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: 80 })
        .toFile(outPath);

      nextNumber = nextIndex;
      addedCount++;
      seenHashes.add(hash);
      photos.push({
        src: `/owner-photos/${outFileName}`,
        width: info.width,
        height: info.height,
        caption: '',
      });
    } catch (err) {
      await fs.unlink(outPath).catch(() => undefined);
      const msg = err instanceof Error ? err.message : String(err);
      if (ext === '.heic' || ext === '.heif') {
        unsupportedHeic.push(name);
        skipped.push({ name, reason: `unsupported HEIC (${msg})` });
      } else {
        skipped.push({ name, reason: `unreadable image (${msg})` });
      }
    }
  }

  await fs.writeFile(MANIFEST_PATH, `${JSON.stringify({ photos }, null, 2)}\n`, 'utf8');

  console.log('\n=== Owner Photo Preparation Summary ===');
  console.log(`Source folder : ${SOURCE_DIR}`);
  console.log(`Output folder : ${OUT_DIR}`);
  if (TARGET_DATE_KEY) console.log(`Date filter   : ${TARGET_DATE_KEY}`);
  console.log(`Files matched : ${files.length}`);
  console.log(`Photos added  : ${addedCount}`);
  console.log(`Total photos  : ${photos.length} (${Math.ceil(photos.length / 4)} gallery pages at 4/page)`);
  console.log(`Skipped       : ${skipped.length}`);

  if (skipped.length > 0) {
    console.log('\nSkipped files:');
    for (const s of skipped) {
      console.log(`  - ${s.name}: ${s.reason}`);
    }
  }

  if (unsupportedHeic.length > 0) {
    console.log('\nHEIC files that could not be decoded by sharp (convert to JPG/PNG/WebP first):');
    for (const h of unsupportedHeic) {
      console.log(`  - ${h}`);
    }
  }

  console.log(`\nManifest saved: ${MANIFEST_PATH}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
