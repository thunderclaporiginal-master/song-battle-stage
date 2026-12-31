import { APP_URL } from './config.ts';
import { db, nowIso } from './db.ts';
import { HttpError } from './errors.ts';
import { notify } from './engine.ts';
import { awardWeeklyBestEar } from './rewards.ts';
import { getCurrentTheme } from './themes.ts';
import { isCentralQuietHours } from './time.ts';
import { setNoticeDeliverHook } from './noticebus.ts';
import { countPushDevices, removePushSubscription, savePushSubscription, sendPushToUser, vapidKeys } from './push.ts';

// Stage 5: Share & Return — notices that bring fans back (phone push, e-mail digests)
// and the "Tonight on stage" calendar. Money stays in test mode.

const EMAIL_FROM = process.env.SBS_EMAIL_FROM || 'Song Face-Off <onboarding@resend.dev>';
const RESEND_API_KEY = () => process.env.RESEND_API_KEY || '';

function siteBase(): string {
  return APP_URL.replace(/\/$/, '');
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return 'soon';
  try {
    return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';
  } catch {
    return iso;
  }
}

// ---------------------------------------------------------------------------
// Preferences and devices
// ---------------------------------------------------------------------------
export interface BattleAlertPrefs {
  creatorStarted: boolean;
  creatorEnded: boolean;
  followLive: boolean;
  dailyLive: boolean;
}

export function getNoticePrefs(userId: number): { push: boolean; email: boolean; emailAddress: string; devices: number; alerts: BattleAlertPrefs } {
  const user = db.prepare('SELECT email, notify_push, notify_email, alert_creator_start, alert_creator_end, alert_follow_live, alert_daily_live FROM users WHERE id = ?').get(userId) as any;
  if (!user) throw new HttpError(404, 'Account not found.');
  return {
    push: !!user.notify_push,
    email: !!user.notify_email,
    emailAddress: user.email,
    devices: countPushDevices(userId),
    alerts: {
      creatorStarted: !!user.alert_creator_start,
      creatorEnded: !!user.alert_creator_end,
      followLive: !!user.alert_follow_live,
      dailyLive: !!user.alert_daily_live,
    },
  };
}

export function getNoticeStatus(userId: number): any {
  const prefs = getNoticePrefs(userId);
  return {
    ...prefs,
    vapidPublicKey: vapidKeys().publicKey,
    emailConfigured: !!RESEND_API_KEY(),
    emailFrom: EMAIL_FROM,
    note: 'Phone notices work right away on this device. E-mail notices need an e-mail sender key on the server (RESEND_API_KEY).',
  };
}

export function setBattleAlertPrefs(userId: number, input: any): any {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
  if (!user) throw new HttpError(404, 'Account not found.');
  const flag = (key: string, fallback: number): number => {
    const raw = input?.[key];
    if (raw === undefined) return fallback;
    return raw === true || raw === 1 || raw === 'true' || raw === 'on' ? 1 : 0;
  };
  db.prepare(
    'UPDATE users SET alert_creator_start = ?, alert_creator_end = ?, alert_follow_live = ?, alert_daily_live = ? WHERE id = ?',
  ).run(
    flag('creatorStarted', user.alert_creator_start || 0),
    flag('creatorEnded', user.alert_creator_end || 0),
    flag('followLive', user.alert_follow_live || 0),
    flag('dailyLive', user.alert_daily_live || 0),
    userId,
  );
  return { ...getNoticeStatus(userId), message: 'Battle alert settings saved.' };
}

export function setNoticePrefs(userId: number, input: any): any {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
  if (!user) throw new HttpError(404, 'Account not found.');
  const push = input?.push === undefined ? !!user.notify_push : !!input.push;
  const email = input?.email === undefined ? !!user.notify_email : !!input.email;
  const wasEmail = !!user.notify_email;
  db.prepare('UPDATE users SET notify_push = ?, notify_email = ? WHERE id = ?').run(push ? 1 : 0, email ? 1 : 0, userId);
  let message = 'Notice settings saved.';
  if (email && !wasEmail) {
    queueEmail(user, 'welcome', 'Your Song Face-Off notices are on', `Hi ${user.name},\n\nYou turned on e-mail notices. We will tell you when a battle or room night you care about goes live, and send a short "Tonight on stage" list when something is on.\n\nYou can turn this off any time on the Tonight page.`, '/tonight');
    message = 'Notice settings saved. A welcome e-mail is queued.';
  }
  if (!push) message = 'Phone notices are off. Your devices stay linked until you turn them off on the device.';
  return { ...getNoticeStatus(userId), message };
}

export function subscribeThisDevice(userId: number, input: any, userAgent: string): any {
  try {
    const res = savePushSubscription(userId, input, userAgent);
    return { ...res, message: 'This device will now get phone notices.' };
  } catch (err: any) {
    throw new HttpError(400, err?.message || 'Could not save this device for notices.');
  }
}

export function unsubscribeThisDevice(userId: number, endpoint: unknown): any {
  const res = removePushSubscription(userId, endpoint);
  return { ...res, message: res.subscribed ? 'Device removed.' : 'All phone notice devices are removed.' };
}

export async function sendTestNotice(userId: number): Promise<any> {
  const user = db.prepare('SELECT id, name, notify_push FROM users WHERE id = ?').get(userId) as any;
  if (!user) throw new HttpError(404, 'Account not found.');
  if (!user.notify_push) throw new HttpError(409, 'Phone notices are off. Turn them on first.');
  const delivered = await sendPushToUser(userId, {
    title: 'Song Face-Off',
    body: 'Notices are on. We will tell you when a battle or room night you follow goes live.',
    link: '/tonight',
    kind: 'test_notice',
  });
  if (!delivered) throw new HttpError(409, 'The test notice did not reach a device. Turn on notices on this device, then try again.');
  return { delivered, message: `Test notice sent to ${delivered} device${delivered === 1 ? '' : 's'}.` };
}

// ---------------------------------------------------------------------------
// E-mail outbox (plain text notices; sent through Resend when a key is set)
// ---------------------------------------------------------------------------
export function queueEmail(user: { id: number; email?: string; name?: string; notify_email?: number | boolean; suspended?: number | boolean }, kind: string, subject: string, body: string, link = ''): number | null {
  if (!user?.email) return null;
  const info = db
    .prepare("INSERT INTO email_outbox (user_id, email, kind, subject, body, link, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?)")
    .run(user.id, user.email, kind, subject, body, link, nowIso());
  const id = Number(info.lastInsertRowid);
  void deliverEmail(id).catch(() => {});
  return id;
}

export async function deliverEmail(id: number): Promise<void> {
  const row = db.prepare('SELECT * FROM email_outbox WHERE id = ?').get(id) as any;
  if (!row || row.status !== 'queued') return;
  const key = RESEND_API_KEY();
  if (!key) return;
  // Password reset mail is not a notice, so it does not get the notices footer.
  const footer =
    row.kind === 'password_reset' || row.kind === 'login_code' || row.kind === 'email_verification'
      ? ''
      : '\n\nYou get this because you turned on e-mail notices. Turn them off on the Tonight page.';
  const text = row.link ? `${row.body}\n\nOpen: ${siteBase()}${row.link}${footer}` : `${row.body}${footer}`;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: EMAIL_FROM, to: [row.email], subject: row.subject, text }),
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      db.prepare("UPDATE email_outbox SET status = 'sent', sent_at = ?, error = NULL WHERE id = ?").run(nowIso(), id);
    } else {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      db.prepare("UPDATE email_outbox SET status = 'failed', error = ? WHERE id = ?").run(`E-mail sender returned ${res.status}. ${detail}`, id);
    }
  } catch (err: any) {
    db.prepare("UPDATE email_outbox SET status = 'failed', error = ? WHERE id = ?").run(String(err?.message || 'E-mail sender did not answer.').slice(0, 200), id);
  }
}

// Verification e-mail for new accounts. The link works once and ends in 24 hours.
export async function sendVerificationEmail(user: { id: number; email?: string; name?: string }, token: string): Promise<boolean> {
  if (!user?.email) return false;
  const link = `/verify-email?token=${encodeURIComponent(token)}`;
  const info = db
    .prepare("INSERT INTO email_outbox (user_id, email, kind, subject, body, link, status, created_at) VALUES (?, ?, 'email_verification', ?, ?, ?, 'queued', ?)")
    .run(
      user.id,
      user.email,
      'Verify your email for Song Face-Off',
      `Hi ${user.name},\n\nOpen this link to verify your email for Song Face-Off. You need a verified email before you can vote.`,
      link,
      nowIso(),
    );
  const id = Number(info.lastInsertRowid);
  await deliverEmail(id);
  const row = db.prepare('SELECT status FROM email_outbox WHERE id = ?').get(id) as any;
  return row?.status === 'sent';
}

// Login code e-mail for owner (admin) accounts. Sent right away; the reply
// tells the caller if the sender accepted it.
export async function sendLoginCodeEmail(user: { id: number; email?: string; name?: string }, code: string): Promise<boolean> {
  if (!user?.email) return false;
  const info = db
    .prepare("INSERT INTO email_outbox (user_id, email, kind, subject, body, link, status, created_at) VALUES (?, ?, 'login_code', ?, ?, '', 'queued', ?)")
    .run(
      user.id,
      user.email,
      'Your Song Face-Off login code',
      `Hi ${user.name},\n\nYour login code is: ${code}\n\nIt works once and ends in 10 minutes. If you did not try to log in, change your password right away.`,
      nowIso(),
    );
  const id = Number(info.lastInsertRowid);
  await deliverEmail(id);
  const row = db.prepare('SELECT status FROM email_outbox WHERE id = ?').get(id) as any;
  return row?.status === 'sent';
}

// Queue one sample e-mail for an admin, so the outbox has a row to check
// even when no e-mail sender key is set on the server.
export function queueAdminTestEmail(admin: { id: number; email?: string; name?: string }, to?: string): number {
  const address = String(to || '').trim().toLowerCase();
  if (address && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    throw new HttpError(400, 'Enter a valid e-mail address.');
  }
  const id = queueEmail(
    { ...admin, email: address || admin.email },
    'test',
    'Test e-mail from Song Face-Off',
    'This is a test e-mail from the Song Face-Off admin outbox. Live alerts and the "Tonight on stage" list use the same fields: address, kind, subject, text, and link.',
    '/tonight',
  );
  if (!id) throw new HttpError(400, 'This admin account has no e-mail address.');
  return id;
}

export function listEmailOutbox(limit = 50): any[] {
  return (db.prepare('SELECT * FROM email_outbox ORDER BY id DESC LIMIT ?').all(limit) as any[]).map((r) => ({
    id: r.id,
    userId: r.user_id,
    email: r.email,
    kind: r.kind,
    subject: r.subject,
    body: r.body,
    link: r.link,
    status: r.status,
    createdAt: r.created_at,
    sentAt: r.sent_at,
    error: r.error || null,
  }));
}

// ---------------------------------------------------------------------------
// In-app notification -> phone notice
// ---------------------------------------------------------------------------
const PUSH_SKIP_KINDS = new Set(['new_follower', 'payment_receipt', 'payout_update', 'refund_update', 'payout_sent', 'moderation_removed', 'payout_dispute', 'refund_resolved', 'payout_resolved', 'dispute_filed']);

async function deliverNotice(userId: number, notice: { kind: string; title: string; body: string; link: string }): Promise<void> {
  if (PUSH_SKIP_KINDS.has(notice.kind)) return;
  const user = db.prepare('SELECT notify_push, notify_email, suspended, name FROM users WHERE id = ?').get(userId) as any;
  if (!user || user.suspended || !user.notify_push) return;
  if (!countPushDevices(userId)) return;
  await sendPushToUser(userId, { title: notice.title, body: notice.body, link: notice.link || '/', kind: notice.kind });
}

// Register the hook at module load. engine.notify() calls it for every in-app notice.
try {
  setNoticeDeliverHook((userId, notice) => {
    void deliverNotice(userId, notice);
  });
} catch {
  // Hook setup is idempotent.
}

// ---------------------------------------------------------------------------
// Live-event notices
// ---------------------------------------------------------------------------
function logNotice(kind: string, targetType: string, targetId: number): boolean {
  const info = db.prepare('INSERT OR IGNORE INTO notice_log (kind, target_type, target_id, created_at) VALUES (?, ?, ?, ?)').run(kind, targetType, targetId, nowIso());
  return info.changes > 0;
}

function sendLiveNotice(user: any, kind: string, title: string, body: string, link: string): void {
  notify(user.id, kind, title, body, link);
  if (user.notify_email && user.email) {
    queueEmail(user, kind, title, `Hi ${user.name},\n\n${body}`, link);
  }
}

// "Your followed artist is in a battle" — sent to followers, without naming songs
// (the vote stays blind until each fan votes).
export function notifyFollowerLiveBattles(): number {
  const battles = db
    .prepare("SELECT * FROM battles WHERE status = 'live' AND starts_at <= ? ORDER BY id DESC LIMIT 40")
    .all(nowIso()) as any[];
  let sent = 0;
  for (const battle of battles) {
    const songs = db.prepare('SELECT * FROM songs WHERE id IN (?, ?)').all(battle.song_a_id, battle.song_b_id) as any[];
    const creatorIds = [...new Set(songs.map((s) => s.creator_id))];
    const participants = new Set<number>(creatorIds);
    if (logNotice('artist_live', 'battle', battle.id)) {
      for (const creatorId of creatorIds) {
        const creator = db.prepare('SELECT * FROM users WHERE id = ?').get(creatorId) as any;
        if (!creator || creator.suspended) continue;
        const followers = db
          .prepare(
            `SELECT u.* FROM follows f JOIN users u ON u.id = f.follower_id
             WHERE f.creator_id = ? AND u.suspended = 0 AND (u.notify_push = 1 OR u.notify_email = 1)`,
          )
          .all(creatorId) as any[];
        for (const follower of followers) {
          if (participants.has(follower.id)) continue;
          if (db.prepare("SELECT 1 FROM notifications WHERE user_id = ? AND kind = 'artist_live' AND link = ?").get(follower.id, `/battle/${battle.id}`)) continue;
          sendLiveNotice(
            follower,
            'artist_live',
            `${creator.name} is live in a battle!`,
            `${creator.name} is in a live battle now. Hear both songs and vote. Labels drop after you vote.`,
            `/battle/${battle.id}`,
          );
          sent += 1;
        }
      }
    }
    // Genre night: fans who voted in this genre in the last 14 days, and followers of artists in this genre.
    if (battle.mode === 'daily' && battle.battle_genre) {
      const genre = battle.battle_genre;
      if (logNotice('genre_live', 'battle', battle.id)) {
        const since = new Date(Date.now() - 14 * 86400_000).toISOString();
        const rows = db
          .prepare(
            `SELECT DISTINCT u.* FROM users u WHERE u.suspended = 0 AND (u.notify_push = 1 OR u.notify_email = 1) AND u.id NOT IN (?, ?) AND (
               u.id IN (
                 SELECT v.user_id FROM votes v JOIN battles b ON b.id = v.battle_id
                 WHERE b.battle_genre = ? AND v.created_at >= ?
               )
               OR u.id IN (
                 SELECT f.follower_id FROM follows f JOIN songs s ON s.creator_id = f.creator_id
                 WHERE s.genre = ? AND s.status = 'active'
               )
             ) LIMIT 400`,
          )
          .all(creatorIds[0] ?? -1, creatorIds[1] ?? -1, genre, since, genre) as any[];
        for (const fan of rows) {
          if (participants.has(fan.id)) continue;
          // Skip fans who already got the artist alert for this battle.
          if (db.prepare("SELECT 1 FROM notifications WHERE user_id = ? AND kind = 'artist_live' AND link = ?").get(fan.id, `/battle/${battle.id}`)) continue;
          sendLiveNotice(
            fan,
            'genre_live',
            `${genre} night is live!`,
            `The ${genre} night battle is live on stage. Hear both songs and vote before time runs out.`,
            `/battle/${battle.id}`,
          );
          sent += 1;
        }
      }
    }
  }
  return sent;
}

// Opt-in battle alerts: one of each type per battle per account, never between 10 PM and 8 AM Central.
// Alerts use the same in-app, phone push, and e-mail notice path as other notices.
const ALERT_COLUMNS: Record<string, string> = {
  creator_started: 'alert_creator_start',
  creator_ended: 'alert_creator_end',
  follow_live: 'alert_follow_live',
  daily_live: 'alert_daily_live',
};

function alertWanted(user: any, type: keyof typeof ALERT_COLUMNS, kind: string, link: string): boolean {
  if (!user || user.suspended || user.role === 'admin') return false;
  if (!user.notify_push && !user.notify_email) return false;
  if (!user[ALERT_COLUMNS[type]]) return false;
  const col = ALERT_COLUMNS[type];
  const already = db.prepare('SELECT 1 FROM notifications WHERE user_id = ? AND kind = ? AND link = ? LIMIT 1').get(user.id, kind, link);
  if (already) return false;
  void col;
  return true;
}

export function notifyBattleAlerts(now: Date = new Date()): number {
  // Quiet hours: skip the whole pass without marking anything, so alerts resume after 8 AM.
  if (isCentralQuietHours(now)) return 0;
  let sent = 0;
  const linkFor = (id: number) => `/battle/${id}`;

  // Creators: "Your battle started" and "Your battle ended, see the result."
  const live = db.prepare("SELECT * FROM battles WHERE status = 'live' AND starts_at <= ? ORDER BY id DESC LIMIT 60").all(nowIso()) as any[];
  for (const b of live) {
    const songs = db.prepare('SELECT id, creator_id FROM songs WHERE id IN (?, ?)').all(b.song_a_id, b.song_b_id) as any[];
    for (const song of songs) {
      const creator = db.prepare('SELECT * FROM users WHERE id = ?').get(song.creator_id) as any;
      const link = linkFor(b.id);
      if (!alertWanted(creator, 'creator_started', 'alert_battle_started', link)) continue;
      sendLiveNotice(creator, 'alert_battle_started', 'Your battle started', 'Your battle is live now. Hear both songs and vote.', link);
      sent += 1;
    }
  }
  const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const ended = db
    .prepare("SELECT * FROM battles WHERE status = 'finished' AND finished_at IS NOT NULL AND finished_at >= ? ORDER BY id DESC LIMIT 60")
    .all(since) as any[];
  for (const b of ended) {
    const songs = db.prepare('SELECT id, creator_id FROM songs WHERE id IN (?, ?)').all(b.song_a_id, b.song_b_id) as any[];
    for (const song of songs) {
      const creator = db.prepare('SELECT * FROM users WHERE id = ?').get(song.creator_id) as any;
      const link = linkFor(b.id);
      if (!alertWanted(creator, 'creator_ended', 'alert_battle_ended', link)) continue;
      sendLiveNotice(creator, 'alert_battle_ended', 'Your battle ended, see the result.', 'Open the battle to see the result.', link);
      sent += 1;
    }
  }

  // Fans: "A creator you follow is battling" (never names a song or side) and
  // "The Daily Champion battle in your genre is live."
  for (const b of live) {
    const songs = db.prepare('SELECT id, creator_id FROM songs WHERE id IN (?, ?)').all(b.song_a_id, b.song_b_id) as any[];
    const creatorIds = [...new Set(songs.map((s) => s.creator_id))];
    const participants = new Set<number>(creatorIds);
    const link = linkFor(b.id);
    for (const creatorId of creatorIds) {
      const creator = db.prepare('SELECT id, name, handle FROM users WHERE id = ?').get(creatorId) as any;
      if (!creator) continue;
      const followers = db
        .prepare(
          `SELECT u.* FROM follows f JOIN users u ON u.id = f.follower_id
           WHERE f.creator_id = ? AND u.suspended = 0 AND u.alert_follow_live = 1 AND (u.notify_push = 1 OR u.notify_email = 1)`,
        )
        .all(creatorId) as any[];
      for (const fan of followers) {
        if (participants.has(fan.id)) continue;
        if (!alertWanted(fan, 'follow_live', 'alert_follow_live', link)) continue;
        sendLiveNotice(
          fan,
          'alert_follow_live',
          'A creator you follow is battling',
          `${creator.name} is in a live battle now. Hear both songs and vote. Labels drop after you vote.`,
          link,
        );
        sent += 1;
      }
    }
    if (b.mode === 'daily' && b.battle_genre) {
      const genre = b.battle_genre;
      const genreSince = new Date(now.getTime() - 14 * 86400_000).toISOString();
      const fans = db
        .prepare(
          `SELECT DISTINCT u.* FROM users u WHERE u.suspended = 0 AND u.role != 'admin'
             AND u.alert_daily_live = 1 AND (u.notify_push = 1 OR u.notify_email = 1) AND (
             u.id IN (
               SELECT v.user_id FROM votes v JOIN battles b2 ON b2.id = v.battle_id
               WHERE b2.battle_genre = ? AND v.created_at >= ?
             )
             OR u.id IN (
               SELECT f.follower_id FROM follows f JOIN songs s ON s.creator_id = f.creator_id
               WHERE s.genre = ? AND s.status = 'active'
             )
             OR u.id IN (
               SELECT s.creator_id FROM songs s WHERE s.genre = ? AND s.status = 'active'
             )
           ) LIMIT 500`,
        )
        .all(genre, genreSince, genre, genre) as any[];
      for (const fan of fans) {
        if (participants.has(fan.id)) continue;
        if (!alertWanted(fan, 'daily_live', 'alert_daily_live', link)) continue;
        sendLiveNotice(
          fan,
          'alert_daily_live',
          'The Daily Champion battle in your genre is live.',
          `The Daily Champion battle in ${genre} is live. Hear both songs and vote. Labels drop after you vote.`,
          link,
        );
        sent += 1;
      }
    }
  }
  return sent;
}

// "Your room night starts" — sent to the host's followers and fans who joined earlier nights in that room.
export function notifyRoomNightLive(): number {
  const nights = db.prepare("SELECT * FROM room_nights WHERE status = 'live' ORDER BY id DESC LIMIT 20").all() as any[];
  let sent = 0;
  for (const night of nights) {
    if (!logNotice('room_live', 'night', night.id)) continue;
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(night.room_id) as any;
    if (!room || room.status === 'rejected' || room.status === 'cancelled') continue;
    const host = db.prepare('SELECT * FROM users WHERE id = ?').get(room.owner_id) as any;
    const fans = db
      .prepare(
        `SELECT DISTINCT u.* FROM users u WHERE u.suspended = 0 AND (u.notify_push = 1 OR u.notify_email = 1) AND u.id != ? AND (
           u.id IN (SELECT follower_id FROM follows WHERE creator_id = ?)
           OR u.id IN (SELECT user_id FROM room_entries WHERE room_id = ?)
           OR u.id IN (
             SELECT v.user_id FROM votes v JOIN battles b ON b.id = v.battle_id WHERE b.room_id = ?
           )
         ) LIMIT 400`,
      )
      .all(room.owner_id, room.owner_id, room.id, room.id) as any[];
    for (const fan of fans) {
      sendLiveNotice(
        fan,
        'room_live',
        `${room.name} night is live!`,
        `Night #${night.number} just started in ${room.name} with ${night.entries_count} ${night.entries_count === 1 ? 'entry' : 'entries'}. Watch the battles and vote free.`,
        `/rooms/${room.slug}`,
      );
      sent += 1;
    }
    if (host && host.notify_email && host.email) {
      queueEmail(host, 'room_host', `${room.name} Night #${night.number} is live`, `Hi ${host.name},\n\nNight #${night.number} is live in ${room.name} with ${night.entries_count} ${night.entries_count === 1 ? 'entry' : 'entries'}. Share the room link to bring in more fans.`, `/rooms/${room.slug}`);
    }
  }
  return sent;
}

// Streak reminder: only for fans who turned on phone or e-mail notices and have not voted today.
export function notifyStreakReminders(): number {
  const today = nowIso().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
  const rows = db
    .prepare(
      `SELECT u.* FROM users u WHERE u.suspended = 0 AND (u.notify_push = 1 OR u.notify_email = 1)
       AND u.vote_streak > 0 AND u.last_vote_day = ?
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = u.id AND n.kind = 'streak_reminder' AND n.created_at >= ?)
       LIMIT 200`,
    )
    .all(yesterday, `${today}T00:00:00.000Z`) as any[];
  let sent = 0;
  for (const user of rows) {
    const streak = user.vote_streak || 0;
    sendLiveNotice(
      user,
      'streak_reminder',
      `Keep your ${streak}-day vote streak alive`,
      'Vote in one battle today to keep your streak. Voting is free.',
      '/#live-battles',
    );
    sent += 1;
  }
  return sent;
}

// Short daily e-mail: "Tonight on stage". Sent once a day per fan who turned on e-mail notices.
export function runTonightDigest(): number {
  const day = nowIso().slice(0, 10);
  const calendar = getTonightCalendar();
  const hasSomething = calendar.liveBattles.length + calendar.liveNights.length + calendar.upcoming.length > 0;
  if (!hasSomething) return 0;
  const users = db
    .prepare(
      `SELECT u.* FROM users u WHERE u.notify_email = 1 AND u.suspended = 0
       AND NOT EXISTS (SELECT 1 FROM email_outbox e WHERE e.user_id = u.id AND e.kind = 'digest' AND e.created_at >= ?)
       LIMIT 100`,
    )
    .all(`${day}T00:00:00.000Z`) as any[];
  const lines: string[] = [];
  if (calendar.liveBattles.length) lines.push(`Live battles now: ${calendar.liveBattles.length}`);
  for (const b of calendar.liveBattles.slice(0, 5)) lines.push(`- ${b.title}${b.genre ? ` (${b.genre})` : ''} — ends ${fmtTime(b.endsAt)}`);
  if (calendar.liveNights.length) {
    lines.push('', 'Room nights live now:');
    for (const n of calendar.liveNights.slice(0, 5)) lines.push(`- ${n.roomName} · Night #${n.number}`);
  }
  if (calendar.upcoming.length) {
    lines.push('', 'Coming up:');
    for (const u of calendar.upcoming.slice(0, 5)) lines.push(`- ${u.name} — starts ${fmtTime(u.startsAt)}`);
  }
  const body = `Tonight on stage\n\n${lines.join('\n')}`;
  let queued = 0;
  for (const user of users) {
    queueEmail(user, 'digest', 'Tonight on stage: live battles and nights', `Hi ${user.name},\n\n${body}`, '/tonight');
    queued += 1;
  }
  return queued;
}

let lastDigestCheck = 0;
const DIGEST_CHECK_MS = Math.max(500, Number(process.env.SBS_DIGEST_CHECK_MS || 60_000));
export function runStage5Clock(): void {
  try {
    notifyBattleAlerts();
    notifyFollowerLiveBattles();
    notifyRoomNightLive();
    notifyStreakReminders();
    awardWeeklyBestEar();
    const now = Date.now();
    if (now - lastDigestCheck >= DIGEST_CHECK_MS) {
      lastDigestCheck = now;
      runTonightDigest();
    }
  } catch (err) {
    console.error('Stage 5 clock error:', err);
  }
}

// ---------------------------------------------------------------------------
// "Tonight on stage" calendar
// ---------------------------------------------------------------------------
export function getTonightCalendar(): any {
  const now = nowIso();
  const liveBattleRows = db
    .prepare("SELECT id, title, mode, battle_genre, starts_at, ends_at, is_featured, room_id, tournament_id FROM battles WHERE status = 'live' AND starts_at <= ? ORDER BY is_featured DESC, ends_at ASC, id ASC LIMIT 40")
    .all(now) as any[];
  const roomNames = new Map<number, any>();
  for (const r of db.prepare("SELECT id, name, slug FROM rooms").all() as any[]) roomNames.set(r.id, r);
  const liveBattles = liveBattleRows.map((b) => {
    const room = b.room_id ? roomNames.get(b.room_id) : null;
    return {
      id: b.id,
      title: b.title || 'Blind battle',
      mode: b.mode,
      genre: b.battle_genre || null,
      href: `/battle/${b.id}`,
      startsAt: b.starts_at,
      endsAt: b.ends_at,
      isFeatured: !!b.is_featured,
      isRoom: !!b.room_id,
      roomName: room?.name || null,
      isTournament: !!b.tournament_id,
      label: b.room_id ? 'Room battle' : b.tournament_id ? 'Tournament' : b.mode === 'daily' ? 'Daily Champion' : b.is_featured ? 'Featured battle' : 'Blind battle',
    };
  });
  const liveNights = (db.prepare("SELECT * FROM room_nights WHERE status = 'live' ORDER BY id DESC LIMIT 20").all() as any[])
    .map((n) => {
      const room = db.prepare('SELECT id, name, slug, tagline, accent_color FROM rooms WHERE id = ?').get(n.room_id) as any;
      const champ = n.champion_song_id ? (db.prepare('SELECT title FROM songs WHERE id = ?').get(n.champion_song_id) as any) : null;
      return {
        id: n.id,
        number: n.number,
        roomId: n.room_id,
        roomName: room?.name || 'Battle room',
        roomSlug: room?.slug || '',
        tagline: room?.tagline || '',
        accentColor: room?.accent_color || '#f5b942',
        entriesCount: n.entries_count,
        startedAt: n.started_at,
        href: room?.slug ? `/rooms/${room.slug}` : '/rooms',
        championTitle: champ?.title || null,
      };
    })
    .filter((n) => !!n.roomSlug);
  const upcoming = (db.prepare("SELECT * FROM tournaments WHERE status IN ('upcoming', 'live') ORDER BY starts_at ASC LIMIT 10").all() as any[])
    .filter((t) => t.starts_at > now || t.status === 'upcoming' || t.status === 'live')
    .map((t) => {
      const entries = (db.prepare('SELECT COUNT(*) AS c FROM tournament_entries WHERE tournament_id = ?').get(t.id) as any).c || 0;
      return {
        kind: 'tournament',
        id: t.id,
        name: t.name,
        startsAt: t.starts_at,
        status: t.status,
        genre: t.genre || null,
        entryFeeCents: 0,
        prizeCents: Math.max(0, Number(t.prize_cents) || 0),
        prizeFunder: t.prize_funder || 'Song Face-Off',
        entriesCount: entries,
        maxEntries: t.max_entries,
        href: `/tournaments/${t.id}`,
      };
    });
  const recentWinners = (db
    .prepare("SELECT * FROM battles WHERE status = 'finished' AND finished_at IS NOT NULL AND finished_at >= ? AND room_id IS NULL ORDER BY finished_at DESC LIMIT 6")
    .all(new Date(Date.now() - 24 * 3600_000).toISOString()) as any[])
    .map((b) => {
      const song = b.winner_song_id ? (db.prepare('SELECT title, creator_id FROM songs WHERE id = ?').get(b.winner_song_id) as any) : null;
      const creator = song ? (db.prepare('SELECT name FROM users WHERE id = ?').get(song.creator_id) as any) : null;
      return {
        id: b.id,
        battleTitle: b.title || 'Battle',
        winnerTitle: song?.title || null,
        winnerArtist: creator?.name || null,
        finishedAt: b.finished_at,
        href: `/battle/${b.id}`,
      };
    });
  const dailyNightsLive = liveBattles.filter((b) => b.mode === 'daily').map((b) => ({ genre: b.genre || 'Open Genre', battleId: b.id, title: b.title, endsAt: b.endsAt, href: b.href }));
  return {
    now,
    theme: getCurrentTheme(),
    liveBattles,
    liveNights,
    dailyNightsLive,
    upcoming,
    recentWinners,
    counts: { liveBattles: liveBattles.length, liveNights: liveNights.length, upcoming: upcoming.length },
  };
}
