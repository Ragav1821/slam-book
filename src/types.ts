export interface OwnerPhoto {
  id: string;
  url: string;
  caption?: string;
}

export interface CustomVideoInfo {
  available: boolean;
  webmUrl: string | null;
  movUrl: string | null;
  mp4Url: string | null;
}

export interface SlamPage {
  id: string;
  content: string;
  memory: string;
  callMe: string;
  wish: string;
  sticker: string;
}

export interface VisitorCardConfig {
  themeId?: string;
  emblemId?: string;
  emblem?: string;
  borderPatternIndex?: number;
  illustrationIndex?: number;
  typographyId?: string;
  quoteStyleId?: string;
  quoteStyle?: string;
  quoteIndex?: number;
  moodId?: string;
  mood?: string;
  sealId?: string;
  waxSeal?: string;
  threeWordTag?: string;
  threeWords?: string;
  signatureDataUrl?: string | null;
  spotifyTrack?: {
    trackId: string;
    url: string;
    title: string;
    artist: string;
    language?: string;
    note?: string;
    artworkUrl?: string;
  };
}

export interface VisitorEntry {
  id: string;
  name: string;
  nickname?: string | null;
  pages?: SlamPage[];
  cardConfig?: VisitorCardConfig | null;
  photo?: string | null;
  createdAt: string;
  locked: boolean;
  pageCount: number;
  canRead: boolean;
}

export interface TrashedVisitorEntry extends VisitorEntry {
  deletedAt: string;
  permanentDeletePending?: boolean;
  hasDeletedMedia?: boolean;
}

export interface BookResponse {
  ownerName: string;
  ownerPhotos: OwnerPhoto[];
  customVideo: CustomVideoInfo;
  isOwner: boolean;
  activeVisitorId: string | null;
  entries: VisitorEntry[];
}

export interface BackupRunInfo {
  id: string;
  backupType: string;
  triggerSource: string;
  status: string;
  storageBucket: string | null;
  storagePath: string | null;
  visitorsActiveCount: number;
  visitorsTrashedCount: number;
  mediaCount: number;
  archiveByteSize: number | null;
  archiveSha256: string | null;
  errorDetails: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface RestoreRunInfo {
  id: string;
  restoreSource: string;
  sourceFilename: string | null;
  archiveSha256: string | null;
  status: string;
  recordsRestored: number;
  recordsSkipped: number;
  mediaRestored: number;
  settingsUpdated: boolean;
  errorDetails: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface BackupRetentionPolicy {
  retentionDays: number;
  keepLatest: number;
  maxBackupBytes: number;
  encryptionConfigured: boolean;
}

export interface RestoreDryRunResult {
  dryRun: true;
  valid: boolean;
  summary: {
    backupId: string;
    backupCreatedAt: string;
    backupScope?: string;
    dataOnly?: boolean;
    includesEncryptedSecrets?: boolean;
    archiveSha256: string;
    archiveByteSize: number;
    totalVisitorsInArchive: number;
    visitorsToRestoreCount: number;
    visitorsSkippedCount: number;
    mediaToRestoreCount: number;
    mediaPhysicalUploadsCount: number;
    mediaSkippedCount: number;
    secretsStatus: string;
  };
  visitorsToRestore: Array<{
    id: string;
    name: string;
    locked: boolean;
    deletedAt: string | null;
    pageCount: number;
    hasPhoto: boolean;
  }>;
  visitorsSkipped: Array<{
    id: string;
    name: string;
    reason: string;
    message: string;
  }>;
  mediaToRestoreCount: number;
  mediaSkippedCount: number;
  secretsStatus: string;
  warnings: string[];
}

export interface RestoreExecuteResult {
  dryRun: false;
  restored: boolean;
  restoreRun: RestoreRunInfo;
  summary: RestoreDryRunResult['summary'] & {
    recordsRestored: number;
    recordsSkipped: number;
    mediaRestored: number;
    settingsUpdated: boolean;
  };
  skippedVisitors: Array<{ id: string; name: string; reason: string; message: string }>;
  warnings: string[];
}
