import type {
  BackgroundSyncPolicy,
  LogLevel,
  QueuedFileItem,
  RateLimitInfo,
  TaskStatus,
} from '../core/types';

export type UploadMethodId = 'legacy_default' | 'github_batch_octokit_net';

export interface UploadProviderCapabilities {
  supportsMultiFile: boolean;
  supportsFolderHierarchy: boolean;
  supportsPauseResume: boolean;
  supportsBackgroundRecovery: boolean;
  supportsDryRun: boolean;
  supportsUtf8TextBlobs: boolean;
  supportsBase64Blobs: boolean;
  supportsDirectStreamingBlobApi: boolean;
  singleFileHardLimitBytes: number;
  recommendedBatchTargetBytes: number;
}

export interface UploadMethodDescriptor {
  id: UploadMethodId;
  displayName: string;
  shortLabel: string;
  description: string;
  runtimeNote: string;
  isDefault: boolean;
  capabilities: UploadProviderCapabilities;
}

export interface LfsCandidateFile {
  path: string;
  size: number;
  recommendedPattern: string;
}

export interface LfsAdvisoryReport {
  totalFiles: number;
  eligibleRegularGitFiles: number;
  requiresLfsCount: number;
  totalBatchBytes: number;
  withinRegularGitBlobLimits: boolean;
  lfsCandidates: LfsCandidateFile[];
}

export interface OctokitBatchFileRecord {
  id: string;
  name: string;
  finalPath: string;
  size: number;
  mimeType: string;
  nativeUri?: string;
  nativeSourceTreeUri?: string;
  nativeHasPersistablePermission?: boolean;
  file?: File;
  status: 'ready' | 'uploading' | 'success' | 'error' | 'paused' | 'cancelled';
  encodingUsed?: 'utf-8' | 'base64';
  blobSha?: string;
  checksumSha256?: string;
  bytesUploaded: number;
  retryCount: number;
  requiresGitLfs?: boolean;
  message: string;
}

export interface OctokitBatchTask {
  id: string;
  methodId: UploadMethodId;
  owner: string;
  repo: string;
  branch: string;
  commitMessage: string;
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
  expectedParentSha?: string;
  commitSha?: string;
  commitUrl?: string;
  errorMessage?: string;
  errorCode?: string;
  retryCount: number;
  speedBytesPerSec?: number;
  etaSeconds?: number;
  remoteVerified?: boolean;
  wasRecoveredFromInterruption?: boolean;
  executionMode?: 'web_worker_loop' | 'android_foreground_service' | 'android_workmanager';
  lfsReport?: LfsAdvisoryReport;
}

export interface OctokitBatchStartRequest {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  commitMessage: string;
  forcePush: boolean;
  isDryRun: boolean;
  policy: BackgroundSyncPolicy;
  files: QueuedFileItem[];
}

export interface OctokitBatchCallbacks {
  onTaskUpdated: (task: OctokitBatchTask) => void;
  onFileUpdated: (
    taskId: string,
    fileId: string,
    patch: Partial<QueuedFileItem>
  ) => void;
  onProgress?: (percent: number, phase: string) => void;
  onLog?: (message: string, level: LogLevel) => void;
  onRateLimit?: (info: RateLimitInfo) => void;
  onCompleted?: (result: {
    task: OctokitBatchTask;
    commitSha: string;
    commitUrl: string;
    uploadedCount: number;
    remoteVerified: boolean;
  }) => void;
}

export interface IGitHubUploadProvider {
  readonly descriptor: UploadMethodDescriptor;
  evaluateBatch(files: QueuedFileItem[]): LfsAdvisoryReport;
  startUpload(
    request: OctokitBatchStartRequest,
    callbacks: OctokitBatchCallbacks
  ): Promise<OctokitBatchTask>;
  pauseTask(taskId: string): Promise<boolean>;
  resumeTask(
    taskId: string,
    token: string,
    policy: BackgroundSyncPolicy,
    callbacks: OctokitBatchCallbacks,
    fallbackFiles?: QueuedFileItem[]
  ): Promise<boolean>;
  retryTask(
    taskId: string,
    token: string,
    policy: BackgroundSyncPolicy,
    callbacks: OctokitBatchCallbacks,
    fallbackFiles?: QueuedFileItem[]
  ): Promise<boolean>;
  cancelTask(taskId: string): Promise<boolean>;
  loadTasks(): Promise<OctokitBatchTask[]>;
  clearFinishedTasks(): Promise<void>;
}
