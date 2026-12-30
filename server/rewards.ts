import { db, nowIso } from './db.ts';
import { HttpError } from './errors.ts';
import { broadcast, userRoom } from './bus.ts';

// Fan rewards: daily vote streak, points, and badges.
// Rewards never change votes, scores, or match results. They only mark fan activity.

export interface BadgeDef {
  key: string;
  name: string;
  blurb: string;
  icon: string;
}

export const BADGES: BadgeDef[] = [
  { key: 'first_vote', name: 'First Vote', blurb: 'Vote in your first battle.', icon: '🗳️' },
  { key: 'regular_10', name: 'Regular Voter', blurb: 'Vote in 10 battles.', icon: '🎟️' },
  { key: 'loyal_fan', name: 'Loyal Fan', blurb: 'Vote in 25 battles.', icon: '💛' },
  { key: 'streak_3', name: 'On a Roll', blurb: 'Vote 3 days in a row.', icon: '🔥' },
  { key: 'streak_7', name: 'Week Warrior', blurb: 'Vote 7 days in a row.', icon: '⚡' },
  { key: 'sharp_eye', name: 'Sharp Eye', blurb: 'Call 5 winners before you vote.', icon: '🎯' },
  { key: 'golden_ear', name: 'Golden Ear', blurb: 'Get 10 AI-vs-human calls right.', icon: '👂' },
  { key: 'first_win', name: 'First Win', blurb: 'Win your first battle as a creator.', icon: '🏆' },
  { key: 'win_streak_5', name: 'Five in a Row', blurb: 'Win 5 battles in a row as a creator.', icon: '💎' },
];

function dayKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function daysAgoKey(days: number): string {
  return dayKey(new Date(Date.now() - days * 86400_000));
}

function yesterdayKey(): string {
  return daysAgoKey(1);
}

// Monday of the current UTC week. Used to limit the free streak save to once a week.
function weekKey(): string {
  const d = new Date();
  const day = (d.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return monday.toISOString().slice(0, 10);
}

export function votedToday(user: any): boolean {
  return !!user && user.last_vote_day === dayKey();
}

// A fan can save a broken streak free once a week. A save covers one missed day.
export function canSaveStreak(user: any): boolean {
  if (!user || !user.last_vote_day) return false;
  if ((user.vote_streak || 0) <= 0) return false;
  if (user.last_vote_day !== daysAgoKey(2)) return false;
  if (user.streak_saved_for === yesterdayKey()) return false;
  return user.streak_save_week !== weekKey();
}

export function saveVoteStreak(userId: number): any {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
  if (!user) throw new HttpError(404, 'Account not found.');
  if (!canSaveStreak(user)) {
    if (user.streak_save_week === weekKey()) {
      throw new HttpError(409, 'You already used your free streak save this week.');
    }
    throw new HttpError(409, 'Your streak is not at risk. You can save it after you miss a day.');
  }
  db.prepare('UPDATE users SET streak_saved_for = ?, streak_save_week = ? WHERE id = ?').run(yesterdayKey(), weekKey(), userId);
  return getRewards(userId);
}

export function savableStreak(user: any): number {
  return canSaveStreak(user) ? user.vote_streak || 0 : 0;
}

export function effectiveVoteStreak(user: any): number {
  if (!user || !user.last_vote_day) return 0;
  const today = dayKey();
  if (user.last_vote_day === today || user.last_vote_day === yesterdayKey()) {
    return user.vote_streak || 0;
  }
  if (user.last_vote_day === daysAgoKey(2) && user.streak_saved_for === yesterdayKey()) {
    return user.vote_streak || 0;
  }
  return 0;
}

export function touchVoteStreak(userId: number): { streak: number; best: number; continued: boolean; countedToday: boolean } {
  const user = db
    .prepare('SELECT id, vote_streak, vote_streak_best, last_vote_day, streak_saved_for FROM users WHERE id = ?')
    .get(userId) as any;
  if (!user) return { streak: 0, best: 0, continued: false, countedToday: false };
  const today = dayKey();
  const last = user.last_vote_day || null;
  const current = user.vote_streak || 0;
  const best = user.vote_streak_best || 0;
  if (last === today) {
    return { streak: current, best, continued: false, countedToday: false };
  }
  const bridged = last === daysAgoKey(2) && user.streak_saved_for === yesterdayKey();
  const next = last === yesterdayKey() || bridged ? current + 1 : 1;
  const nextBest = Math.max(best, next);
  db.prepare('UPDATE users SET vote_streak = ?, vote_streak_best = ?, last_vote_day = ? WHERE id = ?').run(next, nextBest, today, userId);
  return { streak: next, best: nextBest, continued: current > 0 && next > 1, countedToday: true };
}

function userRewardStats(userId: number): { votesCast: number; correctCalls: number; bestEarCorrect: number; streak: number } {
  const votesCast = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE user_id = ?').get(userId) as any).c;
  const correctCalls = (db.prepare('SELECT COUNT(*) AS c FROM predictions WHERE user_id = ? AND correct = 1').get(userId) as any).c;
  const user = db
    .prepare('SELECT id, vote_streak, vote_streak_best, last_vote_day, streak_saved_for, best_ear_correct FROM users WHERE id = ?')
    .get(userId) as any;
  return {
    votesCast,
    correctCalls,
    bestEarCorrect: user?.best_ear_correct || 0,
    streak: effectiveVoteStreak(user),
  };
}

// Creator badges: career wins and the current win streak.
function creatorWinStats(userId: number): { wins: number; winStreak: number } {
  const wins = (db.prepare('SELECT COALESCE(SUM(wins), 0) AS c FROM songs WHERE creator_id = ?').get(userId) as any).c || 0;
  const results = db
    .prepare(
      `SELECT b.winner_song_id AS winnerId, s.id AS songId
       FROM battles b JOIN songs s ON s.id IN (b.song_a_id, b.song_b_id)
       WHERE b.status = 'finished' AND s.creator_id = ?
       ORDER BY b.finished_at DESC LIMIT 30`,
    )
    .all(userId) as any[];
  let winStreak = 0;
  for (const r of results) {
    if (r.winnerId === r.songId) winStreak += 1;
    else break;
  }
  return { wins, winStreak };
}

// Give the user every badge they have earned now. Returns only the new badges.
export function awardBadges(userId: number): BadgeDef[] {
  const stats = userRewardStats(userId);
  const user = db.prepare('SELECT id, vote_streak_best FROM users WHERE id = ?').get(userId) as any;
  const bestStreak = Math.max(stats.streak, user?.vote_streak_best || 0);
  const creator = creatorWinStats(userId);
  const earned: Record<string, boolean> = {
    first_vote: stats.votesCast >= 1,
    regular_10: stats.votesCast >= 10,
    loyal_fan: stats.votesCast >= 25,
    streak_3: bestStreak >= 3,
    streak_7: bestStreak >= 7,
    sharp_eye: stats.correctCalls >= 5,
    golden_ear: stats.bestEarCorrect >= 10,
    first_win: creator.wins >= 1,
    win_streak_5: creator.winStreak >= 5,
  };
  const has = db.prepare('SELECT 1 FROM user_badges WHERE user_id = ? AND badge_key = ?');
  const insert = db.prepare('INSERT OR IGNORE INTO user_badges (user_id, badge_key, earned_at) VALUES (?, ?, ?)');
  const fresh: BadgeDef[] = [];
  for (const badge of BADGES) {
    if (!earned[badge.key]) continue;
    if (has.get(userId, badge.key)) continue;
    insert.run(userId, badge.key, nowIso());
    fresh.push(badge);
    badgeNotify(userId, badge);
  }
  return fresh;
}

function badgeNotify(userId: number, badge: BadgeDef): void {
  const title = `Badge earned: ${badge.name}`;
  const body = `${badge.icon} ${badge.blurb} See it on your profile.`;
  const info = db
    .prepare('INSERT INTO notifications (user_id, kind, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, 'badge', title, body, `/u/${userId}`, nowIso());
  broadcast('notification:new', { id: info.lastInsertRowid, kind: 'badge', title, body, link: `/u/${userId}`, createdAt: nowIso() }, userRoom(userId));
}

export function getRewards(userId: number): any {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
  if (!user) return null;
  const stats = userRewardStats(userId);
  const predictionsTotal = (db.prepare('SELECT COUNT(*) AS c FROM predictions WHERE user_id = ? AND correct IS NOT NULL').get(userId) as any).c;
  const rows = db.prepare('SELECT badge_key, earned_at FROM user_badges WHERE user_id = ?').all(userId) as any[];
  const earnedAt: Record<string, string> = {};
  for (const r of rows) earnedAt[r.badge_key] = r.earned_at;
  return {
    streak: stats.streak,
    streakBest: Math.max(user.vote_streak_best || 0, stats.streak),
    votedToday: votedToday(user),
    canSaveStreak: canSaveStreak(user),
    savableStreak: savableStreak(user),
    streakSavedFor: user.streak_saved_for || null,
    votesCast: stats.votesCast,
    correctCalls: stats.correctCalls,
    predictionsTotal,
    accuracy: predictionsTotal > 0 ? Math.round((stats.correctCalls / predictionsTotal) * 100) : 0,
    bestEarCorrect: stats.bestEarCorrect,
    points: user.points || 0,
    voterPoints: user.voter_points || 0,
    badges: BADGES.map((b) => ({
      key: b.key,
      name: b.name,
      blurb: b.blurb,
      icon: b.icon,
      earned: !!earnedAt[b.key],
      earnedAt: earnedAt[b.key] || null,
    })),
  };
}
