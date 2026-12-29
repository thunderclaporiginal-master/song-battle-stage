import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Check,
  Clock,
  CreditCard,
  Crown,
  Globe2,
  Play,
  Radio,
  ReceiptText,
  ShieldCheck,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { api, countdown, errorMessage, formatCents, timeAgo } from '../api';
import { useAuth } from '../auth';
import { goToCheckout, isLocalTestMode, PayLegalLinks, usePaymentMode } from '../payments';
import { HOST_PRICE_RULE, ROOM_DETAILS, ROOM_RULE } from '../ruleCopy';
import { socket } from '../socket';
import ShareMenu from '../components/ShareMenu';
import ChatPanel from '../components/ChatPanel';

const TEST_CARD = '4242 4242 4242 4242';

interface RoomAnalytics {
  views: number;
  votes: number;
  shares: number;
  clicks: number;
  entries: number;
  revenueCents: number;
  roomFeeCents: number;
  entryGrossCents: number;
  hostPayoutCents: number;
}

interface MiniSong {
  id: number;
  title: string;
  genre: string;
  coverUrl: string | null;
  creatorId?: number;
  creatorName?: string;
}

interface RoomInfo {
  id: number;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  hostName: string;
  logoUrl: string | null;
  logoText: string;
  accentColor: string;
  genre: string | null;
  openGenre: boolean;
  entryPriceCents: number;
  feeCents: number;
  status: string;
  expiresAt: string;
  rejectionReason: string | null;
  liveBattlesCount: number;
  waitingEntries: number;
  rules: string;
  analytics?: RoomAnalytics;
}

interface RoomMatch {
  id: number;
  round: number;
  position: number;
  songA: MiniSong | null;
  songB: MiniSong | null;
  battleId: number | null;
  battleStatus: string | null;
  winnerSongId: number | null;
  status: string;
}

interface RoomNight {
  id: number;
  number: number;
  status: string;
  entriesCount: number;
  grossCents: number;
  champion: MiniSong | null;
  startedAt: string;
  finishedAt: string | null;
  matches: RoomMatch[];
}

interface BattleRow {
  id: number;
  title: string;
  status: string;
  modeLabel: string;
  totalVotes: number;
  songA: { title: string; coverUrl: string | null };
  songB: { title: string; coverUrl: string | null };
}

interface RoomDetailData {
  room: RoomInfo;
  viewer: {
    canManage: boolean;
    isOwner: boolean;
    isAdmin: boolean;
    canEnter: boolean;
    blockReason: string | null;
    mySongs: Array<{ id: number; title: string; genre: string; coverUrl: string | null }>;
  };
  waitingEntries: Array<{ id: number; userId: number; userName: string; songId: number; songTitle: string; songGenre: string; coverUrl: string | null; paidCents: number; createdAt: string }>;
  currentNight: RoomNight | null;
  nights: RoomNight[];
  battles: BattleRow[];
  payouts: Array<{ id: number; nightId: number; amountCents: number; entryGrossCents: number; status: string; reference: string; createdAt: string }>;
  chat: { roomType: string; roomId: number };
  serverNow: string;
}

function SongMini({ song, winner }: { song: MiniSong | null; winner: boolean }) {
  if (!song) {
    return (
      <span className="bracket-song room-song-empty">
        <span className="room-song-cover" />
        <span className="room-song-text">
          <strong>Bye</strong>
          <small>Advances automatically</small>
        </span>
      </span>
    );
  }
  return (
    <span className={`bracket-song room-song ${winner ? 'winner' : ''}`}>
      {song.coverUrl ? <img className="room-song-cover" src={song.coverUrl} alt="" /> : <span className="room-song-cover" />}
      <span className="room-song-text">
        <strong>{song.title}</strong>
        <small>
          {song.genre}
          {song.creatorName ? ` · ${song.creatorName}` : ''}
        </small>
      </span>
      {winner && <Crown size={15} className="m3-crown" />}
    </span>
  );
}

export default function RoomDetail() {
  const { slug = '' } = useParams();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const paymentMode = usePaymentMode();
  const localTest = isLocalTestMode(paymentMode);
  const [data, setData] = useState<RoomDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [receiptCode, setReceiptCode] = useState('');
  const [songId, setSongId] = useState('');
  const [cardNumber, setCardNumber] = useState(TEST_CARD);
  const [busy, setBusy] = useState('');
  const [now, setNow] = useState(Date.now());
  const viewed = useRef<string>('');
  const liveNight = !!data?.currentNight;

  const load = useCallback(
    async (quiet = false) => {
      if (!slug) return;
      if (!quiet) setLoading(true);
      try {
        const res = await api<RoomDetailData>(`/api/rooms/${slug}`);
        setData(res);
        setError('');
        setSongId((prev) => {
          if (prev && res.viewer.mySongs.some((s) => String(s.id) === prev)) return prev;
          return res.viewer.mySongs.length ? String(res.viewer.mySongs[0].id) : '';
        });
      } catch (err) {
        if (!quiet) setData(null);
        setError(errorMessage(err));
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [slug],
  );

  useEffect(() => {
    load();
  }, [load, user?.id]);

  useEffect(() => {
    if (!slug || viewed.current === slug) return;
    viewed.current = slug;
    api(`/api/rooms/${slug}/view`, { method: 'POST', body: {} }).catch(() => {});
  }, [slug]);

  useEffect(() => {
    const onRoom = () => load(true);
    const onLobby = (payload: any) => {
      if (payload?.event && String(payload.event).startsWith('room_')) load(true);
    };
    socket.on('room:update', onRoom);
    socket.on('lobby:update', onLobby);
    return () => {
      socket.off('room:update', onRoom);
      socket.off('lobby:update', onLobby);
    };
  }, [load]);

  useEffect(() => {
    const t = window.setInterval(() => {
      setNow(Date.now());
      if (liveNight) load(true);
    }, 5000);
    return () => window.clearInterval(t);
  }, [liveNight, load]);

  const enter = async (e: FormEvent) => {
    e.preventDefault();
    if (!data || !songId) return;
    setBusy('enter');
    setError('');
    setNotice('');
    setReceiptCode('');
    try {
      const res = await api<{ message: string; receiptCode?: string; checkoutUrl?: string }>(`/api/rooms/${slug}/entries`, {
        body: { songId: Number(songId), ...(isLocalTestMode(paymentMode) ? { cardNumber } : {}) },
      });
      if (goToCheckout(res)) return;
      setNotice(res.message);
      setReceiptCode(res.receiptCode || '');
      await load(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const removeEntry = async (entryId: number, title: string) => {
    setBusy(`remove:${entryId}`);
    setError('');
    setNotice('');
    setReceiptCode('');
    try {
      const res = await api<{ message: string }>(`/api/rooms/${slug}/entries/${entryId}/remove`, { body: {} });
      setNotice(res.message || `"${title}" was removed from the waiting list.`);
      await load(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const startNight = async () => {
    setBusy('start');
    setError('');
    setNotice('');
    setReceiptCode('');
    try {
      const res = await api<{ message: string }>(`/api/rooms/${slug}/start`, { body: {} });
      setNotice(res.message);
      await load(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  if (loading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <Radio className="spin-slow" size={28} />
          <h1 className="display">LOADING THE ROOM…</h1>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="container page-narrow">
        <div className="card gate-card">
          <Radio size={28} />
          <h1 className="display">ROOM NOT FOUND</h1>
          <p>{error || 'This room is not open yet, or it was removed.'}</p>
          <Link to="/rooms" className="btn btn-gold">
            <ArrowLeft size={15} /> All rooms
          </Link>
        </div>
      </div>
    );
  }

  const { room, viewer, waitingEntries, currentNight, nights, battles, payouts } = data;
  const analytics = room.analytics;
  const selectedSong = viewer.mySongs.find((s) => String(s.id) === songId) || null;
  const canStart = viewer.canManage && !currentNight && waitingEntries.length >= 2 && room.status === 'active';
  const shownNights = nights.filter((n) => currentNight?.id !== n.id).slice(0, 3);

  const renderNight = (night: RoomNight) => {
    const rounds = Array.from(new Set(night.matches.map((m) => m.round))).sort((a, b) => a - b);
    return (
      <div key={night.id} className="room-night">
        <div className="room-night-head">
          <div>
            <span className="section-kicker">
              <Trophy size={14} /> Night #{night.number}
            </span>
            <h3 className="display">{night.status === 'live' ? 'LIVE BRACKET' : 'FINAL RESULTS'}</h3>
          </div>
          <div className="room-night-actions">
            <span className={`meta-chip ${night.status === 'live' ? 'gold-chip' : ''}`}>
              {night.status === 'live' ? 'Live now' : `Finished ${night.finishedAt ? timeAgo(night.finishedAt) : ''}`}
            </span>
            <ShareMenu targetType="night" targetId={night.id} title={`${room.name} · Night #${night.number}`} label="Share night" />
          </div>
        </div>
        {night.champion && (
          <div className="notice notice-good room-champion">
            <Crown size={16} /> Champion: <strong>{night.champion.title}</strong>
            {night.champion.creatorName ? ` by ${night.champion.creatorName}` : ''} · {night.champion.genre}
          </div>
        )}
        <div className="m3-bracket room-bracket">
          {rounds.map((round) => (
            <div className="m3-round" key={round}>
              <span className="m3-round-title">{rounds.length === 1 ? 'Round 1' : round === rounds[rounds.length - 1] ? 'Final' : `Round ${round}`}</span>
              {night.matches
                .filter((m) => m.round === round)
                .map((m) => (
                  <div className="m3-match room-match" key={m.id}>
                    <div className="m3-match-head">
                      <span className="m3-match-label">Match {m.position + 1}</span>
                      {m.battleId ? (
                        <Link to={`/battle/${m.battleId}`} className="text-link room-match-link">
                          {m.battleStatus === 'live' ? 'Vote now' : 'Open battle'} <ArrowRight size={13} />
                        </Link>
                      ) : (
                        <span className="muted small">{m.status === 'bye' ? 'Bye' : 'Waiting'}</span>
                      )}
                    </div>
                    <SongMini song={m.songA} winner={!!m.winnerSongId && m.winnerSongId === m.songA?.id} />
                    <div className="room-vs">vs</div>
                    <SongMini song={m.songB} winner={!!m.winnerSongId && m.winnerSongId === m.songB?.id} />
                  </div>
                ))}
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="m3-page stage4-page roomdetail-page">
      <div className="container">
        <div className="song-top room-top">
          <Link to="/rooms" className="back-link">
            <ArrowLeft size={17} /> All rooms
          </Link>
          <ShareMenu targetType="room" targetId={room.id} title={`${room.name} · Song Face-Off`} />
        </div>

        {error && (
          <div className="notice notice-bad" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="notice notice-good" role="status">
            <Check size={16} /> {notice} {receiptCode ? `Receipt ${receiptCode}.` : ''}{' '}
            <Link to="/wallet" className="text-link">
              Open wallet receipts
            </Link>
          </div>
        )}
        {room.status === 'pending' && (
          <div className="notice notice-gold">
            <Clock size={15} /> This room is waiting for review. Only you and the stage team can see it now.
          </div>
        )}
        {room.status === 'rejected' && (
          <div className="notice notice-bad">
            This room was rejected. {room.rejectionReason || 'See the note from our team.'} The room fee can be refunded from your wallet.
          </div>
        )}

        <section className="card room-brand" style={{ borderTopColor: room.accentColor }}>
          <div className="room-brand-head">
            <span className="room-logo room-logo-lg" style={{ borderColor: room.accentColor }}>
              {room.logoUrl ? <img src={room.logoUrl} alt={`${room.name} logo`} /> : <span>{room.logoText || room.name.slice(0, 2).toUpperCase()}</span>}
            </span>
            <div className="room-brand-text">
              <span className="section-kicker">
                <Radio size={14} /> White-label battle room · Host: {room.hostName}
              </span>
              <h1 className="display room-brand-title">{room.name}</h1>
              {room.tagline && <p className="room-tagline">{room.tagline}</p>}
              {room.description && <p className="muted small">{room.description}</p>}
            </div>
          </div>
          <div className="chip-row room-chip-row">
            <span className={`meta-chip ${room.openGenre ? 'gold-chip' : ''}`}>{room.openGenre ? 'Open Genre night (chosen by host)' : `Same genre only: ${room.genre}`}</span>
            <span className="meta-chip gold-chip">Entry {formatCents(room.entryPriceCents)} per song</span>
            {room.liveBattlesCount > 0 && <span className="meta-chip gold-chip">{room.liveBattlesCount} live battle{room.liveBattlesCount === 1 ? '' : 's'}</span>}
            <span className="meta-chip">{waitingEntries.length} waiting</span>
          </div>
          <p className="field-hint room-rule">
            <ShieldCheck size={14} /> {room.rules} Blind vote, reveal after vote, listen 20 seconds to each song to unlock a vote. {ROOM_RULE} {ROOM_DETAILS}{' '}
            {HOST_PRICE_RULE} Entry fees minus card fees go to the host wallet; the platform keeps the room rent.{' '}
            <Link to="/pricing" className="text-link">
              See all pricing
            </Link>
          </p>
        </section>

        {viewer.canManage && analytics && (
          <section className="card stage4-card room-analytics-card">
            <div className="section-kicker">
              <BarChart3 size={14} /> Room analytics · host and stage team only
            </div>
            <h2 className="display stage4-card-title">ROOM NUMBERS</h2>
            <div className="m3-stat-grid stage4-stats stage4-analytics">
              {(
                [
                  ['Views', analytics.views],
                  ['Votes', analytics.votes],
                  ['Shares', analytics.shares],
                  ['Clicks', analytics.clicks],
                  ['Entries', analytics.entries],
                  ['Revenue', formatCents(analytics.revenueCents)],
                ] as Array<[string, string | number]>
              ).map(([label, value]) => (
                <div className="m3-stat-card" key={label}>
                  <strong>{value}</strong>
                  <span>{label}</span>
                </div>
              ))}
            </div>
            <p className="field-hint">
              Revenue = room fee {formatCents(analytics.roomFeeCents)} (platform) + entry gross {formatCents(analytics.entryGrossCents)} (host). Host payout
              records: {formatCents(analytics.hostPayoutCents)}. Host earnings wait 7 days before a payout request.{localTest ? ' Test mode only.' : ''}
            </p>
            <div className="room-payouts">
              <div className="section-kicker">
                <ReceiptText size={14} /> Payout records
              </div>
              {payouts.length === 0 ? (
                <p className="muted small">No payout records yet. A record is created for the host each time a night finishes with paid entries.</p>
              ) : (
                payouts.map((p) => (
                  <div className="room-payout-row" key={p.id}>
                    <span>
                      <strong>{formatCents(p.amountCents)}</strong> · {p.reference}
                    </span>
                    <span className="muted small">
                      Night #{p.nightId} · {p.status} · {timeAgo(p.createdAt)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        <div className="stage4-grid room-layout">
          <div className="stage4-stack room-main">
            <section className="card stage4-card">
              <div className="section-kicker">
                <Trophy size={14} /> Night control
              </div>
              <h2 className="display stage4-card-title">RUN THE NIGHT</h2>
              {currentNight ? (
                <p className="muted small">
                  Night #{currentNight.number} is live. Battles, voting, reveal, chat, and bracket advance run automatically. The host payout record is
                  written when the final ends.
                </p>
              ) : viewer.canManage ? (
                <>
                  <p className="muted small">
                    {waitingEntries.length >= 2
                      ? `${waitingEntries.length} ${waitingEntries.length === 1 ? 'entry is' : 'entries are'} waiting. Start the night to pair them into automatic battles.`
                      : 'At least 2 waiting entries are needed to start the night.'}
                  </p>
                  <div className="m3-pay-row">
                    <button type="button" className="btn btn-gold" onClick={startNight} disabled={!canStart || busy === 'start'}>
                      <Play size={16} /> {busy === 'start' ? 'Starting night…' : 'Start room night'}
                    </button>
                  </div>
                  {room.status !== 'active' && <p className="field-hint">The room must be approved and active before the night can start.</p>}
                </>
              ) : (
                <p className="muted small">The host ({room.hostName}) starts the night when at least 2 entries are waiting. Battles then run automatically.</p>
              )}
            </section>

            {currentNight && renderNight(currentNight)}
            {!currentNight && shownNights.length === 0 && (
              <section className="card stage4-card">
                <div className="empty-state room-empty">
                  <Trophy size={26} />
                  <h3>No night has run yet</h3>
                  <p>When the host starts the night, the bracket appears here with live battles, automatic winners, and the champion.</p>
                </div>
              </section>
            )}
            {shownNights.map(renderNight)}

            <section className="card stage4-card">
              <div className="section-kicker">
                <Radio size={14} /> Room battles
              </div>
              <h2 className="display stage4-card-title">VOTE & WATCH</h2>
              {battles.length === 0 ? (
                <p className="muted">No battles in this room yet.</p>
              ) : (
                <div className="stage4-list">
                  {battles.map((b) => {
                    const left = new Date((b as any).endsAt).getTime() - now;
                    return (
                      <Link to={`/battle/${b.id}`} key={b.id} className="stage4-row stage4-battle-row">
                        <div className="stage4-row-head">
                          <span className="stage4-row-title">{b.title}</span>
                          <span className={`meta-chip ${b.status === 'live' ? 'gold-chip' : ''}`}>{b.status === 'live' ? 'Live' : 'Finished'}</span>
                        </div>
                        <p className="small">
                          {b.songA.title} <em>vs</em> {b.songB.title}
                        </p>
                        <span className="muted small">
                          {b.status === 'live'
                            ? b.totalVotes > 0
                              ? `${b.totalVotes} vote${b.totalVotes === 1 ? '' : 's'} cast · ${left > 0 ? countdown(left) + ' left' : 'revealing…'}`
                              : `Scores hidden until you vote · ${left > 0 ? countdown(left) + ' left' : 'revealing…'}`
                            : `${b.totalVotes} vote${b.totalVotes === 1 ? '' : 's'} · final`}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          <aside className="stage4-stack room-side">
            <section className="card stage4-card">
              <div className="section-kicker">
                <Users size={14} /> Enter this room
              </div>
              <h2 className="display stage4-card-title">ENTER WITH A SONG</h2>
              {isAdmin ? (
                <p className="muted small">Admin accounts only run the site. Use a creator account to enter rooms.</p>
              ) : viewer.canEnter ? (
                viewer.mySongs.length ? (
                  <form className="m3-pro-form stage4-form" onSubmit={enter} noValidate>
                    <label className="field">
                      <span>Pick your song</span>
                      <select value={songId} onChange={(e) => setSongId(e.target.value)}>
                        {viewer.mySongs.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.title} · {s.genre}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="field-hint">
                      {room.openGenre
                        ? 'Open Genre night: any genre can enter.'
                        : `Same genre only: this room takes ${room.genre} songs.`}{' '}
                      {selectedSong && !room.openGenre && selectedSong.genre !== room.genre ? `"${selectedSong.title}" is ${selectedSong.genre}, so it cannot enter this room.` : ''}
                    </p>
                    {room.entryPriceCents > 0 && (localTest ? (
                      <label className="field">
                        <span>Test card number for {formatCents(room.entryPriceCents)} entry</span>
                        <input value={cardNumber} onChange={(e) => setCardNumber(e.target.value)} inputMode="numeric" autoComplete="cc-number" placeholder={TEST_CARD} />
                      </label>
                    ) : (
                      <p className="field-hint">Secure checkout by Stripe. Cards are never stored on Song Face-Off.</p>
                    ))}
                    <button
                      type="submit"
                      className="btn btn-gold btn-block"
                      disabled={busy === 'enter' || !songId || (!!selectedSong && !room.openGenre && selectedSong.genre !== room.genre)}
                    >
                      <CreditCard size={16} />{' '}
                      {busy === 'enter'
                        ? 'Entering room…'
                        : room.entryPriceCents > 0
                          ? `Enter battle · ${formatCents(room.entryPriceCents)}${localTest ? ' (test mode)' : ''}`
                          : 'Enter battle · free entry'}
                    </button>
                    {room.entryPriceCents > 0 && <PayLegalLinks />}
                    <p className="field-hint">
                      {localTest ? 'Test mode only. 4242 4242 4242 4242 pays. ' : ''}Your song waits for the host to start the night. Entry fees go to the host minus card fees; the platform keeps
                      only the room fee. Money never buys votes or wins.
                    </p>
                  </form>
                ) : (
                  <p className="muted small">
                    You need an active song to enter. <Link to="/upload" className="text-link">Upload a song</Link> first.
                  </p>
                )
              ) : (
                <p className="muted small">
                  {viewer.blockReason || 'You cannot enter this room right now.'}{' '}
                  {!user && (
                    <>
                      <Link to="/login" className="text-link">
                        Log in
                      </Link>{' '}
                      or{' '}
                      <Link to="/register" className="text-link">
                        join free
                      </Link>
                      . Fans join free to chat and vote.
                    </>
                  )}
                </p>
              )}
            </section>

            <section className="card stage4-card">
              <div className="section-kicker">
                <Clock size={14} /> Waiting entries
              </div>
              <h2 className="display stage4-card-title">NEXT NIGHT LIST</h2>
              {waitingEntries.length === 0 ? (
                <p className="muted small">No songs waiting right now. Creators can enter with a song.</p>
              ) : (
                <div className="stage4-list">
                  {waitingEntries.map((e) => (
                    <div className="stage4-row room-wait-row" key={e.id}>
                      <div className="stage4-row-head">
                        <span className="stage4-row-title">{e.songTitle}</span>
                        <span className="meta-chip">{e.songGenre}</span>
                      </div>
                      <span className="muted small">
                        by {e.userName} · entry {formatCents(e.paidCents)} · {timeAgo(e.createdAt)}
                      </span>
                      {viewer.canManage && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => removeEntry(e.id, e.songTitle)}
                          disabled={busy === `remove:${e.id}`}
                        >
                          <X size={14} /> {busy === `remove:${e.id}` ? 'Removing…' : 'Remove'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {room.openGenre && (
                <p className="field-hint">
                  <Globe2 size={13} /> Open Genre was chosen by the host for this room.
                </p>
              )}
            </section>

            <ChatPanel roomType="room" roomId={data.chat.roomId} title={`${room.name} Chat`} subtitle="Live room chat · free to join" />
          </aside>
        </div>
      </div>
    </div>
  );
}
