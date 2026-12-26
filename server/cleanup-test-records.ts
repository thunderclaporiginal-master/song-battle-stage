import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.ts';
import { UPLOAD_DIR } from './config.ts';

// One-time removal of the live clip test records made on 2026-12-26 (tag 11389).
// Temporary code: delete this file and its call in server/index.ts after the cleanup runs.
export function cleanupTestRecords11389(): void {
  const emails = ['zzclip-a-11389@example.com', 'zzclip-b-11389@example.com', 'zzclip-v-11389@example.com'];
  const titles = ['ZZ Clip Test Song A 11389', 'ZZ Clip Test Song B 11389'];
  const ph = (items: unknown[]) => items.map(() => '?').join(',');

  const userIds = (
    db.prepare(`SELECT id FROM users WHERE lower(email) IN (${ph(emails)})`).all(...emails) as Array<{ id: number }>
  ).map((r) => r.id);
  if (!userIds.length) {
    console.log('Test cleanup 11389: no test accounts found.');
    return;
  }
  const songs = db
    .prepare(`SELECT id, audio_url, cover_url FROM songs WHERE creator_id IN (${ph(userIds)}) AND title IN (${ph(titles)})`)
    .all(...userIds, ...titles) as Array<{ id: number; audio_url: string; cover_url: string | null }>;
  const songIds = songs.map((s) => s.id);
  const battleIds = songIds.length
    ? (
        db
          .prepare(`SELECT id FROM battles WHERE song_a_id IN (${ph(songIds)}) AND song_b_id IN (${ph(songIds)})`)
          .all(...songIds, ...songIds) as Array<{ id: number }>
      ).map((b) => b.id)
    : [];

  const counts: Record<string, number> = {};
  const run = (name: string, sql: string, params: unknown[]) => {
    if (!params.length) return;
    const info = db.prepare(sql).run(...params);
    if (info.changes) counts[name] = (counts[name] || 0) + info.changes;
  };
  db.pragma('foreign_keys = OFF');
  try {
    // Each column is matched only against ids of its own kind (user ids, song ids, battle ids).
    const byCol = (table: string, column: string, ids: unknown[]) => {
      if (ids.length) run(`${table}_${column}`, `DELETE FROM ${table} WHERE ${column} IN (${ph(ids)})`, ids);
    };
    const where2 = (table: string, colA: string, colB: string, ids: unknown[]) => {
      if (ids.length) run(`${table}_${colA}`, `DELETE FROM ${table} WHERE ${colA} IN (${ph(ids)}) OR ${colB} IN (${ph(ids)})`, [...ids, ...ids]);
    };

    const tx = db.transaction(() => {
      byCol('votes', 'battle_id', battleIds);
      byCol('votes', 'user_id', userIds);
      byCol('votes', 'song_id', songIds);
      byCol('predictions', 'battle_id', battleIds);
      byCol('predictions', 'user_id', userIds);
      byCol('predictions', 'song_id', songIds);
      byCol('battle_reactions', 'battle_id', battleIds);
      byCol('battle_reactions', 'user_id', userIds);
      if (battleIds.length) run('messages_battle', `DELETE FROM messages WHERE room_type = 'battle' AND room_id IN (${ph(battleIds)})`, battleIds);
      byCol('messages', 'user_id', userIds);
      byCol('queue', 'user_id', userIds);
      byCol('queue', 'song_id', songIds);
      byCol('queue', 'battle_id', battleIds);
      where2('challenges', 'challenger_id', 'challenged_id', userIds);
      where2('challenges', 'challenger_song_id', 'challenged_song_id', songIds);
      where2('challenges', 'battle_id', 'accepted_battle_id', battleIds);
      byCol('champions', 'user_id', userIds);
      byCol('champions', 'song_id', songIds);
      byCol('champions', 'battle_id', battleIds);
      byCol('tournament_entries', 'user_id', userIds);
      byCol('tournament_entries', 'song_id', songIds);
      byCol('room_entries', 'user_id', userIds);
      byCol('room_entries', 'song_id', songIds);
      where2('store_purchases', 'buyer_id', 'creator_id', userIds);
      byCol('store_purchases', 'song_id', songIds);
      if (battleIds.length) run('share_links_battle', `DELETE FROM share_links WHERE target_type = 'battle' AND target_id IN (${ph(battleIds)})`, battleIds);
      if (songIds.length) run('share_links_song', `DELETE FROM share_links WHERE target_type = 'song' AND target_id IN (${ph(songIds)})`, songIds);
      byCol('share_links', 'owner_id', userIds);
      byCol('reports', 'reporter_id', userIds);
      if (userIds.length) run('reports_target_user', `DELETE FROM reports WHERE target_type = 'user' AND target_id IN (${ph(userIds)})`, userIds);
      if (songIds.length) run('reports_target_song', `DELETE FROM reports WHERE target_type = 'song' AND target_id IN (${ph(songIds)})`, songIds);
      if (battleIds.length) run('reports_target_battle', `DELETE FROM reports WHERE target_type = 'battle' AND target_id IN (${ph(battleIds)})`, battleIds);
      byCol('sponsors', 'sponsor_user_id', userIds);
      byCol('sponsors', 'song_id', songIds);
      byCol('sponsors', 'battle_id', battleIds);
      where2('blocks', 'blocker_id', 'blocked_id', userIds);
      where2('follows', 'follower_id', 'creator_id', userIds);
      where2('payments', 'user_id', 'creator_id', userIds);
      byCol('ledger', 'user_id', userIds);
      byCol('payouts', 'user_id', userIds);
      byCol('refunds', 'user_id', userIds);
      byCol('password_resets', 'user_id', userIds);
      byCol('login_codes', 'user_id', userIds);
      byCol('user_badges', 'user_id', userIds);
      byCol('push_subscriptions', 'user_id', userIds);
      byCol('email_outbox', 'user_id', userIds);
      byCol('moderation_strikes', 'user_id', userIds);
      byCol('prize_awards', 'user_id', userIds);
      byCol('analytics_events', 'user_id', userIds);
      byCol('notifications', 'user_id', userIds);
      if (battleIds.length) run('notice_log_battle', `DELETE FROM notice_log WHERE target_type = 'battle' AND target_id IN (${ph(battleIds)})`, battleIds);
      if (battleIds.length) run('battles', `DELETE FROM battles WHERE id IN (${ph(battleIds)})`, battleIds);
      if (songIds.length) run('songs', `DELETE FROM songs WHERE id IN (${ph(songIds)})`, songIds);
      byCol('users', 'id', userIds);
    });
    tx();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  // Remove uploaded audio, cover art, and cached share files for these songs and battles.
  const files: string[] = [];
  for (const s of songs) {
    for (const url of [s.audio_url, s.cover_url]) {
      if (!url || !url.startsWith('/uploads/')) continue;
      const file = path.join(UPLOAD_DIR, url.slice('/uploads/'.length));
      if (path.resolve(file).startsWith(path.resolve(UPLOAD_DIR) + path.sep)) files.push(file);
    }
  }
  const shareDir = path.join(UPLOAD_DIR, 'share');
  const prefixes = [
    ...battleIds.flatMap((id) => [`clip-battle-${id}-`, `storyframe-battle-${id}-`, `card-battle-${id}-`, `.tmp-story-${id}-`]),
    ...songIds.flatMap((id) => [`clip-song-${id}-`, `frame-song-${id}-`, `card-song-${id}-`]),
  ];
  try {
    for (const name of fs.readdirSync(shareDir)) {
      if (prefixes.some((p) => name.startsWith(p))) files.push(path.join(shareDir, name));
    }
  } catch {
    // Share cache folder may not exist.
  }
  let removedFiles = 0;
  for (const file of files) {
    try {
      if (fs.existsSync(file)) {
        fs.rmSync(file, { force: true });
        removedFiles += 1;
      }
    } catch {
      // Best effort.
    }
  }
  console.log(
    `Test cleanup 11389 done. Accounts ${userIds.join(',')}; songs ${songIds.join(',') || 'none'}; battles ${battleIds.join(',') || 'none'}; files removed ${removedFiles}. Rows:`,
    JSON.stringify(counts),
  );
}
