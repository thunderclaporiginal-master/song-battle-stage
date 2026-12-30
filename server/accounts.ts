import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db, nowIso } from './db.ts';
import { HttpError } from './errors.ts';
import { isFanPass, isPro, isStoreActive } from './engine.ts';

// Admin "Delete account" tool.
// Deleting removes the account's personal data, keeps votes, results and money records
// (refunds and payouts are untouched), and writes an admin_actions log row.

function tableExists(name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
}

function fmtMoney(cents: number): string {
  return `$${(Math.max(0, cents) / 100).toFixed(2)}`;
}

// Handles are matched without @, without any spaces or zero-width characters, and without case.
function normalizeHandle(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\s\u00a0\u200b-\u200d\ufeff]+/g, '')
    .replace(/^@+/, '')
    .toLowerCase();
}

export function lookupAccountForDelete(rawHandle: unknown): any {
  const handle = normalizeHandle(rawHandle);
  if (!handle) throw new HttpError(400, 'Enter the account handle.');
  const user = db.prepare('SELECT * FROM users WHERE lower(handle) = ?').get(handle) as any;
  if (!user) throw new HttpError(404, `No account has the handle @${handle}.`);
  const balance = user.wallet_cents || 0;
  const pendingPayouts = (
    db.prepare("SELECT COUNT(*) AS c FROM payouts WHERE user_id = ? AND status IN ('requested', 'disputed', 'processing')").get(user.id) as any
  ).c;
  return {
    account: {
      id: user.id,
      name: user.name,
      handle: user.handle,
      role: user.role,
      email: user.email,
      createdAt: user.created_at,
      deactivated: String(user.email || '').endsWith('@deleted.invalid'),
      walletCents: balance,
      pendingPayouts,
      subscription: isPro(user) || isStoreActive(user) || isFanPass(user) || !!(user.stripe_sub_pro || user.stripe_sub_store || user.stripe_sub_fan),
    },
    confirmHint: `Type @${user.handle} to confirm.`,
  };
}

export function deleteAccountByAdmin(adminId: number, targetId: number, confirmHandle: unknown): any {
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as any;
  if (!target) throw new HttpError(404, 'Account not found.');

  const typed = normalizeHandle(confirmHandle);
  if (!typed) throw new HttpError(400, `Type @${target.handle} to confirm this deletion.`);
  if (typed !== String(target.handle).toLowerCase()) {
    throw new HttpError(400, `The handle does not match. Type @${target.handle} exactly to confirm.`);
  }

  // Refuse rules. Show the exact reason to the admin.
  if (target.role === 'admin') {
    throw new HttpError(409, 'This is an admin account. Admin accounts cannot be deleted.');
  }
  const balance = target.wallet_cents || 0;
  if (balance > 0) {
    throw new HttpError(409, `This account still has a wallet balance of ${fmtMoney(balance)}. Resolve the balance first.`);
  }
  const pendingPayout = db
    .prepare("SELECT id, status, amount_cents FROM payouts WHERE user_id = ? AND status IN ('requested', 'disputed', 'processing') ORDER BY id DESC LIMIT 1")
    .get(target.id) as any;
  if (pendingPayout) {
    throw new HttpError(
      409,
      `This account has a pending payout (#${pendingPayout.id}, ${fmtMoney(pendingPayout.amount_cents)}, ${pendingPayout.status}). Resolve it first.`,
    );
  }
  if (isPro(target) || isStoreActive(target) || isFanPass(target) || target.stripe_sub_pro || target.stripe_sub_store || target.stripe_sub_fan) {
    throw new HttpError(409, 'This account has an active subscription (Creator Pro, Fan Pass or Artist Store). Cancel or end it first.');
  }
  const liveBattle = db
    .prepare(
      `SELECT b.id FROM battles b JOIN songs s ON s.id IN (b.song_a_id, b.song_b_id)
       WHERE b.status = 'live' AND s.creator_id = ? LIMIT 1`,
    )
    .get(target.id) as any;
  if (liveBattle) {
    throw new HttpError(409, `This account has an open battle (#${liveBattle.id}). Wait for the battle to end first.`);
  }
  const waitingSong = db.prepare("SELECT song_id FROM queue WHERE user_id = ? AND status = 'waiting' LIMIT 1").get(target.id) as any;
  if (waitingSong) {
    throw new HttpError(409, 'This account has a song waiting in the battle queue. Remove it first.');
  }
  const pendingChallenge = db
    .prepare("SELECT id FROM challenges WHERE status = 'pending' AND (challenger_id = ? OR challenged_id = ?) LIMIT 1")
    .get(target.id, target.id) as any;
  if (pendingChallenge) {
    throw new HttpError(409, 'This account has an open battle challenge. Resolve it first.');
  }
  const openTournament = db
    .prepare(
      `SELECT t.id, t.name FROM tournament_entries te JOIN tournaments t ON t.id = te.tournament_id
       WHERE te.user_id = ? AND t.status IN ('upcoming', 'live') LIMIT 1`,
    )
    .get(target.id) as any;
  if (openTournament) {
    throw new HttpError(409, `This account has an open tournament entry in "${openTournament.name}". Wait for the tournament to end first.`);
  }
  const openRoom = db
    .prepare(
      `SELECT re.id, r.name FROM room_entries re JOIN rooms r ON r.id = re.room_id
       WHERE re.user_id = ? AND (re.status IN ('waiting', 'in_night')) LIMIT 1`,
    )
    .get(target.id) as any;
  if (openRoom) {
    throw new HttpError(409, `This account has an open room entry in "${openRoom.name}". Remove it first.`);
  }

  const now = nowIso();
  const oldHandle = target.handle;
  const oldName = target.name;
  const email = `deleted-${target.id}-${crypto.randomBytes(4).toString('hex')}@deleted.invalid`;
  const handle = `deleted_${target.id}`;
  const randomHash = bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10);

  const tx = db.transaction(() => {
    // Remove personal and contact data.
    for (const table of ['messages', 'notifications', 'user_badges', 'push_subscriptions', 'email_outbox', 'login_codes', 'password_resets', 'moderation_strikes', 'email_verification_tokens', 'verification_tokens', 'email_verifications']) {
      if (tableExists(table)) db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(target.id);
    }
    db.prepare('DELETE FROM follows WHERE follower_id = ? OR creator_id = ?').run(target.id, target.id);
    db.prepare('DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?').run(target.id, target.id);
    db.prepare('DELETE FROM queue WHERE user_id = ?').run(target.id);
    db.prepare('DELETE FROM room_entries WHERE user_id = ?').run(target.id);
    db.prepare('DELETE FROM challenges WHERE challenger_id = ? OR challenged_id = ?').run(target.id, target.id);
    if (tableExists('analytics_events')) db.prepare('DELETE FROM analytics_events WHERE user_id = ?').run(target.id);

    // Soft-delete the account's songs so live listings and profiles no longer show them.
    db.prepare(
      "UPDATE songs SET status = 'deleted', store_active = 0, is_promoted = 0, prime_time = 0, flag_reason = NULL WHERE creator_id = ? AND status != 'deleted'",
    ).run(target.id);
    // Close any room this account owns that has nothing live in it.
    db.prepare(
      "UPDATE rooms SET status = 'cancelled', name = ?, tagline = '', description = '', logo_text = '' WHERE owner_id = ? AND status NOT IN ('cancelled', 'rejected')",
    ).run(`Deleted room #${target.id}`, target.id);

    // Anonymize the user row. Financial and vote/result rows stay untouched.
    db.prepare(
      `UPDATE users SET
        name = 'Deleted account', handle = ?, email = ?, password_hash = ?,
        role = 'fan', bio = '', tagline = '', accent_color = '#f5b942', avatar_url = '',
        birthdate = NULL, email_verified_at = NULL, last_ip_hash = NULL, last_active_at = NULL,
        plan = 'free', plan_renews_at = NULL, store_until = NULL, fan_pass_until = NULL,
        stripe_customer_id = NULL, stripe_sub_pro = NULL, stripe_sub_store = NULL, stripe_sub_fan = NULL,
        notify_push = 0, notify_email = 0, alert_creator_start = 0, alert_creator_end = 0,
        alert_follow_live = 0, alert_daily_live = 0,
        points = 0, voter_points = 0, best_ear_points = 0, best_ear_correct = 0, best_ear_total = 0,
        vote_streak = 0, vote_streak_best = 0, last_vote_day = NULL, streak_saved_for = NULL, streak_save_week = NULL,
        call_streak = 0, call_streak_best = 0, belt_until = NULL,
        wallet_cents = 0, total_earnings_cents = 0, payouts_enabled = 0,
        processor_account_id = NULL, payouts_setup_at = NULL,
        mute_until = NULL, suspended = 1, suspended_reason = 'Account deleted by admin.'
       WHERE id = ?`,
    ).run(handle, email, randomHash, target.id);

    db.prepare(
      'INSERT INTO admin_actions (admin_id, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(adminId, 'delete_account', 'user', target.id, `Deleted account @${oldHandle} (${oldName}) and removed personal data.`, now);
  });
  tx();

  return {
    ok: true,
    deleted: { id: target.id, handle: oldHandle },
    message: `Account @${oldHandle} was deleted. Personal data was removed and the action was logged. Refunds and payouts were not touched.`,
  };
}
