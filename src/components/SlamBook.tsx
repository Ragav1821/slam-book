import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  ImagePlus,
  Lock,
  Maximize2,
  Plus,
  Shield,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { compressImageFile, lockVisitorEntry, saveVisitorDraft } from '../api/client';
import { soundEngine } from '../audio/soundEngine';
import { loadCardPersonalization, mergeCardPersonalization } from '../constants/cardKeepsake';
import { formatOwnerReadableName, SLAM_BOOK_CONFIG } from '../config';
import { ThankYouCardModal } from './ThankYouCardModal';
import type { OwnerPhoto, SlamPage, VisitorEntry } from '../types';

interface SlamBookProps {
  ownerName: string;
  ownerPhotos: OwnerPhoto[];
  galleryPhotos: OwnerPhoto[];
  entries: VisitorEntry[];
  isOwner: boolean;
  visitorName: string;
  activeVisitorId: string | null;
  onEntriesUpdated: () => Promise<void>;
  onDeleteEntry: (id: string) => Promise<void>;
}

type GalleryItem =
  | { isPlaceholder: false; photo: OwnerPhoto; globalIndex: number }
  | { isPlaceholder: true; placeholderIndex: number };

type BookSheet =
  | { kind: 'cover'; key: string }
  | { kind: 'instructions'; key: string }
  | {
      kind: 'gallery';
      key: string;
      galleryIndex: number;
      totalGalleryPages: number;
      items: GalleryItem[];
    }
  | { kind: 'locked'; key: string; entry: VisitorEntry; orderNumber: number }
  | {
      kind: 'visitor-read';
      key: string;
      entry: VisitorEntry;
      page: SlamPage;
      subPageIndex: number;
      totalSubPages: number;
      orderNumber: number;
      isSelfAuthor: boolean;
    }
  | {
      kind: 'visitor-write';
      key: string;
      entry: VisitorEntry;
      subPageIndex: number;
      totalSubPages: number;
      orderNumber: number;
    };

type LightboxState =
  | { kind: 'single'; url: string; caption?: string }
  | { kind: 'gallery'; index: number }
  | null;

const STICKERS = ['', '✨', '💛', '🌿', '📸', '🌸', '🦋', '☕', '🎶'];

const GALLERY_TILTS = [-2.6, 2.3, -1.7, 2.8, -2.1, 1.9, -2.9, 2.5];

const shownFeedbackKeysMemory = new Set<string>();

function getFeedbackStorageKey(visitorKey: string): string {
  return `slambook_card_feedback_shown_v1:${visitorKey.trim().toLowerCase()}`;
}

function hasShownFeedbackForVisitor(visitorKey: string): boolean {
  if (!visitorKey) return false;
  const key = getFeedbackStorageKey(visitorKey);
  if (shownFeedbackKeysMemory.has(key)) return true;
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function markFeedbackShownForVisitor(visitorKey: string): void {
  if (!visitorKey) return;
  const key = getFeedbackStorageKey(visitorKey);
  shownFeedbackKeysMemory.add(key);
  try {
    localStorage.setItem(key, '1');
  } catch {
    // ignore storage quota/privacy-mode errors
  }
}

const FAKE_FILLER_TEMPLATES = [
  {
    sticker: '✨',
    body: 'Still laugh every time I think about those late afternoon hangouts after lectures and how we turned every boring day into an inside joke.',
    memory: 'Waiting out the rain together near the gate with warm snacks',
    callMe: 'Captain',
    wish: 'Hope every adventure ahead brings you huge smiles and zero stress!',
  },
  {
    sticker: '🌿',
    body: 'Thank you for always listening without judging and for bringing calm energy whenever things got chaotic around us.',
    memory: 'That spontaneous evening walk and endless playlist debate',
    callMe: 'Buddy',
    wish: 'Wishing you success, good health, and memories worth framing!',
  },
  {
    sticker: '💛',
    body: 'Some friendships just click from day one — grateful for all the notes, laughs, and random pep talks we shared.',
    memory: 'Laughing uncontrollably during group project prep at midnight',
    callMe: 'Legend',
    wish: 'Keep shining and stay just as genuine as you are today!',
  },
];

function generateFakeLockedFiller(id: string, name: string) {
  let hash = 0;
  const seed = `${id}:${name}`;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return FAKE_FILLER_TEMPLATES[hash % FAKE_FILLER_TEMPLATES.length];
}

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

export const SlamBook: React.FC<SlamBookProps> = ({
  ownerName,
  ownerPhotos,
  galleryPhotos,
  entries,
  isOwner,
  visitorName,
  activeVisitorId,
  onEntriesUpdated,
  onDeleteEntry,
}) => {
  const readableOwner = formatOwnerReadableName(ownerName);

  const activeEntry = useMemo(
    () => entries.find((e) => e.id === activeVisitorId) || null,
    [entries, activeVisitorId]
  );

  const [draftPages, setDraftPages] = useState<SlamPage[]>(() =>
    activeEntry?.canRead && !activeEntry.locked && activeEntry.pages?.length
      ? activeEntry.pages
      : []
  );
  const [draftPhoto, setDraftPhoto] = useState<string | null>(
    () => (activeEntry?.canRead && !activeEntry.locked ? activeEntry.photo ?? null : null)
  );
  const [draftNickname, setDraftNickname] = useState<string>(
    () => (activeEntry?.canRead && !activeEntry.locked ? activeEntry.nickname || '' : '')
  );
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string>('');
  const [showLockConfirm, setShowLockConfirm] = useState(false);
  const [locking, setLocking] = useState(false);
  const [lightbox, setLightbox] = useState<LightboxState>(null);
  const [deleteTarget, setDeleteTarget] = useState<VisitorEntry | null>(null);
  const [coverPhotoFailed, setCoverPhotoFailed] = useState(false);
  const [thankYouCardState, setThankYouCardState] = useState<{
    open: boolean;
    celebrate: boolean;
    visitorName: string;
    visitorKey: string;
    entryId: string;
    sequentialNumber: number;
    readOnly: boolean;
    snapshotEntry?: VisitorEntry | null;
    allowFeedback: boolean;
  }>({
    open: false,
    celebrate: false,
    visitorName: '',
    visitorKey: '',
    entryId: '',
    sequentialNumber: 1,
    readOnly: false,
    snapshotEntry: null,
    allowFeedback: false,
  });

  const hydratedEntryIdRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const saveInFlightRef = useRef(false);
  const queuedSaveRef = useRef(false);
  const latestDraftRef = useRef<{ pages: SlamPage[]; photo: string | null; nickname: string }>({
    pages: draftPages,
    photo: draftPhoto,
    nickname: draftNickname,
  });
  const pendingTurnTargetRef = useRef<{ entryId: string; subPageIndex: number } | null>(null);
  const lightboxSwipeStartXRef = useRef<number | null>(null);

  useEffect(() => {
    setCoverPhotoFailed(false);
  }, [ownerPhotos]);

  useEffect(() => {
    if (activeEntry && activeEntry.canRead && !activeEntry.locked) {
      if (hydratedEntryIdRef.current !== activeEntry.id) {
        hydratedEntryIdRef.current = activeEntry.id;
        const incomingPages = activeEntry.pages?.length
          ? activeEntry.pages
          : [{ id: 'page-1', content: '', memory: '', callMe: activeEntry.nickname || '', wish: '', sticker: '' }];
        const incomingPhoto = activeEntry.photo || null;
        const incomingNick = activeEntry.nickname || '';
        latestDraftRef.current = {
          pages: incomingPages,
          photo: incomingPhoto,
          nickname: incomingNick,
        };
        setDraftPages(incomingPages);
        setDraftPhoto(incomingPhoto);
        setDraftNickname(incomingNick);
      }
    } else {
      hydratedEntryIdRef.current = null;
    }
  }, [activeEntry]);

  const galleryPages = useMemo<GalleryItem[][]>(() => {
    if (galleryPhotos.length === 0) {
      return [
        [0, 1, 2, 3].map((idx) => ({
          isPlaceholder: true,
          placeholderIndex: idx,
        })),
      ];
    }

    const chunks: GalleryItem[][] = [];
    for (let i = 0; i < galleryPhotos.length; i += 4) {
      chunks.push(
        galleryPhotos.slice(i, i + 4).map((photo, offset) => ({
          isPlaceholder: false,
          photo,
          globalIndex: i + offset,
        }))
      );
    }
    return chunks;
  }, [galleryPhotos]);

  const sheets = useMemo<BookSheet[]>(() => {
    const list: BookSheet[] = [
      { kind: 'cover', key: 'cover' },
      { kind: 'instructions', key: 'instructions' },
    ];

    galleryPages.forEach((items, gIdx) => {
      list.push({
        kind: 'gallery',
        key: `gallery-${gIdx}`,
        galleryIndex: gIdx,
        totalGalleryPages: galleryPages.length,
        items,
      });
    });

    entries.forEach((entry, idx) => {
      const orderNumber = idx + 1;
      const isSelfAuthor = entry.id === activeVisitorId;
      const isActiveEditable = !isOwner && isSelfAuthor && entry.canRead && !entry.locked;

      if (isActiveEditable) {
        const pagesToRender =
          draftPages.length > 0
            ? draftPages
            : entry.pages && entry.pages.length > 0
              ? entry.pages
              : [{ id: 'page-1', content: '', memory: '', callMe: entry.nickname || '', wish: '', sticker: '' }];
        pagesToRender.forEach((_, subIdx) => {
          list.push({
            kind: 'visitor-write',
            key: `${entry.id}-write-${subIdx}`,
            entry,
            subPageIndex: subIdx,
            totalSubPages: pagesToRender.length,
            orderNumber,
          });
        });
      } else if ((isOwner || isSelfAuthor) && entry.canRead) {
        const pagesToRender =
          entry.pages && entry.pages.length > 0
            ? entry.pages
            : [{ id: 'empty', content: '', memory: '', callMe: '', wish: '', sticker: '' }];
        pagesToRender.forEach((p, subIdx) => {
          list.push({
            kind: 'visitor-read',
            key: `${entry.id}-read-${subIdx}`,
            entry,
            page: p,
            subPageIndex: subIdx,
            totalSubPages: pagesToRender.length,
            orderNumber,
            isSelfAuthor,
          });
        });
      } else {
        list.push({
          kind: 'locked',
          key: `${entry.id}-locked`,
          entry,
          orderNumber,
        });
      }
    });

    return list;
  }, [entries, galleryPages, isOwner, activeVisitorId, draftPages]);

  const sheetsRef = useRef<BookSheet[]>(sheets);
  sheetsRef.current = sheets;

  const myFirstSheetIndex = useMemo(() => {
    if (!activeVisitorId) return -1;
    return sheets.findIndex(
      (s) =>
        (s.kind === 'visitor-write' || s.kind === 'locked' || s.kind === 'visitor-read') &&
        s.entry.id === activeVisitorId
    );
  }, [sheets, activeVisitorId]);

  // Always open on Page 1 (Cover) after login/opening sequence
  const [currentIndex, setCurrentIndex] = useState(0);
  const currentIndexRef = useRef(0);

  useEffect(() => {
    if (currentIndex >= sheets.length && sheets.length > 0) {
      const clamped = sheets.length - 1;
      setCurrentIndex(clamped);
      currentIndexRef.current = clamped;
    }
  }, [currentIndex, sheets.length]);

  const bookStageRef = useRef<HTMLDivElement | null>(null);
  const turningOverlayRef = useRef<HTMLDivElement | null>(null);
  const underShadowRef = useRef<HTMLDivElement | null>(null);
  const proximityCardRef = useRef<HTMLElement | null>(null);

  const [turnAnim, setTurnAnim] = useState<{
    active: boolean;
    dir: 'next' | 'prev';
    fromIndex: number;
    toIndex: number;
    progress: number;
  } | null>(null);

  const animRafRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    tracking: boolean;
    lockedAxis: 'none' | 'horizontal' | 'vertical';
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    velocity: number;
    dir: 'next' | 'prev' | null;
    progress: number;
  }>({
    tracking: false,
    lockedAxis: 'none',
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTime: 0,
    velocity: 0,
    dir: null,
    progress: 0,
  });

  const applyCurlStyles = useCallback((progress: number, dir: 'next' | 'prev') => {
    const clamped = Math.max(0, Math.min(1, progress));
    const turningEl = turningOverlayRef.current;
    const shadowEl = underShadowRef.current;
    if (turningEl) {
      const angle = dir === 'next' ? -clamped * 168 : -(1 - clamped) * 168;
      const lift = Math.sin(clamped * Math.PI) * 14;
      turningEl.style.transform = `perspective(1500px) rotateY(${angle.toFixed(2)}deg) translateZ(${lift.toFixed(1)}px)`;
      const curlPos = dir === 'next' ? 100 - clamped * 85 : clamped * 85;
      turningEl.style.setProperty('--curl-pos', `${curlPos.toFixed(1)}%`);
      turningEl.style.setProperty('--curl-alpha', `${(Math.sin(clamped * Math.PI) * 0.45).toFixed(3)}`);
    }
    if (shadowEl) {
      const shadowIntensity = dir === 'next' ? (1 - clamped) * 0.42 : clamped * 0.42;
      shadowEl.style.opacity = shadowIntensity.toFixed(3);
    }
  }, []);

  const animateTurnTo = useCallback(
    (targetIndex: number, playAudio = true) => {
      const latestSheets = sheetsRef.current;
      const fromIndex = currentIndexRef.current;
      if (targetIndex < 0 || targetIndex >= latestSheets.length || targetIndex === fromIndex) return;
      if (animRafRef.current) cancelAnimationFrame(animRafRef.current);

      const dir: 'next' | 'prev' = targetIndex > fromIndex ? 'next' : 'prev';
      if (playAudio) soundEngine.playPageFlip(1);

      const startProgress =
        turnAnim?.active && turnAnim.dir === dir ? turnAnim.progress : 0;

      setTurnAnim({
        active: true,
        dir,
        fromIndex,
        toIndex: targetIndex,
        progress: startProgress,
      });

      const startTime = performance.now();
      const duration = Math.max(210, 380 * (1 - startProgress));

      const tick = (now: number) => {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        const p = startProgress + (1 - startProgress) * eased;
        applyCurlStyles(p, dir);

        if (t < 1) {
          animRafRef.current = requestAnimationFrame(tick);
        } else {
          currentIndexRef.current = targetIndex;
          setCurrentIndex(targetIndex);
          setTurnAnim(null);
          animRafRef.current = null;
        }
      };

      animRafRef.current = requestAnimationFrame(tick);
    },
    [turnAnim, applyCurlStyles]
  );

  // Keyboard navigation for gallery lightbox
  useEffect(() => {
    if (!lightbox || lightbox.kind !== 'gallery') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null);
      else if (e.key === 'ArrowRight' && lightbox.index < galleryPhotos.length - 1) {
        setLightbox({ kind: 'gallery', index: lightbox.index + 1 });
      } else if (e.key === 'ArrowLeft' && lightbox.index > 0) {
        setLightbox({ kind: 'gallery', index: lightbox.index - 1 });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, galleryPhotos.length]);

  // Trigger smooth page-turn effect automatically whenever a new page is added
  useEffect(() => {
    const pending = pendingTurnTargetRef.current;
    if (!pending) return;
    const targetIdx = sheets.findIndex(
      (s) =>
        s.kind === 'visitor-write' &&
        s.entry.id === pending.entryId &&
        s.subPageIndex === pending.subPageIndex
    );
    if (targetIdx >= 0) {
      pendingTurnTargetRef.current = null;
      animateTurnTo(targetIdx, true);
    }
  }, [sheets, animateTurnTo]);

  const snapBackTurn = useCallback(
    (dir: 'next' | 'prev', fromProgress: number, fromIndex: number, toIndex: number) => {
      if (animRafRef.current) cancelAnimationFrame(animRafRef.current);
      const startTime = performance.now();
      const duration = Math.max(160, 260 * fromProgress);

      const tick = (now: number) => {
        const t = Math.min(1, (now - startTime) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        const p = fromProgress * (1 - eased);
        applyCurlStyles(p, dir);
        if (t < 1) {
          animRafRef.current = requestAnimationFrame(tick);
        } else {
          setTurnAnim(null);
          currentIndexRef.current = fromIndex;
          setCurrentIndex(fromIndex);
          animRafRef.current = null;
        }
      };
      setTurnAnim({ active: true, dir, fromIndex, toIndex, progress: fromProgress });
      animRafRef.current = requestAnimationFrame(tick);
    },
    [applyCurlStyles]
  );

  useEffect(() => {
    if (turnAnim?.active) {
      applyCurlStyles(turnAnim.progress, turnAnim.dir);
    }
  }, [turnAnim, applyCurlStyles]);

  const isInteractiveTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    return Boolean(target.closest('input, textarea, button, label, select, a, [data-no-drag="true"]'));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (isInteractiveTarget(e.target)) return;
    if (animRafRef.current) return;

    dragStateRef.current = {
      tracking: true,
      lockedAxis: 'none',
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastTime: performance.now(),
      velocity: 0,
      dir: null,
      progress: 0,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragStateRef.current;
    if (!d.tracking) return;

    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;

    if (d.lockedAxis === 'none') {
      if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        d.lockedAxis = 'vertical';
        d.tracking = false;
        return;
      }
      d.lockedAxis = 'horizontal';
      const dir: 'next' | 'prev' = dx < 0 ? 'next' : 'prev';
      const idx = currentIndexRef.current;
      if ((dir === 'next' && idx >= sheets.length - 1) || (dir === 'prev' && idx <= 0)) {
        d.tracking = false;
        return;
      }
      d.dir = dir;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const targetIdx = dir === 'next' ? idx + 1 : idx - 1;
      setTurnAnim({
        active: true,
        dir,
        fromIndex: idx,
        toIndex: targetIdx,
        progress: 0,
      });
    }

    if (d.lockedAxis === 'horizontal' && d.dir) {
      const width = bookStageRef.current?.clientWidth || 360;
      const rawProgress = d.dir === 'next' ? -dx / (width * 0.72) : dx / (width * 0.72);
      const progress = Math.max(0.01, Math.min(0.98, rawProgress));
      const now = performance.now();
      const dt = Math.max(8, now - d.lastTime);
      d.velocity = (e.clientX - d.lastX) / dt;
      d.lastX = e.clientX;
      d.lastTime = now;
      d.progress = progress;
      applyCurlStyles(progress, d.dir);
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragStateRef.current;
    if (!d.tracking) return;
    d.tracking = false;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (d.lockedAxis !== 'horizontal' || !d.dir) return;

    const idx = currentIndexRef.current;
    const targetIdx = d.dir === 'next' ? idx + 1 : idx - 1;
    const flicked = d.dir === 'next' ? d.velocity < -0.35 : d.velocity > 0.35;

    if (d.progress > 0.28 || flicked) {
      setTurnAnim({
        active: true,
        dir: d.dir,
        fromIndex: idx,
        toIndex: targetIdx,
        progress: d.progress,
      });
      if (animRafRef.current) cancelAnimationFrame(animRafRef.current);
      soundEngine.playPageFlip(0.95);
      const startProgress = d.progress;
      const dir = d.dir;
      const startTime = performance.now();
      const duration = Math.max(170, 320 * (1 - startProgress));
      const tick = (now: number) => {
        const t = Math.min(1, (now - startTime) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        const p = startProgress + (1 - startProgress) * eased;
        applyCurlStyles(p, dir);
        if (t < 1) {
          animRafRef.current = requestAnimationFrame(tick);
        } else {
          currentIndexRef.current = targetIdx;
          setCurrentIndex(targetIdx);
          setTurnAnim(null);
          animRafRef.current = null;
        }
      };
      animRafRef.current = requestAnimationFrame(tick);
    } else {
      snapBackTurn(d.dir, d.progress, idx, targetIdx);
    }
  };

  const flushLatestDraftSave = useCallback(async () => {
    if (!activeEntry || activeEntry.locked) return;
    if (saveInFlightRef.current) {
      queuedSaveRef.current = true;
      return;
    }

    saveInFlightRef.current = true;
    queuedSaveRef.current = false;
    setSaveStatus('saving');
    setSaveError('');

    const snapshot = latestDraftRef.current;
    try {
      const saved = await saveVisitorDraft(activeEntry.id, {
        visitorName,
        nickname: snapshot.nickname,
        pages: snapshot.pages,
        photo: snapshot.photo,
      });

      if (
        snapshot.photo?.startsWith('data:image/') &&
        saved?.entry?.photo &&
        latestDraftRef.current.photo === snapshot.photo
      ) {
        latestDraftRef.current = { ...latestDraftRef.current, photo: saved.entry.photo };
        setDraftPhoto(saved.entry.photo);
      }

      saveInFlightRef.current = false;
      if (queuedSaveRef.current) {
        void flushLatestDraftSave();
      } else {
        setSaveStatus('saved');
      }
    } catch (err) {
      saveInFlightRef.current = false;
      if (queuedSaveRef.current) {
        void flushLatestDraftSave();
        return;
      }
      setSaveStatus('error');
      const rawMsg = err instanceof Error ? err.message : 'Could not save draft.';
      setSaveError(`${rawMsg} Your changes are still safely kept on this page.`);
    }
  }, [activeEntry, visitorName]);

  const scheduleDraftSave = useCallback(
    (nextPages: SlamPage[], nextPhoto: string | null, nextNickname: string) => {
      if (!activeEntry || activeEntry.locked) return;
      latestDraftRef.current = { pages: nextPages, photo: nextPhoto, nickname: nextNickname };
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      setSaveStatus('saving');
      setSaveError('');

      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushLatestDraftSave();
      }, 450);
    },
    [activeEntry, flushLatestDraftSave]
  );

  const handleRetrySave = () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    void flushLatestDraftSave();
  };

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  const updatePageField = (
    subPageIndex: number,
    field: keyof SlamPage,
    value: string
  ) => {
    soundEngine.playPenScratch();
    setDraftPages((prev) => {
      const base =
        prev.length > 0
          ? prev
          : activeEntry?.pages?.length
            ? activeEntry.pages
            : [{ id: 'page-1', content: '', memory: '', callMe: '', wish: '', sticker: '' }];
      const next = base.map((p, i) => (i === subPageIndex ? { ...p, [field]: value } : p));
      let nextNick = draftNickname;
      if (subPageIndex === 0 && field === 'callMe') {
        nextNick = value;
        setDraftNickname(value);
      }
      scheduleDraftSave(next, draftPhoto, nextNick);
      return next;
    });
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setSaveStatus('saving');
      const compressed = await compressImageFile(file);
      setDraftPhoto(compressed);
      scheduleDraftSave(draftPages, compressed, draftNickname);
    } catch (err) {
      setSaveStatus('error');
      setSaveError(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      e.target.value = '';
    }
  };

  const handleRemovePhoto = () => {
    setDraftPhoto(null);
    scheduleDraftSave(draftPages, null, draftNickname);
  };

  const handleAddAnotherPage = () => {
    if (!activeEntry || activeEntry.locked) return;
    const base =
      draftPages.length > 0
        ? draftPages
        : activeEntry.pages?.length
          ? activeEntry.pages
          : [{ id: 'page-1', content: '', memory: '', callMe: '', wish: '', sticker: '' }];
    const newPage: SlamPage = {
      id: `page-${Date.now()}`,
      content: '',
      memory: '',
      callMe: '',
      wish: '',
      sticker: '',
    };
    const nextPages = [...base, newPage];
    pendingTurnTargetRef.current = {
      entryId: activeEntry.id,
      subPageIndex: nextPages.length - 1,
    };
    setDraftPages(nextPages);
    scheduleDraftSave(nextPages, draftPhoto, draftNickname);
  };

  const handleRemoveExtraPage = (subPageIndex: number) => {
    if (draftPages.length <= 1 || subPageIndex === 0) return;
    const nextPages = draftPages.filter((_, idx) => idx !== subPageIndex);
    setDraftPages(nextPages);
    scheduleDraftSave(nextPages, draftPhoto, draftNickname);
    if (currentIndex > 0) {
      animateTurnTo(currentIndex - 1, true);
    }
  };

  const handleSubmitAndLock = async () => {
    if (!activeEntry || locking) return;
    setLocking(true);
    setSaveError('');
    try {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      queuedSaveRef.current = false;
      const lockedVisitorName = activeEntry.name || visitorName;
      const visitorKey = activeEntry.id || lockedVisitorName;
      const initialCardConfig = activeEntry.cardConfig
        ? mergeCardPersonalization(visitorKey, activeEntry.cardConfig)
        : loadCardPersonalization(visitorKey);
      const { entry: lockedEntry } = await lockVisitorEntry(activeEntry.id, {
        visitorName,
        nickname: draftNickname,
        pages: draftPages,
        photo: draftPhoto,
        cardConfig: initialCardConfig,
      });
      setSaveStatus('saved');
      soundEngine.playLockClick();
      soundEngine.playCoverThump();
      setShowLockConfirm(false);
      await onEntriesUpdated();
      const entryOrder = Math.max(
        1,
        entries.findIndex((e) => e.id === activeEntry.id) + 1
      );
      setThankYouCardState({
        open: true,
        celebrate: true,
        visitorName: lockedEntry.name || lockedVisitorName,
        visitorKey,
        entryId: lockedEntry.id || activeEntry.id,
        sequentialNumber: entryOrder,
        readOnly: false,
        snapshotEntry: lockedEntry,
        allowFeedback: !hasShownFeedbackForVisitor(visitorKey),
      });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not lock entry.');
      setShowLockConfirm(false);
    } finally {
      setLocking(false);
    }
  };

  const renderSkipToSlamPill = () => {
    if (isOwner || myFirstSheetIndex < 0) return null;
    return (
      <button
        type="button"
        className="skip-to-slam-pill"
        onClick={() => animateTurnTo(myFirstSheetIndex, true)}
      >
        Skip to slam book ✍️
      </button>
    );
  };

  const renderCoverPhotoHolder = () => {
    if (ownerPhotos.length > 0) {
      return (
        <div className={`owner-polaroid-grid ${ownerPhotos.length === 1 ? 'single-photo' : ''}`}>
          {ownerPhotos.slice(0, 4).map((photo, idx) => (
            <button
              key={photo.id}
              type="button"
              className={`polaroid-card tilt-${idx % 3}`}
              onClick={() => setLightbox({ kind: 'single', url: photo.url, caption: photo.caption })}
            >
              <div className="washi-tape" />
              <img
                src={photo.url}
                alt={photo.caption || `${ownerName} photo ${idx + 1}`}
                draggable={false}
                onContextMenu={(e) => e.preventDefault()}
              />
              <span className="photo-fullview-badge" aria-hidden="true">
                <Maximize2 size={11} />
                Full view
              </span>
              {photo.caption && <span className="polaroid-caption">{photo.caption}</span>}
            </button>
          ))}
        </div>
      );
    }

    return (
      <div className="cover-featured-holder">
        <div className="polaroid-card featured-polaroid tilt-0">
          <div className="washi-tape" />
          {!coverPhotoFailed ? (
            <button
              type="button"
              className="cover-photo-tap"
              onClick={() =>
                setLightbox({
                  kind: 'single',
                  url: SLAM_BOOK_CONFIG.ownerPhotoPath,
                  caption: ownerName,
                })
              }
            >
              <img
                src={SLAM_BOOK_CONFIG.ownerPhotoPath}
                alt={`${ownerName} cover portrait`}
                draggable={false}
                onContextMenu={(e) => e.preventDefault()}
                onError={() => setCoverPhotoFailed(true)}
              />
              <span className="photo-fullview-badge" aria-hidden="true">
                <Maximize2 size={11} />
                Full view
              </span>
            </button>
          ) : (
            <div className="cover-photo-placeholder" aria-label="Owner photo placeholder">
              <div className="placeholder-avatar-ring">
                <UserRound size={40} strokeWidth={1.6} />
              </div>
            </div>
          )}
          <span className="polaroid-caption">{ownerName}</span>
        </div>
      </div>
    );
  };

  const baseSheetIndex = turnAnim?.active
    ? turnAnim.dir === 'next'
      ? turnAnim.toIndex
      : turnAnim.fromIndex
    : currentIndex;

  const turningSheetIndex = turnAnim?.active
    ? turnAnim.dir === 'next'
      ? turnAnim.fromIndex
      : turnAnim.toIndex
    : null;

  const renderSheetContent = (sheet: BookSheet, sheetIndex: number) => {
    if (sheet.kind === 'cover') {
      return (
        <div className="sheet-inner cover-sheet">
          <div className="cover-sheet-border">
            <div className="cover-top-bar">
              <span className="cover-doodle-inline">✦ 🌿</span>
            </div>

            <div className="cover-title-block">
              <span className="cover-edition">Page 1 • Keepsake Cover</span>
              <h2 className="cover-owner-title">
                {ownerName}
                <span>Slam Book</span>
              </h2>
              <p className="cover-roll-no">{SLAM_BOOK_CONFIG.rollNo}</p>
              <div className="cover-gold-rule" />
            </div>

            {renderCoverPhotoHolder()}

            <div className="cover-bottom-hint">
              <span>Swipe left or tap Next to open</span>
              <span className="cover-count-pill">
                {entries.length} {entries.length === 1 ? 'friend' : 'friends'} signed
              </span>
            </div>
          </div>
        </div>
      );
    }

    if (sheet.kind === 'instructions') {
      return (
        <div
          className="sheet-inner cream-sheet lined-paper instructions-scrapbook-sheet"
          data-testid="slambook-instructions-page"
        >
          <div className="page-header-row instructions-header-row">
            <span className="page-badge">Page 2 • Personal Note &amp; Guide</span>
            <span className="instructions-stamp-badge" aria-hidden="true">
              ✉️ From {readableOwner}
            </span>
          </div>

          <div className="instructions-scroll-body">
            <div className="instructions-hero-card">
              <div className="instructions-deco-corner" aria-hidden="true">
                <span>🌸</span>
                <span>💌</span>
                <span>🌿</span>
              </div>
              <div className="instructions-mini-frame" aria-hidden="true">
                <div className="washi-tape mini" />
                {!coverPhotoFailed ? (
                  <img
                    src={ownerPhotos[0]?.url || SLAM_BOOK_CONFIG.ownerPhotoPath}
                    alt=""
                    draggable={false}
                    onContextMenu={(e) => e.preventDefault()}
                  />
                ) : (
                  <span className="instructions-mini-heart">❤️</span>
                )}
              </div>
              <div className="instructions-hero-copy">
                <h2 className="instructions-title">Welcome to My Slam Book ❤️</h2>
                <p className="instructions-lead">
                  This Slam Book is more than just a collection of questions. It is a small place
                  where I have kept memories, photographs, friendships and moments that mean
                  something special to me.
                </p>
              </div>
            </div>

            <div className="instructions-letter-card">
              <h3 className="instructions-section-heading">A Small Request Before You Begin</h3>
              <ul className="instructions-request-list">
                <li>
                  I have shared some photographs in this Slam Book. Take a moment to look at them
                  and remember the moments we shared.
                </li>
                <li>
                  If you were part of any of those moments, I would love to hear what you remember
                  about them.
                </li>
                <li>
                  Even if we haven&apos;t spoken much or haven&apos;t had many conversations, you
                  are still welcome here. Your presence and thoughts matter to me.
                </li>
                <li>
                  Feel free to share anything you have never said to me face-to-face. Don&apos;t
                  hesitate or overthink your answers. Be honest and be yourself.
                </li>
                <li>
                  If I have ever knowingly or unknowingly hurt you, I sincerely apologize. It was
                  never my intention.
                </li>
                <li>
                  Thank you to all my friends and family for being part of my journey.
                </li>
                <li>
                  A special thank you to my friends in Dubai. The memories and connections we share
                  will always remain special.
                </li>
                <li>
                  To everyone who supported me during difficult times, thank you. I will never
                  forget your kindness and help.
                </li>
              </ul>
            </div>

            <div className="instructions-closing-card">
              <h3 className="instructions-section-heading">One Last Thing</h3>
              <p>
                There are no perfect answers here. Write whatever comes to your mind. Your memories,
                thoughts, funny moments and honest words are what make this Slam Book meaningful.
              </p>
              <p className="instructions-final-heart">Thank you for being part of my journey. ❤️</p>
            </div>
          </div>

          <div className="instructions-sticky-cta">
            <button
              type="button"
              className="continue-memories-btn"
              data-testid="continue-to-memories-btn"
              onClick={() => animateTurnTo(sheetIndex + 1, true)}
            >
              <span>Continue to Memories</span>
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      );
    }

    if (sheet.kind === 'gallery') {
      // Only load actual images for current page and next 1-2 pages (plus active turn sheets)
      const isInLoadWindow =
        (sheetIndex >= currentIndex - 1 && sheetIndex <= currentIndex + 2) ||
        sheetIndex === baseSheetIndex ||
        sheetIndex === turningSheetIndex;

      return (
        <div className="sheet-inner cream-sheet lined-paper gallery-sheet">
          <div className="page-header-row">
            <span className="page-badge">
              Memories {sheet.galleryIndex + 1}/{sheet.totalGalleryPages}
            </span>
            <div className="header-right-group">{renderSkipToSlamPill()}</div>
          </div>

          <div className={`gallery-polaroid-grid count-${sheet.items.length}`}>
            {sheet.items.map((item, localIdx) => {
              const tilt =
                GALLERY_TILTS[(sheet.galleryIndex * 4 + localIdx) % GALLERY_TILTS.length];
              if (item.isPlaceholder) {
                return (
                  <div key={`placeholder-${item.placeholderIndex}`} className="gallery-cell">
                    <div
                      className="gallery-polaroid-card is-placeholder"
                      style={{ '--tilt': `${tilt}deg` } as React.CSSProperties}
                    >
                      <div className="washi-tape mini" />
                      <div className="gallery-photo-frame placeholder-box">
                        <ImageIcon size={28} strokeWidth={1.6} />
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div key={item.photo.id} className="gallery-cell">
                  <button
                    type="button"
                    className="gallery-polaroid-card"
                    style={{ '--tilt': `${tilt}deg` } as React.CSSProperties}
                    onClick={() => setLightbox({ kind: 'gallery', index: item.globalIndex })}
                  >
                    <div className="washi-tape mini" />
                    <div className="gallery-photo-frame">
                      {isInLoadWindow ? (
                        <>
                          <img
                            src={item.photo.url}
                            alt={item.photo.caption || `Memory ${item.globalIndex + 1}`}
                            loading="lazy"
                            decoding="async"
                            draggable={false}
                            onContextMenu={(e) => e.preventDefault()}
                          />
                          <span className="photo-fullview-badge" aria-hidden="true">
                            <Maximize2 size={11} />
                            Full view
                          </span>
                        </>
                      ) : (
                        <div className="gallery-deferred-box" aria-hidden="true" />
                      )}
                    </div>
                    {item.photo.caption && (
                      <span className="gallery-polaroid-caption">{item.photo.caption}</span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    if (sheet.kind === 'locked') {
      const fake = generateFakeLockedFiller(sheet.entry.id, sheet.entry.name);
      return (
        <div className="sheet-inner cream-sheet lined-paper locked-sheet">
          <div className="page-header-row">
            <span className="page-badge">
              Friend #{sheet.orderNumber} • {sheet.entry.pageCount}{' '}
              {sheet.entry.pageCount === 1 ? 'page' : 'pages'}
            </span>
            <span className="page-date">{formatShortDate(sheet.entry.createdAt)}</span>
          </div>

          <div className="locked-blurred-filler" aria-hidden="true">
            <div className="fake-top-row">
              <div className="fake-polaroid-filler">
                <div className="fake-photo-gradient" />
              </div>
              <div className="fake-heading-filler">
                {sheet.entry.name}&apos;s Note {fake.sticker}
              </div>
            </div>
            <p className="fake-handwriting-para">{fake.body}</p>
            <p className="fake-handwriting-para secondary">
              Always cheering for you from afar — never forget how much those small moments meant to all of us.
            </p>
            <div className="fake-prompt-line">
              <span>Favorite memory:</span> {fake.memory}
            </div>
            <div className="fake-prompt-line">
              <span>What you call me:</span> {fake.callMe}
            </div>
            <div className="fake-prompt-line">
              <span>One wish for me:</span> {fake.wish}
            </div>
          </div>

          <div className="locked-veil-overlay">
            <div className="locked-veil-card">
              <div className="brass-lock-medallion">
                <Lock size={20} />
              </div>
              <h3 className="locked-writer-name">{sheet.entry.name}</h3>
              <p className="locked-status-text">
                Locked • Only {ownerName} can read this
              </p>
              <div className="wax-seal-pill">
                <Lock size={12} />
                <span>Locked Entry</span>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (sheet.kind === 'visitor-read') {
      const { entry, page, subPageIndex, totalSubPages, orderNumber, isSelfAuthor } = sheet;
      return (
        <div className="sheet-inner cream-sheet lined-paper owner-read-sheet">
          <div className="page-header-row">
            <div className="write-title-meta">
              <span className="page-badge">
                {isSelfAuthor
                  ? `Your Page (${subPageIndex + 1}/${totalSubPages})`
                  : `Friend #${orderNumber} • Page ${subPageIndex + 1}/${totalSubPages}`}
              </span>
              {entry.nickname && (
                <span className="nickname-chip">
                  {isSelfAuthor ? `Nickname: "${entry.nickname}"` : `Calls you: "${entry.nickname}"`}
                </span>
              )}
            </div>

            {isOwner ? (
              <div className="owner-read-actions">
                {entry.locked && (
                  <button
                    type="button"
                    className="view-my-card-btn owner-card-btn"
                    aria-label={`View keepsake card for ${entry.name}`}
                    onClick={() => {
                      soundEngine.playCoverThump();
                      const visitorKey = entry.id || entry.name;
                      setThankYouCardState({
                        open: true,
                        celebrate: false,
                        visitorName: entry.name,
                        visitorKey,
                        entryId: entry.id,
                        sequentialNumber: orderNumber,
                        readOnly: true,
                        snapshotEntry: entry,
                        allowFeedback: false,
                      });
                    }}
                  >
                    View card 💌
                  </button>
                )}
                <button
                  type="button"
                  className="owner-delete-btn"
                  title="Delete entry"
                  onClick={() => setDeleteTarget(entry)}
                >
                  <Trash2 size={15} />
                  <span>Delete</span>
                </button>
              </div>
            ) : (
              entry.locked && (
                <span className="sealed-badge-pill">
                  <Lock size={12} />
                  <span>Sealed</span>
                </span>
              )
            )}
          </div>

          {isSelfAuthor && (
            <div className="self-read-status-row">
              <div className="privacy-notice-badge">
                <Shield size={13} />
                <span>Only you and {readableOwner} can read this</span>
              </div>
              {entry.locked && (
                <button
                  type="button"
                  className="view-my-card-btn"
                  aria-label="View my thank-you greeting card"
                  onClick={() => {
                    soundEngine.playCoverThump();
                    const visitorKey = entry.id || entry.name;
                    setThankYouCardState({
                      open: true,
                      celebrate: false,
                      visitorName: entry.name,
                      visitorKey,
                      entryId: entry.id,
                      sequentialNumber: orderNumber,
                      readOnly: false,
                      snapshotEntry: entry,
                      allowFeedback: !hasShownFeedbackForVisitor(visitorKey),
                    });
                  }}
                >
                  View my card 💌
                </button>
              )}
            </div>
          )}

          <div className="read-identity-row">
            {subPageIndex === 0 && entry.photo && (
              <button
                type="button"
                className="visitor-polaroid-mini"
                onClick={() =>
                  setLightbox({ kind: 'single', url: entry.photo!, caption: `${entry.name}'s photo` })
                }
              >
                <div className="washi-tape mini" />
                <img
                  src={entry.photo}
                  alt={`${entry.name}'s shared photo`}
                  draggable={false}
                  onContextMenu={(e) => e.preventDefault()}
                />
                <span className="photo-fullview-badge" aria-hidden="true">
                  <Maximize2 size={10} />
                </span>
              </button>
            )}
            <div className="read-writer-meta">
              <h3 className="handwriting-heading writer-title">
                {entry.name} {page.sticker || ''}
              </h3>
              <span className="meta-sub">
                {formatShortDate(entry.createdAt)} • {entry.locked ? '🔒 Sealed & Locked' : '📝 Draft'}
              </span>
            </div>
          </div>

          {page.content && (
            <div className="read-handwritten-body">{page.content}</div>
          )}

          {(page.memory || page.callMe || page.wish) && (
            <div className="read-prompts-box">
              {page.memory && (
                <div className="read-prompt-item">
                  <span>Favorite memory:</span>
                  <p>{page.memory}</p>
                </div>
              )}
              {page.callMe && (
                <div className="read-prompt-item">
                  <span>What you call me:</span>
                  <p>{page.callMe}</p>
                </div>
              )}
              {page.wish && (
                <div className="read-prompt-item">
                  <span>One wish for me:</span>
                  <p>{page.wish}</p>
                </div>
              )}
            </div>
          )}

          {!page.content && !page.memory && !page.callMe && !page.wish && (
            <p className="empty-read-note">(No written text on this page)</p>
          )}

          <div className="page-number-foot">Page {sheetIndex + 1}</div>
        </div>
      );
    }

    const { entry, subPageIndex, totalSubPages } = sheet;
    const currentPage = draftPages[subPageIndex] ||
      entry.pages?.[subPageIndex] || {
        id: 'fallback',
        content: '',
        memory: '',
        callMe: '',
        wish: '',
        sticker: '',
      };

    return (
      <div className="sheet-inner cream-sheet lined-paper write-sheet">
        <div className="write-scroll-body">
          <div className="page-header-row">
            <div className="write-title-meta">
              <span className="page-badge">
                Page {sheetIndex + 1} • Note ({subPageIndex + 1}/{totalSubPages})
              </span>
              {saveStatus === 'error' ? (
                <button
                  type="button"
                  className="autosave-pill status-error retry-pill-btn"
                  onClick={handleRetrySave}
                  title="Tap to retry saving"
                >
                  Save failed • Retry
                </button>
              ) : (
                <span className={`autosave-pill status-${saveStatus}`}>
                  {saveStatus === 'saving'
                    ? 'Saving...'
                    : saveStatus === 'saved'
                      ? 'Saved ✓'
                      : 'Draft unlocked'}
                </span>
              )}
            </div>

            {subPageIndex > 0 && (
              <button
                type="button"
                className="remove-subpage-btn"
                onClick={() => handleRemoveExtraPage(subPageIndex)}
              >
                Remove page
              </button>
            )}
          </div>

          <div className="privacy-notice-badge">
            <Shield size={13} />
            <span>Only you and {readableOwner} can read this</span>
          </div>

          <div className="write-top-row">
            {subPageIndex === 0 && (
              <div className="photo-upload-slot">
                {draftPhoto ? (
                  <div className="visitor-polaroid-mini editable">
                    <div className="washi-tape mini" />
                    <img
                      src={draftPhoto}
                      alt="Your shared photo"
                      data-no-drag="true"
                      draggable={false}
                      onContextMenu={(e) => e.preventDefault()}
                      onClick={() => setLightbox({ kind: 'single', url: draftPhoto, caption: 'Your photo' })}
                    />
                    <div className="photo-mini-actions">
                      <label className="mini-photo-action" title="Change photo">
                        <Camera size={13} />
                        <input type="file" accept="image/*" hidden onChange={handlePhotoUpload} />
                      </label>
                      <button
                        type="button"
                        className="mini-photo-action danger"
                        title="Remove photo"
                        onClick={handleRemovePhoto}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  </div>
                ) : (
                  <label className="share-photo-btn">
                    <ImagePlus size={18} />
                    <span>Share your best photo with me</span>
                    <input type="file" accept="image/*" hidden onChange={handlePhotoUpload} />
                  </label>
                )}
              </div>
            )}

            <div className="writer-greeting-inline">
              <h3 className="handwriting-heading">
                {entry.name}&apos;s Note {currentPage.sticker}
              </h3>
              <div className="sticker-bar" aria-label="Pick a doodle sticker">
                {STICKERS.map((st) => (
                  <button
                    key={st || 'none'}
                    type="button"
                    className={`sticker-chip ${currentPage.sticker === st ? 'active' : ''}`}
                    onClick={() => updatePageField(subPageIndex, 'sticker', st)}
                    title={st ? `Add ${st} sticker` : 'No sticker'}
                  >
                    {st || '∅'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <textarea
            className="handwriting-textarea"
            placeholder={`Write a memory, inside joke, or note for ${ownerName}...`}
            value={currentPage.content}
            onChange={(e) => updatePageField(subPageIndex, 'content', e.target.value)}
            rows={subPageIndex === 0 ? 4 : 8}
          />

          {subPageIndex === 0 && (
            <div className="slam-prompts-grid">
              <label className="slam-prompt-field">
                <span>Favorite memory</span>
                <input
                  type="text"
                  placeholder="That late-night chai run..."
                  value={currentPage.memory}
                  onChange={(e) => updatePageField(subPageIndex, 'memory', e.target.value)}
                />
              </label>

              <label className="slam-prompt-field">
                <span>What you call me</span>
                <input
                  type="text"
                  placeholder="Your nickname for me..."
                  value={currentPage.callMe}
                  onChange={(e) => updatePageField(subPageIndex, 'callMe', e.target.value)}
                />
              </label>

              <label className="slam-prompt-field">
                <span>One wish for me</span>
                <input
                  type="text"
                  placeholder="Always keep smiling &..."
                  value={currentPage.wish}
                  onChange={(e) => updatePageField(subPageIndex, 'wish', e.target.value)}
                />
              </label>
            </div>
          )}

          {saveError && (
            <div className="save-error-banner" role="alert">
              <p className="inline-error-msg">{saveError}</p>
              <button
                type="button"
                className="retry-save-btn"
                onClick={handleRetrySave}
                disabled={saveStatus === 'saving'}
              >
                {saveStatus === 'saving' ? 'Retrying...' : 'Retry save'}
              </button>
            </div>
          )}
        </div>

        <div className="write-sticky-bottom" data-no-drag="true">
          <div className="write-actions-footer">
            <button
              type="button"
              className="add-page-btn"
              onClick={handleAddAnotherPage}
            >
              <Plus size={16} />
              <span>Add another page</span>
            </button>

            <button
              type="button"
              className="submit-lock-btn"
              onClick={() => setShowLockConfirm(true)}
            >
              <Lock size={16} />
              <span>Submit &amp; lock</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  const baseSheet = sheets[baseSheetIndex] || sheets[0];
  const turningSheet = turningSheetIndex !== null ? sheets[turningSheetIndex] : null;

  const canGoPrev = currentIndex > 0;
  const canGoNext = currentIndex < sheets.length - 1;

  const showFloatingBackPill =
    !isOwner &&
    myFirstSheetIndex >= 0 &&
    baseSheet?.kind === 'locked';

  const activeLightboxPhoto =
    lightbox?.kind === 'gallery' ? galleryPhotos[lightbox.index] : null;

  return (
    <div className="slambook-workspace">
      {showFloatingBackPill && (
        <button
          type="button"
          className="floating-bookmark-pill"
          onClick={() => animateTurnTo(myFirstSheetIndex)}
        >
          <Sparkles size={14} />
          <span>{activeEntry?.locked ? 'My Sealed Page' : 'Back to My Page'}</span>
        </button>
      )}

      <div
        ref={bookStageRef}
        className="book-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onMouseMove={(e) => {
          const stage = bookStageRef.current;
          if (!stage) return;
          const holders = stage.querySelectorAll<HTMLElement>(
            '.base-sheet .featured-polaroid, .base-sheet .owner-polaroid-grid .polaroid-card, .base-sheet .gallery-polaroid-card:not(.is-placeholder), .base-sheet .visitor-polaroid-mini'
          );
          let nearest: HTMLElement | null = null;
          let minDist = 72;
          holders.forEach((el) => {
            const r = el.getBoundingClientRect();
            const dx = Math.max(r.left - e.clientX, 0, e.clientX - r.right);
            const dy = Math.max(r.top - e.clientY, 0, e.clientY - r.bottom);
            const dist = Math.hypot(dx, dy);
            if (dist < minDist) {
              minDist = dist;
              nearest = el;
            }
          });
          if (proximityCardRef.current && proximityCardRef.current !== nearest) {
            proximityCardRef.current.classList.remove('is-near-cursor');
          }
          if (nearest) {
            (nearest as HTMLElement).classList.add('is-near-cursor');
          }
          proximityCardRef.current = nearest;
        }}
        onMouseLeave={() => {
          if (proximityCardRef.current) {
            proximityCardRef.current.classList.remove('is-near-cursor');
            proximityCardRef.current = null;
          }
        }}
      >
        <div className="book-leather-frame">
          <div className="book-left-spine" aria-hidden="true">
            <div className="spine-ridge" />
            <div className="spine-ridge" />
            <div className="spine-ridge" />
          </div>

          <div className="book-page-stack" aria-hidden="true" />

          <div className="book-viewport">
            <div className="book-sheet base-sheet">
              {baseSheet && renderSheetContent(baseSheet, baseSheetIndex)}
              <div ref={underShadowRef} className="under-cast-shadow" />
            </div>

            {turningSheet && turningSheetIndex !== null && (
              <div ref={turningOverlayRef} className="book-sheet turning-sheet">
                {renderSheetContent(turningSheet, turningSheetIndex)}
                <div className="curl-specular-overlay" />
              </div>
            )}

            {canGoNext && !turnAnim?.active && (
              <button
                type="button"
                className="corner-peel-cue"
                aria-label="Turn to next page"
                onClick={() => animateTurnTo(currentIndex + 1)}
              />
            )}
          </div>
        </div>
      </div>

      <div className="book-nav-bar">
        <button
          type="button"
          className="book-nav-btn"
          disabled={!canGoPrev}
          onClick={() => animateTurnTo(currentIndex - 1)}
        >
          <ChevronLeft size={20} />
          <span>Prev</span>
        </button>

        <div className="book-page-indicator">
          <span>
            Page {currentIndex + 1} of {sheets.length}
          </span>
          <span className="swipe-tip">Swipe page to flip</span>
        </div>

        <button
          type="button"
          className="book-nav-btn"
          disabled={!canGoNext}
          onClick={() => animateTurnTo(currentIndex + 1)}
        >
          <span>Next</span>
          <ChevronRight size={20} />
        </button>
      </div>

      {showLockConfirm && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-icon-circle">
              <Lock size={24} />
            </div>
            <h3>Seal &amp; lock your entry?</h3>
            <p>
              Once locked, you won&apos;t be able to edit it anymore, and nobody except you and{' '}
              <strong>{readableOwner}</strong> will be able to read your words or see your photo.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="modal-btn secondary"
                onClick={() => setShowLockConfirm(false)}
                disabled={locking}
              >
                Keep editing
              </button>
              <button
                type="button"
                className="modal-btn primary"
                onClick={handleSubmitAndLock}
                disabled={locking}
              >
                {locking ? 'Sealing...' : 'Yes, submit & lock'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-icon-circle danger">
              <Trash2 size={22} />
            </div>
            <h3>Move {deleteTarget.name}&apos;s entry to Trash?</h3>
            <p>
              Their pages and photo will be hidden from the slam book and kept safely in Owner Mode Trash until
              restored or permanently deleted.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="modal-btn secondary"
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="modal-btn danger"
                onClick={async () => {
                  const target = deleteTarget;
                  setDeleteTarget(null);
                  await onDeleteEntry(target.id);
                }}
              >
                Move to Trash
              </button>
            </div>
          </div>
        </div>
      )}

      {lightbox && (
        <div
          className="modal-backdrop photo-lightbox"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightbox(null)}
          onPointerDown={(e) => {
            if (lightbox.kind === 'gallery') lightboxSwipeStartXRef.current = e.clientX;
          }}
          onPointerUp={(e) => {
            if (lightbox.kind !== 'gallery' || lightboxSwipeStartXRef.current === null) return;
            const dx = e.clientX - lightboxSwipeStartXRef.current;
            lightboxSwipeStartXRef.current = null;
            if (dx < -45 && lightbox.index < galleryPhotos.length - 1) {
              setLightbox({ kind: 'gallery', index: lightbox.index + 1 });
            } else if (dx > 45 && lightbox.index > 0) {
              setLightbox({ kind: 'gallery', index: lightbox.index - 1 });
            }
          }}
        >
          <div className="lightbox-polaroid lightbox-full-view" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="lightbox-close"
              aria-label="Close photo"
              onClick={() => setLightbox(null)}
            >
              <X size={20} />
            </button>

            {lightbox.kind === 'gallery' && activeLightboxPhoto ? (
              <>
                <div className="lightbox-full-stage">
                  <img
                    src={activeLightboxPhoto.url}
                    alt={activeLightboxPhoto.caption || `Memory ${lightbox.index + 1}`}
                    draggable={false}
                    onContextMenu={(e) => e.preventDefault()}
                  />
                </div>
                <div className="lightbox-gallery-footer">
                  <button
                    type="button"
                    className="lightbox-nav-btn"
                    disabled={lightbox.index <= 0}
                    onClick={() => setLightbox({ kind: 'gallery', index: lightbox.index - 1 })}
                    aria-label="Previous photo"
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <div className="lightbox-caption-block">
                    {activeLightboxPhoto.caption && <p>{activeLightboxPhoto.caption}</p>}
                    <span className="lightbox-counter">
                      {lightbox.index + 1} / {galleryPhotos.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="lightbox-nav-btn"
                    disabled={lightbox.index >= galleryPhotos.length - 1}
                    onClick={() => setLightbox({ kind: 'gallery', index: lightbox.index + 1 })}
                    aria-label="Next photo"
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>
              </>
            ) : lightbox.kind === 'single' ? (
              <>
                <div className="lightbox-full-stage">
                  <img
                    src={lightbox.url}
                    alt={lightbox.caption || 'Slam book photo'}
                    draggable={false}
                    onContextMenu={(e) => e.preventDefault()}
                  />
                </div>
                {lightbox.caption && <p className="lightbox-single-caption">{lightbox.caption}</p>}
              </>
            ) : null}
          </div>
        </div>
      )}

      <ThankYouCardModal
        isOpen={thankYouCardState.open}
        visitorName={thankYouCardState.visitorName || visitorName}
        ownerName={SLAM_BOOK_CONFIG.ownerName}
        coverPhotoUrl={ownerPhotos[0]?.url || SLAM_BOOK_CONFIG.ownerPhotoPath}
        celebrateOnOpen={thankYouCardState.celebrate}
        visitorEntry={
          entries.find((e) => e.id === thankYouCardState.entryId) ||
          thankYouCardState.snapshotEntry ||
          activeEntry
        }
        sequentialNumber={
          entries.findIndex((e) => e.id === thankYouCardState.entryId) >= 0
            ? entries.findIndex((e) => e.id === thankYouCardState.entryId) + 1
            : thankYouCardState.sequentialNumber
        }
        visitorKey={thankYouCardState.visitorKey || thankYouCardState.visitorName || visitorName}
        readOnly={thankYouCardState.readOnly}
        canExportPdf={isOwner || !thankYouCardState.readOnly}
        allowFeedback={thankYouCardState.allowFeedback}
        onFeedbackShown={() => {
          markFeedbackShownForVisitor(
            thankYouCardState.visitorKey || thankYouCardState.visitorName || visitorName
          );
          setThankYouCardState((prev) => ({ ...prev, allowFeedback: false }));
        }}
        onCardConfigSaved={(updatedEntry) => {
          setThankYouCardState((prev) =>
            prev.entryId === updatedEntry.id ? { ...prev, snapshotEntry: updatedEntry } : prev
          );
          void onEntriesUpdated();
        }}
        onClose={() => setThankYouCardState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
};
