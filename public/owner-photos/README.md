# Owner Photo Gallery (`public/owner-photos/`)

Place your original photos in `./images/` (or pass a custom folder path), then run:

```bash
npm run prepare:photos
# or with a custom folder:
npm run prepare:photos -- "C:\path\to\your\photos"
```

This resizes each photo (max `1000px` on longest side, EXIF auto-rotated), converts to WebP (`80%` quality), skips duplicates/unreadable files, writes `01.webp`, `02.webp`, ... into `public/owner-photos/`, and generates `public/owner-photos/manifest.json`:

```json
{
  "photos": [
    { "src": "/owner-photos/01.webp", "width": 750, "height": 1000, "caption": "" }
  ]
}
```

You can edit `"caption"` values in `manifest.json` anytime without touching code.
