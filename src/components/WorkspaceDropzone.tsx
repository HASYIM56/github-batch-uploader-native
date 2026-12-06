import { useRef, useState } from 'react';

interface WorkspaceDropzoneProps {
  isNativeAndroid: boolean;
  onPickFolderModern: () => void;
  onFallbackFolderSelected: (files: File[]) => void;
  onPickFilesNativeOrWeb: () => void;
  onFilesSelected: (files: File[]) => void;
  onDropItems: (items: DataTransferItem[]) => void;
}

export function WorkspaceDropzone({
  isNativeAndroid,
  onPickFolderModern,
  onFallbackFolderSelected,
  onPickFilesNativeOrWeb,
  onFilesSelected,
  onDropItems,
}: WorkspaceDropzoneProps) {
  const [isDragOver, setIsDragOver] = useState(false);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div
      id="dropzone"
      className={`dropzone-showcase ${isDragOver ? 'drag-over' : ''}`}
      onDragEnter={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(false);
        const items = Array.from(e.dataTransfer?.items || []);
        if (items.length > 0) {
          onDropItems(items);
        }
      }}
    >
      <p className="vert">Batch Dropzone</p>

      <div className="art" aria-hidden="true">
        <svg viewBox="0 0 220 140">
          <rect
            x="6"
            y="6"
            width="208"
            height="128"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
          />
          <rect x="22" y="16" width="176" height="52" fill="currentColor" />
          <text className="ct" x="110" y="49" textAnchor="middle">
            BATCH
          </text>
          <rect
            x="62"
            y="76"
            width="96"
            height="34"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
          />
          <g className="reel">
            <circle
              cx="86"
              cy="93"
              r="11"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
            />
            <path
              d="M75 93h22M80.5 83.5l11 19M91.5 83.5l-11 19"
              stroke="currentColor"
              strokeWidth="2"
            />
          </g>
          <g className="reel">
            <circle
              cx="134"
              cy="93"
              r="11"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
            />
            <path
              d="M123 93h22M128.5 83.5l11 19M139.5 83.5l-11 19"
              stroke="currentColor"
              strokeWidth="2"
            />
          </g>
          <path
            d="M28 134l16-18h132l16 18"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
          />
          <circle cx="24" cy="24" r="3" fill="currentColor" />
          <circle cx="196" cy="24" r="3" fill="currentColor" />
        </svg>
      </div>

      <div className="dropzone-body">
        <h2>Tarik &amp; Lepas Folder atau File ke Sini</h2>
        <hr className="bar2" />
        <p>
          Mendukung pemilihan <strong>banyak folder sekaligus</strong> beserta
          seluruh subfolder bercabang tanpa batas kedalaman. Struktur direktori
          asli dipertahankan 100% (batas keras GitHub 100 MB/file, streaming
          otomatis &gt; 50 MB).
        </p>

        <div className="dropzone-buttons">
          <button
            type="button"
            className="btn solid"
            onClick={onPickFolderModern}
          >
            <span>
              {isNativeAndroid
                ? '+ Pilih Folder (Android SAF)'
                : '+ Pilih Folder (File System API)'}
            </span>
            <span aria-hidden="true">↗</span>
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (folderInputRef.current) {
                folderInputRef.current.value = '';
                folderInputRef.current.click();
              }
            }}
          >
            + Pilih Folder (Kompatibilitas)
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (isNativeAndroid) {
                onPickFilesNativeOrWeb();
              } else if (filesInputRef.current) {
                filesInputRef.current.value = '';
                filesInputRef.current.click();
              }
            }}
          >
            + Pilih File Satuan
          </button>
        </div>
      </div>

      <input
        ref={folderInputRef}
        type="file"
        aria-label="Pilih Folder Kompatibilitas"
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          const list = Array.from(e.target.files || []);
          if (list.length > 0) onFallbackFolderSelected(list);
        }}
      />
      <input
        ref={filesInputRef}
        type="file"
        aria-label="Pilih File Satuan"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          const list = Array.from(e.target.files || []);
          if (list.length > 0) onFilesSelected(list);
        }}
      />
    </div>
  );
}
