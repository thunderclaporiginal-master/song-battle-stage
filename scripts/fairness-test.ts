/**
 * Fairness fixes builder test (test mode money, isolated database).
 * Covers the three fixes only:
 * 1. Host and admin room entry block, and the room vote block.
 * 2. Paid tournament 10 vote minimum, one extension, tie rule, full refund, re-entry rerun.
 * 3. One paid spotlight per song or battle, and no new booking after voting starts.
 * Also checks the shared rule copy that the public pages use.
 * This is a builder test, not a phone test.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import {
  ARTIST_STORE_RULE,
  FEE_RULE,
  PLACEMENT_DETAILS,
  PLACEMENT_RULE,
  ROOM_DETAILS,
  ROOM_RULE,
  STORE_DETAILS,
  TIE_RULE,
  TOURNAMENT_VOTE_RULE,
} from '../src/ruleCopy.ts';

const PORT = 3202;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.resolve('data-fairness-test');
const DB_PATH = path.join(DATA_DIR, 'test.db');
const UPLOAD_DIR = path.resolve('uploads-fairness-test');
const ENV = {
  ...process.env,
  PORT: String(PORT),
  SBS_DATA_DIR: DATA_DIR,
  SBS_DB_PATH: DB_PATH,
  SBS_UPLOAD_DIR: UPLOAD_DIR,
  JWT_SECRET: 'fairness-test-secret',
  APP_URL: BASE,
  SBS_DISABLE_DAILY: '1',
  SBS_PAYOUT_HOLD_DAYS: '0',
  // Force local test mode even when a Stripe key is present in the shell.
  STRIPE_SECRET_KEY: '',
  RESEND_API_KEY: '',
};

const CARD_OK = '4242 4242 4242 4242';
const PW = 'Fairness123!';
const CREATOR_PW = 'Creator123!';
const FAN_PW = 'Fan12345!';
const HOST_MSG = 'Hosts and admins cannot enter their own rooms.';
const VOTE_MSG = 'Room hosts and admins cannot vote in their own rooms.';
const ONE_SPOTLIGHT_MSG = 'One paid spotlight per song or battle.';
const AFTER_VOTES_MSG = 'Paid spotlights cannot be booked after voting starts.';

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

interface Reply { status: number; body: any; raw: string }
async function call(method: string, url: string, token?: string, body?: any): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload: any = body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + url, { method, headers, body: payload });
  const raw = await res.text();
  let data: any = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  return { status: res.status, body: data, raw };
}

function plain(label: string, text: unknown): void {
  const s = String(text ?? '');
  ok(s.length > 0 && !/[<>]/.test(s) && !/—/.test(s), `${label} is a plain message with no em dash`, s);
}

function dbGet<T = any>(sql: string, ...params: any[]): T {
  const d = new Database(DB_PATH, { readonly: true });
  try {
    return d.prepare(sql).get(...params) as T;
  } finally {
    d.close();
  }
}

function forceEnd(battleId: number): void {
  const d = new Database(DB_PATH);
  try {
    d.prepare('UPDATE battles SET ends_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), battleId);
  } finally {
    d.close();
  }
}

async function waitForHealth(): Promise<void> {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test server did not start.');
}

let wavCounter = 0;
async function uploadSong(token: string, title: string, genre = 'Pop'): Promise<any> {
  wavCounter += 1;
  const wav = makeWav(24, 170 + wavCounter * 19, 1.05 + wavCounter * 0.05);
  const fd = new FormData();
  fd.append('audio', new Blob([wav], { type: 'audio/wav' }), `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.wav`);
  fd.append('title', title);
  fd.append('genre', genre);
  fd.append('category', 'Organic');
  fd.append('lyrics', `Test lyric for ${title}`);
  fd.append('explicit', 'false');
  fd.append('declaration', 'true');
  fd.append('openGenre', 'false');
  const res = await call('POST', '/api/songs', token, fd);
  if (res.status !== 201) throw new Error(`Upload failed for ${title}: ${res.raw}`);
  return res.body.song;
}

async function register(email: string, name: string, role: 'creator' | 'fan'): Promise<any> {
  const res = await call('POST', '/api/auth/register', undefined, {
    email,
    password: PW,
    name,
    role,
    birthdate: '1990-01-01',
    handle: name.toLowerCase().replace(/[^a-z0-9]/g, ''),
  });
  if (res.status !== 201) throw new Error(`Register failed for ${email}: ${res.raw}`);
  return res.body;
}

async function login(email: string, password: string): Promise<any> {
  const res = await call('POST', '/api/auth/login', undefined, { email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.raw}`);
  return res.body;
}

async function vote(token: string, battleId: number, songId: number): Promise<Reply> {
  return call('POST', `/api/battles/${battleId}/vote`, token, { songId, listenedA: 22, listenedB: 22 });
}

async function main(): Promise<void> {
  // Shared rule copy checks (used by the public pages).
  console.log('== Shared rule copy ==');
  ok(ROOM_DETAILS.includes('Hosts and admins cannot enter their own rooms.'), 'ROOM_DETAILS states hosts and admins cannot enter their own rooms');
  ok(!/Host entry: yes|host can enter their own paid room/i.test(ROOM_DETAILS), 'ROOM_DETAILS has no wording that lets a host enter');
  ok(ROOM_RULE.includes('Hosts, moderators, and admins cannot vote in their own rooms and cannot remove a vote.'), 'ROOM_RULE keeps the room vote and vote-removal rule');
  ok(TOURNAMENT_VOTE_RULE.includes('at least 10 valid votes'), 'TOURNAMENT_VOTE_RULE states the 10 valid vote minimum');
  ok(TOURNAMENT_VOTE_RULE.includes('voting extends one time for the same length as the original voting window'), 'TOURNAMENT_VOTE_RULE states the one extension rule');
  ok((TOURNAMENT_VOTE_RULE.match(/refunded in full/g) || []).length >= 2, 'TOURNAMENT_VOTE_RULE states the full refund rule for low votes and for a tie');
  ok(TOURNAMENT_VOTE_RULE.includes('The matchup reruns only when both creators enter again.'), 'TOURNAMENT_VOTE_RULE states the rerun rule');
  ok(/Plays, listens, views, and shares never decide a paid tournament winner/.test(TOURNAMENT_VOTE_RULE), 'TOURNAMENT_VOTE_RULE removes the plays tie breaker');
  ok(/No random draw or random winner picks a paid tournament winner/.test(TOURNAMENT_VOTE_RULE), 'TOURNAMENT_VOTE_RULE removes the random winner pick');
  ok(!/more plays|plays are also tied/i.test(TIE_RULE) && TIE_RULE.includes('random stage draw'), 'TIE_RULE removes the plays tie breaker');
  ok(TIE_RULE.includes('A paid tournament battle never uses a random winner.'), 'TIE_RULE states no random winner for paid tournament battles');
  ok(PLACEMENT_DETAILS.includes('one paid spotlight booking per song and one paid spotlight booking per battle'), 'PLACEMENT_DETAILS states one booking per song and one per battle');
  ok(PLACEMENT_DETAILS.includes('A second booking for the same song or the same battle is blocked.'), 'PLACEMENT_DETAILS states the second booking is blocked');
  ok(PLACEMENT_DETAILS.includes('Paid spotlights cannot be booked after voting starts for that battle.'), 'PLACEMENT_DETAILS states no booking after voting starts');
  ok(PLACEMENT_DETAILS.includes('cannot be renewed, stacked, extended, or replaced during that battle'), 'PLACEMENT_DETAILS states no renewal, stacking, extension, or replacement');
  ok(/tie break, or a better bracket position/.test(PLACEMENT_RULE), 'PLACEMENT_RULE states no tie break or better bracket position');
  for (const [name, text] of Object.entries({ ROOM_RULE, ROOM_DETAILS, TOURNAMENT_VOTE_RULE, TIE_RULE, PLACEMENT_RULE, PLACEMENT_DETAILS })) {
    ok(!text.includes('—'), `${name} has no em dash`);
  }
  const legalSrc = fs.readFileSync(path.resolve('src/pages/Legal.tsx'), 'utf8');
  const tourneysSrc = fs.readFileSync(path.resolve('src/pages/Tournaments.tsx'), 'utf8');
  const tourneyDetailSrc = fs.readFileSync(path.resolve('src/pages/TournamentDetail.tsx'), 'utf8');
  const proSrc = fs.readFileSync(path.resolve('src/pages/CreatorPro.tsx'), 'utf8');
  const roomsSrc = fs.readFileSync(path.resolve('src/pages/Rooms.tsx'), 'utf8');
  ok(legalSrc.includes('TOURNAMENT_VOTE_RULE') && legalSrc.includes('ROOM_RULE + \' \' + ROOM_DETAILS'), 'How It Works, Terms, and Contest Rules pages use the shared room and tournament rules');
  ok(tourneysSrc.includes('TOURNAMENT_VOTE_RULE') && tourneyDetailSrc.includes('TOURNAMENT_VOTE_RULE'), 'Tournaments page and detail page use the shared paid tournament vote rule');
  ok(proSrc.includes('PLACEMENT_RULE') && proSrc.includes('PLACEMENT_DETAILS'), 'Pro page uses the shared paid spotlight rule and limits');
  ok(roomsSrc.includes('ROOM_DETAILS'), 'Rooms page uses the shared room rule text');

  // Locked price text checks on shared copy.
  ok(FEE_RULE === 'First regular battle free, then $5.00 per battle. Tournament entry is $5.00. Creator Pro includes 4 battles monthly.', 'FEE_RULE keeps the locked battle, tournament, and Pro prices');
  ok(ARTIST_STORE_RULE.includes('$4.99 per month'), 'ARTIST_STORE_RULE keeps Artist Store at $4.99 per month');
  ok(STORE_DETAILS.includes('Artist Store price: $4.99 per month') && STORE_DETAILS.includes('The platform takes 0%.'), 'STORE_DETAILS keeps $4.99 per month and 0% platform cut');
  ok(ROOM_DETAILS.includes('$9.99 per 30 days') && ROOM_DETAILS.includes('$0.00 to $100.00 per song'), 'ROOM_DETAILS keeps room rent $9.99 per 30 days and entry $0.00 to $100.00 per song');
  ok(PLACEMENT_DETAILS.includes('$4.99 for 24 hours') && PLACEMENT_DETAILS.includes('$9.99 for 72 hours') && PLACEMENT_DETAILS.includes('Prime Time spotlight $14.99 for 72 hours'), 'PLACEMENT_DETAILS keeps all paid spotlight prices');
  ok(FEE_RULE.includes('$5.00'), 'FEE_RULE keeps $5.00');

  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  console.log('Seeding isolated fairness test database...');
  execFileSync('npx', ['tsx', 'server/seed.ts', '--reset'], { env: ENV, stdio: 'ignore' });
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout?.on('data', (d) => { serverLog += String(d); });
  server.stderr?.on('data', (d) => { serverLog += String(d); });

  try {
    await waitForHealth();
    const health = await call('GET', '/api/health');
    ok(health.status === 200 && health.body.paymentMode === 'test', 'server runs in local test mode only', health.body);

    // Admin login needs an e-mail code, so the builder test signs the seeded admin token itself.
    const adminRow = dbGet<any>("SELECT id FROM users WHERE email = 'admin@stage.test'");
    ok(!!adminRow && adminRow.id > 0, 'seeded admin account exists');
    const admin = { token: jwt.sign({ sub: String(adminRow.id) }, ENV.JWT_SECRET, { expiresIn: '1h' }), user: { id: adminRow.id } };
    const adminCheck = await call('GET', '/api/auth/me', admin.token);
    ok(adminCheck.status === 200 && adminCheck.body.user?.role === 'admin', 'builder test admin token works');
    const fanSeed = await login('fan5@stage.test', FAN_PW);

    // Fresh creator accounts.
    const host = await register('host@fair.test', 'Host Harper', 'creator');
    const artistA = await register('artista@fair.test', 'Artist Alpha', 'creator');
    const artistB = await register('artistb@fair.test', 'Artist Beta', 'creator');
    const artistC = await register('artistc@fair.test', 'Artist Gamma', 'creator');
    const artistD = await register('artistd@fair.test', 'Artist Delta', 'creator');
    const artistE = await register('artiste@fair.test', 'Artist Echo', 'creator');
    const artistS = await register('artists@fair.test', 'Artist Spot', 'creator');
    const artistT = await register('artistt@fair.test', 'Artist Top', 'creator');
    const fans: any[] = [];
    for (let i = 0; i < 12; i += 1) {
      fans.push(await register(`voter${i + 1}@fair.test`, `Voter ${i + 1}`, 'fan'));
    }

    const hostSong = await uploadSong(host.token, 'Host Pop');
    const songA = await uploadSong(artistA.token, 'Alpha Pop');
    const songB = await uploadSong(artistB.token, 'Beta Pop');
    const songC = await uploadSong(artistC.token, 'Gamma Pop');
    const songD = await uploadSong(artistD.token, 'Delta Pop');
    const songE = await uploadSong(artistE.token, 'Echo Pop');
    const spotSong1 = await uploadSong(artistS.token, 'Spot Song One');
    const spotSong2 = await uploadSong(artistS.token, 'Spot Song Two');
    const spotSong3 = await uploadSong(artistS.token, 'Spot Song Three');
    const spotSongB1 = await uploadSong(artistT.token, 'Spot Song Bee One');
    const spotSongB2 = await uploadSong(artistT.token, 'Spot Song Bee Two');

    // ------------------------------------------------------------------ FIX 1
    console.log('\n== Fix 1: room entry block and room vote block ==');
    const roomForm = new FormData();
    roomForm.append('name', 'Fairness Pop Room');
    roomForm.append('hostName', 'Host Harper');
    roomForm.append('logoText', 'FPR');
    roomForm.append('accentColor', '#22d3ee');
    roomForm.append('genre', 'Pop');
    roomForm.append('openGenre', 'false');
    roomForm.append('entryPriceCents', '600');
    roomForm.append('cardNumber', CARD_OK);
    const roomBook = await call('POST', '/api/rooms', host.token, roomForm);
    ok(roomBook.status === 201 && roomBook.body.room?.status === 'pending', 'host books a Pop room for $9.99 (test)', roomBook.body);
    const roomId = roomBook.body.room.id;
    const roomSlug = roomBook.body.room.slug;
    const approve = await call('POST', `/api/admin/rooms/${roomId}/review`, admin.token, { action: 'approve' });
    ok(approve.status === 200 && approve.body.room.status === 'active', 'admin approves the room');

    // Proof 1: host enters own room.
    const hostEntry = await call('POST', `/api/rooms/${roomSlug}/entries`, host.token, { songId: hostSong.id, cardNumber: CARD_OK });
    ok(hostEntry.status === 403, 'host entry in own room is blocked (403)', hostEntry.body);
    ok(hostEntry.body.error === HOST_MSG, 'host entry blocked message is exact', hostEntry.body.error);
    plain('host room entry blocked message', hostEntry.body.error);

    // Proof 2: admin enters a room admin controls.
    const adminEntry = await call('POST', `/api/rooms/${roomSlug}/entries`, admin.token, { songId: songA.id, cardNumber: CARD_OK });
    ok(adminEntry.status === 403, 'admin entry in a room admin controls is blocked (403)', adminEntry.body);
    ok(adminEntry.body.error === HOST_MSG, 'admin entry blocked message is exact', adminEntry.body.error);
    plain('admin room entry blocked message', adminEntry.body.error);

    const hostView = await call('GET', `/api/rooms/${roomSlug}`, host.token);
    ok(hostView.body.viewer?.canEnter === false && hostView.body.viewer?.blockReason === HOST_MSG, 'room page hides the entry form for the host with the blocked message', hostView.body.viewer);
    const adminView = await call('GET', `/api/rooms/${roomSlug}`, admin.token);
    ok(adminView.body.viewer?.canEnter === false && adminView.body.viewer?.blockReason === HOST_MSG, 'room page hides the entry form for an admin with the blocked message', adminView.body.viewer);
    ok(!dbGet<any>("SELECT COUNT(*) AS c FROM payments WHERE purpose = 'room_entry'").c, 'blocked entries created no room entry payments');

    // Proof 3: another creator can still enter.
    const entryA = await call('POST', `/api/rooms/${roomSlug}/entries`, artistA.token, { songId: songA.id, cardNumber: CARD_OK });
    ok(entryA.status === 201 && entryA.body.waitingEntries?.length === 1, 'a different creator enters the room with a Pop song', entryA.body);
    ok(entryA.body.payment?.amountCents === 600 && entryA.body.payment?.status === 'paid', 'room entry charged the host set $6.00 price (test)');
    const entryB = await call('POST', `/api/rooms/${roomSlug}/entries`, artistB.token, { songId: songB.id, cardNumber: CARD_OK });
    ok(entryB.status === 201 && entryB.body.waitingEntries?.length === 2, 'second creator enters the room');

    // Room vote rule kept: host and admin cannot vote in their own room.
    const startNight = await call('POST', `/api/rooms/${roomSlug}/start`, host.token, {});
    ok(startNight.status === 200 && startNight.body.currentNight?.status === 'live', 'host starts the room night');
    const roomBattleId = startNight.body.currentNight.matches[0].battleId;
    const roomBattle = await call('GET', `/api/battles/${roomBattleId}`, host.token);
    const rbA = roomBattle.body.battle.songA.id;
    const hostVote = await vote(host.token, roomBattleId, rbA);
    ok(hostVote.status === 403 && hostVote.body.error === VOTE_MSG, 'room host cannot vote in their own room', hostVote.body);
    plain('room host vote blocked message', hostVote.body.error);
    const adminVote = await vote(admin.token, roomBattleId, rbA);
    ok(adminVote.status === 403 && adminVote.body.error === VOTE_MSG, 'admin cannot vote in a room admin controls', adminVote.body);
    const fanVote = await vote(fanSeed.token, roomBattleId, rbA);
    ok(fanVote.status === 201 && fanVote.body.battle.labelsRevealed === true, 'a fan can still vote in the room battle');

    // ------------------------------------------------------------------ FIX 2
    console.log('\n== Fix 2: paid tournament 10 vote minimum, extension, tie rule, refunds ==');
    const startsAt = new Date(Date.now() - 60_000).toISOString();
    const tourCreate = await call('POST', '/api/admin/tournaments', admin.token, {
      name: 'Fairness Paid Cup',
      description: 'Builder test tournament.',
      entryFeeCents: 500,
      earlyAccessHours: 0,
      openGenre: true,
      startsAt,
    });
    ok(tourCreate.status === 201 && tourCreate.body.tournament?.entryFeeCents === 500, 'admin creates a $5.00 paid tournament');
    const tourId = tourCreate.body.tournament.id;

    const enterC = await call('POST', `/api/tournaments/${tourId}/enter`, artistC.token, { songId: songC.id, cardNumber: CARD_OK });
    ok(enterC.status === 201 && enterC.body.payment?.amountCents === 500 && enterC.body.payment?.status === 'paid', 'creator C pays the $5.00 entry (test)', enterC.body);
    const enterD = await call('POST', `/api/tournaments/${tourId}/enter`, artistD.token, { songId: songD.id, cardNumber: CARD_OK });
    ok(enterD.status === 201, 'creator D pays the $5.00 entry (test)');
    const enterE = await call('POST', `/api/tournaments/${tourId}/enter`, artistE.token, { songId: songE.id, cardNumber: CARD_OK });
    ok(enterE.status === 201 && enterE.body.tournament?.status === 'live', 'third paid entry starts the bracket');
    const tourLive = enterE.body.tournament;
    const match1 = tourLive.rounds[0].matches.find((m: any) => m.status === 'live' && m.battleId);
    ok(!!match1, 'round 1 creates a live paid tournament battle');
    const battle1Id = match1.battleId;
    ok(match1.songA.id === songC.id && match1.songB.id === songD.id, 'the live matchup is creator C vs creator D');

    // Proof 4: below 10 votes, no winner, extends once, then refunds in full.
    for (let i = 0; i < 3; i += 1) {
      const v = await vote(fans[i].token, battle1Id, songC.id);
      ok(v.status === 201, `fan ${i + 1} votes 3-0 in the paid tournament battle`);
    }
    forceEnd(battle1Id);
    const afterFirstEnd = await call('GET', `/api/battles/${battle1Id}`, admin.token);
    const b1 = afterFirstEnd.body.battle;
    const extMs = new Date(b1.endsAt).getTime() - Date.now();
    ok(b1.status === 'live' && b1.winnerSongId === null, 'below 10 votes: no winner is declared and the battle stays live');
    ok(b1.extensionUsed === true, 'below 10 votes: the battle is marked as extended once');
    ok(b1.totalVotes === 3 && extMs > 18 * 60_000 && extMs < 22 * 60_000, 'below 10 votes: voting extended once for the original 20 minute window', b1.endsAt);
    const matchAfterExt1 = await call('GET', `/api/tournaments/${tourId}`, admin.token);
    const m1AfterExt1 = matchAfterExt1.body.tournament.rounds[0].matches.find((m: any) => m.id === match1.id);
    ok(m1AfterExt1.status === 'live' && !m1AfterExt1.winnerSongId, 'below 10 votes: tournament matchup has no winner after the first extension');
    ok(dbGet<any>("SELECT COUNT(*) AS c FROM prize_awards WHERE tournament_id = ?", tourId).c === 0, 'below 10 votes: no prize is awarded');

    forceEnd(battle1Id);
    const afterSecondEnd = await call('GET', `/api/battles/${battle1Id}`, admin.token);
    const b2 = afterSecondEnd.body.battle;
    ok(b2.status === 'cancelled' && b2.winnerSongId === null && b2.tieBreak === null, 'still below 10 votes after one extension: matchup is cancelled with no winner');
    ok(/at least 10 valid votes/.test(b2.cancelReason || '') && /refunded in full/.test(b2.cancelReason || ''), 'cancel note states the 10 vote minimum and full refund', b2.cancelReason);
    plain('low vote cancel note', b2.cancelReason);
    const tourAfterCancel = await call('GET', `/api/tournaments/${tourId}`, admin.token);
    const tm = tourAfterCancel.body.tournament.rounds[0].matches.find((m: any) => m.id === match1.id);
    ok(tm.status === 'cancelled' && !tm.winnerSongId, 'tournament matchup is marked cancelled');
    ok(tourAfterCancel.body.tournament.status === 'live' && tourAfterCancel.body.tournament.entriesCount === 1, 'tournament stays live and the two refunded entries are removed');

    const allRefunds = (() => {
      const d = new Database(DB_PATH, { readonly: true });
      try {
        return d.prepare("SELECT p.id, p.user_id, p.amount_cents, p.status, r.amount_cents AS refund_cents, r.status AS refund_status FROM payments p JOIN refunds r ON r.payment_id = p.id WHERE p.purpose = 'tournament_entry' AND p.status = 'refunded' ORDER BY p.id").all() as any[];
      } finally { d.close(); }
    })();
    ok(allRefunds.length === 2, 'exactly two paid entries are refunded for the cancelled matchup', allRefunds);
    ok(allRefunds.every((r) => r.amount_cents === 500 && r.refund_cents === 500 && r.refund_status === 'approved'), 'each cancelled matchup entry is refunded in full: $5.00 and approved');
    ok(allRefunds.some((r) => r.user_id === artistC.user.id) && allRefunds.some((r) => r.user_id === artistD.user.id), 'both creators in the cancelled matchup got the full $5.00 refund');
    const ledgerRefunds = (() => {
      const d = new Database(DB_PATH, { readonly: true });
      try {
        return d.prepare("SELECT * FROM ledger WHERE kind = 'refund' AND amount_cents = 500").all() as any[];
      } finally { d.close(); }
    })();
    ok(ledgerRefunds.length === 2, 'both $5.00 refunds are in the wallet ledger');
    const cReceipts = await call('GET', '/api/wallet', artistC.token);
    ok(cReceipts.body.receipts.some((p: any) => p.purpose === 'tournament_entry' && p.id === enterC.body.payment.id && p.status === 'refunded'), 'creator C wallet receipt shows the tournament entry refunded');
    const cNotifs = await call('GET', '/api/notifications', artistC.token);
    const cNotifList = cNotifs.body.notifications || cNotifs.body.items || [];
    ok(cNotifList.some((n: any) => n.kind === 'tournament_result' && /matchup cancelled/i.test(n.title) && /refunded in full/i.test(n.body)), 'creator C gets the matchup cancelled and refund notice');
    ok(dbGet<any>("SELECT COUNT(*) AS c FROM prize_awards WHERE tournament_id = ?", tourId).c === 0, 'cancelled matchup awards no prize');
    ok(dbGet<any>("SELECT status FROM payments WHERE id = ?", enterE.body.payment.id).status === 'paid', 'the bye creator entry stays paid and is not refunded');

    // Re-entry: rerun only when both creators enter again.
    const cView = await call('GET', `/api/tournaments/${tourId}`, artistC.token);
    ok(cView.body.tournament.canEnter === true && cView.body.tournament.reentrySongIds?.includes(songC.id), 'creator C can enter again with the cancelled matchup song');
    const unrelatedEnter = await call('POST', `/api/tournaments/${tourId}/enter`, artistA.token, { songId: songA.id, cardNumber: CARD_OK });
    ok(unrelatedEnter.status === 409 && /Only creators from a cancelled matchup/.test(unrelatedEnter.body.error), 'an unrelated creator cannot enter the live tournament', unrelatedEnter.body);
    plain('live tournament entry block message', unrelatedEnter.body.error);
    const wrongSong = await call('POST', `/api/tournaments/${tourId}/enter`, artistC.token, { songId: hostSong.id, cardNumber: CARD_OK });
    ok(wrongSong.status === 403, 'creator C cannot re-enter a different song they do not own');
    const reC = await call('POST', `/api/tournaments/${tourId}/enter`, artistC.token, { songId: songC.id, cardNumber: CARD_OK });
    ok(reC.status === 201 && reC.body.payment?.amountCents === 500 && reC.body.payment?.status === 'paid', 'creator C enters again and pays $5.00 (test)');
    const tourOneBack = await call('GET', `/api/tournaments/${tourId}`, admin.token);
    const tmOneBack = tourOneBack.body.tournament.rounds[0].matches.find((m: any) => m.id === match1.id);
    ok(tmOneBack.status === 'cancelled' && !tmOneBack.winnerSongId, 'matchup does not rerun until both creators are back');
    const reD = await call('POST', `/api/tournaments/${tourId}/enter`, artistD.token, { songId: songD.id, cardNumber: CARD_OK });
    ok(reD.status === 201 && reD.body.payment?.amountCents === 500, 'creator D enters again and pays $5.00 (test)');
    const tourBothBack = await call('GET', `/api/tournaments/${tourId}`, admin.token);
    const tmBothBack = tourBothBack.body.tournament.rounds[0].matches.find((m: any) => m.id === match1.id);
    ok(tmBothBack.status === 'live' && tmBothBack.battleId && tmBothBack.battleId !== battle1Id, 'matchup reruns with a new battle once both creators enter again');
    const battle2Id = tmBothBack.battleId;

    // Proof 5: exact tie uses no plays and no random winner.
    const b2Detail = await call('GET', `/api/battles/${battle2Id}`, admin.token);
    const b2A = b2Detail.body.battle.songA.id;
    const b2B = b2Detail.body.battle.songB.id;
    ok(b2Detail.body.battle.status === 'live' && b2Detail.body.battle.totalVotes === 0, 'rerun battle starts live with zero votes');
    for (let i = 0; i < 25; i += 1) {
      await call('POST', `/api/battles/${battle2Id}/play`, undefined, { songId: b2A });
    }
    // 10 valid votes, split 5-5, with song A far ahead on plays.
    for (let i = 0; i < 10; i += 1) {
      const pick = i < 5 ? b2A : b2B;
      const v = await vote(fans[i].token, battle2Id, pick);
      ok(v.status === 201, `fan ${i + 1} votes in the exact tie battle`);
    }
    const preTie = dbGet<any>('SELECT plays_a, plays_b FROM battles WHERE id = ?', battle2Id);
    ok(preTie.plays_a >= 25 && preTie.plays_b === 0, 'song A has far more plays than song B before the tie test');
    forceEnd(battle2Id);
    const tieAfterFirst = await call('GET', `/api/battles/${battle2Id}`, admin.token);
    const tb1 = tieAfterFirst.body.battle;
    ok(tb1.status === 'live' && tb1.winnerSongId === null && tb1.extensionUsed === true, '10+ vote exact tie: no plays winner, extends once');
    ok(tb1.totalVotes === 10, '10+ vote exact tie keeps all 10 valid votes after the first end');
    const tieVotesA = dbGet<any>('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?', battle2Id, b2A).c;
    const tieVotesB = dbGet<any>('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?', battle2Id, b2B).c;
    ok(tieVotesA === 5 && tieVotesB === 5, '10+ vote exact tie score stays 5-5 after the first end');
    forceEnd(battle2Id);
    const tieAfterSecond = await call('GET', `/api/battles/${battle2Id}`, admin.token);
    const tb2 = tieAfterSecond.body.battle;
    ok(tb2.status === 'cancelled' && tb2.winnerSongId === null && tb2.tieBreak === null, 'still tied after one extension: cancelled with no random winner');
    ok(!/random stage draw/i.test(tb2.tieBreak || ''), 'paid tournament tie never uses a random stage draw');
    ok(/exact vote tie after the one voting extension/.test(tb2.cancelReason || ''), 'tie cancel note states the exact vote tie after the one voting extension', tb2.cancelReason);
    plain('tie cancel note', tb2.cancelReason);
    const postTie = dbGet<any>('SELECT plays_a, plays_b, winner_song_id, status FROM battles WHERE id = ?', battle2Id);
    ok(postTie.plays_a >= 25 && postTie.plays_b === 0 && postTie.status === 'cancelled' && postTie.winner_song_id === null, 'plays did not pick a winner: the battle is cancelled with no winner');
    const tourTie = await call('GET', `/api/tournaments/${tourId}`, admin.token);
    const tmTie = tourTie.body.tournament.rounds[0].matches.find((m: any) => m.id === match1.id);
    ok(tmTie.status === 'cancelled' && !tmTie.winnerSongId, 'tie cancels the tournament matchup');
    ok(dbGet<any>("SELECT COUNT(*) AS c FROM prize_awards WHERE tournament_id = ?", tourId).c === 0, 'tie cancels without awarding a prize');
    const tieRefundCount = dbGet<any>(
      "SELECT COUNT(*) AS c FROM payments p JOIN refunds r ON r.payment_id = p.id WHERE p.purpose = 'tournament_entry' AND p.status = 'refunded' AND r.amount_cents = 500",
    ).c;
    ok(tieRefundCount === 4, 'the tie cancellation refunds both re-entry payments in full too (4 full $5.00 refunds total)', tieRefundCount);

    // Winner path: 10 valid votes, not tied, winner declared by votes.
    const reC2 = await call('POST', `/api/tournaments/${tourId}/enter`, artistC.token, { songId: songC.id, cardNumber: CARD_OK });
    ok(reC2.status === 201, 'creator C enters again for the second rerun');
    const reD2 = await call('POST', `/api/tournaments/${tourId}/enter`, artistD.token, { songId: songD.id, cardNumber: CARD_OK });
    ok(reD2.status === 201, 'creator D enters again for the second rerun');
    const tourRerun2 = await call('GET', `/api/tournaments/${tourId}`, admin.token);
    const tmRerun2 = tourRerun2.body.tournament.rounds[0].matches.find((m: any) => m.id === match1.id);
    ok(tmRerun2.status === 'live' && tmRerun2.battleId, 'second rerun battle starts');
    const battle3Id = tmRerun2.battleId;
    const b3Detail = await call('GET', `/api/battles/${battle3Id}`, admin.token);
    const b3WinnerPick = b3Detail.body.battle.songA.id;
    const b3LoserPick = b3Detail.body.battle.songB.id;
    for (let i = 0; i < 10; i += 1) {
      const pick = i < 6 ? b3WinnerPick : b3LoserPick;
      const v = await vote(fans[i].token, battle3Id, pick);
      ok(v.status === 201, `fan ${i + 1} votes 6-4 in the deciding battle`);
    }
    forceEnd(battle3Id);
    const b3After = await call('GET', `/api/battles/${battle3Id}`, admin.token);
    const b3 = b3After.body.battle;
    ok(b3.status === 'finished' && b3.winnerSongId === b3WinnerPick && b3.tieBreak === null, '10+ valid votes, not tied: winner declared by votes with no tie-break');
    ok(b3.extensionUsed === false && b3.score.a === 6 && b3.score.b === 4, 'no extension was needed at 10 valid votes');
    const tourAfterWin = await call('GET', `/api/tournaments/${tourId}`, admin.token);
    const tmWin = tourAfterWin.body.tournament.rounds[0].matches.find((m: any) => m.id === match1.id);
    ok(tmWin.status === 'done' && tmWin.winnerSongId === b3WinnerPick, 'matchup advances the fan-voted winner');

    // ------------------------------------------------------------------ FIX 3
    console.log('\n== Fix 3: one paid spotlight per song or battle, no booking after voting starts ==');
    // Proof 6: second paid spotlight for the same song is blocked.
    const promo1 = await call('POST', '/api/promotions', artistS.token, { targetType: 'song', songId: spotSong1.id, package: 'feature_24h', cardNumber: CARD_OK });
    ok(promo1.status === 201 && promo1.body.payment?.purpose === 'promotion' && promo1.body.payment?.amountCents === 499 && promo1.body.payment?.status === 'paid', 'first song spotlight booking works: $4.99 for 24 hours (test)', promo1.body);
    plain('first song spotlight message', promo1.body.message);
    const promo2 = await call('POST', '/api/promotions', artistS.token, { targetType: 'song', songId: spotSong1.id, package: 'feature_72h', cardNumber: CARD_OK });
    ok(promo2.status === 409, 'second paid spotlight for the same song is blocked (409)', promo2.body);
    ok(promo2.body.error === ONE_SPOTLIGHT_MSG, 'second song spotlight message is exact', promo2.body.error);
    plain('second song spotlight blocked message', promo2.body.error);
    const promoPayments1 = (() => {
      const d = new Database(DB_PATH, { readonly: true });
      try {
        return d.prepare("SELECT p.* FROM payments p WHERE p.purpose = 'promotion'").all() as any[];
      } finally { d.close(); }
    })();
    ok(promoPayments1.filter((p) => JSON.parse(p.meta || '{}').songId === spotSong1.id).length === 1, 'only one song spotlight payment exists for that song');
    const promoSong = await call('GET', `/api/songs/${spotSong1.id}`, artistS.token);
    ok(promoSong.body.song.isPromoted === true && promoSong.body.song.primeTime === false, 'song keeps the first paid spotlight');

    // Proof 7: second paid spotlight for the same battle is blocked.
    const q1 = await call('POST', '/api/matchmaking/enter', artistS.token, { songId: spotSong2.id, mode: 'quick', cardNumber: CARD_OK });
    ok(q1.status === 200 || q1.status === 201, 'artist S queues a Pop song for a quick battle', q1.body);
    const q2 = await call('POST', '/api/matchmaking/enter', artistT.token, { songId: spotSongB1.id, mode: 'quick', cardNumber: CARD_OK });
    ok((q2.status === 200 || q2.status === 201) && q2.body.status === 'matched' && q2.body.battle?.id, 'artist T matches and a live quick battle starts', q2.body);
    const spotBattle1 = q2.body.battle.id;
    const sb1 = await call('GET', `/api/battles/${spotBattle1}`, artistS.token);
    ok(sb1.body.battle.status === 'live' && sb1.body.battle.totalVotes === 0, 'spotlight battle is live with zero votes (voting has not started)');
    const battleBook1 = await call('POST', '/api/featured/bookings', artistS.token, { battleId: spotBattle1, package: 'feature_72h', cardNumber: CARD_OK });
    ok(battleBook1.status === 201 && battleBook1.body.payment?.purpose === 'featured_slot' && battleBook1.body.payment?.amountCents === 999 && battleBook1.body.payment?.status === 'paid', 'first battle spotlight booking works: $9.99 for 72 hours (test)', battleBook1.body);
    plain('first battle spotlight message', battleBook1.body.message);
    const battleBook2 = await call('POST', '/api/featured/bookings', artistS.token, { battleId: spotBattle1, package: 'prime_time', cardNumber: CARD_OK });
    ok(battleBook2.status === 409, 'second paid spotlight for the same battle is blocked (409)', battleBook2.body);
    ok(battleBook2.body.error === ONE_SPOTLIGHT_MSG, 'second battle spotlight message is exact', battleBook2.body.error);
    plain('second battle spotlight blocked message', battleBook2.body.error);
    const featuredPayments = (() => {
      const d = new Database(DB_PATH, { readonly: true });
      try {
        return d.prepare("SELECT * FROM payments WHERE purpose = 'featured_slot'").all() as any[];
      } finally { d.close(); }
    })();
    ok(featuredPayments.filter((p) => JSON.parse(p.meta || '{}').battleId === spotBattle1).length === 1, 'only one battle spotlight payment exists for that battle');

    // A spotlight booked before voting starts may run during voting.
    const voteSpot1 = await vote(fans[10].token, spotBattle1, sb1.body.battle.songA.id);
    ok(voteSpot1.status === 201, 'a fan votes in the spotlight battle (voting starts)');
    const spotBattle1AfterVote = await call('GET', `/api/battles/${spotBattle1}`, artistS.token);
    ok(spotBattle1AfterVote.body.battle.isFeatured === true && spotBattle1AfterVote.body.battle.totalVotes >= 1, 'paid battle spotlight booked before voting starts keeps running during voting');
    // Song spotlight for a song now in a live battle with votes is blocked.
    const spotSongB1AfterVote = await call('POST', '/api/promotions', artistT.token, { targetType: 'song', songId: spotSongB1.id, package: 'feature_24h', cardNumber: CARD_OK });
    ok(spotSongB1AfterVote.status === 409 && spotSongB1AfterVote.body.error === AFTER_VOTES_MSG, 'a new song spotlight after voting starts is blocked with the exact message', spotSongB1AfterVote.body);
    plain('song spotlight after voting starts blocked message', spotSongB1AfterVote.body.error);

    // Proof 8: a new paid spotlight booking after voting starts is blocked (battle with no prior booking).
    const q3 = await call('POST', '/api/matchmaking/enter', artistS.token, { songId: spotSong3.id, mode: 'quick', cardNumber: CARD_OK });
    ok(q3.status === 200 || q3.status === 201, 'artist S queues a second Pop song for a quick battle', q3.body);
    const q4 = await call('POST', '/api/matchmaking/enter', artistT.token, { songId: spotSongB2.id, mode: 'quick', cardNumber: CARD_OK });
    ok((q4.status === 200 || q4.status === 201) && q4.body.status === 'matched' && q4.body.battle?.id, 'artist T matches and a second quick battle starts', q4.body);
    const spotBattle2 = q4.body.battle.id;
    const sb2 = await call('GET', `/api/battles/${spotBattle2}`, artistS.token);
    ok(sb2.body.battle.status === 'live' && sb2.body.battle.totalVotes === 0 && sb2.body.battle.isFeatured === false, 'second spotlight battle is live with zero votes and no booking');
    const voteSpot2 = await vote(fans[11].token, spotBattle2, sb2.body.battle.songA.id);
    ok(voteSpot2.status === 201, 'a fan votes in the second battle (voting starts)');
    const battleBookAfterVotes = await call('POST', '/api/featured/bookings', artistS.token, { battleId: spotBattle2, package: 'feature_24h', cardNumber: CARD_OK });
    ok(battleBookAfterVotes.status === 409 && battleBookAfterVotes.body.error === AFTER_VOTES_MSG, 'a new battle spotlight after voting starts is blocked with the exact message', battleBookAfterVotes.body);
    plain('battle spotlight after voting starts blocked message', battleBookAfterVotes.body.error);
    const spotSongB2AfterVote = await call('POST', '/api/promotions', artistT.token, { targetType: 'song', songId: spotSongB2.id, package: 'prime_time', cardNumber: CARD_OK });
    ok(spotSongB2AfterVote.status === 409 && spotSongB2AfterVote.body.error === AFTER_VOTES_MSG, 'a new song spotlight for a song in the second battle is blocked with the exact message', spotSongB2AfterVote.body);
    ok(
      !(() => {
        const d = new Database(DB_PATH, { readonly: true });
        try {
          const rows = d.prepare("SELECT meta FROM payments WHERE purpose = 'featured_slot'").all() as any[];
          return rows.some((p) => JSON.parse(p.meta || '{}').battleId === spotBattle2);
        } finally { d.close(); }
      })(),
      'blocked after-vote battle spotlight created no payment',
    );
    const promosAfterVotes = (() => {
      const d = new Database(DB_PATH, { readonly: true });
      try {
        return d.prepare("SELECT meta FROM payments WHERE purpose = 'promotion'").all() as any[];
      } finally { d.close(); }
    })();
    ok(
      !promosAfterVotes.some((p) => [spotSongB1.id, spotSongB2.id].includes(JSON.parse(p.meta || '{}').songId)),
      'blocked after-vote song spotlights created no payments',
    );

    // ------------------------------------------------------------ Locked price APIs
    console.log('\n== Locked price endpoints ==');
    const featuredPkgs = await call('GET', '/api/featured/packages');
    const fp = Object.fromEntries((featuredPkgs.body.packages || []).map((p: any) => [p.key, p]));
    ok(fp.feature_24h?.cents === 499 && fp.feature_24h?.hours === 24, 'Featured spotlight 24 hours is $4.99');
    ok(fp.feature_72h?.cents === 999 && fp.feature_72h?.hours === 72, 'Featured spotlight 72 hours is $9.99');
    ok(fp.prime_time?.cents === 1499 && fp.prime_time?.hours === 72 && fp.prime_time?.primeTime === true, 'Prime Time spotlight 72 hours is $14.99');
    const sponsorPkgs = await call('GET', '/api/sponsors/packages');
    const sp = Object.fromEntries((sponsorPkgs.body.packages || []).map((p: any) => [p.key, p]));
    ok(sp.genre_night?.cents === 1999 && sp.genre_night?.days === 7, 'Genre night sponsor slot is $19.99 for 7 days');
    ok(sp.homepage?.cents === 2999 && sp.homepage?.days === 7, 'Homepage sponsor slot is $29.99 for 7 days');
    ok(sp.battle_slot?.cents === 999 && sp.battle_slot?.days === 3, 'Battle sponsor slot is $9.99 for 3 days');
    const roomsRes = await call('GET', '/api/rooms', host.token);
    ok(roomsRes.body.feeCents === 999 && roomsRes.body.days === 30 && roomsRes.body.entryMaxCents === 10000, 'Room rent is $9.99 per 30 days and entry max is $100.00');
    const pricing = await call('GET', '/api/pricing');
    ok(pricing.body.battleEntryCents === 500 && pricing.body.creatorProCents === 999 && pricing.body.artistStoreCents === 499 && pricing.body.roomFeeCents === 999 && pricing.body.roomFeeDays === 30, 'Pricing API keeps $5.00 battle, $9.99 Pro, $4.99 Artist Store, $9.99 room rent');
    const fanPassApi = await call('GET', '/api/fan-pass', fanSeed.token);
    ok(fanPassApi.status === 200 && fanPassApi.body.priceCents === 499, 'Fan Pass API price is $4.99 per month', fanPassApi.body);

    console.log(`\nFairness builder checks passed: ${passed}`);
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
  console.error('\nFairness builder test failed:', err?.message || err);
  process.exit(1);
});
