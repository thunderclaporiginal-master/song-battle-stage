/**
 * Focused test for the live-money fairness fixes (isolated DB, port 3198).
 * Covers: card fee off the top on tips, 7-day payout hold, refund = amount minus card fee,
 * and creator wallet going negative on a tip refund after the creator withdrew the money.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const PORT = 3198;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.resolve('data-money-fixes-test');
const DB_PATH = path.join(DATA_DIR, 'test.db');
const UPLOAD_DIR = path.resolve('uploads-money-fixes-test');
const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  PORT: String(PORT),
  SBS_DATA_DIR: DATA_DIR,
  SBS_DB_PATH: DB_PATH,
  SBS_UPLOAD_DIR: UPLOAD_DIR,
  JWT_SECRET: 'money-fixes-test-secret',
  APP_URL: BASE,
  SBS_DISABLE_DAILY: '1',
};
delete ENV.SBS_PAYOUT_HOLD_DAYS;

const CARD_OK = '4242 4242 4242 4242';
let passed = 0;
function ok(cond: unknown, label: string, extra?: unknown): asserts cond {
  if (!cond) {
    console.error(`FAIL  ${label}`, extra ?? '');
    throw new Error(`Assertion failed: ${label}`);
  }
  passed += 1;
  console.log(`PASS  ${label}`);
}

async function call(method: string, url: string, token?: string, body?: any): Promise<{ status: number; body: any; raw: string }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload: any = body;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + url, { method, headers, body: payload });
  const raw = await res.text();
  let data: any = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  return { status: res.status, body: data, raw };
}

function dbGet<T = any>(sql: string, ...params: any[]): T {
  const d = new Database(DB_PATH, { readonly: true });
  try { return d.prepare(sql).get(...params) as T; } finally { d.close(); }
}
function dbRun(sql: string, ...params: any[]): void {
  const d = new Database(DB_PATH);
  try { d.prepare(sql).run(...params); } finally { d.close(); }
}

async function waitForHealth(): Promise<void> {
  for (let i = 0; i < 80; i++) {
    try { const res = await fetch(`${BASE}/api/health`); if (res.ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test server did not start.');
}

async function loginAny(email: string): Promise<any> {
  const tries: string[] = [];
  for (const pw of ['Admin123!', 'Creator123!', 'Creator12345!', 'Fan12345!']) {
    const res = await call('POST', '/api/auth/login', undefined, { email, password: pw });
    if (res.status === 200) return res.body;
    tries.push(`${pw}:${res.status}:${res.raw.slice(0, 80)}`);
  }
  throw new Error(`Login failed for ${email} ${tries.join(' | ')}`);
}

async function main(): Promise<void> {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  console.log('Seeding isolated money-fixes test database...');
  execFileSync('npx', ['tsx', 'server/seed.ts', '--reset'], { env: ENV, stdio: 'ignore' });
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout?.on('data', (d) => { serverLog += String(d); });
  server.stderr?.on('data', (d) => { serverLog += String(d); });
  try {
    await waitForHealth();
    const admin = await loginAny('admin@stage.test');
    const fan = await loginAny('fan1@stage.test');

    // Pick a seeded live battle and the creator of Song A.
    const battle = dbGet(
      "SELECT b.id, b.song_a_id AS songId, s.creator_id AS creatorId FROM battles b JOIN songs s ON s.id = b.song_a_id WHERE b.status = 'live' AND s.creator_id IS NOT NULL ORDER BY b.id LIMIT 1",
    );
    ok(!!battle, 'seed has a live battle to tip in');
    const creatorEmail = dbGet('SELECT email FROM users WHERE id = ?', battle.creatorId).email;
    const creator = await loginAny(creatorEmail);
    const creatorToken = creator.token;

    // Old seed earnings are older than the hold window. The new tip will not be.
    dbRun("UPDATE ledger SET created_at = '2020-01-01T00:00:00.000Z' WHERE user_id = ?", battle.creatorId);

    const w0 = (await call('GET', '/api/wallet', creatorToken)).body;
    ok(w0.summary.payoutHoldDays === 7, 'wallet shows the 7-day payout hold');

    // $50.00 tip: card fee $1.75 off the top, then 90/10 of the $48.25 left.
    const tip = await call('POST', `/api/battles/${battle.id}/tips`, fan.token, { songId: battle.songId, amountCents: 5000, cardNumber: CARD_OK });
    ok(tip.status === 201, 'fan sends a $50.00 tip in test mode', tip.body);
    ok(tip.body.processorFeeCents === 175 && tip.body.netCents === 4343 && tip.body.platformFeeCents === 482, 'tip split: $1.75 card fee, $43.43 to the artist, $4.82 to the platform', tip.body);
    ok(tip.body.processorFeeCents + tip.body.netCents + tip.body.platformFeeCents === 5000, 'tip shares add up to the full payment');
    const payRow = dbGet('SELECT * FROM payments WHERE id = ?', tip.body.payment.id);
    ok(payRow.platform_fee_cents === 482 && payRow.processor_fee_cents === 175, 'payment row stores the card fee and the true platform cut');
    const feeLedger = dbGet("SELECT * FROM ledger WHERE kind = 'platform_fee' AND ref_type = 'payment' AND ref_id = ?", tip.body.payment.id);
    ok(feeLedger && feeLedger.amount_cents === 482, 'platform ledger records the net platform cut');

    const w1 = (await call('GET', '/api/wallet', creatorToken)).body;
    ok(w1.balanceCents === w0.balanceCents + 4343, 'creator wallet adds the net tip');
    ok(w1.summary.pendingHoldCents >= 4343, 'new tip is on hold');
    ok(w1.availableCents === Math.max(0, w1.balanceCents - w1.summary.pendingHoldCents), 'available balance = wallet minus hold');

    const heldReq = await call('POST', '/api/wallet/payouts', creatorToken, { amountCents: w1.balanceCents, method: 'bank_test', destination: 'Test bank •••• 4242' });
    ok(heldReq.status === 400 && /7-day hold/.test(heldReq.body.error), 'payout of held tip money is blocked with a plain hold message', heldReq.body);
    ok(w1.balanceCents >= 1000, 'test creator has enough balance for payout checks');

    // Creator withdraws everything once the hold has passed.
    dbRun("UPDATE ledger SET created_at = '2020-01-01T00:00:00.000Z' WHERE user_id = ?", battle.creatorId);
    const w2 = (await call('GET', '/api/wallet', creatorToken)).body;
    ok(w2.summary.pendingHoldCents === 0 && w2.availableCents === w1.balanceCents, 'after the hold window all money is available');
    const fullPayout = await call('POST', '/api/wallet/payouts', creatorToken, { amountCents: w1.balanceCents, method: 'bank_test', destination: 'Test bank •••• 4242' });
    ok(fullPayout.status === 201 && fullPayout.body.wallet.balanceCents === 0, 'creator withdraws the whole wallet in test mode', fullPayout.body);

    // Fan asks for a refund. Refunds return the full payment; the platform absorbs the $1.75 card fee.
    const refundReq = await call('POST', `/api/wallet/payments/${tip.body.payment.id}/refund`, fan.token, { reason: 'Tip sent by mistake.' });
    ok(refundReq.status === 201 && refundReq.body.refund.amountCents === 5000 && /full \$50\.00/.test(refundReq.body.message), 'refund request is the full $50.00; no card fee is taken from the fan', refundReq.body);
    const refundOk = await call('POST', `/api/admin/money/refunds/${refundReq.body.refund.id}/resolve`, admin.token, { action: 'approve' });
    ok(refundOk.status === 200 && refundOk.body.refund.status === 'approved', 'admin approves the refund');

    const w3 = (await call('GET', '/api/wallet', creatorToken)).body;
    ok(w3.balanceCents === -4343, 'creator wallet goes negative for the full artist share the platform did not keep', w3.balanceCents);
    ok(w3.ledger.some((l: any) => l.kind === 'tip_refund' && l.amountCents === -4343), 'creator ledger shows the full clawback');
    const feeBack = dbGet("SELECT * FROM ledger WHERE kind = 'platform_fee_refund' AND ref_type = 'refund' AND ref_id = ?", refundReq.body.refund.id);
    ok(feeBack && feeBack.amount_cents === -482, 'platform reverses its own cut only');
    const fanBack = dbGet("SELECT * FROM ledger WHERE kind = 'refund' AND ref_type = 'refund' AND ref_id = ?", refundReq.body.refund.id);
    const cardFeeBack = dbGet("SELECT * FROM ledger WHERE kind = 'processor_fee' AND ref_type = 'refund' AND ref_id = ?", refundReq.body.refund.id);
    ok(fanBack && fanBack.amount_cents === 5000, 'fan gets the full $50.00 refund in the ledger');
    ok(cardFeeBack && cardFeeBack.amount_cents === -175, 'platform absorbs the $1.75 card fee on the refund');
    ok(fanBack.amount_cents === 4343 - feeBack.amount_cents - cardFeeBack.amount_cents, 'refund balances: creator clawback $43.43 + platform cut $4.82 + card fee $1.75 = full $50.00 refund');

    const negPayout = await call('POST', '/api/wallet/payouts', creatorToken, { amountCents: 1000, method: 'bank_test', destination: 'Test bank •••• 4242' });
    ok(negPayout.status === 400, 'a negative wallet cannot request a payout');

    // Next tip pays back the debt first.
    const tip2 = await call('POST', `/api/battles/${battle.id}/tips`, fan.token, { songId: battle.songId, amountCents: 200, cardNumber: CARD_OK });
    ok(tip2.status === 201 && tip2.body.netCents === 148, 'second $2.00 tip nets $1.48 after the $0.36 card fee', tip2.body);
    const w4 = (await call('GET', '/api/wallet', creatorToken)).body;
    ok(w4.balanceCents === -4343 + 148, 'future tip earnings repay the negative wallet', w4.balanceCents);
    const negPayout2 = await call('POST', '/api/wallet/payouts', creatorToken, { amountCents: 1000, method: 'bank_test', destination: 'Test bank •••• 4242' });
    ok(negPayout2.status === 400, 'wallet still in debt cannot request a payout');

    console.log(`\nMoney fixes checks passed: ${passed}`);
  } catch (err) {
    if (process.env.DEBUG_TEST) console.log(serverLog);
    throw err;
  } finally {
    if (!server.killed) server.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 600));
    if (server.exitCode === null) server.kill('SIGKILL');
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\nMoney fixes test failed:', err?.message || err);
  process.exit(1);
});
