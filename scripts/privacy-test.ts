/**
 * Privacy test for public user data.
 * Runs against an isolated test database and upload folder, then removes them.
 * Checks logged out, another signed-in user, the account owner and the admin on
 * /api/users/:id and on public APIs. Also checks blind battle hiding and chat users.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';

const PORT = 3198;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.resolve('data-privacy-test');
const DB_PATH = path.join(DATA_DIR, 'test.db');
const UPLOAD_DIR = path.resolve('uploads-privacy-test');
const JWT_SECRET = 'privacy-test-secret';
const ENV = {
  ...process.env,
  PORT: String(PORT),
  SBS_DATA_DIR: DATA_DIR,
  SBS_DB_PATH: DB_PATH,
  SBS_UPLOAD_DIR: UPLOAD_DIR,
  JWT_SECRET,
  APP_URL: BASE,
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
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test server did not start.');
}

const PRIVATE_PROFILE_KEYS = [
  'plan',
  'isPro',
  'hasFanPass',
  'fanPassUntil',
  'storeActive',
  'totalEarningsCents',
  'canSaveStreak',
  'savableStreak',
  'streakSavedFor',
  'email',
  'emailVerified',
  'walletCents',
  'planRenewsAt',
  'storeUntil',
  'payoutsEnabled',
  'processorConnected',
  'muteUntil',
  'suspended',
  'suspendedReason',
];
const PRIVATE_REWARD_KEYS = ['canSaveStreak', 'savableStreak', 'streakSavedFor'];

function profilePrivateKeysSeen(profile: any): string[] {
  const seen: string[] = [];
  for (const k of PRIVATE_PROFILE_KEYS) if (k in profile) seen.push(k);
  if (profile.stats && 'earningsCents' in profile.stats) seen.push('stats.earningsCents');
  if (profile.rewards) for (const k of PRIVATE_REWARD_KEYS) if (k in profile.rewards) seen.push(`rewards.${k}`);
  if (profile.store) {
    if ('active' in profile.store) seen.push('store.active');
    if ('until' in profile.store) seen.push('store.until');
  }
  return seen;
}

// Walk any JSON body and list paths that carry private account fields on user-like data.
function privateFieldPaths(value: any, path = '$'): string[] {
  const found: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((v, i) => found.push(...privateFieldPaths(v, `${path}[${i}]`)));
    return found;
  }
  if (!value || typeof value !== 'object') return found;
  for (const [k, v] of Object.entries(value)) {
    const p = `${path}.${k}`;
    const isSongStoreFlag = k === 'storeActive' && !('handle' in value);
    if (PRIVATE_PROFILE_KEYS.includes(k) && !isSongStoreFlag) found.push(p);
    if (k === 'stats' && v && typeof v === 'object' && 'earningsCents' in (v as any)) found.push(`${p}.earningsCents`);
    found.push(...privateFieldPaths(v, p));
  }
  return found;
}

async function main(): Promise<void> {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  console.log('Seeding isolated privacy test database...');
  execFileSync('npx', ['tsx', 'server/seed.ts', '--reset'], { env: ENV, stdio: 'ignore' });

  const seedDb = new Database(DB_PATH);
  const target = seedDb.prepare("SELECT * FROM users WHERE handle = 'novavale'").get() as any;
  const other = seedDb.prepare("SELECT * FROM users WHERE handle = 'echobloom'").get() as any;
  const admin = seedDb.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get() as any;
  if (!target || !other || !admin) throw new Error('Seed accounts missing.');

  // Give the target visible plan, pass, store, wallet and streak data.
  const future = new Date(Date.now() + 10 * 24 * 3600_000).toISOString();
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 3600_000).toISOString().slice(0, 10);
  seedDb
    .prepare(
      `UPDATE users SET plan = 'pro', plan_renews_at = ?, fan_pass_until = ?, store_until = ?,
         total_earnings_cents = 4321, wallet_cents = 999, vote_streak = 4, vote_streak_best = 6,
         last_vote_day = ?, streak_saved_for = NULL, streak_save_week = NULL WHERE id = ?`,
    )
    .run(future, future, future, twoDaysAgo, target.id);
  const freeSongSql = `SELECT id, genre FROM songs s WHERE s.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM battles b WHERE b.status = 'live' AND (b.song_a_id = s.id OR b.song_b_id = s.id))
    ORDER BY s.id ASC`;
  const targetSongs = seedDb.prepare(`${freeSongSql.replace('ORDER BY s.id ASC', 'AND s.creator_id = ? ORDER BY s.id ASC')}`).all(target.id) as any[];
  if (targetSongs.length < 2) throw new Error('Target creator needs two active songs not in a live battle.');
  const [battleSong, storeSong] = targetSongs;
  seedDb.prepare('UPDATE songs SET store_active = 1, store_price_cents = 300 WHERE id = ?').run(storeSong.id);
  const otherSong = seedDb
    .prepare(`${freeSongSql.replace('ORDER BY s.id ASC', 'AND s.creator_id = ? ORDER BY s.id ASC')} LIMIT 1`)
    .get(other.id) as any;
  if (!otherSong) throw new Error('Other creator needs an active song not in a live battle.');
  const genreRow = seedDb.prepare('SELECT genre FROM songs WHERE id = ?').get(battleSong.id) as any;
  seedDb.close();

  console.log('Starting privacy test server...');
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout?.on('data', (d) => {
    serverLog += String(d);
  });
  server.stderr?.on('data', (d) => {
    serverLog += String(d);
  });

  try {
    await waitForHealth();
    const stamp = Date.now();
    const password = 'PrivacyTest123!';
    const fanReg = await call('POST', '/api/auth/register', undefined, {
      email: `privacy.fan.${stamp}@test.local`,
      password,
      name: 'Privacy Fan',
      role: 'fan',
      birthdate: '1990-06-15',
    });
    ok(fanReg.status === 201 && fanReg.body.token, 'register another signed-in user');
    const fanToken = fanReg.body.token;
    const ownerLogin = await call('POST', '/api/auth/login', undefined, { email: target.email, password: 'Creator123!' });
    ok(ownerLogin.status === 200 && ownerLogin.body.token, 'owner can log in');
    const ownerToken = ownerLogin.body.token;
    const adminToken = jwt.sign({ sub: String(admin.id) }, JWT_SECRET, { expiresIn: '30d' });

    // ---- Profile matrix ----
    const actors: Array<{ label: string; token?: string; seesPrivate: boolean }> = [
      { label: 'logged out', token: undefined, seesPrivate: false },
      { label: 'different user', token: fanToken, seesPrivate: false },
      { label: 'account owner', token: ownerToken, seesPrivate: true },
      { label: 'admin', token: adminToken, seesPrivate: true },
    ];
    for (const actor of actors) {
      const res = await call('GET', `/api/users/${target.id}`, actor.token);
      ok(res.status === 200 && res.body.profile, `${actor.label}: public profile loads`);
      const p = res.body.profile;
      const seen = profilePrivateKeysSeen(p);
      if (actor.seesPrivate) {
        ok(seen.length >= PRIVATE_PROFILE_KEYS.length + 6, `${actor.label}: sees all private fields`, { seen });
        ok(p.plan === 'pro' && p.isPro === true && p.hasFanPass === true && p.storeActive === true, `${actor.label}: sees plan, pass and store`);
        ok(p.totalEarningsCents === 4321 && p.stats.earningsCents === 4321 && p.walletCents === 999 && !!p.email, `${actor.label}: sees earnings, wallet and email`);
        ok(typeof p.canSaveStreak === 'boolean' && typeof p.savableStreak === 'number' && 'streakSavedFor' in p, `${actor.label}: sees streak-save fields`);
        ok('canSaveStreak' in p.rewards && 'savableStreak' in p.rewards && 'streakSavedFor' in p.rewards, `${actor.label}: sees streak-save fields in rewards`);
        ok(p.store.active === true && p.store.until === future, `${actor.label}: sees store status and end date`);
      } else {
        ok(seen.length === 0, `${actor.label}: sees no private fields`, { seen });
        ok(p.name === target.name && p.handle === target.handle && 'bio' in p && 'tagline' in p && 'avatarUrl' in p, `${actor.label}: sees public name, handle, bio, tagline, avatar`);
        ok(typeof p.followers === 'number' && typeof p.stats.wins === 'number' && typeof p.stats.losses === 'number', `${actor.label}: sees followers, wins and losses`);
        ok(p.publicBadges?.pro === true && p.publicBadges?.pass === true, `${actor.label}: sees only public PRO and PASS badges`);
        ok(Array.isArray(p.rewards?.badges) && p.rewards.badges.length > 0, `${actor.label}: sees earned badges`);
        ok(p.store.items.some((i: any) => i.songId === storeSong.id && i.priceCents === 300 && i.owned === false), `${actor.label}: sees public Artist Store song item without plan details`);
      }
    }

    // Owner self endpoint stays complete.
    const me = await call('GET', '/api/auth/me', ownerToken);
    ok(me.status === 200 && me.body.user.plan === 'pro' && me.body.user.email === target.email && me.body.user.walletCents === 999, 'owner /api/auth/me keeps private account data');

    // ---- Blind battle hiding ----
    const finals = await call('POST', '/api/admin/finals', adminToken, {
      songAId: battleSong.id,
      songBId: otherSong.id,
      minutes: 30,
    });
    ok(finals.status === 201 && finals.body.battle?.status === 'live', 'admin opens a live battle', finals.body);
    const battleId = finals.body.battle.id;

    for (const actor of [actors[0], actors[1]]) {
      const label = actor.label;
      const detail = await call('GET', `/api/battles/${battleId}`, actor.token);
      for (const side of ['songA', 'songB']) {
        const s = detail.body.battle?.[side];
        ok(!!s && s.creator === null && s.creatorId === null && s.category === null, `${label}: battle ${side} hides creator and label before reveal`, s);
      }
      const list = await call('GET', '/api/songs', actor.token);
      const masked = [battleSong.id, otherSong.id].every((id) => {
        const s = list.body.songs.find((x: any) => x.id === id);
        return !s || (s.creator === null && s.creatorId === null && s.category === null);
      });
      ok(masked, `${label}: /api/songs hides creator and label for live battle songs`);
      const songRes = await call('GET', `/api/songs/${battleSong.id}`, actor.token);
      ok(songRes.body.hidden === true && songRes.body.song?.creatorId === null && songRes.body.creator === null, `${label}: /api/songs/:id hides creator and label for live battle song`);
      const profile = await call('GET', `/api/users/${target.id}`, actor.token);
      ok(!profile.body.profile.songs.some((s: any) => s.id === battleSong.id), `${label}: public profile does not link live battle song to creator`);
      const genrePage = await call('GET', `/api/genres/${encodeURIComponent(String(genreRow.genre).toLowerCase().replace(/[^a-z0-9]+/g, '-'))}`, actor.token);
      if (genrePage.status === 200) {
        const top = genrePage.body.topSongs?.find((s: any) => s.id === battleSong.id);
        ok(!top || (top.creator === null && top.creatorId === null && top.category === null), `${label}: genre page hides live battle song creator and label`);
        ok(!(genrePage.body.topCreators || []).some((c: any) => c.userId === target.id), `${label}: genre board hides creator in a live battle`);
      } else {
        ok(true, `${label}: genre page checked when available`);
      }
    }

    // After the battle is not live (finished), the profile can list the song again.
    const seedDb2 = new Database(DB_PATH);
    seedDb2.prepare("UPDATE battles SET status = 'finished', finished_at = ? WHERE id = ?").run(new Date().toISOString(), battleId);
    seedDb2.close();

    // ---- Public APIs: no private user fields ----
    const publicUrls = [
      '/api/songs',
      `/api/songs/${battleSong.id}`,
      '/api/battles?limit=10',
      `/api/battles/${battleId}`,
      '/api/leaderboards?limit=10',
      '/api/genres',
      '/api/tournaments',
      '/api/rooms',
      '/api/promotions/featured',
      '/api/calendar/tonight',
      '/api/fan-pass',
      `/api/chat/battle/${battleId}/messages`,
    ];
    const tourList = await call('GET', '/api/tournaments');
    for (const t of tourList.body.tournaments || []) publicUrls.push(`/api/tournaments/${t.id}`);
    const roomList = await call('GET', '/api/rooms');
    for (const r of roomList.body.rooms || []) publicUrls.push(`/api/rooms/${r.slug}`);
    const allGenres = await call('GET', '/api/genres');
    for (const g of allGenres.body.genres || []) publicUrls.push(`/api/genres/${g.slug}`);

    // Chat messages: post one as the owner, then check the public author object.
    const chatPost = await call('POST', `/api/chat/battle/${battleId}/messages`, ownerToken, { body: 'Privacy check message.' });
    ok(chatPost.status === 201, 'owner can post a chat message');

    for (const token of [undefined, fanToken]) {
      const who = token ? 'different user' : 'logged out';
      for (const url of publicUrls) {
        const res = await call('GET', url, token);
        ok(res.status === 200 || res.status === 404, `${who}: ${url} responds`, res.status);
        if (res.status !== 200) continue;
        const leaks = privateFieldPaths(res.body);
        ok(leaks.length === 0, `${who}: ${url} has no private user fields`, leaks.slice(0, 12));
      }
    }

    // Public chat user object shows only public badges.
    const msgs = await call('GET', `/api/chat/battle/${battleId}/messages`);
    const mine = (msgs.body.messages || []).find((m: any) => m.body === 'Privacy check message.');
    ok(!!mine?.user && mine.user.id === target.id, 'public chat message carries the author');
    ok(!('isPro' in mine.user) && !('hasFanPass' in mine.user) && mine.user.publicBadges?.pro === true && mine.user.publicBadges?.pass === true, 'public chat author shows only public PRO and PASS badges', mine.user);

    // ---- Field lists for the report ----
    for (const actor of actors) {
      const res = await call('GET', `/api/users/${target.id}`, actor.token);
      const p = res.body.profile;
      console.log(`\n${actor.label} sees /api/users/${target.id} top-level keys: ${Object.keys(p).sort().join(', ')}`);
      console.log(`${actor.label} sees stats keys: ${Object.keys(p.stats).sort().join(', ')}`);
      console.log(`${actor.label} sees rewards keys: ${Object.keys(p.rewards || {}).sort().join(', ')}`);
      console.log(`${actor.label} sees store keys: ${Object.keys(p.store || {}).sort().join(', ')}`);
    }

    console.log(`\n${passed} privacy checks passed.`);
  } catch (err) {
    console.error(serverLog.slice(-1500));
    throw err;
  } finally {
    server.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 400));
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
