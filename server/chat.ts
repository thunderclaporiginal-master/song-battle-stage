import { db, nowIso } from './db.ts';
import { broadcast, chatRoom } from './bus.ts';
import { getUserById, isFanPass, isPro } from './engine.ts';

// Public chat author: name, handle, avatar, role and public PRO/PASS badges only.
import { HttpError } from './errors.ts';

const LINK_RE = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|io|xyz|ru|info|biz|me|app|gg|tv|co|link|site|shop)\b|t\.me\/\S*|discord\.gg\/\S*/i;
const PROFANITY = ['fuck', 'shit', 'bitch', 'asshole', 'bastard', 'cunt', 'dick', 'whore', 'slut', 'nigga', 'faggot', 'retard', 'dumbass'];
const PROFANITY_RE = new RegExp(`\\b(${PROFANITY.join('|')})\\b`, 'gi');

export function maskProfanity(text: string): { body: string; filtered: boolean } {
  let filtered = false;
  const body = text.replace(PROFANITY_RE, (match) => {
    filtered = true;
    return match[0] + '*'.repeat(Math.max(match.length - 1, 1));
  });
  return { body, filtered };
}

export function serializeMessage(row: any): any {
  const user = getUserById(row.user_id);
  return {
    id: row.id,
    roomType: row.room_type,
    roomId: row.room_id,
    body: row.body,
    createdAt: row.created_at,
    user: user
      ? {
          id: user.id,
          name: user.name,
          handle: user.handle,
          accentColor: user.accent_color || '#f5b942',
          avatarUrl: user.avatar_url || '',
          publicBadges: { pro: isPro(user), pass: isFanPass(user) },
          role: user.role,
        }
      : null,
  };
}

function addStrike(userId: number, kind: string, detail: string): number {
  db.prepare('INSERT INTO moderation_strikes (user_id, kind, detail, created_at) VALUES (?, ?, ?, ?)').run(userId, kind, detail, nowIso());
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  return (db.prepare('SELECT COUNT(*) AS c FROM moderation_strikes WHERE user_id = ? AND created_at >= ?').get(userId, since) as any).c;
}

function autoMuteIfNeeded(userId: number, strikes: number): string | null {
  if (strikes < 3) return null;
  const until = new Date(Date.now() + 15 * 60_000).toISOString();
  db.prepare('UPDATE users SET mute_until = ? WHERE id = ?').run(until, userId);
  const already = db
    .prepare("SELECT id FROM reports WHERE target_type = 'user' AND target_id = ? AND reason = 'Auto mute: repeated chat violations' AND status = 'open'")
    .get(userId);
  if (!already) {
    db.prepare(
      "INSERT INTO reports (reporter_id, target_type, target_id, reason, details, source, created_at) VALUES (NULL, 'user', ?, 'Auto mute: repeated chat violations', ?, 'auto', ?)",
    ).run(userId, `Auto muted for 15 minutes after ${strikes} chat violations in 10 minutes.`, nowIso());
  }
  return until;
}

function assertRoom(roomType: string, roomId: number, user: any): void {
  if (!['battle', 'profile', 'fan_lounge', 'room'].includes(roomType)) throw new HttpError(400, 'Unknown chat room.');
  if (!Number.isFinite(roomId)) throw new HttpError(400, 'Unknown chat room.');
  if (roomType === 'battle') {
    const b = db.prepare('SELECT * FROM battles WHERE id = ?').get(roomId) as any;
    if (!b) throw new HttpError(404, 'Battle not found.');
    if (b.status === 'live') {
      const songA = db.prepare('SELECT creator_id FROM songs WHERE id = ?').get(b.song_a_id) as any;
      const songB = db.prepare('SELECT creator_id FROM songs WHERE id = ?').get(b.song_b_id) as any;
      if (user.id === songA?.creator_id || user.id === songB?.creator_id) {
        throw new HttpError(403, 'Artists cannot chat in their own blind battle until the reveal.');
      }
    }
  } else if (roomType === 'profile') {
    const u = db.prepare('SELECT id FROM users WHERE id = ?').get(roomId);
    if (!u) throw new HttpError(404, 'Profile not found.');
  } else if (roomType === 'fan_lounge') {
    if (!isFanPass(user)) throw new HttpError(403, 'Fan Pass is required for the Fan Lounge.');
  } else if (roomType === 'room') {
    const r = db.prepare("SELECT id FROM rooms WHERE id = ? AND status = 'active' AND expires_at > ?").get(roomId, nowIso());
    if (!r) throw new HttpError(404, 'Room not found or closed.');
  }
}

export function sendChatMessage(input: { roomType: string; roomId: number; userId: number; body: string }): any {
  const { roomType, roomId, userId } = input;
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to chat.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  assertRoom(roomType, roomId, user);

  if (user.mute_until && user.mute_until > nowIso()) {
    const mins = Math.max(1, Math.ceil((new Date(user.mute_until).getTime() - Date.now()) / 60_000));
    throw new HttpError(429, `You are muted for ${mins} more minute${mins === 1 ? '' : 's'}.`);
  }

  const raw = String(input.body ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) throw new HttpError(400, 'Write a message first.');
  if (raw.length > 400) throw new HttpError(400, 'Messages can be at most 400 characters.');

  // Simple flood control.
  const tenSecAgo = new Date(Date.now() - 10_000).toISOString();
  const recent = (
    db.prepare('SELECT COUNT(*) AS c FROM messages WHERE user_id = ? AND created_at >= ?').get(userId, tenSecAgo) as any
  ).c;
  if (recent >= 5) {
    addStrike(userId, 'rate', raw.slice(0, 120));
    throw new HttpError(429, 'Slow down. Too many messages at once.');
  }

  // Spam link block.
  if (LINK_RE.test(raw)) {
    const strikes = addStrike(userId, 'link', raw.slice(0, 200));
    db.prepare(
      "INSERT INTO reports (reporter_id, target_type, target_id, reason, details, source, created_at) VALUES (NULL, 'message', 0, 'Spam link blocked', ?, 'auto', ?)",
    ).run(`Blocked link in ${roomType} room ${roomId}: ${raw.slice(0, 200)}`, nowIso());
    const muteUntil = autoMuteIfNeeded(userId, strikes);
    throw new HttpError(400, muteUntil ? 'Links are not allowed. You are now muted for 15 minutes.' : 'Links are not allowed in chat.');
  }

  const { body, filtered } = maskProfanity(raw);
  const createdAt = nowIso();
  const info = db
    .prepare('INSERT INTO messages (room_type, room_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(roomType, roomId, userId, body, createdAt);
  const messageId = Number(info.lastInsertRowid);
  let muteUntil: string | null = null;

  if (filtered) {
    // Masked words are reported for review, but they do not add a strike or a mute.
    db.prepare(
      "INSERT INTO reports (reporter_id, target_type, target_id, reason, details, source, created_at) VALUES (NULL, 'message', ?, 'Profanity filtered', ?, 'auto', ?)",
    ).run(messageId, `Message #${messageId} in ${roomType} room ${roomId} was masked.`, nowIso());
  }

  const message = serializeMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId));
  message.masked = filtered;
  message.mutedUntil = muteUntil;
  broadcast('chat:message', message, chatRoom(roomType, roomId));
  return message;
}

export function listChatMessages(roomType: string, roomId: number, viewerId: number | null, limit = 80): any[] {
  if (!['battle', 'profile', 'fan_lounge', 'room'].includes(roomType)) throw new HttpError(400, 'Unknown chat room.');
  if (roomType === 'fan_lounge') {
    const viewer = viewerId ? getUserById(viewerId) : null;
    if (!viewer || !isFanPass(viewer)) throw new HttpError(403, 'Fan Pass is required for the Fan Lounge.');
  }
  if (roomType === 'room') {
    const r = db.prepare("SELECT id FROM rooms WHERE id = ? AND status = 'active' AND expires_at > ?").get(roomId, nowIso());
    if (!r) throw new HttpError(404, 'Room not found or closed.');
  }
  const blockedIds = viewerId
    ? (db.prepare('SELECT blocked_id FROM blocks WHERE blocker_id = ?').all(viewerId) as any[]).map((r) => r.blocked_id)
    : [];
  const rows = db
    .prepare('SELECT * FROM messages WHERE room_type = ? AND room_id = ? AND deleted = 0 ORDER BY id DESC LIMIT ?')
    .all(roomType, roomId, Math.min(Math.max(limit, 1), 150)) as any[];
  return rows
    .filter((r) => !blockedIds.includes(r.user_id))
    .reverse()
    .map(serializeMessage);
}

export function deleteChatMessage(messageId: number): any {
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as any;
  if (!row) throw new HttpError(404, 'Message not found.');
  db.prepare('UPDATE messages SET deleted = 1 WHERE id = ?').run(messageId);
  broadcast('chat:deleted', { messageId, roomType: row.room_type, roomId: row.room_id, chatRoom: chatRoom(row.room_type, row.room_id) }, chatRoom(row.room_type, row.room_id));
  return row;
}

export function blockUser(blockerId: number, blockedId: number): void {
  if (blockerId === blockedId) throw new HttpError(400, 'You cannot block yourself.');
  const target = db.prepare('SELECT id FROM users WHERE id = ?').get(blockedId);
  if (!target) throw new HttpError(404, 'User not found.');
  db.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(blockerId, blockedId, nowIso());
}

export function unblockUser(blockerId: number, blockedId: number): void {
  db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(blockerId, blockedId);
}
