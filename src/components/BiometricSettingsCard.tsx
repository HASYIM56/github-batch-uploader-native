import { useCallback, useEffect, useState } from 'react';
import {
  BIOMETRIC_COPY,
  BiometricAuthNative,
  type BiometricAuditEvent,
  type BiometricCapabilityCode,
  type BiometricSecurityState,
  fetchBiometricAuditLogs,
  lockBiometricNow,
  setWebSimulatedCapability,
  toggleFingerprintProtection,
  updateBiometricPolicy,
} from '../native/biometricBridge';

interface BiometricSettingsCardProps {
  securityState: BiometricSecurityState;
  isNativeAndroid: boolean;
  onStateChange: (nextState: BiometricSecurityState) => void;
  onLocked: (nextState: BiometricSecurityState) => void;
  onShowToast: (message: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  onLog: (message: string, type?: 'info' | 'success' | 'warn' | 'error') => void;
}

export function BiometricSettingsCard({
  securityState,
  isNativeAndroid,
  onStateChange,
  onLocked,
  onShowToast,
  onLog,
}: BiometricSettingsCardProps) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [auditLogs, setAuditLogs] = useState<BiometricAuditEvent[]>([]);
  const [showAudit, setShowAudit] = useState(false);

  const refreshAudit = useCallback(async () => {
    const logs = await fetchBiometricAuditLogs(15);
    setAuditLogs(logs);
  }, []);

  useEffect(() => {
    if (showAudit) {
      refreshAudit();
    }
  }, [showAudit, refreshAudit, securityState.metadata.lastEventCode]);

  const handleToggleFingerprint = async (nextEnabled: boolean) => {
    if (isProcessing) return;
    setIsProcessing(true);
    try {
      const res = await toggleFingerprintProtection(nextEnabled, {
        lockOnBackground: securityState.lockOnBackground,
        reauthGraceSeconds: securityState.reauthGraceSeconds,
      });
      onStateChange(res.state);
      if (res.updated) {
        const msg = nextEnabled
          ? 'Perlindungan sidik jari 2-tahap diaktifkan.'
          : 'Perlindungan sidik jari dinonaktifkan.';
        onShowToast(msg, 'success');
        onLog(msg, 'success');
      } else {
        const msg = res.message || BIOMETRIC_COPY.CANCELLED;
        onShowToast(msg, res.outcome === 'cancelled' ? 'info' : 'warning');
        onLog(`Perubahan kunci sidik jari dibatalkan/gagal: ${msg}`, 'warn');
      }
      if (showAudit) refreshAudit();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onShowToast(msg, 'error');
      onLog(`Gagal mengubah pengaturan sidik jari: ${msg}`, 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  const handlePolicyPatch = async (patch: {
    lockOnBackground?: boolean;
    reauthGraceSeconds?: number;
  }) => {
    setIsProcessing(true);
    try {
      const res = await updateBiometricPolicy(patch);
      onStateChange(res.state);
      if (res.updated) {
        onShowToast('Kebijakan keamanan biometrik diperbarui.', 'success');
      } else if (res.message) {
        onShowToast(res.message, 'warning');
      }
      if (showAudit) refreshAudit();
    } finally {
      setIsProcessing(false);
    }
  };

  const handleLockTest = async () => {
    const lockedState = await lockBiometricNow('USER_MANUAL_LOCK');
    onLocked(lockedState);
    onLog('Aplikasi dikunci manual. Verifikasi sidik jari 2 tahap diperlukan.', 'info');
  };

  const handleOpenDeviceEnroll = async () => {
    if (!isNativeAndroid) return;
    const res = await BiometricAuthNative.openBiometricEnrollSettings();
    if (res.state) {
      onStateChange(res.state);
    }
  };

  const cap = securityState.capability;
  const isAvailable = cap.status === 'available';

  return (
    <section className="card" aria-labelledby="biometricSecurityHeading">
      <div className="card-header">
        <h2 id="biometricSecurityHeading" className="card-title">
          Keamanan Biometrik &amp; Sidik Jari (2-Tahap)
        </h2>
        <span
          className={`badge ${
            securityState.enabled ? 'badge-success' : 'badge-ready'
          }`}
        >
          {securityState.enabled ? 'AKTIF · 2-TAHAP' : 'NONAKTIF'}
        </span>
      </div>

      <div className="bio-cap-banner">
        <div>
          <strong>Status Sensor Biometrik:</strong>{' '}
          <span className={isAvailable ? 'stat-ok' : 'stat-err'}>
            {cap.status.toUpperCase()}
          </span>
          <p className="switch-desc">{cap.message}</p>
        </div>
        {cap.status === 'none_enrolled' && isNativeAndroid && (
          <button
            type="button"
            className="btn-ui btn-sm"
            onClick={handleOpenDeviceEnroll}
          >
            Daftarkan Sidik Jari
          </button>
        )}
      </div>

      <label className="switch-row" htmlFor="fingerprintEnabledCheck">
        <div className="switch-label-group">
          <span className="switch-title">
            Aktifkan Kunci Sidik Jari (BiometricPrompt 2-Tahap)
          </span>
          <span className="switch-desc">
            Wajibkan verifikasi tahap awal + konfirmasi akhir dengan Android
            Keystore CryptoObject sebelum membuka aplikasi. Perubahan status
            memerlukan verifikasi sidik jari langsung.
          </span>
        </div>
        <span className="ui-switch success">
          <input
            type="checkbox"
            id="fingerprintEnabledCheck"
            checked={securityState.enabled}
            disabled={isProcessing || (!isAvailable && !securityState.enabled)}
            onChange={(e) => handleToggleFingerprint(e.target.checked)}
          />
          <span className="ui-switch-slider" />
        </span>
      </label>

      <label className="switch-row" htmlFor="lockOnBackgroundCheck">
        <div className="switch-label-group">
          <span className="switch-title">
            Kunci Otomatis Saat Masuk Background
          </span>
          <span className="switch-desc">
            Meminta verifikasi ulang 2-tahap ketika aplikasi dibuka kembali dari
            latar belakang (melewati pemilih file SAF secara aman).
          </span>
        </div>
        <span className="ui-switch">
          <input
            type="checkbox"
            id="lockOnBackgroundCheck"
            checked={securityState.lockOnBackground}
            disabled={isProcessing}
            onChange={(e) =>
              handlePolicyPatch({ lockOnBackground: e.target.checked })
            }
          />
          <span className="ui-switch-slider" />
        </span>
      </label>

      <div className="form-group">
        <label htmlFor="reauthGraceSelect">
          Masa Tenggang Kunci Background
          <small>{securityState.reauthGraceSeconds} detik</small>
        </label>
        <select
          id="reauthGraceSelect"
          value={securityState.reauthGraceSeconds}
          disabled={isProcessing}
          onChange={(e) =>
            handlePolicyPatch({
              reauthGraceSeconds: parseInt(e.target.value, 10),
            })
          }
        >
          <option value={0}>0 detik (Kunci langsung saat kembali)</option>
          <option value={30}>30 detik</option>
          <option value={60}>1 menit</option>
          <option value={300}>5 menit</option>
        </select>
      </div>

      {!isNativeAndroid && (
        <div className="form-group">
          <label htmlFor="webSimCapabilitySelect">
            Simulasi Hardware Sensor (Mode Web Preview)
            <small>{cap.status}</small>
          </label>
          <select
            id="webSimCapabilitySelect"
            value={cap.status}
            onChange={(e) => {
              const next = setWebSimulatedCapability(
                e.target.value as BiometricCapabilityCode
              );
              onStateChange(next);
            }}
          >
            <option value="available">Tersedia &amp; Terdaftar (Available)</option>
            <option value="none_enrolled">Belum Terdaftar (None Enrolled)</option>
            <option value="no_hardware">Tidak Ada Sensor (No Hardware)</option>
            <option value="unsupported">Tidak Didukung (Unsupported)</option>
          </select>
        </div>
      )}

      <div className="bio-settings-actions">
        {securityState.enabled && (
          <button
            type="button"
            className="btn-ui btn-sm"
            onClick={handleLockTest}
          >
            Kunci Aplikasi Sekarang
          </button>
        )}
        <button
          type="button"
          className="btn-ui btn-sm btn-ghost"
          onClick={() => setShowAudit((v) => !v)}
        >
          {showAudit ? 'Tutup Log Audit Keamanan' : 'Lihat Log Audit Keamanan'}
        </button>
      </div>

      <details className="guide-box">
        <summary>
          Arsitektur Penyimpanan Lokal Go (bbolt) &amp; Android Keystore
        </summary>
        <ol>
          <li>
            <strong>Database Lokal:</strong>{' '}
            <code>{securityState.storageEngine}</code> — hanya menyimpan
            konfigurasi &amp; metadata audit non-biometrik. Gambar, pola, atau
            template sidik jari tidak pernah disimpan di database.
          </li>
          <li>
            <strong>Integritas Konfigurasi:</strong>{' '}
            <span
              className={securityState.integrityValid ? 'stat-ok' : 'stat-err'}
            >
              {securityState.integrityValid
                ? 'HMAC-SHA256 Terverifikasi'
                : 'Tampering Terdeteksi!'}
            </span>
          </li>
          <li>
            <strong>Android Keystore Alias:</strong>{' '}
            <code>{securityState.keystoreKeyAlias}</code>
          </li>
          <li>
            <strong>Statistik Autentikasi:</strong> Sukses{' '}
            <code>{securityState.metadata.totalSuccessfulUnlocks}x</code> · Gagal{' '}
            <code>{securityState.metadata.totalFailedAttempts}x</code>
          </li>
        </ol>
      </details>

      {showAudit && (
        <div className="bio-audit-list" role="region" aria-label="Log Audit Keamanan">
          {auditLogs.length === 0 ? (
            <div className="empty-state empty-state-compact">
              Belum ada catatan audit keamanan.
            </div>
          ) : (
            auditLogs.map((ev) => (
              <div key={ev.id} className="bio-audit-row">
                <span className="bio-audit-code">{ev.eventCode}</span>
                <span className="bio-audit-msg">{ev.message}</span>
                <span className="mono-muted">
                  {new Date(ev.timestamp).toLocaleTimeString('id-ID')}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
