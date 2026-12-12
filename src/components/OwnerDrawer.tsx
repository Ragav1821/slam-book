import React, { useState } from 'react';
import {
  Check,
  Copy,
  Film,
  ImagePlus,
  KeyRound,
  LogOut,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearOpeningVideo,
  updateOwnerSettings,
  uploadOpeningVideo,
} from '../api/client';
import { compressImageFile } from '../utils/image';
import type { CustomVideoInfo, OwnerPhoto, VisitorEntry } from '../types';

interface OwnerDrawerProps {
  isOpen: boolean;
  ownerName: string;
  ownerPhotos: OwnerPhoto[];
  customVideo: CustomVideoInfo;
  entries: VisitorEntry[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onDeleteEntry: (id: string) => Promise<void>;
  onLogoutOwner: () => void;
}

export const OwnerDrawer: React.FC<OwnerDrawerProps> = ({
  isOpen,
  ownerName,
  ownerPhotos,
  customVideo,
  entries,
  onClose,
  onRefresh,
  onDeleteEntry,
  onLogoutOwner,
}) => {
  const [nameInput, setNameInput] = useState(ownerName);
  const [photos, setPhotos] = useState<OwnerPhoto[]>(ownerPhotos);
  const [newPin, setNewPin] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  React.useEffect(() => {
    setNameInput(ownerName);
    setPhotos(ownerPhotos);
  }, [ownerName, ownerPhotos, isOpen]);

  if (!isOpen) return null;

  const handleAddOwnerPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await compressImageFile(file, 760, 0.82);
      setPhotos((prev) => [
        ...prev.slice(0, 3),
        { id: `owner-${Date.now()}`, url, caption: '' },
      ]);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to load photo.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg('');
    try {
      await updateOwnerSettings({
        ownerName: nameInput.trim() || ownerName,
        ownerPhotos: photos,
        newPin: newPin.trim().length >= 4 ? newPin.trim() : undefined,
      });
      setNewPin('');
      setStatusMsg('Settings saved!');
      await onRefresh();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSaving(true);
    setStatusMsg('Uploading opening video...');
    try {
      await uploadOpeningVideo(file);
      setStatusMsg('Custom opening video uploaded!');
      await onRefresh();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setSaving(false);
      e.target.value = '';
    }
  };

  const handleClearVideo = async () => {
    setSaving(true);
    try {
      await clearOpeningVideo();
      setStatusMsg('Switched back to built-in 3D green book animation.');
      await onRefresh();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Could not clear video.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopySecretLink = async () => {
    const url = `${window.location.origin}/?owner=1`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setStatusMsg(`Owner link: ${url}`);
    }
  };

  return (
    <div className="drawer-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <aside className="owner-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <span className="drawer-tag">Owner Mode</span>
            <h2>Slam Book Controls</h2>
          </div>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="Close settings">
            <X size={20} />
          </button>
        </div>

        <div className="drawer-scroll">
          <form className="drawer-section" onSubmit={handleSaveSettings}>
            <label className="drawer-field">
              <span>Owner Name (Book Title)</span>
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                maxLength={40}
                placeholder="Your name"
              />
            </label>

            <div className="drawer-field">
              <div className="field-top-row">
                <span>Page 1 Cover Photos ({photos.length}/4)</span>
                {photos.length < 4 && (
                  <label className="mini-upload-pill">
                    <ImagePlus size={14} />
                    <span>Add photo</span>
                    <input type="file" accept="image/*" hidden onChange={handleAddOwnerPhoto} />
                  </label>
                )}
              </div>

              <div className="owner-photos-editor">
                {photos.map((p, idx) => (
                  <div key={p.id} className="owner-photo-row">
                    <img src={p.url} alt={`Cover ${idx + 1}`} />
                    <input
                      type="text"
                      placeholder="Short caption..."
                      value={p.caption || ''}
                      maxLength={48}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPhotos((prev) =>
                          prev.map((item) => (item.id === p.id ? { ...item, caption: val } : item))
                        );
                      }}
                    />
                    <button
                      type="button"
                      className="photo-del-btn"
                      onClick={() => setPhotos((prev) => prev.filter((item) => item.id !== p.id))}
                      aria-label="Remove cover photo"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <label className="drawer-field">
              <span>
                <KeyRound size={14} style={{ display: 'inline', verticalAlign: '-2px' }} /> Change Owner PIN (optional, min 4 chars)
              </span>
              <input
                type="password"
                inputMode="numeric"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                placeholder="Leave blank to keep current PIN"
                maxLength={16}
              />
            </label>

            <button type="submit" className="drawer-primary-btn" disabled={saving}>
              {saving ? 'Saving...' : 'Save Owner Settings'}
            </button>
          </form>

          <div className="drawer-section">
            <h3>
              <Film size={15} /> Opening Alpha-Video (Optional)
            </h3>
            <p className="drawer-help">
              Supply a transparent WebM (VP9 alpha for Chrome) or HEVC .mov (Safari) to play once on
              login, or use the built-in 3D green leather book animation.
            </p>
            <div className="video-status-row">
              <span>
                Active:{' '}
                <strong>
                  {customVideo.available
                    ? [
                        customVideo.webmUrl ? 'WebM' : '',
                        customVideo.movUrl ? 'MOV' : '',
                        customVideo.mp4Url ? 'MP4' : '',
                      ]
                        .filter(Boolean)
                        .join(' + ')
                    : 'Built-in 3D CSS/Canvas Book'}
                </strong>
              </span>
            </div>
            <div className="drawer-btn-row">
              <label className="drawer-secondary-btn">
                Upload .webm / .mov
                <input
                  type="file"
                  accept=".webm,.mov,.mp4,video/webm,video/quicktime,video/mp4"
                  hidden
                  onChange={handleVideoUpload}
                />
              </label>
              {customVideo.available && (
                <button type="button" className="drawer-secondary-btn danger" onClick={handleClearVideo}>
                  Use 3D Book
                </button>
              )}
            </div>
          </div>

          <div className="drawer-section">
            <h3>Entries ({entries.length})</h3>
            {entries.length === 0 ? (
              <p className="drawer-help">No friends have signed yet.</p>
            ) : (
              <ul className="owner-entry-list">
                {entries.map((entry, idx) => (
                  <li key={entry.id}>
                    <div>
                      <strong>
                        #{idx + 1} {entry.name}
                      </strong>
                      <span>
                        {entry.nickname ? `"${entry.nickname}" • ` : ''}
                        {entry.pageCount}p • {entry.locked ? 'Locked' : 'Draft'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="photo-del-btn"
                      title={`Delete ${entry.name}`}
                      onClick={() => onDeleteEntry(entry.id)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {statusMsg && <div className="drawer-toast">{statusMsg}</div>}

          <div className="drawer-footer-actions">
            <button type="button" className="drawer-secondary-btn" onClick={handleCopySecretLink}>
              {copiedLink ? <Check size={15} /> : <Copy size={15} />}
              <span>{copiedLink ? 'Copied Owner Link!' : 'Copy Owner Link'}</span>
            </button>

            <button type="button" className="drawer-secondary-btn danger" onClick={onLogoutOwner}>
              <LogOut size={15} />
              <span>Exit Owner Mode</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
};
