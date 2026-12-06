import { useEffect, useState, type FormEvent } from 'react';
import { ExternalLink, X } from 'lucide-react';
import type {
  ExplorerIssue,
  ExplorerPull,
  ExplorerRepo,
} from '../../core/githubExplorerApi';
import { formatExplorerDate } from '../../core/explorerUtils';
import { ExplorerMarkdown } from './ExplorerMarkdown';

export type ExplorerModalState =
  | { type: 'none' }
  | { type: 'createRepo' }
  | { type: 'editRepo'; repo: ExplorerRepo }
  | { type: 'createIssue'; repo: ExplorerRepo }
  | { type: 'issueDetail'; issue: ExplorerIssue }
  | { type: 'pullDetail'; pull: ExplorerPull };

interface ExplorerModalsProps {
  modal: ExplorerModalState;
  onClose: () => void;
  onCreateRepo: (payload: {
    name: string;
    description: string;
    private: boolean;
    auto_init: boolean;
  }) => Promise<void>;
  onEditRepo: (
    repo: ExplorerRepo,
    payload: { description: string; private: boolean }
  ) => Promise<void>;
  onCreateIssue: (
    repo: ExplorerRepo,
    payload: { title: string; body: string }
  ) => Promise<void>;
}

export function ExplorerModals({
  modal,
  onClose,
  onCreateRepo,
  onEditRepo,
  onCreateIssue,
}: ExplorerModalsProps) {
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoDesc, setNewRepoDesc] = useState('');
  const [newRepoVis, setNewRepoVis] = useState<'public' | 'private'>('public');
  const [newRepoReadme, setNewRepoReadme] = useState(true);

  const [editDesc, setEditDesc] = useState('');
  const [editVis, setEditVis] = useState<'public' | 'private'>('public');

  const [issueTitle, setIssueTitle] = useState('');
  const [issueBody, setIssueBody] = useState('');

  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setSubmitting(false);
    if (modal.type === 'createRepo') {
      setNewRepoName('');
      setNewRepoDesc('');
      setNewRepoVis('public');
      setNewRepoReadme(true);
    } else if (modal.type === 'editRepo') {
      setEditDesc(modal.repo.description || '');
      setEditVis(modal.repo.private ? 'private' : 'public');
    } else if (modal.type === 'createIssue') {
      setIssueTitle('');
      setIssueBody('');
    }
  }, [modal]);

  useEffect(() => {
    if (modal.type === 'none') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modal.type, onClose]);

  if (modal.type === 'none') return null;

  const handleCreateRepoSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newRepoName.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onCreateRepo({
        name: newRepoName.trim(),
        description: newRepoDesc.trim(),
        private: newRepoVis === 'private',
        auto_init: newRepoReadme,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditRepoSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (modal.type !== 'editRepo' || submitting) return;
    setSubmitting(true);
    try {
      await onEditRepo(modal.repo, {
        description: editDesc.trim(),
        private: editVis === 'private',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateIssueSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (modal.type !== 'createIssue' || !issueTitle.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onCreateIssue(modal.repo, {
        title: issueTitle.trim(),
        body: issueBody.trim(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const modalTitle =
    modal.type === 'createRepo'
      ? 'Buat Repository Baru'
      : modal.type === 'editRepo'
        ? `Kelola ${modal.repo.name}`
        : modal.type === 'createIssue'
          ? `Buat Issue di ${modal.repo.name}`
          : modal.type === 'issueDetail'
            ? `Issue #${modal.issue.number}: ${modal.issue.title}`
            : `PR #${modal.pull.number}: ${modal.pull.title}`;

  return (
    <div
      className="ghx-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ghx-modal-card" role="dialog" aria-modal="true">
        <div className="ghx-modal-header">
          <h3 className="ghx-modal-title">{modalTitle}</h3>
          <button
            type="button"
            className="btn-ui btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Tutup modal"
          >
            <X size={18} />
          </button>
        </div>

        <div className="ghx-modal-body">
          {modal.type === 'createRepo' && (
            <form
              id="ghx-create-repo-form"
              className="ghx-modal-form"
              onSubmit={handleCreateRepoSubmit}
            >
              <div className="form-group">
                <label htmlFor="ghx-new-repo-name">Nama Repository</label>
                <input
                  id="ghx-new-repo-name"
                  type="text"
                  value={newRepoName}
                  onChange={(e) => setNewRepoName(e.target.value)}
                  placeholder="contoh: awesome-project"
                  required
                />
              </div>
              <div className="form-group">
                <label htmlFor="ghx-new-repo-desc">
                  Deskripsi (Opsional)
                </label>
                <textarea
                  id="ghx-new-repo-desc"
                  rows={3}
                  value={newRepoDesc}
                  onChange={(e) => setNewRepoDesc(e.target.value)}
                  placeholder="Deskripsi singkat repository..."
                />
              </div>
              <div className="form-group">
                <label htmlFor="ghx-new-repo-vis">Visibilitas</label>
                <select
                  id="ghx-new-repo-vis"
                  value={newRepoVis}
                  onChange={(e) =>
                    setNewRepoVis(e.target.value as 'public' | 'private')
                  }
                >
                  <option value="public">
                    Publik (Dapat dilihat semua orang)
                  </option>
                  <option value="private">
                    Privat (Hanya Anda &amp; kolaborator)
                  </option>
                </select>
              </div>
              <label className="ghx-checkbox-row">
                <input
                  type="checkbox"
                  checked={newRepoReadme}
                  onChange={(e) => setNewRepoReadme(e.target.checked)}
                />
                <span>Inisialisasi dengan file README.md</span>
              </label>
            </form>
          )}

          {modal.type === 'editRepo' && (
            <form
              id="ghx-edit-repo-form"
              className="ghx-modal-form"
              onSubmit={handleEditRepoSubmit}
            >
              <div className="form-group">
                <label htmlFor="ghx-edit-repo-desc">Deskripsi</label>
                <textarea
                  id="ghx-edit-repo-desc"
                  rows={3}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label htmlFor="ghx-edit-repo-vis">Visibilitas</label>
                <select
                  id="ghx-edit-repo-vis"
                  value={editVis}
                  onChange={(e) =>
                    setEditVis(e.target.value as 'public' | 'private')
                  }
                >
                  <option value="public">Publik</option>
                  <option value="private">Privat</option>
                </select>
              </div>
            </form>
          )}

          {modal.type === 'createIssue' && (
            <form
              id="ghx-create-issue-form"
              className="ghx-modal-form"
              onSubmit={handleCreateIssueSubmit}
            >
              <div className="form-group">
                <label htmlFor="ghx-new-issue-title">Judul Issue</label>
                <input
                  id="ghx-new-issue-title"
                  type="text"
                  value={issueTitle}
                  onChange={(e) => setIssueTitle(e.target.value)}
                  placeholder="Ringkasan masalah atau fitur..."
                  required
                />
              </div>
              <div className="form-group">
                <label htmlFor="ghx-new-issue-body">
                  Deskripsi (Markdown)
                </label>
                <textarea
                  id="ghx-new-issue-body"
                  rows={5}
                  value={issueBody}
                  onChange={(e) => setIssueBody(e.target.value)}
                  placeholder="Jelaskan detail issue..."
                />
              </div>
            </form>
          )}

          {modal.type === 'issueDetail' && (
            <>
              <div className="ghx-detail-meta-row">
                <span
                  className={`ghx-badge ${modal.issue.state === 'open' ? 'ghx-badge-open' : 'ghx-badge-closed'}`}
                >
                  {modal.issue.state}
                </span>
                <span className="ghx-section-subtitle">
                  Dibuka oleh <strong>{modal.issue.user?.login}</strong> pada{' '}
                  {formatExplorerDate(modal.issue.created_at)}
                </span>
              </div>
              <div className="ghx-detail-md-box">
                <ExplorerMarkdown
                  content={modal.issue.body || '*Tidak ada deskripsi.*'}
                />
              </div>
            </>
          )}

          {modal.type === 'pullDetail' && (
            <>
              <div className="ghx-detail-meta-row">
                <span
                  className={`ghx-badge ${
                    modal.pull.merged_at
                      ? 'ghx-badge-merged'
                      : modal.pull.state === 'open'
                        ? 'ghx-badge-open'
                        : 'ghx-badge-closed'
                  }`}
                >
                  {modal.pull.merged_at ? 'Merged' : modal.pull.state}
                </span>
                <span className="ghx-mono" style={{ fontSize: '0.8rem' }}>
                  {modal.pull.head?.ref || ''} → {modal.pull.base?.ref || ''}
                </span>
              </div>
              <div className="ghx-detail-md-box">
                <ExplorerMarkdown
                  content={
                    modal.pull.body || '*Tidak ada deskripsi pull request.*'
                  }
                />
              </div>
            </>
          )}
        </div>

        <div className="ghx-modal-footer">
          {modal.type === 'createRepo' && (
            <>
              <button
                type="button"
                className="btn-ui btn-sm"
                onClick={onClose}
              >
                Batal
              </button>
              <button
                type="submit"
                form="ghx-create-repo-form"
                className="btn-ui btn-accent btn-sm"
                disabled={submitting}
              >
                {submitting ? 'Membuat...' : 'Buat Repository'}
              </button>
            </>
          )}

          {modal.type === 'editRepo' && (
            <>
              <button
                type="button"
                className="btn-ui btn-sm"
                onClick={onClose}
              >
                Batal
              </button>
              <button
                type="submit"
                form="ghx-edit-repo-form"
                className="btn-ui btn-accent btn-sm"
                disabled={submitting}
              >
                {submitting ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </>
          )}

          {modal.type === 'createIssue' && (
            <>
              <button
                type="button"
                className="btn-ui btn-sm"
                onClick={onClose}
              >
                Batal
              </button>
              <button
                type="submit"
                form="ghx-create-issue-form"
                className="btn-ui btn-accent btn-sm"
                disabled={submitting}
              >
                {submitting ? 'Mengirim...' : 'Kirim Issue'}
              </button>
            </>
          )}

          {modal.type === 'issueDetail' && (
            <a
              href={modal.issue.html_url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-ui btn-accent btn-sm"
            >
              <ExternalLink size={14} /> Buka di GitHub
            </a>
          )}

          {modal.type === 'pullDetail' && (
            <a
              href={modal.pull.html_url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-ui btn-accent btn-sm"
            >
              <ExternalLink size={14} /> Buka di GitHub
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
