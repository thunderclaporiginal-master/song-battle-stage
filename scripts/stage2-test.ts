/**
 * Stage 2 end-to-end test.
 * Runs against an isolated test database and upload folder, then removes them.
 * Covers: locked genres, same-genre matching, category preference, Open War,
 * Open Genre by choice, What-cha-Wanna-call-it rule, Daily Champion per genre,
 * leaderboards, creator profile records, challenges, rematch approval,
 * song battle history, all six notification kinds, genre pages, reports and admin queue.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const PORT = 3198;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.resolve('data-stage2-test');
const DB_PATH = path.join(DATA_DIR, 'test.db');
const UPLOAD_DIR = path.resolve('uploads-stage2-test');
const ENV = {
  ...process.env,
  PORT: String(PORT),
  SBS_DATA_DIR: DATA_DIR,
  SBS_DB_PATH: DB_PATH,
  SBS_UPLOAD_DIR: UPLOAD_DIR,
  JWT_SECRET: 'stage2-test-secret',
  APP_URL: BASE,
  SBS_DISABLE_DAILY: '1',
};

let passed = 0;
function ok(cond: unknown, label: string, extra?: unknown): asserts cond {
  if (!cond) {
    console.error(`FAIL  ${label}`, extra ?? '');
    throw new Error(`Assertion failed: ${label}`);
  }
  passed += 1;
  console.log(`PASS  ${label}`);
}

function makeWav(durationSec: number, freq: number, mod = 1): Buffer {
  const sr = 22050;
  const total = Math.floor(durationSec * sr);
  const buf = Buffer.alloc(44 + total * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + total * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(total * 2, 40);
  for (let i = 0; i < total; i++) {
    const t = i / sr;
    const amp = 0.25 * (1 + 0.5 * Math.sin(2 * Math.PI * 2 * t * mod));
    const v = amp * Math.sin(2 * Math.PI * freq * t) + 0.1 * Math.sin(2 * Math.PI * freq * 1.5 * t);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2);
  }
  return buf;
}

interface Reply { status: number; body: any }
async function call(method: string, url: string, token?: string, body?: any): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload: any = body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + url, { method, headers, body: payload });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, body: data };
}

async function waitForHealth(): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test server did not start.');
}

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, timeoutMs: number, label: string): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function forceEnd(battleId: number): void {
  const d = new Database(DB_PATH);
  try {
    d.prepare('UPDATE battles SET ends_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), battleId);
  } finally {
    d.close();
  }
}

let wavCounter = 0;
async function uploadSong(
  token: string,
  title: string,
  genre: string,
  category: 'AI' | 'Hybrid' | 'AI-Assisted' | 'Organic',
  opts: { openGenre?: boolean } = {},
): Promise<any> {
  wavCounter += 1;
  const wav = makeWav(24, 180 + wavCounter * 23, 1.1 + wavCounter * 0.05);
  const fd = new FormData();
  fd.append('audio', new Blob([wav], { type: 'audio/wav' }), `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.wav`);
  fd.append('title', title);
  fd.append('genre', genre);
  fd.append('category', category);
  fd.append('lyrics', `Test lyric for ${title}`);
  fd.append('explicit', 'false');
  fd.append('declaration', 'true');
  fd.append('openGenre', opts.openGenre ? 'true' : 'false');
  const res = await call('POST', '/api/songs', token, fd);
  if (res.status !== 201) throw new Error(`Upload failed for ${title}: ${JSON.stringify(res.body)}`);
  return res.body.song;
}

async function login(email: string, password: string): Promise<any> {
  const res = await call('POST', '/api/auth/login', undefined, { email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function register(email: string, name: string, role: 'creator' | 'fan', password = 'StageTwo123!'): Promise<any> {
  const res = await call('POST', '/api/auth/register', undefined, { email, password, name, role });
  if (res.status !== 201) throw new Error(`Register failed for ${email}: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function notifications(token: string): Promise<any[]> {
  const res = await call('GET', '/api/notifications', token);
  return res.body.items || [];
}

async function queueEnter(token: string, songId: number, mode: string): Promise<Reply> {
  return call('POST', '/api/matchmaking/enter', token, { songId, mode });
}

async function cancelQueue(token: string): Promise<void> {
  await call('POST', '/api/matchmaking/cancel', token, {});
}

async function queueEntries(token: string): Promise<any[]> {
  const res = await call('GET', '/api/matchmaking/queue', token);
  return res.body.entries || [];
}

const EMAIL_BY_HANDLE: Record<string, string> = {
  novavale: 'nova', mayastone: 'maya', kairojune: 'kairo', jaxriver: 'jax', lunahart: 'luna',
  felixfrost: 'felix', priyarao: 'priya', echobloom: 'echo', otisgrey: 'otis',
};

async function main(): Promise<void> {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  console.log('Seeding isolated Stage 2 test database (43 tracks, 13 genres)...');
  execFileSync('npx', ['tsx', 'server/seed.ts', '--reset'], { env: ENV, stdio: 'ignore' });

  try {
    const stale = await fetch(`${BASE}/api/health`).catch(() => null);
    if (stale?.ok) throw new Error(`Port ${PORT} is already serving another test server. Free the port and retry.`);
  } catch (err: any) {
    if (String(err?.message || '').includes('already serving')) throw err;
  }

  console.log('Starting Stage 2 test server...');
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout?.on('data', (d) => { serverLog += String(d); });
  server.stderr?.on('data', (d) => { serverLog += String(d); });

  try {
    await waitForHealth();
    const stamp = Date.now();
    const password = 'StageTwo123!';
    const creatorA = await register(`creator.a.${stamp}@test.local`, 'Stage Two A', 'creator', password);
    const creatorB = await register(`creator.b.${stamp}@test.local`, 'Stage Two B', 'creator', password);
    const creatorC = await register(`creator.c.${stamp}@test.local`, 'Stage Two C', 'creator', password);
    const fanX = await register(`fan.x.${stamp}@test.local`, 'Fan X', 'fan', password);
    const fanY = await register(`fan.y.${stamp}@test.local`, 'Fan Y', 'fan', password);
    const fanZ = await register(`fan.z.${stamp}@test.local`, 'Fan Z', 'fan', password);
    ok(!!(creatorA.token && creatorB.token && creatorC.token && fanX.token && fanY.token && fanZ.token), 'register test creators and fans');

    console.log('Uploading controlled test songs...');
    const countryA = await uploadSong(creatorA.token, 'Country Road A', 'Country', 'Organic');
    const whatchA = await uploadSong(creatorA.token, 'Whatch A', 'What-cha-Wanna-call-it', 'Hybrid');
    const rockWarA = await uploadSong(creatorA.token, 'Rock War A', 'Rock', 'Organic');
    const rockChallengeA = await uploadSong(creatorA.token, 'Rock Challenge A', 'Rock', 'Organic');
    const rockOpenA = await uploadSong(creatorA.token, 'Rock Open A', 'Rock', 'Organic', { openGenre: true });

    const countryB = await uploadSong(creatorB.token, 'Country Road B', 'Country', 'Organic');
    const whatchB = await uploadSong(creatorB.token, 'Whatch B', 'What-cha-Wanna-call-it', 'Hybrid');
    const trapB = await uploadSong(creatorB.token, 'Trap B', 'Trap', 'AI');
    const popOpenB = await uploadSong(creatorB.token, 'Pop Open B', 'Pop', 'AI', { openGenre: true });
    const rockChallengeB = await uploadSong(creatorB.token, 'Rock Challenge B', 'Rock', 'Organic');

    const rockWarC = await uploadSong(creatorC.token, 'Rock War C', 'Rock', 'Hybrid');

    ok(rockOpenA.openGenre === true && popOpenB.openGenre === true && countryA.openGenre === false, 'Open Genre flag is stored at upload and off by default');
    ok(creatorA.user.email === `creator.a.${stamp}@test.local` && creatorA.user.id && creatorB.user.id && creatorC.user.id, 'creator accounts ready');

    // ---- Locked genres and genre pages ----
    const LOCKED = ['Country', 'Hip-Hop / Rap', 'Trap', 'Rock', 'Metal', 'Pop', 'R&B / Soul', 'Gospel / Christian', 'Christmas', 'Comedy', 'Electronic', 'Folk / Americana', 'What-cha-Wanna-call-it'];
    const genreRes = await call('GET', '/api/genres');
    const genreNames = (genreRes.body.genres || []).map((g: any) => g.genre);
    ok(genreRes.status === 200 && genreNames.length === 13 && LOCKED.every((g) => genreNames.includes(g)), 'exactly the 13 locked genres are served', genreNames);
    ok((genreRes.body.genres || []).every((g: any) => g.dailyBattleId), 'each locked genre has a live Daily Champion battle from the seed');
    const countryPage = await call('GET', '/api/genres/country');
    const whatchPage = await call('GET', '/api/genres/what-cha-wanna-call-it');
    const trapPage = await call('GET', '/api/genres/trap');
    ok(countryPage.status === 200 && countryPage.body.genre === 'Country' && countryPage.body.daily.battle, 'Country genre page exists with its Daily Champion battle');
    ok(whatchPage.status === 200 && whatchPage.body.genre === 'What-cha-Wanna-call-it', 'What-cha-Wanna-call-it genre page exists');
    ok(trapPage.status === 200 && trapPage.body.genre === 'Trap' && trapPage.body.daily.battle, 'Trap genre page exists with Trap-only daily battle');

    // ---- Trap is NOT matched into Country by default ----
    const qTrap = await queueEnter(creatorB.token, trapB.id, 'quick');
    ok(qTrap.status === 200 && qTrap.body.status === 'waiting', 'Trap song enters Same Genre queue and waits');
    const qCountry = await queueEnter(creatorA.token, countryA.id, 'quick');
    ok(qCountry.status === 200 && qCountry.body.status === 'waiting', 'Country song does NOT match the waiting Trap song by default', qCountry.body);
    const waitBoth = [...(await queueEntries(creatorB.token)), ...(await queueEntries(creatorA.token))];
    ok(waitBoth.length === 2 && waitBoth.every((e) => e.status === 'waiting'), 'Trap and Country both stay waiting in their own genre lanes');
    const liveAfterTrap = await call('GET', '/api/battles?status=live&genre=Country&limit=50');
    ok(!(liveAfterTrap.body.battles || []).some((b: any) => [b.songA.id, b.songB.id].includes(trapB.id)), 'no live Country battle contains the Trap song');
    await cancelQueue(creatorB.token);
    await cancelQueue(creatorA.token);

    // ---- Two Country songs matched together ----
    await queueEnter(creatorA.token, countryA.id, 'quick');
    const countryMatch = await queueEnter(creatorB.token, countryB.id, 'quick');
    ok(countryMatch.status === 201 && countryMatch.body.status === 'matched' && countryMatch.body.battle, 'two Country songs match together in Same Genre mode', countryMatch.body);
    const countryBattle = countryMatch.body.battle;
    const countryBattleId: number = countryBattle.id;
    const pairIds = [countryBattle.songA.id, countryBattle.songB.id].sort((a, b) => a - b);
    ok(pairIds[0] === [countryA.id, countryB.id].sort((a, b) => a - b)[0] && pairIds[1] === [countryA.id, countryB.id].sort((a, b) => a - b)[1], 'Country match uses the two Country songs');
    ok(countryBattle.battleGenre === 'Country' && countryBattle.openGenreUsed === false && countryBattle.mode === 'quick', 'Country match is same-genre and not Open Genre');
    ok(/Same genre \(Country\)/.test(countryBattle.matchReason || '') && /Same category \(Organic\)/.test(countryBattle.matchReason || ''), 'Country match reason shows same genre and same category', countryBattle.matchReason);

    // ---- Two What-cha-Wanna-call-it songs matched together ----
    await queueEnter(creatorA.token, whatchA.id, 'quick');
    const whatchMatch = await queueEnter(creatorB.token, whatchB.id, 'quick');
    ok(whatchMatch.status === 201 && whatchMatch.body.status === 'matched' && whatchMatch.body.battle, 'two What-cha-Wanna-call-it songs match together in Same Genre mode', whatchMatch.body);
    const whatchBattle = whatchMatch.body.battle;
    const whatchBattleId: number = whatchBattle.id;
    ok(whatchBattle.battleGenre === 'What-cha-Wanna-call-it' && whatchBattle.openGenreUsed === false, 'What-cha-Wanna-call-it match stays inside What-cha-Wanna-call-it');
    ok(/Same genre \(What-cha-Wanna-call-it\)/.test(whatchBattle.matchReason || '') && /Same category \(Hybrid\)/.test(whatchBattle.matchReason || ''), 'What-cha-Wanna-call-it match reason shows same genre and same category', whatchBattle.matchReason);

    // ---- Open War: same genre unless Open Genre; any category ----
    await queueEnter(creatorA.token, rockOpenA.id, 'open_war');
    const qOpenWarCross = await queueEnter(creatorB.token, trapB.id, 'open_war');
    ok(qOpenWarCross.status === 200 && qOpenWarCross.body.status === 'waiting', 'Open War does NOT force a cross-genre match when only one song chose Open Genre', qOpenWarCross.body);
    await cancelQueue(creatorA.token);
    await cancelQueue(creatorB.token);
    await queueEnter(creatorA.token, rockWarA.id, 'open_war');
    const openWarMatch = await queueEnter(creatorC.token, rockWarC.id, 'open_war');
    ok(openWarMatch.status === 201 && openWarMatch.body.status === 'matched' && openWarMatch.body.battle, 'Open War matches two Rock songs with different categories', openWarMatch.body);
    const openWarBattle = openWarMatch.body.battle;
    ok(openWarBattle.mode === 'open_war' && openWarBattle.battleGenre === 'Rock' && openWarBattle.openGenreUsed === false, 'Open War keeps the same genre and allows any category');
    ok(/Same genre \(Rock\)/.test(openWarBattle.matchReason || '') && /Open category \(Organic vs Hybrid\)/.test(openWarBattle.matchReason || ''), 'Open War match reason shows same genre with open category', openWarBattle.matchReason);

    // ---- Open Genre chosen on purpose ----
    const hardBlock = await call('POST', '/api/challenges', creatorA.token, {
      challengedId: creatorB.user.id, challengerSongId: rockOpenA.id, challengedSongId: popOpenB.id,
    });
    ok(hardBlock.status === 201 && hardBlock.body.challenge?.status === 'pending', 'cross-genre challenge is allowed when both songs chose Open Genre');
    const openChallengeDecline = await call('POST', `/api/challenges/${hardBlock.body.challenge.id}/respond`, creatorB.token, { action: 'decline' });
    ok(openChallengeDecline.status === 200 && openChallengeDecline.body.challenge.status === 'declined', 'cross-genre Open Genre challenge can be declined');
    const notOpenMode = await queueEnter(creatorA.token, rockChallengeA.id, 'open_genre');
    ok(notOpenMode.status === 422 && /Open Genre/i.test(notOpenMode.body.error || ''), 'Open Genre mode is blocked for a song that did not choose Open Genre');
    await queueEnter(creatorA.token, rockOpenA.id, 'open_genre');
    const openGenreMatch = await queueEnter(creatorB.token, popOpenB.id, 'open_genre');
    ok(openGenreMatch.status === 201 && openGenreMatch.body.status === 'matched' && openGenreMatch.body.battle, 'two Open Genre songs match across genres on purpose', openGenreMatch.body);
    const openGenreBattle = openGenreMatch.body.battle;
    ok(openGenreBattle.mode === 'open_genre' && openGenreBattle.openGenreUsed === true && openGenreBattle.battleGenre === null, 'Open Genre battle is cross-genre and flags Open Genre use');
    ok([openGenreBattle.songA.genre, openGenreBattle.songB.genre].sort().join('|') === ['Pop', 'Rock'].sort().join('|'), 'Open Genre match pairs the Rock song with the Pop song');
    ok(/Open Genre chosen by both/.test(openGenreBattle.matchReason || ''), 'Open Genre match reason says both creators chose it', openGenreBattle.matchReason);

    // ---- Notifications: match found + battle starting ----
    const aNotifs1 = await notifications(creatorA.token);
    ok(aNotifs1.some(n => n.kind === 'match_found' && n.link === `/battle/${countryBattleId}`), 'notification: match found');
    const startingNote = await waitFor(async () => (await notifications(creatorA.token)).find(n => n.kind === 'battle_starting' && n.link === `/battle/${countryBattleId}`), 9000, 'battle_starting notification');
    ok(!!startingNote, 'notification: battle starting (automatic stage clock)');

    // ---- Battle votes, leaderboard update, creator profile update ----
    const leaderBefore = await call('GET', '/api/leaderboards?genre=Country&category=Organic');
    ok(!(leaderBefore.body.genreLeaders || []).some((r: any) => r.userId === creatorA.user.id), 'creator A is not on the Country board before the battle ends');
    const profileBefore = (await call('GET', `/api/users/${creatorA.user.id}`, fanX.token)).body.profile;
    ok(profileBefore.stats.wins === 0 && profileBefore.stats.losses === 0 && profileBefore.stats.streak === 0 && profileBefore.stats.followers === 0, 'creator profile starts at 0 wins, 0 losses, no streak, 0 followers');
    ok(profileBefore.songs.length === 5, 'creator profile lists the 5 uploaded songs');

    const predictX = await call('POST', `/api/battles/${countryBattleId}/predict`, fanX.token, { songId: countryA.id });
    ok(predictX.status === 200, 'fan can call a winner before the reveal');
    const voteX = await call('POST', `/api/battles/${countryBattleId}/vote`, fanX.token, { songId: countryA.id, listenedA: 20, listenedB: 0 });
    ok(voteX.status === 201, 'fan X vote is accepted on Country battle');
    const voteY = await call('POST', `/api/battles/${countryBattleId}/vote`, fanY.token, { songId: countryA.id, listenedA: 0, listenedB: 20 });
    ok(voteY.status === 201, 'fan Y vote is accepted on Country battle');
    const voteZ = await call('POST', `/api/battles/${countryBattleId}/vote`, fanZ.token, { songId: countryB.id, listenedA: 0, listenedB: 20 });
    ok(voteZ.status === 201 && voteZ.body.battle.score.total === 3, 'fan Z vote lands and score reaches 3');

    forceEnd(countryBattleId);
    const finishedCountry = await waitFor(async () => {
      const res = await call('GET', `/api/battles/${countryBattleId}`, fanX.token);
      return res.body.battle?.status === 'finished' ? res.body.battle : null;
    }, 10000, 'Country battle auto-finalize');
    ok(finishedCountry.winnerSongId === countryA.id && finishedCountry.score.a + finishedCountry.score.b === 3, 'stage clock finalizes Country battle and declares the fan-voted winner');
    const winNote = await waitFor(async () => (await notifications(creatorA.token)).find(n => n.kind === 'win' && n.link === `/battle/${countryBattleId}`), 5000, 'win notification');
    ok(winNote.title === 'Winner declared!', 'notification: you won');

    const profileAfterBattle = (await call('GET', `/api/users/${creatorA.user.id}`, fanX.token)).body.profile;
    ok(profileAfterBattle.stats.wins === 1 && profileAfterBattle.stats.losses === 0 && profileAfterBattle.stats.streak === 1 && profileAfterBattle.stats.streakType === 'win', 'creator profile record updates after the win (1–0, 1 win streak)');
    const profileAfterLoser = (await call('GET', `/api/users/${creatorB.user.id}`, fanX.token)).body.profile;
    ok(profileAfterLoser.stats.wins === 0 && profileAfterLoser.stats.losses === 1 && profileAfterLoser.stats.streak === 1 && profileAfterLoser.stats.streakType === 'loss', 'losing creator profile record updates (0–1, 1 loss streak)');

    const followRes = await call('POST', `/api/users/${creatorA.user.id}/follow`, fanX.token, {});
    ok(followRes.status === 200 && followRes.body.following === true && followRes.body.followers === 1, 'fan can follow a creator');
    const followedProfile = (await call('GET', `/api/users/${creatorA.user.id}`, fanX.token)).body.profile;
    ok(followedProfile.stats.followers === 1 && followedProfile.isFollowing === true, 'creator profile follower count updates');

    const leaderAfter = await call('GET', '/api/leaderboards?genre=Country&category=Organic&limit=50');
    const rowA = (leaderAfter.body.genreLeaders || []).find((r: any) => r.userId === creatorA.user.id);
    const rowB = (leaderAfter.body.genreLeaders || []).find((r: any) => r.userId === creatorB.user.id);
    ok(!!rowA && rowA.wins === 1 && rowA.losses === 0 && rowA.score === 50, 'leaderboard by genre updates after the battle (creator A: 1 win, 50 pts)', rowA);
    ok(!!rowB && rowB.wins === 0 && rowB.losses === 1 && rowB.score === 10, 'leaderboard by genre updates after the battle (creator B: 1 loss, 10 pts)', rowB);
    const catRowA = (leaderAfter.body.categoryLeaders || []).find((r: any) => r.userId === creatorA.user.id);
    ok(!!catRowA && catRowA.wins === 1 && catRowA.score === 50, 'leaderboard by category updates after the battle');
    const voterX = (leaderAfter.body.topVoters || []).find((r: any) => r.userId === fanX.user.id);
    ok(!!voterX && voterX.voterPoints >= 20 && voterX.votesCast >= 1, 'top voter leaderboard updates after the battle', voterX);
    ok(Array.isArray(leaderAfter.body.bestEars), 'Best Ear leaderboard is served with the boards');

    const historyCountry = await call('GET', `/api/songs/${countryA.id}`);
    ok(historyCountry.body.history?.some((h: any) => h.id === countryBattleId && h.status === 'finished' && h.won === true), 'battle history appears on the song page');
    const pageAfter = await call('GET', '/api/genres/country');
    ok(pageAfter.body.finishedBattles?.some((b: any) => b.id === countryBattleId), 'finished Country battle appears on the Country genre page');
    const whatchPageAfter = await call('GET', '/api/genres/what-cha-wanna-call-it');
    ok(whatchPageAfter.body.liveBattles?.some((b: any) => b.id === whatchBattleId), 'live What-cha-Wanna-call-it battle appears on the What-cha-Wanna-call-it genre page');

    // ---- Rematch: loser asks, winner accepts or declines ----
    const rematchReq = await call('POST', `/api/battles/${countryBattleId}/rematch`, creatorB.token, {});
    ok(rematchReq.status === 201 && rematchReq.body.battle.status === 'finished' && rematchReq.body.battle.rematchRequest, 'loser can request a rematch; it is pending until the winner responds');
    const rematchReqId = rematchReq.body.battle.rematchRequest.id;
    ok(rematchReq.body.battle.rematchRequest.canRespond === false && rematchReq.body.battle.existingRematchId === null, 'rematch is not live before winner approval');
    const rematchNote = await waitFor(async () => (await notifications(creatorA.token)).find(n => n.kind === 'rematch_requested' && n.link === `/battle/${countryBattleId}`), 5000, 'rematch_requested notification');
    ok(rematchNote.title === 'Rematch requested!', 'notification: rematch requested');
    const loserAccept = await call('POST', `/api/challenges/${rematchReqId}/respond`, creatorB.token, { action: 'accept' });
    ok(loserAccept.status === 403, 'loser cannot accept their own rematch request');
    const declineRematch = await call('POST', `/api/challenges/${rematchReqId}/respond`, creatorA.token, { action: 'decline' });
    ok(declineRematch.status === 200 && declineRematch.body.battle === null && declineRematch.body.challenge.status === 'declined', 'winner can decline a rematch');
    const rematchReq2 = await call('POST', `/api/battles/${countryBattleId}/rematch`, creatorB.token, {});
    ok(rematchReq2.status === 201 && rematchReq2.body.battle.rematchRequest?.id, 'loser can request again after a decline');
    const acceptRematch = await call('POST', `/api/challenges/${rematchReq2.body.battle.rematchRequest.id}/respond`, creatorA.token, { action: 'accept' });
    ok(acceptRematch.status === 200 && acceptRematch.body.battle?.status === 'live' && acceptRematch.body.battle.rematchOf === countryBattleId, 'winner accepting starts a live rematch');
    const rematchBattleId: number = acceptRematch.body.battle.id;
    ok(acceptRematch.body.battle.labelsRevealed === false, 'rematch starts blind again');
    const historyRematch = await call('GET', `/api/songs/${countryA.id}`);
    ok(historyRematch.body.history?.some((h: any) => h.id === rematchBattleId && h.isLive === true), 'live rematch is added to song battle history');

    // ---- Challenges: creator to creator, accept/decline, genre rule ----
    const blockedChallenge = await call('POST', '/api/challenges', creatorA.token, {
      challengedId: creatorB.user.id, challengerSongId: rockChallengeA.id, challengedSongId: trapB.id, message: 'Rock vs Trap without Open Genre',
    });
    ok(blockedChallenge.status === 422 && /Genre rule/i.test(blockedChallenge.body.error || ''), 'cross-genre challenge is blocked when Open Genre is not chosen by both');
    const challenge = await call('POST', '/api/challenges', creatorA.token, {
      challengedId: creatorB.user.id, challengerSongId: rockChallengeA.id, challengedSongId: rockChallengeB.id, message: 'Same genre, same stage.',
    });
    ok(challenge.status === 201 && challenge.body.challenge.status === 'pending' && challenge.body.challenge.genreRule.sameGenre === true, 'creator can challenge another creator in the same genre');
    const challengeId: number = challenge.body.challenge.id;
    const challengeNote = await waitFor(async () => (await notifications(creatorB.token)).find(n => n.kind === 'challenge_received'), 5000, 'challenge_received notification');
    ok(challengeNote.title === 'New challenge received!', 'notification: challenge received');
    const challengerAccept = await call('POST', `/api/challenges/${challengeId}/respond`, creatorA.token, { action: 'accept' });
    ok(challengerAccept.status === 403, 'only the challenged creator can accept or decline');
    const incomingB = await call('GET', '/api/challenges', creatorB.token);
    ok(incomingB.body.incoming?.some((c: any) => c.id === challengeId && c.canRespond === true), 'challenge appears in the challenged creator incoming list');
    const acceptChallenge = await call('POST', `/api/challenges/${challengeId}/respond`, creatorB.token, { action: 'accept' });
    ok(acceptChallenge.status === 200 && acceptChallenge.body.battle?.status === 'live' && acceptChallenge.body.battle.mode === 'challenge', 'challenged creator can accept and start a live challenge battle');
    ok(acceptChallenge.body.battle.battleGenre === 'Rock' && acceptChallenge.body.challenge.status === 'accepted', 'accepted challenge keeps the same genre and is marked accepted');
    const pageTrap = await call('GET', '/api/genres/trap');
    ok(!(pageTrap.body.liveBattles || []).some((b: any) => [b.songA.id, b.songB.id].includes(trapB.id)) && !(pageTrap.body.finishedBattles || []).some((b: any) => [b.songA.id, b.songB.id].includes(trapB.id)), 'Trap song is still absent from Trap-vs-Country default battles (no forced cross-genre)');

    // ---- Daily Champion declared for one genre ----
    const countryBeforeDaily = await call('GET', '/api/genres/country');
    const dailyBattleId: number = countryBeforeDaily.body.daily.battle?.id;
    ok(!!dailyBattleId, 'Country has a live Daily Champion battle before the clock ends');
    ok(countryBeforeDaily.body.daily.champion?.isCurrent === false, 'seed past Country champion is historical, not current');
    ok(trapPage.body.daily.champion === null, 'Trap has no Daily Champion before its battle ends');
    forceEnd(dailyBattleId);
    const dailyChamp = await waitFor(async () => {
      const res = await call('GET', '/api/genres/country');
      const c = res.body.daily?.champion;
      return c && c.isCurrent && c.genre === 'Country' ? res.body : null;
    }, 12000, 'Daily Champion declaration');
    ok(dailyChamp.daily.champion.genre === 'Country' && dailyChamp.daily.champion.beltUntil && new Date(dailyChamp.daily.champion.beltUntil).getTime() > Date.now(), 'Daily Champion is declared for Country with a 24-hour belt');
    ok(dailyChamp.champions[0]?.isCurrent === true && dailyChamp.champions[0]?.id === dailyChamp.daily.champion.id, 'Country champion history records the new Daily Champion');
    ok(dailyChamp.daily.battle === null, 'Country daily battle closes after the Daily Champion is declared');
    const trapAfterDaily = await call('GET', '/api/genres/trap');
    ok(trapAfterDaily.body.daily.champion === null && !!trapAfterDaily.body.daily.battle, 'Daily Champion is per genre: Trap keeps its own live daily battle and has no champion yet');
    const champEmail = `${EMAIL_BY_HANDLE[dailyChamp.daily.champion.userHandle] || 'otis'}@stage.test`;
    const champLogin = await login(champEmail, 'Creator123!');
    const champNotifs = await notifications(champLogin.token);
    const dailyNote = champNotifs.find((n: any) => n.kind === 'daily_champion' && /Daily Champion: Country/.test(n.title));
    ok(!!dailyNote, 'notification: Daily Champion sent to the Country winner', champNotifs.slice(0, 5));
    const champProfile = (await call('GET', `/api/users/${dailyChamp.daily.champion.userId}`, champLogin.token)).body.profile;
    ok(!!champProfile.beltUntil && champProfile.stats.championTitles >= 1, 'Daily Champion belt and title appear on the creator profile');

    // ---- Reports and admin human review queue ----
    const chatMsg = await call('POST', `/api/chat/battle/${countryBattleId}/messages`, fanX.token, { body: 'Reported chat test message.' });
    ok(chatMsg.status === 201 && chatMsg.body.message.id, 'fan can post a chat message in a finished battle room');
    const messageId: number = chatMsg.body.message.id;
    const reportGenre = await call('POST', '/api/reports', fanX.token, { targetType: 'genre', targetId: trapB.id, reason: 'Genre cheating', details: 'Country twang uploaded as Trap to dodge competition.' });
    ok(reportGenre.status === 201 && reportGenre.body.report.status === 'open' && reportGenre.body.report.source === 'user', 'genre cheating report is queued as open for human review');
    ok(reportGenre.body.report.targetType === 'genre' && reportGenre.body.report.target?.song?.genre === 'Trap', 'genre cheating report points at the reported song and its current genre');
    const reportCategory = await call('POST', '/api/reports', fanX.token, { targetType: 'category', targetId: countryA.id, reason: 'Category cheating', details: 'Sounds AI generated but declared Organic.' });
    const reportCopyright = await call('POST', '/api/reports', fanY.token, { targetType: 'copyright', targetId: countryA.id, reason: 'Copyright claim', details: 'Rights holder claims the melody matches an old demo.' });
    const reportSong = await call('POST', '/api/reports', fanY.token, { targetType: 'song', targetId: whatchA.id, reason: 'Flagged song', details: 'Please check this song.' });
    const reportChat = await call('POST', '/api/reports', fanY.token, { targetType: 'message', targetId: messageId, reason: 'Flagged chat', details: 'Bad chat message.' });
    ok(reportCategory.status === 201 && reportCopyright.status === 201 && reportSong.status === 201 && reportChat.status === 201, 'song, chat, category cheating, and copyright reports are all accepted');
    const reportIds = [reportGenre.body.report.id, reportCategory.body.report.id, reportCopyright.body.report.id, reportSong.body.report.id, reportChat.body.report.id];

    const bLoginAfterReport = await call('POST', '/api/auth/login', undefined, { email: creatorB.user.email, password });
    ok(bLoginAfterReport.status === 200, 'genre cheating report does NOT auto-ban on first report (creator can still log in)');
    const trapStill = await call('GET', `/api/songs/${trapB.id}`);
    ok(trapStill.status === 200 && trapStill.body.song.status === 'active', 'reported song is still active until a human reviews it');

    const nonAdminQueue = await call('GET', '/api/admin/queue?status=open', fanX.token);
    ok(nonAdminQueue.status === 403, 'non-admin cannot open the review queue');
    const adminLogin = await login('admin@stage.test', 'Admin123!');
    const queueOpen = await call('GET', '/api/admin/queue?status=open', adminLogin.token);
    ok(queueOpen.status === 200 && queueOpen.body.counts.open >= 7, 'admin queue shows open reports for human review', queueOpen.body.counts);
    for (const id of reportIds) {
      ok((queueOpen.body.reports || []).some((r: any) => r.id === id), `admin queue contains report #${id}`);
    }
    ok(queueOpen.body.reports.some((r: any) => r.targetType === 'message' && r.target?.message?.body === 'Reported chat test message.'), 'admin queue renders flagged chat target details');
    ok(queueOpen.body.reports.some((r: any) => r.targetType === 'genre' && r.target?.song?.creatorName === 'Stage Two B'), 'admin queue renders genre target details');

    const removeChat = await call('POST', `/api/admin/reports/${reportChat.body.report.id}/resolve`, adminLogin.token, { action: 'remove_content', note: 'Removed after review.' });
    ok(removeChat.status === 200 && removeChat.body.report.status === 'resolved', 'admin can remove flagged chat after human review');
    const chatAfter = await call('GET', `/api/chat/battle/${countryBattleId}/messages`, fanX.token);
    ok(!(chatAfter.body.messages || []).some((m: any) => m.id === messageId), 'removed chat message no longer appears in the room');

    const warnGenre = await call('POST', `/api/admin/reports/${reportGenre.body.report.id}/resolve`, adminLogin.token, { action: 'warn', note: 'First report: warning only.' });
    ok(warnGenre.status === 200 && warnGenre.body.report.status === 'resolved' && /Warning sent/.test(warnGenre.body.resolution), 'admin can warn on genre cheating without banning');
    const bLoginAfterWarn = await call('POST', '/api/auth/login', undefined, { email: creatorB.user.email, password });
    ok(bLoginAfterWarn.status === 200, 'warned creator is still not banned');
    const bNotifs = await notifications(bLoginAfterWarn.body.token);
    ok(bNotifs.some((n: any) => n.kind === 'moderation_warning' && /Genre cheating/.test(n.body)), 'warned creator receives a moderation warning notification');

    const dismissCopy = await call('POST', `/api/admin/reports/${reportCopyright.body.report.id}/resolve`, adminLogin.token, { action: 'dismiss', note: 'Claim reviewed and dismissed.' });
    ok(dismissCopy.status === 200 && dismissCopy.body.report.status === 'dismissed', 'admin can dismiss a copyright claim after human review');
    const queueAfter = await call('GET', '/api/admin/queue?status=open', adminLogin.token);
    ok(!queueAfter.body.reports.some((r: any) => [reportChat.body.report.id, reportGenre.body.report.id, reportCopyright.body.report.id].includes(r.id)), 'resolved and dismissed reports leave the open queue');

    // ---- Notifications read state ----
    const fanXNotifs = await call('GET', '/api/notifications', fanX.token);
    ok(fanXNotifs.status === 200 && Array.isArray(fanXNotifs.body.items), 'fan can list notifications');
    const readAll = await call('POST', '/api/notifications/read-all', fanX.token, {});
    ok(readAll.status === 200 && readAll.body.unread === 0, 'mark all notifications read works');

    console.log(`\nStage 2 API checks passed: ${passed}`);
  } finally {
    if (!server.killed) server.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 600));
    if (server.exitCode === null) server.kill('SIGKILL');
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
    if (process.env.DEBUG_TEST) console.log(serverLog);
  }
}

main().catch((err) => {
  console.error('\nStage 2 test failed:', err?.message || err);
  process.exit(1);
});
