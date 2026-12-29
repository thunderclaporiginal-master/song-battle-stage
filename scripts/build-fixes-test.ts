// Builder test for the latest Song Face-Off fixes. Runs against an isolated test
// database and upload folder, then removes them. It never touches the site data.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'data-buildfix-test');
const UPLOAD_DIR = path.join(ROOT, 'uploads-buildfix-test');
const ENV = {
  ...process.env,
  SBS_DATA_DIR: DATA_DIR,
  SBS_UPLOAD_DIR: UPLOAD_DIR,
  PORT: '3213',
  JWT_SECRET: 'build-fixes-test-secret',
  STRIPE_SECRET_KEY: '',
  RESEND_API_KEY: '',
};

let passed = 0;
function ok(cond: any, label: string, extra?: any): void {
  if (cond) {
    passed += 1;
    console.log(`PASS  ${label}`);
  } else {
    console.log(`FAIL  ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    throw new Error(`Failed: ${label}`);
  }
}

let db: Database.Database;
function get<T = any>(sql: string, ...params: any[]): T {
  return db.prepare(sql).get(...params) as T;
}
function all<T = any>(sql: string, ...params: any[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}
function run(sql: string, ...params: any[]): void {
  db.prepare(sql).run(...params);
}
const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();

function pastEnds(battleId: number): void {
  run('UPDATE battles SET ends_at = ? WHERE id = ?', iso(-1000), battleId);
}

function addVotes(battleId: number, songA: number, songB: number, aVotes: number, bVotes: number, voterIds: number[]): void {
  let index = 0;
  for (let i = 0; i < aVotes; i += 1) {
    run(
      'INSERT INTO votes (battle_id, user_id, song_id, listened_a, listened_b, created_at) VALUES (?, ?, ?, 21, 21, ?)',
      battleId,
      voterIds[index],
      songA,
      iso(),
    );
    index += 1;
  }
  for (let i = 0; i < bVotes; i += 1) {
    run(
      'INSERT INTO votes (battle_id, user_id, song_id, listened_a, listened_b, created_at) VALUES (?, ?, ?, 21, 21, ?)',
      battleId,
      voterIds[index],
      songB,
      iso(),
    );
    index += 1;
  }
}

async function main(): Promise<void> {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  console.log('Seeding isolated build-fixes builder test database...');
  execFileSync('npx', ['tsx', 'server/seed.ts', '--reset'], { cwd: ROOT, env: ENV, stdio: 'ignore' });
  process.env.SBS_DATA_DIR = DATA_DIR;
  process.env.SBS_UPLOAD_DIR = UPLOAD_DIR;
  process.env.JWT_SECRET = ENV.JWT_SECRET;
  process.env.STRIPE_SECRET_KEY = '';
  process.env.RESEND_API_KEY = '';

  const engine = await import('../server/engine.ts');
  await import('../server/money.ts');
  db = new Database(path.join(DATA_DIR, 'stage.db'));

  const fans = all<{ id: number }>("SELECT id FROM users WHERE role = 'fan' ORDER BY id ASC").map((r) => r.id);
  const voters = [...fans, 5, 6, 8, 9, 10];
  ok(fans.length >= 8 && voters.length >= 10, 'builder test has enough voter accounts');

  const liveSongs = new Set<number>(
    all<{ song_a_id: number; song_b_id: number }>("SELECT song_a_id, song_b_id FROM battles WHERE status = 'live'")
      .flatMap((b) => [b.song_a_id, b.song_b_id]),
  );
  const songs = all<{ id: number; creator_id: number; duration_sec: number; title: string }>(
    "SELECT id, creator_id, duration_sec, title FROM songs WHERE status = 'active' ORDER BY id ASC",
  ).filter((s) => !liveSongs.has(s.id));
  ok(songs.length >= 8, 'builder test has enough free songs', songs.length);
  const pickSongs = songs.slice(0, 8);
  const songA = pickSongs[0];
  const songB = pickSongs[1];
  const songC = pickSongs[2];
  const songD = pickSongs[3];
  const songE = pickSongs[4];
  const songF = pickSongs[5];
  const songG = pickSongs[6];
  const songH = pickSongs[7];

  // ---------------------------------------------------------------------------
  // Step 8a: two 8 minute songs give at least an 18 minute window.
  // ---------------------------------------------------------------------------
  console.log('\nBattle window...');
  run('UPDATE songs SET duration_sec = 480 WHERE id IN (?, ?)', songA.id, songB.id);
  const windowBattleId = engine.createBattle({ songAId: songA.id, songBId: songB.id, mode: 'open_war', notifyCreators: false });
  const windowRow = get<any>('SELECT * FROM battles WHERE id = ?', windowBattleId);
  const windowSeconds = (new Date(windowRow.ends_at).getTime() - new Date(windowRow.starts_at).getTime()) / 1000;
  ok(windowSeconds >= 1080, 'two 8 minute songs get at least an 18 minute battle window', windowSeconds);
  ok(windowSeconds <= 1085, 'battle window uses the actual durations plus 120 seconds, not a huge value', windowSeconds);

  // ---------------------------------------------------------------------------
  // Step 8b: regular exact tie is a draw (no winner, no win or loss, no random).
  // ---------------------------------------------------------------------------
  console.log('\nRegular battle draw...');
  const beforeStats = get<any>('SELECT (SELECT wins FROM songs WHERE id = ?) AS aw, (SELECT wins FROM songs WHERE id = ?) AS bw, (SELECT losses FROM songs WHERE id = ?) AS al, (SELECT losses FROM songs WHERE id = ?) AS bl', songA.id, songB.id, songA.id, songB.id);
  addVotes(windowBattleId, songA.id, songB.id, 1, 1, voters);
  pastEnds(windowBattleId);
  engine.finalizeBattle(windowBattleId);
  const drawRow = get<any>('SELECT * FROM battles WHERE id = ?', windowBattleId);
  ok(drawRow.status === 'finished', 'tied regular battle is finished');
  ok(drawRow.winner_song_id === null && drawRow.tie_break === null, 'tied regular battle has no winner and no tie-break', drawRow);
  const afterStats = get<any>('SELECT (SELECT wins FROM songs WHERE id = ?) AS aw, (SELECT wins FROM songs WHERE id = ?) AS bw, (SELECT losses FROM songs WHERE id = ?) AS al, (SELECT losses FROM songs WHERE id = ?) AS bl', songA.id, songB.id, songA.id, songB.id);
  ok(JSON.stringify(beforeStats) === JSON.stringify(afterStats), 'draw gives neither song a win or loss', { beforeStats, afterStats });
  const drawDetail = engine.getBattleDetail(windowBattleId, null);
  ok(drawDetail.isDraw === true && drawDetail.winnerSongId === null, 'battle detail reports a draw with no winner');
  const drawNote = get<any>("SELECT * FROM notifications WHERE kind = 'battle_result' AND title = 'Draw' ORDER BY id DESC LIMIT 1");
  ok(!!drawNote && /ended in a draw/.test(drawNote.body) && /Neither song gets a win or loss/.test(drawNote.body), 'both creators get the draw notice');
  ok(!/random stage draw/i.test(JSON.stringify(drawDetail)), 'draw detail has no random stage draw wording');

  // ---------------------------------------------------------------------------
  // Helper: create a live tournament with entries, match, and battle.
  // ---------------------------------------------------------------------------
  function makeTournament(name: string, feeCents: number, entries: Array<{ song: any; minutesAgo: number }>, round: number, position: number, opts: { finalOnly?: boolean } = {}) {
    const tInfo = db
      .prepare(
        "INSERT INTO tournaments (name, mode, description, status, entry_fee_cents, max_entries, starts_at, created_at, started_at) VALUES (?, 'weekend', '', 'live', ?, 8, ?, ?, ?)",
      )
      .run(name, feeCents, iso(-3600_000), iso(-3600_000), iso(-3600_000));
    const tournamentId = Number(tInfo.lastInsertRowid);
    let seed = 0;
    for (const e of entries) {
      seed += 1;
      run(
        'INSERT INTO tournament_entries (tournament_id, user_id, song_id, seed, paid_cents, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        tournamentId,
        e.song.creator_id,
        e.song.id,
        seed,
        feeCents,
        iso(-e.minutesAgo * 60_000),
      );
    }
    const mInfo = db
      .prepare("INSERT INTO tournament_matches (tournament_id, round, position, song_a_id, song_b_id, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)")
      .run(tournamentId, round, position, entries[0].song.id, entries[1].song.id, iso());
    const matchId = Number(mInfo.lastInsertRowid);
    const battleId = engine.createBattle({
      songAId: entries[0].song.id,
      songBId: entries[1].song.id,
      mode: 'weekend',
      title: `${name} · Round ${round}`,
      tournamentId,
      bracketMatchId: matchId,
      notifyCreators: false,
      battleGenre: null,
    });
    run("UPDATE tournament_matches SET battle_id = ?, status = 'live' WHERE id = ?", battleId, matchId);
    return { tournamentId, matchId, battleId };
  }

  // ---------------------------------------------------------------------------
  // Step 8b: paid tournament tie plays one free replay; a tied or zero-vote
  // replay advances the song entered first. Decisive replay advances the vote winner.
  // ---------------------------------------------------------------------------
  console.log('\nTournament tie replay...');
  const t1 = makeTournament('Builder Tie Cup', 500, [
    { song: songC, minutesAgo: 5 },
    { song: songD, minutesAgo: 2 },
  ], 1, 0);
  const entryCountBefore = get<any>('SELECT COUNT(*) AS c FROM tournament_entries WHERE tournament_id = ?', t1.tournamentId).c;
  addVotes(t1.battleId, songC.id, songD.id, 5, 5, voters.slice(0, 10));
  pastEnds(t1.battleId);
  engine.finalizeBattle(t1.battleId);
  const tieOriginal = get<any>('SELECT * FROM battles WHERE id = ?', t1.battleId);
  ok(tieOriginal.status === 'finished' && tieOriginal.winner_song_id === null && tieOriginal.tie_break === null, 'paid tournament tie ends the first battle as a draw');
  const replays = all<any>('SELECT * FROM battles WHERE replay_of = ?', t1.battleId);
  ok(replays.length === 1, 'exactly one free replay battle is created', replays.length);
  const replay1 = replays[0];
  ok(replay1.status === 'live' && replay1.tournament_id === t1.tournamentId && replay1.bracket_match_id === t1.matchId, 'replay is live in the same tournament and bracket match');
  ok(replay1.id !== t1.battleId && replay1.pool_cents === 0, 'replay is a new battle with no extra pool or charge');
  const replayWindow = (new Date(replay1.ends_at).getTime() - new Date(replay1.starts_at).getTime()) / 1000;
  ok(replayWindow >= Math.max(20 * 60, songC.duration_sec + songD.duration_sec + 120), 'replay uses the same battle window minimum rule', replayWindow);
  const matchAfterTie = get<any>('SELECT * FROM tournament_matches WHERE id = ?', t1.matchId);
  ok(matchAfterTie.battle_id === replay1.id && matchAfterTie.status === 'live' && matchAfterTie.winner_song_id === null, 'bracket match points at the live replay');
  ok(get<any>('SELECT COUNT(*) AS c FROM tournament_entries WHERE tournament_id = ?', t1.tournamentId).c === entryCountBefore, 'tie replay does not remove or refund entries');
  pastEnds(replay1.id);
  engine.finalizeBattle(replay1.id);
  const replay1Row = get<any>('SELECT * FROM battles WHERE id = ?', replay1.id);
  const matchAfterReplayTie = get<any>('SELECT * FROM tournament_matches WHERE id = ?', t1.matchId);
  ok(replay1Row.status === 'finished' && replay1Row.winner_song_id === null, 'zero-vote replay ends as a draw with no vote winner');
  ok(matchAfterReplayTie.status === 'done' && matchAfterReplayTie.winner_song_id === songC.id, 'replay tie or zero votes advances the song entered first', matchAfterReplayTie);
  ok(all<any>('SELECT * FROM battles WHERE replay_of = ?', replay1.id).length === 0, 'replay never creates a second replay');

  // Decisive replay: more votes wins.
  const t1b = makeTournament('Builder Replay Votes Cup', 500, [
    { song: songD, minutesAgo: 6 },
    { song: songC, minutesAgo: 1 },
  ], 1, 1);
  addVotes(t1b.battleId, songD.id, songC.id, 5, 5, voters.slice(0, 10));
  pastEnds(t1b.battleId);
  engine.finalizeBattle(t1b.battleId);
  const replay1b = get<any>('SELECT * FROM battles WHERE replay_of = ?', t1b.battleId);
  ok(!!replay1b, 'second tied tournament battle creates its replay');
  addVotes(replay1b.id, replay1b.song_a_id, replay1b.song_b_id, 4, 6, voters.slice(0, 10));
  pastEnds(replay1b.id);
  engine.finalizeBattle(replay1b.id);
  const match1b = get<any>('SELECT * FROM tournament_matches WHERE id = ?', t1b.matchId);
  const replay1bRow = get<any>('SELECT * FROM battles WHERE id = ?', replay1b.id);
  ok(match1b.status === 'done' && match1b.winner_song_id === replay1bRow.winner_song_id && replay1bRow.winner_song_id !== null, 'decisive replay advances the vote winner', { match1b, replay1bRow });

  // ---------------------------------------------------------------------------
  // Step 8b final: in the final round, a replay tie/no votes advances the
  // first-entered song and crowns it champion.
  // ---------------------------------------------------------------------------
  console.log('\nTournament final replay...');
  const t2 = makeTournament('Builder Final Cup', 0, [
    { song: songE, minutesAgo: 9 },
    { song: songF, minutesAgo: 3 },
  ], 3, 0);
  ok(!!t2.matchId, 'final match is set up');
  addVotes(t2.battleId, songE.id, songF.id, 2, 2, voters.slice(0, 4));
  pastEnds(t2.battleId);
  engine.finalizeBattle(t2.battleId);
  const finalReplay = get<any>('SELECT * FROM battles WHERE replay_of = ?', t2.battleId);
  ok(!!finalReplay && finalReplay.status === 'live', 'final tie creates one free replay');
  pastEnds(finalReplay.id);
  engine.finalizeBattle(finalReplay.id);
  const finalMatch = get<any>('SELECT * FROM tournament_matches WHERE id = ?', t2.matchId);
  const finalTournament = get<any>('SELECT * FROM tournaments WHERE id = ?', t2.tournamentId);
  ok(finalMatch.winner_song_id === songE.id, 'final replay tie or zero votes advances the first-entered finalist', finalMatch);
  ok(finalTournament.status === 'finished' && finalTournament.winner_song_id === songE.id, 'first-entered finalist becomes champion', finalTournament);

  // ---------------------------------------------------------------------------
  // Paid tournament low-vote rule stays: extend once, then cancel and remove
  // the two entries for refund.
  // ---------------------------------------------------------------------------
  console.log('\nPaid tournament low votes...');
  const t3 = makeTournament('Builder Low Vote Cup', 500, [
    { song: songG, minutesAgo: 5 },
    { song: songH, minutesAgo: 2 },
  ], 1, 2);
  addVotes(t3.battleId, songG.id, songH.id, 2, 1, voters.slice(0, 3));
  pastEnds(t3.battleId);
  engine.finalizeBattle(t3.battleId);
  const low1 = get<any>('SELECT * FROM battles WHERE id = ?', t3.battleId);
  ok(low1.status === 'live' && low1.extension_used === 1, 'paid tournament below 10 votes extends once and stays live');
  const extWindow = (new Date(low1.ends_at).getTime() - Date.now()) / 1000;
  const origWindow = (new Date(low1.ends_at).getTime() - new Date(low1.starts_at).getTime()) / 1000;
  ok(extWindow > 0 && Math.abs(extWindow - origWindow) < 20, 'extension uses the same length as the original voting window', { extWindow, origWindow });
  pastEnds(t3.battleId);
  engine.finalizeBattle(t3.battleId);
  const low2 = get<any>('SELECT * FROM battles WHERE id = ?', t3.battleId);
  const lowMatch = get<any>('SELECT * FROM tournament_matches WHERE id = ?', t3.matchId);
  ok(low2.status === 'cancelled' && low2.winner_song_id === null, 'still below 10 votes after one extension cancels the matchup');
  ok(/10 valid votes/.test(low2.cancel_reason || '') && /refunded in full/.test(low2.cancel_reason || ''), 'low-vote cancel note states the 10 vote minimum and full refund');
  ok(lowMatch.status === 'cancelled' && lowMatch.winner_song_id === null, 'low-vote matchup is marked cancelled');
  const lowEntries = all<any>('SELECT * FROM tournament_entries WHERE tournament_id = ?', t3.tournamentId);
  ok(lowEntries.length === 0, 'cancelled low-vote matchup removes both entries so creators can re-enter', lowEntries.length);
  ok(all<any>('SELECT * FROM battles WHERE replay_of = ?', t3.battleId).length === 0, 'low-vote matchup does not create a replay');

  db.close();
  console.log(`\nBuild-fixes builder checks passed: ${passed}`);
}

main()
  .catch((err) => {
    console.error('\nBuild-fixes builder test failed:', err?.message || err);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      db?.close();
    } catch { /* ignore */ }
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  });
