interface WaveBlobBackdropProps {
  variant?: 'hero' | 'login' | 'corner';
  className?: string;
}

export function WaveBlobBackdrop({
  variant = 'hero',
  className = '',
}: WaveBlobBackdropProps) {
  return (
    <div
      className={`ghx-wave-layer ghx-wave-${variant} ${className}`}
      aria-hidden="true"
    >
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 600 240"
        preserveAspectRatio="none"
        style={{ opacity: 0.24 }}
      >
        <path
          d="M490 24L546 56V120L490 152L434 120V56Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        />
        <path
          d="M434 56L490 88L546 56M490 88V152"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        />
        <rect x="24" y="20" width="8" height="8" fill="currentColor" />
        <rect x="564" y="204" width="8" height="8" fill="currentColor" />
      </svg>
    </div>
  );
}
