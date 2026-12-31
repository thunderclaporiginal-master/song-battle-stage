import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarClock, Crown, RefreshCw, Ticket, Trophy, Users } from '../components/icons';
import { api, errorMessage, formatCents } from '../api';
import PageArt from '../components/PageArt';
import { useAuth } from '../auth';
import { BATTLE_WINDOW_RULE, BRACKET_RULE, PAYOUT_PROCESS_RULE, PRIZE_FORMULA, QUORUM_RULE, TIE_RULE, TOURNAMENT_VOTE_RULE } from '../ruleCopy';
import type { Tournament } from '../types';

function startLabel(t: Tournament): string {
  if (t.status === 'live') return 'Bracket is live';
  if (t.status === 'finished') return 'Finished';
  if (t.status === 'cancelled') return 'Cancelled';
  return `Starts ${new Date(t.startsAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
}

function TournamentCard({ t }: { t: Tournament }) {
  return (
    <Link to={`/tournaments/${t.id}`} className="card card-hover m3-tournament-card">
      <div className="m3-card-top">
        <span className={`status-pill ${t.status === 'live' ? 'open' : t.status === 'upcoming' ? 'pending' : t.status === 'finished' ? 'resolved' : 'dismissed'}`}>
          {t.status === 'live' ? 'LIVE' : t.status.toUpperCase()}
        </span>
        <span className="meta-chip">
          <Users size={13} /> {t.entriesCount}/{t.maxEntries} song{t.maxEntries === 1 ? '' : 's'}
        </span>
      </div>
      <h3 className="display m3-card-title">{t.name}</h3>
      <p className="muted small m3-card-desc">{t.description || t.genreRule}</p>
      {t.status === 'finished' && t.winner && (
        <p className="m3-card-winner">
          <Trophy size={14} /> Champion: <strong>{t.winner.title}</strong> by {t.winner.creator?.name || 'Creator'}
          {t.hasCashPrize ? ` · ${formatCents(t.prizeCents)} prize funded by ${t.prizeFunder}` : ''}
        </p>
      )}
      <div className="m3-card-meta">
        <span>
          <Ticket size={14} /> Entry Free
        </span>
        <span>
          <Crown size={14} /> {t.hasCashPrize ? `${formatCents(t.prizeCents)} prize · funded by ${t.prizeFunder}` : 'No cash prize · Champion title, badge, and Hall of Fame spot'}
        </span>
        <span>
          <CalendarClock size={14} /> {startLabel(t)}
        </span>
      </div>
      <div className="m3-card-foot">
        <small>{t.genre ? `${t.genre} only` : 'Open Genre weekend · by choice'}</small>
        <span className="card-go">
          {t.status === 'upcoming' ? 'Enter or view' : 'View bracket'} <ArrowRight size={15} />
        </span>
      </div>
    </Link>
  );
}

export default function Tournaments() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await api<{ tournaments: Tournament[] }>('/api/tournaments');
      setTournaments(res.tournaments || []);
      setError('');
    } catch (err) {
      if (!quiet) setError(errorMessage(err));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const upcoming = tournaments.filter((t) => t.status === 'upcoming');
  const live = tournaments.filter((t) => t.status === 'live');
  const finished = tournaments.filter((t) => t.status === 'finished');

  return (
    <div className="container section stage2-page m3-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <Trophy size={14} /> Weekend tournament
          </span>
          <h2 className="display section-title">8 SONGS. ONE BRACKET.</h2>
        </div>
        <p className="section-sub">8 songs. One bracket. Fans vote every round. Entry is free.</p>
        <PageArt name="tournaments" />
      </div>

      <div className="notice notice-info">
        <Ticket size={15} />
        <span>
          Entry is free for everyone. No purchase is needed to enter or win. Creator Pro, Fan Pass, and paid spotlights give no tournament advantage. Join free to chat and vote.{' '}
          <Link to="/pricing" className="text-link">
            See all pricing
          </Link>
        </span>
      </div>

      <div className="notice notice-gold">
        <Trophy size={15} />
        <span>
          Entry is free. Each tournament shows its cash prize, who funds it, and the champion/runner-up split before you enter. With no cash
          prize, the winner gets the Champion title, a badge, and a Hall of Fame spot. Prizes use the wallet payout system after the 7-day hold.{' '}
          <Link to="/contest-rules" className="text-link">
            Full rules
          </Link>
        </span>
      </div>

      <details className="card closed-details">
        <summary>Prizes and tournament rules</summary>
        <p>
          The bracket starts when 8 songs enter or the start time arrives. Battles end and winners advance automatically.
        </p>
        <p>
          {PRIZE_FORMULA} {BRACKET_RULE} {QUORUM_RULE} {BATTLE_WINDOW_RULE} {TOURNAMENT_VOTE_RULE} {TIE_RULE}
        </p>
        <p>{PAYOUT_PROCESS_RULE}</p>
      </details>

      <div className="chip-row">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => load()}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <div className="m3-card-grid">
          {[0, 1].map((i) => (
            <div className="card skeleton-card" key={i}>
              <div className="skeleton skeleton-line wide" />
              <div className="skeleton skeleton-line" />
            </div>
          ))}
        </div>
      ) : (
        <>
          {live.length > 0 && (
            <section className="m3-block">
              <h3 className="display m3-block-title">LIVE BRACKETS</h3>
              <div className="m3-card-grid">
                {live.map((t) => (
                  <TournamentCard key={t.id} t={t} />
                ))}
              </div>
            </section>
          )}
          <section className="m3-block">
            <h3 className="display m3-block-title">OPEN FOR ENTRIES</h3>
            {upcoming.length ? (
              <div className="m3-card-grid">
                {upcoming.map((t) => (
                  <TournamentCard key={t.id} t={t} />
                ))}
              </div>
            ) : (
              <div className="empty-state card">
                <Trophy size={26} />
                <h3>No tournament is open right now</h3>
                <p>A new weekend tournament opens soon. Check back, or upload a song and start a battle.</p>
                <div className="empty-actions">
                  {!isAdmin && (
                    <Link to="/upload" className="btn btn-gold">
                      Upload a song
                    </Link>
                  )}
                  <Link to="/tonight" className="btn btn-outline">
                    See what's on tonight
                  </Link>
                </div>
              </div>
            )}
          </section>
          {finished.length > 0 && (
            <section className="m3-block">
              <h3 className="display m3-block-title">PAST WINNERS</h3>
              <div className="m3-card-grid">
                {finished.map((t) => (
                  <TournamentCard key={t.id} t={t} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
