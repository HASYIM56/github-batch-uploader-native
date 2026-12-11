export type FileStatus =
  | 'ready'
  | 'uploading'
  | 'success'
  | 'error'
  | 'paused'
  | 'cancelled';

export type UploadStage =
  | 'QUEUED'
  | 'VALIDATING'
  | 'STAGING'
  | 'UPLOADING'
  | 'COMMITTING'
  | 'VERIFYING'
  | 'SUCCEEDED'
  | 'RETRY_WAIT'
  | 'FAILED'
  | 'CANCELLED';

export type TransportMode = 'streaming_rest' | 'legacy_base64';

export type RepoVisibility = 'public' | 'private';

export type NavSection = 'workspace' | 'explorer' | 'history' | 'settings';

export type FileViewMode = 'list' | 'tree';

export type FileStatusFilter = 'all' | 'ready' | 'success' | 'error';

export type LogLevel = 'info' | 'success' | 'warn' | 'error';

export type AppThemeId = 'dark' | 'light' | 'crimson-oneui' | 'noir' | 'nocturne';

export interface ThemeVisualOptions {
  glow: boolean;
  glowIntensity: number;
  glass: boolean;
  reducedMotion: boolean;
}

export type TaskStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface QueuedFileItem {
  id: string;
  file?: File;
  nativeUri?: string;
  mimeType?: string;
  name: string;
  rawPath: string;
  hasRootFolder: boolean;
  finalPath: string;
  size: number;
  status: FileStatus;
  message: string;
  blobSha?: string;
  retryCount?: number;
  bytesUploaded?: number;
  stage?: UploadStage;
  checksumSha256?: string;
  errorCode?: string;
  isAdvisoryLarge?: boolean;
  nativeHasPersistablePermission?: boolean;
  nativeSourceTreeUri?: string;
}

export interface RepoInfo {
  owner: string;
  repo: string;
  branch: string;
  branchExists: boolean;
  isPrivate: boolean;
}

export interface RepoOption {
  fullName: string;
  defaultBranch: string;
  isPrivate: boolean;
}

export interface CommitHistoryItem {
  sha: string;
  message: string;
  repo: string;
  branch: string;
  count: number;
  time: string;
  url: string;
}

export interface LogEntry {
  id: string;
  time: string;
  type: LogLevel;
  message: string;
}

export interface RateLimitInfo {
  remaining: number | null;
  limit: number | null;
  resetEpoch: number | null;
}

export interface BackgroundSyncPolicy {
  wifiOnly: boolean;
  batterySaver: boolean;
  autoRetryOnReconnect: boolean;
  maxRetries: number;
  concurrency: number;
  useForegroundService: boolean;
  transportMode?: TransportMode;
}

export interface NetworkSnapshot {
  connected: boolean;
  connectionType: 'wifi' | 'cellular' | 'none' | 'unknown';
}

export interface BatterySnapshot {
  levelPercent: number;
  isCharging: boolean;
}

export interface BackgroundTask {
  id: string;
  owner: string;
  repo: string;
  branch: string;
  commitMessage: string;
  basePath: string;
  keepRootFolder: boolean;
  forcePush: boolean;
  isDryRun: boolean;
  status: TaskStatus;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  totalBytes: number;
  uploadedBytes: number;
  progressPercent: number;
  currentPhase: string;
  createdAt: number;
  updatedAt: number;
  commitSha?: string;
  commitUrl?: string;
  errorMessage?: string;
  retryCount: number;
  wasRecoveredFromInterruption?: boolean;
  filePaths?: string[];
  speedBytesPerSec?: number;
  etaSeconds?: number;
  remoteVerified?: boolean;
  transportMode?: TransportMode;
  errorCode?: string;
}

export interface DirectoryTreeNode {
  name: string;
  folders: Record<string, DirectoryTreeNode>;
  files: Array<{
    id: string;
    name: string;
    size: number;
    status: FileStatus;
  }>;
}
