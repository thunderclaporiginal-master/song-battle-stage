/**
 * Stage 4 end-to-end test (test mode money).
 * Runs against an isolated test database and upload folder, then removes them.
 * Covers: Fan Pass signup + badge + private Fan Lounge gating + Finals access +
 * prediction game + no-ads flag + fair vote weight; sponsor slot booking (homepage,
 * genre night, battle) with admin approval/rejection, clean display data, view/click
 * tracking and analytics; white-label room booking with admin approval, genre rules,
 * paid entries, automatic night battles, voting, reveal, chat, automatic bracket
 * advance, champion, host payout record and room analytics; receipts; admin Stage 4
 * queue with payout disputes, copyright, flagged chat; and locked fairness rules.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const PORT = 3198;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.resolve('data-stage4-test');
const DB_PATH = path.join(DATA_DIR, 'test.db');
const UPLOAD_DIR = path.resolve('uploads-stage4-test');
const ENV = {
  ...process.env,
  PORT: String(PORT),
  SBS_DATA_DIR: DATA_DIR,
  SBS_DB_PATH: DB_PATH,
  SBS_UPLOAD_DIR: UPLOAD_DIR,
  JWT_SECRET: 'stage4-test-secret',
  APP_URL: BASE,
  SBS_DISABLE_DAILY: '1',
  SBS_PAYOUT_HOLD_DAYS: '0',
};

const CARD_OK = '4242 4242 4242 4242';
const CARD_DECLINE = '4000 0000 0000 0002';
const CREATOR_PW = 'Creator123!';
const FAN_PW = 'Fan12345!';
const NEW_PW = 'StageFour123!';
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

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

interface Reply { status: number; body: any; raw: string; headers: Headers }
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
  return { status: res.status, body: data, raw, headers: res.headers };
}

async function hit(url: string): Promise<{ status: number; location: string | null }> {
  const res = await fetch(BASE + url, { redirect: 'manual' });
  return { status: res.status, location: res.headers.get('location') };
}

function plain(label: string, text: unknown): void {
  const s = String(text ?? '');
  ok(s.length > 0 && !/[<>]/.test(s) && !/doctype|freebuff preview paused/i.test(s), `${label} is a plain message`, s);
}

function dbGet<T = any>(sql: string, ...params: any[]): T {
  const d = new Database(DB_PATH, { readonly: true });
  try {
    return d.prepare(sql).get(...params) as T;
  } finally {
    d.close();
  }
}

function dbAll<T = any>(sql: string, ...params: any[]): T[] {
  const d = new Database(DB_PATH, { readonly: true });
  try {
    return d.prepare(sql).all(...params) as T[];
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

let wavCounter = 0;
async function uploadSong(token: string, title: string, genre: string, category: 'AI' | 'Hybrid' | 'AI-Assisted' | 'Organic' = 'Organic'): Promise<any> {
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
  fd.append('openGenre', 'false');
  const res = await call('POST', '/api/songs', token, fd);
  if (res.status !== 201) throw new Error(`Song upload failed for ${title}: ${res.raw}`);
  return res.body.song;
}

async function login(email: string, password: string): Promise<any> {
  const res = await call('POST', '/api/auth/login', undefined, { email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.raw}`);
  return res.body;
}

async function register(email: string, name: string, role: 'creator' | 'fan', password = NEW_PW): Promise<any> {
  const res = await call('POST', '/api/auth/register', undefined, { email, password, name, role });
  if (res.status !== 201) throw new Error(`Register failed for ${email}: ${res.raw}`);
  return res.body;
}

async function main(): Promise<void> {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  console.log('Seeding isolated Stage 4 test database...');
  execFileSync('npx', ['tsx', 'server/seed.ts', '--reset'], { env: ENV, stdio: 'ignore' });

  try {
    const stale = await fetch(`${BASE}/api/health`).catch(() => null);
    if (stale?.ok) throw new Error(`Port ${PORT} is already serving another test server. Free the port and retry.`);
  } catch (err: any) {
    if (String(err?.message || '').includes('already serving')) throw err;
  }

  console.log('Starting Stage 4 test server...');
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout?.on('data', (d) => { serverLog += String(d); });
  server.stderr?.on('data', (d) => { serverLog += String(d); });

  try {
    await waitForHealth();

    // ------------------------------------------------------------------
    // Accounts and fresh songs for Stage 4
    // ------------------------------------------------------------------
    const admin = await login('admin@stage.test', 'Admin123!');
    const echo = await login('echo@stage.test', CREATOR_PW);
    const maya = await login('maya@stage.test', CREATOR_PW);
    const felix = await login('felix@stage.test', CREATOR_PW);
    const kairo = await login('kairo@stage.test', CREATOR_PW);
    const fan1 = await login('fan1@stage.test', FAN_PW);

    const fanNew = await register('s4fan@stage.test', 'Stage Four Fan', 'fan');
    const fanNew2 = await register('s4fan2@stage.test', 'Stage Four Fan Two', 'fan');
    const host = await register('s4host@stage.test', 'Stage Four Host', 'creator');
    const artistA = await register('s4artistA@stage.test', 'Stage Four Artist A', 'creator');
    const artistB = await register('s4artistB@stage.test', 'Stage Four Artist B', 'creator');
    const artistC = await register('s4artistC@stage.test', 'Stage Four Artist C', 'creator');
    const artistD = await register('s4artistD@stage.test', 'Stage Four Artist D', 'creator');

    const popA = await uploadSong(artistA.token, 'Room Pop One', 'Pop');
    const rockA = await uploadSong(artistA.token, 'Room Rock One', 'Rock');
    const popB = await uploadSong(artistB.token, 'Room Pop Two', 'Pop');
    const rockC = await uploadSong(artistC.token, 'Queue Rock One', 'Rock');
    const rockD = await uploadSong(artistD.token, 'Queue Rock Two', 'Rock', 'AI');
    ok(popA.id && popB.id && rockA.id && rockC.id && rockD.id, 'fresh creators uploaded songs for Stage 4 tests');

    const baseQueue = await call('GET', '/api/admin/stage4', admin.token);
    ok(baseQueue.status === 200 && baseQueue.body.counts.sponsors === 0 && baseQueue.body.counts.rooms === 0, 'Stage 4 admin queue opens clear');
    ok((await call('GET', '/api/admin/stage4', fanNew.token)).status === 403, 'non-admin cannot open the Stage 4 admin queue');

    // ------------------------------------------------------------------
    // Fan Pass: monthly plan, badge, private Fan Lounge, Finals access,
    // prediction game, fair vote weight, and sponsor strips visible to everyone.
    // ------------------------------------------------------------------
    console.log('\nFan Pass...');
    const fpNew = await call('GET', '/api/fan-pass', fanNew.token);
    ok(fpNew.status === 200 && fpNew.body.active === false, 'new fan does not have Fan Pass at first');
    ok(fpNew.body.priceCents === 499 && fpNew.body.days === 30, 'Fan Pass is $4.99/month for 30 days in test mode');
    const perkKeys = fpNew.body.perks.map((p: any) => p.key);
    ok(
      ['badge', 'private_chat', 'finals', 'prediction_game'].every((k) => perkKeys.includes(k)) && !perkKeys.includes('no_ads'),
      'Fan Pass perks list badge, private chat rooms, finals access, and prediction game (no no-ads perk)',
      perkKeys,
    );
    ok(fpNew.body.adsHidden === false && fpNew.body.lounge.open === false, 'non-pass fan sees Fan Lounge locked');
    ok(/never buys votes or wins/i.test(fpNew.body.fairness), 'Fan Pass fairness rule is stated: never buys votes or wins');

    const loungeBlockedRead = await call('GET', '/api/chat/fan_lounge/1/messages', fanNew.token);
    ok(loungeBlockedRead.status === 403, 'non-pass fan cannot read the private Fan Lounge');
    plain('Fan Lounge lock message', loungeBlockedRead.body.error);
    const loungeBlockedSend = await call('POST', '/api/chat/fan_lounge/1/messages', fanNew.token, { body: 'Let me in.' });
    ok(loungeBlockedSend.status === 403, 'non-pass fan cannot send to the private Fan Lounge');
    const loungeGuest = await call('GET', '/api/chat/fan_lounge/1/messages');
    ok(loungeGuest.status === 403, 'guests cannot read the private Fan Lounge');

    const fan1Pass = await call('GET', '/api/fan-pass', fan1.token);
    if (!fan1Pass.body.active) {
      const seedPass = await call('POST', '/api/fan-pass/subscribe', fan1.token, { cardNumber: CARD_OK });
      ok(seedPass.status === 201, 'existing fan1 Fan Pass renewed for the test');
    }
    ok((await call('GET', '/api/chat/fan_lounge/1/messages', fan1.token)).status === 200, 'Fan Pass holder can read the private Fan Lounge');

    const fpDecline = await call('POST', '/api/fan-pass/subscribe', fanNew.token, { cardNumber: CARD_DECLINE });
    ok(fpDecline.status === 402, 'declined Fan Pass test card is refused');
    plain('Fan Pass decline message', fpDecline.body.error);
    const fpStillOff = await call('GET', '/api/fan-pass', fanNew.token);
    ok(fpStillOff.body.active === false, 'declined Fan Pass payment does not activate Fan Pass');
    const moneyQueueDecline = await call('GET', '/api/admin/money', admin.token);
    ok(
      moneyQueueDecline.body.failedPayments.some((p: any) => p.id === fpDecline.body.paymentId && p.purpose === 'fan_pass'),
      'failed Fan Pass payment lands in the admin money queue',
    );

    const fpSub = await call('POST', '/api/fan-pass/subscribe', fanNew.token, { cardNumber: CARD_OK });
    ok(fpSub.status === 201 && fpSub.body.active === true, 'fan signs up for Fan Pass in test mode');
    ok(fpSub.body.payment.amountCents === 499 && fpSub.body.payment.purpose === 'fan_pass' && fpSub.body.payment.status === 'paid', 'Fan Pass payment is $4.99, purpose fan_pass, paid (test)');
    ok(/^SBS-/.test(fpSub.body.receiptCode), 'Fan Pass returns a test receipt code');
    plain('Fan Pass signup message', fpSub.body.message);
    const untilMs = new Date(fpSub.body.fanPassUntil).getTime() - Date.now();
    ok(untilMs > 29 * 86400_000 && untilMs < 31 * 86400_000, 'Fan Pass lasts 30 days');
    const meAfterPass = await call('GET', '/api/auth/me', fanNew.token);
    ok(meAfterPass.body.user.hasFanPass === true, 'account now carries the Fan Pass badge flag');
    const walletAfterPass = await call('GET', '/api/wallet', fanNew.token);
    const passReceipt = walletAfterPass.body.payments.find((p: any) => p.purpose === 'fan_pass');
    ok(passReceipt && passReceipt.receiptCode === fpSub.body.receiptCode, 'Fan Pass receipt shows in the wallet');
    ok(walletAfterPass.body.fanPassActive === true, 'wallet shows Fan Pass active');

    const fpAfter = await call('GET', '/api/fan-pass', fanNew.token);
    ok(
      fpAfter.body.active === true && fpAfter.body.adsHidden === false && fpAfter.body.lounge.open === true && !fpAfter.body.perks.some((p: any) => p.key === 'no_ads'),
      'Fan Pass opens the Fan Lounge and keeps sponsor strips visible (no no-ads perk)',
    );
    const loungeRead = await call('GET', '/api/chat/fan_lounge/1/messages', fanNew.token);
    ok(loungeRead.status === 200 && Array.isArray(loungeRead.body.messages), 'Fan Pass holder reads the private Fan Lounge');
    const loungeMsg = await call('POST', '/api/chat/fan_lounge/1/messages', fanNew.token, { body: 'Fan Lounge night is on.' });
    ok(loungeMsg.status === 201 && loungeMsg.body.message.user?.hasFanPass === true, 'Fan Pass badge shows on Fan Lounge chat messages');
    const loungeMsgId = loungeMsg.body.message.id;
    const loungeMsgFan1 = await call('POST', '/api/chat/fan_lounge/1/messages', fan1.token, { body: 'Welcome to the lounge.' });
    ok(loungeMsgFan1.status === 201, 'another Fan Pass holder can chat in the private Fan Lounge');
    const loungeRead2 = await call('GET', '/api/chat/fan_lounge/1/messages', fanNew.token);
    ok(loungeRead2.body.messages.some((m: any) => m.id === loungeMsgFan1.body.message.id), 'Fan Lounge messages show for pass holders');

    // Fair vote weight: Fan Pass adds exactly one vote, like any free account.
    const normalBattleRow = dbGet<any>("SELECT id FROM battles WHERE status = 'live' AND mode NOT IN ('finals', 'room') ORDER BY id LIMIT 1");
    ok(normalBattleRow, 'a normal live battle exists for vote weight check');
    const normalBefore = await call('GET', `/api/battles/${normalBattleRow.id}`, fanNew.token);
    const normalTarget = normalBefore.body.battle.songA.id;
    const normalVotesBefore = dbGet<any>('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ?', normalBattleRow.id).c;
    const voteWithPass = await call('POST', `/api/battles/${normalBattleRow.id}/vote`, fanNew.token, { songId: normalTarget, listenedA: 25, listenedB: 25 });
    ok(voteWithPass.status === 201, 'Fan Pass holder can vote in a normal battle after listening');
    const normalVotesAfter = dbGet<any>('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ?', normalBattleRow.id).c;
    ok(normalVotesAfter === normalVotesBefore + 1, 'Fan Pass vote counts as exactly one vote (same as any free account)');
    const passVoteRows = dbAll<any>('SELECT * FROM votes WHERE battle_id = ? AND user_id = ?', normalBattleRow.id, fanNew.user.id);
    ok(passVoteRows.length === 1, 'Fan Pass holder has one vote row for the battle');
    const secondVoteWithPass = await call('POST', `/api/battles/${normalBattleRow.id}/vote`, fanNew.token, { songId: normalBefore.body.battle.songB.id, listenedA: 25, listenedB: 25 });
    ok(secondVoteWithPass.status === 409, 'Fan Pass holder cannot vote twice in the same battle');

    // Finals Night: open by admin, gated for non-pass fans.
    const finalsOpen = await call('POST', '/api/admin/finals', admin.token, { songAId: rockC.id, songBId: rockD.id, minutes: 30, title: 'Stage 4 Finals Night' });
    ok(finalsOpen.status === 201 && finalsOpen.body.battle.mode === 'finals' && finalsOpen.body.battle.status === 'live', 'admin opens a Finals Night battle');
    plain('Finals open message', finalsOpen.body.message);
    const finalsId = finalsOpen.body.battle.id;
    const finalsSongA = finalsOpen.body.battle.songA.id;
    const finalsSongB = finalsOpen.body.battle.songB.id;
    ok((await call('POST', '/api/admin/finals', fanNew.token, { songAId: rockC.id, songBId: rockD.id })).status === 403, 'non-admin cannot open Finals Night');

    const finalsNonPass = await call('GET', `/api/battles/${finalsId}`, fanNew2.token);
    ok(finalsNonPass.body.battle.requiresFanPass === true && finalsNonPass.body.battle.canVote === false && /Fan Pass/.test(finalsNonPass.body.battle.voteBlockReason || ''), 'non-pass fan cannot vote in Finals Night');
    const finalsNonPassVote = await call('POST', `/api/battles/${finalsId}/vote`, fanNew2.token, { songId: finalsSongA, listenedA: 25, listenedB: 25 });
    ok(finalsNonPassVote.status === 403, 'non-pass Finals Night vote is refused');
    plain('Finals vote block message', finalsNonPassVote.body.error);
    const finalsNonPassPredict = await call('POST', `/api/battles/${finalsId}/predict`, fanNew2.token, { songId: finalsSongA });
    ok(finalsNonPassPredict.status === 403, 'non-pass Finals Night prediction is refused');

    const finalsPass = await call('GET', `/api/battles/${finalsId}`, fanNew.token);
    ok(finalsPass.body.battle.canVote === true && finalsPass.body.battle.labelsRevealed === false, 'Fan Pass holder can vote in Finals Night and labels stay blind');
    const predictOk = await call('POST', `/api/battles/${finalsId}/predict`, fanNew.token, { songId: finalsSongA });
    ok(predictOk.status === 200 && predictOk.body.battle.viewerPrediction?.songId === finalsSongA, 'Fan Pass holder plays the prediction game on Finals Night');
    plain('Prediction message', predictOk.body.message);
    const finalsVote = await call('POST', `/api/battles/${finalsId}/vote`, fanNew.token, { songId: finalsSongA, listenedA: 25, listenedB: 25 });
    ok(finalsVote.status === 201 && finalsVote.body.battle.labelsRevealed === true, 'Fan Pass holder votes in Finals Night and the reveal shows after voting');
    const fpDuringFinals = await call('GET', '/api/fan-pass', fanNew.token);
    const predBattle = fpDuringFinals.body.predictionGame.battles.find((b: any) => b.id === finalsId);
    ok(predBattle && predBattle.viewerPrediction?.songId === finalsSongA, 'prediction panel shows the Fan Pass holder call');
    ok(fpDuringFinals.body.predictionGame.battles.every((b: any) => b.id !== finalsId || b.canPredict === false), 'predictions close after voting');

    const nonPassAfterFinals = await call('GET', '/api/fan-pass', fanNew2.token);
    ok(nonPassAfterFinals.body.finals.some((b: any) => b.id === finalsId && b.requiresFanPass === true), 'Finals Night list shows on the Fan Pass page');

    forceEnd(finalsId);
    const finalsDone = await waitFor(async () => {
      const res = await call('GET', `/api/battles/${finalsId}`, admin.token);
      return res.body?.battle?.status === 'finished' ? res.body.battle : null;
    }, 12000, 'finals finalize');
    ok(finalsDone.winnerSongId === finalsSongA, 'Finals Night reveal declares the winner');
    const fpAfterFinals = await call('GET', '/api/fan-pass', fanNew.token);
    ok(fpAfterFinals.body.predictionGame.total >= 1 && fpAfterFinals.body.predictionGame.correct >= 1 && fpAfterFinals.body.predictionGame.accuracy === 100, 'prediction game credits a correct call after the reveal');
    ok(fpAfterFinals.body.predictionGame.bestEarPoints > 0, 'prediction game updates Best Ear points');
    const fpFinalsFinished = fpAfterFinals.body.finals.find((b: any) => b.id === finalsId);
    ok(fpFinalsFinished && fpFinalsFinished.status === 'finished' && fpFinalsFinished.winnerSongId === finalsSongA, 'Fan Pass finals list shows the finished Finals Night result');

    // ------------------------------------------------------------------
    // Sponsor slots: homepage spotlight, genre night, battle sponsor.
    // ------------------------------------------------------------------
    console.log('\nSponsor slots...');
    const pkgs = await call('GET', '/api/sponsors/packages');
    ok(pkgs.status === 200 && pkgs.body.packages.length === 3, 'three sponsor slot packages are offered');
    const pkgByKey = Object.fromEntries(pkgs.body.packages.map((p: any) => [p.key, p]));
    ok(pkgByKey.homepage.cents === 2999 && pkgByKey.homepage.days === 7, 'homepage spotlight sponsor is $29.99 for 7 days (launch test price)');
    ok(pkgByKey.genre_night.cents === 1999 && pkgByKey.genre_night.days === 7, 'genre night sponsor is $19.99 for 7 days (launch test price)');
    ok(pkgByKey.battle_slot.cents === 999 && pkgByKey.battle_slot.days === 3, 'battle sponsor is $9.99 for 3 days (launch test price)');
    ok((await call('POST', '/api/sponsors/bookings', undefined, { slotType: 'homepage', name: 'Anon' })).status === 401, 'guest cannot book a sponsor slot');

    const sponsorDecline = await call('POST', '/api/sponsors/bookings', maya.token, { slotType: 'homepage', name: 'Decline Sponsor', cardNumber: CARD_DECLINE });
    ok(sponsorDecline.status === 402, 'declined sponsor card is refused');
    plain('Sponsor decline message', sponsorDecline.body.error);
    const moneyQueueSponsorDecline = await call('GET', '/api/admin/money', admin.token);
    ok(moneyQueueSponsorDecline.body.failedPayments.some((p: any) => p.id === sponsorDecline.body.paymentId && p.purpose === 'sponsor_slot'), 'failed sponsor payment lands in the admin money queue');

    const bookHome = await call('POST', '/api/sponsors/bookings', maya.token, {
      slotType: 'homepage',
      name: 'Spotlight Sound',
      tagline: 'Live sessions every Friday',
      logoText: 'SS',
      linkUrl: 'https://example.com/spotlight?x=1',
      ctaLabel: 'Hear more',
      cardNumber: CARD_OK,
    });
    ok(bookHome.status === 201 && bookHome.body.sponsor.status === 'pending', 'homepage spotlight sponsor slot booked and sent for admin approval');
    ok(bookHome.body.payment.amountCents === 2999 && bookHome.body.payment.purpose === 'sponsor_slot' && bookHome.body.payment.status === 'paid', 'sponsor payment is $29.99, purpose sponsor_slot, paid (test)');
    ok(/^SBS-/.test(bookHome.body.receiptCode), 'sponsor booking returns a test receipt code');
    plain('Sponsor booking message', bookHome.body.message);
    const homeSponsorId = bookHome.body.sponsor.id;
    const activeBeforeApprove = await call('GET', '/api/sponsors/active');
    ok(!activeBeforeApprove.body.sponsors.some((s: any) => s.id === homeSponsorId), 'pending sponsor is not shown on stage before admin approval');
    const queueSponsor = await call('GET', '/api/admin/stage4', admin.token);
    ok(queueSponsor.body.sponsors.some((s: any) => s.id === homeSponsorId && s.name === 'Spotlight Sound'), 'sponsor approval appears in the admin Stage 4 queue');
    ok(queueSponsor.body.counts.sponsors === 1, 'admin queue counts one sponsor approval waiting');
    ok((await call('POST', `/api/admin/sponsors/${homeSponsorId}/review`, maya.token, { action: 'approve' })).status === 403, 'non-admin cannot approve a sponsor');
    const approveHome = await call('POST', `/api/admin/sponsors/${homeSponsorId}/review`, admin.token, { action: 'approve' });
    ok(approveHome.status === 200 && approveHome.body.sponsor.status === 'active', 'admin approves the homepage spotlight sponsor');
    plain('Sponsor approval message', approveHome.body.message);
    const homeDays = (new Date(approveHome.body.sponsor.endsAt).getTime() - new Date(approveHome.body.sponsor.startsAt).getTime()) / 86400_000;
    ok(homeDays > 6.9 && homeDays < 7.1, 'approved homepage sponsor runs for 7 days from approval');
    const activeHome = await call('GET', '/api/sponsors/active');
    const homeActive = activeHome.body.homepage.find((s: any) => s.id === homeSponsorId);
    ok(homeActive && homeActive.name === 'Spotlight Sound' && homeActive.logoText === 'SS' && homeActive.tagline === 'Live sessions every Friday', 'approved homepage sponsor shows clean name, logo text, and tagline');
    plain('Sponsor name', homeActive.name);
    plain('Sponsor tagline', homeActive.tagline);
    plain('Sponsor button label', homeActive.ctaLabel);

    for (let i = 0; i < 2; i += 1) {
      const viewRes = await call('POST', `/api/sponsors/${homeSponsorId}/view`, undefined, {});
      ok(viewRes.status === 200 && viewRes.body.ok === true, `sponsor view #${i + 1} is tracked`);
    }
    const clickRes = await hit(`/s/${homeSponsorId}`);
    ok(clickRes.status === 302 && clickRes.location === 'https://example.com/spotlight?x=1', 'sponsor link counts a click then sends the visitor to the sponsor site');
    const homeAnalytics = await call('GET', `/api/sponsors/${homeSponsorId}/analytics`, maya.token);
    ok(homeAnalytics.status === 200, 'sponsor booker can open sponsor analytics');
    ok(homeAnalytics.body.views === 2 && homeAnalytics.body.ctaClicks === 1 && homeAnalytics.body.clicks >= 1, 'sponsor analytics shows views and clicks');
    ok(homeAnalytics.body.clickRatePct === 50, 'sponsor analytics shows click rate (1 click / 2 views = 50%)');
    ok(homeAnalytics.body.revenueCents === 2999, 'sponsor analytics shows sponsor revenue');
    ok(['views', 'votes', 'shares', 'clicks', 'entries', 'revenueCents'].every((k) => k in homeAnalytics.body), 'sponsor analytics has views, votes, shares, clicks, entries, revenue');
    ok((await call('GET', `/api/sponsors/${homeSponsorId}/analytics`, echo.token)).status === 403, 'another user cannot read sponsor analytics');
    const homeMine = await call('GET', '/api/sponsors/mine', maya.token);
    ok(homeMine.body.sponsors.some((s: any) => s.id === homeSponsorId && s.analytics?.views === 2), 'My sponsors shows the booking, status, and analytics');
    const walletAfterSponsor = await call('GET', '/api/wallet', maya.token);
    const sponsorReceipt = walletAfterSponsor.body.payments.find((p: any) => p.purpose === 'sponsor_slot' && p.status === 'paid');
    ok(sponsorReceipt && sponsorReceipt.receiptCode, 'sponsor payment receipt shows in the wallet');

    // Genre night sponsor with logo image upload.
    const badGenre = await call('POST', '/api/sponsors/bookings', felix.token, { slotType: 'genre_night', name: 'Bad Genre', genre: 'Polka', cardNumber: CARD_OK });
    ok(badGenre.status === 400, 'genre night sponsor needs one of the locked genres');
    plain('Bad genre error', badGenre.body.error);
    const genreForm = new FormData();
    genreForm.append('slotType', 'genre_night');
    genreForm.append('name', 'Pop Night Radio');
    genreForm.append('tagline', 'The Pop night sponsor');
    genreForm.append('genre', 'Pop');
    genreForm.append('logoText', 'PNR');
    genreForm.append('ctaLabel', 'Listen live');
    genreForm.append('linkUrl', 'https://example.com/pop-night');
    genreForm.append('cardNumber', CARD_OK);
    genreForm.append('logo', new Blob([PNG_1X1], { type: 'image/png' }), 'pop-night-logo.png');
    genreForm.append('banner', new Blob([PNG_1X1], { type: 'image/png' }), 'pop-night-banner.png');
    const bookGenre = await call('POST', '/api/sponsors/bookings', felix.token, genreForm);
    ok(bookGenre.status === 201 && bookGenre.body.sponsor.status === 'pending' && bookGenre.body.sponsor.genre === 'Pop', 'genre night sponsor slot booked for Pop with a logo image and a banner image');
    ok(bookGenre.body.payment.amountCents === 1999 && /^SBS-/.test(bookGenre.body.receiptCode), 'genre night sponsor pays $19.99 with a test receipt');
    const genreSponsorId = bookGenre.body.sponsor.id;
    ok(bookGenre.body.sponsor.logoUrl && bookGenre.body.sponsor.logoUrl.startsWith('/uploads/covers/'), 'sponsor logo image is stored and linked');
    ok(bookGenre.body.sponsor.bannerUrl && bookGenre.body.sponsor.bannerUrl.startsWith('/uploads/covers/'), 'sponsor banner image is stored and linked');
    ok((await hit(bookGenre.body.sponsor.logoUrl)).status === 200, 'sponsor logo image loads clean');
    ok((await hit(bookGenre.body.sponsor.bannerUrl)).status === 200, 'sponsor banner image loads clean');
    const approveGenre = await call('POST', `/api/admin/sponsors/${genreSponsorId}/review`, admin.token, { action: 'approve' });
    ok(approveGenre.status === 200 && approveGenre.body.sponsor.status === 'active', 'admin approves the genre night sponsor');
    const activeAfterGenre = await call('GET', '/api/sponsors/active');
    const genreActive = activeAfterGenre.body.genreNights.find((s: any) => s.id === genreSponsorId);
    ok(genreActive && genreActive.genre === 'Pop' && genreActive.logoUrl && genreActive.bannerUrl && genreActive.logoText === 'PNR', 'approved genre night sponsor shows for Pop with logo image, banner image, and text');

    // Reject flow.
    const bookReject = await call('POST', '/api/sponsors/bookings', felix.token, { slotType: 'homepage', name: 'Reject Sponsor', logoText: 'RS', cardNumber: CARD_OK });
    ok(bookReject.status === 201 && bookReject.body.sponsor.status === 'pending', 'a second sponsor books and waits for admin');
    const rejectRes = await call('POST', `/api/admin/sponsors/${bookReject.body.sponsor.id}/review`, admin.token, { action: 'reject', note: 'Logo does not match the sponsor name.' });
    ok(rejectRes.status === 200 && rejectRes.body.sponsor.status === 'rejected' && /Logo does not match/.test(rejectRes.body.sponsor.rejectionReason), 'admin rejects a sponsor with a plain note');
    plain('Sponsor rejection note', rejectRes.body.sponsor.rejectionReason);
    const activeAfterReject = await call('GET', '/api/sponsors/active');
    ok(!activeAfterReject.body.sponsors.some((s: any) => s.id === bookReject.body.sponsor.id), 'rejected sponsor never shows on stage');
    ok((await call('POST', `/api/admin/sponsors/${bookReject.body.sponsor.id}/review`, admin.token, { action: 'approve' })).status === 409, 'reviewed sponsor cannot be reviewed again');

    // Battle sponsor on a live battle.
    const liveBattleRow = dbGet<any>("SELECT id FROM battles WHERE status = 'live' AND mode NOT IN ('finals', 'room') AND id != ? ORDER BY id LIMIT 1", normalBattleRow.id);
    ok(liveBattleRow, 'a live battle exists for the battle sponsor');
    const bookBattle = await call('POST', '/api/sponsors/bookings', kairo.token, {
      slotType: 'battle_slot',
      name: 'Battle Boost',
      tagline: 'Energy for every round',
      logoText: 'BB',
      linkUrl: 'https://example.com/boost',
      battleId: liveBattleRow.id,
      cardNumber: CARD_OK,
    });
    ok(bookBattle.status === 201 && bookBattle.body.sponsor.status === 'pending' && bookBattle.body.sponsor.battleId === liveBattleRow.id, 'battle sponsor slot booked for one live battle');
    ok(bookBattle.body.payment.amountCents === 999, 'battle sponsor pays $9.99 in test mode');
    const battleSponsorId = bookBattle.body.sponsor.id;
    const rivalBattleBook = await call('POST', '/api/sponsors/bookings', maya.token, { slotType: 'battle_slot', name: 'Rival', logoText: 'RV', battleId: liveBattleRow.id, cardNumber: CARD_OK });
    ok(rivalBattleBook.status === 409, 'a live battle can have only one sponsor booking at a time');
    const approveBattleSponsor = await call('POST', `/api/admin/sponsors/${battleSponsorId}/review`, admin.token, { action: 'approve' });
    ok(approveBattleSponsor.status === 200 && approveBattleSponsor.body.sponsor.status === 'active', 'admin approves the battle sponsor');
    const activeBattleSponsor = await call('GET', '/api/sponsors/active');
    ok(activeBattleSponsor.body.battleSponsors.some((s: any) => s.id === battleSponsorId && s.battleId === liveBattleRow.id), 'approved battle sponsor is served for its battle');
    ok((await call('POST', '/api/sponsors/not-a-sponsor/view', undefined, {})).status === 404, 'unknown sponsor view is refused');
    ok((await call('POST', `/api/sponsors/${battleSponsorId}/view`, undefined, {})).status === 200, 'battle sponsor view is tracked');
    const battleSponsorClick = await hit(`/s/${battleSponsorId}`);
    ok(battleSponsorClick.status === 302 && battleSponsorClick.location === 'https://example.com/boost', 'battle sponsor link redirects safely');
    const liveBattleDetail = await call('GET', `/api/battles/${liveBattleRow.id}`, fanNew2.token);
    const liveVote = await call('POST', `/api/battles/${liveBattleRow.id}/vote`, fanNew2.token, { songId: liveBattleDetail.body.battle.songA.id, listenedA: 25, listenedB: 25 });
    ok(liveVote.status === 201, 'a free fan votes in the sponsored battle');
    const battleShare = await call('POST', '/api/share-links', undefined, { targetType: 'battle', targetId: liveBattleRow.id, channel: 'x' });
    ok(battleShare.status === 201, 'sponsored battle share link is created');
    ok((await hit(`/r/${battleShare.body.code}`)).status === 302, 'sponsored battle share link counts a click');
    const battleSponsorAnalytics = await call('GET', `/api/sponsors/${battleSponsorId}/analytics`, kairo.token);
    ok(battleSponsorAnalytics.status === 200 && battleSponsorAnalytics.body.votes >= 1 && battleSponsorAnalytics.body.shares >= 1 && battleSponsorAnalytics.body.views === 1, 'battle sponsor analytics shows views, votes, shares, clicks, and entries in the sponsored battle');
    ok(typeof battleSponsorAnalytics.body.entries === 'number' && battleSponsorAnalytics.body.revenueCents === 999, 'battle sponsor analytics shows entries and revenue');

    // Homepage sponsor analytics entries: two creators enter matchmaking in test mode.
    // Their first battle is free, but it still counts as a battle entry.
    const qC = await call('POST', '/api/matchmaking/enter', artistC.token, { songId: rockC.id, mode: 'quick', cardNumber: CARD_OK });
    ok(qC.status === 200 || qC.status === 201, 'creator C enters matchmaking with a free first battle');
    const qD = await call('POST', '/api/matchmaking/enter', artistD.token, { songId: rockD.id, mode: 'quick', cardNumber: CARD_OK });
    ok(qD.status === 200 || qD.status === 201, 'creator D enters matchmaking with a free first battle');
    await waitFor(async () => (dbGet<any>("SELECT COUNT(*) AS c FROM payments WHERE purpose = 'battle_entry' AND status = 'paid'").c >= 2 ? true : null), 8000, 'battle entry payments');
    const homeAnalytics2 = await call('GET', `/api/sponsors/${homeSponsorId}/analytics`, maya.token);
    ok(homeAnalytics2.body.entries >= 2, 'homepage spotlight analytics counts paid battle entries during the sponsorship');
    ok(typeof homeAnalytics2.body.votes === 'number' && typeof homeAnalytics2.body.shares === 'number', 'homepage spotlight analytics shows votes and shares');

    // Genre night analytics: vote + share a Pop battle during the Pop night.
    const popBattleRow = dbGet<any>(
      `SELECT b.id FROM battles b LEFT JOIN songs sa ON sa.id = b.song_a_id LEFT JOIN songs sb ON sb.id = b.song_b_id
       WHERE b.status = 'live' AND b.mode NOT IN ('finals', 'room') AND (b.battle_genre = 'Pop' OR sa.genre = 'Pop' OR sb.genre = 'Pop') ORDER BY b.id LIMIT 1`,
    );
    ok(popBattleRow, 'a live Pop battle exists for genre night sponsor analytics');
    const popDetail = await call('GET', `/api/battles/${popBattleRow.id}`, fanNew2.token);
    const popVote = await call('POST', `/api/battles/${popBattleRow.id}/vote`, fanNew2.token, { songId: popDetail.body.battle.songB.id, listenedA: 25, listenedB: 25 });
    ok(popVote.status === 201, 'free fan votes in the Pop battle during the genre night');
    const popShare = await call('POST', '/api/share-links', undefined, { targetType: 'battle', targetId: popBattleRow.id, channel: 'copy' });
    ok(popShare.status === 201, 'Pop battle share link is created');
    ok((await hit(`/r/${popShare.body.code}`)).status === 302, 'Pop battle share click is counted');
    const genreAnalytics = await call('GET', `/api/sponsors/${genreSponsorId}/analytics`, felix.token);
    ok(genreAnalytics.status === 200 && genreAnalytics.body.views >= 0 && genreAnalytics.body.votes >= 1 && genreAnalytics.body.shares >= 1 && genreAnalytics.body.clicks >= 1, 'genre night sponsor analytics shows votes, shares, and clicks in its scope');
    ok(typeof genreAnalytics.body.entries === 'number' && genreAnalytics.body.revenueCents === 1999, 'genre night sponsor analytics shows entries and revenue');
    ok((await call('GET', `/api/sponsors/${genreSponsorId}/analytics`, admin.token)).status === 200, 'admin can read any sponsor analytics');

    // ------------------------------------------------------------------
    // White-label battle room: booking, approval, entries, night, bracket,
    // voting, reveal, chat, payout record, analytics, receipts.
    // ------------------------------------------------------------------
    console.log('\nWhite-label battle rooms...');
    ok((await call('POST', '/api/rooms', undefined, { name: 'Guest Room', logoText: 'GR', genre: 'Pop' })).status === 401, 'guest cannot book a room');
    ok((await call('POST', '/api/rooms', host.token, { name: 'No Rules Room', logoText: 'NR', cardNumber: CARD_OK })).status === 400, 'room needs a genre rule (same genre or Open Genre on purpose)');
    ok((await call('POST', '/api/rooms', host.token, { name: 'Bad Genre Room', logoText: 'BG', genre: 'Polka', cardNumber: CARD_OK })).status === 400, 'room genre must be a locked genre or Open Genre on purpose');
    ok((await call('POST', '/api/rooms', host.token, { name: 'No Logo Room', genre: 'Pop', cardNumber: CARD_OK })).status === 400, 'room needs a logo image or logo text');
    const roomDecline = await call('POST', '/api/rooms', host.token, { name: 'Decline Room', logoText: 'DR', genre: 'Pop', entryPriceCents: 500, cardNumber: CARD_DECLINE });
    ok(roomDecline.status === 402, 'declined room fee card is refused');
    plain('Room fee decline message', roomDecline.body.error);
    const moneyQueueRoomDecline = await call('GET', '/api/admin/money', admin.token);
    ok(moneyQueueRoomDecline.body.failedPayments.some((p: any) => p.id === roomDecline.body.paymentId && p.purpose === 'room_fee'), 'failed room fee payment lands in the admin money queue');

    const roomForm = new FormData();
    roomForm.append('name', 'Blue Room Fridays');
    roomForm.append('hostName', 'DJ Blue');
    roomForm.append('tagline', 'Live from the Blue Room every Friday');
    roomForm.append('description', 'A Pop night for local creators. Fans join free to chat and vote.');
    roomForm.append('logoText', 'BLUE');
    roomForm.append('accentColor', '#3b82f6');
    roomForm.append('genre', 'Pop');
    roomForm.append('openGenre', 'false');
    roomForm.append('entryPriceCents', '600');
    roomForm.append('cardNumber', CARD_OK);
    roomForm.append('logo', new Blob([PNG_1X1], { type: 'image/png' }), 'blue-room-logo.png');
    const roomBook = await call('POST', '/api/rooms', host.token, roomForm);
    ok(roomBook.status === 201 && roomBook.body.room.status === 'pending', 'white-label room booked and sent for admin approval');
    ok(roomBook.body.payment.amountCents === 999 && roomBook.body.payment.purpose === 'room_fee' && roomBook.body.payment.status === 'paid', 'room fee is $9.99, purpose room_fee, paid (test)');
    ok(/^SBS-/.test(roomBook.body.receiptCode), 'room booking returns a test receipt code');
    plain('Room booking message', roomBook.body.message);
    const room = roomBook.body.room;
    ok(room.slug === 'blue-room-fridays' && room.hostName === 'DJ Blue' && room.genre === 'Pop' && room.openGenre === false && room.entryPriceCents === 600, 'room saves its own name, host name, Pop genre rule, and $6.00 entry price');
    ok(room.logoUrl && (await hit(room.logoUrl)).status === 200, 'room logo image is stored and loads clean');
    ok(/Same genre only: Pop/.test(room.rules), 'room rules state same genre only by default');
    const roomsBeforeApprove = await call('GET', '/api/rooms', host.token);
    ok(!roomsBeforeApprove.body.rooms.some((r: any) => r.id === room.id), 'pending room is not public before admin approval');
    ok(roomsBeforeApprove.body.myRooms.some((r: any) => r.id === room.id && r.status === 'pending'), 'host sees the pending room in My rooms');
    ok((await call('GET', `/api/rooms/${room.slug}`, fanNew2.token)).status === 404, 'public cannot open a pending room');
    const queueRoom = await call('GET', '/api/admin/stage4', admin.token);
    ok(queueRoom.body.rooms.some((r: any) => r.id === room.id && r.name === 'Blue Room Fridays'), 'room approval appears in the admin Stage 4 queue');
    ok(queueRoom.body.counts.rooms === 1, 'admin queue counts one room approval waiting');
    ok((await call('POST', `/api/admin/rooms/${room.id}/review`, host.token, { action: 'approve' })).status === 403, 'non-admin cannot approve a room');
    const approveRoom = await call('POST', `/api/admin/rooms/${room.id}/review`, admin.token, { action: 'approve' });
    ok(approveRoom.status === 200 && approveRoom.body.room.status === 'active', 'admin approves the white-label room');
    plain('Room approval message', approveRoom.body.message);
    const roomDays = (new Date(approveRoom.body.room.expiresAt).getTime() - Date.now()) / 86400_000;
    ok(roomDays > 29.9 && roomDays < 30.1, 'approved room runs for 30 days');
    const roomsPublic = await call('GET', '/api/rooms', fanNew.token);
    ok(roomsPublic.body.rooms.some((r: any) => r.id === room.id && r.name === 'Blue Room Fridays'), 'approved room shows in the open rooms list');

    const roomView1 = await call('POST', `/api/rooms/${room.slug}/view`, undefined, {});
    const roomView2 = await call('POST', `/api/rooms/${room.slug}/view`, undefined, {});
    ok(roomView1.status === 200 && roomView2.status === 200, 'room views are tracked');

    // Genre rule on entry: wrong genre rejected.
    const mismatch = await call('POST', `/api/rooms/${room.slug}/entries`, artistA.token, { songId: rockA.id, cardNumber: CARD_OK });
    ok(mismatch.status === 422 && /Pop only/.test(mismatch.body.error), 'same-genre room rejects a Rock song by default');
    plain('Room genre mismatch message', mismatch.body.error);
    const fanEntry = await call('POST', `/api/rooms/${room.slug}/entries`, fanNew.token, { songId: popA.id, cardNumber: CARD_OK });
    ok(fanEntry.status === 403, 'a fan account cannot enter a room battle with a song (fans watch, vote, chat free)');

    const entryA = await call('POST', `/api/rooms/${room.slug}/entries`, artistA.token, { songId: popA.id, cardNumber: CARD_OK });
    ok(entryA.status === 201 && entryA.body.waitingEntries.length === 1, 'creator A enters the Pop room with a Pop song');
    ok(entryA.body.payment.amountCents === 600 && entryA.body.payment.processorFeeCents === 47 && entryA.body.payment.purpose === 'room_entry' && entryA.body.payment.status === 'paid', 'room entry payment is $6.00 with a $0.47 card fee, purpose room_entry, paid (test)');
    ok(/^SBS-/.test(entryA.body.receiptCode), 'room entry returns a test receipt code');
    plain('Room entry message', entryA.body.message);
    const dupEntry = await call('POST', `/api/rooms/${room.slug}/entries`, artistA.token, { songId: popA.id, cardNumber: CARD_OK });
    ok(dupEntry.status === 409, 'the same song cannot enter the room twice');
    const entryB = await call('POST', `/api/rooms/${room.slug}/entries`, artistB.token, { songId: popB.id, cardNumber: CARD_OK });
    ok(entryB.status === 201 && entryB.body.waitingEntries.length === 2, 'creator B enters the Pop room, now 2 waiting entries');
    const artistAWallet = await call('GET', '/api/wallet', artistA.token);
    const entryReceipt = artistAWallet.body.payments.find((p: any) => p.purpose === 'room_entry');
    ok(entryReceipt && entryReceipt.status === 'paid' && entryReceipt.receiptCode, 'room entry receipt shows in creator wallet');
    const hostWalletBefore = await call('GET', '/api/wallet', host.token);
    const hostFeeReceipt = hostWalletBefore.body.payments.find((p: any) => p.purpose === 'room_fee');
    ok(hostFeeReceipt && hostFeeReceipt.status === 'paid' && hostFeeReceipt.receiptCode, 'room fee receipt shows in host wallet');
    const hostBalanceBefore = hostWalletBefore.body.balanceCents;

    ok((await call('POST', `/api/rooms/${room.slug}/start`, artistA.token, {})).status === 403, 'only the room host or an admin can start the night');
    ok((await call('POST', `/api/rooms/${room.slug}/start`, host.token, {})).status === 200, 'host starts the room night');
    const afterStart = await call('GET', `/api/rooms/${room.slug}`, host.token);
    ok(afterStart.body.currentNight && afterStart.body.currentNight.status === 'live', 'room night is live');
    ok(afterStart.body.currentNight.entriesCount === 2 && afterStart.body.currentNight.matches.length === 1, 'night pairs 2 entries into 1 round-1 battle');
    const nightId = afterStart.body.currentNight.id;
    const match1 = afterStart.body.currentNight.matches[0];
    ok(match1.battleId && match1.status === 'live', 'room battle is created automatically and linked to the match');
    const roomBattleId = match1.battleId;
    ok((await call('POST', `/api/rooms/${room.slug}/start`, host.token, {})).status === 409, 'a second night cannot start while the night is live');

    const roomBattleDetail = await call('GET', `/api/battles/${roomBattleId}`, fanNew.token);
    ok(roomBattleDetail.body.battle.mode === 'room' && roomBattleDetail.body.battle.room?.id === room.id, 'room battle carries the room branding link');
    ok(roomBattleDetail.body.battle.labelsRevealed === false, 'room battle keeps the blind vote until a fan votes');
    const rbSongA = roomBattleDetail.body.battle.songA.id;
    const rbSongB = roomBattleDetail.body.battle.songB.id;
    const roomVoteA = await call('POST', `/api/battles/${roomBattleId}/vote`, fanNew.token, { songId: rbSongA, listenedA: 25, listenedB: 25 });
    ok(roomVoteA.status === 201 && roomVoteA.body.battle.labelsRevealed === true, 'free fan votes in the room battle after listening and the reveal shows');
    const roomVoteB = await call('POST', `/api/battles/${roomBattleId}/vote`, fanNew2.token, { songId: rbSongA, listenedA: 25, listenedB: 25 });
    ok(roomVoteB.status === 201, 'second free fan votes in the room battle');
    const roomPredict = await call('POST', `/api/battles/${roomBattleId}/predict`, fanNew2.token, { songId: rbSongB });
    ok(roomPredict.status === 200 || roomPredict.status === 409, 'prediction game follows normal battle rules in the room (closed after vote or accepted before vote)');
    const roomChat = await call('POST', `/api/chat/room/${room.id}/messages`, fanNew2.token, { body: 'Blue Room night rocks!' });
    ok(roomChat.status === 201 && roomChat.body.message.user?.hasFanPass === false, 'free fan joins room chat without Fan Pass');
    const roomChatRead = await call('GET', `/api/chat/room/${room.id}/messages`, undefined);
    ok(roomChatRead.status === 200 && roomChatRead.body.messages.some((m: any) => m.id === roomChat.body.message.id), 'room chat history is readable on the room page');

    const roomShare = await call('POST', '/api/share-links', undefined, { targetType: 'room', targetId: room.id, channel: 'x' });
    ok(roomShare.status === 201 && /\/rooms\/blue-room-fridays/.test(roomShare.body.path), 'share link works for a white-label room');
    ok((await hit(`/r/${roomShare.body.code}`)).status === 302, 'room share click is counted');
    const roomBattleShare = await call('POST', '/api/share-links', undefined, { targetType: 'battle', targetId: roomBattleId, channel: 'copy' });
    ok(roomBattleShare.status === 201, 'share link works for a room battle');
    ok((await hit(`/r/${roomBattleShare.body.code}`)).status === 302, 'room battle share click is counted');

    forceEnd(roomBattleId);
    const nightDone = await waitFor(async () => {
      const res = await call('GET', `/api/rooms/${room.slug}`, host.token);
      return res.body?.nights?.[0]?.status === 'finished' ? res.body : null;
    }, 15000, 'room night finished with champion and payout');
    const finishedNight = nightDone.nights[0];
    ok(finishedNight.id === nightId && finishedNight.champion?.id === rbSongA, 'room night finishes automatically and records the champion');
    ok(finishedNight.grossCents === 1200, 'night gross equals the two $6.00 entry fees');
    ok(nightDone.payouts.length === 1 && nightDone.payouts[0].amountCents === 1106 && nightDone.payouts[0].status === 'recorded' && /^ROOM-/.test(nightDone.payouts[0].reference), 'host earnings record is written automatically: $12.00 entries minus $0.94 card fees = $11.06');
    const hostWalletAfter = await call('GET', '/api/wallet', host.token);
    ok(hostWalletAfter.body.balanceCents === hostBalanceBefore + 1106, 'host wallet receives $11.06 after card fees in test mode');
    ok(hostWalletAfter.body.ledger.some((l: any) => l.kind === 'room_payout' && l.amountCents === 1106), 'host ledger shows the room host earnings');
    ok(hostWalletAfter.body.payouts.some((p: any) => p.amountCents === 1106 && p.status === 'recorded' && p.method === 'host_payout_test'), 'host earnings record shows in wallet payouts as recorded, not paid');
    const adminMoneyAfterNight = await call('GET', '/api/admin/money', admin.token);
    ok(adminMoneyAfterNight.body.history.payouts.some((p: any) => p.amountCents === 1106 && p.method === 'host_payout_test' && p.status === 'recorded'), 'host earnings record is listed for admin review in payout history');
    const champNotif = await call('GET', '/api/notifications', artistA.token);
    const notifListA = champNotif.body.notifications || champNotif.body.items || [];
    ok(notifListA.some((n: any) => n.kind === 'room_champion') || dbAll<any>("SELECT user_id FROM notifications WHERE kind = 'room_champion'").length >= 1, 'room champion creator gets a notification');

    const roomAnalytics = await call('GET', `/api/rooms/${room.slug}/analytics`, host.token);
    ok(roomAnalytics.status === 200, 'host opens room analytics');
    ok(roomAnalytics.body.views === 2, 'room analytics shows tracked views');
    ok(roomAnalytics.body.votes === 2, 'room analytics shows votes in room battles');
    ok(roomAnalytics.body.shares === 2 && roomAnalytics.body.clicks === 2, 'room analytics shows room and battle shares and clicks');
    ok(roomAnalytics.body.entries === 2, 'room analytics shows entries');
    ok(roomAnalytics.body.revenueCents === 2199 && roomAnalytics.body.roomFeeCents === 999 && roomAnalytics.body.entryGrossCents === 1200, 'room analytics revenue = $9.99 room fee + $12.00 entries');
    ok(roomAnalytics.body.hostPayoutCents === 1106, 'room analytics shows host earnings records total after card fees');
    ok((await call('GET', `/api/rooms/${room.slug}/analytics`, echo.token)).status === 403, 'another user cannot read room analytics');
    ok((await call('GET', `/api/rooms/${room.slug}/analytics`, admin.token)).status === 200, 'admin can read room analytics');
    const analyticsInDetail = await call('GET', `/api/rooms/${room.slug}`, host.token);
    ok(analyticsInDetail.body.room.analytics?.views === 2 && analyticsInDetail.body.room.analytics?.revenueCents === 2199, 'room page detail includes analytics for host and admin');
    const publicRoomDetail = await call('GET', `/api/rooms/${room.slug}`, fanNew.token);
    ok(publicRoomDetail.body.room.analytics === undefined && publicRoomDetail.body.payouts.length === 0, 'room analytics and payout records stay hidden from the public');
    ok(publicRoomDetail.body.battles.some((b: any) => b.id === roomBattleId && b.status === 'finished'), 'finished room battle is listed on the room page');

    // Second room: rejection flow + Open Genre by choice.
    const roomRejectBook = await call('POST', '/api/rooms', artistB.token, { name: 'Reject Room', logoText: 'RR', genre: 'Pop', openGenre: 'true', entryPriceCents: 0, cardNumber: CARD_OK });
    ok(roomRejectBook.status === 201 && roomRejectBook.body.room.openGenre === true && roomRejectBook.body.room.genre === null, 'Open Genre room is allowed only when chosen on purpose');
    ok(/Open Genre night, chosen by the host/.test(roomRejectBook.body.room.rules), 'Open Genre room states the host choice');
    const rejectRoom = await call('POST', `/api/admin/rooms/${roomRejectBook.body.room.id}/review`, admin.token, { action: 'reject', note: 'Room name is too close to another room.' });
    ok(rejectRoom.status === 200 && rejectRoom.body.room.status === 'rejected', 'admin rejects a room with a note');
    plain('Room rejection note', rejectRoom.body.room.rejectionReason);
    const rejectedPublic = await call('GET', `/api/rooms/${rejectRoom.body.room.slug}`, fanNew.token);
    ok(rejectedPublic.status === 404, 'rejected room is not public');
    const rejectedOwnerView = await call('GET', `/api/rooms/${rejectRoom.body.room.slug}`, artistB.token);
    ok(rejectedOwnerView.status === 200 && rejectedOwnerView.body.room.status === 'rejected', 'owner can still see the rejected room and note');
    ok((await call('POST', `/api/admin/rooms/${room.id}/review`, admin.token, { action: 'reject' })).status === 409, 'reviewed room cannot be reviewed again');

    // ------------------------------------------------------------------
    // Admin queue: payout dispute, copyright, flagged chat.
    // ------------------------------------------------------------------
    console.log('\nAdmin Stage 4 queue...');
    const countsBefore = (await call('GET', '/api/admin/stage4', admin.token)).body.counts;
    ok(countsBefore.sponsors === 0 && countsBefore.rooms === 0, 'all sponsor and room approvals are cleared after review');

    const payoutReq = await call('POST', '/api/wallet/payouts', host.token, { amountCents: 1000, method: 'bank_test', destination: 'Test bank •••• 4242' });
    ok(payoutReq.status === 201 && payoutReq.body.payout.status === 'requested', 'host requests a $10.00 payout of room earnings in test mode');
    const payoutId = payoutReq.body.payout.id;
    const dispute = await call('POST', `/api/wallet/payouts/${payoutId}/dispute`, host.token, { reason: 'The test payout did not arrive.' });
    ok(dispute.status === 200 && dispute.body.payout.status === 'disputed', 'host opens a payout dispute');
    const queueWithDispute = await call('GET', '/api/admin/stage4', admin.token);
    ok(queueWithDispute.body.counts.payoutDisputes >= 1, 'payout dispute count shows in the Stage 4 admin queue');
    const moneyWithDispute = await call('GET', '/api/admin/money', admin.token);
    ok(moneyWithDispute.body.payouts.some((p: any) => p.id === payoutId && p.status === 'disputed'), 'payout dispute is listed in the admin money queue');
    const resolveDispute = await call('POST', `/api/admin/money/payouts/${payoutId}/resolve`, admin.token, { action: 'cancel', note: 'Returned after dispute review.' });
    ok(resolveDispute.status === 200 && resolveDispute.body.payout.status === 'cancelled', 'admin resolves the payout dispute');
    const queueAfterDispute = await call('GET', '/api/admin/stage4', admin.token);
    ok(queueAfterDispute.body.counts.payoutDisputes === queueWithDispute.body.counts.payoutDisputes - 1, 'payout dispute count drops after admin review');

    const copyrightReport = await call('POST', '/api/reports', fanNew.token, { targetType: 'copyright', targetId: popA.id, reason: 'Copyright claim', details: 'Rights holder claims this melody matches an old demo.' });
    ok(copyrightReport.status === 201, 'copyright claim is filed');
    const flaggedChatReport = await call('POST', '/api/reports', fanNew2.token, { targetType: 'message', targetId: loungeMsgId, reason: 'Flagged chat', details: 'Please review this Fan Lounge message.' });
    ok(flaggedChatReport.status === 201, 'flagged chat report is filed');
    const queueReports = await call('GET', '/api/admin/stage4', admin.token);
    ok(queueReports.body.counts.copyright === countsBefore.copyright + 1, 'copyright claim count shows in the Stage 4 admin queue');
    ok(queueReports.body.counts.flaggedChat === countsBefore.flaggedChat + 1, 'flagged chat count shows in the Stage 4 admin queue');
    const humanQueue = await call('GET', '/api/admin/queue?status=open', admin.token);
    ok(humanQueue.body.reports.some((r: any) => r.id === copyrightReport.body.report.id && r.targetType === 'copyright'), 'copyright claim is in the human review queue');
    ok(humanQueue.body.reports.some((r: any) => r.id === flaggedChatReport.body.report.id && r.targetType === 'message'), 'flagged chat report is in the human review queue');

    // ------------------------------------------------------------------
    // Locked rules and test-mode checks.
    // ------------------------------------------------------------------
    console.log('\nLocked rules and test mode...');
    ok((await call('GET', '/api/rooms', undefined)).status === 200, 'guests can browse rooms');
    ok((await call('GET', '/api/chat/room/999999/messages', fanNew.token)).status === 404, 'closed or unknown room chat is refused');
    const priceList = await call('GET', '/api/pricing');
    ok(priceList.body.battleEntryCents === 500 && priceList.body.creatorProCents === 999 && priceList.body.artistStoreCents === 499, 'locked prices stay $5 battle entry, $9.99 Creator Pro, $4.99 Artist Store');
    ok(priceList.body.freeBattles === 1 && priceList.body.roomFeeCents === 999 && priceList.body.roomFeeDays === 30, 'pricing shows 1 free first battle and a $9.99 / 30-day battle room fee');
    const storePayments = dbAll<any>("SELECT * FROM payments WHERE purpose = 'room_entry' AND status = 'paid'");
    ok(storePayments.every((p: any) => p.platform_fee_cents === 0 && p.processor_fee_cents === 47), 'platform takes no cut of room entry fees; each $6.00 entry stores the $0.47 card fee');
    const feeRows = dbAll<any>("SELECT * FROM payments WHERE purpose = 'room_fee' AND status = 'paid'");
    ok(feeRows.length >= 2 && feeRows.every((p: any) => p.amount_cents === 999 && p.processor_fee_cents === 59 && p.platform_fee_cents === 940), 'each $9.99 room fee stores the $0.59 card fee and $9.40 platform revenue');
    const providers = dbAll<{ p: string }>('SELECT DISTINCT provider AS p FROM payments');
    ok(providers.length === 1 && providers[0].p === 'test', 'every Stage 4 payment stayed in test mode (provider = test)');
    const liveProviders = dbGet<{ c: number }>("SELECT COUNT(*) AS c FROM payments WHERE provider != 'test'").c;
    ok(liveProviders === 0, 'no real payment provider was used');
    const htmlSponsors = dbAll<any>("SELECT name, tagline, logo_text, cta_label FROM sponsors WHERE slot_type IN ('homepage','genre_night','battle_slot')");
    ok(htmlSponsors.every((s: any) => ![s.name, s.tagline, s.logo_text, s.cta_label].some((v) => /[<>]/.test(String(v || '')))), 'sponsor fields are stored as plain text, never HTML');
    ok((await call('GET', '/api/health')).body.paymentMode === 'test', 'health check confirms payment mode is test');

    console.log(`\nStage 4 API checks passed: ${passed}`);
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
  console.error('\nStage 4 test failed:', err?.message || err);
  process.exit(1);
});
