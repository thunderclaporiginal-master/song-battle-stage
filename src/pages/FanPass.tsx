import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BadgeCheck, Check, CreditCard, Sparkles, Target, Trophy } from 'lucide-react';
import { api, errorMessage, formatCents } from '../api';
import { useAuth } from '../auth';
import { goToCheckout, isLocalTestMode, ManageSubscriptionButton, PayLegalLinks, usePaymentMode } from '../payments';
import ChatPanel from '../components/ChatPanel';
import PageArt from '../components/PageArt';
import { FANPASS_RULE, PREDICTION_POINTS_RULE, VOTE_RULE } from '../ruleCopy';

const TEST_CARD = '4242 4242 4242 4242';

interface Perk {
  key: string;
  title: string;
  body: string;
}

interface FinalsBattle {
  id: number;
  title: string;
  status: string;
  modeLabel: string;
  endsAt: string;
  totalVotes: number;
  canVote: boolean;
  voteBlockReason: string | null;
  requiresFanPass: boolean;
  songA: { id: number; title: string; coverUrl: string | null };
  songB: { id: number; title: string; coverUrl: string | null };
  winnerSongId: number | null;
}

interface PredictionBattle {
  id: number;
  title: string;
  modeLabel: string;
  requiresFanPass: boolean;
  endsAt: string;
  songA: { id: number; title: string; coverUrl: string | null };
  songB: { id: number; title: string; coverUrl: string | null };
  viewerVote: { songId: number } | null;
  viewerPrediction: { songId: number; correct: boolean | null } | null;
  canPredict: boolean;
  blockReason: string | null;
}

interface FanPassData {
  active: boolean;
  until: string | null;
  priceCents: number;
  days: number;
  paymentMode: string;
  adsHidden: boolean;
  fairness: string;
  perks: Perk[];
  finals: FinalsBattle[];
  predictionGame: {
    battles: PredictionBattle[];
    correct: number;
    total: number;
    accuracy: number;
    bestEarPoints: number;
    bestEarCorrect: number;
    bestEarTotal: number;
  };
  lounge: { roomType: string; roomId: number; name: string; open: boolean; lockedMessage: string };
}

function dateText(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function songTitle(b: PredictionBattle | FinalsBattle, songId: number | null | undefined): string {
  if (songId === b.songA.id) return b.songA.title;
  if (songId === b.songB.id) return b.songB.title;
  return 'No pick yet';
}

export default function FanPass() {
  const { user, refresh } = useAuth();
  const paymentMode = usePaymentMode();
  const localTest = isLocalTestMode(paymentMode);
  const [data, setData] = useState<FanPassData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cardNumber, setCardNumber] = useState(TEST_CARD);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [receiptCode, setReceiptCode] = useState('');
  const [predictBusy, setPredictBusy] = useState('');
  const [predictNote, setPredictNote] = useState('');
  const [predictError, setPredictError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api<FanPassData>('/api/fan-pass');
      setData(res);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, user?.id, user?.hasFanPass]);

  const subscribe = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    setError('');
    setNotice('');
    setReceiptCode('');
    try {
      const res = await api<{ message: string; receiptCode?: string; checkoutUrl?: string }>('/api/fan-pass/subscribe', {
        body: { ...(isLocalTestMode(paymentMode) ? { cardNumber } : {}) },
      });
      if (goToCheckout(res)) return;
      setNotice(res.message);
      setReceiptCode(res.receiptCode || '');
      await refresh();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const predict = async (battleId: number, songId: number) => {
    setPredictBusy(`${battleId}:${songId}`);
    setPredictError('');
    setPredictNote('');
    try {
      const res = await api<{ message?: string }>(`/api/battles/${battleId}/predict`, { body: { songId } });
      setPredictNote(res.message || 'Prediction saved. Voting and the reveal stay blind until the battle ends.');
      await load();
    } catch (err) {
      setPredictError(errorMessage(err));
    } finally {
      setPredictBusy('');
    }
  };

  if (loading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <Sparkles size={28} />
          <h1 className="display">LOADING FAN PASS…</h1>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="container page-narrow gate-card card">
        <h1 className="display">FAN PASS IS NOT AVAILABLE RIGHT NOW</h1>
        <p>{error || 'Try again in a moment.'}</p>
      </div>
    );
  }

  const price = formatCents(data.priceCents);

  return (
    <div className="m3-page stage4-page fanpass-page">
      <div className="container">
        <div className="section-head compact">
          <div>
            <span className="section-kicker">
              <Sparkles size={14} /> Monthly fan plan
            </span>
            <h1 className="display section-title">FAN PASS</h1>
          </div>
          <p className="section-sub">
            Extra perks for fans. Voting is always free.{localTest ? ' Test mode only: no real money moves.' : ''} {FANPASS_RULE}{' '}
            <Link to="/pricing" className="text-link">
              See all pricing
            </Link>
          </p>
          <PageArt name="fan-pass" />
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

        <div className="stage4-grid fanpass-top">
          <section className="card m3-plan-card fanpass-plan">
            <div className="m3-plan-head">
              <span className="section-kicker">
                <BadgeCheck size={14} /> Fan Pass
              </span>
              <h2 className="display m3-plan-title">FAN PASS · {price} / month</h2>
              {data.active && user?.hasFanPass ? (
                <span className="meta-chip gold-chip">
                  <Check size={13} /> Active until {dateText(data.until)}
                </span>
              ) : (
                <span className="meta-chip">Not active</span>
              )}
            </div>
            <p className="muted small">Renews monthly until you cancel. Cancel any time before renewal.</p>
            <ul className="m3-benefits">
              {data.perks.map((perk) => (
                <li key={perk.key}>
                  <span className="m3-benefit-icon">
                    <Check size={15} />
                  </span>
                  <div>
                    <strong>{perk.title}</strong>
                    <small>{perk.body}</small>
                  </div>
                </li>
              ))}
            </ul>
            {user && data.active ? (
              <>
                <div className="notice notice-gold">
                  <BadgeCheck size={15} /> Your PASS badge is on. Private Fan Lounge is open. Finals Night predictions are open for you. Finals Night voting stays free for every verified account.
                </div>
                <div className="m3-plan-actions">
                  <ManageSubscriptionButton returnTo="/fan-pass" />
                </div>
              </>
            ) : user?.role === 'admin' ? (
              <div className="notice notice-info">
                Admin accounts only run the site. Use a fan account to get Fan Pass.
              </div>
            ) : user ? (
              <form className="m3-pro-form" onSubmit={subscribe} noValidate>
                {localTest ? (
                  <label className="field">
                    <span>Test card number</span>
                    <input
                      value={cardNumber}
                      onChange={(e) => setCardNumber(e.target.value)}
                      inputMode="numeric"
                      autoComplete="cc-number"
                      placeholder={TEST_CARD}
                    />
                  </label>
                ) : (
                  <p className="field-hint">Secure checkout by Stripe. Cards are never stored on Song Face-Off.</p>
                )}
                <button type="submit" className="btn btn-gold btn-block" disabled={busy}>
                  <CreditCard size={16} /> {busy ? 'Starting Fan Pass…' : `Get Fan Pass${localTest ? ' (test mode)' : ''}`}
                </button>
                <PayLegalLinks />
                <p className="field-hint">
                  {localTest ? 'Test mode only. 4242 4242 4242 4242 pays. 4000 0000 0000 0002 tests a failed payment. No real money moves. ' : ''}Your pass lasts{' '}
                  {data.days} day{data.days === 1 ? '' : 's'}.
                </p>
              </form>
            ) : (
              <div className="m3-plan-actions">
                <Link to="/login" className="btn btn-gold">
                  Log in to get Fan Pass <ArrowRight size={15} />
                </Link>
                <Link to="/register" className="btn btn-ghost">
                  Create a free account
                </Link>
              </div>
            )}
            <div className="stage4-rule-line">
              <strong>Fair play rule:</strong> {data.fairness} Voting and chat stay free for every verified account.
            </div>
          </section>

          <div className="stage4-stack">
            <section className="card stage4-card">
              <div className="section-kicker">
                <Target size={14} /> Prediction game
              </div>
              <h2 className="display stage4-card-title">CALL IT BEFORE YOU VOTE</h2>
              <div className="m3-stat-grid stage4-stats">
                <div className="m3-stat-card">
                  <strong>{data.predictionGame.correct}/{data.predictionGame.total}</strong>
                  <span>Correct calls</span>
                </div>
                <div className="m3-stat-card">
                  <strong>{data.predictionGame.accuracy}%</strong>
                  <span>Accuracy</span>
                </div>
                <div className="m3-stat-card">
                  <strong>{data.predictionGame.bestEarPoints}</strong>
                  <span>Best Ear points</span>
                </div>
              </div>
              {predictError && (
                <div className="notice notice-bad" role="alert">
                  {predictError}
                </div>
              )}
              {predictNote && (
                <div className="notice notice-good" role="status">
                  <Check size={15} /> {predictNote}
                </div>
              )}
              {data.predictionGame.battles.length === 0 ? (
                <p className="muted">No live battles to predict right now. Come back when a battle is live.</p>
              ) : (
                <div className="stage4-list">
                  {data.predictionGame.battles.map((b) => (
                    <div key={b.id} className="stage4-row">
                      <div className="stage4-row-head">
                        <Link to={`/battle/${b.id}`} className="stage4-row-title">
                          {b.title}
                        </Link>
                        <span className="meta-chip">{b.modeLabel}</span>
                      </div>
                      {b.viewerPrediction ? (
                        <p className="muted small">
                          Your call: <strong>{songTitle(b, b.viewerPrediction.songId)}</strong>
                          {b.viewerPrediction.correct === null ? ' · waiting for the reveal' : b.viewerPrediction.correct ? ' · correct' : ' · missed'}
                        </p>
                      ) : b.canPredict ? (
                        <div className="m3-pay-row stage4-predict-row">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={predictBusy === `${b.id}:${b.songA.id}`}
                            onClick={() => predict(b.id, b.songA.id)}
                          >
                            Call {b.songA.title}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={predictBusy === `${b.id}:${b.songB.id}`}
                            onClick={() => predict(b.id, b.songB.id)}
                          >
                            Call {b.songB.title}
                          </button>
                        </div>
                      ) : (
                        <p className="muted small">{b.blockReason || 'Predictions are closed for this battle.'}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <p className="field-hint">
                {PREDICTION_POINTS_RULE} Predictions are just for fun and Best Ear status. They never change votes or results. Predictions close once you
                vote.
              </p>
            </section>

            <section className="card stage4-card">
              <div className="section-kicker">
                <Trophy size={14} /> Finals access
              </div>
              <h2 className="display stage4-card-title">FINALS NIGHT</h2>
              <p className="muted small">
                Finals Night voting is free for every verified account, with no vote gate and no extra vote weight. Fan Pass adds Finals Night
                predictions only. Regular battles stay free to vote and predict.
              </p>
              {data.finals.length === 0 ? (
                <p className="muted">No Finals Night battle is open right now. Finals Night opens when the stage opens it.</p>
              ) : (
                <div className="stage4-list">
                  {data.finals.map((b) => (
                    <div key={b.id} className="stage4-row">
                      <div className="stage4-row-head">
                        <Link to={`/battle/${b.id}`} className="stage4-row-title">
                          {b.title}
                        </Link>
                        <span className={`meta-chip ${b.status === 'live' ? 'gold-chip' : ''}`}>{b.status === 'live' ? 'Live' : 'Finished'}</span>
                      </div>
                      <p className="small">
                        {b.songA.title} <em>vs</em> {b.songB.title}
                      </p>
                      <p className="muted small">
                        {b.status === 'live'
                          ? b.canVote
                            ? 'You can vote and predict now.'
                            : b.voteBlockReason || 'Open the battle to listen and vote.'
                          : 'Final result is revealed.'}{' '}
                        <Link to={`/battle/${b.id}`} className="text-link">
                          Open battle
                        </Link>
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>

        <div className="stage4-grid stage4-bottom">
          <ChatPanel
            roomType="fan_lounge"
            roomId={1}
            title="Fan Lounge"
            subtitle="Private chat · Fan Pass only"
            locked={!data.active}
            lockedMessage={data.lounge.lockedMessage}
          />
          <section className="card stage4-card">
            <div className="section-kicker">
              <BadgeCheck size={14} /> What Fan Pass adds
            </div>
            <h2 className="display stage4-card-title">STATUS, ACCESS, AND FAIR VOTES</h2>
            <p>
              Fan Pass adds a badge and more ways to join the night. Sponsor strips stay visible to every visitor, including Fan Pass holders. Sponsor
              strips sit in normal page flow and never cover a battle.
            </p>
            <ul className="stage4-check-list">
              <li>
                <Check size={15} /> PASS badge in chat, profile, and header
              </li>
              <li>
                <Check size={15} /> Private Fan Lounge chat room
              </li>
              <li>
                <Check size={15} /> Finals Night predictions (regular battle predictions and all voting stay free)
              </li>
              <li>
                <Check size={15} /> Prediction game and Best Ear score
              </li>
            </ul>
            <p className="field-hint">{VOTE_RULE}</p>
          </section>
        </div>
      </div>
    </div>
  );
}
