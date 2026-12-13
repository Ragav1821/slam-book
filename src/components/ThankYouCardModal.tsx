import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import { ArrowLeft, Download, Share2, Sparkles } from 'lucide-react';
import { soundEngine } from '../audio/soundEngine';
import { CARD_THANK_YOU, QUOTES } from '../constants/cardQuotes';

interface ThankYouCardModalProps {
  isOpen: boolean;
  visitorName: string;
  ownerName: string;
  coverPhotoUrl: string;
  celebrateOnOpen: boolean;
  allowFeedback?: boolean;
  onFeedbackShown?: () => void;
  onClose: () => void;
}

const FEEDBACK_OPTIONS = [
  { id: 'loved', label: '😍 Loved it!' },
  { id: 'sweet', label: '😊 Sweet' },
  { id: 'special', label: '🥰 Special' },
];

const PETAL_COUNT = 18;

function hashVisitorName(name: string): number {
  const normalized = name.trim();
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function sanitizeFilenameSegment(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'friend';
}

export const ThankYouCardModal: React.FC<ThankYouCardModalProps> = ({
  isOpen,
  visitorName,
  ownerName,
  coverPhotoUrl,
  celebrateOnOpen,
  allowFeedback = false,
  onFeedbackShown,
  onClose,
}) => {
  const [isOpened, setIsOpened] = useState(false);
  const [quoteOffset, setQuoteOffset] = useState(0);
  const [showPetals, setShowPetals] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [actionStatus, setActionStatus] = useState('');
  const [coverImgFailed, setCoverImgFailed] = useState(false);
  const [feedbackVisible, setFeedbackVisible] = useState(false);
  const [selectedFeedback, setSelectedFeedback] = useState<string | null>(null);

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  const openedSoundPlayedRef = useRef(false);
  const feedbackTriggeredRef = useRef(false);
  const onFeedbackShownRef = useRef(onFeedbackShown);
  onFeedbackShownRef.current = onFeedbackShown;
  const captureRef = useRef<HTMLDivElement | null>(null);
  const statusTimerRef = useRef<number | null>(null);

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

  const openCard = useCallback(() => {
    setIsOpened((prev) => {
      if (prev) return prev;
      if (!openedSoundPlayedRef.current) {
        openedSoundPlayedRef.current = true;
        soundEngine.playPageFlip(0.92);
      }
      return true;
    });
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setIsOpened(false);
      setShowPetals(false);
      setActionStatus('');
      setFeedbackVisible(false);
      setSelectedFeedback(null);
      openedSoundPlayedRef.current = false;
      feedbackTriggeredRef.current = false;
      return;
    }

    setQuoteOffset(0);
    setCoverImgFailed(false);
    setFeedbackVisible(false);
    setSelectedFeedback(null);
    openedSoundPlayedRef.current = false;
    feedbackTriggeredRef.current = false;

    if (prefersReducedMotion) {
      setIsOpened(true);
      setShowPetals(false);
      return;
    }

    setIsOpened(false);
    const autoOpenTimer = window.setTimeout(() => {
      openCard();
    }, 1500);

    let petalTimer: number | undefined;
    if (celebrateOnOpen) {
      setShowPetals(true);
      petalTimer = window.setTimeout(() => {
        setShowPetals(false);
      }, 2800);
    }

    return () => {
      window.clearTimeout(autoOpenTimer);
      if (petalTimer) window.clearTimeout(petalTimer);
    };
  }, [isOpen, celebrateOnOpen, prefersReducedMotion, openCard]);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !isOpened || !allowFeedback || feedbackTriggeredRef.current) return;
    const delayMs = prefersReducedMotion ? 160 : 650;
    const timer = window.setTimeout(() => {
      feedbackTriggeredRef.current = true;
      setFeedbackVisible(true);
      onFeedbackShownRef.current?.();
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [isOpen, isOpened, allowFeedback, prefersReducedMotion]);

  const baseQuoteIndex = useMemo(() => {
    if (QUOTES.length === 0) return 0;
    return hashVisitorName(visitorName) % QUOTES.length;
  }, [visitorName]);

  const activeQuote = useMemo(() => {
    if (QUOTES.length === 0) return '';
    return QUOTES[(baseQuoteIndex + quoteOffset) % QUOTES.length];
  }, [baseQuoteIndex, quoteOffset]);

  const petals = useMemo(
    () =>
      Array.from({ length: PETAL_COUNT }, (_, idx) => ({
        id: idx,
        left: `${((idx * 17 + 7) % 94) + 3}%`,
        delay: `${((idx * 130) % 900)}ms`,
        duration: `${2100 + ((idx * 230) % 900)}ms`,
        drift: `${(idx % 2 === 0 ? 1 : -1) * (18 + (idx % 5) * 9)}px`,
        variant: idx % 3,
      })),
    []
  );

  const handleCycleQuote = () => {
    if (QUOTES.length <= 1) return;
    setQuoteOffset((prev) => (prev + 1) % QUOTES.length);
  };

  const handleDownloadCard = async () => {
    if (!captureRef.current || downloading) return;
    setDownloading(true);
    try {
      let dataUrl: string;
      try {
        dataUrl = await toPng(captureRef.current, {
          pixelRatio: 2,
          cacheBust: false,
        });
      } catch {
        dataUrl = await toPng(captureRef.current, {
          pixelRatio: 2,
          cacheBust: false,
          skipFonts: true,
        });
      }

      const link = document.createElement('a');
      link.download = `slambook-card-${sanitizeFilenameSegment(visitorName)}.png`;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      link.remove();
      flashActionStatus('Card saved as PNG!');
    } catch {
      flashActionStatus('Could not render card image on this browser.');
    } finally {
      setDownloading(false);
    }
  };

  const handleShare = async () => {
    const shareUrl = window.location.origin;
    const shareData = {
      title: `${ownerName} Slam Book`,
      text: `I just signed ${ownerName}'s Slam Book!`,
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
      // Fallback status below
    }

    flashActionStatus(shareUrl);
  };

  if (!isOpen) return null;

  const displayVisitorName = visitorName.trim() || 'Friend';

  return (
    <div
      className="greeting-card-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Thank you greeting card"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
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
          className={`greeting-card-book ${isOpened ? 'is-open' : 'is-closed'} ${
            prefersReducedMotion ? 'is-reduced-motion' : ''
          }`}
        >
          {/* Inside greeting panel (capture target for PNG download) */}
          <div className="card-inside-shell">
            <div ref={captureRef} className="card-paper-face card-inside-capture">
              <div className="card-double-border" aria-hidden="true">
                <span className="card-corner tl">✦</span>
                <span className="card-corner tr">✦</span>
                <span className="card-corner bl">✦</span>
                <span className="card-corner br">✦</span>
              </div>

              <div className="card-inside-header">
                <span className="card-crest-rule" aria-hidden="true" />
                <span className="card-eyebrow-label">Keepsake Card</span>
                <span className="card-crest-rule" aria-hidden="true" />
              </div>

              <h2 className="card-dear-heading">Dear {displayVisitorName},</h2>

              <blockquote className="card-quote-block">
                <span className="card-quote-mark open" aria-hidden="true">
                  &ldquo;
                </span>
                <p>{activeQuote}</p>
                <span className="card-quote-mark close" aria-hidden="true">
                  &rdquo;
                </span>
              </blockquote>

              <p className="card-thankyou-note">{CARD_THANK_YOU}</p>

              <div className="card-signature-block">
                <span className="card-signature-line">With love, {ownerName} 💛</span>
              </div>
            </div>

            <div className="card-actions-panel">
              <button
                type="button"
                className="card-quote-cycle-btn"
                aria-label="Show another quote"
                onClick={handleCycleQuote}
              >
                <Sparkles size={14} />
                <span>Another quote ✨</span>
              </button>

              <div className="card-primary-actions">
                <button
                  type="button"
                  className="card-action-btn secondary"
                  aria-label="Download greeting card as PNG"
                  disabled={downloading}
                  onClick={() => void handleDownloadCard()}
                >
                  <Download size={16} />
                  <span>{downloading ? 'Saving...' : 'Download card'}</span>
                </button>

                <button
                  type="button"
                  className="card-action-btn secondary"
                  aria-label="Share slam book link"
                  onClick={() => void handleShare()}
                >
                  <Share2 size={16} />
                  <span>Share</span>
                </button>

                <button
                  type="button"
                  className="card-action-btn primary"
                  aria-label="Back to my page"
                  onClick={onClose}
                >
                  <ArrowLeft size={16} />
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

          {/* 3D Hinged Front Cover */}
          <div
            className="card-front-flap"
            role={!isOpened ? 'button' : undefined}
            tabIndex={!isOpened ? 0 : -1}
            aria-label={!isOpened ? 'Open thank you card' : undefined}
            aria-hidden={isOpened}
            onClick={() => {
              if (!isOpened) openCard();
            }}
            onKeyDown={(e) => {
              if (!isOpened && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                openCard();
              }
            }}
          >
            <div className="card-paper-face card-front-outer">
              <div className="card-double-border" aria-hidden="true">
                <span className="card-corner tl">✦</span>
                <span className="card-corner tr">✦</span>
                <span className="card-corner bl">✦</span>
                <span className="card-corner br">✦</span>
              </div>

              <span className="card-front-subtitle">For {displayVisitorName}</span>

              <div className="card-polaroid-frame">
                <div className="card-washi-tape" aria-hidden="true" />
                <div className="card-polaroid-photo-wrap">
                  {!coverImgFailed ? (
                    <img
                      src={coverPhotoUrl}
                      alt={`${ownerName} keepsake portrait`}
                      className="card-cover-photo"
                      draggable={false}
                      onContextMenu={(e) => e.preventDefault()}
                      onError={() => setCoverImgFailed(true)}
                    />
                  ) : (
                    <div className="card-photo-fallback">{ownerName}</div>
                  )}
                </div>
              </div>

              <div className="card-front-script">Thank You</div>
              <span className="card-tap-hint">Tap to open</span>
            </div>

            <div className="card-paper-face card-front-inner-back" aria-hidden="true">
              <div className="card-double-border">
                <span className="card-corner tl">✦</span>
                <span className="card-corner tr">✦</span>
                <span className="card-corner bl">✦</span>
                <span className="card-corner br">✦</span>
              </div>
              <div className="card-inner-left-emblem">
                <span className="card-monogram-seal">✦</span>
                <p>{CARD_THANK_YOU}</p>
              </div>
            </div>
          </div>
        </div>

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
