import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { formatDuration } from '../api';

interface Props {
  src: string;
  title: string;
  fallbackDuration?: number;
  onTick?: (seconds: number) => void;
  onPlay?: () => void;
  variant?: 'gold' | 'red' | 'plain';
  disabled?: boolean;
}

// Counts real played seconds from the audio element itself. This works even when the
// play event and React state get out of sync on a phone. Seeking never counts as listening.
export default function AudioPlayer({ src, title, fallbackDuration = 0, onTick, onPlay, variant = 'plain', disabled = false }: Props) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const onTickRef = useRef(onTick);
  const onPlayRef = useRef(onPlay);
  const countedRef = useRef(false);
  const lastPosRef = useRef(0);
  const pendingRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(fallbackDuration || 0);
  const [failed, setFailed] = useState(false);

  onTickRef.current = onTick;
  onPlayRef.current = onPlay;

  useEffect(() => {
    const audio = audioRef.current;
    setPlaying(false);
    setCurrent(0);
    setFailed(false);
    setDuration(fallbackDuration || 0);
    countedRef.current = false;
    lastPosRef.current = 0;
    pendingRef.current = 0;
    if (audio) {
      audio.pause();
      audio.load();
    }
  }, [src, fallbackDuration]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const sample = () => {
      // Check the audio element directly. Do not depend on React state or onTick callbacks alone.
      if (audio.paused || audio.ended) return;
      const pos = audio.currentTime;
      const delta = pos - lastPosRef.current;
      lastPosRef.current = pos;
      if (delta > 0 && delta <= 1.5) {
        pendingRef.current += delta;
        if (pendingRef.current >= 0.9) {
          const whole = Math.floor(pendingRef.current);
          pendingRef.current -= whole;
          onTickRef.current?.(whole);
        }
      }
    };
    const timer = window.setInterval(sample, 250);
    audio.addEventListener('timeupdate', sample);
    return () => {
      window.clearInterval(timer);
      audio.removeEventListener('timeupdate', sample);
    };
  }, [src]);

  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio || disabled) return;
    if (audio.paused) {
      try {
        await audio.play();
      } catch {
        setFailed(true);
      }
    } else {
      audio.pause();
    }
  };

  const handleSeek = (value: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = value;
    lastPosRef.current = value;
    pendingRef.current = 0;
    setCurrent(value);
  };

  const progress = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;

  return (
    <div className={`audio-player audio-${variant} ${playing ? 'is-playing' : ''}`}>
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => {
          setPlaying(true);
          setFailed(false);
          lastPosRef.current = audioRef.current?.currentTime || 0;
          if (!countedRef.current) {
            countedRef.current = true;
            onPlayRef.current?.();
          }
        }}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
          lastPosRef.current = 0;
          pendingRef.current = 0;
        }}
        onSeeking={(e) => {
          lastPosRef.current = e.currentTarget.currentTime;
          pendingRef.current = 0;
        }}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onError={() => {
          setFailed(true);
          setPlaying(false);
        }}
      />
      <button
        type="button"
        className="play-btn"
        onClick={toggle}
        disabled={disabled}
        aria-label={playing ? `Pause ${title}` : `Play ${title}`}
      >
        {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" style={{ marginLeft: 2 }} />}
      </button>
      <div className="audio-main">
        <div className="audio-topline">
          <span className="audio-title">{playing ? 'Now playing' : 'Tap to play'}</span>
          <span className="audio-time">
            {failed ? 'Audio unavailable' : `${formatDuration(current)} / ${formatDuration(duration)}`}
          </span>
        </div>
        <input
          type="range"
          className="audio-range"
          min={0}
          max={duration || 1}
          step={0.1}
          value={Math.min(current, duration || 1)}
          onChange={(e) => handleSeek(Number(e.target.value))}
          style={{ ['--progress' as any]: `${progress}%` }}
          aria-label={`Seek ${title}`}
          disabled={!duration || disabled}
        />
      </div>
    </div>
  );
}
