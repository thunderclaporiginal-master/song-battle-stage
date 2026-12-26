import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Scissors } from 'lucide-react';
import { formatDuration } from '../api';

export const HOOK_PREVIEW_SECONDS = 6;

interface Props {
  src: string;
  title: string;
  duration?: number;
  value: number;
  picked: boolean;
  onChange: (seconds: number, picked: boolean) => void;
}

// Upload studio player for picking the song hook. The selected spot is used in battle clips.
export default function HookPicker({ src, title, duration: knownDuration = 0, value, picked, onChange }: Props) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const previewingRef = useRef(false);
  const stopAtRef = useRef<number | null>(null);
  const hookRef = useRef(value);
  const [playing, setPlaying] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(knownDuration || 0);
  const [note, setNote] = useState('');
  const [failed, setFailed] = useState(false);

  hookRef.current = value;

  useEffect(() => {
    const audio = audioRef.current;
    setPlaying(false);
    setPreviewing(false);
    previewingRef.current = false;
    stopAtRef.current = null;
    setCurrent(0);
    setFailed(false);
    setNote('');
    setDuration(knownDuration || 0);
    if (audio) {
      audio.pause();
      audio.load();
    }
  }, [src, knownDuration]);

  const maxStart = Math.max(0, duration - HOOK_PREVIEW_SECONDS);

  const stopPreview = (audio: HTMLAudioElement) => {
    previewingRef.current = false;
    stopAtRef.current = null;
    setPreviewing(false);
    audio.pause();
    setPlaying(false);
  };

  const readTime = (audio: HTMLAudioElement) => {
    const t = audio.currentTime;
    setCurrent(t);
    if (stopAtRef.current !== null && t >= stopAtRef.current) {
      stopAtRef.current = null;
      previewingRef.current = false;
      setPreviewing(false);
      audio.pause();
      setPlaying(false);
    }
  };

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || failed) return;
    if (audio.paused) {
      stopAtRef.current = null;
      previewingRef.current = false;
      setPreviewing(false);
      try {
        await audio.play();
      } catch {
        setFailed(true);
      }
    } else {
      audio.pause();
    }
  };

  const playHook = async () => {
    const audio = audioRef.current;
    if (!audio || failed || duration <= 0) return;
    if (previewingRef.current) {
      stopPreview(audio);
      return;
    }
    const start = Math.min(Math.max(0, value), maxStart);
    audio.pause();
    try {
      audio.currentTime = start;
    } catch {
      // The browser will load metadata and then allow seeking.
    }
    setCurrent(start);
    stopAtRef.current = start + HOOK_PREVIEW_SECONDS;
    previewingRef.current = true;
    setPreviewing(true);
    try {
      await audio.play();
    } catch {
      previewingRef.current = false;
      stopAtRef.current = null;
      setPreviewing(false);
      setFailed(true);
    }
  };

  const setHookHere = () => {
    const audio = audioRef.current;
    if (!audio || duration <= 0) return;
    const raw = audio.currentTime || 0;
    const clamped = Math.round(Math.min(Math.max(0, raw), maxStart) * 10) / 10;
    if (audio) {
      audio.pause();
      previewingRef.current = false;
      stopAtRef.current = null;
      setPreviewing(false);
      setPlaying(false);
      try {
        audio.currentTime = clamped;
      } catch {
        // Keep the chosen value even when seeking is not ready.
      }
    }
    setCurrent(clamped);
    onChange(clamped, true);
    setNote(
      raw > maxStart + 0.05
        ? `Moved the hook start back to ${formatDuration(clamped)} so the ${HOOK_PREVIEW_SECONDS}-second clip fits.`
        : `Hook start set at ${formatDuration(clamped)}. The battle clip plays ${HOOK_PREVIEW_SECONDS} seconds from here.`,
    );
  };

  const useStart = () => {
    onChange(0, false);
    setNote('Hook start reset. The battle clip uses the start of the song.');
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      previewingRef.current = false;
      stopAtRef.current = null;
      setPreviewing(false);
      setPlaying(false);
      try {
        audio.currentTime = 0;
      } catch {
        // Ignore a seek before metadata is ready.
      }
      setCurrent(0);
    }
  };

  const seek = (seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const next = Math.min(Math.max(0, seconds), duration || seconds);
    if (previewingRef.current) {
      previewingRef.current = false;
      stopAtRef.current = null;
      setPreviewing(false);
    }
    try {
      audio.currentTime = next;
    } catch {
      // Ignore a seek before metadata is ready.
    }
    setCurrent(next);
  };

  const progress = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;

  return (
    <div className="hook-picker">
      <div className="hook-picker-head">
        <strong>
          <Scissors size={14} /> Clip hook <span className="hook-badge">Optional</span>
        </strong>
        <span className="hook-time">
          {failed ? 'Audio unavailable' : `${formatDuration(current)} / ${formatDuration(duration)}`}
        </span>
      </div>
      <p>
        Pick the part of your song that plays in the battle video. Fans post that video on TikTok, Reels, and Shorts, so
        the hook plays there. If you do not pick one, the clip uses the start of your song.
      </p>
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          previewingRef.current = false;
          stopAtRef.current = null;
          setPreviewing(false);
          setCurrent(0);
        }}
        onTimeUpdate={(e) => readTime(e.currentTarget)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onError={() => {
          setFailed(true);
          setPlaying(false);
        }}
      />
      <div className="hook-player-row">
        <button type="button" className="hook-play-btn" onClick={togglePlay} disabled={failed} aria-label={playing ? `Pause ${title}` : `Play ${title}`}>
          {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />}
        </button>
        <input
          type="range"
          className="hook-range"
          min={0}
          max={duration || 1}
          step={0.1}
          value={Math.min(current, duration || 1)}
          onChange={(e) => seek(Number(e.target.value))}
          style={{ ['--progress' as any]: `${progress}%` }}
          aria-label={`Scrub ${title} to find the hook`}
          disabled={!duration || failed}
        />
      </div>
      <div className="hook-actions">
        <button type="button" className="btn btn-outline btn-sm" onClick={setHookHere} disabled={!duration || failed}>
          <Scissors size={14} /> Use this spot as hook
        </button>
        <button type="button" className="btn btn-outline btn-sm" onClick={playHook} disabled={!duration || failed}>
          {previewing ? <Pause size={14} /> : <Play size={14} />} {previewing ? 'Stop hook' : `Play ${HOOK_PREVIEW_SECONDS}s hook`}
        </button>
        {(picked || value > 0) && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={useStart}>
            Use start of song
          </button>
        )}
      </div>
      <p className="hook-status" role="status">
        {note || (picked ? `Hook starts at ${formatDuration(value)}.` : 'Using the start of the song.')}
      </p>
    </div>
  );
}
