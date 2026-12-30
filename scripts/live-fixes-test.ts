/**
 * Focused test for the live fixes:
 * - zero-vote regular battle refunds (paid card + free credit)
 * - tournament prize payout under $10 after the 7-day hold
 * - Stripe webhook duplicate delivery counted once
 * - live site with no Stripe key turns paid purchases off (no test-card fallback)
 * - deleted accounts hidden from profile and leaderboards
 * - database + uploads backup bundles
 * Uses isolated test folders and never touches live data.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import jwt from 'jsonwebtoken';
import Stripe from 'stripe';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.join(ROOT, 'data-livefix-test');
const DB_PATH = path.join(DATA_DIR, 'test.db');
const UPLOAD_DIR = path.join(ROOT, 'uploads-livefix-test');
const PORT = 3196;
const PORT2 = 3195;
const BASE = `http://127.0.0.1:${PORT}`;
const BASE2 = `http://127.0.0.1:${PORT2}`;
const JWT_SECRET = 'livefix-test-secret';
const FAKE_KEY = 'sk_test_livefix_only_not_real';
const WEBHOOK_SECRET = 'whsec_livefix_only_not_real';
const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  PORT: String(PORT),
  SBS_DATA_DIR: DATA_DIR,
  SBS_DB_PATH: DB_PATH,
  SBS_UPLOAD_DIR: UPLOAD_DIR,
  JWT_SECRET,
  APP_URL: BASE,
  RESEND_API_KEY: '',
  STRIPE_SECRET_KEY: FAKE_KEY,
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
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

const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();

async function waitHealth(base: string): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Test server did not start: ${base}`);
}

async function call(base: string, method: string, url: string, token?: string, body?: any): Promise<{ status: number; body: any; raw: string }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload: any = body;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(base + url, { method, headers, body: payload });
  const raw = await res.text();
  let data: any = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = raw;
  }
  return { status: res.status, body: data, raw };
}

function startServer(env: NodeJS.ProcessEnv): { server: ChildProcess; log: () => string } {
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout?.on('data', (d) => (log += String(d)));
  server.stderr?.on('data', (d) => (log += String(d)));
  return { server, log: () => log };
}

async function stopServer(server: ChildProcess): Promise<void> {
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
}

async function main(): Promise<void> {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  console.log('Seeding isolated live-fixes test database...');
  execFileSync('npx', ['tsx', 'server/seed.ts', '--reset'], { cwd: ROOT, env: ENV, stdio: 'ignore' });
  const db = new Database(DB_PATH);
  db.pragma('busy_timeout = 5000');

  const admin = db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get() as any;
  const creators = db.prepare("SELECT * FROM users WHERE role = 'creator' AND suspended = 0 ORDER BY id").all() as any[];
  const fans = db.prepare("SELECT * FROM users WHERE role = 'fan' AND suspended = 0 ORDER BY id").all() as any[];
  ok(!!admin && creators.length >= 3 && fans.length >= 2, 'seed has admin, creators and fans');
  const tokenFor = (u: any) => jwt.sign({ sub: String(u.id) }, JWT_SECRET, { expiresIn: '30d' });

  const activeSongs = db
    .prepare(
      `SELECT s.* FROM songs s JOIN users u ON u.id = s.creator_id
       WHERE s.status = 'active' AND u.role = 'creator' AND u.suspended = 0
       AND s.id NOT IN (SELECT song_a_id FROM battles WHERE status = 'live' UNION SELECT song_b_id FROM battles WHERE status = 'live')
       ORDER BY s.id`,
    )
    .all() as any[];
  const byCreator = new Map<number, any>();
  for (const s of activeSongs) if (!byCreator.has(s.creator_id)) byCreator.set(s.creator_id, s);
  const songPairs = [...byCreator.values()];
  ok(songPairs.length >= 3, 'seed has active songs from three creators');
  const [songA, songB, songC] = songPairs;

  const main = startServer(ENV);
  let liveSite: { server: ChildProcess; log: () => string } | null = null;

  try {
    await waitHealth(BASE);

    // ---------- 1. Zero-vote regular battle: paid entries refunded ----------
    console.log('\nZero-vote regular battle refunds...');
    const battleInfo = db
      .prepare(
        `INSERT INTO battles (song_a_id, song_b_id, mode, title, status, starts_at, ends_at, created_at)
         VALUES (?, ?, 'quick', ?, 'live', ?, ?, ?)`,
      )
      .run(songA.id, songB.id, 'Zero vote regular battle', iso(-600000), iso(-1000), iso(-600000));
    const battleId = Number(battleInfo.lastInsertRowid);
    const insertEntry = (userId: number, amount: number, meta: Record<string, any>, receipt: string) =>
      db
        .prepare(
          `INSERT INTO payments (user_id, purpose, amount_cents, platform_fee_cents, processor_fee_cents, status, provider, meta, receipt_code, created_at, paid_at)
           VALUES (?, 'battle_entry', ?, ?, 0, 'paid', 'test', ?, ?, ?, ?)`,
        )
        .run(userId, amount, amount, JSON.stringify(meta), receipt, iso(-500000), iso(-500000));
    const paidA = Number(insertEntry(songA.creator_id, 500, { stage: 'matched', battleId, summary: 'Battle entry A' }, 'TEST-ZV-A').lastInsertRowid);
    const paidB = Number(insertEntry(songB.creator_id, 500, { stage: 'matched', battleId, summary: 'Battle entry B' }, 'TEST-ZV-B').lastInsertRowid);

    const triggered = await call(BASE, 'GET', `/api/battles/${battleId}`);
    ok(triggered.status === 200, 'zero-vote battle loads');
    const battleAfter = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as any;
    ok(battleAfter.status === 'finished' && !battleAfter.winner_song_id, 'zero-vote battle finishes with no winner');
    for (const [label, paymentId, creatorId] of [
      ['creator A', paidA, songA.creator_id],
      ['creator B', paidB, songB.creator_id],
    ] as Array<[string, number, number]>) {
      const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as any;
      const refund = db.prepare('SELECT * FROM refunds WHERE payment_id = ?').get(paymentId) as any;
      ok(payment.status === 'refunded', `${label} paid entry is marked refunded`);
      ok(refund && refund.amount_cents === 500 && refund.status === 'approved' && /no valid votes/i.test(refund.reason), `${label} gets a $5.00 automatic refund`);
      const refundedNotice = db.prepare("SELECT * FROM notifications WHERE user_id = ? AND kind = 'refund_update' ORDER BY id DESC LIMIT 1").get(creatorId) as any;
      ok(refundedNotice && /refunded/i.test(refundedNotice.title) && /5\.00/.test(refundedNotice.body), `${label} gets a refund notice`);
    }

    // ---------- 2. Zero-vote regular battle: free battle credit returned ----------
    const freeBattleInfo = db
      .prepare(
        `INSERT INTO battles (song_a_id, song_b_id, mode, title, status, starts_at, ends_at, created_at)
         VALUES (?, ?, 'quick', ?, 'live', ?, ?, ?)`,
      )
      .run(songC.id, songB.id, 'Zero vote free battle', iso(-600000), iso(-1000), iso(-600000));
    const freeBattleId = Number(freeBattleInfo.lastInsertRowid);
    const freePaid = Number(
      insertEntry(songC.creator_id, 0, { freeBattle: true, stage: 'matched', battleId: freeBattleId, summary: 'Free first battle' }, 'TEST-ZV-FREE').lastInsertRowid,
    );
    await call(BASE, 'GET', `/api/battles/${freeBattleId}`);
    const freePayment = db.prepare('SELECT * FROM payments WHERE id = ?').get(freePaid) as any;
    const freeMeta = JSON.parse(freePayment.meta);
    ok(freePayment.status === 'paid' && freeMeta.stage === 'cancelled', 'free first battle credit is returned after a zero-vote battle');
    const freeNotice = db.prepare("SELECT * FROM notifications WHERE user_id = ? AND kind = 'refund_update' ORDER BY id DESC LIMIT 1").get(songC.creator_id) as any;
    ok(freeNotice && /free first battle is back/i.test(freeNotice.title), 'free battle credit return sends a notice');

    // ---------- 3. Tournament prize payout under $10 after the hold ----------
    console.log('\nSmall tournament prize payout after hold...');
    const payoutUser = creators.find((c) => c.id !== songA.creator_id && c.id !== songB.creator_id) || creators[0];
    const payoutToken = tokenFor(payoutUser);
    db.prepare("UPDATE users SET wallet_cents = 300, birthdate = COALESCE(birthdate, '1990-01-01') WHERE id = ?").run(payoutUser.id);
    db.prepare("DELETE FROM ledger WHERE user_id = ? AND kind IN ('prize', 'tip', 'sale', 'room_payout')").run(payoutUser.id);
    db.prepare('DELETE FROM payouts WHERE user_id = ?').run(payoutUser.id);
    db.prepare(
      "INSERT INTO ledger (user_id, kind, amount_cents, description, ref_type, ref_id, created_at) VALUES (?, 'prize', 300, 'Old tournament prize', 'tournament', NULL, ?)",
    ).run(payoutUser.id, iso(-8 * 86400_000));
    const walletBefore = await call(BASE, 'GET', '/api/wallet', payoutToken);
    ok(walletBefore.status === 200 && walletBefore.body.summary?.maturedPrizeCents === 300, 'wallet shows the matured tournament prize');
    const smallPrizePayout = await call(BASE, 'POST', '/api/wallet/payouts', payoutToken, {
      amountCents: 300,
      method: 'bank_test',
      destination: 'Test bank •••• 4242',
    });
    ok(smallPrizePayout.status === 201 && smallPrizePayout.body.payout?.amountCents === 300, 'a $3.00 tournament prize can be withdrawn after the 7-day hold');
    const walletAfter = db.prepare('SELECT wallet_cents FROM users WHERE id = ?').get(payoutUser.id) as any;
    ok(walletAfter.wallet_cents === 0, 'wallet is debited for the $3.00 payout');

    // Same amount from an old tip does not get the waiver.
    db.prepare('UPDATE users SET wallet_cents = 300 WHERE id = ?').run(payoutUser.id);
    db.prepare("DELETE FROM ledger WHERE user_id = ? AND kind IN ('prize', 'tip', 'sale', 'room_payout')").run(payoutUser.id);
    db.prepare('DELETE FROM payouts WHERE user_id = ?').run(payoutUser.id);
    db.prepare(
      "INSERT INTO ledger (user_id, kind, amount_cents, description, ref_type, ref_id, created_at) VALUES (?, 'tip', 300, 'Old tip', 'battle', NULL, ?)",
    ).run(payoutUser.id, iso(-8 * 86400_000));
    const smallTipPayout = await call(BASE, 'POST', '/api/wallet/payouts', payoutToken, {
      amountCents: 300,
      method: 'bank_test',
      destination: 'Test bank •••• 4242',
    });
    ok(smallTipPayout.status === 400 && /minimum payout/i.test(smallTipPayout.raw), 'a $3.00 tip payout still needs the $10.00 minimum');

    // Fresh prize inside the 7-day hold cannot be withdrawn early.
    db.prepare('UPDATE users SET wallet_cents = 300 WHERE id = ?').run(payoutUser.id);
    db.prepare("DELETE FROM ledger WHERE user_id = ? AND kind IN ('prize', 'tip', 'sale', 'room_payout')").run(payoutUser.id);
    db.prepare('DELETE FROM payouts WHERE user_id = ?').run(payoutUser.id);
    db.prepare(
      "INSERT INTO ledger (user_id, kind, amount_cents, description, ref_type, ref_id, created_at) VALUES (?, 'prize', 300, 'Fresh tournament prize', 'tournament', NULL, ?)",
    ).run(payoutUser.id, iso(-86400_000));
    const earlyPrize = await call(BASE, 'POST', '/api/wallet/payouts', payoutToken, {
      amountCents: 300,
      method: 'bank_test',
      destination: 'Test bank •••• 4242',
    });
    ok(earlyPrize.status === 400, 'a tournament prize still inside the 7-day hold cannot be withdrawn early');

    // ---------- 4. Duplicate Stripe invoice.paid is counted once ----------
    console.log('\nStripe renewal dedupe...');
    const subUser = creators.find((c) => c.id !== payoutUser.id) || creators[0];
    const baseRenews = iso(86400_000);
    db.prepare("UPDATE users SET plan = 'pro', plan_renews_at = ?, stripe_sub_pro = 'sub_livefix_dup' WHERE id = ?").run(baseRenews, subUser.id);
    const sendInvoice = async (eventId: string) => {
      const payload = JSON.stringify({
        id: eventId,
        object: 'event',
        type: 'invoice.paid',
        data: {
          object: {
            id: 'in_livefix_dup',
            object: 'invoice',
            subscription: 'sub_livefix_dup',
            billing_reason: 'subscription_cycle',
            amount_paid: 999,
          },
        },
      });
      const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
      const res = await fetch(`${BASE}/api/stripe/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'stripe-signature': signature },
        body: payload,
      });
      return { status: res.status, body: await res.json() };
    };
    const firstInvoice = await sendInvoice('evt_livefix_inv_1');
    ok(firstInvoice.status === 200 && (firstInvoice.body as any).received === true, 'first invoice.paid webhook is accepted');
    const afterFirst = db.prepare('SELECT plan_renews_at FROM users WHERE id = ?').get(subUser.id) as any;
    const renewalPayments = () =>
      (db.prepare("SELECT * FROM payments WHERE user_id = ? AND purpose = 'creator_pro' AND provider = 'stripe'").all(subUser.id) as any[]).filter(
        (p) => JSON.parse(p.meta || '{}').renewal === true && JSON.parse(p.meta || '{}').stripeRef === 'in_livefix_dup',
      ).length;
    ok(renewalPayments() === 1, 'first renewal creates one renewal payment');
    ok(afterFirst.plan_renews_at > baseRenews, 'first renewal extends access');
    await sendInvoice('evt_livefix_inv_1');
    await sendInvoice('evt_livefix_inv_2');
    const afterDup = db.prepare('SELECT plan_renews_at FROM users WHERE id = ?').get(subUser.id) as any;
    ok(renewalPayments() === 1, 'duplicate invoice.paid events do not add another renewal payment');
    ok(afterDup.plan_renews_at === afterFirst.plan_renews_at, 'duplicate invoice.paid events do not extend access again');
    const eventRows = db.prepare("SELECT event_id FROM stripe_events WHERE event_id IN ('evt_livefix_inv_1', 'evt_livefix_inv_2') ORDER BY event_id").all() as any[];
    ok(eventRows.length === 2, 'processed Stripe event ids are recorded');

    // ---------- 5. Deleted accounts are hidden ----------
    console.log('\nDeleted account visibility...');
    const deletedFan = fans[0];
    db.prepare(
      `UPDATE users SET name = 'Deleted account', handle = ?, email = ?, role = 'fan', suspended = 1,
        suspended_reason = 'Account deleted by admin.', voter_points = 500, best_ear_total = 10, best_ear_points = 150
       WHERE id = ?`,
    ).run(`deleted_${deletedFan.id}`, `deleted-${deletedFan.id}-test@deleted.invalid`, deletedFan.id);
    const deletedProfile = await call(BASE, 'GET', `/api/users/${deletedFan.id}`);
    ok(deletedProfile.status === 404, '/api/users/:id returns 404 for a deleted account');
    const boards = await call(BASE, 'GET', '/api/leaderboards');
    ok(boards.status === 200, 'leaderboards load');
    const boardText = JSON.stringify(boards.body);
    ok(!boardText.includes('Deleted account') && !boardText.includes(`deleted_${deletedFan.id}`) && !boardText.includes(`"userId":${deletedFan.id}`), 'deleted account is hidden from every leaderboard');

    // ---------- 6. Live site with missing Stripe key turns purchases off ----------
    console.log('\nLive site with missing Stripe key...');
    await stopServer(main.server);
    const liveEnv: NodeJS.ProcessEnv = {
      ...ENV,
      PORT: String(PORT2),
      APP_URL: BASE2,
      STRIPE_SECRET_KEY: '',
      STRIPE_WEBHOOK_SECRET: '',
      SBS_LIVE_SITE: '1',
    };
    liveSite = startServer(liveEnv);
    await waitHealth(BASE2);
    const health = await call(BASE2, 'GET', '/api/health');
    ok(health.status === 200 && health.body.paymentMode === 'live', 'live site stays in live payment mode without a Stripe key');
    ok(health.body.stripeMode === 'disabled', 'health reports Stripe disabled when the live key is missing');
    const pricing = await call(BASE2, 'GET', '/api/pricing');
    ok(pricing.body.paymentMode === 'live', 'pricing does not advertise test-card mode on the live site');
    const liveFan = fans[1] || fans[0];
    const fanPaymentsBefore = (db.prepare("SELECT COUNT(*) AS c FROM payments WHERE user_id = ? AND purpose = 'fan_pass'").get(liveFan.id) as any).c;
    const buyAgain = await call(BASE2, 'POST', '/api/fan-pass/subscribe', tokenFor(liveFan), { cardNumber: '4242 4242 4242 4242' });
    ok(buyAgain.status === 503 && /temporarily unavailable/i.test(buyAgain.raw), 'paid purchase is turned off with a clear message');
    const fanPaymentsAfter = (db.prepare("SELECT COUNT(*) AS c FROM payments WHERE user_id = ? AND purpose = 'fan_pass'").get(liveFan.id) as any).c;
    ok(fanPaymentsAfter === fanPaymentsBefore, 'no test-card payment row is created on the live site');
    await stopServer(liveSite.server);
    liveSite = null;

    // ---------- 7. Database + uploads backup bundle ----------
    console.log('\nDatabase and uploads backup...');
    const backupDir = path.join(ROOT, 'data-livefix-backup-test');
    const backupUploads = path.join(ROOT, 'uploads-livefix-backup-test');
    fs.rmSync(backupDir, { recursive: true, force: true });
    fs.rmSync(backupUploads, { recursive: true, force: true });
    fs.mkdirSync(path.join(backupUploads, 'audio'), { recursive: true });
    fs.mkdirSync(path.join(backupUploads, 'covers'), { recursive: true });
    fs.mkdirSync(path.join(backupUploads, 'share'), { recursive: true });
    fs.writeFileSync(path.join(backupUploads, 'audio', 'song.mp3'), 'fake-audio-bytes');
    fs.writeFileSync(path.join(backupUploads, 'covers', 'cover.png'), 'fake-cover-bytes');
    fs.writeFileSync(path.join(backupUploads, 'share', 'generated.png'), 'skip-this-file');
    process.env.SBS_DATA_DIR = backupDir;
    process.env.SBS_UPLOAD_DIR = backupUploads;
    process.env.SBS_DB_PATH = path.join(backupDir, 'stage.db');
    process.env.SBS_BACKUP_GH_TOKEN = 'test-backup-token';
    const uploadPuts: Array<{ url: string; method: string; body: any }> = [];
    const store = new Map<string, { content: string; sha: string }>();
    let shaCounter = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init: any = {}) => {
      const url = String(input);
      const method = String(init.method || 'GET').toUpperCase();
      const pathPart = new URL(url).pathname.split('/contents/')[1] || '';
      const repoPath = decodeURIComponent(pathPart);
      if (method === 'GET') {
        if (repoPath === 'backups') {
          const rows = [...store.entries()]
            .filter(([k]) => k.startsWith('backups/'))
            .map(([k, v]) => ({ name: k.slice('backups/'.length), type: 'file', size: Buffer.from(v.content, 'base64').length, sha: v.sha }));
          return new Response(JSON.stringify(rows), { status: 200 });
        }
        const row = store.get(repoPath);
        if (!row) return new Response('', { status: 404 });
        return new Response(JSON.stringify({ name: path.basename(repoPath), path: repoPath, sha: row.sha, content: row.content }), { status: 200 });
      }
      const body = JSON.parse(String(init.body || '{}'));
      if (method === 'PUT') {
        const existing = store.get(repoPath);
        if (existing && !body.sha) return new Response('sha required', { status: 422 });
        const sha = `sha-${++shaCounter}`;
        store.set(repoPath, { content: String(body.content || ''), sha });
        uploadPuts.push({ url, method, body });
        return new Response(JSON.stringify({ content: { sha } }), { status: 200 });
      }
      if (method === 'DELETE') {
        const existing = store.get(repoPath);
        if (!existing) return new Response('', { status: 404 });
        if (body.sha !== existing.sha) return new Response('sha mismatch', { status: 422 });
        store.delete(repoPath);
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;
    try {
      const backupMod = await import('../server/backup.ts');
      const full = await backupMod.runFullBackup('test');
      ok(full.ok, 'full backup succeeds with mocked GitHub');
      ok(uploadPuts.some((u) => u.url.includes('/contents/backups/song-face-off-')), 'database backup is uploaded');
      const firstFilePathPuts = uploadPuts.filter((u) => u.url.includes('/contents/uploads/files/'));
      ok(firstFilePathPuts.length === 2, 'first upload backup stores the two upload files');
      ok(!uploadPuts.some((u) => u.url.includes('/contents/uploads/song-face-off-uploads-')), 'upload backup does not upload a full daily archive');
      ok(full.uploads.files === 2 && full.uploads.uploaded === 2, 'uploads backup reports two stored files');
      ok(store.get('uploads/files/audio/song.mp3')?.content === Buffer.from('fake-audio-bytes').toString('base64'), 'uploaded song is stored in the backup');
      ok(store.get('uploads/files/covers/cover.png')?.content === Buffer.from('fake-cover-bytes').toString('base64'), 'uploaded cover is stored in the backup');
      ok(![...store.keys()].some((k) => k.includes('share/')), 'generated share cache is left out of the uploads backup');
      const manifestBody = uploadPuts.find((u) => u.url.includes('/contents/uploads/manifest.json'));
      const manifest = JSON.parse(Buffer.from(manifestBody!.body.content, 'base64').toString('utf8'));
      ok(Object.keys(manifest.files).sort().join(',') === 'audio/song.mp3,covers/cover.png', 'manifest lists the backed up upload files');
      ok(/database backup saved/i.test(full.message) && /upload backup saved/i.test(full.message), 'backup result reports both database and uploads');

      // Second run with no changes: no upload file or manifest commits at all.
      let mark = uploadPuts.length;
      const second = await backupMod.runUploadsBackup('test');
      const secondPuts = uploadPuts.slice(mark);
      ok(second.ok && second.uploaded === 0 && second.deleted === 0 && second.files === 2, 'unchanged upload backup reports no new files');
      ok(secondPuts.length === 0, 'unchanged upload backup makes no new GitHub writes');
      ok(/up to date/i.test(second.message), 'unchanged upload backup says it is up to date');

      // Change one file, add one file, remove one file: only those changes are sent.
      fs.writeFileSync(path.join(backupUploads, 'audio', 'song.mp3'), 'fake-audio-bytes-v2');
      fs.writeFileSync(path.join(backupUploads, 'audio', 'new.mp3'), 'new-audio-bytes');
      fs.rmSync(path.join(backupUploads, 'covers', 'cover.png'));
      mark = uploadPuts.length;
      const third = await backupMod.runUploadsBackup('test');
      const thirdPuts = uploadPuts.slice(mark);
      const thirdPaths = thirdPuts.map((u) => decodeURIComponent(new URL(u.url).pathname.split('/contents/')[1] || '')).sort();
      ok(third.ok && third.uploaded === 2 && third.deleted === 1 && third.files === 2, 'changed upload backup adds changed and new files and removes deleted files');
      ok(thirdPaths.join(',') === 'uploads/files/audio/new.mp3,uploads/files/audio/song.mp3,uploads/manifest.json', 'changed upload backup only writes changed, new, and manifest files');
      ok(store.get('uploads/files/audio/song.mp3')?.content === Buffer.from('fake-audio-bytes-v2').toString('base64'), 'changed song replaces the stored copy');
      ok(!!store.get('uploads/files/audio/new.mp3'), 'new song is added to the backup');
      ok(!store.has('uploads/files/covers/cover.png'), 'removed cover is removed from the backup');
      const listed = await backupMod.listUploadBackups();
      ok(listed.length === 1 && listed[0].files === 2 && listed[0].size > 0, 'admin upload backup list shows the stored file count and size');
    } finally {
      globalThis.fetch = realFetch;
      fs.rmSync(backupDir, { recursive: true, force: true });
      fs.rmSync(backupUploads, { recursive: true, force: true });
    }

    console.log(`\n${passed} live-fix checks passed.`);
  } catch (err) {
    console.error('\nServer log (main):\n', main.log().slice(-3000));
    if (liveSite) console.error('\nServer log (live-site):\n', liveSite.log().slice(-3000));
    throw err;
  } finally {
    if (liveSite) await stopServer(liveSite.server);
    try {
      await stopServer(main.server);
    } catch {
      // already stopped
    }
    db.close();
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
