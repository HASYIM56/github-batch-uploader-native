import type {
  BackgroundSyncPolicy,
  BackgroundTask,
  CommitHistoryItem,
  QueuedFileItem,
} from '../core/types';
import { DEFAULT_SYNC_POLICY, recoverInterruptedTasks } from '../core/taskManager';

const DB_NAME = 'gh_batch_uploader_db';
const DB_VERSION = 1;
const STORE_TASKS = 'tasks';
const STORE_FILES = 'task_files';

const LS_SETTINGS_KEY = 'gh_batch_uploader_settings_v1';
const LS_HISTORY_KEY = 'gh_batch_uploader_history_v1';

export interface PersistedUserSettings {
  customIgnoreInput: string;
  enableCustomIgnore: boolean;
  compactMode: boolean;
  soundFx: boolean;
  forcePush: boolean;
  keepRootFolder: boolean;
  ignoreHidden: boolean;
  appendTimestamp: boolean;
  enableOrphanHistoryReset: boolean;
  orphanResetMode: 'local' | 'connected_remote';
  orphanResetLocalRepoPath: string;
  orphanResetCommitMessage: string;
  syncPolicy: BackgroundSyncPolicy;
}

export const DEFAULT_USER_SETTINGS: PersistedUserSettings = {
  customIgnoreInput: 'node_modules, .env, *.log',
  enableCustomIgnore: true,
  compactMode: false,
  soundFx: true,
  forcePush: false,
  keepRootFolder: true,
  ignoreHidden: true,
  appendTimestamp: false,
  enableOrphanHistoryReset: false,
  orphanResetMode: 'local',
  orphanResetLocalRepoPath: '',
  orphanResetCommitMessage: 'chore: initial commit (reset total riwayat Git)',
  syncPolicy: DEFAULT_SYNC_POLICY,
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_TASKS)) {
        db.createObjectStore(STORE_TASKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES, { keyPath: 'taskId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function idbSaveTask(task: BackgroundTask): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TASKS, 'readwrite');
      tx.objectStore(STORE_TASKS).put(task);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Fallback gracefully in restricted environments
  }
}

export async function idbSaveTaskFiles(
  taskId: string,
  files: QueuedFileItem[]
): Promise<void> {
  try {
    const db = await openDb();
    const serializable = files.map((f) => ({
      id: f.id,
      name: f.name,
      rawPath: f.rawPath,
      hasRootFolder: f.hasRootFolder,
      finalPath: f.finalPath,
      size: f.size,
      status: f.status,
      message: f.message,
      blobSha: f.blobSha,
      retryCount: f.retryCount || 0,
      mimeType: f.mimeType || f.file?.type || 'application/octet-stream',
      // Store small/medium File blobs (< 15MB) for browser resume recovery
      blob: f.file && f.size <= 15 * 1024 * 1024 ? f.file : undefined,
    }));
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readwrite');
      tx.objectStore(STORE_FILES).put({ taskId, files: serializable });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export async function idbLoadTaskFiles(
  taskId: string
): Promise<QueuedFileItem[]> {
  try {
    const db = await openDb();
    const record = await new Promise<{
      taskId: string;
      files: Array<{
        id: string;
        name: string;
        rawPath: string;
        hasRootFolder: boolean;
        finalPath: string;
        size: number;
        status: QueuedFileItem['status'];
        message: string;
        blobSha?: string;
        retryCount?: number;
        mimeType?: string;
        blob?: Blob;
      }>;
    } | null>((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readonly');
      const req = tx.objectStore(STORE_FILES).get(taskId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });

    if (!record) return [];
    return record.files.map((item) => ({
      id: item.id,
      name: item.name,
      rawPath: item.rawPath,
      hasRootFolder: item.hasRootFolder,
      finalPath: item.finalPath,
      size: item.size,
      status: item.status,
      message: item.message,
      blobSha: item.blobSha,
      retryCount: item.retryCount,
      mimeType: item.mimeType,
      file: item.blob
        ? new File([item.blob], item.name, { type: item.mimeType || '' })
        : undefined,
    }));
  } catch {
    return [];
  }
}

export async function idbLoadAllTasks(): Promise<BackgroundTask[]> {
  try {
    const db = await openDb();
    const tasks = await new Promise<BackgroundTask[]>((resolve, reject) => {
      const tx = db.transaction(STORE_TASKS, 'readonly');
      const req = tx.objectStore(STORE_TASKS).getAll();
      req.onsuccess = () => resolve((req.result as BackgroundTask[]) || []);
      req.onerror = () => reject(req.error);
    });
    return recoverInterruptedTasks(
      tasks.sort((a, b) => b.createdAt - a.createdAt)
    );
  } catch {
    return [];
  }
}

export async function idbDeleteTask(taskId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_TASKS, STORE_FILES], 'readwrite');
      tx.objectStore(STORE_TASKS).delete(taskId);
      tx.objectStore(STORE_FILES).delete(taskId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export function loadSettingsFromLocalStorage(): PersistedUserSettings {
  try {
    const raw = localStorage.getItem(LS_SETTINGS_KEY);
    if (!raw) return DEFAULT_USER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<PersistedUserSettings>;
    return {
      ...DEFAULT_USER_SETTINGS,
      ...parsed,
      syncPolicy: {
        ...DEFAULT_SYNC_POLICY,
        ...(parsed.syncPolicy || {}),
      },
    };
  } catch {
    return DEFAULT_USER_SETTINGS;
  }
}

export function saveSettingsToLocalStorage(
  settings: PersistedUserSettings
): void {
  try {
    localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore
  }
}

export function loadCommitHistoryFromLocalStorage(): CommitHistoryItem[] {
  try {
    const raw = localStorage.getItem(LS_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCommitHistoryToLocalStorage(
  history: CommitHistoryItem[]
): void {
  try {
    localStorage.setItem(LS_HISTORY_KEY, JSON.stringify(history.slice(-50)));
  } catch {
    // Ignore
  }
}
