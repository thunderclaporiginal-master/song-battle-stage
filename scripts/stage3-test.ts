/**
 * Stage 3 end-to-end test (test mode money).
 * Runs against an isolated test database and upload folder, then removes them.
 * Covers: test-mode payments, Creator Pro signup + analytics + upload limit + custom profile,
 * early tournament access, weekend tournament entry fee + automatic bracket advance +
 * prize payout records, featured/prime time slot booking + homepage feature, tips during
 * battle with platform cut, wallet balance + receipts + payout requests/disputes + refunds,
 * and the admin money queue (payout disputes, refunds, failed payments).
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const PORT = 3197;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.resolve('data-stage3-test');
const DB_PATH = path.join(DATA_DIR, 'test.db');
const UPLOAD_DIR = path.resolve('uploads-stage3-test');
const ENV = {
  ...process.env,
  PORT: String(PORT),
  SBS_DATA_DIR: DATA_DIR,
  SBS_DB_PATH: DB_PATH,
  SBS_UPLOAD_DIR: UPLOAD_DIR,
  JWT_SECRET: 'stage3-test-secret',
  APP_URL: BASE,
  SBS_DISABLE_DAILY: '1',
  SBS_PAYOUT_HOLD_DAYS: '0',
};

const CARD_OK = '4242 4242 4242 4242';
const CARD_DECLINE = '4000 0000 0000 0002';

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
async function uploadSong(token: string, title: string, genre: string, category: 'AI' | 'Hybrid' | 'AI-Assisted' | 'Organic'): Promise<Reply> {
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
  return call('POST', '/api/songs', token, fd);
}

async function login(email: string, password: string): Promise<any> {
  const res = await call('POST', '/api/auth/login', undefined, { email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.raw}`);
  return res.body;
}

async function register(email: string, name: string, role: 'creator' | 'fan', password = 'StageThree123!'): Promise<any> {
  const res = await call('POST', '/api/auth/register', undefined, { email, password, name, role });
  if (res.status !== 201) throw new Error(`Register failed for ${email}: ${res.raw}`);
  return res.body;
}

const CREATOR_PW = 'Creator123!';
const FAN_PW = 'Fan12345!';

async function main(): Promise<void> {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  console.log('Seeding isolated Stage 3 test database...');
  execFileSync('npx', ['tsx', 'server/seed.ts', '--reset'], { env: ENV, stdio: 'ignore' });

  try {
    const stale = await fetch(`${BASE}/api/health`).catch(() => null);
    if (stale?.ok) throw new Error(`Port ${PORT} is already serving another test server. Free the port and retry.`);
  } catch (err: any) {
    if (String(err?.message || '').includes('already serving')) throw err;
  }

  console.log('Starting Stage 3 test server...');
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout?.on('data', (d) => { serverLog += String(d); });
  server.stderr?.on('data', (d) => { serverLog += String(d); });

  try {
    await waitForHealth();

    const admin = await login('admin@stage.test', 'Admin123!');
    const nova = await login('nova@stage.test', CREATOR_PW);
    const maya = await login('maya@stage.test', CREATOR_PW);
    const echo = await login('echo@stage.test', CREATOR_PW);
    const kairo = await login('kairo@stage.test', CREATOR_PW);
    const luna = await login('luna@stage.test', CREATOR_PW);
    const otis = await login('otis@stage.test', CREATOR_PW);
    const jax = await login('jax@stage.test', CREATOR_PW);
    const priya = await login('priya@stage.test', CREATOR_PW);
    const fan = await login('fan5@stage.test', FAN_PW);
    const fan2 = await login('fan6@stage.test', FAN_PW);
    const blindFan = await register('blindfan@stage.test', 'Blind Fan', 'fan');

    // ---------------------------------------------------------------- A. Test mode + seed
    console.log('\n== Test mode and seed ==');
    const health = await call('GET', '/api/health');
    ok(health.status === 200 && health.body.ok === true, 'health check works');
    ok(health.body.paymentMode === 'test', 'payments are in test mode only', health.body);

    const tourList = await call('GET', '/api/tournaments', nova.token);
    ok(tourList.status === 200 && tourList.body.paymentMode === 'test', 'tournament list reports test payment mode');
    const upcoming = tourList.body.tournaments.find((t: any) => t.name === 'Weekend Knockout · Pop');
    ok(!!upcoming && upcoming.status === 'upcoming', 'seed has an upcoming weekend tournament');
    ok(upcoming.entryFeeCents === 500 && upcoming.maxEntries === 8, 'weekend tournament has a $5.00 entry fee and 8 slots');
    ok(upcoming.earlyAccessActive === true && !!upcoming.earlyAccessUntil, 'upcoming tournament has Creator Pro early access open');
    ok(/8 songs/.test(upcoming.description) || upcoming.genreRule.length > 0, 'tournament describes the bracket and genre rule');
    ok(upcoming.genre === 'Pop' && upcoming.isOpenGenre === false, 'seed weekend tournament is same-genre by default, not Open Genre');
    ok(/is Pop\./.test(upcoming.genreRule) && /Same genre is the default/.test(upcoming.genreRule), 'same-genre tournament keeps same genre as the default');
    const finishedSeed = tourList.body.tournaments.find((t: any) => t.name === 'Last Weekend · Open Genre Cup');
    ok(!!finishedSeed && finishedSeed.status === 'finished', 'seed has a finished weekend tournament');
    ok(finishedSeed.winner?.title === 'Cosmic Accordion' && finishedSeed.runnerUp?.title === 'Gold on the Wire', 'finished tournament records champion and runner-up songs');
    ok(finishedSeed.prizePoolCents === 4000 && finishedSeed.platformFeeCents === 600 && finishedSeed.platformFeePct === 15, 'finished tournament records pool $40, platform cut $6 (15%)');
    ok(finishedSeed.awards.length === 2 && finishedSeed.awards[0].amountCents === 2380 && finishedSeed.awards[1].amountCents === 1020, 'prize payout records: champion $23.80, runner-up $10.20');
    ok(finishedSeed.entriesCount === 8 && finishedSeed.rounds.length === 3, 'finished tournament has 8 songs and a 3-round bracket');
    ok(finishedSeed.rounds[0].matches.length === 4 && finishedSeed.rounds[1].matches.length === 2 && finishedSeed.rounds[2].matches.length === 1, 'bracket shape is 4 quarterfinals, 2 semifinals, 1 final');

    const echoWallet0 = await call('GET', '/api/wallet', echo.token);
    ok(echoWallet0.status === 200 && echoWallet0.body.balanceCents === 1380, 'seed wallet balance is correct for Echo ($23.80 prize minus $10.00 payout request)', echoWallet0.body.balanceCents);
    ok(echoWallet0.body.prizes.some((p: any) => p.amountCents === 2380 && p.label === 'Champion'), 'wallet lists the prize payout record');
    const kairoWallet0 = await call('GET', '/api/wallet', kairo.token);
    ok(kairoWallet0.body.balanceCents === 20 && kairoWallet0.body.payouts[0].status === 'disputed', 'seed has a disputed payout for Kairo with the right wallet balance');

    const queue0 = await call('GET', '/api/admin/money', admin.token);
    ok(queue0.status === 200 && queue0.body.platform.mode === 'test', 'admin money queue opens in test mode');
    ok(queue0.body.counts.disputes === 1 && queue0.body.counts.payouts === 2 && queue0.body.counts.refunds === 1 && queue0.body.counts.failed === 1, 'seed admin money queue has 2 payouts (1 dispute), 1 refund, 1 failed payment', queue0.body.counts);
    ok(queue0.body.payouts.some((p: any) => p.status === 'disputed' && /did not get the test payout/.test(p.disputeReason)), 'payout dispute shows the creator reason');
    ok(queue0.body.platform.tipsPlatformCutCents === 30, 'seed platform cut on tips is recorded ($0.30 on a $3.00 tip)');
    const fanQueue = await call('GET', '/api/admin/money', fan.token);
    ok(fanQueue.status === 403, 'non-admin cannot open the admin money queue');

    // ---------------------------------------------------------------- B. Creator Pro
    console.log('\n== Creator Pro monthly plan ==');
    const analyticsFree = await call('GET', '/api/creator/analytics', echo.token);
    ok(analyticsFree.status === 403, 'free creator cannot open analytics');
    plain('analytics upsell error', analyticsFree.body.error);
    ok(/Creator Pro/.test(analyticsFree.body.error), 'analytics error names Creator Pro');

    const accentFree = await call('PATCH', '/api/me', echo.token, { accentColor: '#12ab34' });
    ok(accentFree.status === 403 && /Creator Pro/.test(accentFree.body.error), 'free creator cannot change profile color');
    const tagFree = await call('PATCH', '/api/me', echo.token, { tagline: 'Porchlight and pedals.' });
    ok(tagFree.status === 403 && /Creator Pro/.test(tagFree.body.error), 'free creator cannot add a custom tagline');

    // Early tournament access for Pro only.
    const echoEarly = await call('POST', `/api/tournaments/${upcoming.id}/enter`, echo.token, { songId: finishedSeed.entries.find((e: any) => e.userName === 'Echo Bloom').songId, openGenre: true, cardNumber: CARD_OK });
    ok(echoEarly.status === 403, 'free creator is blocked during Creator Pro early access');
    plain('early access error', echoEarly.body.error);
    ok(/Early access/.test(echoEarly.body.error), 'early access error explains Creator Pro early access');
    const earlyAfter = await call('GET', `/api/tournaments/${upcoming.id}`, echo.token);
    ok(earlyAfter.body.tournament.entriesCount === 0 && earlyAfter.body.tournament.canEnter === false, 'blocked entry did not add a tournament slot');

    // Declined card in test mode.
    const proDecline = await call('POST', '/api/pro/checkout', echo.token, { cardNumber: CARD_DECLINE });
    ok(proDecline.status === 402 && proDecline.body.paymentStatus === 'failed' && typeof proDecline.body.paymentId === 'number', 'declined test card fails Creator Pro signup in test mode');
    plain('declined pro payment error', proDecline.body.error);
    ok(/declined/.test(proDecline.body.error), 'declined card shows a clean test-mode message');
    const echoAfterDecline = await call('GET', '/api/auth/me', echo.token);
    ok(echoAfterDecline.body.user.plan === 'free' && echoAfterDecline.body.user.isPro === false, 'declined payment leaves the plan free');
    const queueFail1 = await call('GET', '/api/admin/money', admin.token);
    ok(queueFail1.body.failedPayments.some((p: any) => p.id === proDecline.body.paymentId && p.purpose === 'creator_pro'), 'failed Creator Pro payment lands in the admin money queue');

    // Successful signup.
    const proOk = await call('POST', '/api/pro/checkout', echo.token, { cardNumber: CARD_OK });
    ok(proOk.status === 201 && /Creator Pro is active/.test(proOk.body.message), 'Creator Pro signup succeeds with the test card');
    ok(proOk.body.payment.provider === 'test' && proOk.body.payment.status === 'paid' && proOk.body.payment.amountCents === 999 && proOk.body.payment.processorFeeCents === 59 && proOk.body.payment.platformFeeCents === 940, 'Creator Pro payment is a paid $9.99 test payment: $0.59 card fee and $9.40 platform revenue');
    ok(/^SBS-T/.test(proOk.body.receiptCode), 'Creator Pro signup returns a test receipt code');
    const echoAfterPro = await call('GET', '/api/auth/me', echo.token);
    ok(echoAfterPro.body.user.plan === 'pro' && echoAfterPro.body.user.isPro === true && echoAfterPro.body.user.verified === true, 'Creator Pro activates the plan, verified badge, and analytics access');
    const renewMs = new Date(echoAfterPro.body.user.planRenewsAt).getTime() - Date.now();
    ok(renewMs > 29 * 86400_000 && renewMs < 31 * 86400_000, 'Creator Pro renewal date is one month out');

    const analyticsPro = await call('GET', '/api/creator/analytics', echo.token);
    ok(analyticsPro.status === 200 && analyticsPro.body.totals.songs === 4, 'Creator Pro opens analytics for all active songs');
    ok(analyticsPro.body.totals.earningsCents === 2380 && analyticsPro.body.totals.prizesCents === 2380, 'analytics counts prize earnings');
    ok(analyticsPro.body.songs.length === 4 && analyticsPro.body.songs.every((s: any) => typeof s.plays === 'number' && typeof s.wins === 'number'), 'analytics lists per-song plays and wins');

    const customProfile = await call('PATCH', '/api/me', echo.token, { accentColor: '#12ab34', tagline: 'Porchlight and pedals.' });
    ok(customProfile.status === 200 && customProfile.body.user.accentColor === '#12ab34' && customProfile.body.user.tagline === 'Porchlight and pedals.', 'Creator Pro unlocks custom profile color and tagline');
    const echoProfile = await call('GET', `/api/users/${echo.user.id}`, nova.token);
    ok(echoProfile.body.profile.tagline === 'Porchlight and pedals.' && echoProfile.body.profile.accentColor === '#12ab34', 'custom profile shows on the public creator page');

    // Upload limit: free 5, Pro 50.
    const limiter = await register('limit@stage.test', 'Limit Tester', 'creator');
    for (let i = 1; i <= 5; i += 1) {
      const up = await uploadSong(limiter.token, `Limit Song ${i}`, 'Pop', 'AI');
      ok(up.status === 201, `free creator upload ${i}/5 works`);
    }
    const sixthFree = await uploadSong(limiter.token, 'Limit Song 6', 'Pop', 'AI');
    ok(sixthFree.status === 403 && /Creator Pro/.test(sixthFree.body.error), 'free plan blocks the 6th active upload');
    plain('upload limit error', sixthFree.body.error);
    const limiterFail = await call('POST', '/api/pro/checkout', limiter.token, { cardNumber: CARD_DECLINE });
    ok(limiterFail.status === 402, 'limit tester decline is recorded as a failed payment');
    const limiterRetry = await call('POST', `/api/admin/money/payments/${limiterFail.body.paymentId}/resolve`, admin.token, { action: 'retry' });
    ok(limiterRetry.status === 200 && limiterRetry.body.payment.status === 'paid' && /retried and paid/.test(limiterRetry.body.message), 'admin retry pays a failed Creator Pro payment in test mode');
    ok(/^SBS-T/.test(limiterRetry.body.receiptCode), 'retried payment gets a receipt code');
    const limiterMe = await call('GET', '/api/auth/me', limiter.token);
    ok(limiterMe.body.user.isPro === true, 'retried Creator Pro payment activates the plan');
    const sixthPro = await uploadSong(limiter.token, 'Limit Song 6', 'Pop', 'AI');
    ok(sixthPro.status === 201, 'Creator Pro raises the upload limit so the 6th active upload works');

    // ---------------------------------------------------------------- C. Tournament entry in test mode
    console.log('\n== Tournament entry in test mode ==');
    const earlyTour = await call('GET', `/api/tournaments/${upcoming.id}`, nova.token);
    ok(earlyTour.body.tournament.canEnter === true && earlyTour.body.tournament.viewerIsPro === true, 'Creator Pro member can enter during early access');

    const wrongGenreSong = dbGet("SELECT id FROM songs WHERE title = 'Hallelujah Highway' AND creator_id = (SELECT id FROM users WHERE handle = 'mayastone')").id;
    const wrongGenre = await call('POST', `/api/tournaments/${upcoming.id}/enter`, maya.token, { songId: wrongGenreSong, cardNumber: CARD_OK });
    ok(wrongGenre.status === 422, 'same-genre tournament rejects a song from another genre');
    plain('same genre requirement error', wrongGenre.body.error);
    ok(/Pop only/.test(wrongGenre.body.error) && /Same genre is the default/.test(wrongGenre.body.error), 'error explains the same-genre default without forcing Open Genre');
    ok(!/Turn on Open Genre/i.test(wrongGenre.body.error), 'same-genre tournament never asks the creator to turn on Open Genre');

    const limiterSongId = dbGet("SELECT id FROM songs WHERE title = 'Limit Song 1' AND creator_id = (SELECT id FROM users WHERE email = 'limit@stage.test')").id;
    const entryDecline = await call('POST', `/api/tournaments/${upcoming.id}/enter`, limiter.token, { songId: limiterSongId, cardNumber: CARD_DECLINE });
    ok(entryDecline.status === 402 && entryDecline.body.paymentStatus === 'failed', 'declined test card blocks tournament entry');
    plain('declined entry error', entryDecline.body.error);
    const afterEntryDecline = await call('GET', `/api/tournaments/${upcoming.id}`, limiter.token);
    ok(afterEntryDecline.body.tournament.entriesCount === 0 && afterEntryDecline.body.tournament.myEntry === null, 'failed payment does not add a tournament entry');
    const queueFail2 = await call('GET', '/api/admin/money', admin.token);
    ok(queueFail2.body.failedPayments.some((p: any) => p.id === entryDecline.body.paymentId && p.purpose === 'tournament_entry'), 'failed tournament entry payment lands in the admin queue');

    const limiterEntry = await call('POST', `/api/tournaments/${upcoming.id}/enter`, limiter.token, { songId: limiterSongId, cardNumber: CARD_OK });
    ok(limiterEntry.status === 201 && /You are in!/.test(limiterEntry.body.message), 'Creator Pro member enters the same-genre weekend tournament in test mode');
    ok(limiterEntry.body.payment.purpose === 'tournament_entry' && limiterEntry.body.payment.amountCents === 500 && limiterEntry.body.payment.provider === 'test' && limiterEntry.body.payment.status === 'paid', 'tournament entry payment is a paid $5.00 test payment');
    ok(/^SBS-T/.test(limiterEntry.body.receiptCode) && limiterEntry.body.tournament.entriesCount === 1 && limiterEntry.body.tournament.myEntry?.songId === limiterSongId, 'entry is recorded with a receipt and entry count 1/8');
    ok(limiterEntry.body.tournament.entries[0].song.openGenre === false, 'same-genre tournament entry does not turn on Open Genre');
    const limiterSongAfter = await call('GET', `/api/songs/${limiterSongId}`);
    ok(limiterSongAfter.body.song.openGenre === false, 'Open Genre stays off on the song unless the creator chooses it');

    const novaPopSong = dbGet("SELECT id FROM songs WHERE title = 'Sugar Static' AND creator_id = (SELECT id FROM users WHERE handle = 'novavale')");
    const novaEntry = await call('POST', `/api/tournaments/${upcoming.id}/enter`, nova.token, { songId: novaPopSong.id, cardNumber: CARD_OK });
    ok(novaEntry.status === 201 && novaEntry.body.tournament.entriesCount === 2, 'second creator enters: entry count is 2/8');
    const mayaDup = await call('POST', `/api/tournaments/${upcoming.id}/enter`, limiter.token, { songId: limiterSongId, cardNumber: CARD_OK });
    ok(mayaDup.status === 409 && /already in/.test(mayaDup.body.error), 'one entry per creator is enforced');
    plain('duplicate entry error', mayaDup.body.error);

    const limiterWallet1 = await call('GET', '/api/wallet', limiter.token);
    ok(limiterWallet1.body.receipts.some((p: any) => p.purpose === 'tournament_entry' && p.amountCents === 500 && p.receiptCode === limiterEntry.body.receiptCode), 'wallet shows the tournament entry receipt');
    ok(limiterWallet1.body.balanceCents === 0, 'entry fee paid by test card does not change creator wallet balance');

    // ---------------------------------------------------------------- D. Automatic bracket
    console.log('\n== Weekend bracket advances automatically ==');
    const noGenre = await call('POST', '/api/admin/tournaments', admin.token, { name: 'No Genre Cup', description: 'Missing genre.', entryFeeCents: 500 });
    ok(noGenre.status === 400 && /Pick a genre/.test(noGenre.body.error), 'new tournament defaults to same genre and asks for a genre unless Open Genre is chosen');
    const created = await call('POST', '/api/admin/tournaments', admin.token, { name: 'Stage 3 Test Cup', description: 'Auto bracket test.', entryFeeCents: 500, earlyAccessHours: 0, openGenre: true });
    ok(created.status === 201 && created.body.tournament.status === 'upcoming' && created.body.tournament.maxEntries === 8, 'admin can open a weekend tournament');
    ok(created.body.tournament.genre === null && created.body.tournament.isOpenGenre === true, 'Open Genre tournament happens only when the organizer chooses it');
    const cupId = created.body.tournament.id;

    const entrants: Array<{ handle: string; token: string; title: string }> = [
      { handle: 'novavale', token: nova.token, title: 'Coral Circuit' },
      { handle: 'echobloom', token: echo.token, title: 'Ghost in the Garden' },
      { handle: 'kairojune', token: kairo.token, title: 'Gold on the Wire' },
      { handle: 'lunahart', token: luna.token, title: 'Wildfire Radio' },
      { handle: 'otisgrey', token: otis.token, title: 'Tailgate Moon' },
      { handle: 'mayastone', token: maya.token, title: 'Backroad Hallelujah' },
      { handle: 'jaxriver', token: jax.token, title: 'Trap House Prayer' },
      { handle: 'priyarao', token: priya.token, title: 'Paper Crown' },
    ];
    let cupDetail: any = null;
    for (let i = 0; i < entrants.length; i += 1) {
      const e = entrants[i];
      const song = dbGet('SELECT id FROM songs WHERE title = ? AND creator_id = (SELECT id FROM users WHERE handle = ?)', e.title, e.handle);
      ok(!!song, `bracket entrant song exists: ${e.title}`);
      const res = await call('POST', `/api/tournaments/${cupId}/enter`, e.token, { songId: song.id, openGenre: true, cardNumber: CARD_OK });
      ok(res.status === 201, `bracket entrant ${i + 1}/8 enters in test mode`);
      cupDetail = res.body.tournament;
    }
    ok(cupDetail.status === 'live', 'bracket starts automatically when the 8th song enters');
    ok(cupDetail.entriesCount === 8 && cupDetail.rounds.length >= 1, 'bracket detail shows 8 songs and rounds');
    const qf = cupDetail.rounds[0].matches;
    ok(qf.length === 4 && qf.every((m: any) => m.status === 'live' && m.battleId), 'four quarterfinal battles start automatically');
    ok(cupDetail.prizePoolCents === 3640 && cupDetail.prizeFirstCents === 2166 && cupDetail.prizeSecondCents === 928 && cupDetail.platformFeeCents === 546, 'prize pool projection: 8 x $5.00 entries minus $0.45 card fees = $36.40 pool, $5.46 cut, $21.66 / $9.28 prizes');
    const qfBattleRows = qf.map((m: any) => dbGet('SELECT * FROM battles WHERE id = ?', m.battleId));
    ok(qfBattleRows.every((b: any) => b.mode === 'weekend' && b.tournament_id === cupId && b.status === 'live'), 'quarterfinal battles are weekend tournament battles');

    // Finish quarterfinals.
    for (const m of qf) forceEnd(m.battleId);
    const afterQf: any = await waitFor(async () => {
      const res = await call('GET', `/api/tournaments/${cupId}`, admin.token);
      const t = res.body.tournament;
      const r2 = t.rounds.find((r: any) => r.round === 2);
      if (t.rounds[0].matches.every((m: any) => m.status === 'done' && m.winnerSongId) && r2 && r2.matches.every((m: any) => m.battleId && m.status === 'live')) return t;
      return null;
    }, 20000, 'quarterfinals to advance to semifinals');
    const qfWinners = afterQf.rounds[0].matches.map((m: any) => m.winnerSongId);
    ok(qfWinners.every((w: any) => typeof w === 'number'), 'every quarterfinal records a winner');
    const sf = afterQf.rounds[1].matches;
    ok(sf.length === 2 && sf.every((m: any) => m.battleId && m.status === 'live'), 'two semifinal battles start automatically');
    ok(sf[0].songA?.id === qfWinners[0] && sf[0].songB?.id === qfWinners[1] && sf[1].songA?.id === qfWinners[2] && sf[1].songB?.id === qfWinners[3], 'semifinals pair the quarterfinal winners by bracket position');
    for (const w of qfWinners) {
      const match = afterQf.rounds[0].matches.find((m: any) => m.winnerSongId === w);
      const finished = await call('GET', `/api/battles/${match.battleId}`);
      ok(finished.body.battle.status === 'finished' && finished.body.battle.winnerSongId === w, 'quarterfinal battle is finished with the recorded winner');
    }

    // Finish semifinals.
    for (const m of sf) forceEnd(m.battleId);
    const afterSf: any = await waitFor(async () => {
      const res = await call('GET', `/api/tournaments/${cupId}`, admin.token);
      const t = res.body.tournament;
      const fin = t.rounds.find((r: any) => r.round === 3)?.matches?.[0];
      if (t.rounds[1].matches.every((m: any) => m.status === 'done' && m.winnerSongId) && fin && fin.battleId && fin.status === 'live') return t;
      return null;
    }, 20000, 'semifinals to advance to the final');
    const sfWinners = afterSf.rounds[1].matches.map((m: any) => m.winnerSongId);
    const finMatch = afterSf.rounds[2].matches[0];
    ok(finMatch.songA?.id === sfWinners[0] && finMatch.songB?.id === sfWinners[1], 'final pairs the two semifinal winners');
    ok(finMatch.battleId && finMatch.status === 'live', 'final battle starts automatically');

    const finalBattleId = finMatch.battleId;
    const finalPublicBefore = await call('GET', `/api/battles/${finalBattleId}`, fan.token);
    ok(finalPublicBefore.body.battle.labelsRevealed === false && finalPublicBefore.body.battle.songA.category === null, 'tournament final is a blind battle before voting');
    const finalSongA = finalPublicBefore.body.battle.songA.id;
    const finalSongB = finalPublicBefore.body.battle.songB.id;
    const finalSongACreator = dbGet('SELECT creator_id FROM songs WHERE id = ?', finalSongA).creator_id;
    const finalSongBCreator = dbGet('SELECT creator_id FROM songs WHERE id = ?', finalSongB).creator_id;
    const tokenA = (await call('POST', '/api/auth/login', undefined, { email: dbGet('SELECT email FROM users WHERE id = ?', finalSongACreator).email, password: CREATOR_PW })).body.token;
    const tokenB = (await call('POST', '/api/auth/login', undefined, { email: dbGet('SELECT email FROM users WHERE id = ?', finalSongBCreator).email, password: CREATOR_PW })).body.token;
    const walletABefore = await call('GET', '/api/wallet', tokenA);
    const walletBBefore = await call('GET', '/api/wallet', tokenB);

    // Two fans vote for Song A. Votes decide the champion; spending does not.
    const vote1 = await call('POST', `/api/battles/${finalBattleId}/vote`, fan.token, { songId: finalSongA, listenedA: 12, listenedB: 12 });
    const vote2 = await call('POST', `/api/battles/${finalBattleId}/vote`, fan2.token, { songId: finalSongA, listenedA: 12, listenedB: 12 });
    ok(vote1.status === 201 && vote2.status === 201, 'fans vote in the tournament final after listening');
    forceEnd(finalBattleId);
    const finishedCup: any = await waitFor(async () => {
      const res = await call('GET', `/api/tournaments/${cupId}`, admin.token);
      return res.body.tournament.status === 'finished' ? res.body.tournament : null;
    }, 20000, 'final battle to finish the tournament');
    ok(finishedCup.winner.id === finalSongA && finishedCup.runnerUp.id === finalSongB, 'champion is the fan-voted winner of the final');
    const finalBattleAfter = await call('GET', `/api/battles/${finalBattleId}`);
    ok(finalBattleAfter.body.battle.score.a === 2 && finalBattleAfter.body.battle.score.b === 0 && finalBattleAfter.body.battle.winnerSongId === finalSongA, 'final is decided by votes (2–0), not by money');
    ok(finishedCup.prizePoolCents === 3640 && finishedCup.platformFeeCents === 546, 'finished test cup records $36.40 pool (after card fees) and $5.46 platform cut');
    ok(finishedCup.awards.length === 2 && finishedCup.awards[0].place === 1 && finishedCup.awards[0].amountCents === 2166 && finishedCup.awards[0].userId === finalSongACreator, 'champion prize payout record is $21.66');
    ok(finishedCup.awards[1].place === 2 && finishedCup.awards[1].amountCents === 928 && finishedCup.awards[1].userId === finalSongBCreator, 'runner-up prize payout record is $9.28');
    const walletAAfter = await call('GET', '/api/wallet', tokenA);
    const walletBAfter = await call('GET', '/api/wallet', tokenB);
    ok(walletAAfter.body.balanceCents === walletABefore.body.balanceCents + 2166, 'champion wallet balance increases by $21.66');
    ok(walletAAfter.body.totalEarningsCents === walletABefore.body.totalEarningsCents + 2166, 'champion total earnings increase by $21.66');
    ok(walletBAfter.body.balanceCents === walletBBefore.body.balanceCents + 928, 'runner-up wallet balance increases by $9.28');
    ok(walletAAfter.body.prizes.some((p: any) => p.tournamentName === 'Stage 3 Test Cup' && p.amountCents === 2166), 'champion wallet shows the prize payout record');
    ok(walletAAfter.body.ledger.some((l: any) => l.kind === 'prize' && l.amountCents === 2166), 'champion ledger records the prize payout');
    const platformLedger = dbGet("SELECT * FROM ledger WHERE kind = 'platform_fee' AND ref_type = 'tournament' AND ref_id = ?", cupId);
    ok(platformLedger && platformLedger.amount_cents === 546, 'platform cut for the tournament pool is recorded in the ledger');
    const novaNotifs = await call('GET', '/api/notifications', nova.token);
    ok(novaNotifs.body.items.some((n: any) => n.kind === 'tournament_started'), 'entrants get a tournament started notification');

    // ---------------------------------------------------------------- E. Featured / prime time slot
    console.log('\n== Featured battle slot, homepage feature, prime time ==');
    const openWar = dbGet("SELECT * FROM battles WHERE mode = 'open_war' AND status = 'live' ORDER BY id LIMIT 1");
    ok(!!openWar, 'seed has a live Open War battle');
    const openA = dbGet('SELECT * FROM songs WHERE id = ?', openWar.song_a_id);
    const openB = dbGet('SELECT * FROM songs WHERE id = ?', openWar.song_b_id);
    const novaOwnsB = openB.creator_id === nova.user.id;
    const openBattleId = openWar.id;

    const ownerView = await call('GET', `/api/battles/${openBattleId}`, nova.token);
    ok(ownerView.body.battle.viewerIsArtist === true && ownerView.body.battle.isFeatured === false, 'artist in a live battle sees the featured booking option');
    const guestView = await call('GET', `/api/battles/${openBattleId}`);
    ok(guestView.body.battle.viewerIsArtist === false && guestView.body.battle.labelsRevealed === false, 'guests see no booking option and labels stay hidden');

    const echoBook = await call('POST', '/api/featured/bookings', echo.token, { battleId: openBattleId, package: 'feature_24h', cardNumber: CARD_OK });
    ok(echoBook.status === 403 && /Only a creator in this battle/.test(echoBook.body.error), 'creators outside the battle cannot book its featured slot');
    plain('featured non-owner error', echoBook.body.error);
    const finishedBattleId = dbGet("SELECT id FROM battles WHERE status = 'finished' ORDER BY id LIMIT 1").id;
    const bookFinished = await call('POST', '/api/featured/bookings', nova.token, { battleId: finishedBattleId, package: 'feature_24h', cardNumber: CARD_OK });
    ok(bookFinished.status === 409 && /Only a live battle/.test(bookFinished.body.error), 'finished battles cannot book a featured slot');
    const badPkg = await call('POST', '/api/featured/bookings', nova.token, { battleId: openBattleId, package: 'gold_everything', cardNumber: CARD_OK });
    ok(badPkg.status === 400, 'unknown featured package is rejected');

    const featureDecline = await call('POST', '/api/featured/bookings', nova.token, { battleId: openBattleId, package: 'prime_time', cardNumber: CARD_DECLINE });
    ok(featureDecline.status === 402 && featureDecline.body.paymentStatus === 'failed', 'declined card blocks the featured booking');
    plain('featured decline error', featureDecline.body.error);
    const stillNotFeatured = await call('GET', `/api/battles/${openBattleId}`);
    ok(stillNotFeatured.body.battle.isFeatured === false, 'failed booking does not feature the battle');
    const queueFail3 = await call('GET', '/api/admin/money', admin.token);
    ok(queueFail3.body.failedPayments.some((p: any) => p.id === featureDecline.body.paymentId && p.purpose === 'featured_slot'), 'failed featured payment lands in the admin queue');

    const novaWalletBeforeFeature = await call('GET', '/api/wallet', nova.token);
    const featureOk = await call('POST', '/api/featured/bookings', nova.token, { battleId: openBattleId, package: 'prime_time', cardNumber: CARD_OK });
    ok(featureOk.status === 201 && /Prime time slot booked/.test(featureOk.body.message) && featureOk.body.primeTime === true, 'creator books the prime time featured slot in test mode');
    ok(featureOk.body.payment.purpose === 'featured_slot' && featureOk.body.payment.amountCents === 1499 && featureOk.body.payment.status === 'paid' && featureOk.body.payment.provider === 'test', 'featured slot payment is a paid $14.99 test payment');
    ok(/^SBS-T/.test(featureOk.body.receiptCode), 'featured booking has a test receipt code');
    const featuredBattle = await call('GET', `/api/battles/${openBattleId}`);
    ok(featuredBattle.body.battle.isFeatured === true && featuredBattle.body.battle.primeTime === true, 'battle is featured in Prime Time');
    const featuredHours = (new Date(featuredBattle.body.battle.featuredUntil).getTime() - Date.now()) / 3600_000;
    ok(featuredHours > 71 && featuredHours < 73, 'prime time feature lasts about 72 hours');
    const featuredList = await call('GET', '/api/battles?featured=1&limit=20');
    ok(featuredList.body.battles.some((b: any) => b.id === openBattleId), 'featured filter lists the booked battle');
    const homeLive = await call('GET', '/api/battles?status=live&limit=12');
    ok(homeLive.body.battles[0]?.id === openBattleId && homeLive.body.battles[0]?.primeTime === true, 'homepage live list puts the prime time featured battle first');
    const sponsorRow = dbGet('SELECT * FROM sponsors WHERE payment_id = ?', featureOk.body.payment.id);
    ok(sponsorRow && sponsorRow.status === 'active' && sponsorRow.prime_time === 1 && sponsorRow.battle_id === openBattleId, 'booking is recorded in the featured slot table');
    const novaWalletAfterFeature = await call('GET', '/api/wallet', nova.token);
    ok(novaWalletAfterFeature.body.receipts.some((p: any) => p.purpose === 'featured_slot' && p.receiptCode === featureOk.body.receiptCode), 'featured booking receipt shows in the wallet');
    ok(novaWalletAfterFeature.body.ledger.some((l: any) => l.kind === 'featured_purchase' && l.amountCents === -1499), 'featured payment is recorded in wallet activity');
    ok(novaWalletAfterFeature.body.balanceCents === novaWalletBeforeFeature.body.balanceCents, 'featured booking paid by test card does not change wallet balance');
    const blindAfterFeature = await call('GET', `/api/battles/${openBattleId}`, blindFan.token);
    ok(blindAfterFeature.body.battle.labelsRevealed === false && blindAfterFeature.body.battle.songA.category === null && blindAfterFeature.body.battle.songB.creator === null, 'featured status does not reveal labels before a vote');
    ok(novaOwnsB === true || openA.creator_id === nova.user.id, 'Nova is an artist in the booked battle');

    // ---------------------------------------------------------------- F. Tips during battle
    console.log('\n== Tips during battle and platform cut ==');
    const tipSongNova = novaOwnsB ? openB.id : openA.id;
    const tipSongOther = novaOwnsB ? openA.id : openB.id;
    const otherName = dbGet('SELECT name FROM users WHERE id = ?', novaOwnsB ? openA.creator_id : openB.creator_id).name;

    const selfTip = await call('POST', `/api/battles/${openBattleId}/tips`, nova.token, { songId: tipSongNova, amountCents: 500, cardNumber: CARD_OK });
    ok(selfTip.status === 403 && /own song/.test(selfTip.body.error), 'creator cannot tip their own song');
    plain('self tip error', selfTip.body.error);
    const lowTip = await call('POST', `/api/battles/${openBattleId}/tips`, fan.token, { songId: tipSongNova, amountCents: 50, cardNumber: CARD_OK });
    ok(lowTip.status === 400 && /between \$1\.00 and \$500\.00/.test(lowTip.body.error), 'tips below $1.00 are rejected');
    const badSongTip = await call('POST', `/api/battles/${openBattleId}/tips`, fan.token, { songId: 999999, amountCents: 100, cardNumber: CARD_OK });
    ok(badSongTip.status === 400, 'tip must pick Song A or Song B');
    const tipFinished = await call('POST', `/api/battles/${finishedBattleId}/tips`, fan.token, { songId: dbGet('SELECT song_a_id FROM battles WHERE id = ?', finishedBattleId).song_a_id, amountCents: 100, cardNumber: CARD_OK });
    ok(tipFinished.status === 409 && /only while the battle is live/.test(tipFinished.body.error), 'tips are open only during a live battle');

    const novaBeforeTip = await call('GET', '/api/wallet', nova.token);
    const votesBeforeTip = (await call('GET', `/api/battles/${openBattleId}`)).body.battle.totalVotes;
    const tipDecline = await call('POST', `/api/battles/${openBattleId}/tips`, fan.token, { songId: tipSongNova, amountCents: 500, cardNumber: CARD_DECLINE });
    ok(tipDecline.status === 402 && tipDecline.body.paymentStatus === 'failed', 'declined test card blocks the tip');
    plain('tip decline error', tipDecline.body.error);
    const novaAfterDecline = await call('GET', '/api/wallet', nova.token);
    ok(novaAfterDecline.body.balanceCents === novaBeforeTip.body.balanceCents, 'failed tip does not change the creator wallet');

    const tipOk = await call('POST', `/api/battles/${openBattleId}/tips`, fan.token, { songId: tipSongNova, amountCents: 200, cardNumber: CARD_OK });
    ok(tipOk.status === 201 && /Tip sent to the artist behind Song/.test(tipOk.body.message), 'fan sends a $2.00 tip during the live battle in test mode');
    ok(tipOk.body.amountCents === 200 && tipOk.body.processorFeeCents === 36 && tipOk.body.platformFeeCents === 16 && tipOk.body.netCents === 148, 'tip takes the $0.36 card fee off first, then gives $1.48 to the creator and $0.16 to the platform');
    ok(tipOk.body.payment.provider === 'test' && tipOk.body.payment.status === 'paid' && tipOk.body.payment.purpose === 'tip', 'tip payment is a paid test payment');
    ok(/^SBS-T/.test(tipOk.body.receiptCode), 'tip has a test receipt code');
    ok(!/Nova Vale|Glitch in the Choir/.test(tipOk.raw) && tipOk.body.payment.creatorId === null, 'tip receipt stays blind: it does not reveal the creator name before the vote');
    const novaAfterTip = await call('GET', '/api/wallet', nova.token);
    ok(novaAfterTip.body.balanceCents === novaBeforeTip.body.balanceCents + 148, 'creator wallet balance increases by $1.48 after the tip');
    ok(novaAfterTip.body.totalEarningsCents === novaBeforeTip.body.totalEarningsCents + 148, 'creator total earnings increase by $1.48');
    ok(novaAfterTip.body.ledger[0].kind === 'tip' && novaAfterTip.body.ledger[0].amountCents === 148, 'creator ledger records the tip (net $1.48)');
    ok(novaAfterTip.body.summary.tipsReceivedCents === novaBeforeTip.body.summary.tipsReceivedCents + 148, 'wallet summary adds the net tip');
    const tipRow = dbGet('SELECT * FROM payments WHERE id = ?', tipOk.body.payment.id);
    ok(tipRow.platform_fee_cents === 16 && tipRow.processor_fee_cents === 36 && tipRow.creator_id === (novaOwnsB ? openB.creator_id : openA.creator_id), 'payment record stores the card fee, the platform cut, and the creator');
    const feeLedger = dbGet("SELECT * FROM ledger WHERE kind = 'platform_fee' AND ref_type = 'payment' AND ref_id = ?", tipOk.body.payment.id);
    ok(feeLedger && feeLedger.amount_cents === 16, 'platform cut is recorded in the ledger');
    const adminQueueTip = await call('GET', '/api/admin/money', admin.token);
    ok(adminQueueTip.body.platform.tipsPlatformCutCents === 46, 'admin money queue totals platform tip cuts ($0.30 seed + $0.16 new)');
    ok((await call('GET', `/api/battles/${openBattleId}`)).body.battle.totalVotes === votesBeforeTip, 'sending a tip does not add votes or change the score');
    const novaNotifs2 = await call('GET', '/api/notifications', nova.token);
    ok(novaNotifs2.body.items.some((n: any) => n.kind === 'tip_received' && n.title === 'Tip received!'), 'creator gets a tip received notification');

    // Creator can tip the other artist in their own battle.
    const otherTip = await call('POST', `/api/battles/${openBattleId}/tips`, nova.token, { songId: tipSongOther, amountCents: 100, cardNumber: CARD_OK });
    ok(otherTip.status === 201 && otherTip.body.netCents === 60, 'a creator can tip the other artist during the battle');

    // ---------------------------------------------------------------- G. Wallet, receipts, payouts, refunds
    console.log('\n== Wallet balance, receipts, payouts, refunds ==');
    const fanWallet = await call('GET', '/api/wallet', fan.token);
    ok(fanWallet.status === 200 && fanWallet.body.balanceCents === 0, 'fan wallet has no creator earnings balance');
    ok(fanWallet.body.receipts.some((p: any) => p.purpose === 'tip' && p.receiptCode === tipOk.body.receiptCode && p.status === 'paid'), 'wallet receipts show the paid tip with its receipt code');
    ok(fanWallet.body.summary.tipsSentCents === 200, 'wallet summary shows tips sent');
    ok(!fanWallet.body.receipts.some((p: any) => p.id === tipDecline.body.paymentId), 'failed test payment is not a receipt');
    ok(fanWallet.body.payments.some((p: any) => p.id === tipDecline.body.paymentId && p.status === 'failed'), 'failed test payment shows in payment history as failed');

    // Refund request on the tip, approved by admin: creator wallet is clawed back.
    const refundReq = await call('POST', `/api/wallet/payments/${tipOk.body.payment.id}/refund`, fan.token, { reason: 'Tip sent by mistake in the test.' });
    ok(refundReq.status === 201 && /admin money queue/.test(refundReq.body.message) && refundReq.body.refund.status === 'requested', 'user can request a refund from the wallet');
    const refundDup = await call('POST', `/api/wallet/payments/${tipOk.body.payment.id}/refund`, fan.token, { reason: 'Again.' });
    ok(refundDup.status === 409, 'duplicate refund request is blocked');
    const queueRefund = await call('GET', '/api/admin/money', admin.token);
    ok(queueRefund.body.refunds.some((r: any) => r.id === refundReq.body.refund.id && r.paymentId === tipOk.body.payment.id), 'refund request lands in the admin money queue');
    const refundApprove = await call('POST', `/api/admin/money/refunds/${refundReq.body.refund.id}/resolve`, admin.token, { action: 'approve', note: 'Approved in test mode.' });
    ok(refundApprove.status === 200 && refundApprove.body.refund.status === 'approved' && refundApprove.body.payment.status === 'refunded', 'admin approves the refund in test mode');
    const novaAfterRefund = await call('GET', '/api/wallet', nova.token);
    ok(novaAfterRefund.body.balanceCents === novaBeforeTip.body.balanceCents, 'approved tip refund takes the net tip back from the creator wallet');
    ok(novaAfterRefund.body.totalEarningsCents === novaBeforeTip.body.totalEarningsCents, 'approved tip refund lowers creator total earnings');
    ok(novaAfterRefund.body.ledger.some((l: any) => l.kind === 'tip_refund' && l.amountCents === -148), 'creator ledger records the tip refund clawback');
    const feeReversed = dbGet("SELECT * FROM ledger WHERE kind = 'platform_fee_refund' AND ref_type = 'refund' AND ref_id = ?", refundReq.body.refund.id);
    ok(feeReversed && feeReversed.amount_cents === -16, 'platform cut is reversed when the tip is refunded');
    const fanAfterRefund = await call('GET', '/api/wallet', fan.token);
    ok(fanAfterRefund.body.receipts.find((p: any) => p.id === tipOk.body.payment.id)?.status === 'refunded', 'wallet receipt shows the refunded status');
    ok(fanAfterRefund.body.receipts.find((p: any) => p.id === tipOk.body.payment.id)?.refund?.status === 'approved', 'wallet receipt shows the approved refund');

    // Second tip, denied refund.
    const tip2 = await call('POST', `/api/battles/${openBattleId}/tips`, fan.token, { songId: tipSongNova, amountCents: 100, cardNumber: CARD_OK });
    ok(tip2.status === 201 && tip2.body.netCents === 60, 'second tip of $1.00 succeeds in test mode');
    const refundReq2 = await call('POST', `/api/wallet/payments/${tip2.body.payment.id}/refund`, fan.token, { reason: 'Changed my mind.' });
    const refundDeny = await call('POST', `/api/admin/money/refunds/${refundReq2.body.refund.id}/resolve`, admin.token, { action: 'deny', note: 'Tip was delivered.' });
    ok(refundDeny.status === 200 && refundDeny.body.refund.status === 'denied' && refundDeny.body.payment.status === 'paid', 'admin can deny a refund request');
    const fanAfterDeny = await call('GET', '/api/wallet', fan.token);
    ok(fanAfterDeny.body.receipts.find((p: any) => p.id === tip2.body.payment.id)?.status === 'paid', 'denied refund keeps the payment paid');
    ok(fanAfterDeny.body.receipts.find((p: any) => p.id === tip2.body.payment.id)?.refund?.status === 'denied', 'wallet shows the denied refund');

    // Tournament entry refund before the tournament starts.
    const entryRefundReq = await call('POST', `/api/wallet/payments/${limiterEntry.body.payment.id}/refund`, limiter.token, { reason: 'Cannot make the start time.' });
    ok(entryRefundReq.status === 201, 'entry fee refund can be requested before the tournament starts');
    const entryRefund = await call('POST', `/api/admin/money/refunds/${entryRefundReq.body.refund.id}/resolve`, admin.token, { action: 'approve' });
    ok(entryRefund.status === 200 && entryRefund.body.refund.status === 'approved', 'admin approves the tournament entry refund before start');
    const tourAfterRefund = await call('GET', `/api/tournaments/${upcoming.id}`, limiter.token);
    ok(tourAfterRefund.body.tournament.entriesCount === 1 && tourAfterRefund.body.tournament.myEntry === null, 'approved entry refund removes the tournament entry');
    const limiterWallet2 = await call('GET', '/api/wallet', limiter.token);
    ok(limiterWallet2.body.receipts.find((p: any) => p.id === limiterEntry.body.payment.id)?.status === 'refunded', 'entry receipt shows refunded');

    // Payout request rules and admin actions.
    const lowPayout = await call('POST', '/api/wallet/payouts', nova.token, { amountCents: 500, method: 'bank_test', destination: 'Test bank •••• 4242' });
    ok(lowPayout.status === 400 && /Minimum payout is \$10\.00/.test(lowPayout.body.error), 'payout below $10.00 is rejected');
    plain('minimum payout error', lowPayout.body.error);
    const novaWalletNow = await call('GET', '/api/wallet', nova.token);
    const overPayout = await call('POST', '/api/wallet/payouts', nova.token, { amountCents: novaWalletNow.body.balanceCents + 1000, method: 'bank_test', destination: 'Test bank •••• 4242' });
    ok(overPayout.status === 400 && /more than your wallet balance/.test(overPayout.body.error), 'payout above the wallet balance is rejected');
    const badMethod = await call('POST', '/api/wallet/payouts', echo.token, { amountCents: 1000, method: 'crypto_magic', destination: 'abc' });
    ok(badMethod.status === 400, 'unknown payout method is rejected');
    const badDest = await call('POST', '/api/wallet/payouts', echo.token, { amountCents: 1000, method: 'bank_test', destination: 'x' });
    ok(badDest.status === 400 && /payout destination/.test(badDest.body.error), 'missing payout destination is rejected');

    const echoWalletBeforePayout = await call('GET', '/api/wallet', echo.token);
    const echoBalanceStart = echoWalletBeforePayout.body.balanceCents;
    const payoutReq = await call('POST', '/api/wallet/payouts', echo.token, { amountCents: 1000, method: 'bank_test', destination: 'Test bank •••• 4242' });
    ok(payoutReq.status === 201 && payoutReq.body.payout.status === 'requested' && /admin money queue/.test(payoutReq.body.message), 'creator requests a $10.00 payout in test mode');
    ok(payoutReq.body.wallet.balanceCents === echoBalanceStart - 1000, 'payout request holds the amount from the wallet balance');
    const payoutId = payoutReq.body.payout.id;
    const queuePayout = await call('GET', '/api/admin/money', admin.token);
    ok(queuePayout.body.payouts.some((p: any) => p.id === payoutId && p.status === 'requested'), 'payout request lands in the admin money queue');

    const disputeOther = await call('POST', `/api/wallet/payouts/${payoutId}/dispute`, fan.token, { reason: 'Not mine.' });
    ok(disputeOther.status === 404, 'another user cannot dispute a payout');
    const dispute = await call('POST', `/api/wallet/payouts/${payoutId}/dispute`, echo.token, { reason: 'I did not get the test payout.' });
    ok(dispute.status === 200 && dispute.body.payout.status === 'disputed', 'creator can open a payout dispute');
    const queueDispute = await call('GET', '/api/admin/money', admin.token);
    ok(queueDispute.body.counts.disputes === 2 && queueDispute.body.payouts.some((p: any) => p.id === payoutId && p.status === 'disputed' && /did not get/.test(p.disputeReason)), 'payout dispute lands at the top of the admin money queue');
    const cancelPayout = await call('POST', `/api/admin/money/payouts/${payoutId}/resolve`, admin.token, { action: 'cancel', note: 'Returned after dispute review.' });
    ok(cancelPayout.status === 200 && cancelPayout.body.payout.status === 'cancelled' && /returned/.test(cancelPayout.body.message), 'admin cancels the disputed payout and returns the money');
    const echoWalletAfterCancel = await call('GET', '/api/wallet', echo.token);
    ok(echoWalletAfterCancel.body.balanceCents === echoBalanceStart, 'cancelled payout returns the full amount to the wallet balance');
    ok(echoWalletAfterCancel.body.ledger.some((l: any) => l.kind === 'payout_refund' && l.amountCents === 1000), 'wallet activity records the payout return');
    ok(echoWalletAfterCancel.body.payouts.find((p: any) => p.id === payoutId)?.status === 'cancelled', 'wallet shows the cancelled payout');

    const payoutReq2 = await call('POST', '/api/wallet/payouts', echo.token, { amountCents: 1000, method: 'paypal', destination: 'echo@stage.test (PayPal test)' });
    ok(payoutReq2.status === 201, 'creator can request another payout after a cancellation');
    const paidPayout = await call('POST', `/api/admin/money/payouts/${payoutReq2.body.payout.id}/resolve`, admin.token, { action: 'paid', note: 'Paid in test mode.' });
    ok(paidPayout.status === 200 && paidPayout.body.payout.status === 'paid' && /^TEST-PAYOUT-/.test(paidPayout.body.payout.reference), 'admin marks the payout paid in test mode with a reference');
    // Seeded disputed payout: resolve by upholding it.
    const seededDispute = queue0.body.payouts.find((p: any) => p.status === 'disputed');
    const uphold = await call('POST', `/api/admin/money/payouts/${seededDispute.id}/resolve`, admin.token, { action: 'uphold', note: 'Reference checked. Payout stands.' });
    ok(uphold.status === 200 && uphold.body.payout.status === 'paid' && /Dispute reviewed/.test(uphold.body.message), 'admin can resolve a payout dispute with the payout standing');
    const queueAfterDispute = await call('GET', '/api/admin/money', admin.token);
    ok(!queueAfterDispute.body.payouts.some((p: any) => p.id === seededDispute.id || p.id === payoutId), 'resolved payouts leave the open admin money queue');
    ok(queueAfterDispute.body.history.payouts.some((p: any) => p.id === payoutReq2.body.payout.id && p.status === 'paid'), 'resolved payout appears in money history');

    // Failed payment close + non-admin guard.
    const closeFail = await call('POST', `/api/admin/money/payments/${tipDecline.body.paymentId}/resolve`, admin.token, { action: 'close' });
    ok(closeFail.status === 200 && closeFail.body.payment.status === 'closed', 'admin can close a failed payment after review');
    const queueAfterClose = await call('GET', '/api/admin/money', admin.token);
    ok(!queueAfterClose.body.failedPayments.some((p: any) => p.id === tipDecline.body.paymentId), 'closed failed payment leaves the queue');
    const retryClosed = await call('POST', `/api/admin/money/payments/${tipDecline.body.paymentId}/resolve`, admin.token, { action: 'retry' });
    ok(retryClosed.status === 409, 'a closed payment cannot be retried');
    const fanResolve = await call('POST', `/api/admin/money/refunds/1/resolve`, fan.token, { action: 'approve' });
    ok(fanResolve.status === 403, 'non-admin cannot resolve money queue items');

    // Featured refund at the end: unfeatures the battle and reverses the platform revenue.
    const featureRefundReq = await call('POST', `/api/wallet/payments/${featureOk.body.payment.id}/refund`, nova.token, { reason: 'Test refund for the featured slot.' });
    ok(featureRefundReq.status === 201, 'featured slot refund can be requested from the wallet');
    const featureRefund = await call('POST', `/api/admin/money/refunds/${featureRefundReq.body.refund.id}/resolve`, admin.token, { action: 'approve' });
    ok(featureRefund.status === 200 && featureRefund.body.refund.status === 'approved' && featureRefund.body.payment.status === 'refunded', 'admin approves the featured slot refund');
    const unfeatured = await call('GET', `/api/battles/${openBattleId}`);
    ok(unfeatured.body.battle.isFeatured === false && unfeatured.body.battle.primeTime === false, 'approved featured refund removes the homepage feature');
    const sponsorAfter = dbGet('SELECT * FROM sponsors WHERE payment_id = ?', featureOk.body.payment.id);
    ok(sponsorAfter.status === 'cancelled', 'featured slot booking is cancelled after the refund');

    // ---------------------------------------------------------------- H. Pay model fixes + Artist Store + share/promote
    console.log('\n== Pay model: free fans, paid creator battles ==');
    const pricing = await call('GET', '/api/pricing');
    ok(
      pricing.status === 200 && pricing.body.battleEntryCents === 500 && pricing.body.creatorProCents === 999 && pricing.body.artistStoreCents === 499 && pricing.body.paymentMode === 'test',
      'test prices: battle entry $5.00, Creator Pro $9.99, Artist Store $4.99, test mode only',
      pricing.body,
    );
    ok(pricing.body.freeBattles === 1 && pricing.body.hasFreeBattle === false, 'guests see 1 free first battle and no free battle on their account');
    ok(pricing.body.roomFeeCents === 999 && pricing.body.roomFeeDays === 30, 'battle room fee is $9.99 for 30 days');
    const fanChat = await call('POST', `/api/chat/battle/${openBattleId}/messages`, fan.token, { body: 'Free join to chat works.' });
    ok(fanChat.status === 201, 'fans join free to chat and vote; no payment is needed');

    const payA = await register(`paya.${Date.now()}@stage.test`, 'Pay Creator A', 'creator');
    const payB = await register(`payb.${Date.now()}@stage.test`, 'Pay Creator B', 'creator');
    const paySongA = await uploadSong(payA.token, 'Pay Rock A', 'Rock', 'Organic');
    const paySongB = await uploadSong(payB.token, 'Pay Rock B', 'Rock', 'Hybrid');
    ok(paySongA.status === 201 && paySongB.status === 201, 'test creators upload songs for the battle entry flow');
    const pricingA = await call('GET', '/api/pricing', payA.token);
    ok(pricingA.body.hasFreeBattle === true, 'a new creator sees the free first battle before entering');

    // Free first battle: no card is needed, even a declined test card is not charged.
    const freeEntry = await call('POST', '/api/matchmaking/enter', payA.token, { songId: paySongA.body.song.id, mode: 'quick', cardNumber: CARD_DECLINE });
    ok(freeEntry.status === 200 && freeEntry.body.status === 'waiting' && /^SBS-T/.test(freeEntry.body.receiptCode || ''), 'new creator enters the queue with a free first battle (test receipt returned)', freeEntry.body);
    ok(/free first battle/.test(freeEntry.body.message || ''), 'queue message states the free first battle is in use');
    const payAWallet1 = await call('GET', '/api/wallet', payA.token);
    ok(payAWallet1.body.receipts.some((p: any) => p.purpose === 'battle_entry' && p.amountCents === 0 && p.receiptCode === freeEntry.body.receiptCode && p.status === 'paid'), 'wallet shows the $0.00 free first battle receipt');
    const leaveFree = await call('POST', '/api/matchmaking/cancel', payA.token, {});
    ok(
      leaveFree.status === 200 && leaveFree.body.cancelled === 1 && leaveFree.body.refundedCents === 0 && leaveFree.body.freeBattleRestored === 1 && /free first battle is back/.test(leaveFree.body.message),
      'leaving the queue before a match gives the free first battle back',
    );
    const pricingA2 = await call('GET', '/api/pricing', payA.token);
    ok(pricingA2.body.hasFreeBattle === true, 'the free first battle is still open after leaving the queue');

    const freeAgain = await call('POST', '/api/matchmaking/enter', payA.token, { songId: paySongA.body.song.id, mode: 'quick', cardNumber: CARD_OK });
    ok(freeAgain.status === 200 && freeAgain.body.status === 'waiting', 'creator waits for an opponent with the free first battle');
    const freeMatch = await call('POST', '/api/matchmaking/enter', payB.token, { songId: paySongB.body.song.id, mode: 'quick', cardNumber: CARD_OK });
    ok(freeMatch.status === 201 && freeMatch.body.status === 'matched' && freeMatch.body.battle && /free first battle/.test(freeMatch.body.message || ''), 'second new creator uses a free first battle and the battle starts');
    const freeBattleId = freeMatch.body.battle.id;
    const freeRowA = dbGet('SELECT * FROM payments WHERE id = ?', freeAgain.body.paymentId);
    const freeRowB = dbGet('SELECT * FROM payments WHERE id = ?', freeMatch.body.paymentId);
    ok(freeRowA.purpose === 'battle_entry' && freeRowA.amount_cents === 0 && freeRowA.status === 'paid' && freeRowA.provider === 'test', 'first creator free battle is a $0.00 test payment');
    ok(freeRowB.purpose === 'battle_entry' && freeRowB.amount_cents === 0 && freeRowB.status === 'paid' && freeRowB.provider === 'test', 'second creator free battle is a $0.00 test payment');
    ok(JSON.parse(freeRowA.meta).battleId === freeBattleId && JSON.parse(freeRowB.meta).battleId === freeBattleId, 'free battle entries are linked to the live battle');
    const freeFeeLedger = dbGet("SELECT * FROM ledger WHERE kind = 'platform_fee' AND ref_type = 'payment' AND ref_id = ?", freeAgain.body.paymentId);
    ok(!freeFeeLedger, 'no platform revenue is recorded for a free first battle');

    // Paid battles after the free battle is used: $5.00 with the test card.
    const paySongA2 = await uploadSong(payA.token, 'Pay Rock A2', 'Rock', 'Organic');
    const paySongB2 = await uploadSong(payB.token, 'Pay Rock B2', 'Rock', 'Hybrid');
    ok(paySongA2.status === 201 && paySongB2.status === 201, 'creators upload new songs for paid battles');
    const pricingA3 = await call('GET', '/api/pricing', payA.token);
    ok(pricingA3.body.hasFreeBattle === false, 'the free first battle is used up after one battle');
    const entryDeclined = await call('POST', '/api/matchmaking/enter', payA.token, { songId: paySongA2.body.song.id, mode: 'quick', cardNumber: CARD_DECLINE });
    ok(entryDeclined.status === 402 && entryDeclined.body.paymentStatus === 'failed', 'declined test card blocks the $5.00 battle entry after the free battle is used');
    plain('declined battle entry error', entryDeclined.body.error);
    const queueAfterDecline = await call('GET', '/api/matchmaking/queue', payA.token);
    ok(queueAfterDecline.body.entries?.length === 0, 'a declined battle entry does not hold a free song in the queue');
    const queueFailedEntry = await call('GET', '/api/admin/money', admin.token);
    ok(queueFailedEntry.body.failedPayments.some((p: any) => p.id === entryDeclined.body.paymentId && p.purpose === 'battle_entry'), 'failed battle entry lands in the admin money queue');

    const queuePaid = await call('POST', '/api/matchmaking/enter', payA.token, { songId: paySongA2.body.song.id, mode: 'quick', cardNumber: CARD_OK });
    ok(queuePaid.status === 200 && queuePaid.body.status === 'waiting' && /^SBS-T/.test(queuePaid.body.receiptCode || ''), 'creator pays $5.00 to hold a song in the battle queue (test receipt returned)', queuePaid.body);
    ok(/Entry paid: \$5\.00/.test(queuePaid.body.message || ''), 'queue message states the $5.00 battle entry was paid');
    const payAWalletPaid = await call('GET', '/api/wallet', payA.token);
    ok(payAWalletPaid.body.receipts.some((p: any) => p.purpose === 'battle_entry' && p.amountCents === 500 && p.receiptCode === queuePaid.body.receiptCode && p.status === 'paid'), 'wallet shows the $5.00 battle entry receipt');
    ok(payAWalletPaid.body.ledger.some((l: any) => l.kind === 'battle_entry' && l.amountCents === -500), 'wallet activity records the battle entry');
    const leaveQueue = await call('POST', '/api/matchmaking/cancel', payA.token, {});
    ok(leaveQueue.status === 200 && leaveQueue.body.cancelled === 1 && leaveQueue.body.refundedCents === 500 && /refunded/.test(leaveQueue.body.message), 'leaving the queue before a match refunds the full $5.00 battle entry in test mode');
    const payAWallet2 = await call('GET', '/api/wallet', payA.token);
    ok(payAWallet2.body.receipts.find((p: any) => p.id === queuePaid.body.paymentId)?.status === 'refunded', 'battle entry receipt shows refunded after leaving the queue');

    const queuePaidAgain = await call('POST', '/api/matchmaking/enter', payA.token, { songId: paySongA2.body.song.id, mode: 'quick', cardNumber: CARD_OK });
    ok(queuePaidAgain.status === 200 && queuePaidAgain.body.status === 'waiting', 'creator pays $5.00 again and waits for an opponent');
    const queueMatched = await call('POST', '/api/matchmaking/enter', payB.token, { songId: paySongB2.body.song.id, mode: 'quick', cardNumber: CARD_OK });
    ok(queueMatched.status === 201 && queueMatched.body.status === 'matched' && queueMatched.body.battle && /battle entry was paid/.test(queueMatched.body.message || ''), 'second creator pays $5.00 and the battle starts');
    const paidBattleId = queueMatched.body.battle.id;
    const entryRowA = dbGet('SELECT * FROM payments WHERE id = ?', queuePaidAgain.body.paymentId);
    const entryRowB = dbGet('SELECT * FROM payments WHERE id = ?', queueMatched.body.paymentId);
    ok(entryRowA.purpose === 'battle_entry' && entryRowA.amount_cents === 500 && entryRowA.status === 'paid' && entryRowA.provider === 'test', 'first creator battle entry is a paid $5.00 test payment');
    ok(entryRowB.purpose === 'battle_entry' && entryRowB.amount_cents === 500 && entryRowB.status === 'paid' && entryRowB.provider === 'test', 'second creator battle entry is a paid $5.00 test payment');
    ok(JSON.parse(entryRowA.meta).battleId === paidBattleId && JSON.parse(entryRowB.meta).battleId === paidBattleId, 'paid battle entries are linked to the live battle');
    const entryFeeLedger = dbGet("SELECT * FROM ledger WHERE kind = 'platform_fee' AND ref_type = 'payment' AND ref_id = ?", queuePaidAgain.body.paymentId);
    ok(entryFeeLedger && entryFeeLedger.amount_cents === 455, 'battle entry revenue after the card fee is recorded in the ledger');
    const lateRefund = await call('POST', `/api/wallet/payments/${queuePaidAgain.body.paymentId}/refund`, payA.token, { reason: 'Too late.' });
    ok(lateRefund.status === 409 && /after the battle starts/.test(lateRefund.body.error), 'battle entry cannot be refunded after the battle starts');

    console.log('\n== Artist Store add-on: sell your own songs, no platform cut ==');
    const echoStoreBefore = await call('GET', '/api/store', echo.token);
    ok(echoStoreBefore.status === 200 && echoStoreBefore.body.active === false && echoStoreBefore.body.priceCents === 499, 'Artist Store add-on is $4.99 a month and off by default');
    const fanStore = await call('POST', '/api/store/subscribe', fan.token, { cardNumber: CARD_OK });
    ok(fanStore.status === 403 && /creator account/.test(fanStore.body.error), 'fan accounts cannot add Artist Store');
    const storeDecline = await call('POST', '/api/store/subscribe', echo.token, { cardNumber: CARD_DECLINE });
    ok(storeDecline.status === 402 && storeDecline.body.paymentStatus === 'failed', 'declined card blocks the Artist Store add-on');
    const storeOk = await call('POST', '/api/store/subscribe', echo.token, { cardNumber: CARD_OK });
    ok(storeOk.status === 201 && storeOk.body.payment.amountCents === 499 && storeOk.body.payment.status === 'paid' && storeOk.body.payment.provider === 'test' && storeOk.body.storeActive === true && /^SBS-T/.test(storeOk.body.receiptCode), 'creator adds Artist Store in test mode for $4.99');
    const echoStoreWallet = await call('GET', '/api/wallet', echo.token);
    ok(echoStoreWallet.body.receipts.some((p: any) => p.purpose === 'artist_store' && p.receiptCode === storeOk.body.receiptCode && p.amountCents === 499), 'Artist Store receipt shows in the wallet');

    const setup = await call('POST', '/api/store/payouts/setup', echo.token, {});
    ok(setup.status === 201 && /^\/store\/payouts\/connect\?session=/.test(setup.body.url || ''), 'payout setup opens a secure payment processor page');
    const sessionInfo = await call('GET', `/api/store/payouts/setup/${setup.body.session}`, echo.token);
    ok(sessionInfo.status === 200 && sessionInfo.body.mode === 'test' && sessionInfo.body.bankDetailsStored === false, 'processor page is test mode and stores no bank details');
    const completeSetup = await call('POST', '/api/store/payouts/complete', echo.token, { session: setup.body.session, bankAccount: 'should-not-be-stored' });
    ok(completeSetup.status === 200 && completeSetup.body.payoutsEnabled === true && /^acct_test_/.test(completeSetup.body.accountId || '') && completeSetup.body.bankDetailsStored === false, 'payout setup completes with only a processor account id');
    const payoutsUserRow = dbGet('SELECT processor_account_id, payouts_enabled FROM users WHERE id = ?', echo.user.id);
    ok(payoutsUserRow.processor_account_id === completeSetup.body.accountId && payoutsUserRow.payouts_enabled === 1, 'only the processor account id is stored on the account');

    const echoSong = dbGet("SELECT id FROM songs WHERE title = 'Cosmic Accordion' AND creator_id = (SELECT id FROM users WHERE handle = 'echobloom')");
    const notOwnerList = await call('POST', `/api/store/songs/${echoSong.id}/listing`, nova.token, { listed: true, priceCents: 300 });
    ok(notOwnerList.status === 403, 'another creator cannot list your song in Artist Store');
    const listRes = await call('POST', `/api/store/songs/${echoSong.id}/listing`, echo.token, { listed: true, priceCents: 300 });
    ok(listRes.status === 200 && listRes.body.song.storeActive === true && listRes.body.song.storePriceCents === 300, 'creator lists own song in Artist Store for $3.00');
    const publicProfile = await call('GET', `/api/users/${echo.user.id}`, fan.token);
    ok(publicProfile.body.profile.store?.active === undefined && publicProfile.body.profile.store?.until === undefined && publicProfile.body.profile.store.items.some((i: any) => i.songId === echoSong.id && i.priceCents === 300 && i.owned === false), 'song appears on the creator profile Artist Store with its price, and store plan details stay private');
    const songForSale = await call('GET', `/api/songs/${echoSong.id}`, fan.token);
    ok(songForSale.body.store?.forSale === true && songForSale.body.store.priceCents === 300 && songForSale.body.owned === false, 'song page shows the song for sale');

    const echoBeforeSale = await call('GET', '/api/wallet', echo.token);
    const buyDecline = await call('POST', `/api/store/songs/${echoSong.id}/buy`, fan.token, { cardNumber: CARD_DECLINE });
    ok(buyDecline.status === 402, 'declined card blocks the song purchase');
    const buyOk = await call('POST', `/api/store/songs/${echoSong.id}/buy`, fan.token, { cardNumber: CARD_OK });
    ok(buyOk.status === 201 && buyOk.body.priceCents === 300 && buyOk.body.processorFeeCents === 39 && buyOk.body.artistNetCents === 261 && buyOk.body.platformFeeCents === 0 && /^SBS-T/.test(buyOk.body.receiptCode || ''), 'fan buys the song in test mode: $3.00 price, $0.39 processor fee, $2.61 to the artist, $0.00 platform cut', buyOk.body);
    plain('song purchase message', buyOk.body.message);
    const salePayment = dbGet('SELECT * FROM payments WHERE id = ?', buyOk.body.payment.id);
    ok(salePayment.purpose === 'song_sale' && salePayment.amount_cents === 300 && salePayment.platform_fee_cents === 0 && salePayment.processor_fee_cents === 39 && salePayment.provider === 'test', 'sale payment records no platform cut and a $0.39 processor fee');
    const platformSaleLedger = dbGet("SELECT COUNT(*) AS c FROM ledger WHERE kind = 'platform_fee' AND ref_type = 'payment' AND ref_id = ?", buyOk.body.payment.id);
    ok(platformSaleLedger.c === 0, 'no platform fee ledger entry exists for the song sale');
    const echoAfterSale = await call('GET', '/api/wallet', echo.token);
    ok(echoAfterSale.body.totalEarningsCents === echoBeforeSale.body.totalEarningsCents + 261, 'artist keeps $2.61 after payment processor fees');
    ok(echoAfterSale.body.ledger.some((l: any) => l.kind === 'sale' && l.amountCents === 261), 'artist ledger records the $2.61 sale');
    ok(echoAfterSale.body.payouts.some((p: any) => p.method === 'processor_test' && p.status === 'paid' && p.amountCents === 261 && /^TEST-AUTO-/.test(p.reference || '')), 'automatic payout sends the net sale to the connected processor account');
    ok(echoAfterSale.body.balanceCents === echoBeforeSale.body.balanceCents, 'automatic payout moves the net sale out of the wallet balance');
    const echoStoreAfter = await call('GET', '/api/store', echo.token);
    ok(echoStoreAfter.body.totals.salesCount === 1 && echoStoreAfter.body.totals.grossCents === 300 && echoStoreAfter.body.totals.processorFeeCents === 39 && echoStoreAfter.body.totals.artistNetCents === 261 && echoStoreAfter.body.totals.platformCutCents === 0, 'store totals: $3.00 gross, $0.39 processor fee, $2.61 artist net, $0 platform cut');
    ok(echoStoreAfter.body.processor.connected === true && echoStoreAfter.body.processor.payoutsEnabled === true && echoStoreAfter.body.processor.bankDetailsStored === false, 'store shows connected processor and no stored bank details');
    const fanAfterBuy = await call('GET', '/api/wallet', fan.token);
    ok(fanAfterBuy.body.receipts.some((p: any) => p.purpose === 'song_sale' && p.receiptCode === buyOk.body.receiptCode && p.amountCents === 300), 'buyer gets an automatic receipt in the wallet');
    const ownedSong = await call('GET', `/api/songs/${echoSong.id}`, fan.token);
    ok(ownedSong.body.owned === true && ownedSong.body.store.owned === true, 'buyer owns access to the song');
    const buyAgain = await call('POST', `/api/store/songs/${echoSong.id}/buy`, fan.token, { cardNumber: CARD_OK });
    ok(buyAgain.status === 409 && /already own/.test(buyAgain.body.error), 'buyer cannot buy the same song twice');

    const echoSong2 = dbGet("SELECT id FROM songs WHERE title = 'Paper Sun' AND creator_id = (SELECT id FROM users WHERE handle = 'echobloom')");
    const list2 = await call('POST', `/api/store/songs/${echoSong2.id}/listing`, echo.token, { listed: true, priceCents: 500 });
    ok(list2.status === 200 && list2.body.song.storeActive === true, 'second song is listed for $5.00');
    const claim = await call('POST', '/api/reports', fan.token, { targetType: 'copyright', targetId: echoSong2.id, reason: 'Copyright claim', details: 'Rights claim test.' });
    ok(claim.status === 201 && claim.body.pulledFromSale === true && /pulled from Artist Store/.test(claim.body.message || ''), 'copyright claim pulls the song from sale right away');
    const claimSong = await call('GET', `/api/songs/${echoSong2.id}`, fan.token);
    ok(claimSong.body.store?.forSale === false, 'claimed song is no longer for sale');
    const claimBuy = await call('POST', `/api/store/songs/${echoSong2.id}/buy`, fan.token, { cardNumber: CARD_OK });
    ok(claimBuy.status === 409, 'a pulled song cannot be bought');

    console.log('\n== Share, promote, and creator analytics ==');
    const shareBattle = await call('POST', '/api/share-links', undefined, { targetType: 'battle', targetId: paidBattleId, channel: 'x' });
    ok(shareBattle.status === 201 && /\/r\//.test(shareBattle.body.url || '') && shareBattle.body.channel === 'x', 'battle gets a share link and copy link for X');
    const shareSong = await call('POST', '/api/share-links', undefined, { targetType: 'song', targetId: echoSong.id, channel: 'tiktok' });
    ok(shareSong.status === 201 && shareSong.body.targetType === 'song', 'song gets a TikTok share link');
    const shareProfile = await call('POST', '/api/share-links', undefined, { targetType: 'profile', targetId: echo.user.id, channel: 'copy' });
    ok(shareProfile.status === 201 && shareProfile.body.targetType === 'profile', 'artist profile gets a copy share link');
    const badChannel = await call('POST', '/api/share-links', undefined, { targetType: 'song', targetId: echoSong.id, channel: 'myspace' });
    ok(badChannel.status === 400, 'unknown share channel is rejected');
    for (const link of [shareBattle.body, shareSong.body, shareProfile.body]) {
      const res = await fetch(`${BASE}/r/${link.code}`, { redirect: 'manual' });
      ok(res.status === 302 && (res.headers.get('location') || '') === link.path, `tracked share link counts the click and redirects to ${link.path}`);
    }
    const analyticsShare = await call('GET', '/api/creator/analytics', echo.token);
    ok(analyticsShare.status === 200 && analyticsShare.body.totals.shares >= 2 && analyticsShare.body.totals.clicks >= 2, 'creator analytics tracks shares and clicks');
    ok((analyticsShare.body.shares.byChannel.tiktok?.shares || 0) >= 1 && (analyticsShare.body.shares.byChannel.copy?.clicks || 0) >= 1, 'analytics shows shares and clicks by channel');
    const cosmicRow = analyticsShare.body.songs.find((s: any) => s.id === echoSong.id);
    ok(cosmicRow && cosmicRow.shares >= 1 && cosmicRow.clicks >= 1 && cosmicRow.salesCents === 261, 'per-song analytics shows shares, clicks, and store sales');
    const clickRow = dbGet('SELECT shares, clicks FROM share_links WHERE code = ?', shareSong.body.code);
    ok(clickRow.shares === 1 && clickRow.clicks === 1, 'share link row records one share and one click');

    const votesBeforePromo = dbGet('SELECT votes_total FROM songs WHERE id = ?', echoSong.id).votes_total;
    const promoDecline = await call('POST', '/api/promotions', echo.token, { targetType: 'song', songId: echoSong.id, package: 'prime_time', cardNumber: CARD_DECLINE });
    ok(promoDecline.status === 402, 'declined card blocks song promotion');
    const promoOther = await call('POST', '/api/promotions', nova.token, { targetType: 'song', songId: echoSong.id, package: 'feature_24h', cardNumber: CARD_OK });
    ok(promoOther.status === 403, 'only the song owner can promote the song');
    const promoOk = await call('POST', '/api/promotions', echo.token, { targetType: 'song', songId: echoSong.id, package: 'prime_time', cardNumber: CARD_OK });
    ok(promoOk.status === 201 && promoOk.body.payment.purpose === 'promotion' && promoOk.body.payment.amountCents === 1499 && promoOk.body.primeTime === true && /^SBS-T/.test(promoOk.body.receiptCode || ''), 'artist pays to promote a song for featured placement in test mode');
    const promoDetail = await call('GET', `/api/songs/${echoSong.id}`, fan.token);
    ok(promoDetail.body.song.isPromoted === true && promoDetail.body.song.primeTime === true, 'promoted song is flagged as featured Prime Time');
    const promoHours = (new Date(promoDetail.body.song.promotedUntil).getTime() - Date.now()) / 3600_000;
    ok(promoHours > 71 && promoHours < 73, 'song promotion lasts about 72 hours');
    const promotedList = await call('GET', '/api/promotions/featured');
    ok(promotedList.body.songs.some((s: any) => s.id === echoSong.id && s.primeTime === true), 'promoted song appears in the homepage featured songs');
    const sponsorSong = dbGet('SELECT * FROM sponsors WHERE payment_id = ?', promoOk.body.payment.id);
    ok(sponsorSong && sponsorSong.song_id === echoSong.id && sponsorSong.slot_type === 'song_prime_time' && sponsorSong.status === 'active', 'song promotion is recorded in the featured slot table');
    const votesAfterPromo = dbGet('SELECT votes_total FROM songs WHERE id = ?', echoSong.id).votes_total;
    ok(votesAfterPromo === votesBeforePromo, 'promotion never adds votes or changes wins');
    const promoRefundReq = await call('POST', `/api/wallet/payments/${promoOk.body.payment.id}/refund`, echo.token, { reason: 'Test refund for song promotion.' });
    ok(promoRefundReq.status === 201, 'song promotion refund can be requested from the wallet');
    const promoRefund = await call('POST', `/api/admin/money/refunds/${promoRefundReq.body.refund.id}/resolve`, admin.token, { action: 'approve' });
    ok(promoRefund.status === 200 && promoRefund.body.refund.status === 'approved', 'admin approves the song promotion refund');
    const promoAfterRefund = await call('GET', `/api/songs/${echoSong.id}`, fan.token);
    ok(promoAfterRefund.body.song.isPromoted === false && promoAfterRefund.body.song.primeTime === false, 'approved promotion refund removes the featured placement');

    // Every payment in this test run used the test provider.
    const providers = dbAll<{ p: string }>("SELECT DISTINCT provider AS p FROM payments");
    ok(providers.length === 1 && providers[0].p === 'test', 'every payment stayed in test mode (provider = test)');
    const liveProviders = dbGet<{ c: number }>("SELECT COUNT(*) AS c FROM payments WHERE provider != 'test'").c;
    ok(liveProviders === 0, 'no real payment provider was used');

    console.log(`\nStage 3 API checks passed: ${passed}`);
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
  console.error('\nStage 3 test failed:', err?.message || err);
  process.exit(1);
});
