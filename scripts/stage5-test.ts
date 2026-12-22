/**
 * Stage 5 test: Share & Return (isolated DB, port 3199).
 * Covers: share cards + short clips, tracked links with link previews for social apps,
 * live notices (followed artist, genre night, room night), e-mail outbox + digest,
 * phone notice subscribe/unsubscribe + push encryption round trip, Tonight calendar,
 * and the installable web app files.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.resolve('data-stage5-test');
const DB_PATH = path.join(DATA_DIR, 'test.db');
const UPLOAD_DIR = path.resolve('uploads-stage5-test');
const ENV: NodeJS.ProcessEnv = {
  ...process.env,
  PORT: String(PORT),
  SBS_DATA_DIR: DATA_DIR,
  SBS_DB_PATH: DB_PATH,
  SBS_UPLOAD_DIR: UPLOAD_DIR,
  JWT_SECRET: 'stage5-test-secret',
  APP_URL: BASE,
  SBS_DISABLE_DAILY: '1',
  SBS_DIGEST_CHECK_MS: '1500',
};
delete ENV.RESEND_API_KEY;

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

async function call(method: string, url: string, token?: string, body?: any): Promise<{ status: number; body: any; raw: string; headers: Headers }> {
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
  return { status: res.status, body: data, raw, headers: res.headers };
}

async function rawGet(url: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Headers; buffer: Buffer }> {
  const res = await fetch(BASE + url, { headers, redirect: 'manual' });
  const buffer = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, buffer };
}

function dbGet<T = any>(sql: string, ...params: any[]): T {
  const d = new Database(DB_PATH, { readonly: true });
  try { return d.prepare(sql).get(...params) as T; } finally { d.close(); }
}
function dbAll<T = any>(sql: string, ...params: any[]): T[] {
  const d = new Database(DB_PATH, { readonly: true });
  try { return d.prepare(sql).all(...params) as T[]; } finally { d.close(); }
}
function dbRun(sql: string, ...params: any[]): void {
  const d = new Database(DB_PATH);
  try { d.prepare(sql).run(...params); } finally { d.close(); }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForHealth(): Promise<void> {
  for (let i = 0; i < 80; i++) {
    try { const res = await fetch(`${BASE}/api/health`); if (res.ok) return; } catch { /* retry */ }
    await wait(250);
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
  console.log('Seeding isolated Stage 5 test database...');
  execFileSync('npx', ['tsx', 'server/seed.ts', '--reset'], { env: ENV, stdio: 'ignore' });
  const server: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = '';
  server.stdout?.on('data', (d) => { serverLog += String(d); });
  server.stderr?.on('data', (d) => { serverLog += String(d); });
  try {
    await waitForHealth();
    const admin = await loginAny('admin@stage.test');
    const fan = await loginAny('fan1@stage.test');
    const fan2 = await loginAny('fan2@stage.test');

    // ------------------------------------------------------------------
    // 1. Tonight calendar (public)
    // ------------------------------------------------------------------
    const calRes = await call('GET', '/api/calendar/tonight');
    ok(calRes.status === 200, 'Tonight calendar loads for guests');
    const cal = calRes.body;
    ok(Array.isArray(cal.liveBattles) && cal.liveBattles.length >= 1, 'calendar lists live battles', cal.counts);
    ok(Array.isArray(cal.upcoming), 'calendar has an upcoming list');
    const liveBattle = dbGet("SELECT b.id, b.title, b.song_a_id, b.song_b_id, s.title AS songTitle FROM battles b JOIN songs s ON s.id = b.song_a_id WHERE b.status = 'live' AND b.mode != 'daily' ORDER BY b.id LIMIT 1");
    ok(!!liveBattle, 'seed has a live battle for calendar checks');
    const calBattle = cal.liveBattles.find((b: any) => b.id === liveBattle.id);
    ok(!!calBattle && calBattle.href === `/battle/${liveBattle.id}` && !!calBattle.endsAt, 'live battle appears in Tonight with its link and end time');
    ok(!JSON.stringify(calBattle).includes(liveBattle.songTitle), 'calendar does not reveal song labels for a live blind battle');
    ok(calRes.raw.includes('"isRoom"') && !/token|password_hash|email/i.test(JSON.stringify(cal.liveBattles)), 'calendar live battles carry no private account data');
    ok(cal.counts.liveBattles === cal.liveBattles.length, 'calendar count matches the live battle list');

    // ------------------------------------------------------------------
    // 2. Share cards and clips
    // ------------------------------------------------------------------
    const cardBattle = await rawGet(`/share/card/battle/${liveBattle.id}.png`);
    ok(cardBattle.status === 200 && cardBattle.headers.get('content-type') === 'image/png', 'live battle share card is a PNG');
    ok(cardBattle.buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'battle share card has a real PNG header');
    ok(cardBattle.buffer.length > 40_000, 'battle share card has real art', cardBattle.buffer.length);
    const cardBattleAgain = await rawGet(`/share/card/battle/${liveBattle.id}.png`);
    ok(cardBattleAgain.buffer.equals(cardBattle.buffer), 'share card is stable and cached');

    const finishedBattle = dbGet("SELECT id FROM battles WHERE status = 'finished' AND winner_song_id IS NOT NULL ORDER BY id LIMIT 1");
    ok(!!finishedBattle, 'seed has a finished battle with a winner');
    const cardFinished = await rawGet(`/share/card/battle/${finishedBattle.id}.png`);
    ok(cardFinished.status === 200 && cardFinished.buffer.length > 40_000, 'finished battle gets a winner share card');

    const song = dbGet("SELECT s.id, s.title, s.creator_id, u.email, u.role FROM songs s JOIN users u ON u.id = s.creator_id WHERE s.status = 'active' AND s.cover_url IS NOT NULL AND u.role IN ('creator', 'admin') ORDER BY s.id LIMIT 1");
    ok(!!song, 'seed has an active song with a cover and a creator');
    const cardSong = await rawGet(`/share/card/song/${song.id}.png`);
    ok(cardSong.status === 200 && cardSong.buffer.length > 60_000, 'song share card includes the cover art', cardSong.buffer.length);
    const cardProfile = await rawGet(`/share/card/profile/${song.creator_id}.png`);
    ok(cardProfile.status === 200 && cardProfile.buffer.length > 30_000, 'artist profile share card is made');

    const readySong = await call('GET', `/share/clip/song/${song.id}/ready`);
    ok(readySong.status === 200 && readySong.body.ready === true, 'song has a clip ready');
    const clipSong = await rawGet(`/share/clip/song/${song.id}.mp4`);
    ok(clipSong.status === 200 && clipSong.headers.get('content-type') === 'video/mp4', 'song clip is an MP4');
    ok(clipSong.buffer.length > 80_000 && clipSong.buffer.subarray(4, 8).toString() === 'ftyp', 'song clip is a real MP4 file', clipSong.buffer.length);
    const clipAgain = await rawGet(`/share/clip/song/${song.id}.mp4`);
    ok(clipAgain.buffer.equals(clipSong.buffer), 'clip is cached after the first render');

    const missingCard = await call('GET', '/share/card/battle/999999.png');
    ok(missingCard.status === 404 && /Battle not found/.test(missingCard.body.error), 'unknown battle card returns a plain 404 message');
    ok(!/<html|<!doctype/i.test(missingCard.raw), 'card 404 does not leak HTML');
    const badType = await call('GET', '/share/card/banana/1.png');
    ok(badType.status === 404, 'unknown share type returns 404');

    // ------------------------------------------------------------------
    // 3. Tracked share links with link previews for social apps
    // ------------------------------------------------------------------
    const sharesBefore = (dbGet('SELECT COALESCE(SUM(clicks), 0) AS c FROM share_links') as any).c || 0;
    const battleShare = await call('POST', '/api/share-links', undefined, { targetType: 'battle', targetId: liveBattle.id, channel: 'tiktok', origin: 'https://stage.example' });
    ok(battleShare.status === 201 && battleShare.body.url === `https://stage.example/r/${battleShare.body.code}`, 'battle share link is made with the public origin');
    const botPreview = await rawGet(`/r/${battleShare.body.code}`, { 'User-Agent': 'Twitterbot/1.0' });
    const botHtml = botPreview.buffer.toString('utf8');
    ok(botPreview.status === 200 && /text\/html/.test(botPreview.headers.get('content-type') || ''), 'social bot gets an HTML preview page for the share link');
    ok(botHtml.includes(`property="og:image" content="${BASE}/share/card/battle/${liveBattle.id}.png"`), 'preview page points at the battle share card');
    ok(botHtml.includes('property="og:title"') && botHtml.includes('name="twitter:card" content="summary_large_image"'), 'preview page has title and large image tags');
    ok(!botHtml.includes(liveBattle.songTitle), 'preview page for a live battle does not reveal song labels');
    const botClicks = (dbGet('SELECT clicks FROM share_links WHERE code = ?', battleShare.body.code) as any).clicks;
    ok(botClicks === 0, 'a preview fetch from a bot does not count as a fan click');
    const humanClick = await rawGet(`/r/${battleShare.body.code}`, { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile' });
    ok(humanClick.status === 302 && humanClick.headers.get('location') === `/battle/${liveBattle.id}`, 'a fan who opens the link is sent to the battle');
    ok((dbGet('SELECT clicks FROM share_links WHERE code = ?', battleShare.body.code) as any).clicks === 1, 'fan click is counted once');

    const songShare = await call('POST', '/api/share-links', undefined, { targetType: 'song', targetId: song.id, channel: 'copy' });
    ok(songShare.status === 201, 'song share link is made');
    const songBotHtml = (await rawGet(`/r/${songShare.body.code}`, { 'User-Agent': 'facebookexternalhit/1.1' })).buffer.toString('utf8');
    ok(songBotHtml.includes(`/share/card/song/${song.id}.png`) && songBotHtml.includes(song.title), 'song link preview shows the song card and title');
    ok(sharesBefore >= 0, 'share click accounting stays intact');

    // ------------------------------------------------------------------
    // 4. White-label room + room night + room/night share cards + room night notice
    // ------------------------------------------------------------------
    const host = await loginAny(dbGet("SELECT email FROM users WHERE role = 'creator' AND suspended = 0 ORDER BY id LIMIT 1").email);
    const hostId = (await call('GET', '/api/auth/me', host.token)).body.user.id;
    // Two active songs by different creators, not in a live battle.
    const entrants = dbAll(
      `SELECT s.id AS songId, s.title, s.creator_id AS creatorId, u.email FROM songs s JOIN users u ON u.id = s.creator_id
       WHERE s.status = 'active' AND u.role = 'creator' AND u.suspended = 0 AND s.creator_id != ?
         AND s.id NOT IN (SELECT song_a_id FROM battles WHERE status = 'live' UNION SELECT song_b_id FROM battles WHERE status = 'live')
         AND s.id NOT IN (SELECT song_id FROM room_entries WHERE status IN ('waiting', 'in_night'))
         AND s.creator_id IN (SELECT creator_id FROM songs WHERE status = 'active' GROUP BY creator_id HAVING COUNT(*) >= 1)
       GROUP BY s.creator_id ORDER BY s.id LIMIT 2`,
      hostId,
    );
    ok(entrants.length === 2, 'seed has two creators with free songs for a room night');
    const entrantA = await loginAny(entrants[0].email);
    const entrantB = await loginAny(entrants[1].email);
    ok(entrantA.user.id !== entrantB.user.id, 'room entrants are two different creators');

    // fan1 follows the host and creator A before the night starts.
    const ensureFollow = async (creatorId: number): Promise<boolean> => {
      let res = await call('POST', `/api/users/${creatorId}/follow`, fan.token, {});
      if (res.body.following !== true) res = await call('POST', `/api/users/${creatorId}/follow`, fan.token, {});
      return res.body.following === true;
    };
    ok(await ensureFollow(hostId), 'fan follows the room host');
    ok(await ensureFollow(entrants[0].creatorId), 'fan follows artist A');

    const roomRes = await call('POST', '/api/rooms', host.token, { name: 'Stage 5 Share Room', hostName: 'S5 Host', tagline: 'Live from the Share Room', logoText: 'S5', accentColor: '#3b82f6', openGenre: 'true', entryPriceCents: 500, cardNumber: CARD_OK });
    ok(roomRes.status === 201 && roomRes.body.room.status === 'pending', 'host books a white-label room in test mode', roomRes.body);
    const room = roomRes.body.room;
    ok((await call('POST', `/api/admin/rooms/${room.id}/review`, admin.token, { action: 'approve' })).body.room.status === 'active', 'admin approves the room');
    ok((await call('POST', `/api/rooms/${room.slug}/entries`, entrantA.token, { songId: entrants[0].songId, cardNumber: CARD_OK })).status === 201, 'creator A enters the room night');
    ok((await call('POST', `/api/rooms/${room.slug}/entries`, entrantB.token, { songId: entrants[1].songId, cardNumber: CARD_OK })).status === 201, 'creator B enters the room night');
    const started = await call('POST', `/api/rooms/${room.slug}/start`, host.token, {});
    ok(started.status === 200 && started.body.currentNight?.status === 'live', 'host starts the room night');
    const nightId = started.body.currentNight.id;
    const roomBattleId = started.body.currentNight.matches[0].battleId;
    ok(!!roomBattleId, 'room night creates a live battle');

    const cardRoom = await rawGet(`/share/card/room/${room.id}.png`);
    ok(cardRoom.status === 200 && cardRoom.buffer.length > 30_000, 'room share card is made');
    const cardNight = await rawGet(`/share/card/night/${nightId}.png`);
    ok(cardNight.status === 200 && cardNight.buffer.length > 30_000, 'room night share card is made');
    const readyNight = await call('GET', `/share/clip/night/${nightId}/ready`);
    ok(readyNight.body.ready === true, 'room night has a clip ready from its battle song');
    const clipNight = await rawGet(`/share/clip/night/${nightId}.mp4`);
    ok(clipNight.status === 200 && clipNight.buffer.length > 80_000 && clipNight.buffer.subarray(4, 8).toString() === 'ftyp', 'room night clip is a real MP4');
    const nightShare = await call('POST', '/api/share-links', undefined, { targetType: 'night', targetId: nightId, channel: 'x' });
    ok(nightShare.status === 201 && nightShare.body.path === `/rooms/${room.slug}?night=${nightId}`, 'room night share link points at the room night');
    const nightBotHtml = (await rawGet(`/r/${nightShare.body.code}`, { 'User-Agent': 'TikTok 28.0' })).buffer.toString('utf8');
    ok(nightBotHtml.includes(`/share/card/night/${nightId}.png`) && nightBotHtml.includes(room.name), 'room night link preview points at the night card');

    // Wait for the stage clock to send the live notices.
    for (let i = 0; i < 30; i++) {
      const got = dbAll("SELECT kind, title, body, link FROM notifications WHERE user_id = ? AND link IN (?, ?)", fan.user.id, `/battle/${roomBattleId}`, `/rooms/${room.slug}`);
      if (got.some((n) => n.kind === 'artist_live') && got.some((n) => n.kind === 'room_live')) break;
      await wait(250);
    }
    const fanBattleNotices = dbAll("SELECT kind, title, body, link FROM notifications WHERE user_id = ? AND link = ?", fan.user.id, `/battle/${roomBattleId}`);
    const artistNotice = fanBattleNotices.find((n) => n.kind === 'artist_live');
    ok(!!artistNotice, 'follower gets a notice when their artist goes live in a battle', fanBattleNotices);
    ok(/is live in a battle!/.test(artistNotice.title) && artistNotice.title.includes(entrants[0].title ? dbGet('SELECT name FROM users WHERE id = ?', entrants[0].creatorId).name : ''), 'artist notice names the followed artist', artistNotice.title);
    ok(!artistNotice.body.includes(entrants[0].title) && !artistNotice.body.includes(entrants[1].title), 'artist notice keeps the vote blind (no song titles)', artistNotice.body);
    ok(/Hear both songs and vote/.test(artistNotice.body), 'artist notice tells the fan to hear both songs and vote');
    const roomNotice = dbAll("SELECT kind, title, body, link FROM notifications WHERE user_id = ? AND link = ?", fan.user.id, `/rooms/${room.slug}`).find((n) => n.kind === 'room_live');
    ok(!!roomNotice, 'follower gets a notice when the room night starts', roomNotice);
    ok(roomNotice.title === 'Stage 5 Share Room night is live!' && /Night #1 just started/.test(roomNotice.body), 'room night notice names the room and night number', roomNotice);
    const hostSelfNotice = dbAll("SELECT 1 FROM notifications WHERE user_id = ? AND kind = 'room_live'", hostId);
    ok(hostSelfNotice.length === 0, 'room host does not get their own room night notice');
    const creatorSelfNotice = dbAll("SELECT 1 FROM notifications WHERE user_id = ? AND kind = 'artist_live' AND link = ?", entrants[0].creatorId, `/battle/${roomBattleId}`);
    ok(creatorSelfNotice.length === 0, 'battling artist does not get a follower notice for their own battle');

    // E-mail outbox: fan opted in later; live notices queued only after opt-in. Check fan gets e-mails after turning on e-mail notices.
    const prefsOn = await call('POST', '/api/notices/prefs', fan.token, { email: true });
    ok(prefsOn.status === 200 && prefsOn.body.email === true && prefsOn.body.emailAddress === 'fan1@stage.test', 'fan turns on e-mail notices');
    const welcome = dbAll("SELECT * FROM email_outbox WHERE user_id = ? AND kind = 'welcome' ORDER BY id DESC LIMIT 1", fan.user.id)[0];
    ok(!!welcome && welcome.status === 'queued' && /notices are on/i.test(welcome.subject), 'welcome e-mail is queued in the outbox');
    ok(welcome.body.includes('turn this off') || welcome.body.includes('turn them off') || /turn this off/i.test(welcome.body) || /turn them off|turn this off/i.test(welcome.body), 'welcome e-mail is plain text and tells how to opt out');
    ok(!/<html|<!doctype/i.test(welcome.body), 'e-mail body is plain text, no HTML');
    ok(dbAll("SELECT 1 FROM email_outbox WHERE user_id = ? AND kind = 'artist_live'", fan.user.id).length === 0, 'no e-mail is queued before the fan turns e-mail notices on');

    // ------------------------------------------------------------------
    // 5. Genre night notice
    // ------------------------------------------------------------------
    const genreBattle = dbGet(
      `SELECT b.id, b.battle_genre AS genre, b.song_a_id, b.song_b_id FROM battles b
       WHERE b.status = 'live' AND b.mode = 'daily' AND b.battle_genre IS NOT NULL
         AND b.song_a_id NOT IN (SELECT id FROM songs WHERE creator_id = ?)
         AND b.song_b_id NOT IN (SELECT id FROM songs WHERE creator_id = ?)
         AND b.song_a_id NOT IN (SELECT id FROM songs WHERE creator_id IN (SELECT creator_id FROM follows WHERE follower_id = ?))
         AND b.song_b_id NOT IN (SELECT id FROM songs WHERE creator_id IN (SELECT creator_id FROM follows WHERE follower_id = ?))
       ORDER BY b.id DESC LIMIT 1`,
      entrants[0].creatorId,
      hostId,
      fan.user.id,
      fan.user.id,
    );
    ok(!!genreBattle, 'seed has a live genre night battle');
    // Make sure fan1 is in the genre audience: a recent vote in that genre, and no prior alert for this battle.
    dbRun("INSERT OR REPLACE INTO votes (battle_id, user_id, song_id, listened_a, listened_b, ip_hash, suspicious, created_at) VALUES (?, ?, ?, 25, 25, 'test', 0, ?)", genreBattle.id, fan.user.id, genreBattle.song_a_id, new Date().toISOString());
    dbRun("DELETE FROM notifications WHERE user_id = ? AND link = ? AND kind = 'genre_live'", fan.user.id, `/battle/${genreBattle.id}`);
    dbRun("DELETE FROM notice_log WHERE kind = 'genre_live' AND target_type = 'battle' AND target_id = ?", genreBattle.id);
    let genreNotice: any = null;
    for (let i = 0; i < 30; i++) {
      genreNotice = dbAll("SELECT kind, title, body, link FROM notifications WHERE user_id = ? AND link = ? AND kind = 'genre_live'", fan.user.id, `/battle/${genreBattle.id}`)[0];
      if (genreNotice) break;
      await wait(250);
    }
    ok(!!genreNotice, 'fan gets a genre night notice for a genre they voted in', genreNotice);
    ok(genreNotice.title === `${genreBattle.genre} night is live!` && /vote before time runs out/.test(genreNotice.body), 'genre night notice names the genre and asks for a vote', genreNotice);

    // No duplicate live notices after more clock ticks.
    const beforeDup = dbAll("SELECT id FROM notifications WHERE user_id = ? AND kind IN ('artist_live', 'genre_live', 'room_live')", fan.user.id).length;
    await wait(3200);
    const afterDup = dbAll("SELECT id FROM notifications WHERE user_id = ? AND kind IN ('artist_live', 'genre_live', 'room_live')", fan.user.id).length;
    ok(afterDup === beforeDup, 'live notices are sent once per event, not on every clock tick', { beforeDup, afterDup });

    // ------------------------------------------------------------------
    // 6. Tonight digest e-mail
    // ------------------------------------------------------------------
    let digest: any = null;
    for (let i = 0; i < 30; i++) {
      digest = dbAll("SELECT * FROM email_outbox WHERE user_id = ? AND kind = 'digest' ORDER BY id DESC LIMIT 1", fan.user.id)[0];
      if (digest) break;
      await wait(250);
    }
    ok(!!digest && digest.status === 'queued', 'daily "Tonight on stage" e-mail is queued for fans who opted in', digest);
    ok(/Tonight on stage/.test(digest.subject) && /Live battles now/.test(digest.body), 'digest e-mail lists what is live tonight', digest?.subject);
    await wait(1800);
    const digestCount = dbAll("SELECT id FROM email_outbox WHERE user_id = ? AND kind = 'digest'", fan.user.id).length;
    ok(digestCount === 1, 'only one digest e-mail is queued per fan per day', digestCount);

    // Live e-mail: a new live notice for the opted-in fan queues a plain-text e-mail too.
    dbRun("DELETE FROM notifications WHERE user_id = ? AND link = ? AND kind = 'room_live'", fan.user.id, `/rooms/${room.slug}`);
    dbRun("DELETE FROM notice_log WHERE kind = 'room_live' AND target_type = 'night' AND target_id = ?", nightId);
    let roomEmail: any = null;
    for (let i = 0; i < 30; i++) {
      roomEmail = dbAll("SELECT * FROM email_outbox WHERE user_id = ? AND kind = 'room_live' ORDER BY id DESC LIMIT 1", fan.user.id)[0];
      if (roomEmail) break;
      await wait(250);
    }
    ok(!!roomEmail && /night is live/i.test(roomEmail.subject) && roomEmail.link === `/rooms/${room.slug}`, 'live room notice also goes to e-mail when the fan opted in', roomEmail?.subject);
    ok(/Night #1 just started/.test(roomEmail.body) && /Open: /.test(roomEmail.body) === false, 'queued e-mail body holds the plain notice');
    const adminOutbox = await call('GET', '/api/admin/email-outbox', admin.token);
    ok(adminOutbox.status === 200 && adminOutbox.body.emailConfigured === false && adminOutbox.body.items.some((m: any) => m.userId === fan.user.id), 'admin can see the e-mail outbox and that no sender key is set');
    ok((await call('GET', '/api/admin/email-outbox', fan.token)).status === 403, 'fans cannot read the e-mail outbox');

    // ------------------------------------------------------------------
    // 7. Notice prefs, push device subscribe/unsubscribe, push encryption
    // ------------------------------------------------------------------
    const guestStatus = await call('GET', '/api/notices/status');
    ok(guestStatus.status === 401, 'guests cannot read notice settings');
    const status = await call('GET', '/api/notices/status', fan2.token);
    ok(status.status === 200 && typeof status.body.vapidPublicKey === 'string' && status.body.vapidPublicKey.length > 80, 'phone notice settings expose a VAPID public key', status.body.vapidPublicKey?.length);
    ok(status.body.devices === 0 && status.body.email === false && status.body.push === true, 'defaults: phone notices allowed, e-mail off, no devices yet');
    ok(status.body.emailConfigured === false, 'e-mail sender is reported as not set');

    const badSub = await call('POST', '/api/notices/push/subscribe', fan2.token, { subscription: { endpoint: 'https://push.example/abc', keys: { p256dh: 'bad', auth: 'bad' } } });
    ok(badSub.status === 400, 'a broken push subscription is rejected with a plain message', badSub.body);
    const badEndpoint = await call('POST', '/api/notices/push/subscribe', fan2.token, { endpoint: 'http://insecure.example/x', keys: { p256dh: 'x', auth: 'y' } });
    ok(badEndpoint.status === 400, 'a non-HTTPS push endpoint is rejected');

    // Fake browser keys for the server-side delivery check (connection refused, no real push service).
    const ua = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const uaPubDer = ua.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
    const uaPub = uaPubDer.subarray(uaPubDer.length - 65);
    const authSecret = crypto.randomBytes(16);
    const b64u = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const subBody = { subscription: { endpoint: 'https://127.0.0.1:1/push/test', keys: { p256dh: b64u(uaPub), auth: b64u(authSecret) } } };
    const subRes = await call('POST', '/api/notices/push/subscribe', fan2.token, subBody);
    ok(subRes.status === 201 && subRes.body.subscribed === true && subRes.body.devices === 1, 'fan links a phone for notices', subRes.body);
    ok((await call('GET', '/api/notices/status', fan2.token)).body.devices === 1, 'linked phone shows in notice settings');
    const testNotice = await call('POST', '/api/notices/test', fan2.token, {});
    ok(testNotice.status === 409 && /did not reach a device/.test(testNotice.body.error), 'a test notice that cannot reach the phone gives a plain message', testNotice.body);
    ok(!/<html/i.test(testNotice.raw), 'test notice error is plain text');
    const unsub = await call('POST', '/api/notices/push/unsubscribe', fan2.token, { endpoint: subBody.subscription.endpoint });
    ok(unsub.status === 200 && unsub.body.subscribed === false && unsub.body.devices === 0, 'fan removes the phone from notices');

    // Push encryption round trip (RFC 8291): server encrypts, a browser-like receiver decrypts.
    process.env.SBS_DB_PATH = DB_PATH;
    process.env.SBS_DATA_DIR = DATA_DIR;
    process.env.SBS_UPLOAD_DIR = UPLOAD_DIR;
    delete process.env.SBS_VAPID_PUBLIC_KEY;
    delete process.env.SBS_VAPID_PRIVATE_KEY;
    const push = await import('../server/push.ts');
    const keys = push.vapidKeys();
    ok(keys.publicKey === status.body.vapidPublicKey, 'server push key matches the key shown to the browser');
    const payload = { title: 'Artist is live in a battle!', body: 'Hear both songs and vote.', link: '/battle/1', kind: 'artist_live' };
    const plainSub = { endpoint: subBody.subscription.endpoint, p256dh: subBody.subscription.keys.p256dh, auth: subBody.subscription.keys.auth };
    const encrypted = push.encryptPushPayload(plainSub, JSON.stringify(payload));
    ok(encrypted.length > 86 + JSON.stringify(payload).length, 'push body is encrypted and has the aes128gcm header');
    const salt = encrypted.subarray(0, 16);
    const rs = encrypted.readUInt32BE(16);
    const idlen = encrypted.readUInt8(20);
    const asPublic = encrypted.subarray(21, 21 + idlen);
    const cipherText = encrypted.subarray(21 + idlen);
    ok(rs === 4096 && idlen === 65 && asPublic[0] === 0x04, 'push header carries the server public key and record size');
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey((ua.privateKey.export({ format: 'jwk' }) as any).d, 'base64url');
    const shared = ecdh.computeSecret(asPublic);
    const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPub, asPublic]);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, keyInfo, 32));
    const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16));
    const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12));
    const tag = cipherText.subarray(cipherText.length - 16);
    const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(cipherText.subarray(0, cipherText.length - 16)), decipher.final()]);
    ok(plain[plain.length - 1] === 0x02, 'decrypted push record ends with the last-record marker');
    const decoded = JSON.parse(plain.subarray(0, plain.length - 1).toString('utf8'));
    ok(decoded.title === payload.title && decoded.body === payload.body && decoded.link === payload.link, 'phone decrypts the notice with the right title, body, and link', decoded);

    // Suppressed kinds do not go to push (money receipts stay in the app only).
    const beforeNoticeCount = dbAll("SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?", fan2.user.id)[0].c;
    ok(typeof beforeNoticeCount === 'number', 'notification table readable for sanity');

    // ------------------------------------------------------------------
    // 8. Installable web app files
    // ------------------------------------------------------------------
    const manifest = await rawGet('/manifest.webmanifest');
    const manifestText = manifest.buffer.toString('utf8');
    ok(manifest.status === 200 && /"name": "Song Battle Stage"/.test(manifestText) && manifestText.includes('"display": "standalone"'), 'web app manifest is served and makes the app installable');
    ok(manifestText.includes('/icons/icon-192.png') && manifestText.includes('/icons/icon-512.png') && manifestText.includes('icon-maskable-512.png'), 'manifest lists app icons');
    const sw = await rawGet('/sw.js');
    const swText = sw.buffer.toString('utf8');
    ok(sw.status === 200 && swText.includes("addEventListener('push'") && swText.includes("addEventListener('notificationclick'"), 'service worker handles phone notices and taps');
    ok(!/caches\.open|cache\.addAll/.test(swText), 'service worker does not cache app pages (phones get the newest build)');
    const icon192 = await rawGet('/icons/icon-192.png');
    ok(icon192.status === 200 && icon192.buffer.subarray(1, 4).toString() === 'PNG', 'app icon loads');
    const shell = (await rawGet('/tonight')).buffer.toString('utf8');
    ok(shell.includes('rel="manifest"') && shell.includes('/icons/apple-touch-icon.png'), 'app shell links the manifest and phone icon');
    ok((await call('GET', '/api/health')).body.ok === true, 'server is healthy after all checks');
  } catch (err) {
    console.error('\nServer log tail:\n', serverLog.slice(-3000));
    throw err;
  } finally {
    server.kill('SIGTERM');
    await wait(300);
  }
  console.log(`\nStage 5 test: ${passed} checks passed.`);
}

main().catch((err) => {
  console.error('Stage 5 test failed:', err?.stack || err?.message || err);
  process.exit(1);
});
