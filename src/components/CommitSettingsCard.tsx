import type { ReactNode } from 'react';

interface CommitSettingsCardProps {
  commitMessage: string;
  onCommitMessageChange: (val: string) => void;
  keepRootFolder: boolean;
  onKeepRootFolderChange: (val: boolean) => void;
  ignoreHidden: boolean;
  onIgnoreHiddenChange: (val: boolean) => void;
  appendTimestamp: boolean;
  onAppendTimestampChange: (val: boolean) => void;
  dryRun: boolean;
  onDryRunChange: (val: boolean) => void;
  canUpload: boolean;
  isUploading: boolean;
  onStartUpload: () => void;
  uploadMethodSelectorSlot?: ReactNode;
}

const PRESETS = ['feat: ', 'fix: ', 'chore: ', 'docs: ', 'refactor: '];

export function CommitSettingsCard({
  commitMessage,
  onCommitMessageChange,
  keepRootFolder,
  onKeepRootFolderChange,
  ignoreHidden,
  onIgnoreHiddenChange,
  appendTimestamp,
  onAppendTimestampChange,
  dryRun,
  onDryRunChange,
  canUpload,
  isUploading,
  onStartUpload,
  uploadMethodSelectorSlot,
}: CommitSettingsCardProps) {
  const applyPrefix = (prefix: string) => {
    const cleaned = commitMessage.replace(
      /^(feat|fix|chore|docs|refactor):\s*/i,
      ''
    );
    onCommitMessageChange(prefix + cleaned);
  };

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">
          <span className="card-step-badge">2</span> Pengaturan Commit &amp;
          Switch
        </h2>
      </div>

      <div className="form-group">
        <label htmlFor="commitMsgInput">Pesan Commit (Commit Message)</label>
        <input
          type="text"
          id="commitMsgInput"
          value={commitMessage}
          onChange={(e) => onCommitMessageChange(e.target.value)}
          placeholder="Masukkan pesan commit..."
        />
        <div className="chip-row" aria-label="Template Pesan Commit">
          {PRESETS.map((prefix) => (
            <button
              key={prefix}
              type="button"
              className="preset-chip"
              onClick={() => applyPrefix(prefix)}
            >
              {prefix.trim()}
            </button>
          ))}
        </div>
      </div>

      <label className="switch-row" htmlFor="keepRootFolderCheck">
        <div className="switch-label-group">
          <span className="switch-title">Pertahankan Folder Induk</span>
          <span className="switch-desc">
            Sertakan nama folder utama saat upload
          </span>
        </div>
        <span className="ui-switch">
          <input
            type="checkbox"
            id="keepRootFolderCheck"
            checked={keepRootFolder}
            onChange={(e) => onKeepRootFolderChange(e.target.checked)}
          />
          <span className="ui-switch-slider" />
        </span>
      </label>

      <label className="switch-row" htmlFor="ignoreHiddenCheck">
        <div className="switch-label-group">
          <span className="switch-title">Abaikan File Sistem</span>
          <span className="switch-desc">
            Lewati <code>.DS_Store</code>, <code>Thumbs.db</code>,{' '}
            <code>.git/</code>
          </span>
        </div>
        <span className="ui-switch">
          <input
            type="checkbox"
            id="ignoreHiddenCheck"
            checked={ignoreHidden}
            onChange={(e) => onIgnoreHiddenChange(e.target.checked)}
          />
          <span className="ui-switch-slider" />
        </span>
      </label>

      <label className="switch-row" htmlFor="appendTimestampCheck">
        <div className="switch-label-group">
          <span className="switch-title">Sertakan Timestamp Commit</span>
          <span className="switch-desc">
            Tambahkan waktu otomatis pada pesan commit
          </span>
        </div>
        <span className="ui-switch success">
          <input
            type="checkbox"
            id="appendTimestampCheck"
            checked={appendTimestamp}
            onChange={(e) => onAppendTimestampChange(e.target.checked)}
          />
          <span className="ui-switch-slider" />
        </span>
      </label>

      <label className="switch-row" htmlFor="dryRunCheck">
        <div className="switch-label-group">
          <span className="switch-title">Mode Simulasi (Dry Run)</span>
          <span className="switch-desc">
            Uji antrean &amp; validasi tanpa push ke GitHub
          </span>
        </div>
        <span className="ui-switch warning">
          <input
            type="checkbox"
            id="dryRunCheck"
            checked={dryRun}
            onChange={(e) => onDryRunChange(e.target.checked)}
          />
          <span className="ui-switch-slider" />
        </span>
      </label>

      {uploadMethodSelectorSlot}

      <button
        type="button"
        id="startUploadBtn"
        className="btn-ui btn-primary btn-block"
        disabled={!canUpload || isUploading}
        onClick={onStartUpload}
      >
        {dryRun
          ? 'Jalankan Simulasi Upload (Dry Run)'
          : 'Upload Semua ke GitHub (1 Commit)'}
      </button>
    </section>
  );
}
