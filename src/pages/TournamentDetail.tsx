import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  Crown,
  CreditCard,
  Lock,
  RefreshCw,
  Ticket,
  Trophy,
  Users,
} from '../components/icons';
import { api, cleanErrorMessage, errorMessage, formatCents } from '../api';
import { useAuth } from '../auth';
import { goToCheckout, isLocalTestMode, PayLegalLinks, usePaymentMode } from '../payments';
import SongCover from '../components/SongCover';
import { BATTLE_WINDOW_RULE, BRACKET_RULE, PRIZE_EXAMPLE, PRIZE_FORMULA, TIE_RULE, TOURNAMENT_VOTE_RULE } from '../ruleCopy';
import type { Song, Tournament, TournamentMatch, TournamentSong } from '../types';

const TEST_CARD = '4242 4242 4242 4242';

function BracketSong({ song, winnerId, decided }: { song: TournamentSong | null; winnerId: number | null; decided: boolean }) {
  if (!song) {
    return (
      <div className="m3-bracket-song empty">
        <span className="m3-bracket-placeholder">Waiting for winner</span>
      </div>
    );
  }
  const won = decided && winnerId === song.id;
  const lost = decided && winnerId && winnerId !== song.id;
  return (
    <div className={`m3-bracket-song ${won ? 'won' : ''} ${lost ? 'lost' : ''}`}>
      <SongCover coverUrl={song.coverUrl} title={song.title} genre={song.genre} size="xs" />
      <span className="m3-bracket-song-info">
        <strong>{song.title}</strong>
        <small>
          {song.creator?.name || 'Creator'} · {song.genre}
        </small>
      </span>
      {won && <Crown size={16} className="m3-crown" aria-label="Winner" />}
    </div>
  );
}

function MatchCard({ match, roundLabel }: { match: TournamentMatch; roundLabel: string }) {
  const decided = ['done', 'bye'].includes(match.status) && !!match.winnerSongId;
  const bye = match.status === 'bye';
  const cancelled = match.status === 'cancelled';
  return (
    <div className={`card m3-match ${decided ? 'decided' : ''}`}>
      <div className="m3-match-head">
        <span className="m3-match-label">
          {roundLabel} {match.position + 1}
        </span>
        {cancelled ? (
          match.battleId ? (
            <Link to={`/battle/${match.battleId}`} className="text-link">
              Cancelled · open battle
            </Link>
          ) : (
            <span className="meta-chip">Cancelled</span>
          )
        ) : match.status === 'live' && match.battleId ? (
          <Link to={`/battle/${match.battleId}`} className="btn btn-gold btn-sm">
            {match.battleStatus === 'live' ? 'Watch live' : 'Open battle'} <ArrowRight size={14} />
          </Link>
        ) : bye ? (
          <span className="meta-chip">Bye</span>
        ) : match.status === 'empty' ? (
          <span className="meta-chip">No songs</span>
        ) : match.status === 'done' && match.battleId ? (
          <Link to={`/battle/${match.battleId}`} className="text-link">
            Battle #{match.battleId}
          </Link>
        ) : (
          <span className="meta-chip">Pending</span>
        )}
      </div>
      <BracketSong song={match.songA} winnerId={match.winnerSongId} decided={decided} />
      <BracketSong song={match.songB} winnerId={match.winnerSongId} decided={decided} />
      {cancelled && (
        <p className="muted small">
          Matchup cancelled. Every paid entry for this matchup is refunded in full. It reruns only when both creators enter again with the same song.
          {match.battleCancelReason ? ` ${match.battleCancelReason}` : ''}
        </p>
      )}
    </div>
  );
}

export default function TournamentDetail() {
  const { id } = useParams();
  const { user, refresh } = useAuth();
  const isAdmin = user?.role === 'admin';
  const paymentMode = usePaymentMode();
  const localTest = isLocalTestMode(paymentMode);
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [needsReload, setNeedsReload] = useState(false);

  const [mySongs, setMySongs] = useState<Song[]>([]);
  const [songId, setSongId] = useState('');
  const [openGenreChoice, setOpenGenreChoice] = useState(false);
  const [cardNumber, setCardNumber] = useState(TEST_CARD);
  const [busy, setBusy] = useState(false);
  const [entryError, setEntryError] = useState('');
  const [entryNotice, setEntryNotice] = useState('');
  const [receiptCode, setReceiptCode] = useState('');

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const res = await api<{ tournament: Tournament }>(`/api/tournaments/${id}`);
        setTournament(res.tournament);
        setError('');
        setNeedsReload(false);
      } catch (err) {
        if (!quiet) {
          setError(errorMessage(err));
          setNeedsReload(cleanErrorMessage(err).includes('Reload'));
        }
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [id],
  );

  useEffect(() => {
    load();
    const timer = window.setInterval(() => load(true), 6000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!user || user.role !== 'creator') {
      setMySongs([]);
      return;
    }
    api<{ songs: Song[] }>('/api/songs?creatorId=me')
      .then((res) => {
        setMySongs(res.songs || []);
        setSongId((prev) => prev || (res.songs?.[0] ? String(res.songs[0].id) : ''));
      })
      .catch(() => {});
  }, [user]);

  useEffect(() => {
    // Never force Open Genre on a song. The checkbox starts off for every tournament.
    setOpenGenreChoice(false);
  }, [tournament?.id]);

  const submitEntry = async (e: FormEvent) => {
    e.preventDefault();
    setEntryError('');
    setEntryNotice('');
    setReceiptCode('');
    // A live tournament re-entry uses only the song from the cancelled matchup.
    const reentryIds = tournament?.status === 'live' ? tournament.reentrySongIds || [] : null;
    const allowedSongs = reentryIds ? mySongs.filter((s) => reentryIds.includes(s.id)) : mySongs;
    const pickedSongId = allowedSongs.some((s) => String(s.id) === songId) ? songId : allowedSongs[0] ? String(allowedSongs[0].id) : '';
    if (!pickedSongId) {
      setEntryError('Pick one of your songs to enter.');
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ message: string; receiptCode?: string; tournament?: Tournament; checkoutUrl?: string }>(`/api/tournaments/${id}/enter`, {
        body: { songId: Number(pickedSongId), openGenre: isOpenGenreWeekend ? openGenreChoice : false, ...(isLocalTestMode(paymentMode) ? { cardNumber } : {}) },
      });
      if (goToCheckout(res)) return;
      setEntryNotice(res.message);
      setReceiptCode(res.receiptCode || '');
      const fresh = await api<{ tournament: Tournament }>(`/api/tournaments/${id}`);
      setTournament(fresh.tournament);
      await refresh();
    } catch (err) {
      setEntryError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <Trophy className="spin-slow" size={28} />
          <h1 className="display">LOADING TOURNAMENT…</h1>
        </div>
      </div>
    );
  }

  if (error || !tournament) {
    return (
      <div className="container page-narrow not-found">
        <Trophy size={40} />
        <span className="section-kicker">Tournament unavailable</span>
        <h1 className="display">WE COULD NOT OPEN THAT TOURNAMENT</h1>
        <p>{error || 'It may have been removed.'}</p>
        {needsReload && (
          <button type="button" className="btn btn-gold" onClick={() => window.location.reload()}>
            Reload page
          </button>
        )}
        <Link to="/tournaments" className="btn btn-ghost">
          <ArrowLeft size={17} /> All tournaments
        </Link>
      </div>
    );
  }

  const t = tournament;
  const isOpenGenreWeekend = !t.genre;
  const entrySongs = t.status === 'live' ? mySongs.filter((s) => (t.reentrySongIds || []).includes(s.id)) : mySongs;
  const entrySongValue = entrySongs.some((s) => String(s.id) === songId) ? songId : entrySongs[0] ? String(entrySongs[0].id) : '';
  const pickedSong = entrySongs.find((s) => String(s.id) === entrySongValue) || null;
  const canShowBracket = t.rounds.length > 0;

  return (
    <div className="container section stage2-page m3-page">
      <Link to="/tournaments" className="back-link">
        <ArrowLeft size={17} /> All tournaments
      </Link>

      <div className="m3-hero card">
        <div className="m3-hero-top">
          <span className={`status-pill ${t.status === 'live' ? 'open' : t.status === 'upcoming' ? 'pending' : t.status === 'finished' ? 'resolved' : 'dismissed'}`}>
            {t.status === 'live' ? 'BRACKET LIVE' : t.status.toUpperCase()}
          </span>
          {t.status === 'upcoming' && t.earlyAccessActive && (
            <span className="meta-chip gold-chip">
              <Crown size={13} /> Creator Pro early access
            </span>
          )}
          <span className="meta-chip">
            <Users size={13} /> {t.entriesCount}/{t.maxEntries} song{t.maxEntries === 1 ? '' : 's'}
          </span>
        </div>
        <h1 className="display m3-hero-title">{t.name}</h1>
        <p className="muted">{t.description}</p>
        <p className="m3-rule-line">{t.genreRule}</p>
        <div className="m3-hero-stats">
          <div>
            <small>Entry fee</small>
            <strong>{t.entryFeeCents > 0 ? formatCents(t.entryFeeCents) : 'Free'}</strong>
          </div>
          <div>
            <small>Prize pool (after card fees)</small>
            <strong>{formatCents(t.prizePoolCents)}</strong>
          </div>
          <div>
            <small>Platform cut ({t.platformFeePct}%)</small>
            <strong>{formatCents(t.platformFeeCents)}</strong>
          </div>
          <div>
            <small>{t.splitFinal ? 'Final split prize (first finalist)' : 'Champion prize (70% of what is left)'}</small>
            <strong>{formatCents(t.prizeFirstCents)}</strong>
          </div>
          <div>
            <small>{t.splitFinal ? 'Final split prize (second finalist)' : 'Runner-up prize (30% of what is left)'}</small>
            <strong>{formatCents(t.prizeSecondCents)}</strong>
          </div>
          <div>
            <small>{t.status === 'finished' ? 'Finished' : 'Starts'}</small>
            <strong>
              {new Date(t.status === 'finished' && t.finishedAt ? t.finishedAt : t.startsAt).toLocaleString([], {
                weekday: 'short',
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}
            </strong>
          </div>
        </div>
        <p className="muted small">{PRIZE_FORMULA}</p>
        <p className="muted small">{PRIZE_EXAMPLE}</p>
        <p className="muted small">{BRACKET_RULE}</p>
        <p className="muted small">{BATTLE_WINDOW_RULE}</p>
        <p className="muted small">{TIE_RULE}</p>
        <p className="muted small">{TOURNAMENT_VOTE_RULE}</p>
        <p className="muted small">
          <Link to="/pricing" className="text-link">
            See all pricing
          </Link>
        </p>
        {t.status === 'upcoming' && t.earlyAccessActive && t.earlyAccessUntil && (
          <div className="notice notice-gold">
            <CalendarClock size={15} />
            <span>
              Early access is open for Creator Pro members. Free creators can enter after{' '}
              {new Date(t.earlyAccessUntil).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.
            </span>
          </div>
        )}
        {t.status === 'upcoming' && (
          <p className="muted small">
            The bracket is made when {t.maxEntries} songs enter or when the start time arrives. Each match ends and the winner advances by itself.
          </p>
        )}
        {t.status === 'cancelled' && (
          <p className="notice notice-info">
            This tournament was cancelled at start time with 2 or fewer songs. Every entry fee is refunded in full.
          </p>
        )}
      </div>

      {t.status === 'finished' && (t.winner || t.splitFinal) && (
        <div className="card m3-champion-card">
          <div className="m3-champion-head">
            <Crown size={24} />
            <div>
              <span className="section-kicker">{t.splitFinal ? 'Final split' : 'Champion'}</span>
              <h2 className="display m3-champion-title">{t.splitFinal ? 'PRIZES SPLIT EQUALLY' : t.winner?.title}</h2>
              <p className="muted small">
                {t.splitFinal
                  ? 'The final stayed undecided after the replay. Both finalists share the combined champion and runner-up prizes.'
                  : `by ${t.winner?.creator?.name || 'Creator'} · ${t.winner?.genre || ''}${t.runnerUp ? ` · Runner-up: ${t.runnerUp.title} by ${t.runnerUp.creator?.name || 'Creator'}` : ''}`}
              </p>
            </div>
          </div>
          {t.awards.length > 0 && (
            <div className="m3-awards">
              <span className="section-kicker">
                <Trophy size={14} /> Prize payout records
              </span>
              {t.awards.map((a) => (
                <div key={a.id} className="m3-award-row">
                  <span>
                    <strong>
                      {a.label}: {a.userName}
                    </strong>{' '}
                    · “{a.songTitle}”
                  </span>
                  <strong>{formatCents(a.amountCents)}</strong>
                </div>
              ))}
              <p className="muted small">
                {t.splitFinal
                  ? `The combined champion and runner-up prizes were split equally after the ${t.platformFeePct}% platform cut of ${formatCents(t.platformFeeCents)}. Paid into creator wallets.`
                  : `Prize pool ${formatCents(t.prizePoolCents)} after card fees, minus the ${t.platformFeePct}% platform cut of ${formatCents(t.platformFeeCents)}. The champion got 70% of what was left, and the runner-up got 30%. Paid into creator wallets. Votes decided every battle.`}
              </p>
            </div>
          )}
        </div>
      )}

      {isAdmin && (t.status === 'upcoming' || (t.status === 'live' && t.canEnter)) && (
        <div className="notice notice-info">
          <Lock size={15} /> Admin accounts only run the site. Use a creator account to enter tournaments.
        </div>
      )}

      {!isAdmin && (t.status === 'upcoming' || (t.status === 'live' && t.canEnter)) && (
        <div className="card m3-entry-card">
          <span className="section-kicker">
            <Ticket size={14} /> {t.status === 'live' ? 'Enter again' : 'Enter this tournament'}
          </span>
          <h3 className="display m3-entry-title">{t.status === 'live' ? 'ENTER AGAIN TO RERUN THE MATCHUP' : 'PUT ONE SONG IN THE BRACKET'}</h3>
          {t.status === 'live' && (
            <p className="muted small">
              Your matchup was cancelled and your entry was refunded in full. Enter again with the same song to rerun the matchup. The matchup
              reruns only when both creators enter again.
            </p>
          )}

          {!user ? (
            <>
              <p className="muted">Log in as a creator to enter.</p>
              <Link to={`/login?next=/tournaments/${t.id}`} className="btn btn-gold">
                Log in <ArrowRight size={16} />
              </Link>
            </>
          ) : t.myEntry ? (
            <div className="notice notice-good" role="status">
              <Check size={16} /> You are in with “{t.myEntry.song?.title}” (seed {t.myEntry.seed}). Waiting for more songs or the start time.
            </div>
          ) : t.canEnter ? (
            <form className="m3-entry-form" onSubmit={submitEntry} noValidate>
              <label className="field">
                <span>Your song</span>
                <select value={entrySongValue} onChange={(e) => setSongId(e.target.value)} aria-label="Your song">
                  {entrySongs.length === 0 && <option value="">No active songs yet. Upload one first.</option>}
                  {entrySongs.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} · {s.genre}
                    </option>
                  ))}
                </select>
              </label>
              {isOpenGenreWeekend ? (
                <label className="m3-check-row">
                  <input type="checkbox" checked={openGenreChoice} onChange={(e) => setOpenGenreChoice(e.target.checked)} />
                  <span>
                    <strong>Optional: turn on Open Genre for this song.</strong> The tournament creator chose Open Genre for this tournament. Entering never forces Open Genre on your song; it only turns on if you tick this box.
                    {pickedSong?.openGenre ? ' Open Genre is already on for this song.' : ''}
                  </span>
                </label>
              ) : (
                <p className="muted small">
                  {t.genre} only. Pick a {t.genre} song. Same genre is the default, and Open Genre only happens when a tournament is created as an Open Genre tournament on purpose.
                </p>
              )}
              {localTest ? (
                <label className="field">
                  <span>
                    <CreditCard size={14} /> Test card number
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={cardNumber}
                    onChange={(e) => setCardNumber(e.target.value)}
                    placeholder={TEST_CARD}
                    autoComplete="off"
                    aria-label="Test card number"
                  />
                  <small className="field-hint">
                    Test mode only. 4242 4242 4242 4242 pays. 4000 0000 0000 0002 tests a failed payment. No real money moves.
                  </small>
                </label>
              ) : (
                t.entryFeeCents > 0 && <p className="field-hint">Secure checkout by Stripe. Cards are never stored on Song Face-Off.</p>
              )}
              <div className="m3-entry-actions">
                <button type="submit" className="btn btn-gold btn-lg" disabled={busy || !entrySongValue}>
                  <Ticket size={18} />{' '}
                  {busy
                    ? localTest
                      ? 'Sending test payment…'
                      : 'Opening secure checkout…'
                    : t.entryFeeCents > 0
                      ? `Enter for ${formatCents(t.entryFeeCents)}${localTest ? ' (test mode)' : ''}`
                      : 'Enter free'}
                </button>
              </div>
              {t.entryFeeCents > 0 && <PayLegalLinks />}
              {entryError && (
                <div className="form-error" role="alert">
                  {entryError}
                </div>
              )}
              {entryNotice && (
                <div className="notice notice-good" role="status">
                  <Check size={16} /> {entryNotice} {receiptCode ? `Receipt ${receiptCode}.` : ''}{' '}
                  <Link to="/wallet" className="text-link">
                    Open wallet
                  </Link>
                </div>
              )}
            </form>
          ) : (
            <div className="notice notice-info">
              <Lock size={15} /> {t.blockReason || 'You cannot enter this tournament right now.'}
              {t.earlyAccessActive && !t.viewerIsPro && (
                <>
                  {' '}
                  <Link to="/pro" className="text-link">
                    See Creator Pro
                  </Link>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {canShowBracket && (
        <section className="m3-block">
          <div className="section-head compact">
            <div>
              <span className="section-kicker">
                <Trophy size={14} /> Bracket
              </span>
              <h2 className="display section-title">ROAD TO THE FINAL</h2>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => load(true)}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
          <div className="m3-bracket">
            {t.rounds.map((round) => (
              <div key={round.round} className="m3-round">
                <h3 className="m3-round-title">{round.label}</h3>
                {round.matches.map((m) => (
                  <MatchCard key={m.id} match={m} roundLabel={round.label} />
                ))}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="m3-block">
        <div className="section-head compact">
          <div>
            <span className="section-kicker">
              <Users size={14} /> Entries
            </span>
            <h2 className="display section-title">SONGS IN THIS TOURNAMENT</h2>
          </div>
        </div>
        {t.entries.length ? (
          <div className="card m3-entries-list">
            {t.entries.map((e) => (
              <div key={e.id} className="m3-entry-row">
                <span className="m3-seed">#{e.seed}</span>
                {e.song && <SongCover coverUrl={e.song.coverUrl} title={e.song.title} genre={e.song.genre} size="xs" />}
                <span className="m3-entry-info">
                  <strong>{e.song?.title || 'Song'}</strong>
                  <small>
                    {e.userName} · {e.song?.genre}
                    {e.song?.openGenre ? ' · Open Genre on' : ''}
                  </small>
                </span>
                {e.song && (
                  <Link to={`/song/${e.song.id}`} className="text-link">
                    Song <ArrowRight size={13} />
                  </Link>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-state card">
            <Users size={26} />
            <h3>No songs yet</h3>
            <p>Be the first creator in the bracket.</p>
          </div>
        )}
      </section>

      <div className="notice notice-info">
        <Crown size={15} />
        <span>
          <strong>The stage rule:</strong> money buys stage, status, and access. It never buys votes or wins. Every bracket battle is a blind vote.
        </span>
      </div>
    </div>
  );
}
