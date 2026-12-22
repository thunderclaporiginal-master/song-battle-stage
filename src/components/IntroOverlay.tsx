import { useCallback, useEffect, useRef, useState } from 'react';

const SEEN_KEY = 'sbs_intro_seen';

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

// The intro plays on the first Home open in a browser session. Skip, end, or Continue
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
    // Storage can be blocked in private mode. The video still plays.
  }
}

function pickVideoSrc() {
  // File names carry a version so phones fetch the newest cut, not a cached copy.
  return window.matchMedia('(min-width: 900px)').matches ? '/intro-wide-v5.mp4' : '/intro-v5.mp4';
}

/**
 * Opening video on the Home page. It plays on the first Home open in a session.
 * It starts muted, has a Sound on button and a Skip button, and falls back to the poster
 * when the phone blocks autoplay, the video fails, or reduce-motion is on.
 */
export default function IntroOverlay() {
  const [open, setOpen] = useState(() => !introSeen());
  const [posterOnly, setPosterOnly] = useState(() => prefersReducedMotion());
  const [soundOn, setSoundOn] = useState(false);
  const [ready, setReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const close = useCallback(() => {
    markIntroSeen();
    setOpen(false);
  }, []);

  // Start playback once the overlay is mounted.
  useEffect(() => {
    if (!open) return;
    const video = videoRef.current;
    if (!video || posterOnly) return;
    video.muted = true;
    video.src = pickVideoSrc();
    video.load();
    const p = video.play();
    if (p && p.catch) p.catch(() => setPosterOnly(true));
  }, [open, posterOnly]);

  // The muted prop is not set in JSX: React would reset it on every button label change.
  // Apply the sound state here and resume playback when sound turns on.
  useEffect(() => {
    if (!open || posterOnly) return;
    const video = videoRef.current;
    if (!video) return;
    video.muted = !soundOn;
    if (soundOn) {
      const p = video.play();
      if (p && p.catch) p.catch(() => setSoundOn(false));
    }
  }, [open, posterOnly, soundOn]);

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

  const toggleSound = () => {
    const video = videoRef.current;
    if (!video || posterOnly) return;
    const next = !soundOn;
    video.muted = !next;
    if (next) {
      const p = video.play();
      if (p && p.catch) p.catch(() => {
        video.muted = true;
        setSoundOn(false);
      });
    }
    setSoundOn(next);
  };

  return (
    <div className={posterOnly ? 'intro-overlay is-poster' : 'intro-overlay'} role="dialog" aria-modal="true" aria-label="Song Battle Stage intro">
      <img className="intro-poster" src="/intro-poster-v5.jpg" alt="" aria-hidden="true" />
      {!posterOnly && (
        <video
          ref={videoRef}
          className={ready ? 'intro-video is-ready' : 'intro-video'}
          poster="/intro-poster-v5.jpg"
          playsInline
          preload="auto"
          onCanPlay={() => setReady(true)}
          onEnded={close}
          onError={() => setPosterOnly(true)}
        />
      )}
      {!posterOnly ? (
        <div className="intro-topbar">
          <button type="button" className={`intro-pill ${soundOn ? 'on' : ''}`} aria-pressed={soundOn} onClick={toggleSound}>
            {soundOn ? 'Sound: On' : 'Sound: Off'}
          </button>
          <button type="button" className="intro-pill" onClick={close}>
            Skip
          </button>
        </div>
      ) : (
        <button type="button" className="intro-continue" onClick={close}>
          Continue
        </button>
      )}
    </div>
  );
}
