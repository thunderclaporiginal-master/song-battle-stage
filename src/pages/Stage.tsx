// /stage - automated host screen for live broadcasts (TikTok LIVE, X, YouTube, etc.).
// Log in as admin or a creator host, open this page, press "Clean screen", then share
// the browser window. It rotates live battles by itself: live score, timer, winner
// reveal, then the next battle. It plays nothing by itself unless the host turns sound on.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, cleanErrorMessage, getToken } from '../api';
import { socket, syncSocket } from '../socket';
import { useAuth } from '../auth';
import type { ChatMessage } from '../types';
import '../styles/stage.css';

interface StageCreator {
  id: number;
  name: string;
  handle: string;
  accentColor: string;
}

interface StageSong {
  id: number;
  title: string;
  genre: string;
  category: string | null;
  coverUrl: string | null;
  audioUrl: string;
  durationSec: number;
  creator: StageCreator | null;
}

interface StageBattle {
  id: number;
  mode: string;
  modeLabel: string;
  title: string;
  battleGenre: string | null;
  matchReason: string | null;
  status: 'live' | 'finished' | 'cancelled';
  startsAt: string;
  endsAt: string;
  finishedAt: string | null;
  isFeatured: boolean;
  songA: StageSong | null;
  songB: StageSong | null;
  score: { a: number; b: number; total: number };
  totalVotes: number;
  winnerSongId: number | null;
  winner: StageSong | null;
  tieBreak: string | null;
  requiresFanPass: boolean;
  tournament: { id: number; name: string } | null;
  room: { id: number; slug: string; name: string; accentColor: string; logoText: string } | null;
}

interface StageLive {
  serverNow: string;
  host: { id: number; name: string; role: string };
  scope: 'all' | 'own';
  battles: StageBattle[];
}

type SoundSide = 'off' | 'a' | 'b';

function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function voteWord(n: number): string {
  return n === 1 ? 'vote' : 'votes';
}

export default function Stage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [live, setLive] = useState<StageBattle[]>([]);
  const [scope, setScope] = useState<'all' | 'own'>('all');
  const [hostName, setHostName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loggedIn, setLoggedIn] = useState(() => !!getToken());
  const [manualId, setManualId] = useState<number | 'auto'>('auto');
  const [activeId, setActiveId] = useState<number | null>(null);
  const [detail, setDetail] = useState<StageBattle | null>(null);
  const [reveal, setReveal] = useState<StageBattle | null>(null);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [clean, setClean] = useState(false);
  const [showPct, setShowPct] = useState(true);
  const [showChat, setShowChat] = useState(true);
  const [soundSide, setSoundSide] = useState<SoundSide>('off');
  const [now, setNow] = useState(() => Date.now());
  const [controlsHint, setControlsHint] = useState(false);

  const offsetRef = useRef(0);
  const activeIdRef = useRef<number | null>(null);
  const revealRef = useRef<StageBattle | null>(null);
  const liveRef = useRef<StageBattle[]>([]);
  const manualRef = useRef<number | 'auto'>('auto');
  const finishedRef = useRef<Set<number>>(new Set());
  const revealTimerRef = useRef<number | null>(null);
  const hintTimerRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => { activeIdRef.current = activeId; }, [activeId]);
  useEffect(() => { revealRef.current = reveal; }, [reveal]);
  useEffect(() => { liveRef.current = live; }, [live]);
  useEffect(() => { manualRef.current = manualId; }, [manualId]);

  const loadLive = useCallback(async () => {
    try {
      const res = await api<StageLive>('/api/stage/live');
      offsetRef.current = Date.parse(res.serverNow) - Date.now();
      setLive(res.battles);
      setScope(res.scope);
      setHostName(res.host.name);
      setError(null);
      setLoggedIn(true);
    } catch (err: any) {
      if (err?.status === 401) setLoggedIn(false);
      setError(cleanErrorMessage(err, 'The stage screen is not ready.'));
    }
  }, []);

  const endBattle = useCallback((battle: StageBattle) => {
    if (finishedRef.current.has(battle.id)) return;
    finishedRef.current.add(battle.id);
    setReveal(battle);
    setDetail(null);
    setActiveId(null);
    setSoundSide('off');
    if (manualRef.current === battle.id) setManualId('auto');
    if (revealTimerRef.current) window.clearTimeout(revealTimerRef.current);
    revealTimerRef.current = window.setTimeout(() => {
      setReveal(null);
      void loadLive();
    }, 9000);
  }, [loadLive]);

  const fetchDetail = useCallback(async (id: number) => {
    try {
      const res = await api<{ battle: StageBattle; serverNow: string }>(`/api/stage/battle/${id}`);
      offsetRef.current = Date.parse(res.serverNow) - Date.now();
      if (res.battle.status !== 'live') {
        if (activeIdRef.current === id) endBattle(res.battle);
        return;
      }
      if (activeIdRef.current !== id) return;
      setDetail((prev) => (prev && prev.id === id ? res.battle : prev));
    } catch (err: any) {
      if (err?.status === 404 && activeIdRef.current === id) {
        // The battle was cancelled or removed from this host's stage.
        finishedRef.current.add(id);
        setActiveId(null);
        setDetail(null);
        void loadLive();
      }
    }
  }, [endBattle, loadLive]);

  const activate = useCallback((b: StageBattle) => {
    finishedRef.current.delete(b.id);
    setReveal(null);
    setDetail(b);
    setActiveId(b.id);
    activeIdRef.current = b.id;
    setChat([]);
    void fetchDetail(b.id);
  }, [fetchDetail]);

  // First load, then refresh the live list every 5 seconds.
  useEffect(() => {
    void loadLive();
    const t = window.setInterval(() => { void loadLive(); }, 5000);
    const onVisible = () => { if (document.visibilityState === 'visible') void loadLive(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadLive]);

  // Pick what is on screen whenever the live list or the host choice changes.
  useEffect(() => {
    if (reveal) return;
    const pool = live.filter((b) => !finishedRef.current.has(b.id));
    if (!pool.length) {
      if (activeIdRef.current !== null) {
        setActiveId(null);
        activeIdRef.current = null;
        setDetail(null);
      }
      return;
    }
    if (manualId !== 'auto') {
      const picked = pool.find((b) => b.id === manualId);
      if (picked && picked.id !== activeIdRef.current) activate(picked);
      return;
    }
    if (activeIdRef.current !== null && pool.some((b) => b.id === activeIdRef.current)) return;
    activate(pool[0]);
  }, [live, reveal, manualId, activate]);

  // Auto-rotate between live battles like a TV channel (every 30 seconds).
  useEffect(() => {
    const t = window.setInterval(() => {
      if (revealRef.current || manualRef.current !== 'auto') return;
      const pool = liveRef.current.filter((b) => !finishedRef.current.has(b.id));
      if (pool.length < 2) return;
      const idx = pool.findIndex((b) => b.id === activeIdRef.current);
      const next = pool[(idx + 1) % pool.length];
      if (next && next.id !== activeIdRef.current) activate(next);
    }, 30000);
    return () => window.clearInterval(t);
  }, [activate]);

  // Keep the score and status fresh, even if a socket event is missed.
  useEffect(() => {
    if (activeId === null || reveal) return;
    const t = window.setInterval(() => { void fetchDetail(activeId); }, 2500);
    return () => window.clearInterval(t);
  }, [activeId, reveal, fetchDetail]);

  // Socket: join the battle room for score/status events and the battle chat.
  useEffect(() => {
    if (activeId === null) return;
    const id = activeId;
    syncSocket(getToken());
    const join = () => {
      socket.emit('battle:join', { battleId: id });
      socket.emit('chat:join', { roomType: 'battle', roomId: id });
    };
    if (socket.connected) join();
    socket.on('connect', join);

    api<{ messages: ChatMessage[] }>(`/api/chat/battle/${id}/messages`)
      .then((res) => {
        if (activeIdRef.current === id) setChat(res.messages.slice(-5));
      })
      .catch(() => { /* chat is optional on the stage screen */ });

    const onUpdate = (payload: { battleId?: number }) => {
      if (payload?.battleId === activeIdRef.current) void fetchDetail(id);
    };
    const onScore = (payload: { battleId?: number }) => {
      if (payload?.battleId === activeIdRef.current) void fetchDetail(id);
    };
    const onMessage = (msg: ChatMessage) => {
      if (msg.roomType !== 'battle' || msg.roomId !== id) return;
      if (activeIdRef.current !== id) return;
      setChat((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg].slice(-5)));
    };

    socket.on('battle:update', onUpdate);
    socket.on('battle:score', onScore);
    socket.on('chat:message', onMessage);
    return () => {
      socket.emit('battle:leave', { battleId: id });
      socket.emit('chat:leave', { roomType: 'battle', roomId: id });
      socket.off('connect', join);
      socket.off('battle:update', onUpdate);
      socket.off('battle:score', onScore);
      socket.off('chat:message', onMessage);
    };
  }, [activeId, fetchDetail]);

  // Timer tick.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(t);
  }, []);

  // Optional audio for the broadcast: play Song A or Song B. Off by default.
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const song = detail ? (soundSide === 'a' ? detail.songA : soundSide === 'b' ? detail.songB : null) : null;
    if (!song) {
      el.pause();
      return;
    }
    if (el.getAttribute('src') !== song.audioUrl) {
      el.setAttribute('src', song.audioUrl);
      el.load();
    }
    el.play().catch(() => { /* browser blocked autoplay until the host clicks */ });
  }, [detail, soundSide]);

  // Cleanup timers on leave.
  useEffect(() => () => {
    if (revealTimerRef.current) window.clearTimeout(revealTimerRef.current);
    if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
  }, []);

  const exitClean = useCallback(() => {
    setClean(false);
    setControlsHint(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);

  const enterClean = useCallback(() => {
    setClean(true);
    setControlsHint(false);
    document.documentElement.requestFullscreen?.().catch(() => {});
  }, []);

  // Esc exits clean screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') exitClean();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [exitClean]);

  const onCleanMouseMove = useCallback(() => {
    if (!clean) return;
    setControlsHint(true);
    if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => setControlsHint(false), 2400);
  }, [clean]);

  const toggleSound = (side: 'a' | 'b') => {
    setSoundSide((prev) => (prev === side ? 'off' : side));
  };

  const secondsLeft = detail ? Math.max(0, Math.ceil((Date.parse(detail.endsAt) - (now + offsetRef.current)) / 1000)) : 0;
  const total = detail ? detail.score.total : 0;
  const pctA = detail && total > 0 ? Math.round((detail.score.a / total) * 100) : 50;
  const pctB = total > 0 ? 100 - pctA : 50;

  const selectValue = manualId === 'auto' ? 'auto' : String(manualId);
  const screenBattle = reveal || detail;

  const cards = useMemo(() => {
    if (!detail) return [];
    return (['a', 'b'] as const).map((side) => {
      const song = side === 'a' ? detail.songA : detail.songB;
      const votes = side === 'a' ? detail.score.a : detail.score.b;
      return { side, song, votes };
    });
  }, [detail]);

  return (
    <div className={`stage-root${clean ? ' is-clean' : ''}`} onMouseMove={onCleanMouseMove}>
      {!clean && (
        <header className="stage-bar">
          <div className="stage-bar-title">
            <strong>STAGE SCREEN</strong>
            <span>
              {hostName ? `${hostName} · ${scope === 'own' ? 'your battles and rooms' : 'all live battles'}` : 'Host view'}
              {live.length > 0 ? ` · ${live.length} live` : ''}
            </span>
          </div>
          <div className="stage-bar-controls">
            <label className="stage-ctl">
              <span>Battle</span>
              <select
                aria-label="Battle on screen"
                value={selectValue}
                onChange={(e) => {
                  const v = e.target.value;
                  setManualId(v === 'auto' ? 'auto' : Number(v));
                }}
              >
                <option value="auto">Auto · rotates</option>
                {live.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.songA?.title || 'Artist A'} vs {b.songB?.title || 'Artist B'}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className={`stage-tog${showPct ? ' on' : ''}`} onClick={() => setShowPct((v) => !v)}>
              Vote % {showPct ? 'on' : 'off'}
            </button>
            <button type="button" className={`stage-tog${showChat ? ' on' : ''}`} onClick={() => setShowChat((v) => !v)}>
              Chat {showChat ? 'on' : 'off'}
            </button>
            <button type="button" className={`stage-tog${soundSide === 'a' ? ' on' : ''}`} onClick={() => toggleSound('a')}>
              Play Artist A
            </button>
            <button type="button" className={`stage-tog${soundSide === 'b' ? ' on' : ''}`} onClick={() => toggleSound('b')}>
              Play Artist B
            </button>
            <button type="button" className="stage-tog" onClick={() => setSoundSide('off')} disabled={soundSide === 'off'}>
              Sound off
            </button>
            {!isAdmin && (
              <Link className="btn btn-gold btn-sm" to="/upload" onClick={() => setClean(false)}>
                Upload your song
              </Link>
            )}
            <button type="button" className="stage-clean-btn" onClick={enterClean}>
              Clean screen
            </button>
          </div>
        </header>
      )}

      <main className="stage-main">
        {error ? (
          <section className="stage-idle">
            <div className="stage-brand">SONG FACE-OFF</div>
            <h1 className="stage-idle-title">{loggedIn ? 'Stage screen is not ready' : 'Host login needed'}</h1>
            <p className="stage-idle-sub">{error}</p>
            <div className="stage-idle-actions">
              {!isAdmin && (
                <Link className="btn btn-gold stage-login-link" to="/upload" onClick={() => setClean(false)}>
                  Upload your song
                </Link>
              )}
              {!loggedIn && (
                <Link className="btn btn-outline stage-login-link" to="/login" onClick={() => setClean(false)}>
                  Log in as host
                </Link>
              )}
            </div>
            {loggedIn && (
              <p className="stage-idle-small">Only a creator host or the stage team can open this screen. A creator host sees battles with their own song and room nights they host.</p>
            )}
          </section>
        ) : reveal ? (
          <section className="stage-reveal">
            <div className="stage-reveal-kicker">{reveal.winner ? 'WINNER' : 'NO WINNER'}</div>
            <div className="stage-reveal-trophy" aria-hidden="true">🏆</div>
            <h1 className="stage-reveal-title">{reveal.winner ? reveal.winner.title : 'No valid votes'}</h1>
            <div className="stage-reveal-artist">
              {reveal.winner ? (
                <>
                  {reveal.winner.creator?.name || 'Artist'}
                  {reveal.winner.genre ? ` · ${reveal.winner.genre}` : ''}
                  {reveal.winner.category ? ` · ${reveal.winner.category}` : ''}
                </>
              ) : (
                'No winner. No points, prizes, or places changed.'
              )}
            </div>
            <div className="stage-reveal-score">
              <span className="stage-score-a">
                Artist A · {reveal.score.a} {voteWord(reveal.score.a)}
              </span>
              <span className="stage-score-dash">-</span>
              <span className="stage-score-b">
                Artist B · {reveal.score.b} {voteWord(reveal.score.b)}
              </span>
            </div>
            <p className="stage-reveal-next">Next battle loading…</p>
            <div className="stage-footer">SONG FACE-OFF · one fan, one vote</div>
          </section>
        ) : detail ? (
          <section className={`stage-battle${secondsLeft <= 60 ? ' is-final' : ''}`}>
            <div className="stage-battle-top">
              <div className="stage-pills">
                <span className="stage-pill">{detail.modeLabel}</span>
                {detail.battleGenre && <span className="stage-pill">{detail.battleGenre}</span>}
                {detail.room && <span className="stage-pill stage-pill-room">{detail.room.name}</span>}
                {detail.tournament && <span className="stage-pill">{detail.tournament.name}</span>}
                {detail.isFeatured && <span className="stage-pill stage-pill-gold">PAID PLACEMENT</span>}
              </div>
              <div className={`stage-timer${secondsLeft <= 60 ? ' final' : ''}`}>
                <small>{secondsLeft <= 0 ? 'TIME UP · TALLYING' : secondsLeft <= 60 ? 'FINAL SECONDS' : 'TIME LEFT'}</small>
                <strong>{clock(secondsLeft)}</strong>
              </div>
            </div>

            <div className="stage-cards">
              {cards.map(({ side, song, votes }) => {
                const pct = total > 0 ? (side === 'a' ? pctA : pctB) : null;
                return (
                  <article key={side} className={`stage-card stage-card-${side}${soundSide === side ? ' playing' : ''}`}>
                    <div className="stage-side-letter">ARTIST {side.toUpperCase()}</div>
                    {song?.coverUrl ? (
                      <img className="stage-cover" src={song.coverUrl} alt="" />
                    ) : (
                      <div className="stage-cover stage-cover-empty" aria-hidden="true">{side.toUpperCase()}</div>
                    )}
                    <h2 className="stage-song-title">{song?.title || `Artist ${side.toUpperCase()}`}</h2>
                    <div className="stage-song-sub">
                      {song?.genre || 'Open genre'}
                      {song?.category ? ` · ${song.category}` : ''}
                    </div>
                    <div className="stage-song-artist">{song?.creator?.name || 'Artist hidden until reveal'}</div>
                    {showPct && (
                      <div className="stage-side-result">
                        <strong>{pct === null ? '-' : `${pct}%`}</strong>
                        <span>{votes} {voteWord(votes)}</span>
                      </div>
                    )}
                    {soundSide === side && <div className="stage-now-playing">♪ Playing now</div>}
                  </article>
                );
              })}
            </div>

            <div className="stage-votebar-wrap">
              <div className="stage-votebar-head">
                <span>{total > 0 && showPct ? `${pctA}%` : 'Artist A'}</span>
                <span className="stage-votebar-total">
                  {total > 0 ? `${total} ${voteWord(total)} · one fan, one vote` : 'No votes yet · be the first'}
                </span>
                <span>{total > 0 && showPct ? `${pctB}%` : 'Artist B'}</span>
              </div>
              <div className="stage-votebar" role="img" aria-label={`Artist A ${pctA} percent, Artist B ${pctB} percent`}>
                <div className="stage-fill-a" style={{ width: `${pctA}%` }} />
                <div className="stage-fill-b" style={{ width: `${pctB}%` }} />
              </div>
              <div className="stage-votebar-foot">Vote free at Song Face-Off · listen 20 seconds to each song to unlock your vote</div>
            </div>

            <div className="stage-footer">SONG FACE-OFF · one fan, one vote</div>
          </section>
        ) : (
          <section className="stage-idle">
            <div className="stage-brand">SONG FACE-OFF</div>
            <h1 className="stage-idle-title">NEXT BATTLE SOON</h1>
            <p className="stage-idle-sub">Listen. Vote. One fan, one vote.</p>
            <div className="stage-idle-actions">
              {!isAdmin && (
                <Link className="btn btn-gold stage-login-link" to="/upload" onClick={() => setClean(false)}>
                  Upload your song
                </Link>
              )}
            </div>
            {scope === 'own' && live.length === 0 && !error && (
              <p className="stage-idle-small">Your live battles and room nights show here.</p>
            )}
          </section>
        )}

        {showChat && !error && (
          <aside className={`stage-chat${clean ? ' in-clean' : ''}`}>
            <div className="stage-chat-title">LIVE CHAT</div>
            {chat.length === 0 ? (
              <div className="stage-chat-empty">Chat is quiet…</div>
            ) : (
              chat.map((m) => (
                <div key={m.id} className="stage-chat-line">
                  <strong style={{ color: m.user?.accentColor || undefined }}>{m.user?.name || 'Fan'}</strong> {m.body}
                </div>
              ))
            )}
          </aside>
        )}

        <audio
          ref={audioRef}
          preload="none"
          onEnded={() => setSoundSide((s) => (s === 'a' ? 'b' : s === 'b' ? 'a' : 'off'))}
        />

        {clean && controlsHint && (
          <button type="button" className="stage-clean-exit" onClick={exitClean}>
            Show controls
          </button>
        )}
        {clean && !controlsHint && !screenBattle && (
          <button type="button" className="stage-clean-exit subtle" onClick={exitClean}>
            Controls
          </button>
        )}
      </main>
    </div>
  );
}
