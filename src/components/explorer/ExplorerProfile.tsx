import {
  Building2,
  ExternalLink,
  FolderGit2,
  Info,
  Link2,
  LogOut,
  MapPin,
} from 'lucide-react';
import type { ExplorerUser } from '../../core/githubExplorerApi';
import type { RateLimitInfo } from '../../core/types';
import {
  formatExplorerDate,
  formatExplorerNumber,
  maskTokenPreview,
} from '../../core/explorerUtils';
import { WaveBlobBackdrop } from './WaveBlobBackdrop';

interface ExplorerProfileProps {
  user: ExplorerUser | null;
  token: string;
  scopes: string[];
  rateLimit: RateLimitInfo;
  onLogout: () => void;
}

export function ExplorerProfile({
  user,
  token,
  scopes,
  rateLimit,
  onLogout,
}: ExplorerProfileProps) {
  if (!user) return null;

  const limit = rateLimit.limit ?? 5000;
  const remaining = rateLimit.remaining ?? limit;
  const pctRemain = limit > 0 ? Math.round((remaining / limit) * 100) : 100;
  const resetDate = rateLimit.resetEpoch
    ? new Date(rateLimit.resetEpoch * 1000)
    : null;

  return (
    <div className="ghx-fade-in">
      <div className="ghx-section-header">
        <div>
          <h2 className="ghx-section-title">Profil GitHub &amp; Sesi API</h2>
          <p className="ghx-section-subtitle">
            Informasi akun terautentikasi dan status kuota GitHub REST API.
          </p>
        </div>
        <button
          type="button"
          className="btn-ui btn-danger btn-sm"
          onClick={onLogout}
        >
          <LogOut size={15} /> Keluar &amp; Hapus Token
        </button>
      </div>

      <div className="ghx-profile-grid">
        <div className="ghx-glass-card ghx-profile-card ghx-wave-host">
          <WaveBlobBackdrop variant="corner" />
          <img
            src={user.avatar_url}
            alt={user.login}
            referrerPolicy="no-referrer"
            className="ghx-profile-avatar-lg"
          />
          <div>
            <h3 className="ghx-profile-name">{user.name || user.login}</h3>
            <div className="ghx-profile-login">@{user.login}</div>
          </div>
          {user.bio && <p className="ghx-profile-bio">{user.bio}</p>}

          <div className="ghx-profile-follow-row">
            <span>
              <strong>{formatExplorerNumber(user.followers)}</strong> Followers
            </span>
            <span>
              <strong>{formatExplorerNumber(user.following)}</strong> Following
            </span>
          </div>

          <div className="ghx-profile-details-list">
            {user.company && (
              <div className="ghx-profile-detail-row">
                <Building2 size={15} />
                <span>{user.company}</span>
              </div>
            )}
            {user.location && (
              <div className="ghx-profile-detail-row">
                <MapPin size={15} />
                <span>{user.location}</span>
              </div>
            )}
            {user.blog && (
              <div className="ghx-profile-detail-row">
                <Link2 size={15} />
                <a
                  href={
                    user.blog.startsWith('http')
                      ? user.blog
                      : `https://${user.blog}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ghx-truncate"
                >
                  {user.blog}
                </a>
              </div>
            )}
            <div className="ghx-profile-detail-row">
              <FolderGit2 size={15} />
              <span>
                Publik:{' '}
                <strong>{formatExplorerNumber(user.public_repos)}</strong> ·
                Privat:{' '}
                <strong>
                  {formatExplorerNumber(user.total_private_repos || 0)}
                </strong>
              </span>
            </div>
            <div className="ghx-profile-detail-row">
              <Info size={15} />
              <span>Bergabung: {formatExplorerDate(user.created_at)}</span>
            </div>
          </div>

          <a
            href={user.html_url}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-ui btn-sm"
            style={{ width: '100%', marginTop: 6 }}
          >
            <ExternalLink size={14} /> Lihat Profil di GitHub
          </a>
        </div>

        <div className="ghx-profile-right-col">
          <div className="ghx-glass-card ghx-panel-card">
            <div className="ghx-panel-title">
              <span>Status Rate Limit GitHub API</span>
              <span className="ghx-badge ghx-badge-public ghx-tabular">
                {formatExplorerNumber(remaining)} /{' '}
                {formatExplorerNumber(limit)}
              </span>
            </div>
            <div className="ghx-vis-track" style={{ height: 10, marginBottom: 10 }}>
              <div
                className="ghx-vis-fill"
                style={{
                  width: `${pctRemain}%`,
                  background: 'linear-gradient(90deg, #ffffff, #a1a1aa)',
                }}
              />
            </div>
            <p className="ghx-section-subtitle">
              Sisa kuota permintaan API saat ini adalah{' '}
              <strong>{pctRemain}%</strong>.
              {resetDate && (
                <>
                  {' '}
                  Reset otomatis pada{' '}
                  <strong>{formatExplorerDate(resetDate)}</strong>.
                </>
              )}
            </p>
          </div>

          <div className="ghx-glass-card ghx-panel-card">
            <div className="ghx-panel-title">
              <span>Keamanan Sesi &amp; Hak Akses Token (PAT)</span>
              <span className="ghx-badge ghx-badge-neutral ghx-mono">
                {maskTokenPreview(token)}
              </span>
            </div>
            <p className="ghx-section-subtitle" style={{ marginBottom: 12 }}>
              Token disimpan secara eksklusif di memori sesi aktif dan tidak
              pernah ditulis ke localStorage browser.
            </p>
            <div className="ghx-repo-topics">
              {scopes.length > 0 ? (
                scopes.map((s) => (
                  <span key={s} className="ghx-topic-tag ghx-mono">
                    {s}
                  </span>
                ))
              ) : (
                <span className="ghx-section-subtitle">
                  Fine-grained PAT atau scope tidak diekspos oleh header API.
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
