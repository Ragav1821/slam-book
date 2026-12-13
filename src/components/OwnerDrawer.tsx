import React, { useCallback, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CloudUpload,
  Copy,
  Download,
  Film,
  ImagePlus,
  KeyRound,
  LogOut,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  clearOpeningVideo,
  createCloudBackup,
  downloadCloudBackupZip,
  executeRestoreBackup,
  exportFreshBackupZip,
  fetchOwnerBackups,
  fetchOwnerTrash,
  permanentlyDeleteVisitorEntriesBulk,
  permanentlyDeleteVisitorEntry,
  restoreVisitorEntriesBulk,
  restoreVisitorEntry,
  updateOwnerSettings,
  uploadOpeningVideo,
  validateRestoreBackup,
} from '../api/client';
import { compressImageFile } from '../utils/image';
import type {
  BackupRetentionPolicy,
  BackupRunInfo,
  CustomVideoInfo,
  OwnerPhoto,
  RestoreDryRunResult,
  RestoreRunInfo,
  TrashedVisitorEntry,
  VisitorEntry,
} from '../types';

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

  const [trashedEntries, setTrashedEntries] = useState<TrashedVisitorEntry[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashBusy, setTrashBusy] = useState(false);
  const [selectedTrashIds, setSelectedTrashIds] = useState<string[]>([]);
  const [trashMessage, setTrashMessage] = useState('');
  const [trashError, setTrashError] = useState('');
  const [confirmPermanentTarget, setConfirmPermanentTarget] = useState<
    | { mode: 'single'; entry: TrashedVisitorEntry }
    | { mode: 'bulk'; ids: string[] }
    | null
  >(null);

  const [backupRuns, setBackupRuns] = useState<BackupRunInfo[]>([]);
  const [restoreRuns, setRestoreRuns] = useState<RestoreRunInfo[]>([]);
  const [retentionPolicy, setRetentionPolicy] = useState<BackupRetentionPolicy | null>(null);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupActionLabel, setBackupActionLabel] = useState('');
  const [backupMessage, setBackupMessage] = useState('');
  const [backupError, setBackupError] = useState('');
  const [selectedRestoreFile, setSelectedRestoreFile] = useState<File | null>(null);
  const [selectedCloudBackupId, setSelectedCloudBackupId] = useState<string | null>(null);
  const [decryptionKey, setDecryptionKey] = useState('');
  const [restoreSettingsFlag, setRestoreSettingsFlag] = useState(false);
  const [restoreSecretsFlag, setRestoreSecretsFlag] = useState(false);
  const [dryRunResult, setDryRunResult] = useState<RestoreDryRunResult | null>(null);
  const [confirmRestoreChecked, setConfirmRestoreChecked] = useState(false);
  const [confirmAuthReplaceChecked, setConfirmAuthReplaceChecked] = useState(false);

  const loadTrash = useCallback(async () => {
    setTrashLoading(true);
    try {
      const res = await fetchOwnerTrash();
      const list = Array.isArray(res.entries) ? res.entries : [];
      setTrashedEntries(list);
      setSelectedTrashIds((prev) => prev.filter((id) => list.some((item) => item.id === id)));
    } catch (err) {
      setTrashError(err instanceof Error ? err.message : 'Failed to load Trash.');
    } finally {
      setTrashLoading(false);
    }
  }, []);

  const loadBackups = useCallback(async () => {
    setBackupsLoading(true);
    try {
      const res = await fetchOwnerBackups();
      setBackupRuns(Array.isArray(res.backupRuns) ? res.backupRuns : []);
      setRestoreRuns(Array.isArray(res.restoreRuns) ? res.restoreRuns : []);
      setRetentionPolicy(res.policy || null);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Failed to load backup history.');
    } finally {
      setBackupsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    setNameInput(ownerName);
    setPhotos(ownerPhotos);
  }, [ownerName, ownerPhotos, isOpen]);

  React.useEffect(() => {
    if (!isOpen) {
      setConfirmPermanentTarget(null);
      setDryRunResult(null);
      setConfirmRestoreChecked(false);
      setConfirmAuthReplaceChecked(false);
      return;
    }
    void Promise.all([loadTrash(), loadBackups()]);
  }, [isOpen, entries, loadTrash, loadBackups]);

  if (!isOpen) return null;

    const cleanTime = (iso: string | null | undefined) => {
      if (!iso) return '—';
      try {
        return new Date(iso).toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
      } catch {
        return iso;
      }
    };

    const formatBytes = (bytes: number | null | undefined) => {
      const num = Number(bytes || 0);
      if (num <= 0) return '0 B';
      if (num < 1024) return `${num} B`;
      if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
      return `${(num / (1024 * 1024)).toFixed(2)} MB`;
    };

    const triggerBlobDownload = (blob: Blob, filename: string) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const handleCreateCloudBackup = async () => {
      if (backupBusy) return;
      setBackupBusy(true);
      setBackupActionLabel('Creating private cloud backup...');
      setBackupMessage('');
      setBackupError('');
      try {
        const res = await createCloudBackup();
        setBackupMessage(
          `Cloud backup ${res.backupRun.id.slice(0, 8)} completed (${res.backupRun.visitorsActiveCount} active, ${res.backupRun.visitorsTrashedCount} trash, ${res.backupRun.mediaCount} media).`
        );
        await loadBackups();
      } catch (err) {
        setBackupError(err instanceof Error ? err.message : 'Failed to create cloud backup.');
      } finally {
        setBackupBusy(false);
        setBackupActionLabel('');
      }
    };

    const handleExportFreshZip = async () => {
      if (backupBusy) return;
      setBackupBusy(true);
      setBackupActionLabel('Generating full ZIP backup...');
      setBackupMessage('');
      setBackupError('');
      try {
        const res = await exportFreshBackupZip();
        triggerBlobDownload(res.blob, res.filename);
        setBackupMessage(`Downloaded full backup (${res.filename}).`);
        await loadBackups();
      } catch (err) {
        setBackupError(err instanceof Error ? err.message : 'Failed to export backup ZIP.');
      } finally {
        setBackupBusy(false);
        setBackupActionLabel('');
      }
    };

    const handleDownloadStoredBackup = async (run: BackupRunInfo) => {
      if (backupBusy) return;
      setBackupBusy(true);
      setBackupActionLabel('Downloading backup archive...');
      setBackupMessage('');
      setBackupError('');
      try {
        const res = await downloadCloudBackupZip(run.id);
        triggerBlobDownload(res.blob, res.filename);
        setBackupMessage(`Downloaded cloud backup (${res.filename}).`);
      } catch (err) {
        setBackupError(err instanceof Error ? err.message : 'Failed to download backup archive.');
      } finally {
        setBackupBusy(false);
        setBackupActionLabel('');
      }
    };

    const handleValidateBackup = async (cloudBackupIdOverride: string | null = null) => {
      const targetCloudId = cloudBackupIdOverride ?? selectedCloudBackupId;
      if (backupBusy || (!selectedRestoreFile && !targetCloudId)) return;
      if (cloudBackupIdOverride) {
        setSelectedCloudBackupId(cloudBackupIdOverride);
        setSelectedRestoreFile(null);
      }
      setBackupBusy(true);
      setBackupActionLabel('Validating archive & computing dry run...');
      setBackupMessage('');
      setBackupError('');
      setDryRunResult(null);
      setConfirmRestoreChecked(false);
      setConfirmAuthReplaceChecked(false);
      try {
        const result = await validateRestoreBackup({
          file: cloudBackupIdOverride ? null : selectedRestoreFile,
          cloudBackupId: targetCloudId,
          decryptionKey: decryptionKey.trim() || undefined,
          restoreSettings: restoreSettingsFlag,
          restoreEncryptedSecrets: restoreSecretsFlag,
        });
        setDryRunResult(result);
        setBackupMessage(
          `Dry run passed: ${result.summary.visitorsToRestoreCount} visitor(s) ready to restore, ${result.summary.visitorsSkippedCount} skipped.`
        );
      } catch (err) {
        setBackupError(err instanceof Error ? err.message : 'Backup validation failed.');
      } finally {
        setBackupBusy(false);
        setBackupActionLabel('');
      }
    };

    const handleExecuteRestore = async () => {
      if (
        backupBusy ||
        !dryRunResult ||
        !confirmRestoreChecked ||
        (restoreSecretsFlag && !confirmAuthReplaceChecked)
      ) {
        return;
      }
      setBackupBusy(true);
      setBackupActionLabel('Restoring verified records and media...');
      setBackupMessage('');
      setBackupError('');
      try {
        const result = await executeRestoreBackup({
          file: selectedCloudBackupId ? null : selectedRestoreFile,
          cloudBackupId: selectedCloudBackupId,
          expectedArchiveSha256: dryRunResult.summary.archiveSha256,
          confirm: true,
          decryptionKey: decryptionKey.trim() || undefined,
          restoreSettings: restoreSettingsFlag,
          restoreEncryptedSecrets: restoreSecretsFlag,
          confirmReplaceAuthSecrets: restoreSecretsFlag ? confirmAuthReplaceChecked : false,
        });
        setDryRunResult(null);
        setConfirmRestoreChecked(false);
        setConfirmAuthReplaceChecked(false);
        setSelectedRestoreFile(null);
        setSelectedCloudBackupId(null);
        setBackupMessage(
          `Restore complete: ${result.summary.recordsRestored} visitor(s) restored, ${result.summary.recordsSkipped} duplicate(s) skipped, ${result.summary.mediaRestored} media asset(s) restored.`
        );
        await Promise.all([onRefresh(), loadTrash(), loadBackups()]);
      } catch (err) {
        setBackupError(err instanceof Error ? err.message : 'Backup restore failed.');
        await loadBackups().catch(() => undefined);
      } finally {
        setBackupBusy(false);
        setBackupActionLabel('');
      }
    };

  const formatTrashDate = (iso: string) => cleanTime(iso);

  const toggleTrashSelection = (id: string) => {
    setSelectedTrashIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllTrash = () => {
    if (selectedTrashIds.length === trashedEntries.length) {
      setSelectedTrashIds([]);
    } else {
      setSelectedTrashIds(trashedEntries.map((item) => item.id));
    }
  };

  const handleRestoreSingle = async (entry: TrashedVisitorEntry) => {
    if (trashBusy) return;
    setTrashBusy(true);
    setTrashMessage('');
    setTrashError('');
    try {
      await restoreVisitorEntry(entry.id);
      setTrashMessage(`Restored "${entry.name}" back to the slam book.`);
      await Promise.all([onRefresh(), loadTrash()]);
    } catch (err) {
      setTrashError(err instanceof Error ? err.message : `Could not restore "${entry.name}".`);
    } finally {
      setTrashBusy(false);
    }
  };

  const handleBulkRestore = async () => {
    if (trashBusy || selectedTrashIds.length === 0) return;
    setTrashBusy(true);
    setTrashMessage('');
    setTrashError('');
    try {
      const res = await restoreVisitorEntriesBulk(selectedTrashIds);
      const restoredCount = res.restored.length;
      const conflictCount = res.conflicts.length;
      if (restoredCount > 0) {
        setTrashMessage(
          `Restored ${restoredCount} ${restoredCount === 1 ? 'entry' : 'entries'} cleanly.`
        );
      }
      if (conflictCount > 0) {
        setTrashError(res.conflicts.map((c) => c.reason).join(' '));
      }
      await Promise.all([onRefresh(), loadTrash()]);
    } catch (err) {
      setTrashError(err instanceof Error ? err.message : 'Bulk restore failed.');
    } finally {
      setTrashBusy(false);
    }
  };

  const handleConfirmedPermanentDelete = async () => {
    if (!confirmPermanentTarget || trashBusy) return;
    setTrashBusy(true);
    setTrashMessage('');
    setTrashError('');
    try {
      if (confirmPermanentTarget.mode === 'single') {
        const target = confirmPermanentTarget.entry;
        await permanentlyDeleteVisitorEntry(target.id);
        setTrashMessage(`Permanently deleted "${target.name}" and associated media.`);
      } else {
        const res = await permanentlyDeleteVisitorEntriesBulk(confirmPermanentTarget.ids);
        if (res.deletedIds.length > 0) {
          setTrashMessage(
            `Permanently deleted ${res.deletedIds.length} ${
              res.deletedIds.length === 1 ? 'entry' : 'entries'
            }.`
          );
        }
        if (res.failed.length > 0) {
          setTrashError(
            `${res.failed.length} deletion(s) did not finish (${res.failed
              .map((f) => f.error)
              .join('; ')}). Retry safely from Trash.`
          );
        }
      }
      setConfirmPermanentTarget(null);
      await Promise.all([onRefresh(), loadTrash()]);
    } catch (err) {
      setConfirmPermanentTarget(null);
      await loadTrash();
      setTrashError(
        err instanceof Error
          ? `${err.message} Pending deletion state was preserved so you can safely retry.`
          : 'Permanent deletion failed; retry safely from Trash.'
      );
    } finally {
      setTrashBusy(false);
    }
  };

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
                value={newPin}
                onChange={(e) => setNewPin(e.target.value)}
                placeholder="Leave blank to keep current password"
                maxLength={32}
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
                      title={`Move ${entry.name} to Trash`}
                      onClick={async () => {
                        await onDeleteEntry(entry.id);
                        await loadTrash();
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="drawer-section trash-section" data-testid="owner-trash-section">
            <div className="field-top-row">
              <h3>
                <Trash2 size={15} /> Trash ({trashedEntries.length})
              </h3>
              {trashedEntries.length > 0 && (
                <button
                  type="button"
                  className="trash-select-all-btn"
                  onClick={toggleSelectAllTrash}
                  disabled={trashBusy}
                >
                  {selectedTrashIds.length === trashedEntries.length ? 'Clear selection' : 'Select all'}
                </button>
              )}
            </div>

            {trashedEntries.length > 0 && selectedTrashIds.length > 0 && (
              <div className="trash-bulk-bar">
                <button
                  type="button"
                  className="trash-restore-btn"
                  disabled={trashBusy}
                  onClick={() => void handleBulkRestore()}
                >
                  <RotateCcw size={14} />
                  <span>Restore selected ({selectedTrashIds.length})</span>
                </button>
                <button
                  type="button"
                  className="trash-perm-btn"
                  disabled={trashBusy}
                  onClick={() =>
                    setConfirmPermanentTarget({ mode: 'bulk', ids: [...selectedTrashIds] })
                  }
                >
                  <Trash2 size={14} />
                  <span>Delete selected</span>
                </button>
              </div>
            )}

            {confirmPermanentTarget && (
              <div className="trash-confirm-card" role="alertdialog" aria-label="Confirm permanent deletion">
                <div className="trash-confirm-head">
                  <AlertTriangle size={16} />
                  <strong>
                    {confirmPermanentTarget.mode === 'single'
                      ? `Permanently delete "${confirmPermanentTarget.entry.name}"?`
                      : `Permanently delete ${confirmPermanentTarget.ids.length} selected entries?`}
                  </strong>
                </div>
                <p>
                  This permanently erases their visitor records and uploaded photos from storage and cannot be
                  undone.
                </p>
                <div className="drawer-btn-row">
                  <button
                    type="button"
                    className="drawer-secondary-btn"
                    disabled={trashBusy}
                    onClick={() => setConfirmPermanentTarget(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="drawer-secondary-btn danger"
                    disabled={trashBusy}
                    onClick={() => void handleConfirmedPermanentDelete()}
                  >
                    {trashBusy ? 'Deleting...' : 'Confirm delete forever'}
                  </button>
                </div>
              </div>
            )}

            {trashMessage && <div className="trash-feedback success">{trashMessage}</div>}
            {trashError && <div className="trash-feedback error">{trashError}</div>}

            {trashLoading && trashedEntries.length === 0 ? (
              <p className="drawer-help">Loading Trash...</p>
            ) : trashedEntries.length === 0 ? (
              <p className="drawer-help">Trash is empty. Deleted entries remain recoverable here.</p>
            ) : (
              <ul className="owner-trash-list">
                {trashedEntries.map((item) => {
                  const isSelected = selectedTrashIds.includes(item.id);
                  return (
                    <li key={item.id} className={isSelected ? 'is-selected' : ''}>
                      <label className="trash-item-check">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleTrashSelection(item.id)}
                          aria-label={`Select ${item.name}`}
                        />
                        <div className="trash-item-meta">
                          <strong>{item.name}</strong>
                          <span>
                            Deleted {formatTrashDate(item.deletedAt)} • {item.pageCount}p
                            {item.photo ? ' • 📷' : ''}
                          </span>
                          {item.permanentDeletePending && (
                            <span className="trash-pending-flag">
                              {item.hasDeletedMedia
                                ? 'Partial delete — media deleted from storage; restore media from backup or retry delete'
                                : 'Deletion pending — retry delete forever or restore'}
                            </span>
                          )}
                        </div>
                      </label>
                      <div className="trash-item-actions">
                        <button
                          type="button"
                          className="trash-restore-btn compact"
                          title={
                            item.hasDeletedMedia
                              ? 'Recover missing media from backup before restoring'
                              : `Restore ${item.name}`
                          }
                          aria-label={`Restore ${item.name}`}
                          disabled={trashBusy || Boolean(item.hasDeletedMedia)}
                          onClick={() => void handleRestoreSingle(item)}
                        >
                          <RotateCcw size={13} />
                          <span>Restore</span>
                        </button>
                        <button
                          type="button"
                          className="trash-perm-btn compact"
                          title={`Permanently delete ${item.name}`}
                          aria-label={`Permanently delete ${item.name}`}
                          disabled={trashBusy}
                          onClick={() =>
                            setConfirmPermanentTarget({ mode: 'single', entry: item })
                          }
                        >
                          <Trash2 size={13} />
                          <span>Delete</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="drawer-section backup-section" data-testid="owner-backup-section">
            <div className="field-top-row">
              <h3>
                <Archive size={15} /> Backups & Restore
              </h3>
              {retentionPolicy && (
                <span className="backup-policy-badge">
                  Keep {retentionPolicy.keepLatest}+ • {retentionPolicy.retentionDays}d
                </span>
              )}
            </div>

            <div className="backup-actions-row">
              <button
                type="button"
                className="drawer-primary-btn compact"
                disabled={backupBusy}
                onClick={() => void handleCreateCloudBackup()}
              >
                <CloudUpload size={14} />
                <span>Create backup</span>
              </button>
              <button
                type="button"
                className="drawer-secondary-btn compact"
                disabled={backupBusy}
                onClick={() => void handleExportFreshZip()}
              >
                <Download size={14} />
                <span>Download backup ZIP</span>
              </button>
            </div>

            {backupActionLabel && <p className="drawer-help backup-progress">{backupActionLabel}</p>}
            {backupMessage && <div className="trash-feedback success">{backupMessage}</div>}
            {backupError && <div className="trash-feedback error">{backupError}</div>}

            <div className="backup-history-block">
              <div className="field-top-row">
                <span className="backup-subhead">Backup history</span>
                <button
                  type="button"
                  className="trash-select-all-btn"
                  disabled={backupsLoading || backupBusy}
                  onClick={() => void loadBackups()}
                >
                  Refresh
                </button>
              </div>
              {backupsLoading && backupRuns.length === 0 ? (
                <p className="drawer-help">Loading backup history...</p>
              ) : backupRuns.length === 0 ? (
                <p className="drawer-help">No backups recorded yet.</p>
              ) : (
                <ul className="backup-history-list">
                  {backupRuns.slice(0, 6).map((run) => (
                    <li key={run.id}>
                      <div className="backup-run-meta">
                        <div className="backup-run-top">
                          <strong>{run.backupType}</strong>
                          <span className={`backup-status-pill status-${run.status}`}>{run.status}</span>
                        </div>
                        <span>
                          {cleanTime(run.completedAt || run.startedAt)} • {run.visitorsActiveCount} active /{' '}
                          {run.visitorsTrashedCount} trash • {run.mediaCount} media •{' '}
                          {formatBytes(run.archiveByteSize)}
                        </span>
                        {run.archiveSha256 && (
                          <span className="backup-sha-line">
                            SHA-256: {run.archiveSha256.slice(0, 14)}…
                          </span>
                        )}
                        {run.errorDetails && (
                          <span className="backup-err-note">{run.errorDetails}</span>
                        )}
                      </div>
                      {run.status === 'completed' && run.storagePath && (
                        <div className="trash-item-actions">
                          <button
                            type="button"
                            className="trash-restore-btn compact"
                            disabled={backupBusy}
                            onClick={() => void handleDownloadStoredBackup(run)}
                          >
                            <Download size={12} />
                            <span>ZIP</span>
                          </button>
                          <button
                            type="button"
                            className="trash-restore-btn compact"
                            disabled={backupBusy}
                            onClick={() => void handleValidateBackup(run.id)}
                          >
                            <ShieldCheck size={12} />
                            <span>Validate</span>
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="backup-restore-box">
              <span className="backup-subhead">Validate & Restore from ZIP</span>
              <label className="mini-upload-pill backup-file-pill">
                <Upload size={14} />
                <span>{selectedRestoreFile ? selectedRestoreFile.name : 'Choose .zip backup file'}</span>
                <input
                  type="file"
                  accept=".zip,application/zip"
                  hidden
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    setSelectedRestoreFile(file);
                    setSelectedCloudBackupId(null);
                    setDryRunResult(null);
                    setConfirmRestoreChecked(false);
                    setBackupError('');
                    setBackupMessage('');
                  }}
                />
              </label>

              <label className="drawer-field">
                <span>Decryption key (optional, for secrets.enc.json)</span>
                <input
                  type="password"
                  value={decryptionKey}
                  placeholder="Uses server key if omitted"
                  onChange={(e) => setDecryptionKey(e.target.value)}
                />
              </label>

              <label className="backup-check-row">
                <input
                  type="checkbox"
                  checked={restoreSettingsFlag}
                  onChange={(e) => setRestoreSettingsFlag(e.target.checked)}
                />
                <span>Restore owner name & cover photos</span>
              </label>
              <label className="backup-check-row">
                <input
                  type="checkbox"
                  checked={restoreSecretsFlag}
                  onChange={(e) => setRestoreSecretsFlag(e.target.checked)}
                />
                <span>Restore encrypted PIN/HMAC secrets (requires key)</span>
              </label>

              <button
                type="button"
                className="drawer-secondary-btn compact"
                disabled={backupBusy || (!selectedRestoreFile && !selectedCloudBackupId)}
                onClick={() => void handleValidateBackup(null)}
              >
                <ShieldCheck size={14} />
                <span>Validate backup (dry run)</span>
              </button>

              {dryRunResult && (
                <div className="trash-confirm-card backup-dryrun-card" role="region" aria-label="Restore validation preview">
                  <div className="backup-run-top">
                    <strong>Dry-run validated</strong>
                    <span className="backup-status-pill status-completed">
                      {dryRunResult.summary.dataOnly ? 'Data-Only • SHA-256 OK' : 'Encrypted DR • SHA-256 OK'}
                    </span>
                  </div>
                  <p>
                    Will restore <strong>{dryRunResult.summary.visitorsToRestoreCount}</strong> visitor(s) and{' '}
                    <strong>{dryRunResult.summary.mediaToRestoreCount}</strong> media record(s).{' '}
                    <strong>{dryRunResult.summary.visitorsSkippedCount}</strong> duplicate(s) skipped safely.
                  </p>
                  {dryRunResult.warnings.length > 0 && (
                    <p className="backup-warn-note">{dryRunResult.warnings.join(' ')}</p>
                  )}
                  <label className="backup-check-row">
                    <input
                      type="checkbox"
                      checked={confirmRestoreChecked}
                      onChange={(e) => setConfirmRestoreChecked(e.target.checked)}
                    />
                    <span>I confirm restoring non-conflicting records into the live database</span>
                  </label>
                  {restoreSecretsFlag && (
                    <label className="backup-check-row">
                      <input
                        type="checkbox"
                        checked={confirmAuthReplaceChecked}
                        onChange={(e) => setConfirmAuthReplaceChecked(e.target.checked)}
                      />
                      <span>I explicitly authorize replacing existing PIN and HMAC authentication secrets</span>
                    </label>
                  )}
                  <button
                    type="button"
                    className="drawer-primary-btn compact"
                    disabled={
                      backupBusy ||
                      !confirmRestoreChecked ||
                      (restoreSecretsFlag && !confirmAuthReplaceChecked)
                    }
                    onClick={() => void handleExecuteRestore()}
                  >
                    <RotateCcw size={14} />
                    <span>{backupBusy ? 'Restoring...' : 'Confirm & execute restore'}</span>
                  </button>
                </div>
              )}

              {restoreRuns.length > 0 && (
                <p className="drawer-help">
                  Last restore: {restoreRuns[0].status} ({cleanTime(restoreRuns[0].completedAt || restoreRuns[0].startedAt)}) •{' '}
                  {restoreRuns[0].recordsRestored} restored, {restoreRuns[0].recordsSkipped} skipped
                </p>
              )}
            </div>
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
