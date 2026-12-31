import { db, nowIso, addDaysIso } from './db.ts';
import { awardWeeklyBestEar, getBestEarWeekly } from './rewards.ts';
import { centralWeekRange, previousCentralWeekRange } from './time.ts';
import { GENRES, GENRE_BLURBS, CATEGORIES, genreSlug, genreFromSlug } from './config.ts';
import { HttpError } from './errors.ts';
import { broadcast, userRoom, battleRoom } from './bus.ts';
import {
  createBattle,
  finalizeExpiredBattles,
  getBattleDetail,
  getUserById,
  isDeletedUser,
  listBattles,
  modeLabel,
  notify,
  serializeSong,
} from './engine.ts';
import { chargeBattleEntry, isProFreeEntry, markBattleEntryMatched, refundBattleEntryPayment } from './money.ts';

function liveBattleForSong(songId: number): any {
  return db
    .prepare("SELECT id FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1")
    .get(songId, songId);
}

function publicUser(user: any): any {
  if (!user || isDeletedUser(user)) return null;
  return {
    id: user.id,
    name: user.name,
    handle: user.handle,
    accentColor: user.accent_color || '#f5b942',
    avatarUrl: user.avatar_url || '',
    bio: user.bio || '',
  };
}

// A champion row shows a song title next to a creator name. While that song sits in a live
// blind battle, that link would reveal the hidden artist. Hide the champion until the battle ends.
function songInLiveBattle(songId: number | null | undefined): boolean {
  if (!songId) return false;
  return !!db
    .prepare("SELECT 1 FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1")
    .get(songId, songId);
}

// Song ids and creator ids in a live blind battle right now. Creator names, creator
// links, and category labels for these stay hidden everywhere until the battle ends.
function liveBlindSongIds(): Set<number> {
  const rows = db.prepare("SELECT song_a_id, song_b_id FROM battles WHERE status = 'live'").all() as any[];
  const ids = new Set<number>();
  for (const r of rows) {
    if (r.song_a_id) ids.add(r.song_a_id);
    if (r.song_b_id) ids.add(r.song_b_id);
  }
  return ids;
}

function liveBlindCreatorIds(): Set<number> {
  const rows = db
    .prepare(
      "SELECT DISTINCT s.creator_id AS id FROM songs s JOIN battles b ON b.song_a_id = s.id OR b.song_b_id = s.id WHERE b.status = 'live'",
    )
    .all() as any[];
  return new Set(rows.map((r) => r.id));
}

function serializeChampion(row: any): any {
  if (!row) return null;
  if (songInLiveBattle(row.song_id)) return null;
  const user = getUserById(row.user_id);
  if (!user || isDeletedUser(user)) return null;
  const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(row.song_id) as any;
  return {
    id: row.id,
    genre: row.genre,
    userId: row.user_id,
    userName: user?.name || 'Champion',
    userHandle: user?.handle || '',
    accentColor: user?.accent_color || '#f5b942',
    songId: row.song_id,
    songTitle: song?.title || 'Winning song',
    battleId: row.battle_id,
    beltUntil: row.belt_until,
    crownedAt: row.created_at,
    isCurrent: !!row.belt_until && row.belt_until > nowIso(),
  };
}

function latestChampionRow(genre: string): any {
  return db
    .prepare("SELECT * FROM champions WHERE genre = ? AND source = 'daily' ORDER BY created_at DESC, id DESC LIMIT 1")
    .get(genre);
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
export function listNotifications(userId: number): any {
  const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(userId) as any[];
  const unread = (db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read = 0').get(userId) as any).c;
  return {
    items: rows.map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body,
      link: n.link,
      read: !!n.read,
      createdAt: n.created_at,
    })),
    unread,
  };
}

export function markNotificationRead(userId: number, id: number): boolean {
  const info = db.prepare('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?').run(id, userId);
  return info.changes > 0;
}

export function markAllNotificationsRead(userId: number): number {
  return db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0').run(userId).changes;
}

// ---------------------------------------------------------------------------
// Follows
// ---------------------------------------------------------------------------
export function toggleFollow(userId: number, creatorId: number): any {
  if (userId === creatorId) throw new HttpError(400, 'You cannot follow yourself.');
  const creator = getUserById(creatorId);
  if (!creator || (creator.role !== 'creator' && creator.role !== 'admin')) throw new HttpError(404, 'Creator not found.');
  const existing = db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND creator_id = ?').get(userId, creatorId);
  let following: boolean;
  if (existing) {
    db.prepare('DELETE FROM follows WHERE follower_id = ? AND creator_id = ?').run(userId, creatorId);
    following = false;
  } else {
    db.prepare('INSERT INTO follows (follower_id, creator_id, created_at) VALUES (?, ?, ?)').run(userId, creatorId, nowIso());
    following = true;
    const follower = getUserById(userId);
    notify(creatorId, 'new_follower', 'New follower', `${follower?.name || 'A fan'} is now following you.`, `/u/${userId}`);
  }
  const followers = (db.prepare('SELECT COUNT(*) AS c FROM follows WHERE creator_id = ?').get(creatorId) as any).c;
  return { following, followers };
}

// ---------------------------------------------------------------------------
// Challenges and rematches
// ---------------------------------------------------------------------------
function challengeGenreAllowed(songA: any, songB: any): boolean {
  return songA.genre === songB.genre || (!!songA.open_genre && !!songB.open_genre);
}

function serializeChallenge(row: any, viewerId: number | null): any {
  const challenger = getUserById(row.challenger_id);
  const challenged = getUserById(row.challenged_id);
  const challengerSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(row.challenger_song_id) as any;
  const challengedSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(row.challenged_song_id) as any;
  const sameGenre = !!challengerSong && !!challengedSong && challengerSong.genre === challengedSong.genre;
  const bothOpenGenre = !!challengerSong?.open_genre && !!challengedSong?.open_genre;
  const expired = row.status === 'pending' && row.expires_at <= nowIso();
  return {
    id: row.id,
    kind: row.kind,
    status: expired ? 'expired' : row.status,
    message: row.message || '',
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    resolvedAt: row.resolved_at,
    battleId: row.battle_id,
    acceptedBattleId: row.accepted_battle_id,
    challenger: publicUser(challenger),
    challenged: publicUser(challenged),
    challengerSong: challengerSong ? serializeSong(challengerSong, challenger) : null,
    challengedSong: challengedSong ? serializeSong(challengedSong, challenged) : null,
    genreRule: { sameGenre, bothOpenGenre, allowed: sameGenre || bothOpenGenre },
    canRespond: !!viewerId && viewerId === row.challenged_id && row.status === 'pending' && !expired,
    canCancel: !!viewerId && viewerId === row.challenger_id && row.status === 'pending' && !expired,
  };
}

export function createChallenge(userId: number, input: any): any {
  const challengedId = Number(input?.challengedId);
  const challengerSongId = Number(input?.challengerSongId);
  const challengedSongId = Number(input?.challengedSongId);
  const message = String(input?.message || '').trim().slice(0, 240);
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in first.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  if (!Number.isFinite(challengedId) || !Number.isFinite(challengerSongId) || !Number.isFinite(challengedSongId)) {
    throw new HttpError(400, 'Pick a creator and one song from each creator.');
  }
  if (challengedId === userId) throw new HttpError(400, 'You cannot challenge yourself.');
  const challenged = getUserById(challengedId);
  if (!challenged || challenged.suspended) throw new HttpError(404, 'Creator not found.');
  const challengerSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(challengerSongId) as any;
  const challengedSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(challengedSongId) as any;
  if (!challengerSong || challengerSong.creator_id !== userId) throw new HttpError(403, 'Pick one of your own songs.');
  if (!challengedSong || challengedSong.creator_id !== challengedId) throw new HttpError(400, 'Pick a song from the creator you want to challenge.');
  if (challengerSong.status !== 'active' || challengedSong.status !== 'active') throw new HttpError(409, 'Both songs must be active.');
  if (liveBattleForSong(challengerSong.id)) throw new HttpError(409, 'Your song is already in a live battle.');
  if (liveBattleForSong(challengedSong.id)) throw new HttpError(409, 'That song is already in a live battle.');
  if (!challengeGenreAllowed(challengerSong, challengedSong)) {
    throw new HttpError(
      422,
      `Genre rule: ${challengerSong.genre} and ${challengedSong.genre} can only battle if both songs choose Open Genre.`,
    );
  }
  const duplicate = db
    .prepare(
      `SELECT id FROM challenges WHERE kind = 'challenge' AND status = 'pending'
       AND ((challenger_id = ? AND challenged_id = ?) OR (challenger_id = ? AND challenged_id = ?)) LIMIT 1`,
    )
    .get(userId, challengedId, challengedId, userId) as any;
  if (duplicate) throw new HttpError(409, 'A challenge between these creators is already pending.');

  const now = nowIso();
  const info = db
    .prepare(
      `INSERT INTO challenges
        (kind, challenger_id, challenged_id, challenger_song_id, challenged_song_id, status, message, created_at, expires_at)
       VALUES ('challenge', ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    )
    .run(userId, challengedId, challengerSong.id, challengedSong.id, message, now, addDaysIso(3));
  const id = Number(info.lastInsertRowid);
  notify(
    challengedId,
    'challenge_received',
    'New challenge received!',
    `${user.name} challenged "${challengedSong.title}" with "${challengerSong.title}". Accept or decline in Challenges.`,
    '/challenges',
  );
  broadcast('challenge:update', { challengeId: id, event: 'new' }, userRoom(challengedId));
  return { challenge: serializeChallenge(db.prepare('SELECT * FROM challenges WHERE id = ?').get(id), userId) };
}

export function listChallenges(userId: number): any {
  const rows = db
    .prepare('SELECT * FROM challenges WHERE challenger_id = ? OR challenged_id = ? ORDER BY id DESC LIMIT 80')
    .all(userId, userId) as any[];
  const incoming: any[] = [];
  const outgoing: any[] = [];
  const history: any[] = [];
  for (const row of rows) {
    const out = serializeChallenge(row, userId);
    if (out.status === 'pending') {
      if (row.challenged_id === userId) incoming.push(out);
      else outgoing.push(out);
    } else {
      history.push(out);
    }
  }
  return { incoming, outgoing, history, counts: { incoming: incoming.length, outgoing: outgoing.length } };
}

export function respondToChallenge(challengeId: number, userId: number, rawAction: string, cardNumber?: unknown): any {
  const action = String(rawAction || '');
  if (!['accept', 'decline'].includes(action)) throw new HttpError(400, 'Action must be accept or decline.');
  const row = db.prepare('SELECT * FROM challenges WHERE id = ?').get(challengeId) as any;
  if (!row) throw new HttpError(404, 'Challenge not found.');
  if (row.challenged_id !== userId) throw new HttpError(403, 'Only the challenged creator can respond.');
  if (row.status !== 'pending') throw new HttpError(409, `This request is already ${row.status}.`);
  if (row.expires_at <= nowIso()) {
    db.prepare("UPDATE challenges SET status = 'expired', resolved_at = ? WHERE id = ?").run(nowIso(), row.id);
    throw new HttpError(409, 'This request has expired.');
  }

  const challenger = getUserById(row.challenger_id);
  const challenged = getUserById(row.challenged_id);
  const challengerSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(row.challenger_song_id) as any;
  const challengedSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(row.challenged_song_id) as any;
  if (!challenger || !challenged || !challengerSong || !challengedSong) throw new HttpError(404, 'Challenge songs not found.');

  if (action === 'decline') {
    db.prepare("UPDATE challenges SET status = 'declined', resolved_at = ? WHERE id = ?").run(nowIso(), row.id);
    const isRematch = row.kind === 'rematch';
    notify(
      row.challenger_id,
      isRematch ? 'rematch_declined' : 'challenge_declined',
      isRematch ? 'Rematch declined' : 'Challenge declined',
      isRematch
        ? `${challenged.name} declined the rematch for "${challengerSong.title}".`
        : `${challenged.name} declined your challenge for "${challengerSong.title}".`,
      isRematch ? `/battle/${row.battle_id}` : '/challenges',
    );
    broadcast('challenge:update', { challengeId: row.id, event: 'declined' }, userRoom(row.challenger_id));
    return { challenge: serializeChallenge(db.prepare('SELECT * FROM challenges WHERE id = ?').get(row.id), userId), battle: null };
  }

  if (challengerSong.status !== 'active' || challengedSong.status !== 'active') {
    throw new HttpError(409, 'Both songs must be active to accept this request.');
  }
  if (liveBattleForSong(challengerSong.id)) throw new HttpError(409, 'The challenger song is already in a live battle.');
  if (liveBattleForSong(challengedSong.id)) throw new HttpError(409, 'The challenged song is already in a live battle.');

  const sameGenre = challengerSong.genre === challengedSong.genre;
  const bothOpenGenre = !!challengerSong.open_genre && !!challengedSong.open_genre;
  const isRematch = row.kind === 'rematch';
  if (!isRematch && !sameGenre && !bothOpenGenre) {
    throw new HttpError(422, 'Genre rule: cross-genre challenges need Open Genre chosen by both creators.');
  }

  let mode = isRematch ? 'rematch' : 'challenge';
  let title: string;
  let battleGenre: string | null;
  let matchReason: string;
  let rematchOf: number | null = null;
  if (isRematch) {
    const original = row.battle_id ? (db.prepare('SELECT * FROM battles WHERE id = ?').get(row.battle_id) as any) : null;
    rematchOf = row.battle_id || null;
    battleGenre = original?.battle_genre || (sameGenre ? challengerSong.genre : null);
    title = `${modeLabel(original?.mode || 'quick')} Rematch`;
    matchReason = `Rematch accepted · ${sameGenre ? `Same genre (${challengerSong.genre})` : 'Open Genre chosen by both'}`;
  } else {
    battleGenre = sameGenre ? challengerSong.genre : null;
    title = sameGenre ? `${challengerSong.genre} Challenge` : 'Open Genre Challenge';
    matchReason = sameGenre
      ? `${challenger.name} challenged ${challenged.name} · Same genre (${challengerSong.genre})`
      : `${challenger.name} challenged ${challenged.name} · Open Genre chosen by both`;
  }

  // The creator who accepts pays the battle entry. A new creator's first battle is free.
  const payment = chargeBattleEntry(userId, challengedSong.id, mode, cardNumber);
  let battleId: number;
  try {
    battleId = createBattle({
      songAId: challengerSong.id,
      songBId: challengedSong.id,
      mode,
      title,
      battleGenre,
      matchReason,
      rematchOf,
      openGenreUsed: !sameGenre,
      notifyCreators: false,
    });
  } catch (err) {
    refundBattleEntryPayment(payment.id, 'the battle could not start');
    throw err;
  }
  markBattleEntryMatched(payment.id, battleId);
  db.prepare(
    "UPDATE challenges SET status = 'accepted', resolved_at = ?, accepted_battle_id = ? WHERE id = ?",
  ).run(nowIso(), battleId, row.id);

  notify(
    row.challenger_id,
    isRematch ? 'rematch_accepted' : 'challenge_accepted',
    isRematch ? 'Rematch accepted!' : 'Challenge accepted!',
    `${challenged.name} accepted. "${challengerSong.title}" vs "${challengedSong.title}" is live now.`,
    `/battle/${battleId}`,
  );
  notify(
    row.challenged_id,
    'match_found',
    'Match found!',
    `Your battle "${challengerSong.title}" vs "${challengedSong.title}" is live now.`,
    `/battle/${battleId}`,
  );
  broadcast('challenge:update', { challengeId: row.id, event: 'accepted', battleId }, userRoom(row.challenger_id));
  broadcast('challenge:update', { challengeId: row.id, event: 'accepted', battleId }, userRoom(row.challenged_id));
  return {
    challenge: serializeChallenge(db.prepare('SELECT * FROM challenges WHERE id = ?').get(row.id), userId),
    battle: getBattleDetail(battleId, userId),
    receiptCode: payment.receipt_code,
    paymentId: payment.id,
    message:
      payment.amount_cents > 0
        ? `Battle entry paid: $${(payment.amount_cents / 100).toFixed(2)}. Receipt ${payment.receipt_code}. Battle is live.`
        : isProFreeEntry(payment)
          ? `One of your 4 monthly Creator Pro battles is used. Receipt ${payment.receipt_code}. Battle is live.`
          : `Your free first battle is used. Receipt ${payment.receipt_code}. Battle is live.`,
  };
}

export function expireChallenges(): number {
  const due = db.prepare("SELECT id, kind, challenger_id FROM challenges WHERE status = 'pending' AND expires_at <= ?").all(nowIso()) as any[];
  for (const c of due) {
    db.prepare("UPDATE challenges SET status = 'expired', resolved_at = ? WHERE id = ?").run(nowIso(), c.id);
    notify(c.challenger_id, 'challenge_expired', 'Request expired', c.kind === 'rematch' ? 'Your rematch request expired.' : 'Your challenge expired.', c.kind === 'rematch' ? '/challenges' : '/challenges');
  }
  return due.length;
}

// ---------------------------------------------------------------------------
// Song battle history
// ---------------------------------------------------------------------------
export function getSongHistory(songId: number, limit = 12): any[] {
  const rows = db
    .prepare(
      `SELECT id FROM battles WHERE (song_a_id = ? OR song_b_id = ?) AND status IN ('live', 'finished')
       ORDER BY COALESCE(finished_at, starts_at) DESC, id DESC LIMIT ?`,
    )
    .all(songId, songId, Math.min(Math.max(limit, 1), 30)) as any[];
  return rows.map((row) => {
    const b = getBattleDetail(row.id, null, { skipFinalize: true });
    const isA = b.songA.id === songId;
    const opponent = isA ? b.songB : b.songA;
    const won = b.status === 'finished' ? b.winnerSongId === songId : null;
    return {
      id: b.id,
      mode: b.mode,
      modeLabel: b.modeLabel,
      title: b.title,
      status: b.status,
      battleGenre: b.battleGenre,
      openGenreUsed: b.openGenreUsed,
      matchReason: b.matchReason,
      startsAt: b.startsAt,
      endsAt: b.endsAt,
      finishedAt: b.finishedAt,
      opponent: { id: opponent.id, title: opponent.title, genre: opponent.genre, coverUrl: opponent.coverUrl, creator: opponent.creator || null },
      myScore: b.score ? (isA ? b.score.a : b.score.b) : null,
      opponentScore: b.score ? (isA ? b.score.b : b.score.a) : null,
      won,
      isLive: b.status === 'live',
    };
  });
}

// ---------------------------------------------------------------------------
// Leaderboards
// ---------------------------------------------------------------------------
function buildLeaders(finished: any[], opts: { genre?: string | null; category?: string | null; limit: number }): any[] {
  const stats = new Map<number, { userId: number; wins: number; losses: number; score: number; titles: number }>();
  const ensure = (userId: number) => {
    let s = stats.get(userId);
    if (!s) {
      s = { userId, wins: 0, losses: 0, score: 0, titles: 0 };
      stats.set(userId, s);
    }
    return s;
  };
  for (const b of finished) {
    const sides = [
      { creator: b.a_creator, songGenre: b.a_genre, songCategory: b.a_category, won: b.winner_song_id === b.song_a_id },
      { creator: b.b_creator, songGenre: b.b_genre, songCategory: b.b_category, won: b.winner_song_id === b.song_b_id },
    ];
    for (const side of sides) {
      if (opts.genre) {
        const inGenre = side.songGenre === opts.genre || b.battle_genre === opts.genre;
        if (!inGenre) continue;
      }
      if (opts.category && side.songCategory !== opts.category) continue;
      const s = ensure(side.creator);
      if (side.won) {
        s.wins += 1;
        s.score += 50;
      } else {
        s.losses += 1;
        s.score += 10;
      }
    }
  }
  const titleRows = (
    opts.genre
      ? db.prepare('SELECT user_id, genre, category, COUNT(*) AS c FROM champions WHERE genre = ? GROUP BY user_id').all(opts.genre)
      : db.prepare('SELECT user_id, genre, category, COUNT(*) AS c FROM champions GROUP BY user_id').all()
  ) as any[];
  for (const t of titleRows) {
    if (opts.category && t.category !== opts.category) continue;
    ensure(t.user_id).titles += t.c;
    ensure(t.user_id).score += 100 * t.c;
  }
  return [...stats.values()]
    .filter((s) => s.wins + s.losses + s.titles > 0)
    .sort((a, b) => b.score - a.score || b.wins - a.wins || a.userId - b.userId)
    .map((s) => ({ s, user: getUserById(s.userId) }))
    // Admin accounts run the site. They stay off public creator lists.
    .filter(({ user }) => !!user && user.role !== 'admin' && !isDeletedUser(user))
    .slice(0, opts.limit)
    .map(({ s, user }, index) => ({
      rank: index + 1,
      userId: s.userId,
      name: user?.name || 'Creator',
      handle: user?.handle || '',
      accentColor: user?.accent_color || '#f5b942',
      avatarUrl: user?.avatar_url || '',
      wins: s.wins,
      losses: s.losses,
      score: s.score,
      championTitles: s.titles,
    }));
}

export function getLeaderboards(input: { genre?: string | null; category?: string | null; limit?: number } = {}): any {
  finalizeExpiredBattles();
  const limit = Math.min(Math.max(Number(input.limit) || 10, 1), 50);
  const genre = input.genre && (GENRES as readonly string[]).includes(input.genre) ? input.genre : null;
  const category = input.category && (CATEGORIES as readonly string[]).includes(input.category) ? input.category : null;
  const finished = db
    .prepare(
      `SELECT b.id, b.winner_song_id, b.song_a_id, b.song_b_id, b.battle_genre,
              sa.creator_id AS a_creator, sa.genre AS a_genre, sa.category AS a_category,
              sb.creator_id AS b_creator, sb.genre AS b_genre, sb.category AS b_category
       FROM battles b JOIN songs sa ON sa.id = b.song_a_id JOIN songs sb ON sb.id = b.song_b_id
       WHERE b.status = 'finished'`,
    )
    .all() as any[];

  const genreLeaders = buildLeaders(finished, { genre, category, limit });
  const categoryLeaders = buildLeaders(finished, { genre: null, category, limit });

  const topVoters = (
    db
      .prepare(
        `SELECT u.id, u.name, u.handle, u.accent_color, u.avatar_url, u.voter_points,
                (SELECT COUNT(*) FROM votes v WHERE v.user_id = u.id) AS votes_cast,
                (SELECT COUNT(*) FROM predictions p WHERE p.user_id = u.id AND p.correct = 1) AS correct_calls
         FROM users u
         WHERE u.role != 'admin' AND u.suspended = 0 AND u.email NOT LIKE '%@deleted.invalid'
           AND (u.voter_points > 0 OR EXISTS (SELECT 1 FROM votes v WHERE v.user_id = u.id))
         ORDER BY u.voter_points DESC, votes_cast DESC, u.id ASC LIMIT ?`,
      )
      .all(limit) as any[]
  ).map((u, i) => ({
    rank: i + 1,
    userId: u.id,
    name: u.name,
    handle: u.handle,
    accentColor: u.accent_color || '#f5b942',
    avatarUrl: u.avatar_url || '',
    voterPoints: u.voter_points || 0,
    votesCast: u.votes_cast || 0,
    correctCalls: u.correct_calls || 0,
  }));

  const bestEars = (
    db
      .prepare(
        `SELECT u.id, u.name, u.handle, u.accent_color, u.avatar_url, u.best_ear_points, u.best_ear_correct, u.best_ear_total
         FROM users u WHERE u.role != 'admin' AND u.suspended = 0 AND u.email NOT LIKE '%@deleted.invalid' AND u.best_ear_total > 0
         ORDER BY u.best_ear_points DESC, (CAST(u.best_ear_correct AS REAL) / u.best_ear_total) DESC, u.id ASC LIMIT ?`,
      )
      .all(limit) as any[]
  ).map((u, i) => ({
    rank: i + 1,
    userId: u.id,
    name: u.name,
    handle: u.handle,
    accentColor: u.accent_color || '#f5b942',
    avatarUrl: u.avatar_url || '',
    bestEarPoints: u.best_ear_points || 0,
    correct: u.best_ear_correct || 0,
    total: u.best_ear_total || 0,
    accuracy: u.best_ear_total ? Math.round((u.best_ear_correct / u.best_ear_total) * 100) : 0,
  }));

  // Best Ear weekly board (Monday 00:00 Central to Monday 00:00 Central) plus the all-time board above.
  awardWeeklyBestEar();
  const week = centralWeekRange();
  const prevWeek = previousCentralWeekRange();
  const bestEarsWeekly = getBestEarWeekly(week.startIso, week.endIso, limit);
  const weeklyWinnerRow = db.prepare('SELECT * FROM weekly_best_ear WHERE week_start = ?').get(prevWeek.key) as any;
  const weeklyWinnerUser = weeklyWinnerRow
    ? (db.prepare('SELECT id, name, handle, suspended, email FROM users WHERE id = ?').get(weeklyWinnerRow.user_id) as any)
    : null;
  const weeklyWinner = weeklyWinnerRow && weeklyWinnerUser && !weeklyWinnerUser.suspended && !isDeletedUser(weeklyWinnerUser)
    ? {
        week: weeklyWinnerRow.week_start,
        userId: weeklyWinnerRow.user_id,
        name: weeklyWinnerUser.name,
        handle: weeklyWinnerUser.handle,
        points: weeklyWinnerRow.points,
        correct: weeklyWinnerRow.correct,
        total: weeklyWinnerRow.total,
        badge: 'Best Ear of the Week',
      }
    : null;

  const genreSummaries = (GENRES as readonly string[]).map((g) => {
    const leaders = buildLeaders(finished, { genre: g, category: null, limit: 1 });
    const champ = serializeChampion(latestChampionRow(g));
    return { genre: g, slug: genreSlug(g), topCreator: leaders[0] || null, champion: champ };
  });

  return {
    genre,
    category,
    genres: GENRES,
    categories: CATEGORIES,
    genreLeaders,
    categoryLeaders,
    genreSummaries,
    topVoters,
    bestEars,
    bestEarsWeekly,
    bestEarWeek: { key: week.key, start: week.startIso, end: week.endIso, resetsLabel: 'Monday 12:00 AM Central' },
    weeklyWinner,
    updatedAt: nowIso(),
  };
}

// ---------------------------------------------------------------------------
// Genre pages
// ---------------------------------------------------------------------------
export function getGenresOverview(): any {
  finalizeExpiredBattles();
  const now = nowIso();
  const blindCreators = liveBlindCreatorIds();
  const genres = (GENRES as readonly string[]).map((genre) => {
    const slug = genreSlug(genre);
    const liveDaily = db
      .prepare("SELECT id FROM battles WHERE status = 'live' AND mode = 'daily' AND battle_genre = ? ORDER BY id DESC LIMIT 1")
      .get(genre) as any;
    const champRow = latestChampionRow(genre);
    const champion = serializeChampion(champRow);
    const liveCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM battles b WHERE b.status = 'live'
           AND EXISTS (SELECT 1 FROM songs s WHERE s.id IN (b.song_a_id, b.song_b_id) AND s.genre = ?)`,
        )
        .get(genre) as any
    ).c;
    const finishedCount = (
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM battles b WHERE b.status = 'finished'
           AND EXISTS (SELECT 1 FROM songs s WHERE s.id IN (b.song_a_id, b.song_b_id) AND s.genre = ?)`,
        )
        .get(genre) as any
    ).c;
    const songsCount = (db.prepare("SELECT COUNT(*) AS c FROM songs WHERE status = 'active' AND genre = ?").get(genre) as any).c;
    const creatorsCount = (
      db
        .prepare(
          "SELECT COUNT(DISTINCT s.creator_id) AS c FROM songs s JOIN users u ON u.id = s.creator_id WHERE s.status = 'active' AND s.genre = ? AND u.role != 'admin' AND u.suspended = 0",
        )
        .get(genre) as any
    ).c;
    const top = getLeaderboards({ genre, limit: 1 });
    return {
      genre,
      slug,
      blurb: GENRE_BLURBS[genre] || '',
      dailyBattleId: liveDaily?.id || null,
      champion,
      championHidden: !!champRow && !champion,
      topCreator: top.genreLeaders[0] && !blindCreators.has(top.genreLeaders[0].userId) ? top.genreLeaders[0] : null,
      stats: { liveBattles: liveCount, finishedBattles: finishedCount, songs: songsCount, creators: creatorsCount },
      updatedAt: now,
    };
  });
  return { genres };
}

export function getGenrePage(rawSlug: string): any {
  finalizeExpiredBattles();
  const decoded = decodeURIComponent(rawSlug);
  const genre = genreFromSlug(rawSlug) || ((GENRES as readonly string[]).includes(decoded) ? decoded : null);
  if (!genre) throw new HttpError(404, 'Genre not found.');
  const slug = genreSlug(genre);

  const liveAll = listBattles({ status: 'live', genre, limit: 30 });
  const daily = liveAll.find((b) => b.mode === 'daily' && b.battleGenre === genre) || liveAll.find((b) => b.mode === 'daily') || null;
  const liveBattles = liveAll.filter((b) => b.id !== daily?.id);
  const finishedAll = listBattles({ status: 'finished', genre, limit: 40 });
  const finishedBattles = finishedAll.filter((b) => b.mode !== 'daily').slice(0, 12);

  // Songs in a live blind battle keep their category and creator hidden on this page too.
  // Artists in a live battle also hide on every song they have here, so the page cannot
  // reveal who is in the battle. The creator board and champion history hide them as well.
  const blindSongs = liveBlindSongIds();
  const blindCreators = liveBlindCreatorIds();
  const topSongs = (
    db
      .prepare(
        "SELECT * FROM songs WHERE status = 'active' AND genre = ? ORDER BY wins DESC, votes_total DESC, plays DESC, id DESC LIMIT 8",
      )
      .all(genre) as any[]
  ).map((s) => {
    const out = serializeSong(s, getUserById(s.creator_id));
    if (blindSongs.has(s.id) || blindCreators.has(s.creator_id)) {
      return { ...out, category: null, creator: null, creatorId: null, storeActive: false, storePriceCents: null };
    }
    return out;
  });

  const championRow = latestChampionRow(genre);
  const champion = serializeChampion(championRow);
  const championRows = db
    .prepare("SELECT * FROM champions WHERE genre = ? AND source = 'daily' ORDER BY created_at DESC, id DESC LIMIT 10")
    .all(genre) as any[];
  const board = getLeaderboards({ genre, limit: 8 });
  const songsCount = (db.prepare("SELECT COUNT(*) AS c FROM songs WHERE status = 'active' AND genre = ?").get(genre) as any).c;
  const creatorsCount = (
    db
      .prepare(
        "SELECT COUNT(DISTINCT s.creator_id) AS c FROM songs s JOIN users u ON u.id = s.creator_id WHERE s.status = 'active' AND s.genre = ? AND u.role != 'admin' AND u.suspended = 0",
      )
      .get(genre) as any
  ).c;

  return {
    genre,
    slug,
    blurb: GENRE_BLURBS[genre] || '',
    stats: { songs: songsCount, creators: creatorsCount, liveBattles: liveAll.length, finishedBattles: finishedAll.length },
    daily: { battle: daily, champion, championHidden: !!championRow && !champion },
    champions: championRows.map(serializeChampion).filter((c) => c && !blindCreators.has(c.userId)),
    liveBattles,
    finishedBattles,
    topSongs,
    topCreators: board.genreLeaders.filter((l: any) => !blindCreators.has(l.userId)),
    updatedAt: nowIso(),
  };
}

export { challengeGenreAllowed, publicUser, latestChampionRow, serializeChampion };
export { battleRoom };
