import crypto from 'node:crypto';
import { IS_PROD } from './config.ts';
import { db, nowIso, addHoursIso } from './db.ts';
import { HttpError } from './errors.ts';
import { sendVerificationEmail } from './stage5.ts';

// New accounts must verify their e-mail before voting in production, and whenever
// an e-mail sender key is configured. Local runs without e-mail verify at sign-up.
export function emailVerificationRequired(): boolean {
  return IS_PROD || !!process.env.RESEND_API_KEY;
}

const TOKEN_HOURS = 24;
const RESEND_COOLDOWN_MS = 60_000;
const lastSentAt = new Map<number, number>();

export async function issueEmailVerification(userId: number, opts: { force?: boolean } = {}): Promise<{ sent: boolean; retryAfterSec?: number }> {
  const user = db.prepare('SELECT id, email, name, email_verified_at FROM users WHERE id = ?').get(userId) as any;
  if (!user?.email) return { sent: false };
  if (user.email_verified_at) return { sent: true };
  const now = Date.now();
  const last = lastSentAt.get(userId);
  if (!opts.force && last && now - last < RESEND_COOLDOWN_MS) {
    return { sent: false, retryAfterSec: Math.max(1, Math.ceil((RESEND_COOLDOWN_MS - (now - last)) / 1000)) };
  }
  lastSentAt.set(userId, now);
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  db.prepare('DELETE FROM email_verification_tokens WHERE user_id = ?').run(userId);
  db.prepare('INSERT INTO email_verification_tokens (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    userId,
    tokenHash,
    addHoursIso(TOKEN_HOURS),
    nowIso(),
  );
  const sent = await sendVerificationEmail(user, token);
  if (!sent) lastSentAt.delete(userId);
  return { sent };
}

export function verifyEmailToken(token: string): number {
  const clean = String(token || '').trim();
  if (!/^[a-f0-9]{64}$/.test(clean)) throw new HttpError(400, 'This verification link is not valid.');
  const tokenHash = crypto.createHash('sha256').update(clean).digest('hex');
  const row = db.prepare('SELECT * FROM email_verification_tokens WHERE token_hash = ? ORDER BY id DESC LIMIT 1').get(tokenHash) as any;
  if (!row) throw new HttpError(400, 'This verification link is not valid or was already used.');
  if (row.expires_at < nowIso()) {
    db.prepare('DELETE FROM email_verification_tokens WHERE id = ?').run(row.id);
    throw new HttpError(400, 'This verification link has ended. Ask for a new email.');
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id) as any;
  if (!user) throw new HttpError(400, 'This verification link is not valid.');
  const now = nowIso();
  const tx = db.transaction(() => {
    db.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').run(now, user.id);
    db.prepare('DELETE FROM email_verification_tokens WHERE user_id = ?').run(user.id);
  });
  tx();
  return Number(user.id);
}
