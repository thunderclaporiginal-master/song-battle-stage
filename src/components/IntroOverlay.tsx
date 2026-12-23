import { useCallback, useEffect, useState } from 'react';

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
 * Opening picture on the Home page. It shows only when the owner has uploaded
 * a poster on the owner page (/admin-poster). With no uploaded poster, Home
 * opens straight to the page with no intro picture.
 */
export default function IntroOverlay() {
  const [open, setOpen] = useState(false);

  // Ask the server if an uploaded poster exists before showing the intro.
  useEffect(() => {
    if (introSeen()) return;
    let alive = true;
    fetch('/api/intro-poster', { method: 'HEAD', cache: 'no-store' })
      .then((res) => {
        if (alive && res.ok) setOpen(true);
      })
      .catch(() => {
        // No answer: skip the intro.
      });
    return () => {
      alive = false;
    };
  }, []);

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
        <img
          className="intro-poster"
          src="/api/intro-poster"
          onError={close}
          alt="Song Face-Off. Two songs. One winner. Artist A vs Artist B. Drop your track, listen, vote."
        />
      </div>
      <button type="button" className="intro-continue" onClick={close}>
        Continue
      </button>
    </div>
  );
}
