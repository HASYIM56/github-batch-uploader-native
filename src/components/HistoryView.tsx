import type { CommitHistoryItem } from '../core/types';

interface HistoryViewProps {
  history: CommitHistoryItem[];
  onClearHistory: () => void;
}

export function HistoryView({ history, onClearHistory }: HistoryViewProps) {
  return (
    <section className="card">
        <div className="card-header">
          <h2 className="card-title">Riwayat Commit Sesi Ini</h2>
          <button
            type="button"
            className="btn-ui btn-sm btn-danger"
            disabled={history.length === 0}
            onClick={onClearHistory}
          >
            Bersihkan Riwayat
          </button>
        </div>

        <div className="history-list">
          {history.length === 0 ? (
            <div className="empty-state">
              Belum ada commit yang berhasil dijalankan pada sesi ini. Setelah
              Anda mengunggah file, ringkasan commit dan tautan GitHub akan
              muncul di sini.
            </div>
          ) : (
            history
              .slice()
              .reverse()
              .map((item) => (
                <div key={`${item.sha}-${item.time}`} className="history-card">
                  <div className="history-meta">
                    <div className="history-msg">{item.message}</div>
                    <div className="history-sub">
                      {item.repo}@{item.branch} • {item.count} file • SHA:{' '}
                      {item.sha.slice(0, 7)} • {item.time}
                    </div>
                  </div>
                  <a
                    className="history-link"
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Buka Commit ↗
                  </a>
                </div>
              ))
          )}
        </div>
      </section>
  );
}
