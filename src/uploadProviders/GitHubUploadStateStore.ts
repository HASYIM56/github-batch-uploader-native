import type {
  OctokitBatchFileRecord,
  OctokitBatchTask,
} from './IGitHubUploadProvider';

const OCTOKIT_IDB_NAME = 'gbu-octokit-provider-db';
const OCTOKIT_IDB_VERSION = 1;
const TASKS_STORE = 'octokit_tasks';
const FILES_STORE = 'octokit_task_files';
const CHECKPOINTS_STORE = 'octokit_blob_checkpoints';
const FALLBACK_TASKS_KEY = 'gbu-octokit-provider-tasks-v1';
const FALLBACK_CHECKPOINTS_KEY = 'gbu-octokit-provider-checkpoints-v1';

export interface BlobCheckpointRecord {
  taskId: string;
  finalPath: string;
  blobSha: string;
  checksumSha256?: string;
  size: number;
  updatedAt: number;
}

const memoryTasks = new Map<string, OctokitBatchTask>();
const memoryFiles = new Map<string, OctokitBatchFileRecord[]>();
const memoryCheckpoints = new Map<string, Record<string, BlobCheckpointRecord>>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openProviderDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB tidak tersedia'));
      return;
    }
    const req = indexedDB.open(OCTOKIT_IDB_NAME, OCTOKIT_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TASKS_STORE)) {
        db.createObjectStore(TASKS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(FILES_STORE)) {
        db.createObjectStore(FILES_STORE, { keyPath: 'taskId' });
      }
      if (!db.objectStoreNames.contains(CHECKPOINTS_STORE)) {
        db.createObjectStore(CHECKPOINTS_STORE, { keyPath: 'taskId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error || new Error('Gagal membuka Octokit provider DB'));
  });
}

function saveFallbackTasks(tasks: OctokitBatchTask[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(FALLBACK_TASKS_KEY, JSON.stringify(tasks));
    }
  } catch {
    // Ignore quota failure
  }
}

function loadFallbackTasks(): OctokitBatchTask[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(FALLBACK_TASKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export class GitHubUploadStateStore {
  async saveTask(task: OctokitBatchTask): Promise<void> {
    memoryTasks.set(task.id, task);
    if (!hasIndexedDb()) {
      saveFallbackTasks(Array.from(memoryTasks.values()));
      return;
    }
    try {
      const db = await openProviderDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(TASKS_STORE, 'readwrite');
        tx.objectStore(TASKS_STORE).put(task);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      saveFallbackTasks(Array.from(memoryTasks.values()));
    }
  }

  async loadAllTasks(): Promise<OctokitBatchTask[]> {
    if (!hasIndexedDb()) {
      const fallback = loadFallbackTasks();
      const merged = new Map<string, OctokitBatchTask>();
      for (const t of fallback) merged.set(t.id, t);
      for (const [id, t] of memoryTasks.entries()) merged.set(id, t);
      return Array.from(merged.values()).sort((a, b) => b.createdAt - a.createdAt);
    }
    try {
      const db = await openProviderDb();
      const rows = await new Promise<OctokitBatchTask[]>((resolve, reject) => {
        const tx = db.transaction(TASKS_STORE, 'readonly');
        const req = tx.objectStore(TASKS_STORE).getAll();
        req.onsuccess = () => resolve((req.result as OctokitBatchTask[]) || []);
        req.onerror = () => reject(req.error);
      });
      for (const r of rows) {
        memoryTasks.set(r.id, r);
      }
      return rows.sort((a, b) => b.createdAt - a.createdAt);
    } catch {
      return loadFallbackTasks().sort((a, b) => b.createdAt - a.createdAt);
    }
  }

  async saveTaskFiles(
    taskId: string,
    files: OctokitBatchFileRecord[]
  ): Promise<void> {
    memoryFiles.set(taskId, files);
    if (!hasIndexedDb()) return;
    try {
      const db = await openProviderDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(FILES_STORE, 'readwrite');
        tx.objectStore(FILES_STORE).put({
          taskId,
          files: files.map((f) => ({
            ...f,
            // IndexedDB structured clone preserves File handles when browser allows;
            // keep metadata even if File cannot be cloned on strict engines.
            file: f.file,
          })),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      try {
        const db = await openProviderDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(FILES_STORE, 'readwrite');
          tx.objectStore(FILES_STORE).put({
            taskId,
            files: files.map(({ file: _omitted, ...rest }) => rest),
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } catch {
        // Keep in-memory files map as fallback
      }
    }
  }

  async loadTaskFiles(taskId: string): Promise<OctokitBatchFileRecord[]> {
    const inMem = memoryFiles.get(taskId);
    if (inMem && inMem.length > 0) {
      return inMem;
    }
    if (!hasIndexedDb()) return [];
    try {
      const db = await openProviderDb();
      const row = await new Promise<
        { taskId: string; files: OctokitBatchFileRecord[] } | undefined
      >((resolve, reject) => {
        const tx = db.transaction(FILES_STORE, 'readonly');
        const req = tx.objectStore(FILES_STORE).get(taskId);
        req.onsuccess = () =>
          resolve(
            req.result as
              | { taskId: string; files: OctokitBatchFileRecord[] }
              | undefined
          );
        req.onerror = () => reject(req.error);
      });
      return row?.files || [];
    } catch {
      return inMem || [];
    }
  }

  async saveBlobCheckpoint(record: BlobCheckpointRecord): Promise<void> {
    const existing = memoryCheckpoints.get(record.taskId) || {};
    existing[record.finalPath] = record;
    memoryCheckpoints.set(record.taskId, existing);

    if (!hasIndexedDb()) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(
            `${FALLBACK_CHECKPOINTS_KEY}:${record.taskId}`,
            JSON.stringify(existing)
          );
        }
      } catch {
        // Ignore storage error
      }
      return;
    }

    try {
      const db = await openProviderDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(CHECKPOINTS_STORE, 'readwrite');
        tx.objectStore(CHECKPOINTS_STORE).put({
          taskId: record.taskId,
          checkpoints: existing,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Fallback already captured in memory
    }
  }

  async loadBlobCheckpoints(
    taskId: string
  ): Promise<Record<string, BlobCheckpointRecord>> {
    const inMem = memoryCheckpoints.get(taskId);
    if (inMem && Object.keys(inMem).length > 0) return inMem;

    if (!hasIndexedDb()) {
      try {
        if (typeof localStorage === 'undefined') return {};
        const raw = localStorage.getItem(
          `${FALLBACK_CHECKPOINTS_KEY}:${taskId}`
        );
        return raw ? (JSON.parse(raw) as Record<string, BlobCheckpointRecord>) : {};
      } catch {
        return {};
      }
    }

    try {
      const db = await openProviderDb();
      const row = await new Promise<
        { taskId: string; checkpoints: Record<string, BlobCheckpointRecord> } | undefined
      >((resolve, reject) => {
        const tx = db.transaction(CHECKPOINTS_STORE, 'readonly');
        const req = tx.objectStore(CHECKPOINTS_STORE).get(taskId);
        req.onsuccess = () =>
          resolve(
            req.result as
              | { taskId: string; checkpoints: Record<string, BlobCheckpointRecord> }
              | undefined
          );
        req.onerror = () => reject(req.error);
      });
      if (row?.checkpoints) {
        memoryCheckpoints.set(taskId, row.checkpoints);
        return row.checkpoints;
      }
      return {};
    } catch {
      return inMem || {};
    }
  }

  async deleteTask(taskId: string): Promise<void> {
    memoryTasks.delete(taskId);
    memoryFiles.delete(taskId);
    memoryCheckpoints.delete(taskId);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(`${FALLBACK_CHECKPOINTS_KEY}:${taskId}`);
        saveFallbackTasks(Array.from(memoryTasks.values()));
      }
    } catch {
      // Ignore
    }
    if (!hasIndexedDb()) return;
    try {
      const db = await openProviderDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(
          [TASKS_STORE, FILES_STORE, CHECKPOINTS_STORE],
          'readwrite'
        );
        tx.objectStore(TASKS_STORE).delete(taskId);
        tx.objectStore(FILES_STORE).delete(taskId);
        tx.objectStore(CHECKPOINTS_STORE).delete(taskId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore
    }
  }

  async clearFinishedTasks(): Promise<void> {
    const all = await this.loadAllTasks();
    for (const t of all) {
      if (
        t.status === 'completed' ||
        t.status === 'failed' ||
        t.status === 'cancelled'
      ) {
        await this.deleteTask(t.id);
      }
    }
  }

  recoverInterruptedTasks(tasks: OctokitBatchTask[]): OctokitBatchTask[] {
    const now = Date.now();
    return tasks.map((task) => {
      if (task.status === 'running' || task.status === 'pending') {
        return {
          ...task,
          status: 'paused',
          wasRecoveredFromInterruption: true,
          currentPhase:
            'Terhenti saat sesi ditutup — checkpoint tersimpan, siap dilanjutkan',
          updatedAt: now,
        };
      }
      return task;
    });
  }
}

export const octokitUploadStateStore = new GitHubUploadStateStore();
