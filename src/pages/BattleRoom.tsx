import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Ban,
  Check,
  ChevronDown,
  Clock,
  Crown,
  Flag,
  Flame,
  Globe2,
  HandCoins,
  Headphones,
  CreditCard,
  Lock,
  MessageCircle,
  RefreshCw,
  Send,
  Share2,
  ShieldAlert,
  Sparkles,
  Target,
  Trophy,
  Unlock,
  Vote,
  X,
} from '../components/icons';
import { ApiError, api, cleanErrorMessage, clockTime, countdown, errorMessage, formatCents } from '../api';
import { useAuth } from '../auth';
import { goToCheckout, isLocalTestMode, PayLegalLinks, usePaymentMode } from '../payments';
import { socket } from '../socket';
import SongCover from '../components/SongCover';
import { PLACEMENT_RULE, TIP_FEE_RULE, VOTE_RULE } from '../ruleCopy';
import AudioPlayer from '../components/AudioPlayer';
import ShareMenu from '../components/ShareMenu';
import ResultCard, { type CardData } from '../components/ResultCard';
import SponsorSlot from '../components/SponsorSlot';
import type { Battle, ChatMessage, CrowdReactionKind, Song } from '../types';
import { CATEGORY_META } from '../types';

const REACTIONS = ['🔥', '💀', '❤️', '😱', '👏', '🤯', '😂', '🎤'];
const CROWD_REACTIONS: Array<{ kind: CrowdReactionKind; emoji: string; label: string }> = [
  { kind: 'fire', emoji: '🔥', label: 'Fire' },
  { kind: 'laugh', emoji: '😂', label: 'Laugh' },
  { kind: 'wow', emoji: '🤯', label: 'Wow' },
  { kind: 'cry', emoji: '😢', label: 'Cry' },
];
const LISTEN_REQUIRED = 20;
const TIP_PRESETS = [100, 200, 500, 1000];
const FEATURE_PACKAGES = [
  { key: 'feature_24h', label: 'Spotlight · 24 hours', blurb: 'Homepage spotlight', cents: 499 },
  { key: 'feature_72h', label: 'Spotlight · 72 hours', blurb: 'Homepage spotlight', cents: 999 },
  { key: 'prime_time', label: 'Prime Time spotlight · 72 hours', blurb: 'Prime Time homepage feature', cents: 1499 },
];

interface FloatingReaction {
  id: string;
  emoji: string;
  x: number;
  name: string;
}

const CONFETTI_COLORS = ['#f5b942', '#ff5562', '#4ade80', '#38bdf8', '#c084fc', '#ffffff'];

// Light confetti for the vote moment and the winner reveal. It is decoration only.
function Confetti({ count = 28 }: { count?: number }) {
  const pieces = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        id: i,
        left: (i * 37 + 9) % 100,
        delay: ((i * 13) % 18) / 10,
        duration: 2.1 + ((i * 7) % 11) / 10,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        size: 8 + ((i * 5) % 9),
        rotate: (i * 47) % 360,
      })),
    [count],
  );
  return (
    <div className="moment-confetti" aria-hidden="true">
      {pieces.map((p) => (
        <span
          key={p.id}
          style={{
            left: `${p.left}%`,
            animationDelay: `${p.delay}s`,
            animationDuration: `${p.duration}s`,
            background: p.color,
            width: p.size,
            height: Math.max(4, Math.round(p.size * 0.45)),
            transform: `rotate(${p.rotate}deg)`,
          }}
        />
      ))}
    </div>
  );
}

function CategoryPill({ category, tiny = false }: { category: string | null; tiny?: boolean }) {
  if (!category) return null;
  const meta = CATEGORY_META[category];
  return (
    <span className={`category-pill ${tiny ? 'tiny' : ''}`} style={{ ['--cat' as any]: meta?.color || '#f5b942' }}>
      {category}
    </span>
  );
}

interface SideCardProps {
  side: 'A' | 'B';
  song: Song;
  battle: Battle;
  revealed: boolean;
  isWinner: boolean;
  isFinished: boolean;
  selected: boolean;
  remaining: number;
  remainingSide: number;
  needSide: number;
  voteLabel: string;
  voteDisabled: boolean;
  voteBusy: boolean;
  needsLogin: boolean;
  locked: boolean;
  onVote: () => void;
  onLockedVote: () => void;
  onTick: (seconds: number) => void;
  onPlay: () => void;
  canPredict: boolean;
  predictTitle?: string;
  predictionBusy: boolean;
  onPredict: () => void;
  hideActions?: boolean;
}

function SideCard({
  side,
  song,
  battle,
  revealed,
  isWinner,
  isFinished,
  selected,
  remaining,
  remainingSide,
  needSide,
  voteLabel,
  voteDisabled,
  voteBusy,
  needsLogin,
  locked,
  onVote,
  onLockedVote,
  onTick,
  onPlay,
  canPredict,
  predictTitle,
  predictionBusy,
  onPredict,
  hideActions = false,
}: SideCardProps) {
  const lower = side.toLowerCase();
  const called = battle.viewerPrediction?.songId === song.id;
  const showLocked = battle.status === 'live' && !battle.viewerVote && remaining > 0 && !needsLogin;
  return (
    <article
      className={[
        'song-panel',
        'card',
        `panel-${lower}`,
        isWinner ? 'is-winner' : '',
        isFinished && !isWinner ? 'is-loser' : '',
        selected ? 'is-picked' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="panel-top">
        <span className={`side-badge side-${lower}`}>ARTIST {side}</span>
        {isWinner && (
          <span className="winner-ribbon">
            <Crown size={14} /> WINNER
          </span>
        )}
        {battle.isFeatured && side === 'A' && <span className="feature-pill subtle">Paid spotlight</span>}
      </div>

      <div className="panel-main">
        <SongCover coverUrl={song.coverUrl} title={song.title} genre={song.genre} size="lg" className="panel-cover" />
        <div className="panel-info">
          <h2 className="panel-title">{song.title}</h2>
          <div className="tag-row">
            <span className="genre-tag">{song.genre}</span>
            {revealed ? (
              <>
                <CategoryPill category={song.category} />
                {song.explicit && <span className="explicit-tag" title="Explicit lyrics">E</span>}
              </>
            ) : (
              <>
                <span className="blind-tag">
                  <Lock size={12} /> Label hidden
                </span>
                {song.explicit && <span className="explicit-tag" title="Explicit lyrics">E</span>}
              </>
            )}
          </div>
          {revealed && song.creator ? (
            <Link to={`/u/${song.creator.id}`} className="panel-creator">
              by <strong>{song.creator.name}</strong>
              {(song.creator.publicBadges?.pro ?? song.creator.isPro) && <BadgeCheck size={14} className="verified-icon" aria-label="Verified Creator Pro" />}
            </Link>
          ) : (
            <p className="panel-blind-note">Artist and category reveal after you vote.</p>
          )}

        </div>
      </div>

      <AudioPlayer src={song.audioUrl} title={song.title} fallbackDuration={song.durationSec} onTick={onTick} onPlay={onPlay} variant={lower === 'a' ? 'gold' : 'red'} />

      {!hideActions && battle.status === 'live' && !battle.viewerVote && (
        <p className={`listen-side-note ${remainingSide === 0 ? 'is-done' : ''}`}>
          {remainingSide === 0 ? (
            <>
              <Check size={13} /> Heard Artist {side} · {needSide}s done
            </>
          ) : (
            <>
              <Headphones size={13} /> Artist {side}: {remainingSide}s more to unlock voting
            </>
          )}
        </p>
      )}

      {!hideActions && battle.status === 'live' && !battle.viewerVote && (
        <button
          type="button"
          className={`predict-btn ${called ? 'called' : ''}`}
          onClick={onPredict}
          disabled={!canPredict || predictionBusy || called}
          title={!canPredict ? (locked ? 'Listen to both songs first to call the winner.' : predictTitle) : undefined}
        >
          <Target size={14} />
          {called ? `You called Artist ${side} to win` : predictionBusy ? 'Saving call…' : `Call Artist ${side} to win`}
          {!called && <span className="predict-points">+25</span>}
        </button>
      )}

      {!hideActions && (
      <button
        type="button"
        className={`vote-btn vote-btn-${lower} ${voteDisabled || locked ? 'is-locked' : 'is-ready'} ${selected && battle.viewerVote ? 'is-chosen' : ''}`}
        onClick={locked ? onLockedVote : onVote}
        disabled={voteBusy || (voteDisabled && !needsLogin && !locked)}
        aria-disabled={locked || undefined}
        aria-label={voteLabel}
      >
        {voteBusy ? (
          'Locking in…'
        ) : needsLogin ? (
          <>
            <Vote size={22} /> {voteLabel}
          </>
        ) : battle.viewerVote ? (
          selected ? (
            <>
              <Vote size={22} /> YOUR VOTE
            </>
          ) : (
            'Not your pick'
          )
        ) : voteDisabled ? (
          <>
            <Lock size={18} /> {voteLabel}
          </>
        ) : (
          <>
            <Vote size={24} /> VOTE ARTIST {side}
          </>
        )}
      </button>
      )}
    </article>
  );
}

export default function BattleRoom() {
  const { id } = useParams();
  const battleId = Number(id);
  const navigate = useNavigate();
  const { user, refresh } = useAuth();
  const isAdmin = user?.role === 'admin';
  const paymentMode = usePaymentMode();
  const localTest = isLocalTestMode(paymentMode);

  const [battle, setBattle] = useState<Battle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatError, setChatError] = useState('');
  const [sending, setSending] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const chatListRef = useRef<HTMLDivElement>(null);

  const [listened, setListened] = useState({ a: 0, b: 0 });
  const [voting, setVoting] = useState<number | null>(null);
  const [voteError, setVoteError] = useState('');
  const [voteFeedback, setVoteFeedback] = useState<{ kind: 'good' | 'error' | 'info'; text: string } | null>(null);
  const [predicting, setPredicting] = useState<number | null>(null);
  const [predictionNote, setPredictionNote] = useState('');
  const [rematchBusy, setRematchBusy] = useState(false);
  const [rematchError, setRematchError] = useState('');
  const [rematchNotice, setRematchNotice] = useState('');
  const [rematchResponding, setRematchResponding] = useState(false);
  const [tipOpen, setTipOpen] = useState(false);
  const [tipSide, setTipSide] = useState<'A' | 'B'>('A');
  const [tipCents, setTipCents] = useState(100);
  const [tipCustom, setTipCustom] = useState('');
  const [tipCard, setTipCard] = useState('4242 4242 4242 4242');
  const [tipBusy, setTipBusy] = useState(false);
  const [tipError, setTipError] = useState('');
  const [tipNotice, setTipNotice] = useState('');
  const [featurePkg, setFeaturePkg] = useState('feature_24h');
  const [featureCard, setFeatureCard] = useState('4242 4242 4242 4242');
  const [featureBusy, setFeatureBusy] = useState(false);
  const [featureError, setFeatureError] = useState('');
  const [featureNotice, setFeatureNotice] = useState('');
  const [chatNotice, setChatNotice] = useState('');
  const [chatBusyId, setChatBusyId] = useState<number | null>(null);
  const [reactionError, setReactionError] = useState('');
  const [reactionBusy, setReactionBusy] = useState<CrowdReactionKind | null>(null);
  const [now, setNow] = useState(Date.now());
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [voteMoment, setVoteMoment] = useState<{ side: 'A' | 'B'; songTitle: string; artistName: string; rewards: Battle['viewerRewards'] | null } | null>(null);
  const [winnerReveal, setWinnerReveal] = useState(false);
  const [cardKind, setCardKind] = useState<'vote' | 'winner' | null>(null);
  const [extraCard, setExtraCard] = useState<CardData | null>(null);
  const [resultCardBusy, setResultCardBusy] = useState(false);
  const [resultCardError, setResultCardError] = useState('');
  const [postTipCents, setPostTipCents] = useState(300);
  const [postTipBusy, setPostTipBusy] = useState(false);
  const [postTipError, setPostTipError] = useState('');
  const [postTipNotice, setPostTipNotice] = useState('');
  const [tipPromptClosed, setTipPromptClosed] = useState(false);

  const loadBattle = useCallback(
    async (quiet = false) => {
      if (!Number.isFinite(battleId)) {
        setError('Battle not found.');
        setLoading(false);
        return;
      }
      try {
        const res = await api<{ battle: Battle }>(`/api/battles/${battleId}`);
        setBattle(res.battle);
        setError('');
      } catch (err) {
        if (!quiet) setError(errorMessage(err));
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [battleId],
  );

  const loadChat = useCallback(async () => {
    if (!Number.isFinite(battleId)) return;
    try {
      const res = await api<{ messages: ChatMessage[] }>(`/api/chat/battle/${battleId}/messages`);
      setMessages(res.messages);
    } catch {
      // Chat history is non-critical; live chat still works once connected.
    }
  }, [battleId]);

  // Initial load + reset local listening when switching battles.
  useEffect(() => {
    setBattle(null);
    setMessages([]);
    setListened({ a: 0, b: 0 });
    setVoteError('');
    setVoteFeedback(null);
    setVoteMoment(null);
    setWinnerReveal(false);
    setCardKind(null);
    setExtraCard(null);
    setResultCardError('');
    setPostTipError('');
    setPostTipNotice('');
    setPostTipBusy(false);
    setChatError('');
    setPredictionNote('');
    setRematchError('');
    setRematchNotice('');
    setTipOpen(false);
    setTipError('');
    setTipNotice('');
    setFeatureError('');
    setFeatureNotice('');
    setChatNotice('');
    setChatInput('');
    setReactionError('');
    setReactionBusy(null);
    setLoading(true);
    loadBattle();
    loadChat();
  }, [battleId, loadBattle, loadChat]);

  useEffect(() => {
    setTipPromptClosed(false);
    try {
      if (localStorage.getItem(`sbs_tip_prompt_${battleId}`)) setTipPromptClosed(true);
    } catch {
      // Private mode: the close still works for this page view.
    }
  }, [battleId]);

  // Clock.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Vote feedback toast clears itself so it never blocks the page.
  useEffect(() => {
    if (!voteFeedback) return;
    const t = window.setTimeout(() => setVoteFeedback(null), voteFeedback.kind === 'good' ? 9000 : 7000);
    return () => window.clearTimeout(t);
  }, [voteFeedback]);

  // Close the moment overlays with Escape.
  useEffect(() => {
    if (!voteMoment && !winnerReveal && !cardKind && !extraCard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setCardKind(null);
      setExtraCard(null);
      setVoteMoment(null);
      setWinnerReveal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [voteMoment, winnerReveal, cardKind, extraCard]);

  // Big winner reveal: show it once per battle in this browser session.
  const battleStatus = battle?.status;
  useEffect(() => {
    if (!battle || battleStatus !== 'finished') return;
    const key = `sbs_winner_seen_${battle.id}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      // Private mode: still show the reveal.
    }
    const t = window.setTimeout(() => setWinnerReveal(true), 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [battleId, battleStatus]);

  // Socket room subscriptions and live events.
  useEffect(() => {
    if (!Number.isFinite(battleId)) return;
    const join = () => {
      socket.emit('battle:join', { battleId });
      socket.emit('chat:join', { roomType: 'battle', roomId: battleId });
    };
    join();
    socket.on('connect', join);

    const onMessage = (msg: ChatMessage) => {
      if (msg.roomType !== 'battle' || msg.roomId !== battleId) return;
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    };
    const onDeleted = (payload: { messageId: number }) => {
      setMessages((prev) => prev.filter((m) => m.id !== payload.messageId));
    };
    const onReaction = (payload: { battleId: number; emoji: string; user?: { name: string }; id?: string }) => {
      if (payload.battleId !== battleId) return;
      const rid = payload.id || `${Date.now()}-${Math.random()}`;
      const item: FloatingReaction = {
        id: rid,
        emoji: payload.emoji,
        x: 8 + Math.random() * 84,
        name: payload.user?.name || 'Fan',
      };
      setReactions((prev) => [...prev.slice(-11), item]);
      window.setTimeout(() => setReactions((prev) => prev.filter((r) => r.id !== rid)), 2100);
    };
    const onUpdate = (payload: { battleId: number }) => {
      if (payload?.battleId !== battleId) return;
      loadBattle(true);
    };
    const onScore = (payload: { battleId: number }) => {
      if (payload?.battleId !== battleId) return;
      loadBattle(true);
    };
    const onCrowdReactions = (payload: { battleId: number; counts: Battle['reactions']['counts'] }) => {
      if (payload?.battleId !== battleId) return;
      setBattle((prev) => (prev ? { ...prev, reactions: { ...prev.reactions, counts: payload.counts } } : prev));
    };

    socket.on('chat:message', onMessage);
    socket.on('chat:deleted', onDeleted);
    socket.on('chat:reaction', onReaction);
    socket.on('battle:update', onUpdate);
    socket.on('battle:score', onScore);
    socket.on('battle:reactions', onCrowdReactions);
    return () => {
      socket.emit('battle:leave', { battleId });
      socket.emit('chat:leave', { roomType: 'battle', roomId: battleId });
      socket.off('connect', join);
      socket.off('chat:message', onMessage);
      socket.off('chat:deleted', onDeleted);
      socket.off('chat:reaction', onReaction);
      socket.off('battle:update', onUpdate);
      socket.off('battle:score', onScore);
      socket.off('battle:reactions', onCrowdReactions);
    };
  }, [battleId, loadBattle]);

  // Keep chat scrolled to the newest message without moving the page.
  useEffect(() => {
    const el = chatListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // If the timer hits zero before the socket event lands, poll once shortly after.
  const endsAtMs = battle ? new Date(battle.endsAt).getTime() : 0;
  const timeLeft = endsAtMs - now;
  useEffect(() => {
    if (!battle || battle.status !== 'live' || timeLeft > 0) return;
    const t = window.setTimeout(() => loadBattle(true), 2300);
    return () => window.clearTimeout(t);
  }, [battle, timeLeft, loadBattle]);

  // Each song needs its own 20 seconds (or the full song, if the song is shorter than 20 seconds).
  const requiredFor = (durationSec: number) => (durationSec > 0 ? Math.min(LISTEN_REQUIRED, durationSec) : LISTEN_REQUIRED);
  const needA = requiredFor(battle?.songA.durationSec || 0);
  const needB = requiredFor(battle?.songB.durationSec || 0);
  const heardA = Math.min(Math.floor(listened.a), needA);
  const heardB = Math.min(Math.floor(listened.b), needB);
  const remainingA = Math.max(0, needA - heardA);
  const remainingB = Math.max(0, needB - heardB);
  const remaining = remainingA + remainingB;
  const listenedFloor = heardA + heardB;
  const listenTotal = needA + needB;

  const tick = (side: 'a' | 'b', seconds = 1) => {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    setListened((prev) => (prev[side] >= 600 ? prev : { ...prev, [side]: Math.min(600, prev[side] + seconds) }));
  };

  const playBattleSong = (songId: number) => {
    api(`/api/battles/${battleId}/play`, { body: { songId } }).catch(() => {});
  };

  const goLogin = () => {
    navigate(`/login?next=${encodeURIComponent(`/battle/${battleId}`)}`);
  };

  const vote = async (side: 'A' | 'B') => {
    if (!battle) return;
    if (!user) {
      goLogin();
      return;
    }
    const song = side === 'A' ? battle.songA : battle.songB;
    setVoteError('');
    setVoteFeedback(null);
    setVoting(song.id);
    try {
      const res = await api<{ battle: Battle; message: string }>(`/api/battles/${battleId}/vote`, {
        body: { songId: song.id, listenedA: listened.a, listenedB: listened.b },
      });
      setBattle(res.battle);
      setPredictionNote('');
      const voted = side === 'A' ? res.battle.songA : res.battle.songB;
      setVoteMoment({
        side,
        songTitle: voted.title,
        artistName: voted.creator?.name || 'the artist',
        rewards: res.battle.viewerRewards || null,
      });
      setVoteFeedback({
        kind: 'good',
        text: `Vote confirmed. Your vote is for Artist ${side}. The artist labels are now revealed.`,
      });
      refresh();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : errorMessage(err);
      setVoteError(message);
      setVoteFeedback({ kind: 'error', text: `Your vote was not saved. ${message}` });
      if (!(err instanceof ApiError)) loadBattle(true);
    } finally {
      setVoting(null);
    }
  };

  const showVoteLock = () => {
    const need = [
      remainingA > 0 ? `Artist A needs ${remainingA} more second${remainingA === 1 ? '' : 's'}` : '',
      remainingB > 0 ? `Artist B needs ${remainingB} more second${remainingB === 1 ? '' : 's'}` : '',
    ]
      .filter(Boolean)
      .join('. ');
    setVoteFeedback({
      kind: 'info',
      text: `Voting is still locked. Listen to both songs first. ${need}.`,
    });
  };

  const predict = async (side: 'A' | 'B') => {
    if (!battle) return;
    if (!user) {
      goLogin();
      return;
    }
    const song = side === 'A' ? battle.songA : battle.songB;
    setPredicting(song.id);
    setVoteError('');
    try {
      const res = await api<{ battle: Battle; message: string }>(`/api/battles/${battleId}/predict`, { body: { songId: song.id } });
      setBattle(res.battle);
      setPredictionNote(res.message);
    } catch (err) {
      setVoteError(errorMessage(err));
    } finally {
      setPredicting(null);
    }
  };

  const sendTip = async () => {
    if (!battle) return;
    setTipError('');
    setTipNotice('');
    const cents = tipCustom.trim() !== '' ? Math.round(Number(tipCustom) * 100) : tipCents;
    if (!Number.isFinite(cents) || cents < 100) {
      setTipError('Enter a tip of at least $1.00.');
      return;
    }
    setTipBusy(true);
    try {
      const song = tipSide === 'A' ? battle.songA : battle.songB;
      const res = await api<{ message: string; receiptCode?: string; platformFeeCents?: number; checkoutUrl?: string }>(`/api/battles/${battleId}/tips`, {
        body: { songId: song.id, amountCents: cents, ...(isLocalTestMode(paymentMode) ? { cardNumber: tipCard } : {}) },
      });
      if (goToCheckout(res)) return;
      setTipNotice(res.message);
      refresh();
    } catch (err) {
      setTipError(errorMessage(err));
    } finally {
      setTipBusy(false);
    }
  };

  const bookFeature = async () => {
    if (!battle) return;
    setFeatureError('');
    setFeatureNotice('');
    setFeatureBusy(true);
    try {
      const res = await api<{ message: string; receiptCode?: string; checkoutUrl?: string }>('/api/featured/bookings', {
        body: { battleId, package: featurePkg, ...(isLocalTestMode(paymentMode) ? { cardNumber: featureCard } : {}) },
      });
      if (goToCheckout(res)) return;
      setFeatureNotice(res.message);
      await loadBattle(true);
      refresh();
    } catch (err) {
      setFeatureError(errorMessage(err));
    } finally {
      setFeatureBusy(false);
    }
  };

  const requestRematch = async () => {
    setRematchBusy(true);
    setRematchError('');
    setRematchNotice('');
    try {
      const res = await api<{ battle: Battle }>(`/api/battles/${battleId}/rematch`, { body: {} });
      setBattle(res.battle);
      setRematchNotice('Rematch requested. Waiting for the winner to accept or decline.');
    } catch (err) {
      setRematchError(errorMessage(err));
    } finally {
      setRematchBusy(false);
    }
  };

  const respondRematch = async (action: 'accept' | 'decline') => {
    if (!battle?.rematchRequest) return;
    setRematchResponding(true);
    setRematchError('');
    setRematchNotice('');
    try {
      const res = await api<{ battle: { id: number } | null; message: string; checkoutUrl?: string }>(`/api/challenges/${battle.rematchRequest.id}/respond`, {
        body: { action },
      });
      if (goToCheckout(res)) return;
      if (res.battle) {
        navigate(`/battle/${res.battle.id}`);
        return;
      }
      setRematchNotice(res.message || 'Rematch declined.');
      await loadBattle(true);
    } catch (err) {
      setRematchError(errorMessage(err));
    } finally {
      setRematchResponding(false);
    }
  };

  const reportMessage = async (m: ChatMessage) => {
    if (!user) {
      goLogin();
      return;
    }
    setChatBusyId(m.id);
    setChatError('');
    setChatNotice('');
    try {
      const res = await api<{ message: string }>('/api/reports', {
        body: { targetType: 'message', targetId: m.id, reason: 'Flagged chat', details: 'Reported from the battle chat.' },
      });
      setChatNotice(res.message || 'Message sent for human review.');
    } catch (err) {
      setChatError(errorMessage(err));
    } finally {
      setChatBusyId(null);
    }
  };

  const blockChatUser = async (m: ChatMessage) => {
    if (!user || !m.user) return;
    setChatBusyId(m.id);
    setChatError('');
    setChatNotice('');
    try {
      await api(`/api/users/${m.user.id}/block`, { method: 'POST', body: {} });
      setMessages((prev) => prev.filter((x) => x.user?.id !== m.user?.id));
      setChatNotice(`${m.user.name} is blocked in chat.`);
    } catch (err) {
      setChatError(errorMessage(err));
    } finally {
      setChatBusyId(null);
    }
  };

  const sendMessage = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!user) {
      goLogin();
      return;
    }
    const body = chatInput.trim();
    if (!body) return;
    if (body.length > 400) {
      setChatError('Messages can be at most 400 characters.');
      return;
    }
    setChatError('');
    setSending(true);
    const finish = (ok: boolean, message?: string) => {
      setSending(false);
      if (ok) {
        setChatInput('');
      } else {
        setChatError(cleanErrorMessage(message, 'Could not send message.'));
        refresh();
      }
    };
    if (socket.connected) {
      socket.emit('chat:send', { roomType: 'battle', roomId: battleId, body }, (res: { ok: boolean; error?: string }) => finish(res.ok, res.error));
    } else {
      try {
        const res = await api<{ message: ChatMessage }>(`/api/chat/battle/${battleId}/messages`, { body: { body } });
        setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
        finish(true);
      } catch (err) {
        finish(false, errorMessage(err));
      }
    }
  };

  const react = (emoji: string) => {
    if (!user) {
      setChatError('Log in to react in the battle.');
      return;
    }
    socket.emit('chat:react', { battleId, emoji });
  };

  // Free crowd reactions. One per account per battle. They never count as votes.
  const sendCrowdReaction = async (kind: CrowdReactionKind) => {
    if (!battle) return;
    if (!user) {
      goLogin();
      return;
    }
    setReactionError('');
    setReactionBusy(kind);
    try {
      const nextKind = battle.reactions?.mine === kind ? null : kind;
      const res = await api<{ reactions: Battle['reactions']; message: string }>(`/api/battles/${battleId}/reactions`, {
        body: { kind: nextKind },
      });
      setBattle((prev) => (prev ? { ...prev, reactions: res.reactions } : prev));
    } catch (err) {
      setReactionError(errorMessage(err));
    } finally {
      setReactionBusy(null);
    }
  };

  const voteMeta = useMemo(() => {
    return (side: 'A' | 'B'): { label: string; disabled: boolean; needsLogin: boolean; locked: boolean } => {
      if (!battle) return { label: 'Loading', disabled: true, needsLogin: false, locked: false };
      const song = side === 'A' ? battle.songA : battle.songB;
      if (battle.status !== 'live') {
        return { label: battle.viewerVote?.songId === song.id ? 'You voted this song' : 'Voting closed', disabled: true, needsLogin: false, locked: false };
      }
      if (!user) return { label: `Log in to vote Artist ${side}`, disabled: false, needsLogin: true, locked: false };
      if (battle.viewerVote) {
        return {
          label: battle.viewerVote.songId === song.id ? 'Your vote' : 'Not your pick',
          disabled: true,
          needsLogin: false,
          locked: false,
        };
      }
      if (battle.voteBlockReason) return { label: battle.voteBlockReason, disabled: true, needsLogin: false, locked: false };
      if (remaining > 0) return { label: 'Vote locked', disabled: true, needsLogin: false, locked: true };
      return { label: `Vote Artist ${side}`, disabled: !battle.canVote, needsLogin: false, locked: false };
    };
  }, [battle, user, remaining]);

  const openResultCard = async (kind: 'fan' | 'creator') => {
    if (!battle) return;
    setResultCardError('');
    setResultCardBusy(true);
    try {
      const res = await api<{ card: any; filename?: string }>(`/api/battles/${battle.id}/result-card?kind=${kind}`);
      const c = res.card;
      const sA = battle.songA;
      const sB = battle.songB;
      const base = {
        battleId: c.battleId,
        battleTitle: c.title || battle.title,
        modeLabel: c.modeLabel || battle.modeLabel,
        songA: { title: sA.title, artist: sA.creator?.name || 'Mystery artist', label: sA.category ?? null },
        songB: { title: sB.title, artist: sB.creator?.name || 'Mystery artist', label: sB.category ?? null },
      };
      if (kind === 'fan') {
        setExtraCard({
          ...base,
          kind: 'fan_result',
          called: !!c.called,
          callStreak: c.callStreak ?? 0,
          callAccuracy: c.callAccuracy ?? 0,
          callCorrect: c.callCorrect ?? 0,
          callTotal: c.callTotal ?? 0,
          resultTitle: c.resultTitle,
          resultArtist: c.resultArtist,
          resultLine: c.resultLine,
          mySongTitle: c.mySongTitle || null,
          theme: c.theme || null,
        });
      } else {
        setExtraCard({
          ...base,
          kind: 'creator_result',
          songTitle: c.songTitle,
          genre: c.genre,
          creatorName: c.creatorName,
          resultLabel: c.resultLabel,
          resultTitle: c.resultTitle,
          resultArtist: c.resultArtist,
          resultLine: c.resultLine,
          theme: c.theme || null,
        });
      }
    } catch (err) {
      setResultCardError(errorMessage(err));
    } finally {
      setResultCardBusy(false);
    }
  };

  const dismissTipPrompt = () => {
    try {
      localStorage.setItem(`sbs_tip_prompt_${battleId}`, '1');
    } catch {
      // Private mode: hide for this view only.
    }
    setTipPromptClosed(true);
  };

  const cardData = useMemo<CardData | null>(() => {
    if (!cardKind || !battle) return null;
    const sA = battle.songA;
    const sB = battle.songB;
    const winId = battle.winnerSongId;
    const winSide: 'A' | 'B' | null = winId === sA.id ? 'A' : winId === sB.id ? 'B' : null;
    const mySide: 'A' | 'B' | null = battle.viewerVote
      ? battle.viewerVote.songId === sA.id
        ? 'A'
        : battle.viewerVote.songId === sB.id
          ? 'B'
          : null
      : null;
    return {
      kind: cardKind,
      battleId: battle.id,
      battleTitle: battle.title,
      modeLabel: battle.modeLabel,
      songA: { title: sA.title, artist: sA.creator?.name || 'Mystery artist', label: sA.category ?? null },
      songB: { title: sB.title, artist: sB.creator?.name || 'Mystery artist', label: sB.category ?? null },
      mySide,
      winnerSide: winSide,
      tieBreak: battle.tieBreak,
      pickedWinner: mySide && winSide ? mySide === winSide : null,
      scoreA: battle.score?.a ?? 0,
      scoreB: battle.score?.b ?? 0,
      totalVotes: battle.score?.total ?? battle.totalVotes ?? 0,
      streak: battle.viewerRewards?.streak ?? battle.viewerStreak ?? 0,
    };
  }, [cardKind, battle]);

  if (loading) {
    return (
      <div className="battle-room">
        <div className="container battle-loading">
          <div className="card battle-loading-card">
            <Sparkles className="spin-slow" size={28} />
            <h2 className="display">WARMING UP THE STAGE…</h2>
          </div>
        </div>
      </div>
    );
  }

  if (error || !battle) {
    return (
      <div className="container page-narrow not-found">
        <ShieldAlert size={40} />
        <span className="section-kicker">Battle unavailable</span>
        <h1 className="display">WE COULD NOT FIND THAT BATTLE</h1>
        <p>{error || 'It may have been removed.'}</p>
        {error && /reload/i.test(error) && (
          <button type="button" className="btn btn-gold" onClick={() => window.location.reload()}>
            Reload page
          </button>
        )}
        <Link to="/" className="btn btn-ghost">
          <ArrowLeft size={17} /> Back to the stage
        </Link>
      </div>
    );
  }

  const isLive = battle.status === 'live';
  const isFinished = battle.status === 'finished';
  const isCancelled = battle.status === 'cancelled';
  const showModeBadge = !battle.title.toLowerCase().startsWith(battle.modeLabel.toLowerCase());
  const reasonLabel =
    battle.mode === 'daily'
      ? battle.battleGenre || 'Daily Champion'
      : battle.openGenreUsed
        ? 'Open Genre battle'
        : battle.battleGenre || battle.modeLabel;
  const revealed = battle.labelsRevealed;
  const voteA = voteMeta('A');
  const voteB = voteMeta('B');
  const winner = battle.winnerSongId === battle.songA.id ? battle.songA : battle.winnerSongId === battle.songB.id ? battle.songB : null;
  const loser = winner ? (winner.id === battle.songA.id ? battle.songB : battle.songA) : null;
  const passBlocked = isLive && battle.requiresFanPass && (!user || !user.hasFanPass);
  // Calls use the same 20 second listen gate as votes: no call while the vote is locked.
  const canPredictBase = !!user && isLive && !battle.viewerVote && !passBlocked && remaining === 0;
  const predictTitle = !user
    ? 'Log in to call the winner.'
    : battle.requiresFanPass && !user.hasFanPass
      ? 'Fan Pass is required for Finals Night predictions.'
      : undefined;
  const score = battle.score;
  const total = score?.total || 0;
  const aPct = total > 0 && score ? Math.round((score.a / total) * 100) : 50;
  const bPct = total > 0 && score ? 100 - aPct : 50;
  const isLoserOwner = !!user && isFinished && !!loser && loser.creator?.id === user.id;
  const myCall = battle.viewerPrediction;
  const featurePrice = FEATURE_PACKAGES.find((p) => p.key === featurePkg)?.cents || 499;
  const tipAmountCents = tipCustom.trim() !== '' ? Math.round(Number(tipCustom) * 100) : tipCents;
  const votedSong = battle.viewerVote
    ? battle.viewerVote.songId === battle.songA.id
      ? battle.songA
      : battle.viewerVote.songId === battle.songB.id
        ? battle.songB
        : null
    : null;
  const votedSide = battle.viewerVote ? (battle.viewerVote.songId === battle.songA.id ? 'A' : 'B') : null;
  const showPostTip =
    isFinished &&
    revealed &&
    !!user &&
    !isAdmin &&
    !battle.viewerIsArtist &&
    !!battle.viewerVote &&
    !!winner &&
    !battle.isDraw &&
    !tipPromptClosed;

  const sendPostTip = async () => {
    if (!battle || !winner) return;
    setPostTipBusy(true);
    setPostTipError('');
    setPostTipNotice('');
    try {
      const res = await api<{ message: string; checkoutUrl?: string }>(`/api/battles/${battle.id}/tips`, {
        body: { songId: winner.id, amountCents: postTipCents, ...(localTest ? { cardNumber: tipCard } : {}) },
      });
      if (goToCheckout(res)) return;
      setPostTipNotice(res.message);
    } catch (err) {
      setPostTipError(errorMessage(err));
    } finally {
      setPostTipBusy(false);
    }
  };


  return (
    <div className="battle-room">
      <div className="battle-topbar">
        <div className="container battle-topbar-inner">
          <Link to="/" className="back-link" aria-label="Back to live stage">
            <ArrowLeft size={17} /> <span className="back-link-label">Live stage</span>
          </Link>
          <div className="battle-title-wrap">
            {showModeBadge && <span className="mode-badge">{battle.modeLabel}</span>}
            <h1 className="display battle-title">{battle.title}</h1>
          </div>
          <div className="battle-share">
            <ShareMenu targetType="battle" targetId={battle.id} title={`${battle.title} on Song Face-Off`} />
          </div>
          <div className={`battle-timer ${isLive && timeLeft < 60_000 ? 'urgent' : ''} ${!isLive ? 'done' : ''}`} aria-live="polite">
            {isLive ? (
              <>
                <Clock size={17} />
                <span>
                  <small>Voting closes in</small>
                  <strong>{timeLeft > 0 ? countdown(timeLeft) : 'Declaring winner…'}</strong>
                </span>
              </>
            ) : (
              <>
                <Trophy size={17} />
                <span>
                  <small>Battle status</small>
                  <strong>{isFinished ? 'Revealed & final' : 'Cancelled'}</strong>
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {isLive && !battle.viewerVote && !isAdmin && (
        <div className="battle-listen-shell">
          <div className="container">
            <div className={`listen-meter ${remaining === 0 ? 'unlocked' : ''}`}>
              <div className="listen-meter-head">
                <span className="listen-meter-label">
                  {remaining === 0 ? <Unlock size={16} /> : <Headphones size={16} />}
                  {remaining === 0 ? 'Vote unlocked. Lock in your pick' : `Listening: A ${heardA}/${needA}s · B ${heardB}/${needB}s`}
                </span>
                <span className="listen-meter-time">{remaining === 0 ? 'Ready' : `${remaining}s left`}</span>
              </div>
              <div className="listen-bar" role="progressbar" aria-valuemin={0} aria-valuemax={listenTotal} aria-valuenow={listenedFloor}>
                <div className="listen-fill" style={{ width: `${Math.min(100, (listenedFloor / listenTotal) * 100)}%` }} />
              </div>
              <p className="listen-note">
                {remaining === 0
                  ? 'Tap VOTE ARTIST A or VOTE ARTIST B to lock in your pick.'
                  : `Play both songs to unlock voting. ${remainingA > 0 ? `Artist A needs ${remainingA} more second${remainingA === 1 ? '' : 's'}. ` : ''}${remainingB > 0 ? `Artist B needs ${remainingB} more second${remainingB === 1 ? '' : 's'}.` : ''}`}{' '}
                <span className="listen-note-extra">
                  {user ? 'One vote per account per battle.' : 'You can start listening now. Log in when you are ready to vote.'}
                </span>
              </p>
              <p className="listen-note listen-rule">{VOTE_RULE}</p>
            </div>
          </div>
        </div>
      )}

      <div className="container battle-layout">
        <div className="battle-main">
          <div className="song-panels">
            <SideCard
              side="A"
              song={battle.songA}
              battle={battle}
              revealed={revealed}
              isWinner={isFinished && battle.winnerSongId === battle.songA.id}
              isFinished={isFinished}
              selected={battle.viewerVote?.songId === battle.songA.id}
              remaining={remaining}
              remainingSide={remainingA}
              needSide={needA}
              voteLabel={voteA.label}
              voteDisabled={voteA.disabled}
              voteBusy={voting === battle.songA.id}
              needsLogin={voteA.needsLogin}
              locked={voteA.locked}
              onVote={() => vote('A')}
              onLockedVote={showVoteLock}
              onTick={(s) => tick('a', s)}
              onPlay={() => playBattleSong(battle.songA.id)}
              canPredict={canPredictBase}
              predictTitle={predictTitle}
              predictionBusy={predicting === battle.songA.id}
              onPredict={() => predict('A')}
              hideActions={isAdmin}
            />
            <div className={`vs-orb ${isLive ? 'is-live' : ''} ${isFinished && winner ? 'is-done' : ''}`} aria-hidden="true">
              <span>VS</span>
            </div>
            <SideCard
              side="B"
              song={battle.songB}
              battle={battle}
              revealed={revealed}
              isWinner={isFinished && battle.winnerSongId === battle.songB.id}
              isFinished={isFinished}
              selected={battle.viewerVote?.songId === battle.songB.id}
              remaining={remaining}
              remainingSide={remainingB}
              needSide={needB}
              voteLabel={voteB.label}
              voteDisabled={voteB.disabled}
              voteBusy={voting === battle.songB.id}
              needsLogin={voteB.needsLogin}
              locked={voteB.locked}
              onVote={() => vote('B')}
              onLockedVote={showVoteLock}
              onTick={(s) => tick('b', s)}
              onPlay={() => playBattleSong(battle.songB.id)}
              canPredict={canPredictBase}
              predictTitle={predictTitle}
              predictionBusy={predicting === battle.songB.id}
              onPredict={() => predict('B')}
              hideActions={isAdmin}
            />
          </div>

          {isAdmin && (
            <div className="notice notice-info">
              <ShieldAlert size={15} /> Admin accounts can watch and manage this battle, but cannot vote, tip, or request a rematch.
            </div>
          )}

          {isLive && user && !isAdmin && (battle.viewerVote || battle.viewerIsArtist) && (
            <div className={`card m3-tip-card ${tipOpen ? 'is-open' : 'is-collapsed'}`} aria-label="Optional tip for the artist">
              <div className="m3-tip-head">
                <span className="section-kicker">
                  <HandCoins size={14} /> Tip the artist
                </span>
                <button
                  type="button"
                  className="m3-tip-toggle"
                  onClick={() => setTipOpen((v) => !v)}
                  aria-expanded={tipOpen}
                  aria-controls="tip-artist-form"
                >
                  {tipOpen ? 'Hide tip form' : 'Tip the artist (optional)'}
                </button>
              </div>
              <p className="m3-tip-lede">
                Voting is free. A tip is a gift to the artist of the song you choose. A tip is not a vote, and it does not change who wins.
              </p>
              {tipOpen && (
                <div id="tip-artist-form" className="m3-tip-form">
              <div className="m3-tip-step">Step 1: Pick the song whose artist you want to tip.</div>
              <div className="m3-tip-row">
                <div className="m3-tip-sides" role="group" aria-label="Pick the song whose artist you want to tip">
                  <button type="button" className={`m3-side-btn ${tipSide === 'A' ? 'active' : ''}`} onClick={() => setTipSide('A')}>
                    Artist A
                  </button>
                  <button type="button" className={`m3-side-btn ${tipSide === 'B' ? 'active' : ''}`} onClick={() => setTipSide('B')}>
                    Artist B
                  </button>
                </div>
              </div>
              <div className="m3-tip-step">Step 2: Pick how much you want to tip.</div>
              <div className="m3-tip-amounts" role="group" aria-label="Tip amount">
                {TIP_PRESETS.map((cents) => (
                  <button
                    key={cents}
                    type="button"
                    className={`m3-amount-btn ${tipCustom.trim() === '' && tipCents === cents ? 'active' : ''}`}
                    onClick={() => {
                      setTipCents(cents);
                      setTipCustom('');
                    }}
                  >
                    {formatCents(cents)}
                  </button>
                ))}
                <input
                  type="text"
                  inputMode="decimal"
                  className="m3-tip-custom"
                  value={tipCustom}
                  onChange={(e) => setTipCustom(e.target.value)}
                  placeholder="Other $"
                  aria-label="Custom tip amount in dollars"
                />
              </div>
              <div className="m3-pay-row">
                {localTest && (
                  <label className="field m3-card-field">
                    <span>
                      <CreditCard size={14} /> Test card number (no real charge)
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={tipCard}
                      onChange={(e) => setTipCard(e.target.value)}
                      autoComplete="off"
                      aria-label="Tip test card number"
                    />
                  </label>
                )}
                <button type="button" className="btn btn-gold" onClick={sendTip} disabled={tipBusy}>
                  <HandCoins size={16} />{' '}
                  {tipBusy
                    ? 'Sending tip…'
                    : `Send ${Number.isFinite(tipAmountCents) && tipAmountCents >= 0 ? formatCents(tipAmountCents) : '$0.00'} tip to Song ${tipSide} artist${localTest ? ' (test mode)' : ''}`}
                </button>
              </div>
              <PayLegalLinks />
              <p className="field-hint">
                {localTest ? 'Test mode only: no real money moves. ' : 'Secure checkout by Stripe. Cards are never stored on Song Face-Off. '}
                {TIP_FEE_RULE} Tips never buy votes or wins. You cannot tip your own song.
              </p>
                </div>
              )}
              {tipError && (
                <div className="form-error" role="alert">
                  {tipError}
                </div>
              )}
              {tipNotice && (
                <div className="notice notice-good" role="status">
                  <Check size={16} /> {tipNotice} <Link to="/wallet" className="text-link">Open wallet</Link>
                </div>
              )}
            </div>
          )}

          {isLive && user && battle.viewerIsArtist && !isAdmin && (
            <div className="card m3-feature-card">
              <div className="m3-feature-head">
                <span className="section-kicker">
                  <Sparkles size={14} /> Paid spotlight · your battle
                </span>
                {battle.isFeatured ? (
                  <span className="meta-chip gold-chip">
                    {battle.primeTime ? 'PAID SPOTLIGHT · PRIME TIME' : 'PAID SPOTLIGHT'}
                    {battle.featuredUntil ? ` until ${new Date(battle.featuredUntil).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}
                  </span>
                ) : (
                  <span className="muted small">
                    {battle.totalVotes > 0
                      ? 'Paid spotlights cannot be booked after voting starts.'
                      : `Book a paid spotlight for this battle. One paid spotlight per song or battle. It never enters your song in the battle. It is always labeled and buys stage and reach only. It cannot pick an opponent, change preview order, give an advantage, or affect matching. It never buys votes, a win, or a better bracket position.${localTest ? ' Test mode only.' : ''}`}
                  </span>
                )}
              </div>
              {!battle.isFeatured && battle.totalVotes === 0 && (
              <>
              <div className="m3-feature-pkgs">
                {FEATURE_PACKAGES.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    className={`m3-pkg ${featurePkg === p.key ? 'active' : ''}`}
                    onClick={() => setFeaturePkg(p.key)}
                  >
                    <strong>{p.label}</strong>
                    <small>
                      {p.blurb} · {formatCents(p.cents)}
                    </small>
                  </button>
                ))}
              </div>
              <div className="m3-pay-row">
                {localTest && (
                  <label className="field m3-card-field">
                    <span>
                      <CreditCard size={14} /> Test card number
                    </span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={featureCard}
                      onChange={(e) => setFeatureCard(e.target.value)}
                      autoComplete="off"
                      aria-label="Paid spotlight test card number"
                    />
                  </label>
                )}
                <button type="button" className="btn btn-gold" onClick={bookFeature} disabled={featureBusy}>
                  <Sparkles size={16} /> {featureBusy ? 'Booking…' : `Book for ${formatCents(featurePrice)}${localTest ? ' (test mode)' : ''}`}
                </button>
              </div>
              <PayLegalLinks />
              <p className="field-hint">
                {localTest ? 'Test card 4242 4242 4242 4242 pays. 4000 0000 0000 0002 tests a failed payment. No real money moves. ' : ''}
                {localTest ? 'Promotion' : 'Secure checkout by Stripe. Cards are never stored on Song Face-Off. Promotion'} buys stage and reach, never votes, a win, or a better bracket position.
              </p>
              </>
              )}
              {featureError && (
                <div className="form-error" role="alert">
                  {featureError}
                </div>
              )}
              {featureNotice && (
                <div className="notice notice-good" role="status">
                  <Check size={16} /> {featureNotice} <Link to="/" className="text-link">See it on the homepage</Link>
                </div>
              )}
            </div>
          )}

          <SponsorSlot placement="battle" battleId={battle.id} />

          {battle.rematchOf && (
            <div className="notice notice-info">
              <RefreshCw size={15} /> This is a rematch. <Link to={`/battle/${battle.rematchOf}`} className="text-link">See the first battle</Link>
            </div>
          )}

          {(battle.matchReason || battle.openGenreUsed || battle.mode === 'daily') && (
            <details className="match-reason-compact">
              <summary>
                <Globe2 size={14} />
                <span className="match-reason-sum">{reasonLabel}</span>
                {battle.matchReason && (
                  <span className="match-reason-more">
                    Match details <ChevronDown size={13} />
                  </span>
                )}
              </summary>
              {battle.matchReason && <p className="match-reason-body">{battle.matchReason}</p>}
            </details>
          )}

          {battle.room && (
            <div className="notice notice-info">
              <Globe2 size={15} />
              <span>
                White-label room night:{' '}
                <Link to={`/rooms/${battle.room.slug}`} className="text-link">
                  {battle.room.name}
                </Link>
              </span>
            </div>
          )}

          {passBlocked && (
            <div className="notice notice-gold">
              <Sparkles size={15} />
              {user
                ? 'Finals Night voting is free for every verified account. Fan Pass adds predictions only. You can vote now.'
                : 'Finals Night voting is free for every verified account. Log in to vote. Fan Pass adds predictions only.'}
            </div>
          )}

          <div className="stage-wrap">
            {(isLive || isFinished) && (
              <section className="crowd-reactions card" aria-label="Crowd reactions">
                <div className="crowd-reactions-head">
                  <span className="section-kicker">
                    <Sparkles size={14} /> Crowd reactions
                  </span>
                  <span className="crowd-reactions-hint">Free. One per account. They never count as votes or change the winner.</span>
                </div>
                <div className="crowd-reactions-row" role="group" aria-label="Pick your reaction">
                  {CROWD_REACTIONS.map((r) => {
                    const active = battle.reactions?.mine === r.kind;
                    const count = battle.reactions?.counts?.[r.kind] ?? 0;
                    return (
                      <button
                        key={r.kind}
                        type="button"
                        className={`crowd-reaction-btn crowd-reaction-${r.kind} ${active ? 'is-active' : ''}`}
                        onClick={() => sendCrowdReaction(r.kind)}
                        disabled={reactionBusy === r.kind}
                        aria-pressed={active}
                        aria-label={`${r.label} reaction, ${count} so far${active ? ', selected' : ''}`}
                      >
                        <span className="crowd-reaction-emoji" aria-hidden="true">
                          {r.emoji}
                        </span>
                        <span className="crowd-reaction-label">{r.label}</span>
                        <strong className="crowd-reaction-count">{count}</strong>
                      </button>
                    );
                  })}
                </div>
                {reactionError && (
                  <p className="crowd-reactions-error" role="alert">
                    {reactionError}
                  </p>
                )}
              </section>
            )}

            <div className="reaction-layer" aria-hidden="true">
              {reactions.map((r) => (
                <span key={r.id} className="floating-reaction" style={{ left: `${r.x}%` }}>
                  <span className="floating-emoji">{r.emoji}</span>
                  <small>{r.name}</small>
                </span>
              ))}
            </div>

            {isLive && battle.viewerVote && (
              <div className="notice notice-good vote-confirmed" role="status">
                <Check size={16} />
                <span>
                  <strong>Vote confirmed.</strong> You voted for Artist {votedSide}
                  {votedSong?.creator?.name ? ` by ${votedSong.creator.name}` : ''}. Your vote cannot be changed.
                </span>
                <button type="button" className="vote-share-btn" onClick={() => setCardKind('vote')}>
                  <Share2 size={14} /> Share my vote
                </button>
              </div>
            )}

            {isCancelled && (
              <div className="notice notice-info" role="status">
                {battle.cancelReason || 'This tournament matchup was cancelled. Every paid entry for this matchup is refunded in full. It reruns only when both creators enter again.'}
              </div>
            )}

            {battle.isReplay && (
              <div className="notice notice-info" role="status">
                Tournament replay. A paid replay needs 10 valid votes and can extend once. If it is tied or still short of 10, more total votes across both rounds advances, as long as the total reaches 10. In the final, if it is still undecided, the champion and runner-up prizes split equally.
              </div>
            )}

            {(voteError || predictionNote) && (
              <div className={`notice ${voteError ? 'notice-error' : 'notice-good'}`} role={voteError ? 'alert' : 'status'}>
                {voteError || predictionNote}
              </div>
            )}

            {/* Reveal / status panel */}
            {isLive && !revealed && (
              <section className="reveal-card card waiting">
                <div className="reveal-lock">
                  <Lock size={20} />
                </div>
                <div>
                  <h3>The labels stay hidden until you vote.</h3>
                  <p>
                    No creator names. No AI, Hybrid, AI-Assisted, or Organic tags. Let your ears decide first. After you vote, both labels and the live
                    score appear here.
                  </p>
                </div>
              </section>
            )}

            {(isLive || isFinished) && revealed && (
              <section className={`reveal-card card ${isFinished ? 'finished' : 'voted'}`}>
                {isFinished && battle.isDraw && (
                  <div className="winner-banner no-winner-banner">
                    <div className="winner-copy">
                      <span className="section-kicker">Draw</span>
                      <h3 className="display winner-title">DRAW</h3>
                      <p className="winner-line">This battle is a draw. There is no winner. Neither song gets a win or loss.</p>
                      {battle.isReplay && (
                        <p className="winner-line">
                          {battle.tieBreak && /Final replay still undecided/i.test(battle.tieBreak)
                            ? 'The final stayed undecided. The combined champion and runner-up prizes are split equally.'
                            : 'The song entered into the tournament first advances.'}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {isFinished && !winner && !battle.isDraw && (
                  <div className="winner-banner no-winner-banner">
                    <div className="winner-copy">
                      <span className="section-kicker">Quorum not met</span>
                      <h3 className="display winner-title">NO WINNER</h3>
                      <p className="winner-line">No valid votes were cast, so this battle has no winner. No points, prizes, or places changed.</p>
                    </div>
                  </div>
                )}

                {isFinished && winner && (
                  <div className="winner-banner">
                    <div className="winner-crown">
                      <Crown size={30} />
                    </div>
                    <div className="winner-copy">
                      <span className="section-kicker">Winner declared</span>
                      {battle.mode === 'daily' && (
                        <div className="daily-crown-ribbon">
                          <Crown size={15} /> DAILY CHAMPION · {battle.battleGenre || winner.genre}
                        </div>
                      )}
                      <h3 className="display winner-title">{winner.title}</h3>
                      <p className="winner-by">
                        by <Link to={`/u/${winner.creator?.id}`}>{winner.creator?.name}</Link>
                        {winner.category && <CategoryPill category={winner.category} />}
                        {(winner.creator?.publicBadges?.pro ?? winner.creator?.isPro) && <BadgeCheck size={15} className="verified-icon" />}
                      </p>
                      <p className="winner-line">
                        “{winner.title}” takes the {battle.modeLabel.toLowerCase()} with {total} vote{total === 1 ? '' : 's'} cast.
                      </p>
                      <button type="button" className="btn btn-gold btn-sm winner-share-btn" onClick={() => setCardKind('winner')}>
                        <Share2 size={15} /> Share the result
                      </button>
                    </div>
                  </div>
                )}

                {isLive && (
                  <div className="reveal-head">
                    <div>
                      <span className="section-kicker">
                        <Sparkles size={14} /> Labels revealed
                      </span>
                      <h3>{battle.viewerVote ? 'Your vote is locked in.' : 'The labels are out.'}</h3>
                    </div>
                    <span className="live-scoring">
                      <span className="live-dot" /> Score updates live
                    </span>
                  </div>
                )}

                <div className="reveal-grid">
                  {(['A', 'B'] as const).map((side) => {
                    const s = side === 'A' ? battle.songA : battle.songB;
                    const chosen = battle.viewerVote?.songId === s.id;
                    const catMeta = s.category ? CATEGORY_META[s.category] : null;
                    return (
                      <div key={side} className={`reveal-side ${chosen ? 'chosen' : ''}`}>
                        <div className="reveal-side-top">
                          <span className={`side-badge side-${side.toLowerCase()}`}>ARTIST {side}</span>
                          {chosen && (
                            <span className="your-pick">
                              <Vote size={13} /> Your pick
                            </span>
                          )}
                        </div>
                        <strong className="reveal-song">{s.title}</strong>
                        <div className="tag-row">
                          <span className="genre-tag">{s.genre}</span>
                          <CategoryPill category={s.category} />
                        </div>
                        {s.creator && (
                          <Link to={`/u/${s.creator.id}`} className="panel-creator">
                            by <strong>{s.creator.name}</strong>
                            {(s.creator.publicBadges?.pro ?? s.creator.isPro) && <BadgeCheck size={14} className="verified-icon" />}
                          </Link>
                        )}
                        {catMeta && <p className="reveal-blurb">{catMeta.blurb}</p>}
                      </div>
                    );
                  })}
                </div>

                <div className="score-block">
                  <div className="score-numbers">
                    <span className="score-a">
                      <strong>{score?.a ?? 0}</strong> Artist A
                    </span>
                    <span className="score-total">{total} vote{total === 1 ? '' : 's'}</span>
                    <span className="score-b">
                      Artist B <strong>{score?.b ?? 0}</strong>
                    </span>
                  </div>
                  <div className="score-bar" aria-label={`Artist A ${aPct} percent, Artist B ${bPct} percent`}>
                    <div className="score-fill-a" style={{ width: `${aPct}%` }} />
                    <div className="score-fill-b" style={{ width: `${bPct}%` }} />
                  </div>
                  <div className="score-legend">
                    <span>{total > 0 ? `${aPct}%` : '-'}</span>
                    <span>{total > 0 ? `${bPct}%` : '-'}</span>
                  </div>
                </div>

                {myCall && (
                  <div className={`call-result ${isFinished ? (myCall.correct ? 'right' : 'wrong') : ''}`}>
                    <Target size={15} />
                    {isFinished ? (
                      myCall.correct ? (
                        <span>
                          You called it: <strong>{myCall.songId === battle.songA.id ? 'Artist A' : 'Artist B'}</strong>. +25 points
                          {battle.songA.category && battle.songB.category && CATEGORY_META[battle.songA.category] && CATEGORY_META[battle.songB.category] ? ' (plus Best Ear credit when the AI group and Organic sides differed)' : ''}.
                        </span>
                      ) : (
                        <span>Your call did not land this time. The crowd went the other way.</span>
                      )
                    ) : (
                      <span>
                        Your call: <strong>{myCall.songId === battle.songA.id ? 'Artist A' : 'Artist B'}</strong> to win. +25 points if it holds.
                      </span>
                    )}
                  </div>
                )}

                {battle.viewerCall && isFinished && (
                  <div className={`call-result ${battle.viewerCall.called ? 'right' : 'wrong'}`}>
                    <Target size={15} />
                    <span>
                      Called it: <strong>{battle.viewerCall.correct}/{battle.viewerCall.total}</strong> correct ({battle.viewerCall.accuracy}%) · Current streak:{' '}
                      <strong>{battle.viewerCall.streak}</strong> correct call{battle.viewerCall.streak === 1 ? '' : 's'} in a row.
                    </span>
                  </div>
                )}

                {total === 0 && isFinished && (
                  <p className="call-result">No valid votes were cast, so this battle has no winner.</p>
                )}

                {isFinished && revealed && user && !isAdmin && (
                  <div className="rematch-actions" style={{ marginTop: 12 }}>
                    {battle.viewerIsArtist ? (
                      <button type="button" className="btn btn-gold" onClick={() => openResultCard('creator')} disabled={resultCardBusy}>
                        <Share2 size={15} /> {resultCardBusy ? 'Making card…' : 'Creator result card'}
                      </button>
                    ) : battle.viewerVote ? (
                      <button type="button" className="btn btn-gold" onClick={() => openResultCard('fan')} disabled={resultCardBusy}>
                        <Share2 size={15} /> {resultCardBusy ? 'Making card…' : battle.viewerCall?.called ? 'Share I called it' : 'Share I voted'}
                      </button>
                    ) : null}
                  </div>
                )}
                {resultCardError && (
                  <div className="form-error" role="alert">
                    {resultCardError}
                  </div>
                )}

                {isFinished && (
                  <div className="rematch-zone">
                    {battle.rematchRequest ? (
                      <>
                        <div>
                          <strong>
                            {battle.rematchRequest.canRespond
                              ? `${battle.rematchRequest.challengerName} requested a rematch.`
                              : 'Rematch requested.'}
                          </strong>
                          <p>
                            {battle.rematchRequest.canRespond
                              ? 'You won the first battle. Accept for a fresh round with shuffled sides, or decline.'
                              : `Waiting for ${battle.rematchRequest.challengedName} to accept or decline.`}
                          </p>
                        </div>
                        {battle.rematchRequest.canRespond && !isAdmin ? (
                          <div className="rematch-actions">
                            <button type="button" className="btn btn-gold btn-lg" onClick={() => respondRematch('accept')} disabled={rematchResponding}>
                              <Check size={18} /> {rematchResponding ? 'Responding…' : 'Accept rematch'}
                            </button>
                            <button type="button" className="btn btn-ghost btn-lg" onClick={() => respondRematch('decline')} disabled={rematchResponding}>
                              <X size={18} /> Decline
                            </button>
                          </div>
                        ) : (
                          <span className="meta-chip">
                            <Clock size={14} /> {isAdmin && battle.rematchRequest.canRespond ? 'Admin accounts cannot accept rematches' : 'Pending winner approval'}
                          </span>
                        )}
                      </>
                    ) : battle.canRematch && isAdmin ? (
                      <p className="rematch-note">Admin accounts cannot request rematches.</p>
                    ) : battle.canRematch ? (
                      <>
                        <div>
                          <strong>Your song lost. Want another shot?</strong>
                          <p>Only the losing creator can request a rematch. The winner accepts or declines.</p>
                        </div>
                        <button type="button" className="btn btn-red btn-lg" onClick={requestRematch} disabled={rematchBusy}>
                          <RefreshCw size={18} /> {rematchBusy ? 'Requesting rematch…' : 'Request rematch'}
                        </button>
                      </>
                    ) : battle.existingRematchId ? (
                      <>
                        <div>
                          <strong>A rematch is already live.</strong>
                          <p>The losing creator asked for another round and the winner accepted.</p>
                        </div>
                        <Link to={`/battle/${battle.existingRematchId}`} className="btn btn-gold btn-lg">
                          Go to the rematch <ArrowRight size={18} />
                        </Link>
                      </>
                    ) : isLoserOwner ? (
                      <p className="rematch-note">Rematch options are loading…</p>
                    ) : (
                      <p className="rematch-note">
                        {isFinished ? 'The losing creator can request a rematch. The winner accepts or declines.' : ''}
                      </p>
                    )}
                    {rematchNotice && (
                      <div className="notice notice-good" role="status">
                        {rematchNotice}
                      </div>
                    )}
                    {rematchError && (
                      <div className="form-error" role="alert">
                        {rematchError}
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {showPostTip && winner && (
              <div className="card m3-tip-card is-open" aria-label="Tip the winner">
                <div className="m3-tip-head">
                  <span className="section-kicker">
                    <HandCoins size={14} /> Optional tip
                  </span>
                  <button type="button" className="icon-btn" onClick={dismissTipPrompt} aria-label="Close tip prompt">
                    <X size={18} />
                  </button>
                </div>
                <p className="m3-tip-lede">
                  <strong>Enjoyed it? Tip the winner.</strong> This tip goes to {winner.creator?.name || 'the winning artist'}. A tip is not a vote and never changes the result.
                </p>
                {postTipNotice ? (
                  <div className="notice notice-good" role="status">
                    <Check size={16} /> {postTipNotice} <Link to="/wallet" className="text-link">Open wallet</Link>
                  </div>
                ) : (
                  <>
                    <div className="m3-tip-amounts" role="group" aria-label="Tip amount">
                      {TIP_PRESETS.map((cents) => (
                        <button
                          key={cents}
                          type="button"
                          className={`m3-amount-btn ${postTipCents === cents ? 'active' : ''}`}
                          onClick={() => setPostTipCents(cents)}
                        >
                          {formatCents(cents)}
                        </button>
                      ))}
                    </div>
                    {localTest && (
                      <label className="field m3-card-field">
                        <span>
                          <CreditCard size={14} /> Test card number (no real charge)
                        </span>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={tipCard}
                          onChange={(e) => setTipCard(e.target.value)}
                          autoComplete="off"
                          aria-label="Tip test card number"
                        />
                      </label>
                    )}
                    <div className="m3-pay-row">
                      <button type="button" className="btn btn-gold" onClick={sendPostTip} disabled={postTipBusy}>
                        <HandCoins size={16} /> {postTipBusy ? 'Sending tip…' : `Tip ${formatCents(postTipCents)} to the winner${localTest ? ' (test mode)' : ''}`}
                      </button>
                      <button type="button" className="btn btn-ghost" onClick={dismissTipPrompt}>
                        No thanks
                      </button>
                    </div>
                    <PayLegalLinks />
                    <p className="field-hint">{TIP_FEE_RULE} Tips never buy votes or wins.</p>
                  </>
                )}
                {postTipError && (
                  <div className="form-error" role="alert">
                    {postTipError}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Chat */}
        <aside className={`chat-panel card ${chatOpen ? 'open' : ''}`} aria-label="Live battle chat">
          <div className="chat-head">
            <div>
              <span className="section-kicker">
                <MessageCircle size={14} /> Live chat
              </span>
              <h3>Battle Room Talk</h3>
            </div>
            <span className={`socket-state ${socket.connected ? 'on' : 'off'}`}>
              <span className="live-dot" /> {socket.connected ? 'Live' : 'Connecting…'}
            </span>
          </div>

          <div className="reaction-bar" aria-label="Send a reaction">
            <span className="reaction-label">React</span>
            {REACTIONS.map((emoji) => (
              <button key={emoji} type="button" className="reaction-btn" onClick={() => react(emoji)} aria-label={`React ${emoji}`}>
                {emoji}
              </button>
            ))}
          </div>

          <div className="chat-list" ref={chatListRef}>
            {messages.length === 0 ? (
              <div className="chat-empty">
                <MessageCircle size={26} />
                <p>No messages yet. Break the silence and call your winner.</p>
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={`chat-row ${m.user?.id === user?.id ? 'mine' : ''}`}>
                  {m.user ? (
                    <Link to={`/u/${m.user.id}`} className="chat-avatar" style={{ background: m.user.accentColor }} aria-label={m.user.name}>
                      {m.user.avatarUrl ? <img src={m.user.avatarUrl} alt="" /> : m.user.name.slice(0, 1).toUpperCase()}
                    </Link>
                  ) : (
                    <span className="chat-avatar">?</span>
                  )}
                  <div className="chat-bubble">
                    <div className="chat-meta">
                      {m.user ? (
                        <Link to={`/u/${m.user.id}`} className="chat-name">
                          {m.user.name}
                        </Link>
                      ) : (
                        <span className="chat-name">Guest</span>
                      )}
                      {(m.user?.publicBadges?.pro ?? m.user?.isPro) && <span className="mini-badge gold">PRO</span>}
                      {(m.user?.publicBadges?.pass ?? m.user?.hasFanPass) && <span className="mini-badge cyan">PASS</span>}
                      <span className="chat-time">{clockTime(m.createdAt)}</span>
                    </div>
                    <p className="chat-body">{m.body}</p>
                    {m.masked && <span className="chat-filter-note">Filtered by the stage</span>}
                    {user && m.user && m.user.id !== user.id && (
                      <div className="chat-actions">
                        <button type="button" className="chat-action-btn" disabled={chatBusyId === m.id} onClick={() => reportMessage(m)}>
                          <Flag size={12} /> Report
                        </button>
                        <button type="button" className="chat-action-btn" disabled={chatBusyId === m.id} onClick={() => blockChatUser(m)}>
                          <Ban size={12} /> Block
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {chatError && (
            <div className="chat-error" role="alert">
              {chatError}
            </div>
          )}
          {chatNotice && (
            <div className="chat-notice" role="status">
              {chatNotice}
            </div>
          )}

          {user ? (
            <form className="chat-form" onSubmit={sendMessage}>
              <input
                type="text"
                className="chat-input"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={isLive ? 'Talk about the songs…' : 'Talk about the result…'}
                maxLength={400}
                aria-label="Chat message"
                autoComplete="off"
              />
              <button type="submit" className="chat-send" disabled={sending || !chatInput.trim()} aria-label="Send message">
                <Send size={18} />
              </button>
            </form>
          ) : (
            <div className="chat-login">
              <p>
                <Lock size={14} /> Log in to join the chat and call the winner.
              </p>
              <button type="button" className="btn btn-gold btn-block" onClick={goLogin}>
                Log in to chat
              </button>
              {chatError && (
                <div className="chat-error" role="alert">
                  {chatError}
                </div>
              )}
            </div>
          )}
          <p className="chat-rules">
            Chat rules: no links, no bad words. Mild words like damn, hell, crap, and sucks are OK. Bad words are masked for everyone, and a masked word
            does not cause a mute. Links are not allowed. 3 links in 10 minutes = a 15-minute mute. After the mute ends, more links can bring another mute.
            Our team reviews every report, and bad accounts can be suspended or banned.
          </p>
        </aside>
      </div>

      {isLive && timeLeft > 0 && timeLeft <= 10_000 && (
        <div className="final-countdown" aria-hidden="true">
          <span>Votes close in</span>
          <strong key={Math.ceil(timeLeft / 1000)}>{Math.ceil(timeLeft / 1000)}</strong>
        </div>
      )}

      {voteMoment && (
        <div className="moment-backdrop" role="dialog" aria-modal="true" aria-label="Vote locked in" onClick={() => setVoteMoment(null)}>
          <Confetti />
          <div className="moment-card card moment-vote" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="moment-close" onClick={() => setVoteMoment(null)} aria-label="Close vote message">
              <X size={18} />
            </button>
            <div className="moment-crown">
              <Vote size={32} />
            </div>
            <span className="section-kicker">Blind vote locked</span>
            <h2 className="display moment-title">VOTE LOCKED!</h2>
            <p className="moment-sub">
              You voted for <strong>Artist {voteMoment.side}</strong>
            </p>
            <p className="moment-song">“{voteMoment.songTitle}”</p>
            <p className="moment-by">by {voteMoment.artistName} · labels are now revealed</p>
            <div className="moment-chips">
              <span className="moment-chip gold">+{voteMoment.rewards?.pointsEarned ?? 10} points</span>
              {!!voteMoment.rewards && voteMoment.rewards.streak > 0 && (
                <span className="moment-chip flame">
                  <Flame size={14} /> {voteMoment.rewards.streak}-day vote streak
                </span>
              )}
              {!!voteMoment.rewards && voteMoment.rewards.votesCast > 0 && (
                <span className="moment-chip">Vote #{voteMoment.rewards.votesCast}</span>
              )}
            </div>
            {!!voteMoment.rewards?.newBadges?.length && (
              <div className="moment-badges">
                <span className="section-kicker">
                  <Sparkles size={14} /> New badge{voteMoment.rewards.newBadges.length === 1 ? '' : 's'} earned
                </span>
                {voteMoment.rewards.newBadges.map((b) => (
                  <div key={b.key} className="moment-badge">
                    <span className="moment-badge-icon" aria-hidden="true">
                      {b.icon}
                    </span>
                    <span>
                      <strong>{b.name}</strong>
                      <small>{b.blurb}</small>
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div className="moment-actions">
              <button
                type="button"
                className="btn btn-gold btn-lg"
                onClick={() => {
                  setVoteMoment(null);
                  setCardKind('vote');
                }}
              >
                <Share2 size={17} /> Share my vote card
              </button>
              <button type="button" className="btn btn-outline btn-lg" onClick={() => setVoteMoment(null)}>
                See the reveal
              </button>
            </div>
            <p className="moment-fine">Points and badges never change votes or wins. Your vote cannot be changed.</p>
          </div>
        </div>
      )}

      {winnerReveal && isFinished && winner && (
        <div
          className="moment-backdrop moment-winner-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Winner revealed"
          onClick={() => setWinnerReveal(false)}
        >
          <Confetti count={36} />
          <div className="moment-card card winner-reveal-card" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="moment-close" onClick={() => setWinnerReveal(false)} aria-label="Close winner reveal">
              <X size={18} />
            </button>
            <div className="moment-crown gold">
              <Crown size={34} />
            </div>
            <span className="section-kicker">The crowd has spoken</span>
            <h2 className="display moment-title gold">WINNER!</h2>
            <p className="moment-song">“{winner.title}”</p>
            <p className="moment-by">
              by {winner.creator?.name || 'the artist'}
              {winner.category ? ` · ${winner.category}` : ''}
            </p>
            {score && (
              <div className="moment-score">
                <span>
                  Artist A <strong>{score.a}</strong>
                </span>
                <small>
                  {total} vote{total === 1 ? '' : 's'}
                </small>
                <span>
                  <strong>{score.b}</strong> Artist B
                </span>
              </div>
            )}
            <div className="moment-chips">
              {battle.viewerVote &&
                (winner.id === battle.viewerVote.songId ? (
                  <span className="moment-chip good">✓ You picked the winner · +10 points</span>
                ) : (
                  <span className="moment-chip">Your pick did not land this time</span>
                ))}
              {myCall && myCall.correct && <span className="moment-chip gold">🎯 You called it · +25 points</span>}
            </div>
            <div className="moment-actions">
              <button
                type="button"
                className="btn btn-gold btn-lg"
                onClick={() => {
                  setWinnerReveal(false);
                  setCardKind('winner');
                }}
              >
                <Share2 size={17} /> Share the result card
              </button>
              <button type="button" className="btn btn-outline btn-lg" onClick={() => setWinnerReveal(false)}>
                See the full result
              </button>
            </div>
            <p className="moment-fine">The winner is decided by blind votes. Points and badges never change results.</p>
          </div>
        </div>
      )}

      {extraCard ? (
        <ResultCard data={extraCard} onClose={() => setExtraCard(null)} />
      ) : (
        cardData && <ResultCard data={cardData} onClose={() => setCardKind(null)} />
      )}

      {voteFeedback && (
        <div
          className={`vote-toast vote-toast-${voteFeedback.kind}`}
          role={voteFeedback.kind === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          {voteFeedback.kind === 'good' ? <Check size={18} /> : voteFeedback.kind === 'error' ? <ShieldAlert size={18} /> : <Lock size={18} />}
          <span>{voteFeedback.text}</span>
          <button type="button" className="vote-toast-close" onClick={() => setVoteFeedback(null)} aria-label="Dismiss vote message">
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
