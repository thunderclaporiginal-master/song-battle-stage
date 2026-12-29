import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import bundledPoster from '../assets/intro-poster.webp';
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
  const overlayRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);

  // A returning visitor with a saved login must never see the poster, even
  // before the login check finishes.
  useEffect(() => {
    if (token) setOpen(false);
  }, [token]);

  const close = useCallback(() => {
    markIntroSeen();
    setOpen(false);
  }, []);

  // Lock page scroll while the poster is open. Focus starts on Continue and stays
  // inside the poster. Enter and Escape close it, so a keyboard user is never stuck.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    const prevFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    continueRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
        return;
      }
      if (e.key === 'Enter') {
        const el = document.activeElement;
        // Buttons handle their own Enter press. Anywhere else, Enter closes the poster.
        if (!(el instanceof HTMLButtonElement)) {
          e.preventDefault();
          close();
        }
        return;
      }
      if (e.key === 'Tab') {
        const focusable = [closeRef.current, continueRef.current].filter(Boolean) as HTMLButtonElement[];
        if (!focusable.length) return;
        const idx = focusable.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.shiftKey ? (idx <= 0 ? focusable.length - 1 : idx - 1) : idx === -1 || idx === focusable.length - 1 ? 0 : idx + 1;
        e.preventDefault();
        focusable[next].focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
      prevFocus?.focus?.();
    };
  }, [open, close]);

  if (!open || token || loading) return null;

  return (
    <div ref={overlayRef} className="intro-overlay" role="dialog" aria-modal="true" aria-label="Song Face-Off opening poster">
      <button ref={closeRef} type="button" className="intro-close" onClick={close} aria-label="Close intro">
        <X size={22} />
      </button>
      <div className="intro-art">
        <img
          className="intro-poster"
          src={poster}
          width={1080}
          height={1920}
          decoding="async"
          onError={() => {
            if (poster !== bundledPoster) setPoster(bundledPoster);
          }}
          alt="Song Face-Off. Two songs. One winner. Artist A vs Artist B. Drop your track, listen, vote."
        />
      </div>
      <button ref={continueRef} type="button" className="intro-continue" onClick={close}>
        Continue
      </button>
    </div>
  );
}
