import { useEffect, useLayoutEffect, useState } from 'react';

interface SplashScreenProps {
  isAppReady: boolean;
  onDone: () => void;
}

export function SplashScreen({ isAppReady, onDone }: SplashScreenProps) {
  const [isLeaving, setIsLeaving] = useState(false);

  // Synchronously remove the 0ms inline HTML boot splash the exact frame React paints
  // this identical component so there is never a double overlay or blank frame gap.
  useLayoutEffect(() => {
    const bootEl = document.getElementById('gbu-boot-splash');
    if (bootEl && bootEl.parentNode) {
      bootEl.parentNode.removeChild(bootEl);
    }
  }, []);

  useEffect(() => {
    if (!isAppReady) return;
    setIsLeaving(true);
    const unmountTimer = window.setTimeout(() => {
      onDone();
    }, 340);
    return () => window.clearTimeout(unmountTimer);
  }, [isAppReady, onDone]);

  return (
    <div
      className={`gbu-splash-overlay${isLeaving ? ' is-leaving' : ''}`}
      role="status"
      aria-live="polite"
      aria-label="Memuat Github Batch Uploader"
    >
      <div className="gbu-splash-card gbu-splash-card--instant">
        <div className="gbu-splash-emblem">
          <img
            src="/assets/brand/H56.jpg"
            alt="H56 Brand Logo"
            className="gbu-splash-logo"
            width={108}
            height={108}
            decoding="sync"
          />
        </div>
        <h1 className="gbu-splash-title">Github Batch Uploader</h1>
        <p className="gbu-splash-subtitle">build by @hasyim56_modder</p>
        <div className="gbu-splash-progress-track" aria-hidden="true">
          <div className="gbu-splash-progress-bar" />
        </div>
      </div>
    </div>
  );
}
