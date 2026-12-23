import { useCallback, useState } from 'react';
import { X } from 'lucide-react';
import bundledPoster from '../assets/intro-poster.jpg';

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
 * The owner can upload a new picture on the owner page (/admin-poster); the
 * built-in poster (the owner's Song Face-Off poster) shows when none is uploaded.
 */
export default function IntroOverlay() {
  const [open, setOpen] = useState(() => !introSeen());
  const [poster, setPoster] = useState('/api/intro-poster');

  const close = useCallback(() => {
    markIntroSeen();
    setOpen(false);
  }, []);

  if (!open) return null;

  // A small banner, not a full-screen wall. The page stays usable and the hero headline stays visible.
  return (
    <aside className="intro-overlay" aria-label="Song Face-Off intro">
      <button type="button" className="intro-close" onClick={close} aria-label="Close intro">
        <X size={18} />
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
    </aside>
  );
}
