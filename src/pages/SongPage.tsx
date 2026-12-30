import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Clock,
  CreditCard,
  Flag,
  Flame,
  Globe2,
  Headphones,
  History,
  Lock,
  Mic2,
  Play,
  Radio,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  UploadCloud,
} from '../components/icons';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { formatCents } from '../api';
import { goToCheckout, isLocalTestMode, PayLegalLinks, usePaymentMode } from '../payments';
import AudioPlayer from '../components/AudioPlayer';
import ShareMenu from '../components/ShareMenu';
import SongCover from '../components/SongCover';
import { PLACEMENT_RULE } from '../ruleCopy';
import type { Battle, QueueEntry, SongDetail } from '../types';
import { CATEGORY_META } from '../types';

const TEST_CARD = '4242 4242 4242 4242';
const PROMO_PACKAGES = [
  { key: 'feature_24h', label: 'Spotlight · 24 hours', cents: 499 },
  { key: 'feature_72h', label: 'Spotlight · 72 hours', cents: 999 },
  { key: 'prime_time', label: 'Prime Time spotlight · 72 hours', cents: 1499 },
];

interface Pricing {
  battleEntryCents: number;
  freeBattles?: number;
  hasFreeBattle?: boolean;
  creatorProCents: number;
  artistStoreCents: number;
  paymentMode: string;
}

export default function SongPage() {
  const { id } = useParams();
  const songId = Number(id);
  const [params] = useSearchParams();
  const uploaded = params.get('uploaded') === '1';
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const paymentMode = usePaymentMode();
  const localTest = isLocalTestMode(paymentMode);

  const [detail, setDetail] = useState<SongDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modeBusy, setModeBusy] = useState<string | null>(null);
  const [enterError, setEnterError] = useState('');
  const [enterNotice, setEnterNotice] = useState('');
  const [queue, setQueue] = useState<{ entries: QueueEntry[]; latestMatch: { battleId: number } | null }>({ entries: [], latestMatch: null });
  const [openGenreBusy, setOpenGenreBusy] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportType, setReportType] = useState('song');
  const [reportDetails, setReportDetails] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportMsg, setReportMsg] = useState('');
  const [reportErr, setReportErr] = useState('');
  const [pricing, setPricing] = useState<Pricing>({ battleEntryCents: 500, creatorProCents: 999, artistStoreCents: 499, paymentMode: 'test' });
  const [entryCard, setEntryCard] = useState(TEST_CARD);
  const [storeBuyCard, setStoreBuyCard] = useState(TEST_CARD);
  const [storeBuyBusy, setStoreBuyBusy] = useState(false);
  const [storeBuyError, setStoreBuyError] = useState('');
  const [storeBuyNotice, setStoreBuyNotice] = useState('');
  const [promoPkg, setPromoPkg] = useState('feature_24h');
  const [promoCard, setPromoCard] = useState(TEST_CARD);
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [promoNotice, setPromoNotice] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [theme, setTheme] = useState<{ key: string; title: string; description: string } | null>(null);
  const [tagTheme, setTagTheme] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await api<SongDetail>(`/api/songs/${songId}`);
      setDetail(res);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [songId]);

  const loadQueue = useCallback(async () => {
    if (!user) {
      setQueue({ entries: [], latestMatch: null });
      return;
    }
    try {
      const res = await api<{ entries: QueueEntry[]; latestMatch: { battleId: number } | null }>('/api/matchmaking/queue');
      setQueue({ entries: res.entries || [], latestMatch: res.latestMatch || null });
    } catch {
      // Queue status is non-critical while the song page loads.
    }
  }, [user]);

  const loadPricing = useCallback(() => {
    api<{ pricing: Pricing }>('/api/pricing')
      .then((res: any) => res?.battleEntryCents && setPricing(res))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadPricing();
  }, [loadPricing, user?.id]);

  useEffect(() => {
    let active = true;
    api<{ theme: { key: string; title: string; description: string } | null }>('/api/themes/current')
      .then((res) => {
        if (active) setTheme(res.theme || null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [songId]);

  useEffect(() => {
    setLoading(true);
    setEnterError('');
    setEnterNotice('');
    setReportMsg('');
    setReportErr('');
    setReportOpen(false);
    setDeleteOpen(false);
    setDeleteError('');
    load();
    loadQueue();
  }, [load, loadQueue]);

  useEffect(() => {
    if (!user || !detail?.isOwner) return;
    const t = window.setInterval(() => loadQueue(), 2500);
    return () => window.clearInterval(t);
  }, [user, detail?.isOwner, loadQueue]);

  const enterQueue = async (mode: 'quick' | 'open_war' | 'open_genre') => {
    if (!detail) return;
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(`/song/${songId}`)}`);
      return;
    }
    setModeBusy(mode);
    setEnterError('');
    setEnterNotice('');
    try {
      const res = await api<{ status: string; battleId?: number; battle?: Battle; message?: string; receiptCode?: string; checkoutUrl?: string }>('/api/matchmaking/enter', {
        body: { songId, mode, ...(theme && tagTheme ? { themeKey: theme.key } : {}), ...(isLocalTestMode(paymentMode) ? { cardNumber: entryCard } : {}) },
      });
      if (goToCheckout(res)) return;
      const battleId = res.battle?.id || res.battleId;
      if (battleId) {
        navigate(`/battle/${battleId}`);
        return;
      }
      setEnterNotice(res.message || 'You are in the matchmaking queue.');
      await loadQueue();
      loadPricing();
    } catch (err) {
      setEnterError(errorMessage(err));
    } finally {
      setModeBusy(null);
    }
  };

  const leaveQueue = async (queueId?: number) => {
    setModeBusy('cancel');
    setEnterError('');
    try {
      const res = await api<{ message?: string }>('/api/matchmaking/cancel', { body: queueId ? { queueId } : {} });
      setEnterNotice(res.message || 'You left the queue.');
      await loadQueue();
      loadPricing();
    } catch (err) {
      setEnterError(errorMessage(err));
    } finally {
      setModeBusy(null);
    }
  };

  const toggleOpenGenre = async () => {
    if (!detail) return;
    setOpenGenreBusy(true);
    setEnterError('');
    setEnterNotice('');
    try {
      const res = await api<{ song: { openGenre: boolean }; message: string }>(`/api/songs/${songId}`, {
        method: 'PATCH',
        body: { openGenre: !detail.song.openGenre },
      });
      setDetail((prev) => (prev ? { ...prev, song: { ...prev.song, openGenre: res.song.openGenre } } : prev));
      setEnterNotice(res.message);
    } catch (err) {
      setEnterError(errorMessage(err));
    } finally {
      setOpenGenreBusy(false);
    }
  };

  const buyStoreSong = async () => {
    setStoreBuyBusy(true);
    setStoreBuyError('');
    setStoreBuyNotice('');
    try {
      const res = await api<{ message: string; checkoutUrl?: string }>(`/api/store/songs/${songId}/buy`, {
        body: { ...(isLocalTestMode(paymentMode) ? { cardNumber: storeBuyCard } : {}) },
      });
      if (goToCheckout(res)) return;
      setStoreBuyNotice(res.message);
      await load();
    } catch (err) {
      setStoreBuyError(errorMessage(err));
    } finally {
      setStoreBuyBusy(false);
    }
  };

  const promoteSong = async () => {
    setPromoBusy(true);
    setPromoError('');
    setPromoNotice('');
    try {
      const res = await api<{ message: string; checkoutUrl?: string }>('/api/promotions', {
        body: { targetType: 'song', songId, package: promoPkg, ...(isLocalTestMode(paymentMode) ? { cardNumber: promoCard } : {}) },
      });
      if (goToCheckout(res)) return;
      setPromoNotice(res.message);
      await load();
    } catch (err) {
      setPromoError(errorMessage(err));
    } finally {
      setPromoBusy(false);
    }
  };

  const submitReport = async () => {
    if (!user) {
      navigate(`/login?next=${encodeURIComponent(`/song/${songId}`)}`);
      return;
    }
    setReportBusy(true);
    setReportErr('');
    setReportMsg('');
    const reasons: Record<string, string> = {
      song: 'Flagged song',
      genre: 'Genre cheating',
      category: 'Category cheating',
      copyright: 'Copyright claim',
    };
    try {
      const res = await api<{ message: string }>('/api/reports', {
        body: { targetType: reportType, targetId: songId, reason: reasons[reportType], details: reportDetails },
      });
      const message = res.message || 'Report sent for human review.';
      if (reportType === 'copyright') {
        // Pull the sale box right away after a copyright claim.
        await load();
      }
      setReportMsg(message);
      setReportDetails('');
    } catch (err) {
      setReportErr(errorMessage(err));
    } finally {
      setReportBusy(false);
    }
  };

  const deleteSong = async () => {
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await api(`/api/songs/${songId}`, { method: 'DELETE' });
      navigate('/me');
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <Sparkles className="spin-slow" size={28} />
          <h1 className="display">LOADING THE TRACK…</h1>
        </div>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="container page-narrow not-found">
        <ShieldAlert size={40} />
        <span className="section-kicker">Song unavailable</span>
        <h1 className="display">THIS TRACK IS NOT ON STAGE</h1>
        <p>{error || 'It may have been removed.'}</p>
        <Link to="/" className="btn btn-gold">
          <ArrowLeft size={17} /> Back to the stage
        </Link>
      </div>
    );
  }

  const { song, creator, liveBattleId, canEnterBattle, isOwner } = detail;
  const meta = song.category ? CATEGORY_META[song.category] : null;
  const totalBattles = (song.wins || 0) + (song.losses || 0);

  return (
    <div className="song-page">
      <div className="container song-top">
        <Link to="/" className="back-link">
          <ArrowLeft size={17} /> Back to the stage
        </Link>
      </div>

      {uploaded && (
        <div className="container">
          <div className="notice notice-good upload-success" role="status">
            <Sparkles size={17} />
            <span>
              <strong>Your song is on stage!</strong> Loudness normalized, duplicate scan passed, and metadata saved. Enter a blind battle to get your
              first votes.
            </span>
          </div>
        </div>
      )}

      {isOwner && song.status !== 'active' && (
        <div className="container">
          <div className="notice notice-error" role="alert">
            <ShieldAlert size={17} />
            <span>
              This song is not active on the public stage. {song.flagReason ? `Reason: ${song.flagReason}` : 'Contact our team if you have questions.'}
            </span>
          </div>
        </div>
      )}

      <div className="container song-layout">
        <div className="song-main">
          <div className="song-hero card">
            <div className="song-cover-wrap">
              <SongCover coverUrl={song.coverUrl} title={song.title} genre={song.genre} size="xl" />
              {song.explicit && <span className="explicit-badge">EXPLICIT</span>}
            </div>
            <div className="song-hero-info">
              <div className="tag-row">
                <span className="genre-tag">{song.genre}</span>
                {song.category && meta && (
                  <span className="category-pill" style={{ ['--cat' as any]: meta.color }}>
                    {song.category}
                  </span>
                )}
                {song.openGenre && (
                  <span className="open-genre-tag">
                    <Globe2 size={12} /> Open Genre
                  </span>
                )}
                {song.isPromoted && (
                  <span className="open-genre-tag m3-promo-pill">
                    <Sparkles size={12} /> {song.primeTime ? 'Paid spotlight · Prime Time' : 'Paid spotlight'}
                  </span>
                )}
                {!isOwner && liveBattleId && (
                  <span className="blind-tag">
                    <Radio size={12} /> Currently in a blind battle
                  </span>
                )}
              </div>
              <h1 className="display song-title">{song.title}</h1>
              {creator ? (
                <Link to={`/u/${creator.id}`} className="song-creator">
                  <span className="avatar-dot" style={{ background: creator.accentColor }}>
                    {creator.avatarUrl ? <img src={creator.avatarUrl} alt="" /> : creator.name.slice(0, 1)}
                  </span>
                  <span>
                    <strong>{creator.name}</strong>
                    <small>@{creator.handle}</small>
                  </span>
                  {(creator.publicBadges?.pro ?? creator.isPro) && <BadgeCheck size={17} className="verified-icon" />}
                </Link>
              ) : (
                <div className="song-creator song-creator-hidden">
                  <span className="avatar-dot">
                    <Lock size={15} />
                  </span>
                  <span>
                    <strong>Artist hidden</strong>
                    <small>Revealed when the live blind battle ends</small>
                  </span>
                </div>
              )}
              <AudioPlayer src={song.audioUrl} title={song.title} fallbackDuration={song.durationSec} variant="gold" onPlay={() => api(`/api/songs/${song.id}/play`, { body: {} }).catch(() => {})} />
              <div className="song-action-row">
                <ShareMenu
                  targetType="song"
                  targetId={song.id}
                  title={creator ? `${song.title} by ${creator.name} on Song Face-Off` : `${song.title} on Song Face-Off`}
                  label="Share song"
                />
              </div>
              {detail.owned && (
                <div className="notice notice-good">
                  <ShoppingBag size={15} /> You own this song. Your receipt is in your wallet.
                </div>
              )}
              {detail.store?.forSale && !detail.owned && !isOwner && !isAdmin && (
                <div className="card m3-store-buy">
                  <span className="section-kicker">
                    <ShoppingBag size={14} /> Artist Store
                  </span>
                  <strong>
                    Own this song for {formatCents(detail.store.priceCents || 0)}
                  </strong>
                  <p className="field-hint">
                    The artist keeps the sale money minus payment processor fees. No platform cut.{localTest ? ' Payment is test mode only. No real money moves.' : ''}
                  </p>
                  {storeBuyNotice && (
                    <div className="notice notice-good" role="status">
                      {storeBuyNotice}
                    </div>
                  )}
                  {storeBuyError && (
                    <div className="form-error" role="alert">
                      {storeBuyError}
                    </div>
                  )}
                  {!storeBuyNotice && (
                    <>
                      {localTest ? (
                        <>
                          <label className="field">
                            <span>Test card</span>
                            <input value={storeBuyCard} onChange={(e) => setStoreBuyCard(e.target.value)} inputMode="numeric" autoComplete="off" />
                          </label>
                          <p className="field-hint">4242 4242 4242 4242 pays. 4000 0000 0000 0002 tests a failed payment.</p>
                        </>
                      ) : (
                        <p className="field-hint">Secure checkout by Stripe. Cards are never stored on Song Face-Off.</p>
                      )}
                      <button type="button" className="btn btn-gold btn-block" onClick={buyStoreSong} disabled={storeBuyBusy}>
                        <CreditCard size={16} /> {storeBuyBusy ? 'Processing…' : `Pay ${formatCents(detail.store.priceCents || 0)}${localTest ? ' in test mode' : ''}`}
                      </button>
                      <PayLegalLinks />
                    </>
                  )}
                </div>
              )}
              {meta && (
                <p className="song-category-note">
                  <strong>{song.category}:</strong> {meta.blurb} <span>Category labels stay hidden in blind battles until you vote or the battle ends.</span>
                </p>
              )}
            </div>
          </div>

          <div className="song-stat-grid">
            <div className="stat-card card">
              <span className="stat-icon">
                <Trophy size={18} />
              </span>
              <strong>
                {song.wins || 0}–{song.losses || 0}
              </strong>
              <small>Win record{totalBattles ? ` · ${Math.round(((song.wins || 0) / totalBattles) * 100)}% win rate` : ' · no battles yet'}</small>
            </div>
            <div className="stat-card card">
              <span className="stat-icon">
                <Play size={18} />
              </span>
              <strong>{song.plays || 0}</strong>
              <small>{(song.plays || 0) === 1 ? 'Play' : 'Plays'}</small>
            </div>
            <div className="stat-card card">
              <span className="stat-icon">
                <Flame size={18} />
              </span>
              <strong>{song.votesTotal || 0}</strong>
              <small>Votes received in battles</small>
            </div>
            <div className="stat-card card">
              <span className="stat-icon">
                <Headphones size={18} />
              </span>
              <strong>
                {Math.floor(song.durationSec / 60)}:{String(Math.floor(song.durationSec % 60)).padStart(2, '0')}
              </strong>
              <small>Track length · loudness normalized</small>
            </div>
          </div>

          <div className="card lyrics-card">
            <div className="card-kicker">
              <Mic2 size={15} /> Lyrics
            </div>
            {song.lyrics ? (
              <p className="lyrics-text">{song.lyrics}</p>
            ) : (
              <p className="lyrics-empty">The creator did not add lyrics for this song.</p>
            )}
          </div>

          <div className="card lyrics-card battle-history-card">
            <div className="card-kicker">
              <History size={15} /> Battle history
            </div>
            {detail.history.length ? (
              <div className="history-list">
                {detail.history.map((h) => (
                  <Link key={h.id} to={`/battle/${h.id}`} className={`history-row ${h.isLive ? 'live' : h.won ? 'won' : 'lost'}`}>
                    <span className="history-result">
                      {h.isLive ? 'LIVE' : h.won ? 'WIN' : 'LOSS'}
                    </span>
                    <span className="history-info">
                      <strong>
                        {h.title} · vs {h.opponent.title}
                      </strong>
                      <small>
                        {h.modeLabel}
                        {h.battleGenre ? ` · ${h.battleGenre}` : ''}
                        {h.openGenreUsed ? ' · Open Genre' : ''}
                        {h.isLive
                          ? ` · in progress · ${Math.max(0, new Date(h.endsAt).getTime() - Date.now()) > 0 ? 'ends ' + new Date(h.endsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'finalizing'}`
                          : ` · ${h.myScore ?? 0}–${h.opponentScore ?? 0} vote${((h.myScore ?? 0) + (h.opponentScore ?? 0)) === 1 ? '' : 's'} · ${h.finishedAt ? new Date(h.finishedAt).toLocaleDateString() : 'finished'}`}
                      </small>
                      {h.matchReason && (
                        <em>
                          <Clock size={11} /> {h.matchReason}
                        </em>
                      )}
                    </span>
                    <ArrowRight size={16} />
                  </Link>
                ))}
              </div>
            ) : (
              <p className="lyrics-empty">No battles yet. Match this song to start its battle history.</p>
            )}
          </div>
        </div>

        <aside className="song-aside">
          <div className="card battle-cta-card">
            <span className="section-kicker">
              <Swords size={14} /> Genre-aware matchmaking
            </span>
            {liveBattleId ? (
              <>
                <h3>This song is live right now.</h3>
                <p>Artist names and the category label are hidden in the battle room. Listen, vote, and watch the reveal.</p>
                <Link to={`/battle/${liveBattleId}`} className="btn btn-gold btn-block btn-lg">
                  <Radio size={18} /> Go to the live battle
                </Link>
              </>
            ) : isOwner && isAdmin ? (
              <div className="notice notice-info">
                <ShieldAlert size={15} /> Admin accounts only run the site. Use a creator account to enter battles.
              </div>
            ) : isOwner && canEnterBattle ? (
              <>
                <h3>Choose your battle mode</h3>
                <p>
                  Same Genre keeps you in {song.genre}. Open War opens any category; it stays in {song.genre} unless this song chose Open Genre.
                  Open Genre mode lets this song fight any genre when both songs choose Open Genre.
                </p>
                <div className="open-genre-toggle-row">
                  <div>
                    <strong>Open Genre {song.openGenre ? 'is ON for this song' : 'is off for this song'}</strong>
                    <small>
                      {song.openGenre
                        ? 'Open Genre is a choice. This song can meet another Open Genre song from any genre.'
                        : `By default this song only battles ${song.genre}. Turn Open Genre on only if you want to fight any genre.`}
                    </small>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${song.openGenre ? 'btn-gold' : 'btn-outline'}`}
                    onClick={toggleOpenGenre}
                    disabled={openGenreBusy}
                  >
                    {openGenreBusy ? 'Saving…' : song.openGenre ? 'Turn off' : 'Turn on'}
                  </button>
                </div>
                {enterError && (
                  <div className="form-error" role="alert">
                    {enterError}
                  </div>
                )}
                {enterNotice && (
                  <div className="notice notice-good" role="status">
                    {enterNotice}
                  </div>
                )}
                {queue.entries.length > 0 ? (
                  <div className="queue-box">
                    {queue.entries.map((q) => (
                      <div key={q.queueId} className="queue-row">
                        <span>
                          <strong>{q.modeLabel}</strong> · {q.songTitle}
                        </span>
                        <small>
                          Waiting · position {q.position} of {q.totalWaiting}
                        </small>
                      </div>
                    ))}
                    <p className="cta-fine">
                      We match same genre first, then category when possible, then win record and recent activity. A new song is not fed to a champion.
                    </p>
                    <button
                      type="button"
                      className="btn btn-ghost btn-block"
                      onClick={() => leaveQueue(queue.entries[0]?.queueId)}
                      disabled={modeBusy === 'cancel'}
                    >
                      {modeBusy === 'cancel' ? 'Leaving…' : 'Leave queue'}
                    </button>
                  </div>
                ) : (
                  <>
                  <div className="m3-entry-pay">
                    {pricing.hasFreeBattle ? (
                      <>
                        <p>
                          <strong>Your first regular battle is free.</strong> No card is needed for this battle. Then{' '}
                          {formatCents(pricing.battleEntryCents)} per battle. Fans join free to chat and vote.{localTest ? ' Test mode only: no real money moves.' : ''}{' '}
                          <Link to="/pricing" className="text-link">See all pricing</Link>
                        </p>
                        <p className="field-hint">
                          Leaving the queue before a match gives your free first battle back. A free battle never buys votes or wins.
                        </p>
                      </>
                    ) : (
                      <>
                        <p>
                          <strong>Creators pay {formatCents(pricing.battleEntryCents)} per battle.</strong> Fans join free to chat and vote.{localTest ? ' Test mode only: no real money moves.' : ''}
                        </p>
                        {localTest ? (
                          <label className="field">
                            <span>Test card for battle entry</span>
                            <input value={entryCard} onChange={(e) => setEntryCard(e.target.value)} inputMode="numeric" autoComplete="off" />
                          </label>
                        ) : (
                          <p className="field-hint">Secure checkout by Stripe. Cards are never stored on Song Face-Off.</p>
                        )}
                        <p className="field-hint">
                          {localTest
                            ? '4242 4242 4242 4242 pays. 4000 0000 0000 0002 tests a failed payment. Leaving the queue before a match refunds the entry.'
                            : 'Leaving the queue before a match refunds the entry.'}
                        </p>
                        <PayLegalLinks />
                      </>
                    )}
                  </div>
                  {theme && (
                    <label className="field" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 10 }}>
                      <input type="checkbox" checked={tagTheme} onChange={(e) => setTagTheme(e.target.checked)} />
                      <span>
                        <strong>Tag for this week's theme: {theme.title}</strong>
                        <small className="field-hint">
                          {theme.description ? `${theme.description} ` : ''}Win a themed battle to earn this week's theme badge. The theme never changes voting rules, matching or prices.
                        </small>
                      </span>
                    </label>
                  )}
                  <div className="match-mode-grid">
                    <button type="button" className="match-mode-btn" onClick={() => enterQueue('quick')} disabled={!!modeBusy}>
                      <strong>
                        <Swords size={16} /> Same Genre
                      </strong>
                      <small>{song.genre} songs only. Same category picked first when possible.</small>
                      <span>{modeBusy === 'quick' ? 'Finding…' : 'Find opponent'}</span>
                    </button>
                    <button type="button" className="match-mode-btn" onClick={() => enterQueue('open_war')} disabled={!!modeBusy}>
                      <strong>
                        <Flame size={16} /> Open War
                      </strong>
                      <small>Any category. Same genre unless this song chose Open Genre.</small>
                      <span>{modeBusy === 'open_war' ? 'Finding…' : 'Find opponent'}</span>
                    </button>
                    <button
                      type="button"
                      className={`match-mode-btn ${!song.openGenre ? 'needs-open' : ''}`}
                      onClick={() => enterQueue('open_genre')}
                      disabled={!!modeBusy || !song.openGenre}
                    >
                      <strong>
                        <Globe2 size={16} /> Open Genre
                      </strong>
                      <small>
                        {song.openGenre
                          ? 'Fight any genre. Both songs must choose Open Genre.'
                          : 'Turn on Open Genre above to unlock this mode.'}
                      </small>
                      <span>{modeBusy === 'open_genre' ? 'Finding…' : song.openGenre ? 'Find opponent' : 'Locked'}</span>
                    </button>
                  </div>
                  </>
                )}
                <p className="cta-fine">You cannot chat in your own blind battle until the reveal. The crowd decides the rest.</p>
              </>
            ) : isOwner && song.status !== 'active' ? (
              <>
                <h3>This song is off stage.</h3>
                <p>Inactive songs cannot enter battles. Contact our team if you believe this is a mistake.</p>
                <Link to="/me" className="btn btn-outline btn-block">
                  Back to My Stage
                </Link>
              </>
            ) : (
              <>
                <h3>Think you can call it?</h3>
                <p>This song is not in a live battle right now. Jump into another room and listen blind.</p>
                <Link to="/#live-battles" className="btn btn-gold btn-block btn-lg">
                  <Radio size={18} /> Find a live battle
                </Link>
              </>
            )}
          </div>

          {creator ? (
            <div className="card creator-mini-card">
              <span className="section-kicker">About the creator</span>
              <Link to={`/u/${creator.id}`} className="creator-mini-head">
                <span className="creator-mini-avatar" style={{ background: `linear-gradient(135deg, ${creator.accentColor}, #2a1535)` }}>
                  {creator.avatarUrl ? <img src={creator.avatarUrl} alt="" /> : creator.name.slice(0, 1)}
                </span>
                <span>
                  <strong>
                    {creator.name} {(creator.publicBadges?.pro ?? creator.isPro) && <BadgeCheck size={15} className="verified-icon" />}
                  </strong>
                  <small>
                    @{creator.handle} · {creator.songsCount} song{creator.songsCount === 1 ? '' : 's'}
                  </small>
                </span>
              </Link>
              <p>{creator.bio || 'This creator has not written a bio yet.'}</p>
              <Link to={`/u/${creator.id}`} className="btn btn-outline btn-block">
                View creator profile <ArrowRight size={16} />
              </Link>
            </div>
          ) : (
            <div className="card creator-mini-card">
              <span className="section-kicker">About the creator</span>
              <p>
                This song is in a live blind battle right now. The artist name and category label stay hidden until the battle ends. Listen, vote in
                the battle room, and watch the reveal.
              </p>
            </div>
          )}

          {isOwner && !isAdmin && (
            <Link to="/upload" className="card quick-link-card">
              <UploadCloud size={20} />
              <span>
                <strong>Upload another song</strong>
                <small>More entries, more shots at the crowd.</small>
              </span>
              <ArrowRight size={17} />
            </Link>
          )}

          {isOwner && song.status !== 'deleted' && (
            <div className="card aside-card delete-song-card">
              <span className="section-kicker">
                <Trash2 size={14} /> Delete this song
              </span>
              {!deleteOpen ? (
                <>
                  <p className="muted small">Delete your uploaded song. It leaves the stage and your upload slot is free. Past battle history stays.</p>
                  <button
                    type="button"
                    className="btn btn-ghost btn-block btn-sm"
                    onClick={() => {
                      setDeleteError('');
                      setDeleteOpen(true);
                    }}
                  >
                    <Trash2 size={15} /> Delete song
                  </button>
                </>
              ) : (
                <>
                  <p>
                    <strong>Delete “{song.title}”?</strong>
                  </p>
                  <p className="muted small">It will be removed from the stage right away. This cannot be undone.</p>
                  {deleteError && (
                    <div className="form-error" role="alert">
                      {deleteError}
                    </div>
                  )}
                  <div className="report-actions">
                    <button type="button" className="btn btn-red btn-sm" onClick={deleteSong} disabled={deleteBusy}>
                      {deleteBusy ? 'Deleting…' : 'Yes, delete song'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDeleteOpen(false)} disabled={deleteBusy}>
                      Cancel
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {isOwner && song.status === 'active' && !isAdmin && (
            <div className="card aside-card m3-promo-card">
              <span className="section-kicker">
                <Sparkles size={14} /> Paid spotlight
              </span>
              <p className="muted small">
                {PLACEMENT_RULE}{localTest ? ' Test mode only: no real money moves.' : ''}
              </p>
              {song.isPromoted && (
                <p className="field-hint">
                  Spotlight is on until {new Date(song.promotedUntil || Date.now()).toLocaleString()}.
                </p>
              )}
              <div className="m3-pkg-list">
                {PROMO_PACKAGES.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    className={`m3-pkg-btn ${promoPkg === p.key ? 'active' : ''}`}
                    onClick={() => setPromoPkg(p.key)}
                    disabled={promoBusy}
                  >
                    <span>{p.label}</span>
                    <strong>{formatCents(p.cents)}</strong>
                  </button>
                ))}
              </div>
              {localTest ? (
                <label className="field">
                  <span>Test card</span>
                  <input value={promoCard} onChange={(e) => setPromoCard(e.target.value)} inputMode="numeric" autoComplete="off" />
                </label>
              ) : (
                <p className="field-hint">Secure checkout by Stripe. Cards are never stored on Song Face-Off.</p>
              )}
              {promoNotice && (
                <div className="notice notice-good" role="status">
                  {promoNotice}
                </div>
              )}
              {promoError && (
                <div className="form-error" role="alert">
                  {promoError}
                </div>
              )}
              <button type="button" className="btn btn-gold btn-block" onClick={promoteSong} disabled={promoBusy}>
                <Sparkles size={16} /> {promoBusy ? 'Processing…' : `Buy spotlight for ${formatCents(PROMO_PACKAGES.find((p) => p.key === promoPkg)?.cents || 499)}`}
              </button>
              <PayLegalLinks />
              {localTest && <p className="field-hint">4242 4242 4242 4242 pays. 4000 0000 0000 0002 tests a failed payment.</p>}
            </div>
          )}

          {!isOwner && (
            <div className="card aside-card report-card">
              <span className="section-kicker">
                <Flag size={14} /> Report this song
              </span>
              {!user ? (
                <>
                  <p className="muted small">Log in to flag a song, category cheating, genre cheating, or a copyright claim for human review.</p>
                  <button type="button" className="btn btn-ghost btn-block btn-sm" onClick={() => navigate(`/login?next=${encodeURIComponent(`/song/${songId}`)}`)}>
                    Log in to report
                  </button>
                </>
              ) : !reportOpen ? (
                <>
                  <p className="muted small">Reports go to a human review queue. A first report never auto-bans. Example: a Country song uploaded as Trap to dodge competition.</p>
                  <button type="button" className="btn btn-ghost btn-block btn-sm" onClick={() => setReportOpen(true)}>
                    <Flag size={15} /> Open report form
                  </button>
                </>
              ) : (
                <div className="report-form">
                  <label className="field">
                    <span>What are you reporting?</span>
                    <select value={reportType} onChange={(e) => setReportType(e.target.value)}>
                      <option value="song">Flagged song</option>
                      <option value="genre">Genre cheating</option>
                      <option value="category">Category cheating</option>
                      <option value="copyright">Copyright claim</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Details <em>optional</em></span>
                    <textarea
                      rows={3}
                      value={reportDetails}
                      onChange={(e) => setReportDetails(e.target.value)}
                      maxLength={1000}
                      placeholder="Tell the moderator what to check."
                    />
                  </label>
                  {reportErr && (
                    <div className="form-error" role="alert">
                      {reportErr}
                    </div>
                  )}
                  {reportMsg && (
                    <div className="notice notice-good" role="status">
                      {reportMsg}
                    </div>
                  )}
                  <div className="report-actions">
                    <button type="button" className="btn btn-gold btn-sm" onClick={submitReport} disabled={reportBusy}>
                      {reportBusy ? 'Sending…' : 'Send for human review'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReportOpen(false)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
