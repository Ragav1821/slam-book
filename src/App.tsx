import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  KeyRound,
  LogOut,
  Settings,
  ShieldCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  deleteVisitorEntry,
  enterVisitor,
  fetchBook,
  fetchGalleryManifest,
  getSavedOwnerToken,
  getSavedVisitorName,
  getSavedVisitorToken,
  loginOwner,
  logoutVisitorSession,
  setSavedOwnerToken,
  setSavedVisitorName,
  verifyOwnerSession,
} from './api/client';
import { soundEngine } from './audio/soundEngine';
import { OpeningSequence } from './components/OpeningSequence';
import { OwnerDrawer } from './components/OwnerDrawer';
import { SlamBook } from './components/SlamBook';
import { WelcomeIntro } from './components/WelcomeIntro';
import { SLAM_BOOK_CONFIG } from './config';
import type { BookResponse, OwnerPhoto } from './types';

type FlowStage = 'intro' | 'login' | 'nickname' | 'opening' | 'book';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function App() {
  const [book, setBook] = useState<BookResponse | null>(null);
  const [manifestPhotos, setManifestPhotos] = useState<OwnerPhoto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [stage, setStage] = useState<FlowStage>('intro');
  const [nameInput, setNameInput] = useState(() => getSavedVisitorName());
  const [visitorName, setVisitorName] = useState('');
  const [nicknameInput, setNicknameInput] = useState('');
  const [entering, setEntering] = useState(false);
  const [entryError, setEntryError] = useState('');
  const [returningNotice, setReturningNotice] = useState<string>('');
  const [noticeFading, setNoticeFading] = useState(false);

  const [muted, setMuted] = useState(() => soundEngine.isMuted());

  const [showPinModal, setShowPinModal] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinLoading, setPinLoading] = useState(false);
  const [showOwnerDrawer, setShowOwnerDrawer] = useState(false);

  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [securityNotice, setSecurityNotice] = useState('');
  const [privacyShield, setPrivacyShield] = useState(false);

  const refreshBook = useCallback(async () => {
    try {
      const data = await fetchBook();
      setBook(data);
      if (data.ownerPhotos.length === 0) {
        const manifest = await fetchGalleryManifest();
        setManifestPhotos(manifest);
      }
      setLoadError('');
      return data;
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach slam book server.');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const init = async () => {
      const params = new URLSearchParams(window.location.search);
      const wantsOwner =
        params.has('owner') || window.location.hash.toLowerCase().includes('owner');
      const urlPin = params.get('ownerPin');

      if (urlPin) {
        try {
          await loginOwner(urlPin);
          window.history.replaceState({}, '', window.location.pathname);
        } catch {
          setShowPinModal(true);
        }
      } else if (getSavedOwnerToken()) {
        await verifyOwnerSession();
      }

      const data = await refreshBook();
      if (data?.isOwner) {
        setStage('book');
      } else if (wantsOwner) {
        setStage('login');
        setShowPinModal(true);
      } else if (data?.activeVisitorId && getSavedVisitorToken()) {
        const selfEntry = data.entries.find((e) => e.id === data.activeVisitorId);
        if (selfEntry) {
          setVisitorName(selfEntry.name);
          setNameInput(selfEntry.name);
          setStage('book');
        }
      }
    };

    void init();
  }, [refreshBook]);

  // Show welcome-back toast only during intro, auto-dismiss after ~3s
  useEffect(() => {
    if (stage !== 'opening' || !returningNotice) return;
    setNoticeFading(false);
    const fadeTimer = window.setTimeout(() => setNoticeFading(true), 2550);
    const clearTimer = window.setTimeout(() => {
      setReturningNotice('');
      setNoticeFading(false);
    }, 3050);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(clearTimer);
    };
  }, [stage, returningNotice]);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  useEffect(() => {
    let noticeTimer: number | undefined;
    let shieldTimer: number | undefined;

    const flashNotice = (msg: string, withShield = false) => {
      setSecurityNotice(msg);
      if (noticeTimer) window.clearTimeout(noticeTimer);
      noticeTimer = window.setTimeout(() => setSecurityNotice(''), 2000);

      if (withShield) {
        setPrivacyShield(true);
        if (shieldTimer) window.clearTimeout(shieldTimer);
        shieldTimer = window.setTimeout(() => setPrivacyShield(false), 1400);
      }
    };

    const blockClipboard = (e: ClipboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      flashNotice('Copy, cut & paste are disabled.');
    };

    const blockContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const blockDragStart = (e: DragEvent) => {
      if (e.target instanceof HTMLImageElement) {
        e.preventDefault();
      }
    };

    const blockShortcuts = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;

      if (e.key === 'PrintScreen' || e.code === 'PrintScreen') {
        e.preventDefault();
        e.stopPropagation();
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText('').catch(() => undefined);
        }
        flashNotice('Screenshots are disabled in this slam book.', true);
        return;
      }

      if (e.metaKey && e.shiftKey && ['3', '4', '5', '6', 's'].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
        flashNotice('Screenshots are disabled in this slam book.', true);
        return;
      }

      if (mod && e.shiftKey && ['s', 'i', 'j', 'c'].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
        flashNotice('Screenshots & capture shortcuts are disabled.', key === 's');
        return;
      }

      if (mod && ['c', 'x', 'v'].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
        flashNotice('Copy, cut & paste are disabled.');
        return;
      }

      if (mod && ['p', 's', 'u'].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
        flashNotice('Saving & printing are disabled.', key === 'p' || key === 's');
      }
    };

    document.addEventListener('copy', blockClipboard, { capture: true });
    document.addEventListener('cut', blockClipboard, { capture: true });
    document.addEventListener('paste', blockClipboard, { capture: true });
    document.addEventListener('contextmenu', blockContextMenu, { capture: true });
    document.addEventListener('dragstart', blockDragStart, { capture: true });
    document.addEventListener('keydown', blockShortcuts, { capture: true });
    document.addEventListener('keyup', blockShortcuts, { capture: true });

    return () => {
      if (noticeTimer) window.clearTimeout(noticeTimer);
      if (shieldTimer) window.clearTimeout(shieldTimer);
      document.removeEventListener('copy', blockClipboard, { capture: true });
      document.removeEventListener('cut', blockClipboard, { capture: true });
      document.removeEventListener('paste', blockClipboard, { capture: true });
      document.removeEventListener('contextmenu', blockContextMenu, { capture: true });
      document.removeEventListener('dragstart', blockDragStart, { capture: true });
      document.removeEventListener('keydown', blockShortcuts, { capture: true });
      document.removeEventListener('keyup', blockShortcuts, { capture: true });
    };
  }, []);

  const handleToggleMute = () => {
    soundEngine.unlock();
    const next = soundEngine.toggleMute();
    setMuted(next);
  };

  const handleInstallClick = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const result = await installPrompt.userChoice;
    if (result.outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    soundEngine.unlock();

    const cleaned = nameInput.trim().replace(/\s+/g, ' ');
    if (!cleaned) {
      setEntryError('Please type your name to open the slam book.');
      return;
    }

    setEntryError('');
    setVisitorName(cleaned);
    setSavedVisitorName(cleaned);
    setNicknameInput('');
    setReturningNotice('');
    setStage('nickname');
  };

  const handleProceedToBook = async (skipNickname: boolean) => {
    soundEngine.unlock();
    if (entering) return;
    setEntering(true);
    setEntryError('');

    try {
      const nick = skipNickname ? '' : nicknameInput.trim();
      const res = await enterVisitor(visitorName, nick || undefined);
      setNoticeFading(false);
      if (res.returning && res.alreadyLocked) {
        setReturningNotice(`Welcome back, ${res.entry.name}! Here is your sealed page.`);
      } else if (res.returning) {
        setReturningNotice(`Welcome back, ${res.entry.name}! Continue writing your page.`);
      } else {
        setReturningNotice('');
      }
      await refreshBook();
      setStage('opening');
    } catch (err) {
      setEntryError(err instanceof Error ? err.message : 'Could not enter slam book.');
    } finally {
      setEntering(false);
    }
  };

  const handleOwnerLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    soundEngine.unlock();
    setPinLoading(true);
    setPinError('');

    try {
      await loginOwner(pinInput);
      setPinInput('');
      setShowPinModal(false);
      setVisitorName('');
      await refreshBook();
      setStage('opening');
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Invalid PIN.');
    } finally {
      setPinLoading(false);
    }
  };

  const handleOwnerLogout = async () => {
    setSavedOwnerToken(null);
    setShowOwnerDrawer(false);
    setVisitorName('');
    await refreshBook();
    setStage('login');
  };

  const handleSwitchVisitor = async () => {
    await logoutVisitorSession();
    setVisitorName('');
    setReturningNotice('');
    await refreshBook();
    setStage('login');
  };

  const handleDeleteEntry = async (id: string) => {
    await deleteVisitorEntry(id);
    await refreshBook();
  };

  const ownerName = book?.ownerName || SLAM_BOOK_CONFIG.ownerName;

  return (
    <div className={`app-shell ${stage === 'book' ? 'in-book' : ''}`}>
      <div className="ambient-desk-bg" aria-hidden="true" />

      <header className="top-chrome">
        <div className="top-chrome-left">
          {book?.isOwner && (
            <button
              type="button"
              className="chrome-pill owner-active-pill"
              onClick={() => setShowOwnerDrawer(true)}
            >
              <ShieldCheck size={15} />
              <span>Owner Mode</span>
              <Settings size={14} />
            </button>
          )}

          {!book?.isOwner && stage === 'book' && visitorName && (
            <button
              type="button"
              className="chrome-pill"
              onClick={() => void handleSwitchVisitor()}
              title="Switch visitor name"
            >
              <LogOut size={14} />
              <span>{visitorName}</span>
            </button>
          )}
        </div>

        <div className="top-chrome-right">
          {installPrompt && (
            <button
              type="button"
              className="chrome-pill install-pill"
              onClick={handleInstallClick}
            >
              <Download size={14} />
              <span>Install</span>
            </button>
          )}

          <button
            type="button"
            className={`mute-corner-btn ${muted ? 'is-muted' : ''}`}
            onClick={handleToggleMute}
            aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
            title={muted ? 'Unmute sounds' : 'Mute sounds'}
          >
            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
        </div>
      </header>

      <main className="main-stage">
        {loading ? (
          <div className="status-card">
            <div className="mini-book-loader" />
            <p>Opening {ownerName} Slam Book...</p>
          </div>
        ) : loadError && !book ? (
          <div className="status-card">
            <p>{loadError}</p>
            <button type="button" className="primary-gold-btn" onClick={() => void refreshBook()}>
              Try again
            </button>
          </div>
        ) : stage === 'intro' ? (
          <WelcomeIntro
            ownerName={ownerName}
            coverPhotoUrl={book?.ownerPhotos?.[0]?.url || SLAM_BOOK_CONFIG.ownerPhotoPath}
            galleryPhotos={book?.ownerPhotos?.length ? book.ownerPhotos : manifestPhotos}
            onBegin={() => setStage('login')}
            onOpenOwnerPin={() => {
              setPinError('');
              setShowPinModal(true);
            }}
          />
        ) : stage === 'login' ? (
          <section className="entry-screen">
            <div className="login-book-preview" aria-hidden="true">
              <div className="preview-leather-cover">
                <div className="preview-spine" />
                <div className="preview-frame">
                  <span className="preview-star">✦</span>
                  <div className="preview-title">
                    {ownerName}
                    <br />
                    Slam Book
                  </div>
                  <div className="preview-roll">{SLAM_BOOK_CONFIG.rollNo}</div>
                </div>
                <div className="preview-pages-edge" />
              </div>
            </div>

            <div className="glass-entry-card">
              <span className="entry-eyebrow">Digital Keepsake • {SLAM_BOOK_CONFIG.rollNo}</span>
              <h1>Sign {ownerName} Slam Book</h1>
              <p className="entry-subtitle">Type your first name to unlock &amp; open the book.</p>

              <form onSubmit={handleLoginSubmit} className="entry-form">
                <label className="sr-only" htmlFor="visitor-name-input">
                  Your name
                </label>
                <input
                  id="visitor-name-input"
                  type="text"
                  className="entry-input"
                  placeholder="Your name..."
                  value={nameInput}
                  onChange={(e) => {
                    setNameInput(e.target.value);
                    setEntryError('');
                  }}
                  maxLength={48}
                  autoComplete="given-name"
                  autoFocus
                />

                {entryError && <p className="form-error">{entryError}</p>}

                <button type="submit" className="primary-gold-btn">
                  Continue →
                </button>
              </form>

              <button
                type="button"
                className="owner-secret-trigger"
                onClick={() => {
                  setPinError('');
                  setShowPinModal(true);
                }}
              >
                <KeyRound size={13} />
                <span>Owner PIN</span>
              </button>
            </div>
          </section>
        ) : stage === 'nickname' ? (
          <section className="entry-screen">
            <div className="glass-entry-card nickname-card">
              <span className="entry-eyebrow">Just one quick thing</span>
              <h1 className="greeting-headline">
                Hii {visitorName}! 👋 Welcome to {ownerName}&apos;s slam book
              </h1>

              <form
                className="nickname-form-wrap"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleProceedToBook(false);
                }}
              >
                <label className="nickname-label" htmlFor="nickname-input">
                  What nickname comes to your mind for me?
                </label>
                <input
                  id="nickname-input"
                  type="text"
                  className="entry-input"
                  placeholder="e.g., Sunshine, Captain, Legend..."
                  value={nicknameInput}
                  onChange={(e) => setNicknameInput(e.target.value)}
                  maxLength={80}
                  autoFocus
                />

                {entryError && <p className="form-error">{entryError}</p>}

                <div className="nickname-actions">
                  <button
                    type="button"
                    className="skip-ghost-btn"
                    disabled={entering}
                    onClick={() => void handleProceedToBook(true)}
                  >
                    Skip
                  </button>
                  <button
                    type="submit"
                    className="primary-gold-btn"
                    disabled={entering}
                  >
                    {entering ? 'Opening...' : 'Open Slam Book 📖'}
                  </button>
                </div>
              </form>
            </div>
          </section>
        ) : stage === 'opening' && book ? (
          <div className="opening-with-toast">
            <div className="intro-toast-slot" aria-live="polite">
              {returningNotice && (
                <div
                  className={`returning-toast ${noticeFading ? 'is-fading' : ''}`}
                  role="status"
                >
                  <span>{returningNotice}</span>
                  <button
                    type="button"
                    aria-label="Dismiss notice"
                    onClick={() => setReturningNotice('')}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
            </div>
            <OpeningSequence
              ownerName={ownerName}
              customVideo={book.customVideo}
              onComplete={() => {
                setReturningNotice('');
                setNoticeFading(false);
                setStage('book');
              }}
            />
          </div>
        ) : (
          book && (
            <SlamBook
              ownerName={ownerName}
              ownerPhotos={book.ownerPhotos}
              galleryPhotos={book.ownerPhotos.length > 0 ? book.ownerPhotos : manifestPhotos}
              entries={book.entries}
              isOwner={book.isOwner}
              visitorName={visitorName}
              activeVisitorId={book.activeVisitorId}
              onEntriesUpdated={async () => {
                await refreshBook();
              }}
              onDeleteEntry={handleDeleteEntry}
            />
          )
        )}
      </main>

      {showPinModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setShowPinModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-icon-circle">
              <KeyRound size={22} />
            </div>
            <h3>Owner Mode</h3>
            <p>Enter the secret PIN to read all locked pages, photos, nicknames &amp; manage entries.</p>

            <form onSubmit={handleOwnerLoginSubmit} className="pin-modal-form">
              <input
                type="password"
                className="entry-input pin-input"
                placeholder="Enter owner password"
                value={pinInput}
                onChange={(e) => {
                  setPinInput(e.target.value);
                  setPinError('');
                }}
                autoFocus
              />
              {pinError && <p className="form-error">{pinError}</p>}
              <div className="modal-actions">
                <button
                  type="button"
                  className="modal-btn secondary"
                  onClick={() => setShowPinModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="modal-btn primary" disabled={pinLoading}>
                  {pinLoading ? 'Checking...' : 'Unlock Book'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {book?.isOwner && (
        <OwnerDrawer
          isOpen={showOwnerDrawer}
          ownerName={ownerName}
          ownerPhotos={book.ownerPhotos}
          customVideo={book.customVideo}
          entries={book.entries}
          onClose={() => setShowOwnerDrawer(false)}
          onRefresh={async () => {
            await refreshBook();
          }}
          onDeleteEntry={handleDeleteEntry}
          onLogoutOwner={handleOwnerLogout}
        />
      )}

      {securityNotice && (
        <div className="security-notice-toast" role="status" aria-live="polite">
          {securityNotice}
        </div>
      )}

      {privacyShield && (
        <div className="privacy-shield-overlay" aria-live="assertive">
          <div className="privacy-shield-card">
            <ShieldCheck size={32} />
            <strong>Protected Keepsake</strong>
            <p>Screenshots and copying are disabled to respect everyone&apos;s memories.</p>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
