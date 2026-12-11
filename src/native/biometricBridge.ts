import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isNativeAndroid } from './capacitorBridge';

export type BiometricCapabilityCode =
  | 'available'
  | 'no_hardware'
  | 'hw_unavailable'
  | 'none_enrolled'
  | 'security_update_required'
  | 'unsupported';

export type BiometricGateState =
  | 'unlocked'
  | 'locked_stage_1'
  | 'locked_stage_2'
  | 'tamper_locked';

export interface BiometricCapability {
  status: BiometricCapabilityCode;
  isSupported: boolean;
  isEnrolled: boolean;
  message: string;
}

export interface BiometricMetadata {
  lastAuthEpochMs: number;
  lastAuthStageCompleted: number;
  failedAttemptCount: number;
  lockoutUntilMs: number;
  deviceCapabilityCode: string;
  totalSuccessfulUnlocks: number;
  totalFailedAttempts: number;
  tamperEventsDetected: number;
  lastEventCode: string;
}

export interface BiometricSecurityState {
  enabled: boolean;
  requireTwoStep: boolean;
  lockOnBackground: boolean;
  reauthGraceSeconds: number;
  keystoreKeyAlias: string;
  keystoreKeyPresent: boolean;
  integrityValid: boolean;
  tamperDetected: boolean;
  storageEngine: string;
  gateState: BiometricGateState;
  isUnlocked: boolean;
  stage1Completed: boolean;
  stage2Completed: boolean;
  lastLockReason: string;
  sessionGrantToken?: string;
  capability: BiometricCapability;
  metadata: BiometricMetadata;
}

export interface BiometricAuthStepResponse {
  verified: boolean;
  stage: 1 | 2;
  outcome: string;
  message: string;
  capability?: BiometricCapability;
  state?: BiometricSecurityState;
}

export interface BiometricToggleResponse {
  updated: boolean;
  outcome?: string;
  message?: string;
  state: BiometricSecurityState;
}

export interface BiometricAuditEvent {
  id: string;
  timestamp: number;
  eventCode: string;
  stage: number;
  outcome: string;
  message: string;
  deviceInfo?: string;
}

export interface BiometricAuthNativePlugin {
  getCapability(): Promise<BiometricCapability>;
  getSecurityState(): Promise<BiometricSecurityState>;
  authenticateStep(options: { stage: 1 | 2 }): Promise<BiometricAuthStepResponse>;
  verifySession(options?: {
    sessionGrantToken?: string;
  }): Promise<{ valid: boolean; state: BiometricSecurityState }>;
  lockNow(options?: {
    reason?: string;
  }): Promise<{ locked: boolean; state: BiometricSecurityState }>;
  setFingerprintEnabled(options: {
    enabled: boolean;
    lockOnBackground?: boolean;
    reauthGraceSeconds?: number;
  }): Promise<BiometricToggleResponse>;
  updateSecurityPolicy(options: {
    lockOnBackground?: boolean;
    reauthGraceSeconds?: number;
  }): Promise<{ updated: boolean; message?: string; state: BiometricSecurityState }>;
  openBiometricEnrollSettings(): Promise<{
    returned: boolean;
    capability: BiometricCapability;
    state: BiometricSecurityState;
  }>;
  getAuditLogs(options?: { limit?: number }): Promise<{ events: BiometricAuditEvent[] }>;
  emergencyResetLockWithDataWipe(): Promise<{
    reset: boolean;
    message: string;
    state: BiometricSecurityState;
  }>;
  addListener(
    eventName: 'biometricLockRequired',
    listenerFunc: (event: { reason: string; state: BiometricSecurityState }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'biometricStatusChanged',
    listenerFunc: (state: BiometricSecurityState) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'biometricAttemptFailed',
    listenerFunc: (event: { stage: number; message: string }) => void
  ): Promise<PluginListenerHandle>;
}

export const BiometricAuthNative = registerPlugin<BiometricAuthNativePlugin>(
  'BiometricAuthNative'
);

export const BIOMETRIC_COPY = {
  HEADER_MESSAGE:
    'Aplikasi ini dilindungi dengan sidik jari. Gunakan sidik jari Anda untuk verifikasi.',
  PLACE_FINGER: 'Letakkan jari Anda pada sensor sidik jari',
  SUCCESS: 'Verifikasi sidik jari berhasil',
  FAILED: 'Sidik jari tidak dikenali. Silakan coba kembali',
  CANCELLED: 'Autentikasi dibatalkan',
} as const;

const WEB_BIO_CONFIG_KEY = 'gh_batch_uploader_bio_preview_v1';
const WEB_BIO_AUDIT_KEY = 'gh_batch_uploader_bio_audit_v1';

interface WebPreviewPersisted {
  enabled: boolean;
  lockOnBackground: boolean;
  reauthGraceSeconds: number;
  simulatedCapability: BiometricCapabilityCode;
  metadata: BiometricMetadata;
}

const DEFAULT_WEB_PREVIEW: WebPreviewPersisted = {
  enabled: false,
  lockOnBackground: true,
  reauthGraceSeconds: 0,
  simulatedCapability: 'available',
  metadata: {
    lastAuthEpochMs: 0,
    lastAuthStageCompleted: 0,
    failedAttemptCount: 0,
    lockoutUntilMs: 0,
    deviceCapabilityCode: 'WEB_PREVIEW',
    totalSuccessfulUnlocks: 0,
    totalFailedAttempts: 0,
    tamperEventsDetected: 0,
    lastEventCode: 'INIT',
  },
};

// In-memory web preview session (never trusted on Android Native)
let webStage1Verified = false;
let webUnlocked = true;

function loadWebPreview(): WebPreviewPersisted {
  try {
    const raw = localStorage.getItem(WEB_BIO_CONFIG_KEY);
    if (!raw) return DEFAULT_WEB_PREVIEW;
    const parsed = JSON.parse(raw) as Partial<WebPreviewPersisted>;
    return {
      ...DEFAULT_WEB_PREVIEW,
      ...parsed,
      metadata: {
        ...DEFAULT_WEB_PREVIEW.metadata,
        ...(parsed.metadata || {}),
      },
    };
  } catch {
    return DEFAULT_WEB_PREVIEW;
  }
}

function saveWebPreview(next: WebPreviewPersisted): void {
  try {
    localStorage.setItem(WEB_BIO_CONFIG_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

function appendWebAudit(event: Omit<BiometricAuditEvent, 'id' | 'timestamp'>): void {
  try {
    const raw = localStorage.getItem(WEB_BIO_AUDIT_KEY);
    const prev: BiometricAuditEvent[] = raw ? JSON.parse(raw) : [];
    const entry: BiometricAuditEvent = {
      id: `web-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      ...event,
    };
    localStorage.setItem(
      WEB_BIO_AUDIT_KEY,
      JSON.stringify([entry, ...prev].slice(0, 50))
    );
  } catch {
    // Ignore
  }
}

export function buildWebCapability(code: BiometricCapabilityCode): BiometricCapability {
  switch (code) {
    case 'available':
      return {
        status: 'available',
        isSupported: true,
        isEnrolled: true,
        message: 'Mode Preview Web: Simulasi sensor sidik jari siap (Native Android memakai BiometricPrompt + Keystore + Go bbolt).',
      };
    case 'no_hardware':
      return {
        status: 'no_hardware',
        isSupported: false,
        isEnrolled: false,
        message: 'Perangkat tidak memiliki sensor sidik jari atau perangkat keras biometrik.',
      };
    case 'none_enrolled':
      return {
        status: 'none_enrolled',
        isSupported: true,
        isEnrolled: false,
        message: 'Belum ada sidik jari yang terdaftar pada perangkat ini. Daftarkan sidik jari di Pengaturan Perangkat.',
      };
    default:
      return {
        status: 'unsupported',
        isSupported: false,
        isEnrolled: false,
        message: 'Autentikasi biometrik tidak didukung pada perangkat ini.',
      };
  }
}

export function getWebBiometricState(): BiometricSecurityState {
  const persisted = loadWebPreview();
  const isUnlocked = !persisted.enabled || webUnlocked;
  const gateState: BiometricGateState = isUnlocked
    ? 'unlocked'
    : webStage1Verified
      ? 'locked_stage_2'
      : 'locked_stage_1';

  return {
    enabled: persisted.enabled,
    requireTwoStep: true,
    lockOnBackground: persisted.lockOnBackground,
    reauthGraceSeconds: persisted.reauthGraceSeconds,
    keystoreKeyAlias: 'web-preview-sandbox',
    keystoreKeyPresent: true,
    integrityValid: true,
    tamperDetected: false,
    storageEngine: 'web-preview-sandbox',
    gateState,
    isUnlocked,
    stage1Completed: isUnlocked || webStage1Verified,
    stage2Completed: isUnlocked,
    lastLockReason: persisted.enabled ? (isUnlocked ? 'AUTHENTICATED' : 'APP_BOOT') : 'PROTECTION_DISABLED',
    capability: buildWebCapability(persisted.simulatedCapability),
    metadata: persisted.metadata,
  };
}

export function initWebBiometricBootLock(): BiometricSecurityState {
  const persisted = loadWebPreview();
  if (persisted.enabled) {
    webStage1Verified = false;
    webUnlocked = false;
  } else {
    webStage1Verified = true;
    webUnlocked = true;
  }
  return getWebBiometricState();
}

export async function fetchBiometricSecurityState(): Promise<BiometricSecurityState> {
  if (isNativeAndroid()) {
    return BiometricAuthNative.getSecurityState();
  }
  return getWebBiometricState();
}

export async function triggerBiometricStep(
  stage: 1 | 2,
  webSimOutcome: 'success' | 'failed' | 'cancelled' = 'success'
): Promise<BiometricAuthStepResponse> {
  if (isNativeAndroid()) {
    return BiometricAuthNative.authenticateStep({ stage });
  }

  const persisted = loadWebPreview();
  if (persisted.simulatedCapability !== 'available') {
    const cap = buildWebCapability(persisted.simulatedCapability);
    return {
      verified: false,
      stage,
      outcome: cap.status,
      message: cap.message,
      capability: cap,
      state: getWebBiometricState(),
    };
  }

  await new Promise((r) => setTimeout(r, 320));

  if (webSimOutcome === 'cancelled') {
    appendWebAudit({
      eventCode: 'AUTH_CANCELLED',
      stage,
      outcome: 'cancelled',
      message: BIOMETRIC_COPY.CANCELLED,
    });
    return {
      verified: false,
      stage,
      outcome: 'cancelled',
      message: BIOMETRIC_COPY.CANCELLED,
      state: getWebBiometricState(),
    };
  }

  if (webSimOutcome === 'failed') {
    persisted.metadata.failedAttemptCount += 1;
    persisted.metadata.totalFailedAttempts += 1;
    persisted.metadata.lastEventCode = 'AUTH_FAILED';
    saveWebPreview(persisted);
    appendWebAudit({
      eventCode: 'AUTH_FAILED',
      stage,
      outcome: 'failed',
      message: BIOMETRIC_COPY.FAILED,
    });
    return {
      verified: false,
      stage,
      outcome: 'failed',
      message: BIOMETRIC_COPY.FAILED,
      state: getWebBiometricState(),
    };
  }

  if (stage === 1) {
    webStage1Verified = true;
    persisted.metadata.lastAuthStageCompleted = 1;
    persisted.metadata.failedAttemptCount = 0;
    persisted.metadata.lastEventCode = 'AUTH_STAGE_1_OK';
    saveWebPreview(persisted);
    appendWebAudit({
      eventCode: 'AUTH_STAGE_1_OK',
      stage: 1,
      outcome: 'success',
      message: 'Verifikasi sidik jari tahap 1 berhasil.',
    });
  } else {
    if (!webStage1Verified) {
      return {
        verified: false,
        stage: 2,
        outcome: 'stage_1_required',
        message: 'Verifikasi Tahap 1 wajib diselesaikan terlebih dahulu.',
        state: getWebBiometricState(),
      };
    }
    webUnlocked = true;
    persisted.metadata.lastAuthEpochMs = Date.now();
    persisted.metadata.lastAuthStageCompleted = 2;
    persisted.metadata.failedAttemptCount = 0;
    persisted.metadata.totalSuccessfulUnlocks += 1;
    persisted.metadata.lastEventCode = 'AUTH_STAGE_2_OK';
    saveWebPreview(persisted);
    appendWebAudit({
      eventCode: 'AUTH_STAGE_2_OK',
      stage: 2,
      outcome: 'success',
      message: 'Verifikasi sidik jari berhasil (2 tahap selesai).',
    });
  }

  return {
    verified: true,
    stage,
    outcome: 'success',
    message: BIOMETRIC_COPY.SUCCESS,
    state: getWebBiometricState(),
  };
}

export async function toggleFingerprintProtection(
  enabled: boolean,
  options?: { lockOnBackground?: boolean; reauthGraceSeconds?: number }
): Promise<BiometricToggleResponse> {
  if (isNativeAndroid()) {
    return BiometricAuthNative.setFingerprintEnabled({
      enabled,
      lockOnBackground: options?.lockOnBackground,
      reauthGraceSeconds: options?.reauthGraceSeconds,
    });
  }

  const persisted = loadWebPreview();
  if (persisted.simulatedCapability !== 'available') {
    const cap = buildWebCapability(persisted.simulatedCapability);
    return {
      updated: false,
      outcome: cap.status,
      message: cap.message,
      state: getWebBiometricState(),
    };
  }

  persisted.enabled = enabled;
  if (options?.lockOnBackground !== undefined) {
    persisted.lockOnBackground = options.lockOnBackground;
  }
  if (options?.reauthGraceSeconds !== undefined) {
    persisted.reauthGraceSeconds = options.reauthGraceSeconds;
  }
  persisted.metadata.lastEventCode = enabled ? 'CONFIG_ENABLED' : 'CONFIG_DISABLED';
  saveWebPreview(persisted);
  webStage1Verified = true;
  webUnlocked = true;
  appendWebAudit({
    eventCode: enabled ? 'CONFIG_ENABLED' : 'CONFIG_DISABLED',
    stage: 0,
    outcome: 'success',
    message: enabled
      ? 'Perlindungan sidik jari 2-tahap diaktifkan (Web Preview).'
      : 'Perlindungan sidik jari dinonaktifkan (Web Preview).',
  });
  return {
    updated: true,
    outcome: 'success',
    message: BIOMETRIC_COPY.SUCCESS,
    state: getWebBiometricState(),
  };
}

export async function updateBiometricPolicy(options: {
  lockOnBackground?: boolean;
  reauthGraceSeconds?: number;
}): Promise<{ updated: boolean; message?: string; state: BiometricSecurityState }> {
  if (isNativeAndroid()) {
    return BiometricAuthNative.updateSecurityPolicy(options);
  }
  const persisted = loadWebPreview();
  if (options.lockOnBackground !== undefined) {
    persisted.lockOnBackground = options.lockOnBackground;
  }
  if (options.reauthGraceSeconds !== undefined) {
    persisted.reauthGraceSeconds = options.reauthGraceSeconds;
  }
  saveWebPreview(persisted);
  return { updated: true, state: getWebBiometricState() };
}

export async function lockBiometricNow(reason = 'USER_LOCK'): Promise<BiometricSecurityState> {
  if (isNativeAndroid()) {
    const res = await BiometricAuthNative.lockNow({ reason });
    return res.state;
  }
  webStage1Verified = false;
  webUnlocked = false;
  appendWebAudit({
    eventCode: 'SESSION_LOCKED',
    stage: 0,
    outcome: 'locked',
    message: `Sesi dikunci (${reason}).`,
  });
  return getWebBiometricState();
}

export async function fetchBiometricAuditLogs(limit = 20): Promise<BiometricAuditEvent[]> {
  if (isNativeAndroid()) {
    const res = await BiometricAuthNative.getAuditLogs({ limit });
    return res.events || [];
  }
  try {
    const raw = localStorage.getItem(WEB_BIO_AUDIT_KEY);
    const list: BiometricAuditEvent[] = raw ? JSON.parse(raw) : [];
    return list.slice(0, limit);
  } catch {
    return [];
  }
}

export function setWebSimulatedCapability(code: BiometricCapabilityCode): BiometricSecurityState {
  const persisted = loadWebPreview();
  persisted.simulatedCapability = code;
  saveWebPreview(persisted);
  return getWebBiometricState();
}
