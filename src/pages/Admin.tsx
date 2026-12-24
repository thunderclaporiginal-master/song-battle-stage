import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, Database, Flag, Globe2, HandCoins, Lock, Megaphone, MessageSquare, Radio, RefreshCw, ShieldAlert, Trash2, Undo2, UserX, Wallet, X } from 'lucide-react';
import { api, errorMessage, formatCents, timeAgo } from '../api';
import { useAuth } from '../auth';
import IntroPosterCard from '../components/IntroPosterCard';
import { CATEGORY_META, GENRES, type WalletPayment, type WalletPayout } from '../types';

const CATEGORIES = Object.keys(CATEGORY_META);

interface Report {
  id: number;
  targetType: string;
  targetId: number;
  reason: string;
  details: string;
  status: string;
  source: string;
  createdAt: string;
  resolvedAt: string | null;
  resolution: string;
  reporter: { id: number; name: string; handle: string } | null;
  target: any;
}

function ReportCard({ report, onResolved }: { report: Report; onResolved: () => void }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [genre, setGenre] = useState('');
  const [category, setCategory] = useState('');
  const [showNote, setShowNote] = useState(false);

  const target = report.target || {};
  const song = target.song;
  const message = target.message;
  const user = target.user;
  const battle = target.battle;
  const isSongTarget = ['song', 'genre', 'category', 'copyright'].includes(report.targetType);

  const resolve = async (action: string, extra: Record<string, any> = {}) => {
    setBusy(action);
    setError('');
    try {
      await api(`/api/admin/reports/${report.id}/resolve`, { body: { action, note, ...extra } });
      onResolved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const severityClass = report.targetType === 'genre' || report.targetType === 'category' ? 'cheat' : report.targetType === 'copyright' ? 'copyright' : '';

  return (
    <div className={`card admin-report ${report.status}`}>
      <div className="admin-report-head">
        <div className="admin-tags">
          <span className={`report-type ${severityClass}`}>
            <Flag size={13} /> {report.targetType === 'genre' ? 'Genre cheating' : report.targetType === 'category' ? 'Category cheating' : report.targetType === 'copyright' ? 'Copyright claim' : report.targetType === 'message' ? 'Flagged chat' : report.targetType === 'user' ? 'Flagged account' : report.targetType === 'battle' ? 'Flagged battle' : 'Flagged song'}
          </span>
          {report.source === 'auto' && <span className="meta-chip">Auto flag</span>}
          <span className={`status-pill ${report.status}`}>{report.status}</span>
        </div>
        <span className="muted small">
          #{report.id} · {timeAgo(report.createdAt)} · {report.reporter ? `reported by ${report.reporter.name}` : 'system'}
        </span>
      </div>

      <div className="admin-report-body">
        <div className="admin-report-target">
          {isSongTarget && song && (
            <>
              <strong>
                <Link to={`/song/${song.id}`}>{song.title}</Link>
              </strong>
              <small>
                by {song.creatorName} · genre: <em>{song.genre}</em> · category: <em>{song.category}</em> · status: {song.status}
                {song.openGenre ? ' · Open Genre on' : ''}
              </small>
              {song.labelNote && (
                <p className="admin-details">
                  <strong>Upload label note:</strong> {song.labelNote}
                </p>
              )}
            </>
          )}
          {report.targetType === 'message' && (
            <>
              <strong>
                <MessageSquare size={14} /> Chat message
              </strong>
              {message ? (
                <small>
                  “{message.body}” · {message.userName} · {message.roomType} room #{message.roomId} · {message.deleted ? 'deleted' : 'visible'}
                </small>
              ) : (
                <small>Message record not found.</small>
              )}
            </>
          )}
          {report.targetType === 'user' && (
            <>
              <strong>
                <UserX size={14} /> {user?.name || `User #${report.targetId}`}
              </strong>
              <small>
                @{user?.handle || 'unknown'} · {user?.role || 'user'} · {user?.suspended ? 'currently suspended' : 'active'}
              </small>
            </>
          )}
          {report.targetType === 'battle' && (
            <>
              <strong>{battle ? `Battle #${battle.id}: ${battle.title}` : `Battle #${report.targetId}`}</strong>
              {battle && (
                <small>
                  {battle.songA?.title} ({battle.songA?.genre}) vs {battle.songB?.title} ({battle.songB?.genre}) · {battle.status}
                </small>
              )}
            </>
          )}
          <p className="admin-reason">
            <strong>Reason:</strong> {report.reason}
          </p>
          {report.details && <p className="admin-details">{report.details}</p>}
        </div>

        {report.status !== 'open' ? (
          <div className="admin-resolution">
            <Check size={15} /> <span>{report.resolution || `Marked ${report.status}.`}</span>
            {report.resolvedAt && <small> · {timeAgo(report.resolvedAt)}</small>}
          </div>
        ) : (
          <div className="admin-actions">
            <div className="admin-note-row">
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Review note (optional)"
                maxLength={400}
                aria-label="Review note"
              />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowNote((v) => !v)}>
                {showNote ? 'Hide tools' : 'More tools'}
              </button>
            </div>
            {showNote && (
              <div className="admin-extra">
                {isSongTarget && (
                  <div className="admin-reclassify">
                    <span className="filter-label">Reclassify song</span>
                    <select value={genre} onChange={(e) => setGenre(e.target.value)} aria-label="Correct genre">
                      <option value="">Keep genre ({song?.genre || '-'})</option>
                      {GENRES.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                    <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Correct category">
                      <option value="">Keep category ({song?.category || '-'})</option>
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={(!genre && !category) || !!busy}
                      onClick={() => resolve('reclassify', { genre, category })}
                    >
                      <RefreshCw size={14} /> {busy === 'reclassify' ? 'Saving…' : 'Apply reclassify'}
                    </button>
                  </div>
                )}
                <p className="muted small">
                  A first report never auto-bans. Choose a human action below. Suspend removes the account and pauses their songs for 7 days.
                </p>
              </div>
            )}
            <div className="admin-action-row">
              <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => resolve('dismiss')}>
                <X size={15} /> Dismiss
              </button>
              <button type="button" className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => resolve('warn')}>
                <AlertTriangle size={15} /> Warn
              </button>
              {(isSongTarget || report.targetType === 'message' || report.targetType === 'battle') && (
                <button type="button" className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => resolve('remove_content')}>
                  <Trash2 size={15} /> {busy === 'remove_content' ? 'Removing…' : 'Remove content'}
                </button>
              )}
              {(report.targetType === 'user' || isSongTarget || report.targetType === 'message') && (
                <button type="button" className="btn btn-red btn-sm" disabled={!!busy} onClick={() => resolve('suspend', { days: 7 })}>
                  <UserX size={15} /> {busy === 'suspend' ? 'Suspending…' : 'Suspend 7d'}
                </button>
              )}
            </div>
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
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
  payment: WalletPayment | null;
}

interface MoneyQueueData {
  payouts: WalletPayout[];
  refunds: MoneyRefund[];
  failedPayments: WalletPayment[];
  counts: { payouts: number; disputes: number; refunds: number; failed: number; total: number };
  history: { payouts: WalletPayout[]; refunds: MoneyRefund[] };
  platform: { feePctTips: number; feePctTournament: number; mode: string; tipsPlatformCutCents: number };
}

const PAYOUT_LABEL: Record<string, string> = {
  requested: 'Payout request',
  disputed: 'Payout dispute',
  paid: 'Paid (test mode)',
  cancelled: 'Cancelled · returned to wallet',
  rejected: 'Rejected',
};

function MoneyQueue() {
  const [data, setData] = useState<MoneyQueueData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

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
    setBusy(`p${p.id}:${action}`);
    setError('');
    try {
      await api(`/api/admin/money/payouts/${p.id}/resolve`, { body: { action } });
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
        <span className="filter-chip active">Refunds ({data?.counts.refunds ?? 0})</span>
        <span className="filter-chip active">Failed payments ({data?.counts.failed ?? 0})</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => load()}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <div className="notice notice-info">
        <Wallet size={15} />
        <span>
          <strong>Test mode money queue.</strong> Payout requests, payout disputes, refund requests, and failed test payments land here. A human decides.
          No real money moves. {data?.platform.mode === 'test' ? 'Test mode is on.' : 'Live mode is on.'}
        </span>
      </div>

      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}

      <section className="m3-list">
        <h3 className="display m3-block-title">PAYOUTS AND DISPUTES</h3>
        {data?.payouts.length ? (
          data.payouts.map((p) => (
            <div key={p.id} className="card admin-report">
              <div className="admin-report-head">
                <div className="admin-tags">
                  <span className={`report-type ${p.status === 'disputed' ? 'copyright' : ''}`}>
                    <HandCoins size={13} /> {PAYOUT_LABEL[p.status] || p.status}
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
                </div>
                <div className="admin-actions">
                  <div className="admin-action-row">
                    {p.status === 'requested' && (
                      <button type="button" className="btn btn-gold btn-sm" disabled={!!busy} onClick={() => resolvePayout(p, 'paid')}>
                        <Check size={15} /> {busy === `p${p.id}:paid` ? 'Saving…' : 'Mark paid (test)'}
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
          ))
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
        {data?.refunds.length ? (
          data.refunds.map((r) => (
            <div key={r.id} className="card admin-report">
              <div className="admin-report-head">
                <div className="admin-tags">
                  <span className="report-type">
                    <Undo2 size={13} /> Refund request
                  </span>
                  <span className="status-pill open">requested</span>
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
                </div>
                <div className="admin-actions">
                  <div className="admin-action-row">
                    <button type="button" className="btn btn-gold btn-sm" disabled={!!busy} onClick={() => resolveRefund(r, 'approve')}>
                      <Check size={15} /> {busy === `r${r.id}:approve` ? 'Approving…' : 'Approve refund'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => resolveRefund(r, 'deny')}>
                      <X size={15} /> {busy === `r${r.id}:deny` ? 'Saving…' : 'Deny'}
                    </button>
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
                    {p.summary} · {p.failureReason || 'Test card declined.'}
                  </small>
                </div>
                <div className="admin-actions">
                  <div className="admin-action-row">
                    <button type="button" className="btn btn-gold btn-sm" disabled={!!busy} onClick={() => resolveFailed(p, 'retry')}>
                      <RefreshCw size={15} /> {busy === `f${p.id}:retry` ? 'Retrying…' : 'Retry test payment'}
                    </button>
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
            <p>Declined test payments appear here so you can retry or close them.</p>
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
                    {PAYOUT_LABEL[p.status] || p.status}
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
          stage. Payments are test mode only.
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
                        {q.days ? ` · ${q.days} days` : ''}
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
                    {s.battleId ? ` · Battle #${s.battleId}` : ''} · {s.days} days · booked by {s.bookerName || 'user'} · {timeAgo(s.createdAt)}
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

  return (
    <div className="card" style={{ padding: 20, maxWidth: 620 }}>
      <h3 className="display" style={{ fontSize: '1.5rem', marginBottom: 8 }}>
        DAILY DATABASE BACKUP
      </h3>
      <p className="muted small">
        A copy of the database is saved once a day in a private GitHub repo, off this server. The last {data?.keepDays ?? 14} days
        are kept. Old copies are removed by themselves.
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
                <strong>{b.date}</strong> · {(b.size / 1024).toFixed(0)} KB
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

export default function Admin() {
  const { user, loading: authLoading } = useAuth();
  const [view, setView] = useState<'review' | 'money' | 'stage4' | 'email' | 'poster' | 'backup'>('review');
  const [status, setStatus] = useState('open');
  const [data, setData] = useState<{ reports: Report[]; counts: { open: number; resolved: number; dismissed: number; total: number } } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!user || user.role !== 'admin') {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await api<{ reports: Report[]; counts: { open: number; resolved: number; dismissed: number; total: number } }>(`/api/admin/queue?status=${status}`);
      setData(res);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [status, user]);

  useEffect(() => {
    load();
  }, [load]);

  if (authLoading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <ShieldAlert className="spin-slow" size={28} />
          <h1 className="display">LOADING REVIEW QUEUE…</h1>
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
          <span className="section-kicker">Human review only</span>
          <h1 className="display">ADMIN REVIEW QUEUE</h1>
          <p>Only stage admins can open the human review queue for flagged songs, chat, category cheating, genre cheating, and copyright claims.</p>
          <Link to="/" className="btn btn-gold btn-lg">
            Back to the stage
          </Link>
        </div>
      </div>
    );
  }

  const tabs: Array<[string, string]> = [
    ['open', `Open (${data?.counts.open ?? 0})`],
    ['resolved', `Resolved (${data?.counts.resolved ?? 0})`],
    ['dismissed', `Dismissed (${data?.counts.dismissed ?? 0})`],
    ['all', `All (${data?.counts.total ?? 0})`],
  ];

  return (
    <div className="container section stage2-page admin-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <ShieldAlert size={14} /> Admin only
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
        <button type="button" className={`filter-chip ${view === 'email' ? 'active' : ''}`} onClick={() => setView('email')}>
          E-mail outbox
        </button>
        <button type="button" className={`filter-chip ${view === 'poster' ? 'active' : ''}`} onClick={() => setView('poster')}>
          Intro poster
        </button>
        <button type="button" className={`filter-chip ${view === 'backup' ? 'active' : ''}`} onClick={() => setView('backup')}>
          Backups
        </button>
      </div>

      {view === 'poster' ? (
        <IntroPosterCard />
      ) : view === 'backup' ? (
        <BackupCard />
      ) : view === 'money' ? (
        <MoneyQueue />
      ) : view === 'email' ? (
        <EmailOutbox />
      ) : view === 'stage4' ? (
        <Stage4Queue
          onOpenMoney={() => setView('money')}
          onOpenReview={() => {
            setView('review');
            setStatus('open');
          }}
        />
      ) : (
        <>
      <div className="chip-row admin-tabs">
        {tabs.map(([value, label]) => (
          <button key={value} type="button" className={`filter-chip ${status === value ? 'active' : ''}`} onClick={() => setStatus(value)}>
            {label}
          </button>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" onClick={load}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      <div className="notice notice-info">
        <Globe2 size={15} />
        <span>
          <strong>Genre cheating example:</strong> a Country song uploaded as Trap to dodge competition. Flag it for review. Do not auto-ban on first report.{' '}
          <strong>Category cheating</strong> works the same way.
        </span>
      </div>

      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <div className="admin-report-list">
          {[0, 1].map((i) => (
            <div className="card skeleton-card" key={i}>
              <div className="skeleton skeleton-line wide" />
              <div className="skeleton skeleton-line" />
            </div>
          ))}
        </div>
      ) : data?.reports.length ? (
        <div className="admin-report-list">
          {data.reports.map((r) => (
            <ReportCard key={r.id} report={r} onResolved={load} />
          ))}
        </div>
      ) : (
        <div className="empty-state card">
          <Check size={28} />
          <h3>Nothing in this tab</h3>
          <p>The human review queue is clear for this status.</p>
        </div>
      )}
        </>
      )}
    </div>
  );
}
