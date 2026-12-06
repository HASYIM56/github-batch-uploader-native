import { useRef, useState, type ClipboardEvent } from 'react';
import type { RepoOption, RepoVisibility } from '../core/types';

interface RepoConnectionCardProps {
  pat: string;
  onPatChange: (value: string) => void;
  onPatPersist?: (value: string) => void;
  onClearPat: () => void;
  hasNativeStoredPat: boolean;
  isNativeAndroid: boolean;
  repoOptions: RepoOption[];
  isLoadingRepos: boolean;
  onLoadRepos: () => void;
  onSelectQuickRepo: (fullName: string) => void;
  visibility: RepoVisibility;
  onVisibilityChange: (vis: RepoVisibility) => void;
  owner: string;
  onOwnerChange: (val: string) => void;
  repo: string;
  onRepoChange: (val: string) => void;
  branch: string;
  onBranchChange: (val: string) => void;
  branchSuggestions: string[];
  basePath: string;
  onBasePathChange: (val: string) => void;
  isVerifying: boolean;
  onVerifyConnection: () => void;
  isCreatingRepo: boolean;
  onCreateRepo: () => void;
}

export function RepoConnectionCard({
  pat,
  onPatChange,
  onPatPersist,
  onClearPat,
  hasNativeStoredPat,
  isNativeAndroid,
  repoOptions,
  isLoadingRepos,
  onLoadRepos,
  onSelectQuickRepo,
  visibility,
  onVisibilityChange,
  owner,
  onOwnerChange,
  repo,
  onRepoChange,
  branch,
  onBranchChange,
  branchSuggestions,
  basePath,
  onBasePathChange,
  isVerifying,
  onVerifyConnection,
  isCreatingRepo,
  onCreateRepo,
}: RepoConnectionCardProps) {
  const [showPat, setShowPat] = useState(false);
  const patInputRef = useRef<HTMLInputElement | null>(null);

  const handlePatPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const rawClipboard =
      e.clipboardData?.getData('text/plain') ||
      e.clipboardData?.getData('text') ||
      '';
    const inputEl = e.currentTarget;

    if (rawClipboard) {
      e.preventDefault();
      const cleanToken = rawClipboard.replace(/[\r\n\t\s]+/g, '');
      const start = inputEl.selectionStart ?? pat.length;
      const end = inputEl.selectionEnd ?? pat.length;
      const nextValue = pat.slice(0, start) + cleanToken + pat.slice(end);
      onPatChange(nextValue);
      onPatPersist?.(nextValue);

      const nextCaret = start + cleanToken.length;
      window.requestAnimationFrame(() => {
        const el = patInputRef.current;
        if (!el) return;
        el.focus();
        try {
          el.setSelectionRange(nextCaret, nextCaret);
        } catch {
          // Ignore on input types where selection range is unsupported
        }
      });
      return;
    }

    // Fallback for Android IME paste paths that omit synchronous clipboardData
    window.setTimeout(() => {
      const el = patInputRef.current;
      if (!el) return;
      const cleanDomVal = el.value.replace(/[\r\n\t\s]+/g, '');
      if (cleanDomVal && cleanDomVal !== pat) {
        onPatChange(cleanDomVal);
        onPatPersist?.(cleanDomVal);
      }
    }, 0);
  };

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">
          <span className="card-step-badge">1</span> Koneksi Repository GitHub
        </h2>
        <button
          type="button"
          className="btn-ui btn-sm"
          onClick={onLoadRepos}
          disabled={isLoadingRepos}
          title="Muat daftar repository milik akun Anda"
        >
          {isLoadingRepos ? 'Memuat...' : 'Muat Repo'}
        </button>
      </div>

      <div className="form-group">
        <label htmlFor="patInput">
          Personal Access Token (PAT)
          <small>
            {isNativeAndroid
              ? hasNativeStoredPat
                ? 'Terenkripsi di Android Keystore'
                : 'Simpan aman di Keystore'
              : 'Hanya di memori sesi'}
          </small>
        </label>
        <div className="token-wrapper">
          <input
            ref={patInputRef}
            type={showPat ? 'text' : 'password'}
            id="patInput"
            value={pat}
            onChange={(e) => {
              const val = e.target.value;
              if (val !== pat) onPatChange(val);
            }}
            onInput={(e) => {
              const val = e.currentTarget.value;
              if (val !== pat) onPatChange(val);
            }}
            onCompositionEnd={(e) => {
              const val = e.currentTarget.value;
              if (val !== pat) onPatChange(val);
            }}
            onPaste={handlePatPaste}
            onBlur={(e) => {
              const trimmed = e.currentTarget.value.trim();
              if (trimmed) onPatPersist?.(trimmed);
            }}
            placeholder={
              hasNativeStoredPat && !pat
                ? 'Token tersimpan aman di Keystore (isi untuk ganti)'
                : 'github_pat_... atau ghp_...'
            }
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          <button
            type="button"
            className="btn-ui btn-icon"
            onClick={() => setShowPat((v) => !v)}
            title="Tampilkan/Sembunyikan Token"
            aria-label="Tampilkan atau sembunyikan token"
          >
            {showPat ? '🙈' : '👁️'}
          </button>
          <button
            type="button"
            className="btn-ui btn-danger btn-sm"
            onClick={onClearPat}
            title="Hapus token dari memori"
          >
            Hapus
          </button>
        </div>
      </div>

      {repoOptions.length > 0 && (
        <div className="form-group">
          <label htmlFor="repoSelectDropdown">
            Pilih Cepat Repository Anda
            <small>{repoOptions.length} repo</small>
          </label>
          <select
            id="repoSelectDropdown"
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) onSelectQuickRepo(e.target.value);
            }}
          >
            <option value="">-- Pilih repository ({repoOptions.length}) --</option>
            {repoOptions.map((r) => (
              <option key={r.fullName} value={r.fullName}>
                {r.isPrivate ? '🔒' : '🌐'} {r.fullName}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="form-group">
        <span className="field-label">
          Mode Visibilitas Repository
          <small>Target / Repo Baru</small>
        </span>
        <div
          className="visibility-toggle"
          role="radiogroup"
          aria-label="Mode Visibilitas Repository"
        >
          <button
            type="button"
            role="radio"
            aria-checked={visibility === 'public'}
            className={`visibility-btn ${visibility === 'public' ? 'active-public' : ''}`}
            onClick={() => onVisibilityChange('public')}
          >
            🌐 Public
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={visibility === 'private'}
            className={`visibility-btn ${visibility === 'private' ? 'active-private' : ''}`}
            onClick={() => onVisibilityChange('private')}
          >
            🔒 Private
          </button>
        </div>
      </div>

      <div className="input-row">
        <div className="form-group">
          <label htmlFor="ownerInput">Username / Org</label>
          <input
            type="text"
            id="ownerInput"
            value={owner}
            onChange={(e) => onOwnerChange(e.target.value)}
            placeholder="misal: octocat"
            autoComplete="off"
          />
        </div>
        <div className="form-group">
          <label htmlFor="repoInput">Nama Repository</label>
          <input
            type="text"
            id="repoInput"
            value={repo}
            onChange={(e) => onRepoChange(e.target.value)}
            placeholder="misal: my-project"
            autoComplete="off"
          />
        </div>
      </div>

      <div className="input-row">
        <div className="form-group">
          <label htmlFor="branchInput">Target Branch</label>
          <input
            type="text"
            id="branchInput"
            list="branchDatalist"
            value={branch}
            onChange={(e) => onBranchChange(e.target.value)}
            placeholder="main"
            autoComplete="off"
          />
          <datalist id="branchDatalist">
            {branchSuggestions.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </div>
        <div className="form-group">
          <label htmlFor="basePathInput">
            Folder Tujuan <small>(Opsional)</small>
          </label>
          <input
            type="text"
            id="basePathInput"
            value={basePath}
            onChange={(e) => onBasePathChange(e.target.value)}
            placeholder="misal: src/assets"
            autoComplete="off"
          />
        </div>
      </div>

      <div className="repo-action-row">
        <button
          type="button"
          className="btn-ui btn-accent"
          onClick={onVerifyConnection}
          disabled={isVerifying}
        >
          {isVerifying ? 'Memeriksa...' : 'Periksa Koneksi'}
        </button>
        <button
          type="button"
          className="btn-ui"
          onClick={onCreateRepo}
          disabled={isCreatingRepo}
          title="Buat repository baru sesuai mode Public/Private"
        >
          {isCreatingRepo ? 'Membuat...' : '+ Buat Repo Baru'}
        </button>
      </div>

      <details className="guide-box">
        <summary>Panduan Token, Mode Private/Public &amp; Keamanan</summary>
        <ol>
          <li>
            Buka GitHub{' '}
            <strong>
              Settings &rarr; Developer settings &rarr; Personal access tokens &rarr;
              Fine-grained tokens
            </strong>
            .
          </li>
          <li>
            Pilih <strong>Only select repositories</strong> (atau aktifkan{' '}
            <code>Administration: Read and write</code> bila ingin membuat repo
            baru).
          </li>
          <li>
            Pada <strong>Repository permissions</strong>, aktifkan{' '}
            <code>Contents: Read and write</code>.
          </li>
          <li>
            {isNativeAndroid
              ? 'Di Android APK, token disimpan terenkripsi menggunakan Android Keystore (EncryptedSharedPreferences) agar background worker dapat berjalan tanpa menyimpan plaintext.'
              : 'Di Web browser, token hanya disimpan di memori sesi RAM dan tidak pernah ditulis ke localStorage atau cookie.'}
          </li>
        </ol>
      </details>
    </section>
  );
}
