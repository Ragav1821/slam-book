import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const SOURCE_DIR = path.resolve(
  process.argv[2] || process.env.IMAGE_FOLDER_PATH || 'images'
);
const OUT_DIR = path.resolve('public', 'owner-photos');
const MANIFEST_PATH = path.join(OUT_DIR, 'manifest.json');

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

  const files = entries
    .filter((e) => e.isFile())
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  await fs.mkdir(OUT_DIR, { recursive: true });

  // Remove previously generated numbered .webp files in public/owner-photos
  const existingOut = await fs.readdir(OUT_DIR, { withFileTypes: true });
  await Promise.all(
    existingOut
      .filter((e) => e.isFile() && /^\d+\.webp$/i.test(e.name))
      .map((e) => fs.unlink(path.join(OUT_DIR, e.name)))
  );

  const seenHashes = new Set();
  const photos = [];
  const skipped = [];
  const unsupportedHeic = [];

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

    const nextIndex = photos.length + 1;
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
  console.log(`Files found   : ${files.length}`);
  console.log(`Photos written: ${photos.length} (${Math.ceil(photos.length / 4)} gallery pages at 4/page)`);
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
