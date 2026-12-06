import type {
  BackgroundSyncPolicy,
  BackgroundTask,
  BatterySnapshot,
  NetworkSnapshot,
  TaskStatus,
} from './types';

export type TaskAction =
  | 'start'
  | 'pause'
  | 'resume'
  | 'complete'
  | 'fail'
  | 'cancel'
  | 'retry';

export const DEFAULT_SYNC_POLICY: BackgroundSyncPolicy = {
  wifiOnly: false,
  batterySaver: true,
  autoRetryOnReconnect: true,
  maxRetries: 3,
  concurrency: 4,
  useForegroundService: true,
  transportMode: 'streaming_rest',
};

export function getEffectiveConcurrency(
  requestedConcurrency: number,
  policy: BackgroundSyncPolicy,
  battery: BatterySnapshot
): number {
  const clamped = Math.max(1, Math.min(8, Math.round(requestedConcurrency)));
  if (!policy.batterySaver) {
    return clamped;
  }
  if (!battery.isCharging && battery.levelPercent <= 20) {
    return 1;
  }
  if (!battery.isCharging && battery.levelPercent <= 35) {
    return Math.min(clamped, 2);
  }
  return clamped;
}

export function canScheduleWithConstraints(
  policy: BackgroundSyncPolicy,
  network: NetworkSnapshot,
  battery: BatterySnapshot
): { allowed: boolean; reason?: string } {
  if (!network.connected || network.connectionType === 'none') {
    return {
      allowed: false,
      reason: 'Tidak ada koneksi internet. Menunggu jaringan kembali terhubung.',
    };
  }
  if (policy.wifiOnly && network.connectionType !== 'wifi') {
    return {
      allowed: false,
      reason: 'Mode Wi-Fi Only aktif. Menunggu koneksi Wi-Fi untuk hemat kuota.',
    };
  }
  if (policy.batterySaver && !battery.isCharging && battery.levelPercent < 10) {
    return {
      allowed: false,
      reason:
        'Baterai di bawah 10% (Battery Saver aktif). Hubungkan charger atau lanjutkan manual.',
    };
  }
  return { allowed: true };
}

export function computeRetryDelayMs(
  retryCount: number,
  baseDelayMs = 1500,
  maxDelayMs = 30000,
  jitterRatio = 0,
  randomUnit = Math.random()
): number {
  const safeCount = Math.max(0, retryCount);
  const capped = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, safeCount));
  if (jitterRatio <= 0) {
    return capped;
  }
  const safeJitter = Math.min(0.5, Math.max(0, jitterRatio));
  const unit = Math.min(1, Math.max(0, randomUnit));
  const offset = Math.round((unit * 2 - 1) * capped * safeJitter);
  return Math.max(500, Math.min(maxDelayMs, capped + offset));
}

const VALID_TRANSITIONS: Record<TaskStatus, TaskAction[]> = {
  pending: ['start', 'pause', 'cancel', 'fail'],
  running: ['pause', 'complete', 'fail', 'cancel'],
  paused: ['resume', 'start', 'cancel', 'fail'],
  failed: ['retry', 'cancel'],
  cancelled: ['retry'],
  completed: [],
};

export function transitionTaskStatus(
  task: BackgroundTask,
  action: TaskAction,
  now = Date.now(),
  patch: Partial<BackgroundTask> = {}
): BackgroundTask {
  const allowedActions = VALID_TRANSITIONS[task.status] ?? [];
  if (!allowedActions.includes(action)) {
    return task;
  }

  let nextStatus: TaskStatus = task.status;
  let nextRetryCount = task.retryCount;

  switch (action) {
    case 'start':
    case 'resume':
      nextStatus = 'running';
      break;
    case 'pause':
      nextStatus = 'paused';
      break;
    case 'complete':
      nextStatus = 'completed';
      break;
    case 'fail':
      nextStatus = 'failed';
      break;
    case 'cancel':
      nextStatus = 'cancelled';
      break;
    case 'retry':
      nextStatus = 'pending';
      nextRetryCount = task.retryCount + 1;
      break;
  }

  return {
    ...task,
    ...patch,
    status: nextStatus,
    retryCount: nextRetryCount,
    updatedAt: now,
  };
}

export function recoverInterruptedTasks(
  tasks: BackgroundTask[],
  now = Date.now()
): BackgroundTask[] {
  return tasks.map((task) => {
    if (task.status === 'running') {
      return {
        ...task,
        status: 'paused',
        wasRecoveredFromInterruption: true,
        currentPhase:
          'Terhenti saat aplikasi ditutup/background — siap dilanjutkan',
        updatedAt: now,
      };
    }
    return task;
  });
}
