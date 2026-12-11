import { useEffect, useRef } from 'react';
import type { LogEntry } from '../core/types';

interface ActivityLogCardProps {
  logs: LogEntry[];
  onCopyLogs: () => void;
  onExportLogs: () => void;
  onClearLogs: () => void;
}

export function ActivityLogCard({
  logs,
  onCopyLogs,
  onExportLogs,
  onClearLogs,
}: ActivityLogCardProps) {
  const terminalRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [logs]);

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">Log Aktivitas Real-Time</h2>
        <div className="card-action-group">
          <button
            type="button"
            className="btn-ui btn-sm"
            onClick={onCopyLogs}
          >
            Salin Log
          </button>
          <button
            type="button"
            className="btn-ui btn-sm"
            onClick={onExportLogs}
          >
            Unduh .txt
          </button>
          <button
            type="button"
            className="btn-ui btn-sm"
            onClick={onClearLogs}
          >
            Bersihkan Log
          </button>
        </div>
      </div>

      <div ref={terminalRef} className="log-terminal" id="logTerminal">
        {logs.map((entry) => (
          <div key={entry.id} className="log-entry">
            <span className="log-time">[{entry.time}]</span>
            <span className={`log-${entry.type}`}>{entry.message}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
