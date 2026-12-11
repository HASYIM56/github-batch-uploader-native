import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BIOMETRIC_COPY,
  BiometricAuthNative,
  type BiometricSecurityState,
  triggerBiometricStep,
} from '../native/biometricBridge';
import type { AppThemeId } from '../core/types';
import {
  FingerprintScannerSvg,
  type ScannerVisualState,
} from './FingerprintScannerSvg';

interface BiometricLockScreenProps {
  securityState: BiometricSecurityState;
  isNativeAndroid: boolean;
  theme: AppThemeId;
  onUnlocked: (nextState: BiometricSecurityState) => void;
  onStateUpdated: (nextState: BiometricSecurityState) => void;
  onLog: (message: string, type?: 'info' | 'success' | 'warn' | 'error') => void;
}

export function BiometricLockScreen({
  securityState,
  isNativeAndroid,
  theme,
  onUnlocked,
  onStateUpdated,
  onLog,
}: BiometricLockScreenProps) {
  const activeStage: 1 | 2 = securityState.stage1Completed ? 2 : 1;
  const [scannerState, setScannerState] = useState<ScannerVisualState>('idle');
  const [statusMessage, setStatusMessage] = useState<string>(
    BIOMETRIC_COPY.PLACE_FINGER
  );
  const [isPromptBusy, setIsPromptBusy] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const autoPromptedStageRef = useRef<number | null>(null);

  const runVerificationStep = useCallback(
    async (
      targetStage: 1 | 2,
      webSimOutcome: 'success' | 'failed' | 'cancelled' = 'success'
    ) => {
      if (isPromptBusy) return;
      setIsPromptBusy(true);
      setScannerState('scanning');
      setStatusMessage(BIOMETRIC_COPY.PLACE_FINGER);

      try {
        const res = await triggerBiometricStep(targetStage, webSimOutcome);
        if (res.state) {
          onStateUpdated(res.state);
        }

        if (res.verified) {
          setScannerState('success');
          setStatusMessage(BIOMETRIC_COPY.SUCCESS);
          onLog(
            `Verifikasi sidik jari tahap ${targetStage}/2 berhasil.`,
            'success'
          );

          if (targetStage === 2 && res.state?.isUnlocked) {
            window.setTimeout(() => {
              onUnlocked(res.state!);
            }, 340);
          } else if (targetStage === 1) {
            // Brief visual transition before presenting Stage 2 confirmation
            window.setTimeout(() => {
              setScannerState('idle');
              setStatusMessage(
                'Tahap 1 selesai. Lanjutkan konfirmasi sidik jari Tahap 2.'
              );
            }, 420);
          }
        } else if (res.outcome === 'cancelled') {
          setScannerState('cancelled');
          setStatusMessage(BIOMETRIC_COPY.CANCELLED);
          onLog(
            `Autentikasi sidik jari tahap ${targetStage} dibatalkan.`,
            'warn'
          );
        } else {
          setScannerState('error');
          setStatusMessage(res.message || BIOMETRIC_COPY.FAILED);
          onLog(
            `Verifikasi sidik jari tahap ${targetStage} gagal: ${res.message}`,
            'error'
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setScannerState('error');
        setStatusMessage(msg || BIOMETRIC_COPY.FAILED);
        onLog(`Kesalahan sistem biometrik: ${msg}`, 'error');
      } finally {
        setIsPromptBusy(false);
      }
    },
    [isPromptBusy, onLog, onStateUpdated, onUnlocked]
  );

  // Trigger Stage 1 automatically once on initial lock presentation (and Stage 2 once after Stage 1 passes)
  useEffect(() => {
    if (!isNativeAndroid) return;
    if (securityState.isUnlocked) return;
    if (securityState.capability.status !== 'available') return;
    if (securityState.tamperDetected) return;
    if (autoPromptedStageRef.current === activeStage) return;

    autoPromptedStageRef.current = activeStage;
    const delay = activeStage === 1 ? 180 : 480;
    const timer = window.setTimeout(() => {
      runVerificationStep(activeStage);
    }, delay);

    return () => window.clearTimeout(timer);
  }, [
    activeStage,
    isNativeAndroid,
    runVerificationStep,
    securityState.capability.status,
    securityState.isUnlocked,
    securityState.tamperDetected,
  ]);

  // Listen for live onAuthenticationFailed signals from OS BiometricPrompt dialog
  useEffect(() => {
    if (!isNativeAndroid) return;
    const promise = BiometricAuthNative.addListener(
      'biometricAttemptFailed',
      (ev) => {
        setScannerState('error');
        setStatusMessage(ev.message || BIOMETRIC_COPY.FAILED);
      }
    );
    return () => {
      promise.then((h) => h.remove()).catch(() => {});
    };
  }, [isNativeAndroid]);

  const capability = securityState.capability;
  const isHardwareBlocked = capability.status !== 'available';

  const handleOpenEnrollSettings = useCallback(async () => {
    if (!isNativeAndroid) return;
    try {
      const res = await BiometricAuthNative.openBiometricEnrollSettings();
      if (res.state) {
        onStateUpdated(res.state);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(msg);
    }
  }, [isNativeAndroid, onStateUpdated]);

  const handleEmergencyReset = useCallback(async () => {
    if (!isNativeAndroid || isResetting) return;
    setIsResetting(true);
    try {
      const res = await BiometricAuthNative.emergencyResetLockWithDataWipe();
      setStatusMessage(res.message);
      if (res.state) {
        onStateUpdated(res.state);
        if (res.state.isUnlocked) {
          onUnlocked(res.state);
        }
      }
    } finally {
      setIsResetting(false);
    }
  }, [isNativeAndroid, isResetting, onStateUpdated, onUnlocked]);

  const handlePrimaryAction = useCallback(() => {
    if (!isHardwareBlocked) {
      void runVerificationStep(activeStage, 'success');
      return;
    }
    if (capability.status === 'none_enrolled' && isNativeAndroid) {
      void handleOpenEnrollSettings();
      return;
    }
    if (isNativeAndroid) {
      void handleEmergencyReset();
    }
  }, [
    activeStage,
    capability.status,
    handleEmergencyReset,
    handleOpenEnrollSettings,
    isHardwareBlocked,
    isNativeAndroid,
    runVerificationStep,
  ]);

  const effectiveStatusText = isHardwareBlocked
    ? capability.message
    : securityState.tamperDetected
      ? 'Perubahan konfigurasi terdeteksi. Verifikasi ulang diperlukan.'
      : statusMessage;

  const effectiveStatusClass = isHardwareBlocked || securityState.tamperDetected
    ? 'error'
    : scannerState;

  return (
    <div
      className="bio-lock-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bioLockTitle"
    >
      <div className="bio-lock-card">
        <header className="bio-lock-header">
          <div
            className="bio-stage-bars"
            aria-label={`Tahap ${activeStage} dari 2`}
          >
            <span
              className={`bio-stage-bar ${
                securityState.stage1Completed ? 'is-done' : 'is-active'
              }`}
            />
            <span
              className={`bio-stage-bar ${
                securityState.stage2Completed
                  ? 'is-done'
                  : securityState.stage1Completed
                    ? 'is-active'
                    : ''
              }`}
            />
          </div>
          <h1 id="bioLockTitle" className="bio-lock-title">
            Verifikasi Sidik Jari
          </h1>
          <p className="bio-lock-desc">{BIOMETRIC_COPY.HEADER_MESSAGE}</p>
        </header>

        <main className="bio-scanner-stage">
          <div
            className="bio-scanner-hit"
            onClick={() => {
              if (!isPromptBusy && !isResetting) {
                handlePrimaryAction();
              }
            }}
          >
            <FingerprintScannerSvg
              state={isHardwareBlocked ? 'cancelled' : scannerState}
              theme={theme}
              stage={activeStage}
            />
          </div>

          <p
            className={`bio-status-box is-${effectiveStatusClass}`}
            role="status"
            aria-live="polite"
          >
            {effectiveStatusText}
          </p>
        </main>

        <footer className="bio-actions">
          <button
            type="button"
            className="bio-confirm-btn"
            disabled={isPromptBusy || isResetting}
            onClick={handlePrimaryAction}
          >
            Konfirmasi
          </button>
        </footer>
      </div>
    </div>
  );
}
