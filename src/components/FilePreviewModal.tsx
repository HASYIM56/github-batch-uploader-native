export interface PreviewModalState {
  open: boolean;
  title: string;
  mode: 'loading' | 'image' | 'text' | 'message';
  content: string;
}

interface FilePreviewModalProps {
  preview: PreviewModalState;
  onClose: () => void;
}

export function FilePreviewModal({ preview, onClose }: FilePreviewModalProps) {
  if (!preview.open) return null;

  return (
    <div
      id="previewModal"
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="previewModalTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-box">
        <div className="modal-header">
          <span id="previewModalTitle" className="modal-title">
            {preview.title}
          </span>
          <button
            type="button"
            className="btn-ui btn-sm"
            onClick={onClose}
          >
            Tutup
          </button>
        </div>
        <div className="modal-body">
          {preview.mode === 'image' ? (
            <img src={preview.content} alt={preview.title} className="modal-img" />
          ) : preview.mode === 'text' ? (
            <pre className="modal-code">{preview.content}</pre>
          ) : (
            <div className="empty-state">{preview.content}</div>
          )}
        </div>
      </div>
    </div>
  );
}
