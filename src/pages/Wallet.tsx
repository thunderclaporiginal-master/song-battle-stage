import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownToLine,
  ArrowRight,
  BadgeCheck,
  Check,
  CreditCard,
  HandCoins,
  Lock,
  ReceiptText,
  RefreshCw,
  ShieldAlert,
  Trophy,
  Wallet as WalletIcon,
} from '../components/icons';
import { api, cleanErrorMessage, errorMessage, formatCents, timeAgo } from '../api';
import PageArt from '../components/PageArt';
import { useAuth } from '../auth';
import type { WalletData, WalletPayment, WalletPayout } from '../types';
import { PAYOUT_PROCESS_RULE } from '../ruleCopy';

const LEDGER_LABELS: Record<string, string> = {
  tip: 'Tip received',
  tip_sent: 'Tip sent',
  tip_refund: 'Tip refund clawback',
  prize: 'Prize payout',
  entry_fee: 'Tournament entry',
  plan_purchase: 'Creator Pro plan',
  featured_purchase: 'Paid spotlight',
  payout_requested: 'Payout requested',
  payout_refund: 'Payout returned to wallet',
  refund: 'Refund',
  platform_fee: 'Platform cut',
  platform_fee_refund: 'Platform cut reversed',
  battle_entry: 'Battle entry',
  battle_entry_refund: 'Battle entry refund',
  entry_refund: 'Tournament entry refund',
  store_purchase: 'Artist Store add-on',
  sale: 'Song sale (artist keeps net)',
  song_purchase: 'Song purchase',
  sale_refund: 'Song sale refund',
  promotion_purchase: 'Song or battle promotion',
  promotion_refund: 'Promotion refund',
  payout_paid: 'Automatic test payout paid',
  fan_pass: 'Fan Pass monthly plan',
  sponsor_purchase: 'Sponsor slot purchase',
  room_fee: 'White-label battle room fee',
  room_entry: 'Room battle entry',
  room_payout: 'Room host payout',
  chargeback_clawback: 'Chargeback clawback',
};

const PAYOUT_STATUS_LABEL: Record<string, string> = {
  requested: 'Waiting for review',
  paid: 'Paid',
  cancelled: 'Cancelled · money returned',
  rejected: 'Rejected',
  disputed: 'Disputed · in review queue',
  recorded: 'Earnings record · not paid out',
};

const REFUND_STATUS_LABEL: Record<string, string> = {
  requested: 'Refund waiting in review queue',
  processing: 'Refund processing',
  failed: 'Refund failed · waiting for admin retry',
  approved: 'Refund approved',
  denied: 'Refund denied',
};

type Tab = 'receipts' | 'payouts' | 'activity' | 'prizes';

function ReceiptCard({ p, onRefund, busy }: { p: WalletPayment; onRefund: (p: WalletPayment) => void; busy: boolean }) {
  const refund = p.refund;
  return (
    <div className="card m3-receipt">
      <div className="m3-receipt-head">
        <span className={`m3-receipt-icon ${p.purpose}`}>
          {p.purpose === 'tip' ? <HandCoins size={18} /> : p.purpose === 'creator_pro' ? <BadgeCheck size={18} /> : <ReceiptText size={18} />}
        </span>
        <div className="m3-receipt-info">
          <strong>{p.purposeLabel}</strong>
          <small>{p.summary}</small>
          <small className="muted">
            {new Date(p.paidAt || p.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
            {p.receiptCode ? ` · Receipt ${p.receiptCode}` : ''}
          </small>
        </div>
        <div className="m3-receipt-amount">
          <strong>{formatCents(p.amountCents)}</strong>
          <span className={`meta-chip ${p.status === 'refunded' ? 'refunded' : p.status === 'paid' ? 'gold-chip' : ''}`}>
            {p.status === 'refunded' ? 'Refunded' : p.status === 'paid' ? 'Paid' : p.status === 'failed' ? 'Failed' : p.status === 'disputed' ? 'Card dispute' : p.status === 'chargeback' ? 'Chargeback' : 'Closed'}
          </span>
        </div>
      </div>
      {p.purpose === 'tip' && p.platformFeeCents > 0 && p.status === 'paid' && (
        <p className="muted small m3-receipt-note">
          Card fee {formatCents(p.processorFeeCents || 0)} comes off first. Platform cut recorded: {formatCents(p.platformFeeCents)}. The creator keeps {formatCents(p.amountCents - p.platformFeeCents - (p.processorFeeCents || 0))}.
        </p>
      )}
      {p.purpose === 'song_sale' && p.status === 'paid' && (
        <p className="muted small m3-receipt-note">
          No platform cut. Payment processor fee: {formatCents(p.processorFeeCents || 0)}. The artist keeps {formatCents(p.amountCents - (p.processorFeeCents || 0))}. Song sales go to the artist wallet.
        </p>
      )}
      {p.purpose === 'battle_entry' && p.status === 'paid' && (
        <p className="muted small m3-receipt-note">
          {p.amountCents === 0
            ? 'Free first regular battle. No card was charged. Leaving the queue before a match gives the free battle back. Tournament entry is $5.00 per tournament. Creator Pro includes 4 battles monthly.'
            : 'Creator battle entry paid. Leaving the queue before a match refunds this entry.'}
        </p>
      )}
      {p.purpose === 'artist_store' && p.status === 'paid' && (
        <p className="muted small m3-receipt-note">Artist Store add-on for one month. Sell your own songs on your profile. No platform cut on song sales.</p>
      )}
      {p.purpose === 'promotion' && p.status === 'paid' && (
        <p className="muted small m3-receipt-note">Paid spotlight is always labeled. It buys stage and reach only. It never enters a song in a battle. Battle entry is separate. It cannot pick an opponent, change preview order, give an advantage, or affect matching. One paid spotlight per song or battle. Paid spotlights cannot be booked after voting starts. It never buys votes, a win, or a better bracket position.</p>
      )}
      {p.purpose === 'fan_pass' && p.status === 'paid' && (
        <p className="muted small m3-receipt-note">Fan Pass monthly plan. PASS badge, private Fan Lounge, and Finals Night predictions. Finals Night is free for every verified account: watch, chat, and vote. Regular battle predictions stay free. Fan Pass never buys votes or wins.</p>
      )}
      {p.purpose === 'sponsor_slot' && p.status === 'paid' && (
        <p className="muted small m3-receipt-note">Sponsor slot paid. Review is needed before it shows on stage. Sponsor slots buy stage and reach only. They never buy votes or wins.</p>
      )}
      {p.purpose === 'room_fee' && p.status === 'paid' && (
        <p className="muted small m3-receipt-note">White-label battle room fee. Covers 30 days after review. The platform keeps this room fee. Entry fees go to the host minus card fees.</p>
      )}
      {p.purpose === 'room_entry' && p.status === 'paid' && (
        <p className="muted small m3-receipt-note">White-label room battle entry. This entry fee goes to the room host minus the card fee when the night finishes. It never buys votes or wins.</p>
      )}
      {refund && (
        <p className={`m3-refund-state ${refund.status}`}>
          {REFUND_STATUS_LABEL[refund.status] || refund.status}
          {refund.adminNote ? ` · ${refund.adminNote}` : ''}
        </p>
      )}
      {refund && <p className="muted small m3-receipt-note">Refunds return the full payment amount. No card fee is taken from your refund. Approved refunds return to your card in 5 to 10 business days after approval.</p>}
      {p.refundable && (
        <div className="m3-receipt-actions">
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onRefund(p)}>
            <ArrowDownToLine size={14} /> {busy ? 'Sending…' : 'Request refund'}
          </button>
        </div>
      )}
    </div>
  );
}

function PayoutCard({ p, onDispute, busy }: { p: WalletPayout; onDispute: (p: WalletPayout) => void; busy: boolean }) {
  const canDispute = p.status === 'requested' || p.status === 'paid';
  return (
    <div className="card m3-receipt">
      <div className="m3-receipt-head">
        <span className="m3-receipt-icon payout">
          <ArrowDownToLine size={18} />
        </span>
        <div className="m3-receipt-info">
          <strong>Payout #{p.id}</strong>
          <small>
            {p.methodLabel} · {p.destination}
          </small>
          <small className="muted">
            {timeAgo(p.createdAt)}
            {p.reference ? ` · Ref ${p.reference}` : ''}
          </small>
        </div>
        <div className="m3-receipt-amount">
          <strong>{formatCents(p.amountCents)}</strong>
          <span className={`meta-chip ${p.status === 'disputed' ? 'dispute-chip' : p.status === 'paid' ? 'gold-chip' : ''}`}>
            {PAYOUT_STATUS_LABEL[p.status] || p.status}
          </span>
        </div>
      </div>
      {p.disputeReason && <p className="m3-refund-state requested">Your dispute: “{p.disputeReason}”</p>}
      {p.adminNote && <p className="muted small m3-receipt-note">Note: {p.adminNote}</p>}
      {canDispute && (
        <div className="m3-receipt-actions">
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => onDispute(p)}>
            <ShieldAlert size={14} /> {busy ? 'Sending…' : 'Open a payout dispute'}
          </button>
        </div>
      )}
    </div>
  );
}

export default function Wallet() {
  const { user, loading: authLoading, refresh } = useAuth();
  const [data, setData] = useState<WalletData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [needsReload, setNeedsReload] = useState(false);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [tab, setTab] = useState<Tab>('receipts');
  const [busyId, setBusyId] = useState('');

  const [amount, setAmount] = useState('10.00');
  const [method, setMethod] = useState('bank_test');
  const [destination, setDestination] = useState('');
  const [payoutBusy, setPayoutBusy] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await api<WalletData>('/api/wallet');
      setData(res);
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
  }, []);

  useEffect(() => {
    if (user) load();
    else setLoading(false);
  }, [user, load]);

  // Keep the payout method valid when the mode changes (live methods vs test methods).
  useEffect(() => {
    const options = data?.payoutMethods || [];
    if (options.length && !options.some((o) => o.value === method)) setMethod(options[0].value);
  }, [data?.payoutMethods, method]);

  const onRefund = async (p: WalletPayment) => {
    setBusyId(`r${p.id}`);
    setActionError('');
    setNotice('');
    try {
      const res = await api<{ message: string }>(`/api/wallet/payments/${p.id}/refund`, {
        body: { reason: 'Refund requested from wallet.' },
      });
      setNotice(res.message);
      await load(true);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyId('');
    }
  };

  const onDispute = async (p: WalletPayout) => {
    setBusyId(`p${p.id}`);
    setActionError('');
    setNotice('');
    try {
      const res = await api<{ message: string }>(`/api/wallet/payouts/${p.id}/dispute`, {
        body: { reason: 'I need help with this payout. Please review it.' },
      });
      setNotice(res.message);
      await load(true);
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setBusyId('');
    }
  };

  const submitPayout = async (e: FormEvent) => {
    e.preventDefault();
    setActionError('');
    setNotice('');
    const dollars = Number(amount);
    if (!Number.isFinite(dollars) || dollars <= 0) {
      setActionError('Enter a payout amount in dollars, like 10.00.');
      return;
    }
    setPayoutBusy(true);
    try {
      const res = await api<{ message: string }>('/api/wallet/payouts', {
        body: { amountCents: Math.round(dollars * 100), method, destination },
      });
      setNotice(res.message);
      setDestination('');
      await load(true);
      await refresh();
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setPayoutBusy(false);
    }
  };

  if (authLoading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <WalletIcon className="spin-slow" size={28} />
          <h1 className="display">OPENING WALLET…</h1>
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
          <span className="section-kicker">Wallet</span>
          <h1 className="display">YOUR MONEY ON THE STAGE</h1>
          <p>Log in to see your balance, tournament entries, tips, payouts, and receipts.</p>
          <Link to="/login?next=/wallet" className="btn btn-gold btn-lg">
            Log in <ArrowRight size={17} />
          </Link>
        </div>
      </div>
    );
  }

  const s = data?.summary;
  const live = data?.paymentMode === 'live';
  const methodOptions =
    data?.payoutMethods && data.payoutMethods.length
      ? data.payoutMethods
      : live
        ? [
            { value: 'paypal_live', label: 'PayPal' },
            { value: 'cashapp_live', label: 'Cash App' },
          ]
        : [
            { value: 'bank_test', label: 'Test bank transfer' },
            { value: 'paypal', label: 'PayPal (test)' },
            { value: 'cashapp', label: 'Cash App (test)' },
          ];

  return (
    <div className="container section stage2-page m3-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <WalletIcon size={14} /> Wallet
          </span>
          <h2 className="display section-title">BALANCE, TIPS, PAYOUTS, RECEIPTS</h2>
        </div>
        <p className="section-sub">
          Money buys stage, status, and access. It never buys votes or wins.
        </p>
        <PageArt name="wallet" />
      </div>

      {error && (
        <div className="form-error" role="alert">
          <span>{error}</span>
          {needsReload && (
            <button type="button" className="btn btn-gold btn-sm" onClick={() => window.location.reload()}>
              Reload page
            </button>
          )}
        </div>
      )}

      {loading ? (
        <div className="m3-stat-grid">
          {[0, 1, 2, 3].map((i) => (
            <div className="card skeleton-card" key={i}>
              <div className="skeleton skeleton-line wide" />
              <div className="skeleton skeleton-line" />
            </div>
          ))}
        </div>
      ) : data ? (
        <>
          <div className="m3-stat-grid">
            <div className="card m3-stat-card gold">
              <small>Wallet balance</small>
              <strong>{formatCents(data.balanceCents)}</strong>
              <span>
                Available now: {formatCents(data.availableCents ?? data.balanceCents)} · On hold: {formatCents(s?.pendingHoldCents || 0)}
              </span>
            </div>
            <div className="card m3-stat-card">
              <small>Total earnings</small>
              <strong>{formatCents(data.totalEarningsCents)}</strong>
              <span>Tips net + prizes, all time</span>
            </div>
            <div className="card m3-stat-card">
              <small>Tips received</small>
              <strong>{formatCents(s?.tipsReceivedCents || 0)}</strong>
              <span>The card fee (2.9% + $0.30) and the {s?.platformFeePct ?? 10}% platform cut come off first</span>
            </div>
            <div className="card m3-stat-card">
              <small>Prizes and entries</small>
              <strong>{formatCents(s?.prizesCents || 0)}</strong>
              <span>Tournament entries paid: {formatCents(s?.entriesCents || 0)}</span>
            </div>
          </div>

          <div className="notice notice-info">
            <CreditCard size={15} />
            <span>
              <strong>Receipts.</strong> Every card payment shows a receipt code.
            </span>
          </div>

          <div className="notice notice-info">
            <ArrowDownToLine size={15} />
            <span>
              <strong>Payouts.</strong> {PAYOUT_PROCESS_RULE}
              {live
                ? ''
                : ' Test mode is on: payout requests use test methods and no real money moves.'}
            </span>
          </div>

          {notice && (
            <div className="notice notice-good" role="status">
              <Check size={16} /> {notice}
            </div>
          )}
          {actionError && (
            <div className="form-error" role="alert">
              {actionError}
            </div>
          )}

          <div className="chip-row m3-tabs">
            {(
              [
                ['receipts', `Receipts (${data.receipts.length})`],
                ['payouts', `Payouts (${data.payouts.length})`],
                ['activity', `Activity (${data.ledger.length})`],
                ['prizes', `Prizes (${data.prizes.length})`],
              ] as Array<[Tab, string]>
            ).map(([value, label]) => (
              <button key={value} type="button" className={`filter-chip ${tab === value ? 'active' : ''}`} onClick={() => setTab(value)}>
                {label}
              </button>
            ))}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => load()}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>

          {tab === 'receipts' && (
            <section className="m3-list">
              <h3 className="display m3-block-title">RECEIPTS AND PAYMENT HISTORY</h3>
              {data.payments.length ? (
                data.payments.map((p) => (
                  <ReceiptCard key={p.id} p={p} busy={busyId === `r${p.id}`} onRefund={onRefund} />
                ))
              ) : (
                <div className="empty-state card">
                  <ReceiptText size={26} />
                  <h3>No payments yet</h3>
                  <p>Enter a tournament, book a paid spotlight, or send a tip. Your receipts land here.</p>
                  <Link to="/tournaments" className="btn btn-gold">
                    See tournaments <ArrowRight size={15} />
                  </Link>
                </div>
              )}
            </section>
          )}

          {tab === 'payouts' && (
            <section className="m3-list">
              <h3 className="display m3-block-title">REQUEST A PAYOUT</h3>
              {user?.role === 'admin' ? (
                <div className="notice notice-info">
                  Admin accounts only run the site. Use a creator account to collect earnings.
                </div>
              ) : (
              <form className="card m3-payout-form" onSubmit={submitPayout} noValidate>
                <label className="field">
                  <span>Amount in dollars</span>
                  <input type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Payout amount in dollars" />
                  <small className="field-hint">
                    Available now: {formatCents(data.availableCents ?? data.balanceCents)} · On {s?.payoutHoldDays ?? 7}-day hold: {formatCents(s?.pendingHoldCents || 0)}
                    {s?.disputeHoldCents ? ` · Card dispute hold: ${formatCents(s.disputeHoldCents)}` : ''} · Minimum {formatCents(s?.minPayoutCents || 1000)} (waived for tournament prizes after the {s?.payoutHoldDays ?? 7}-day hold)
                    {s?.maturedPrizeCents ? ` · Tournament prizes ready to withdraw: ${formatCents(s.maturedPrizeCents)}` : ''}
                  </small>
                </label>
                <label className="field">
                  <span>Method</span>
                  <select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Payout method">
                    {methodOptions.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Destination</span>
                  <input
                    type="text"
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    placeholder={live ? 'PayPal e-mail or Cash App $cashtag' : 'test@example.com or Test bank •••• 4242'}
                    maxLength={80}
                    aria-label="Payout destination"
                  />
                </label>
                <button type="submit" className="btn btn-gold" disabled={payoutBusy}>
                  <ArrowDownToLine size={16} /> {payoutBusy ? 'Sending request…' : 'Request payout'}
                </button>
                <p className="field-hint">
                  {live
                    ? 'The stage team reviews each request. The money is sent through the method you pick, then the payout is marked paid with the transfer reference.'
                    : 'Test mode only. Payouts are marked paid with a test reference and no real money moves.'}
                </p>
              </form>
              )}

              {data.payouts.length ? (
                data.payouts.map((p) => <PayoutCard key={p.id} p={p} busy={busyId === `p${p.id}`} onDispute={onDispute} />)
              ) : (
                <div className="empty-state card">
                  <ArrowDownToLine size={26} />
                  <h3>No payouts yet</h3>
                  <p>Earn from tips, tournament prizes, or room nights, then request a payout.</p>
                  <Link to="/tournaments" className="btn btn-outline">
                    See tournaments <ArrowRight size={15} />
                  </Link>
                </div>
              )}
            </section>
          )}

          {tab === 'activity' && (
            <section className="m3-list">
              <h3 className="display m3-block-title">MONEY ACTIVITY</h3>
              {data.ledger.length ? (
                <div className="card m3-ledger">
                  {data.ledger.map((l) => (
                    <div key={l.id} className="m3-ledger-row">
                      <div className="m3-ledger-info">
                        <strong>{LEDGER_LABELS[l.kind] || 'Activity'}</strong>
                        <small>{l.description}</small>
                        <small className="muted">{timeAgo(l.createdAt)}</small>
                      </div>
                      <strong className={l.amountCents < 0 ? 'm3-neg' : l.amountCents > 0 ? 'm3-pos' : ''}>
                        {l.amountCents > 0 ? '+' : ''}
                        {formatCents(l.amountCents)}
                      </strong>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-state card">
                  <HandCoins size={26} />
                  <h3>No money activity yet</h3>
                  <p>Tips, prizes, entries, paid spotlight, and payouts show up here.</p>
                  {user?.role !== 'admin' && (
                    <Link to="/upload" className="btn btn-outline">
                      Upload a song <ArrowRight size={15} />
                    </Link>
                  )}
                </div>
              )}
            </section>
          )}

          {tab === 'prizes' && (
            <section className="m3-list">
              <h3 className="display m3-block-title">TOURNAMENT PRIZE PAYOUT RECORDS</h3>
              {data.prizes.length ? (
                data.prizes.map((p) => (
                  <div key={p.id} className="card m3-receipt">
                    <div className="m3-receipt-head">
                      <span className="m3-receipt-icon prize">
                        <Trophy size={18} />
                      </span>
                      <div className="m3-receipt-info">
                        <strong>
                          {p.label} · {p.tournamentName}
                        </strong>
                        <small className="muted">{new Date(p.createdAt).toLocaleDateString()}</small>
                      </div>
                      <div className="m3-receipt-amount">
                        <strong>{formatCents(p.amountCents)}</strong>
                        <span className="meta-chip gold-chip">Prize record</span>
                      </div>
                    </div>
                    <div className="m3-receipt-actions">
                      <Link to={`/tournaments/${p.tournamentId}`} className="text-link">
                        View bracket <ArrowRight size={14} />
                      </Link>
                    </div>
                  </div>
                ))
              ) : (
                <div className="empty-state card">
                  <Trophy size={26} />
                  <h3>No prize payouts yet</h3>
                  <p>Win a weekend tournament to get a prize record here. The prize goes to your wallet and follows the payout process above.</p>
                  <Link to="/tournaments" className="btn btn-gold">
                    See tournaments <ArrowRight size={15} />
                  </Link>
                </div>
              )}
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}
