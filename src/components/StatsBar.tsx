import { formatBytes } from '../core/gitPath';

interface StatsBarProps {
  totalFiles: number;
  totalFolders: number;
  totalSize: number;
  successCount: number;
  failedCount: number;
}

export function StatsBar({
  totalFiles,
  totalFolders,
  totalSize,
  successCount,
  failedCount,
}: StatsBarProps) {
  return (
    <ul className="stats-bar" aria-label="Statistik Antrean Upload">
      <li className="stat-item">
        <b className="stat-value" id="statTotalFiles">
          {totalFiles.toLocaleString('id-ID')}
        </b>
        <span className="stat-label">Total File</span>
      </li>
      <li className="stat-item">
        <b className="stat-value" id="statTotalFolders">
          {totalFolders.toLocaleString('id-ID')}
        </b>
        <span className="stat-label">Total Folder</span>
      </li>
      <li className="stat-item">
        <b className="stat-value" id="statTotalSize">
          {formatBytes(totalSize)}
        </b>
        <span className="stat-label">Total Ukuran</span>
      </li>
      <li className="stat-item">
        <b className="stat-value">
          <span id="statSuccess" className="stat-ok">
            {successCount}
          </span>{' '}
          /{' '}
          <span id="statFailed" className="stat-err">
            {failedCount}
          </span>
        </b>
        <span className="stat-label">Berhasil / Gagal</span>
      </li>
    </ul>
  );
}
