import { useState, type FormEvent } from 'react';
import {
  Eye,
  EyeOff,
  Github,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { WaveBlobBackdrop } from './WaveBlobBackdrop';

interface ExplorerLoginViewProps {
  uploaderPat: string;
  isNativeAndroid: boolean;
  onLogin: (token: string) => Promise<void>;
}

export function ExplorerLoginView({
  uploaderPat,
  isNativeAndroid,
  onLogin,
}: ExplorerLoginViewProps) {
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const submitToken = async (rawToken: string) => {
    const clean = rawToken.trim();
    if (!clean || isSubmitting) return;
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      await onLogin(clean);
      setTokenInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Autentikasi gagal.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitToken(tokenInput);
  };

  const hasUploaderToken = Boolean(uploaderPat.trim());

  return (
    <section className="ghx-login-screen">
      <div className="ghx-glass-card ghx-login-card ghx-wave-host">
        <WaveBlobBackdrop variant="login" />

        <div className="ghx-login-content">
          <div className="ghx-login-brand">
            <div className="ghx-login-brand-icon" aria-hidden="true">
              <Github size={26} />
            </div>
            <div>
              <h2 className="ghx-login-heading">GitHub Explorer</h2>
              <p className="ghx-login-sub">GitHub Repository Explorer &amp; Manager</p>
            </div>
          </div>

          {hasUploaderToken && (
            <button
              type="button"
              className="ghx-quick-session-btn"
              disabled={isSubmitting}
              onClick={() => submitToken(uploaderPat)}
            >
              <KeyRound size={16} />
              <span>Gunakan Token Aktif dari Workspace Upload</span>
            </button>
          )}

          <form
            className="ghx-login-form"
            onSubmit={handleSubmit}
            autoComplete="off"
          >
            <div className="form-group">
              <label htmlFor="ghx-pat-input">
                GitHub Personal Access Token (PAT)
              </label>
              <div className="ghx-token-wrap">
                <input
                  id="ghx-pat-input"
                  type={showToken ? 'text' : 'password'}
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="ghp_xxxxxxxxxxxxxxxxxxxx atau github_pat_..."
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                />
                <button
                  type="button"
                  className="ghx-token-toggle"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label="Tampilkan atau sembunyikan token"
                >
                  {showToken ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="ghx-error-banner" role="alert">
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              className="btn-ui btn-accent ghx-login-submit"
              disabled={isSubmitting || !tokenInput.trim()}
            >
              {isSubmitting ? (
                <>
                  <RefreshCw size={16} className="ghx-spin" />
                  <span>Memverifikasi Token...</span>
                </>
              ) : (
                <>
                  <Lock size={16} />
                  <span>Masuk dengan Personal Access Token</span>
                </>
              )}
            </button>
          </form>

          <div className="ghx-scope-list">
            <strong>
              Rekomendasi Scope Token (GitHub Classic / Fine-grained):
            </strong>
            <span>
              • <code>repo</code> — Akses penuh repository publik &amp; privat,
              branch, kode, issue, dan PR.
            </span>
            <span>
              • <code>read:user</code> — Membaca informasi profil akun GitHub
              Anda.
            </span>
          </div>

          <div className="ghx-security-notice" role="note">
            <ShieldAlert size={18} className="ghx-security-icon" />
            <div>
              <strong>Peringatan Keamanan:</strong>{' '}
              {isNativeAndroid
                ? 'Token sesi Explorer diproses langsung ke GitHub REST API melalui HTTPS dan dapat disinkronkan dengan Android Keystore terenkripsi.'
                : 'Aplikasi hanya menyimpan token sementara di memori sesi browser (RAM), tidak menyimpannya di localStorage, dan tidak pernah mencetak token ke console.'}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
