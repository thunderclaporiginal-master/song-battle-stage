import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BarChart3, Check, CreditCard, Image as ImageIcon, Radio, ShieldCheck, Sparkles } from 'lucide-react';
import { api, errorMessage, formatCents } from '../api';
import PageArt from '../components/PageArt';
import { HOST_PRICE_RULE, ROOM_ENTRY_DETAILS, ROOM_RENT_RULE } from '../ruleCopy';
import { useAuth } from '../auth';
import { goToCheckout, isLocalTestMode, PayLegalLinks, usePaymentMode } from '../payments';
import { GENRES } from '../types';

const TEST_CARD = '4242 4242 4242 4242';

interface RoomAnalytics {
  views: number;
  votes: number;
  shares: number;
  clicks: number;
  entries: number;
  revenueCents: number;
  roomFeeCents: number;
  entryGrossCents: number;
  hostPayoutCents: number;
}

interface RoomInfo {
  id: number;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  hostName: string;
  ownerName: string;
  logoUrl: string | null;
  logoText: string;
  accentColor: string;
  genre: string | null;
  openGenre: boolean;
  entryPriceCents: number;
  feeCents: number;
  status: string;
  expiresAt: string;
  rejectionReason: string | null;
  liveBattlesCount: number;
  waitingEntries: number;
  rules: string;
  analytics?: RoomAnalytics;
}

interface RoomsRes {
  rooms: RoomInfo[];
  myRooms: RoomInfo[];
  feeCents: number;
  days: number;
  entryMaxCents: number;
  paymentMode: string;
}

function statusLabel(status: string): string {
  if (status === 'pending') return 'Waiting for review';
  if (status === 'active') return 'Live';
  if (status === 'rejected') return 'Rejected';
  if (status === 'cancelled') return 'Cancelled';
  return status;
}

function RoomLogo({ room, size = 'md' }: { room: RoomInfo; size?: 'sm' | 'md' }) {
  return (
    <span className={`room-logo room-logo-${size}`} style={{ borderColor: room.accentColor }}>
      {room.logoUrl ? <img src={room.logoUrl} alt={`${room.name} logo`} /> : <span>{room.logoText || room.name.slice(0, 2).toUpperCase()}</span>}
    </span>
  );
}

function RoomStats({ analytics }: { analytics: RoomAnalytics }) {
  const stats: Array<[string, string | number]> = [
    ['Views', analytics.views],
    ['Votes', analytics.votes],
    ['Shares', analytics.shares],
    ['Clicks', analytics.clicks],
    ['Entries', analytics.entries],
    ['Revenue', formatCents(analytics.revenueCents)],
  ];
  return (
    <div className="m3-stat-grid stage4-stats stage4-analytics">
      {stats.map(([label, value]) => (
        <div className="m3-stat-card" key={label}>
          <strong>{value}</strong>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

export default function Rooms() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const paymentMode = usePaymentMode();
  const localTest = isLocalTestMode(paymentMode);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [data, setData] = useState<RoomsRes | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [receiptCode, setReceiptCode] = useState('');
  const [name, setName] = useState('');
  const [hostName, setHostName] = useState('');
  const [tagline, setTagline] = useState('');
  const [description, setDescription] = useState('');
  const [logoText, setLogoText] = useState('');
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [accentColor, setAccentColor] = useState('#f5b942');
  const [genre, setGenre] = useState(GENRES[0]);
  const [openGenre, setOpenGenre] = useState(false);
  const [entryPrice, setEntryPrice] = useState('2.00');
  const [cardNumber, setCardNumber] = useState(TEST_CARD);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api<RoomsRes>('/api/rooms');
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
  }, [load, user?.id]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    setError('');
    setNotice('');
    setReceiptCode('');
    try {
      const dollars = Number(entryPrice);
      const cents = Number.isFinite(dollars) ? Math.round(dollars * 100) : -1;
      if (cents < 0) {
        setError('Enter a room entry price of $0.00 or more.');
        setBusy(false);
        return;
      }
      const form = new FormData();
      form.append('name', name.trim());
      form.append('hostName', hostName.trim());
      form.append('tagline', tagline.trim());
      form.append('description', description.trim());
      form.append('logoText', logoText.trim());
      form.append('accentColor', accentColor);
      form.append('openGenre', openGenre ? 'true' : 'false');
      if (!openGenre) form.append('genre', genre);
      form.append('entryPriceCents', String(cents));
      if (isLocalTestMode(paymentMode)) form.append('cardNumber', cardNumber);
      if (logoFile) form.append('logo', logoFile);
      const res = await api<{ message: string; receiptCode?: string; room?: RoomInfo; checkoutUrl?: string }>('/api/rooms', { body: form });
      if (goToCheckout(res)) return;
      setNotice(res.message);
      setReceiptCode(res.receiptCode || '');
      setName('');
      setHostName('');
      setTagline('');
      setDescription('');
      setLogoText('');
      setLogoFile(null);
      setOpenGenre(false);
      if (fileRef.current) fileRef.current.value = '';
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const fee = formatCents(data?.feeCents ?? 999);

  return (
    <div className="m3-page stage4-page rooms-page">
      <div className="container">
        <div className="section-head compact">
          <div>
            <span className="section-kicker">
              <Radio size={14} /> White-label battle rooms
            </span>
            <h1 className="display section-title">RENT YOUR OWN BATTLE ROOM</h1>
          </div>
          <p className="section-sub">
            Bars, schools, churches, radio shows, and creators rent a room with their own name, logo, genre rules, and entry price. You run the night. The
            system automates battles, voting, reveal, chat, and the payout record. Host earnings wait 7 days before a payout request.
          </p>
          <PageArt name="rooms" />
        </div>

        <div className="notice notice-info">
          <ShieldCheck size={15} />
          <span>
            <strong>Free to fans:</strong> Public chat and voting are free for every account. The paid private room buys host controls only, not votes.
            Hosts and admins cannot enter their own rooms. Hosts, moderators, and admins cannot vote in their own rooms and cannot remove a vote.
          </span>
        </div>

        <div className="card stage4-card">
          <span className="section-kicker">
            <ShieldCheck size={14} /> Room rent{localTest ? ' (test mode)' : ''}
          </span>
          <p>
            {ROOM_RENT_RULE}
            {localTest ? ' No real money moves yet.' : ''}
          </p>
        </div>

        <div className="notice notice-info">
          <ShieldCheck size={15} />
          <span>{HOST_PRICE_RULE}</span>
        </div>

        <details className="card stage4-card">
          <summary>Refund and payout details</summary>
          <p className="muted small">{ROOM_ENTRY_DETAILS}</p>
        </details>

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

        {loading ? (
          <div className="card skeleton-card">
            <div className="skeleton skeleton-line wide" />
            <div className="skeleton skeleton-line" />
          </div>
        ) : (
          <>
            <div className="stage4-grid rooms-top">
              <section className="card stage4-card" id="book-room">
                <div className="section-kicker">
                  <Sparkles size={14} /> Book a room
                </div>
                <h2 className="display stage4-card-title">ROOM DETAILS</h2>
                {isAdmin ? (
                  <p className="muted">Admin accounts only run the site. Use a creator account to book a room.</p>
                ) : user ? (
                  <form className="m3-pro-form stage4-form" onSubmit={submit} noValidate>
                    <div className="stage4-form-grid">
                      <label className="field">
                        <span>Room name</span>
                        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Blue Room Fridays" required />
                      </label>
                      <label className="field">
                        <span>Host name shown to fans (optional)</span>
                        <input value={hostName} onChange={(e) => setHostName(e.target.value)} maxLength={60} placeholder={user.name} />
                      </label>
                    </div>
                    <label className="field">
                      <span>Tagline</span>
                      <input value={tagline} onChange={(e) => setTagline(e.target.value)} maxLength={140} placeholder="Live from the Blue Room every Friday" />
                    </label>
                    <label className="field">
                      <span>Description (optional)</span>
                      <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={400} rows={3} placeholder="Tell artists and fans what your night is about." />
                    </label>
                    <div className="stage4-form-grid">
                      <label className="field">
                        <span>Logo text (short monogram, optional with image)</span>
                        <input value={logoText} onChange={(e) => setLogoText(e.target.value)} maxLength={16} placeholder="BLUE" />
                      </label>
                      <label className="field">
                        <span>Logo image (PNG, JPG, WebP, max 3 MB)</span>
                        <span className="stage4-file">
                          <ImageIcon size={15} />
                          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setLogoFile(e.target.files?.[0] || null)} />
                        </span>
                      </label>
                    </div>
                    <div className="stage4-form-grid">
                      <label className="field">
                        <span>Genre rule</span>
                        <select value={openGenre ? 'open' : genre} onChange={(e) => { if (e.target.value === 'open') setOpenGenre(true); else { setOpenGenre(false); setGenre(e.target.value); } }}>
                          {GENRES.map((g) => (
                            <option key={g} value={g}>
                              Same genre only: {g}
                            </option>
                          ))}
                          <option value="open">Open Genre (chosen on purpose)</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>Entry price per song in dollars (host keeps entry fees minus card fees)</span>
                        <input value={entryPrice} onChange={(e) => setEntryPrice(e.target.value)} inputMode="decimal" placeholder="2.00" />
                      </label>
                    </div>
                    <p className="field-hint">
                      {openGenre
                        ? 'Open Genre is on because you chose it. Any genre can enter your room.'
                        : `Same genre is the default. Only ${genre} songs can enter this room. To open it to all genres, pick Open Genre on purpose.`}{' '}
                      Entry price can be $0.00 to {formatCents(data?.entryMaxCents ?? 10000)}.
                    </p>
                    <div className="stage4-form-grid">
                      <label className="field">
                        <span>Accent color</span>
                        <input value={accentColor} onChange={(e) => setAccentColor(e.target.value)} maxLength={7} placeholder="#f5b942" />
                      </label>
                      {localTest && (
                        <label className="field">
                          <span>Test card number</span>
                          <input value={cardNumber} onChange={(e) => setCardNumber(e.target.value)} inputMode="numeric" autoComplete="cc-number" placeholder={TEST_CARD} />
                        </label>
                      )}
                    </div>
                    {!localTest && <p className="field-hint">Secure checkout by Stripe. Cards are never stored on Song Face-Off.</p>}
                    <button type="submit" className="btn btn-gold btn-block" disabled={busy}>
                      <CreditCard size={16} /> {busy ? 'Booking room…' : `Book room · ${fee} platform fee${localTest ? ' (test mode)' : ''}`}
                    </button>
                    <PayLegalLinks />
                    <p className="field-hint">
                      {localTest ? 'Test mode only. 4242 4242 4242 4242 pays. 4000 0000 0000 0002 tests a failed payment. ' : ''}Your room goes to the review queue, then
                      runs for {data?.days ?? 30} day{(data?.days ?? 30) === 1 ? '' : 's'}. The platform keeps the room fee. Entry fees minus card fees go to the host
                      wallet.
                    </p>
                  </form>
                ) : (
                  <div className="m3-plan-actions">
                    <Link to="/login" className="btn btn-gold">
                      Log in to book a room <ArrowRight size={15} />
                    </Link>
                    <Link to="/register" className="btn btn-ghost">
                      Create a free account
                    </Link>
                  </div>
                )}
              </section>

              <div className="stage4-stack">
                <section className="card stage4-card">
                  <div className="section-kicker">
                    <BarChart3 size={14} /> Your rooms
                  </div>
                  <h2 className="display stage4-card-title">MY ROOMS & ANALYTICS</h2>
                  {!user ? (
                    <p className="muted">Log in to see your rooms, analytics, and payout records.</p>
                  ) : !data?.myRooms.length ? (
                    <p className="muted">No rooms yet. Book one on the left. You can open it after review.</p>
                  ) : (
                    <div className="stage4-list">
                      {data.myRooms.map((r) => (
                        <div key={r.id} className="stage4-item">
                          <div className="stage4-row-head">
                            <span className="stage4-row-head-left">
                              <RoomLogo room={r} size="sm" />
                              <Link to={`/rooms/${r.slug}`} className="stage4-row-title">
                                {r.name}
                              </Link>
                            </span>
                            <span className={`meta-chip ${r.status === 'active' ? 'gold-chip' : ''}`}>{statusLabel(r.status)}</span>
                          </div>
                          <p className="muted small">
                            {r.rules} · Entry {formatCents(r.entryPriceCents)} · {r.waitingEntries} waiting
                          </p>
                          {r.rejectionReason && <p className="small">Review note: {r.rejectionReason}</p>}
                          <div className="m3-pay-row">
                            <Link to={`/rooms/${r.slug}`} className="btn btn-gold btn-sm">
                              Open room <ArrowRight size={14} />
                            </Link>
                          </div>
                          {r.analytics && (
                            <>
                              <RoomStats analytics={r.analytics} />
                              <p className="field-hint">
                                Room fee {formatCents(r.analytics.roomFeeCents)} kept by platform · Entry gross {formatCents(r.analytics.entryGrossCents)} · Host
                                payout records {formatCents(r.analytics.hostPayoutCents)}
                              </p>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>

            <section className="stage4-section">
              <div className="section-head compact">
                <div>
                  <span className="section-kicker">
                    <Radio size={14} /> Open rooms
                  </span>
                  <h2 className="display section-title">ROOMS ON STAGE NOW</h2>
                </div>
                <p className="section-sub">Hosts run the night. Fans join free to chat and vote. Listen 20 seconds to each song to unlock a vote.</p>
              </div>
              {!data?.rooms.length ? (
                <div className="empty-state card">
                  <Radio size={28} />
                  <h3>No open rooms yet</h3>
                  <p>{isAdmin ? 'No open rooms yet.' : 'Book the first white-label battle room. It appears here after review.'}</p>
                  <div className="empty-actions">
                    {!isAdmin && (
                      <a href="#book-room" className="btn btn-gold">
                        Book a room <ArrowRight size={15} />
                      </a>
                    )}
                    <Link to="/how-it-works" className="btn btn-outline">
                      How it works
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="stage4-room-grid">
                  {data.rooms.map((r) => (
                    <Link key={r.id} to={`/rooms/${r.slug}`} className="card card-hover stage4-room-card" style={{ borderTopColor: r.accentColor }}>
                      <div className="stage4-room-head">
                        <RoomLogo room={r} />
                        <div>
                          <strong>{r.name}</strong>
                          <small className="muted">Host: {r.hostName}</small>
                        </div>
                      </div>
                      {r.tagline && <p className="stage4-room-tagline">{r.tagline}</p>}
                      <div className="chip-row">
                        <span className="meta-chip">{r.openGenre ? 'Open Genre night' : `${r.genre || 'Same genre'} only`}</span>
                        <span className="meta-chip gold-chip">Entry {formatCents(r.entryPriceCents)}</span>
                        {r.liveBattlesCount > 0 && (
                          <span className="meta-chip gold-chip">
                            {r.liveBattlesCount} live battle{r.liveBattlesCount === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>
                      <span className="card-go">
                        {r.waitingEntries >= 2 ? `${r.waitingEntries} entries waiting` : r.waitingEntries === 1 ? '1 entry waiting' : 'Open room'} <ArrowRight size={15} />
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
