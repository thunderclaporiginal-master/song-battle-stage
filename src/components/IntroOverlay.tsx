import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import bundledPoster from '../assets/intro-poster.jpg';
import { useAuth } from '../auth';

const SEEN_KEY = 'sbs_intro_seen';

// The opening poster shows once per browser, on the first visit only. Closing it
// with X or Continue remembers it in local storage, so return visits skip it.
function introSeen(): boolean {
  try {
    return window.localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markIntroSeen(): void {
  try {
    window.localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Storage can be blocked in private mode. The poster still closes for this visit.
  }
}

/**
 * Big opening poster on the Home page. It shows on the first visit only, and
 * never shows to logged-in users. The owner can upload a new picture on the
 * owner page (/admin-poster); the built-in poster shows when none is uploaded.
 */
export default function IntroOverlay() {
  const { token, loading } = useAuth();
  const [open, setOpen] = useState(() => !token && !introSeen());
  const [poster, setPoster] = useState('/api/intro-poster');

  // A returning visitor with a saved login must never see the poster, even
  // before the login check finishes.
  useEffect(() => {
    if (token) setOpen(false);
  }, [token]);

  // Lock page scroll while the poster is open, and let Escape close it.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        markIntroSeen();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const close = useCallback(() => {
    markIntroSeen();
    setOpen(false);
  }, []);

  if (!open || token || loading) return null;

  return (
    <div className="intro-overlay" role="dialog" aria-modal="true" aria-label="Song Face-Off opening poster">
      <button type="button" className="intro-close" onClick={close} aria-label="Close intro">
        <X size={22} />
      </button>
      <div className="intro-art">
        <img
          className="intro-poster"
          src={poster}
          onError={() => {
            if (poster !== bundledPoster) setPoster(bundledPoster);
          }}
          alt="Song Face-Off. Two songs. One winner. Artist A vs Artist B. Drop your track, listen, vote."
        />
      </div>
      <button type="button" className="intro-continue" onClick={close}>
        Continue
      </button>
    </div>
  );
}
