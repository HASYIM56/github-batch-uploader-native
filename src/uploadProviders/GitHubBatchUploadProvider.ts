import type { BackgroundSyncPolicy, QueuedFileItem } from '../core/types';
import { isNativeAndroid } from '../native/capacitorBridge';
import type {
  IGitHubUploadProvider,
  LfsAdvisoryReport,
  OctokitBatchCallbacks,
  OctokitBatchStartRequest,
  OctokitBatchTask,
} from './IGitHubUploadProvider';
import {
  GitHubBackgroundWorker,
  octokitBackgroundWorker,
} from './GitHubBackgroundWorker';
import { GitHubUploadQueue, octokitUploadQueue } from './GitHubUploadQueue';
import {
  GitHubUploadStateStore,
  octokitUploadStateStore,
} from './GitHubUploadStateStore';
import { OctokitBatchUploadNative } from './OctokitNativeBridge';
import {
  OCTOKIT_NET_METHOD_DESCRIPTOR,
  uploadMethodResolver,
} from './UploadMethodResolver';

export class GitHubBatchUploadProvider implements IGitHubUploadProvider {
  readonly descriptor = OCTOKIT_NET_METHOD_DESCRIPTOR;

  constructor(
    private readonly queue: GitHubUploadQueue = octokitUploadQueue,
    private readonly worker: GitHubBackgroundWorker = octokitBackgroundWorker,
    private readonly stateStore: GitHubUploadStateStore = octokitUploadStateStore
  ) {}

  evaluateBatch(files: QueuedFileItem[]): LfsAdvisoryReport {
    return this.queue.evaluateBatch(files);
  }

  async startUpload(
    request: OctokitBatchStartRequest,
    callbacks: OctokitBatchCallbacks
  ): Promise<OctokitBatchTask> {
    return this.worker.startNewTask(request, callbacks);
  }

  async pauseTask(taskId: string): Promise<boolean> {
    return this.worker.pauseTask(taskId);
  }

  async resumeTask(
    taskId: string,
    token: string,
    policy: BackgroundSyncPolicy,
    callbacks: OctokitBatchCallbacks,
    fallbackFiles?: QueuedFileItem[]
  ): Promise<boolean> {
    return this.worker.resumeOrRetryTask(
      taskId,
      'resume',
      token,
      policy,
      callbacks,
      fallbackFiles
    );
  }

  async retryTask(
    taskId: string,
    token: string,
    policy: BackgroundSyncPolicy,
    callbacks: OctokitBatchCallbacks,
    fallbackFiles?: QueuedFileItem[]
  ): Promise<boolean> {
    return this.worker.resumeOrRetryTask(
      taskId,
      'retry',
      token,
      policy,
      callbacks,
      fallbackFiles
    );
  }

  async cancelTask(taskId: string): Promise<boolean> {
    return this.worker.cancelTask(taskId);
  }

  async loadTasks(): Promise<OctokitBatchTask[]> {
    if (isNativeAndroid()) {
      try {
        const res = await OctokitBatchUploadNative.getTasks();
        if (Array.isArray(res.tasks)) {
          return res.tasks;
        }
      } catch {
        // Fallback to web state store if native bridge unavailable
      }
    }
    const loaded = await this.stateStore.loadAllTasks();
    return this.stateStore.recoverInterruptedTasks(loaded);
  }

  async clearFinishedTasks(): Promise<void> {
    if (isNativeAndroid()) {
      await OctokitBatchUploadNative.clearFinishedTasks().catch(() => {});
    }
    await this.stateStore.clearFinishedTasks();
  }
}

export const octokitBatchUploadProvider = new GitHubBatchUploadProvider();
uploadMethodResolver.registerProvider(octokitBatchUploadProvider);
