import { useCallback, useEffect, useState } from 'react';
import { Mic2 } from 'lucide-react';

const SEEN_KEY = 'sbs_intro_seen';

// The intro plays on the first Home open in a browser session. Continue
// remembers it for the session, so going back to Home does not replay it.
function introSeen(): boolean {
  try {
    return window.sessionStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markIntroSeen(): void {
  try {
    window.sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Storage can be blocked in private mode. The intro still shows.
  }
}

/**
 * Opening picture on the Home page. It shows on the first Home open in a session.
 * A Continue button closes it.
 */
export default function IntroOverlay() {
  const [open, setOpen] = useState(() => !introSeen());

  const close = useCallback(() => {
    markIntroSeen();
    setOpen(false);
  }, []);

  // Keep the page behind the overlay from scrolling while it is open.
  useEffect(() => {
    if (!open) return;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="intro-overlay" role="dialog" aria-modal="true" aria-label="Song Face-Off intro">
      <div className="intro-art">
        <img className="intro-poster" src="/intro-poster-v6.jpg" alt="" aria-hidden="true" />
        <span className="intro-brand" aria-hidden="true">
          <Mic2 size={16} strokeWidth={2.6} />
          Song Face-Off
        </span>
      </div>
      <button type="button" className="intro-continue" onClick={close}>
        Continue
      </button>
    </div>
  );
}
