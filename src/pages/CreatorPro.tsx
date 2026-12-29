import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Check,
  CreditCard,
  Crown,
  Lock,
  Megaphone,
  Palette,
  RefreshCw,
  Sparkles,
  Ticket,
  UploadCloud,
  Wallet as WalletIcon,
} from 'lucide-react';
import { api, cleanErrorMessage, errorMessage, formatCents } from '../api';
import PageArt from '../components/PageArt';
import { PLACEMENT_RULE, PRO_DISCLOSURE } from '../ruleCopy';
import { useAuth } from '../auth';
import { goToCheckout, isLocalTestMode, ManageSubscriptionButton, PayLegalLinks, usePaymentMode } from '../payments';

const TEST_CARD = '4242 4242 4242 4242';

interface Analytics {
  totals: {
    songs: number;
    plays: number;
    votes: number;
    wins: number;
    losses: number;
    winRate: number;
    followers: number;
    tipsCents: number;
    prizesCents: number;
    earningsCents: number;
    tournamentsEntered: number;
    storeSalesCents: number;
    storeSalesCount: number;
    shares: number;
    clicks: number;
    platformCutOnSalesCents: number;
  };
  songs: Array<{ id: number; title: string; genre: string; plays: number; votes: number; wins: number; losses: number; winRate: number; tipsCents: number; shares: number; clicks: number; salesCents: number }>;
  shares: { totalShares: number; totalClicks: number; byChannel: Record<string, { shares: number; clicks: number }>; trackedLinks: number };
  store: { salesCount: number; salesCents: number; platformCutCents: number };
  tournaments: Array<{ id: number; name: string; status: string; startsAt: string }>;
}

const BENEFITS = [
  { icon: <UploadCloud size={18} />, title: 'Up to 50 active songs', body: 'Free plan holds 5 active songs. Creator Pro holds 50.' },
  { icon: <Ticket size={18} />, title: '4 battle entries each month', body: 'Creator Pro includes 4 regular battle entries every month. Tournament entry is separate.' },
  { icon: <BarChart3 size={18} />, title: 'Creator analytics', body: 'Plays, votes, win rate, followers, tips, prizes, shares, clicks, store sales, and per-song numbers.' },
  { icon: <Palette size={18} />, title: 'Custom profile', body: 'Pick your profile color and add a tagline on your creator page.' },
  { icon: <BadgeCheck size={18} />, title: 'Verified badge', body: 'A verified badge shows next to your name on profiles, songs, and battle rooms.' },
  { icon: <Crown size={18} />, title: 'Early tournament access', body: 'Enter the weekend tournament before free creators while early access is open.' },
];

export default function CreatorPro() {
  const { user, loading: authLoading, refresh } = useAuth();
  const paymentMode = usePaymentMode();
  const localTest = isLocalTestMode(paymentMode);
  const [cardNumber, setCardNumber] = useState(TEST_CARD);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [receiptCode, setReceiptCode] = useState('');
  const [error, setError] = useState('');

  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState('');

  const loadAnalytics = useCallback(async () => {
    if (!user?.isPro && !user?.storeActive) {
      setAnalytics(null);
      return;
    }
    setAnalyticsLoading(true);
    setAnalyticsError('');
    try {
      const res = await api<Analytics>('/api/creator/analytics');
      setAnalytics(res);
    } catch (err) {
      setAnalyticsError(errorMessage(err));
    } finally {
      setAnalyticsLoading(false);
    }
  }, [user?.isPro, user?.storeActive, user?.id]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const subscribe = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    setReceiptCode('');
    try {
      const res = await api<{ message: string; receiptCode?: string; checkoutUrl?: string }>('/api/pro/checkout', {
        body: { ...(isLocalTestMode(paymentMode) ? { cardNumber } : {}) },
      });
      if (goToCheckout(res)) return;
      setNotice(res.message);
      setReceiptCode(res.receiptCode || '');
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (authLoading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <Sparkles className="spin-slow" size={28} />
          <h1 className="display">LOADING CREATOR PRO…</h1>
        </div>
      </div>
    );
  }

  const isPro = !!user?.isPro;
  const active = isPro || !!user?.storeActive;

  return (
    <div className="container section stage2-page m3-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <BadgeCheck size={14} /> Creator Pro
          </span>
          <h2 className="display section-title">MORE STAGE. SAME FAIR VOTES.</h2>
        </div>
        <p className="section-sub">
          Money never buys votes or wins. Join free to chat and vote.{localTest ? ' Test mode only: no real money moves.' : ''}{' '}
          <Link to="/pricing" className="text-link">
            See all pricing
          </Link>
        </p>
        <PageArt name="creator-pro" />
      </div>

      <div className={`card m3-plan-card ${isPro ? 'active' : ''}`}>
        <div className="m3-plan-head">
          <div>
            <span className="section-kicker">{isPro ? 'Your plan' : user ? 'Current plan' : 'Pricing'}</span>
            <h3 className="display m3-plan-title">{isPro ? 'CREATOR PRO' : user ? 'FREE PLAN' : 'CREATOR PRO'}</h3>
            <p className="muted small">
              {isPro
                ? `Active${user?.planRenewsAt ? ` until ${new Date(user.planRenewsAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}.`
                : !user
                  ? 'Log in to see your plan.'
                  : 'Free creators hold 5 active songs and enter tournaments after early access. Creator Pro adds more stage, status, and access.'}
            </p>
          </div>
          <div className="chip-row">
            <span className="meta-chip">$9.99 / month</span>
            {isPro && (
              <span className="mini-badge gold">
                <BadgeCheck size={13} /> VERIFIED
              </span>
            )}
          </div>
        </div>

        <ul className="m3-benefits">
          {BENEFITS.map((b) => (
            <li key={b.title}>
              <span className="m3-benefit-icon">{b.icon}</span>
              <span>
                <strong>{b.title}</strong>
                <small>{b.body}</small>
              </span>
            </li>
          ))}
        </ul>
        <p className="field-hint">{PRO_DISCLOSURE}</p>

        {!isPro ? (
          !user ? (
            <div className="m3-plan-actions">
              <Link to="/register" className="btn btn-gold btn-lg">
                Create an account <ArrowRight size={17} />
              </Link>
              <Link to="/login?next=/pro" className="btn btn-outline btn-lg">
                Log in to subscribe
              </Link>
            </div>
          ) : user.role === 'fan' ? (
            <div className="notice notice-gold">
              <Sparkles size={15} /> Creator Pro is for creator accounts. Switch to a creator account on{' '}
              <Link to="/me" className="text-link">
                My Stage
              </Link>{' '}
              first.
            </div>
          ) : user.role === 'admin' ? (
            <div className="notice notice-info">
              <Lock size={15} /> Admin accounts only run the site. Use a creator account to subscribe.
            </div>
          ) : (
            <form className="m3-pro-form" onSubmit={subscribe} noValidate>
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
                <p className="field-hint">Secure checkout by Stripe. Cards are never stored on Song Face-Off.</p>
              )}
              <button type="submit" className="btn btn-gold btn-lg" disabled={busy}>
                <BadgeCheck size={18} /> {busy ? 'Starting Creator Pro…' : `Subscribe${localTest ? ' (test mode)' : ''}`}
              </button>
              <PayLegalLinks />
            </form>
          )
        ) : (
          <div className="m3-plan-actions">
            <Link to="/me" className="btn btn-outline">
              Customize profile <ArrowRight size={15} />
            </Link>
            <Link to="/tournaments" className="btn btn-gold">
              Early tournament access <ArrowRight size={15} />
            </Link>
            <Link to="/wallet" className="btn btn-ghost">
              <WalletIcon size={15} /> Wallet
            </Link>
            <ManageSubscriptionButton returnTo="/pro" />
          </div>
        )}

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="notice notice-good" role="status">
            <Check size={16} /> {notice} {receiptCode ? `Receipt ${receiptCode}.` : ''}{' '}
            <Link to="/wallet" className="text-link">
              Open wallet
            </Link>
          </div>
        )}
      </div>

      <section className="m3-block">
        <div className="section-head compact">
          <div>
            <span className="section-kicker">
              <BarChart3 size={14} /> Creator analytics
            </span>
            <h2 className="display section-title">YOUR NUMBERS</h2>
          </div>
          {active && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={loadAnalytics}>
              <RefreshCw size={14} /> Refresh
            </button>
          )}
        </div>

        {!active ? (
          <div className="empty-state card">
            <Lock size={28} />
            <h3>Analytics are a Creator Pro or Artist Store feature</h3>
            <p>
              Subscribe to Creator Pro or add Artist Store to see plays, votes, win rate, followers, tips, prizes, shares, clicks, and store sales for
              every song. Artist Store is a separate add-on.{' '}
              <Link to="/pricing" className="text-link">
                See all pricing
              </Link>
            </p>
          </div>
        ) : analyticsLoading && !analytics ? (
          <div className="m3-stat-grid">
            {[0, 1, 2, 3].map((i) => (
              <div className="card skeleton-card" key={i}>
                <div className="skeleton skeleton-line wide" />
                <div className="skeleton skeleton-line" />
              </div>
            ))}
          </div>
        ) : analyticsError ? (
          <div className="form-error" role="alert">
            {analyticsError}
          </div>
        ) : analytics ? (
          <>
            <div className="m3-stat-grid">
              <div className="card m3-stat-card gold">
                <small>Plays</small>
                <strong>{analytics.totals.plays}</strong>
                <span>
                  {analytics.totals.songs} active song{analytics.totals.songs === 1 ? '' : 's'}
                </span>
              </div>
              <div className="card m3-stat-card">
                <small>Votes on your songs</small>
                <strong>{analytics.totals.votes}</strong>
                <span>Blind votes from fans</span>
              </div>
              <div className="card m3-stat-card">
                <small>Win rate</small>
                <strong>{analytics.totals.winRate}%</strong>
                <span>
                  {analytics.totals.wins} win{analytics.totals.wins === 1 ? '' : 's'} · {analytics.totals.losses} loss{analytics.totals.losses === 1 ? '' : 'es'}
                </span>
              </div>
              <div className="card m3-stat-card">
                <small>Followers</small>
                <strong>{analytics.totals.followers}</strong>
                <span>
                  {analytics.totals.tournamentsEntered} tournament{analytics.totals.tournamentsEntered === 1 ? '' : 's'} entered
                </span>
              </div>
              <div className="card m3-stat-card">
                <small>Tips (net)</small>
                <strong>{formatCents(analytics.totals.tipsCents)}</strong>
                <span>After the card fee and platform cut</span>
              </div>
              <div className="card m3-stat-card">
                <small>Prizes</small>
                <strong>{formatCents(analytics.totals.prizesCents)}</strong>
                <span>Earnings all time: {formatCents(analytics.totals.earningsCents)}</span>
              </div>
              <div className="card m3-stat-card">
                <small>Shares and clicks</small>
                <strong>{analytics.totals.shares} / {analytics.totals.clicks}</strong>
                <span>Tracked shares / clicks across your battles, songs, and profile</span>
              </div>
              <div className="card m3-stat-card">
                <small>Artist Store sales</small>
                <strong>{formatCents(analytics.totals.storeSalesCents)}</strong>
                <span>{analytics.totals.storeSalesCount} sale{analytics.totals.storeSalesCount === 1 ? '' : 's'} · {formatCents(analytics.totals.platformCutOnSalesCents)} platform cut</span>
              </div>
            </div>

            <div className="card m3-share-stats">
              <span className="section-kicker">Shares and clicks by channel</span>
              {Object.keys(analytics.shares.byChannel || {}).length === 0 ? (
                <p className="muted small">No tracked shares yet. Use Share on a battle, song, or artist profile.</p>
              ) : (
                <div className="m3-share-channel-list">
                  {Object.entries(analytics.shares.byChannel).map(([channel, stats]) => (
                    <div key={channel} className="m3-share-channel-row">
                      <strong>{channel === 'sms' ? 'Text' : channel === 'x' ? 'X' : channel.charAt(0).toUpperCase() + channel.slice(1)}</strong>
                      <span>{stats.shares} share{stats.shares === 1 ? '' : 's'}</span>
                      <span>{stats.clicks} click{stats.clicks === 1 ? '' : 's'}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card m3-table-card">
              <table className="m3-table m3-song-table">
                <thead>
                  <tr>
                    <th>Song</th>
                    <th>Genre</th>
                    <th>Plays</th>
                    <th>Votes</th>
                    <th>W–L</th>
                    <th>Win %</th>
                    <th>Shares</th>
                    <th>Clicks</th>
                    <th>Store sales</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.songs.map((sg) => (
                    <tr key={sg.id}>
                      <td data-label="Song">
                        <Link to={`/song/${sg.id}`} className="text-link">
                          {sg.title}
                        </Link>
                      </td>
                      <td data-label="Genre">{sg.genre}</td>
                      <td data-label="Plays">{sg.plays}</td>
                      <td data-label="Votes">{sg.votes}</td>
                      <td data-label="W–L">
                        {sg.wins}–{sg.losses}
                      </td>
                      <td data-label="Win %">{sg.winRate}%</td>
                      <td data-label="Shares">{sg.shares}</td>
                      <td data-label="Clicks">{sg.clicks}</td>
                      <td data-label="Store sales">{formatCents(sg.salesCents)}</td>
                    </tr>
                  ))}
                  {analytics.songs.length === 0 && (
                    <tr>
                      <td colSpan={9}>Upload a song to see numbers here.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </section>

      <div className="notice notice-info">
        <Megaphone size={15} />
        <span>
          <strong>Paid spotlight for creators:</strong> Paid spotlight is open to every creator. It is not part of Creator Pro. {PLACEMENT_RULE} Limit: one paid
          spotlight booking per song and one paid spotlight booking per battle. A second booking for the same song or the same battle is blocked. Paid
          spotlights cannot be booked after voting starts for that battle. A paid spotlight booked before voting starts may run during voting, but it cannot
          be renewed, stacked, extended, or replaced during that battle.{' '}
          <Link to="/pricing" className="text-link">
            See all pricing
          </Link>
        </span>
      </div>

      <div className="notice notice-gold">
        <Sparkles size={15} />
        <span>
          <strong>Fair stage promise:</strong> Creator Pro never changes votes, scores, rankings, or match results. It only adds stage, status, and
          access.
        </span>
      </div>
    </div>
  );
}
