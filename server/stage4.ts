import crypto from 'node:crypto';
import { db, nowIso, addDaysIso, addMinutesIso } from './db.ts';
import { GENRES, PRICING } from './config.ts';
import { HttpError } from './errors.ts';
import { broadcast, userRoom } from './bus.ts';
import { createBattle, finalizeExpiredBattles, getBattleDetail, getUserById, isFanPass, notify } from './engine.ts';
import { addBattleFinalizedHook } from './hooks.ts';
import {
  addLedger,
  formatMoney,
  payAndFulfill,
  paymentsMode,
  platformLedgerUserId,
  refundRoomEntryPayment,
  requirePaid,
  serializePayment,
} from './money.ts';
import { registerPurpose } from './checkout.ts';

// ---------------------------------------------------------------------------
// Stage 4: sponsors, Fan Pass, white-label battle rooms, analytics, admin queue.
// Money only buys stage, status, and access. It never buys votes or wins.
// All payments run in test mode until the owner approves live money.
// ---------------------------------------------------------------------------

const SPONSOR_SLOT_KEYS = ['homepage', 'genre_night', 'battle_slot'] as const;
type SponsorSlotKey = (typeof SPONSOR_SLOT_KEYS)[number];

const SPONSOR_SLOT_LABELS: Record<string, string> = {
  homepage: 'Homepage spotlight sponsor',
  genre_night: 'Genre night sponsor',
  battle_slot: 'Battle sponsor',
};

function isSponsorSlotKey(value: string): value is SponsorSlotKey {
  return (SPONSOR_SLOT_KEYS as readonly string[]).includes(value);
}

function safeLinkUrl(raw: unknown): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  if (text.length > 300) throw new HttpError(400, 'Sponsor link is too long.');
  // A page on this site, like /tonight. Two slashes would point to another site.
  if (text.startsWith('/') && !text.startsWith('//')) {
    if (/\s/.test(text)) throw new HttpError(400, 'Sponsor link cannot contain spaces.');
    return text;
  }
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('bad protocol');
    return url.toString();
  } catch {
    throw new HttpError(400, 'Sponsor link must start with http:// or https://, or be a page path like /tonight.');
  }
}

function slugify(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// ---------------------------------------------------------------------------
// Fan Pass ($4.99/month in test mode)
// Perks: badge, private Fan Lounge, prediction game. Finals Night voting is free for every account.
// Sponsor strips show to every visitor, including Fan Pass holders.
// Fan Pass never buys votes or wins.
// ---------------------------------------------------------------------------
function applyFanPass(payment: any): void {
  const user = getUserById(payment.user_id);
  if (!user) throw new HttpError(404, 'Account not found.');
  const base = user.fan_pass_until && user.fan_pass_until > nowIso() ? new Date(user.fan_pass_until) : new Date();
  const until = addDaysIso(PRICING.fanPassDays, base);
  db.prepare('UPDATE users SET fan_pass_until = ? WHERE id = ?').run(until, user.id);
  addLedger(user.id, 'fan_pass', -payment.amount_cents, 'Fan Pass monthly plan', 'payment', payment.id);
  addLedger(platformLedgerUserId(), 'platform_fee', payment.platform_fee_cents, `Fan Pass plan payment #${payment.id} (after card fee)`, 'payment', payment.id);
  notify(
    user.id,
    'fan_pass_active',
    'Fan Pass is active',
    `Your Fan Pass is active until ${new Date(until).toLocaleDateString()}. PASS badge, private Fan Lounge, and Finals Night predictions. Finals Night is free for every verified account to watch, chat, and vote. Regular battle predictions stay free. Fan Pass adds no vote gate and no extra vote weight. Receipt ${payment.receipt_code}.`,
    '/fan-pass',
  );
  notify(user.id, 'payment_receipt', 'Payment complete', `Fan Pass paid. Receipt ${payment.receipt_code}.`, '/wallet');
}

export function subscribeFanPass(userId: number, input: any): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to get Fan Pass.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'fan_pass',
      amountCents: PRICING.fanPassCents,
      platformFeeCents: PRICING.fanPassCents,
      meta: { summary: `Fan Pass monthly plan · ${PRICING.fanPassDays} days` },
      cardNumber: input?.cardNumber,
    },
    (payment) => applyFanPass(payment),
  );
  const payment = requirePaid(attempt);
  const updated = getUserById(userId);
  broadcast('money:update', { event: 'fan_pass' }, userRoom(userId));
  return {
    payment: serializePayment(payment),
    receiptCode: payment.receipt_code,
    active: true,
    fanPassUntil: updated.fan_pass_until,
    priceCents: PRICING.fanPassCents,
    days: PRICING.fanPassDays,
    message: `Fan Pass is active until ${new Date(updated.fan_pass_until).toLocaleDateString()}. Receipt ${payment.receipt_code}.`,
  };
}

export function getFanPassData(viewerId: number | null): any {
  finalizeExpiredBattles();
  const viewer = viewerId ? getUserById(viewerId) : null;
  const active = isFanPass(viewer);
  const finals = (db
    .prepare("SELECT id FROM battles WHERE mode = 'finals' ORDER BY CASE status WHEN 'live' THEN 0 ELSE 1 END, id DESC LIMIT 8")
    .all() as any[]).map((r) => getBattleDetail(r.id, viewerId, { skipFinalize: true }));
  const predictionRows = viewer
    ? (db
        .prepare("SELECT p.battle_id, p.song_id, p.correct FROM predictions p JOIN battles b ON b.id = p.battle_id WHERE p.user_id = ? AND b.status = 'finished'")
        .all(viewer.id) as any[])
    : [];
  const correct = predictionRows.filter((p) => p.correct === 1).length;
  const livePred = viewer ? (db.prepare('SELECT battle_id, song_id, correct FROM predictions WHERE user_id = ?').all(viewer.id) as any[]) : [];
  const predMap = new Map<number, any>(livePred.map((p) => [Number(p.battle_id), p]));
  const live = (db.prepare("SELECT id FROM battles WHERE status = 'live' ORDER BY ends_at ASC LIMIT 6").all() as any[]).map((r) =>
    getBattleDetail(r.id, viewerId, { skipFinalize: true }),
  );
  const predictionBattles = live.map((b) => ({
    id: b.id,
    title: b.title,
    mode: b.mode,
    modeLabel: b.modeLabel,
    requiresFanPass: b.requiresFanPass,
    endsAt: b.endsAt,
    totalVotes: b.viewerVote ? b.totalVotes : null,
    songA: { id: b.songA.id, title: b.songA.title, coverUrl: b.songA.coverUrl },
    songB: { id: b.songB.id, title: b.songB.title, coverUrl: b.songB.coverUrl },
    viewerVote: b.viewerVote ? { songId: b.viewerVote.songId } : null,
    viewerPrediction: b.viewerPrediction,
    canPredict: b.canVote && !b.viewerVote && !(b.requiresFanPass && !active),
    blockReason: b.viewerVote
      ? 'Predictions close after you vote.'
      : b.requiresFanPass && !active
        ? 'Fan Pass is required for Finals Night predictions.'
        : !viewer
          ? 'Log in to play the prediction game.'
          : null,
  }));
  void predMap;
  return {
    active,
    viewerHasFanPass: active,
    until: active ? viewer?.fan_pass_until || null : null,
    priceCents: PRICING.fanPassCents,
    days: PRICING.fanPassDays,
    paymentMode: paymentsMode(),
    // Sponsor strips show for everyone now, so no ads are hidden for Fan Pass holders.
    adsHidden: false,
    badge: { label: 'FAN PASS', color: 'cyan', active },
    perks: [
      { key: 'badge', title: 'Fan Pass badge', body: 'A Fan Pass badge sits next to your name in chat, on your profile, and in the header.' },
      { key: 'private_chat', title: 'Private chat rooms', body: 'Open the private Fan Lounge and talk with other Fan Pass holders.' },
      { key: 'finals', title: 'Finals Night predictions', body: 'Call the winner in Finals Night battles. Voting in Finals Night stays free for every verified account.' },
      { key: 'prediction_game', title: 'Prediction game', body: 'Call the winner before you vote, build your Best Ear score, and climb the prediction board.' },
    ],
    fairness:
      'Finals Night is free for every verified account: watch, chat, and vote. Fan Pass adds the private lounge, PASS badge, and Finals Night predictions only. Regular battle predictions stay free. There is no vote gate and no extra vote weight. Money never buys votes or wins.',
    finals: finals.map((b) => ({
      id: b.id,
      title: b.title,
      status: b.status,
      mode: b.mode,
      modeLabel: b.modeLabel,
      endsAt: b.endsAt,
      totalVotes: b.totalVotes,
      canVote: b.canVote,
      voteBlockReason: b.voteBlockReason,
      requiresFanPass: b.requiresFanPass,
      songA: { id: b.songA.id, title: b.songA.title, coverUrl: b.songA.coverUrl },
      songB: { id: b.songB.id, title: b.songB.title, coverUrl: b.songB.coverUrl },
      winnerSongId: b.winnerSongId,
    })),
    predictionGame: {
      battles: predictionBattles,
      correct,
      total: predictionRows.length,
      accuracy: predictionRows.length ? Math.round((correct / predictionRows.length) * 100) : 0,
      bestEarPoints: viewer?.best_ear_points || 0,
      bestEarCorrect: viewer?.best_ear_correct || 0,
      bestEarTotal: viewer?.best_ear_total || 0,
    },
    lounge: {
      roomType: 'fan_lounge',
      roomId: 1,
      name: 'Fan Lounge',
      private: true,
      requiresFanPass: true,
      open: active,
      lockedMessage: active ? '' : 'Fan Pass is required for the private Fan Lounge.',
    },
    serverNow: nowIso(),
  };
}

// ---------------------------------------------------------------------------
// Sponsor slots
// ---------------------------------------------------------------------------
export function sponsorPackages(): any[] {
  return [
    {
      key: 'homepage',
      slotType: 'homepage',
      label: 'Homepage spotlight sponsor',
      blurb: 'Your banner, logo, name, and button sit right under the LIVE NOW card on Home. Never covers a battle.',
      cents: PRICING.sponsor.homepage.cents,
      days: PRICING.sponsor.homepage.days,
      requires: null,
    },
    {
      key: 'genre_night',
      slotType: 'genre_night',
      label: 'Genre night sponsor',
      blurb: 'Sponsor one genre night. Your banner, logo, name, and button show near the top of that genre page. Never covers a battle.',
      cents: PRICING.sponsor.genre_night.cents,
      days: PRICING.sponsor.genre_night.days,
      requires: 'genre',
    },
    {
      key: 'battle_slot',
      slotType: 'battle_slot',
      label: 'Battle sponsor',
      blurb: 'Sponsor one live battle. Your banner, logo, name, and button show below the battle, never over it.',
      cents: PRICING.sponsor.battle_slot.cents,
      days: PRICING.sponsor.battle_slot.days,
      requires: 'battle',
    },
  ];
}

function serializeSponsor(s: any): any {
  const booker = s.sponsor_user_id ? getUserById(s.sponsor_user_id) : null;
  return {
    id: s.id,
    name: s.name,
    tagline: s.tagline || '',
    slotType: s.slot_type,
    slotLabel: SPONSOR_SLOT_LABELS[s.slot_type] || 'Sponsor slot',
    genre: s.genre || null,
    battleId: s.battle_id || null,
    days: s.days || 0,
    priceCents: s.price_cents || 0,
    status: s.status,
    startsAt: s.starts_at,
    endsAt: s.ends_at,
    logoUrl: s.logo_url || null,
    logoText: s.logo_text || '',
    bannerUrl: s.banner_url || null,
    linkUrl: s.link_url || null,
    ctaLabel: s.cta_label || 'Visit sponsor',
    bookerId: s.sponsor_user_id || null,
    bookerName: booker?.name || null,
    paymentId: s.payment_id || null,
    createdAt: s.created_at,
    approvedAt: s.approved_at || null,
    rejectionReason: s.rejection_reason || null,
  };
}

export function bookSponsor(userId: number, input: any, logo?: { url: string } | null, banner?: { url: string } | null): any {
  finalizeExpiredBattles();
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to book a sponsor slot.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  const key = String(input?.slotType || input?.package || '').trim();
  if (!isSponsorSlotKey(key)) throw new HttpError(400, 'Pick a sponsor slot: homepage, genre_night, or battle_slot.');
  const pkg = sponsorPackages().find((p) => p.key === key)!;
  const name = String(input?.name || '').trim();
  if (name.length < 2 || name.length > 60) throw new HttpError(400, 'Sponsor name must be 2 to 60 characters.');
  const tagline = String(input?.tagline || '').trim().slice(0, 120);
  let logoText = String(input?.logoText || '').trim().slice(0, 12);
  const ctaLabel = String(input?.ctaLabel || '').trim().slice(0, 24) || 'Visit sponsor';
  const linkUrl = safeLinkUrl(input?.linkUrl);
  let genre: string | null = null;
  let battleId: number | null = null;
  if (key === 'genre_night') {
    genre = String(input?.genre || '').trim();
    if (!(GENRES as readonly string[]).includes(genre)) throw new HttpError(400, 'Pick one of the locked genres for a genre night sponsor.');
  }
  if (key === 'battle_slot') {
    battleId = Number(input?.battleId);
    const battle = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as any;
    if (!battle) throw new HttpError(404, 'Battle not found.');
    if (battle.status !== 'live') throw new HttpError(409, 'Pick a live battle to sponsor.');
    const existing = db
      .prepare("SELECT id FROM sponsors WHERE slot_type = 'battle_slot' AND battle_id = ? AND (status = 'pending' OR (status = 'active' AND ends_at > ?)) LIMIT 1")
      .get(battleId, nowIso());
    if (existing) throw new HttpError(409, 'This battle already has a sponsor booking or active sponsor.');
    genre = battle.battle_genre || null;
  }
  if (!logo && !logoText) logoText = name.slice(0, 2).toUpperCase();
  const summary = `${pkg.label} · ${name}${genre && key === 'genre_night' ? ` · ${genre}` : ''}${battleId ? ` · Battle #${battleId}` : ''}`;
  const meta = { summary, slotKey: key, genre, battleId };
  const now = nowIso();
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'sponsor_slot',
      amountCents: pkg.cents,
      platformFeeCents: pkg.cents,
      meta,
      cardNumber: input?.cardNumber,
    },
    (payment) => {
      db.prepare(
        `INSERT INTO sponsors
          (name, tagline, genre, slot_type, days, price_cents, sponsor_user_id, payment_id, status, starts_at, ends_at, created_at, battle_id, logo_url, logo_text, link_url, cta_label, banner_url, meta)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        name,
        tagline,
        genre,
        key,
        pkg.days,
        payment.amount_cents,
        userId,
        payment.id,
        now,
        now,
        now,
        battleId,
        logo?.url || null,
        logoText,
        linkUrl,
        ctaLabel,
        banner?.url || null,
        JSON.stringify(meta),
      );
      addLedger(userId, 'sponsor_purchase', -payment.amount_cents, summary, 'payment', payment.id);
      addLedger(platformLedgerUserId(), 'platform_fee', payment.platform_fee_cents, `Sponsor slot payment #${payment.id} (after card fee)`, 'payment', payment.id);
      notify(userId, 'sponsor_booked', 'Sponsor slot booked', `${name} is in the admin approval queue. Receipt ${payment.receipt_code}.`, '/sponsors');
    },
  );
  const payment = requirePaid(attempt);
  const row = db.prepare('SELECT * FROM sponsors WHERE payment_id = ?').get(payment.id) as any;
  return {
    sponsor: serializeSponsor(row),
    payment: serializePayment(payment),
    receiptCode: payment.receipt_code,
    paymentMode: paymentsMode(),
    message: `Sponsor slot booked and sent for admin approval. Receipt ${payment.receipt_code}.`,
  };
}

export function getActiveSponsors(): any {
  finalizeExpiredBattles();
  const now = nowIso();
  const rows = db
    .prepare(
      "SELECT * FROM sponsors WHERE slot_type IN ('homepage', 'genre_night', 'battle_slot') AND status = 'active' AND starts_at <= ? AND ends_at > ? ORDER BY id DESC LIMIT 30",
    )
    .all(now, now) as any[];
  const list = rows.map(serializeSponsor);
  return {
    homepage: list.filter((s) => s.slotType === 'homepage'),
    genreNights: list.filter((s) => s.slotType === 'genre_night'),
    battleSponsors: list.filter((s) => s.slotType === 'battle_slot'),
    sponsors: list,
    paymentMode: paymentsMode(),
    serverNow: now,
  };
}

export function trackSponsorView(sponsorId: number): any {
  const s = db.prepare("SELECT id FROM sponsors WHERE id = ? AND slot_type IN ('homepage', 'genre_night', 'battle_slot')").get(sponsorId);
  if (!s) throw new HttpError(404, 'Sponsor not found.');
  db.prepare("INSERT INTO analytics_events (scope, scope_id, kind, created_at) VALUES ('sponsor', ?, 'view', ?)").run(sponsorId, nowIso());
  return { ok: true };
}

// Logs a click, then returns the safe destination for the redirect.
export function recordSponsorClick(sponsorId: number): string {
  const s = db.prepare('SELECT * FROM sponsors WHERE id = ?').get(sponsorId) as any;
  if (!s) return '/';
  db.prepare("INSERT INTO analytics_events (scope, scope_id, kind, created_at) VALUES ('sponsor', ?, 'click', ?)").run(s.id, nowIso());
  const link = String(s.link_url || '');
  if (/^https?:\/\//i.test(link)) return link;
  if (link.startsWith('/') && !link.startsWith('//')) return link;
  return '/';
}

function sponsorScopeBattles(s: any): any[] {
  if (s.slot_type === 'battle_slot') {
    return s.battle_id ? (db.prepare('SELECT * FROM battles WHERE id = ?').all(s.battle_id) as any[]) : [];
  }
  if (s.slot_type === 'genre_night' && s.genre) {
    return db
      .prepare(
        `SELECT * FROM battles
         WHERE battle_genre = ?
            OR song_a_id IN (SELECT id FROM songs WHERE genre = ?)
            OR song_b_id IN (SELECT id FROM songs WHERE genre = ?)`,
      )
      .all(s.genre, s.genre, s.genre) as any[];
  }
  if (s.slot_type === 'homepage') return db.prepare('SELECT * FROM battles').all() as any[];
  return [];
}

function sponsorAnalytics(s: any): any {
  const now = nowIso();
  const battles = sponsorScopeBattles(s);
  const battleIds = battles.map((b) => b.id);
  const inIds = battleIds.length ? `(${battleIds.map(() => '?').join(',')})` : '(NULL)';
  const start = s.starts_at || '0000';
  const end = s.ends_at && s.ends_at > start ? s.ends_at : '9999';
  const votes = battleIds.length
    ? (db.prepare(`SELECT COUNT(*) AS c FROM votes WHERE battle_id IN ${inIds} AND created_at >= ? AND created_at <= ?`).get(...battleIds, start, end) as any).c
    : 0;
  const shareRows = battleIds.length
    ? (db
        .prepare(`SELECT COALESCE(SUM(shares), 0) AS shares, COALESCE(SUM(clicks), 0) AS clicks FROM share_links WHERE target_type = 'battle' AND target_id IN ${inIds}`)
        .get(...battleIds) as any)
    : { shares: 0, clicks: 0 };
  const views = (db.prepare("SELECT COUNT(*) AS c FROM analytics_events WHERE scope = 'sponsor' AND scope_id = ? AND kind = 'view'").get(s.id) as any).c;
  const ctaClicks = (db.prepare("SELECT COUNT(*) AS c FROM analytics_events WHERE scope = 'sponsor' AND scope_id = ? AND kind = 'click'").get(s.id) as any).c;
  let entries = 0;
  if (s.slot_type === 'battle_slot' && s.battle_id) {
    const b = battles[0];
    if (b) {
      const songs = db.prepare('SELECT creator_id FROM songs WHERE id IN (?, ?)').all(b.song_a_id, b.song_b_id) as any[];
      const creatorIds = songs.map((x) => Number(x.creator_id)).filter((v) => Number.isFinite(v));
      if (creatorIds.length) {
        entries = (
          db
            .prepare(
              `SELECT COUNT(*) AS c FROM payments WHERE purpose = 'battle_entry' AND status = 'paid' AND created_at >= ? AND created_at <= ? AND user_id IN (${creatorIds.map(() => '?').join(',')})`,
            )
            .get(start, end, ...creatorIds) as any
        ).c;
      }
    }
  } else if (s.slot_type === 'genre_night' && s.genre) {
    entries = (
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM payments p WHERE p.purpose = 'battle_entry' AND p.status = 'paid' AND p.created_at >= ? AND p.created_at <= ?
             AND p.user_id IN (SELECT creator_id FROM songs WHERE genre = ?)`,
        )
        .get(start, end, s.genre) as any
    ).c;
  } else if (s.slot_type === 'homepage') {
    entries = (
      db
        .prepare("SELECT COUNT(*) AS c FROM payments WHERE purpose = 'battle_entry' AND status = 'paid' AND created_at >= ? AND created_at <= ?")
        .get(start, end) as any
    ).c;
  }
  return {
    sponsorId: s.id,
    name: s.name,
    slotType: s.slot_type,
    slotLabel: SPONSOR_SLOT_LABELS[s.slot_type] || 'Sponsor slot',
    status: s.status,
    scopeBattleIds: battleIds,
    views,
    votes,
    shares: shareRows.shares || 0,
    clicks: ctaClicks + (shareRows.clicks || 0),
    ctaClicks,
    clickRatePct: views > 0 ? Math.round((ctaClicks / views) * 1000) / 10 : 0,
    shareClicks: shareRows.clicks || 0,
    entries,
    revenueCents: s.price_cents || 0,
    period: { startsAt: s.starts_at, endsAt: s.ends_at },
    testMode: paymentsMode(),
    serverNow: now,
  };
}

export function getMySponsors(userId: number): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to see your sponsor slots.');
  const rows = db
    .prepare("SELECT * FROM sponsors WHERE sponsor_user_id = ? AND slot_type IN ('homepage', 'genre_night', 'battle_slot') ORDER BY id DESC LIMIT 50")
    .all(userId) as any[];
  return {
    sponsors: rows.map((s) => ({ ...serializeSponsor(s), analytics: sponsorAnalytics(s) })),
    packages: sponsorPackages(),
    paymentMode: paymentsMode(),
    serverNow: nowIso(),
  };
}

export function getSponsorAnalytics(sponsorId: number, viewerId: number): any {
  const viewer = getUserById(viewerId);
  if (!viewer) throw new HttpError(401, 'Log in to see sponsor analytics.');
  const s = db.prepare('SELECT * FROM sponsors WHERE id = ?').get(sponsorId) as any;
  if (!s || !isSponsorSlotKey(String(s.slot_type))) throw new HttpError(404, 'Sponsor not found.');
  if (viewer.role !== 'admin' && s.sponsor_user_id !== viewerId) throw new HttpError(403, 'Only the sponsor booker or an admin can see these numbers.');
  return sponsorAnalytics(s);
}

export function reviewSponsor(adminId: number, sponsorId: number, input: any): any {
  const admin = getUserById(adminId);
  if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Admin only.');
  const s = db.prepare('SELECT * FROM sponsors WHERE id = ?').get(sponsorId) as any;
  if (!s || !isSponsorSlotKey(String(s.slot_type))) throw new HttpError(404, 'Sponsor booking not found.');
  if (s.status !== 'pending') throw new HttpError(409, 'This sponsor booking is already reviewed.');
  const action = String(input?.action || '').trim();
  if (!['approve', 'reject'].includes(action)) throw new HttpError(400, 'Action must be approve or reject.');
  const note = String(input?.note || '').trim().slice(0, 300);
  const now = nowIso();
  if (action === 'reject') {
    db.prepare("UPDATE sponsors SET status = 'rejected', rejection_reason = ?, approved_by = ?, approved_at = ? WHERE id = ?").run(
      note || 'Rejected by admin.',
      adminId,
      now,
      s.id,
    );
    notify(s.sponsor_user_id, 'sponsor_review', 'Sponsor slot rejected', `Your sponsor booking "${s.name}" was rejected. ${note || 'See the note in My sponsors.'}`, '/sponsors');
    return { sponsor: serializeSponsor(db.prepare('SELECT * FROM sponsors WHERE id = ?').get(s.id)), message: 'Sponsor booking rejected.' };
  }
  if (s.slot_type === 'battle_slot' && s.battle_id) {
    const battle = db.prepare('SELECT status FROM battles WHERE id = ?').get(s.battle_id) as any;
    if (!battle || battle.status !== 'live') throw new HttpError(409, 'The sponsored battle is no longer live. Reject this booking or ask the sponsor to pick a live battle.');
  }
  const ends = addDaysIso(s.days || 7);
  db.prepare("UPDATE sponsors SET status = 'active', starts_at = ?, ends_at = ?, approved_by = ?, approved_at = ?, rejection_reason = NULL WHERE id = ?").run(
    now,
    ends,
    adminId,
    now,
    s.id,
  );
  notify(s.sponsor_user_id, 'sponsor_approved', 'Sponsor slot approved', `"${s.name}" is live on the stage until ${new Date(ends).toLocaleString()}.`, '/sponsors');
  broadcast('lobby:update', { event: 'sponsor_approved', sponsorId: s.id });
  return { sponsor: serializeSponsor(db.prepare('SELECT * FROM sponsors WHERE id = ?').get(s.id)), message: `Sponsor approved and live for ${s.days} ${s.days === 1 ? 'day' : 'days'}.` };
}

// ---------------------------------------------------------------------------
// Sponsor inquiries: no account needed. A visitor leaves brand, e-mail, slot, link,
// and a note. It lands in the admin queue. The admin replies by e-mail. The visitor
// makes an account only after the admin replies and the slot is ready to book.
// ---------------------------------------------------------------------------
const INQUIRY_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function serializeInquiry(row: any): any {
  const pkg = sponsorPackages().find((p) => p.key === row.slot_type);
  return {
    id: row.id,
    brand: row.brand,
    email: row.email,
    slotType: row.slot_type,
    slotLabel: pkg?.label || row.slot_type,
    priceCents: pkg?.cents ?? null,
    days: pkg?.days ?? null,
    linkUrl: row.link_url || '',
    note: row.note || '',
    status: row.status,
    adminNote: row.admin_note || '',
    createdAt: row.created_at,
    handledAt: row.handled_at || null,
  };
}

export function createSponsorInquiry(input: any): any {
  const brand = String(input?.brand || '').trim().replace(/\s+/g, ' ');
  if (brand.length < 2 || brand.length > 60) throw new HttpError(400, 'Brand name must be 2 to 60 characters.');
  const email = String(input?.email || '').trim().toLowerCase();
  if (email.length > 120 || !INQUIRY_EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid e-mail address.');
  const slotType = String(input?.slot || input?.slotType || '').trim();
  if (!isSponsorSlotKey(slotType)) throw new HttpError(400, 'Pick a sponsor slot: homepage, genre night, or live battle.');
  const linkUrl = safeLinkUrl(input?.linkUrl) || '';
  const note = String(input?.note || '').trim();
  if (note.length > 600) throw new HttpError(400, 'Note must be 600 characters or less.');
  // Keep the queue clean: one e-mail address can hold a few open requests at a time.
  const open = (db.prepare("SELECT COUNT(*) AS c FROM sponsor_inquiries WHERE email = ? AND status = 'new'").get(email) as any).c || 0;
  if (open >= 3) throw new HttpError(429, 'You already have open sponsor requests. Wait for our e-mail reply.');
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const recent = (db.prepare('SELECT COUNT(*) AS c FROM sponsor_inquiries WHERE email = ? AND created_at > ?').get(email, dayAgo) as any).c || 0;
  if (recent >= 10) throw new HttpError(429, 'Too many sponsor requests today. Try again tomorrow.');
  const info = db
    .prepare("INSERT INTO sponsor_inquiries (brand, email, slot_type, link_url, note, status, created_at) VALUES (?, ?, ?, ?, ?, 'new', ?)")
    .run(brand, email, slotType, linkUrl, note, nowIso());
  const row = db.prepare('SELECT * FROM sponsor_inquiries WHERE id = ?').get(info.lastInsertRowid) as any;
  return {
    inquiryId: row.id,
    message: 'Request sent. An admin will reply by e-mail. If it is a fit, you make a free account then to book and pay.',
  };
}

export function reviewSponsorInquiry(adminId: number, inquiryId: number, input: any): any {
  const admin = getUserById(adminId);
  if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Admin only.');
  const row = db.prepare('SELECT * FROM sponsor_inquiries WHERE id = ?').get(inquiryId) as any;
  if (!row) throw new HttpError(404, 'Sponsor inquiry not found.');
  if (row.status !== 'new') throw new HttpError(409, 'This sponsor inquiry is already handled.');
  const action = String(input?.action || '').trim();
  if (!['replied', 'closed'].includes(action)) throw new HttpError(400, 'Action must be replied or closed.');
  const note = String(input?.note || '').trim().slice(0, 300);
  db.prepare('UPDATE sponsor_inquiries SET status = ?, admin_note = ?, handled_at = ?, handled_by = ? WHERE id = ?').run(
    action,
    note,
    nowIso(),
    adminId,
    row.id,
  );
  return {
    inquiry: serializeInquiry(db.prepare('SELECT * FROM sponsor_inquiries WHERE id = ?').get(row.id)),
    message:
      action === 'replied'
        ? 'Marked as replied. When the sponsor is ready, they make a free account to book and pay.'
        : 'Sponsor inquiry closed.',
  };
}

// ---------------------------------------------------------------------------
// White-label battle rooms
// ---------------------------------------------------------------------------
const ROOM_ENTRY_MAX_CENTS = 10000;
const ROOM_BATTLE_MINUTES = 15;

function serializeRoom(r: any): any {
  const owner = getUserById(r.owner_id);
  const liveCount = (db.prepare("SELECT COUNT(*) AS c FROM battles WHERE room_id = ? AND status = 'live'").get(r.id) as any).c;
  const waiting = (db.prepare("SELECT COUNT(*) AS c FROM room_entries WHERE room_id = ? AND status = 'waiting' AND night_id IS NULL").get(r.id) as any).c;
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    tagline: r.tagline || '',
    description: r.description || '',
    hostName: r.host_name || owner?.name || 'Host',
    ownerId: r.owner_id,
    ownerName: owner?.name || 'Host',
    logoUrl: r.logo_url || null,
    logoText: r.logo_text || '',
    accentColor: r.accent_color || '#f5b942',
    genre: r.genre || null,
    openGenre: !!r.open_genre,
    entryPriceCents: r.entry_price_cents || 0,
    feeCents: PRICING.whiteLabel.cents,
    plan: r.plan || 'white_label',
    status: r.status,
    expiresAt: r.expires_at,
    createdAt: r.created_at,
    approvedAt: r.approved_at || null,
    rejectionReason: r.rejection_reason || null,
    paymentId: r.payment_id || null,
    liveBattlesCount: liveCount,
    waitingEntries: waiting,
    rules: r.open_genre
      ? 'Open Genre night, chosen by the host. Any locked genre can enter.'
      : r.genre
        ? `Same genre only: ${r.genre}. Same genre is the default.`
        : 'Genre rules are set by the host.',
  };
}

function miniRoomSong(songId: number | null | undefined, reveal = false): any {
  if (!songId) return null;
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as any;
  if (!song) return null;
  const creator = getUserById(song.creator_id);
  const blind =
    !reveal &&
    !!db
      .prepare("SELECT 1 FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1")
      .get(song.id, song.id);
  return {
    id: song.id,
    title: song.title,
    genre: song.genre,
    coverUrl: song.cover_url || null,
    creatorId: blind ? null : song.creator_id,
    creatorName: blind ? 'Artist hidden until reveal' : creator?.name || 'Creator',
  };
}

export function createRoom(userId: number, input: any, logo?: { url: string } | null): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to book a battle room.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  const name = String(input?.name || '').trim();
  if (name.length < 3 || name.length > 60) throw new HttpError(400, 'Room name must be 3 to 60 characters.');
  const tagline = String(input?.tagline || '').trim().slice(0, 140);
  const description = String(input?.description || '').trim().slice(0, 400);
  const hostName = String(input?.hostName || '').trim().slice(0, 60) || user.name;
  const logoText = String(input?.logoText || '').trim().slice(0, 16);
  const accentColor = String(input?.accentColor || '#f5b942').trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(accentColor)) throw new HttpError(400, 'Accent color must be a hex color like #f5b942.');
  const wantsOpen = ['true', '1', 'on', 'yes'].includes(String(input?.openGenre ?? '').toLowerCase()) || String(input?.genre ?? '').trim().toLowerCase() === 'open';
  let genre: string | null = null;
  if (!wantsOpen) {
    const picked = String(input?.genre || '').trim();
    if (!picked) throw new HttpError(400, 'Pick a genre for a same-genre room, or choose Open Genre on purpose.');
    if (!(GENRES as readonly string[]).includes(picked)) throw new HttpError(400, 'Choose one of the locked genres, or choose Open Genre on purpose.');
    genre = picked;
  }
  const entryPriceCents = input?.entryPriceCents === undefined ? 0 : Math.round(Number(input.entryPriceCents));
  if (!Number.isFinite(entryPriceCents) || entryPriceCents < 0 || entryPriceCents > ROOM_ENTRY_MAX_CENTS) {
    throw new HttpError(400, `Room entry price must be between $0.00 and ${formatMoney(ROOM_ENTRY_MAX_CENTS)}.`);
  }
  if (!logo && !logoText) throw new HttpError(400, 'Add a room logo image or short logo text.');
  const summary = `${PRICING.whiteLabel.label} · ${name}`;
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'room_fee',
      amountCents: PRICING.whiteLabel.cents,
      platformFeeCents: PRICING.whiteLabel.cents,
      meta: { summary, roomName: name },
      cardNumber: input?.cardNumber,
    },
    (payment) => {
      const base = slugify(name).slice(0, 40) || 'room';
      let slug = base;
      let n = 1;
      while (db.prepare('SELECT 1 FROM rooms WHERE slug = ?').get(slug)) slug = `${base}-${n++}`;
      const now = nowIso();
      db.prepare(
        `INSERT INTO rooms
          (slug, name, tagline, description, owner_id, accent_color, logo_text, logo_url, plan, status, created_at, expires_at, genre, open_genre, entry_price_cents, host_name, payment_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'white_label', 'pending', ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        slug,
        name,
        tagline,
        description,
        userId,
        accentColor,
        logoText,
        logo?.url || null,
        now,
        addDaysIso(PRICING.whiteLabel.days),
        genre,
        wantsOpen ? 1 : 0,
        entryPriceCents,
        hostName,
        payment.id,
      );
      addLedger(userId, 'room_fee', -payment.amount_cents, summary, 'payment', payment.id);
      addLedger(platformLedgerUserId(), 'platform_fee', payment.platform_fee_cents, `White-label room fee payment #${payment.id} (after card fee)`, 'payment', payment.id);
      notify(userId, 'room_booked', 'Battle room booked', `${name} is in the admin approval queue. Receipt ${payment.receipt_code}.`, '/rooms');
    },
  );
  const payment = requirePaid(attempt);
  const row = db.prepare('SELECT * FROM rooms WHERE payment_id = ?').get(payment.id) as any;
  return {
    room: serializeRoom(row),
    payment: serializePayment(payment),
    receiptCode: payment.receipt_code,
    paymentMode: paymentsMode(),
    message: `Room booked and sent for admin approval. Platform room fee ${formatMoney(PRICING.whiteLabel.cents)} paid. Receipt ${payment.receipt_code}.`,
  };
}

function roomAnalytics(room: any): any {
  const battles = db.prepare('SELECT id FROM battles WHERE room_id = ?').all(room.id) as any[];
  const ids = battles.map((b) => Number(b.id));
  const inIds = ids.length ? `(${ids.map(() => '?').join(',')})` : '(NULL)';
  const votes = ids.length ? (db.prepare(`SELECT COUNT(*) AS c FROM votes WHERE battle_id IN ${inIds}`).get(...ids) as any).c : 0;
  const shareRows = ids.length
    ? (db
        .prepare(`SELECT COALESCE(SUM(shares), 0) AS shares, COALESCE(SUM(clicks), 0) AS clicks FROM share_links WHERE (target_type = 'room' AND target_id = ?) OR (target_type = 'battle' AND target_id IN ${inIds})`)
        .get(room.id, ...ids) as any)
    : (db.prepare("SELECT COALESCE(SUM(shares), 0) AS shares, COALESCE(SUM(clicks), 0) AS clicks FROM share_links WHERE target_type = 'room' AND target_id = ?").get(room.id) as any);
  const views = (db.prepare("SELECT COUNT(*) AS c FROM analytics_events WHERE scope = 'room' AND scope_id = ? AND kind = 'view'").get(room.id) as any).c;
  const entriesRows = db.prepare("SELECT * FROM room_entries WHERE room_id = ? AND status IN ('waiting', 'in_night', 'champion', 'eliminated')").all(room.id) as any[];
  const entryGrossCents = entriesRows.reduce((sum, e) => sum + (e.paid_cents || 0), 0);
  const roomFeeCents = room.payment_id
    ? ((db.prepare("SELECT amount_cents FROM payments WHERE id = ? AND status = 'paid'").get(room.payment_id) as any)?.amount_cents || 0)
    : 0;
  const hostPayoutCents = (db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS s FROM room_payouts WHERE room_id = ?').get(room.id) as any).s;
  return {
    roomId: room.id,
    slug: room.slug,
    views,
    votes,
    shares: shareRows.shares || 0,
    clicks: shareRows.clicks || 0,
    entries: entriesRows.length,
    revenueCents: roomFeeCents + entryGrossCents,
    roomFeeCents,
    entryGrossCents,
    hostPayoutCents,
    testMode: paymentsMode(),
    serverNow: nowIso(),
  };
}

export function trackRoomView(slug: string): any {
  const room = db.prepare("SELECT id FROM rooms WHERE slug = ? AND status = 'active' AND expires_at > ?").get(slug, nowIso()) as any;
  if (!room) throw new HttpError(404, 'Room not found or not open.');
  db.prepare("INSERT INTO analytics_events (scope, scope_id, kind, created_at) VALUES ('room', ?, 'view', ?)").run(room.id, nowIso());
  return { ok: true };
}

export function listRooms(viewerId: number | null): any {
  const now = nowIso();
  const rows = db.prepare("SELECT * FROM rooms WHERE status = 'active' AND expires_at > ? ORDER BY id DESC LIMIT 50").all(now) as any[];
  const mine = viewerId ? (db.prepare('SELECT * FROM rooms WHERE owner_id = ? ORDER BY id DESC LIMIT 30').all(viewerId) as any[]) : [];
  return {
    rooms: rows.map((r) => ({ ...serializeRoom(r), analytics: viewerId === r.owner_id ? roomAnalytics(r) : undefined })),
    myRooms: mine.map((r) => ({ ...serializeRoom(r), analytics: roomAnalytics(r) })),
    feeCents: PRICING.whiteLabel.cents,
    days: PRICING.whiteLabel.days,
    entryMaxCents: ROOM_ENTRY_MAX_CENTS,
    paymentMode: paymentsMode(),
    serverNow: now,
  };
}

export function getMyRooms(userId: number): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to see your rooms.');
  const mine = db.prepare('SELECT * FROM rooms WHERE owner_id = ? ORDER BY id DESC LIMIT 30').all(userId) as any[];
  return {
    rooms: mine.map((r) => ({ ...serializeRoom(r), analytics: roomAnalytics(r) })),
    feeCents: PRICING.whiteLabel.cents,
    days: PRICING.whiteLabel.days,
    paymentMode: paymentsMode(),
    serverNow: nowIso(),
  };
}

function validateRoomEntry(room: any, userId: number, input: any): any {
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to enter a room battle.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  // Hosts cannot enter their own rooms. Admins control every room, so admins cannot enter a room either.
  if (room.owner_id === userId || user.role === 'admin') {
    throw new HttpError(403, 'Hosts and admins cannot enter their own rooms.');
  }
  if (user.role !== 'creator') throw new HttpError(403, 'Only creators can enter a room battle with a song. Fans can watch, vote, and chat.');
  if (room.status !== 'active' || room.expires_at <= nowIso()) throw new HttpError(409, 'This room is not open.');
  const songId = Number(input?.songId);
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as any;
  if (!song || song.status !== 'active') throw new HttpError(404, 'Song not found.');
  if (song.creator_id !== userId && user.role !== 'admin') throw new HttpError(403, 'You can only enter your own song.');
  if (room.genre && song.genre !== room.genre) {
    throw new HttpError(422, `This room is ${room.genre} only. Pick a ${room.genre} song. Same genre is the default.`);
  }
  const live = db.prepare("SELECT id FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1").get(song.id, song.id);
  if (live) throw new HttpError(409, 'This song is in a live battle. Wait for it to end before entering.');
  const dup = db.prepare("SELECT id FROM room_entries WHERE room_id = ? AND song_id = ? AND status IN ('waiting', 'in_night') LIMIT 1").get(room.id, song.id);
  if (dup) throw new HttpError(409, 'This song is already in this room night or on its waiting list.');
  const other = db
    .prepare("SELECT re.id, r.name FROM room_entries re JOIN rooms r ON r.id = re.room_id WHERE re.song_id = ? AND re.status = 'waiting' AND re.room_id != ? LIMIT 1")
    .get(song.id, room.id) as any;
  if (other) throw new HttpError(409, `This song is already waiting in "${other.name}".`);
  return { user, song };
}

export function enterRoom(userId: number, slug: string, input: any): any {
  finalizeExpiredBattles();
  const room = db.prepare('SELECT * FROM rooms WHERE slug = ?').get(slug) as any;
  if (!room) throw new HttpError(404, 'Room not found.');
  const { song } = validateRoomEntry(room, userId, input);
  const fee = room.entry_price_cents || 0;
  const summary = `${room.name} · room battle entry · "${song.title}"`;
  const meta = { summary, roomId: room.id, roomName: room.name, songId: song.id, songTitle: song.title };
  const attempt = payAndFulfill(
    {
      userId,
      purpose: 'room_entry',
      amountCents: fee,
      platformFeeCents: 0,
      meta,
      cardNumber: input?.cardNumber,
    },
    (payment) => {
      const fresh = db.prepare('SELECT * FROM rooms WHERE id = ?').get(room.id) as any;
      if (!fresh) throw new HttpError(404, 'Room not found.');
      validateRoomEntry(fresh, userId, input);
      db.prepare(
        "INSERT INTO room_entries (room_id, night_id, user_id, song_id, paid_cents, payment_id, status, created_at) VALUES (?, NULL, ?, ?, ?, ?, 'waiting', ?)",
      ).run(room.id, userId, song.id, fee, payment.id, nowIso());
      if (fee > 0) addLedger(userId, 'room_entry', -fee, summary, 'payment', payment.id);
      notify(room.owner_id, 'room_entry', 'New room entry', `${getUserById(userId)?.name || 'A creator'} entered "${song.title}" in ${room.name}.`, `/rooms/${room.slug}`);
      broadcast('room:update', { roomId: room.id, event: 'entry' });
    },
  );
  const payment = requirePaid(attempt);
  const detail = getRoomDetail(slug, userId);
  return {
    ...detail,
    payment: serializePayment(payment),
    receiptCode: payment.receipt_code,
    message:
      fee > 0
        ? `You are in ${room.name}. Entry ${formatMoney(fee)} paid. Receipt ${payment.receipt_code}.`
        : `You are in ${room.name}. Free entry. Receipt ${payment.receipt_code}.`,
  };
}

function createRoomRound(room: any, nightId: number, round: number, songIds: number[]): void {
  const now = nowIso();
  let position = 0;
  for (let i = 0; i < songIds.length; i += 2) {
    const a = songIds[i];
    const b = songIds[i + 1] ?? null;
    if (a && b) {
      const songA = db.prepare('SELECT * FROM songs WHERE id = ?').get(a) as any;
      const songB = db.prepare('SELECT * FROM songs WHERE id = ?').get(b) as any;
      if (!songA || !songB) throw new HttpError(409, 'A room song is no longer available.');
      const sameGenre = songA.genre === songB.genre;
      const battleGenre = room.genre ? room.genre : sameGenre ? songA.genre : null;
      const battleId = createBattle({
        songAId: a,
        songBId: b,
        mode: 'room',
        roomId: room.id,
        title: `${room.name} · Round ${round} · Match ${position + 1}`,
        endsAt: addMinutesIso(ROOM_BATTLE_MINUTES),
        battleGenre,
        matchReason: room.open_genre
          ? 'White-label room · Open Genre night chosen by host'
          : `White-label room · Same genre (${room.genre || battleGenre || 'same genre'})`,
        openGenreUsed: !!room.open_genre || !sameGenre,
        notifyCreators: true,
        notifyKind: 'room_match',
      });
      db.prepare(
        "INSERT INTO room_matches (night_id, room_id, round, position, song_a_id, song_b_id, battle_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'live', ?)",
      ).run(nightId, room.id, round, position, a, b, battleId, now);
    } else if (a) {
      db.prepare(
        "INSERT INTO room_matches (night_id, room_id, round, position, song_a_id, song_b_id, battle_id, winner_song_id, status, created_at) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, 'bye', ?)",
      ).run(nightId, room.id, round, position, a, a, now);
    }
    position += 1;
  }
}

function finishRoomNight(night: any, room: any, championSongId: number | null): void {
  const fresh = db.prepare('SELECT * FROM room_nights WHERE id = ?').get(night.id) as any;
  if (!fresh || fresh.status !== 'live') return;
  const now = nowIso();
  const entries = db.prepare('SELECT * FROM room_entries WHERE night_id = ?').all(night.id) as any[];
  const gross = entries.reduce((sum, e) => sum + (e.paid_cents || 0), 0);
  // Card fees come off the entry fees first. The host earns the rest, and it stays in the wallet
  // on the same 7-day hold before the host asks for a payout (the record below is not a payment).
  const cardFees = entries.reduce((sum, e) => {
    const p = e.payment_id ? (db.prepare('SELECT processor_fee_cents FROM payments WHERE id = ?').get(e.payment_id) as any) : null;
    return sum + (p ? p.processor_fee_cents || 0 : 0);
  }, 0);
  const hostNet = Math.max(0, gross - cardFees);
  db.prepare("UPDATE room_nights SET status = 'finished', champion_song_id = ?, gross_cents = ?, finished_at = ? WHERE id = ?").run(championSongId, gross, now, night.id);
  db.prepare("UPDATE room_entries SET status = CASE WHEN song_id = ? THEN 'champion' ELSE 'eliminated' END WHERE night_id = ?").run(championSongId, night.id);
  // Earnings record for the host: entry fees minus card fees. Platform keeps the room fee.
  if (gross > 0) {
    const reference = `ROOM-${String(room.id).padStart(3, '0')}-N${night.number}`;
    if (hostNet > 0) {
      db.prepare('UPDATE users SET wallet_cents = wallet_cents + ?, total_earnings_cents = total_earnings_cents + ? WHERE id = ?').run(hostNet, hostNet, room.owner_id);
    }
    db.prepare(
      "INSERT INTO payouts (user_id, amount_cents, method, destination, status, admin_note, reference, created_at, processed_at) VALUES (?, ?, 'host_payout_test', ?, 'recorded', ?, ?, ?, NULL)",
    ).run(
      room.owner_id,
      hostNet,
      `Room host earnings · ${room.name}`,
      `Room night earnings record. Entry fees ${formatMoney(gross)} minus card fees ${formatMoney(cardFees)} = ${formatMoney(hostNet)}. The money is in the host wallet and waits 7 days before a payout request. Platform keeps the room fee.`,
      reference,
      now,
    );
    const rpInfo = db
      .prepare(
        "INSERT INTO room_payouts (room_id, night_id, host_id, amount_cents, entry_gross_cents, platform_fee_cents, status, reference, created_at) VALUES (?, ?, ?, ?, ?, 0, 'recorded', ?, ?)",
      )
      .run(room.id, night.id, room.owner_id, hostNet, gross, reference, now);
    if (hostNet > 0) {
      addLedger(room.owner_id, 'room_payout', hostNet, `Room host earnings · ${room.name} · Night #${night.number} · gross ${formatMoney(gross)} minus card fees ${formatMoney(cardFees)} · ${reference}`, 'room_payout', Number(rpInfo.lastInsertRowid));
    }
  }
  const champSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(championSongId) as any;
  if (champSong) {
    notify(champSong.creator_id, 'room_champion', `Room champion: ${room.name}`, `"${champSong.title}" won Night #${night.number} in ${room.name}.`, `/rooms/${room.slug}`);
  }
  notify(
    room.owner_id,
    'room_night_finished',
    'Room night finished',
    `${room.name} Night #${night.number} is finished.${gross > 0 ? ` Host earnings ${formatMoney(hostNet)} after card fees are in your wallet and wait 7 days before a payout request.` : ''}`,
    `/rooms/${room.slug}`,
  );
  broadcast('room:update', { roomId: room.id, event: 'night_finished', nightId: night.id });
  broadcast('lobby:update', { event: 'room_night_finished', roomId: room.id });
}

function advanceRoomNight(nightId: number): void {
  const night = db.prepare('SELECT * FROM room_nights WHERE id = ?').get(nightId) as any;
  if (!night || night.status !== 'live') return;
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(night.room_id) as any;
  if (!room) return;
  const maxRound = ((db.prepare('SELECT MAX(round) AS r FROM room_matches WHERE night_id = ?').get(nightId) as any).r as number) || 0;
  if (!maxRound) return;
  const matches = db.prepare('SELECT * FROM room_matches WHERE night_id = ? AND round = ? ORDER BY position ASC').all(nightId, maxRound) as any[];
  if (matches.some((m) => !['done', 'bye', 'empty'].includes(m.status))) return;
  const winners: number[] = [];
  for (const m of matches) if (m.winner_song_id) winners.push(Number(m.winner_song_id));
  if (winners.length === 0) {
    // A draw or no valid votes leaves no champion. Close the night gracefully and keep the host payout record.
    finishRoomNight(night, room, null);
    return;
  }
  if (winners.length >= 2) {
    const nextExists = db.prepare('SELECT 1 FROM room_matches WHERE night_id = ? AND round = ? LIMIT 1').get(nightId, maxRound + 1);
    if (!nextExists) {
      createRoomRound(room, nightId, maxRound + 1, winners);
      broadcast('room:update', { roomId: room.id, event: 'round', nightId, round: maxRound + 1 });
    }
  } else if (winners.length === 1) {
    finishRoomNight(night, room, winners[0]);
  }
}

export function handleRoomBattleFinalized(battleId: number): void {
  const b = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as any;
  if (!b || !b.room_id) return;
  const match = db.prepare('SELECT * FROM room_matches WHERE battle_id = ?').get(b.id) as any;
  if (!match || match.winner_song_id) return;
  const tx = db.transaction(() => {
    // A draw has no winner. Mark the match done with no winner so no random song advances.
    db.prepare("UPDATE room_matches SET winner_song_id = ?, status = 'done' WHERE id = ?").run(b.winner_song_id || null, match.id);
    advanceRoomNight(match.night_id);
  });
  tx();
}

// Registered at module load so every finished room battle advances the night.
try {
  addBattleFinalizedHook(handleRoomBattleFinalized);
} catch {
  // Hook registration is idempotent; the stage clock still advances nights.
}

export function startRoomNight(userId: number, slug: string): any {
  finalizeExpiredBattles();
  const room = db.prepare('SELECT * FROM rooms WHERE slug = ?').get(slug) as any;
  if (!room) throw new HttpError(404, 'Room not found.');
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to run the room.');
  if (user.role !== 'admin' && room.owner_id !== userId) throw new HttpError(403, 'Only the room host or an admin can start the night.');
  if (room.status !== 'active' || room.expires_at <= nowIso()) throw new HttpError(409, 'This room is not active.');
  const liveNight = db.prepare("SELECT id FROM room_nights WHERE room_id = ? AND status = 'live' LIMIT 1").get(room.id);
  if (liveNight) throw new HttpError(409, 'This room already has a live night. Finish it first.');
  const waiting = db.prepare("SELECT * FROM room_entries WHERE room_id = ? AND status = 'waiting' AND night_id IS NULL ORDER BY id ASC").all(room.id) as any[];
  if (waiting.length < 2) throw new HttpError(400, 'At least 2 waiting entries are needed to start a room night.');
  for (const e of waiting) {
    const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(e.song_id) as any;
    if (!song || song.status !== 'active') throw new HttpError(409, `Song #${e.song_id} is no longer active.`);
    const live = db.prepare("SELECT id FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1").get(song.id, song.id);
    if (live) throw new HttpError(409, `"${song.title}" is in another live battle. Wait for it to end before starting the room night.`);
  }
  const tx = db.transaction(() => {
    const now = nowIso();
    const number = ((db.prepare('SELECT COUNT(*) AS c FROM room_nights WHERE room_id = ?').get(room.id) as any).c || 0) + 1;
    const gross = waiting.reduce((sum, e) => sum + (e.paid_cents || 0), 0);
    const info = db
      .prepare("INSERT INTO room_nights (room_id, number, status, entries_count, gross_cents, platform_fee_cents, started_at) VALUES (?, ?, 'live', ?, ?, 0, ?)")
      .run(room.id, number, waiting.length, gross, now);
    const nightId = Number(info.lastInsertRowid);
    for (const e of waiting) db.prepare("UPDATE room_entries SET night_id = ?, status = 'in_night' WHERE id = ?").run(nightId, e.id);
    const songIds = waiting.map((e) => Number(e.song_id));
    for (let i = songIds.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [songIds[i], songIds[j]] = [songIds[j], songIds[i]];
    }
    createRoomRound(room, nightId, 1, songIds);
    return nightId;
  });
  const nightId = tx();
  broadcast('room:update', { roomId: room.id, event: 'night_started', nightId });
  const detail = getRoomDetail(slug, userId);
  return {
    ...detail,
    nightId,
    message: `Night #${detail.currentNight?.number || ''} is live with ${waiting.length} ${waiting.length === 1 ? 'entry' : 'entries'}. Battles, voting, reveal, chat, and the host payout record run automatically.`,
  };
}

// The room host or an admin can remove a song from the waiting list before the night
// starts. A paid entry fee is refunded in full to the creator.
export function removeRoomEntry(userId: number, slug: string, entryId: number): any {
  const room = db.prepare('SELECT * FROM rooms WHERE slug = ?').get(slug) as any;
  if (!room) throw new HttpError(404, 'Room not found.');
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to manage the room.');
  if (user.role !== 'admin' && room.owner_id !== userId) {
    throw new HttpError(403, 'Only the room host or an admin can remove a waiting entry.');
  }
  const entry = db.prepare('SELECT * FROM room_entries WHERE id = ? AND room_id = ?').get(Number(entryId), room.id) as any;
  if (!entry) throw new HttpError(404, 'Entry not found.');
  if (entry.status !== 'waiting' || entry.night_id) {
    throw new HttpError(409, 'This entry is already in a night and cannot be removed.');
  }
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(entry.song_id) as any;
  const title = song?.title || 'Song';
  let refundedCents = 0;
  const tx = db.transaction(() => {
    db.prepare("UPDATE room_entries SET status = 'removed' WHERE id = ?").run(entry.id);
    refundedCents = refundRoomEntryPayment(entry.payment_id, 'the host removed the entry from the waiting list');
  });
  tx();
  notify(
    entry.user_id,
    'room_entry_removed',
    'Room entry removed',
    `Your entry "${title}" was removed from ${room.name} by the host.${refundedCents > 0 ? ` Your entry fee ${formatMoney(refundedCents)} is refunded to you.` : ''}`,
    `/rooms/${room.slug}`,
  );
  broadcast('room:update', { roomId: room.id, event: 'entry_removed' });
  const detail = getRoomDetail(slug, userId);
  return {
    ...detail,
    message: `"${title}" was removed from the waiting list.${refundedCents > 0 ? ` Entry fee ${formatMoney(refundedCents)} refunded.` : ''}`,
  };
}

export function getRoomDetail(slug: string, viewerId: number | null): any {
  finalizeExpiredBattles();
  const room = db.prepare('SELECT * FROM rooms WHERE slug = ?').get(slug) as any;
  if (!room) throw new HttpError(404, 'Room not found.');
  const viewer = viewerId ? getUserById(viewerId) : null;
  const canSee = room.status === 'active' || (!!viewer && (viewer.role === 'admin' || viewer.id === room.owner_id));
  if (!canSee) throw new HttpError(404, 'Room not found or not approved yet.');
  const isOwner = !!viewer && viewer.id === room.owner_id;
  const isAdmin = viewer?.role === 'admin';
  const canManage = isOwner || isAdmin;
  const waitingRows = db
    .prepare(
      `SELECT re.*, s.title AS song_title, s.genre AS song_genre, s.cover_url AS song_cover, u.name AS user_name
       FROM room_entries re JOIN songs s ON s.id = re.song_id JOIN users u ON u.id = re.user_id
       WHERE re.room_id = ? AND re.status = 'waiting' AND re.night_id IS NULL ORDER BY re.id ASC`,
    )
    .all(room.id) as any[];
  const nights = db.prepare('SELECT * FROM room_nights WHERE room_id = ? ORDER BY id DESC LIMIT 5').all(room.id) as any[];
  const currentNightRow = nights.find((n) => n.status === 'live') || null;
  const serializeMatch = (m: any): any => {
    const battle = m.battle_id ? (db.prepare('SELECT id, status, winner_song_id FROM battles WHERE id = ?').get(m.battle_id) as any) : null;
    return {
      id: m.id,
      round: m.round,
      position: m.position,
      songA: miniRoomSong(m.song_a_id, isAdmin),
      songB: miniRoomSong(m.song_b_id, isAdmin),
      battleId: m.battle_id || null,
      battleStatus: battle?.status || null,
      winnerSongId: m.winner_song_id || null,
      status: m.status,
    };
  };
  const nightsOut = nights.map((n) => ({
    id: n.id,
    number: n.number,
    status: n.status,
    entriesCount: n.entries_count,
    grossCents: n.gross_cents,
    champion: miniRoomSong(n.champion_song_id, isAdmin),
    startedAt: n.started_at,
    finishedAt: n.finished_at || null,
    matches: (db.prepare('SELECT * FROM room_matches WHERE night_id = ? ORDER BY round ASC, position ASC').all(n.id) as any[]).map(serializeMatch),
  }));
  const battleRows = db
    .prepare("SELECT id FROM battles WHERE room_id = ? ORDER BY CASE status WHEN 'live' THEN 0 ELSE 1 END, id DESC LIMIT 12")
    .all(room.id) as any[];
  const battles = battleRows.map((r) => getBattleDetail(r.id, viewerId, { skipFinalize: true }));
  let blockReason: string | null = null;
  if (!viewer) blockReason = 'Log in as a creator to enter with a song.';
  else if (viewer.suspended) blockReason = 'This account is suspended.';
  else if (room.owner_id === viewer.id || viewer.role === 'admin') blockReason = 'Hosts and admins cannot enter their own rooms.';
  else if (viewer.role !== 'creator') blockReason = 'Only creators can enter a room battle with a song. Fans can watch, vote, and chat.';
  else if (room.status === 'pending') blockReason = 'This room is waiting for admin approval.';
  else if (room.status !== 'active') blockReason = 'This room is not open.';
  else if (room.expires_at <= nowIso()) blockReason = 'This room rental has ended.';
  const canEnter = !blockReason;
  const mySongs =
    viewer && viewer.role === 'creator'
      ? (db.prepare("SELECT * FROM songs WHERE creator_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 50").all(viewer.id) as any[]).map((s) => ({
          id: s.id,
          title: s.title,
          genre: s.genre,
          coverUrl: s.cover_url || null,
        }))
      : [];
  const payouts = canManage
    ? (db.prepare('SELECT * FROM room_payouts WHERE room_id = ? ORDER BY id DESC LIMIT 20').all(room.id) as any[]).map((p) => ({
        id: p.id,
        nightId: p.night_id,
        hostId: p.host_id,
        amountCents: p.amount_cents,
        entryGrossCents: p.entry_gross_cents,
        status: p.status,
        reference: p.reference,
        createdAt: p.created_at,
      }))
    : [];
  return {
    room: { ...serializeRoom(room), analytics: canManage ? roomAnalytics(room) : undefined },
    viewer: { canManage, isOwner, isAdmin, canEnter, blockReason, mySongs },
    waitingEntries: waitingRows.map((e) => ({
      id: e.id,
      userId: e.user_id,
      userName: e.user_name,
      songId: e.song_id,
      songTitle: e.song_title,
      songGenre: e.song_genre,
      coverUrl: e.song_cover || null,
      paidCents: e.paid_cents,
      createdAt: e.created_at,
    })),
    currentNight: currentNightRow ? nightsOut.find((n) => n.id === currentNightRow.id) : null,
    nights: nightsOut,
    battles,
    payouts,
    chat: { roomType: 'room', roomId: room.id },
    serverNow: nowIso(),
  };
}

export function getRoomAnalytics(slug: string, viewerId: number): any {
  const viewer = getUserById(viewerId);
  if (!viewer) throw new HttpError(401, 'Log in to see room analytics.');
  const room = db.prepare('SELECT * FROM rooms WHERE slug = ?').get(slug) as any;
  if (!room) throw new HttpError(404, 'Room not found.');
  if (viewer.role !== 'admin' && room.owner_id !== viewerId) throw new HttpError(403, 'Only the room host or an admin can see these numbers.');
  return roomAnalytics(room);
}

export function reviewRoom(adminId: number, roomId: number, input: any): any {
  const admin = getUserById(adminId);
  if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Admin only.');
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as any;
  if (!room) throw new HttpError(404, 'Room not found.');
  if (room.status !== 'pending') throw new HttpError(409, 'This room is already reviewed.');
  const action = String(input?.action || '').trim();
  if (!['approve', 'reject'].includes(action)) throw new HttpError(400, 'Action must be approve or reject.');
  const note = String(input?.note || '').trim().slice(0, 300);
  const now = nowIso();
  if (action === 'reject') {
    db.prepare("UPDATE rooms SET status = 'rejected', rejection_reason = ?, approved_by = ?, approved_at = ? WHERE id = ?").run(note || 'Rejected by admin.', adminId, now, room.id);
    notify(room.owner_id, 'room_review', 'Battle room rejected', `Your room "${room.name}" was rejected. ${note || 'See the note in My rooms.'} The room fee can be refunded from your wallet.`, '/rooms');
    return { room: serializeRoom(db.prepare('SELECT * FROM rooms WHERE id = ?').get(room.id)), message: 'Room rejected.' };
  }
  const expires = addDaysIso(PRICING.whiteLabel.days);
  db.prepare("UPDATE rooms SET status = 'active', expires_at = ?, approved_by = ?, approved_at = ?, rejection_reason = NULL WHERE id = ?").run(expires, adminId, now, room.id);
  notify(room.owner_id, 'room_approved', 'Battle room approved', `"${room.name}" is live for ${PRICING.whiteLabel.days} days. Add waiting entries, then start the night.`, `/rooms/${room.slug}`);
  broadcast('lobby:update', { event: 'room_approved', roomId: room.id });
  return { room: serializeRoom(db.prepare('SELECT * FROM rooms WHERE id = ?').get(room.id)), message: `Room approved and live for ${PRICING.whiteLabel.days} days.` };
}

// ---------------------------------------------------------------------------
// Admin queue (Stage 4): sponsor approval, room approval, plus counts of payout
// disputes, copyright claims, and flagged chat that sit in the other queues.
// ---------------------------------------------------------------------------
export function getAdminStage4Queue(): any {
  const pendingSponsors = (db
    .prepare("SELECT * FROM sponsors WHERE slot_type IN ('homepage', 'genre_night', 'battle_slot') AND status = 'pending' ORDER BY id ASC LIMIT 100")
    .all() as any[]).map(serializeSponsor);
  const pendingRooms = (db.prepare("SELECT * FROM rooms WHERE status = 'pending' ORDER BY id ASC LIMIT 100").all() as any[]).map((r) => ({
    ...serializeRoom(r),
    bookerName: getUserById(r.owner_id)?.name || 'Host',
  }));
  const payoutDisputes = (db.prepare("SELECT COUNT(*) AS c FROM payouts WHERE status = 'disputed'").get() as any).c;
  const payoutRequests = (db.prepare("SELECT COUNT(*) AS c FROM payouts WHERE status = 'requested'").get() as any).c;
  const copyright = (db.prepare("SELECT COUNT(*) AS c FROM reports WHERE status = 'open' AND target_type = 'copyright'").get() as any).c;
  const flaggedChat = (db.prepare("SELECT COUNT(*) AS c FROM reports WHERE status = 'open' AND target_type = 'message'").get() as any).c;
  const reviewOpen = (db.prepare("SELECT COUNT(*) AS c FROM reports WHERE status = 'open'").get() as any).c;
  const inquiries = (db.prepare("SELECT * FROM sponsor_inquiries WHERE status = 'new' ORDER BY id ASC LIMIT 100").all() as any[]).map(
    serializeInquiry,
  );
  return {
    sponsors: pendingSponsors,
    rooms: pendingRooms,
    inquiries,
    counts: {
      sponsors: pendingSponsors.length,
      rooms: pendingRooms.length,
      inquiries: inquiries.length,
      payoutDisputes,
      payoutRequests,
      copyright,
      flaggedChat,
      reviewOpen,
      total: pendingSponsors.length + pendingRooms.length + inquiries.length,
    },
    paymentMode: paymentsMode(),
    serverNow: nowIso(),
  };
}

// Admin can open a Finals Night battle. Voting is free for every account. Predictions need Fan Pass.
export function createFinalsByAdmin(adminId: number, input: any): any {
  finalizeExpiredBattles();
  const admin = getUserById(adminId);
  if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Admin only.');
  const songA = db.prepare('SELECT * FROM songs WHERE id = ?').get(Number(input?.songAId)) as any;
  const songB = db.prepare('SELECT * FROM songs WHERE id = ?').get(Number(input?.songBId)) as any;
  if (!songA || !songB) throw new HttpError(404, 'Pick two active songs for Finals Night.');
  if (songA.id === songB.id) throw new HttpError(400, 'Finals Night needs two different songs.');
  if (songA.status !== 'active' || songB.status !== 'active') throw new HttpError(409, 'Both songs must be active.');
  const minutes = Math.min(Math.max(Number(input?.minutes) || 45, 5), 180);
  const title = String(input?.title || '').trim().slice(0, 80) || 'Finals Night';
  const sameGenre = songA.genre === songB.genre;
  const battleId = createBattle({
    songAId: songA.id,
    songBId: songB.id,
    mode: 'finals',
    title,
    endsAt: addMinutesIso(minutes),
    battleGenre: sameGenre ? songA.genre : null,
    matchReason: 'Finals Night · Voting is free for every verified account. Fan Pass adds predictions only. Same genre stays the default.',
    openGenreUsed: !sameGenre,
    notifyCreators: true,
    notifyKind: 'finals',
  });
  const battle = getBattleDetail(battleId, adminId);
  broadcast('lobby:update', { battleId, event: 'finals_opened' });
  return { battle, message: `Finals Night is live: ${battle.title}. Voting is free for every verified account. Fan Pass adds predictions only.` };
}

// Stage clock hook: finalize battles and keep room nights moving in case a hook is missed.
export function runStage4Clock(): void {
  try {
    finalizeExpiredBattles();
  } catch (err) {
    console.error('Stage 4 battle finalize failed:', err);
  }
  const nights = db.prepare("SELECT id FROM room_nights WHERE status = 'live'").all() as any[];
  for (const n of nights) {
    try {
      db.transaction(() => advanceRoomNight(n.id))();
    } catch (err) {
      console.error('Room night advance failed', n.id, err);
    }
  }
}

void crypto;

// Stripe Checkout replay registry for Stage 4 payments.
registerPurpose('fan_pass', (userId, input) => subscribeFanPass(userId, input));
registerPurpose('sponsor_slot', (userId, input) => bookSponsor(userId, input, input.extra?.logo || null, input.extra?.banner || null));
registerPurpose('room_fee', (userId, input) => createRoom(userId, input, input.extra?.logo || null));
registerPurpose('room_entry', (userId, input) => enterRoom(userId, String(input.slug || ''), input));
