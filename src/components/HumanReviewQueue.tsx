import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, Flag, Globe2, MessageSquare, RefreshCw, Trash2, UserX, X } from 'lucide-react';
import { api, errorMessage, timeAgo } from '../api';
import { useAuth } from '../auth';
import { CATEGORY_META, GENRES } from '../types';

const CATEGORIES = Object.keys(CATEGORY_META);

export interface Report {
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

type QueueData = { reports: Report[]; counts: { open: number; resolved: number; dismissed: number; total: number } };

export default function HumanReviewQueue() {
  const { user } = useAuth();
  const [status, setStatus] = useState('open');
  const [data, setData] = useState<QueueData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!user || user.role !== 'admin') {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await api<QueueData>(`/api/admin/queue?status=${status}`);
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

  if (!user || user.role !== 'admin') return null;

  const tabs: Array<[string, string]> = [
    ['open', `Open (${data?.counts.open ?? 0})`],
    ['resolved', `Resolved (${data?.counts.resolved ?? 0})`],
    ['dismissed', `Dismissed (${data?.counts.dismissed ?? 0})`],
    ['all', `All (${data?.counts.total ?? 0})`],
  ];

  return (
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
  );
}
