import { useState } from 'react';
import {
  BatchUploaderNative,
  type GitPreparedResetSession,
  type GitRepoInspectionReport,
  type GitResetExecutionResult,
  type GitResetProgressEvent,
} from '../native/capacitorBridge';

export interface GitHistoryResetCardProps {
  enabled: boolean;
  onToggleEnabled: (nextEnabled: boolean) => Promise<void> | void;
  mode: 'local' | 'connected_remote';
  onModeChange: (nextMode: 'local' | 'connected_remote') => void;
  localRepoPath: string;
  onLocalRepoPathChange: (nextPath: string) => void;
  commitMessage: string;
  onCommitMessageChange: (nextMessage: string) => void;
  connectedOwner: string;
  connectedRepo: string;
  pat: string;
  isNativeAndroid: boolean;
  resetProgress: GitResetProgressEvent | null;
  onShowToast?: (
    message: string,
    type?: 'info' | 'success' | 'warning' | 'error'
  ) => void;
  onLog?: (
    message: string,
    type?: 'info' | 'success' | 'warn' | 'error'
  ) => void;
}

export function GitHistoryResetCard({
  enabled,
  onToggleEnabled,
  mode,
  onModeChange,
  localRepoPath,
  onLocalRepoPathChange,
  commitMessage,
  onCommitMessageChange,
  connectedOwner,
  connectedRepo,
  pat,
  isNativeAndroid,
  resetProgress,
  onShowToast,
  onLog,
}: GitHistoryResetCardProps) {
  const [isBusy, setIsBusy] = useState(false);
  const [inspection, setInspection] = useState<GitRepoInspectionReport | null>(
    null
  );
  const [pendingSession, setPendingSession] =
    useState<GitPreparedResetSession | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [confirmAckChecked, setConfirmAckChecked] = useState(false);
  const [lastResult, setLastResult] = useState<GitResetExecutionResult | null>(
    null
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const handleToggle = async (next: boolean) => {
    if (isBusy) return;
    setLocalError(null);
    if (!next) {
      setInspection(null);
      if (pendingSession && isNativeAndroid) {
        await BatchUploaderNative.cancelGitHistoryReset().catch(() => {});
      }
      setPendingSession(null);
      setShowConfirmModal(false);
      setConfirmAckChecked(false);
    }
    await onToggleEnabled(next);
  };

  const handlePickSafDir = async () => {
    if (!isNativeAndroid || !enabled || isBusy) return;
    setLocalError(null);
    try {
      const res = await BatchUploaderNative.pickGitRepoDirectorySaf();
      if (res.cancelled) return;
      if (res.resolvedPath) {
        onLocalRepoPathChange(res.resolvedPath);
        if (res.hasDotGit) {
          onShowToast?.(
            `Repository Git valid terdeteksi: ${res.resolvedPath}`,
            'success'
          );
          onLog?.(
            `[Git Reset] Folder repository dipilih: ${res.resolvedPath}`,
            'info'
          );
        } else {
          onShowToast?.(
            'Folder dipilih, namun subfolder .git tidak ditemukan di root folder ini.',
            'warning'
          );
        }
      } else {
        onShowToast?.(
          'URI SAF eksternal tidak dapat dipetakan ke path POSIX. Masukkan path lokal langsung atau gunakan mode Repository Terhubung.',
          'warning'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLocalError(msg);
      onShowToast?.(msg, 'error');
    }
  };

  const handleInspectRepo = async () => {
    if (!enabled || isBusy) return;
    if (!isNativeAndroid) {
      onShowToast?.(
        'Eksekusi Git native (JGit) berjalan pada aplikasi Android APK.',
        'info'
      );
      return;
    }

    setIsBusy(true);
    setLocalError(null);
    setLastResult(null);
    try {
      const report = await BatchUploaderNative.inspectGitRepositoryForReset({
        mode,
        localRepoPath: localRepoPath.trim(),
        owner: connectedOwner.trim(),
        repo: connectedRepo.trim(),
        token: pat.trim() || undefined,
      });
      setInspection(report);
      if (report.canProceed) {
        onShowToast?.(
          `Inspeksi Git siap (${report.workingTreeFileCount} file proyek terdeteksi).`,
          'success'
        );
        onLog?.(
          `[Git Reset] Inspeksi OK: ${report.workingTreeFileCount} file, branch aktif=${report.currentBranch || 'detached'}, remote=${report.remoteOriginUrl || '-'}`,
          'success'
        );
      } else {
        const blocker = report.blockingReasons.join(' ');
        setLocalError(blocker);
        onShowToast?.(blocker, 'warning');
        onLog?.(`[Git Reset] Inspeksi menemukan kendala: ${blocker}`, 'warn');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLocalError(msg);
      onShowToast?.(msg, 'error');
      onLog?.(`[Git Reset] Inspeksi gagal: ${msg}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handlePrepareOrphanReset = async () => {
    if (!enabled || isBusy) return;
    if (!isNativeAndroid) {
      onShowToast?.(
        'Proses orphan branch native hanya tersedia di build Android APK.',
        'info'
      );
      return;
    }

    setIsBusy(true);
    setLocalError(null);
    setLastResult(null);
    setConfirmAckChecked(false);
    try {
      await BatchUploaderNative.updateGitHistoryResetConfig({
        enabled: true,
        targetBranch: 'main',
        commitMessage:
          commitMessage.trim() ||
          'chore: initial commit (reset total riwayat Git)',
        localRepoPath: localRepoPath.trim(),
      });

      const prepared = await BatchUploaderNative.prepareGitHistoryReset({
        mode,
        localRepoPath: localRepoPath.trim(),
        owner: connectedOwner.trim(),
        repo: connectedRepo.trim(),
        commitMessage: commitMessage.trim() || undefined,
        token: pat.trim() || undefined,
      });
      setPendingSession(prepared);
      setShowConfirmModal(true);
      onShowToast?.(
        'Orphan branch siap! Konfirmasi eksplisit diperlukan sebelum force-with-lease push.',
        'warning'
      );
      onLog?.(
        `[Git Reset] Tahap persiapan selesai (commit ${prepared.newCommitSha.slice(0, 7)}, ${prepared.workingTreeFilesAfter} file). Menunggu konfirmasi force push.`,
        'warn'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLocalError(msg);
      onShowToast?.(msg, 'error');
      onLog?.(`[Git Reset] Persiapan gagal: ${msg}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmForcePush = async () => {
    if (!enabled || !pendingSession || !confirmAckChecked || isBusy) return;
    setIsBusy(true);
    setLocalError(null);
    try {
      const result = await BatchUploaderNative.confirmGitHistoryResetPush({
        confirmationToken: pendingSession.confirmationToken,
        owner: connectedOwner.trim(),
        token: pat.trim() || undefined,
      });
      setPendingSession(null);
      setShowConfirmModal(false);
      setConfirmAckChecked(false);
      setLastResult(result);
      onShowToast?.(result.message, 'success');
      onLog?.(`[Git Reset] ${result.message}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLocalError(msg);
      onShowToast?.(msg, 'error');
      onLog?.(`[Git Reset] Force push gagal: ${msg}`, 'error');
    } finally {
      setIsBusy(false);
    }
  };

  const handleCancelConfirmation = async () => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      await BatchUploaderNative.cancelGitHistoryReset();
      setPendingSession(null);
      setShowConfirmModal(false);
      setConfirmAckChecked(false);
      onShowToast?.(
        'Force push dibatalkan. Branch lokal & file proyek tetap aman.',
        'info'
      );
      onLog?.(
        '[Git Reset] Konfirmasi dibatalkan pengguna; rollback lokal selesai.',
        'warn'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLocalError(msg);
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <>
      <section className="card" aria-labelledby="gitHistoryResetHeading">
        <div className="card-header">
          <h2 id="gitHistoryResetHeading" className="card-title">
            Reset Total Git Commit History (Orphan Branch)
          </h2>
          <span
            className={`badge ${enabled ? 'badge-warning' : 'badge-ready'}`}
          >
            {enabled ? 'AKTIF · ORPHAN MIGRATION' : 'NONAKTIF (AMAN)'}
          </span>
        </div>

        <label className="switch-row" htmlFor="enableOrphanHistoryResetCheck">
          <div className="switch-label-group">
            <span className="switch-title">
              Aktifkan Reset Total Riwayat Commit (Orphan Branch)
            </span>
            <span className="switch-desc">
              Saat nonaktif (default), seluruh proses batch upload, autentikasi,
              dan manajemen repository berjalan normal tanpa perubahan riwayat
              Git. Saat aktif, reset tetap memerlukan pemicu manual dan
              konfirmasi eksplisit sebelum <code>--force-with-lease</code>.
            </span>
          </div>
          <span className="ui-switch warning">
            <input
              type="checkbox"
              id="enableOrphanHistoryResetCheck"
              checked={enabled}
              disabled={isBusy}
              onChange={(e) => handleToggle(e.target.checked)}
            />
            <span className="ui-switch-slider" />
          </span>
        </label>

        {!enabled ? (
          <div className="bio-cap-banner">
            <div>
              <strong>Status Perlindungan Riwayat Commit:</strong>{' '}
              <span className="stat-ok">NONAKTIF</span>
              <p className="switch-desc">
                Fitur orphan branch dimatikan. Batch uploader menggunakan alur
                commit standar tanpa menghapus atau menimpa riwayat commit.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="form-group">
              <span className="field-label">
                Sumber Repository Target Reset
                <small>Pilih lokal (.git) atau repo terhubung</small>
              </span>
              <div className="visibility-toggle" role="group" aria-label="Sumber Repository Reset">
                <button
                  type="button"
                  className={`visibility-btn ${
                    mode === 'local' ? 'active-public' : ''
                  }`}
                  disabled={isBusy}
                  onClick={() => {
                    onModeChange('local');
                    setInspection(null);
                  }}
                >
                  Repository Lokal (.git)
                </button>
                <button
                  type="button"
                  className={`visibility-btn ${
                    mode === 'connected_remote' ? 'active-private' : ''
                  }`}
                  disabled={isBusy}
                  onClick={() => {
                    onModeChange('connected_remote');
                    setInspection(null);
                  }}
                >
                  Repo GitHub Terhubung
                </button>
              </div>
            </div>

            {mode === 'local' ? (
              <div className="form-group">
                <label htmlFor="gitResetLocalPathInput">
                  Path Direktori Repository Git Lokal
                  <small>Harus memiliki folder .git</small>
                </label>
                <div className="token-wrapper">
                  <input
                    type="text"
                    id="gitResetLocalPathInput"
                    value={localRepoPath}
                    disabled={isBusy}
                    onChange={(e) => onLocalRepoPathChange(e.target.value)}
                    placeholder="/storage/emulated/0/ProyekSaya"
                  />
                  {isNativeAndroid && (
                    <button
                      type="button"
                      className="btn-ui btn-sm"
                      disabled={isBusy}
                      onClick={handlePickSafDir}
                    >
                      Pilih Folder
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="bio-cap-banner">
                <div>
                  <strong>Repository Target GitHub:</strong>{' '}
                  <code>
                    {connectedOwner.trim() && connectedRepo.trim()
                      ? `${connectedOwner.trim()}/${connectedRepo.trim()}`
                      : 'Belum diatur di langkah 1'}
                  </code>
                  <p className="switch-desc">
                    Menkloning mirror aman ke penyimpanan privat aplikasi,
                    mempertahankan seluruh file proyek, lalu menjalankan
                    orphan branch <code>latest_branch</code> &rarr;{' '}
                    <code>main</code>.
                  </p>
                </div>
              </div>
            )}

            <div className="form-group">
              <label htmlFor="gitResetCommitMsgInput">
                Pesan Initial Commit Baru
                <small>Target branch: main</small>
              </label>
              <input
                type="text"
                id="gitResetCommitMsgInput"
                value={commitMessage}
                disabled={isBusy}
                onChange={(e) => onCommitMessageChange(e.target.value)}
                placeholder="chore: initial commit (reset total riwayat Git)"
              />
            </div>

            {resetProgress &&
              resetProgress.stage !== 'IDLE' && (
                <div className="progress-section" role="status" aria-live="polite">
                  <div className="progress-header">
                    <span>
                      [{resetProgress.stage}] {resetProgress.message}
                    </span>
                    <span>{resetProgress.progressPercent}%</span>
                  </div>
                  <div className="progress-track">
                    <div
                      className="progress-fill"
                      style={{ width: `${resetProgress.progressPercent}%` }}
                    />
                  </div>
                </div>
              )}

            {localError && (
              <div className="bio-cap-banner" role="alert">
                <div>
                  <strong className="stat-err">Kendala Git Reset:</strong>
                  <p className="switch-desc">{localError}</p>
                </div>
              </div>
            )}

            {inspection && (
              <div className="bio-cap-banner">
                <div>
                  <strong>
                    Hasil Inspeksi Git (
                    <span className={inspection.canProceed ? 'stat-ok' : 'stat-err'}>
                      {inspection.canProceed ? 'SIAP' : 'TERBLOKIR'}
                    </span>
                    ):
                  </strong>
                  <p className="switch-desc">
                    File working tree: <code>{inspection.workingTreeFileCount}</code> ·
                    Belum di-commit: <code>{inspection.uncommittedChangesCount}</code> ·
                    Untracked: <code>{inspection.untrackedCount}</code> ·
                    Branch <code>main</code>:{' '}
                    <code>{inspection.hasMainBranch ? 'Ada' : 'Belum ada'}</code> ·
                    Remote: <code>{inspection.remoteOriginUrl || 'Tidak ada'}</code>
                  </p>
                  {inspection.warnings.map((w, i) => (
                    <p key={i} className="switch-desc">
                      &bull; {w}
                    </p>
                  ))}
                  {inspection.blockingReasons.map((b, i) => (
                    <p key={i} className="task-error-msg">
                      &bull; {b}
                    </p>
                  ))}
                </div>
              </div>
            )}

            {lastResult && (
              <div className="bio-cap-banner">
                <div>
                  <strong className="stat-ok">Reset Riwayat Berhasil:</strong>
                  <p className="switch-desc">
                    {lastResult.message} (Remote terverifikasi:{' '}
                    <code>{lastResult.remoteVerified ? 'YA' : 'TIDAK'}</code>)
                  </p>
                </div>
              </div>
            )}

            <div className="bio-settings-actions">
              <button
                type="button"
                id="inspectGitResetBtn"
                className="btn-ui btn-sm"
                disabled={isBusy}
                onClick={handleInspectRepo}
              >
                Periksa Status Git &amp; Remote
              </button>
              <button
                type="button"
                id="prepareGitResetBtn"
                className="btn-ui btn-sm btn-danger"
                disabled={isBusy}
                onClick={handlePrepareOrphanReset}
              >
                Siapkan Orphan Branch (latest_branch)
              </button>
              {pendingSession && !showConfirmModal && (
                <button
                  type="button"
                  className="btn-ui btn-sm btn-accent"
                  disabled={isBusy}
                  onClick={() => setShowConfirmModal(true)}
                >
                  Buka Konfirmasi Force Push
                </button>
              )}
            </div>

            {!isNativeAndroid && (
              <p className="switch-desc">
                Mode Web Preview: Konfigurasi switch disimpan lokal. Eksekusi
                Git native (JGit <code>checkout --orphan</code>,{' '}
                <code>add -A</code>, <code>--force-with-lease</code>) dijalankan
                pada aplikasi Android APK.
              </p>
            )}

            <details className="guide-box">
              <summary>Alur Eksekusi Aman Orphan Branch Migration</summary>
              <ol>
                <li>
                  Validasi repository, status Git, file proyek, remote{' '}
                  <code>origin</code>, dan token PAT GitHub.
                </li>
                <li>
                  <code>git checkout --orphan latest_branch</code> dengan
                  mempertahankan seluruh file &amp; struktur folder saat ini.
                </li>
                <li>
                  <code>git add -A</code> memasukkan seluruh file proyek
                  termasuk perubahan belum di-commit ke staging area.
                </li>
                <li>
                  Membuat satu initial commit baru dan memvalidasi branch baru
                  beserta 0 parent commit.
                </li>
                <li>
                  Menghapus referensi branch lama <code>main</code> (jika ada)
                  setelah branch pengganti tervalidasi, lalu mengubah nama{' '}
                  <code>latest_branch</code> menjadi <code>main</code>.
                </li>
                <li>
                  Menampilkan konfirmasi eksplisit sebelum menjalankan{' '}
                  <code>git push --force-with-lease origin main</code>.
                </li>
              </ol>
            </details>
          </>
        )}
      </section>

      {pendingSession && showConfirmModal && (
        <div
          id="gitOrphanConfirmModal"
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gitOrphanConfirmTitle"
        >
          <div className="modal-box">
            <div className="modal-header">
              <span id="gitOrphanConfirmTitle" className="modal-title">
                Konfirmasi Force-With-Lease Push
              </span>
              <span className="badge badge-warning">TAHAP AKHIR</span>
            </div>

            <div className="modal-body">
              <p className="switch-desc">
                Orphan branch <code>{pendingSession.orphanBranchName}</code>{' '}
                sudah berhasil dibuat, divalidasi, dan diganti namanya menjadi{' '}
                <code>{pendingSession.targetBranch}</code>. Tindakan berikutnya
                akan menulis ulang seluruh riwayat commit pada remote GitHub
                menjadi 1 initial commit baru.
              </p>

              <div className="bio-cap-banner">
                <div>
                  <p className="switch-desc">
                    <strong>Remote Origin:</strong>{' '}
                    <code>{pendingSession.remoteOriginUrl}</code>
                  </p>
                  <p className="switch-desc">
                    <strong>Target Branch:</strong>{' '}
                    <code>{pendingSession.targetBranch}</code> (
                    {pendingSession.mainBranchExisted
                      ? `SHA lama: ${pendingSession.oldLocalMainSha?.slice(0, 7) || '-'}`
                      : 'Branch baru'}
                    )
                  </p>
                  <p className="switch-desc">
                    <strong>Initial Commit Baru:</strong>{' '}
                    <code>{pendingSession.newCommitSha.slice(0, 12)}</code> (0
                    parent)
                  </p>
                  <p className="switch-desc">
                    <strong>File Proyek Dipertahankan:</strong>{' '}
                    <code>{pendingSession.workingTreeFilesAfter}</code> file (
                    {pendingSession.stagedFilesCount} ter-stage,{' '}
                    {pendingSession.uncommittedMergedCount} perubahan lokal
                    digabung)
                  </p>
                  <p className="switch-desc">
                    <strong>Lease SHA Remote:</strong>{' '}
                    <code>
                      {pendingSession.expectedRemoteMainSha?.slice(0, 12) ||
                        '0000000 (ref baru)'}
                    </code>
                  </p>
                </div>
              </div>

              <label className="ghx-checkbox-row" htmlFor="gitResetAckCheck">
                <input
                  type="checkbox"
                  id="gitResetAckCheck"
                  checked={confirmAckChecked}
                  disabled={isBusy}
                  onChange={(e) => setConfirmAckChecked(e.target.checked)}
                />
                <span>
                  Saya mengonfirmasi eksekusi{' '}
                  <code>
                    git push --force-with-lease origin{' '}
                    {pendingSession.targetBranch}
                  </code>{' '}
                  untuk mengganti riwayat commit menjadi 1 initial commit.
                </span>
              </label>

              {localError && <p className="task-error-msg">{localError}</p>}
            </div>

            <div className="ghx-modal-footer">
              <button
                type="button"
                id="cancelGitResetPushBtn"
                className="btn-ui btn-sm btn-ghost"
                disabled={isBusy}
                onClick={handleCancelConfirmation}
              >
                Batalkan &amp; Pulihkan
              </button>
              <button
                type="button"
                id="confirmGitResetPushBtn"
                className="btn-ui btn-sm btn-danger"
                disabled={!confirmAckChecked || isBusy}
                onClick={handleConfirmForcePush}
              >
                {isBusy
                  ? 'Mengirim Push...'
                  : 'Konfirmasi & Push (--force-with-lease)'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
