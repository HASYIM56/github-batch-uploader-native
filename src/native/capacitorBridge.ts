import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Network } from '@capacitor/network';
import { StatusBar, Style } from '@capacitor/status-bar';
import { SplashScreen } from '@capacitor/splash-screen';
import { getThemeDefinition, readStoredTheme } from '../core/themes';
import type {
  AppThemeId,
  BackgroundSyncPolicy,
  BackgroundTask,
  BatterySnapshot,
  LogLevel,
  NetworkSnapshot,
  QueuedFileItem,
} from '../core/types';

export interface NativePickedFile {
  id: string;
  uri: string;
  name: string;
  rawPath: string;
  hasRootFolder: boolean;
  size: number;
  mimeType: string;
  hasPersistablePermission?: boolean;
  sourceTreeUri?: string;
}

export interface NativeTaskEvent {
  taskId: string;
  status: BackgroundTask['status'];
  progressPercent: number;
  completedFiles: number;
  failedFiles: number;
  currentPhase: string;
  commitSha?: string;
  commitUrl?: string;
  errorMessage?: string;
  uploadedBytes?: number;
  totalBytes?: number;
  speedBytesPerSec?: number;
  etaSeconds?: number;
  remoteVerified?: boolean;
  stage?: string;
  errorCode?: string;
}

export interface NativeFileStatusEvent {
  taskId: string;
  fileId: string;
  status: QueuedFileItem['status'];
  message: string;
  blobSha?: string;
  bytesUploaded?: number;
  stage?: string;
  checksumSha256?: string;
  errorCode?: string;
}

export interface NativeLogEvent {
  message: string;
  type: LogLevel;
}

export interface NotificationDiagnostics {
  sdkInt: number;
  postNotificationsGranted: boolean;
  areNotificationsEnabled: boolean;
  alertsChannelImportance: number;
  statusChannelImportance: number;
  progressChannelImportance: number;
  dndActive: boolean;
  ignoringBatteryOptimizations: boolean;
  headsUpReady: boolean;
  statusSummary: string;
  alertsChannelId: string;
  statusChannelId: string;
  progressChannelId: string;
  manufacturer: string;
}

export interface NotificationPermissionResult extends NotificationDiagnostics {
  granted: boolean;
  openSettingsRecommended: boolean;
}

export interface NotificationOpenedEvent {
  taskId: string;
  targetTab: 'workspace' | 'history' | string;
  eventType: string;
  commitSha?: string;
  commitUrl?: string;
}

export interface BatchUploaderNativePlugin {
  savePatSecure(options: { token: string }): Promise<{ saved: boolean }>;
  getPatStatus(): Promise<{ hasToken: boolean; maskedPreview: string }>;
  getPatSecure(): Promise<{ hasToken: boolean; token: string; maskedPreview: string }>;
  clearPatSecure(): Promise<{ cleared: boolean }>;
  pickFolderSaf(options: {
    ignoreHidden: boolean;
    customIgnorePatterns: string[];
  }): Promise<{ files: NativePickedFile[]; cancelled?: boolean; sourceTreeUri?: string }>;
  pickFilesSaf(options: {
    ignoreHidden: boolean;
    customIgnorePatterns: string[];
  }): Promise<{ files: NativePickedFile[]; cancelled?: boolean }>;
  readPreviewText(options: {
    uri: string;
    maxBytes?: number;
  }): Promise<{ text?: string; base64Image?: string; mimeType: string; tooLarge?: boolean; isBinary?: boolean }>;
  enqueueBatchUpload(options: {
    taskId: string;
    owner: string;
    repo: string;
    branch: string;
    commitMessage: string;
    basePath: string;
    keepRootFolder: boolean;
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
    }>;
  }): Promise<{ scheduled: boolean; mode: 'foreground_service' | 'workmanager' }>;
  pauseTask(options: { taskId: string }): Promise<{ ok: boolean }>;
  resumeTask(options: { taskId: string }): Promise<{ ok: boolean; error?: string }>;
  cancelTask(options: { taskId: string }): Promise<{ ok: boolean }>;
  retryTask(options: { taskId: string }): Promise<{ ok: boolean; error?: string }>;
  clearFinishedTasks(): Promise<{ ok: boolean }>;
  getTasks(): Promise<{ tasks: BackgroundTask[] }>;
  getBatterySnapshot(): Promise<BatterySnapshot>;
  saveLogToDownloads(options: {
    filename: string;
    content: string;
  }): Promise<{ saved: boolean; uri?: string }>;
  notifyAppReady(): Promise<{ dismissed: boolean }>;
  setThemePreference(options: { theme: AppThemeId }): Promise<{ ok: boolean }>;
  getNotificationDiagnostics(): Promise<NotificationDiagnostics>;
  requestNotificationPermission(): Promise<NotificationPermissionResult>;
  openNotificationSettings(options?: {
    channelId?: string;
  }): Promise<NotificationDiagnostics>;
  openBatteryOptimizationSettings(): Promise<NotificationDiagnostics>;
  sendTestHeadsUpNotification(): Promise<{
    sent: boolean;
    diagnostics: NotificationDiagnostics;
  }>;
  getPendingNotificationAction(): Promise<
    NotificationOpenedEvent & { hasPending: boolean }
  >;
  addListener(
    eventName: 'taskProgress',
    listenerFunc: (event: NativeTaskEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'fileStatus',
    listenerFunc: (event: NativeFileStatusEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'logEvent',
    listenerFunc: (event: NativeLogEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'notificationOpened',
    listenerFunc: (event: NotificationOpenedEvent) => void
  ): Promise<PluginListenerHandle>;
}

export const BatchUploaderNative = registerPlugin<BatchUploaderNativePlugin>(
  'BatchUploaderNative'
);

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function resolvePreferredTheme(): AppThemeId {
  return readStoredTheme();
}

export async function syncNativeThemeBar(theme: AppThemeId): Promise<void> {
  if (!isNativeAndroid()) return;
  const def = getThemeDefinition(theme);
  try {
    await BatchUploaderNative.setThemePreference({ theme: def.id });
  } catch {
    // Ignore if plugin unavailable
  }
  try {
    await StatusBar.setStyle({
      style: def.isLightBar ? Style.Light : Style.Dark,
    });
    await StatusBar.setBackgroundColor({
      color: def.statusBarColor,
    });
  } catch {
    // Ignore if plugin unavailable
  }
}

export async function notifyNativeAppReady(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await SplashScreen.hide();
  } catch {
    // Ignore
  }
  try {
    await BatchUploaderNative.notifyAppReady();
  } catch {
    // Ignore if plugin unavailable
  }
}

export async function initializeNativeShell(
  onBackPressed: () => boolean
): Promise<() => void> {
  const cleanups: Array<() => void> = [];

  if (isNativeAndroid()) {
    try {
      const initialTheme = resolvePreferredTheme();
      await syncNativeThemeBar(initialTheme);
      await SplashScreen.hide();
    } catch {
      // Ignore if plugin unavailable
    }

    try {
      const backHandle = await CapacitorApp.addListener('backButton', () => {
        const handled = onBackPressed();
        if (!handled) {
          CapacitorApp.minimizeApp();
        }
      });
      cleanups.push(() => {
        backHandle.remove().catch(() => {});
      });
    } catch {
      // Ignore
    }
  }

  return () => {
    cleanups.forEach((fn) => fn());
  };
}

export async function getNetworkSnapshot(): Promise<NetworkSnapshot> {
  if (isNativeAndroid()) {
    try {
      const status = await Network.getStatus();
      return {
        connected: status.connected,
        connectionType:
          status.connectionType === 'wifi'
            ? 'wifi'
            : status.connectionType === 'cellular'
              ? 'cellular'
              : status.connected
                ? 'unknown'
                : 'none',
      };
    } catch {
      // Fallback below
    }
  }

  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const navConn = (
    navigator as Navigator & {
      connection?: { type?: string; effectiveType?: string };
    }
  ).connection;

  let connectionType: NetworkSnapshot['connectionType'] = online
    ? 'unknown'
    : 'none';
  if (online && navConn?.type === 'wifi') {
    connectionType = 'wifi';
  } else if (online && navConn?.type === 'cellular') {
    connectionType = 'cellular';
  }

  return {
    connected: online,
    connectionType,
  };
}

export async function getBatterySnapshot(): Promise<BatterySnapshot> {
  if (isNativeAndroid()) {
    try {
      return await BatchUploaderNative.getBatterySnapshot();
    } catch {
      // Fallback
    }
  }

  try {
    const navWithBattery = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
    };
    if (typeof navWithBattery.getBattery === 'function') {
      const b = await navWithBattery.getBattery();
      return {
        levelPercent: Math.round(b.level * 100),
        isCharging: b.charging,
      };
    }
  } catch {
    // Ignore
  }

  return { levelPercent: 100, isCharging: true };
}

export async function syncTaskToExpressBackend(
  task: BackgroundTask
): Promise<void> {
  if (isNativeAndroid()) return;
  try {
    await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(task),
    });
  } catch {
    // Ignore offline backend sync error
  }
}

export async function fetchTasksFromExpressBackend(): Promise<BackgroundTask[]> {
  if (isNativeAndroid()) return [];
  try {
    const res = await fetch('/api/tasks');
    if (!res.ok) return [];
    const data = (await res.json()) as { tasks?: BackgroundTask[] };
    return Array.isArray(data.tasks) ? data.tasks : [];
  } catch {
    return [];
  }
}

export async function getNotificationDiagnostics(): Promise<NotificationDiagnostics | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await BatchUploaderNative.getNotificationDiagnostics();
  } catch {
    return null;
  }
}

export async function requestNativeNotificationPermission(): Promise<NotificationPermissionResult | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await BatchUploaderNative.requestNotificationPermission();
  } catch {
    return null;
  }
}

export async function openNativeNotificationSettings(
  channelId?: string
): Promise<NotificationDiagnostics | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await BatchUploaderNative.openNotificationSettings(
      channelId ? { channelId } : undefined
    );
  } catch {
    return null;
  }
}

export async function openNativeBatteryOptimizationSettings(): Promise<NotificationDiagnostics | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await BatchUploaderNative.openBatteryOptimizationSettings();
  } catch {
    return null;
  }
}

export async function sendTestHeadsUpNotification(): Promise<{
  sent: boolean;
  diagnostics: NotificationDiagnostics | null;
}> {
  if (!isNativeAndroid()) {
    return { sent: false, diagnostics: null };
  }
  try {
    return await BatchUploaderNative.sendTestHeadsUpNotification();
  } catch {
    return { sent: false, diagnostics: null };
  }
}

export async function consumePendingNotificationAction(): Promise<NotificationOpenedEvent | null> {
  if (!isNativeAndroid()) return null;
  try {
    const res = await BatchUploaderNative.getPendingNotificationAction();
    if (!res?.hasPending) return null;
    return {
      taskId: res.taskId,
      targetTab: res.targetTab,
      eventType: res.eventType,
      commitSha: res.commitSha,
      commitUrl: res.commitUrl,
    };
  } catch {
    return null;
  }
}

