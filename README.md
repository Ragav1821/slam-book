# Digital Slam Book

A mobile-first, installable (PWA) Digital Slam Book with a green leather hardcover, cream lined pages, synthesized Web Audio API sound effects, drag/swipe page-turn curl physics, shared SQLite storage, and Owner Mode.

## Features
- **Name-only Visitor Login**: Visitors type only their name, get a warm personalized greeting (`"Hii <name>! 👋 Welcome to <Owner>'s slam book"`), and can optionally share a nickname or tap **Skip**.
- **Opening Animation**:
  - Uses your supplied alpha-channel video (`book-open.webm` for Chrome VP9 alpha / `book-open.mov` for Safari HEVC alpha) if placed in `public/assets/` or uploaded via Owner Mode.
  - Otherwise plays a built-in 3D CSS/Canvas green leather hardcover book opening animation with gold foil title, page thickness, shadows, and paper texture.
- **Synthesized Sound (Web Audio API)**:
  - Unlocks on the first tap (login button), with a persistent Mute/Unmute toggle in the top-right corner.
  - Soft leather thump on cover open, filtered-noise paper swish on every page flip, light pen scratch while typing, and brass lock snap on submit.
- **Book Page Structure**:
  - **Page 1**: Cover (`"<Owner>'s Slam Book"`) with the owner's Polaroid photos.
  - **Page 2**: Instructions & locking rule.
  - **Page 3 onward**: One section per earlier visitor in chronological join order. Locked entries show only the writer's name + padlock icon with content hidden; returning unlocked visitors reopen their own draft instead of creating a duplicate.
  - **Current visitor's page(s)** appear last with `"Share your best photo with me"`, handwritten text area, optional slam book prompts, `"Add another page"`, and `"Submit & lock"`.
- **Owner Mode**:
  - Enter via the **Owner PIN** button on the login screen or by visiting `/?owner=1` (default PIN: `2026`, override with `OWNER_PIN` env var).
  - Read all visitors' pages, photos, and nicknames, delete spam entries, customize owner name & Page 1 photos, change PIN, or upload an opening alpha video.

## Running Locally
```bash
npm install
npm run dev
```
- Frontend dev server: `http://localhost:5173`
- Backend API & SQLite (`data/slambook.db`): `http://localhost:3001`

## Production Build
```bash
npm run build
npm start
```
Serves both the built PWA and shared API on `http://localhost:3001` (or `PORT`).
