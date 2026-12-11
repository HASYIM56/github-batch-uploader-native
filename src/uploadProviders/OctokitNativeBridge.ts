import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { BackgroundSyncPolicy, LogLevel } from '../core/types';
import type { OctokitBatchTask } from './IGitHubUploadProvider';

export interface OctokitNativeEnqueueOptions {
  taskId: string;
  token: string;
  owner: string;
  repo: string;
  branch: string;
  commitMessage: string;
  forcePush: boolean;
  isDryRun: boolean;
  sourceTreeUri?: string;
  policy: BackgroundSyncPolicy;
  files: Array<{
    id: string;
    uri: string;
    finalPath: string;
    size: number;
    mimeType: string;
    blobSha?: string;
    hasPersistablePermission?: boolean;
    sourceTreeUri?: string;
  }>;
}

export interface OctokitNativeTaskEvent {
  task: OctokitBatchTask;
}

export interface OctokitNativeFileEvent {
  taskId: string;
  fileId: string;
  status: 'ready' | 'uploading' | 'success' | 'error' | 'paused' | 'cancelled';
  message: string;
  blobSha?: string;
  checksumSha256?: string;
  bytesUploaded?: number;
}

export interface OctokitNativeLogEvent {
  message: string;
  type: LogLevel;
}

export interface OctokitBatchUploadNativePlugin {
  getSelectedUploadMethod(): Promise<{ methodId: string }>;
  setSelectedUploadMethod(options: { methodId: string }): Promise<{ methodId: string }>;
  enqueueOctokitBatchUpload(
    options: OctokitNativeEnqueueOptions
  ): Promise<{ scheduled: boolean; mode: 'foreground_service' | 'workmanager' }>;
  pauseTask(options: { taskId: string }): Promise<{ ok: boolean }>;
  resumeTask(options: { taskId: string; token?: string }): Promise<{ ok: boolean; error?: string }>;
  retryTask(options: { taskId: string; token?: string }): Promise<{ ok: boolean; error?: string }>;
  cancelTask(options: { taskId: string }): Promise<{ ok: boolean }>;
  getTasks(): Promise<{ tasks: OctokitBatchTask[] }>;
  clearFinishedTasks(): Promise<{ ok: boolean }>;
  addListener(
    eventName: 'octokitTaskProgress',
    listenerFunc: (event: OctokitNativeTaskEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'octokitFileStatus',
    listenerFunc: (event: OctokitNativeFileEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'octokitLogEvent',
    listenerFunc: (event: OctokitNativeLogEvent) => void
  ): Promise<PluginListenerHandle>;
}

export const OctokitBatchUploadNative =
  registerPlugin<OctokitBatchUploadNativePlugin>('OctokitBatchUploadNative');
