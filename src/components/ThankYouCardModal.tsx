import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Disc3,
  Download,
  ExternalLink,
  FileDown,
  Heart,
  Music,
  Palette,
  Search,
  Share2,
  Sparkles,
} from 'lucide-react';
import { fetchBook, saveVisitorCardConfig } from '../api/client';
import { soundEngine } from '../audio/soundEngine';
import { CARD_THANK_YOU } from '../constants/cardQuotes';
import {
  CARD_THEMES,
  FRIENDSHIP_EMBLEMS,
  MOOD_HOBBY_EMBLEMS,
  MULTILINGUAL_FRIENDSHIP_SONGS,
  QUOTE_STYLES,
  SONG_LANGUAGES,
  WAX_SEALS,
  extractSpotifyTrackId,
  extractVisitorHighlights,
  formatIstSubmissionMeta,
  formatSequentialPageNumber,
  limitThreeWords,
  loadCardPersonalization,
  lookupSpotifyTrack,
  mergeCardPersonalization,
  normalizeGreetingCardRecord,
  saveCardPersonalization,
  type CardPersonalization,
  type CardThemeId,
  type NormalizedGreetingCardRecord,
  type QuoteStyleId,
  type SongLanguage,
} from '../constants/cardKeepsake';
import { formatOwnerReadableName } from '../config';
import type { VisitorEntry } from '../types';
import { CardEmblemArtwork, FriendshipIllustrationDivider } from './CardEmblemArtwork';
import { SignaturePad } from './SignaturePad';
import { generateGreetingCardPDF } from '../utils/pdfCardExport';

interface ThankYouCardModalProps {
  isOpen: boolean;
  visitorName: string;
  ownerName: string;
  coverPhotoUrl: string;
  celebrateOnOpen: boolean;
  visitorEntry?: VisitorEntry | null;
  sequentialNumber?: number;
  visitorKey?: string;
  readOnly?: boolean;
  canExportPdf?: boolean;
  allowFeedback?: boolean;
  onFeedbackShown?: () => void;
  onCardConfigSaved?: (updatedEntry: VisitorEntry) => void;
  onClose: () => void;
}

const FEEDBACK_OPTIONS = [
  { id: 'loved', label: '😍 Loved it!' },
  { id: 'sweet', label: '😊 Sweet' },
  { id: 'special', label: '🥰 Special' },
];

const PETAL_COUNT = 18;
const TOTAL_PAGES = 4;

const PAGE_LABELS = [
  'Personalized Cover',
  'Heartfelt Thank You',
  'Interactive Studio',
  'Final Keepsake',
] as const;

function sanitizeFilenameSegment(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'friend';
}

function getKeepsakeOwnerDisplay(ownerName: string): string {
  const clean = ownerName.trim();
  if (!clean) return 'Vijayragavan';
  if (clean.toLowerCase() === 'vijayaragavan') return 'Vijayragavan';
  return formatOwnerReadableName(clean);
}

export const ThankYouCardModal: React.FC<ThankYouCardModalProps> = ({
  isOpen,
  visitorName,
  ownerName,
  coverPhotoUrl,
  celebrateOnOpen,
  visitorEntry = null,
  sequentialNumber = 1,
  visitorKey,
  readOnly = false,
  canExportPdf = false,
  allowFeedback = false,
  onFeedbackShown,
  onCardConfigSaved,
  onClose,
}) => {
  const effectiveSeed = (visitorKey || visitorEntry?.id || visitorName || 'friend').trim();
  const displayVisitorName = (visitorEntry?.name || visitorName || 'Friend').trim() || 'Friend';
  const keepsakeOwner = getKeepsakeOwnerDisplay(ownerName);
  const seqLabel = formatSequentialPageNumber(sequentialNumber);
  const istMeta = useMemo(
    () => formatIstSubmissionMeta(visitorEntry?.createdAt),
    [visitorEntry?.createdAt]
  );
  const highlights = useMemo(() => extractVisitorHighlights(visitorEntry), [visitorEntry]);

  const [activePage, setActivePage] = useState<0 | 1 | 2 | 3>(0);
  const [personalization, setPersonalization] = useState<CardPersonalization>(() =>
    loadCardPersonalization(effectiveSeed)
  );
  const [spotifyInput, setSpotifyInput] = useState('');
  const [spotifyLoading, setSpotifyLoading] = useState(false);
  const [spotifyMessage, setSpotifyMessage] = useState('');
  const [showSpotifyEmbed, setShowSpotifyEmbed] = useState(false);
  const [artworkFailed, setArtworkFailed] = useState(false);
  const [ownerSigFailed, setOwnerSigFailed] = useState(false);
  const [selectedSongLang, setSelectedSongLang] = useState<SongLanguage | 'All'>('Tamil');
  const [songSearch, setSongSearch] = useState('');

  const [showPetals, setShowPetals] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfRenderRecord, setPdfRenderRecord] = useState<NormalizedGreetingCardRecord | null>(null);
  const [actionStatus, setActionStatus] = useState('');
  const [coverImgFailed, setCoverImgFailed] = useState(false);
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const [selectedFeedback, setSelectedFeedback] = useState<string | null>(null);

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  const feedbackTriggeredRef = useRef(false);
  const onFeedbackShownRef = useRef(onFeedbackShown);
  onFeedbackShownRef.current = onFeedbackShown;
  const onCardConfigSavedRef = useRef(onCardConfigSaved);
  onCardConfigSavedRef.current = onCardConfigSaved;
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ entryId: string; config: CardPersonalization } | null>(null);
  const hydratedSessionKeyRef = useRef<string>('');
  const captureRef = useRef<HTMLDivElement | null>(null);
  const pdfPagesRef = useRef<Array<HTMLDivElement | null>>([null, null, null, null]);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const persistCardConfig = useCallback(
    async (entryId: string, config: CardPersonalization): Promise<VisitorEntry | null> => {
      try {
        const res = await saveVisitorCardConfig(entryId, config);
        if (res?.entry) {
          onCardConfigSavedRef.current?.(res.entry);
          return res.entry;
        }
      } catch {
        // Keep localStorage copy even if network save fails temporarily
      }
      return null;
    },
    []
  );

  const flushPendingCardSave = useCallback(async (): Promise<VisitorEntry | null> => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return null;
    pendingSaveRef.current = null;
    return persistCardConfig(pending.entryId, pending.config);
  }, [persistCardConfig]);

  const handleCloseModal = useCallback(() => {
    void flushPendingCardSave();
    onClose();
  }, [flushPendingCardSave, onClose]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setPrefersReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const flashActionStatus = useCallback((msg: string) => {
    setActionStatus(msg);
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => setActionStatus(''), 2600);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      hydratedSessionKeyRef.current = '';
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (pendingSaveRef.current) {
        const pending = pendingSaveRef.current;
        pendingSaveRef.current = null;
        void persistCardConfig(pending.entryId, pending.config);
      }
      setShowPetals(false);
      setActionStatus('');
      setFeedbackVisible(false);
      setSelectedFeedback(null);
      setShowSpotifyEmbed(false);
      feedbackTriggeredRef.current = false;
      return;
    }

    const sessionKey = `${visitorEntry?.id || effectiveSeed}:${readOnly ? 'ro' : 'rw'}`;
    const alreadyHydrated = hydratedSessionKeyRef.current === sessionKey;

    if (!alreadyHydrated) {
      hydratedSessionKeyRef.current = sessionKey;
      const serverConfig = visitorEntry?.cardConfig;
      const loaded = serverConfig
        ? mergeCardPersonalization(effectiveSeed, serverConfig)
        : loadCardPersonalization(effectiveSeed);

      if (serverConfig) {
        saveCardPersonalization(effectiveSeed, loaded);
      } else if (!readOnly && visitorEntry?.id) {
        // Persist initial card personalization to DB immediately so Owner Mode matches User View.
        void persistCardConfig(visitorEntry.id, loaded);
      }

      setPersonalization(loaded);
      setSpotifyInput(loaded.spotifyTrack.url);
      setSelectedSongLang(loaded.spotifyTrack.language || 'Tamil');
      setSongSearch('');
      setSpotifyMessage('');
      setArtworkFailed(false);
      setOwnerSigFailed(false);
      setShowSpotifyEmbed(false);
      setActivePage(0);
      setCoverImgFailed(false);
      setFeedbackVisible(false);
      setSelectedFeedback(null);
      feedbackTriggeredRef.current = false;
    }

    if (prefersReducedMotion || !celebrateOnOpen) {
      setShowPetals(false);
      return;
    }

    setShowPetals(true);
    const petalTimer = window.setTimeout(() => {
      setShowPetals(false);
    }, 2800);

    return () => {
      window.clearTimeout(petalTimer);
    };
  }, [
    isOpen,
    effectiveSeed,
    visitorEntry?.id,
    visitorEntry?.cardConfig,
    readOnly,
    celebrateOnOpen,
    prefersReducedMotion,
    persistCardConfig,
  ]);

  // If owner opens in readOnly while entries finish loading updated server cardConfig, sync cleanly.
  useEffect(() => {
    if (!isOpen || !readOnly || !visitorEntry?.cardConfig) return;
    const merged = mergeCardPersonalization(effectiveSeed, visitorEntry.cardConfig);
    setPersonalization(merged);
    setSpotifyInput(merged.spotifyTrack.url);
    setSelectedSongLang(merged.spotifyTrack.language || 'Tamil');
  }, [isOpen, readOnly, effectiveSeed, visitorEntry?.cardConfig]);

  useEffect(() => {
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [activePage]);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        handleCloseModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, handleCloseModal]);

  useEffect(() => {
    if (!isOpen || !allowFeedback || feedbackTriggeredRef.current) return;
    const delayMs = prefersReducedMotion ? 160 : 750;
    const timer = window.setTimeout(() => {
      feedbackTriggeredRef.current = true;
      setFeedbackVisible(true);
      onFeedbackShownRef.current?.();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [isOpen, allowFeedback, prefersReducedMotion]);

  const updatePersonalization = useCallback(
    (updater: (prev: CardPersonalization) => CardPersonalization) => {
      if (readOnly) return;
      setPersonalization((prev) => {
        const next = updater(prev);
        saveCardPersonalization(effectiveSeed, next);
        if (visitorEntry?.id) {
          pendingSaveRef.current = { entryId: visitorEntry.id, config: next };
          if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = window.setTimeout(() => {
            saveTimerRef.current = null;
            const pending = pendingSaveRef.current;
            if (!pending) return;
            pendingSaveRef.current = null;
            void persistCardConfig(pending.entryId, pending.config);
          }, 320);
        }
        return next;
      });
    },
    [effectiveSeed, readOnly, visitorEntry?.id, persistCardConfig]
  );

  const activeTheme = useMemo(
    () => CARD_THEMES.find((t) => t.id === personalization.themeId) || CARD_THEMES[0],
    [personalization.themeId]
  );

  const activeEmblem = useMemo(
    () => FRIENDSHIP_EMBLEMS.find((e) => e.id === personalization.emblemId) || FRIENDSHIP_EMBLEMS[0],
    [personalization.emblemId]
  );

  const activeMood = useMemo(
    () => MOOD_HOBBY_EMBLEMS.find((m) => m.id === personalization.moodId) || MOOD_HOBBY_EMBLEMS[0],
    [personalization.moodId]
  );

  const activeSeal = useMemo(
    () => WAX_SEALS.find((s) => s.id === personalization.sealId) || WAX_SEALS[0],
    [personalization.sealId]
  );

  const activeQuoteStyle = useMemo(
    () => QUOTE_STYLES.find((q) => q.id === personalization.quoteStyleId) || QUOTE_STYLES[0],
    [personalization.quoteStyleId]
  );

  const activeQuote = useMemo(() => {
    const list = activeQuoteStyle.quotes;
    return list[((personalization.quoteIndex % list.length) + list.length) % list.length];
  }, [activeQuoteStyle, personalization.quoteIndex]);

  const savedPdfRecord = useMemo(
    () =>
      normalizeGreetingCardRecord(
        visitorEntry,
        sequentialNumber,
        displayVisitorName,
        personalization
      ),
    [visitorEntry, sequentialNumber, displayVisitorName, personalization]
  );

  const activePdfRecord = pdfRenderRecord || savedPdfRecord;
  const activePdfTheme = useMemo(
    () => CARD_THEMES.find((t) => t.id === activePdfRecord.themeId) || CARD_THEMES[0],
    [activePdfRecord.themeId]
  );

  const filteredSongs = useMemo(() => {
    const q = songSearch.trim().toLowerCase();
    return MULTILINGUAL_FRIENDSHIP_SONGS.filter((song) => {
      if (selectedSongLang !== 'All' && song.language !== selectedSongLang) {
        return false;
      }
      if (!q) return true;
      return (
        song.title.toLowerCase().includes(q) ||
        song.artist.toLowerCase().includes(q) ||
        (song.note || '').toLowerCase().includes(q) ||
        (song.language || '').toLowerCase().includes(q)
      );
    });
  }, [selectedSongLang, songSearch]);

  const petals = useMemo(
    () =>
      Array.from({ length: PETAL_COUNT }, (_, idx) => ({
        id: idx,
        left: `${((idx * 17 + 7) % 94) + 3}%`,
        delay: `${(idx * 130) % 900}ms`,
        duration: `${2100 + ((idx * 230) % 900)}ms`,
        drift: `${(idx % 2 === 0 ? 1 : -1) * (18 + (idx % 5) * 9)}px`,
        variant: idx % 3,
      })),
    []
  );

  const goToPage = (target: 0 | 1 | 2 | 3) => {
    if (target === activePage) return;
    soundEngine.playPageFlip(0.88);
    setActivePage(target);
  };

  const handleCycleQuote = () => {
    if (readOnly) {
      setPersonalization((prev) => ({ ...prev, quoteIndex: prev.quoteIndex + 1 }));
      return;
    }
    updatePersonalization((prev) => ({
      ...prev,
      quoteIndex: prev.quoteIndex + 1,
    }));
  };

  const handleApplySpotifyUrl = async () => {
    if (readOnly) return;
    const trackId = extractSpotifyTrackId(spotifyInput);
    if (!trackId) {
      setSpotifyMessage('Enter a valid Spotify track link (open.spotify.com/track/...)');
      return;
    }
    setSpotifyLoading(true);
    setSpotifyMessage('');
    setArtworkFailed(false);
    try {
      const resolved = await lookupSpotifyTrack(spotifyInput);
      if (resolved) {
        updatePersonalization((prev) => ({
          ...prev,
          spotifyTrack: resolved,
        }));
        setSpotifyInput(resolved.url);
        setSpotifyMessage('Song dedication saved ✓');
      }
    } finally {
      setSpotifyLoading(false);
    }
  };

  const handleDownloadCard = async () => {
    if (!captureRef.current || downloading) return;
    setDownloading(true);
    try {
      const filterNode = (node: HTMLElement) => {
        if (node?.tagName === 'IFRAME') return false;
        return true;
      };
      let dataUrl: string;
      try {
        dataUrl = await toPng(captureRef.current, {
          pixelRatio: 2,
          cacheBust: false,
          filter: filterNode,
        });
      } catch {
        dataUrl = await toPng(captureRef.current, {
          pixelRatio: 2,
          cacheBust: false,
          skipFonts: true,
          filter: filterNode,
        });
      }

      const link = document.createElement('a');
      link.download = `slambook-card-${sanitizeFilenameSegment(displayVisitorName)}.png`;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      link.remove();
      flashActionStatus('Keepsake saved as PNG!');
    } catch {
      flashActionStatus('Could not render card image on this browser.');
    } finally {
      setDownloading(false);
    }
  };

  const handleDownloadPdfCard = async () => {
    if (!canExportPdf || exportingPdf) return;
    setExportingPdf(true);
    try {
      // Clear any queued timer first, then resolve the authoritative saved DB record.
      await flushPendingCardSave();
      let savedEntry: VisitorEntry | null = visitorEntry ?? null;
      let resolvedSeq = sequentialNumber;

      if (!readOnly && visitorEntry?.id) {
        const persisted = await persistCardConfig(visitorEntry.id, personalization);
        if (persisted) {
          savedEntry = persisted;
        }
      } else if (visitorEntry?.id) {
        try {
          const freshBook = await fetchBook();
          const idx = freshBook.entries.findIndex((e) => e.id === visitorEntry.id);
          if (idx >= 0) {
            savedEntry = freshBook.entries[idx];
            resolvedSeq = idx + 1;
          }
        } catch {
          // Use the entry already loaded from /api/book if offline
        }
      }

      const normalizedRecord = normalizeGreetingCardRecord(
        savedEntry,
        resolvedSeq,
        displayVisitorName,
        !savedEntry?.cardConfig ? personalization : null
      );

      // Render staging pages strictly from the saved normalized record before capturing.
      setPdfRenderRecord(normalizedRecord);
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });

      const elements = pdfPagesRef.current.filter((el): el is HTMLDivElement => el !== null);
      if (elements.length !== 4) {
        flashActionStatus('Could not prepare all 4 greeting card pages.');
        return;
      }

      const pdfTheme =
        CARD_THEMES.find((t) => t.id === normalizedRecord.themeId) || CARD_THEMES[0];

      const { filename } = await generateGreetingCardPDF(normalizedRecord, {
        pageElements: elements,
        backdropColor: pdfTheme.swatchPrimary,
      });
      flashActionStatus(`Saved 4-page PDF: ${filename}`);
    } catch {
      flashActionStatus('Could not generate PDF greeting card. Please try again.');
    } finally {
      setPdfRenderRecord(null);
      setExportingPdf(false);
    }
  };

  const handleShare = async () => {
    const shareUrl = window.location.origin;
    const shareData = {
      title: `${keepsakeOwner} Slam Book Keepsake`,
      text: `${displayVisitorName}'s friendship keepsake (${seqLabel}) in ${keepsakeOwner}'s Slam Book!`,
      url: shareUrl,
    };

    try {
      if (typeof navigator.share === 'function') {
        await navigator.share(shareData);
        flashActionStatus('Thanks for sharing!');
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        flashActionStatus('Site link copied!');
        return;
      }
    } catch {
      // Fallback below
    }

    flashActionStatus(shareUrl);
  };

  if (!isOpen) return null;

  return (
    <div
      className="greeting-card-overlay"
      data-keepsake-theme={personalization.themeId}
      data-keepsake-typo={personalization.typographyId}
      data-keepsake-border={personalization.borderPatternIndex}
      role="dialog"
      aria-modal="true"
      aria-label="Personalized four-page friendship keepsake card"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCloseModal();
      }}
    >
      {showPetals && !prefersReducedMotion && (
        <div className="card-confetti-layer" aria-hidden="true">
          {petals.map((p) => (
            <span
              key={p.id}
              className={`card-petal variant-${p.variant}`}
              style={
                {
                  left: p.left,
                  animationDelay: p.delay,
                  animationDuration: p.duration,
                  '--petal-drift': p.drift,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}

      <div className={`greeting-card-stage ${feedbackVisible ? 'has-feedback-strip' : ''}`}>
        <div
          className={`keepsake-card-shell ${prefersReducedMotion ? 'is-reduced-motion' : ''}`}
          data-testid="keepsake-card-shell"
        >
          {/* Capture Target & Themed Paper Surface */}
          <div ref={captureRef} className="keepsake-paper-surface">
            <div className="keepsake-themed-border" aria-hidden="true">
              <span className="keepsake-corner tl">✦</span>
              <span className="keepsake-corner tr">✦</span>
              <span className="keepsake-corner bl">✦</span>
              <span className="keepsake-corner br">✦</span>
            </div>

            <div className="keepsake-top-strip">
              <span className="keepsake-theme-badge">{activeTheme.label}</span>
              <span className="keepsake-identity-pill" data-testid="keepsake-page-identity">
                {seqLabel} • Page {activePage + 1} of {TOTAL_PAGES}
              </span>
            </div>

            <div ref={scrollBodyRef} className="keepsake-page-scroll">
              {/* PAGE 1: PERSONALIZED COVER */}
              {activePage === 0 && (
                <section className="keepsake-page keepsake-page-1" data-testid="keepsake-page-1">
                  <div className="keepsake-emblem-halo">
                    <CardEmblemArtwork emblemId={activeEmblem.id} size={42} />
                    <span className="keepsake-emblem-caption">{activeEmblem.label}</span>
                  </div>

                  <div className="keepsake-cover-titles">
                    <span className="keepsake-owner-kicker">
                      {keepsakeOwner}&apos;s Friendship Keepsake
                    </span>
                    <h2 className="keepsake-visitor-hero">{displayVisitorName}</h2>
                    <span className="keepsake-edition-sub">
                      {seqLabel} • {activeTheme.borderStyleLabel}
                    </span>
                  </div>

                  <div className="keepsake-polaroid-frame">
                    <div className="keepsake-washi-tape" aria-hidden="true" />
                    <div className="keepsake-polaroid-photo-wrap">
                      {!coverImgFailed ? (
                        <img
                          src={coverPhotoUrl}
                          alt={`${keepsakeOwner} keepsake portrait`}
                          className="card-cover-photo"
                          draggable={false}
                          onContextMenu={(e) => e.preventDefault()}
                          onError={() => setCoverImgFailed(true)}
                        />
                      ) : (
                        <div className="card-photo-fallback">{keepsakeOwner}</div>
                      )}
                    </div>
                  </div>

                  <div className="keepsake-timestamp-card" data-testid="keepsake-ist-meta">
                    <span className="keepsake-time-chip">📅 {istMeta.date}</span>
                    <span className="keepsake-time-chip">🕒 {istMeta.time}</span>
                  </div>

                  <div className="keepsake-cover-tags">
                    <span className="keepsake-pill">
                      {activeMood.emoji} {activeMood.label}
                    </span>
                    <span className="keepsake-pill">“{personalization.threeWordTag}”</span>
                  </div>

                  <FriendshipIllustrationDivider variant={personalization.illustrationIndex} />
                </section>
              )}

              {/* PAGE 2: HEARTFELT THANK YOU */}
              {activePage === 1 && (
                <section className="keepsake-page keepsake-page-2" data-testid="keepsake-page-2">
                  <div className="keepsake-p2-banner">
                    <CardEmblemArtwork emblemId={activeEmblem.id} size={30} />
                    <span className="keepsake-eyebrow">A Heartfelt Thank You</span>
                    <Heart size={16} className="keepsake-inline-heart" />
                  </div>

                  <h2 className="card-dear-heading">Dear {displayVisitorName},</h2>

                  <div className="keepsake-appreciation-box">
                    <p>
                      Thank you sincerely for taking the time to open these pages and share a true
                      piece of your heart in my Slam Book.
                    </p>
                    <p>
                      Your honesty, smiles, and presence mean more to me than simple words can
                      carry — every line you wrote makes this collection priceless.
                    </p>
                  </div>

                  <FriendshipIllustrationDivider variant={personalization.illustrationIndex + 1} />

                  <div className="keepsake-quote-card">
                    <span className="keepsake-quote-style-tag">✨ {activeQuoteStyle.label}</span>
                    <blockquote className="card-quote-block">
                      <span className="card-quote-mark open" aria-hidden="true">
                        &ldquo;
                      </span>
                      <p>{activeQuote}</p>
                      <span className="card-quote-mark close" aria-hidden="true">
                        &rdquo;
                      </span>
                    </blockquote>

                    <button
                      type="button"
                      className="card-quote-cycle-btn"
                      aria-label="Show another quote"
                      onClick={handleCycleQuote}
                    >
                      <Sparkles size={14} />
                      <span>Another quote ✨</span>
                    </button>
                  </div>

                  <div className="keepsake-seal-closing-row">
                    <div
                      className="keepsake-wax-seal-badge"
                      style={{ '--seal-tint': activeSeal.tint } as React.CSSProperties}
                    >
                      <span className="seal-glyph">{activeSeal.monogram}</span>
                    </div>
                    <div className="keepsake-closing-copy">
                      <p className="card-thankyou-note">{CARD_THANK_YOU}</p>
                      {!ownerSigFailed && (
                        <img
                          src="/owner-signature.png"
                          alt={`${keepsakeOwner}'s handwritten signature`}
                          className="keepsake-owner-signature-img"
                          draggable={false}
                          onContextMenu={(e) => e.preventDefault()}
                          onError={() => setOwnerSigFailed(true)}
                        />
                      )}
                      <span className="card-signature-line">
                        With love, {keepsakeOwner} 💛
                      </span>
                    </div>
                  </div>
                </section>
              )}

              {/* PAGE 3: INTERACTIVE FRIENDSHIP EXPERIENCE */}
              {activePage === 2 && (
                <section className="keepsake-page keepsake-page-3" data-testid="keepsake-page-3">
                  <div className="keepsake-p3-header">
                    <span className="keepsake-eyebrow">Interactive Friendship Experience</span>
                    <p className="keepsake-p3-sub">
                      {readOnly
                        ? `${displayVisitorName}'s unique card identity & song dedication`
                        : 'Personalize your card theme, emblem, stamp, signature & song'}
                    </p>
                  </div>

                  {/* Theme & Friendship Emblem selectors */}
                  <div className="keepsake-control-group">
                    <label className="keepsake-control-label">
                      <Palette size={13} />
                      <span>Card Theme</span>
                    </label>
                    <div className="keepsake-theme-grid">
                      {CARD_THEMES.map((theme) => (
                        <button
                          key={theme.id}
                          type="button"
                          disabled={readOnly}
                          data-testid={`theme-option-${theme.id}`}
                          className={`keepsake-theme-chip ${
                            personalization.themeId === theme.id ? 'is-selected' : ''
                          }`}
                          onClick={() =>
                            updatePersonalization((prev) => ({
                              ...prev,
                              themeId: theme.id as CardThemeId,
                            }))
                          }
                        >
                          <span
                            className="theme-dot"
                            style={{
                              background: theme.swatchPrimary,
                              borderColor: theme.swatchAccent,
                            }}
                          />
                          <span>{theme.shortLabel}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="keepsake-control-group">
                    <label className="keepsake-control-label">
                      <Sparkles size={13} />
                      <span>Friendship Emblem</span>
                    </label>
                    <div className="keepsake-chip-wrap">
                      {FRIENDSHIP_EMBLEMS.map((em) => (
                        <button
                          key={em.id}
                          type="button"
                          disabled={readOnly}
                          data-testid={`emblem-option-${em.id}`}
                          className={`keepsake-choice-pill ${
                            personalization.emblemId === em.id ? 'is-selected' : ''
                          }`}
                          onClick={() =>
                            updatePersonalization((prev) => ({ ...prev, emblemId: em.id }))
                          }
                        >
                          <CardEmblemArtwork emblemId={em.id} size={15} />
                          <span>{em.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Mood / Hobby + Wax Seal pickers */}
                  <div className="keepsake-split-controls">
                    <div className="keepsake-control-group">
                      <label className="keepsake-control-label">Mood / Hobby Emblem</label>
                      <div className="keepsake-chip-wrap">
                        {MOOD_HOBBY_EMBLEMS.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            disabled={readOnly}
                            className={`keepsake-choice-pill ${
                              personalization.moodId === m.id ? 'is-selected' : ''
                            }`}
                            onClick={() =>
                              updatePersonalization((prev) => ({ ...prev, moodId: m.id }))
                            }
                          >
                            {m.emoji} {m.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="keepsake-control-group">
                      <label className="keepsake-control-label">Wax Seal / Stamp</label>
                      <div className="keepsake-chip-wrap">
                        {WAX_SEALS.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            disabled={readOnly}
                            className={`keepsake-choice-pill ${
                              personalization.sealId === s.id ? 'is-selected' : ''
                            }`}
                            onClick={() =>
                              updatePersonalization((prev) => ({ ...prev, sealId: s.id }))
                            }
                          >
                            {s.emoji} {s.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Three-word description + Quote style */}
                  <div className="keepsake-split-controls">
                    <div className="keepsake-control-group">
                      <label className="keepsake-control-label" htmlFor="three-word-input">
                        Three-Word Friendship Tag
                      </label>
                      <input
                        id="three-word-input"
                        type="text"
                        readOnly={readOnly}
                        className="keepsake-input"
                        maxLength={42}
                        placeholder="e.g. Laughs, Trust, Forever"
                        value={personalization.threeWordTag}
                        onChange={(e) => {
                          const limited = limitThreeWords(e.target.value);
                          updatePersonalization((prev) => ({
                            ...prev,
                            threeWordTag: limited || e.target.value.slice(0, 42),
                          }));
                        }}
                        onBlur={() =>
                          updatePersonalization((prev) => ({
                            ...prev,
                            threeWordTag: limitThreeWords(prev.threeWordTag) || 'Laughs, Trust, Forever',
                          }))
                        }
                      />
                    </div>

                    <div className="keepsake-control-group">
                      <label className="keepsake-control-label">Quote Style &amp; Selection</label>
                      <div className="keepsake-chip-wrap">
                        {QUOTE_STYLES.map((qs) => (
                          <button
                            key={qs.id}
                            type="button"
                            disabled={readOnly}
                            className={`keepsake-choice-pill ${
                              personalization.quoteStyleId === qs.id ? 'is-selected' : ''
                            }`}
                            onClick={() =>
                              updatePersonalization((prev) => ({
                                ...prev,
                                quoteStyleId: qs.id as QuoteStyleId,
                                quoteIndex: 0,
                              }))
                            }
                          >
                            {qs.label}
                          </button>
                        ))}
                      </div>
                      <div className="keepsake-p3-quote-preview">
                        <p>&ldquo;{activeQuote}&rdquo;</p>
                        {!readOnly && (
                          <button
                            type="button"
                            className="keepsake-mini-btn"
                            onClick={handleCycleQuote}
                          >
                            Next quote ✨
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Finger / mouse drawn signature */}
                  <div className="keepsake-control-group">
                    <SignaturePad
                      value={personalization.signatureDataUrl}
                      readOnly={readOnly}
                      onChange={(dataUrl) =>
                        updatePersonalization((prev) => ({
                          ...prev,
                          signatureDataUrl: dataUrl,
                        }))
                      }
                    />
                  </div>

                  {/* Multilingual Spotify friendship song collection */}
                  <div className="keepsake-control-group keepsake-spotify-box">
                    <label className="keepsake-control-label" htmlFor="spotify-song-search">
                      <Music size={13} />
                      <span>Multilingual Friendship Songs &amp; Spotify Dedication</span>
                    </label>

                    {!readOnly && (
                      <>
                        <div className="song-lang-tabs" role="tablist" aria-label="Song languages">
                          {SONG_LANGUAGES.map((lang) => (
                            <button
                              key={lang}
                              type="button"
                              role="tab"
                              aria-selected={selectedSongLang === lang}
                              data-testid={`song-lang-${lang.toLowerCase()}`}
                              className={`song-lang-tab ${
                                selectedSongLang === lang ? 'is-active' : ''
                              }`}
                              onClick={() => setSelectedSongLang(lang)}
                            >
                              {lang}
                            </button>
                          ))}
                          <button
                            type="button"
                            role="tab"
                            aria-selected={selectedSongLang === 'All'}
                            data-testid="song-lang-all"
                            className={`song-lang-tab ${
                              selectedSongLang === 'All' ? 'is-active' : ''
                            }`}
                            onClick={() => setSelectedSongLang('All')}
                          >
                            All
                          </button>
                        </div>

                        <div className="song-search-bar">
                          <Search size={14} className="song-search-icon" aria-hidden="true" />
                          <input
                            id="spotify-song-search"
                            type="search"
                            className="keepsake-input song-search-input"
                            placeholder={`Search ${selectedSongLang === 'All' ? 'all' : selectedSongLang} friendship songs or artists...`}
                            value={songSearch}
                            onChange={(e) => setSongSearch(e.target.value)}
                          />
                        </div>

                        <div className="song-library-list" data-testid="song-library-list">
                          {filteredSongs.length > 0 ? (
                            filteredSongs.map((song) => {
                              const isSelected =
                                personalization.spotifyTrack.trackId === song.trackId;
                              return (
                                <button
                                  key={`${song.language}-${song.trackId}`}
                                  type="button"
                                  data-testid={`song-item-${song.trackId}`}
                                  className={`song-library-item ${isSelected ? 'is-selected' : ''}`}
                                  onClick={() => {
                                    setArtworkFailed(false);
                                    setSpotifyInput(song.url);
                                    setSpotifyMessage(`${song.language} track selected ✓`);
                                    updatePersonalization((prev) => ({
                                      ...prev,
                                      spotifyTrack: { ...song },
                                    }));
                                  }}
                                >
                                  <div className="song-item-thumb">
                                    {song.artworkUrl ? (
                                      <img
                                        src={song.artworkUrl}
                                        alt=""
                                        loading="lazy"
                                        crossOrigin="anonymous"
                                      />
                                    ) : (
                                      <Disc3 size={18} />
                                    )}
                                  </div>
                                  <div className="song-item-meta">
                                    <strong>{song.title}</strong>
                                    <span>
                                      {song.artist}
                                      {song.language ? ` • ${song.language}` : ''}
                                    </span>
                                  </div>
                                  <span className="song-item-state">
                                    {isSelected ? 'Selected ✓' : 'Select'}
                                  </span>
                                </button>
                              );
                            })
                          ) : (
                            <div className="song-empty-filter">
                              <span>No matching songs in {selectedSongLang}.</span>
                              {selectedSongLang !== 'All' && (
                                <button
                                  type="button"
                                  className="keepsake-mini-btn"
                                  onClick={() => setSelectedSongLang('All')}
                                >
                                  Search all languages
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="keepsake-spotify-input-row">
                          <input
                            id="spotify-link-input"
                            type="url"
                            aria-label="Paste Spotify track or embed link"
                            className="keepsake-input"
                            placeholder="Or paste Spotify track / embed URL..."
                            value={spotifyInput}
                            onChange={(e) => setSpotifyInput(e.target.value)}
                          />
                          <button
                            type="button"
                            className="keepsake-mini-btn"
                            disabled={spotifyLoading}
                            onClick={() => void handleApplySpotifyUrl()}
                          >
                            {spotifyLoading ? 'Loading...' : 'Set Song'}
                          </button>
                        </div>

                        <div className="keepsake-spotify-meta-inputs">
                          <input
                            type="text"
                            className="keepsake-input compact"
                            placeholder="Song title"
                            maxLength={60}
                            value={personalization.spotifyTrack.title}
                            onChange={(e) =>
                              updatePersonalization((prev) => ({
                                ...prev,
                                spotifyTrack: { ...prev.spotifyTrack, title: e.target.value },
                              }))
                            }
                          />
                          <input
                            type="text"
                            className="keepsake-input compact"
                            placeholder="Artist name"
                            maxLength={60}
                            value={personalization.spotifyTrack.artist}
                            onChange={(e) =>
                              updatePersonalization((prev) => ({
                                ...prev,
                                spotifyTrack: { ...prev.spotifyTrack, artist: e.target.value },
                              }))
                            }
                          />
                        </div>
                        {spotifyMessage && <span className="keepsake-helper-msg">{spotifyMessage}</span>}
                      </>
                    )}

                    <div className="keepsake-spotify-preview" data-testid="spotify-track-card">
                      <div className="spotify-art-wrap">
                        {personalization.spotifyTrack.artworkUrl && !artworkFailed ? (
                          <img
                            src={personalization.spotifyTrack.artworkUrl}
                            alt={`${personalization.spotifyTrack.title} album art`}
                            crossOrigin="anonymous"
                            onError={() => setArtworkFailed(true)}
                          />
                        ) : (
                          <div className="spotify-art-fallback" aria-hidden="true">
                            <Disc3 size={24} />
                          </div>
                        )}
                      </div>
                      <div className="spotify-track-info">
                        <strong>{personalization.spotifyTrack.title || 'Dedicated Song'}</strong>
                        <span>{personalization.spotifyTrack.artist || 'Spotify Dedication'}</span>
                        <div className="spotify-links-row">
                          <a
                            href={personalization.spotifyTrack.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="spotify-ext-link"
                          >
                            <span>Open on Spotify</span>
                            <ExternalLink size={12} />
                          </a>
                          {personalization.spotifyTrack.trackId && (
                            <button
                              type="button"
                              className="spotify-embed-toggle"
                              onClick={() => setShowSpotifyEmbed((v) => !v)}
                            >
                              {showSpotifyEmbed ? 'Hide player' : 'Preview player'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {showSpotifyEmbed && personalization.spotifyTrack.trackId && (
                      <iframe
                        title={`Spotify player for ${personalization.spotifyTrack.title}`}
                        className="spotify-embed-iframe"
                        src={`https://open.spotify.com/embed/track/${personalization.spotifyTrack.trackId}?utm_source=generator`}
                        height="80"
                        allow="encrypted-media"
                        loading="lazy"
                      />
                    )}
                  </div>
                </section>
              )}

              {/* PAGE 4: FINAL FRIENDSHIP KEEPSAKE */}
              {activePage === 3 && (
                <section className="keepsake-page keepsake-page-4" data-testid="keepsake-page-4">
                  <div className="keepsake-p4-banner">
                    <span className="keepsake-eyebrow">Final Friendship Keepsake</span>
                    <div className="keepsake-p4-seq">
                      <span>Edition {seqLabel}</span>
                      <span aria-hidden="true">•</span>
                      <span>Page 4 of 4</span>
                    </div>
                  </div>

                  <div className="keepsake-highlights-grid">
                    <div className="keepsake-highlight-tile">
                      <span className="highlight-label">✨ One Special Memory</span>
                      <p>{highlights.specialMemory}</p>
                    </div>
                    <div className="keepsake-highlight-tile">
                      <span className="highlight-label">🌟 Personal Wishes</span>
                      <p>{highlights.personalWish}</p>
                    </div>
                  </div>

                  <div className="keepsake-final-note-card">
                    <span className="highlight-label">💌 Final Friendship Message</span>
                    <p>{highlights.finalMessage}</p>
                  </div>

                  <div className="keepsake-p4-meta-row">
                    <a
                      href={personalization.spotifyTrack.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="keepsake-song-pill"
                    >
                      <Music size={13} />
                      <span>
                        {personalization.spotifyTrack.title} — {personalization.spotifyTrack.artist}
                      </span>
                      <ExternalLink size={11} />
                    </a>

                    <span className="keepsake-pill">
                      {activeMood.emoji} “{personalization.threeWordTag}”
                    </span>
                  </div>

                  <div className="keepsake-p4-footer-crest">
                    <div className="p4-emblem-col">
                      <CardEmblemArtwork emblemId={activeEmblem.id} size={34} />
                      <span className="p4-emblem-name">{activeEmblem.tagline}</span>
                    </div>

                    <div className="p4-signature-col">
                      {personalization.signatureDataUrl ? (
                        <img
                          src={personalization.signatureDataUrl}
                          alt={`${displayVisitorName}'s signature`}
                          className="p4-signature-img"
                        />
                      ) : (
                        <span className="p4-signature-cursive">{displayVisitorName}</span>
                      )}
                      <span className="p4-sign-caption">{displayVisitorName}&apos;s Mark</span>
                    </div>

                    <div
                      className="keepsake-wax-seal-badge small"
                      style={{ '--seal-tint': activeSeal.tint } as React.CSSProperties}
                      title={activeSeal.label}
                    >
                      <span className="seal-glyph">{activeSeal.monogram}</span>
                    </div>
                  </div>

                  <div className="keepsake-final-signoff">
                    {!ownerSigFailed && (
                      <img
                        src="/owner-signature.png"
                        alt={`${keepsakeOwner}'s handwritten signature`}
                        className="keepsake-owner-signature-img"
                        draggable={false}
                        onContextMenu={(e) => e.preventDefault()}
                        onError={() => setOwnerSigFailed(true)}
                      />
                    )}
                    <span className="card-signature-line">With love, {keepsakeOwner} 💛</span>
                    <span className="keepsake-final-stamp">
                      📅 {istMeta.date} • 🕒 {istMeta.time} • {seqLabel}
                    </span>
                  </div>
                </section>
              )}
            </div>
          </div>

          {/* Consistent 4-page Navigation + Export Controls */}
          <div className="keepsake-footer-bar">
            <div className="keepsake-page-nav" role="navigation" aria-label="Greeting card pages">
              <button
                type="button"
                className="keepsake-nav-btn"
                disabled={activePage === 0}
                aria-label="Previous greeting card page"
                onClick={() => goToPage((activePage - 1) as 0 | 1 | 2 | 3)}
              >
                <ChevronLeft size={16} />
                <span>Previous</span>
              </button>

              <div className="keepsake-page-tabs" role="tablist" aria-label="Card pages">
                {PAGE_LABELS.map((label, idx) => (
                  <button
                    key={label}
                    type="button"
                    role="tab"
                    aria-selected={activePage === idx}
                    aria-label={`Page ${idx + 1}: ${label}`}
                    data-testid={`keepsake-tab-${idx + 1}`}
                    className={`keepsake-page-dot ${activePage === idx ? 'is-active' : ''}`}
                    onClick={() => goToPage(idx as 0 | 1 | 2 | 3)}
                  >
                    {idx + 1}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="keepsake-nav-btn"
                disabled={activePage === 3}
                aria-label="Next greeting card page"
                onClick={() => goToPage((activePage + 1) as 0 | 1 | 2 | 3)}
              >
                <span>Next</span>
                <ChevronRight size={16} />
              </button>
            </div>

            <div className="card-primary-actions">
              {canExportPdf && (
                <button
                  type="button"
                  className="card-action-btn primary pdf-download-btn"
                  data-testid="owner-download-pdf-btn"
                  aria-label="Download Greeting Card as 4-page PDF"
                  disabled={exportingPdf}
                  onClick={() => void handleDownloadPdfCard()}
                >
                  <FileDown size={15} />
                  <span>{exportingPdf ? 'Preparing 4-Page PDF...' : 'Download Greeting Card (4-Page PDF)'}</span>
                </button>
              )}

              <button
                type="button"
                className="card-action-btn secondary"
                aria-label="Download greeting card as PNG"
                disabled={downloading}
                onClick={() => void handleDownloadCard()}
              >
                <Download size={15} />
                <span>{downloading ? 'Saving PNG...' : 'Save Page PNG'}</span>
              </button>

              <button
                type="button"
                className="card-action-btn secondary"
                aria-label="Share slam book link"
                onClick={() => void handleShare()}
              >
                <Share2 size={15} />
                <span>Share</span>
              </button>

              <button
                type="button"
                className="card-action-btn primary"
                aria-label="Back to my page"
                onClick={handleCloseModal}
              >
                <ArrowLeft size={15} />
                <span>Back to my page</span>
              </button>
            </div>

            {actionStatus && (
              <p className="card-action-status" role="status" aria-live="polite">
                {actionStatus}
              </p>
            )}
          </div>
        </div>

        {canExportPdf && (
          <div
            className="pdf-export-staging"
            aria-hidden="true"
            data-testid="pdf-export-staging"
            data-keepsake-theme={activePdfRecord.themeId}
            data-keepsake-typo={activePdfRecord.typographyId}
            data-keepsake-border={activePdfRecord.borderPatternIndex}
          >
            {/* PDF Page 1: Personalized Cover */}
            <div
              ref={(el) => {
                pdfPagesRef.current[0] = el;
              }}
              className="keepsake-paper-surface pdf-export-page"
              data-pdf-page="1"
            >
              <div className="keepsake-themed-border">
                <span className="keepsake-corner tl">✦</span>
                <span className="keepsake-corner tr">✦</span>
                <span className="keepsake-corner bl">✦</span>
                <span className="keepsake-corner br">✦</span>
              </div>
              <div className="keepsake-top-strip">
                <span className="keepsake-theme-badge">{activePdfTheme.label}</span>
                <span className="keepsake-identity-pill">{activePdfRecord.editionNumber} • Page 1 of 4</span>
              </div>
              <div className="pdf-page-body keepsake-page keepsake-page-1">
                <div className="keepsake-emblem-halo">
                  <CardEmblemArtwork emblemId={activePdfRecord.emblem.id} size={44} />
                  <span className="keepsake-emblem-caption">{activePdfRecord.emblem.label}</span>
                </div>
                <div className="keepsake-cover-titles">
                  <span className="keepsake-owner-kicker">
                    {keepsakeOwner}&apos;s Friendship Keepsake
                  </span>
                  <h2 className="keepsake-visitor-hero">{activePdfRecord.name}</h2>
                  <span className="keepsake-edition-sub">
                    {activePdfRecord.editionNumber} • {activePdfTheme.borderStyleLabel}
                  </span>
                </div>
                <div className="keepsake-polaroid-frame">
                  <div className="keepsake-washi-tape" />
                  <div className="keepsake-polaroid-photo-wrap">
                    {!coverImgFailed ? (
                      <img src={coverPhotoUrl} alt="" className="card-cover-photo" />
                    ) : (
                      <div className="card-photo-fallback">{keepsakeOwner}</div>
                    )}
                  </div>
                </div>
                <div className="keepsake-timestamp-card">
                  <span className="keepsake-time-chip">📅 {activePdfRecord.timestamp.date}</span>
                  <span className="keepsake-time-chip">🕒 {activePdfRecord.timestamp.time}</span>
                </div>
                <div className="keepsake-cover-tags">
                  <span className="keepsake-pill">
                    {activePdfRecord.mood.emoji} {activePdfRecord.mood.label}
                  </span>
                  <span className="keepsake-pill">“{activePdfRecord.threeWords}”</span>
                </div>
                <FriendshipIllustrationDivider variant={activePdfRecord.illustrationIndex} />
              </div>
            </div>

            {/* PDF Page 2: Heartfelt Thank You */}
            <div
              ref={(el) => {
                pdfPagesRef.current[1] = el;
              }}
              className="keepsake-paper-surface pdf-export-page"
              data-pdf-page="2"
            >
              <div className="keepsake-themed-border">
                <span className="keepsake-corner tl">✦</span>
                <span className="keepsake-corner tr">✦</span>
                <span className="keepsake-corner bl">✦</span>
                <span className="keepsake-corner br">✦</span>
              </div>
              <div className="keepsake-top-strip">
                <span className="keepsake-theme-badge">{activePdfTheme.label}</span>
                <span className="keepsake-identity-pill">{activePdfRecord.editionNumber} • Page 2 of 4</span>
              </div>
              <div className="pdf-page-body keepsake-page keepsake-page-2">
                <div className="keepsake-p2-banner">
                  <CardEmblemArtwork emblemId={activePdfRecord.emblem.id} size={32} />
                  <span className="keepsake-eyebrow">A Heartfelt Thank You</span>
                  <Heart size={16} className="keepsake-inline-heart" />
                </div>
                <h2 className="card-dear-heading">Dear {activePdfRecord.name},</h2>
                <div className="keepsake-appreciation-box">
                  <p>
                    Thank you sincerely for taking the time to open these pages and share a true
                    piece of your heart in my Slam Book.
                  </p>
                  <p>
                    Your honesty, smiles, and presence mean more to me than simple words can carry —
                    every line you wrote makes this collection priceless.
                  </p>
                </div>
                <FriendshipIllustrationDivider variant={activePdfRecord.illustrationIndex + 1} />
                <div className="keepsake-quote-card">
                  <span className="keepsake-quote-style-tag">✨ {activePdfRecord.quoteStyle.label}</span>
                  <blockquote className="card-quote-block">
                    <span className="card-quote-mark open">&ldquo;</span>
                    <p>{activePdfRecord.quoteText}</p>
                    <span className="card-quote-mark close">&rdquo;</span>
                  </blockquote>
                </div>
                <div className="keepsake-seal-closing-row">
                  <div
                    className="keepsake-wax-seal-badge"
                    style={{ '--seal-tint': activePdfRecord.waxSeal.tint } as React.CSSProperties}
                  >
                    <span className="seal-glyph">{activePdfRecord.waxSeal.monogram}</span>
                  </div>
                  <div className="keepsake-closing-copy">
                    <p className="card-thankyou-note">{CARD_THANK_YOU}</p>
                    {!ownerSigFailed && (
                      <img
                        src="/owner-signature.png"
                        alt=""
                        className="keepsake-owner-signature-img"
                      />
                    )}
                    <span className="card-signature-line">With love, {keepsakeOwner} 💛</span>
                  </div>
                </div>
              </div>
            </div>

            {/* PDF Page 3: Interactive Friendship Identity & Spotify Dedication */}
            <div
              ref={(el) => {
                pdfPagesRef.current[2] = el;
              }}
              className="keepsake-paper-surface pdf-export-page"
              data-pdf-page="3"
            >
              <div className="keepsake-themed-border">
                <span className="keepsake-corner tl">✦</span>
                <span className="keepsake-corner tr">✦</span>
                <span className="keepsake-corner bl">✦</span>
                <span className="keepsake-corner br">✦</span>
              </div>
              <div className="keepsake-top-strip">
                <span className="keepsake-theme-badge">{activePdfTheme.label}</span>
                <span className="keepsake-identity-pill">{activePdfRecord.editionNumber} • Page 3 of 4</span>
              </div>
              <div className="pdf-page-body keepsake-page keepsake-page-3">
                <div className="keepsake-p3-header">
                  <span className="keepsake-eyebrow">Interactive Friendship Keepsake</span>
                  <p className="keepsake-p3-sub">
                    {activePdfRecord.name}&apos;s personalized emblem, stamp, signature &amp; song
                  </p>
                </div>
                <div className="pdf-p3-grid">
                  <div className="keepsake-control-group">
                    <span className="keepsake-control-label">Friendship Emblem</span>
                    <div className="pdf-p3-val-row">
                      <CardEmblemArtwork emblemId={activePdfRecord.emblem.id} size={24} />
                      <strong>{activePdfRecord.emblem.label}</strong>
                    </div>
                  </div>
                  <div className="keepsake-control-group">
                    <span className="keepsake-control-label">Mood &amp; Wax Seal</span>
                    <div className="pdf-p3-val-row">
                      <span>
                        {activePdfRecord.mood.emoji} {activePdfRecord.mood.label}
                      </span>
                      <span>
                        • {activePdfRecord.waxSeal.emoji} {activePdfRecord.waxSeal.label}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="keepsake-control-group">
                  <span className="keepsake-control-label">Three Words &amp; Quote Style</span>
                  <strong className="pdf-tag-val">“{activePdfRecord.threeWords}”</strong>
                  <p className="pdf-quote-mini">
                    [{activePdfRecord.quoteStyle.label}] &ldquo;{activePdfRecord.quoteText}&rdquo;
                  </p>
                </div>
                <div className="keepsake-control-group">
                  <span className="keepsake-control-label">Visitor Handwritten Signature</span>
                  <div className="pdf-visitor-sig-box">
                    {activePdfRecord.signatureDataUrl ? (
                      <img
                        src={activePdfRecord.signatureDataUrl}
                        alt=""
                        className="p4-signature-img"
                      />
                    ) : (
                      <span className="p4-signature-cursive">{activePdfRecord.name}</span>
                    )}
                  </div>
                </div>
                <div className="keepsake-control-group keepsake-spotify-box">
                  <span className="keepsake-control-label">
                    <Music size={13} />
                    <span>Spotify Friendship Song Dedication</span>
                  </span>
                  <div className="keepsake-spotify-preview">
                    <div className="spotify-art-wrap">
                      {activePdfRecord.spotifyTrack.artworkUrl && !artworkFailed ? (
                        <img
                          src={activePdfRecord.spotifyTrack.artworkUrl}
                          alt=""
                          crossOrigin="anonymous"
                        />
                      ) : (
                        <div className="spotify-art-fallback">
                          <Disc3 size={24} />
                        </div>
                      )}
                    </div>
                    <div className="spotify-track-info">
                      <strong>{activePdfRecord.spotifyTrack.title}</strong>
                      <span>
                        {activePdfRecord.spotifyTrack.artist}
                        {activePdfRecord.spotifyTrack.language
                          ? ` • ${activePdfRecord.spotifyTrack.language}`
                          : ''}
                      </span>
                      <a
                        href={activePdfRecord.spotifyTrack.url}
                        className="spotify-ext-link"
                        data-pdf-spotify-link
                      >
                        <span>Open on Spotify ({activePdfRecord.spotifyTrack.url})</span>
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* PDF Page 4: Final Friendship Memory Page */}
            <div
              ref={(el) => {
                pdfPagesRef.current[3] = el;
              }}
              className="keepsake-paper-surface pdf-export-page"
              data-pdf-page="4"
            >
              <div className="keepsake-themed-border">
                <span className="keepsake-corner tl">✦</span>
                <span className="keepsake-corner tr">✦</span>
                <span className="keepsake-corner bl">✦</span>
                <span className="keepsake-corner br">✦</span>
              </div>
              <div className="keepsake-top-strip">
                <span className="keepsake-theme-badge">{activePdfTheme.label}</span>
                <span className="keepsake-identity-pill">{activePdfRecord.editionNumber} • Page 4 of 4</span>
              </div>
              <div className="pdf-page-body keepsake-page keepsake-page-4">
                <div className="keepsake-p4-banner">
                  <span className="keepsake-eyebrow">Final Friendship Keepsake</span>
                  <div className="keepsake-p4-seq">
                    <span className="keepsake-p4-edition">Edition {activePdfRecord.editionNumber}</span>
                    <span className="keepsake-p4-sep" aria-hidden="true">•</span>
                    <span className="keepsake-p4-pagecount">Page 4 of 4</span>
                  </div>
                </div>
                <div className="keepsake-highlights-grid">
                  <div className="keepsake-highlight-tile">
                    <span className="highlight-label">✨ One Special Memory</span>
                    <p>{activePdfRecord.specialMemory}</p>
                  </div>
                  <div className="keepsake-highlight-tile">
                    <span className="highlight-label">🌟 Personal Wishes</span>
                    <p>{activePdfRecord.personalWishes}</p>
                  </div>
                </div>
                <div className="keepsake-final-note-card">
                  <span className="highlight-label">💌 Final Friendship Message</span>
                  <p>{activePdfRecord.finalMessage}</p>
                </div>
                <div className="keepsake-p4-meta-row">
                  <a
                    href={activePdfRecord.spotifyTrack.url}
                    className="keepsake-song-pill"
                    data-pdf-spotify-link
                  >
                    <Music size={13} />
                    <span>
                      {activePdfRecord.spotifyTrack.title} — {activePdfRecord.spotifyTrack.artist}
                    </span>
                    <ExternalLink size={11} />
                  </a>
                  <span className="keepsake-pill">
                    {activePdfRecord.mood.emoji} “{activePdfRecord.threeWords}”
                  </span>
                </div>
                <div className="keepsake-p4-footer-crest">
                  <div className="p4-emblem-col">
                    <CardEmblemArtwork emblemId={activePdfRecord.emblem.id} size={34} />
                    <span className="p4-emblem-name">{activePdfRecord.emblem.tagline}</span>
                  </div>
                  <div className="p4-signature-col">
                    {activePdfRecord.signatureDataUrl ? (
                      <img
                        src={activePdfRecord.signatureDataUrl}
                        alt=""
                        className="p4-signature-img"
                      />
                    ) : (
                      <span className="p4-signature-cursive">{activePdfRecord.name}</span>
                    )}
                    <span className="p4-sign-caption">{activePdfRecord.name}&apos;s Mark</span>
                  </div>
                  <div
                    className="keepsake-wax-seal-badge small"
                    style={{ '--seal-tint': activePdfRecord.waxSeal.tint } as React.CSSProperties}
                  >
                    <span className="seal-glyph">{activePdfRecord.waxSeal.monogram}</span>
                  </div>
                </div>
                <div className="keepsake-final-signoff">
                  {!ownerSigFailed && (
                    <img
                      src="/owner-signature.png"
                      alt=""
                      className="keepsake-owner-signature-img"
                    />
                  )}
                  <span className="card-signature-line">With love, {keepsakeOwner} 💛</span>
                  <span className="keepsake-final-stamp">
                    📅 {activePdfRecord.timestamp.date} • 🕒 {activePdfRecord.timestamp.time} • {activePdfRecord.editionNumber}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {feedbackVisible && (
          <div
            className="card-feedback-strip"
            role="region"
            aria-label="Slam book feedback"
            data-testid="card-feedback-prompt"
          >
            <p className="card-feedback-question">How did you like this Slam Book?</p>
            {selectedFeedback ? (
              <p className="card-feedback-thanks" role="status" aria-live="polite">
                Thank you so much, {displayVisitorName}! 💛
              </p>
            ) : (
              <div className="card-feedback-options">
                {FEEDBACK_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="card-feedback-pill"
                    aria-label={`Rate slam book: ${opt.label}`}
                    onClick={() => {
                      soundEngine.playPageFlip(0.45);
                      setSelectedFeedback(opt.label);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
