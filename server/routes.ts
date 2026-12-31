import { Router, type Response, type NextFunction, type RequestHandler } from 'express';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseBuffer } from 'music-metadata';
import { db, nowIso } from './db.ts';
import { stageTickAgeSeconds } from './heartbeat.ts';
import { AUDIO_MAX_BYTES, ADMIN_EMAIL, CATEGORIES, DATA_DIR, GENRES, JWT_SECRET, LIVE_SITE, ROOT, UPLOAD_LIMITS, AUDIO_MIN_SECONDS, AUDIO_MAX_SECONDS } from './config.ts';
import { attachUser, requireAuth, requireRole, signToken, type AuthedRequest } from './auth.ts';
import { HttpError } from './errors.ts';
import { ageFromBirthdate, MIN_AGE_TO_JOIN, parseBirthdate } from './age.ts';
import {
  assertAudioFile,
  assertCoverFile,
  normalizeAndStoreAudio,
  sha256,
  storeCover,
} from './audio.ts';
import {
  castPrediction,
  castVote,
  createBattle,
  finalizeExpiredBattles,
  getBattleDetail,
  getCreatorProfile,
  getUserByEmail,
  getUserById,
  incrementBattlePlay,
  isPro,
  isStoreActive,
  listBattles,
  modeLabel,
  notify,
  requestRematch,
  safeUser,
  serializeSong,
  setCrowdReaction,
  validCategory,
} from './engine.ts';
import { blockUser, deleteChatMessage, listChatMessages, sendChatMessage, unblockUser } from './chat.ts';
import { getStageBattle, getStageLive } from './stage.ts';
import { getRewards, saveVoteStreak } from './rewards.ts';
import { deleteAccountByAdmin, lookupAccountForDelete } from './accounts.ts';
import { getCurrentTheme, listWeeklyThemes, setWeeklyTheme } from './themes.ts';
import { cancelQueue, enterMatchmaking, enterQuickBattle, getQueueStatus, QUEUE_MODES } from './matchmaking.ts';
import {
  createChallenge,
  getGenrePage,
  getGenresOverview,
  getLeaderboards,
  getSongHistory,
  listChallenges,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  respondToChallenge,
  toggleFollow,
} from './social.ts';
import { createReport, getAdminQueue, resolveReport } from './moderation.ts';
import { backupConfigured, backupRepo, listBackups, listUploadBackups, runFullBackup } from './backup.ts';
import { getCopyrightAgent, setCopyrightAgent } from './settings.ts';
import {
  bookFeaturedSlot,
  buyStoreSong,
  completeStorePayoutSetup,
  createTournamentByAdmin,
  disputePayout,
  enterTournament,
  featuredPackages,
  getAdminMoneyQueue,
  getCreatorAnalytics,
  getPromotedSongs,
  getStoreData,
  getStorePayoutSession,
  getTournamentDetail,
  getWallet,
  hasFreeFirstBattle,
  listTournaments,
  paymentsMode,
  promoteTarget,
  requestPayout,
  requestRefund,
  refundRoomEntryPayment,
  resolveFailedPayment,
  resolvePayout,
  resolveRefund,
  sendTip,
  setStoreListing,
  startStorePayoutSetup,
  subscribeArtistStore,
  subscribeCreatorPro,
  updateTournamentByAdmin,
} from './money.ts';
import { createShareLink } from './share.ts';
import { CLIP_HOOK_SECONDS } from './sharecards.ts';
import { DEMO_LOGIN } from './config.ts';
import { labelNoteFor } from '../shared/labelHelper.ts';
import { publicLyrics } from '../shared/lyrics.ts';
import { broadcast } from './bus.ts';
import { captureCheckoutSpec, confirmCheckoutSession, createPortalSession, createStripeCheckout, registerPurpose, stripeConfigured } from './checkout.ts';
import { emailVerificationRequired, issueEmailVerification, verifyEmailToken } from './verification.ts';
import { getNoticeStatus, getTonightCalendar, listEmailOutbox, queueAdminTestEmail, queueEmail, sendLoginCodeEmail, sendTestNotice, setBattleAlertPrefs, setNoticePrefs, subscribeThisDevice, unsubscribeThisDevice } from './stage5.ts';
import { PRICING } from './config.ts';
import {
  bookSponsor,
  createFinalsByAdmin,
  createRoom,
  createSponsorInquiry,
  enterRoom,
  getActiveSponsors,
  getAdminStage4Queue,
  getFanPassData,
  getMyRooms,
  getMySponsors,
  getRoomAnalytics,
  getRoomDetail,
  getSponsorAnalytics,
  listRooms,
  removeRoomEntry,
  reviewRoom,
  reviewSponsor,
  reviewSponsorInquiry,
  sponsorPackages,
  startRoomNight,
  subscribeFanPass,
  trackRoomView,
  trackSponsorView,
} from './stage4.ts';

export const api = Router();

type Handler = (req: AuthedRequest, res: Response, next: NextFunction) => unknown | Promise<unknown>;
const ah = (fn: Handler): RequestHandler => (req, res, next) => {
  Promise.resolve(fn(req as AuthedRequest, res, next)).catch(next);
};

api.use(attachUser);

// Admin accounts only run the site. They can manage the stage, but they cannot take part as
// creators or fans. Keep this list on the server so hidden buttons are not the only guard.
const ADMIN_ONLY_MESSAGE = 'Admin accounts only run the site. Use a creator or fan account for this action.';
const ADMIN_BLOCKED_ROUTES: Array<{ method: string; pattern: RegExp }> = [
  { method: 'POST', pattern: /^\/songs$/ },
  { method: 'PATCH', pattern: /^\/songs\/\d+$/ },
  { method: 'POST', pattern: /^\/battles\/enter$/ },
  { method: 'POST', pattern: /^\/matchmaking\/enter$/ },
  { method: 'POST', pattern: /^\/battles\/\d+\/vote$/ },
  { method: 'POST', pattern: /^\/battles\/\d+\/predict$/ },
  { method: 'POST', pattern: /^\/battles\/\d+\/rematch$/ },
  { method: 'POST', pattern: /^\/battles\/\d+\/tips$/ },
  { method: 'POST', pattern: /^\/challenges$/ },
  { method: 'POST', pattern: /^\/challenges\/\d+\/respond$/ },
  { method: 'POST', pattern: /^\/tournaments\/\d+\/enter$/ },
  { method: 'POST', pattern: /^\/featured\/bookings$/ },
  { method: 'POST', pattern: /^\/promotions$/ },
  { method: 'POST', pattern: /^\/pro\/checkout$/ },
  { method: 'POST', pattern: /^\/fan-pass\/subscribe$/ },
  { method: 'POST', pattern: /^\/store\/subscribe$/ },
  { method: 'POST', pattern: /^\/store\/songs\/\d+\/listing$/ },
  { method: 'POST', pattern: /^\/store\/songs\/\d+\/buy$/ },
  { method: 'POST', pattern: /^\/store\/payouts\/setup$/ },
  { method: 'POST', pattern: /^\/store\/payouts\/complete$/ },
  { method: 'POST', pattern: /^\/wallet\/payouts$/ },
  { method: 'POST', pattern: /^\/wallet\/payouts\/\d+\/dispute$/ },
  { method: 'POST', pattern: /^\/sponsors\/bookings$/ },
  { method: 'POST', pattern: /^\/sponsors\/inquiries$/ },
  { method: 'POST', pattern: /^\/rooms$/ },
  { method: 'POST', pattern: /^\/rooms\/[^/]+\/entries$/ },
];

api.use((req, res, next) => {
  const user = (req as AuthedRequest).user;
  if (!user || user.role !== 'admin') return next();
  if (ADMIN_BLOCKED_ROUTES.some((route) => req.method === route.method && route.pattern.test(req.path))) {
    res.status(403).json({ error: ADMIN_ONLY_MESSAGE });
    return;
  }
  next();
});

// Stripe Checkout replay handlers for battle entry payments (matchmaking and challenges).
registerPurpose('battle_entry_matchmaking', (userId, input) => enterMatchmaking(userId, Number(input.songId), String(input.mode || 'quick'), undefined));
registerPurpose('battle_entry_quick', (userId, input) => enterQuickBattle(userId, Number(input.songId), String(input.mode || 'quick'), undefined));
registerPurpose('battle_entry_challenge', (userId, input) => respondToChallenge(Number(input.challengeId), userId, 'accept', undefined));

function plainInput(value: any): Record<string, any> {
  const out: Record<string, any> = {};
  if (!value || typeof value !== 'object') return out;
  for (const [key, val] of Object.entries(value)) {
    if (key === 'cardNumber' || key === 'extra') continue;
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') out[key] = val;
  }
  return out;
}

// Runs a money action. With a Stripe key, the action validates first, then opens
// Stripe Checkout. Card numbers are typed on Stripe, never sent to this server.
// Without a Stripe key (local use), the local test flow runs as before.
async function payRoute(
  req: AuthedRequest,
  res: Response,
  opts: {
    run: (input: any) => any;
    input?: Record<string, any>;
    extra?: Record<string, any>;
    replayPurpose?: string;
    returnTo?: string;
    status?: number | ((result: any) => number);
  },
): Promise<void> {
  const input = { ...(opts.input ?? (req.body || {})) };
  const statusFor = (result: any) => (typeof opts.status === 'function' ? opts.status(result) : opts.status ?? 201);
  if (LIVE_SITE && !stripeConfigured()) {
    // Live site with no Stripe key: free items still work, paid purchases are turned off.
    const runInput = { ...input };
    delete runInput.cardNumber;
    const captured = captureCheckoutSpec(() => opts.run(runInput));
    if (!captured.spec) {
      res.status(statusFor(captured.result)).json({ ...((captured.result as any) || {}), paymentMode: paymentsMode() });
      return;
    }
    throw new HttpError(503, 'Card payments are temporarily unavailable. Please try again later.');
  }
  if (stripeConfigured()) {
    const runInput = { ...input };
    delete runInput.cardNumber;
    const captured = captureCheckoutSpec(() => opts.run(runInput));
    if (!captured.spec) {
      res.status(statusFor(captured.result)).json({ ...((captured.result as any) || {}), paymentMode: paymentsMode() });
      return;
    }
    const out = await createStripeCheckout({
      user: req.user,
      spec: captured.spec,
      replay: { purpose: opts.replayPurpose || captured.spec.purpose, userId: req.user.id, input: plainInput(input), extra: opts.extra || {} },
      returnTo: opts.returnTo,
    });
    res.status(201).json({ ...out, paymentMode: paymentsMode() });
    return;
  }
  const result = opts.run(input);
  res.status(statusFor(result)).json({ ...result, paymentMode: paymentsMode() });
}

const loginAttempts = new Map<string, { count: number; resetAt: number }>();

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------
api.post(
  '/auth/register',
  ah(async (req, res) => {
    if (req.body?.website) throw new HttpError(400, 'Registration failed.');
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();
    const requestedRole = req.body?.role === 'creator' ? 'creator' : 'fan';
    const role = ADMIN_EMAIL && email === ADMIN_EMAIL ? 'admin' : requestedRole;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
    if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
    if (password.length > 72) throw new HttpError(400, 'Password is too long.');
    if (name.length < 2 || name.length > 40) throw new HttpError(400, 'Name must be 2 to 40 characters.');
    const birthdate = parseBirthdate(req.body?.birthdate);
    if (!birthdate) throw new HttpError(400, 'Enter your date of birth.');
    const age = ageFromBirthdate(birthdate);
    if (age === null || age < MIN_AGE_TO_JOIN) throw new HttpError(400, 'You must be at least 13 years old to use Song Face-Off.');
    if (age > 120) throw new HttpError(400, 'Enter a valid date of birth.');
    if (getUserByEmail(email)) throw new HttpError(409, 'An account with this email already exists.');

    let handle = String(req.body?.handle || '')
      .trim()
      .toLowerCase()
      .replace(/^@/, '');
    if (handle && !/^[a-z0-9_]{3,20}$/.test(handle)) {
      throw new HttpError(400, 'Handle must be 3 to 20 letters, numbers, or underscores.');
    }
    if (!handle) {
      const base = name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'fan';
      handle = base;
      let n = 1;
      while (db.prepare('SELECT 1 FROM users WHERE handle = ?').get(handle)) {
        handle = `${base}${n++}`;
      }
    } else if (db.prepare('SELECT 1 FROM users WHERE handle = ?').get(handle)) {
      throw new HttpError(409, 'That handle is taken. Try another.');
    }

    const now = nowIso();
    const hash = await bcrypt.hash(password, 10);
    const info = db
      .prepare(
        'INSERT INTO users (email, password_hash, name, handle, role, accent_color, birthdate, last_ip_hash, last_active_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(email, hash, name, handle, role, '#f5b942', birthdate, req.ipHash || null, now, now);
    const userId = Number(info.lastInsertRowid);

    // Duplicate-account heuristic: several new accounts from one network in a day.
    if (req.ipHash) {
      const dayAgo = new Date(Date.now() - 86400_000).toISOString();
      const sameNetwork = (
        db.prepare('SELECT COUNT(*) AS c FROM users WHERE last_ip_hash = ? AND created_at >= ?').get(req.ipHash, dayAgo) as any
      ).c;
      if (sameNetwork >= 4) {
        db.prepare(
          "INSERT INTO reports (reporter_id, target_type, target_id, reason, details, source, created_at) VALUES (NULL, 'user', ?, 'Possible duplicate accounts', ?, 'auto', ?)",
        ).run(userId, `${sameNetwork} accounts were created from the same network in 24 hours.`, now);
      }
    }

    let verificationSent = false;
    if (emailVerificationRequired()) {
      const issued = await issueEmailVerification(userId, { force: true });
      verificationSent = issued.sent;
    } else {
      // Local runs without an e-mail sender verify at sign-up so local voting still works.
      db.prepare('UPDATE users SET email_verified_at = ? WHERE id = ?').run(now, userId);
    }
    const user = getUserById(userId);
    const message = user.email_verified_at
      ? 'Account created.'
      : verificationSent
        ? 'Account created. Check your email and open the verification link before you vote.'
        : 'Account created. We could not send the verification email yet. Open Verify email to send it again.';
    res.status(201).json({ token: signToken(userId), user: safeUser(user, true), verificationSent, message });
  }),
);

api.post(
  '/auth/login',
  ah(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const key = `${req.ipHash || 'ip'}:${email}`;
    const now = Date.now();
    const attempt = loginAttempts.get(key);
    if (attempt && attempt.resetAt > now && attempt.count >= 10) {
      throw new HttpError(429, 'Too many login attempts. Wait a few minutes and try again.');
    }
    const user = getUserByEmail(email);
    const ok = user ? await bcrypt.compare(password, user.password_hash) : false;
    if (!user || !ok) {
      const next = attempt && attempt.resetAt > now ? attempt : { count: 0, resetAt: now + 10 * 60_000 };
      next.count += 1;
      loginAttempts.set(key, next);
      throw new HttpError(401, 'Email or password is incorrect.');
    }
    if (user.suspended) {
      throw new HttpError(403, `This account is suspended. Reason: ${user.suspended_reason || 'Contact the stage admin.'}`);
    }
    loginAttempts.delete(key);
    db.prepare('UPDATE users SET last_active_at = ?, last_ip_hash = COALESCE(last_ip_hash, ?) WHERE id = ?').run(nowIso(), req.ipHash || null, user.id);
    // Owner (admin) accounts need a second step: a 6-digit code sent by e-mail.
    if (user.role === 'admin') {
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      const codeHash = crypto.createHash('sha256').update(`${code}:${JWT_SECRET}`).digest('hex');
      db.prepare('DELETE FROM login_codes WHERE user_id = ?').run(user.id);
      db.prepare('INSERT INTO login_codes (user_id, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, 0, ?)').run(
        user.id,
        codeHash,
        new Date(Date.now() + 10 * 60_000).toISOString(),
        nowIso(),
      );
      const sent = await sendLoginCodeEmail(user, code);
      if (!sent) {
        db.prepare('DELETE FROM login_codes WHERE user_id = ?').run(user.id);
        throw new HttpError(503, 'We could not send your login code by e-mail. Try again in a minute.');
      }
      res.json({ twoFactor: true, message: 'We sent a 6-digit code to your e-mail. It ends in 10 minutes.' });
      return;
    }
    res.json({ token: signToken(user.id), user: safeUser(user, true) });
  }),
);

// Second step for owner login: check the 6-digit code that was e-mailed.
api.post(
  '/auth/login/verify',
  ah(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const code = String(req.body?.code || '').replace(/\D/g, '');
    if (code.length !== 6) throw new HttpError(400, 'Enter the 6-digit code from your e-mail.');
    const user = getUserByEmail(email);
    if (!user) throw new HttpError(401, 'That code is not correct. Try again.');
    const row = db.prepare('SELECT * FROM login_codes WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(user.id) as any;
    if (!row || row.expires_at < nowIso()) {
      throw new HttpError(401, 'That code has ended. Log in again to get a new code.');
    }
    if (row.attempts >= 5) {
      throw new HttpError(429, 'Too many tries for this code. Log in again to get a new code.');
    }
    const codeHash = crypto.createHash('sha256').update(`${code}:${JWT_SECRET}`).digest('hex');
    if (codeHash !== row.code_hash) {
      db.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
      throw new HttpError(401, 'That code is not correct. Try again.');
    }
    db.prepare('DELETE FROM login_codes WHERE user_id = ?').run(user.id);
    if (user.suspended) {
      throw new HttpError(403, `This account is suspended. Reason: ${user.suspended_reason || 'Contact the stage admin.'}`);
    }
    db.prepare('UPDATE users SET last_active_at = ? WHERE id = ?').run(nowIso(), user.id);
    res.json({ token: signToken(user.id), user: safeUser(user, true) });
  }),
);

// Verify the e-mail link from a new account. The link works once and ends in 24 hours.
api.post(
  '/auth/verify-email',
  ah((req, res) => {
    const userId = verifyEmailToken(String(req.body?.token || ''));
    const user = getUserById(userId);
    res.json({
      ok: true,
      message: 'Email verified. You can vote now.',
      ...(req.user?.id === userId && user ? { user: safeUser(user, true) } : {}),
    });
  }),
);

// Send a new verification e-mail for a logged-in account that has not verified yet.
api.post(
  '/auth/verification/resend',
  requireAuth,
  ah(async (req, res) => {
    const user = getUserById(req.user.id);
    if (!user) throw new HttpError(401, 'Log in to verify your email.');
    if (user.email_verified_at) {
      res.json({ ok: true, message: 'Your email is already verified.' });
      return;
    }
    const issued = await issueEmailVerification(user.id);
    if (issued.retryAfterSec) throw new HttpError(429, `Please wait ${issued.retryAfterSec} seconds before sending another email.`);
    if (!issued.sent) throw new HttpError(502, 'We could not send the verification email. Try again in a minute.');
    res.json({ ok: true, message: `We sent a verification email to ${user.email}.` });
  }),
);

// Forgot password: e-mail a one-time reset link. The reply is always the same so it does not
// show who has an account.
const forgotAttempts = new Map<string, { count: number; resetAt: number }>();
api.post(
  '/auth/forgot-password',
  ah(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
    const key = req.ipHash || 'ip';
    const now = Date.now();
    const rec = forgotAttempts.get(key);
    if (rec && rec.resetAt > now && rec.count >= 5) {
      throw new HttpError(429, 'Too many reset requests. Wait 15 minutes and try again.');
    }
    forgotAttempts.set(key, rec && rec.resetAt > now ? { count: rec.count + 1, resetAt: rec.resetAt } : { count: 1, resetAt: now + 15 * 60_000 });

    const user = getUserByEmail(email);
    if (user && !user.suspended) {
      const raw = crypto.randomBytes(32).toString('hex');
      const hash = crypto.createHash('sha256').update(raw).digest('hex');
      // A new request does not cancel older links. Each link works once and ends after 30 minutes.
      db.prepare('INSERT INTO password_resets (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
        user.id,
        hash,
        new Date(now + 30 * 60_000).toISOString(),
        nowIso(),
      );
      queueEmail(
        user,
        'password_reset',
        'Reset your Song Face-Off password',
        `Hi ${user.name},\n\nWe got a request to reset your password. Open the link below and pick a new password. The link works once and ends in 30 minutes.\n\nIf you did not ask for this, ignore this e-mail. Your password stays the same.`,
        `/reset-password?token=${raw}`,
      );
    }
    res.json({ ok: true, message: 'If that e-mail has an account, a reset link is on the way. Check your inbox and spam in a minute.' });
  }),
);

api.post(
  '/auth/reset-password',
  ah(async (req, res) => {
    const token = String(req.body?.token || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!/^[a-f0-9]{64}$/.test(token)) throw new HttpError(400, 'This reset link is not valid. Ask for a new one.');
    if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
    if (password.length > 72) throw new HttpError(400, 'Password is too long.');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const row = db.prepare('SELECT * FROM password_resets WHERE token_hash = ?').get(hash) as any;
    if (!row || row.used_at || row.expires_at <= nowIso()) {
      throw new HttpError(400, 'This reset link is expired or already used. Ask for a new one.');
    }
    const user = getUserById(row.user_id);
    if (!user) throw new HttpError(400, 'This reset link is not valid. Ask for a new one.');
    const pwHash = await bcrypt.hash(password, 10);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(pwHash, user.id);
    db.prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(nowIso(), user.id);
    res.json({ ok: true, message: 'Password changed. You can now log in with your new password.' });
  }),
);

// Change password while logged in (profile page).
api.post(
  '/auth/change-password',
  requireAuth,
  ah(async (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (!currentPassword) throw new HttpError(400, 'Enter your current password.');
    if (newPassword.length < 8) throw new HttpError(400, 'New password must be at least 8 characters.');
    if (newPassword.length > 72) throw new HttpError(400, 'New password is too long.');
    const user = getUserById(req.user.id);
    const ok = await bcrypt.compare(currentPassword, user.password_hash);
    if (!ok) throw new HttpError(400, 'Your current password is not correct.');
    const pwHash = await bcrypt.hash(newPassword, 10);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(pwHash, user.id);
    db.prepare('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(nowIso(), user.id);
    res.json({ ok: true, message: 'Password changed. Use it the next time you log in.' });
  }),
);

api.get(
  '/me/rewards',
  requireAuth,
  ah((req, res) => {
    res.json({ rewards: getRewards(req.user.id) });
  }),
);

api.post(
  '/me/streak/save',
  requireAuth,
  ah((req, res) => {
    const rewards = saveVoteStreak(req.user.id);
    res.json({ rewards, user: safeUser(getUserById(req.user.id), true), message: 'Streak saved. Vote today to keep it going.' });
  }),
);

api.get(
  '/auth/me',
  requireAuth,
  ah((req, res) => {
    const user = getUserById(req.user.id);
    res.json({ user: safeUser(user, true) });
  }),
);

api.patch(
  '/me',
  requireAuth,
  ah((req, res) => {
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : req.user.name;
    const bio = req.body?.bio !== undefined ? String(req.body.bio).trim().slice(0, 280) : req.user.bio || '';
    if (name.length < 2 || name.length > 40) throw new HttpError(400, 'Name must be 2 to 40 characters.');
    let accent = req.user.accent_color;
    if (req.body?.accentColor !== undefined) {
      const color = String(req.body.accentColor);
      if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new HttpError(400, 'Accent color must be a hex color like #f5b942.');
      if (!isPro(req.user) && color.toLowerCase() !== String(accent).toLowerCase()) {
        throw new HttpError(403, 'Custom profile color is a Creator Pro feature.');
      }
      accent = color;
    }
    let tagline = req.user.tagline || '';
    if (req.body?.tagline !== undefined) {
      const next = String(req.body.tagline).trim().slice(0, 80);
      if (!isPro(req.user) && next !== String(tagline)) {
        throw new HttpError(403, 'A custom profile tagline is a Creator Pro feature.');
      }
      tagline = next;
    }
    db.prepare('UPDATE users SET name = ?, bio = ?, accent_color = ?, tagline = ? WHERE id = ?').run(name, bio, accent, tagline, req.user.id);
    res.json({ user: safeUser(getUserById(req.user.id), true) });
  }),
);

// Profile photo for every account: fan, creator, or owner.
const uploadAvatar = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    try {
      if (file.fieldname !== 'avatar') return cb(new HttpError(400, 'Unexpected file field.'));
      assertCoverFile(file);
      cb(null, true);
    } catch (err) {
      cb(err as Error);
    }
  },
}).single('avatar');

api.post(
  '/auth/avatar',
  requireAuth,
  uploadAvatar,
  ah((req, res) => {
    const file = req.file;
    if (!file) throw new HttpError(400, 'Choose a picture first.');
    const ext = assertCoverFile(file);
    const stored = storeCover(file.buffer, ext, `avatar-${req.user.id}-${Date.now()}`);
    db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(stored.url, req.user.id);
    res.status(201).json({ user: safeUser(getUserById(req.user.id), true) });
  }),
);

api.post(
  '/auth/avatar/remove',
  requireAuth,
  ah((req, res) => {
    db.prepare("UPDATE users SET avatar_url = '' WHERE id = ?").run(req.user.id);
    res.json({ user: safeUser(getUserById(req.user.id), true) });
  }),
);

api.post(
  '/me/become-creator',
  requireAuth,
  ah((req, res) => {
    if (req.user.role === 'fan') db.prepare("UPDATE users SET role = 'creator' WHERE id = ?").run(req.user.id);
    res.json({ user: safeUser(getUserById(req.user.id), true) });
  }),
);

// ---------------------------------------------------------------------------
// Song upload
// ---------------------------------------------------------------------------
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: AUDIO_MAX_BYTES, files: 2, fields: 24 },
  fileFilter: (_req, file, cb) => {
    try {
      if (file.fieldname === 'audio') assertAudioFile(file);
      else if (file.fieldname === 'cover') assertCoverFile(file);
      else return cb(new HttpError(400, 'Unexpected file field.'));
      cb(null, true);
    } catch (err) {
      cb(err as Error);
    }
  },
}).fields([
  { name: 'audio', maxCount: 1 },
  { name: 'cover', maxCount: 1 },
]);

api.post(
  '/songs',
  requireRole('creator', 'admin'),
  upload,
  ah(async (req, res) => {
    const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const audioFile = files.audio?.[0];
    const coverFile = files.cover?.[0];
    const title = String(req.body?.title || '').trim();
    const genre = String(req.body?.genre || '').trim();
    const category = String(req.body?.category || '').trim();
    const lyrics = publicLyrics(String(req.body?.lyrics || '').trim());
    const explicit = ['true', '1', 'on', 'yes'].includes(String(req.body?.explicit || '').toLowerCase());
    const declaration = ['true', '1', 'on', 'yes'].includes(String(req.body?.declaration || '').toLowerCase());
    const openGenre = ['true', '1', 'on', 'yes'].includes(String(req.body?.openGenre || '').toLowerCase());
    const labelAnswer = String(req.body?.labelAnswer || '').trim().slice(0, 40);
    const rawHookStart = Number(req.body?.hookStartSec);
    let hookStartSec = Number.isFinite(rawHookStart) && rawHookStart > 0 ? Math.round(rawHookStart * 100) / 100 : 0;

    const missing: string[] = [];
    if (!audioFile) missing.push('audio file');
    if (title.length < 2 || title.length > 100) missing.push('title (2–100 characters)');
    if (!(GENRES as readonly string[]).includes(genre)) missing.push('valid genre');
    if (!validCategory(category)) missing.push('category');
    if (!declaration) missing.push('category declaration checkbox');
    if (missing.length) throw new HttpError(400, `Missing or invalid: ${missing.join(', ')}.`);
    if (lyrics.length > 8000) throw new HttpError(400, 'Lyrics must be 8,000 characters or less.');

    const limits = req.user.role === 'admin' ? UPLOAD_LIMITS.admin : isPro(req.user) ? UPLOAD_LIMITS.pro : UPLOAD_LIMITS.free;
    const activeCount = (
      db.prepare("SELECT COUNT(*) AS c FROM songs WHERE creator_id = ? AND status = 'active'").get(req.user.id) as any
    ).c;
    if (activeCount >= limits) {
      throw new HttpError(
        403,
        req.user.role === 'admin'
          ? 'Song limit reached.'
          : `The free plan holds ${UPLOAD_LIMITS.free} active songs. Upgrade to Creator Pro for up to ${UPLOAD_LIMITS.pro}.`,
      );
    }

    const audioExt = assertAudioFile(audioFile);
    const coverExt = coverFile ? assertCoverFile(coverFile) : null;
    const hash = sha256(audioFile.buffer);
    const duplicate = db.prepare('SELECT id, title FROM songs WHERE file_hash = ?').get(hash) as any;
    if (duplicate) throw new HttpError(409, `This exact audio file is already on stage as "${duplicate.title}".`);

    let duration: number | undefined;
    try {
      const meta = await parseBuffer(audioFile.buffer, { mimeType: audioFile.mimetype || undefined, size: audioFile.size }, { duration: true });
      duration = meta.format.duration;
    } catch {
      duration = undefined;
    }
    if (!duration || !Number.isFinite(duration)) throw new HttpError(400, 'Could not read the audio length. Use a valid MP3, WAV, or M4A file.');
    duration = Math.round(duration * 100) / 100;
    if (duration < AUDIO_MIN_SECONDS) throw new HttpError(400, `Songs must be at least ${AUDIO_MIN_SECONDS} seconds long.`);
    if (duration > AUDIO_MAX_SECONDS) throw new HttpError(400, `Songs can be at most ${AUDIO_MAX_SECONDS / 60} minutes long.`);
    if (hookStartSec > duration - CLIP_HOOK_SECONDS + 0.05) {
      throw new HttpError(400, `Hook start must leave ${CLIP_HOOK_SECONDS} seconds of song for the battle clip. Pick a spot before ${Math.max(0, duration - CLIP_HOOK_SECONDS).toFixed(1)} seconds, or leave it at the start.`);
    }

    const id = crypto.randomUUID();
    const cover = coverFile && coverExt ? storeCover(coverFile.buffer, coverExt, id) : null;
    const audio = await normalizeAndStoreAudio(audioFile.buffer, audioExt, id);

    // Private review note: only kept when the creator answered the helper and chose a different label.
    const labelNote = labelNoteFor(labelAnswer, category);

    const info = db
      .prepare(
        `INSERT INTO songs
          (creator_id, title, genre, category, cover_url, audio_url, lyrics, explicit, duration_sec, file_hash, file_size, normalized, open_genre, label_note, hook_start_sec, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        req.user.id,
        title,
        genre,
        category,
        cover?.url || null,
        audio.url,
        lyrics,
        explicit ? 1 : 0,
        duration,
        hash,
        audio.size,
        audio.normalized ? 1 : 0,
        openGenre ? 1 : 0,
        labelNote,
        hookStartSec,
        nowIso(),
      );
    const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ song: serializeSong(song, getUserById(req.user.id)), normalization: audio.normalized });
  }),
);

api.get(
  '/songs/:id',
  ah((req, res) => {
    const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(Number(req.params.id)) as any;
    if (!song) throw new HttpError(404, 'Song not found.');
    const isOwner = req.user?.id === song.creator_id;
    const isAdmin = req.user?.role === 'admin';
    if (song.status !== 'active' && !isOwner && !isAdmin) throw new HttpError(404, 'This song is no longer on stage.');
    const live = db
      .prepare("SELECT id FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1")
      .get(song.id, song.id) as any;
    const creator = getUserById(song.creator_id);
    // A song in a live blind battle hides its creator and category from everyone except the owner and admin.
    const hideBlind = !!live && !isOwner && !isAdmin;
    const owned = req.user ? !!db.prepare('SELECT 1 FROM store_purchases WHERE song_id = ? AND buyer_id = ?').get(song.id, req.user.id) : false;
    const storeForSale = !hideBlind && song.status === 'active' && !!song.store_active && isStoreActive(creator) && !!song.store_price_cents;
    res.json({
      song: hideBlind
        ? { ...serializeSong(song, creator, false), category: null, creator: null, creatorId: null, storeActive: false, storePriceCents: null }
        : { ...serializeSong(song, creator), flagReason: isOwner || isAdmin ? song.flag_reason : undefined, labelNote: isOwner || isAdmin ? song.label_note || null : undefined },
      creator: hideBlind ? null : safeUser(creator),
      hidden: hideBlind,
      liveBattleId: live ? live.id : null,
      isOwner,
      canEnterBattle: isOwner && song.status === 'active' && !live,
      owned: hideBlind ? false : owned,
      store: {
        forSale: storeForSale,
        priceCents: storeForSale ? song.store_price_cents : null,
        owned: hideBlind ? false : owned,
      },
      history: hideBlind ? [] : getSongHistory(song.id),
    });
  }),
);

api.patch(
  '/songs/:id',
  requireAuth,
  ah((req, res) => {
    const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(Number(req.params.id)) as any;
    if (!song) throw new HttpError(404, 'Song not found.');
    if (song.creator_id !== req.user.id && req.user.role !== 'admin') throw new HttpError(403, 'Only the song owner can edit this song.');
    if (req.body?.openGenre === undefined) throw new HttpError(400, 'Send openGenre: true or false.');
    const openGenre = ['true', '1', 'on', 'yes'].includes(String(req.body.openGenre).toLowerCase());
    db.prepare('UPDATE songs SET open_genre = ? WHERE id = ?').run(openGenre ? 1 : 0, song.id);
    const updated = db.prepare('SELECT * FROM songs WHERE id = ?').get(song.id);
    res.json({
      song: serializeSong(updated, getUserById(song.creator_id)),
      message: openGenre
        ? 'Open Genre is on. This song can battle any genre when both songs choose Open Genre.'
        : 'Open Genre is off. This song battles its own genre by default.',
    });
  }),
);

api.delete(
  '/songs/:id',
  requireAuth,
  ah((req, res) => {
    const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(Number(req.params.id)) as any;
    if (!song) throw new HttpError(404, 'Song not found.');
    if (song.creator_id !== req.user.id && req.user.role !== 'admin') throw new HttpError(403, 'Only the song owner can delete this song.');
    if (song.status === 'deleted') {
      res.json({ ok: true, message: 'This song is already deleted.' });
      return;
    }
    const live = db
      .prepare("SELECT id FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1")
      .get(song.id, song.id) as any;
    if (live) throw new HttpError(409, 'This song is in a live battle. You can delete it after the battle ends.');
    const tournament = db
      .prepare(
        `SELECT t.name FROM tournament_entries te JOIN tournaments t ON t.id = te.tournament_id
         WHERE te.song_id = ? AND t.status IN ('upcoming', 'live') LIMIT 1`,
      )
      .get(song.id) as any;
    if (tournament) throw new HttpError(409, `This song is in the tournament "${tournament.name}". You can delete it after the tournament ends.`);

    let refundedCents = 0;
    let freeBattleRestored = 0;
    for (const row of db.prepare("SELECT id, user_id FROM queue WHERE song_id = ? AND status = 'waiting'").all(song.id) as any[]) {
      const result = cancelQueue(row.user_id, row.id);
      refundedCents += result.refundedCents;
      freeBattleRestored += result.freeBattleRestored;
    }
    for (const entry of db.prepare("SELECT * FROM room_entries WHERE song_id = ? AND status = 'waiting' AND night_id IS NULL").all(song.id) as any[]) {
      db.prepare("UPDATE room_entries SET status = 'removed' WHERE id = ?").run(entry.id);
      refundedCents += refundRoomEntryPayment(entry.payment_id, 'the song was deleted by its owner');
      broadcast('room:update', { roomId: entry.room_id, event: 'entry_removed' });
    }
    db.prepare(
      "UPDATE challenges SET status = 'expired', resolved_at = ? WHERE status = 'pending' AND (challenger_song_id = ? OR challenged_song_id = ?)",
    ).run(nowIso(), song.id, song.id);
    // Soft delete keeps finished battle records. The upload slot and audio duplicate lock are freed.
    const deletedHash = `deleted:${song.id}:${crypto.randomBytes(8).toString('hex')}`;
    db.prepare(
      "UPDATE songs SET status = 'deleted', store_active = 0, is_promoted = 0, prime_time = 0, file_hash = ?, flag_reason = NULL WHERE id = ?",
    ).run(deletedHash, song.id);
    res.json({
      ok: true,
      message: `"${song.title}" was deleted from the stage.`,
      refundedCents,
      freeBattleRestored,
    });
  }),
);

api.get(
  '/songs',
  ah((req, res) => {
    const creatorParam = String(req.query.creatorId || '');
    let creatorId: number | null = null;
    if (creatorParam === 'me' && req.user) creatorId = req.user.id;
    else if (creatorParam) creatorId = Number(creatorParam);
    const rows = creatorId
      ? (db.prepare("SELECT * FROM songs WHERE creator_id = ? AND status = 'active' ORDER BY created_at DESC").all(creatorId) as any[])
      : (db.prepare("SELECT * FROM songs WHERE status = 'active' ORDER BY created_at DESC LIMIT 50").all() as any[]);
    // Songs in a live blind battle hide creator and category in lists too, except for the owner and admin.
    const liveIds = new Set<number>();
    for (const r of db.prepare("SELECT song_a_id, song_b_id FROM battles WHERE status = 'live'").all() as any[]) {
      liveIds.add(r.song_a_id);
      liveIds.add(r.song_b_id);
    }
    const isAdmin = req.user?.role === 'admin';
    res.json({
      songs: rows.map((s) => {
        const out = serializeSong(s, getUserById(s.creator_id));
        if (liveIds.has(s.id) && !isAdmin && req.user?.id !== s.creator_id) {
          return { ...out, category: null, creator: null, creatorId: null, storeActive: false, storePriceCents: null };
        }
        return out;
      }),
    });
  }),
);

api.post(
  '/songs/:id/play',
  ah((req, res) => {
    const song = db.prepare('SELECT id, plays FROM songs WHERE id = ?').get(Number(req.params.id)) as any;
    if (!song) throw new HttpError(404, 'Song not found.');
    db.prepare('UPDATE songs SET plays = plays + 1 WHERE id = ?').run(song.id);
    res.json({ plays: song.plays + 1 });
  }),
);

// ---------------------------------------------------------------------------
// Battles, votes, reveal, rematch
// ---------------------------------------------------------------------------
api.get(
  '/battles',
  ah((req, res) => {
    const status = String(req.query.status || '');
    const battles = listBattles({
      status: ['live', 'finished'].includes(status) ? status : undefined,
      mode: req.query.mode ? String(req.query.mode) : undefined,
      notMode: req.query.notMode ? String(req.query.notMode) : undefined,
      genre: req.query.genre ? String(req.query.genre) : undefined,
      battleGenre: req.query.battleGenre ? String(req.query.battleGenre) : undefined,
      featured: req.query.featured === '1' || req.query.featured === 'true',
      limit: Number(req.query.limit || 20),
    });
    res.json({ battles, serverNow: nowIso() });
  }),
);

api.get(
  '/battles/:id',
  ah((req, res) => {
    res.json({ battle: getBattleDetail(Number(req.params.id), req.user?.id || null), serverNow: nowIso() });
  }),
);

// Host screen data for live broadcasts. Admin sees all live battles; a creator host sees
// battles with their own song or battles in a room they own.
api.get(
  '/stage/live',
  requireAuth,
  ah((req, res) => {
    res.json(getStageLive(req.user.id));
  }),
);

api.get(
  '/stage/battle/:id',
  requireAuth,
  ah((req, res) => {
    res.json(getStageBattle(req.user.id, Number(req.params.id)));
  }),
);

// Stage 1 path kept as an immediate, genre-safe quick match (best same-genre / Open mode opponent).
api.post(
  '/battles/enter',
  requireRole('creator', 'admin'),
  ah(async (req, res) => {
    finalizeExpiredBattles();
    await payRoute(req, res, {
      input: { songId: req.body?.songId, mode: req.body?.mode || 'quick', themeKey: req.body?.themeKey },
      replayPurpose: 'battle_entry_quick',
      run: (body) => enterQuickBattle(req.user.id, Number(body?.songId), String(body?.mode || 'quick'), body?.cardNumber, body?.themeKey),
    });
  }),
);

api.post(
  '/matchmaking/enter',
  requireRole('creator', 'admin'),
  ah(async (req, res) => {
    finalizeExpiredBattles();
    await payRoute(req, res, {
      input: { songId: req.body?.songId, mode: req.body?.mode || 'quick', themeKey: req.body?.themeKey },
      replayPurpose: 'battle_entry_matchmaking',
      status: (result) => (result?.status === 'matched' ? 201 : 200),
      run: (body) => enterMatchmaking(req.user.id, Number(body?.songId), String(body?.mode || 'quick'), body?.cardNumber, body?.themeKey),
    });
  }),
);

api.get(
  '/matchmaking/queue',
  requireAuth,
  ah((req, res) => {
    finalizeExpiredBattles();
    res.json({ ...getQueueStatus(req.user.id), modes: QUEUE_MODES, serverNow: nowIso() });
  }),
);

api.post(
  '/matchmaking/cancel',
  requireAuth,
  ah((req, res) => {
    const result = cancelQueue(req.user.id, req.body?.queueId ? Number(req.body.queueId) : undefined);
    res.json({
      ...result,
      ...getQueueStatus(req.user.id),
      message:
        result.refundedCents > 0
          ? `You left the queue. Your $${(result.refundedCents / 100).toFixed(2)} battle entry was refunded.`
          : result.freeBattleRestored > 0
            ? 'You left the queue. Your free first battle is back.'
            : result.cancelled > 0
              ? 'You left the queue.'
              : 'You had no waiting song in the queue.',
    });
  }),
);

api.post(
  '/battles/:id/vote',
  requireAuth,
  ah((req, res) => {
    const battle = castVote(
      Number(req.params.id),
      req.user.id,
      Number(req.body?.songId),
      Number(req.body?.listenedA ?? 0),
      Number(req.body?.listenedB ?? 0),
      { ipHash: req.ipHash },
    );
    res.status(201).json({ battle, message: 'Vote locked in. Labels revealed.' });
  }),
);

api.post(
  '/battles/:id/predict',
  requireAuth,
  ah((req, res) => {
    const battle = castPrediction(Number(req.params.id), req.user.id, Number(req.body?.songId));
    res.json({ battle, message: 'Prediction saved. +25 points if you called it.' });
  }),
);

// Post-reveal result cards. The server refuses any battle that has not been revealed yet.
api.get(
  '/battles/:id/result-card',
  requireAuth,
  ah((req, res) => {
    finalizeExpiredBattles();
    const battleId = Number(req.params.id);
    const kind = String(req.query.kind || 'fan');
    if (kind !== 'fan' && kind !== 'creator') throw new HttpError(400, 'Card kind must be fan or creator.');
    const b = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as any;
    if (!b) throw new HttpError(404, 'Battle not found.');
    if (b.status !== 'finished') throw new HttpError(409, 'The result card is only available after the battle is revealed.');
    const songA = db.prepare('SELECT * FROM songs WHERE id = ?').get(b.song_a_id) as any;
    const songB = db.prepare('SELECT * FROM songs WHERE id = ?').get(b.song_b_id) as any;
    if (!songA || !songB) throw new HttpError(404, 'Songs not found.');
    const aVotes = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?').get(b.id, b.song_a_id) as any).c || 0;
    const bVotes = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?').get(b.id, b.song_b_id) as any).c || 0;
    const totalVotes = aVotes + bVotes;
    const revealed = totalVotes > 0 || b.winner_song_id || b.tie_break;
    if (!revealed) throw new HttpError(409, 'This battle has no revealed result.');
    const winnerSong = b.winner_song_id ? (b.winner_song_id === songA.id ? songA : songB) : null;
    const winnerArtist = winnerSong ? getUserById(winnerSong.creator_id) : null;
    const resultTitle = winnerSong ? winnerSong.title : 'Draw';
    const resultArtist = winnerSong ? winnerArtist?.name || 'Artist' : 'No winner';
    const resultLine = `${aVotes}–${bVotes}`;
    const mode = modeLabel(b.mode);
    const title = b.title || mode;

    if (kind === 'fan') {
      const vote = db.prepare('SELECT * FROM votes WHERE battle_id = ? AND user_id = ?').get(b.id, req.user.id) as any;
      const pred = db.prepare('SELECT * FROM predictions WHERE battle_id = ? AND user_id = ?').get(b.id, req.user.id) as any;
      if (!vote && !pred) throw new HttpError(409, 'Vote or call the winner to get a fan result card.');
      const user = getUserById(req.user.id) as any;
      const total = (db.prepare('SELECT COUNT(*) AS c FROM predictions WHERE user_id = ? AND correct IS NOT NULL').get(req.user.id) as any).c || 0;
      const correct = (db.prepare('SELECT COUNT(*) AS c FROM predictions WHERE user_id = ? AND correct = 1').get(req.user.id) as any).c || 0;
      const called = !!pred && pred.correct === 1;
      const mySong = vote?.song_id || pred?.song_id || null;
      const mySongRow = mySong === songA.id ? songA : mySong === songB.id ? songB : null;
      res.json({
        card: {
          kind: 'fan',
          battleId: b.id,
          title,
          modeLabel: mode,
          resultTitle,
          resultArtist,
          resultLine,
          called,
          callStreak: user?.call_streak || 0,
          callCorrect: correct,
          callTotal: total,
          callAccuracy: total > 0 ? Math.round((correct / total) * 100) : 0,
          mySongTitle: mySongRow?.title || null,
          theme: b.theme_title || null,
        },
        filename: `song-face-off-fan-result-${b.id}.png`,
      });
      return;
    }

    const isA = songA.creator_id === req.user.id;
    const isB = songB.creator_id === req.user.id;
    if (!isA && !isB) throw new HttpError(403, "Only this battle's artists can make a creator result card.");
    const mine = isA ? songA : songB;
    const winnerId = b.winner_song_id || null;
    const result = !winnerId ? (totalVotes > 0 || b.tie_break ? 'draw' : 'no_winner') : winnerId === mine.id ? 'won' : 'lost';
    const resultLabel = result === 'won' ? 'Won' : result === 'lost' ? 'Lost' : result === 'draw' ? 'Draw' : 'No winner';
    res.json({
      card: {
        kind: 'creator',
        battleId: b.id,
        title,
        modeLabel: mode,
        songTitle: mine.title,
        genre: mine.genre,
        creatorName: req.user.name,
        result,
        resultLabel,
        resultTitle,
        resultArtist,
        resultLine,
        theme: b.theme_title || null,
      },
      filename: `song-face-off-creator-result-${b.id}.png`,
    });
  }),
);

api.post(
  '/battles/:id/rematch',
  requireAuth,
  ah((req, res) => {
    const battle = requestRematch(Number(req.params.id), req.user.id);
    res.status(201).json({ battle, message: 'Rematch requested. Waiting for the winner to accept or decline.' });
  }),
);

api.post(
  '/battles/:id/play',
  ah((req, res) => {
    const battleId = Number(req.params.id);
    const songId = Number(req.body?.songId);
    incrementBattlePlay(battleId, songId);
    res.json({ ok: true });
  }),
);

// Free crowd reactions. They are stored apart from votes and never change the result.
api.post(
  '/battles/:id/reactions',
  requireAuth,
  ah((req, res) => {
    const reactions = setCrowdReaction(Number(req.params.id), req.user.id, req.body?.kind);
    res.json({
      reactions,
      message: reactions.mine
        ? 'Reaction added. It is not a vote and does not change the winner.'
        : 'Reaction removed.',
    });
  }),
);

// ---------------------------------------------------------------------------
// Creator profile (read-only foundation; Stage 2 expands it)
// ---------------------------------------------------------------------------
api.get(
  '/users/:id',
  ah((req, res) => {
    res.json({ profile: getCreatorProfile(Number(req.params.id), req.user?.id || null, req.user?.role === 'admin') });
  }),
);

// ---------------------------------------------------------------------------
// Chat (REST fallback plus initial history; live messages also flow over Socket.IO)
// ---------------------------------------------------------------------------
api.get(
  '/chat/:roomType/:roomId/messages',
  ah((req, res) => {
    const roomId = Number(req.params.roomId);
    const messages = listChatMessages(String(req.params.roomType), roomId, req.user?.id || null);
    res.json({ messages });
  }),
);

api.post(
  '/chat/:roomType/:roomId/messages',
  requireAuth,
  ah((req, res) => {
    const message = sendChatMessage({
      roomType: String(req.params.roomType),
      roomId: Number(req.params.roomId),
      userId: req.user.id,
      body: String(req.body?.body || ''),
    });
    res.status(201).json({ message });
  }),
);

api.delete(
  '/chat/messages/:id',
  requireRole('admin'),
  ah((req, res) => {
    res.json({ ok: true, message: deleteChatMessage(Number(req.params.id)) });
  }),
);

api.post(
  '/users/:id/block',
  requireAuth,
  ah((req, res) => {
    blockUser(req.user.id, Number(req.params.id));
    res.json({ ok: true });
  }),
);

api.post(
  '/users/:id/unblock',
  requireAuth,
  ah((req, res) => {
    unblockUser(req.user.id, Number(req.params.id));
    res.json({ ok: true });
  }),
);

// ---------------------------------------------------------------------------
// Stage 2: follower, notifications, challenges, leaderboards, genres, reports
// ---------------------------------------------------------------------------
api.post(
  '/users/:id/follow',
  requireAuth,
  ah((req, res) => {
    res.json(toggleFollow(req.user.id, Number(req.params.id)));
  }),
);

api.get(
  '/notifications',
  requireAuth,
  ah((req, res) => {
    res.json(listNotifications(req.user.id));
  }),
);

api.post(
  '/notifications/read-all',
  requireAuth,
  ah((req, res) => {
    const changed = markAllNotificationsRead(req.user.id);
    res.json({ changed, ...listNotifications(req.user.id) });
  }),
);

api.post(
  '/notifications/:id/read',
  requireAuth,
  ah((req, res) => {
    const ok = markNotificationRead(req.user.id, Number(req.params.id));
    if (!ok) throw new HttpError(404, 'Notification not found.');
    res.json({ ok: true, ...listNotifications(req.user.id) });
  }),
);

api.get(
  '/challenges',
  requireAuth,
  ah((req, res) => {
    res.json(listChallenges(req.user.id));
  }),
);

api.post(
  '/challenges',
  requireRole('creator', 'admin'),
  ah((req, res) => {
    res.status(201).json(createChallenge(req.user.id, req.body));
  }),
);

api.post(
  '/challenges/:id/respond',
  requireAuth,
  ah(async (req, res) => {
    await payRoute(req, res, {
      input: { ...(req.body || {}), challengeId: Number(req.params.id) },
      replayPurpose: 'battle_entry_challenge',
      status: 200,
      run: (body) => {
        const result = respondToChallenge(Number(req.params.id), req.user.id, String(body?.action || ''), body?.cardNumber);
        return { ...result, message: result.message || (result.battle ? 'Battle is live.' : 'Request declined.') };
      },
    });
  }),
);

api.get(
  '/leaderboards',
  ah((req, res) => {
    res.json(
      getLeaderboards({
        genre: req.query.genre ? String(req.query.genre) : null,
        category: req.query.category ? String(req.query.category) : null,
        limit: req.query.limit ? Number(req.query.limit) : 10,
      }),
    );
  }),
);

api.get(
  '/genres',
  ah((_req, res) => {
    res.json(getGenresOverview());
  }),
);

api.get(
  '/genres/:slug',
  ah((req, res) => {
    res.json(getGenrePage(String(req.params.slug)));
  }),
);

api.post(
  '/reports',
  requireAuth,
  ah((req, res) => {
    res.status(201).json(createReport(req.user.id, req.body));
  }),
);

api.get(
  '/admin/queue',
  requireRole('admin'),
  ah((req, res) => {
    res.json(getAdminQueue(String(req.query.status || 'open'), Number(req.query.limit || 100)));
  }),
);

api.post(
  '/admin/reports/:id/resolve',
  requireRole('admin'),
  ah((req, res) => {
    res.json(resolveReport(Number(req.params.id), req.user.id, req.body));
  }),
);

// Admin management: update an account display name and handle, and optionally remove
// unpaid Pro and Artist Store plans. Paid Stripe subscriptions must be cancelled in Stripe first.
api.patch(
  '/admin/users/:id/identity',
  requireRole('admin'),
  ah((req, res) => {
    const id = Number(req.params.id);
    const user = getUserById(id);
    if (!user) throw new HttpError(404, 'User not found.');
    const name = String(req.body?.name ?? user.name).trim();
    const handle = String(req.body?.handle ?? user.handle)
      .trim()
      .toLowerCase()
      .replace(/^@/, '');
    if (name.length < 2 || name.length > 40) throw new HttpError(400, 'Name must be 2 to 40 characters.');
    if (!/^[a-z0-9_]{3,20}$/.test(handle)) throw new HttpError(400, 'Handle must be 3 to 20 letters, numbers, or underscores.');
    const taken = db.prepare('SELECT id FROM users WHERE handle = ? AND id != ?').get(handle, id) as any;
    if (taken) throw new HttpError(409, 'That handle is taken. Try another.');
    let plansRemoved = false;
    if (req.body?.removePlans === true) {
      const paid = db
        .prepare(
          "SELECT stripe_sub_pro, stripe_sub_store FROM users WHERE id = ? AND (COALESCE(stripe_sub_pro, '') != '' OR COALESCE(stripe_sub_store, '') != '')",
        )
        .get(id) as any;
      if (paid) {
        throw new HttpError(409, 'This account has a paid Stripe subscription. Cancel it in Stripe before removing plans.');
      }
      db.prepare(
        "UPDATE users SET plan = 'free', plan_renews_at = NULL, store_until = NULL, stripe_sub_pro = NULL, stripe_sub_store = NULL WHERE id = ?",
      ).run(id);
      plansRemoved = true;
    }
    db.prepare('UPDATE users SET name = ?, handle = ? WHERE id = ?').run(name, handle, id);
    res.json({ user: safeUser(getUserById(id), true), plansRemoved, message: 'Account updated.' });
  }),
);

// ---------------------------------------------------------------------------
// Stage 3: money, tournaments, featured slots, Creator Pro, tips, wallet, admin money queue
// ---------------------------------------------------------------------------
api.get(
  '/tournaments',
  ah((req, res) => {
    res.json({ ...listTournaments(req.user?.id || null), paymentMode: paymentsMode() });
  }),
);

api.get(
  '/tournaments/:id',
  ah((req, res) => {
    res.json({ ...getTournamentDetail(Number(req.params.id), req.user?.id || null), paymentMode: paymentsMode() });
  }),
);

api.post(
  '/tournaments/:id/enter',
  requireAuth,
  ah(async (req, res) => {
    await payRoute(req, res, {
      input: { ...(req.body || {}), tournamentId: Number(req.params.id) },
      returnTo: `/tournaments/${Number(req.params.id)}`,
      run: (body) => enterTournament(req.user.id, Number(body?.tournamentId), body),
    });
  }),
);

api.get(
  '/wallet',
  requireAuth,
  ah((req, res) => {
    res.json({ ...getWallet(req.user.id), paymentMode: paymentsMode() });
  }),
);

api.post(
  '/wallet/payouts',
  requireAuth,
  ah((req, res) => {
    res.status(201).json({ ...requestPayout(req.user.id, req.body), paymentMode: paymentsMode() });
  }),
);

api.post(
  '/wallet/payouts/:id/dispute',
  requireAuth,
  ah((req, res) => {
    res.json(disputePayout(req.user.id, Number(req.params.id), req.body));
  }),
);

api.post(
  '/wallet/payments/:id/refund',
  requireAuth,
  ah((req, res) => {
    res.status(201).json(requestRefund(req.user.id, Number(req.params.id), req.body));
  }),
);

api.get(
  '/featured/packages',
  ah((_req, res) => {
    res.json({ packages: featuredPackages(), paymentMode: paymentsMode() });
  }),
);

api.post(
  '/featured/bookings',
  requireAuth,
  ah(async (req, res) => {
    await payRoute(req, res, { run: (body) => bookFeaturedSlot(req.user.id, body), returnTo: '/wallet' });
  }),
);

api.post(
  '/pro/checkout',
  requireAuth,
  ah(async (req, res) => {
    await payRoute(req, res, { run: (body) => subscribeCreatorPro(req.user.id, body), returnTo: '/pro' });
  }),
);

api.get(
  '/creator/analytics',
  requireAuth,
  ah((req, res) => {
    res.json(getCreatorAnalytics(req.user.id));
  }),
);

api.post(
  '/battles/:id/tips',
  requireAuth,
  ah(async (req, res) => {
    await payRoute(req, res, {
      input: { ...(req.body || {}), battleId: Number(req.params.id) },
      run: (body) => sendTip(req.user.id, Number(req.params.id), body),
      returnTo: `/battle/${Number(req.params.id)}`,
    });
  }),
);

api.get(
  '/admin/money',
  requireRole('admin'),
  ah((_req, res) => {
    res.json(getAdminMoneyQueue());
  }),
);

api.post(
  '/admin/money/payouts/:id/resolve',
  requireRole('admin'),
  ah((req, res) => {
    res.json(resolvePayout(req.user.id, Number(req.params.id), req.body));
  }),
);

api.post(
  '/admin/money/refunds/:id/resolve',
  requireRole('admin'),
  ah(async (req, res) => {
    res.json(await resolveRefund(req.user.id, Number(req.params.id), req.body));
  }),
);

api.post(
  '/admin/money/payments/:id/resolve',
  requireRole('admin'),
  ah((req, res) => {
    res.json(resolveFailedPayment(req.user.id, Number(req.params.id), req.body));
  }),
);

api.post(
  '/admin/tournaments',
  requireRole('admin'),
  ah((req, res) => {
    res.status(201).json(createTournamentByAdmin(req.user.id, req.body));
  }),
);

api.patch(
  '/admin/tournaments/:id',
  requireRole('admin'),
  ah((req, res) => {
    res.json(updateTournamentByAdmin(req.user.id, Number(req.params.id), req.body));
  }),
);

// ---------------------------------------------------------------------------
// Stage 3 fixes: test prices, share links, Artist Store, promotion
// ---------------------------------------------------------------------------
// Public Copyright page details. The owner fills these in from Admin.
api.get('/copyright', ah((_req, res) => {
  const agent = getCopyrightAgent();
  res.json({
    agent: { name: agent.name, address: agent.address, phone: agent.phone, email: agent.email },
    configured: agent.configured,
  });
}));

api.get(
  '/admin/site-settings/copyright',
  requireRole('admin'),
  ah((_req, res) => {
    res.json({ agent: getCopyrightAgent() });
  }),
);

api.post(
  '/admin/site-settings/copyright',
  requireRole('admin'),
  ah((req, res) => {
    res.json(setCopyrightAgent(req.body || {}));
  }),
);

api.get('/pricing', ah((req, res) => {
  res.json({
    battleEntryCents: PRICING.battleEntryCents,
    freeBattles: PRICING.freeBattles,
    hasFreeBattle: req.user ? hasFreeFirstBattle(req.user.id) : false,
    creatorProCents: PRICING.creatorProCents,
    artistStoreCents: PRICING.artistStoreCents,
    roomFeeCents: PRICING.whiteLabel.cents,
    roomFeeDays: PRICING.whiteLabel.days,
    processorFeePct: PRICING.processorFeePct,
    processorFeeFixedCents: PRICING.processorFeeFixedCents,
    storeSongMinCents: PRICING.store.songMinCents,
    storeSongMaxCents: PRICING.store.songMaxCents,
    paymentMode: paymentsMode(),
    stripeEnabled: stripeConfigured(),
    note: 'Joining to chat and vote is free. Each new creator gets one free first battle.',
  });
}));

api.post(
  '/share-links',
  ah((req, res) => {
    const link = createShareLink(req.body);
    let base = `${req.protocol}://${req.get('host')}`;
    // Behind a public preview proxy, use the public site origin so copied links work on phones.
    for (const candidate of [req.body?.origin, req.get('origin')]) {
      try {
        const parsed = new URL(String(candidate || ''));
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          base = parsed.origin;
          break;
        }
      } catch {
        // Ignore an invalid origin and keep the fallback host.
      }
    }
    res.status(201).json({
      ...link,
      url: `${base}/r/${link.code}`,
      message: 'Share link ready. Shares and clicks are tracked in creator analytics.',
    });
  }),
);

api.get('/promotions/featured', ah((_req, res) => {
  res.json({ songs: getPromotedSongs(), packages: featuredPackages(), paymentMode: paymentsMode() });
}));

api.post(
  '/promotions',
  requireAuth,
  ah(async (req, res) => {
    await payRoute(req, res, { run: (body) => promoteTarget(req.user.id, body), returnTo: '/wallet' });
  }),
);

api.get(
  '/store',
  requireAuth,
  ah((req, res) => {
    res.json({ ...getStoreData(req.user.id), paymentMode: paymentsMode() });
  }),
);

api.post(
  '/store/subscribe',
  requireAuth,
  ah(async (req, res) => {
    await payRoute(req, res, { run: (body) => subscribeArtistStore(req.user.id, body), returnTo: '/me' });
  }),
);

api.post(
  '/store/songs/:id/listing',
  requireAuth,
  ah((req, res) => {
    res.json({ ...setStoreListing(req.user.id, Number(req.params.id), req.body), paymentMode: paymentsMode() });
  }),
);

api.post(
  '/store/songs/:id/buy',
  requireAuth,
  ah(async (req, res) => {
    const id = Number(req.params.id);
    await payRoute(req, res, {
      input: { ...(req.body || {}), songId: id },
      run: (body) => buyStoreSong(req.user.id, id, body),
      returnTo: `/song/${id}`,
    });
  }),
);

api.post(
  '/store/payouts/setup',
  requireAuth,
  ah((req, res) => {
    res.status(201).json(startStorePayoutSetup(req.user.id));
  }),
);

api.get(
  '/store/payouts/setup/:session',
  requireAuth,
  ah((req, res) => {
    res.json(getStorePayoutSession(req.user.id, String(req.params.session || '')));
  }),
);

api.post(
  '/store/payouts/complete',
  requireAuth,
  ah((req, res) => {
    res.json(completeStorePayoutSetup(req.user.id, req.body));
  }),
);

// ---------------------------------------------------------------------------
// Stage 4: Fan Pass, sponsor slots, white-label battle rooms, admin approvals
// ---------------------------------------------------------------------------
const uploadLogo = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 2, fields: 24 },
  fileFilter: (_req, file, cb) => {
    try {
      if (file.fieldname === 'logo' || file.fieldname === 'banner') assertCoverFile(file);
      else return cb(new HttpError(400, 'Unexpected file field.'));
      cb(null, true);
    } catch (err) {
      cb(err as Error);
    }
  },
}).fields([
  { name: 'logo', maxCount: 1 },
  { name: 'banner', maxCount: 1 },
]);

function storeLogo(req: AuthedRequest, prefix: string, field = 'logo'): { url: string } | null {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  const file = files?.[field]?.[0];
  if (!file) return null;
  const ext = assertCoverFile(file);
  const stored = storeCover(file.buffer, ext, `${prefix}-${req.user.id}-${Date.now()}`);
  return { url: stored.url };
}

// Fan Pass
api.get(
  '/fan-pass',
  ah((req, res) => {
    res.json(getFanPassData(req.user?.id || null));
  }),
);

api.post(
  '/fan-pass/subscribe',
  requireAuth,
  ah(async (req, res) => {
    await payRoute(req, res, { run: (body) => subscribeFanPass(req.user.id, body), returnTo: '/fan-pass' });
  }),
);

// Sponsor slots
api.get('/sponsors/packages', (_req, res) => {
  res.json({ packages: sponsorPackages(), paymentMode: paymentsMode() });
});

api.get('/sponsors/active', (_req, res) => {
  res.json(getActiveSponsors());
});

// No-account sponsor inquiry. It goes to the admin queue. No money and no account here.
api.post(
  '/sponsors/inquiries',
  ah((req, res) => {
    res.status(201).json(createSponsorInquiry(req.body));
  }),
);

api.get(
  '/sponsors/mine',
  requireAuth,
  ah((req, res) => {
    res.json(getMySponsors(req.user.id));
  }),
);

api.post(
  '/sponsors/bookings',
  requireAuth,
  uploadLogo,
  ah(async (req, res) => {
    const logo = storeLogo(req, 'sponsor');
    const banner = storeLogo(req, 'sponsor-banner', 'banner');
    await payRoute(req, res, {
      run: (body) => bookSponsor(req.user.id, body, logo, banner),
      extra: { logo, banner },
      returnTo: '/sponsors',
    });
  }),
);

api.post(
  '/sponsors/:id/view',
  ah((req, res) => {
    res.json(trackSponsorView(Number(req.params.id)));
  }),
);

api.get(
  '/sponsors/:id/analytics',
  requireAuth,
  ah((req, res) => {
    res.json(getSponsorAnalytics(Number(req.params.id), req.user.id));
  }),
);

// White-label battle rooms
api.get(
  '/rooms',
  ah((req, res) => {
    res.json(listRooms(req.user?.id || null));
  }),
);

api.get(
  '/rooms/mine',
  requireAuth,
  ah((req, res) => {
    res.json(getMyRooms(req.user.id));
  }),
);

api.post(
  '/rooms',
  requireAuth,
  uploadLogo,
  ah(async (req, res) => {
    const logo = storeLogo(req, 'room');
    await payRoute(req, res, {
      run: (body) => createRoom(req.user.id, body, logo),
      extra: { logo },
      returnTo: '/rooms',
    });
  }),
);

api.post(
  '/rooms/:slug/entries',
  requireAuth,
  ah(async (req, res) => {
    const slug = String(req.params.slug);
    await payRoute(req, res, {
      input: { ...(req.body || {}), slug },
      run: (body) => enterRoom(req.user.id, slug, body),
      returnTo: `/rooms/${encodeURIComponent(slug)}`,
    });
  }),
);

api.post(
  '/rooms/:slug/entries/:entryId/remove',
  requireAuth,
  ah((req, res) => {
    res.json(removeRoomEntry(req.user.id, String(req.params.slug), Number(req.params.entryId)));
  }),
);

api.post(
  '/rooms/:slug/start',
  requireAuth,
  ah((req, res) => {
    res.json(startRoomNight(req.user.id, String(req.params.slug)));
  }),
);

api.post(
  '/rooms/:slug/view',
  ah((req, res) => {
    res.json(trackRoomView(String(req.params.slug)));
  }),
);

api.get(
  '/rooms/:slug/analytics',
  requireAuth,
  ah((req, res) => {
    res.json(getRoomAnalytics(String(req.params.slug), req.user.id));
  }),
);

api.get(
  '/rooms/:slug',
  ah((req, res) => {
    res.json(getRoomDetail(String(req.params.slug), req.user?.id || null));
  }),
);

// Admin Stage 4 approvals and Finals Night
api.get(
  '/admin/stage4',
  requireRole('admin'),
  ah((_req, res) => {
    res.json(getAdminStage4Queue());
  }),
);

api.post(
  '/admin/sponsors/:id/review',
  requireRole('admin'),
  ah((req, res) => {
    res.json(reviewSponsor(req.user.id, Number(req.params.id), req.body));
  }),
);

api.post(
  '/admin/sponsor-inquiries/:id',
  requireRole('admin'),
  ah((req, res) => {
    res.json(reviewSponsorInquiry(req.user.id, Number(req.params.id), req.body));
  }),
);

api.post(
  '/admin/rooms/:id/review',
  requireRole('admin'),
  ah((req, res) => {
    res.json(reviewRoom(req.user.id, Number(req.params.id), req.body));
  }),
);

api.post(
  '/admin/finals',
  requireRole('admin'),
  ah((req, res) => {
    res.status(201).json(createFinalsByAdmin(req.user.id, req.body));
  }),
);

// Stage 5: Share & Return — Tonight calendar, phone notices, e-mail digests
// ---------------------------------------------------------------------------
api.get('/calendar/tonight', ah((_req, res) => {
  res.json(getTonightCalendar());
}));

// Weekly themes: one theme per week, set by the admin and shown on Home and Tonight.
api.get(
  '/themes/current',
  ah((_req, res) => {
    res.json({ theme: getCurrentTheme() });
  }),
);

api.get(
  '/admin/themes',
  requireRole('admin'),
  ah((_req, res) => {
    res.json({ current: getCurrentTheme(), themes: listWeeklyThemes(12) });
  }),
);

api.post(
  '/admin/themes',
  requireRole('admin'),
  ah((req, res) => {
    res.json(setWeeklyTheme(req.body, req.user.id));
  }),
);

// Admin account deletion tool: look up by handle, then delete with handle confirmation.
api.get(
  '/admin/users/lookup',
  requireRole('admin'),
  ah((req, res) => {
    res.json(lookupAccountForDelete(req.query.handle));
  }),
);

api.delete(
  '/admin/users/:id',
  requireRole('admin'),
  ah((req, res) => {
    res.json(deleteAccountByAdmin(req.user.id, Number(req.params.id), req.body?.confirmHandle));
  }),
);

api.get(
  '/notices/status',
  requireAuth,
  ah((req, res) => {
    res.json(getNoticeStatus(req.user.id));
  }),
);

api.post(
  '/notices/prefs',
  requireAuth,
  ah((req, res) => {
    res.json(setNoticePrefs(req.user.id, req.body));
  }),
);

api.post(
  '/notices/alerts',
  requireAuth,
  ah((req, res) => {
    res.json(setBattleAlertPrefs(req.user.id, req.body));
  }),
);

api.post(
  '/notices/push/subscribe',
  requireAuth,
  ah((req, res) => {
    res.status(201).json(subscribeThisDevice(req.user.id, req.body?.subscription ?? req.body, String(req.get('user-agent') || '')));
  }),
);

api.post(
  '/notices/push/unsubscribe',
  requireAuth,
  ah((req, res) => {
    res.json(unsubscribeThisDevice(req.user.id, req.body?.endpoint));
  }),
);

api.post(
  '/notices/test',
  requireAuth,
  ah(async (req, res) => {
    res.json(await sendTestNotice(req.user.id));
  }),
);

api.get(
  '/admin/email-outbox',
  requireRole('admin'),
  ah((_req, res) => {
    res.json({ items: listEmailOutbox(50), emailConfigured: !!process.env.RESEND_API_KEY });
  }),
);

api.post(
  '/admin/email-outbox/test',
  requireRole('admin'),
  ah((req, res) => {
    const id = queueAdminTestEmail(req.user, typeof req.body?.to === 'string' ? req.body.to : undefined);
    res.json({ ok: true, id, message: 'Test e-mail queued. Check the row in the outbox.' });
  }),
);

// Stripe Customer Portal: manage or cancel Fan Pass, Creator Pro, and Artist Store subscriptions.
api.post(
  '/stripe/portal',
  requireAuth,
  ah(async (req, res) => {
    res.json(await createPortalSession(req.user.id, req.body?.returnTo));
  }),
);

// Success page confirm: applies a paid Checkout session even if the webhook is slow.
api.post(
  '/stripe/confirm',
  requireAuth,
  ah(async (req, res) => {
    res.json(await confirmCheckoutSession(req.user.id, String(req.body?.sessionId || '')));
  }),
);

// ---------------------------------------------------------------------------
// Home intro poster: the owner can upload a new opening picture from Admin.
// The file sits on the data disk, so it stays after a deploy.
// ---------------------------------------------------------------------------
const POSTER_DIR = path.join(DATA_DIR, 'brand');
const POSTER_EXTS: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const uploadIntroPoster = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
}).single('poster');

function findIntroPoster(): { file: string; type: string } | null {
  // 1. A picture uploaded by the owner on the Admin page.
  for (const [ext, type] of Object.entries(POSTER_EXTS)) {
    const p = path.join(POSTER_DIR, `intro-poster${ext}`);
    if (fs.existsSync(p)) return { file: p, type };
  }
  // 2. The built-in poster, so the first Home visit never gets a 404.
  const builtIn = path.join(ROOT, 'src', 'assets', 'intro-poster.jpg');
  if (fs.existsSync(builtIn)) return { file: builtIn, type: 'image/jpeg' };
  const assetsDir = path.join(ROOT, 'dist', 'assets');
  if (fs.existsSync(assetsDir)) {
    const hit = fs.readdirSync(assetsDir).find((name) => /^intro-poster-.*\.(jpg|jpeg|png|webp)$/i.test(name));
    if (hit) {
      const ext = path.extname(hit).toLowerCase();
      return { file: path.join(assetsDir, hit), type: POSTER_EXTS[ext] || 'image/jpeg' };
    }
  }
  return null;
}

api.get('/intro-poster', (_req, res) => {
  const poster = findIntroPoster();
  if (!poster) {
    res.status(404).json({ error: 'No intro poster found.' });
    return;
  }
  // Cache safely: browsers may keep the file, but must revalidate when the poster changes.
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  res.setHeader('Content-Type', poster.type);
  res.sendFile(poster.file);
});

api.post(
  '/admin/intro-poster',
  requireRole('admin'),
  uploadIntroPoster,
  ah((req, res) => {
    const file = req.file;
    if (!file) throw new HttpError(400, 'Choose a picture first.');
    const ext = path.extname(file.originalname || '').toLowerCase();
    const type = POSTER_EXTS[ext];
    if (!type || (file.mimetype && file.mimetype !== 'application/octet-stream' && file.mimetype !== type)) {
      throw new HttpError(400, 'Use a JPG, PNG, or WebP picture.');
    }
    const head = file.buffer.subarray(0, 12);
    const jpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    const png = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    const webp = head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP';
    if (!jpeg && !png && !webp) throw new HttpError(400, 'That file is not a picture.');
    fs.mkdirSync(POSTER_DIR, { recursive: true });
    for (const old of Object.keys(POSTER_EXTS)) {
      const p = path.join(POSTER_DIR, `intro-poster${old}`);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
    fs.writeFileSync(path.join(POSTER_DIR, `intro-poster${ext}`), file.buffer);
    res.status(201).json({ ok: true, url: '/api/intro-poster' });
  }),
);

// ---------------------------------------------------------------------------
// Daily database backup to a private GitHub repo (off the server).
// ---------------------------------------------------------------------------
api.get(
  '/admin/backup',
  requireRole('admin'),
  ah(async (_req, res) => {
    let backups: any[] = [];
    let uploadBackups: any[] = [];
    let error = '';
    if (backupConfigured()) {
      try {
        backups = await listBackups();
      } catch (err: any) {
        error = String(err?.message || 'Could not list backups.').slice(0, 200);
      }
      try {
        uploadBackups = await listUploadBackups();
      } catch (err: any) {
        error = error || String(err?.message || 'Could not list upload backups.').slice(0, 200);
      }
    }
    res.json({ configured: backupConfigured(), repo: backupRepo(), keepDays: 14, backups, uploadBackups, error });
  }),
);

api.post(
  '/admin/backup/run',
  requireRole('admin'),
  ah(async (_req, res) => {
    const result = await runFullBackup('manual');
    if (!result.ok) throw new HttpError(503, result.message);
    res.json(result);
  }),
);

api.get('/health', (_req, res) => {
  res.json({
    ok: true,
    time: nowIso(),
    demoLogin: DEMO_LOGIN,
    paymentMode: paymentsMode(),
    stripeMode: stripeConfigured() ? (paymentsMode() === 'live' ? 'stripe-live' : 'stripe-test') : LIVE_SITE ? 'disabled' : 'local-test',
    // Age of the last stage clock run. A monitor can alert if this keeps growing.
    clockAgeSeconds: stageTickAgeSeconds(),
  });
});
