import fs from 'node:fs/promises';
import path from 'node:path';

const GALLERY_DIR = path.resolve('public', 'owner-photos');
const MANIFEST_PATH = path.join(GALLERY_DIR, 'manifest.json');
const IMAGE_EXTS = new Set(['.webp', '.jpg', '.jpeg', '.png', '.avif']);

await fs.mkdir(GALLERY_DIR, { recursive: true });
const entries = await fs.readdir(GALLERY_DIR, { withFileTypes: true });

const files = entries
  .filter((e) => e.isFile() && IMAGE_EXTS.has(path.extname(e.name).toLowerCase()))
  .map((e) => e.name)
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(files, null, 2)}\n`, 'utf8');
console.log(`Updated ${MANIFEST_PATH} with ${files.length} photo(s).`);
