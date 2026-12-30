/**
 * Feature test for: Called-it score / weekly Best Ear, opt-in battle alerts,
 * post-reveal result cards, weekly themes, tip after reveal, and admin Delete account.
 * Runs against an isolated test database and removes it afterward.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';

const PORT = 3197;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.resolve('data-features-test');
const DB_PATH = path.join(DATA_DIR, 'test.db');
const UPLOAD_DIR = path.resolve('uploads-features-test');
const JWT_SECRET = 'features-test-secret';
const ENV = {
  ...process.env,
  PORT: String(PORT),
  SBS_DATA_DIR: DATA_DIR,
  SBS_DB_PATH: DB_PATH,
  SBS_UPLOAD_DIR: UPLOAD_DIR,
  JWT_SECRET,
  APP_URL: BASE,
  RESEND_API_KEY: '',
  STRIPE_SECRET_KEY: '',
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

interface Reply {
  status: number;
  body: any;
}
async function call(method: string, url: string, token?: string, body?: any): Promise<Reply> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload: any = body;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(BASE + url, { method, headers, body: payload });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, body: data };
}

async function waitForHealth(): Promise<void> {
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test server did not start.');
}

const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
const isAiGroup = (cat: string) => cat === 'AI' || cat === 'Hybrid';

async function main(): Promise<void> {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  console.log('Seeding isolated features test database...');
  execFileSync('npx', ['tsx', 'server/seed.ts', '--reset'], { cwd: path.resolve('.'), env: ENV, stdio: 'ignore' });
  const db = new Database(DB_PATH);

  const admin = db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get() as any;
  const creators = db.prepare("SELECT * FROM users WHERE role = 'creator' AND suspended = 0 ORDER BY id").all() as any[];
  const fans = db.prepare("SELECT * FROM users WHERE role = 'fan' AND suspended = 0 ORDER BY id").all() as any[];
  ok(!!admin && creators.length >= 3 && fans.length >= 5, 'seed has admin, creators and fans');
  const tokenFor = (u: any) => jwt.sign({ sub: String(u.id) }, JWT_SECRET, { expiresIn: '30d' });
  const adminToken = tokenFor(admin);
  const fan1 = fans[0];
  const fan2 = fans[1];
  const fan3 = fans[2];
  const fan4 = fans[3];
  const fan5 = fans[4];
  const nowIsoText = new Date().toISOString();
  const fanDel = fans.find(
    (u) =>
      !(u.fan_pass_until && u.fan_pass_until > nowIsoText) &&
      !(u.store_until && u.store_until > nowIsoText) &&
      !(u.plan === 'pro' && u.plan_renews_at && u.plan_renews_at > nowIsoText) &&
      !u.stripe_sub_pro &&
      !u.stripe_sub_store &&
      !u.stripe_sub_fan,
  ) || fan5;
  const fanToken = (u: any) => tokenFor(u);

  // Pick a same-genre pair from two creators, preferring AI group vs Organic for Best Ear coverage.
  const activeSongs = db
    .prepare(
      `SELECT * FROM songs WHERE status = 'active'
       AND id NOT IN (SELECT song_a_id FROM battles WHERE status = 'live' UNION SELECT song_b_id FROM battles WHERE status = 'live')
       ORDER BY id`,
    )
    .all() as any[];
  let pair: any[] = [];
  let pairGenre = '';
  for (const a of activeSongs) {
    const b = activeSongs.find(
      (s) => s.id !== a.id && s.creator_id !== a.creator_id && s.genre === a.genre && isAiGroup(s.category) !== isAiGroup(a.category),
    );
    if (b) {
      pair = [a, b];
      pairGenre = a.genre;
      break;
    }
  }
  if (!pair.length) throw new Error('Need two active same-genre songs from different creators.');
  const [song1, song2] = pair;
  const creator1 = creators.find((c) => c.id === song1.creator_id)!;
  const creator2 = creators.find((c) => c.id === song2.creator_id)!;
  ok(!!creator1 && !!creator2, 'picked two creators in the same genre');

  // Extra songs from other creators for a live battle used by alerts and delete checks.
  const extra1 = activeSongs.find((s) => s.id !== song1.id && s.id !== song2.id && s.creator_id !== creator1.id && s.creator_id !== creator2.id)!;
  const creator3 = creators.find((c) => c.id === extra1.creator_id)!;
  const extra2 = activeSongs.find((s) => s.id !== extra1.id && s.creator_id !== extra1.creator_id && s.creator_id !== creator1.id)!;
  ok(!!extra1 && !!extra2 && !!creator3, 'picked extra songs for a second live battle');

  console.log('Starting features test server...');
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout?.on('data', (d) => (serverLog += String(d)));
  server.stderr?.on('data', (d) => (serverLog += String(d)));
  let stopped = false;
  const stopServer = async () => {
    if (stopped) return;
    stopped = true;
    server.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));
  };

  try {
    await waitForHealth();

    // ---------- 4. Weekly themes ----------
    const noTheme = await call('GET', '/api/themes/current');
    ok(noTheme.status === 200 && noTheme.body.theme === null, 'no theme before admin sets one');
    const setTheme = await call('POST', '/api/admin/themes', adminToken, { title: 'Throwback Week', description: 'Songs that bring back a favorite era.' });
    ok(setTheme.status === 200 && setTheme.body.theme?.title === 'Throwback Week', 'admin sets the weekly theme');
    const themeKey = setTheme.body.theme.key;
    const pubTheme = await call('GET', '/api/themes/current');
    ok(pubTheme.status === 200 && pubTheme.body.theme.title === 'Throwback Week' && pubTheme.body.theme.description.includes('favorite era'), 'logged out: public theme shows on Home data');
    const tonight = await call('GET', '/api/calendar/tonight');
    ok(tonight.status === 200 && tonight.body.theme?.title === 'Throwback Week', 'logged out: theme shows in Tonight calendar');
    const badTheme = await call('POST', '/api/admin/themes', adminToken, { title: '' });
    ok(badTheme.status === 400, 'admin theme needs a title');
    const fanThemeSet = await call('POST', '/api/admin/themes', fanToken(fan1), { title: 'Hack Week' });
    ok(fanThemeSet.status === 403, 'fan cannot set the weekly theme');
    const badTag = await call('POST', '/api/matchmaking/enter', tokenFor(creator1), { songId: song1.id, mode: 'quick', themeKey: '1999-01-04', cardNumber: '4242 4242 4242 4242' });
    ok(badTag.status === 409, 'creator cannot tag an old theme', badTag.body);

    // Creator tags a song for the theme when entering a battle.
    const enterOne = await call('POST', '/api/matchmaking/enter', tokenFor(creator1), {
      songId: song1.id,
      mode: 'quick',
      themeKey,
      cardNumber: '4242 4242 4242 4242',
    });
    ok(enterOne.status === 200 && enterOne.body.status === 'waiting', 'first creator waits in the queue with the theme tag', enterOne.body);
    const enterTwo = await call('POST', '/api/matchmaking/enter', tokenFor(creator2), {
      songId: song2.id,
      mode: 'quick',
      themeKey,
      cardNumber: '4242 4242 4242 4242',
    });
    ok((enterTwo.status === 201 || enterTwo.status === 200) && enterTwo.body.battle?.id, 'creator enters a themed battle', enterTwo.body);
    const battleId = enterTwo.body.battle.id;
    const battleRow = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as any;
    ok(battleRow.theme_key === themeKey && battleRow.theme_title === 'Throwback Week', 'battle stores the week theme snapshot');
    ok(enterTwo.body.battle.theme?.title === 'Throwback Week', 'battle detail shows theme title');
    const A = battleRow.song_a_id;
    const B = battleRow.song_b_id;
    const ownerA = db.prepare('SELECT creator_id FROM songs WHERE id = ?').get(A) as any;
    const ownerB = db.prepare('SELECT creator_id FROM songs WHERE id = ?').get(B) as any;

    // ---------- 3. Result cards refused before reveal ----------
    const preFan = await call('GET', `/api/battles/${battleId}/result-card?kind=fan`, fanToken(fan1));
    ok(preFan.status === 409, 'server refuses a fan result card before reveal');
    const preCreator = await call('GET', `/api/battles/${battleId}/result-card?kind=creator`, tokenFor(creator1));
    ok(preCreator.status === 409, 'server refuses a creator result card before reveal');

    // Fan votes and calls. One vote per account per battle.
    const vote = async (fan: any, songId: number) => {
      const res = await call('POST', `/api/battles/${battleId}/vote`, fanToken(fan), { songId, listenedA: 25, listenedB: 25 });
      ok(res.status === 201, `fan ${fan.id} votes`, res.body);
    };
    const predict = async (fan: any, songId: number) => {
      const res = await call('POST', `/api/battles/${battleId}/predict`, fanToken(fan), { songId });
      ok(res.status === 200, `fan ${fan.id} calls the winner`, res.body);
    };
    await predict(fan1, A);
    await vote(fan1, A);
    await predict(fan2, B);
    await vote(fan2, B);
    await predict(fan3, A);
    await vote(fan3, A);
    const dupVote = await call('POST', `/api/battles/${battleId}/vote`, fanToken(fan1), { songId: B, listenedA: 25, listenedB: 25 });
    ok(dupVote.status === 409, 'one vote per account per battle stays enforced');

    // Hide names before reveal on the live battle.
    const blind = await call('GET', `/api/battles/${battleId}`, fanToken(fan4));
    ok(blind.body.battle.songA.creator === null && blind.body.battle.songA.creatorId === null && blind.body.battle.songB.creator === null, 'blind battle still hides creators before reveal');
    ok(!JSON.stringify(blind.body).includes('Throwback Week Champion'), 'blind battle shows no creator labels or badges');

    // End the battle and reveal.
    db.prepare('UPDATE battles SET ends_at = ? WHERE id = ?').run(iso(-1000), battleId);
    const detailRes = await call('GET', `/api/battles/${battleId}`, fanToken(fan1));
    ok(detailRes.body.battle.status === 'finished' && detailRes.body.battle.winnerSongId === A, 'battle finalizes with voted winner', detailRes.body.battle);
    const finishedBattle = detailRes.body.battle;

    // ---------- 1. Called-it score ----------
    ok(detailRes.body.battle.viewerCall?.called === true, 'fan sees called-it right after reveal');
    const vc = detailRes.body.battle.viewerCall;
    ok(
      vc.correct >= 1 && vc.total >= vc.correct && vc.accuracy === Math.round((vc.correct / vc.total) * 100),
      'fan call accuracy is correct/total and percent',
      vc,
    );
    ok(vc.streak >= 1, 'fan current correct-call streak counted', vc);
    const fan2Detail = await call('GET', `/api/battles/${battleId}`, fanToken(fan2));
    ok(fan2Detail.body.battle.viewerCall?.called === false && fan2Detail.body.battle.viewerCall.streak === 0, 'missed call resets the current streak');
    const fan1Profile = await call('GET', `/api/users/${fan1.id}`, fanToken(fan1));
    const rw = fan1Profile.body.profile.rewards;
    ok(
      rw.callStreak >= 1 && rw.correctCalls >= 1 && rw.predictionsTotal >= rw.correctCalls && rw.accuracy === Math.round((rw.correctCalls / rw.predictionsTotal) * 100),
      'fan profile shows call accuracy and streak',
      rw,
    );

    // Weekly + all-time Best Ear boards.
    const boards = await call('GET', '/api/leaderboards?limit=20', fanToken(fan1));
    ok(boards.status === 200 && Array.isArray(boards.body.bestEars) && Array.isArray(boards.body.bestEarsWeekly), 'leaderboards return all-time and weekly Best Ear boards');
    ok(boards.body.bestEarWeek?.resetsLabel === 'Monday 12:00 AM Central', 'Best Ear week notes Monday 12:00 AM Central reset');
    ok(boards.body.bestEarsWeekly.some((r: any) => r.userId === fan1.id && r.bestEarPoints >= 15 && r.correct >= 1), 'weekly Best Ear board scores the cross-group correct call', boards.body.bestEarsWeekly);
    ok(boards.body.bestEars.some((r: any) => r.userId === fan1.id), 'all-time Best Ear board is kept');

    // ---------- 3. Result cards after reveal ----------
    const fanCard = await call('GET', `/api/battles/${battleId}/result-card?kind=fan`, fanToken(fan1));
    ok(fanCard.status === 200 && fanCard.body.card.kind === 'fan' && fanCard.body.card.called === true, 'fan gets I called it result card after reveal', fanCard.body);
    ok(fanCard.body.card.callStreak >= 1 && fanCard.body.card.callCorrect >= 1 && fanCard.body.card.callTotal >= fanCard.body.card.callCorrect && fanCard.body.card.resultTitle, 'fan card carries result and streak', fanCard.body.card);
    ok(String(fanCard.body.filename).startsWith('song-face-off-'), 'fan card filename starts with song-face-off-');
    const missedCard = await call('GET', `/api/battles/${battleId}/result-card?kind=fan`, fanToken(fan2));
    ok(missedCard.status === 200 && missedCard.body.card.called === false, 'fan card shows called=false when the call missed');
    const noVoteCard = await call('GET', `/api/battles/${battleId}/result-card?kind=fan`, fanToken(fan4));
    ok(noVoteCard.status === 409, 'fan with no vote or call cannot make a fan card');
    const winnerCreator = db.prepare('SELECT creator_id FROM songs WHERE id = ?').get(A) as any;
    const loserCreator = db.prepare('SELECT creator_id FROM songs WHERE id = ?').get(B) as any;
    const winnerCreatorUser = db.prepare('SELECT * FROM users WHERE id = ?').get(winnerCreator.creator_id) as any;
    const loserCreatorUser = db.prepare('SELECT * FROM users WHERE id = ?').get(loserCreator.creator_id) as any;
    const winnerCard = await call('GET', `/api/battles/${battleId}/result-card?kind=creator`, tokenFor(winnerCreatorUser));
    const wonSong = db.prepare('SELECT * FROM songs WHERE id = ?').get(A) as any;
    ok(winnerCard.status === 200 && winnerCard.body.card.result === 'won' && winnerCard.body.card.songTitle === wonSong.title && winnerCard.body.card.genre === wonSong.genre, 'winner creator card shows song title, genre and result');
    ok(String(winnerCard.body.filename).startsWith('song-face-off-'), 'creator card filename starts with song-face-off-');
    const loserCard = await call('GET', `/api/battles/${battleId}/result-card?kind=creator`, tokenFor(loserCreatorUser));
    ok(loserCard.status === 200 && loserCard.body.card.result === 'lost', 'loser creator card shows the loss');
    const outsiderCreator = creators.find((c) => c.id !== winnerCreator.creator_id && c.id !== loserCreator.creator_id)!;
    const outsiderCard = await call('GET', `/api/battles/${battleId}/result-card?kind=creator`, tokenFor(outsiderCreator));
    ok(outsiderCard.status === 403, 'other creators cannot make a creator result card');

    // Theme badge goes to the winning creator only.
    const winnerProfile = await call('GET', `/api/users/${winnerCreator.creator_id}`, fanToken(fan1));
    const themeBadge = winnerProfile.body.profile.rewards.badges.find((b: any) => b.key === `theme:${themeKey}`);
    ok(themeBadge?.name === 'Throwback Week Champion' && themeBadge.earned === true, 'winner of themed battle earns that week theme badge', themeBadge);
    const loserProfile = await call('GET', `/api/users/${loserCreator.creator_id}`, fanToken(fan1));
    ok(!loserProfile.body.profile.rewards.badges.some((b: any) => b.key === `theme:${themeKey}`), 'loser of themed battle does not earn the theme badge');

    // ---------- 5. Tip after reveal ----------
    const votesBefore = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ?').get(battleId) as any).c;
    const tipWinner = await call('POST', `/api/battles/${battleId}/tips`, fanToken(fan1), { songId: A, amountCents: 100, cardNumber: '4242 4242 4242 4242' });
    ok((tipWinner.status === 200 || tipWinner.status === 201) && /not a vote/i.test(String(tipWinner.body.message)), 'fan can tip the winner after the battle ends', tipWinner.body);
    ok(tipWinner.body.afterBattle === true, 'post-battle tip is marked afterBattle');
    const votesAfter = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ?').get(battleId) as any).c;
    ok(votesAfter === votesBefore, 'a tip never counts as a vote');
    const tipLoser = await call('POST', `/api/battles/${battleId}/tips`, fanToken(fan1), { songId: B, amountCents: 100, cardNumber: '4242 4242 4242 4242' });
    ok(tipLoser.status === 409, 'after the battle ends only the winner can be tipped', tipLoser.body);
    const artistTip = await call('POST', `/api/battles/${battleId}/tips`, tokenFor(winnerCreatorUser), { songId: A, amountCents: 100, cardNumber: '4242 4242 4242 4242' });
    ok(artistTip.status === 403, 'artist cannot tip their own song');

    // ---------- 2. Battle alert settings via API ----------
    const alerts = await call('POST', '/api/notices/alerts', fanToken(fan1), { followLive: true, dailyLive: true });
    ok(alerts.status === 200 && alerts.body.alerts?.followLive === true && alerts.body.alerts?.dailyLive === true, 'fan turns individual battle alerts on', alerts.body);
    const prefs = await call('GET', '/api/notices/status', fanToken(fan1));
    ok(prefs.body.alerts?.followLive === true && prefs.body.alerts?.creatorStarted === false, 'alert settings are read back on one settings screen');
    const off = await call('POST', '/api/notices/alerts', fanToken(fan1), { followLive: false });
    ok(off.body.alerts?.followLive === false && off.body.alerts?.dailyLive === true, 'each alert can be turned off alone');
    await call('POST', '/api/notices/alerts', fanToken(fan1), { followLive: true });
    await call('POST', '/api/notices/alerts', tokenFor(winnerCreatorUser), { creatorStarted: true, creatorEnded: true });
    const cAlert = await call('POST', '/api/notices/alerts', tokenFor(loserCreatorUser), { creatorStarted: true, creatorEnded: true });
    ok(cAlert.status === 200 && cAlert.body.alerts?.creatorStarted === true && cAlert.body.alerts?.creatorEnded === true, 'creator turns battle alerts on');

    // Second live battle for alerts, follow alert, and delete refusal.
    const finals = await call('POST', '/api/admin/finals', adminToken, { songAId: extra1.id, songBId: extra2.id, minutes: 30 });
    ok(finals.status === 201 && finals.body.battle?.id, 'admin opens a second live battle', finals.body);
    const alertBattleId = finals.body.battle.id;

    // ---------- Delete account tool ----------
    const lookupAdmin = await call('GET', `/api/admin/users/lookup?handle=${admin.handle}`, adminToken);
    ok(lookupAdmin.status === 200 && lookupAdmin.body.account.id === admin.id, 'admin looks up an account by handle');
    const delAdmin = await call('DELETE', `/api/admin/users/${admin.id}`, adminToken, { confirmHandle: `@${admin.handle}` });
    ok(delAdmin.status === 409 && /admin account/i.test(delAdmin.body.error || ''), 'delete refuses admin accounts with reason', delAdmin.body);
    const wrongHandle = await call('DELETE', `/api/admin/users/${fan4.id}`, adminToken, { confirmHandle: 'not-this-handle' });
    ok(wrongHandle.status === 400, 'delete refuses when the typed handle does not match');
    const nonAdminLookup = await call('GET', `/api/admin/users/lookup?handle=${fan4.handle}`, fanToken(fan1));
    ok(nonAdminLookup.status === 403, 'non-admin cannot use the account lookup');
    const nonAdminDelete = await call('DELETE', `/api/admin/users/${fan4.id}`, fanToken(fan1), { confirmHandle: fan4.handle });
    ok(nonAdminDelete.status === 403, 'non-admin cannot delete accounts');

    // Wallet balance refusal.
    db.prepare('UPDATE users SET wallet_cents = 250 WHERE id = ?').run(fan4.id);
    const walletRefuse = await call('DELETE', `/api/admin/users/${fan4.id}`, adminToken, { confirmHandle: fan4.handle });
    ok(walletRefuse.status === 409 && /wallet balance/i.test(walletRefuse.body.error || ''), 'delete refuses an account with a wallet balance', walletRefuse.body);
    db.prepare('UPDATE users SET wallet_cents = 0 WHERE id = ?').run(fan4.id);

    // Pending payout refusal.
    const payoutIns = db
      .prepare("INSERT INTO payouts (user_id, amount_cents, method, destination, status, created_at) VALUES (?, 1200, 'PayPal', 'fan4@test.local', 'requested', ?)")
      .run(fan4.id, iso());
    const payoutId = Number(payoutIns.lastInsertRowid);
    const payoutRefuse = await call('DELETE', `/api/admin/users/${fan4.id}`, adminToken, { confirmHandle: fan4.handle });
    ok(payoutRefuse.status === 409 && /pending payout/i.test(payoutRefuse.body.error || ''), 'delete refuses an account with a pending payout', payoutRefuse.body);
    db.prepare('DELETE FROM payouts WHERE id = ?').run(payoutId);

    // Active subscription refusal.
    db.prepare("UPDATE users SET plan = 'pro', plan_renews_at = ? WHERE id = ?").run(iso(7 * 86400_000), fan4.id);
    const subRefuse = await call('DELETE', `/api/admin/users/${fan4.id}`, adminToken, { confirmHandle: fan4.handle });
    ok(subRefuse.status === 409 && /active subscription/i.test(subRefuse.body.error || ''), 'delete refuses an account with an active subscription', subRefuse.body);
    db.prepare("UPDATE users SET plan = 'free', plan_renews_at = NULL WHERE id = ?").run(fan4.id);

    // Open battle refusal: extra1 belongs to creator3 and is in the live battle.
    const battleRefuse = await call('DELETE', `/api/admin/users/${creator3.id}`, adminToken, { confirmHandle: creator3.handle });
    ok(battleRefuse.status === 409 && /open battle/i.test(battleRefuse.body.error || ''), 'delete refuses an account in an open battle', battleRefuse.body);

    // Open tournament entry refusal.
    const tourIns = db
      .prepare("INSERT INTO tournaments (name, mode, status, starts_at, created_at) VALUES ('Delete Test Cup', 'open', 'upcoming', ?, ?)")
      .run(iso(86400_000), iso());
    const tourId = Number(tourIns.lastInsertRowid);
    db.prepare('INSERT INTO tournament_entries (tournament_id, user_id, song_id, seed, paid_cents, created_at) VALUES (?, ?, ?, 1, 0, ?)').run(
      tourId,
      fan4.id,
      extra2.id,
      iso(),
    );
    const tourRefuse = await call('DELETE', `/api/admin/users/${fan4.id}`, adminToken, { confirmHandle: fan4.handle });
    ok(tourRefuse.status === 409 && /open tournament/i.test(tourRefuse.body.error || ''), 'delete refuses an account with an open tournament entry', tourRefuse.body);
    db.prepare('DELETE FROM tournament_entries WHERE tournament_id = ?').run(tourId);
    db.prepare('DELETE FROM tournaments WHERE id = ?').run(tourId);

    // Open room entry refusal.
    const roomIns = db
      .prepare("INSERT INTO rooms (slug, name, owner_id, status, created_at, expires_at) VALUES (?, 'Delete Test Room', ?, 'active', ?, ?)")
      .run(`delete-test-room-${Date.now()}`, creator2.id, iso(), iso(86400_000));
    const roomId = Number(roomIns.lastInsertRowid);
    db.prepare("INSERT INTO room_entries (room_id, user_id, song_id, paid_cents, status, created_at) VALUES (?, ?, ?, 0, 'waiting', ?)").run(
      roomId,
      fan4.id,
      song2.id,
      iso(),
    );
    const roomRefuse = await call('DELETE', `/api/admin/users/${fan4.id}`, adminToken, { confirmHandle: fan4.handle });
    ok(roomRefuse.status === 409 && /open room entry/i.test(roomRefuse.body.error || ''), 'delete refuses an account with an open room entry', roomRefuse.body);
    db.prepare('DELETE FROM room_entries WHERE room_id = ?').run(roomId);
    db.prepare('DELETE FROM rooms WHERE id = ?').run(roomId);

    // Successful delete: fanDel has a vote, a prediction and a completed payout that must stay.
    // Clear any seed subscription on this test account; the active-subscription refusal was checked above.
    db.prepare("UPDATE users SET plan = 'free', plan_renews_at = NULL, store_until = NULL, fan_pass_until = NULL, stripe_sub_pro = NULL, stripe_sub_store = NULL, stripe_sub_fan = NULL, wallet_cents = 0 WHERE id = ?").run(fanDel.id);
    const paidPayout = db
      .prepare("INSERT INTO payouts (user_id, amount_cents, method, destination, status, created_at, processed_at) VALUES (?, 500, 'PayPal', 'paid@test.local', 'paid', ?, ?)")
      .run(fanDel.id, iso(-86400_000), iso(-80000_000));
    const paidPayoutId = Number(paidPayout.lastInsertRowid);
    db.prepare("INSERT INTO notifications (user_id, kind, title, body, link, created_at) VALUES (?, 'test', 'Hi', 'Body', '', ?)").run(fanDel.id, iso());
    const fanDelVotesBefore = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE user_id = ?').get(fanDel.id) as any).c;
    const fanDelPredsBefore = (db.prepare('SELECT COUNT(*) AS c FROM predictions WHERE user_id = ?').get(fanDel.id) as any).c;
    const del = await call('DELETE', `/api/admin/users/${fanDel.id}`, adminToken, { confirmHandle: `@${fanDel.handle}` });
    ok(del.status === 200 && /deleted/i.test(del.body.message || ''), 'admin deletes a fan account after typing the handle', del.body);
    const deletedRow = db.prepare('SELECT * FROM users WHERE id = ?').get(fanDel.id) as any;
    ok(deletedRow.name === 'Deleted account' && deletedRow.email.endsWith('@deleted.invalid') && deletedRow.handle === `deleted_${fanDel.id}`, 'account personal data is removed');
    ok(deletedRow.suspended === 1 && deletedRow.wallet_cents === 0 && deletedRow.points === 0, 'deleted account is deactivated');
    ok((db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?').get(fanDel.id) as any).c === 0, 'deleted account notifications are removed');
    ok((db.prepare('SELECT COUNT(*) AS c FROM votes WHERE user_id = ?').get(fanDel.id) as any).c === fanDelVotesBefore, 'votes stay for battle results');
    ok((db.prepare('SELECT COUNT(*) AS c FROM predictions WHERE user_id = ?').get(fanDel.id) as any).c === fanDelPredsBefore, 'predictions stay for results');
    ok(!!db.prepare('SELECT 1 FROM payouts WHERE id = ?').get(paidPayoutId), 'completed payouts are not touched');
    const action = db.prepare("SELECT * FROM admin_actions WHERE action = 'delete_account' AND target_id = ? ORDER BY id DESC LIMIT 1").get(fanDel.id) as any;
    ok(!!action && action.admin_id === admin.id, 'delete action is logged in admin_actions');
    const publicDeleted = await call('GET', `/api/users/${fanDel.id}`);
    ok(publicDeleted.status === 200 && publicDeleted.body.profile.name === 'Deleted account' && !('email' in publicDeleted.body.profile), 'public profile no longer shows personal data');
    const relogin = await call('POST', '/api/auth/login', undefined, { email: fanDel.email, password: 'Fan12345!' });
    ok(relogin.status >= 400, 'deleted account cannot log in with its old e-mail');

    // ---------- Alerts: direct stage clock tests with fixed Central times ----------
    await stopServer();

    // Stop server clock; use direct DB + modules for deterministic alert timing.
    const alertBattle = db.prepare('SELECT * FROM battles WHERE id = ?').get(alertBattleId) as any;
    const alertCreatorIds = [extra1.creator_id, extra2.creator_id];
    db.prepare('UPDATE users SET notify_push = 1, notify_email = 1, alert_creator_start = 1, alert_creator_end = 1 WHERE id IN (?, ?)').run(alertCreatorIds[0], alertCreatorIds[1]);
    db.prepare('UPDATE users SET notify_push = 1, notify_email = 1, alert_follow_live = 1, alert_daily_live = 1 WHERE id = ?').run(fan1.id);
    // Fan follows a creator in the live alert battle (extra1's creator = creator3).
    db.prepare('INSERT OR IGNORE INTO follows (follower_id, creator_id, created_at) VALUES (?, ?, ?)').run(fan1.id, creator3.id, iso());
    // Make the alert battle a Daily Champion battle in the genre fan1 already voted in (themed battle).
    const genre = alertBattle.battle_genre || pairGenre;
    db.prepare("UPDATE battles SET mode = 'daily', battle_genre = ? WHERE id = ?").run(genre, alertBattleId);
    db.prepare('UPDATE battles SET battle_genre = ? WHERE id = ?').run(genre, battleId);
    db.prepare("DELETE FROM notifications WHERE kind IN ('alert_battle_started','alert_battle_ended','alert_follow_live','alert_daily_live')").run();

    process.env.SBS_DATA_DIR = DATA_DIR;
    process.env.SBS_DB_PATH = DB_PATH;
    process.env.SBS_UPLOAD_DIR = UPLOAD_DIR;
    process.env.JWT_SECRET = JWT_SECRET;
    process.env.APP_URL = BASE;
    process.env.RESEND_API_KEY = '';
    const time = await import('../server/time.ts');
    const stage5 = await import('../server/stage5.ts');

    // Weekly reset is Monday 12:00 AM Central: Dec 30 2026 is a Wednesday; week starts Mon Dec 28 2026 06:00 UTC (CST).
    const week = time.centralWeekRange(new Date('2026-12-30T18:00:00Z'));
    ok(week.startIso === '2026-12-28T06:00:00.000Z' && week.endIso === '2027-01-04T06:00:00.000Z', 'Central week runs Monday 12:00 AM to Monday 12:00 AM', week);
    ok(time.isCentralQuietHours(new Date('2026-12-30T05:00:00Z')) === true, '11 PM Central is quiet time');
    ok(time.isCentralQuietHours(new Date('2026-12-30T13:59:00Z')) === true, '7:59 AM Central is quiet time');
    ok(time.isCentralQuietHours(new Date('2026-12-30T14:00:00Z')) === false, '8:00 AM Central is outside quiet time');
    ok(time.isCentralQuietHours(new Date('2026-12-31T03:59:00Z')) === false, '9:59 PM Central is outside quiet time');
    ok(time.isCentralQuietHours(new Date('2026-12-31T04:00:00Z')) === true, '10:00 PM Central is quiet time');

    // Quiet hours send nothing.
    const quietSent = stage5.notifyBattleAlerts(new Date('2026-12-30T05:00:00Z'));
    ok(quietSent === 0, 'no battle alerts between 10 PM and 8 AM Central');
    const countKind = (kind: string) =>
      (db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE kind = ? AND link = ?').get(kind, `/battle/${alertBattleId}`) as any).c;

    // Noon Central sends opt-in alerts.
    const noon = new Date('2026-12-30T18:00:00Z');
    stage5.notifyBattleAlerts(noon);
    const liveBattle = db.prepare('SELECT * FROM battles WHERE id = ?').get(alertBattleId) as any;
    const liveSongs = db.prepare('SELECT * FROM songs WHERE id IN (?, ?)').all(liveBattle.song_a_id, liveBattle.song_b_id) as any[];
    const liveTitles = liveSongs.map((s) => s.title);
    ok(countKind('alert_battle_started') === 2, 'creators get exactly one \"Your battle started\" alert per battle', countKind('alert_battle_started'));
    ok(countKind('alert_follow_live') === 1, 'fan gets exactly one follow alert', countKind('alert_follow_live'));
    ok(countKind('alert_daily_live') === 1, 'fan gets exactly one Daily Champion alert', countKind('alert_daily_live'));
    const startAlerts = db.prepare("SELECT * FROM notifications WHERE kind = 'alert_battle_started' AND link = ?").all(`/battle/${alertBattleId}`) as any[];
    ok(startAlerts.every((n) => n.title === 'Your battle started'), 'start alert wording is exact');
    const followAlert = db.prepare("SELECT * FROM notifications WHERE kind = 'alert_follow_live' AND link = ?").get(`/battle/${alertBattleId}`) as any;
    ok(followAlert.title === 'A creator you follow is battling', 'follow alert wording is exact');
    ok(hiddenFromFollow(followAlert, liveTitles), 'follow alert does not name a song or reveal a side', followAlert.body);
    const dailyAlert = db.prepare("SELECT * FROM notifications WHERE kind = 'alert_daily_live' AND link = ?").get(`/battle/${alertBattleId}`) as any;
    ok(dailyAlert.title === 'The Daily Champion battle in your genre is live.', 'Daily Champion alert wording is exact');
    const emails = db.prepare("SELECT kind, subject FROM email_outbox WHERE kind LIKE 'alert_%'").all() as any[];
    ok(emails.length >= 4, 'alerts use the existing e-mail notice outbox too', emails.length);

    // Repeat pass sends no duplicates.
    stage5.notifyBattleAlerts(noon);
    ok(countKind('alert_battle_started') === 2 && countKind('alert_follow_live') === 1 && countKind('alert_daily_live') === 1, 'repeat clock pass sends no duplicate alerts');

    // End the alert battle: creators get one ended alert each.
    db.prepare("UPDATE battles SET status = 'finished', finished_at = ? WHERE id = ?").run(iso(), alertBattleId);
    stage5.notifyBattleAlerts(new Date(noon.getTime() + 60_000));
    ok(countKind('alert_battle_ended') === 2, 'creators get one \"Your battle ended, see the result.\" alert each', countKind('alert_battle_ended'));
    const endedAlerts = db.prepare("SELECT title FROM notifications WHERE kind = 'alert_battle_ended' AND link = ?").all(`/battle/${alertBattleId}`) as any[];
    ok(endedAlerts.every((n) => n.title === 'Your battle ended, see the result.'), 'ended alert wording is exact');
    stage5.notifyBattleAlerts(new Date(noon.getTime() + 120_000));
    ok(countKind('alert_battle_ended') === 2, 'ended alert is not repeated');

    console.log(`\n${passed} feature checks passed.`);
    void alertCreatorIds;
  } catch (err) {
    console.error(serverLog.slice(-1500));
    throw err;
  } finally {
    await stopServer();
    db.close();
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  }
}

function hiddenFromFollow(alert: any, titles: string[]): boolean {
  const body = String(alert.body || '');
  if (titles.some((t) => t && body.includes(t))) return false;
  if (/\b(Artist A|Artist B|Song A|Song B|left side|right side)\b/i.test(body)) return false;
  return true;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
