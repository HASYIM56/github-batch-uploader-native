import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityLogCard } from './components/ActivityLogCard';
import { AdvancedSettingsView } from './components/AdvancedSettingsView';
import { BackgroundTasksCard } from './components/BackgroundTasksCard';
import { BottomNav } from './components/BottomNav';
import { CommitSettingsCard } from './components/CommitSettingsCard';
import {
  Ex8AboutAndFooter,
  Ex8HeroShowcase,
} from './components/Ex8Showcase';
import { FilePreviewModal, type PreviewModalState } from './components/FilePreviewModal';
import { FileQueueCard } from './components/FileQueueCard';
import { HistoryView } from './components/HistoryView';
import { RepoConnectionCard } from './components/RepoConnectionCard';
import { SplashScreen } from './components/SplashScreen';
import { StatsBar } from './components/StatsBar';
import { ThemeSelectorModal } from './components/ThemeSelectorModal';
import { ToastList, type ToastItem } from './components/ToastList';
import { TopNavbar } from './components/TopNavbar';
import { WorkspaceDropzone } from './components/WorkspaceDropzone';
import { BiometricLockScreen } from './components/BiometricLockScreen';
import { GitHubExplorerView } from './components/explorer/GitHubExplorerView';
import {
  APP_THEMES,
  applyThemeToDocument,
  DEFAULT_THEME_VISUAL_OPTIONS,
  getThemeDefinition,
  persistTheme,
  persistThemeOptions,
  readStoredThemeOptions,
  sanitizeThemeOptions,
} from './core/themes';
import {
  APP_CONFIG,
  computeQueueStats,
  formatBytes,
  formatCommitTimestamp,
  getCustomIgnorePatterns,
  isFileAdvisoryLarge,
  isFileOverHardLimit,
  matchesCustomIgnore,
  recalculateFinalPaths,
  sanitizeGitPath,
} from './core/gitPath';
import {
  createGitHubRepository,
  executeWebBatchGitTreesUpload,
  fetchUserRepositories,
  UploadCancelledError,
  UploadPausedError,
  verifyRepositoryConnection,
} from './core/githubApi';
import {
  canScheduleWithConstraints,
  computeRetryDelayMs,
  getEffectiveConcurrency,
  recoverInterruptedTasks,
  transitionTaskStatus,
} from './core/taskManager';
import type {
  AppThemeId,
  BackgroundSyncPolicy,
  BackgroundTask,
  BatterySnapshot,
  CommitHistoryItem,
  FileStatusFilter,
  FileViewMode,
  LogEntry,
  LogLevel,
  NavSection,
  NetworkSnapshot,
  QueuedFileItem,
  RateLimitInfo,
  RepoInfo,
  RepoOption,
  RepoVisibility,
  ThemeVisualOptions,
} from './core/types';
import {
  BatchUploaderNative,
  consumePendingNotificationAction,
  fetchTasksFromExpressBackend,
  getBatterySnapshot,
  getGitHistoryResetConfigNative,
  getNetworkSnapshot,
  type GitResetProgressEvent,
  initializeNativeShell,
  isNativeAndroid,
  type NotificationOpenedEvent,
  notifyNativeAppReady,
  resolvePreferredTheme,
  setGitHistoryResetEnabledNative,
  syncNativeThemeBar,
  syncTaskToExpressBackend,
} from './native/capacitorBridge';
import {
  BiometricAuthNative,
  type BiometricSecurityState,
  fetchBiometricSecurityState,
  initWebBiometricBootLock,
  lockBiometricNow,
} from './native/biometricBridge';
import {
  idbDeleteTask,
  idbLoadAllTasks,
  idbLoadTaskFiles,
  idbSaveTask,
  idbSaveTaskFiles,
  loadCommitHistoryFromLocalStorage,
  loadSettingsFromLocalStorage,
  saveCommitHistoryToLocalStorage,
  saveSettingsToLocalStorage,
} from './native/indexedDbStore';
import type {
  OctokitBatchCallbacks,
  OctokitBatchTask,
  UploadMethodId,
} from './uploadProviders/IGitHubUploadProvider';
import { octokitBatchUploadProvider } from './uploadProviders/GitHubBatchUploadProvider';
import { OctokitBatchUploadNative } from './uploadProviders/OctokitNativeBridge';
import {
  OCTOKIT_NET_UPLOAD_METHOD_ID,
  uploadMethodResolver,
} from './uploadProviders/UploadMethodResolver';
import { UploadMethodSelector } from './uploadProviders/UploadMethodSelector';
import { OctokitBatchTasksCard } from './uploadProviders/OctokitBatchTasksCard';

interface CollectedInputFile {
  file?: File;
  nativeUri?: string;
  mimeType?: string;
  name: string;
  rawPath: string;
  hasRootFolder: boolean;
  size: number;
  nativeHasPersistablePermission?: boolean;
  nativeSourceTreeUri?: string;
}

export default function App() {
  const nativeAndroid = useMemo(() => isNativeAndroid(), []);
  const initialSettings = useMemo(() => loadSettingsFromLocalStorage(), []);

  // Navigation, Theme & View State
  const [theme, setTheme] = useState<AppThemeId>(() => resolvePreferredTheme());
  const [themeOptions, setThemeOptions] = useState<ThemeVisualOptions>(() =>
    readStoredThemeOptions()
  );
  const [previewOverride, setPreviewOverride] = useState<{
    theme: AppThemeId;
    options: ThemeVisualOptions;
  } | null>(null);
  const [isThemeSelectorOpen, setIsThemeSelectorOpen] = useState(false);
  const [showWebSplash, setShowWebSplash] = useState<boolean>(() => !nativeAndroid);
  const [isAppReady, setIsAppReady] = useState<boolean>(false);
  const [activeNav, setActiveNav] = useState<NavSection>('workspace');
  const [activeFileView, setActiveFileView] = useState<FileViewMode>('list');
  const [statusFilter, setStatusFilter] = useState<FileStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // GitHub Connection & Credentials (PAT kept strictly in React memory on Web)
  const [pat, setPat] = useState('');
  const [hasNativeStoredPat, setHasNativeStoredPat] = useState(false);
  const [visibility, setVisibility] = useState<RepoVisibility>('public');
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('main');
  const [basePath, setBasePath] = useState('');
  const [repoOptions, setRepoOptions] = useState<RepoOption[]>([]);
  const [branchSuggestions, setBranchSuggestions] = useState<string[]>([]);
  const [isLoadingRepos, setIsLoadingRepos] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isCreatingRepo, setIsCreatingRepo] = useState(false);
  const [repoInfo, setRepoInfo] = useState<RepoInfo | null>(null);
  const [connState, setConnState] = useState<'idle' | 'connected' | 'error'>('idle');
  const [connLabel, setConnLabel] = useState('Belum Terhubung');
  const [rateLimit, setRateLimit] = useState<RateLimitInfo>({
    remaining: null,
    limit: null,
    resetEpoch: null,
  });

  // Commit & Filter Settings
  const [commitMessage, setCommitMessage] = useState(
    'Upload folder dan file via GitHub Batch Uploader'
  );
  const [keepRootFolder, setKeepRootFolder] = useState(
    initialSettings.keepRootFolder
  );
  const [ignoreHidden, setIgnoreHidden] = useState(initialSettings.ignoreHidden);
  const [appendTimestamp, setAppendTimestamp] = useState(
    initialSettings.appendTimestamp
  );
  const [dryRun, setDryRun] = useState(false);

  // Advanced Settings & Background Sync Policy
  const [customIgnoreInput, setCustomIgnoreInput] = useState(
    initialSettings.customIgnoreInput
  );
  const [enableCustomIgnore, setEnableCustomIgnore] = useState(
    initialSettings.enableCustomIgnore
  );
  const [compactMode, setCompactMode] = useState(initialSettings.compactMode);
  const [soundFx, setSoundFx] = useState(initialSettings.soundFx);
  const [forcePush, setForcePush] = useState(initialSettings.forcePush);
  const [syncPolicy, setSyncPolicy] = useState<BackgroundSyncPolicy>(
    initialSettings.syncPolicy
  );
  const [enableOrphanHistoryReset, setEnableOrphanHistoryReset] = useState<boolean>(
    initialSettings.enableOrphanHistoryReset ?? false
  );
  const [orphanResetMode, setOrphanResetMode] = useState<'local' | 'connected_remote'>(
    initialSettings.orphanResetMode || 'local'
  );
  const [orphanResetLocalRepoPath, setOrphanResetLocalRepoPath] = useState<string>(
    initialSettings.orphanResetLocalRepoPath || ''
  );
  const [orphanResetCommitMessage, setOrphanResetCommitMessage] = useState<string>(
    initialSettings.orphanResetCommitMessage ||
      'chore: initial commit (reset total riwayat Git)'
  );
  const [gitResetProgress, setGitResetProgress] =
    useState<GitResetProgressEvent | null>(null);

  // Queue, Tasks, History, Logs, Device Telemetry
  const [files, setFiles] = useState<QueuedFileItem[]>([]);
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const [uploadMethod, setUploadMethod] = useState<UploadMethodId>(() =>
    uploadMethodResolver.loadSelectedMethod()
  );
  const [octokitTasks, setOctokitTasks] = useState<OctokitBatchTask[]>([]);
  const [commitHistory, setCommitHistory] = useState<CommitHistoryItem[]>(() =>
    loadCommitHistoryFromLocalStorage()
  );
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [progressPercent, setProgressPercent] = useState(0);
  const [progressLabel, setProgressLabel] = useState('Siap mengunggah');
  const [isUploading, setIsUploading] = useState(false);
  const [network, setNetwork] = useState<NetworkSnapshot>({
    connected: true,
    connectionType: 'unknown',
  });
  const [battery, setBattery] = useState<BatterySnapshot>({
    levelPercent: 100,
    isCharging: true,
  });
  const [preview, setPreview] = useState<PreviewModalState>({
    open: false,
    title: '',
    mode: 'message',
    content: '',
  });
  const [biometricState, setBiometricState] =
    useState<BiometricSecurityState | null>(() =>
      nativeAndroid ? null : initWebBiometricBootLock()
    );
  const webHiddenAtRef = useRef<number | null>(null);
  const biometricStateRef = useRef<BiometricSecurityState | null>(biometricState);
  biometricStateRef.current = biometricState;

  // Runtime refs for pause/cancel/active task orchestration
  const activeAbortRef = useRef<AbortController | null>(null);
  const pauseRequestedRef = useRef<boolean>(false);
  const activeTaskIdRef = useRef<string | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const filesRef = useRef<QueuedFileItem[]>(files);
  filesRef.current = files;
  const tasksRef = useRef<BackgroundTask[]>(tasks);
  tasksRef.current = tasks;
  const repoContextRef = useRef({ owner, repo, branch });
  repoContextRef.current = { owner, repo, branch };
  const previewOpenRef = useRef(preview.open);
  previewOpenRef.current = preview.open;
  const activeNavRef = useRef(activeNav);
  activeNavRef.current = activeNav;
  const patRef = useRef(pat);
  patRef.current = pat;
  const hasHydratedNativePatRef = useRef(false);
  const patPersistTimerRef = useRef<number | null>(null);
  const fileIdSeqRef = useRef(0);

  const navigateToNav = useCallback((nav: NavSection) => {
    setActiveNav(nav);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const addLog = useCallback((message: string, type: LogLevel = 'info') => {
    const time = new Date().toTimeString().split(' ')[0];
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setLogs((prev) => [...prev.slice(-400), { id, time, type, message }]);
  }, []);

  const showToast = useCallback(
    (message: string, type: ToastItem['type'] = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, message, type }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const playTone = useCallback(
    (type: 'success' | 'error' = 'success') => {
      if (!soundFx) return;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'sine';
        const now = ctx.currentTime;
        if (type === 'success') {
          osc.frequency.setValueAtTime(523.25, now);
          osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.14);
        } else {
          osc.frequency.setValueAtTime(300, now);
          osc.frequency.exponentialRampToValueAtTime(190, now + 0.2);
        }
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.start(now);
        osc.stop(now + 0.3);
      } catch {
        // Ignore audio context block
      }
    },
    [soundFx]
  );

  const effectiveTheme = previewOverride?.theme ?? theme;
  const effectiveThemeOptions = previewOverride?.options ?? themeOptions;

  // Apply committed OR live-preview theme + visual options to document & native bar
  useEffect(() => {
    applyThemeToDocument(effectiveTheme, effectiveThemeOptions);
    if (!previewOverride) {
      persistTheme(theme);
      persistThemeOptions(themeOptions);
    }
    syncNativeThemeBar(effectiveTheme);
  }, [effectiveTheme, effectiveThemeOptions, previewOverride, theme, themeOptions]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const idx = APP_THEMES.findIndex((t) => t.id === prev);
      const next = APP_THEMES[(idx + 1) % APP_THEMES.length];
      showToast(`Tema aktif: ${next.name}`, 'info');
      return next.id;
    });
  }, [showToast]);

  const handleSelectThemeCommitted = useCallback(
    (nextTheme: AppThemeId, nextOptions?: ThemeVisualOptions) => {
      const def = getThemeDefinition(nextTheme);
      setTheme(def.id);
      if (nextOptions) {
        setThemeOptions(sanitizeThemeOptions(nextOptions));
      }
      setPreviewOverride(null);
      setIsThemeSelectorOpen(false);
      showToast(`Tema '${def.name}' diterapkan.`, 'success');
      addLog(`Tema UI diubah ke '${def.name}'.`, 'info');
    },
    [addLog, showToast]
  );

  const handleUpdateThemeOptions = useCallback(
    (patch: Partial<ThemeVisualOptions>) => {
      setThemeOptions((prev) => sanitizeThemeOptions({ ...prev, ...patch }));
    },
    []
  );

  const handleResetThemeOptions = useCallback(() => {
    setThemeOptions(DEFAULT_THEME_VISUAL_OPTIONS);
    showToast('Efek visual tema dikembalikan ke bawaan.', 'info');
  }, [showToast]);

  const handleToggleOrphanHistoryReset = useCallback(
    async (nextEnabled: boolean) => {
      if (nativeAndroid) {
        try {
          const res = await setGitHistoryResetEnabledNative(nextEnabled);
          const resolved = res?.config?.enabled ?? nextEnabled;
          setEnableOrphanHistoryReset(resolved);
          addLog(
            resolved
              ? '[Git Reset] Switch Reset Total Riwayat Commit DIAKTIFKAN. Reset hanya berjalan jika dijalankan dan dikonfirmasi secara eksplisit.'
              : '[Git Reset] Switch Reset Total Riwayat Commit DINONAKTIFKAN. Batch uploader tetap memakai alur Git standar.',
            resolved ? 'warn' : 'info'
          );
          showToast(
            resolved
              ? 'Fitur Reset Total Git Commit History diaktifkan (perlu konfirmasi eksplisit sebelum push).'
              : 'Fitur Reset Total Git Commit History dinonaktifkan (mode aman).',
            resolved ? 'warning' : 'info'
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          showToast(msg, 'error');
          addLog(`[Git Reset] Gagal mengubah switch: ${msg}`, 'error');
        }
      } else {
        setEnableOrphanHistoryReset(nextEnabled);
        addLog(
          nextEnabled
            ? '[Git Reset] Switch Reset Total Riwayat Commit DIAKTIFKAN (Web preview).'
            : '[Git Reset] Switch Reset Total Riwayat Commit DINONAKTIFKAN (mode aman).',
          nextEnabled ? 'warn' : 'info'
        );
        showToast(
          nextEnabled
            ? 'Fitur Reset Total Git Commit History diaktifkan.'
            : 'Fitur Reset Total Git Commit History dinonaktifkan.',
          nextEnabled ? 'warning' : 'info'
        );
      }
    },
    [addLog, nativeAndroid, showToast]
  );

  // Persist non-sensitive settings
  useEffect(() => {
    saveSettingsToLocalStorage({
      customIgnoreInput,
      enableCustomIgnore,
      compactMode,
      soundFx,
      forcePush,
      keepRootFolder,
      ignoreHidden,
      appendTimestamp,
      syncPolicy,
      enableOrphanHistoryReset,
      orphanResetMode,
      orphanResetLocalRepoPath,
      orphanResetCommitMessage,
    });
  }, [
    customIgnoreInput,
    enableCustomIgnore,
    compactMode,
    soundFx,
    forcePush,
    keepRootFolder,
    ignoreHidden,
    appendTimestamp,
    syncPolicy,
    enableOrphanHistoryReset,
    orphanResetMode,
    orphanResetLocalRepoPath,
    orphanResetCommitMessage,
  ]);

  // Persist commit history
  useEffect(() => {
    saveCommitHistoryToLocalStorage(commitHistory);
  }, [commitHistory]);

  const persistNativePatNow = useCallback(
    async (rawToken: string) => {
      if (!nativeAndroid) return;
      const clean = rawToken.trim();
      if (!clean) return;
      if (patPersistTimerRef.current !== null) {
        window.clearTimeout(patPersistTimerRef.current);
        patPersistTimerRef.current = null;
      }
      try {
        await BatchUploaderNative.savePatSecure({ token: clean });
        setHasNativeStoredPat(true);
      } catch {
        // Ignore transient bridge failure
      }
    },
    [nativeAndroid]
  );

  // Sync PAT changes to Android Keystore safely (never wiping mid-paste)
  useEffect(() => {
    if (!nativeAndroid || !hasHydratedNativePatRef.current) return;
    if (patPersistTimerRef.current !== null) {
      window.clearTimeout(patPersistTimerRef.current);
      patPersistTimerRef.current = null;
    }
    const clean = pat.trim();
    if (clean) {
      patPersistTimerRef.current = window.setTimeout(() => {
        BatchUploaderNative.savePatSecure({ token: clean })
          .then(() => setHasNativeStoredPat(true))
          .catch(() => {});
      }, 250);
    } else if (hasNativeStoredPat) {
      patPersistTimerRef.current = window.setTimeout(() => {
        if (!patRef.current.trim()) {
          BatchUploaderNative.clearPatSecure()
            .then(() => setHasNativeStoredPat(false))
            .catch(() => {});
        }
      }, 800);
    }
    return () => {
      if (patPersistTimerRef.current !== null) {
        window.clearTimeout(patPersistTimerRef.current);
        patPersistTimerRef.current = null;
      }
    };
  }, [pat, nativeAndroid, hasNativeStoredPat]);

  // Initial log + restore tasks + monitor network/battery + native bridge listeners
  useEffect(() => {
    addLog(
      'Aplikasi siap digunakan. Pilih mode Public/Private, masukkan PAT & detail repository, lalu periksa koneksi.',
      'info'
    );

    const refreshDeviceMetrics = async () => {
      const [net, bat] = await Promise.all([
        getNetworkSnapshot(),
        getBatterySnapshot(),
      ]);
      setNetwork(net);
      setBattery(bat);
    };
    const metricsPromise = refreshDeviceMetrics();

    const onOnline = () => {
      refreshDeviceMetrics();
      addLog('Koneksi internet kembali terhubung.', 'success');
    };
    const onOffline = () => {
      refreshDeviceMetrics();
      addLog('Koneksi internet terputus.', 'warn');
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const metricTimer = window.setInterval(refreshDeviceMetrics, 15000);

    let disposed = false;
    let readySignaled = false;
    const signalAppReady = () => {
      if (disposed || readySignaled) return;
      readySignaled = true;
      setIsAppReady(true);
      if (nativeAndroid) {
        notifyNativeAppReady();
      }
    };

    const fontsReadyPromise: Promise<void> =
      typeof document !== 'undefined' && document.fonts?.ready
        ? Promise.race([
            document.fonts.ready.then(() => undefined).catch(() => undefined),
            new Promise<void>((resolve) => window.setTimeout(resolve, 1000)),
          ])
        : Promise.resolve();

    const minSplashSettlePromise = new Promise<void>((resolve) =>
      window.setTimeout(resolve, 480)
    );

    const failsafeReadyTimer = window.setTimeout(() => {
      signalAppReady();
    }, 1800);

    let cleanupShell = () => {};
    initializeNativeShell(() => {
      if (previewOpenRef.current) {
        setPreview((p) => ({ ...p, open: false }));
        return true;
      }
      if (activeNavRef.current !== 'workspace') {
        setActiveNav('workspace');
        return true;
      }
      return false;
    }).then((fn) => {
      cleanupShell = fn;
    });

    if (nativeAndroid) {
      const nativeBioPromise = fetchBiometricSecurityState()
        .then((bioState) => {
          setBiometricState(bioState);
          if (bioState.enabled && !bioState.isUnlocked) {
            return false;
          }
          return true;
        })
        .catch(() => true);

      const nativePatPromise = nativeBioPromise.then((canLoadPatNow) => {
        if (!canLoadPatNow) {
          return BatchUploaderNative.getPatStatus()
            .then((res) => setHasNativeStoredPat(res.hasToken))
            .catch(() => {});
        }
        return BatchUploaderNative.getPatSecure()
          .then((res) => {
            hasHydratedNativePatRef.current = true;
            setHasNativeStoredPat(res.hasToken);
            if (res.hasToken && res.token) {
              setPat((prev) => (prev.trim() ? prev : res.token));
            }
          })
          .catch(() =>
            BatchUploaderNative.getPatStatus()
              .then((res) => setHasNativeStoredPat(res.hasToken))
              .catch(() => {})
              .finally(() => {
                hasHydratedNativePatRef.current = true;
              })
          );
      });

      const nativeTasksPromise = BatchUploaderNative.getTasks()
        .then((res) => {
          setTasks(res.tasks || []);
        })
        .catch(() => {});

      const applyNotificationNavigation = (ev: NotificationOpenedEvent) => {
        setActiveNav(ev.targetTab === 'history' ? 'history' : 'workspace');
        BatchUploaderNative.getTasks()
          .then((res) => {
            if (res.tasks) {
              setTasks(res.tasks);
            }
          })
          .catch(() => {});
        addLog(
          `Notifikasi dibuka (${ev.eventType}) → menampilkan ${ev.targetTab === 'history' ? 'Riwayat Commit' : 'Workspace Upload'}.`,
          'info'
        );
      };

      const pendingNotifPromise = consumePendingNotificationAction()
        .then((pending) => {
          if (!disposed && pending) {
            applyNotificationNavigation(pending);
          }
        })
        .catch(() => {});

      const onVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          BatchUploaderNative.getTasks()
            .then((res) => {
              if (res.tasks) {
                setTasks(res.tasks);
              }
            })
            .catch(() => {});
          consumePendingNotificationAction()
            .then((pending) => {
              if (!disposed && pending) {
                applyNotificationNavigation(pending);
              }
            })
            .catch(() => {});
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);

      const nativeGitResetPromise = getGitHistoryResetConfigNative()
        .then((res) => {
          if (!disposed && res?.config) {
            setEnableOrphanHistoryReset(Boolean(res.config.enabled));
            if (res.config.localRepoPath) {
              setOrphanResetLocalRepoPath(res.config.localRepoPath);
            }
            if (res.config.commitMessage) {
              setOrphanResetCommitMessage(res.config.commitMessage);
            }
          }
        })
        .catch(() => {});

      Promise.allSettled([
        nativeBioPromise,
        nativePatPromise,
        nativeTasksPromise,
        nativeGitResetPromise,
        pendingNotifPromise,
        metricsPromise,
        fontsReadyPromise,
        minSplashSettlePromise,
      ]).then(() => {
        signalAppReady();
      });

      const bioLockHandlePromise = BiometricAuthNative.addListener(
        'biometricLockRequired',
        (ev) => {
          if (ev.state) {
            setBiometricState(ev.state);
          }
          addLog('Aplikasi dikunci kembali sesuai kebijakan keamanan.', 'warn');
        }
      );

      const bioStatusHandlePromise = BiometricAuthNative.addListener(
        'biometricStatusChanged',
        (nextState) => {
          setBiometricState(nextState);
        }
      );

      const pHandlePromise = BatchUploaderNative.addListener(
        'taskProgress',
        (ev) => {
          setProgressPercent(ev.progressPercent);
          setProgressLabel(ev.currentPhase);
          setTasks((prev) =>
            prev.map((t) =>
              t.id === ev.taskId
                ? {
                    ...t,
                    status: ev.status,
                    progressPercent: ev.progressPercent,
                    completedFiles: ev.completedFiles,
                    failedFiles: ev.failedFiles,
                    currentPhase: ev.currentPhase,
                    uploadedBytes:
                      ev.uploadedBytes !== undefined
                        ? ev.uploadedBytes
                        : t.uploadedBytes,
                    totalBytes:
                      ev.totalBytes && ev.totalBytes > 0
                        ? ev.totalBytes
                        : t.totalBytes,
                    speedBytesPerSec:
                      ev.speedBytesPerSec !== undefined
                        ? ev.speedBytesPerSec
                        : t.speedBytesPerSec,
                    etaSeconds:
                      ev.etaSeconds !== undefined
                        ? ev.etaSeconds
                        : t.etaSeconds,
                    remoteVerified:
                      ev.remoteVerified !== undefined
                        ? ev.remoteVerified
                        : t.remoteVerified,
                    errorCode: ev.errorCode ?? t.errorCode,
                    commitSha: ev.commitSha,
                    commitUrl: ev.commitUrl,
                    errorMessage: ev.errorMessage,
                    updatedAt: Date.now(),
                  }
                : t
            )
          );
          if (ev.status === 'completed') {
            setIsUploading(false);
            playTone('success');
            if (ev.commitSha && ev.commitUrl && ev.commitSha !== 'dry-run') {
              showToast('Upload latar belakang selesai!', 'success');
              setCommitHistory((prev) => {
                if (prev.some((c) => c.sha === ev.commitSha)) return prev;
                const matched = tasksRef.current.find((t) => t.id === ev.taskId);
                const fallbackCtx = repoContextRef.current;
                return [
                  ...prev,
                  {
                    sha: ev.commitSha!,
                    message: matched?.commitMessage || 'Batch Upload',
                    repo: matched
                      ? `${matched.owner}/${matched.repo}`
                      : `${fallbackCtx.owner}/${fallbackCtx.repo}`,
                    branch: matched?.branch || fallbackCtx.branch,
                    count: ev.completedFiles,
                    time: new Date().toLocaleTimeString('id-ID'),
                    url: ev.commitUrl!,
                  },
                ];
              });
            } else {
              showToast('Simulasi Dry Run selesai!', 'success');
            }
          } else if (
            ev.status === 'paused' ||
            ev.status === 'failed' ||
            ev.status === 'cancelled'
          ) {
            setIsUploading(false);
            if (ev.status === 'failed') playTone('error');
          }
        }
      );

      const fHandlePromise = BatchUploaderNative.addListener(
        'fileStatus',
        (ev) => {
          setFiles((prev) =>
            prev.map((f) =>
              f.id === ev.fileId
                ? {
                    ...f,
                    status: ev.status,
                    message: ev.message,
                    blobSha: ev.blobSha || f.blobSha,
                    bytesUploaded:
                      ev.bytesUploaded !== undefined
                        ? ev.bytesUploaded
                        : f.bytesUploaded,
                    stage: (ev.stage as QueuedFileItem['stage']) || f.stage,
                    checksumSha256: ev.checksumSha256 || f.checksumSha256,
                    errorCode: ev.errorCode ?? f.errorCode,
                  }
                : f
            )
          );
        }
      );

      const lHandlePromise = BatchUploaderNative.addListener(
        'logEvent',
        (ev) => {
          addLog(ev.message, ev.type);
        }
      );

      const notifHandlePromise = BatchUploaderNative.addListener(
        'notificationOpened',
        (ev) => {
          applyNotificationNavigation(ev);
        }
      );

      const gitResetHandlePromise = BatchUploaderNative.addListener(
        'gitResetProgress',
        (ev) => {
          setGitResetProgress(ev);
        }
      );

      // Additive isolated native listeners for GitHub Batch Upload (Octokit.NET)
      OctokitBatchUploadNative.getSelectedUploadMethod()
        .then((res) => {
          const resolved = uploadMethodResolver.normalizeMethodId(res.methodId);
          setUploadMethod(resolved);
          uploadMethodResolver.saveSelectedMethod(resolved);
        })
        .catch(() => {});
      octokitBatchUploadProvider
        .loadTasks()
        .then((loaded) => {
          if (loaded.length > 0) setOctokitTasks(loaded);
        })
        .catch(() => {});

      const octokitTaskHandlePromise = OctokitBatchUploadNative.addListener(
        'octokitTaskProgress',
        (ev) => {
          const updated = ev.task;
          setProgressPercent(updated.progressPercent);
          setProgressLabel(updated.currentPhase);
          setOctokitTasks((prev) => {
            const exists = prev.some((t) => t.id === updated.id);
            return exists
              ? prev.map((t) => (t.id === updated.id ? updated : t))
              : [updated, ...prev];
          });
          if (updated.status === 'completed') {
            setIsUploading(false);
            playTone('success');
            if (updated.commitSha && updated.commitUrl && updated.commitSha !== 'dry-run') {
              showToast('GitHub Batch Upload (Octokit.NET) selesai!', 'success');
              setCommitHistory((prev) => {
                if (prev.some((c) => c.sha === updated.commitSha)) return prev;
                return [
                  ...prev,
                  {
                    sha: updated.commitSha!,
                    message: updated.commitMessage,
                    repo: `${updated.owner}/${updated.repo}`,
                    branch: updated.branch,
                    count: updated.completedFiles,
                    time: new Date().toLocaleTimeString('id-ID'),
                    url: updated.commitUrl!,
                  },
                ];
              });
            }
          } else if (
            updated.status === 'paused' ||
            updated.status === 'failed' ||
            updated.status === 'cancelled'
          ) {
            setIsUploading(false);
            if (updated.status === 'failed') playTone('error');
          }
        }
      );

      const octokitFileHandlePromise = OctokitBatchUploadNative.addListener(
        'octokitFileStatus',
        (ev) => {
          setFiles((prev) =>
            prev.map((f) =>
              f.id === ev.fileId
                ? {
                    ...f,
                    status: ev.status,
                    message: ev.message,
                    blobSha: ev.blobSha || f.blobSha,
                    checksumSha256: ev.checksumSha256 || f.checksumSha256,
                    bytesUploaded: ev.bytesUploaded ?? f.bytesUploaded,
                  }
                : f
            )
          );
        }
      );

      const octokitLogHandlePromise = OctokitBatchUploadNative.addListener(
        'octokitLogEvent',
        (ev) => {
          addLog(ev.message, ev.type);
        }
      );

      return () => {
        disposed = true;
        window.clearTimeout(failsafeReadyTimer);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        window.clearInterval(metricTimer);
        cleanupShell();
        pHandlePromise.then((h) => h.remove()).catch(() => {});
        fHandlePromise.then((h) => h.remove()).catch(() => {});
        lHandlePromise.then((h) => h.remove()).catch(() => {});
        notifHandlePromise.then((h) => h.remove()).catch(() => {});
        gitResetHandlePromise.then((h) => h.remove()).catch(() => {});
        bioLockHandlePromise.then((h) => h.remove()).catch(() => {});
        bioStatusHandlePromise.then((h) => h.remove()).catch(() => {});
        octokitTaskHandlePromise.then((h) => h.remove()).catch(() => {});
        octokitFileHandlePromise.then((h) => h.remove()).catch(() => {});
        octokitLogHandlePromise.then((h) => h.remove()).catch(() => {});
      };
    } else {
      const onWebVisibilityChange = () => {
        const curBio = biometricStateRef.current;
        if (!curBio || !curBio.enabled || !curBio.lockOnBackground) return;
        if (document.visibilityState === 'hidden') {
          webHiddenAtRef.current = Date.now();
        } else if (
          document.visibilityState === 'visible' &&
          webHiddenAtRef.current !== null
        ) {
          const awayMs = Date.now() - webHiddenAtRef.current;
          webHiddenAtRef.current = null;
          if (awayMs >= curBio.reauthGraceSeconds * 1000) {
            lockBiometricNow('BACKGROUND_RESUME').then((locked) =>
              setBiometricState(locked)
            );
          }
        }
      };
      document.addEventListener('visibilitychange', onWebVisibilityChange);

      // Load persisted web tasks from IndexedDB + Express backend checkpoint
      const webTasksPromise = Promise.all([
        idbLoadAllTasks(),
        fetchTasksFromExpressBackend(),
      ]).then(([idbTasks, serverTasks]) => {
        const mergedMap = new Map<string, BackgroundTask>();
        for (const t of serverTasks) mergedMap.set(t.id, t);
        for (const t of idbTasks) mergedMap.set(t.id, t);
        const recovered = recoverInterruptedTasks(
          Array.from(mergedMap.values()).sort(
            (a, b) => b.createdAt - a.createdAt
          )
        );
        if (recovered.length > 0) {
          setTasks(recovered);
          const interrupted = recovered.filter(
            (t) => t.wasRecoveredFromInterruption
          );
          if (interrupted.length > 0) {
            addLog(
              `Dipulihkan ${interrupted.length} task latar belakang yang terhenti dari sesi sebelumnya.`,
              'warn'
            );
          }
        }
      });

      const octokitWebPromise = octokitBatchUploadProvider
        .loadTasks()
        .then((loaded) => {
          if (loaded.length > 0) {
            setOctokitTasks(loaded);
          }
        })
        .catch(() => {});

      Promise.allSettled([
        webTasksPromise,
        octokitWebPromise,
        metricsPromise,
        fontsReadyPromise,
        minSplashSettlePromise,
      ]).then(() => {
        signalAppReady();
      });

      return () => {
        disposed = true;
        window.clearTimeout(failsafeReadyTimer);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
        document.removeEventListener('visibilitychange', onWebVisibilityChange);
        window.clearInterval(metricTimer);
        cleanupShell();
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Recalculate paths when basePath or keepRootFolder changes
  useEffect(() => {
    setFiles((prev) =>
      prev.length === 0
        ? prev
        : recalculateFinalPaths(prev, basePath, keepRootFolder)
    );
  }, [basePath, keepRootFolder]);

  const queueStats = useMemo(() => computeQueueStats(files), [files]);
  const octokitLfsReport = useMemo(
    () => octokitBatchUploadProvider.evaluateBatch(files),
    [files]
  );

  const handleSelectUploadMethod = useCallback(
    (nextMethod: UploadMethodId) => {
      const saved = uploadMethodResolver.saveSelectedMethod(nextMethod);
      setUploadMethod(saved);
      if (nativeAndroid) {
        OctokitBatchUploadNative.setSelectedUploadMethod({
          methodId: saved,
        }).catch(() => {});
      }
      const desc = uploadMethodResolver.getDescriptor(saved);
      addLog(`Metode upload dipilih: ${desc.displayName}.`, 'info');
      showToast(`Metode upload: ${desc.shortLabel}`, 'info');
    },
    [addLog, nativeAndroid, showToast]
  );

  const buildOctokitCallbacks = useCallback(
    (): OctokitBatchCallbacks => ({
      onTaskUpdated: (updated) => {
        setOctokitTasks((prev) => {
          const exists = prev.some((t) => t.id === updated.id);
          return exists
            ? prev.map((t) => (t.id === updated.id ? updated : t))
            : [updated, ...prev];
        });
        if (
          updated.status === 'completed' ||
          updated.status === 'paused' ||
          updated.status === 'failed' ||
          updated.status === 'cancelled'
        ) {
          if (!nativeAndroid) {
            setIsUploading(false);
          }
        }
      },
      onFileUpdated: (_taskId, fileId, patch) => {
        setFiles((prev) =>
          prev.map((f) => (f.id === fileId ? { ...f, ...patch } : f))
        );
      },
      onProgress: (pct, phase) => {
        setProgressPercent(pct);
        setProgressLabel(phase);
      },
      onLog: addLog,
      onRateLimit: setRateLimit,
      onCompleted: ({ task, commitSha, commitUrl, uploadedCount }) => {
        setIsUploading(false);
        playTone('success');
        if (commitSha && commitUrl && commitSha !== 'dry-run') {
          setCommitHistory((prev) => {
            if (prev.some((c) => c.sha === commitSha)) return prev;
            return [
              ...prev,
              {
                sha: commitSha,
                message: task.commitMessage,
                repo: `${task.owner}/${task.repo}`,
                branch: task.branch,
                count: uploadedCount,
                time: new Date().toLocaleTimeString('id-ID'),
                url: commitUrl,
              },
            ];
          });
          showToast(
            `GitHub Batch Upload (Octokit.NET) selesai (${uploadedCount} file)!`,
            'success'
          );
        } else {
          showToast(
            `Simulasi Dry Run (Octokit.NET) selesai (${uploadedCount} file valid).`,
            'success'
          );
        }
      },
    }),
    [addLog, nativeAndroid, playTone, showToast]
  );

  const updateTaskRecord = useCallback((updated: BackgroundTask) => {
    setTasks((prev) => {
      const exists = prev.some((t) => t.id === updated.id);
      return exists
        ? prev.map((t) => (t.id === updated.id ? updated : t))
        : [updated, ...prev];
    });
    idbSaveTask(updated);
    syncTaskToExpressBackend(updated);
  }, []);

  /* ======================================================================
     RECURSIVE DIRECTORY / FILE COLLECTION
     ====================================================================== */
  const enqueueCollectedFiles = useCallback(
    (collectedItems: CollectedInputFile[]) => {
      if (!collectedItems || collectedItems.length === 0) {
        addLog('Tidak ada file valid ditemukan dalam folder yang dipilih.', 'warn');
        return;
      }

      const patterns = getCustomIgnorePatterns(
        enableCustomIgnore,
        customIgnoreInput
      );
      let addedCount = 0;
      let skippedCount = 0;
      const newItems: QueuedFileItem[] = [];

      for (const item of collectedItems) {
        if (ignoreHidden && APP_CONFIG.IGNORED_NAMES.has(item.name)) {
          skippedCount++;
          continue;
        }
        if (matchesCustomIgnore(item.rawPath, item.name, patterns)) {
          skippedCount++;
          continue;
        }
        if (/[\x00-\x1f]/.test(item.rawPath)) {
          addLog(`Dilewati (nama file tidak valid): ${item.rawPath}`, 'warn');
          skippedCount++;
          continue;
        }

        const isOversized = isFileOverHardLimit(item.size);
        const isAdvisoryLarge = isFileAdvisoryLarge(item.size);
        if (isAdvisoryLarge) {
          addLog(
            `Info ukuran besar: '${item.rawPath}' (${formatBytes(item.size)} > 50 MB). Memakai streaming/chunked upload (batas keras GitHub 100 MB).`,
            'warn'
          );
        }
        newItems.push({
          id: `${Date.now()}-${++fileIdSeqRef.current}-${Math.random().toString(36).slice(2, 7)}`,
          file: item.file,
          nativeUri: item.nativeUri,
          mimeType: item.mimeType || item.file?.type || 'application/octet-stream',
          name: item.name,
          rawPath: sanitizeGitPath(item.rawPath),
          hasRootFolder: item.hasRootFolder,
          finalPath: '',
          size: item.size,
          status: isOversized ? 'error' : 'ready',
          isAdvisoryLarge,
          nativeHasPersistablePermission: item.nativeHasPersistablePermission,
          nativeSourceTreeUri: item.nativeSourceTreeUri,
          stage: isOversized ? 'FAILED' : 'QUEUED',
          message: isOversized
            ? `Melebihi batas GitHub ${formatBytes(APP_CONFIG.MAX_FILE_SIZE_BYTES)} (gunakan Git LFS/Releases)`
            : isAdvisoryLarge
              ? 'Siap (>50 MB · streaming)'
              : 'Siap diunggah',
        });
        addedCount++;
      }

      setFiles((prev) =>
        recalculateFinalPaths([...prev, ...newItems], basePath, keepRootFolder)
      );
      addLog(
        `Ditambahkan ${addedCount} file ke antrean${
          skippedCount ? ` (${skippedCount} file diabaikan oleh filter)` : ''
        }.`,
        'info'
      );
    },
    [
      addLog,
      basePath,
      customIgnoreInput,
      enableCustomIgnore,
      ignoreHidden,
      keepRootFolder,
    ]
  );

  const traverseDirectoryHandle = useCallback(
    async (
      dirHandle: FileSystemDirectoryHandle,
      currentPath = ''
    ): Promise<CollectedInputFile[]> => {
      const results: CollectedInputFile[] = [];
      const folderPath = currentPath
        ? `${currentPath}/${dirHandle.name}`
        : dirHandle.name;
      const patterns = getCustomIgnorePatterns(
        enableCustomIgnore,
        customIgnoreInput
      );

      for await (const [name, handle] of dirHandle.entries()) {
        if (ignoreHidden) {
          if (
            APP_CONFIG.IGNORED_NAMES.has(name) ||
            (handle.kind === 'directory' && APP_CONFIG.IGNORED_DIRS.has(name))
          ) {
            continue;
          }
        }
        if (matchesCustomIgnore(`${folderPath}/${name}`, name, patterns)) {
          continue;
        }

        if (handle.kind === 'file') {
          const file = await (handle as FileSystemFileHandle).getFile();
          results.push({
            file,
            name: file.name,
            rawPath: `${folderPath}/${name}`,
            hasRootFolder: true,
            size: file.size,
            mimeType: file.type,
          });
        } else if (handle.kind === 'directory') {
          const sub = await traverseDirectoryHandle(
            handle as FileSystemDirectoryHandle,
            folderPath
          );
          results.push(...sub);
        }
      }
      return results;
    },
    [customIgnoreInput, enableCustomIgnore, ignoreHidden]
  );

  const traverseWebkitEntry = useCallback(
    async (
      entry: FileSystemEntry,
      currentPath = ''
    ): Promise<CollectedInputFile[]> => {
      const results: CollectedInputFile[] = [];
      const fullCheckPath = currentPath
        ? `${currentPath}/${entry.name}`
        : entry.name;
      const patterns = getCustomIgnorePatterns(
        enableCustomIgnore,
        customIgnoreInput
      );

      if (ignoreHidden) {
        if (
          APP_CONFIG.IGNORED_NAMES.has(entry.name) ||
          (entry.isDirectory && APP_CONFIG.IGNORED_DIRS.has(entry.name))
        ) {
          return results;
        }
      }
      if (matchesCustomIgnore(fullCheckPath, entry.name, patterns)) {
        return results;
      }

      if (entry.isFile) {
        const fileEntry = entry as FileSystemFileEntry;
        const file = await new Promise<File>((resolve, reject) =>
          fileEntry.file(resolve, reject)
        );
        results.push({
          file,
          name: file.name,
          rawPath: fullCheckPath,
          hasRootFolder: currentPath.length > 0,
          size: file.size,
          mimeType: file.type,
        });
      } else if (entry.isDirectory) {
        const dirEntry = entry as FileSystemDirectoryEntry;
        const reader = dirEntry.createReader();
        let batch: FileSystemEntry[] = [];
        do {
          batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
            reader.readEntries(resolve, reject)
          );
          for (const child of batch) {
            const sub = await traverseWebkitEntry(child, fullCheckPath);
            results.push(...sub);
          }
        } while (batch.length > 0);
      }

      return results;
    },
    [customIgnoreInput, enableCustomIgnore, ignoreHidden]
  );

  const handlePickFolderModern = async () => {
    if (nativeAndroid) {
      try {
        const patterns = getCustomIgnorePatterns(
          enableCustomIgnore,
          customIgnoreInput
        );
        const res = await BatchUploaderNative.pickFolderSaf({
          ignoreHidden,
          customIgnorePatterns: patterns,
        });
        if (!res.cancelled && res.files) {
          enqueueCollectedFiles(
            res.files.map((f) => ({
              nativeUri: f.uri,
              mimeType: f.mimeType,
              name: f.name,
              rawPath: f.rawPath,
              hasRootFolder: f.hasRootFolder,
              size: f.size,
              nativeHasPersistablePermission: f.hasPersistablePermission,
              nativeSourceTreeUri: f.sourceTreeUri || res.sourceTreeUri,
            }))
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        addLog(`Gagal membaca folder Android SAF: ${msg}`, 'error');
        showToast(`Gagal memilih folder: ${msg}`, 'error');
      }
      return;
    }

    const winWithPicker = window as Window & {
      showDirectoryPicker?: (opts: {
        mode: 'read';
      }) => Promise<FileSystemDirectoryHandle>;
    };
    if (typeof winWithPicker.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await winWithPicker.showDirectoryPicker({
          mode: 'read',
        });
        addLog(
          `Memindai folder '${dirHandle.name}' secara rekursif...`,
          'info'
        );
        const collected = await traverseDirectoryHandle(dirHandle);
        enqueueCollectedFiles(collected);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const msg = err instanceof Error ? err.message : String(err);
        addLog(`Gagal membaca folder via File System API: ${msg}`, 'error');
      }
    } else {
      showToast(
        'Browser Anda tidak mendukung File System Access API. Gunakan tombol Kompatibilitas.',
        'warning'
      );
    }
  };

  const handlePickFilesNative = async () => {
    if (!nativeAndroid) return;
    try {
      const patterns = getCustomIgnorePatterns(
        enableCustomIgnore,
        customIgnoreInput
      );
      const res = await BatchUploaderNative.pickFilesSaf({
        ignoreHidden,
        customIgnorePatterns: patterns,
      });
      if (!res.cancelled && res.files) {
        enqueueCollectedFiles(
          res.files.map((f) => ({
            nativeUri: f.uri,
            mimeType: f.mimeType,
            name: f.name,
            rawPath: f.rawPath,
            hasRootFolder: false,
            size: f.size,
            nativeHasPersistablePermission: f.hasPersistablePermission,
          }))
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addLog(`Gagal memilih file Android SAF: ${msg}`, 'error');
    }
  };

  /* ======================================================================
     GITHUB API CONNECTION & REPO ACTIONS
     ====================================================================== */
  const markNeedsReverify = () => {
    if (connState === 'connected') {
      setConnState('idle');
      setConnLabel('Perlu Verifikasi Ulang');
      setRepoInfo(null);
    }
  };

  const resolveActivePat = useCallback(async (): Promise<string> => {
    const current = patRef.current.trim();
    if (current) return current;
    if (nativeAndroid) {
      try {
        const res = await BatchUploaderNative.getPatSecure();
        if (res.hasToken && res.token.trim()) {
          const restored = res.token.trim();
          setPat(restored);
          setHasNativeStoredPat(true);
          return restored;
        }
      } catch {
        // Ignore bridge read failure
      }
    }
    return '';
  }, [nativeAndroid]);

  const handleLoadRepos = async () => {
    const activePat = await resolveActivePat();
    if (!activePat) {
      showToast('Masukkan Personal Access Token (PAT) terlebih dahulu.', 'warning');
      return;
    }
    await persistNativePatNow(activePat);
    setIsLoadingRepos(true);
    addLog('Mengambil daftar repository dari akun GitHub...', 'info');
    try {
      const repos = await fetchUserRepositories(activePat, setRateLimit);
      setRepoOptions(repos);
      addLog(`Berhasil memuat ${repos.length} repository.`, 'success');
      showToast(`${repos.length} repository dimuat.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addLog(`Gagal memuat repository: ${msg}`, 'error');
      showToast(msg, 'error');
    } finally {
      setIsLoadingRepos(false);
    }
  };

  const handleVerifyConnection = async (override?: {
    owner: string;
    repo: string;
    branch: string;
  }) => {
    const activePat = await resolveActivePat();
    const targetOwner = (override?.owner ?? owner).trim();
    const targetRepo = (override?.repo ?? repo).trim();
    const targetBranch = (override?.branch ?? branch).trim();

    if (!activePat || !targetOwner || !targetRepo || !targetBranch) {
      showToast(
        'Harap lengkapi Token, Username/Org, Nama Repository, dan Branch.',
        'warning'
      );
      return;
    }

    setIsVerifying(true);
    addLog(
      `Memverifikasi akses ke ${targetOwner}/${targetRepo} (mode pilihan: ${visibility.toUpperCase()}, branch: ${targetBranch})...`,
      'info'
    );

    try {
      const res = await verifyRepositoryConnection(
        activePat,
        targetOwner,
        targetRepo,
        targetBranch,
        setRateLimit
      );
      const actualVisLabel = res.isPrivate ? 'Private' : 'Public';
      setVisibility(res.isPrivate ? 'private' : 'public');
      if (res.isPrivate !== (visibility === 'private')) {
        addLog(
          `Info: Repository '${targetOwner}/${targetRepo}' terdeteksi sebagai ${actualVisLabel}. Mode UI disinkronkan otomatis.`,
          'warn'
        );
      }

      await persistNativePatNow(activePat);

      setBranchSuggestions(res.branches);
      setRepoInfo({
        owner: res.owner,
        repo: res.repo,
        branch: res.branch,
        branchExists: res.branchExists,
        isPrivate: res.isPrivate,
      });
      setConnState('connected');
      setConnLabel(`Terhubung (${actualVisLabel}): ${res.owner}/${res.repo}`);

      const statusNote = res.branchExists
        ? `Branch '${res.branch}' siap menerima commit.`
        : `Repository/branch '${res.branch}' kosong — akan diinisialisasi otomatis saat upload.`;

      addLog(`Koneksi berhasil [${actualVisLabel}]! ${statusNote}`, 'success');
      showToast(
        `Terhubung ke repository ${actualVisLabel} (${res.owner}/${res.repo})`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setConnState('error');
      setConnLabel('Koneksi Gagal');
      setRepoInfo(null);
      addLog(msg, 'error');
      showToast(msg, 'error');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleCreateRepo = async () => {
    const activePat = await resolveActivePat();
    const targetOwner = owner.trim();
    const targetRepo = repo.trim();
    const isPriv = visibility === 'private';
    const visLabel = isPriv ? 'Private' : 'Public';

    if (!activePat || !targetRepo) {
      showToast(
        'Masukkan Token dan Nama Repository terlebih dahulu.',
        'warning'
      );
      return;
    }

    await persistNativePatNow(activePat);
    setIsCreatingRepo(true);
    addLog(`Membuat repository ${visLabel} '${targetRepo}'...`, 'info');
    try {
      const created = await createGitHubRepository(
        activePat,
        targetOwner,
        targetRepo,
        isPriv,
        setRateLimit
      );
      setOwner(created.owner);
      setRepo(created.repo);
      setBranch(created.defaultBranch);
      setVisibility(created.isPrivate ? 'private' : 'public');
      addLog(
        `Repository ${visLabel} '${created.fullName}' berhasil dibuat!`,
        'success'
      );
      showToast(
        `Repository ${visLabel} '${created.fullName}' berhasil dibuat!`,
        'success'
      );
      await handleVerifyConnection({
        owner: created.owner,
        repo: created.repo,
        branch: created.defaultBranch,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addLog(`Gagal membuat repository ${visLabel}: ${msg}`, 'error');
      showToast(`Gagal membuat repository: ${msg}`, 'error');
    } finally {
      setIsCreatingRepo(false);
    }
  };

  const handleClearPat = async () => {
    if (patPersistTimerRef.current !== null) {
      window.clearTimeout(patPersistTimerRef.current);
      patPersistTimerRef.current = null;
    }
    setPat('');
    setConnState('idle');
    setConnLabel('Token Dihapus');
    setRepoInfo(null);
    setRepoOptions([]);
    if (nativeAndroid) {
      await BatchUploaderNative.clearPatSecure().catch(() => {});
      setHasNativeStoredPat(false);
    }
    addLog('Personal Access Token telah dihapus dari memori sesi.', 'warn');
    showToast('Token berhasil dihapus dari sesi.', 'info');
  };

  /* ======================================================================
     BATCH UPLOAD & BACKGROUND TASK RUNNER
     ====================================================================== */
  const runWebTask = useCallback(
    async (task: BackgroundTask, taskFiles: QueuedFileItem[]) => {
      const currentNet = await getNetworkSnapshot();
      const currentBat = await getBatterySnapshot();
      setNetwork(currentNet);
      setBattery(currentBat);

      if (!task.isDryRun) {
        const constraint = canScheduleWithConstraints(
          syncPolicy,
          currentNet,
          currentBat
        );
        if (!constraint.allowed) {
          const pausedTask = transitionTaskStatus(task, 'pause', Date.now(), {
            currentPhase: constraint.reason || 'Menunggu kondisi jaringan/baterai',
          });
          updateTaskRecord(pausedTask);
          addLog(constraint.reason || 'Ditunda oleh kebijakan baterai/jaringan.', 'warn');
          showToast(constraint.reason || 'Task dijeda.', 'warning');
          return;
        }
      }

      const abortController = new AbortController();
      activeAbortRef.current = abortController;
      pauseRequestedRef.current = false;
      activeTaskIdRef.current = task.id;
      setIsUploading(true);

      let runningTask = transitionTaskStatus(task, 'start', Date.now(), {
        wasRecoveredFromInterruption: false,
        errorMessage: undefined,
        currentPhase: task.isDryRun
          ? '[DRY RUN] Memulai simulasi...'
          : 'Menghubungi GitHub Git Trees API...',
      });
      updateTaskRecord(runningTask);

      if (task.isDryRun) {
        addLog(
          `[DRY RUN] Memulai simulasi upload untuk ${taskFiles.length} file...`,
          'warn'
        );
        for (let i = 0; i < taskFiles.length; i++) {
          if (abortController.signal.aborted || pauseRequestedRef.current) {
            break;
          }
          const item = taskFiles[i];
          setFiles((prev) =>
            prev.map((f) =>
              f.id === item.id
                ? { ...f, status: 'uploading', message: 'Simulasi...' }
                : f
            )
          );
          await new Promise((r) => setTimeout(r, 25));
          setFiles((prev) =>
            prev.map((f) =>
              f.id === item.id
                ? { ...f, status: 'success', message: 'Simulasi ✓' }
                : f
            )
          );
          const pct = Math.round(((i + 1) / taskFiles.length) * 100);
          const phase = `[DRY RUN] Memeriksa (${i + 1}/${taskFiles.length})...`;
          setProgressPercent(pct);
          setProgressLabel(phase);
          runningTask = {
            ...runningTask,
            completedFiles: i + 1,
            progressPercent: pct,
            currentPhase: phase,
            updatedAt: Date.now(),
          };
        }

        if (abortController.signal.aborted) {
          const cancelled = transitionTaskStatus(runningTask, 'cancel', Date.now(), {
            currentPhase: 'Simulasi dibatalkan',
          });
          updateTaskRecord(cancelled);
        } else if (pauseRequestedRef.current) {
          const paused = transitionTaskStatus(runningTask, 'pause', Date.now(), {
            currentPhase: 'Simulasi dijeda',
          });
          updateTaskRecord(paused);
        } else {
          const completed = transitionTaskStatus(
            runningTask,
            'complete',
            Date.now(),
            {
              progressPercent: 100,
              completedFiles: taskFiles.length,
              currentPhase: `[DRY RUN] Simulasi selesai untuk ${taskFiles.length} file.`,
            }
          );
          updateTaskRecord(completed);
          setProgressPercent(100);
          setProgressLabel(completed.currentPhase);
          addLog(
            `[DRY RUN] Simulasi sukses! Pesan commit: "${task.commitMessage}". Tidak ada perubahan dikirim ke GitHub.`,
            'success'
          );
          showToast(
            `Simulasi Dry Run selesai (${taskFiles.length} file valid).`,
            'success'
          );
          playTone('success');
        }
        setIsUploading(false);
        activeTaskIdRef.current = null;
        return;
      }

      try {
        const effectiveConcurrency = getEffectiveConcurrency(
          syncPolicy.concurrency,
          syncPolicy,
          currentBat
        );
        if (effectiveConcurrency < syncPolicy.concurrency) {
          addLog(
            `Mode Hemat Baterai: concurrency diturunkan ke ${effectiveConcurrency} koneksi paralel (baterai ${currentBat.levelPercent}%).`,
            'warn'
          );
        }

        const result = await executeWebBatchGitTreesUpload({
          token: pat,
          owner: task.owner,
          repo: task.repo,
          branch: task.branch,
          commitMessage: task.commitMessage,
          forcePush: task.forcePush,
          concurrency: effectiveConcurrency,
          files: taskFiles,
          signal: abortController.signal,
          callbacks: {
            onProgress: (pct, phase, meta) => {
              setProgressPercent(pct);
              setProgressLabel(phase);
              runningTask = {
                ...runningTask,
                progressPercent: pct,
                currentPhase: phase,
                uploadedBytes:
                  meta?.uploadedBytes !== undefined
                    ? meta.uploadedBytes
                    : runningTask.uploadedBytes,
                speedBytesPerSec:
                  meta?.speedBytesPerSec !== undefined
                    ? meta.speedBytesPerSec
                    : runningTask.speedBytesPerSec,
                etaSeconds:
                  meta?.etaSeconds !== undefined
                    ? meta.etaSeconds
                    : runningTask.etaSeconds,
                updatedAt: Date.now(),
              };
              setTasks((prev) =>
                prev.map((t) => (t.id === runningTask.id ? runningTask : t))
              );
            },
            onFileUpdate: (fileId, patch) => {
              setFiles((prev) =>
                prev.map((f) => (f.id === fileId ? { ...f, ...patch } : f))
              );
              const idx = taskFiles.findIndex((f) => f.id === fileId);
              if (idx >= 0) {
                taskFiles[idx] = { ...taskFiles[idx], ...patch };
              }
              if (patch.status === 'success') {
                runningTask = {
                  ...runningTask,
                  completedFiles: taskFiles.filter((f) => f.blobSha || f.status === 'success')
                    .length,
                };
              }
              idbSaveTaskFiles(task.id, taskFiles);
            },
            onLog: addLog,
            onRateLimit: setRateLimit,
            shouldPause: () => pauseRequestedRef.current,
          },
        });

        const completed = transitionTaskStatus(
          runningTask,
          'complete',
          Date.now(),
          {
            progressPercent: 100,
            completedFiles: result.uploadedCount,
            uploadedBytes: runningTask.totalBytes,
            remoteVerified: result.remoteVerified,
            commitSha: result.sha,
            commitUrl: result.url,
            currentPhase: `Selesai & terverifikasi! Commit ${result.sha.slice(0, 7)} berhasil dibuat.`,
          }
        );
        updateTaskRecord(completed);
        await idbSaveTaskFiles(task.id, taskFiles);

        setCommitHistory((prev) => [
          ...prev,
          {
            sha: result.sha,
            message: task.commitMessage,
            repo: `${task.owner}/${task.repo}`,
            branch: task.branch,
            count: result.uploadedCount,
            time: new Date().toLocaleTimeString('id-ID'),
            url: result.url,
          },
        ]);

        setProgressPercent(100);
        setProgressLabel(completed.currentPhase);
        addLog(
          `SUKSES! ${result.uploadedCount} file berhasil di-commit ke ${task.owner}/${task.repo}@${task.branch} (SHA: ${result.sha.slice(0, 7)}).`,
          'success'
        );
        showToast(
          `Berhasil mengunggah ${result.uploadedCount} file dalam 1 commit!`,
          'success'
        );
        playTone('success');
      } catch (err) {
        if (err instanceof UploadPausedError) {
          const paused = transitionTaskStatus(runningTask, 'pause', Date.now(), {
            currentPhase: 'Dijeda oleh pengguna (blob tersimpan)',
          });
          updateTaskRecord(paused);
          await idbSaveTaskFiles(task.id, taskFiles);
          setProgressLabel(paused.currentPhase);
          addLog('Task upload dijeda. Progress blob sudah tersimpan.', 'warn');
        } else if (err instanceof UploadCancelledError) {
          const cancelled = transitionTaskStatus(
            runningTask,
            'cancel',
            Date.now(),
            {
              currentPhase: 'Upload dibatalkan oleh pengguna.',
            }
          );
          updateTaskRecord(cancelled);
          setProgressPercent(0);
          setProgressLabel(cancelled.currentPhase);
          addLog('Upload dibatalkan oleh pengguna.', 'warn');
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          const failed = transitionTaskStatus(runningTask, 'fail', Date.now(), {
            errorMessage: msg,
            currentPhase: 'Upload gagal — siap dicoba ulang',
          });
          updateTaskRecord(failed);
          await idbSaveTaskFiles(task.id, taskFiles);
          setProgressPercent(0);
          setProgressLabel('Upload dibatalkan karena terjadi kesalahan.');
          addLog(`Upload gagal: ${msg}`, 'error');
          showToast(`Upload gagal: ${msg}`, 'error');
          playTone('error');

          if (
            syncPolicy.autoRetryOnReconnect &&
            failed.retryCount < syncPolicy.maxRetries &&
            (msg.toLowerCase().includes('fetch') ||
              msg.toLowerCase().includes('network') ||
              !navigator.onLine)
          ) {
            const delayMs = computeRetryDelayMs(failed.retryCount);
            addLog(
              `Menjadwalkan auto-retry dalam ${Math.round(delayMs / 1000)} detik...`,
              'warn'
            );
            window.setTimeout(() => {
              if (navigator.onLine) {
                const retried = transitionTaskStatus(failed, 'retry', Date.now());
                runWebTask(retried, taskFiles);
              }
            }, delayMs);
          }
        }
      } finally {
        setIsUploading(false);
        activeTaskIdRef.current = null;
        activeAbortRef.current = null;
      }
    },
    [
      addLog,
      pat,
      playTone,
      showToast,
      syncPolicy,
      updateTaskRecord,
    ]
  );

  const handleStartUpload = async () => {
    if (!dryRun && (connState !== 'connected' || !repoInfo)) {
      showToast('Silakan periksa koneksi GitHub terlebih dahulu.', 'warning');
      return;
    }

    const uploadableFiles = files.filter(
      (f) => !isFileOverHardLimit(f.size)
    );
    if (uploadableFiles.length === 0) {
      showToast('Tidak ada file valid (< 100 MB) yang dapat diunggah.', 'warning');
      return;
    }

    let finalCommitMsg =
      commitMessage.trim() || 'Upload files via GitHub Batch Uploader';
    if (appendTimestamp) {
      finalCommitMsg = `${finalCommitMsg} [${formatCommitTimestamp()}]`;
    }

    const targetOwner = repoInfo?.owner || owner.trim() || 'dry-run';
    const targetRepo = repoInfo?.repo || repo.trim() || 'simulation';
    const targetBranch = repoInfo?.branch || branch.trim() || 'main';

    if (uploadMethod === OCTOKIT_NET_UPLOAD_METHOD_ID) {
      try {
        let effectiveToken = pat.trim();
        if (!dryRun && !effectiveToken) {
          effectiveToken = await resolveActivePat();
          if (!effectiveToken) {
            showToast(
              'Personal Access Token (PAT) dibutuhkan untuk GitHub Batch Upload (Octokit.NET).',
              'warning'
            );
            return;
          }
        }
        setIsUploading(true);
        addLog(
          `Memulai upload via metode terisolasi: ${octokitBatchUploadProvider.descriptor.displayName}...`,
          'info'
        );
        await octokitBatchUploadProvider.startUpload(
          {
            token: effectiveToken,
            owner: targetOwner,
            repo: targetRepo,
            branch: targetBranch,
            commitMessage: finalCommitMsg,
            forcePush,
            isDryRun: dryRun,
            policy: syncPolicy,
            files: uploadableFiles,
          },
          buildOctokitCallbacks()
        );
      } catch (err) {
        setIsUploading(false);
        const msg = err instanceof Error ? err.message : String(err);
        addLog(`[Octokit.NET Error] ${msg}`, 'error');
        showToast(`Gagal memulai Octokit.NET upload: ${msg}`, 'error');
      }
      return;
    }

    const newTask: BackgroundTask = {
      id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      owner: targetOwner,
      repo: targetRepo,
      branch: targetBranch,
      commitMessage: finalCommitMsg,
      basePath,
      keepRootFolder,
      forcePush,
      isDryRun: dryRun,
      status: 'pending',
      totalFiles: uploadableFiles.length,
      completedFiles: 0,
      failedFiles: 0,
      totalBytes: uploadableFiles.reduce((acc, f) => acc + f.size, 0),
      uploadedBytes: 0,
      progressPercent: 0,
      currentPhase: 'Menyiapkan antrean...',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      retryCount: 0,
      remoteVerified: false,
      transportMode: syncPolicy.transportMode || 'streaming_rest',
      filePaths: uploadableFiles.map((f) => f.finalPath),
    };

    updateTaskRecord(newTask);

    if (nativeAndroid) {
      try {
        if (pat.trim()) {
          await BatchUploaderNative.savePatSecure({ token: pat.trim() });
          setHasNativeStoredPat(true);
        }
        setIsUploading(true);
        const firstSourceTreeUri = uploadableFiles.find(
          (f) => f.nativeSourceTreeUri
        )?.nativeSourceTreeUri;
        const res = await BatchUploaderNative.enqueueBatchUpload({
          taskId: newTask.id,
          owner: targetOwner,
          repo: targetRepo,
          branch: targetBranch,
          commitMessage: finalCommitMsg,
          basePath,
          keepRootFolder,
          forcePush,
          isDryRun: dryRun,
          sourceTreeUri: firstSourceTreeUri,
          policy: syncPolicy,
          files: uploadableFiles.map((f) => ({
            id: f.id,
            uri: f.nativeUri || '',
            finalPath: f.finalPath,
            size: f.size,
            mimeType: f.mimeType || 'application/octet-stream',
            blobSha: f.blobSha,
            hasPersistablePermission: f.nativeHasPersistablePermission,
          })),
        });
        addLog(
          `Task dijadwalkan di Android Native (${
            res.mode === 'foreground_service'
              ? 'Foreground Service'
              : 'WorkManager'
          }).`,
          'info'
        );
      } catch (err) {
        setIsUploading(false);
        const msg = err instanceof Error ? err.message : String(err);
        updateTaskRecord(
          transitionTaskStatus(newTask, 'fail', Date.now(), {
            errorMessage: msg,
            currentPhase: 'Gagal menjadwalkan upload native',
          })
        );
        addLog(`Gagal memulai batch upload native: ${msg}`, 'error');
        showToast(`Gagal memulai upload: ${msg}`, 'error');
      }
      return;
    }

    await idbSaveTaskFiles(newTask.id, uploadableFiles);
    await runWebTask(newTask, uploadableFiles);
  };

  const handlePauseTask = async (taskId: string) => {
    if (nativeAndroid) {
      await BatchUploaderNative.pauseTask({ taskId });
      return;
    }
    if (activeTaskIdRef.current === taskId) {
      pauseRequestedRef.current = true;
    }
  };

  const handleResumeTask = async (taskId: string) => {
    if (nativeAndroid) {
      setIsUploading(true);
      const res = await BatchUploaderNative.resumeTask({ taskId });
      if (res && !res.ok && res.error) {
        setIsUploading(false);
        showToast(res.error, 'warning');
      }
      return;
    }
    const target = tasks.find((t) => t.id === taskId);
    if (!target) return;
    let taskFiles = await idbLoadTaskFiles(taskId);
    if (taskFiles.length === 0) {
      taskFiles = filesRef.current;
    }
    if (taskFiles.length === 0) {
      showToast(
        'File handle tidak tersedia setelah reload browser; pilih ulang folder untuk melanjutkan.',
        'warning'
      );
      return;
    }
    if (!target.isDryRun && !pat.trim()) {
      showToast(
        'Masukkan PAT di langkah 1 untuk melanjutkan upload setelah reload.',
        'warning'
      );
      return;
    }
    await runWebTask(target, taskFiles);
  };

  const handleRetryTask = async (taskId: string) => {
    if (nativeAndroid) {
      setIsUploading(true);
      const res = await BatchUploaderNative.retryTask({ taskId });
      if (res && !res.ok && res.error) {
        setIsUploading(false);
        showToast(res.error, 'warning');
      }
      return;
    }
    const target = tasks.find((t) => t.id === taskId);
    if (!target) return;
    const retried = transitionTaskStatus(target, 'retry', Date.now());
    let taskFiles = await idbLoadTaskFiles(taskId);
    if (taskFiles.length === 0) taskFiles = filesRef.current;
    await runWebTask(retried, taskFiles);
  };

  const handleCancelTask = async (taskId: string) => {
    if (nativeAndroid) {
      await BatchUploaderNative.cancelTask({ taskId });
      setIsUploading(false);
      return;
    }
    if (activeTaskIdRef.current === taskId && activeAbortRef.current) {
      activeAbortRef.current.abort();
      return;
    }
    const target = tasks.find((t) => t.id === taskId);
    if (target) {
      updateTaskRecord(transitionTaskStatus(target, 'cancel', Date.now()));
    }
  };

  const handleClearFinishedTasks = async () => {
    const finished = tasks.filter(
      (t) =>
        t.status === 'completed' ||
        t.status === 'failed' ||
        t.status === 'cancelled'
    );
    for (const t of finished) {
      await idbDeleteTask(t.id);
    }
    setTasks((prev) =>
      prev.filter(
        (t) =>
          t.status === 'pending' ||
          t.status === 'running' ||
          t.status === 'paused'
      )
    );
    if (nativeAndroid) {
      BatchUploaderNative.clearFinishedTasks().catch(() => {});
    } else {
      fetch('/api/tasks/clear-finished', { method: 'POST' }).catch(() => {});
    }
  };

  /* ======================================================================
     FILE PREVIEW & LOG EXPORT
     ====================================================================== */
  const handlePreviewFile = async (fileId: string) => {
    const item = files.find((f) => f.id === fileId);
    if (!item) return;

    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }

    setPreview({
      open: true,
      title: `${item.finalPath} (${formatBytes(item.size)})`,
      mode: 'loading',
      content: 'Memuat pratinjau...',
    });

    if (nativeAndroid && item.nativeUri && !item.file) {
      try {
        const res = await BatchUploaderNative.readPreviewText({
          uri: item.nativeUri,
          maxBytes: 512 * 1024,
        });
        if (res.base64Image) {
          setPreview({
            open: true,
            title: `${item.finalPath} (${formatBytes(item.size)})`,
            mode: 'image',
            content: `data:${res.mimeType};base64,${res.base64Image}`,
          });
        } else if (res.tooLarge) {
          setPreview({
            open: true,
            title: `${item.finalPath} (${formatBytes(item.size)})`,
            mode: 'message',
            content: `File terlalu besar (${formatBytes(item.size)}) untuk pratinjau teks.`,
          });
        } else if (res.isBinary) {
          setPreview({
            open: true,
            title: `${item.finalPath} (${formatBytes(item.size)})`,
            mode: 'message',
            content: 'File biner tidak dapat ditampilkan sebagai teks.',
          });
        } else {
          setPreview({
            open: true,
            title: `${item.finalPath} (${formatBytes(item.size)})`,
            mode: 'text',
            content: res.text || '',
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setPreview({
          open: true,
          title: item.finalPath,
          mode: 'message',
          content: `Gagal membaca file: ${msg}`,
        });
      }
      return;
    }

    if (!item.file) {
      setPreview({
        open: true,
        title: item.finalPath,
        mode: 'message',
        content: 'File tidak tersedia untuk pratinjau.',
      });
      return;
    }

    const mime = item.file.type || '';
    if (mime.startsWith('image/')) {
      const url = URL.createObjectURL(item.file);
      previewObjectUrlRef.current = url;
      setPreview({
        open: true,
        title: `${item.finalPath} (${formatBytes(item.size)})`,
        mode: 'image',
        content: url,
      });
      return;
    }

    if (item.size > 512 * 1024) {
      setPreview({
        open: true,
        title: `${item.finalPath} (${formatBytes(item.size)})`,
        mode: 'message',
        content: `File terlalu besar (${formatBytes(item.size)}) untuk pratinjau teks di browser.`,
      });
      return;
    }

    try {
      const text = await item.file.text();
      if (/[\x00-\x08\x0E-\x1F]/.test(text.slice(0, 500))) {
        setPreview({
          open: true,
          title: `${item.finalPath} (${formatBytes(item.size)})`,
          mode: 'message',
          content: 'File biner tidak dapat ditampilkan sebagai teks.',
        });
      } else {
        setPreview({
          open: true,
          title: `${item.finalPath} (${formatBytes(item.size)})`,
          mode: 'text',
          content: text,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPreview({
        open: true,
        title: item.finalPath,
        mode: 'message',
        content: `Gagal membaca file: ${msg}`,
      });
    }
  };

  const handleCopyLogs = () => {
    const text = logs
      .map((l) => `[${l.time}] [${l.type.toUpperCase()}] ${l.message}`)
      .join('\n');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => showToast('Log disalin ke clipboard.', 'success'))
        .catch(() => {});
    }
  };

  const handleExportLogs = async () => {
    const text = logs
      .map((l) => `[${l.time}] [${l.type.toUpperCase()}] ${l.message}`)
      .join('\n');
    const filename = `github-uploader-log-${Date.now()}.txt`;

    if (nativeAndroid) {
      try {
        await BatchUploaderNative.saveLogToDownloads({
          filename,
          content: text,
        });
        showToast(`Log disimpan ke folder Downloads (${filename}).`, 'success');
        return;
      } catch {
        // Fallback below
      }
    }

    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const canUpload =
    (connState === 'connected' || dryRun) &&
    queueStats.validFilesCount > 0 &&
    !isUploading;

  const targetRepoLabel =
    owner.trim() && repo.trim()
      ? `${owner.trim()}/${repo.trim()}`
      : repoInfo
        ? `${repoInfo.owner}/${repoInfo.repo}`
        : 'Belum dipilih';

  const isBiometricLocked = Boolean(
    biometricState && biometricState.enabled && !biometricState.isUnlocked
  );

  const handleBiometricUnlocked = useCallback(
    (nextState: BiometricSecurityState) => {
      setBiometricState(nextState);
      if (nativeAndroid && !hasHydratedNativePatRef.current) {
        BatchUploaderNative.getPatSecure()
          .then((res) => {
            hasHydratedNativePatRef.current = true;
            setHasNativeStoredPat(res.hasToken);
            if (res.hasToken && res.token) {
              setPat((prev) => (prev.trim() ? prev : res.token));
            }
          })
          .catch(() => {});
      }
    },
    [nativeAndroid]
  );

  return (
    <>
      {showWebSplash && (
        <SplashScreen
          isAppReady={isAppReady}
          onDone={() => setShowWebSplash(false)}
        />
      )}
      {isBiometricLocked && biometricState ? (
        <BiometricLockScreen
          securityState={biometricState}
          isNativeAndroid={nativeAndroid}
          theme={effectiveTheme}
          onUnlocked={handleBiometricUnlocked}
          onStateUpdated={setBiometricState}
          onLog={addLog}
        />
      ) : (
        <>
          <div className="ambient-canvas" aria-hidden="true">
            <div className="glow-orb glow-orb-top" />
            <div className="glow-orb glow-orb-bottom" />
          </div>
          <div className="bg-grid-ornament" aria-hidden="true" />

          <TopNavbar
            activeNav={activeNav}
            onSelectNav={navigateToNav}
            historyCount={commitHistory.length}
            visibility={visibility}
            rateLimit={rateLimit}
            connState={connState}
            connLabel={connLabel}
            theme={effectiveTheme}
            onToggleTheme={toggleTheme}
            onOpenThemeSelector={() => setIsThemeSelectorOpen(true)}
          />

      {activeNav === 'explorer' ? (
        <main id="main-content" className="ghx-host-main">
          <GitHubExplorerView
            uploaderPat={pat}
            rateLimit={rateLimit}
            isNativeAndroid={nativeAndroid}
            onRateLimitUpdate={setRateLimit}
            onShowToast={showToast}
            onUseRepoInUploader={({
              owner: targetOwner,
              repo: targetRepo,
              branch: targetBranch,
              isPrivate,
              token: explorerToken,
            }) => {
              if (!pat.trim() && explorerToken.trim()) {
                const syncedPat = explorerToken.trim();
                patRef.current = syncedPat;
                setPat(syncedPat);
                persistNativePatNow(syncedPat);
              }
              setOwner(targetOwner);
              setRepo(targetRepo);
              setBranch(targetBranch);
              setVisibility(isPrivate ? 'private' : 'public');
              navigateToNav('workspace');
              handleVerifyConnection({
                owner: targetOwner,
                repo: targetRepo,
                branch: targetBranch,
              });
            }}
          />
        </main>
      ) : (
        <>
          {activeNav === 'workspace' && (
            <Ex8HeroShowcase
              targetRepoLabel={targetRepoLabel}
              visibility={visibility}
              branch={branch}
              connLabel={connLabel}
              validFilesCount={queueStats.validFilesCount}
              isNativeAndroid={nativeAndroid}
              onScrollToDropzone={() => {
                document
                  .getElementById('dropzone')
                  ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }}
              onOpenExplorer={() => navigateToNav('explorer')}
            />
          )}

          <main
            id="main-content"
            className={
              activeNav === 'workspace'
                ? 'app-main'
                : 'app-main app-main--single'
            }
          >
            {activeNav === 'workspace' && (
              <aside className="left-aside">
          <RepoConnectionCard
            pat={pat}
            onPatChange={(v) => {
              setPat(v);
              markNeedsReverify();
            }}
            onPatPersist={persistNativePatNow}
            onClearPat={handleClearPat}
            hasNativeStoredPat={hasNativeStoredPat}
            isNativeAndroid={nativeAndroid}
            repoOptions={repoOptions}
            isLoadingRepos={isLoadingRepos}
            onLoadRepos={handleLoadRepos}
            onSelectQuickRepo={(fullName) => {
              const found = repoOptions.find((r) => r.fullName === fullName);
              if (!found) return;
              const [o, r] = found.fullName.split('/');
              setOwner(o || '');
              setRepo(r || '');
              setBranch(found.defaultBranch || 'main');
              setVisibility(found.isPrivate ? 'private' : 'public');
              handleVerifyConnection({
                owner: o || '',
                repo: r || '',
                branch: found.defaultBranch || 'main',
              });
            }}
            visibility={visibility}
            onVisibilityChange={(vis) => {
              setVisibility(vis);
              addLog(
                `Mode visibilitas repository diatur ke: ${
                  vis === 'private' ? 'Private' : 'Public'
                }.`,
                'info'
              );
            }}
            owner={owner}
            onOwnerChange={(v) => {
              setOwner(v);
              markNeedsReverify();
            }}
            repo={repo}
            onRepoChange={(v) => {
              setRepo(v);
              markNeedsReverify();
            }}
            branch={branch}
            onBranchChange={(v) => {
              setBranch(v);
              markNeedsReverify();
            }}
            branchSuggestions={branchSuggestions}
            basePath={basePath}
            onBasePathChange={setBasePath}
            isVerifying={isVerifying}
            onVerifyConnection={() => handleVerifyConnection()}
            isCreatingRepo={isCreatingRepo}
            onCreateRepo={handleCreateRepo}
            connState={connState}
          />

          <CommitSettingsCard
            commitMessage={commitMessage}
            onCommitMessageChange={setCommitMessage}
            keepRootFolder={keepRootFolder}
            onKeepRootFolderChange={setKeepRootFolder}
            ignoreHidden={ignoreHidden}
            onIgnoreHiddenChange={setIgnoreHidden}
            appendTimestamp={appendTimestamp}
            onAppendTimestampChange={setAppendTimestamp}
            dryRun={dryRun}
            onDryRunChange={(val) => {
              setDryRun(val);
              addLog(
                `Mode Simulasi (Dry Run) ${
                  val ? 'diaktifkan' : 'dinonaktifkan'
                }.`,
                'info'
              );
            }}
            canUpload={canUpload}
            isUploading={isUploading}
            onStartUpload={handleStartUpload}
            uploadMethodSelectorSlot={
              <UploadMethodSelector
                selectedMethod={uploadMethod}
                onSelectMethod={handleSelectUploadMethod}
                disabled={isUploading}
                lfsReport={octokitLfsReport}
              />
            }
          />
            </aside>
            )}

        <div className="right-column">
          {activeNav === 'workspace' && (
            <>
              <WorkspaceDropzone
                isNativeAndroid={nativeAndroid}
                onPickFolderModern={handlePickFolderModern}
                onFallbackFolderSelected={(list) => {
                  enqueueCollectedFiles(
                    list.map((file) => ({
                      file,
                      name: file.name,
                      rawPath: file.webkitRelativePath || file.name,
                      hasRootFolder: Boolean(
                        file.webkitRelativePath &&
                          file.webkitRelativePath.includes('/')
                      ),
                      size: file.size,
                      mimeType: file.type,
                    }))
                  );
                }}
                onPickFilesNativeOrWeb={handlePickFilesNative}
                onFilesSelected={(list) => {
                  enqueueCollectedFiles(
                    list.map((file) => ({
                      file,
                      name: file.name,
                      rawPath: file.name,
                      hasRootFolder: false,
                      size: file.size,
                      mimeType: file.type,
                    }))
                  );
                }}
                onDropItems={async (items) => {
                  addLog(
                    `Memindai ${items.length} item yang dijatuhkan (drag & drop)...`,
                    'info'
                  );
                  const allCollected: CollectedInputFile[] = [];
                  for (const item of items) {
                    if (item.kind !== 'file') continue;
                    const itemWithEntry = item as DataTransferItem & {
                      webkitGetAsEntry?: () => FileSystemEntry | null;
                    };
                    const entry =
                      typeof itemWithEntry.webkitGetAsEntry === 'function'
                        ? itemWithEntry.webkitGetAsEntry()
                        : null;
                    if (entry) {
                      const extracted = await traverseWebkitEntry(entry, '');
                      allCollected.push(...extracted);
                    } else {
                      const file = item.getAsFile();
                      if (file) {
                        allCollected.push({
                          file,
                          name: file.name,
                          rawPath: file.name,
                          hasRootFolder: false,
                          size: file.size,
                          mimeType: file.type,
                        });
                      }
                    }
                  }
                  enqueueCollectedFiles(allCollected);
                }}
              />

              <StatsBar
                totalFiles={queueStats.totalFiles}
                totalFolders={queueStats.totalFolders}
                totalSize={queueStats.totalSize}
                successCount={queueStats.successCount}
                failedCount={queueStats.failedCount}
              />

              <FileQueueCard
                files={files}
                activeView={activeFileView}
                onViewChange={setActiveFileView}
                statusFilter={statusFilter}
                onStatusFilterChange={setStatusFilter}
                searchQuery={searchQuery}
                onSearchQueryChange={setSearchQuery}
                compactMode={compactMode}
                isUploading={isUploading}
                failedCount={queueStats.failedCount}
                onRemoveErrorFiles={() => {
                  const before = files.length;
                  const next = files.filter((f) => f.status !== 'error');
                  setFiles(next);
                  addLog(
                    `Menghapus ${before - next.length} file bermasalah dari antrean.`,
                    'info'
                  );
                }}
                onClearQueue={() => {
                  setFiles([]);
                  setProgressPercent(0);
                  setProgressLabel('Siap mengunggah');
                  addLog('Daftar antrean file dikosongkan.', 'info');
                }}
                onPreviewFile={handlePreviewFile}
                onRemoveFile={(id) =>
                  setFiles((prev) => prev.filter((f) => f.id !== id))
                }
                progressPercent={progressPercent}
                progressLabel={progressLabel}
              />

              <BackgroundTasksCard
                tasks={tasks}
                network={network}
                battery={battery}
                isNativeAndroid={nativeAndroid}
                onPauseTask={handlePauseTask}
                onResumeTask={handleResumeTask}
                onRetryTask={handleRetryTask}
                onCancelTask={handleCancelTask}
                onClearFinishedTasks={handleClearFinishedTasks}
              />

              {(uploadMethod === OCTOKIT_NET_UPLOAD_METHOD_ID ||
                octokitTasks.length > 0) && (
                <OctokitBatchTasksCard
                  tasks={octokitTasks}
                  network={network}
                  battery={battery}
                  isNativeAndroid={nativeAndroid}
                  onPauseTask={(taskId) => {
                    void octokitBatchUploadProvider.pauseTask(taskId);
                  }}
                  onResumeTask={(taskId) => {
                    setIsUploading(true);
                    void octokitBatchUploadProvider.resumeTask(
                      taskId,
                      pat.trim(),
                      syncPolicy,
                      buildOctokitCallbacks(),
                      filesRef.current
                    );
                  }}
                  onRetryTask={(taskId) => {
                    setIsUploading(true);
                    void octokitBatchUploadProvider.retryTask(
                      taskId,
                      pat.trim(),
                      syncPolicy,
                      buildOctokitCallbacks(),
                      filesRef.current
                    );
                  }}
                  onCancelTask={(taskId) => {
                    setIsUploading(false);
                    void octokitBatchUploadProvider.cancelTask(taskId);
                  }}
                  onClearFinishedTasks={() => {
                    void octokitBatchUploadProvider
                      .clearFinishedTasks()
                      .then(() => octokitBatchUploadProvider.loadTasks())
                      .then(setOctokitTasks);
                  }}
                />
              )}

              <ActivityLogCard
                logs={logs}
                onCopyLogs={handleCopyLogs}
                onExportLogs={handleExportLogs}
                onClearLogs={() => setLogs([])}
              />
            </>
          )}

          {activeNav === 'history' && (
            <HistoryView
              history={commitHistory}
              onClearHistory={() => setCommitHistory([])}
            />
          )}

          {activeNav === 'settings' && (
            <AdvancedSettingsView
              activeTheme={theme}
              themeOptions={themeOptions}
              onSelectTheme={(id) => handleSelectThemeCommitted(id)}
              onUpdateThemeOptions={handleUpdateThemeOptions}
              onResetThemeOptions={handleResetThemeOptions}
              onOpenThemeSelector={() => setIsThemeSelectorOpen(true)}
              concurrency={syncPolicy.concurrency}
              onConcurrencyChange={(val) =>
                setSyncPolicy((prev) => ({ ...prev, concurrency: val }))
              }
              customIgnoreInput={customIgnoreInput}
              onCustomIgnoreInputChange={setCustomIgnoreInput}
              enableCustomIgnore={enableCustomIgnore}
              onEnableCustomIgnoreChange={setEnableCustomIgnore}
              compactMode={compactMode}
              onCompactModeChange={setCompactMode}
              soundFx={soundFx}
              onSoundFxChange={setSoundFx}
              forcePush={forcePush}
              onForcePushChange={setForcePush}
              syncPolicy={syncPolicy}
              onSyncPolicyChange={(patch) =>
                setSyncPolicy((prev) => ({ ...prev, ...patch }))
              }
              isNativeAndroid={nativeAndroid}
              network={network}
              battery={battery}
              biometricState={biometricState}
              onBiometricStateChange={setBiometricState}
              onBiometricLocked={setBiometricState}
              enableOrphanHistoryReset={enableOrphanHistoryReset}
              onToggleOrphanHistoryReset={handleToggleOrphanHistoryReset}
              orphanResetMode={orphanResetMode}
              onOrphanResetModeChange={setOrphanResetMode}
              orphanResetLocalRepoPath={orphanResetLocalRepoPath}
              onOrphanResetLocalRepoPathChange={setOrphanResetLocalRepoPath}
              orphanResetCommitMessage={orphanResetCommitMessage}
              onOrphanResetCommitMessageChange={setOrphanResetCommitMessage}
              connectedOwner={owner}
              connectedRepo={repo}
              pat={pat}
              gitResetProgress={gitResetProgress}
              onShowToast={showToast}
              onLog={addLog}
            />
            )}
          </div>
          </main>

          <Ex8AboutAndFooter
            showAbout={activeNav === 'workspace'}
            onSelectNav={navigateToNav}
            onToggleTheme={toggleTheme}
            onOpenThemeSelector={() => setIsThemeSelectorOpen(true)}
          />
        </>
      )}

      <BottomNav activeNav={activeNav} onSelectNav={navigateToNav} />

      <FilePreviewModal
        preview={preview}
        onClose={() => {
          if (previewObjectUrlRef.current) {
            URL.revokeObjectURL(previewObjectUrlRef.current);
            previewObjectUrlRef.current = null;
          }
          setPreview((p) => ({ ...p, open: false }));
        }}
      />

      <ThemeSelectorModal
        open={isThemeSelectorOpen}
        committedTheme={theme}
        committedOptions={themeOptions}
        onLivePreviewTheme={(stagedTheme, stagedOpts) =>
          setPreviewOverride({ theme: stagedTheme, options: stagedOpts })
        }
        onApplyTheme={(stagedTheme, stagedOpts) =>
          handleSelectThemeCommitted(stagedTheme, stagedOpts)
        }
        onCancel={() => {
          setPreviewOverride(null);
          setIsThemeSelectorOpen(false);
        }}
      />
        </>
      )}

      <ToastList toasts={toasts} />
    </>
  );
}
