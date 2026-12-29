// Stage screen data for live broadcasts (TikTok LIVE, X, YouTube, etc.).
// Only an admin or a creator host can read it. A creator host sees only battles
// with their own song or battles in a white-label room they own.
// The page on /stage rotates these battles by itself for a screen share.
import { db, nowIso } from './db.ts';
import { HttpError } from './errors.ts';
import { finalizeExpiredBattles, modeLabel } from './engine.ts';

function miniCreator(id: number | null | undefined): any {
  if (!id) return null;
  const u = db.prepare('SELECT id, name, handle, accent_color FROM users WHERE id = ?').get(id) as any;
  if (!u) return null;
  return { id: u.id, name: u.name, handle: u.handle, accentColor: u.accent_color };
}

function stageSong(id: number | null | undefined): any {
  if (!id) return null;
  const s = db.prepare('SELECT id, title, genre, category, cover_url, audio_url, duration_sec, creator_id FROM songs WHERE id = ?').get(id) as any;
  if (!s) return null;
  return {
    id: s.id,
    title: s.title,
    genre: s.genre,
    category: s.category,
    coverUrl: s.cover_url,
    audioUrl: s.audio_url,
    durationSec: s.duration_sec,
    creator: miniCreator(s.creator_id),
  };
}

function hostUser(userId: number | null | undefined): any {
  const user = userId ? (db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any) : null;
  if (!user) throw new HttpError(401, 'Log in as the show host to open the stage screen.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  if (user.role !== 'admin' && user.role !== 'creator') {
    throw new HttpError(403, 'Only an admin or a creator host can open the stage screen.');
  }
  return user;
}

function canHostBattle(user: any, b: any): boolean {
  if (user.role === 'admin') return true;
  const own = db.prepare('SELECT 1 FROM songs WHERE id IN (?, ?) AND creator_id = ? LIMIT 1').get(b.song_a_id, b.song_b_id, user.id);
  if (own) return true;
  if (b.room_id) {
    const room = db.prepare('SELECT owner_id FROM rooms WHERE id = ?').get(b.room_id) as any;
    if (room && room.owner_id === user.id) return true;
  }
  return false;
}

export function stageBattleView(b: any): any {
  const aVotes = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?').get(b.id, b.song_a_id) as any).c || 0;
  const bVotes = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?').get(b.id, b.song_b_id) as any).c || 0;
  const room = b.room_id ? (db.prepare('SELECT id, slug, name, accent_color, logo_text FROM rooms WHERE id = ?').get(b.room_id) as any) : null;
  return {
    id: b.id,
    mode: b.mode,
    modeLabel: modeLabel(b.mode),
    title: b.title || modeLabel(b.mode),
    battleGenre: b.battle_genre || null,
    matchReason: b.match_reason || null,
    status: b.status,
    startsAt: b.starts_at,
    endsAt: b.ends_at,
    finishedAt: b.finished_at || null,
    isFeatured: !!b.is_featured && (!b.featured_until || b.featured_until > nowIso()),
    songA: stageSong(b.song_a_id),
    songB: stageSong(b.song_b_id),
    score: { a: aVotes, b: bVotes, total: aVotes + bVotes },
    totalVotes: aVotes + bVotes,
    winnerSongId: b.winner_song_id || null,
    winner: b.winner_song_id ? stageSong(b.winner_song_id) : null,
    isDraw: b.status === 'finished' && !b.winner_song_id && aVotes + bVotes > 0,
    tieBreak: null,
    requiresFanPass: b.mode === 'finals',
    tournament: b.tournament_id
      ? ((db.prepare('SELECT id, name FROM tournaments WHERE id = ?').get(b.tournament_id) as any) || null)
      : null,
    room: room
      ? { id: room.id, slug: room.slug, name: room.name, accentColor: room.accent_color, logoText: room.logo_text }
      : null,
  };
}

export function getStageLive(userId: number | null): any {
  const user = hostUser(userId);
  finalizeExpiredBattles();
  const rows = db
    .prepare("SELECT * FROM battles WHERE status = 'live' ORDER BY is_featured DESC, ends_at ASC, id DESC LIMIT 12")
    .all() as any[];
  const mine = rows.filter((b) => canHostBattle(user, b));
  return {
    serverNow: nowIso(),
    host: { id: user.id, name: user.name, role: user.role },
    scope: user.role === 'admin' ? 'all' : 'own',
    battles: mine.map(stageBattleView),
  };
}

export function getStageBattle(userId: number | null, battleId: number): any {
  const user = hostUser(userId);
  const b = db.prepare('SELECT * FROM battles WHERE id = ?').get(Number(battleId)) as any;
  if (!b || !canHostBattle(user, b)) throw new HttpError(404, 'Battle not found on this stage screen.');
  return { battle: stageBattleView(b), serverNow: nowIso() };
}
