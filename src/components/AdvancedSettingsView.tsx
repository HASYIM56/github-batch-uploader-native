import type {
  BackgroundSyncPolicy,
  BatterySnapshot,
  NetworkSnapshot,
} from '../core/types';

interface AdvancedSettingsViewProps {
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
}: AdvancedSettingsViewProps) {
  return (
    <>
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
    </>
  );
}
