import { useMemo } from 'react';
import {
  buildDirectoryTree,
  extractTopExtensions,
  formatBytes,
} from '../core/gitPath';
import type {
  DirectoryTreeNode,
  FileStatusFilter,
  FileViewMode,
  QueuedFileItem,
} from '../core/types';

interface FileQueueCardProps {
  files: QueuedFileItem[];
  activeView: FileViewMode;
  onViewChange: (view: FileViewMode) => void;
  statusFilter: FileStatusFilter;
  onStatusFilterChange: (filter: FileStatusFilter) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  compactMode: boolean;
  isUploading: boolean;
  failedCount: number;
  onRemoveErrorFiles: () => void;
  onClearQueue: () => void;
  onPreviewFile: (id: string) => void;
  onRemoveFile: (id: string) => void;
  progressPercent: number;
  progressLabel: string;
}

function TreeBranch({
  node,
  depth,
}: {
  node: DirectoryTreeNode;
  depth: number;
}) {
  const folderNames = Object.keys(node.folders).sort((a, b) =>
    a.localeCompare(b)
  );
  const sortedFiles = [...node.files].sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  const indentElements = Array.from({ length: depth }, (_, i) => (
    <span key={i} className="tree-indent" />
  ));

  return (
    <>
      {folderNames.map((fname) => (
        <div key={`${depth}-dir-${fname}`}>
          <div className="tree-folder">
            {indentElements}📁 {fname}/
          </div>
          <TreeBranch node={node.folders[fname]} depth={depth + 1} />
        </div>
      ))}
      {sortedFiles.map((f) => {
        const icon =
          f.status === 'success' ? '✅' : f.status === 'error' ? '❌' : '📄';
        return (
          <div key={f.id} className="tree-file">
            <span>
              {indentElements}
              {icon} {f.name}
            </span>
            <span className="tree-file-size">
              {formatBytes(f.size)}
            </span>
          </div>
        );
      })}
    </>
  );
}

export function FileQueueCard({
  files,
  activeView,
  onViewChange,
  statusFilter,
  onStatusFilterChange,
  searchQuery,
  onSearchQueryChange,
  compactMode,
  isUploading,
  failedCount,
  onRemoveErrorFiles,
  onClearQueue,
  onPreviewFile,
  onRemoveFile,
  progressPercent,
  progressLabel,
}: FileQueueCardProps) {
  const filteredFiles = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return files.filter((f) => {
      if (statusFilter !== 'all' && f.status !== statusFilter) return false;
      if (q && !f.finalPath.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [files, statusFilter, searchQuery]);

  const topExts = useMemo(() => extractTopExtensions(files, 5), [files]);
  const treeRoot = useMemo(
    () => buildDirectoryTree(filteredFiles),
    [filteredFiles]
  );

  const badgeClassFor = (status: QueuedFileItem['status']) => {
    switch (status) {
      case 'uploading':
        return 'badge-uploading';
      case 'success':
        return 'badge-success';
      case 'error':
        return 'badge-error';
      case 'paused':
      case 'cancelled':
        return 'badge-warning';
      default:
        return 'badge-ready';
    }
  };

  return (
    <section className="card">
      <div className="file-toolbar">
        <div className="tabs" role="tablist" aria-label="Tampilan Antrean">
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'list'}
            className={`tab-btn ${activeView === 'list' ? 'active' : ''}`}
            onClick={() => onViewChange('list')}
          >
            Daftar File
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'tree'}
            className={`tab-btn ${activeView === 'tree' ? 'active' : ''}`}
            onClick={() => onViewChange('tree')}
          >
            Struktur Tree Direktori
          </button>
        </div>

        <input
          type="text"
          id="searchInput"
          className="search-box"
          value={searchQuery}
          onChange={(e) => onSearchQueryChange(e.target.value)}
          placeholder="Cari nama file atau path..."
          aria-label="Cari nama file atau path"
        />

        <div className="card-action-group">
          {failedCount > 0 && (
            <button
              type="button"
              className="btn-ui btn-sm"
              onClick={onRemoveErrorFiles}
              title="Hapus file yang melebihi batas atau gagal"
            >
              Bersihkan Error
            </button>
          )}
          <button
            type="button"
            className="btn-ui btn-danger btn-sm"
            disabled={files.length === 0 || isUploading}
            onClick={onClearQueue}
          >
            Kosongkan Daftar
          </button>
        </div>
      </div>

      <div className="filter-bar">
        <div
          className="status-filter-pills"
          role="group"
          aria-label="Filter Status File"
        >
          {(
            [
              ['all', 'Semua'],
              ['ready', 'Siap'],
              ['success', 'Berhasil'],
              ['error', 'Gagal/Error'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`filter-pill ${statusFilter === key ? 'active' : ''}`}
              onClick={() => onStatusFilterChange(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="ext-summary">
          {topExts.map(({ ext, count }) => (
            <span key={ext} className="ext-tag">
              {ext}: {count}
            </span>
          ))}
        </div>
      </div>

      {activeView === 'list' ? (
        <div className="viewer-container">
          <table className={`data-table ${compactMode ? 'compact' : ''}`}>
            <thead>
              <tr>
                <th style={{ width: '46%' }}>Path &amp; Nama File</th>
                <th style={{ width: '14%' }}>Ukuran</th>
                <th style={{ width: '22%' }}>Status</th>
                <th style={{ width: '18%', textAlign: 'right' }}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {filteredFiles.length === 0 ? (
                <tr>
                  <td colSpan={4} className="empty-state">
                    {files.length === 0
                      ? 'Belum ada folder atau file yang dipilih. Silakan tarik folder ke area di atas atau klik tombol pilih folder.'
                      : 'Tidak ada file yang cocok dengan filter atau pencarian saat ini.'}
                  </td>
                </tr>
              ) : (
                filteredFiles.map((item) => {
                  const lastSlash = item.finalPath.lastIndexOf('/');
                  const dirPart =
                    lastSlash !== -1
                      ? item.finalPath.slice(0, lastSlash + 1)
                      : '';
                  const filePart =
                    lastSlash !== -1
                      ? item.finalPath.slice(lastSlash + 1)
                      : item.finalPath;

                  return (
                    <tr key={item.id}>
                      <td className="path-cell">
                        <span className="folder-prefix">{dirPart}</span>
                        <strong>{filePart}</strong>
                      </td>
                      <td className="mono-muted">
                        {formatBytes(item.size)}
                      </td>
                      <td>
                        <span className={`badge ${badgeClassFor(item.status)}`}>
                          {item.message}
                        </span>
                        {item.stage && item.status === 'uploading' && (
                          <div className="file-stage-meta">
                            {item.stage}
                            {item.bytesUploaded && item.size > 0
                              ? ` · ${Math.min(100, Math.round((item.bytesUploaded / item.size) * 100))}%`
                              : ''}
                          </div>
                        )}
                      </td>
                      <td className="table-actions-cell">
                        <button
                          type="button"
                          className="btn-ui btn-ghost btn-sm"
                          onClick={() => onPreviewFile(item.id)}
                          title={`Pratinjau ${filePart}`}
                          aria-label={`Lihat ${filePart}`}
                        >
                          Lihat
                        </button>
                        <button
                          type="button"
                          className="btn-ui btn-danger btn-sm"
                          disabled={isUploading}
                          onClick={() => onRemoveFile(item.id)}
                          aria-label={`Hapus ${filePart}`}
                        >
                          Hapus
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="viewer-container">
          <div className="tree-view">
            {filteredFiles.length === 0 ? (
              <div className="empty-state">
                Struktur tree akan tampil setelah folder ditambahkan.
              </div>
            ) : (
              <TreeBranch node={treeRoot} depth={0} />
            )}
          </div>
        </div>
      )}

      <div className="progress-section">
        <div className="progress-header">
          <span id="progressLabel">{progressLabel}</span>
          <span id="progressPercent">{progressPercent}%</span>
        </div>
        <div className="progress-track">
          <div
            className="progress-fill"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>
    </section>
  );
}
