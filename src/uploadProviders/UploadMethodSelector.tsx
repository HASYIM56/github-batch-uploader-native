import type { LfsAdvisoryReport, UploadMethodId } from './IGitHubUploadProvider';
import { uploadMethodResolver } from './UploadMethodResolver';
import { formatBytes } from '../core/gitPath';

interface UploadMethodSelectorProps {
  selectedMethod: UploadMethodId;
  onSelectMethod: (methodId: UploadMethodId) => void;
  disabled?: boolean;
  lfsReport?: LfsAdvisoryReport;
}

export function UploadMethodSelector({
  selectedMethod,
  onSelectMethod,
  disabled = false,
  lfsReport,
}: UploadMethodSelectorProps) {
  const methods = uploadMethodResolver.listDescriptors();
  const activeDescriptor = uploadMethodResolver.getDescriptor(selectedMethod);

  return (
    <div className="form-group" aria-label="Pemilih Metode Upload">
      <label htmlFor="uploadMethodSelect">Metode Upload (Upload Method Selector)</label>
      <select
        id="uploadMethodSelect"
        value={selectedMethod}
        disabled={disabled}
        onChange={(e) =>
          onSelectMethod(uploadMethodResolver.normalizeMethodId(e.target.value))
        }
      >
        {methods.map((method) => (
          <option key={method.id} value={method.id}>
            {method.displayName}
          </option>
        ))}
      </select>

      <div className="mt-2 p-2.5 border border-[var(--border-muted)] bg-[var(--bg-inset)] text-xs flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="font-semibold text-[var(--fg-default)]">
            {activeDescriptor.displayName}
          </span>
          <span
            className={`badge ${
              activeDescriptor.isDefault ? 'badge-ready' : 'badge-uploading'
            }`}
          >
            {activeDescriptor.isDefault ? 'Default' : 'Tambahan Terisolasi'}
          </span>
        </div>
        <p className="text-[var(--fg-muted)] leading-snug">
          {activeDescriptor.description}
        </p>

        {!activeDescriptor.isDefault && (
          <>
            <p className="text-[11px] font-mono text-[var(--fg-muted)] leading-snug">
              {activeDescriptor.runtimeNote}
            </p>
            {lfsReport && lfsReport.totalFiles > 0 && (
              <div className="pt-1 border-t border-dashed border-[var(--border-muted)] text-[11px] font-mono">
                <div>
                  Batch siap: {lfsReport.eligibleRegularGitFiles}/{lfsReport.totalFiles} file ·{' '}
                  {formatBytes(lfsReport.totalBatchBytes)} (target &ge;100 MB batch didukung via multi-file blob)
                </div>
                {lfsReport.requiresLfsCount > 0 && (
                  <div className="text-[var(--warning-fg)] mt-1">
                    Peringatan Git LFS: {lfsReport.requiresLfsCount} file &ge; 100 MiB melewati batas regular Git dan tidak bisa dikirim via Git Blobs API:
                    {' '}
                    {lfsReport.lfsCandidates
                      .slice(0, 3)
                      .map((c) => `${c.path} (${formatBytes(c.size)})`)
                      .join(', ')}
                    {lfsReport.lfsCandidates.length > 3 ? ', ...' : ''}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
