import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, Clock, Globe2, Lock, RefreshCw, ShieldAlert, Swords, Trophy, X } from 'lucide-react';
import { api, errorMessage, formatCents, timeAgo } from '../api';
import { useAuth } from '../auth';
import { goToCheckout, isLocalTestMode, PayLegalLinks, usePaymentMode } from '../payments';
import SongCover from '../components/SongCover';
import type { Challenge } from '../types';

function SongChip({ song, label }: { song: Challenge['challengerSong']; label: string }) {
  if (!song) return null;
  return (
    <div className="challenge-song">
      <SongCover coverUrl={song.coverUrl || null} title={song.title} genre={song.genre || 'Open'} size="xs" />
      <span>
        <small>{label}</small>
        <strong>{song.title}</strong>
        <em>
          {song.genre} · {song.category}
          {song.openGenre ? ' · Open Genre' : ''}
        </em>
      </span>
    </div>
  );
}

export default function Challenges() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<{ incoming: Challenge[]; outgoing: Challenge[]; history: Challenge[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [payCard, setPayCard] = useState('4242 4242 4242 4242');
  const paymentMode = usePaymentMode();
  const localTest = isLocalTestMode(paymentMode);
  const [pricing, setPricing] = useState({ battleEntryCents: 500, hasFreeBattle: false });

  const load = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    try {
      const res = await api<{ incoming: Challenge[]; outgoing: Challenge[]; history: Challenge[] }>('/api/challenges');
      setData(res);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const loadPricing = useCallback(() => {
    api<{ battleEntryCents: number; hasFreeBattle?: boolean }>('/api/pricing')
      .then((res) => {
        if (res?.battleEntryCents) setPricing({ battleEntryCents: res.battleEntryCents, hasFreeBattle: !!res.hasFreeBattle });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadPricing();
  }, [loadPricing, user?.id]);

  const respond = async (c: Challenge, action: 'accept' | 'decline') => {
    setBusyId(c.id);
    setError('');
    setNotice('');
    try {
      const res = await api<{ challenge: Challenge; battle: { id: number } | null; message: string; checkoutUrl?: string }>(`/api/challenges/${c.id}/respond`, {
        body: { action, ...(action === 'accept' && isLocalTestMode(paymentMode) ? { cardNumber: payCard } : {}) },
      });
      if (goToCheckout(res)) return;
      if (res.battle) {
        navigate(`/battle/${res.battle.id}`);
        return;
      }
      setNotice(res.message || 'Request updated.');
      await load();
      loadPricing();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <Swords className="spin-slow" size={28} />
          <h1 className="display">LOADING CHALLENGES…</h1>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="container page-narrow upload-gate">
        <div className="card gate-card">
          <span className="gate-icon">
            <Lock size={26} />
          </span>
          <span className="section-kicker">Creator challenges</span>
          <h1 className="display">LOG IN TO SEE CHALLENGES</h1>
          <p>Challenge another creator to a blind battle. They accept or decline. The genre rule still applies unless both songs choose Open Genre.</p>
          <div className="gate-actions">
            <Link to="/login?next=%2Fchallenges" className="btn btn-gold btn-lg">
              Log in
            </Link>
            <Link to="/register" className="btn btn-outline btn-lg">
              Create account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const card = (c: Challenge, mode: 'incoming' | 'outgoing' | 'history') => {
    const isRematch = c.kind === 'rematch';
    const iAmChallenger = c.challenger?.id === user.id;
    const other = iAmChallenger ? c.challenged : c.challenger;
    return (
      <div key={`${mode}-${c.id}`} className={`card challenge-card ${c.status}`}>
        <div className="challenge-card-top">
          <span className="challenge-kind">
            {isRematch ? <RefreshCw size={14} /> : <Swords size={14} />} {isRematch ? 'Rematch request' : iAmChallenger ? 'Challenge sent' : 'Challenge received'}
          </span>
          <span className={`status-pill ${c.status}`}>{c.status}</span>
        </div>
        <div className="challenge-versus">
          <SongChip song={c.challengerSong} label={c.challenger?.name || 'Challenger'} />
          <span className="challenge-vs">VS</span>
          <SongChip song={c.challengedSong} label={c.challenged?.name || 'Challenged'} />
        </div>
        {c.message && <p className="challenge-message">“{c.message}”</p>}
        <div className="challenge-meta">
          <span>
            {c.genreRule.sameGenre ? (
              <>Same genre ({c.challengerSong?.genre})</>
            ) : c.genreRule.bothOpenGenre ? (
              <>
                <Globe2 size={13} /> Open Genre chosen by both
              </>
            ) : (
              <>Genre rule blocked</>
            )}
          </span>
          <span>
            <Clock size={13} /> {c.status === 'pending' ? `Expires ${new Date(c.expiresAt).toLocaleDateString()}` : `${c.resolvedAt ? timeAgo(c.resolvedAt) : timeAgo(c.createdAt)}`}
          </span>
        </div>
        {mode === 'incoming' && c.canRespond && user.role !== 'admin' && (
          <div className="challenge-actions">
            <button type="button" className="btn btn-gold" disabled={busyId === c.id} onClick={() => respond(c, 'accept')}>
              <Check size={17} /> {busyId === c.id ? 'Working…' : 'Accept battle'}
            </button>
            <button type="button" className="btn btn-ghost" disabled={busyId === c.id} onClick={() => respond(c, 'decline')}>
              <X size={17} /> Decline
            </button>
            {isRematch && c.battleId && (
              <Link to={`/battle/${c.battleId}`} className="text-link">
                Open battle room <ArrowRight size={14} />
              </Link>
            )}
          </div>
        )}
        {mode === 'outgoing' && (
          <div className="challenge-actions">
            <span className="muted small">
              Waiting for {other?.name || 'the other creator'} to accept or decline.
            </span>
            {isRematch && c.battleId && (
              <Link to={`/battle/${c.battleId}`} className="text-link">
                Open battle room <ArrowRight size={14} />
              </Link>
            )}
          </div>
        )}
        {mode === 'history' && c.acceptedBattleId && (
          <div className="challenge-actions">
            <Link to={`/battle/${c.acceptedBattleId}`} className="btn btn-outline btn-sm">
              <Trophy size={15} /> Go to battle
            </Link>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="container section stage2-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <Swords size={14} /> Challenges
          </span>
          <h2 className="display section-title">CALL OUT A CREATOR</h2>
        </div>
        <p className="section-sub">
          A creator challenges a creator. They accept or decline. Same genre by default. Cross-genre needs Open Genre chosen by both songs. Rematches work the same way: loser asks, winner accepts or declines.
        </p>
      </div>

      {error && (
        <div className="form-error" role="alert">
          <ShieldAlert size={16} /> {error}
        </div>
      )}
      {notice && <div className="notice notice-good">{notice}</div>}
      {user.role === 'admin' && (
        <div className="notice notice-info">
          <Lock size={15} /> Admin accounts only run the site. Use a creator account to send or accept challenges.
        </div>
      )}

      <section className="challenge-section">
        <h3 className="display challenge-section-title">INCOMING ({data?.incoming.length || 0})</h3>
        {user.role !== 'admin' && data?.incoming.some((c) => c.canRespond) && (
          <div className="card m3-entry-pay m3-challenge-pay">
            <p>
              {pricing.hasFreeBattle ? (
                <>
                  <strong>Your first regular battle is free.</strong> Accepting a challenge or rematch uses your free first battle. No card is needed.
                  After it, creators pay {formatCents(pricing.battleEntryCents)} per battle. Declining is free.{localTest ? ' Test mode only: no real money moves.' : ''}{' '}
                  <Link to="/pricing" className="text-link">
                    See all pricing
                  </Link>
                </>
              ) : (
                <>
                  <strong>Creators pay {formatCents(pricing.battleEntryCents)} per battle.</strong> Accepting a challenge or rematch charges the
                  battle entry. Declining is free.{localTest ? ' Test mode only: no real money moves.' : ''}{' '}
                  <Link to="/pricing" className="text-link">
                    See all pricing
                  </Link>
                </>
              )}
            </p>
            {!pricing.hasFreeBattle && (localTest ? (
              <label className="field">
                <span>Test card for accepting a battle</span>
                <input value={payCard} onChange={(e) => setPayCard(e.target.value)} inputMode="numeric" autoComplete="off" />
              </label>
            ) : (
              <p className="field-hint">Secure checkout by Stripe. Cards are never stored on Song Face-Off.</p>
            ))}
            <p className="field-hint">
              {pricing.hasFreeBattle
                ? 'Your free first battle never buys votes or wins.'
                : localTest
                  ? '4242 4242 4242 4242 pays. 4000 0000 0000 0002 tests a failed payment.'
                  : 'Money never buys votes or wins.'}
            </p>
            {!pricing.hasFreeBattle && <PayLegalLinks />}
          </div>
        )}
        {data?.incoming.length ? (
          <div className="challenge-grid">{data.incoming.map((c) => card(c, 'incoming'))}</div>
        ) : (
          <div className="empty-state card">
            <Swords size={26} />
            <h3>No incoming requests</h3>
            <p>When another creator challenges your song, or asks for a rematch, it lands here.</p>
          </div>
        )}
      </section>

      <section className="challenge-section">
        <h3 className="display challenge-section-title">SENT ({data?.outgoing.length || 0})</h3>
        {data?.outgoing.length ? (
          <div className="challenge-grid">{data.outgoing.map((c) => card(c, 'outgoing'))}</div>
        ) : (
          <div className="empty-state card">
            <Swords size={26} />
            <h3>No pending requests sent</h3>
            <p>{user.role === 'admin' ? 'Admin accounts cannot send challenges.' : 'Open a creator profile and tap Challenge to send one.'}</p>
            {user.role !== 'admin' && (
              <Link to="/leaderboards" className="btn btn-gold">
                Find creators <ArrowRight size={16} />
              </Link>
            )}
          </div>
        )}
      </section>

      <section className="challenge-section">
        <h3 className="display challenge-section-title">HISTORY</h3>
        {data?.history.length ? (
          <div className="challenge-grid">{data.history.map((c) => card(c, 'history'))}</div>
        ) : (
          <p className="muted">No challenge history yet.</p>
        )}
      </section>
    </div>
  );
}
