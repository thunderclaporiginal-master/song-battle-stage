import { db, nowIso, addHoursIso, parseJson } from './db.ts';
import { GENRES } from './config.ts';
import { HttpError } from './errors.ts';
import { broadcast, userRoom } from './bus.ts';
import { createBattle, getBattleDetail, getUserById } from './engine.ts';
import { chargeBattleEntry, isProFreeEntry, markBattleEntryMatched, refundBattleEntryPayment } from './money.ts';
import { resolveBattleTheme } from './themes.ts';

export type QueueMode = 'quick' | 'open_war' | 'open_genre';
export const QUEUE_MODES: QueueMode[] = ['quick', 'open_war', 'open_genre'];
export const QUEUE_MODE_LABELS: Record<QueueMode, string> = {
  quick: 'Same Genre',
  open_war: 'Open War',
  open_genre: 'Open Genre',
};

const DAY_MS = 86400_000;

function daysSince(iso: string | null | undefined, fallback = 30): number {
  if (!iso) return fallback;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return fallback;
  return Math.max(0, (Date.now() - t) / DAY_MS);
}

function strengthOf(song: any): number {
  return ((song.wins || 0) + 0.5) / ((song.wins || 0) + (song.losses || 0) + 1);
}

function liveBattleForSong(songId: number): any {
  return db
    .prepare("SELECT id FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1")
    .get(songId, songId);
}

export function buildMatchReason(
  songA: any,
  songB: any,
  creatorA: any,
  creatorB: any,
  extra?: string,
): string {
  const parts: string[] = [];
  if (extra) parts.push(extra);
  if (songA.genre === songB.genre) parts.push(`Same genre (${songA.genre})`);
  else parts.push('Open Genre chosen by both');
  if (songA.category === songB.category) parts.push(`Same category (${songA.category})`);
  else parts.push(`Open category (${songA.category} vs ${songB.category})`);
  parts.push('Similar win record');
  const activeA = daysSince(creatorA?.last_active_at) <= 7;
  const activeB = daysSince(creatorB?.last_active_at) <= 7;
  if (activeA && activeB) parts.push('Both creators active recently');
  else if (activeA || activeB) parts.push('Active creator');
  return parts.join(' · ');
}

export function scoreMatch(songA: any, songB: any, creatorA: any, creatorB: any): { score: number; reason: string } {
  let score = 0;
  if (songA.genre === songB.genre) score += 30;
  if (songA.category === songB.category) score += 25;

  const close = 1 - Math.abs(strengthOf(songA) - strengthOf(songB));
  score += close * 35;

  const activeA = Math.exp(-daysSince(creatorA?.last_active_at) / 7);
  const activeB = Math.exp(-daysSince(creatorB?.last_active_at) / 7);
  score += (activeA + activeB) * 6;

  const freshA = Math.exp(-daysSince(songA.created_at) / 14);
  const freshB = Math.exp(-daysSince(songB.created_at) / 14);
  score += (freshA + freshB) * 4;

  // Small deterministic tie-break keeps tests repeatable.
  score += ((songA.id * 31 + songB.id * 17) % 100) / 100;

  return {
    score,
    reason: buildMatchReason(songA, songB, creatorA, creatorB),
  };
}

export function queueCompatible(mode: QueueMode, a: any, b: any): boolean {
  if (a.genre === b.genre) {
    if (mode === 'open_genre') return !!a.open_genre && !!b.open_genre;
    return true;
  }
  // Cross-genre is allowed only when both creators chose Open Genre on purpose.
  if (mode === 'quick') return false;
  return !!a.open_genre && !!b.open_genre;
}

function queueBattleTitle(mode: QueueMode, songA: any, songB: any): string {
  const sameGenre = songA.genre === songB.genre;
  if (mode === 'quick') return `${songA.genre} Battle`;
  if (mode === 'open_war') return sameGenre ? `Open War · ${songA.genre}` : 'Open War · Open Genre';
  return sameGenre ? `Open Genre · ${songA.genre}` : 'Open Genre Battle';
}

export function enterMatchmaking(userId: number, songId: number, rawMode: string, cardNumber?: unknown, rawThemeKey?: unknown): any {
  const mode = String(rawMode || 'quick') as QueueMode;
  const theme = resolveBattleTheme(rawThemeKey);
  if (!QUEUE_MODES.includes(mode)) throw new HttpError(400, 'Pick Same Genre, Open War, or Open Genre.');
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in first.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as any;
  if (!song) throw new HttpError(404, 'Song not found.');
  if (song.creator_id !== userId && user.role !== 'admin') throw new HttpError(403, 'You can only enter your own songs.');
  if (song.status !== 'active') throw new HttpError(409, 'This song is not active.');
  if (mode === 'open_genre' && !song.open_genre) {
    throw new HttpError(422, 'Open Genre mode needs an Open Genre song. Turn on Open Genre for this song first.');
  }

  const live = liveBattleForSong(song.id) as any;
  if (live) {
    return { status: 'live', battleId: live.id, battle: getBattleDetail(live.id, userId), message: 'This song is already live in a battle.' };
  }

  const existing = db.prepare("SELECT * FROM queue WHERE user_id = ? AND status = 'waiting' ORDER BY id DESC LIMIT 1").get(userId) as any;
  if (existing) {
    if (existing.song_id === song.id && existing.mode === mode) {
      const status = getQueueStatus(userId);
      return { status: 'waiting', queueId: existing.id, ...status, message: 'Your song is already in the queue.' };
    }
    throw new HttpError(409, 'You already have a song in the matchmaking queue. Cancel it first.');
  }

  // Each new creator gets one free first battle. After that, a creator pays the battle entry
  // fee before the song enters the queue. Leaving the queue before a match refunds the entry
  // in test mode, or gives the free first battle back.
  const payment = chargeBattleEntry(userId, song.id, mode, cardNumber);
  let queueId: number;
  try {
    const info = db
      .prepare("INSERT INTO queue (user_id, song_id, mode, status, created_at, payment_id, paid_cents, theme_key, theme_title) VALUES (?, ?, ?, 'waiting', ?, ?, ?, ?, ?)")
      .run(userId, song.id, mode, nowIso(), payment.id, payment.amount_cents, theme.themeKey, theme.themeTitle);
    queueId = Number(info.lastInsertRowid);
  } catch (err) {
    refundBattleEntryPayment(payment.id, 'the queue entry could not be saved');
    throw err;
  }
  broadcast('matchmaking:update', { queueId, status: 'waiting', mode }, userRoom(userId));
  runMatchmakingQueue();

  const row = db.prepare('SELECT * FROM queue WHERE id = ?').get(queueId) as any;
  if (row?.status === 'matched' && row.battle_id) {
    return {
      status: 'matched',
      queueId,
      battleId: row.battle_id,
      battle: getBattleDetail(row.battle_id, userId),
      receiptCode: payment.receipt_code,
      paymentId: payment.id,
      message:
        payment.amount_cents > 0
          ? `Match found! Your $${(payment.amount_cents / 100).toFixed(2)} battle entry was paid. Receipt ${payment.receipt_code}. Your battle is live.`
          : isProFreeEntry(payment)
            ? `Match found! One of your 4 monthly Creator Pro battles is used. Receipt ${payment.receipt_code}. Your battle is live.`
            : `Match found! Your free first battle is used. Receipt ${payment.receipt_code}. Your battle is live.`,
    };
  }
  if (row?.status !== 'waiting') {
    refundBattleEntryPayment(payment.id, 'no opponent was available right now');
    return {
      status: row?.status || 'cancelled',
      queueId,
      receiptCode: payment.receipt_code,
      message:
        payment.amount_cents > 0
          ? 'No opponent is available right now. Your battle entry was refunded.'
          : isProFreeEntry(payment)
            ? 'No opponent is available right now. Your Creator Pro monthly battle is back.'
            : 'No opponent is available right now. Your free first battle is back.',
    };
  }
  return {
    status: 'waiting',
    queueId,
    ...getQueueStatus(userId),
    receiptCode: payment.receipt_code,
    paymentId: payment.id,
    message:
      payment.amount_cents > 0
        ? `You are in the queue. Entry paid: $${(payment.amount_cents / 100).toFixed(2)}. Receipt ${payment.receipt_code}. We match you by genre, category, win record, and recent activity. Leaving the queue refunds your entry before a match.`
        : isProFreeEntry(payment)
          ? `You are in the queue with one of your 4 monthly Creator Pro battles. Receipt ${payment.receipt_code}. We match you by genre, category, win record, and recent activity. Leaving the queue before a match gives the battle back.`
          : `You are in the queue with your free first battle. Receipt ${payment.receipt_code}. We match you by genre, category, win record, and recent activity. Leaving the queue before a match gives the free battle back.`,
  };
}

export function runMatchmakingQueue(): number {
  const waiting = db
    .prepare("SELECT * FROM queue WHERE status = 'waiting' ORDER BY created_at ASC, id ASC")
    .all() as any[];
  if (waiting.length < 2) return 0;

  const processed = new Set<number>();
  const usedSongs = new Set<number>();
  let matches = 0;

  for (const rowA of waiting) {
    if (processed.has(rowA.id) || usedSongs.has(rowA.song_id)) continue;
    const songA = db.prepare('SELECT * FROM songs WHERE id = ?').get(rowA.song_id) as any;
    if (!songA || songA.status !== 'active') {
      db.prepare("UPDATE queue SET status = 'cancelled' WHERE id = ?").run(rowA.id);
      refundBattleEntryPayment(rowA.payment_id, 'the song is no longer active');
      processed.add(rowA.id);
      continue;
    }
    if (liveBattleForSong(songA.id)) {
      db.prepare("UPDATE queue SET status = 'cancelled' WHERE id = ?").run(rowA.id);
      refundBattleEntryPayment(rowA.payment_id, 'the song already entered another battle');
      processed.add(rowA.id);
      continue;
    }
    const creatorA = getUserById(rowA.user_id);

    const candidates: Array<{ row: any; song: any; creator: any; score: number; reason: string }> = [];
    for (const rowB of waiting) {
      if (rowB.id === rowA.id || processed.has(rowB.id) || usedSongs.has(rowB.song_id)) continue;
      if (rowB.mode !== rowA.mode || rowB.user_id === rowA.user_id) continue;
      const songB = db.prepare('SELECT * FROM songs WHERE id = ?').get(rowB.song_id) as any;
      if (!songB || songB.status !== 'active' || liveBattleForSong(songB.id)) continue;
      if (!queueCompatible(rowA.mode as QueueMode, songA, songB)) continue;
      if (liveBattleForSong(songA.id)) break;
      const creatorB = getUserById(rowB.user_id);
      if (!creatorB || creatorB.suspended) continue;
      const scored = scoreMatch(songA, songB, creatorA, creatorB);
      candidates.push({ row: rowB, song: songB, creator: creatorB, ...scored });
    }

    if (!candidates.length) continue;
    candidates.sort((x, y) => y.score - x.score || x.row.id - y.row.id);
    const best = candidates[0];
    const mode = rowA.mode as QueueMode;
    const sameGenre = songA.genre === best.song.genre;
    const title = queueBattleTitle(mode, songA, best.song);

    try {
      const battleId = createBattle({
        songAId: songA.id,
        songBId: best.song.id,
        mode,
        title,
        battleGenre: sameGenre ? songA.genre : null,
        matchReason: best.reason,
        openGenreUsed: !sameGenre,
        notifyCreators: true,
        notifyKind: 'match_found',
        themeKey: rowA.theme_key || best.row.theme_key || null,
        themeTitle: rowA.theme_key ? rowA.theme_title : best.row.theme_title || null,
      });
      db.prepare("UPDATE queue SET status = 'matched', battle_id = ? WHERE id IN (?, ?)").run(battleId, rowA.id, best.row.id);
      markBattleEntryMatched(rowA.payment_id, battleId);
      markBattleEntryMatched(best.row.payment_id, battleId);
      processed.add(rowA.id);
      processed.add(best.row.id);
      usedSongs.add(songA.id);
      usedSongs.add(best.song.id);
      matches += 1;
      broadcast('matchmaking:update', { queueId: rowA.id, status: 'matched', battleId, mode }, userRoom(rowA.user_id));
      broadcast('matchmaking:update', { queueId: best.row.id, status: 'matched', battleId, mode }, userRoom(best.row.user_id));
    } catch (err) {
      console.error('Matchmaking pair failed:', err);
    }
  }
  return matches;
}

export function getQueueStatus(userId: number): any {
  const waiting = db
    .prepare(
      `SELECT q.*, s.title AS song_title, s.genre AS song_genre, s.category AS song_category
       FROM queue q JOIN songs s ON s.id = q.song_id
       WHERE q.user_id = ? AND q.status = 'waiting' ORDER BY q.created_at ASC, q.id ASC`,
    )
    .all(userId) as any[];
  const totalWaiting = (db.prepare("SELECT COUNT(*) AS c FROM queue WHERE status = 'waiting'").get() as any).c;
  const entries = waiting.map((q, index) => {
    const sameMode = (
      db.prepare("SELECT COUNT(*) AS c FROM queue WHERE status = 'waiting' AND mode = ? AND created_at <= ?").get(q.mode, q.created_at) as any
    ).c;
    return {
      queueId: q.id,
      songId: q.song_id,
      songTitle: q.song_title,
      songGenre: q.song_genre,
      songCategory: q.song_category,
      mode: q.mode,
      modeLabel: QUEUE_MODE_LABELS[q.mode as QueueMode] || q.mode,
      status: q.status,
      position: sameMode,
      totalWaiting,
      createdAt: q.created_at,
    };
  });
  const recent = db
    .prepare("SELECT * FROM queue WHERE user_id = ? AND status = 'matched' AND battle_id IS NOT NULL ORDER BY id DESC LIMIT 1")
    .get(userId) as any;
  return {
    entries,
    latestMatch: recent ? { queueId: recent.id, battleId: recent.battle_id, songId: recent.song_id, mode: recent.mode, matchedAt: recent.created_at } : null,
  };
}

export function cancelQueue(userId: number, queueId?: number): { cancelled: number; refundedCents: number; freeBattleRestored: number } {
  const rows = queueId
    ? (db.prepare('SELECT * FROM queue WHERE user_id = ? AND id = ? AND status = ?').all(userId, queueId, 'waiting') as any[])
    : (db.prepare("SELECT * FROM queue WHERE user_id = ? AND status = 'waiting'").all(userId) as any[]);
  const info = queueId
    ? db.prepare("UPDATE queue SET status = 'cancelled' WHERE user_id = ? AND id = ? AND status = 'waiting'").run(userId, queueId)
    : db.prepare("UPDATE queue SET status = 'cancelled' WHERE user_id = ? AND status = 'waiting'").run(userId);
  let refundedCents = 0;
  let freeBattleRestored = 0;
  for (const row of rows) {
    if (row.payment_id) {
      const pay = db.prepare('SELECT amount_cents, status, meta FROM payments WHERE id = ?').get(row.payment_id) as any;
      const meta = pay ? parseJson<Record<string, any>>(pay.meta, {}) : {};
      if (pay && pay.status === 'paid' && (pay.amount_cents || 0) === 0 && meta.freeBattle && meta.stage === 'queued') freeBattleRestored += 1;
      refundedCents += refundBattleEntryPayment(row.payment_id, 'you left the queue before a match');
    }
  }
  return { cancelled: info.changes, refundedCents, freeBattleRestored };
}

// Immediate genre-safe match used by the Stage 1 path: picks the best free compatible song.
export function enterQuickBattle(userId: number, songId: number, rawMode: string, cardNumber?: unknown, rawThemeKey?: unknown): any {
  const mode = String(rawMode || 'quick') as QueueMode;
  const theme = resolveBattleTheme(rawThemeKey);
  if (!QUEUE_MODES.includes(mode)) throw new HttpError(400, 'Pick Same Genre, Open War, or Open Genre.');
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in first.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as any;
  if (!song) throw new HttpError(404, 'Song not found.');
  if (song.creator_id !== userId && user.role !== 'admin') throw new HttpError(403, 'You can only enter your own songs.');
  if (song.status !== 'active') throw new HttpError(409, 'This song is not active.');
  if (mode === 'open_genre' && !song.open_genre) {
    throw new HttpError(422, 'Open Genre mode needs an Open Genre song. Turn on Open Genre for this song first.');
  }
  const live = liveBattleForSong(song.id) as any;
  if (live) return { battle: getBattleDetail(live.id, userId), alreadyLive: true, status: 'live' };

  const rows = db
    .prepare(
      `SELECT s.* FROM songs s JOIN users u ON u.id = s.creator_id
       WHERE s.status = 'active' AND s.creator_id != ? AND u.suspended = 0 AND u.role != 'admin'
         AND s.id NOT IN (SELECT song_a_id FROM battles WHERE status = 'live')
         AND s.id NOT IN (SELECT song_b_id FROM battles WHERE status = 'live')`,
    )
    .all(song.creator_id) as any[];
  const candidates = rows
    .filter((c) => queueCompatible(mode, song, c))
    .map((c) => {
      const creator = getUserById(c.creator_id);
      return { song: c, creator, ...scoreMatch(song, c, user, creator) };
    })
    .sort((a, b) => b.score - a.score || a.song.id - b.song.id);
  if (!candidates.length) {
    throw new HttpError(
      409,
      mode === 'quick'
        ? `No free ${song.genre} song is available right now. Try Open War or wait in the matchmaking queue.`
        : 'No compatible free opponent is available right now. Try the matchmaking queue.',
    );
  }
  const best = candidates[0];
  const sameGenre = song.genre === best.song.genre;
  // Charge the battle entry before the battle is created. A new creator's first battle is free.
  const payment = chargeBattleEntry(userId, song.id, mode, cardNumber);
  let battleId: number;
  try {
    battleId = createBattle({
      songAId: song.id,
      songBId: best.song.id,
      mode,
      title: queueBattleTitle(mode, song, best.song),
      battleGenre: sameGenre ? song.genre : null,
      matchReason: best.reason,
      openGenreUsed: !sameGenre,
      notifyCreators: true,
      notifyKind: 'match_found',
      themeKey: theme.themeKey,
      themeTitle: theme.themeTitle,
    });
  } catch (err) {
    refundBattleEntryPayment(payment.id, 'the battle could not start');
    throw err;
  }
  markBattleEntryMatched(payment.id, battleId);
  return {
    battle: getBattleDetail(battleId, userId),
    status: 'matched',
    receiptCode: payment.receipt_code,
    paymentId: payment.id,
    message:
      payment.amount_cents > 0
        ? `Match found! Your $${(payment.amount_cents / 100).toFixed(2)} battle entry was paid. Receipt ${payment.receipt_code}. Your battle is live.`
        : isProFreeEntry(payment)
          ? `Match found! One of your 4 monthly Creator Pro battles is used. Receipt ${payment.receipt_code}. Your battle is live.`
          : `Match found! Your free first battle is used. Receipt ${payment.receipt_code}. Your battle is live.`,
  };
}

// Sends one "battle starting" notification per live battle and creator.
export function notifyBattleStarting(): number {
  const live = db
    .prepare("SELECT * FROM battles WHERE status = 'live' AND starts_at <= ? ORDER BY id DESC LIMIT 40")
    .all(nowIso()) as any[];
  let sent = 0;
  for (const b of live) {
    const link = `/battle/${b.id}`;
    const already = db.prepare("SELECT id FROM notifications WHERE kind = 'battle_starting' AND link = ? LIMIT 1").get(link);
    if (already) continue;
    const songA = db.prepare('SELECT * FROM songs WHERE id = ?').get(b.song_a_id) as any;
    const songB = db.prepare('SELECT * FROM songs WHERE id = ?').get(b.song_b_id) as any;
    if (!songA || !songB) continue;
    for (const [song, other] of [
      [songA, songB],
      [songB, songA],
    ]) {
      db.prepare(
        'INSERT INTO notifications (user_id, kind, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(
        song.creator_id,
        'battle_starting',
        'Battle starting now!',
        `"${song.title}" vs "${other.title}" is live in ${b.title || b.mode}. Listen and vote.`,
        link,
        nowIso(),
      );
      sent += 1;
    }
  }
  return sent;
}

export function pickDailyPair(genre: string): { a: any; b: any; reason: string } | null {
  const since = new Date(Date.now() - 12 * 3600_000).toISOString();
  const rows = db
    .prepare(
      `SELECT s.* FROM songs s JOIN users u ON u.id = s.creator_id
       WHERE s.status = 'active' AND s.genre = ? AND u.suspended = 0 AND u.role != 'admin'
         AND s.id NOT IN (SELECT song_a_id FROM battles WHERE status = 'live')
         AND s.id NOT IN (SELECT song_b_id FROM battles WHERE status = 'live')
         AND s.id NOT IN (
           SELECT song_a_id FROM battles WHERE mode = 'daily' AND created_at >= ?
           UNION SELECT song_b_id FROM battles WHERE mode = 'daily' AND created_at >= ?
         )
       ORDER BY s.id ASC`,
    )
    .all(genre, since, since) as any[];
  let best: { a: any; b: any; score: number; reason: string } | null = null;
  for (let i = 0; i < rows.length; i += 1) {
    for (let j = i + 1; j < rows.length; j += 1) {
      const a = rows[i];
      const b = rows[j];
      if (a.creator_id === b.creator_id) continue;
      const creatorA = getUserById(a.creator_id);
      const creatorB = getUserById(b.creator_id);
      const scored = scoreMatch(a, b, creatorA, creatorB);
      if (!best || scored.score > best.score) best = { a, b, score: scored.score, reason: scored.reason };
    }
  }
  return best;
}

// Daily Champion: one live 24-hour battle per genre, when two songs from two creators are free.
export function ensureDailyChampions(): number {
  let created = 0;
  for (const genre of GENRES) {
    const live = db
      .prepare("SELECT id FROM battles WHERE status = 'live' AND mode = 'daily' AND battle_genre = ? LIMIT 1")
      .get(genre);
    if (live) continue;
    const pair = pickDailyPair(genre);
    if (!pair) continue;
    try {
      const reason = buildMatchReason(pair.a, pair.b, getUserById(pair.a.creator_id), getUserById(pair.b.creator_id), 'Daily Champion');
      const battleId = createBattle({
        songAId: pair.a.id,
        songBId: pair.b.id,
        mode: 'daily',
        title: `Daily Champion · ${genre}`,
        endsAt: addHoursIso(24),
        battleGenre: genre,
        matchReason: reason,
        openGenreUsed: false,
        notifyCreators: true,
        notifyKind: 'match_found',
      });
      broadcast('daily:update', { genre, battleId });
      created += 1;
    } catch (err) {
      console.error(`Daily Champion creation failed for ${genre}:`, err);
    }
  }
  return created;
}
