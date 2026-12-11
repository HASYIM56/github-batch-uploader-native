import { formatBytes } from '../core/gitPath';
import { canScheduleWithConstraints, computeRetryDelayMs } from '../core/taskManager';
import type { BackgroundSyncPolicy, QueuedFileItem } from '../core/types';
import {
  getBatterySnapshot,
  getNetworkSnapshot,
  isNativeAndroid,
} from '../native/capacitorBridge';
import type {
  OctokitBatchCallbacks,
  OctokitBatchFileRecord,
  OctokitBatchStartRequest,
  OctokitBatchTask,
} from './IGitHubUploadProvider';
import {
  GitHubCommitService,
  OctokitCommitCancelledError,
  OctokitCommitPausedError,
} from './GitHubCommitService';
import { GitHubUploadQueue } from './GitHubUploadQueue';
import { GitHubUploadStateStore } from './GitHubUploadStateStore';
import { OctokitBatchUploadNative } from './OctokitNativeBridge';
import { OCTOKIT_NET_UPLOAD_METHOD_ID } from './UploadMethodResolver';

export class GitHubBackgroundWorker {
  private readonly queue: GitHubUploadQueue;
  private readonly commitService: GitHubCommitService;
  private readonly stateStore: GitHubUploadStateStore;
  private readonly abortControllers = new Map<string, AbortController>();
  private readonly pauseFlags = new Set<string>();

  constructor(
    queue = new GitHubUploadQueue(),
    commitService = new GitHubCommitService(queue),
    stateStore = new GitHubUploadStateStore()
  ) {
    this.queue = queue;
    this.commitService = commitService;
    this.stateStore = stateStore;
  }

  async startNewTask(
    request: OctokitBatchStartRequest,
    callbacks: OctokitBatchCallbacks
  ): Promise<OctokitBatchTask> {
    const taskId = `octokit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const prepared = this.queue.prepareQueueRecords(request.files);

    if (prepared.oversizedForLfs.length > 0) {
      callbacks.onLog?.(
        `[Octokit.NET LFS Guard] ${prepared.oversizedForLfs.length} file >= 100 MiB dilewati karena melewati batas blob Git reguler (gunakan Git LFS).`,
        'warn'
      );
      for (const lfsItem of prepared.oversizedForLfs) {
        callbacks.onFileUpdated(taskId, lfsItem.id, {
          status: 'error',
          stage: 'FAILED',
          message: lfsItem.message,
        });
      }
    }

    if (prepared.eligible.length === 0) {
      throw new Error(
        'Tidak ada file valid (< 100 MiB) untuk diproses oleh GitHub Batch Upload (Octokit.NET).'
      );
    }

    const totalBytes = prepared.eligible.reduce((acc, f) => acc + f.size, 0);
    const initialTask: OctokitBatchTask = {
      id: taskId,
      methodId: OCTOKIT_NET_UPLOAD_METHOD_ID,
      owner: request.owner,
      repo: request.repo,
      branch: request.branch,
      commitMessage: request.commitMessage,
      forcePush: request.forcePush,
      isDryRun: request.isDryRun,
      status: 'pending',
      totalFiles: prepared.eligible.length,
      completedFiles: 0,
      failedFiles: prepared.oversizedForLfs.length,
      totalBytes,
      uploadedBytes: 0,
      progressPercent: 0,
      currentPhase: 'Menyiapkan antrean GitHub Batch Upload (Octokit.NET)...',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      retryCount: 0,
      remoteVerified: false,
      executionMode: isNativeAndroid()
        ? request.policy.useForegroundService
          ? 'android_foreground_service'
          : 'android_workmanager'
        : 'web_worker_loop',
      lfsReport: prepared.report,
    };

    await this.stateStore.saveTask(initialTask);
    await this.stateStore.saveTaskFiles(taskId, prepared.eligible);
    callbacks.onTaskUpdated(initialTask);

    if (isNativeAndroid()) {
      return this.enqueueOnNativeAndroid(
        initialTask,
        prepared.eligible,
        request.token,
        request.policy,
        callbacks
      );
    }

    // Run asynchronously inside web worker loop so caller receives created task
    void this.runWebExecutionLoop(
      initialTask,
      prepared.eligible,
      request.token,
      request.policy,
      callbacks
    );
    return initialTask;
  }

  private async enqueueOnNativeAndroid(
    task: OctokitBatchTask,
    files: OctokitBatchFileRecord[],
    token: string,
    policy: BackgroundSyncPolicy,
    callbacks: OctokitBatchCallbacks
  ): Promise<OctokitBatchTask> {
    try {
      const firstTreeUri = files.find(
        (f) => f.nativeSourceTreeUri
      )?.nativeSourceTreeUri;
      const res = await OctokitBatchUploadNative.enqueueOctokitBatchUpload({
        taskId: task.id,
        token: token.trim(),
        owner: task.owner,
        repo: task.repo,
        branch: task.branch,
        commitMessage: task.commitMessage,
        forcePush: task.forcePush,
        isDryRun: task.isDryRun,
        sourceTreeUri: firstTreeUri,
        policy,
        files: files.map((f) => ({
          id: f.id,
          uri: f.nativeUri || '',
          finalPath: f.finalPath,
          size: f.size,
          mimeType: f.mimeType,
          blobSha: f.blobSha,
          hasPersistablePermission: f.nativeHasPersistablePermission,
          sourceTreeUri: f.nativeSourceTreeUri,
        })),
      });
      const updated: OctokitBatchTask = {
        ...task,
        executionMode:
          res.mode === 'foreground_service'
            ? 'android_foreground_service'
            : 'android_workmanager',
        currentPhase: `Dijadwalkan di Android (${res.mode === 'foreground_service' ? 'Foreground Service' : 'WorkManager'})`,
        updatedAt: Date.now(),
      };
      await this.stateStore.saveTask(updated);
      callbacks.onTaskUpdated(updated);
      callbacks.onLog?.(
        `[Octokit.NET Android] Task ${task.id} berjalan via ${res.mode === 'foreground_service' ? 'Foreground Service' : 'WorkManager'}.`,
        'info'
      );
      return updated;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failed: OctokitBatchTask = {
        ...task,
        status: 'failed',
        errorMessage: msg,
        currentPhase: 'Gagal menjadwalkan native worker Octokit.NET',
        updatedAt: Date.now(),
      };
      await this.stateStore.saveTask(failed);
      callbacks.onTaskUpdated(failed);
      throw err;
    }
  }

  async pauseTask(taskId: string): Promise<boolean> {
    if (isNativeAndroid()) {
      const res = await OctokitBatchUploadNative.pauseTask({ taskId });
      return res.ok;
    }
    this.pauseFlags.add(taskId);
    const all = await this.stateStore.loadAllTasks();
    const found = all.find((t) => t.id === taskId);
    if (found && found.status === 'pending') {
      await this.stateStore.saveTask({
        ...found,
        status: 'paused',
        currentPhase: 'Dijeda oleh pengguna',
        updatedAt: Date.now(),
      });
    }
    return true;
  }

  async cancelTask(taskId: string): Promise<boolean> {
    if (isNativeAndroid()) {
      const res = await OctokitBatchUploadNative.cancelTask({ taskId });
      return res.ok;
    }
    this.pauseFlags.delete(taskId);
    const ctrl = this.abortControllers.get(taskId);
    if (ctrl) {
      ctrl.abort();
      return true;
    }
    const all = await this.stateStore.loadAllTasks();
    const found = all.find((t) => t.id === taskId);
    if (found && found.status !== 'completed' && found.status !== 'cancelled') {
      await this.stateStore.saveTask({
        ...found,
        status: 'cancelled',
        currentPhase: 'Dibatalkan oleh pengguna',
        updatedAt: Date.now(),
      });
    }
    return true;
  }

  async resumeOrRetryTask(
    taskId: string,
    mode: 'resume' | 'retry',
    token: string,
    policy: BackgroundSyncPolicy,
    callbacks: OctokitBatchCallbacks,
    fallbackFiles?: QueuedFileItem[]
  ): Promise<boolean> {
    if (isNativeAndroid()) {
      const res =
        mode === 'resume'
          ? await OctokitBatchUploadNative.resumeTask({ taskId, token })
          : await OctokitBatchUploadNative.retryTask({ taskId, token });
      return res.ok;
    }

    const all = await this.stateStore.loadAllTasks();
    const target = all.find((t) => t.id === taskId);
    if (!target) return false;

    const checkpoints = await this.stateStore.loadBlobCheckpoints(taskId);
    let storedFiles = await this.stateStore.loadTaskFiles(taskId);
    if (
      (storedFiles.length === 0 || storedFiles.every((f) => !f.file)) &&
      fallbackFiles &&
      fallbackFiles.length > 0
    ) {
      storedFiles = this.queue.prepareQueueRecords(
        fallbackFiles,
        checkpoints
      ).eligible;
    } else {
      storedFiles = storedFiles.map((f) => ({
        ...f,
        blobSha: f.blobSha || checkpoints[f.finalPath]?.blobSha,
        checksumSha256:
          f.checksumSha256 || checkpoints[f.finalPath]?.checksumSha256,
        status:
          f.blobSha || checkpoints[f.finalPath]?.blobSha ? 'success' : 'ready',
      }));
    }

    if (storedFiles.length === 0) {
      callbacks.onLog?.(
        'File handle browser tidak ditemukan setelah reload; pilih ulang folder lalu klik Lanjutkan.',
        'warn'
      );
      return false;
    }

    const restarted: OctokitBatchTask = {
      ...target,
      status: 'pending',
      wasRecoveredFromInterruption: false,
      retryCount: mode === 'retry' ? target.retryCount + 1 : target.retryCount,
      errorMessage: undefined,
      updatedAt: Date.now(),
    };
    await this.stateStore.saveTask(restarted);
    callbacks.onTaskUpdated(restarted);
    void this.runWebExecutionLoop(
      restarted,
      storedFiles,
      token,
      policy,
      callbacks
    );
    return true;
  }

  async runWebExecutionLoop(
    task: OctokitBatchTask,
    files: OctokitBatchFileRecord[],
    token: string,
    policy: BackgroundSyncPolicy,
    callbacks: OctokitBatchCallbacks
  ): Promise<void> {
    const rawNet = await getNetworkSnapshot();
    const hasBooleanOnLine =
      typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean';
    const net = {
      connected: hasBooleanOnLine ? rawNet.connected : true,
      connectionType: hasBooleanOnLine
        ? rawNet.connectionType
        : ('unknown' as const),
    };
    const bat = await getBatterySnapshot();

    if (!task.isDryRun) {
      const constraint = canScheduleWithConstraints(policy, net, bat);
      if (!constraint.allowed) {
        const paused: OctokitBatchTask = {
          ...task,
          status: 'paused',
          currentPhase:
            constraint.reason || 'Menunggu kondisi jaringan/baterai terpenuhi',
          updatedAt: Date.now(),
        };
        await this.stateStore.saveTask(paused);
        callbacks.onTaskUpdated(paused);
        callbacks.onLog?.(paused.currentPhase, 'warn');
        return;
      }
    }

    this.pauseFlags.delete(task.id);
    const abortCtrl = new AbortController();
    this.abortControllers.set(task.id, abortCtrl);

    let running: OctokitBatchTask = {
      ...task,
      status: 'running',
      wasRecoveredFromInterruption: false,
      errorMessage: undefined,
      currentPhase: task.isDryRun
        ? '[DRY RUN] Memeriksa antrean Octokit.NET...'
        : 'Memvalidasi permission & HEAD branch...',
      updatedAt: Date.now(),
    };
    await this.stateStore.saveTask(running);
    callbacks.onTaskUpdated(running);
    callbacks.onProgress?.(2, running.currentPhase);

    const startedAt = Date.now();
    const completedBytesById = new Map<string, number>();
    const partialBytesById = new Map<string, number>();

    const updateSpeedAndProgress = (phase: string, pctOverride?: number) => {
      let uploaded = 0;
      for (const f of files) {
        uploaded +=
          completedBytesById.get(f.id) ?? partialBytesById.get(f.id) ?? 0;
      }
      const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
      const speedBps = Math.round(uploaded / elapsedSec);
      const remainingBytes = Math.max(0, running.totalBytes - uploaded);
      const etaSec = speedBps > 0 ? Math.round(remainingBytes / speedBps) : undefined;
      const pct =
        pctOverride ??
        Math.min(
          85,
          Math.max(
            5,
            running.totalBytes > 0
              ? Math.round((uploaded / running.totalBytes) * 80) + 5
              : Math.round((running.completedFiles / Math.max(1, files.length)) * 80) + 5
          )
        );
      running = {
        ...running,
        uploadedBytes: uploaded,
        progressPercent: pct,
        speedBytesPerSec: speedBps,
        etaSeconds: etaSec,
        currentPhase: phase,
        updatedAt: Date.now(),
      };
      callbacks.onTaskUpdated(running);
      callbacks.onProgress?.(pct, phase);
    };

    try {
      if (task.isDryRun) {
        for (let i = 0; i < files.length; i++) {
          if (abortCtrl.signal.aborted) {
            throw new OctokitCommitCancelledError();
          }
          if (this.pauseFlags.has(task.id)) {
            throw new OctokitCommitPausedError();
          }
          const f = files[i];
          callbacks.onFileUpdated(task.id, f.id, {
            status: 'uploading',
            stage: 'VALIDATING',
            message: '[DRY RUN] Memeriksa ukuran & path...',
          });
          await new Promise((r) => setTimeout(r, 20));
          completedBytesById.set(f.id, f.size);
          running = {
            ...running,
            completedFiles: i + 1,
          };
          callbacks.onFileUpdated(task.id, f.id, {
            status: 'success',
            stage: 'SUCCEEDED',
            message: '[DRY RUN] Valid ✓',
            bytesUploaded: f.size,
          });
          updateSpeedAndProgress(
            `[DRY RUN] Simulasi Octokit.NET (${i + 1}/${files.length})`,
            Math.round(((i + 1) / files.length) * 100)
          );
        }
        const done: OctokitBatchTask = {
          ...running,
          status: 'completed',
          progressPercent: 100,
          uploadedBytes: running.totalBytes,
          commitSha: 'dry-run',
          currentPhase: `[DRY RUN] Validasi selesai untuk ${files.length} file (${formatBytes(running.totalBytes)}).`,
          updatedAt: Date.now(),
        };
        await this.stateStore.saveTask(done);
        callbacks.onTaskUpdated(done);
        callbacks.onProgress?.(100, done.currentPhase);
        callbacks.onCompleted?.({
          task: done,
          commitSha: 'dry-run',
          commitUrl: '',
          uploadedCount: files.length,
          remoteVerified: false,
        });
        return;
      }

      if (!token.trim()) {
        throw new Error('PAT GitHub tidak boleh kosong.');
      }

      const repoReport = await this.commitService.withExponentialBackoff(
        'Validasi repository & permission',
        Math.max(2, policy.maxRetries),
        abortCtrl.signal,
        () => this.pauseFlags.has(task.id),
        callbacks.onLog,
        () =>
          this.commitService.validateRepositoryAndPermissions(
            token,
            task.owner,
            task.repo,
            task.branch,
            abortCtrl.signal,
            callbacks.onRateLimit
          )
      );

      running = {
        ...running,
        expectedParentSha: repoReport.headCommitSha ?? undefined,
      };
      await this.stateStore.saveTask(running);

      const checkpoints = await this.stateStore.loadBlobCheckpoints(task.id);
      let completedCount = 0;
      const maxWorkers = Math.max(1, Math.min(policy.concurrency || 3, 4));
      let nextIdx = 0;

      const worker = async () => {
        while (nextIdx < files.length) {
          if (abortCtrl.signal.aborted) {
            throw new OctokitCommitCancelledError();
          }
          if (this.pauseFlags.has(task.id)) {
            throw new OctokitCommitPausedError();
          }
          const idx = nextIdx++;
          const record = files[idx];
          const savedBlob = record.blobSha || checkpoints[record.finalPath]?.blobSha;
          if (savedBlob) {
            record.blobSha = savedBlob;
            completedBytesById.set(record.id, record.size);
            completedCount++;
            running = { ...running, completedFiles: completedCount };
            callbacks.onFileUpdated(task.id, record.id, {
              status: 'success',
              stage: 'SUCCEEDED',
              blobSha: savedBlob,
              bytesUploaded: record.size,
              message: 'Blob dipulihkan dari checkpoint ✓',
            });
            updateSpeedAndProgress(
              `Checkpoint ${completedCount}/${files.length}: ${record.finalPath}`
            );
            continue;
          }

          callbacks.onFileUpdated(task.id, record.id, {
            status: 'uploading',
            stage: 'UPLOADING',
            message: 'Membaca & membuat Git Blob...',
          });

          const blobRes = await this.commitService.withExponentialBackoff(
            `CreateBlob ${record.finalPath}`,
            Math.max(2, policy.maxRetries),
            abortCtrl.signal,
            () => this.pauseFlags.has(task.id),
            callbacks.onLog,
            () =>
              this.commitService.createGitBlob(
                token,
                task.owner,
                task.repo,
                record,
                abortCtrl.signal,
                (readBytes) => {
                  partialBytesById.set(record.id, readBytes);
                  updateSpeedAndProgress(
                    `Mengunggah blob (${completedCount + 1}/${files.length}): ${record.finalPath}`
                  );
                },
                callbacks.onRateLimit
              )
          );

          record.blobSha = blobRes.sha;
          record.encodingUsed = blobRes.encoding;
          record.checksumSha256 = blobRes.checksumSha256;
          record.status = 'success';
          completedBytesById.set(record.id, record.size);
          partialBytesById.delete(record.id);
          completedCount++;
          running = { ...running, completedFiles: completedCount };

          await this.stateStore.saveBlobCheckpoint({
            taskId: task.id,
            finalPath: record.finalPath,
            blobSha: blobRes.sha,
            checksumSha256: blobRes.checksumSha256,
            size: record.size,
            updatedAt: Date.now(),
          });

          callbacks.onFileUpdated(task.id, record.id, {
            status: 'success',
            stage: 'SUCCEEDED',
            blobSha: blobRes.sha,
            checksumSha256: blobRes.checksumSha256,
            bytesUploaded: record.size,
            message: `Blob (${blobRes.encoding}) ✓`,
          });

          updateSpeedAndProgress(
            `Blob ${completedCount}/${files.length} selesai`
          );
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(maxWorkers, files.length) }, () => worker())
      );

      await this.stateStore.saveTaskFiles(task.id, files);

      // Re-check branch conflict right before creating commit & updating ref
      updateSpeedAndProgress('Memeriksa konflik branch remote...', 88);
      const conflictCheck = await this.commitService.checkBranchConflict(
        token,
        task.owner,
        task.repo,
        task.branch,
        repoReport.headCommitSha,
        task.forcePush,
        abortCtrl.signal,
        callbacks.onRateLimit
      );
      if (conflictCheck.hasConflict) {
        throw new Error(conflictCheck.reason || 'Konflik branch terdeteksi.');
      }

      updateSpeedAndProgress('Menyusun Git Tree...', 91);
      const treeEntries = files.map((f) => ({
        path: f.finalPath,
        mode: '100644' as const,
        type: 'blob' as const,
        sha: f.blobSha!,
      }));

      const newTreeSha = await this.commitService.withExponentialBackoff(
        'CreateTree',
        3,
        abortCtrl.signal,
        () => this.pauseFlags.has(task.id),
        callbacks.onLog,
        () =>
          this.commitService.createChunkedTree(
            token,
            task.owner,
            task.repo,
            treeEntries,
            repoReport.baseTreeSha,
            abortCtrl.signal,
            callbacks.onRateLimit,
            callbacks.onLog
          )
      );

      updateSpeedAndProgress('Membuat Git Commit...', 95);
      const createdCommit = await this.commitService.createCommit(
        token,
        task.owner,
        task.repo,
        task.commitMessage,
        newTreeSha,
        repoReport.headCommitSha,
        abortCtrl.signal,
        callbacks.onRateLimit
      );

      updateSpeedAndProgress(`Memperbarui reference heads/${task.branch}...`, 97);
      await this.commitService.updateOrCreateReference(
        token,
        task.owner,
        task.repo,
        task.branch,
        createdCommit.sha,
        repoReport.branchExists,
        task.forcePush,
        abortCtrl.signal,
        callbacks.onRateLimit
      );

      updateSpeedAndProgress('Memverifikasi commit di GitHub...', 99);
      const remoteVerified = await this.commitService.verifyRemoteCommit(
        token,
        task.owner,
        task.repo,
        task.branch,
        createdCommit.sha,
        abortCtrl.signal,
        callbacks.onRateLimit
      );

      const completedTask: OctokitBatchTask = {
        ...running,
        status: 'completed',
        progressPercent: 100,
        completedFiles: files.length,
        uploadedBytes: running.totalBytes,
        commitSha: createdCommit.sha,
        commitUrl: createdCommit.htmlUrl,
        remoteVerified,
        currentPhase: `Selesai! Commit ${createdCommit.sha.slice(0, 7)} terverifikasi (${files.length} file).`,
        updatedAt: Date.now(),
      };
      await this.stateStore.saveTask(completedTask);
      callbacks.onTaskUpdated(completedTask);
      callbacks.onProgress?.(100, completedTask.currentPhase);
      callbacks.onCompleted?.({
        task: completedTask,
        commitSha: createdCommit.sha,
        commitUrl: createdCommit.htmlUrl,
        uploadedCount: files.length,
        remoteVerified,
      });
    } catch (err) {
      if (err instanceof OctokitCommitPausedError) {
        const pausedTask: OctokitBatchTask = {
          ...running,
          status: 'paused',
          currentPhase: 'Dijeda (checkpoint blob SHA tersimpan)',
          updatedAt: Date.now(),
        };
        await this.stateStore.saveTaskFiles(task.id, files);
        await this.stateStore.saveTask(pausedTask);
        callbacks.onTaskUpdated(pausedTask);
        callbacks.onLog?.(
          'Task GitHub Batch Upload (Octokit.NET) dijeda. Checkpoint tersimpan.',
          'warn'
        );
      } else if (err instanceof OctokitCommitCancelledError) {
        const cancelledTask: OctokitBatchTask = {
          ...running,
          status: 'cancelled',
          progressPercent: 0,
          currentPhase: 'Upload dibatalkan oleh pengguna.',
          updatedAt: Date.now(),
        };
        await this.stateStore.saveTask(cancelledTask);
        callbacks.onTaskUpdated(cancelledTask);
        callbacks.onLog?.(
          'Task GitHub Batch Upload (Octokit.NET) dibatalkan.',
          'warn'
        );
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        const failedTask: OctokitBatchTask = {
          ...running,
          status: 'failed',
          errorMessage: msg,
          currentPhase: 'Gagal — checkpoint tersimpan, siap dicoba ulang',
          updatedAt: Date.now(),
        };
        await this.stateStore.saveTaskFiles(task.id, files);
        await this.stateStore.saveTask(failedTask);
        callbacks.onTaskUpdated(failedTask);
        callbacks.onLog?.(`[Octokit.NET Error] ${msg}`, 'error');

        if (
          policy.autoRetryOnReconnect &&
          failedTask.retryCount < policy.maxRetries &&
          (!navigator.onLine ||
            msg.toLowerCase().includes('fetch') ||
            msg.toLowerCase().includes('network'))
        ) {
          const delayMs = computeRetryDelayMs(failedTask.retryCount);
          callbacks.onLog?.(
            `Menjadwalkan pemulihan otomatis Octokit.NET dalam ${Math.round(delayMs / 1000)}d...`,
            'warn'
          );
          window.setTimeout(() => {
            if (typeof navigator === 'undefined' || navigator.onLine) {
              void this.resumeOrRetryTask(
                task.id,
                'retry',
                token,
                policy,
                callbacks,
                undefined
              );
            }
          }, delayMs);
        }
      }
    } finally {
      this.abortControllers.delete(task.id);
      this.pauseFlags.delete(task.id);
    }
  }
}

export const octokitBackgroundWorker = new GitHubBackgroundWorker();
