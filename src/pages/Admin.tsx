import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { AlertTriangle, Check, Database, FileText, Flag, Globe2, HandCoins, Lock, Megaphone, MessageSquare, Radio, RefreshCw, ShieldAlert, Trash2, Trophy, Undo2, UserX, Wallet, X } from '../components/icons';
import { api, errorMessage, formatCents, timeAgo } from '../api';
import { useAuth } from '../auth';
import IntroPosterCard from '../components/IntroPosterCard';
import HumanReviewQueue from '../components/HumanReviewQueue';
import { CATEGORY_META, GENRES, type Tournament, type WalletPayment, type WalletPayout } from '../types';

const CATEGORIES = Object.keys(CATEGORY_META);

function daysText(days: number): string {
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

interface MoneyRefund {
  id: number;
  paymentId: number;
  userId: number;
  userName: string;
  userHandle: string;
  amountCents: number;
  reason: string;
  status: string;
  adminNote: string;
  createdAt: string;
  resolvedAt: string | null;
  stripeRefundId?: string | null;
  lastError?: string | null;
  payment: WalletPayment | null;
}

interface StripeDispute {
  id: number;
  stripeDisputeId: string;
  paymentId: number | null;
  paymentPurpose: string;
  paymentSummary: string;
  userName: string;
  userHandle: string;
  amountCents: number;
  currency: string;
  reason: string;
  status: string;
  isWarning: boolean;
  evidenceDueBy: string | null;
  tiedEarningsCents: number;
  heldCents: number;
  shortfallCents: number;
  alreadyPaidOut: boolean;
  handlingNote: string;
  outcome: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

interface MoneyQueueData {
  payouts: WalletPayout[];
  refunds: MoneyRefund[];
  failedPayments: WalletPayment[];
  stripeDisputes: StripeDispute[];
  counts: { payouts: number; disputes: number; stripeDisputes?: number; refunds: number; failed: number; total: number };
  history: { payouts: WalletPayout[]; refunds: MoneyRefund[] };
  platform: { feePctTips: number; feePctTournament: number; mode: string; live?: boolean; tipsPlatformCutCents: number };
}

const PAYOUT_LABEL: Record<string, string> = {
  requested: 'Payout request',
  disputed: 'Payout dispute',
  cancelled: 'Cancelled · returned to wallet',
  rejected: 'Rejected',
  recorded: 'Room host earnings record',
};

function payoutStatusLabel(status: string, live: boolean): string {
  if (status === 'paid') return live ? 'Paid' : 'Paid (test mode)';
  return PAYOUT_LABEL[status] || status;
}

function MoneyQueue() {
  const [data, setData] = useState<MoneyQueueData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [references, setReferences] = useState<Record<number, string>>({});
  const live = data?.platform.mode === 'live';

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await api<MoneyQueueData>('/api/admin/money');
      setData(res);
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

  const resolvePayout = async (p: WalletPayout, action: string) => {
    const reference = (references[p.id] || '').trim();
    if (live && action === 'paid' && reference.length < 3) {
      setError('Enter the transfer reference from PayPal or Cash App before you mark this payout paid.');
      return;
    }
    setBusy(`p${p.id}:${action}`);
    setError('');
    try {
      await api(`/api/admin/money/payouts/${p.id}/resolve`, {
        body: { action, ...(live && action === 'paid' ? { reference } : {}) },
      });
      await load(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const resolveRefund = async (r: MoneyRefund, action: string) => {
    setBusy(`r${r.id}:${action}`);
    setError('');
    try {
      await api(`/api/admin/money/refunds/${r.id}/resolve`, { body: { action } });
      await load(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const resolveFailed = async (p: WalletPayment, action: string) => {
    setBusy(`f${p.id}:${action}`);
    setError('');
    try {
      await api(`/api/admin/money/payments/${p.id}/resolve`, { body: { action } });
      await load(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  if (loading && !data) {
    return (
      <div className="admin-report-list">
        {[0, 1].map((i) => (
          <div className="card skeleton-card" key={i}>
            <div className="skeleton skeleton-line wide" />
            <div className="skeleton skeleton-line" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="m3-money-queue">
      <div className="chip-row admin-tabs">
        <span className="filter-chip active">Payouts &amp; disputes ({data?.counts.payouts ?? 0})</span>
        <span className="filter-chip active">Stripe disputes ({data?.counts.stripeDisputes ?? 0})</span>
        <span className="filter-chip active">Refunds ({data?.counts.refunds ?? 0})</span>
        <span className="filter-chip active">Failed payments ({data?.counts.failed ?? 0})</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => load()}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <div className="notice notice-info">
        <Wallet size={15} />
        <span>
          {live ? (
            <>
              <strong>Live money queue.</strong> Payout requests and disputes, Stripe chargebacks, refund requests, and failed card payments land here. A human decides.
              Mark paid does not send money: send the payout by the chosen method first, then enter the transfer reference. Approving a refund waits for Stripe
              to confirm the card refund before the refund is marked approved. If Stripe fails, the error stays on the refund row. A failed card payment did not charge the buyer. Live mode is on.
            </>
          ) : (
            <>
              <strong>Test mode money queue.</strong> Payout requests and disputes, refund requests, and failed payments land here. A human decides. No
              real money moves. Payouts are marked paid with a test reference. Stripe test refunds return to the test card. Failed test card payments can be
              retried or closed. Test mode is on.
            </>
          )}
        </span>
      </div>

      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}

      <section className="m3-list">
        <h3 className="display m3-block-title">STRIPE CHARGEBACKS AND DISPUTES</h3>
        <div className="notice notice-info">
          <AlertTriangle size={15} />
          <span>
            Stripe chargebacks and inquiries land here from the Stripe webhook. The admin gets a notice for each one. Unpaid creator earnings tied
            to the disputed payment are held from payout requests. If those earnings were already paid out, the row is flagged here.
          </span>
        </div>
        {data?.stripeDisputes?.length ? (
          data.stripeDisputes.map((d) => (
            <div key={d.id} className="card admin-report">
              <div className="admin-report-head">
                <div className="admin-tags">
                  <span className={`report-type ${d.closedAt ? '' : 'copyright'}`}>
                    <AlertTriangle size={13} /> Stripe {d.isWarning ? 'inquiry' : 'dispute'}
                  </span>
                  {d.alreadyPaidOut && <span className="meta-chip">Already paid out</span>}
                  <span className={`status-pill ${d.closedAt ? '' : 'open'}`}>{d.status}</span>
                </div>
                <span className="muted small">
                  #{d.id} · {timeAgo(d.createdAt)}
                </span>
              </div>
              <div className="admin-report-body">
                <div className="admin-report-target">
                  <strong>
                    {formatCents(d.amountCents)} · Payment #{d.paymentId ?? 'unknown'} · {d.paymentPurpose || 'Payment'}
                  </strong>
                  <small>
                    {d.stripeDisputeId} · {d.reason || 'No reason given.'}{d.paymentSummary ? ` · ${d.paymentSummary}` : ''}
                    {d.userName ? ` · Earnings account: ${d.userName} (@${d.userHandle})` : ''}
                  </small>
                  {d.evidenceDueBy && !d.closedAt && (
                    <p className="admin-reason">Respond in Stripe before {new Date(d.evidenceDueBy).toLocaleString()}.</p>
                  )}
                  {d.alreadyPaidOut ? (
                    <p className="admin-reason">
                      FLAG: {formatCents(d.shortfallCents)} of earnings tied to this payment was already paid out or is no longer in the wallet.
                      {d.heldCents > 0 ? ` Held ${formatCents(d.heldCents)} from unpaid earnings.` : ' Nothing was left in the wallet to hold.'}
                    </p>
                  ) : d.tiedEarningsCents > 0 ? (
                    <p className="admin-details">
                      {d.closedAt
                        ? `Tied earnings: ${formatCents(d.tiedEarningsCents)} · Held: ${formatCents(d.heldCents)}`
                        : `Held ${formatCents(d.heldCents)} from unpaid earnings tied to this payment.`}
                    </p>
                  ) : (
                    <p className="admin-details">No unpaid creator earnings are tied to this payment.</p>
                  )}
                  {d.handlingNote && <p className="admin-reason">{d.handlingNote}</p>}
                  {d.closedAt && <p className="admin-details">Closed: {d.outcome || d.status} · {timeAgo(d.closedAt)}</p>}
                </div>
              </div>
            </div>
          ))
        ) : (
          <div className="empty-state card">
            <Check size={26} />
            <h3>No Stripe chargebacks or disputes</h3>
            <p>New chargebacks and inquiries appear here and send the admin a notice.</p>
          </div>
        )}
      </section>

      <section className="m3-list">
        <h3 className="display m3-block-title">PAYOUTS AND DISPUTES</h3>
        {data?.payouts.length ? (
          data.payouts.map((p) => {
            const canPay = !live || p.method === 'paypal_live' || p.method === 'cashapp_live';
            return (
            <div key={p.id} className="card admin-report">
              <div className="admin-report-head">
                <div className="admin-tags">
                  <span className={`report-type ${p.status === 'disputed' ? 'copyright' : ''}`}>
                    <HandCoins size={13} /> {payoutStatusLabel(p.status, live)}
                  </span>
                  <span className={`status-pill ${p.status === 'disputed' ? 'open' : 'pending'}`}>{p.status}</span>
                </div>
                <span className="muted small">
                  #{p.id} · {timeAgo(p.createdAt)}
                </span>
              </div>
              <div className="admin-report-body">
                <div className="admin-report-target">
                  <strong>
                    {p.userName} (@{p.userHandle}) · {formatCents(p.amountCents)}
                  </strong>
                  <small>
                    {p.methodLabel} · {p.destination}
                    {p.reference ? ` · Ref ${p.reference}` : ''}
                  </small>
                  {p.disputeReason && <p className="admin-reason">Dispute: {p.disputeReason}</p>}
                  {p.adminNote && <p className="admin-details">Note: {p.adminNote}</p>}
                  {live && p.status === 'requested' && (
                    canPay ? (
                      <p className="muted small">
                        Send {formatCents(p.amountCents)} through {p.methodLabel} to {p.destination} first. Then enter the transfer reference here.
                      </p>
                    ) : (
                      <p className="admin-reason">
                        This request uses a test payout method. Live payouts use PayPal or Cash App. Cancel it to return the money to the wallet. The creator can then request a payout with PayPal or Cash App.
                      </p>
                    )
                  )}
                </div>
                <div className="admin-actions">
                  {live && p.status === 'requested' && canPay && (
                    <div className="admin-note-row">
                      <input
                        type="text"
                        value={references[p.id] || ''}
                        onChange={(e) => setReferences((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        placeholder="Transfer reference from PayPal or Cash App (required)"
                        maxLength={80}
                        aria-label={`Transfer reference for payout ${p.id}`}
                      />
                    </div>
                  )}
                  <div className="admin-action-row">
                    {p.status === 'requested' && (!live || canPay) && (
                      <button type="button" className="btn btn-gold btn-sm" disabled={!!busy} onClick={() => resolvePayout(p, 'paid')}>
                        <Check size={15} /> {busy === `p${p.id}:paid` ? 'Saving…' : live ? 'Mark paid' : 'Mark paid (test)'}
                      </button>
                    )}
                    {p.status === 'disputed' && (
                      <button type="button" className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => resolvePayout(p, 'uphold')}>
                        <Check size={15} /> {busy === `p${p.id}:uphold` ? 'Saving…' : 'Dispute reviewed · payout stands'}
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => resolvePayout(p, 'cancel')}>
                      <Undo2 size={15} /> {busy === `p${p.id}:cancel` ? 'Saving…' : 'Cancel & return to wallet'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
            );
          })
        ) : (
          <div className="empty-state card">
            <Check size={26} />
            <h3>No open payouts or disputes</h3>
            <p>Payout requests and payout disputes appear here.</p>
          </div>
        )}
      </section>

      <section className="m3-list">
        <h3 className="display m3-block-title">REFUND REQUESTS</h3>
        <div className="notice notice-info">
          <Undo2 size={15} />
          <span>
            {live
              ? 'Approving a refund sends the full refund back to the buyer card through Stripe and waits for Stripe to confirm it. Only then is the refund marked approved and the related earnings and access reversed. If Stripe fails, the error shows on the row and you can retry safely. If Stripe does not return its card fee, the platform absorbs it.'
              : 'Approving a test refund marks the payment refunded and reverses related test earnings and access. Stripe test payments get a Stripe test refund to the test card and wait for Stripe to confirm. Other test refunds are recorded only and no real money moves.'}
          </span>
        </div>
        {data?.refunds.length ? (
          data.refunds.map((r) => (
            <div key={r.id} className="card admin-report">
              <div className="admin-report-head">
                <div className="admin-tags">
                  <span className="report-type">
                    <Undo2 size={13} /> {r.status === 'requested' ? 'Refund request' : 'Automatic Stripe refund'}
                  </span>
                  <span className={`status-pill ${r.status === 'requested' || r.status === 'failed' ? 'open' : ''}`}>{r.status}</span>
                </div>
                <span className="muted small">
                  #{r.id} · {timeAgo(r.createdAt)}
                </span>
              </div>
              <div className="admin-report-body">
                <div className="admin-report-target">
                  <strong>
                    {r.userName} (@{r.userHandle}) · {formatCents(r.amountCents)}
                  </strong>
                  <small>
                    Payment #{r.paymentId} · {r.payment?.purposeLabel || 'Payment'} · {r.payment?.summary || ''}
                    {r.payment?.receiptCode ? ` · Receipt ${r.payment.receiptCode}` : ''}
                  </small>
                  <p className="admin-reason">Reason: {r.reason || 'No reason given.'}</p>
                  {r.lastError && <p className="admin-reason">Stripe refund error: {r.lastError}</p>}
                  {r.stripeRefundId && <p className="admin-details">Stripe refund: {r.stripeRefundId}</p>}
                </div>
                <div className="admin-actions">
                  <div className="admin-action-row">
                    {r.status === 'requested' ? (
                      <>
                        <button type="button" className="btn btn-gold btn-sm" disabled={!!busy} onClick={() => resolveRefund(r, 'approve')}>
                          <Check size={15} /> {busy === `r${r.id}:approve` ? 'Approving…' : 'Approve refund'}
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => resolveRefund(r, 'deny')}>
                          <X size={15} /> {busy === `r${r.id}:deny` ? 'Saving…' : 'Deny'}
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn btn-gold btn-sm" disabled={!!busy} onClick={() => resolveRefund(r, 'retry')}>
                        <RefreshCw size={15} /> {busy === `r${r.id}:retry` ? 'Checking Stripe…' : r.status === 'failed' ? 'Retry Stripe refund' : 'Check Stripe refund'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))
        ) : (
          <div className="empty-state card">
            <Check size={26} />
            <h3>No refund requests</h3>
            <p>User refund requests from the wallet appear here.</p>
          </div>
        )}
      </section>

      <section className="m3-list">
        <h3 className="display m3-block-title">FAILED PAYMENTS</h3>
        <div className="notice notice-info">
          <AlertTriangle size={15} />
          <span>
            {live
              ? 'A failed card payment did not charge the buyer. Retry is off in live mode so a failed payment is never marked paid without a real charge. Check the payment in Stripe, then close the row.'
              : 'A declined test card creates a failed test payment and no money moves. Retry test payment gives the item and marks it paid without a charge. Close removes the row. Stripe test failures cannot be retried from here.'}
          </span>
        </div>
        {data?.failedPayments.length ? (
          data.failedPayments.map((p) => (
            <div key={p.id} className="card admin-report">
              <div className="admin-report-head">
                <div className="admin-tags">
                  <span className="report-type copyright">
                    <AlertTriangle size={13} /> Failed payment
                  </span>
                  <span className="status-pill open">failed</span>
                </div>
                <span className="muted small">
                  #{p.id} · {timeAgo(p.createdAt)}
                </span>
              </div>
              <div className="admin-report-body">
                <div className="admin-report-target">
                  <strong>
                    {p.purposeLabel} · {formatCents(p.amountCents)}
                  </strong>
                  <small>
                    {p.summary} · {p.failureReason || (p.provider === 'test' ? 'Test card declined.' : 'Payment did not complete.')}
                  </small>
                </div>
                <div className="admin-actions">
                  <div className="admin-action-row">
                    {!live && p.provider === 'test' && (
                      <button type="button" className="btn btn-gold btn-sm" disabled={!!busy} onClick={() => resolveFailed(p, 'retry')}>
                        <RefreshCw size={15} /> {busy === `f${p.id}:retry` ? 'Retrying…' : 'Retry test payment'}
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => resolveFailed(p, 'close')}>
                      <X size={15} /> {busy === `f${p.id}:close` ? 'Saving…' : 'Close'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))
        ) : (
          <div className="empty-state card">
            <Check size={26} />
            <h3>No failed payments</h3>
            <p>{live ? 'Failed card payments appear here so you can review and close them.' : 'Declined test payments appear here so you can retry or close them.'}</p>
          </div>
        )}
      </section>

      {data && (data.history.payouts.length > 0 || data.history.refunds.length > 0) && (
        <section className="m3-list">
          <h3 className="display m3-block-title">RECENT MONEY HISTORY</h3>
          <div className="card m3-ledger">
            {data.history.payouts.map((p) => (
              <div key={`hp${p.id}`} className="m3-ledger-row">
                <div className="m3-ledger-info">
                  <strong>
                    Payout #{p.id} · {p.userName}
                  </strong>
                  <small>
                    {payoutStatusLabel(p.status, !!live)}
                    {p.adminNote ? ` · ${p.adminNote}` : ''}
                  </small>
                </div>
                <strong>{formatCents(p.amountCents)}</strong>
              </div>
            ))}
            {data.history.refunds.map((r) => (
              <div key={`hr${r.id}`} className="m3-ledger-row">
                <div className="m3-ledger-info">
                  <strong>
                    Refund #{r.id} · {r.userName}
                  </strong>
                  <small>
                    {r.status}
                    {r.adminNote ? ` · ${r.adminNote}` : ''}
                  </small>
                </div>
                <strong>{formatCents(r.amountCents)}</strong>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

interface Stage4Sponsor {
  id: number;
  name: string;
  tagline: string;
  slotLabel: string;
  genre: string | null;
  battleId: number | null;
  days: number;
  priceCents: number;
  logoUrl: string | null;
  logoText: string;
  linkUrl: string | null;
  ctaLabel: string;
  bookerName: string | null;
  createdAt: string;
}

interface Stage4Room {
  id: number;
  slug: string;
  name: string;
  tagline: string;
  hostName: string;
  bookerName: string;
  logoUrl: string | null;
  logoText: string;
  accentColor: string;
  genre: string | null;
  openGenre: boolean;
  entryPriceCents: number;
  feeCents: number;
  waitingEntries: number;
  createdAt: string;
}

interface Stage4Inquiry {
  id: number;
  brand: string;
  email: string;
  slotType: string;
  slotLabel: string;
  priceCents: number | null;
  days: number | null;
  linkUrl: string;
  note: string;
  status: string;
  adminNote: string;
  createdAt: string;
  handledAt: string | null;
}

interface Stage4Data {
  sponsors: Stage4Sponsor[];
  rooms: Stage4Room[];
  inquiries: Stage4Inquiry[];
  counts: {
    sponsors: number;
    rooms: number;
    inquiries: number;
    payoutDisputes: number;
    payoutRequests: number;
    copyright: number;
    flaggedChat: number;
    reviewOpen: number;
    total: number;
  };
  paymentMode?: string;
}

// Stage 4 admin queue: sponsor approvals, room approvals, and the payout dispute,
// copyright, and flagged chat queues that live in the money and review tabs.
function Stage4Queue({ onOpenMoney, onOpenReview }: { onOpenMoney: () => void; onOpenReview: () => void }) {
  const [data, setData] = useState<Stage4Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<Stage4Data>('/api/admin/stage4');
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
  }, [load]);

  const reviewInquiry = async (id: number, action: 'replied' | 'closed') => {
    setBusy(`inquiry:${id}:${action}`);
    setError('');
    setNotice('');
    try {
      const res = await api<{ message: string }>(`/api/admin/sponsor-inquiries/${id}`, { body: { action } });
      setNotice(res.message);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const review = async (kind: 'sponsors' | 'rooms', id: number, action: 'approve' | 'reject') => {
    setBusy(`${kind}:${id}:${action}`);
    setError('');
    setNotice('');
    try {
      const res = await api<{ message: string }>(`/api/admin/${kind}/${id}/review`, {
        body: { action, note: action === 'reject' ? 'Rejected by admin.' : '' },
      });
      setNotice(res.message);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  if (loading && !data) {
    return (
      <div className="admin-report-list">
        {[0, 1].map((i) => (
          <div className="card skeleton-card" key={i}>
            <div className="skeleton skeleton-line wide" />
            <div className="skeleton skeleton-line" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="m3-money-queue stage4-admin-queue">
      <div className="notice notice-gold">
        <ShieldAlert size={15} />
        <span>
          <strong>Stage 4 approvals.</strong> Sponsor slots and white-label rooms wait here until a human approves them. After approval they go live on the
          stage. {data?.paymentMode === 'live' ? 'Live payments are on. Card payments run through Stripe.' : 'Payments are in test mode only. No real money moves.'}
        </span>
      </div>
      {error && (
        <div className="notice notice-bad" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="notice notice-good" role="status">
          <Check size={16} /> {notice}
        </div>
      )}

      <div className="m3-stat-grid stage4-stats stage4-admin-counts">
        <div className="m3-stat-card">
          <strong>{data?.counts.sponsors ?? 0}</strong>
          <span>Sponsor approvals waiting</span>
        </div>
        <div className="m3-stat-card">
          <strong>{data?.counts.inquiries ?? 0}</strong>
          <span>Sponsor inquiries waiting</span>
        </div>
        <div className="m3-stat-card">
          <strong>{data?.counts.rooms ?? 0}</strong>
          <span>Room approvals waiting</span>
        </div>
        <div className="m3-stat-card">
          <strong>{data?.counts.payoutDisputes ?? 0}</strong>
          <span>Payout disputes</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenMoney}>
            Open money queue
          </button>
        </div>
        <div className="m3-stat-card">
          <strong>{data?.counts.copyright ?? 0}</strong>
          <span>Copyright claims open</span>
        </div>
        <div className="m3-stat-card">
          <strong>{data?.counts.flaggedChat ?? 0}</strong>
          <span>Flagged chat open</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenReview}>
            Open human review queue
          </button>
        </div>
      </div>

      <div className="admin-report-list">
        <section className="card m3-block stage4-admin-block">
          <div className="section-kicker">
            <Megaphone size={14} /> Sponsor inquiries
          </div>
          <h2 className="display section-title">NO-ACCOUNT SPONSOR REQUESTS</h2>
          <p className="muted small">
            These came from the public form. Reply by e-mail from here. The sponsor makes a free account only after you reply and the slot is ready
            to book. No money has moved.
          </p>
          {!data?.inquiries?.length ? (
            <div className="empty-state">
              <Check size={24} />
              <h3>No sponsor inquiries waiting</h3>
              <p>New requests from the public sponsor form land here.</p>
            </div>
          ) : (
            <div className="stage4-list">
              {data.inquiries.map((q) => {
                const mailto = `mailto:${q.email}?subject=${encodeURIComponent(`Your Song Face-Off sponsor request: ${q.brand}`)}&body=${encodeURIComponent(
                  `Hi ${q.brand},\n\nThanks for your interest in sponsoring Song Face-Off (${q.slotLabel}${q.priceCents != null ? `, ${formatCents(q.priceCents)}` : ''}).\n\n`,
                )}`;
                return (
                  <div className="stage4-item" key={q.id}>
                    <div className="stage4-row-head">
                      <span className="stage4-row-head-left">
                        <span className="stage4-row-title">{q.brand}</span>
                      </span>
                      <span className="meta-chip gold-chip">
                        {q.slotLabel}
                        {q.priceCents != null ? ` · ${formatCents(q.priceCents)}` : ''}
                        {q.days ? ` · ${daysText(q.days)}` : ''}
                      </span>
                    </div>
                    <p className="muted small">
                      E-mail: <a href={`mailto:${q.email}`} className="text-link">{q.email}</a> · {timeAgo(q.createdAt)}
                    </p>
                    {q.linkUrl && <p className="small muted">Link: {q.linkUrl}</p>}
                    {q.note && <p className="small">Note: {q.note}</p>}
                    <div className="m3-pay-row">
                      <a className="btn btn-gold btn-sm" href={mailto}>
                        <Megaphone size={14} /> Reply by e-mail
                      </a>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => reviewInquiry(q.id, 'replied')}>
                        <Check size={14} /> {busy === `inquiry:${q.id}:replied` ? 'Saving…' : 'Mark replied'}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => reviewInquiry(q.id, 'closed')}>
                        <X size={14} /> {busy === `inquiry:${q.id}:closed` ? 'Closing…' : 'Dismiss'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="card m3-block stage4-admin-block">
          <div className="section-kicker">
            <Megaphone size={14} /> Sponsor approval
          </div>
          <h2 className="display section-title">SPONSOR SLOTS WAITING</h2>
          {!data?.sponsors.length ? (
            <div className="empty-state">
              <Check size={24} />
              <h3>No sponsor slots waiting</h3>
              <p>New sponsor bookings land here for approval.</p>
            </div>
          ) : (
            <div className="stage4-list">
              {data.sponsors.map((s) => (
                <div className="stage4-item" key={s.id}>
                  <div className="stage4-row-head">
                    <span className="stage4-row-head-left">
                      {s.logoUrl ? (
                        <img className="sponsor-logo-img" src={s.logoUrl} alt={`${s.name} logo`} />
                      ) : (
                        <span className="sponsor-logo-text">{s.logoText || s.name.slice(0, 2).toUpperCase()}</span>
                      )}
                      <span className="stage4-row-title">{s.name}</span>
                    </span>
                    <span className="meta-chip gold-chip">{formatCents(s.priceCents)}</span>
                  </div>
                  <p className="muted small">
                    {s.slotLabel}
                    {s.genre ? ` · ${s.genre}` : ''}
                    {s.battleId ? ` · Battle #${s.battleId}` : ''} · {daysText(s.days)} · booked by {s.bookerName || 'user'} · {timeAgo(s.createdAt)}
                  </p>
                  {s.tagline && <p className="small">{s.tagline}</p>}
                  {s.linkUrl && <p className="small muted">Link: {s.linkUrl}</p>}
                  <div className="m3-pay-row">
                    <button type="button" className="btn btn-gold btn-sm" disabled={!!busy} onClick={() => review('sponsors', s.id, 'approve')}>
                      <Check size={14} /> {busy === `sponsors:${s.id}:approve` ? 'Approving…' : 'Approve sponsor'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => review('sponsors', s.id, 'reject')}>
                      <X size={14} /> {busy === `sponsors:${s.id}:reject` ? 'Rejecting…' : 'Reject'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card m3-block stage4-admin-block">
          <div className="section-kicker">
            <Radio size={14} /> Room approval
          </div>
          <h2 className="display section-title">WHITE-LABEL ROOMS WAITING</h2>
          {!data?.rooms.length ? (
            <div className="empty-state">
              <Check size={24} />
              <h3>No rooms waiting</h3>
              <p>New white-label room bookings land here for approval.</p>
            </div>
          ) : (
            <div className="stage4-list">
              {data.rooms.map((r) => (
                <div className="stage4-item" key={r.id}>
                  <div className="stage4-row-head">
                    <span className="stage4-row-head-left">
                      {r.logoUrl ? (
                        <img className="sponsor-logo-img" src={r.logoUrl} alt={`${r.name} logo`} />
                      ) : (
                        <span className="sponsor-logo-text">{r.logoText || r.name.slice(0, 2).toUpperCase()}</span>
                      )}
                      <span className="stage4-row-title">{r.name}</span>
                    </span>
                    <span className="meta-chip gold-chip">{formatCents(r.feeCents)} room fee</span>
                  </div>
                  <p className="muted small">
                    Host: {r.hostName} · booked by {r.bookerName} · {r.openGenre ? 'Open Genre night (chosen by host)' : `Same genre only: ${r.genre}`} · Entry{' '}
                    {formatCents(r.entryPriceCents)} · {timeAgo(r.createdAt)}
                  </p>
                  {r.tagline && <p className="small">{r.tagline}</p>}
                  <div className="m3-pay-row">
                    <button type="button" className="btn btn-gold btn-sm" disabled={!!busy} onClick={() => review('rooms', r.id, 'approve')}>
                      <Check size={14} /> {busy === `rooms:${r.id}:approve` ? 'Approving…' : 'Approve room'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => review('rooms', r.id, 'reject')}>
                      <X size={14} /> {busy === `rooms:${r.id}:reject` ? 'Rejecting…' : 'Reject'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

interface EmailRow {
  id: number;
  userId: number;
  email: string;
  kind: string;
  subject: string;
  body: string;
  link: string;
  status: string;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
}

// Stage 5 e-mail outbox: shows queued and sent e-mails so admins can check
// notice content and timing even when no e-mail sender key is set.
function EmailOutbox() {
  const [items, setItems] = useState<EmailRow[]>([]);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [queueBusy, setQueueBusy] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ items: EmailRow[]; emailConfigured: boolean }>('/api/admin/email-outbox');
      setItems(res.items);
      setConfigured(res.emailConfigured);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const queueTest = async () => {
    setQueueBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api<{ message: string }>('/api/admin/email-outbox/test', { body: testTo.trim() ? { to: testTo.trim() } : {} });
      setNotice(res.message);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setQueueBusy(false);
    }
  };

  return (
    <div className="admin-report-list">
      <div className="notice notice-info">
        <span>
          <strong>E-mail notices.</strong>{' '}
          {configured
            ? 'The e-mail sender key is set. Notices go out through Resend.'
            : 'No e-mail sender key is set on the server yet. E-mails are saved here as queued, so you can check what would be sent.'}
        </span>
      </div>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="notice notice-good" role="status">
          <Check size={16} /> {notice}
        </div>
      )}
      <div className="chip-row admin-tabs">
        <button type="button" className="btn btn-ghost btn-sm" onClick={load}>
          <RefreshCw size={14} /> Refresh
        </button>
        <input
          type="email"
          className="admin-email-to"
          placeholder="Send test to (blank = your admin e-mail)"
          aria-label="Test e-mail address"
          value={testTo}
          onChange={(e) => setTestTo(e.target.value)}
          autoComplete="off"
        />
        <button type="button" className="btn btn-gold btn-sm" onClick={queueTest} disabled={queueBusy}>
          {queueBusy ? 'Queueing…' : 'Queue test e-mail'}
        </button>
      </div>
      {loading && !items.length ? (
        <div className="card skeleton-card">
          <div className="skeleton skeleton-line wide" />
          <div className="skeleton skeleton-line" />
        </div>
      ) : !items.length ? (
        <div className="empty-state card">
          <Check size={28} />
          <h3>No e-mails yet</h3>
          <p>E-mails appear here when a user turns on e-mail notices or a live notice is queued.</p>
        </div>
      ) : (
        items.map((m) => (
          <section className="card m3-block" key={m.id}>
            <div className="admin-tags">
              <span className="meta-chip">{m.kind}</span>
              <span className={`status-pill ${m.status === 'sent' ? 'resolved' : m.status === 'failed' ? 'open' : ''}`}>{m.status}</span>
              <span className="muted small">
                To {m.email} · {timeAgo(m.createdAt)}
              </span>
            </div>
            <strong>{m.subject}</strong>
            <p className="admin-details">{m.body}</p>
            {m.link && <p className="muted small">Link: {m.link}</p>}
            {m.error && <p className="muted small">{m.error}</p>}
          </section>
        ))
      )}
    </div>
  );
}

// Daily off-server backup status: list of saved backups + a "Back up now" button.
function BackupCard() {
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api('/api/admin/backup');
      setData(res);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function runNow() {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const res = await api<{ message?: string }>('/api/admin/backup/run', { method: 'POST', body: {} });
      setMessage(res.message || 'Backup saved.');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const backups: Array<{ name: string; date: string; size: number }> = data?.backups || [];
  const uploadBackups: Array<{ name: string; date: string; size: number; files?: number }> = data?.uploadBackups || [];

  return (
    <div className="card" style={{ padding: 20, maxWidth: 620 }}>
      <h3 className="display" style={{ fontSize: '1.5rem', marginBottom: 8 }}>
        DAILY BACKUP
      </h3>
      <p className="muted small">
        A copy of the database, plus the uploaded songs and covers, is saved once a day in a private GitHub repo, off this server.
        Uploaded files are stored one by one. A later backup adds only new or changed files, so unchanged files are not copied again.
        The last {data?.keepDays ?? 14} days of database copies are kept. Old copies are removed by themselves.
      </p>
      {data && !data.configured && (
        <div className="notice notice-info" style={{ margin: '12px 0' }}>
          Backup is not set up on the server yet. Add the backup key in the server settings.
        </div>
      )}
      {data?.error && (
        <div className="form-error" role="alert">
          {data.error}
        </div>
      )}
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {message && (
        <div className="notice notice-good" style={{ margin: '12px 0' }}>
          {message}
        </div>
      )}
      {backups.length ? (
        <div className="admin-report-list" style={{ margin: '12px 0' }}>
          {backups.map((b) => (
            <div key={b.name} className="notice notice-info">
              <Database size={15} />
              <span>
                <strong>Database {b.date}</strong> · {(b.size / 1024).toFixed(0)} KB
              </span>
            </div>
          ))}
          {uploadBackups.map((b) => (
            <div key={b.name} className="notice notice-info">
              <Database size={15} />
              <span>
                <strong>Uploads {b.date}</strong> · {b.files ?? 0} file{(b.files ?? 0) === 1 ? '' : 's'} · {(b.size / 1024).toFixed(0)} KB
              </span>
            </div>
          ))}
        </div>
      ) : (
        data?.configured && (
          <p className="muted small" style={{ margin: '12px 0' }}>
            No backups saved yet. One runs by itself every day, or tap the button now.
          </p>
        )
      )}
      <button type="button" className="btn btn-gold btn-sm" onClick={runNow} disabled={busy || !data?.configured}>
        {busy ? 'Backing up…' : 'Back up now'}
      </button>
    </div>
  );
}

interface CopyrightAgentData {
  name: string;
  address: string;
  phone: string;
  email: string;
  configured?: boolean;
}

// Owner settings for the DMCA designated agent shown on /copyright.
// The owner fills these in later. Nothing is prefilled or invented.
function CopyrightAgentSettings() {
  const [form, setForm] = useState<CopyrightAgentData>({ name: '', address: '', phone: '', email: '' });
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    api<{ agent: CopyrightAgentData }>('/api/admin/site-settings/copyright')
      .then((res) => {
        const a = res.agent;
        setForm({ name: a.name || '', address: a.address || '', phone: a.phone || '', email: a.email || '' });
        setConfigured(!!a.configured);
        setError('');
      })
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false));
  }, []);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api<{ agent: CopyrightAgentData; message: string }>('/api/admin/site-settings/copyright', { body: form });
      setConfigured(!!res.agent.configured);
      setNotice(res.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="card skeleton-card">
        <div className="skeleton skeleton-line wide" />
        <div className="skeleton skeleton-line" />
      </div>
    );
  }

  return (
    <div className="admin-report-list">
      <div className="notice notice-info">
        <FileText size={15} />
        <span>
          <strong>DMCA designated agent.</strong> These details show on the public{' '}
          <Link to="/copyright" className="text-link">
            Copyright page
          </Link>{' '}
          when all four fields are filled in. Until then, copyright contact goes to support@songfaceoff.com. You must also register the same
          details with the U.S. Copyright Office DMCA Designated Agent Directory. Do not use invented details.
        </span>
      </div>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="notice notice-good" role="status">
          <Check size={16} /> {notice}
        </div>
      )}
      <form className="card m3-block" onSubmit={save} noValidate>
        <div className="section-kicker">
          <FileText size={14} /> Copyright agent
        </div>
        <h2 className="display section-title">DMCA AGENT DETAILS</h2>
        <p className="muted small">
          Public status: {configured ? 'All four details are filled in and show on /copyright.' : 'Not complete yet. The Copyright page shows the support e-mail as the contact.'}
        </p>
        <label className="field">
          <span>Agent name</span>
          <input
            type="text"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            maxLength={120}
            placeholder="Full legal name of the agent or department"
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>Mailing address</span>
          <textarea
            value={form.address}
            onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
            maxLength={300}
            rows={3}
            placeholder="Street address or P.O. Box for copyright notices"
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>Phone</span>
          <input
            type="tel"
            value={form.phone}
            onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
            maxLength={40}
            placeholder="Phone number for copyright notices"
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>E-mail</span>
          <input
            type="email"
            value={form.email}
            onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            maxLength={120}
            placeholder="Copyright notices e-mail"
            autoComplete="off"
          />
        </label>
        <div className="m3-plan-actions">
          <button type="submit" className="btn btn-gold" disabled={busy}>
            <Check size={16} /> {busy ? 'Saving…' : 'Save copyright agent details'}
          </button>
        </div>
        <p className="field-hint">Leave fields blank until you have the real details. Partial details are saved but do not show as a full agent listing until all four are filled in.</p>
      </form>
    </div>
  );
}

interface DeleteLookup {
  account: {
    id: number;
    name: string;
    handle: string;
    role: string;
    email: string;
    createdAt: string;
    deactivated: boolean;
    walletCents: number;
    pendingPayouts: number;
    subscription: boolean;
  };
  confirmHint: string;
}

// Admin "Delete account" tool. Refuses admin accounts, balances, open battles and more.
function DeleteAccountCard() {
  const [handle, setHandle] = useState('');
  const [lookup, setLookup] = useState<DeleteLookup | null>(null);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const find = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('lookup');
    setError('');
    setNotice('');
    setLookup(null);
    setConfirm('');
    try {
      const res = await api<DeleteLookup>(`/api/admin/users/lookup?handle=${encodeURIComponent(handle.trim())}`);
      setLookup(res);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const remove = async () => {
    if (!lookup) return;
    setBusy('delete');
    setError('');
    setNotice('');
    try {
      const res = await api<{ message: string }>(`/api/admin/users/${lookup.account.id}`, {
        method: 'DELETE',
        body: { confirmHandle: confirm.trim() },
      });
      setNotice(res.message);
      setLookup(null);
      setConfirm('');
      setHandle('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const typed = confirm.trim().replace(/\s+/g, '').replace(/^@+/, '').toLowerCase();
  const matches = !!lookup && typed.length > 0 && typed === lookup.account.handle.toLowerCase();

  return (
    <div className="card" style={{ padding: 18 }}>
      <span className="section-kicker">
        <UserX size={14} /> Delete account
      </span>
      <h3 className="display">REMOVE AN ACCOUNT</h3>
      <p className="muted small">
        Type the account handle, check the account, then type the handle again to confirm. Refused for admin accounts and accounts with a wallet
        balance, pending payout, active subscription, or open battle, tournament or room entry. Refunds and payouts are not touched. The action is
        logged.
      </p>
      <form onSubmit={find} className="delete-account-form">
        <label className="field">
          <span className="sr-only">Account handle</span>
          <input
            type="text"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            placeholder="Account handle (with or without @)"
            aria-label="Account handle to look up"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        <button type="submit" className="btn btn-outline" disabled={!handle.trim() || busy === 'lookup'}>
          {busy === 'lookup' ? 'Looking up…' : 'Look up account'}
        </button>
      </form>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="notice notice-good" role="status">
          <Check size={15} /> {notice}
        </div>
      )}
      {lookup && (
        <div className="notice notice-info" style={{ display: 'block' }}>
          <p>
            <strong>{lookup.account.name}</strong> · @{lookup.account.handle} · id {lookup.account.id} · {lookup.account.role}
          </p>
          <p className="muted small">
            {lookup.account.email} · joined {new Date(lookup.account.createdAt).toLocaleDateString()} · wallet {formatCents(lookup.account.walletCents)} · pending
            payouts {lookup.account.pendingPayouts} · subscription {lookup.account.subscription ? 'active' : 'none'}
          </p>
          {lookup.account.deactivated && <p>This account was already deleted.</p>}
          <label className="field" style={{ marginTop: 10 }}>
            <span>{lookup.confirmHint}</span>
            <input
              type="text"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder={`@${lookup.account.handle}`}
              aria-label="Type the account handle to confirm deletion"
              autoComplete="off"
            />
          </label>
          <button type="button" className="btn btn-red" onClick={remove} disabled={!matches || busy === 'delete'} style={{ marginTop: 10 }}>
            <Trash2 size={15} /> {busy === 'delete' ? 'Deleting…' : 'Delete account'}
          </button>
        </div>
      )}
    </div>
  );
}

// Admin weekly theme card: one theme per week, shown on Home and Tonight.
function ThemeSettingsCard() {
  const [current, setCurrent] = useState<{ key: string; title: string; description: string } | null>(null);
  const [themes, setThemes] = useState<Array<{ key: string; title: string; description: string }>>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api<{ current: any; themes: any[] }>('/api/admin/themes');
      setCurrent(res.current);
      setThemes(res.themes || []);
      setTitle(res.current?.title || '');
      setDescription(res.current?.description || '');
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api<{ message: string }>('/api/admin/themes', { body: { title, description } });
      setNotice(res.message);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card" style={{ padding: 18 }}>
      <span className="section-kicker">
        <Megaphone size={14} /> Weekly theme
      </span>
      <h3 className="display">THEME OF THE WEEK</h3>
      <p className="muted small">
        One theme per week (resets Monday 12:00 AM Central). It shows on Home and Tonight. Creators can tag a song when entering a battle, and
        winners of themed battles earn the theme badge. Themes never change voting rules, matching or prices.
      </p>
      <form onSubmit={save} style={{ display: 'grid', gap: 10, marginTop: 10 }}>
        <label className="field">
          <span>Theme title</span>
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={40} placeholder="Throwback Week" />
        </label>
        <label className="field">
          <span>Short description</span>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={140}
            placeholder="Songs that bring back a favorite era."
          />
        </label>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        {notice && (
          <div className="notice notice-good" role="status">
            <Check size={15} /> {notice}
          </div>
        )}
        <div>
          <button type="submit" className="btn btn-gold" disabled={busy || title.trim().length < 2}>
            {busy ? 'Saving…' : current ? 'Update this week\'s theme' : 'Set this week\'s theme'}
          </button>
        </div>
      </form>
      {themes.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <strong className="small">Recent themes</strong>
          {themes.slice(0, 6).map((t) => (
            <p key={t.key} className="muted small" style={{ margin: '4px 0' }}>
              {t.key}: {t.title}{t.key === current?.key ? ' (current)' : ''} — {t.description}
            </p>
          ))}
        </div>
      )}
      <button type="button" className="btn btn-ghost btn-sm" onClick={load} style={{ marginTop: 10 }}>
        <RefreshCw size={14} /> Refresh
      </button>
    </div>
  );
}

// Admin tournament prizes: entry is free for everyone. The admin sets the cash prize,
// who funds it (a sponsor name or Song Face-Off), and the champion/runner-up split.
function TournamentSettingsCard() {
  const [items, setItems] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [drafts, setDrafts] = useState<Record<number, { prize: string; funder: string; first: string; second: string }>>({});
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [genre, setGenre] = useState('Pop');
  const [startsAt, setStartsAt] = useState('');
  const [newPrize, setNewPrize] = useState('0');
  const [newFunder, setNewFunder] = useState('Song Face-Off');
  const [newFirst, setNewFirst] = useState('70');
  const [newSecond, setNewSecond] = useState('30');

  const load = useCallback(async () => {
    try {
      const res = await api<{ tournaments: Tournament[] }>('/api/tournaments');
      const list = res.tournaments || [];
      setItems(list);
      setDrafts((prev) => {
        const next = { ...prev };
        for (const t of list) {
          if (!next[t.id]) {
            next[t.id] = {
              prize: ((t.prizeCents || 0) / 100).toFixed(2),
              funder: t.prizeFunder || 'Song Face-Off',
              first: String(t.prizeFirstPct ?? 70),
              second: String(t.prizeSecondPct ?? 30),
            };
          }
        }
        return next;
      });
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('create');
    setError('');
    setNotice('');
    try {
      const res = await api<{ message: string }>('/api/admin/tournaments', {
        body: {
          name,
          description,
          ...(genre === '__open__' ? { openGenre: true } : { genre }),
          ...(startsAt ? { startsAt: new Date(startsAt).toISOString() } : {}),
          prizeCents: Math.round(Number(newPrize || 0) * 100),
          prizeFunder: newFunder,
          prizeFirstPct: Number(newFirst),
          prizeSecondPct: Number(newSecond),
        },
      });
      setNotice(res.message);
      setName('');
      setDescription('');
      setStartsAt('');
      setNewPrize('0');
      setNewFunder('Song Face-Off');
      setNewFirst('70');
      setNewSecond('30');
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const savePrize = async (t: Tournament) => {
    const d = drafts[t.id];
    if (!d) return;
    setBusy(`t${t.id}`);
    setError('');
    setNotice('');
    try {
      const res = await api<{ message: string }>(`/api/admin/tournaments/${t.id}`, {
        method: 'PATCH',
        body: {
          prizeCents: Math.round(Number(d.prize || 0) * 100),
          prizeFunder: d.funder,
          prizeFirstPct: Number(d.first),
          prizeSecondPct: Number(d.second),
        },
      });
      setNotice(`${t.name}: ${res.message}`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const setDraft = (id: number, patch: Partial<{ prize: string; funder: string; first: string; second: string }>) => {
    setDrafts((prev) => ({
      ...prev,
      [id]: { prize: prev[id]?.prize ?? '0', funder: prev[id]?.funder ?? 'Song Face-Off', first: prev[id]?.first ?? '70', second: prev[id]?.second ?? '30', ...patch },
    }));
  };

  return (
    <div className="admin-report-list">
      <div className="notice notice-info">
        <Trophy size={15} />
        <span>
          <strong>Free tournament entry.</strong> Every tournament is free to enter. Entry fees never fund prizes. Set the cash prize, who funds it (a sponsor
          name or Song Face-Off), and the champion and runner-up split. Set the prize to $0.00 for a title-only tournament: the winner gets the Champion
          title, a tournament badge, and a Hall of Fame spot.
        </span>
      </div>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="notice notice-good" role="status">
          <Check size={15} /> {notice}
        </div>
      )}
      <form className="card" style={{ padding: 18, display: 'grid', gap: 10 }} onSubmit={create} noValidate>
        <span className="section-kicker">
          <Trophy size={14} /> New tournament
        </span>
        <h3 className="display">OPEN A FREE TOURNAMENT</h3>
        <label className="field">
          <span>Name</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Weekend Knockout · Pop" />
        </label>
        <label className="field">
          <span>Description</span>
          <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={400} placeholder="8 songs. One bracket. Entry is free." />
        </label>
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
          <label className="field">
            <span>Genre</span>
            <select value={genre} onChange={(e) => setGenre(e.target.value)}>
              <option value="__open__">Open Genre</option>
              {GENRES.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Start time (optional)</span>
            <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </label>
        </div>
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))' }}>
          <label className="field">
            <span>Cash prize (USD)</span>
            <input type="text" inputMode="decimal" value={newPrize} onChange={(e) => setNewPrize(e.target.value)} placeholder="0.00" />
          </label>
          <label className="field">
            <span>Prize funded by</span>
            <input type="text" value={newFunder} onChange={(e) => setNewFunder(e.target.value)} maxLength={80} placeholder="Sponsor name or Song Face-Off" />
          </label>
          <label className="field">
            <span>Champion %</span>
            <input type="number" min={0} max={100} value={newFirst} onChange={(e) => setNewFirst(e.target.value)} />
          </label>
          <label className="field">
            <span>Runner-up %</span>
            <input type="number" min={0} max={100} value={newSecond} onChange={(e) => setNewSecond(e.target.value)} />
          </label>
        </div>
        <div>
          <button type="submit" className="btn btn-gold" disabled={busy === 'create' || name.trim().length < 3}>
            {busy === 'create' ? 'Creating…' : 'Create free tournament'}
          </button>
        </div>
      </form>

      <div className="section-head compact">
        <div>
          <span className="section-kicker">
            <Trophy size={14} /> Tournament prizes
          </span>
          <h3 className="display section-title">SET EACH PRIZE AND FUNDER</h3>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => load()}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>
      {loading ? (
        <div className="card skeleton-card">
          <div className="skeleton skeleton-line wide" />
          <div className="skeleton skeleton-line" />
        </div>
      ) : items.length === 0 ? (
        <div className="empty-state card">
          <Trophy size={26} />
          <h3>No tournaments yet</h3>
          <p>Open a free tournament above.</p>
        </div>
      ) : (
        items.map((t) => {
          const d = drafts[t.id] || { prize: '0', funder: 'Song Face-Off', first: '70', second: '30' };
          const locked = t.status === 'finished' || t.status === 'cancelled';
          return (
            <div key={t.id} className="card" style={{ padding: 18 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'baseline', justifyContent: 'space-between' }}>
                <strong>{t.name}</strong>
                <span className="meta-chip">
                  {t.status} · Entry free · {t.entriesCount}/{t.maxEntries} songs
                </span>
              </div>
              <p className="muted small" style={{ margin: '6px 0 10px' }}>
                {t.genre ? `${t.genre} only` : 'Open Genre'} · Starts {new Date(t.startsAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
              </p>
              {locked ? (
                <p className="muted small">
                  {t.hasCashPrize ? `${formatCents(t.prizeCents)} prize funded by ${t.prizeFunder}, split ${t.prizeFirstPct}% / ${t.prizeSecondPct}%.` : 'No cash prize. Champion gets the title, badge, and Hall of Fame spot.'} The prize is locked after the tournament ends.
                </p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    savePrize(t);
                  }}
                  noValidate
                  style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', alignItems: 'end' }}
                >
                  <label className="field">
                    <span>Cash prize (USD)</span>
                    <input type="text" inputMode="decimal" value={d.prize} onChange={(e) => setDraft(t.id, { prize: e.target.value })} />
                  </label>
                  <label className="field">
                    <span>Prize funded by</span>
                    <input type="text" value={d.funder} maxLength={80} onChange={(e) => setDraft(t.id, { funder: e.target.value })} placeholder="Sponsor name or Song Face-Off" />
                  </label>
                  <label className="field">
                    <span>Champion %</span>
                    <input type="number" min={0} max={100} value={d.first} onChange={(e) => setDraft(t.id, { first: e.target.value })} />
                  </label>
                  <label className="field">
                    <span>Runner-up %</span>
                    <input type="number" min={0} max={100} value={d.second} onChange={(e) => setDraft(t.id, { second: e.target.value })} />
                  </label>
                  <button type="submit" className="btn btn-gold btn-sm" disabled={busy === `t${t.id}`}>
                    {busy === `t${t.id}` ? 'Saving…' : 'Save prize'}
                  </button>
                </form>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

export default function Admin({ embedded = false }: { embedded?: boolean } = {}) {
  const { user, loading: authLoading } = useAuth();
  const [view, setView] = useState<'review' | 'money' | 'stage4' | 'tournaments' | 'email' | 'copyright' | 'poster' | 'backup' | 'themes' | 'accounts'>('review');

  if (authLoading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <ShieldAlert className="spin-slow" size={28} />
          <h1 className="display">LOADING SONG FACE-OFF TEAM…</h1>
        </div>
      </div>
    );
  }

  if (!user || user.role !== 'admin') {
    return (
      <div className="container page-narrow upload-gate">
        <div className="card gate-card">
          <span className="gate-icon">
            <Lock size={26} />
          </span>
          <span className="section-kicker">Song Face-Off Team only</span>
          <h1 className="display">SONG FACE-OFF TEAM</h1>
          <p>Only the Song Face-Off Team can open the human review queue for flagged songs, chat, category cheating, genre cheating, and copyright claims.</p>
          <Link to="/" className="btn btn-gold btn-lg">
            Back to the stage
          </Link>
        </div>
      </div>
    );
  }

  if (!embedded) {
    return <Navigate to="/me" replace />;
  }

  return (
    <div className="team-admin-tools section stage2-page admin-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <ShieldAlert size={14} /> Team tools
          </span>
          <h2 className="display section-title">HUMAN REVIEW QUEUE</h2>
        </div>
        <p className="section-sub">
          Flagged songs, flagged chat, category cheating, genre cheating, and copyright claims land here. A first report never auto-bans. A human decides.
        </p>
      </div>

      <div className="chip-row admin-tabs admin-view-tabs">
        <button type="button" className={`filter-chip ${view === 'review' ? 'active' : ''}`} onClick={() => setView('review')}>
          Human review queue
        </button>
        <button type="button" className={`filter-chip ${view === 'money' ? 'active' : ''}`} onClick={() => setView('money')}>
          Money queue
        </button>
        <button type="button" className={`filter-chip ${view === 'stage4' ? 'active' : ''}`} onClick={() => setView('stage4')}>
          Stage 4 queue
        </button>
        <button type="button" className={`filter-chip ${view === 'tournaments' ? 'active' : ''}`} onClick={() => setView('tournaments')}>
          Tournaments
        </button>
        <button type="button" className={`filter-chip ${view === 'email' ? 'active' : ''}`} onClick={() => setView('email')}>
          E-mail outbox
        </button>
        <button type="button" className={`filter-chip ${view === 'copyright' ? 'active' : ''}`} onClick={() => setView('copyright')}>
          Copyright agent
        </button>
        <button type="button" className={`filter-chip ${view === 'poster' ? 'active' : ''}`} onClick={() => setView('poster')}>
          Intro poster
        </button>
        <button type="button" className={`filter-chip ${view === 'backup' ? 'active' : ''}`} onClick={() => setView('backup')}>
          Backups
        </button>
        <button type="button" className={`filter-chip ${view === 'themes' ? 'active' : ''}`} onClick={() => setView('themes')}>
          Weekly theme
        </button>
        <button type="button" className={`filter-chip ${view === 'accounts' ? 'active' : ''}`} onClick={() => setView('accounts')}>
          Delete account
        </button>
      </div>

      {view === 'tournaments' ? (
        <TournamentSettingsCard />
      ) : view === 'themes' ? (
        <ThemeSettingsCard />
      ) : view === 'accounts' ? (
        <DeleteAccountCard />
      ) : view === 'poster' ? (
        <IntroPosterCard />
      ) : view === 'backup' ? (
        <BackupCard />
      ) : view === 'money' ? (
        <MoneyQueue />
      ) : view === 'email' ? (
        <EmailOutbox />
      ) : view === 'copyright' ? (
        <CopyrightAgentSettings />
      ) : view === 'stage4' ? (
        <Stage4Queue
          onOpenMoney={() => setView('money')}
          onOpenReview={() => {
            setView('review');
          }}
        />
      ) : (
        <HumanReviewQueue />
      )}
    </div>
  );
}
