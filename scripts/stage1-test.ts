/**
 * Stage 1 end-to-end test.
 * Runs against an isolated test database and upload folder, then removes them.
 * Covers: accounts, upload checks (missing fields, type, duplicate), blind battle,
 * listen rule, one vote per account, reveal, chat filtering/auto-mute,
 * auto winner declaration, rematch, and profile record.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { io, type Socket } from 'socket.io-client';

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.resolve('data-stage1-test');
const DB_PATH = path.join(DATA_DIR, 'test.db');
const UPLOAD_DIR = path.resolve('uploads-stage1-test');
const ENV = { ...process.env, PORT: String(PORT), SBS_DATA_DIR: DATA_DIR, SBS_DB_PATH: DB_PATH, SBS_UPLOAD_DIR: UPLOAD_DIR, JWT_SECRET: 'stage1-test-secret', APP_URL: BASE };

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

function socketJoin(token: string, battleId: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(BASE, { auth: { token }, transports: ['websocket'], reconnection: false });
    const timer = setTimeout(() => reject(new Error('Socket connect timeout')), 6000);
    socket.on('connect', () => {
      clearTimeout(timer);
      socket.emit('battle:join', { battleId });
      setTimeout(() => resolve(socket), 150);
    });
    socket.on('connect_error', (err) => { clearTimeout(timer); reject(err); });
  });
}

async function main(): Promise<void> {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  console.log('Seeding isolated test database...');
  execFileSync('npx', ['tsx', 'server/seed.ts', '--reset'], { env: ENV, stdio: 'ignore' });

  try {
    const stale = await fetch(`${BASE}/api/health`).catch(() => null);
    if (stale?.ok) throw new Error(`Port ${PORT} is already serving another test server. Free the port and retry.`);
  } catch (err: any) {
    if (String(err?.message || '').includes('already serving')) throw err;
  }

  console.log('Starting test server...');
  // Spawn Node directly (not through npx) so the test can stop the exact server process.
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout?.on('data', (d) => { serverLog += String(d); });
  server.stderr?.on('data', (d) => { serverLog += String(d); });
  const sockets: Socket[] = [];

  try {
    await waitForHealth();
    const stamp = Date.now();
    const password = 'StageTest123!';

    // ---- Accounts ----
    const creatorReg = await call('POST', '/api/auth/register', undefined, { email: `creator.${stamp}@test.local`, password, name: 'Test Creator', role: 'creator' });
    ok(creatorReg.status === 201 && creatorReg.body.token, 'register a creator account');
    const creator = creatorReg.body.user;
    const creatorToken = creatorReg.body.token;
    ok(creator.role === 'creator' && creator.email === `creator.${stamp}@test.local`, 'creator profile returns role and email');

    const badLogin = await call('POST', '/api/auth/login', undefined, { email: creator.email, password: 'wrong-password' });
    ok(badLogin.status === 401, 'wrong password is rejected');

    const fanA = (await call('POST', '/api/auth/register', undefined, { email: `fan.a.${stamp}@test.local`, password, name: 'Fan Alpha', role: 'fan' })).body;
    const fanB = (await call('POST', '/api/auth/register', undefined, { email: `fan.b.${stamp}@test.local`, password, name: 'Fan Bravo', role: 'fan' })).body;
    const fanC = (await call('POST', '/api/auth/register', undefined, { email: `fan.c.${stamp}@test.local`, password, name: 'Fan Charlie', role: 'fan' })).body;
    ok(!!(fanA.token && fanB.token && fanC.token), 'register three fan accounts');
    const honeypot = await call('POST', '/api/auth/register', undefined, { email: `bot.${stamp}@test.local`, password, name: 'Bot', website: 'http://spam.example' });
    ok(honeypot.status === 400, 'registration honeypot blocks bots');

    const fanUpload = await call('POST', '/api/songs', fanA.token, new FormData());
    ok(fanUpload.status === 403, 'fan accounts cannot upload songs');

    // ---- Upload checks ----
    const wav = makeWav(16, 330, 1.7);
    const baseFields = () => {
      const fd = new FormData();
      fd.append('title', 'Stage Test Anthem');
      fd.append('genre', 'Pop');
      fd.append('category', 'Organic');
      fd.append('lyrics', 'Test line one\nTest line two');
      fd.append('explicit', 'false');
      fd.append('declaration', 'true');
      return fd;
    };

    const noDecl = baseFields();
    noDecl.delete('declaration');
    noDecl.append('audio', new Blob([wav], { type: 'audio/wav' }), 'anthem.wav');
    const rNoDecl = await call('POST', '/api/songs', creatorToken, noDecl);
    ok(rNoDecl.status === 400 && /declaration/i.test(rNoDecl.body.error), 'upload without category declaration is blocked');

    const noAudio = baseFields();
    const rNoAudio = await call('POST', '/api/songs', creatorToken, noAudio);
    ok(rNoAudio.status === 400 && /audio/i.test(rNoAudio.body.error), 'upload without audio file is blocked');

    const badType = baseFields();
    badType.append('audio', new Blob(['not audio'], { type: 'text/plain' }), 'notes.txt');
    const rBadType = await call('POST', '/api/songs', creatorToken, badType);
    ok(rBadType.status === 400 && /MP3, WAV, or M4A/i.test(rBadType.body.error), 'upload with unsupported file type is blocked');

    const shortWav = makeWav(6, 440, 1.2);
    const shortFd = baseFields();
    shortFd.append('audio', new Blob([shortWav], { type: 'audio/wav' }), 'short.wav');
    const rShort = await call('POST', '/api/songs', creatorToken, shortFd);
    ok(rShort.status === 400 && /at least 15 seconds/i.test(rShort.body.error), 'upload shorter than 15 seconds is blocked');

    const goodFd = baseFields();
    goodFd.append('audio', new Blob([wav], { type: 'audio/wav' }), 'anthem.wav');
    const rGood = await call('POST', '/api/songs', creatorToken, goodFd);
    ok(rGood.status === 201 && rGood.body.song?.id, 'valid upload succeeds', rGood.body);
    const ownSong = rGood.body.song;
    ok(rGood.body.normalization === true && ownSong.durationSec >= 15.9 && ownSong.durationSec <= 16.2, 'upload is normalized and duration is read');
    ok(ownSong.audioUrl.startsWith('/uploads/audio/') && ownSong.category === 'Organic' && ownSong.genre === 'Pop', 'upload stores audio and metadata');
    const audioRes = await fetch(BASE + ownSong.audioUrl);
    ok(audioRes.status === 200 && (audioRes.headers.get('content-type') || '').includes('audio/mpeg'), 'normalized audio is served as MP3');

    const dupFd = baseFields();
    dupFd.append('audio', new Blob([wav], { type: 'audio/wav' }), 'anthem-again.wav');
    const rDup = await call('POST', '/api/songs', creatorToken, dupFd);
    ok(rDup.status === 409 && /already on stage/i.test(rDup.body.error), 'exact duplicate audio is blocked');

    const songPage = await call('GET', `/api/songs/${ownSong.id}`);
    ok(songPage.status === 200 && songPage.body.song.creator.name === 'Test Creator', 'song page shows title and creator after upload');

    // ---- Enter a blind battle ----
    const enter = await call('POST', '/api/battles/enter', creatorToken, { songId: ownSong.id });
    ok(enter.status === 201 && enter.body.battle?.id, 'creator can enter a blind battle', enter.body);
    const battle = enter.body.battle;
    const battleId: number = battle.id;
    const ownIsA = battle.songA.id === ownSong.id;
    const opponent = ownIsA ? battle.songB : battle.songA;
    ok(battle.status === 'live' && battle.labelsRevealed === false, 'new battle is live and labels are hidden');
    ok(battle.songA.category === null && battle.songB.category === null && battle.songA.creator === null && battle.songB.creator === null, 'blind battle API hides categories and creators');
    ok(battle.songA.creatorId === null && battle.songB.creatorId === null, 'blind battle API hides creator IDs');
    ok(battle.songA.wins === null && battle.songB.wins === null, 'blind battle API hides win records');
    ok(battle.canVote === false && /cannot vote|Log in/i.test(battle.voteBlockReason || ''), 'artist viewing own battle is blocked from voting');

    const guestMid = await call('GET', `/api/battles/${battleId}`);
    ok(guestMid.body.battle.labelsRevealed === false && guestMid.body.battle.score === null, 'guest view before reveal has no score split');

    const ownerChat = await call('POST', `/api/chat/battle/${battleId}/messages`, creatorToken, { body: 'I made this one!' });
    ok(ownerChat.status === 403, 'artist cannot chat in their own live blind battle');

    // ---- Listen rule & votes ----
    const tooShort = await call('POST', `/api/battles/${battleId}/vote`, fanA.token, { songId: ownSong.id, listenedA: 5, listenedB: 3 });
    ok(tooShort.status === 422 && tooShort.body.required === 20, 'vote is rejected before 20 seconds of listening');

    const fakeTime = await call('POST', `/api/battles/${battleId}/vote`, fanA.token, { songId: ownSong.id, listenedA: 999, listenedB: 0 });
    ok(fakeTime.status === 400, 'impossible listening time is rejected');

    const fanBPredict = await call('POST', `/api/battles/${battleId}/predict`, fanB.token, { songId: opponent.id });
    ok(fanBPredict.status === 200 && fanBPredict.body.battle.viewerPrediction.songId === opponent.id, 'fan can predict the winner before voting');

    const voteA = await call('POST', `/api/battles/${battleId}/vote`, fanA.token, { songId: ownSong.id, listenedA: 12, listenedB: 9 });
    ok(voteA.status === 201 && voteA.body.battle.labelsRevealed === true, 'fan vote unlocks at 20+ seconds and reveals labels');
    ok(voteA.body.battle.songA.category && voteA.body.battle.songB.category, 'categories are present after voting');
    ok(voteA.body.battle.songA.creator?.name && voteA.body.battle.songB.creator?.name, 'creator names are present after voting');
    ok(voteA.body.battle.score !== null && voteA.body.battle.score.total === 1, 'current score is shown after voting');

    const voteA2 = await call('POST', `/api/battles/${battleId}/vote`, fanA.token, { songId: opponent.id, listenedA: 10, listenedB: 11 });
    ok(voteA2.status === 409 && /One vote per account/i.test(voteA2.body.error), 'one vote per account per battle is enforced');

    const predictAfterVote = await call('POST', `/api/battles/${battleId}/predict`, fanA.token, { songId: opponent.id });
    ok(predictAfterVote.status === 409, 'predictions close after the voter sees the reveal');

    const voteB = await call('POST', `/api/battles/${battleId}/vote`, fanB.token, { songId: opponent.id, listenedA: 10, listenedB: 10 });
    ok(voteB.status === 201, 'second fan can vote for the other song');
    const voteC = await call('POST', `/api/battles/${battleId}/vote`, fanC.token, { songId: opponent.id, listenedA: 11, listenedB: 10 });
    ok(voteC.status === 201, 'third fan can vote');
    ok(voteC.body.battle.score.total === 3, 'score updates as votes arrive');

    const guestAfterVotes = await call('GET', `/api/battles/${battleId}`);
    ok(guestAfterVotes.body.battle.labelsRevealed === false && guestAfterVotes.body.battle.score === null, 'guest still sees blind labels while the battle is live');

    // ---- Chat filters ----
    const chatGood = await call('POST', `/api/chat/battle/${battleId}/messages`, fanA.token, { body: 'Love this battle!' });
    ok(chatGood.status === 201 && chatGood.body.message.body === 'Love this battle!', 'logged-in fan can send a chat message');

    const profanity = await call('POST', `/api/chat/battle/${battleId}/messages`, fanA.token, { body: 'This is shit' });
    ok(profanity.status === 201 && profanity.body.message.masked === true && profanity.body.message.body.includes('s***'), 'profanity is masked automatically');

    const link1 = await call('POST', `/api/chat/battle/${battleId}/messages`, fanA.token, { body: 'free stuff at example.com' });
    ok(link1.status === 400 && /Links are not allowed/i.test(link1.body.error), 'spam link is blocked');
    const link2 = await call('POST', `/api/chat/battle/${battleId}/messages`, fanA.token, { body: 'visit www.spammy.example' });
    ok(link2.status === 400 && /muted/i.test(link2.body.error), 'repeat offender is auto-muted after three strikes');

    const muted = await call('POST', `/api/chat/battle/${battleId}/messages`, fanA.token, { body: 'hello?' });
    ok(muted.status === 429 && /muted/i.test(muted.body.error), 'muted user cannot chat');

    const history = await call('GET', `/api/chat/battle/${battleId}/messages`, fanA.token);
    ok(history.status === 200 && history.body.messages.some((m: any) => m.body === 'Love this battle!') && !history.body.messages.some((m: any) => /example\.com/.test(m.body)), 'chat history hides blocked links');

    // ---- Auto winner declaration via the stage clock, observed over Socket.IO ----
    const watcher = await socketJoin(fanC.token, battleId);
    sockets.push(watcher);
    const finishedPromise = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Did not receive battle:update after timer expiry')), 8000);
      watcher.on('battle:update', (payload: any) => {
        if (payload?.battleId === battleId && payload.status === 'finished') {
          clearTimeout(timer);
          resolve(payload);
        }
      });
    });

    const db = new Database(DB_PATH);
    db.prepare('UPDATE battles SET ends_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), battleId);
    const update = await finishedPromise;
    ok(update.winnerSongId === opponent.id, 'battle timer auto-declares the fan-voted winner');

    const fin = await call('GET', `/api/battles/${battleId}`);
    const finished = fin.body.battle;
    ok(finished.status === 'finished' && finished.winnerSongId === opponent.id, 'finished battle shows the winner');
    ok(finished.labelsRevealed === true && finished.songA.category && finished.songB.category && finished.songA.creator && finished.songB.creator, 'labels reveal to everyone at battle end');
    const winnerVotes = finished.winnerSongId === finished.songA.id ? finished.score.a : finished.score.b;
    const loserVotes = finished.winnerSongId === finished.songA.id ? finished.score.b : finished.score.a;
    ok(winnerVotes === 2 && loserVotes === 1, 'final score matches the votes cast');

    const fanBAfter = await call('GET', `/api/battles/${battleId}`, fanB.token);
    ok(fanBAfter.body.battle.viewerPrediction?.correct === true, 'correct prediction is marked after the result');
    const fanBProfile = await call('GET', `/api/users/${fanB.user.id}`, fanB.token);
    ok(fanBProfile.body.profile.points >= 45, 'voter earns points for voting and calling the winner');

    const creatorProfile = await call('GET', `/api/users/${creator.id}`, creatorToken);
    ok(creatorProfile.body.profile.stats.wins === 0 && creatorProfile.body.profile.stats.losses === 1 && creatorProfile.body.profile.stats.streak === 1, 'creator profile record updates after the result');
    ok(creatorProfile.body.profile.stats.earningsCents === 0 && creatorProfile.body.profile.songs.length === 1, 'creator profile lists the uploaded song');

    // ---- Rematch: loser requests, winner accepts or declines (Stage 2) ----
    const winnerCreator = finished.winnerSongId === finished.songA.id ? finished.songA.creator : finished.songB.creator;
    const emailPrefix: Record<string, string> = { novavale: 'nova', mayastone: 'maya', kairojune: 'kairo', jaxriver: 'jax', lunahart: 'luna', felixfrost: 'felix', priyarao: 'priya', echobloom: 'echo', otisgrey: 'otis' };
    const winnerLogin = await call('POST', '/api/auth/login', undefined, { email: `${emailPrefix[winnerCreator.handle] || 'nova'}@stage.test`, password: 'Creator123!' });
    ok(winnerLogin.status === 200 && winnerLogin.body.token, 'winning creator can log in to answer the rematch request');
    const fanRematch = await call('POST', `/api/battles/${battleId}/rematch`, fanB.token, {});
    ok(fanRematch.status === 403, 'non-creator cannot request a rematch');
    const rematch = await call('POST', `/api/battles/${battleId}/rematch`, creatorToken, {});
    ok(rematch.status === 201 && rematch.body.battle.status === 'finished' && rematch.body.battle.rematchRequest, 'losing creator can request a rematch (pending winner approval)');
    const rematchRequestId = rematch.body.battle.rematchRequest.id;
    ok(rematch.body.battle.rematchRequest.canRespond === false && rematch.body.battle.existingRematchId === null, 'rematch is pending, not live, before the winner accepts');
    const loserAccept = await call('POST', `/api/challenges/${rematchRequestId}/respond`, creatorToken, { action: 'accept' });
    ok(loserAccept.status === 403, 'only the winner can accept or decline a rematch');
    const decline = await call('POST', `/api/challenges/${rematchRequestId}/respond`, winnerLogin.body.token, { action: 'decline' });
    ok(decline.status === 200 && decline.body.battle === null && decline.body.challenge.status === 'declined', 'winner can decline a rematch');
    const rematch2 = await call('POST', `/api/battles/${battleId}/rematch`, creatorToken, {});
    ok(rematch2.status === 201 && rematch2.body.battle.rematchRequest?.id, 'loser can request again after a decline');
    const accept = await call('POST', `/api/challenges/${rematch2.body.battle.rematchRequest.id}/respond`, winnerLogin.body.token, { action: 'accept' });
    ok(accept.status === 200 && accept.body.battle?.status === 'live' && accept.body.battle.rematchOf === battleId, 'winner accepting starts a live rematch');
    ok(accept.body.battle.labelsRevealed === false && accept.body.battle.songA.category === null, 'rematch starts blind again');
    const rematchAgain = await call('POST', `/api/battles/${battleId}/rematch`, creatorToken, {});
    ok(rematchAgain.status === 201 && rematchAgain.body.battle.id === accept.body.battle.id, 'only one active rematch exists per battle');

    const afterFinalChat = await call('POST', `/api/chat/battle/${battleId}/messages`, creatorToken, { body: 'Good battle, crowd!' });
    ok(afterFinalChat.status === 201, 'artist can join chat after the reveal');

    db.close();

    // ---- Battle room page and static app are served ----
    const home = await fetch(BASE + '/');
    const homeHtml = await home.text();
    ok(home.status === 200 && homeHtml.includes('Song Battle Stage'), 'production client is served by the app server');
    const roomPage = await fetch(BASE + `/battle/${battleId}`);
    ok(roomPage.status === 200 && (await roomPage.text()).includes('Song Battle Stage'), 'battle room route falls back to the client app');

    console.log(`\nStage 1 API checks passed: ${passed}`);
  } finally {
    for (const s of sockets) s.disconnect();
    if (!server.killed) server.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 600));
    if (server.exitCode === null) server.kill('SIGKILL');
    if (fs.existsSync(DB_PATH)) {
      try { new Database(DB_PATH).close(); } catch { /* ignore */ }
    }
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
    if (process.env.DEBUG_TEST) console.log(serverLog);
  }
}

main().catch((err) => {
  console.error('\nStage 1 test failed:', err?.message || err);
  process.exit(1);
});
