import { db, nowIso, addDaysIso } from './db.ts';
import { GENRES, CATEGORIES } from './config.ts';
import { HttpError } from './errors.ts';
import { broadcast, battleRoom, userRoom } from './bus.ts';
import { getUserById, notify, validCategory } from './engine.ts';
import { deleteChatMessage } from './chat.ts';
import { publicUser } from './social.ts';

const REPORT_TARGETS = ['song', 'message', 'user', 'battle', 'category', 'genre', 'copyright'];
const SONG_TARGETS = ['song', 'category', 'genre', 'copyright'];

function normalizeTargetType(raw: string): string {
  const value = String(raw || '').trim().toLowerCase();
  const map: Record<string, string> = {
    chat: 'message',
    chat_message: 'message',
    genre_cheating: 'genre',
    category_cheating: 'category',
    copyright_claim: 'copyright',
    copyright_claims: 'copyright',
  };
  return map[value] || value;
}

function defaultReason(targetType: string): string {
  switch (targetType) {
    case 'genre':
      return 'Genre cheating';
    case 'category':
      return 'Category cheating';
    case 'copyright':
      return 'Copyright claim';
    case 'message':
      return 'Flagged chat';
    default:
      return 'User report';
  }
}

function cancelLiveBattlesForSong(songId: number, reason: string): number {
  const live = db
    .prepare("SELECT id, song_a_id, song_b_id FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?)")
    .all(songId, songId) as any[];
  let count = 0;
  for (const b of live) {
    db.prepare("UPDATE battles SET status = 'cancelled', finished_at = ? WHERE id = ?").run(nowIso(), b.id);
    const creatorIds = db
      .prepare('SELECT DISTINCT creator_id FROM songs WHERE id IN (?, ?)')
      .all(b.song_a_id, b.song_b_id) as any[];
    for (const c of creatorIds) {
      notify(c.creator_id, 'battle_cancelled', 'Battle cancelled', `A live battle was cancelled by moderation: ${reason}`, `/battle/${b.id}`);
    }
    broadcast('battle:update', { battleId: b.id, status: 'cancelled', event: 'cancelled' }, battleRoom(b.id));
    broadcast('lobby:update', { battleId: b.id, status: 'cancelled' });
    count += 1;
  }
  return count;
}

function cancelLiveBattlesForCreator(userId: number, reason: string): number {
  const songs = db.prepare("SELECT id FROM songs WHERE creator_id = ? AND status = 'active'").all(userId) as any[];
  let count = 0;
  for (const s of songs) count += cancelLiveBattlesForSong(s.id, reason);
  return count;
}

function serializeReport(row: any): any {
  const reporter = row.reporter_id ? getUserById(row.reporter_id) : null;
  let target: any = null;
  if (SONG_TARGETS.includes(row.target_type)) {
    const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(row.target_id) as any;
    const creator = song ? getUserById(song.creator_id) : null;
    target = {
      kind: 'song',
      song: song
        ? {
            id: song.id,
            title: song.title,
            genre: song.genre,
            category: song.category,
            status: song.status,
            openGenre: !!song.open_genre,
            creatorId: song.creator_id,
            creatorName: creator?.name || 'Unknown',
            coverUrl: song.cover_url || null,
            labelNote: song.label_note || null,
          }
        : null,
      creator: publicUser(creator),
    };
  } else if (row.target_type === 'message') {
    const message = db.prepare('SELECT * FROM messages WHERE id = ?').get(row.target_id) as any;
    const author = message ? getUserById(message.user_id) : null;
    target = {
      kind: 'message',
      message: message
        ? {
            id: message.id,
            roomType: message.room_type,
            roomId: message.room_id,
            body: message.body,
            createdAt: message.created_at,
            deleted: !!message.deleted,
            userId: message.user_id,
            userName: author?.name || 'Unknown',
          }
        : null,
    };
  } else if (row.target_type === 'user') {
    const user = getUserById(row.target_id);
    target = { kind: 'user', user: user ? { ...publicUser(user), role: user.role, suspended: !!user.suspended, points: user.points || 0 } : null };
  } else if (row.target_type === 'battle') {
    const battle = db.prepare('SELECT * FROM battles WHERE id = ?').get(row.target_id) as any;
    const songA = battle ? (db.prepare('SELECT id, title, genre, creator_id FROM songs WHERE id = ?').get(battle.song_a_id) as any) : null;
    const songB = battle ? (db.prepare('SELECT id, title, genre, creator_id FROM songs WHERE id = ?').get(battle.song_b_id) as any) : null;
    target = {
      kind: 'battle',
      battle: battle
        ? {
            id: battle.id,
            title: battle.title,
            mode: battle.mode,
            status: battle.status,
            startsAt: battle.starts_at,
            endsAt: battle.ends_at,
            songA: songA ? { id: songA.id, title: songA.title, genre: songA.genre } : null,
            songB: songB ? { id: songB.id, title: songB.title, genre: songB.genre } : null,
          }
        : null,
    };
  }
  return {
    id: row.id,
    targetType: row.target_type,
    targetId: row.target_id,
    reason: row.reason,
    details: row.details || '',
    status: row.status,
    source: row.source,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
    resolution: row.resolution || '',
    reporter: reporter ? { id: reporter.id, name: reporter.name, handle: reporter.handle } : null,
    target,
  };
}

export function createReport(reporterId: number, input: any): any {
  const reporter = getUserById(reporterId);
  if (!reporter) throw new HttpError(401, 'Log in to send a report.');
  if (reporter.suspended) throw new HttpError(403, 'This account is suspended.');
  const targetType = normalizeTargetType(input?.targetType);
  if (!REPORT_TARGETS.includes(targetType)) {
    throw new HttpError(400, 'Report type must be song, message, user, battle, category, genre, or copyright.');
  }
  const targetId = Number(input?.targetId);
  if (!Number.isFinite(targetId) || targetId <= 0) throw new HttpError(400, 'Choose what to report.');
  const reason = (String(input?.reason || '').trim() || defaultReason(targetType)).slice(0, 140);
  const details = String(input?.details || '').trim().slice(0, 1000);

  if (SONG_TARGETS.includes(targetType)) {
    const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(targetId) as any;
    if (!song) throw new HttpError(404, 'Song not found.');
  } else if (targetType === 'message') {
    const msg = db.prepare('SELECT id FROM messages WHERE id = ?').get(targetId);
    if (!msg) throw new HttpError(404, 'Message not found.');
  } else if (targetType === 'user') {
    const user = getUserById(targetId);
    if (!user) throw new HttpError(404, 'User not found.');
    if (targetId === reporterId) throw new HttpError(400, 'You cannot report yourself.');
  } else if (targetType === 'battle') {
    const battle = db.prepare('SELECT id FROM battles WHERE id = ?').get(targetId);
    if (!battle) throw new HttpError(404, 'Battle not found.');
  }

  const existing = db
    .prepare(
      "SELECT * FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND reason = ? AND status = 'open' LIMIT 1",
    )
    .get(reporterId, targetType, targetId, reason) as any;
  if (existing) {
    return { report: serializeReport(existing), alreadyReported: true, message: 'This report is already in the human review queue.' };
  }

  const info = db
    .prepare(
      "INSERT INTO reports (reporter_id, target_type, target_id, reason, details, source, created_at) VALUES (?, ?, ?, ?, ?, 'user', ?)",
    )
    .run(reporterId, targetType, targetId, reason, details, nowIso());
  // Human review only: a report never auto-bans or auto-removes content.
  // Copyright claims pull the song from Artist Store sale right away while a human reviews it.
  let pulledFromSale = false;
  if (targetType === 'copyright') {
    const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(targetId) as any;
    if (song && song.store_active) {
      db.prepare('UPDATE songs SET store_active = 0 WHERE id = ?').run(song.id);
      pulledFromSale = true;
      notify(
        song.creator_id,
        'store_pulled',
        'Song pulled from Artist Store',
        `"${song.title}" was pulled from sale after a copyright claim. A human will review the claim. You can contact the stage admin with proof of ownership.`,
        `/song/${song.id}`,
      );
      broadcast('store:update', { songId: song.id, storeActive: false }, userRoom(song.creator_id));
    }
  }
  const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(info.lastInsertRowid);
  return {
    report: serializeReport(report),
    alreadyReported: false,
    pulledFromSale,
    message: pulledFromSale
      ? 'Copyright claim sent for human review. The song is pulled from Artist Store sale right away.'
      : 'Report sent for human review.',
  };
}

export function getAdminQueue(status = 'open', limit = 100): any {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const counts = {
    open: (db.prepare("SELECT COUNT(*) AS c FROM reports WHERE status = 'open'").get() as any).c,
    resolved: (db.prepare("SELECT COUNT(*) AS c FROM reports WHERE status = 'resolved'").get() as any).c,
    dismissed: (db.prepare("SELECT COUNT(*) AS c FROM reports WHERE status = 'dismissed'").get() as any).c,
  };
  const where = status === 'all' ? '' : 'WHERE status = ?';
  const params: any[] = status === 'all' ? [] : [['open', 'resolved', 'dismissed'].includes(status) ? status : 'open'];
  const rows = db
    .prepare(`SELECT * FROM reports ${where} ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, id DESC LIMIT ?`)
    .all(...params, safeLimit) as any[];
  return {
    reports: rows.map(serializeReport),
    counts: { ...counts, total: counts.open + counts.resolved + counts.dismissed },
    status: status === 'all' ? 'all' : params[0],
    serverNow: nowIso(),
  };
}

function findReportedUserId(report: any): number | null {
  if (SONG_TARGETS.includes(report.target_type)) {
    const song = db.prepare('SELECT creator_id FROM songs WHERE id = ?').get(report.target_id) as any;
    return song?.creator_id || null;
  }
  if (report.target_type === 'message') {
    const msg = db.prepare('SELECT user_id FROM messages WHERE id = ?').get(report.target_id) as any;
    return msg?.user_id || null;
  }
  if (report.target_type === 'user') return report.target_id;
  return null;
}

export function resolveReport(reportId: number, adminId: number, input: any): any {
  const admin = getUserById(adminId);
  if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Admin only.');
  const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId) as any;
  if (!report) throw new HttpError(404, 'Report not found.');
  if (report.status !== 'open') throw new HttpError(409, 'This report is already handled.');
  const action = String(input?.action || '').trim();
  const note = String(input?.note || '').trim().slice(0, 500);
  const reportedUserId = findReportedUserId(report);
  const reportedUser = reportedUserId ? getUserById(reportedUserId) : null;
  let status: 'resolved' | 'dismissed' = 'resolved';
  let resolution = note;

  if (action === 'dismiss') {
    status = 'dismissed';
    resolution = note || 'Dismissed after human review. No action taken.';
  } else if (action === 'warn') {
    if (!reportedUser) throw new HttpError(400, 'No user is linked to this report.');
    resolution = `Warning sent.${note ? ' ' + note : ''}`;
    notify(
      reportedUser.id,
      'moderation_warning',
      'Moderation warning',
      `A moderator reviewed a report (${report.reason}). Warning: ${note || 'Follow the stage rules.'}`,
      '',
    );
  } else if (action === 'remove_content') {
    if (SONG_TARGETS.includes(report.target_type)) {
      const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(report.target_id) as any;
      if (!song) throw new HttpError(404, 'Song not found.');
      db.prepare("UPDATE songs SET status = 'removed', store_active = 0, flag_reason = ? WHERE id = ?").run(`${report.reason}${note ? ': ' + note : ''}`, song.id);
      cancelLiveBattlesForSong(song.id, `song removed by moderation (${report.reason})`);
      if (reportedUser) {
        notify(reportedUser.id, 'moderation_removed', 'Song removed from stage', `"${song.title}" was removed after human review: ${report.reason}`, `/u/${reportedUser.id}`);
      }
      resolution = `Song removed from stage.${note ? ' ' + note : ''}`;
    } else if (report.target_type === 'message') {
      const msg = deleteChatMessage(report.target_id);
      resolution = `Chat message removed.${note ? ' ' + note : ''}`;
      if (reportedUser && msg) {
        notify(reportedUser.id, 'moderation_removed', 'Chat message removed', 'A moderator removed one of your chat messages after review.', '');
      }
    } else if (report.target_type === 'battle') {
      const battle = db.prepare('SELECT * FROM battles WHERE id = ?').get(report.target_id) as any;
      if (!battle) throw new HttpError(404, 'Battle not found.');
      if (battle.status === 'live') {
        db.prepare("UPDATE battles SET status = 'cancelled', finished_at = ? WHERE id = ?").run(nowIso(), battle.id);
        broadcast('battle:update', { battleId: battle.id, status: 'cancelled', event: 'cancelled' }, battleRoom(battle.id));
        broadcast('lobby:update', { battleId: battle.id, status: 'cancelled' });
      }
      resolution = `Battle cancelled by moderation.${note ? ' ' + note : ''}`;
    } else {
      throw new HttpError(400, 'Remove content works on songs, chat messages, or battles. Use suspend for accounts.');
    }
  } else if (action === 'suspend') {
    if (!reportedUser) throw new HttpError(400, 'No user is linked to this report.');
    if (reportedUser.role === 'admin') throw new HttpError(400, 'Admin accounts cannot be suspended here.');
    const days = Math.min(Math.max(Number(input?.days) || 7, 1), 365);
    db.prepare('UPDATE users SET suspended = 1, suspended_reason = ? WHERE id = ?').run(`${report.reason}${note ? ': ' + note : ''}`, reportedUser.id);
    cancelLiveBattlesForCreator(reportedUser.id, 'creator suspended by moderation');
    db.prepare("UPDATE songs SET status = 'suspended', store_active = 0, flag_reason = ? WHERE creator_id = ? AND status = 'active'").run(
      `Creator suspended: ${report.reason}`,
      reportedUser.id,
    );
    resolution = `User suspended for ${days} ${days === 1 ? 'day' : 'days'}.${note ? ' ' + note : ''}`;
  } else if (action === 'reclassify') {
    if (!SONG_TARGETS.includes(report.target_type)) throw new HttpError(400, 'Reclassify works on a reported song.');
    const song = db.prepare('SELECT * FROM songs WHERE id = ?').get(report.target_id) as any;
    if (!song) throw new HttpError(404, 'Song not found.');
    const newGenre = input?.genre !== undefined && input?.genre !== '' ? String(input.genre) : null;
    const newCategory = input?.category !== undefined && input?.category !== '' ? String(input.category) : null;
    if (!newGenre && !newCategory) throw new HttpError(400, 'Pick a corrected genre or category.');
    if (newGenre && !(GENRES as readonly string[]).includes(newGenre)) throw new HttpError(400, 'Choose one of the locked genres.');
    if (newCategory && !validCategory(newCategory)) throw new HttpError(400, 'Choose a valid category.');
    const genre = newGenre || song.genre;
    const category = newCategory || song.category;
    db.prepare('UPDATE songs SET genre = ?, category = ?, open_genre = 0 WHERE id = ?').run(genre, category, song.id);
    cancelLiveBattlesForSong(song.id, 'song reclassified by moderation');
    if (reportedUser) {
      notify(
        reportedUser.id,
        'moderation_reclassify',
        'Song updated by moderator',
        `"${song.title}" was moved to ${genre} / ${category} after human review.`,
        `/song/${song.id}`,
      );
    }
    resolution = `Song reclassified to ${genre} / ${category}.${note ? ' ' + note : ''}`;
  } else {
    throw new HttpError(400, 'Action must be dismiss, warn, remove_content, suspend, or reclassify.');
  }

  db.prepare('UPDATE reports SET status = ?, resolved_at = ?, resolved_by = ?, resolution = ? WHERE id = ?').run(
    status,
    nowIso(),
    adminId,
    resolution,
    report.id,
  );
  if (report.reporter_id && report.reporter_id !== adminId) {
    notify(
      report.reporter_id,
      'report_resolved',
      'Report reviewed',
      `A moderator ${status === 'dismissed' ? 'dismissed' : 'resolved'} your report (${report.reason}). ${resolution}`,
      '',
    );
  }
  if (reportedUser && action !== 'dismiss') {
    broadcast('moderation:update', { action, userId: reportedUser.id }, userRoom(reportedUser.id));
  }
  return {
    report: serializeReport(db.prepare('SELECT * FROM reports WHERE id = ?').get(report.id)),
    action,
    resolution,
  };
}

export { cancelLiveBattlesForSong, cancelLiveBattlesForCreator };
