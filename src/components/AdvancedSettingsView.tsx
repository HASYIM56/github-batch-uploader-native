import { useCallback, useEffect, useState } from 'react';
import type {
  AppThemeId,
  BackgroundSyncPolicy,
  BatterySnapshot,
  NetworkSnapshot,
  ThemeVisualOptions,
} from '../core/types';
import type { BiometricSecurityState } from '../native/biometricBridge';
import {
  getNotificationDiagnostics,
  type NotificationDiagnostics,
  openNativeBatteryOptimizationSettings,
  openNativeNotificationSettings,
  requestNativeNotificationPermission,
  sendTestHeadsUpNotification,
} from '../native/capacitorBridge';
import { BiometricSettingsCard } from './BiometricSettingsCard';
import { GitHistoryResetCard } from './GitHistoryResetCard';
import { ThemeSelectorCard } from './ThemeSelectorCard';

interface AdvancedSettingsViewProps {
  activeTheme: AppThemeId;
  themeOptions: ThemeVisualOptions;
  onSelectTheme: (theme: AppThemeId) => void;
  onUpdateThemeOptions: (patch: Partial<ThemeVisualOptions>) => void;
  onResetThemeOptions: () => void;
  onOpenThemeSelector: () => void;
  concurrency: number;
  onConcurrencyChange: (val: number) => void;
  customIgnoreInput: string;
  onCustomIgnoreInputChange: (val: string) => void;
  enableCustomIgnore: boolean;
  onEnableCustomIgnoreChange: (val: boolean) => void;
  compactMode: boolean;
  onCompactModeChange: (val: boolean) => void;
  soundFx: boolean;
  onSoundFxChange: (val: boolean) => void;
  forcePush: boolean;
  onForcePushChange: (val: boolean) => void;
  syncPolicy: BackgroundSyncPolicy;
  onSyncPolicyChange: (patch: Partial<BackgroundSyncPolicy>) => void;
  isNativeAndroid: boolean;
  network: NetworkSnapshot;
  battery: BatterySnapshot;
  biometricState?: BiometricSecurityState | null;
  onBiometricStateChange?: (next: BiometricSecurityState) => void;
  onBiometricLocked?: (next: BiometricSecurityState) => void;
  enableOrphanHistoryReset: boolean;
  onToggleOrphanHistoryReset: (nextEnabled: boolean) => Promise<void> | void;
  orphanResetMode: 'local' | 'connected_remote';
  onOrphanResetModeChange: (nextMode: 'local' | 'connected_remote') => void;
  orphanResetLocalRepoPath: string;
  onOrphanResetLocalRepoPathChange: (nextPath: string) => void;
  orphanResetCommitMessage: string;
  onOrphanResetCommitMessageChange: (nextMessage: string) => void;
  connectedOwner: string;
  connectedRepo: string;
  pat: string;
  gitResetProgress: import('../native/capacitorBridge').GitResetProgressEvent | null;
  onShowToast?: (message: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  onLog?: (message: string, type?: 'info' | 'success' | 'warn' | 'error') => void;
}

export function AdvancedSettingsView({
  concurrency,
  onConcurrencyChange,
  customIgnoreInput,
  onCustomIgnoreInputChange,
  enableCustomIgnore,
  onEnableCustomIgnoreChange,
  compactMode,
  onCompactModeChange,
  soundFx,
  onSoundFxChange,
  forcePush,
  onForcePushChange,
  syncPolicy,
  onSyncPolicyChange,
  isNativeAndroid,
  network,
  battery,
  biometricState,
  onBiometricStateChange,
  onBiometricLocked,
  enableOrphanHistoryReset,
  onToggleOrphanHistoryReset,
  orphanResetMode,
  onOrphanResetModeChange,
  orphanResetLocalRepoPath,
  onOrphanResetLocalRepoPathChange,
  orphanResetCommitMessage,
  onOrphanResetCommitMessageChange,
  connectedOwner,
  connectedRepo,
  pat,
  gitResetProgress,
  onShowToast,
  onLog,
  activeTheme,
  themeOptions,
  onSelectTheme,
  onUpdateThemeOptions,
  onResetThemeOptions,
  onOpenThemeSelector,
}: AdvancedSettingsViewProps) {
  const [notifDiag, setNotifDiag] = useState<NotificationDiagnostics | null>(null);
  const [notifBusy, setNotifBusy] = useState(false);

  const refreshNotifDiagnostics = useCallback(async () => {
    if (!isNativeAndroid) return;
    const diag = await getNotificationDiagnostics();
    if (diag) setNotifDiag(diag);
  }, [isNativeAndroid]);

  useEffect(() => {
    if (!isNativeAndroid) return;
    refreshNotifDiagnostics();
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshNotifDiagnostics();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [isNativeAndroid, refreshNotifDiagnostics]);

  const handleRequestNotifPermission = async () => {
    if (!isNativeAndroid || notifBusy) return;
    setNotifBusy(true);
    try {
      const res = await requestNativeNotificationPermission();
      if (res) {
        setNotifDiag(res);
        if (res.granted && res.headsUpReady) {
          onShowToast?.('Izin notifikasi diberikan. Heads-Up banner siap!', 'success');
          onLog?.('Izin POST_NOTIFICATIONS diberikan (IMPORTANCE_HIGH siap).', 'success');
        } else if (res.openSettingsRecommended) {
          onShowToast?.(
            'Izin/channel notifikasi diblokir sistem. Buka Pengaturan Channel untuk mengaktifkan banner.',
            'warning'
          );
          onLog?.('Disarankan membuka pengaturan notifikasi Android.', 'warn');
        }
      }
    } finally {
      setNotifBusy(false);
    }
  };

  const handleOpenHeadsUpChannelSettings = async () => {
    if (!isNativeAndroid || notifBusy) return;
    setNotifBusy(true);
    try {
      const updated = await openNativeNotificationSettings(
        notifDiag?.alertsChannelId || 'gh_batch_upload_alerts_high_v1'
      );
      if (updated) setNotifDiag(updated);
    } finally {
      setNotifBusy(false);
    }
  };

  const handleSendTestHeadsUp = async () => {
    if (!isNativeAndroid || notifBusy) return;
    setNotifBusy(true);
    try {
      const res = await sendTestHeadsUpNotification();
      if (res.diagnostics) setNotifDiag(res.diagnostics);
      if (res.sent) {
        onShowToast?.(
          'Notifikasi tes Heads-Up dikirim! Periksa banner di bagian atas layar.',
          'success'
        );
        onLog?.('Tes Heads-Up Notification dikirim ke NotificationManager.', 'info');
      } else {
        onShowToast?.(
          'Gagal mengirim notifikasi: izin POST_NOTIFICATIONS belum aktif.',
          'warning'
        );
      }
    } finally {
      setNotifBusy(false);
    }
  };

  const handleOpenBatterySettings = async () => {
    if (!isNativeAndroid || notifBusy) return;
    setNotifBusy(true);
    try {
      const updated = await openNativeBatteryOptimizationSettings();
      if (updated) setNotifDiag(updated);
    } finally {
      setNotifBusy(false);
    }
  };

  return (
    <>
      <ThemeSelectorCard
        activeTheme={activeTheme}
        themeOptions={themeOptions}
        onSelectTheme={onSelectTheme}
        onUpdateOptions={onUpdateThemeOptions}
        onResetOptions={onResetThemeOptions}
        onOpenLivePreviewModal={onOpenThemeSelector}
      />

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            Opsi Lanjutan, Filter &amp; Performa API
          </h2>
        </div>

        <div className="form-group">
          <label htmlFor="concurrencyRange">
            Kecepatan Paralel Upload Blob
            <small>{concurrency} koneksi bersamaan</small>
          </label>
          <div className="slider-row">
            <span className="slider-caption">
              1 (Aman)
            </span>
            <input
              type="range"
              id="concurrencyRange"
              min={1}
              max={8}
              value={concurrency}
              onChange={(e) =>
                onConcurrencyChange(parseInt(e.target.value, 10))
              }
            />
            <span className="slider-caption">
              8 (Cepat)
            </span>
          </div>
        </div>

        <div className="form-group">
          <label htmlFor="customIgnoreInput">
            Filter Ekstensi / Folder Kustom
            <small>Pisahkan dengan koma</small>
          </label>
          <input
            type="text"
            id="customIgnoreInput"
            value={customIgnoreInput}
            onChange={(e) => onCustomIgnoreInputChange(e.target.value)}
            placeholder="contoh: node_modules, dist, *.tmp, .env"
          />
        </div>

        <label className="switch-row" htmlFor="enableCustomIgnoreCheck">
          <div className="switch-label-group">
            <span className="switch-title">Aktifkan Filter Kustom</span>
            <span className="switch-desc">
              Otomatis lewati folder/pola di atas saat memilih folder
            </span>
          </div>
          <span className="ui-switch">
            <input
              type="checkbox"
              id="enableCustomIgnoreCheck"
              checked={enableCustomIgnore}
              onChange={(e) => onEnableCustomIgnoreChange(e.target.checked)}
            />
            <span className="ui-switch-slider" />
          </span>
        </label>

        <label className="switch-row" htmlFor="compactModeCheck">
          <div className="switch-label-group">
            <span className="switch-title">Mode Tabel Ringkas (Compact)</span>
            <span className="switch-desc">
              Tampilkan lebih banyak baris file dalam satu layar
            </span>
          </div>
          <span className="ui-switch">
            <input
              type="checkbox"
              id="compactModeCheck"
              checked={compactMode}
              onChange={(e) => onCompactModeChange(e.target.checked)}
            />
            <span className="ui-switch-slider" />
          </span>
        </label>

        <label className="switch-row" htmlFor="soundFxCheck">
          <div className="switch-label-group">
            <span className="switch-title">Efek Suara Notifikasi</span>
            <span className="switch-desc">
              Putar nada lembut saat proses upload selesai atau gagal
            </span>
          </div>
          <span className="ui-switch success">
            <input
              type="checkbox"
              id="soundFxCheck"
              checked={soundFx}
              onChange={(e) => onSoundFxChange(e.target.checked)}
            />
            <span className="ui-switch-slider" />
          </span>
        </label>

        <label className="switch-row" htmlFor="forcePushCheck">
          <div className="switch-label-group">
            <span className="switch-title">Force Update Branch Ref</span>
            <span className="switch-desc">
              Gunakan <code>force: true</code> jika terjadi konflik
              non-fast-forward
            </span>
          </div>
          <span className="ui-switch warning">
            <input
              type="checkbox"
              id="forcePushCheck"
              checked={forcePush}
              onChange={(e) => onForcePushChange(e.target.checked)}
            />
            <span className="ui-switch-slider" />
          </span>
        </label>
      </section>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            Background Task, Hemat Baterai &amp; Android Engine
          </h2>
        </div>

        <label className="switch-row" htmlFor="fgServiceCheck">
          <div className="switch-label-group">
            <span className="switch-title">
              Foreground Service + Notifikasi Persisten
            </span>
            <span className="switch-desc">
              Jaga upload batch tetap berjalan saat layar mati atau pindah
              aplikasi
            </span>
          </div>
          <span className="ui-switch success">
            <input
              type="checkbox"
              id="fgServiceCheck"
              checked={syncPolicy.useForegroundService}
              onChange={(e) =>
                onSyncPolicyChange({ useForegroundService: e.target.checked })
              }
            />
            <span className="ui-switch-slider" />
          </span>
        </label>

        <label className="switch-row" htmlFor="batterySaverCheck">
          <div className="switch-label-group">
            <span className="switch-title">
              Mode Hemat Baterai (Adaptive Throttle)
            </span>
            <span className="switch-desc">
              Turunkan koneksi paralel otomatis saat baterai &le;35% dan tunda
              di bawah 10%
            </span>
          </div>
          <span className="ui-switch success">
            <input
              type="checkbox"
              id="batterySaverCheck"
              checked={syncPolicy.batterySaver}
              onChange={(e) =>
                onSyncPolicyChange({ batterySaver: e.target.checked })
              }
            />
            <span className="ui-switch-slider" />
          </span>
        </label>

        <label className="switch-row" htmlFor="wifiOnlyCheck">
          <div className="switch-label-group">
            <span className="switch-title">Hanya Sinkronisasi via Wi-Fi</span>
            <span className="switch-desc">
              WorkManager menunda upload otomatis saat memakai data seluler
            </span>
          </div>
          <span className="ui-switch">
            <input
              type="checkbox"
              id="wifiOnlyCheck"
              checked={syncPolicy.wifiOnly}
              onChange={(e) =>
                onSyncPolicyChange({ wifiOnly: e.target.checked })
              }
            />
            <span className="ui-switch-slider" />
          </span>
        </label>

        <label className="switch-row" htmlFor="autoRetryCheck">
          <div className="switch-label-group">
            <span className="switch-title">Auto-Retry Saat Jaringan Pulih</span>
            <span className="switch-desc">
              Lanjutkan blob yang tersisa otomatis ketika koneksi internet
              kembali online
            </span>
          </div>
          <span className="ui-switch">
            <input
              type="checkbox"
              id="autoRetryCheck"
              checked={syncPolicy.autoRetryOnReconnect}
              onChange={(e) =>
                onSyncPolicyChange({ autoRetryOnReconnect: e.target.checked })
              }
            />
            <span className="ui-switch-slider" />
          </span>
        </label>

        <div className="form-group">
          <label htmlFor="maxRetriesSelect">
            Batas Maksimal Retry Otomatis
            <small>{syncPolicy.maxRetries}x percobaan ulang</small>
          </label>
          <select
            id="maxRetriesSelect"
            value={syncPolicy.maxRetries}
            onChange={(e) =>
              onSyncPolicyChange({ maxRetries: parseInt(e.target.value, 10) })
            }
          >
            <option value={1}>1x Retry</option>
            <option value={2}>2x Retry</option>
            <option value={3}>3x Retry (Direkomendasikan)</option>
            <option value={5}>5x Retry</option>
          </select>
        </div>

        <div className="form-group">
          <label htmlFor="transportModeSelect">
            Engine Transport Upload (Feature Flag)
            <small>
              {syncPolicy.transportMode === 'legacy_base64'
                ? 'Fallback Legacy (file kecil)'
                : 'Streaming Disk Cache O(1) RAM (30–99 MB)'}
            </small>
          </label>
          <select
            id="transportModeSelect"
            value={syncPolicy.transportMode || 'streaming_rest'}
            onChange={(e) =>
              onSyncPolicyChange({
                transportMode:
                  e.target.value === 'legacy_base64'
                    ? 'legacy_base64'
                    : 'streaming_rest',
              })
            }
          >
            <option value="streaming_rest">
              Streaming REST + Disk Staging (Direkomendasikan)
            </option>
            <option value="legacy_base64">
              Legacy Base64 (Mode Fallback Kompatibilitas)
            </option>
          </select>
        </div>

        <details className="guide-box">
          <summary>
            Status Runtime &amp; Perilaku Siklus Hidup Android
          </summary>
          <ol>
            <li>
              <strong>Mode Aktif:</strong>{' '}
              {isNativeAndroid
                ? 'Android Native Bridge (Kotlin ForegroundService + WorkManager + Room DB + SAF + EncryptedSharedPreferences)'
                : 'Web Hybrid Mode (Express Task Checkpoint + IndexedDB + GitHub REST API)'}
            </li>
            <li>
              <strong>Jaringan &amp; Baterai:</strong>{' '}
              {network.connected ? network.connectionType : 'Offline'} · Baterai{' '}
              {battery.levelPercent}% {battery.isCharging ? '(Mengisi)' : ''}
            </li>
            <li>
              <strong>Pindah App / Layar Mati:</strong> Foreground Service dengan
              notifikasi persisten melanjutkan upload tanpa terhenti timer JS.
            </li>
            <li>
              <strong>Swipe dari Recent Apps / Activity Dihancurkan:</strong>{' '}
              Metadata antrean &amp; SHA blob tersimpan di Room DB / IndexedDB;
              WorkManager melanjutkan tugas terjadwal atau memulihkan status ke{' '}
              <code>Dijeda</code> saat dibuka ulang.
            </li>
            <li>
              <strong>Force Stop Android:</strong> Sistem operasi Android
              menghentikan paksa seluruh proses &amp; WorkManager sampai pengguna
              membuka kembali aplikasi. Saat dibuka kembali, task yang terputus
              otomatis dipulihkan agar dapat dilanjutkan tanpa mengulang blob
              yang sudah sukses.
            </li>
          </ol>
        </details>
      </section>

      <section className="card" aria-labelledby="headsUpNotificationHeading">
        <div className="card-header">
          <h2 id="headsUpNotificationHeading" className="card-title">
            Notifikasi &amp; Heads-Up Banner (Android)
          </h2>
          {isNativeAndroid && notifDiag ? (
            <span
              className={`badge ${
                notifDiag.headsUpReady && !notifDiag.dndActive
                  ? 'badge-success'
                  : 'badge-warning'
              }`}
            >
              {notifDiag.headsUpReady
                ? notifDiag.dndActive
                  ? 'DND AKTIF'
                  : 'HEADS-UP AKTIF'
                : 'PERLU IZIN / CHANNEL'}
            </span>
          ) : (
            <span className="badge badge-ready">NATIVE CHANNEL</span>
          )}
        </div>

        {isNativeAndroid && notifDiag ? (
          <>
            <div className="bio-cap-banner">
              <div>
                <strong>Status Banner Layar Atas:</strong>{' '}
                <span className={notifDiag.headsUpReady ? 'stat-ok' : 'stat-err'}>
                  {notifDiag.headsUpReady ? 'SIAP (IMPORTANCE_HIGH)' : 'TERBATAS'}
                </span>
                <p className="switch-desc">{notifDiag.statusSummary}</p>
              </div>
              <button
                type="button"
                className="btn-ui btn-sm"
                onClick={refreshNotifDiagnostics}
                disabled={notifBusy}
              >
                Cek Ulang
              </button>
            </div>

            <div className="bio-settings-actions">
              {!notifDiag.postNotificationsGranted && (
                <button
                  type="button"
                  className="btn-ui btn-sm btn-accent"
                  onClick={handleRequestNotifPermission}
                  disabled={notifBusy}
                >
                  Izinkan Notifikasi (Android 13+)
                </button>
              )}
              <button
                type="button"
                className="btn-ui btn-sm btn-accent"
                onClick={handleSendTestHeadsUp}
                disabled={notifBusy}
              >
                Tes Heads-Up Banner
              </button>
              <button
                type="button"
                className="btn-ui btn-sm"
                onClick={handleOpenHeadsUpChannelSettings}
                disabled={notifBusy}
              >
                Pengaturan Channel Heads-Up
              </button>
              <button
                type="button"
                className="btn-ui btn-sm"
                onClick={handleOpenBatterySettings}
                disabled={notifBusy}
              >
                Optimasi Baterai ({notifDiag.ignoringBatteryOptimizations ? 'Bebas' : 'Aktif'})
              </button>
            </div>

            <details className="guide-box">
              <summary>Detail Diagnostik Channel &amp; OEM ({notifDiag.manufacturer})</summary>
              <ol>
                <li>
                  <strong>Progress Channel:</strong> <code>{notifDiag.progressChannelId}</code>{' '}
                  (Importance {notifDiag.progressChannelImportance} — senyap &amp; persisten)
                </li>
                <li>
                  <strong>Heads-Up Alerts Channel:</strong> <code>{notifDiag.alertsChannelId}</code>{' '}
                  (Importance {notifDiag.alertsChannelImportance} — suara, getar, banner layar atas)
                </li>
                <li>
                  <strong>Status &amp; Retry Channel:</strong> <code>{notifDiag.statusChannelId}</code>{' '}
                  (Importance {notifDiag.statusChannelImportance} — peringatan jaringan)
                </li>
                <li>
                  <strong>Do Not Disturb:</strong>{' '}
                  {notifDiag.dndActive
                    ? 'Aktif (sistem dapat menahan Heads-Up sementara)'
                    : 'Nonaktif'}
                </li>
              </ol>
            </details>
          </>
        ) : (
          <div className="bio-cap-banner">
            <div>
              <strong>Arsitektur Multi-Channel Android Native:</strong>
              <p className="switch-desc">
                Pada build Android APK, notifikasi upload dipisahkan antara channel progress persisten
                (<code>IMPORTANCE_LOW</code>) dan channel hasil/peringatan/jaringan
                (<code>IMPORTANCE_HIGH</code> + suara + getar + <code>PRIORITY_HIGH</code> + grup
                dan redaksi layar kunci biometrik) agar Heads-Up Banner muncul di bagian atas layar.
              </p>
            </div>
          </div>
        )}
      </section>

      {biometricState && onBiometricStateChange && onBiometricLocked && (
        <BiometricSettingsCard
          securityState={biometricState}
          isNativeAndroid={isNativeAndroid}
          onStateChange={onBiometricStateChange}
          onLocked={onBiometricLocked}
          onShowToast={onShowToast || (() => {})}
          onLog={onLog || (() => {})}
        />
      )}

      <GitHistoryResetCard
        enabled={enableOrphanHistoryReset}
        onToggleEnabled={onToggleOrphanHistoryReset}
        mode={orphanResetMode}
        onModeChange={onOrphanResetModeChange}
        localRepoPath={orphanResetLocalRepoPath}
        onLocalRepoPathChange={onOrphanResetLocalRepoPathChange}
        commitMessage={orphanResetCommitMessage}
        onCommitMessageChange={onOrphanResetCommitMessageChange}
        connectedOwner={connectedOwner}
        connectedRepo={connectedRepo}
        pat={pat}
        isNativeAndroid={isNativeAndroid}
        resetProgress={gitResetProgress}
        onShowToast={onShowToast}
        onLog={onLog}
      />
    </>
  );
}
