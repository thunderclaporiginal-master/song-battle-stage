import { db, nowIso, addDaysIso, addHoursIso, addMinutesIso } from './db.ts';
import { broadcast, battleRoom, userRoom } from './bus.ts';
import { CATEGORIES, GENRES, LISTEN_SECONDS_REQUIRED } from './config.ts';
import { HttpError } from './errors.ts';
import { runBattleFinalizedHook } from './hooks.ts';
import { runNoticeDeliverHook } from './noticebus.ts';
import { awardBadges, canSaveStreak, effectiveVoteStreak, getRewards, grantThemeBadge, savableStreak, touchVoteStreak, updateCallStreak, votedToday } from './rewards.ts';
import { publicLyrics } from '../shared/lyrics.ts';

// Tournament fairness rules. Keep these in sync with src/ruleCopy.ts.
export const PAID_TOURNAMENT_MIN_VOTES = 10;
export const PAID_TOURNAMENT_CANCEL_LOW_VOTES =
  'Tournament battle needs at least 10 valid votes. Voting extended one time and still had fewer than 10 valid votes. This matchup is cancelled and both entries are removed. Both creators must enter again with the same song to rerun the matchup.';
// Tournament ties play one free replay. Keep this in sync with src/ruleCopy.ts.
export const TOURNAMENT_REPLAY_NOTE =
  'This tournament battle ended in a draw. The same two songs play one free replay with fresh votes. A tournament replay needs at least 10 valid votes. If the replay ends with fewer than 10 valid votes, voting extends one time for the same length as the original voting window. If the replay is tied or still has fewer than 10 valid votes after that extension, the song with more total valid votes across both rounds advances, as long as the total reaches 10. In the final, if the replay is still undecided, the combined champion and runner-up prizes are split equally.';

export const MODE_LABELS: Record<string, string> = {
  quick: 'Same Genre Battle',
  daily: 'Daily Champion',
  open_war: 'Open War',
  open_genre: 'Open Genre',
  genre_war: 'Genre War',
  category_war: 'Category War',
  challenge: 'Challenge',
  rematch: 'Rematch',
  room: 'Room Battle',
  bracket: '8 Song Bracket',
  weekend: 'Weekend Tournament',
  finals: 'Finals Night',
  featured: 'Featured Battle',
};

const BATTLE_MINUTES: Record<string, number> = {
  quick: 5,
  daily: 1440,
  open_war: 8,
  open_genre: 8,
  genre_war: 10,
  category_war: 10,
  challenge: 15,
  rematch: 10,
  room: 15,
  bracket: 20,
  weekend: 30,
  finals: 45,
  featured: 15,
};

export function modeLabel(mode: string): string {
  return MODE_LABELS[mode] || 'Battle';
}

export function isPro(user: any): boolean {
  if (!user) return false;
  // Admin accounts only run the site. They do not get Creator Pro as a plan.
  return user.plan === 'pro' && (!user.plan_renews_at || user.plan_renews_at > nowIso());
}

export function isStoreActive(user: any): boolean {
  if (!user) return false;
  // Artist Store is a paid creator add-on, not an admin tool.
  return !!user.store_until && user.store_until > nowIso();
}

export function isFanPass(user: any): boolean {
  if (!user) return false;
  return !!user.fan_pass_until && user.fan_pass_until > nowIso();
}

export function getUserById(id: number): any {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

export function getUserByEmail(email: string): any {
  return db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)').get(email);
}

// Deleted accounts keep only an anonymized row for records. They never appear in public data.
export function isDeletedUser(user: any): boolean {
  if (!user) return false;
  return String(user.email || '').toLowerCase().endsWith('@deleted.invalid') || user.suspended_reason === 'Account deleted by admin.';
}

export function safeUser(user: any, self = false): any {
  if (!user || isDeletedUser(user)) return null;
  const followers = (db.prepare('SELECT COUNT(*) AS c FROM follows WHERE creator_id = ?').get(user.id) as any).c;
  const songsCount = (db.prepare("SELECT COUNT(*) AS c FROM songs WHERE creator_id = ? AND status = 'active'").get(user.id) as any).c;
  const pro = isPro(user);
  const pass = isFanPass(user);
  const base: any = {
    id: user.id,
    name: user.name,
    handle: user.handle,
    role: user.role,
    bio: user.bio || '',
    tagline: user.tagline || '',
    accentColor: user.accent_color || '#f5b942',
    avatarUrl: user.avatar_url || '',
    verified: pro,
    // Public PRO and PASS badges only. Plan details stay private.
    publicBadges: { pro, pass },
    points: user.points || 0,
    voterPoints: user.voter_points || 0,
    bestEarPoints: user.best_ear_points || 0,
    bestEarCorrect: user.best_ear_correct || 0,
    bestEarTotal: user.best_ear_total || 0,
    voteStreak: effectiveVoteStreak(user),
    voteStreakBest: user.vote_streak_best || 0,
    callStreak: user.call_streak || 0,
    callStreakBest: user.call_streak_best || 0,
    votedToday: votedToday(user),
    beltUntil: user.belt_until && user.belt_until > nowIso() ? user.belt_until : null,
    followers,
    songsCount,
    createdAt: user.created_at,
  };
  if (self) {
    base.plan = pro ? 'pro' : 'free';
    base.isPro = pro;
    base.storeActive = isStoreActive(user);
    base.hasFanPass = pass;
    base.fanPassUntil = pass ? user.fan_pass_until : null;
    base.canSaveStreak = canSaveStreak(user);
    base.savableStreak = savableStreak(user);
    base.streakSavedFor = user.streak_saved_for || null;
    base.totalEarningsCents = user.total_earnings_cents || 0;
    base.email = user.email;
    base.emailVerified = !!user.email_verified_at;
    base.walletCents = user.wallet_cents || 0;
    base.planRenewsAt = user.plan_renews_at || null;
    base.storeUntil = user.store_until || null;
    base.payoutsEnabled = !!user.payouts_enabled;
    base.processorConnected = !!user.processor_account_id;
    base.muteUntil = user.mute_until && user.mute_until > nowIso() ? user.mute_until : null;
    base.suspended = !!user.suspended;
    base.suspendedReason = user.suspended_reason || null;
  }
  return base;
}

export function notify(userId: number, kind: string, title: string, body: string, link = ''): void {
  const info = db
    .prepare('INSERT INTO notifications (user_id, kind, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, kind, title, body, link, nowIso());
  broadcast('notification:new', { id: info.lastInsertRowid, kind, title, body, link, createdAt: nowIso() }, userRoom(userId));
  runNoticeDeliverHook(userId, { kind, title, body, link });
}

export function serializeSong(song: any, creator?: any, includeCreator = true): any {
  const out: any = {
    id: song.id,
    title: song.title,
    genre: song.genre,
    category: song.category,
    coverUrl: song.cover_url || null,
    audioUrl: song.audio_url,
    lyrics: publicLyrics(song.lyrics || ''),
    explicit: !!song.explicit,
    durationSec: song.duration_sec,
    plays: song.plays || 0,
    votesTotal: song.votes_total || 0,
    wins: song.wins || 0,
    losses: song.losses || 0,
    status: song.status,
    hookStartSec: Number(song.hook_start_sec) || 0,
    openGenre: !!song.open_genre,
    storeActive: song.status === 'active' && !!song.store_active,
    storePriceCents: song.store_price_cents || null,
    isPromoted: !!song.is_promoted && (!song.promoted_until || song.promoted_until > nowIso()),
    promotedUntil: song.promoted_until || null,
    primeTime: !!song.prime_time,
    createdAt: song.created_at,
  };
  if (includeCreator) {
    out.creatorId = isDeletedUser(creator) ? null : song.creator_id;
    if (creator) out.creator = safeUser(creator);
  }
  return out;
}

// Blind battles hide creator names and category labels. Keep the match note blind too.
function blindMatchReason(reason: string | null): string | null {
  if (!reason) return reason;
  const parts = reason.split(' · ').filter((part) => !/^(Same|Open) category\b/i.test(part));
  return parts.length ? parts.join(' · ') : null;
}

function blindSong(song: any): any {
  return {
    id: song.id,
    title: song.title,
    genre: song.genre,
    coverUrl: song.cover_url || null,
    audioUrl: song.audio_url,
    lyrics: publicLyrics(song.lyrics || ''),
    explicit: !!song.explicit,
    durationSec: song.duration_sec,
    plays: song.plays || 0,
    category: null,
    creator: null,
    creatorId: null,
    wins: null,
    losses: null,
    votesTotal: null,
  };
}

function getBattleRow(id: number): any {
  return db.prepare('SELECT * FROM battles WHERE id = ?').get(id);
}

function activeBattleForSong(songId: number): any {
  return db
    .prepare("SELECT id FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1")
    .get(songId, songId);
}

function categoryGroup(category: string): 'ai' | 'human' {
  return category === 'AI' || category === 'Hybrid' ? 'ai' : 'human';
}

export interface CreateBattleInput {
  songAId: number;
  songBId: number;
  mode: string;
  endsAt?: string;
  title?: string | null;
  rematchOf?: number | null;
  tournamentId?: number | null;
  bracketMatchId?: number | null;
  roomId?: number | null;
  featuredHours?: number;
  poolCents?: number;
  notifyCreators?: boolean;
  startsAt?: string;
  battleGenre?: string | null;
  matchReason?: string | null;
  openGenreUsed?: boolean;
  notifyKind?: string;
  replayOf?: number | null;
  themeKey?: string | null;
  themeTitle?: string | null;
}

// Every battle window is at least the base length for its mode, and at least the full length
// of Artist A plus Artist B plus 120 seconds, using the actual song durations.
export function battleWindowSeconds(mode: string, songA: any, songB: any): number {
  const baseSeconds = (BATTLE_MINUTES[mode] ?? 10) * 60;
  const audioSeconds = Math.max(0, Number(songA?.duration_sec) || 0) + Math.max(0, Number(songB?.duration_sec) || 0) + 120;
  return Math.max(baseSeconds, audioSeconds);
}

export function createBattle(input: CreateBattleInput): number {
  if (input.songAId === input.songBId) throw new HttpError(400, 'A battle needs two different songs.');
  const songA = db.prepare('SELECT * FROM songs WHERE id = ?').get(input.songAId) as any;
  const songB = db.prepare('SELECT * FROM songs WHERE id = ?').get(input.songBId) as any;
  if (!songA || !songB) throw new HttpError(404, 'Song not found.');
  if (songA.status !== 'active' || songB.status !== 'active') {
    throw new HttpError(409, 'Both songs must be active to enter a battle.');
  }
  const liveA = activeBattleForSong(songA.id);
  const liveB = activeBattleForSong(songB.id);
  if (liveA || liveB) throw new HttpError(409, 'One of these songs is already in a live battle.');

  const swap = Math.random() < 0.5;
  const left = swap ? songB : songA;
  const right = swap ? songA : songB;
  const startsAt = input.startsAt || nowIso();
  const minEndsMs = new Date(startsAt).getTime() + battleWindowSeconds(input.mode, songA, songB) * 1000;
  let endsAt = new Date(minEndsMs).toISOString();
  if (input.endsAt) {
    const givenEndsMs = new Date(input.endsAt).getTime();
    if (Number.isFinite(givenEndsMs) && givenEndsMs > minEndsMs) endsAt = input.endsAt;
  }
  const featuredUntil = input.featuredHours ? addHoursIso(input.featuredHours) : null;
  const battleGenre = input.battleGenre !== undefined ? input.battleGenre : left.genre === right.genre ? left.genre : null;
  const openGenreUsed = input.openGenreUsed !== undefined ? input.openGenreUsed : left.genre !== right.genre;

  const info = db
    .prepare(
      `INSERT INTO battles
        (song_a_id, song_b_id, mode, room_id, tournament_id, bracket_match_id, rematch_of, replay_of, title, status, starts_at, ends_at, is_featured, featured_until, pool_cents, battle_genre, match_reason, open_genre_used, theme_key, theme_title, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      left.id,
      right.id,
      input.mode,
      input.roomId ?? null,
      input.tournamentId ?? null,
      input.bracketMatchId ?? null,
      input.rematchOf ?? null,
      input.replayOf ?? null,
      input.title || modeLabel(input.mode),
      startsAt,
      endsAt,
      featuredUntil ? 1 : 0,
      featuredUntil,
      input.poolCents ?? 0,
      battleGenre,
      input.matchReason ?? null,
      openGenreUsed ? 1 : 0,
      input.themeKey ?? null,
      input.themeTitle ?? null,
      nowIso(),
    );
  const battleId = Number(info.lastInsertRowid);

  if (input.notifyCreators !== false) {
    const idA = notify(
      songA.creator_id,
      input.notifyKind || 'match_found',
      input.mode === 'daily' ? `Daily Champion: ${battleGenre || 'your genre'}` : 'Match found!',
      `"${songA.title}" vs "${songB.title}" is live in ${input.title || modeLabel(input.mode)}.`,
      `/battle/${battleId}`,
    );
    const idB = notify(
      songB.creator_id,
      input.notifyKind || 'match_found',
      input.mode === 'daily' ? `Daily Champion: ${battleGenre || 'your genre'}` : 'Match found!',
      `"${songB.title}" vs "${songA.title}" is live in ${input.title || modeLabel(input.mode)}.`,
      `/battle/${battleId}`,
    );
    void idA;
    void idB;
  }
  broadcast('lobby:update', { battleId });
  return battleId;
}

export function getBattleDetail(battleId: number, viewerId: number | null, opts: { skipFinalize?: boolean } = {}): any {
  if (!opts.skipFinalize) finalizeExpiredBattles();

  const b = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as any;
  if (!b) throw new HttpError(404, 'Battle not found.');

  const songA = db.prepare('SELECT * FROM songs WHERE id = ?').get(b.song_a_id) as any;
  const songB = db.prepare('SELECT * FROM songs WHERE id = ?').get(b.song_b_id) as any;
  const creatorA = getUserById(songA.creator_id);
  const creatorB = getUserById(songB.creator_id);
  const viewer = viewerId ? getUserById(viewerId) : null;

  const viewerVote = viewer
    ? (db.prepare('SELECT * FROM votes WHERE battle_id = ? AND user_id = ?').get(b.id, viewer.id) as any)
    : null;
  const viewerPrediction = viewer
    ? (db.prepare('SELECT * FROM predictions WHERE battle_id = ? AND user_id = ?').get(b.id, viewer.id) as any)
    : null;

  const aVotes = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?').get(b.id, b.song_a_id) as any).c;
  const bVotes = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?').get(b.id, b.song_b_id) as any).c;
  const predictionsCount = (db.prepare('SELECT COUNT(*) AS c FROM predictions WHERE battle_id = ?').get(b.id) as any).c;

  const isLive = b.status === 'live';
  const labelsRevealed = !isLive || !!viewerVote;
  const requiresFanPass = b.mode === 'finals';

  const viewerIsArtist = !!viewer && (viewer.id === songA.creator_id || viewer.id === songB.creator_id);
  const roomRow = b.room_id ? (db.prepare('SELECT owner_id FROM rooms WHERE id = ?').get(b.room_id) as any) : null;
  const viewerIsRoomHostOrAdmin = !!viewer && !!roomRow && (roomRow.owner_id === viewer.id || viewer.role === 'admin');
  let voteBlockReason: string | null = null;
  if (isLive) {
    if (!viewer) voteBlockReason = 'Log in to vote.';
    else if (viewerIsArtist) voteBlockReason = 'Artists cannot vote in their own battle.';
    else if (viewerIsRoomHostOrAdmin) voteBlockReason = 'Room hosts and admins cannot vote in their own rooms.';
    else if (viewer.suspended) voteBlockReason = 'This account is suspended.';
    else if (!viewer.email_verified_at) voteBlockReason = 'Verify your email to vote.';
    else if (viewerVote) voteBlockReason = 'You already voted in this battle.';
  }

  const canVote = isLive && !!viewer && !viewerVote && !voteBlockReason;

  const pendingRematch = db
    .prepare("SELECT * FROM challenges WHERE kind = 'rematch' AND battle_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1")
    .get(b.id) as any;
  const acceptedRematch = db
    .prepare("SELECT * FROM challenges WHERE kind = 'rematch' AND battle_id = ? AND status = 'accepted' AND accepted_battle_id IS NOT NULL ORDER BY id DESC LIMIT 1")
    .get(b.id) as any;
  const rematchRow = acceptedRematch
    ? { id: acceptedRematch.accepted_battle_id }
    : (db
        .prepare("SELECT id FROM battles WHERE rematch_of = ? AND status != 'cancelled' ORDER BY id DESC LIMIT 1")
        .get(b.id) as any);
  const loserSong = b.winner_song_id === b.song_a_id ? songB : songA;
  const canRematch =
    b.status === 'finished' && !!viewer && !viewer.suspended && viewer.id === loserSong.creator_id && !rematchRow && !pendingRematch;
  let rematchRequest: any = null;
  if (pendingRematch) {
    const challenger = getUserById(pendingRematch.challenger_id);
    const challenged = getUserById(pendingRematch.challenged_id);
    rematchRequest = {
      id: pendingRematch.id,
      kind: 'rematch',
      challengerId: pendingRematch.challenger_id,
      challengedId: pendingRematch.challenged_id,
      challengerName: challenger?.name || 'Challenger',
      challengedName: challenged?.name || 'Winner',
      createdAt: pendingRematch.created_at,
      expiresAt: pendingRematch.expires_at,
      canRespond: !!viewer && viewer.id === pendingRematch.challenged_id,
    };
  }
  const battleGenre = b.battle_genre || (songA.genre === songB.genre ? songA.genre : null);

  const songAOut = labelsRevealed ? serializeSong(songA, creatorA) : blindSong(songA);
  const songBOut = labelsRevealed ? serializeSong(songB, creatorB) : blindSong(songB);

  let tournament = null;
  if (b.tournament_id) {
    tournament = db.prepare('SELECT id, name, mode, status FROM tournaments WHERE id = ?').get(b.tournament_id) || null;
  }
  let room = null;
  if (b.room_id) {
    const r = db.prepare('SELECT id, slug, name, accent_color, logo_text FROM rooms WHERE id = ?').get(b.room_id) as any;
    if (r) room = { id: r.id, slug: r.slug, name: r.name, accentColor: r.accent_color, logoText: r.logo_text };
  }

  const isFeatured = !!b.is_featured && (!b.featured_until || b.featured_until > nowIso());

  // Fan's "Called it" score after a battle is revealed.
  let viewerCall: any = null;
  if (viewer && b.status === 'finished') {
    const total = (
      db.prepare('SELECT COUNT(*) AS c FROM predictions WHERE user_id = ? AND correct IS NOT NULL').get(viewer.id) as any
    ).c;
    const correct = (
      db.prepare('SELECT COUNT(*) AS c FROM predictions WHERE user_id = ? AND correct = 1').get(viewer.id) as any
    ).c;
    if (viewerPrediction || total > 0) {
      viewerCall = {
        called: !!viewerPrediction && viewerPrediction.correct === 1,
        correct,
        total,
        accuracy: total > 0 ? Math.round((correct / total) * 100) : 0,
        streak: viewer.call_streak || 0,
        bestStreak: viewer.call_streak_best || 0,
      };
    }
  }

  return {
    id: b.id,
    mode: b.mode,
    modeLabel: modeLabel(b.mode),
    title: b.title || modeLabel(b.mode),
    battleGenre,
    theme: b.theme_key && b.theme_title ? { key: b.theme_key, title: b.theme_title } : null,
    matchReason: labelsRevealed || viewerIsArtist ? b.match_reason || null : blindMatchReason(b.match_reason || null),
    openGenreUsed: !!b.open_genre_used,
    status: b.status,
    startsAt: b.starts_at,
    endsAt: b.ends_at,
    createdAt: b.created_at,
    finishedAt: b.finished_at,
    serverNow: nowIso(),
    songA: songAOut,
    songB: songBOut,
    score: labelsRevealed ? { a: aVotes, b: bVotes, total: aVotes + bVotes } : null,
    totalVotes: aVotes + bVotes,
    labelsRevealed,
    requiresFanPass,
    viewerVote: viewerVote
      ? { songId: viewerVote.song_id, listenedA: viewerVote.listened_a, listenedB: viewerVote.listened_b, createdAt: viewerVote.created_at }
      : null,
    viewerPrediction: viewerPrediction
      ? { songId: viewerPrediction.song_id, correct: viewerPrediction.correct === null ? null : !!viewerPrediction.correct }
      : null,
    viewerCall,
    predictionsCount,
    canVote,
    voteBlockReason,
    viewerStreak: viewer ? effectiveVoteStreak(viewer) : 0,
    winnerSongId: b.status === 'finished' ? b.winner_song_id || null : null,
    tieBreak: b.status === 'finished' ? b.tie_break || null : null,
    isDraw: b.status === 'finished' && !b.winner_song_id && (aVotes + bVotes > 0 || !!b.tie_break),
    isReplay: !!b.replay_of,
    replayOf: b.replay_of || null,
    extensionUsed: !!b.extension_used,
    cancelReason: b.status === 'cancelled' ? b.cancel_reason || null : null,
    canRematch,
    viewerIsArtist,
    rematchOf: b.rematch_of || null,
    existingRematchId: rematchRow ? rematchRow.id : null,
    rematchRequest,
    isFeatured,
    primeTime: isFeatured && !!b.prime_time,
    featuredUntil: isFeatured ? b.featured_until : null,
    tournament,
    room,
    poolCents: b.pool_cents || 0,
    reactions: getCrowdReactionState(b.id, viewer ? viewer.id : null),
  };
}

export const CROWD_REACTION_KINDS = ['fire', 'laugh', 'wow', 'cry'] as const;
export type CrowdReactionKind = (typeof CROWD_REACTION_KINDS)[number];

export interface CrowdReactionState {
  counts: Record<CrowdReactionKind, number>;
  mine: CrowdReactionKind | null;
}

// Free crowd reactions. They live in their own table and never touch votes or results.
export function getCrowdReactionState(battleId: number, viewerId: number | null): CrowdReactionState {
  const counts: Record<CrowdReactionKind, number> = { fire: 0, laugh: 0, wow: 0, cry: 0 };
  const rows = db
    .prepare('SELECT kind, COUNT(*) AS c FROM battle_reactions WHERE battle_id = ? GROUP BY kind')
    .all(battleId) as Array<{ kind: string; c: number }>;
  for (const row of rows) {
    if ((CROWD_REACTION_KINDS as readonly string[]).includes(row.kind)) {
      counts[row.kind as CrowdReactionKind] = row.c;
    }
  }
  let mine: CrowdReactionKind | null = null;
  if (viewerId) {
    const row = db.prepare('SELECT kind FROM battle_reactions WHERE battle_id = ? AND user_id = ?').get(battleId, viewerId) as
      | { kind: string }
      | undefined;
    if (row && (CROWD_REACTION_KINDS as readonly string[]).includes(row.kind)) mine = row.kind as CrowdReactionKind;
  }
  return { counts, mine };
}

export function setCrowdReaction(battleId: number, userId: number, rawKind: unknown): CrowdReactionState {
  const battle = db.prepare('SELECT id, status FROM battles WHERE id = ?').get(battleId) as any;
  if (!battle) throw new HttpError(404, 'Battle not found.');
  if (battle.status === 'cancelled') throw new HttpError(409, 'This battle was cancelled.');
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to react.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');

  const kind = rawKind === null || rawKind === undefined || rawKind === '' ? null : String(rawKind);
  if (kind !== null && !(CROWD_REACTION_KINDS as readonly string[]).includes(kind)) {
    throw new HttpError(400, 'Unknown crowd reaction.');
  }
  const now = nowIso();
  if (kind === null) {
    db.prepare('DELETE FROM battle_reactions WHERE battle_id = ? AND user_id = ?').run(battleId, userId);
  } else {
    db.prepare(
      `INSERT INTO battle_reactions (battle_id, user_id, kind, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(battle_id, user_id) DO UPDATE SET kind = excluded.kind, updated_at = excluded.updated_at`,
    ).run(battleId, userId, kind, now, now);
  }
  const state = getCrowdReactionState(battleId, userId);
  broadcast('battle:reactions', { battleId, counts: state.counts }, battleRoom(battleId));
  return state;
}

export function listBattles(opts: {
  status?: string;
  limit?: number;
  featured?: boolean;
  mode?: string;
  notMode?: string;
  genre?: string;
  battleGenre?: string;
}): any[] {
  finalizeExpiredBattles();
  const where: string[] = [];
  const params: any[] = [];
  if (opts.status) {
    where.push('b.status = ?');
    params.push(opts.status);
  }
  if (opts.mode) {
    where.push('b.mode = ?');
    params.push(opts.mode);
  }
  if (opts.notMode) {
    where.push('b.mode != ?');
    params.push(opts.notMode);
  }
  if (opts.genre) {
    where.push('EXISTS (SELECT 1 FROM songs s WHERE s.id IN (b.song_a_id, b.song_b_id) AND s.genre = ?)');
    params.push(opts.genre);
  }
  if (opts.battleGenre) {
    where.push('b.battle_genre = ?');
    params.push(opts.battleGenre);
  }
  if (opts.featured) {
    where.push("b.is_featured = 1 AND (b.featured_until IS NULL OR b.featured_until > ?)");
    params.push(nowIso());
  }
  const limit = Math.min(Math.max(Number(opts.limit) || 20, 1), 60);
  const order = opts.status === 'finished' ? 'b.finished_at DESC, b.id DESC' : 'b.is_featured DESC, b.ends_at ASC, b.id DESC';
  const rows = db
    .prepare(`SELECT b.id FROM battles b ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order} LIMIT ?`)
    .all(...params, limit) as any[];
  return rows.map((r) => getBattleDetail(r.id, null, { skipFinalize: true }));
}

// Total valid votes across the original tournament battle and its replay.
function combinedReplayVotes(b: any): { a: number; b: number; total: number } {
  const rows = db
    .prepare('SELECT song_id, COUNT(*) AS c FROM votes WHERE battle_id IN (?, ?) GROUP BY song_id')
    .all(b.id, b.replay_of) as Array<{ song_id: number; c: number }>;
  let a = 0;
  let bVotes = 0;
  for (const row of rows) {
    if (row.song_id === b.song_a_id) a = row.c;
    else if (row.song_id === b.song_b_id) bVotes = row.c;
  }
  return { a, b: bVotes, total: a + bVotes };
}

function isFinalBracketBattle(b: any): boolean {
  if (!b.bracket_match_id) return false;
  const m = db.prepare('SELECT round, position FROM tournament_matches WHERE id = ?').get(b.bracket_match_id) as any;
  return !!m && m.round === 3 && m.position === 0;
}

export function finalizeBattle(battleId: number): any | null {
  const notifications: Array<{ userId: number; kind: string; title: string; body: string; link: string }> = [];
  const votersForBadges = new Set<number>();

  const tx = db.transaction(() => {
    const b = getBattleRow(battleId);
    if (!b || b.status !== 'live') return null;
    const songA = db.prepare('SELECT * FROM songs WHERE id = ?').get(b.song_a_id) as any;
    const songB = db.prepare('SELECT * FROM songs WHERE id = ?').get(b.song_b_id) as any;

    const aVotes = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?').get(b.id, b.song_a_id) as any).c;
    const bVotes = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?').get(b.id, b.song_b_id) as any).c;
    const totalVotes = aVotes + bVotes;
    const tournament = b.tournament_id
      ? (db.prepare('SELECT id, name FROM tournaments WHERE id = ?').get(b.tournament_id) as any)
      : null;
    // Entry is free for every tournament, so every tournament battle uses the same 10-vote rule.
    const paidTournament = !!tournament;

    const isReplay = !!b.replay_of;
    const isTournament = !!b.tournament_id;
    // Tournament low-vote rule: one extension for the original window.
    // An original battle still below 10 after extension is cancelled and refunded.
    // A tournament replay still below 10 after extension uses the combined two-round vote rule below.
    if (paidTournament && totalVotes < PAID_TOURNAMENT_MIN_VOTES) {
      if (!b.extension_used) {
        // Extend voting one time for the same length as the original voting window.
        const startedMs = new Date(b.starts_at).getTime();
        const endedMs = new Date(b.ends_at).getTime();
        const originalMs =
          Number.isFinite(startedMs) && Number.isFinite(endedMs) && endedMs > startedMs
            ? Math.max(60_000, endedMs - startedMs)
            : 20 * 60_000;
        const newEnds = new Date(Date.now() + originalMs).toISOString();
        db.prepare('UPDATE battles SET ends_at = ?, extension_used = 1 WHERE id = ?').run(newEnds, b.id);
        return { extended: true, endsAt: newEnds };
      }
      if (!isReplay) {
        // After the one extension the original battle still has fewer than 10 valid votes.
        // Cancel the matchup. No plays tie breaker and no random winner pick. Entries are refunded by the hook.
        const cancelReason = PAID_TOURNAMENT_CANCEL_LOW_VOTES;
        const cancelledAt = nowIso();
        db.prepare(
          "UPDATE battles SET status = 'cancelled', winner_song_id = NULL, tie_break = NULL, finished_at = ?, cancel_reason = ? WHERE id = ?",
        ).run(cancelledAt, cancelReason, b.id);
        return { cancelled: true };
      }
    }

    // Tournament replay tie or below 10 after extension: more total votes across both rounds wins,
    // as long as the combined total reaches 10. If not, the replay stays undecided.
    let combinedWinner: 'a' | 'b' | null = null;
    let stillUndecided = false;
    if (paidTournament && isReplay && (totalVotes < PAID_TOURNAMENT_MIN_VOTES || aVotes === bVotes)) {
      const combined = combinedReplayVotes(b);
      if (combined.total >= PAID_TOURNAMENT_MIN_VOTES && combined.a !== combined.b) {
        combinedWinner = combined.a > combined.b ? 'a' : 'b';
      } else {
        stillUndecided = true;
      }
    }

    if (totalVotes === 0 && !(isTournament && isReplay)) {
      // Regular battle quorum: a battle needs at least 1 valid vote. With zero votes there is no winner.
      const noWinnerAt = nowIso();
      db.prepare("UPDATE battles SET status = 'finished', winner_song_id = NULL, tie_break = NULL, finished_at = ? WHERE id = ?").run(noWinnerAt, b.id);
      notifications.push({
        userId: songA.creator_id,
        kind: 'battle_result',
        title: 'No winner declared',
        body: `No valid votes were cast in "${b.title || 'your battle'}". No winner is declared.`,
        link: `/battle/${b.id}`,
      });
      notifications.push({
        userId: songB.creator_id,
        kind: 'battle_result',
        title: 'No winner declared',
        body: `No valid votes were cast in "${b.title || 'your battle'}". No winner is declared.`,
        link: `/battle/${b.id}`,
      });
      return { winnerId: null, loserId: null, noWinner: true };
    }

    const finishedAt = nowIso();
    if (!combinedWinner && (stillUndecided || aVotes === bVotes)) {
      // Draw: no winner, no win or loss, no creator points. No random draw and no plays tie-break.
      const finalSplit = stillUndecided && isFinalBracketBattle(b);
      const tieBreak = finalSplit
        ? 'Final replay still undecided. Combined champion and runner-up prizes split equally.'
        : null;
      db.prepare("UPDATE battles SET status = 'finished', winner_song_id = NULL, tie_break = ?, finished_at = ? WHERE id = ?").run(
        tieBreak,
        finishedAt,
        b.id,
      );
      const drawVotes = db.prepare('SELECT * FROM votes WHERE battle_id = ?').all(b.id) as any[];
      for (const vote of drawVotes) votersForBadges.add(vote.user_id);
      const drawPredictions = db.prepare('SELECT id, user_id FROM predictions WHERE battle_id = ?').all(b.id) as any[];
      for (const pred of drawPredictions) {
        votersForBadges.add(pred.user_id);
        db.prepare('UPDATE predictions SET correct = 0 WHERE id = ?').run(pred.id);
        updateCallStreak(pred.user_id, 0);
      }
      const drawBodyA = finalSplit
        ? `"${songA.title}" and "${songB.title}" stayed undecided after the final replay. The combined champion and runner-up prizes are split equally.`
        : `"${songA.title}" and "${songB.title}" ended in a draw. There is no winner. Neither song gets a win or loss.`;
      const drawBodyB = finalSplit
        ? `"${songB.title}" and "${songA.title}" stayed undecided after the final replay. The combined champion and runner-up prizes are split equally.`
        : `"${songB.title}" and "${songA.title}" ended in a draw. There is no winner. Neither song gets a win or loss.`;
      notifications.push({
        userId: songA.creator_id,
        kind: 'battle_result',
        title: finalSplit ? 'Final prizes split' : 'Draw',
        body: drawBodyA,
        link: `/battle/${b.id}`,
      });
      notifications.push({
        userId: songB.creator_id,
        kind: 'battle_result',
        title: finalSplit ? 'Final prizes split' : 'Draw',
        body: drawBodyB,
        link: `/battle/${b.id}`,
      });
      let replayId: number | null = null;
      if (isTournament && !isReplay) {
        // Tournament tie: the same two songs play one free replay with fresh votes.
        replayId = createBattle({
          songAId: b.song_a_id,
          songBId: b.song_b_id,
          mode: b.mode,
          title: `${b.title || modeLabel(b.mode)} · Replay`,
          tournamentId: b.tournament_id,
          bracketMatchId: b.bracket_match_id,
          poolCents: 0,
          battleGenre: b.battle_genre,
          matchReason: b.match_reason,
          openGenreUsed: !!b.open_genre_used,
          notifyCreators: true,
          notifyKind: 'tournament_match',
          replayOf: b.id,
        });
        if (b.bracket_match_id) {
          db.prepare("UPDATE tournament_matches SET battle_id = ?, status = 'live' WHERE id = ? OR battle_id = ?").run(replayId, b.bracket_match_id, b.id);
        } else {
          db.prepare("UPDATE tournament_matches SET battle_id = ?, status = 'live' WHERE battle_id = ?").run(replayId, b.id);
        }
        broadcast('tournament:update', { tournamentId: b.tournament_id, status: 'live', matchId: b.bracket_match_id, event: 'replay', battleId: replayId });
      }
      return { draw: true, replayId, splitFinal: finalSplit, tournamentId: b.tournament_id || null, bracketMatchId: b.bracket_match_id || null };
    }

    let winnerId: number;
    let loserId: number;
    const aWins = combinedWinner ? combinedWinner === 'a' : aVotes > bVotes;
    if (aWins) {
      winnerId = b.song_a_id;
      loserId = b.song_b_id;
    } else {
      winnerId = b.song_b_id;
      loserId = b.song_a_id;
    }
    const winnerSong = winnerId === songA.id ? songA : songB;
    const loserSong = winnerId === songA.id ? songB : songA;
    const combinedNote = combinedWinner ? 'More total valid votes across both rounds (original round and replay).' : null;

    db.prepare("UPDATE battles SET status = 'finished', winner_song_id = ?, tie_break = ?, finished_at = ? WHERE id = ?").run(
      winnerId,
      combinedNote,
      finishedAt,
      b.id,
    );
    db.prepare('UPDATE songs SET wins = wins + 1 WHERE id = ?').run(winnerId);
    db.prepare('UPDATE songs SET losses = losses + 1 WHERE id = ?').run(loserId);
    db.prepare('UPDATE users SET points = points + 50 WHERE id = ?').run(winnerSong.creator_id);
    db.prepare('UPDATE users SET points = points + 10 WHERE id = ?').run(loserSong.creator_id);

    // Voters who picked the winning side earn a small bonus.
    const votes = db.prepare('SELECT * FROM votes WHERE battle_id = ?').all(b.id) as any[];
    for (const vote of votes) {
      votersForBadges.add(vote.user_id);
      if (vote.song_id === winnerId) {
        db.prepare('UPDATE users SET points = points + 10, voter_points = voter_points + 10 WHERE id = ?').run(vote.user_id);
      }
    }

    // Prediction scoring, including the Best Ear "AI vs Organic" call.
    const crossGroup = categoryGroup(songA.category) !== categoryGroup(songB.category);
    const predictions = db.prepare('SELECT * FROM predictions WHERE battle_id = ?').all(b.id) as any[];
    for (const pred of predictions) {
      votersForBadges.add(pred.user_id);
      const correct = pred.song_id === winnerId ? 1 : 0;
      db.prepare('UPDATE predictions SET correct = ? WHERE id = ?').run(correct, pred.id);
      updateCallStreak(pred.user_id, correct);
      if (crossGroup) {
        db.prepare('UPDATE users SET best_ear_total = best_ear_total + 1 WHERE id = ?').run(pred.user_id);
      }
      if (correct) {
        db.prepare('UPDATE users SET points = points + 25, voter_points = voter_points + 25 WHERE id = ?').run(pred.user_id);
        if (crossGroup) {
          db.prepare(
            'UPDATE users SET best_ear_points = best_ear_points + 15, best_ear_correct = best_ear_correct + 1 WHERE id = ?',
          ).run(pred.user_id);
        }
      }
    }

    // Winners of themed battles earn that week's theme badge.
    if (b.theme_key && b.theme_title) {
      grantThemeBadge(winnerSong.creator_id, b.theme_key, b.theme_title);
    }

    notifications.push({
      userId: winnerSong.creator_id,
      kind: 'win',
      title: 'Winner declared!',
      body: `"${winnerSong.title}" won the ${modeLabel(b.mode)}${combinedWinner ? ' by total votes across both rounds' : ''}. +50 battle points.`,
      link: `/battle/${b.id}`,
    });
    notifications.push({
      userId: loserSong.creator_id,
      kind: 'loss',
      title: 'So close!',
      body: `"${loserSong.title}" lost the ${modeLabel(b.mode)}. You can request a rematch from the battle room.`,
      link: `/battle/${b.id}`,
    });

    if (b.mode === 'daily') {
      const battleGenre = b.battle_genre || winnerSong.genre;
      const beltUntil = addHoursIso(24);
      db.prepare(
        'INSERT INTO champions (user_id, song_id, battle_id, category, genre, belt_until, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(winnerSong.creator_id, winnerId, b.id, winnerSong.category, battleGenre, beltUntil, finishedAt);
      db.prepare('UPDATE users SET points = points + 100, belt_until = ? WHERE id = ?').run(beltUntil, winnerSong.creator_id);
      notifications.push({
        userId: winnerSong.creator_id,
        kind: 'daily_champion',
        title: `Daily Champion: ${battleGenre}`,
        body: `"${winnerSong.title}" is the Daily Champion for ${battleGenre}. +100 bonus points. Your belt lasts 24 hours.`,
        link: `/genres/${encodeURIComponent(battleGenre)}`,
      });
    }

    return { winnerId, loserId };
  });

  const result: any = tx();
  if (!result) return null;

  if (result.extended) {
    // Tournament battle: voting stays open for the one extension.
    broadcast('battle:update', { battleId, status: 'live', extended: true, endsAt: result.endsAt }, battleRoom(battleId));
    broadcast('lobby:update', { battleId, event: 'extended', endsAt: result.endsAt });
    return getBattleDetail(battleId, null, { skipFinalize: true });
  }

  if (result.draw) {
    for (const n of notifications) notify(n.userId, n.kind, n.title, n.body, n.link);
    for (const uid of votersForBadges) {
      try {
        awardBadges(uid);
      } catch (err) {
        console.error('Badge award failed:', err);
      }
    }
    broadcast(
      'battle:update',
      { battleId, status: 'finished', winnerSongId: null, draw: true, finishedAt: nowIso() },
      battleRoom(battleId),
    );
    broadcast('lobby:update', { battleId, status: 'finished', draw: true, replayId: result.replayId || null });
    try {
      runBattleFinalizedHook(battleId);
    } catch (err) {
      console.error('Battle finalize hook failed:', err);
    }
    return getBattleDetail(battleId, null, { skipFinalize: true });
  }

  if (result.cancelled || result.noWinner) {
    for (const n of notifications) notify(n.userId, n.kind, n.title, n.body, n.link);
    const status = result.cancelled ? 'cancelled' : 'finished';
    broadcast(
      'battle:update',
      { battleId, status, winnerSongId: null, noWinner: !result.cancelled, finishedAt: nowIso() },
      battleRoom(battleId),
    );
    broadcast('lobby:update', { battleId, status, noWinner: !result.cancelled });
    try {
      runBattleFinalizedHook(battleId);
    } catch (err) {
      console.error('Battle finalize hook failed:', err);
    }
    return getBattleDetail(battleId, null, { skipFinalize: true });
  }

  for (const n of notifications) notify(n.userId, n.kind, n.title, n.body, n.link);
  // Fan rewards: check badges for voters and predictors now that calls are scored.
  for (const uid of votersForBadges) {
    try {
      awardBadges(uid);
    } catch (err) {
      console.error('Badge award failed:', err);
    }
  }
  // Creator badges: first win and a 5-win streak, checked when a battle ends.
  try {
    const winningSong = db.prepare('SELECT creator_id FROM songs WHERE id = ?').get(result.winnerId) as any;
    if (winningSong?.creator_id) awardBadges(winningSong.creator_id);
  } catch (err) {
    console.error('Creator badge award failed:', err);
  }
  broadcast(
    'battle:update',
    { battleId, status: 'finished', winnerSongId: result.winnerId, finishedAt: nowIso() },
    battleRoom(battleId),
  );
  broadcast('lobby:update', { battleId, status: 'finished' });
  // Stage 3 hook: a finished tournament bracket battle advances the bracket automatically.
  try {
    runBattleFinalizedHook(battleId);
  } catch (err) {
    console.error('Battle finalize hook failed:', err);
  }
  return getBattleDetail(battleId, null, { skipFinalize: true });
}

export function finalizeExpiredBattles(): number {
  const due = db.prepare("SELECT id FROM battles WHERE status = 'live' AND ends_at <= ? ORDER BY ends_at ASC LIMIT 20").all(nowIso()) as any[];
  let count = 0;
  for (const row of due) {
    try {
      if (finalizeBattle(row.id)) count += 1;
    } catch (err) {
      console.error('Failed to finalize battle', row.id, err);
    }
  }
  return count;
}

export function incrementBattlePlay(battleId: number, songId: number): void {
  const b = getBattleRow(battleId);
  if (!b || b.status !== 'live') return;
  if (songId === b.song_a_id) db.prepare('UPDATE battles SET plays_a = plays_a + 1 WHERE id = ?').run(battleId);
  else if (songId === b.song_b_id) db.prepare('UPDATE battles SET plays_b = plays_b + 1 WHERE id = ?').run(battleId);
  else return;
  db.prepare('UPDATE songs SET plays = plays + 1 WHERE id = ?').run(songId);
}

export function castVote(
  battleId: number,
  userId: number,
  songId: number,
  listenedA: number,
  listenedB: number,
  opts: { ipHash?: string | null } = {},
): any {
  finalizeExpiredBattles();
  const battle = getBattleRow(battleId);
  if (!battle) throw new HttpError(404, 'Battle not found.');
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to vote.');
  if (user.suspended) throw new HttpError(403, 'This account is suspended.');
  if (!user.email_verified_at) throw new HttpError(403, 'Verify your email before voting. Open Verify email from the banner or your account page.');
  if (battle.status !== 'live') throw new HttpError(409, 'Voting has closed for this battle.');
  if (songId !== battle.song_a_id && songId !== battle.song_b_id) throw new HttpError(400, 'Pick Artist A or Artist B.');

  const songA = db.prepare('SELECT * FROM songs WHERE id = ?').get(battle.song_a_id) as any;
  const songB = db.prepare('SELECT * FROM songs WHERE id = ?').get(battle.song_b_id) as any;
  if (user.id === songA.creator_id || user.id === songB.creator_id) {
    throw new HttpError(403, 'Artists cannot vote in their own battle.');
  }
  if (battle.room_id) {
    const room = db.prepare('SELECT owner_id FROM rooms WHERE id = ?').get(battle.room_id) as any;
    if (room && (room.owner_id === user.id || user.role === 'admin')) {
      throw new HttpError(403, 'Room hosts and admins cannot vote in their own rooms.');
    }
  }
  const a = Number(listenedA);
  const b = Number(listenedB);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b < 0) throw new HttpError(400, 'Invalid listening time.');
  if (a > songA.duration_sec + 2 || b > songB.duration_sec + 2) throw new HttpError(400, 'Invalid listening time.');
  // Both songs must be heard: 20 seconds on Artist A and 20 seconds on Artist B.
  // A song shorter than 20 seconds needs its full length.
  const requiredFor = (durationSec: number) => (durationSec > 0 ? Math.min(LISTEN_SECONDS_REQUIRED, durationSec) : LISTEN_SECONDS_REQUIRED);
  const requiredA = requiredFor(Number(songA.duration_sec) || 0);
  const requiredB = requiredFor(Number(songB.duration_sec) || 0);
  const heardA = Math.min(a, requiredA);
  const heardB = Math.min(b, requiredB);
  if (heardA < requiredA || heardB < requiredB) {
    const missingA = Math.ceil(requiredA - heardA);
    const missingB = Math.ceil(requiredB - heardB);
    const need = [
      missingA > 0 ? `Artist A needs ${missingA} more second${missingA === 1 ? '' : 's'}` : '',
      missingB > 0 ? `Artist B needs ${missingB} more second${missingB === 1 ? '' : 's'}` : '',
    ]
      .filter(Boolean)
      .join('. ');
    throw new HttpError(422, `Listen to both songs before voting. ${need}.`, {
      listenedA: Math.round(a * 10) / 10,
      listenedB: Math.round(b * 10) / 10,
      required: LISTEN_SECONDS_REQUIRED,
      requiredA,
      requiredB,
      missingA,
      missingB,
    });
  }

  const existing = db.prepare('SELECT id FROM votes WHERE battle_id = ? AND user_id = ?').get(battleId, userId);
  if (existing) throw new HttpError(409, 'One vote per account per battle.');

  const ipHash = opts.ipHash || null;
  const tx = db.transaction(() => {
    const info = db
      .prepare(
        'INSERT INTO votes (battle_id, user_id, song_id, listened_a, listened_b, ip_hash, suspicious, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
      )
      .run(battleId, userId, songId, a, b, ipHash, nowIso());
    const voteId = Number(info.lastInsertRowid);
    db.prepare('UPDATE users SET points = points + 10, voter_points = voter_points + 10, last_active_at = ? WHERE id = ?').run(nowIso(), userId);
    db.prepare('UPDATE songs SET votes_total = votes_total + 1 WHERE id = ?').run(songId);

    // Bot / vote-farm heuristic: many votes from one network in a short window are marked for review.
    if (ipHash) {
      const since = new Date(Date.now() - 60_000).toISOString();
      const sameNetwork = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE ip_hash = ? AND created_at >= ?').get(ipHash, since) as any).c;
      if (sameNetwork >= 6) db.prepare('UPDATE votes SET suspicious = 1 WHERE id = ?').run(voteId);
    }

    // Vote spike detection: flag unusual bursts for the admin queue.
    const sinceSpike = new Date(Date.now() - 120_000).toISOString();
    const recentVotes = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND created_at >= ?').get(battleId, sinceSpike) as any).c;
    if (recentVotes >= 10) {
      const already = db
        .prepare("SELECT id FROM reports WHERE target_type = 'battle' AND target_id = ? AND reason = 'Vote spike detected' AND status = 'open'")
        .get(battleId);
      if (!already) {
        db.prepare(
          "INSERT INTO reports (reporter_id, target_type, target_id, reason, details, source, created_at) VALUES (NULL, 'battle', ?, 'Vote spike detected', ?, 'auto', ?)",
        ).run(battleId, `${recentVotes} ${recentVotes === 1 ? 'vote' : 'votes'} arrived in the last 2 minutes.`, nowIso());
      }
    }
    return voteId;
  });
  tx();

  // Fan rewards: daily vote streak, points, and badges.
  const streakInfo = touchVoteStreak(userId);
  const newBadges = awardBadges(userId);
  const votesCast = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE user_id = ?').get(userId) as any).c;
  broadcast('battle:score', { battleId, totalVotes: null, event: 'vote' }, battleRoom(battleId));
  broadcast('lobby:update', { battleId, event: 'vote' });
  const detail = getBattleDetail(battleId, userId, { skipFinalize: true });
  detail.viewerRewards = {
    pointsEarned: 10,
    streak: streakInfo.streak,
    streakBest: streakInfo.best,
    streakContinued: streakInfo.continued,
    votesCast,
    newBadges,
  };
  return detail;
}

export function castPrediction(battleId: number, userId: number, songId: number): any {
  finalizeExpiredBattles();
  const battle = getBattleRow(battleId);
  if (!battle) throw new HttpError(404, 'Battle not found.');
  const user = getUserById(userId);
  if (!user || user.suspended) throw new HttpError(403, 'This account cannot predict right now.');
  if (battle.status !== 'live') throw new HttpError(409, 'Predictions are closed.');
  if (songId !== battle.song_a_id && songId !== battle.song_b_id) throw new HttpError(400, 'Pick Artist A or Artist B.');
  const vote = db.prepare('SELECT id FROM votes WHERE battle_id = ? AND user_id = ?').get(battleId, userId);
  if (vote) throw new HttpError(409, 'Predictions close after you vote and the labels are revealed.');
  if (battle.mode === 'finals' && !isFanPass(user)) throw new HttpError(403, 'Fan Pass is required for Finals Night predictions.');
  const predictionSongs = db.prepare('SELECT creator_id FROM songs WHERE id IN (?, ?)').all(battle.song_a_id, battle.song_b_id) as any[];
  if (predictionSongs.some((s) => s.creator_id === user.id)) throw new HttpError(403, 'Artists cannot predict their own battle.');

  db.prepare(
    `INSERT INTO predictions (battle_id, user_id, song_id, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(battle_id, user_id) DO UPDATE SET song_id = excluded.song_id, correct = NULL`,
  ).run(battleId, userId, songId, nowIso());
  broadcast('battle:score', { battleId, event: 'prediction' }, battleRoom(battleId));
  return getBattleDetail(battleId, userId, { skipFinalize: true });
}

export function requestRematch(battleId: number, userId: number): any {
  finalizeExpiredBattles();
  const battle = getBattleRow(battleId);
  if (!battle) throw new HttpError(404, 'Battle not found.');
  if (battle.status !== 'finished') throw new HttpError(409, 'A rematch can be requested after the battle ends.');
  const user = getUserById(userId);
  if (!user) throw new HttpError(401, 'Log in to request a rematch.');
  const loserSongId = battle.winner_song_id === battle.song_a_id ? battle.song_b_id : battle.song_a_id;
  const loserSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(loserSongId) as any;
  if (!loserSong) throw new HttpError(404, 'Song not found.');
  if (user.id !== loserSong.creator_id && user.role !== 'admin') {
    throw new HttpError(403, 'Only the creator of the losing song can request a rematch.');
  }
  const existingBattle = db
    .prepare("SELECT id FROM battles WHERE rematch_of = ? AND status != 'cancelled' ORDER BY id DESC LIMIT 1")
    .get(battleId) as any;
  if (existingBattle) return getBattleDetail(existingBattle.id, userId);

  const pending = db
    .prepare("SELECT id FROM challenges WHERE kind = 'rematch' AND battle_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1")
    .get(battleId) as any;
  if (pending) return getBattleDetail(battleId, userId);

  const winnerSongId = battle.winner_song_id;
  const winnerSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(winnerSongId) as any;
  if (loserSong.status !== 'active' || winnerSong.status !== 'active') {
    throw new HttpError(409, 'Both songs must be active for a rematch.');
  }
  const now = nowIso();
  db.prepare(
    `INSERT INTO challenges
      (kind, challenger_id, challenged_id, challenger_song_id, challenged_song_id, battle_id, status, message, created_at, expires_at)
     VALUES ('rematch', ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
  ).run(loserSong.creator_id, winnerSong.creator_id, loserSong.id, winnerSong.id, battleId, 'Run it back.', now, addHoursIso(24));
  notify(
    winnerSong.creator_id,
    'rematch_requested',
    'Rematch requested!',
    `"${loserSong.title}" wants another shot at "${winnerSong.title}". Accept or decline in the battle room.`,
    `/battle/${battleId}`,
  );
  broadcast('battle:update', { battleId, event: 'rematch_requested' }, battleRoom(battleId));
  return getBattleDetail(battleId, userId);
}

function liveBattleSongIds(): Set<number> {
  const rows = db.prepare("SELECT song_a_id AS id FROM battles WHERE status = 'live' UNION SELECT song_b_id AS id FROM battles WHERE status = 'live'").all() as any[];
  return new Set(rows.map((r) => Number(r.id)));
}

export function getCreatorProfile(userId: number, viewerId: number | null, viewerIsAdmin = false): any {
  const user = getUserById(userId);
  if (!user || isDeletedUser(user)) throw new HttpError(404, 'Creator not found.');
  // Only the account owner and the admin see plan, wallet, earnings and streak-save details.
  const privileged = viewerId === userId || viewerIsAdmin;
  const allSongs = db.prepare("SELECT * FROM songs WHERE creator_id = ? AND status = 'active' ORDER BY created_at DESC").all(userId) as any[];
  const blindIds = privileged ? new Set<number>() : liveBattleSongIds();
  // Hide songs in a live battle from public profiles so the page cannot link them to the artist.
  const songs = allSongs.filter((s) => !blindIds.has(s.id));
  const wins = songs.reduce((sum, s) => sum + (s.wins || 0), 0);
  const losses = songs.reduce((sum, s) => sum + (s.losses || 0), 0);
  const results = db
    .prepare(
      `SELECT b.winner_song_id, s.id AS song_id, b.finished_at
       FROM battles b JOIN songs s ON s.id IN (b.song_a_id, b.song_b_id)
       WHERE b.status = 'finished' AND s.creator_id = ?
       ORDER BY b.finished_at DESC LIMIT 30`,
    )
    .all(userId) as any[];
  let streak = 0;
  let streakType: 'win' | 'loss' | null = null;
  for (const r of results) {
    const won = r.winner_song_id === r.song_id;
    const type = won ? 'win' : 'loss';
    if (streakType === null) streakType = type;
    if (type !== streakType) break;
    streak += 1;
  }
  const isFollowing = viewerId
    ? !!db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND creator_id = ?').get(viewerId, userId)
    : false;
  const titles = db.prepare('SELECT COUNT(*) AS c FROM champions WHERE user_id = ?').get(userId) as any;
  const storeActive = isStoreActive(user);
  const storeItems = storeActive
    ? songs
        .filter((s) => !!s.store_active && (s.store_price_cents || 0) > 0)
        .map((s) => ({
          songId: s.id,
          title: s.title,
          genre: s.genre,
          category: s.category,
          coverUrl: s.cover_url || null,
          priceCents: s.store_price_cents,
          owned: viewerId ? !!db.prepare('SELECT 1 FROM store_purchases WHERE song_id = ? AND buyer_id = ?').get(s.id, viewerId) : false,
        }))
    : [];
  const rewards = getRewards(userId);
  if (rewards && !privileged) {
    delete rewards.canSaveStreak;
    delete rewards.savableStreak;
    delete rewards.streakSavedFor;
  }
  const stats: any = {
    wins,
    losses,
    streak,
    streakType,
    followers: (db.prepare('SELECT COUNT(*) AS c FROM follows WHERE creator_id = ?').get(userId) as any).c,
    songs: songs.length,
    championTitles: titles.c,
  };
  if (privileged) stats.earningsCents = user.total_earnings_cents || 0;
  return {
    ...safeUser(user, privileged),
    stats,
    isFollowing,
    rewards,
    songs: songs.map((s) => serializeSong(s, user)),
    store: privileged
      ? { active: storeActive, until: storeActive ? user.store_until || null : null, items: storeItems }
      : { items: storeItems },
  };
}

export function battleMinutesForMode(mode: string): number {
  return BATTLE_MINUTES[mode] ?? 10;
}

export function validCategory(category: string): boolean {
  return (CATEGORIES as readonly string[]).includes(category);
}

export { addDaysIso, addHoursIso, addMinutesIso };
