import {
  formatBytes,
  formatEtaSeconds,
  formatSpeedBps,
} from '../core/gitPath';
import type {
  BackgroundTask,
  BatterySnapshot,
  NetworkSnapshot,
} from '../core/types';

interface BackgroundTasksCardProps {
  tasks: BackgroundTask[];
  network: NetworkSnapshot;
  battery: BatterySnapshot;
  isNativeAndroid: boolean;
  onPauseTask: (id: string) => void;
  onResumeTask: (id: string) => void;
  onRetryTask: (id: string) => void;
  onCancelTask: (id: string) => void;
  onClearFinishedTasks: () => void;
}

const STATUS_BADGE: Record<
  BackgroundTask['status'],
  { label: string; cls: string }
> = {
  pending: { label: 'Menunggu', cls: 'badge-ready' },
  running: { label: 'Berjalan', cls: 'badge-uploading' },
  paused: { label: 'Dijeda', cls: 'badge-warning' },
  completed: { label: 'Selesai ✓', cls: 'badge-success' },
  failed: { label: 'Gagal', cls: 'badge-error' },
  cancelled: { label: 'Dibatalkan', cls: 'badge-ready' },
};

export function BackgroundTasksCard({
  tasks,
  network,
  battery,
  isNativeAndroid,
  onPauseTask,
  onResumeTask,
  onRetryTask,
  onCancelTask,
  onClearFinishedTasks,
}: BackgroundTasksCardProps) {
  const hasFinished = tasks.some(
    (t) =>
      t.status === 'completed' ||
      t.status === 'failed' ||
      t.status === 'cancelled'
  );

  return (
    <section className="card" aria-label="Antrean Background Task">
      <div className="card-header">
        <h2 className="card-title">
          Antrean Background Task &amp; Sinkronisasi
        </h2>
        <div className="card-header-meta">
          <span className="mono-muted">
            {isNativeAndroid ? 'Android Service/WorkManager' : 'Web Sync Queue'} ·{' '}
            {network.connected ? network.connectionType.toUpperCase() : 'OFFLINE'} ·{' '}
            {battery.levelPercent}%{battery.isCharging ? '⚡' : ''}
          </span>
          {hasFinished && (
            <button
              type="button"
              className="btn-ui btn-sm"
              onClick={onClearFinishedTasks}
            >
              Bersihkan Selesai
            </button>
          )}
        </div>
      </div>

      {tasks.length === 0 ? (
        <div className="empty-state empty-state-compact">
          Belum ada background task. Saat upload dimulai, progress, checkpoint
          blob SHA, jeda koneksi, dan pemulihan otomatis dikelola di sini.
        </div>
      ) : (
        <div className="task-list">
          {tasks.map((task) => {
            const meta = STATUS_BADGE[task.status];
            return (
              <div key={task.id} className="task-card">
                <div className="task-card-top">
                  <div>
                    <div className="task-title-row">
                      <span>
                        {task.owner}/{task.repo}@{task.branch}
                      </span>
                      <span className={`badge ${meta.cls}`}>{meta.label}</span>
                      {task.isDryRun && (
                        <span className="badge badge-warning">Dry Run</span>
                      )}
                      {task.wasRecoveredFromInterruption && (
                        <span className="badge badge-warning">Dipulihkan</span>
                      )}
                      {task.remoteVerified && task.status === 'completed' && (
                        <span className="badge badge-success">Remote Verified ✓</span>
                      )}
                    </div>
                    <div className="task-sub-meta">
                      {task.completedFiles}/{task.totalFiles} file ·{' '}
                      {task.uploadedBytes > 0 && task.status !== 'completed'
                        ? `${formatBytes(task.uploadedBytes)} / ${formatBytes(task.totalBytes)}`
                        : formatBytes(task.totalBytes)}
                      {task.speedBytesPerSec && task.status === 'running'
                        ? ` · ${formatSpeedBps(task.speedBytesPerSec)}`
                        : ''}
                      {task.etaSeconds && task.status === 'running'
                        ? ` · ETA ${formatEtaSeconds(task.etaSeconds)}`
                        : ''}{' '}
                      · {task.currentPhase}
                    </div>
                  </div>

                  <div className="task-actions">
                    {task.status === 'running' && (
                      <button
                        type="button"
                        className="btn-ui btn-sm"
                        onClick={() => onPauseTask(task.id)}
                      >
                        Jeda
                      </button>
                    )}
                    {(task.status === 'paused' || task.status === 'pending') && (
                      <button
                        type="button"
                        className="btn-ui btn-accent btn-sm"
                        onClick={() => onResumeTask(task.id)}
                      >
                        Lanjutkan
                      </button>
                    )}
                    {(task.status === 'failed' || task.status === 'cancelled') && (
                      <button
                        type="button"
                        className="btn-ui btn-accent btn-sm"
                        onClick={() => onRetryTask(task.id)}
                      >
                        Coba Lagi
                      </button>
                    )}
                    {(task.status === 'running' ||
                      task.status === 'paused' ||
                      task.status === 'pending') && (
                      <button
                        type="button"
                        className="btn-ui btn-danger btn-sm"
                        onClick={() => onCancelTask(task.id)}
                      >
                        Batalkan
                      </button>
                    )}
                    {task.commitUrl && (
                      <a
                        className="history-link"
                        href={task.commitUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Commit ↗
                      </a>
                    )}
                  </div>
                </div>

                <div className="progress-track progress-track-thin">
                  <div
                    className="progress-fill"
                    style={{ width: `${task.progressPercent}%` }}
                  />
                </div>
                {task.errorMessage && (
                  <div className="task-error-msg">
                    {task.errorMessage}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
