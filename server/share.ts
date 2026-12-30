import crypto from 'node:crypto';
import { db, nowIso } from './db.ts';
import { HttpError } from './errors.ts';

// Share links track shares and clicks for creator analytics.
// Every link points to /r/:code, counts a click, then sends the visitor to the page.

export const SHARE_CHANNELS = ['tiktok', 'facebook', 'instagram', 'x', 'sms', 'copy', 'challenge'] as const;

function normalizeChannel(raw: unknown): string {
  const value = String(raw || 'copy').trim().toLowerCase();
  const map: Record<string, string> = {
    twitter: 'x',
    text: 'sms',
    message: 'sms',
    link: 'copy',
    clipboard: 'copy',
    tik_tok: 'tiktok',
  };
  const channel = map[value] || value;
  if (!(SHARE_CHANNELS as readonly string[]).includes(channel)) {
    throw new HttpError(400, 'Share channel must be TikTok, Facebook, Instagram, X, text, copy link, or challenge.');
  }
  return channel;
}

function shareCode(): string {
  return crypto.randomBytes(5).toString('hex').toUpperCase();
}

export function resolveShareTarget(targetTypeRaw: unknown, targetId: number): { targetType: string; targetId: number; ownerId: number | null; path: string; title: string } {
  const targetType = String(targetTypeRaw || '').trim().toLowerCase();
  if (targetType === 'battle') {
    const battle = db.prepare('SELECT * FROM battles WHERE id = ?').get(targetId) as any;
    if (!battle) throw new HttpError(404, 'Battle not found.');
    const songA = db.prepare('SELECT creator_id FROM songs WHERE id = ?').get(battle.song_a_id) as any;
    const songB = db.prepare('SELECT creator_id FROM songs WHERE id = ?').get(battle.song_b_id) as any;
    const owners = [songA?.creator_id, songB?.creator_id].filter((v): v is number => typeof v === 'number');
    return {
      targetType: 'battle',
      targetId: battle.id,
      ownerId: owners[0] ?? null,
      path: `/battle/${battle.id}`,
      title: `${battle.title || 'Blind battle'} on Song Face-Off`,
    };
  }
  if (targetType === 'song') {
    const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(targetId) as any;
    if (!song || song.status !== 'active') throw new HttpError(404, 'Song not found.');
    return {
      targetType: 'song',
      targetId: song.id,
      ownerId: song.creator_id,
      path: `/song/${song.id}`,
      title: `"${song.title}" on Song Face-Off`,
    };
  }
  if (targetType === 'profile' || targetType === 'artist' || targetType === 'user') {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as any;
    if (!user) throw new HttpError(404, 'Artist profile not found.');
    return {
      targetType: 'profile',
      targetId: user.id,
      ownerId: user.id,
      path: `/u/${user.id}`,
      title: `${user.name} on Song Face-Off`,
    };
  }
  if (targetType === 'room') {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(targetId) as any;
    if (!room || room.status === 'rejected' || room.status === 'cancelled') throw new HttpError(404, 'Room not found.');
    return {
      targetType: 'room',
      targetId: room.id,
      ownerId: room.owner_id,
      path: `/rooms/${room.slug}`,
      title: `${room.name} · White-label battle room on Song Face-Off`,
    };
  }
  if (targetType === 'night') {
    const night = db.prepare('SELECT * FROM room_nights WHERE id = ?').get(targetId) as any;
    if (!night) throw new HttpError(404, 'Room night not found.');
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(night.room_id) as any;
    if (!room || room.status === 'rejected' || room.status === 'cancelled') throw new HttpError(404, 'Room not found.');
    return {
      targetType: 'night',
      targetId: night.id,
      ownerId: room.owner_id,
      path: `/rooms/${room.slug}?night=${night.id}`,
      title: `${room.name} · Night #${night.number} on Song Face-Off`,
    };
  }
  throw new HttpError(400, 'Share a battle, a song, an artist profile, a battle room, or a room night.');
}

export function getShareLinkByCode(code: string): any | null {
  return (db.prepare('SELECT * FROM share_links WHERE code = ?').get(String(code || '')) as any) || null;
}

export function createShareLink(input: any): any {
  const targetId = Number(input?.targetId);
  if (!Number.isFinite(targetId) || targetId <= 0) throw new HttpError(400, 'Choose what to share.');
  const channel = normalizeChannel(input?.channel);
  const target = resolveShareTarget(input?.targetType, targetId);
  let code = shareCode();
  while (db.prepare('SELECT 1 FROM share_links WHERE code = ?').get(code)) code = shareCode();
  const now = nowIso();
  const info = db
    .prepare(
      'INSERT INTO share_links (code, target_type, target_id, owner_id, channel, shares, clicks, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, ?)',
    )
    .run(code, target.targetType, target.targetId, target.ownerId, channel, now);
  return {
    id: Number(info.lastInsertRowid),
    code,
    channel,
    targetType: target.targetType,
    targetId: target.targetId,
    ownerId: target.ownerId,
    path: target.path,
    title: target.title,
    createdAt: now,
  };
}

export function recordShareClick(code: string): string | null {
  const link = db.prepare('SELECT * FROM share_links WHERE code = ?').get(String(code || '')) as any;
  if (!link) return null;
  db.prepare('UPDATE share_links SET clicks = clicks + 1 WHERE id = ?').run(link.id);
  try {
    return resolveShareTarget(link.target_type, link.target_id).path;
  } catch {
    return null;
  }
}

export function getShareLinksForOwner(ownerId: number): any[] {
  const rows = db.prepare('SELECT * FROM share_links WHERE owner_id = ? ORDER BY id DESC LIMIT 100').all(ownerId) as any[];
  return rows.map((l) => ({
    id: l.id,
    code: l.code,
    targetType: l.target_type,
    targetId: l.target_id,
    channel: l.channel,
    shares: l.shares,
    clicks: l.clicks,
    createdAt: l.created_at,
  }));
}
