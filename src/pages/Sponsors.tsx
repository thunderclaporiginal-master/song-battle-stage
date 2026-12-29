import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BarChart3, Check, CreditCard, Headphones, Image as ImageIcon, Megaphone, ShieldCheck, Sparkles } from 'lucide-react';
import { api, errorMessage, formatCents } from '../api';
import PageArt from '../components/PageArt';
import { SPONSOR_RULE } from '../ruleCopy';
import { useAuth } from '../auth';
import { goToCheckout, isLocalTestMode, PayLegalLinks, usePaymentMode } from '../payments';
import { GENRES } from '../types';
import { SponsorAdCard } from '../components/SponsorSlot';

const TEST_CARD = '4242 4242 4242 4242';

interface PackageItem {
  key: string;
  slotType: string;
  label: string;
  blurb: string;
  cents: number;
  days: number;
  requires: string | null;
}

interface SponsorAnalytics {
  views: number;
  votes: number;
  shares: number;
  clicks: number;
  ctaClicks: number;
  clickRatePct: number;
  shareClicks: number;
  entries: number;
  revenueCents: number;
  scopeBattleIds: number[];
  period: { startsAt: string; endsAt: string };
}

interface SponsorItem {
  id: number;
  name: string;
  tagline: string;
  slotType: string;
  slotLabel: string;
  genre: string | null;
  battleId: number | null;
  days: number;
  priceCents: number;
  status: string;
  startsAt: string;
  endsAt: string;
  logoUrl: string | null;
  logoText: string;
  linkUrl: string | null;
  ctaLabel: string;
  rejectionReason: string | null;
  analytics?: SponsorAnalytics;
}

interface LiveBattleOption {
  id: number;
  title: string;
  battleGenre: string | null;
  songA: { title: string };
  songB: { title: string };
}

function statusLabel(status: string): string {
  if (status === 'pending') return 'Waiting for review';
  if (status === 'active') return 'Live on stage';
  if (status === 'rejected') return 'Rejected';
  if (status === 'cancelled') return 'Cancelled';
  return 'Ended';
}

function when(iso: string): string {
  return new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function AnalyticsGrid({ analytics }: { analytics: SponsorAnalytics }) {
  const stats: Array<[string, string | number]> = [
    ['Views', analytics.views],
    ['Link clicks', analytics.ctaClicks],
    ['Click rate', `${analytics.clickRatePct ?? 0}%`],
    ['Votes', analytics.votes],
    ['Shares', analytics.shares],
    ['Entries', analytics.entries],
    ['Revenue', formatCents(analytics.revenueCents)],
  ];
  return (
    <div className="stage4-analytics-wrap">
      <div className="m3-stat-grid stage4-stats stage4-analytics">
        {stats.map(([label, value]) => (
          <div className="m3-stat-card" key={label}>
            <strong>{value}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <p className="field-hint">
        Views count once per visitor session. Link clicks count visits to your sponsor link. Click rate is link clicks divided by views.
      </p>
    </div>
  );
}

function slotPlaceText(key: string): string {
  if (key === 'genre_night') return 'Genre page · near the top';
  if (key === 'battle_slot') return 'Battle page · below the battle';
  return 'Home · right under the LIVE NOW card';
}

export default function Sponsors() {
  const { user } = useAuth();
  const paymentMode = usePaymentMode();
  const localTest = isLocalTestMode(paymentMode);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const bannerRef = useRef<HTMLInputElement | null>(null);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [mine, setMine] = useState<SponsorItem[]>([]);
  const [liveBattles, setLiveBattles] = useState<LiveBattleOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [slotType, setSlotType] = useState('homepage');
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [logoText, setLogoText] = useState('');
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [bannerPreview, setBannerPreview] = useState<string | null>(null);
  const [linkUrl, setLinkUrl] = useState('');
  const [ctaLabel, setCtaLabel] = useState('');
  const [genre, setGenre] = useState(GENRES[0]);
  const [battleId, setBattleId] = useState('');
  const [cardNumber, setCardNumber] = useState(TEST_CARD);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [receiptCode, setReceiptCode] = useState('');
  // No-account sponsor inquiry (visitors only). It goes to the admin queue, no payment.
  const [inqBrand, setInqBrand] = useState('');
  const [inqEmail, setInqEmail] = useState('');
  const [inqSlot, setInqSlot] = useState('homepage');
  const [inqLink, setInqLink] = useState('');
  const [inqNote, setInqNote] = useState('');
  const [inqBusy, setInqBusy] = useState(false);
  const [inqError, setInqError] = useState('');
  const [inqNotice, setInqNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const [pkgRes, battleRes] = await Promise.all([
        api<{ packages: PackageItem[] }>('/api/sponsors/packages'),
        api<{ battles: LiveBattleOption[] }>('/api/battles?status=live&limit=12'),
      ]);
      setPackages(pkgRes.packages);
      setLiveBattles(battleRes.battles || []);
      if (user) {
        const mineRes = await api<{ sponsors: SponsorItem[] }>('/api/sponsors/mine');
        setMine(mineRes.sponsors);
      } else {
        setMine([]);
      }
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

  useEffect(() => {
    if (slotType === 'battle_slot' && !battleId && liveBattles.length) setBattleId(String(liveBattles[0].id));
  }, [slotType, battleId, liveBattles]);

  // Local preview URLs for the picked logo and banner images.
  useEffect(() => {
    if (!logoFile) {
      setLogoPreview(null);
      return;
    }
    const url = URL.createObjectURL(logoFile);
    setLogoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  useEffect(() => {
    if (!bannerFile) {
      setBannerPreview(null);
      return;
    }
    const url = URL.createObjectURL(bannerFile);
    setBannerPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [bannerFile]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    setError('');
    setNotice('');
    setReceiptCode('');
    try {
      const form = new FormData();
      form.append('slotType', slotType);
      form.append('name', name.trim());
      form.append('tagline', tagline.trim());
      form.append('logoText', logoText.trim());
      form.append('ctaLabel', ctaLabel.trim());
      form.append('linkUrl', linkUrl.trim());
      if (isLocalTestMode(paymentMode)) form.append('cardNumber', cardNumber);
      if (slotType === 'genre_night') form.append('genre', genre);
      if (slotType === 'battle_slot') form.append('battleId', battleId);
      if (logoFile) form.append('logo', logoFile);
      if (bannerFile) form.append('banner', bannerFile);
      const res = await api<{ message: string; receiptCode?: string; checkoutUrl?: string }>('/api/sponsors/bookings', { body: form });
      if (goToCheckout(res)) return;
      setNotice(res.message);
      setReceiptCode(res.receiptCode || '');
      setName('');
      setTagline('');
      setLogoText('');
      setLogoFile(null);
      setBannerFile(null);
      setLinkUrl('');
      setCtaLabel('');
      if (fileRef.current) fileRef.current.value = '';
      if (bannerRef.current) bannerRef.current.value = '';
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitInquiry = async (e: FormEvent) => {
    e.preventDefault();
    setInqBusy(true);
    setInqError('');
    setInqNotice('');
    try {
      const res = await api<{ message: string }>('/api/sponsors/inquiries', {
        body: {
          brand: inqBrand.trim(),
          email: inqEmail.trim(),
          slot: inqSlot,
          linkUrl: inqLink.trim(),
          note: inqNote.trim(),
        },
      });
      setInqNotice(res.message);
      setInqBrand('');
      setInqEmail('');
      setInqLink('');
      setInqNote('');
    } catch (err) {
      setInqError(errorMessage(err));
    } finally {
      setInqBusy(false);
    }
  };

  const selected = packages.find((p) => p.key === slotType) || null;

  return (
    <div className="m3-page stage4-page sponsors-page">
      <div className="container">
        <div className="section-head compact">
          <div>
            <span className="section-kicker">
              <Megaphone size={14} /> Sponsor slots
            </span>
            <h1 className="display section-title">SPONSOR THE STAGE</h1>
          </div>
          <p className="section-sub">
            Sponsor a genre night, a live battle, or the homepage spotlight. Your banner, logo, name, and button show clean in page flow. They never
            cover a battle. Every sponsor is checked first.
          </p>
          <PageArt name="sponsors" />
        </div>

        <div className="notice notice-gold">
          <ShieldCheck size={15} />
          <span>
            {localTest && <strong>Test mode only. No real money moves. </strong>}Sponsor slots buy stage and reach only. They never buy votes or wins. Sponsor strips
            show to every visitor, including Fan Pass holders. {SPONSOR_RULE}
          </span>
        </div>

        <div className="notice notice-info">
          <Megaphone size={15} />
          <span>
            <strong>Sponsors and prizes:</strong> Sponsor top up is 0%. Sponsors never add to the prize pool.
          </span>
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

        {loading ? (
          <div className="card skeleton-card">
            <div className="skeleton skeleton-line wide" />
            <div className="skeleton skeleton-line" />
          </div>
        ) : (
          <div className="stage4-grid sponsors-top">
            <section className="card stage4-card">
              <div className="section-kicker">
                <Sparkles size={14} /> Pick a slot
              </div>
              <h2 className="display stage4-card-title">SPONSOR SLOTS</h2>
              <div className="stage4-pkg-grid">
                {packages.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    className={`stage4-pkg ${slotType === p.key ? 'active' : ''}`}
                    onClick={() => setSlotType(p.key)}
                    aria-pressed={slotType === p.key}
                    disabled={user?.role === 'admin'}
                  >
                    <span className="stage4-pkg-top">
                      <strong>{p.label}</strong>
                      <span className="gold-chip meta-chip">{formatCents(p.cents)}</span>
                    </span>
                    <small>{p.blurb}</small>
                    <em>
                      {p.days} day{p.days === 1 ? '' : 's'} · {p.requires === 'genre' ? 'Pick one genre' : p.requires === 'battle' ? 'Pick one live battle' : 'Under the LIVE NOW card'}
                    </em>
                  </button>
                ))}
              </div>

              {user?.role === 'admin' ? (
                <div className="notice notice-info">
                  Admin accounts only run the site. Use a creator or brand account to book sponsor slots.
                </div>
              ) : user ? (
                <form className="m3-pro-form stage4-form" onSubmit={submit} noValidate>
                  <div className="stage4-form-grid">
                    <label className="field">
                      <span>Sponsor name</span>
                      <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Blue Room Records" required />
                    </label>
                    <label className="field">
                      <span>Short line (optional)</span>
                      <input value={tagline} onChange={(e) => setTagline(e.target.value)} maxLength={120} placeholder="Live sessions every Friday" />
                    </label>
                  </div>
                  {slotType === 'genre_night' && (
                    <label className="field">
                      <span>Genre night</span>
                      <select value={genre} onChange={(e) => setGenre(e.target.value)}>
                        {GENRES.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {slotType === 'battle_slot' && (
                    <label className="field">
                      <span>Live battle to sponsor</span>
                      {liveBattles.length ? (
                        <select value={battleId} onChange={(e) => setBattleId(e.target.value)}>
                          {liveBattles.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.songA.title} vs {b.songB.title} · {b.title}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <p className="field-hint">No live battle right now. Wait for a battle to go live, then book this slot.</p>
                      )}
                    </label>
                  )}
                  <div className="stage4-form-grid">
                    <label className="field">
                      <span>Logo text (short monogram, optional with image)</span>
                      <input value={logoText} onChange={(e) => setLogoText(e.target.value)} maxLength={12} placeholder="BRR" />
                    </label>
                    <label className="field">
                      <span>Logo image (PNG, JPG, WebP, max 3 MB)</span>
                      <span className="stage4-file">
                        <ImageIcon size={15} />
                        <input
                          ref={fileRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => setLogoFile(e.target.files?.[0] || null)}
                        />
                      </span>
                    </label>
                  </div>
                  <label className="field">
                    <span>Promo banner image (wide, PNG, JPG, WebP, max 3 MB)</span>
                    <span className="stage4-file">
                      <ImageIcon size={15} />
                      <input
                        ref={bannerRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => setBannerFile(e.target.files?.[0] || null)}
                      />
                    </span>
                  </label>
                  <div className="stage4-form-grid">
                    <label className="field">
                      <span>Button label (optional)</span>
                      <input value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} maxLength={24} placeholder="Visit sponsor" />
                    </label>
                    <label className="field">
                      <span>Link (optional, http/https or a page path like /tonight)</span>
                      <input value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} maxLength={300} placeholder="https://your-site.com" inputMode="url" />
                    </label>
                  </div>
                  <div className="sponsor-preview">
                    <div className="section-kicker">
                      <Megaphone size={14} /> Live preview · {slotPlaceText(slotType)}
                    </div>
                    <div className="sponsor-items">
                      <SponsorAdCard
                        preview
                        s={{
                          name: name.trim() || 'Your brand name',
                          tagline: tagline.trim(),
                          slotType,
                          genre,
                          logoUrl: logoPreview,
                          logoText: logoText.trim(),
                          bannerUrl: bannerPreview,
                          ctaLabel: ctaLabel.trim() || 'Visit sponsor',
                        }}
                      />
                    </div>
                    <p className="field-hint">This is how your sponsor card looks on the stage. The banner sits on top and crops to a wide 3:1 strip.</p>
                  </div>
                  {localTest ? (
                    <label className="field">
                      <span>Test card number</span>
                      <input value={cardNumber} onChange={(e) => setCardNumber(e.target.value)} inputMode="numeric" autoComplete="cc-number" placeholder={TEST_CARD} />
                    </label>
                  ) : (
                    <p className="field-hint">Secure checkout by Stripe. Cards are never stored on Song Face-Off.</p>
                  )}
                  <button type="submit" className="btn btn-gold btn-block" disabled={busy || (slotType === 'battle_slot' && !liveBattles.length)}>
                    <CreditCard size={16} />{' '}
                    {busy ? 'Booking sponsor slot…' : `Book this slot · ${selected ? formatCents(selected.cents) : ''}${localTest ? ' (test mode)' : ''}`}
                  </button>
                  <PayLegalLinks />
                  <p className="field-hint">
                    {localTest ? 'Test mode only. 4242 4242 4242 4242 pays. 4000 0000 0000 0002 tests a failed payment. ' : ''}Your slot goes to the review queue, then
                    starts when approved and runs for {selected?.days || 7} day{(selected?.days || 7) === 1 ? '' : 's'}. No raw HTML is shown; names, lines, labels, and button text are plain
                    text. Images are checked as PNG, JPG, or WebP files.
                  </p>
                </form>
              ) : (
                <div className="sponsor-inquiry">
                  <div className="section-kicker">
                    <Megaphone size={14} /> Sponsor inquiry · no account needed
                  </div>
                  <p className="field-hint">
                    Leave your details. We reply by e-mail. If it is a fit, you make a free account then to book and pay. No account is
                    needed to ask, and no payment is taken now.
                  </p>
                  {inqError && (
                    <div className="form-error" role="alert">
                      {inqError}
                    </div>
                  )}
                  {inqNotice && (
                    <div className="notice notice-good" role="status">
                      <Check size={16} />
                      <span>{inqNotice}</span>
                    </div>
                  )}
                  <form className="m3-pro-form stage4-form" onSubmit={submitInquiry} noValidate>
                    <div className="stage4-form-grid">
                      <label className="field">
                        <span>Brand name</span>
                        <input value={inqBrand} onChange={(e) => setInqBrand(e.target.value)} maxLength={60} placeholder="e.g. Blue Room Records" required />
                      </label>
                      <label className="field">
                        <span>E-mail</span>
                        <input
                          type="email"
                          value={inqEmail}
                          onChange={(e) => setInqEmail(e.target.value)}
                          maxLength={120}
                          placeholder="you@example.com"
                          autoComplete="email"
                          required
                        />
                      </label>
                    </div>
                    <label className="field">
                      <span>Slot you want</span>
                      <select value={inqSlot} onChange={(e) => setInqSlot(e.target.value)}>
                        {packages.map((p) => (
                          <option key={p.key} value={p.key}>
                            {p.label} · {formatCents(p.cents)} · {p.days} day{p.days === 1 ? '' : 's'}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>Link (optional, http/https or a page path like /tonight)</span>
                      <input
                        value={inqLink}
                        onChange={(e) => setInqLink(e.target.value)}
                        maxLength={300}
                        placeholder="https://example.com"
                        inputMode="url"
                      />
                    </label>
                    <label className="field">
                      <span>Note (optional)</span>
                      <textarea
                        value={inqNote}
                        onChange={(e) => setInqNote(e.target.value)}
                        maxLength={600}
                        rows={3}
                        placeholder="What do you want to promote? Which night or battle?"
                      />
                    </label>
                    <button type="submit" className="btn btn-gold btn-block" disabled={inqBusy}>
                      <Megaphone size={16} /> {inqBusy ? 'Sending request…' : 'Send sponsor request'}
                    </button>
                    <p className="field-hint">
                      No payment now. No account now. Sponsor slots never buy votes or wins. Sponsors do not pick or endorse winners. Have an account already?{' '}
                      <Link to="/login?next=%2Fsponsors" className="text-link">
                        Log in to book now
                      </Link>
                      .
                    </p>
                  </form>
                </div>
              )}

              {!user && (
                <div className="sponsor-fan-invite">
                  <div>
                    <strong>
                      <Headphones size={15} /> Just here for the music?
                    </strong>
                    <p className="muted small">Fans listen, chat, and vote free. You only need a free account to join in.</p>
                  </div>
                  <Link to="/register?next=%2F" className="btn btn-outline btn-sm">
                    Become a fan · free account <ArrowRight size={15} />
                  </Link>
                </div>
              )}
            </section>

            <div className="stage4-stack">
              <section className="card stage4-card">
                <div className="section-kicker">
                  <BarChart3 size={14} /> Your sponsor slots
                </div>
                <h2 className="display stage4-card-title">BOOKINGS & ANALYTICS</h2>
                {!user ? (
                  <p className="muted">Log in to see your sponsor bookings and analytics.</p>
                ) : mine.length === 0 ? (
                  <p className="muted">No sponsor slots yet. Book one on the left. It shows here after review.</p>
                ) : (
                  <div className="stage4-list">
                    {mine.map((s) => (
                      <div key={s.id} className="stage4-item">
                        <div className="stage4-row-head">
                          <span className="stage4-row-title">
                            {s.name} <small className="muted">· {s.slotLabel}</small>
                          </span>
                          <span className={`meta-chip ${s.status === 'active' ? 'gold-chip' : ''}`}>{statusLabel(s.status)}</span>
                        </div>
                        <p className="muted small">
                          {s.genre ? `${s.genre} · ` : ''}
                          {s.battleId ? `Battle #${s.battleId} · ` : ''}
                          {formatCents(s.priceCents)} · {s.days} day{s.days === 1 ? '' : 's'}
                          {s.status === 'active' ? ` · until ${when(s.endsAt)}` : ''}
                        </p>
                        {s.rejectionReason && <p className="small">Review note: {s.rejectionReason}</p>}
                        {s.status === 'active' && (
                          <p className="small">
                            <a href={`/s/${s.id}`} target="_blank" rel="noopener noreferrer" className="text-link">
                              Open sponsor link (counts a click)
                            </a>
                          </p>
                        )}
                        {s.analytics && <AnalyticsGrid analytics={s.analytics} />}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
