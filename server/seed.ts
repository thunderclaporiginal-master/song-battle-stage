import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import bcrypt from 'bcryptjs';
import ffmpegPath from 'ffmpeg-static';
import { parseBuffer } from 'music-metadata';
import { db, nowIso, addDaysIso, addHoursIso, addMinutesIso } from './db.ts';
import { AUDIO_DIR, COVER_DIR, GENRES } from './config.ts';
import { createBattle, finalizeBattle, notify } from './engine.ts';
import { sha256 } from './audio.ts';

const execFileAsync = promisify(execFile);

const DEMO = {
  admin: { email: 'admin@stage.test', password: 'Admin123!' },
  creator: { email: 'nova@stage.test', password: 'Creator123!' },
  fan: { email: 'fan1@stage.test', password: 'Fan12345!' },
};

const TABLES = [
  'room_matches', 'room_entries', 'room_nights', 'room_payouts', 'analytics_events',
  'moderation_strikes', 'rooms', 'sponsors', 'payouts', 'ledger', 'refunds', 'prize_awards', 'payments', 'tournament_matches',
  'tournament_entries', 'tournaments', 'challenges', 'champions', 'queue', 'notifications', 'reports', 'follows',
  'blocks', 'messages', 'predictions', 'votes', 'battles', 'songs', 'users',
];

function resetDatabase(): void {
  db.pragma('foreign_keys = OFF');
  for (const table of TABLES) db.prepare(`DELETE FROM ${table}`).run();
  db.prepare("DELETE FROM sqlite_sequence WHERE name IN (" + TABLES.map(() => '?').join(',') + ')').run(...TABLES);
  db.pragma('foreign_keys = ON');
  for (const dir of [AUDIO_DIR, COVER_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (f.startsWith('seed-')) fs.rmSync(path.join(dir, f), { force: true });
    }
  }
}

function midiToFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wave(style: string, phase: number): number {
  const x = phase % 1;
  if (style === 'square') return x < 0.5 ? 1 : -1;
  if (style === 'saw') return 2 * x - 1;
  if (style === 'tri') return 4 * Math.abs(x - 0.5) - 1;
  return Math.sin(phase * Math.PI * 2);
}

interface SynthSpec {
  bpm: number;
  root: number;
  scale: number[];
  style: 'saw' | 'square' | 'sine' | 'tri';
  duration: number;
  seed: number;
}

/** Generates an original, royalty-free synth loop for the demo stage. */
function synthWav(spec: SynthSpec): Buffer {
  const sr = 44100;
  const total = Math.floor(spec.duration * sr);
  const data = new Float32Array(total);
  const stepLen = 60 / spec.bpm / 4;
  const rand = rng(spec.seed * 7919 + 101);
  const scale = spec.scale;
  const prog = [0, scale[5], scale[3], scale[4]];
  const leadPattern = [0, 2, 4, 2, 5, 4, 2, 1, 3, 4, 6, 4, 2, 0, 3, 2];

  for (let i = 0; i < total; i++) {
    const t = i / sr;
    const step = Math.floor(t / stepLen);
    const within = t - step * stepLen;
    const bar = Math.floor(step / 16) % 4;
    const chordRoot = spec.root + prog[bar];

    // Bass: quarter-note pulse with a mid-bar lift.
    let bass = 0;
    if (step % 4 === 0 || step % 8 === 6) {
      const bassFreq = midiToFreq(chordRoot - 12 + (step % 8 === 6 ? 7 : 0));
      const env = Math.exp(-within * (step % 8 === 6 ? 7 : 3));
      bass = 0.36 * env * (Math.sin(2 * Math.PI * bassFreq * t) + 0.35 * Math.sin(4 * Math.PI * bassFreq * t));
    }

    // Pad chord.
    const padEnv = 0.5 + 0.5 * Math.sin(2 * Math.PI * (t / (stepLen * 16)) - 0.5);
    const pad =
      0.075 * padEnv *
      (Math.sin(2 * Math.PI * midiToFreq(chordRoot) * t) +
        Math.sin(2 * Math.PI * midiToFreq(chordRoot + scale[2]) * t) +
        Math.sin(2 * Math.PI * midiToFreq(chordRoot + scale[4]) * t) +
        0.6 * Math.sin(2 * Math.PI * midiToFreq(chordRoot + scale[2] + 12) * t));

    // Lead melody / arpeggio.
    let lead = 0;
    const deg = leadPattern[(step * 3 + spec.seed * 5 + bar * 2) % leadPattern.length];
    const playLead = (step + spec.seed) % 7 !== 0;
    if (playLead) {
      const octave = (step + spec.seed) % 11 < 3 ? 24 : 12;
      const freq = midiToFreq(spec.root + octave + scale[deg % scale.length]);
      const env = Math.exp(-within * 6);
      const trem = 0.75 + 0.25 * Math.sin(2 * Math.PI * 5.5 * t);
      lead = 0.2 * env * trem * wave(spec.style, t * freq);
    }

    // Drums.
    let kick = 0;
    let snare = 0;
    let hat = 0;
    const noise = rand() * 2 - 1;
    if (step % 4 === 0) {
      const kt = within;
      kick = 0.62 * Math.exp(-kt * 16) * Math.sin(2 * Math.PI * (50 * kt + 95 / 28 * (1 - Math.exp(-28 * kt))));
    }
    if (step % 8 === 4) snare = 0.3 * Math.exp(-within * 22) * noise;
    if (step % 2 === 1) hat = 0.1 * Math.exp(-within * 70) * noise;

    // Soft-clip and gentle fades.
    let sample = bass + pad + lead + kick + snare + hat;
    sample = Math.tanh(sample * 1.15) * 0.9;
    const fade = Math.min(1, t / 0.25, (spec.duration - t) / 0.5);
    data[i] = sample * Math.max(fade, 0);
  }

  const buf = Buffer.alloc(44 + total * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + total * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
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
    const s = Math.max(-1, Math.min(1, data[i]));
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return buf;
}

const GENRE_COLORS: Record<string, [string, string, string]> = {
  Pop: ['#ff3d81', '#ff9a3d', '#2a0b1a'],
  'Hip-Hop / Rap': ['#8b5cf6', '#22d3ee', '#130a2a'],
  Trap: ['#a855f7', '#f43f5e', '#130a22'],
  Electronic: ['#00e5ff', '#8b5cf6', '#071326'],
  Rock: ['#ef4444', '#f59e0b', '#220909'],
  Metal: ['#9ca3af', '#dc2626', '#111111'],
  'R&B / Soul': ['#d946ef', '#fb7185', '#220a24'],
  'Gospel / Christian': ['#facc15', '#fde68a', '#1a1405'],
  "Valentine's Day": ['#e11d48', '#fb7185', '#1c0810'],
  Comedy: ['#f97316', '#fde047', '#241204'],
  'Folk / Americana': ['#2dd4bf', '#fbbf24', '#07201d'],
  'What-cha-Wanna-call-it': ['#f472b6', '#38bdf8', '#170a24'],
  Country: ['#f59e0b', '#84cc16', '#1d1507'],
};

function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c] as string));
}

function makeCover(slug: string, title: string, genre: string, index: number): string {
  const [c1, c2, c3] = GENRE_COLORS[genre] || ['#f5b942', '#e63946', '#1a0b14'];
  const initials = title.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('');
  const rings = Array.from({ length: 4 }, (_, r) => {
    const rad = 120 + r * 46 + ((index * 13) % 20);
    return `<circle cx="${300 + (index % 3 - 1) * 40}" cy="${300 - (index % 2) * 30}" r="${rad}" fill="none" stroke="${c2}" stroke-opacity="${0.42 - r * 0.08}" stroke-width="${10 - r}" />`;
  }).join('');
  const bars = Array.from({ length: 18 }, (_, b) => {
    const h = 30 + ((b * 37 + index * 53) % 180);
    return `<rect x="${47 + b * 29}" y="${548 - h / 2}" width="13" height="${h}" rx="6" fill="${c1}" fill-opacity="0.55" />`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c3}"/><stop offset="0.55" stop-color="#0b0710"/><stop offset="1" stop-color="${c3}"/></linearGradient>
    <radialGradient id="glow" cx="50%" cy="38%" r="65%"><stop offset="0" stop-color="${c1}" stop-opacity="0.95"/><stop offset="0.5" stop-color="${c2}" stop-opacity="0.35"/><stop offset="1" stop-color="${c2}" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="600" height="600" fill="url(#bg)"/>
  <rect width="600" height="600" fill="url(#glow)"/>
  ${rings}${bars}
  <text x="300" y="335" text-anchor="middle" font-family="Impact, 'Arial Black', sans-serif" font-size="210" fill="#fff8e7" opacity="0.94">${escapeXml(initials)}</text>
  <text x="300" y="72" text-anchor="middle" font-family="Arial, sans-serif" font-weight="700" font-size="20" letter-spacing="6" fill="#fff8e7" opacity="0.8">${escapeXml(genre.toUpperCase())} · SONG FACE-OFF</text>
</svg>`;
  const file = path.join(COVER_DIR, `seed-${slug}.svg`);
  fs.writeFileSync(file, svg);
  return `/uploads/covers/seed-${slug}.svg`;
}

interface UserSpec {
  email: string;
  password: string;
  name: string;
  handle: string;
  role: 'fan' | 'creator' | 'admin';
  bio?: string;
  accent?: string;
  pro?: boolean;
  proDays?: number;
  fanPass?: boolean;
  fanPassDays?: number;
  points?: number;
}

function createUser(spec: UserSpec): number {
  const now = nowIso();
  const hash = bcrypt.hashSync(spec.password, 8);
  const info = db
    .prepare(
      `INSERT INTO users (email, password_hash, name, handle, role, bio, accent_color, plan, plan_renews_at, fan_pass_until, points, voter_points, wallet_cents, total_earnings_cents, is_demo, last_active_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(
      spec.email,
      hash,
      spec.name,
      spec.handle,
      spec.role,
      spec.bio || '',
      spec.accent || '#f5b942',
      spec.pro ? 'pro' : 'free',
      spec.pro ? addDaysIso(spec.proDays ?? 25) : null,
      spec.fanPass ? addDaysIso(spec.fanPassDays ?? 20) : null,
      spec.points ?? 0,
      spec.points ?? 0,
      spec.pro ? 0 : 0,
      0,
      now,
      now,
    );
  const userId = Number(info.lastInsertRowid);
  db.prepare('UPDATE users SET email_verified_at = ? WHERE id = ?').run(now, userId);
  return userId;
}

interface SongSpec {
  slug: string;
  creator: string;
  title: string;
  genre: string;
  category: 'AI' | 'Hybrid' | 'AI-Assisted' | 'Organic';
  lyrics: string;
  explicit?: boolean;
  openGenre?: boolean;
  bpm: number;
  root: number;
  scale: number[];
  style: 'saw' | 'square' | 'sine' | 'tri';
  duration: number;
  seed: number;
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const PENT = [0, 3, 5, 7, 10];

const LEGACY_SONGS: SongSpec[] = [
  { slug: 'neon-heartbeat', creator: 'novavale', title: 'Neon Heartbeat', genre: 'Pop', category: 'AI', bpm: 118, root: 60, scale: MINOR, style: 'saw', duration: 30, seed: 11, lyrics: 'Streetlights blinking in a major key\nA chrome heart keeps the time\nIf you feel it, sing it back to me\nWe are static, we are shine' },
  { slug: 'midnight-algorithm', creator: 'novavale', title: 'Midnight Algorithm', genre: 'Electronic', category: 'AI', bpm: 126, root: 57, scale: MINOR, style: 'square', duration: 32, seed: 23, lyrics: 'Count the signals in the dark\nEvery pulse a brand new spark' },
  { slug: 'sugar-static', creator: 'novavale', title: 'Sugar Static', genre: 'Pop', category: 'AI-Assisted', bpm: 110, root: 62, scale: MAJOR, style: 'saw', duration: 28, seed: 37, lyrics: 'Sweet like radio fuzz\nTell me that it never was' },
  { slug: 'coral-circuit', creator: 'novavale', title: 'Coral Circuit', genre: 'Electronic', category: 'AI-Assisted', bpm: 122, root: 59, scale: MAJOR, style: 'tri', duration: 30, seed: 41, lyrics: 'Dive into the wire\nEvery wave is getting higher' },
  { slug: 'paper-sun', creator: 'echobloom', title: 'Paper Sun', genre: 'Indie', category: 'Organic', bpm: 96, root: 55, scale: MAJOR, style: 'tri', duration: 31, seed: 53, lyrics: 'I folded up the morning light\nAnd hung it where the roof used to be' },
  { slug: 'ghost-in-the-garden', creator: 'echobloom', title: 'Ghost in the Garden', genre: 'Indie', category: 'Hybrid', bpm: 102, root: 57, scale: MINOR, style: 'saw', duration: 33, seed: 67, lyrics: 'Roses lean toward the door\nNobody walks here anymore' },
  { slug: 'harbor-lights', creator: 'echobloom', title: 'Harbor Lights', genre: 'Pop', category: 'Organic', bpm: 92, root: 60, scale: MAJOR, style: 'sine', duration: 29, seed: 71, lyrics: 'Keep a lamp on for the boats\nKeep a song inside your coat' },
  { slug: 'glass-parade', creator: 'echobloom', title: 'Glass Parade', genre: 'Indie', category: 'Hybrid', bpm: 108, root: 62, scale: MINOR, style: 'square', duration: 30, seed: 83, lyrics: 'Marching through the chandelier\nEvery step a souvenir' },
  { slug: 'static-crown', creator: 'kairojune', title: 'Static Crown', genre: 'Hip-Hop', category: 'Hybrid', bpm: 94, root: 52, scale: MINOR, style: 'saw', duration: 32, seed: 97, lyrics: 'Heavy is the head that wears the noise\nI turned the volume to a choice' },
  { slug: 'gold-on-the-wire', creator: 'kairojune', title: 'Gold on the Wire', genre: 'Hip-Hop', category: 'AI-Assisted', bpm: 88, root: 50, scale: MINOR, style: 'square', duration: 34, seed: 103, lyrics: 'Tightrope walk with a pocket full of light\nLeft the doubt on the other side tonight', explicit: true },
  { slug: 'concrete-halo', creator: 'kairojune', title: 'Concrete Halo', genre: 'Hip-Hop', category: 'AI', bpm: 90, root: 53, scale: MINOR, style: 'saw', duration: 30, seed: 113, lyrics: 'Angels on the overpass\nCounting cars and counting cash' },
  { slug: 'rooftop-sermon', creator: 'kairojune', title: 'Rooftop Sermon', genre: 'Hip-Hop', category: 'AI', bpm: 86, root: 55, scale: MINOR, style: 'tri', duration: 31, seed: 127, lyrics: 'Preach to the skyline, whisper to the street\nMake every heartbeat land on the beat' },
  { slug: 'velvet-thunder', creator: 'lunahart', title: 'Velvet Thunder', genre: 'Rock', category: 'Organic', bpm: 132, root: 52, scale: MINOR, style: 'saw', duration: 31, seed: 131, lyrics: 'Soft as a storm when it hits the ground\nVelvet thunder, hear the sound' },
  { slug: 'wildfire-radio', creator: 'lunahart', title: 'Wildfire Radio', genre: 'Rock', category: 'AI-Assisted', bpm: 124, root: 55, scale: MAJOR, style: 'saw', duration: 30, seed: 149, lyrics: 'Turn it up until the speakers smoke\nEvery station is a spark we woke' },
  { slug: 'afterglow-riot', creator: 'lunahart', title: 'Afterglow Riot', genre: 'Rock', category: 'Hybrid', bpm: 128, root: 50, scale: MINOR, style: 'square', duration: 33, seed: 157, lyrics: 'Burn the setlist, keep the flame\nNobody here remembers your name' },
  { slug: 'porchlight-serenade', creator: 'otisgrey', title: 'Porchlight Serenade', genre: 'Pop', category: 'Organic', bpm: 90, root: 57, scale: MAJOR, style: 'tri', duration: 29, seed: 167, lyrics: 'Two chairs and a mason jar\nA little front-porch guitar' },
  { slug: 'electric-dust', creator: 'otisgrey', title: 'Electric Dust', genre: 'Electronic', category: 'Hybrid', bpm: 120, root: 55, scale: MINOR, style: 'saw', duration: 32, seed: 173, lyrics: 'Golden grit in the machine\nDancing on the in-between' },
];

type SeedCategory = 'AI' | 'Hybrid' | 'AI-Assisted' | 'Organic';

const GENRE_SOUND: Record<string, { bpm: number; root: number; scale: number[]; style: 'saw' | 'square' | 'sine' | 'tri' }> = {
  Country: { bpm: 92, root: 55, scale: MAJOR, style: 'tri' },
  'Hip-Hop / Rap': { bpm: 90, root: 50, scale: MINOR, style: 'square' },
  Trap: { bpm: 74, root: 48, scale: MINOR, style: 'saw' },
  Rock: { bpm: 128, root: 52, scale: MINOR, style: 'saw' },
  Metal: { bpm: 142, root: 47, scale: MINOR, style: 'saw' },
  Pop: { bpm: 116, root: 60, scale: MINOR, style: 'saw' },
  'R&B / Soul': { bpm: 86, root: 56, scale: MINOR, style: 'sine' },
  'Gospel / Christian': { bpm: 98, root: 58, scale: MAJOR, style: 'tri' },
  "Valentine's Day": { bpm: 104, root: 62, scale: MAJOR, style: 'tri' },
  Comedy: { bpm: 122, root: 60, scale: MAJOR, style: 'square' },
  Electronic: { bpm: 124, root: 57, scale: MINOR, style: 'saw' },
  'Folk / Americana': { bpm: 92, root: 55, scale: MAJOR, style: 'tri' },
  'What-cha-Wanna-call-it': { bpm: 110, root: 53, scale: MINOR, style: 'square' },
};

const LYRIC_FLAVOR: Record<string, string> = {
  Country: 'Dust on the dashboard, sun on the fence',
  'Hip-Hop / Rap': 'Pen on the pad, city in the rearview',
  Trap: '808 knocking, lights low in the room',
  Rock: 'Guitars up, windows down, amp on ten',
  Metal: 'Heavy riff rolling like a storm on the wire',
  Pop: 'Big hook ringing through the neon crowd',
  'R&B / Soul': 'Slow groove moving like a velvet tide',
  'Gospel / Christian': 'Sunday morning fire in a steady voice',
  "Valentine's Day": 'Candy hearts and roses in the street',
  Comedy: 'Nobody asked but here is the punchline',
  Electronic: 'Circuits humming in the late-night glow',
  'Folk / Americana': 'Porchlight stories on an acoustic string',
  'What-cha-Wanna-call-it': 'New sounds and music that fits nowhere else.',
};

const STAGE2_SONG_DEFS: Array<[string, string, string, string, SeedCategory, boolean?]> = [
  ['porchlight-serenade', 'Porchlight Serenade', 'Country', 'otisgrey', 'Organic'],
  ['dust-on-the-radio', 'Dust on the Radio', 'Country', 'mayastone', 'Organic'],
  ['tailgate-moon', 'Tailgate Moon', 'Country', 'otisgrey', 'Hybrid'],
  ['backroad-hallelujah', 'Backroad Hallelujah', 'Country', 'mayastone', 'AI', true],
  ['static-crown', 'Static Crown', 'Hip-Hop / Rap', 'kairojune', 'Hybrid'],
  ['gold-on-the-wire', 'Gold on the Wire', 'Hip-Hop / Rap', 'kairojune', 'AI-Assisted'],
  ['rooftop-sermon', 'Rooftop Sermon', 'Hip-Hop / Rap', 'jaxriver', 'AI'],
  ['concrete-halo', 'Concrete Halo', 'Trap', 'jaxriver', 'AI'],
  ['trap-house-prayer', 'Trap House Prayer', 'Trap', 'jaxriver', 'Hybrid'],
  ['ice-on-the-wire', 'Ice on the Wire', 'Trap', 'kairojune', 'AI-Assisted'],
  ['low-end-prophecy', 'Low End Prophecy', 'Trap', 'jaxriver', 'AI', true],
  ['velvet-thunder', 'Velvet Thunder', 'Rock', 'lunahart', 'Organic'],
  ['wildfire-radio', 'Wildfire Radio', 'Rock', 'lunahart', 'AI-Assisted'],
  ['afterglow-riot', 'Afterglow Riot', 'Rock', 'felixfrost', 'Hybrid'],
  ['iron-halo', 'Iron Halo', 'Metal', 'felixfrost', 'Organic'],
  ['blackout-psalm', 'Blackout Psalm', 'Metal', 'felixfrost', 'Hybrid'],
  ['thunder-in-the-bone', 'Thunder in the Bone', 'Metal', 'lunahart', 'AI'],
  ['neon-heartbeat', 'Neon Heartbeat', 'Pop', 'novavale', 'AI'],
  ['sugar-static', 'Sugar Static', 'Pop', 'novavale', 'AI-Assisted'],
  ['harbor-lights', 'Harbor Lights', 'Pop', 'priyarao', 'Organic'],
  ['paper-crown', 'Paper Crown', 'Pop', 'priyarao', 'Hybrid', true],
  ['velvet-morning', 'Velvet Morning', 'R&B / Soul', 'priyarao', 'Hybrid'],
  ['slow-gold', 'Slow Gold', 'R&B / Soul', 'mayastone', 'Organic'],
  ['after-hours-angel', 'After Hours Angel', 'R&B / Soul', 'priyarao', 'AI-Assisted'],
  ['morning-mercy', 'Morning Mercy', 'Gospel / Christian', 'mayastone', 'Organic'],
  ['rise-up-river', 'Rise Up River', 'Gospel / Christian', 'otisgrey', 'Hybrid'],
  ['hallelujah-highway', 'Hallelujah Highway', 'Gospel / Christian', 'mayastone', 'AI'],
  ['candy-heart-radio', 'Candy Heart Radio', "Valentine's Day", 'priyarao', 'Organic'],
  ['february-dreamer', 'February Dreamer', "Valentine's Day", 'novavale', 'AI'],
  ['roses-on-main', 'Roses on Main', "Valentine's Day", 'otisgrey', 'Hybrid'],
  ['my-cat-ate-the-setlist', 'My Cat Ate the Setlist', 'Comedy', 'jaxriver', 'Hybrid'],
  ['group-chat-anthem', 'Group Chat Anthem', 'Comedy', 'felixfrost', 'AI'],
  ['grandma-on-the-dancefloor', 'Grandma on the Dancefloor', 'Comedy', 'lunahart', 'Organic'],
  ['midnight-algorithm', 'Midnight Algorithm', 'Electronic', 'novavale', 'AI'],
  ['coral-circuit', 'Coral Circuit', 'Electronic', 'novavale', 'AI-Assisted'],
  ['electric-dust', 'Electric Dust', 'Electronic', 'otisgrey', 'Hybrid'],
  ['paper-sun', 'Paper Sun', 'Folk / Americana', 'echobloom', 'Organic'],
  ['ghost-in-the-garden', 'Ghost in the Garden', 'Folk / Americana', 'echobloom', 'Hybrid'],
  ['glass-parade', 'Glass Parade', 'Folk / Americana', 'mayastone', 'Hybrid'],
  ['moon-milk-machine', 'Moon Milk Machine', 'What-cha-Wanna-call-it', 'echobloom', 'Hybrid'],
  ['static-lullaby', 'Static Lullaby', 'What-cha-Wanna-call-it', 'jaxriver', 'AI'],
  ['cosmic-accordion', 'Cosmic Accordion', 'What-cha-Wanna-call-it', 'echobloom', 'Organic'],
  ['glitch-in-the-choir', 'Glitch in the Choir', 'What-cha-Wanna-call-it', 'novavale', 'AI', true],
];

const SONGS: SongSpec[] = STAGE2_SONG_DEFS.map(([slug, title, genre, creator, category, openGenre], index) => {
  const sound = GENRE_SOUND[genre];
  const hook = title.toLowerCase();
  return {
    slug,
    creator,
    title,
    genre,
    category,
    openGenre: !!openGenre,
    bpm: sound.bpm + (index % 3) * 2,
    root: sound.root + ((index * 3) % 5),
    scale: sound.scale,
    style: sound.style,
    duration: 24 + (index % 5),
    seed: 101 + index * 17,
    lyrics: `${LYRIC_FLAVOR[genre] || LYRIC_FLAVOR['What-cha-Wanna-call-it']}\nThis one is called ${title}\n${hook}, ${hook}\nTurn it up and let it ride\n${hook}, ${hook}\nWe keep the stage alive tonight`,
  };
});

async function renderSong(spec: SongSpec, index: number): Promise<{ audioUrl: string; coverUrl: string; fileHash: string; fileSize: number; duration: number }> {
  const wav = synthWav({ bpm: spec.bpm, root: spec.root, scale: spec.scale, style: spec.style, duration: spec.duration, seed: spec.seed });
  const wavPath = path.join(AUDIO_DIR, `seed-${spec.slug}.wav`);
  const mp3Path = path.join(AUDIO_DIR, `seed-${spec.slug}.mp3`);
  fs.writeFileSync(wavPath, wav);
  if (!ffmpegPath) throw new Error('ffmpeg-static binary is missing. Run npm rebuild ffmpeg-static.');
  await execFileAsync(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-i', wavPath, '-c:a', 'libmp3lame', '-b:a', '160k', mp3Path]);
  fs.rmSync(wavPath, { force: true });
  const stat = fs.statSync(mp3Path);
  const mp3Buffer = fs.readFileSync(mp3Path);
  const hash = sha256(mp3Buffer);
  let duration = spec.duration;
  try {
    const meta = await parseBuffer(mp3Buffer, { mimeType: 'audio/mpeg', size: mp3Buffer.length }, { duration: true });
    if (meta.format.duration) duration = Math.round(meta.format.duration * 100) / 100;
  } catch { /* keep spec duration */ }
  return { audioUrl: `/uploads/audio/seed-${spec.slug}.mp3`, coverUrl: makeCover(spec.slug, spec.title, spec.genre, index), fileHash: hash, fileSize: stat.size, duration };
}

function insertSong(spec: SongSpec, index: number, creatorId: number, media: { audioUrl: string; coverUrl: string; fileHash: string; fileSize: number; duration: number }): number {
  const info = db
    .prepare(
      `INSERT INTO songs (creator_id, title, genre, category, cover_url, audio_url, lyrics, explicit, duration_sec, file_hash, file_size, normalized, open_genre, plays, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    )
    .run(
      creatorId, spec.title, spec.genre, spec.category, media.coverUrl, media.audioUrl, spec.lyrics, spec.explicit ? 1 : 0,
      media.duration, media.fileHash, media.fileSize, spec.openGenre ? 1 : 0, 3 + ((index * 7) % 19), new Date(Date.now() - (index + 2) * 3600_000).toISOString(),
    );
  return Number(info.lastInsertRowid);
}

interface SeedVote { fan: string; vote: string; predict?: string }
function addSeedVotes(battleId: number, votes: SeedVote[], users: Map<string, number>, songs: Map<string, number>, base: number): void {
  votes.forEach((v, i) => {
    const uid = users.get(v.fan)!;
    const songId = songs.get(v.vote)!;
    const ts = new Date(base + i * 1500).toISOString();
    db.prepare('INSERT INTO votes (battle_id, user_id, song_id, listened_a, listened_b, suspicious, created_at) VALUES (?, ?, ?, 11.5, 12.5, 0, ?)').run(battleId, uid, songId, ts);
    db.prepare('UPDATE users SET points = points + 10, voter_points = voter_points + 10, last_active_at = ? WHERE id = ?').run(ts, uid);
    db.prepare('UPDATE songs SET votes_total = votes_total + 1 WHERE id = ?').run(songId);
    if (v.predict) {
      const predSongId = songs.get(v.predict)!;
      db.prepare('INSERT INTO predictions (battle_id, user_id, song_id, created_at) VALUES (?, ?, ?, ?)').run(battleId, uid, predSongId, ts);
    }
  });
}

function liveBattle(
  opts: {
    a: string;
    b: string;
    mode: string;
    title: string;
    hours?: number;
    minutes?: number;
    featuredHours?: number;
    endsAt?: string;
    battleGenre?: string | null;
    matchReason?: string;
    openGenreUsed?: boolean;
  },
  songs: Map<string, number>,
): number {
  const endsAt = opts.endsAt || (opts.hours ? addHoursIso(opts.hours) : addMinutesIso(opts.minutes ?? 10));
  const id = createBattle({
    songAId: songs.get(opts.a)!,
    songBId: songs.get(opts.b)!,
    mode: opts.mode,
    title: opts.title,
    endsAt,
    featuredHours: opts.featuredHours,
    battleGenre: opts.battleGenre,
    matchReason: opts.matchReason,
    openGenreUsed: opts.openGenreUsed,
    notifyCreators: false,
  });
  // Keep seeded stage battles at the top of the "ending soon" list for demos.
  db.prepare("UPDATE battles SET created_at = ? WHERE id = ?").run(new Date(Date.now() - 60_000).toISOString(), id);
  return id;
}

function finishedBattle(
  opts: {
    a: string;
    b: string;
    mode: string;
    title: string;
    votes: SeedVote[];
    battleGenre?: string | null;
    matchReason?: string;
    openGenreUsed?: boolean;
  },
  songs: Map<string, number>,
  users: Map<string, number>,
  endedAgoMinutes: number,
): number {
  const base = Date.now() - endedAgoMinutes * 60_000;
  const id = createBattle({
    songAId: songs.get(opts.a)!,
    songBId: songs.get(opts.b)!,
    mode: opts.mode,
    title: opts.title,
    endsAt: new Date(base + 30_000).toISOString(),
    startsAt: new Date(base - 3600_000).toISOString(),
    battleGenre: opts.battleGenre,
    matchReason: opts.matchReason,
    openGenreUsed: opts.openGenreUsed,
    notifyCreators: false,
  });
  addSeedVotes(id, opts.votes, users, songs, base + 5_000);
  finalizeBattle(id);
  return id;
}

function addMessage(roomType: string, roomId: number, userId: number, body: string, minutesAgo: number): void {
  db.prepare('INSERT INTO messages (room_type, room_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(
    roomType, roomId, userId, body, new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  );
}

async function seed(): Promise<void> {
  const force = process.argv.includes('--reset');
  const count = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as any).c;
  if (count > 0 && !force) {
    console.log('Database already has accounts. Use "npm run seed -- --reset" to rebuild the demo.');
    return;
  }
  if (force) resetDatabase();

  console.log('Creating demo accounts...');
  const users = new Map<string, number>();
  users.set('stageadmin', createUser({ ...DEMO.admin, name: 'Stage Admin', handle: 'stageadmin', role: 'admin', bio: 'Keeps the stage fair.', accent: '#f5b942' }));
  users.set('novavale', createUser({ email: 'nova@stage.test', password: DEMO.creator.password, name: 'Nova Vale', handle: 'novavale', role: 'creator', pro: true, bio: 'Synth-pop architect. Built in the lab, felt in the chest.', accent: '#ff4d8d', points: 180 }));
  users.set('echobloom', createUser({ email: 'echo@stage.test', password: DEMO.creator.password, name: 'Echo Bloom', handle: 'echobloom', role: 'creator', bio: 'Indie folk from a bedroom full of pedals.', accent: '#2ec4b6', points: 120 }));
  users.set('kairojune', createUser({ email: 'kairo@stage.test', password: DEMO.creator.password, name: 'Kairo June', handle: 'kairojune', role: 'creator', pro: true, bio: 'Hip-hop producer. Drums first, questions later.', accent: '#9b7bff', points: 160 }));
  users.set('lunahart', createUser({ email: 'luna@stage.test', password: DEMO.creator.password, name: 'Luna Hart', handle: 'lunahart', role: 'creator', bio: 'Loud guitars, soft heart.', accent: '#ff6b4a', points: 90 }));
  users.set('otisgrey', createUser({ email: 'otis@stage.test', password: DEMO.creator.password, name: 'Otis Grey', handle: 'otisgrey', role: 'creator', bio: 'Country porch songs and dirty synths.', accent: '#f5b942', points: 70 }));
  users.set('mayastone', createUser({ email: 'maya@stage.test', password: DEMO.creator.password, name: 'Maya Stone', handle: 'mayastone', role: 'creator', pro: true, bio: 'Country, soul, and gospel with a story in every verse.', accent: '#fb923c', points: 110 }));
  users.set('jaxriver', createUser({ email: 'jax@stage.test', password: DEMO.creator.password, name: 'Jax River', handle: 'jaxriver', role: 'creator', bio: 'Trap producer, comedy writer, and What-cha-Wanna-call-it tinkerer.', accent: '#a78bfa', points: 95 }));
  users.set('priyarao', createUser({ email: 'priya@stage.test', password: DEMO.creator.password, name: 'Priya Rao', handle: 'priyarao', role: 'creator', bio: 'Pop and R&B / Soul singer with a soft spot for love songs.', accent: '#f472b6', points: 85 }));
  users.set('felixfrost', createUser({ email: 'felix@stage.test', password: DEMO.creator.password, name: 'Felix Frost', handle: 'felixfrost', role: 'creator', bio: 'Metal riffs, rock edges, and one very strange group chat.', accent: '#9ca3af', points: 80 }));

  const fans: Array<[string, string, boolean, string]> = [
    ['rileyfan', 'Riley Fan', true, '#f5b942'],
    ['jordanears', 'Jordan Ears', true, '#22d3ee'],
    ['mikavoss', 'Mika Voss', false, '#ff6b9d'],
    ['andrelake', 'Andre Lake', false, '#84cc16'],
    ['sanapark', 'Sana Park', false, '#a78bfa'],
    ['theomiles', 'Theo Miles', false, '#fb923c'],
    ['niacruz', 'Nia Cruz', false, '#34d399'],
    ['devshah', 'Dev Shah', false, '#60a5fa'],
  ];
  fans.forEach(([handle, name, pass, accent], i) => {
    users.set(handle, createUser({
      email: `fan${i + 1}@stage.test`, password: DEMO.fan.password, name, handle, role: 'fan', fanPass: pass,
      fanPassDays: 20, accent, bio: i === 0 ? 'Judge the song, not the label.' : 'Here for the blind battles.',
    }));
  });
  console.log(`  ${users.size} accounts`);

  console.log('Rendering 17 original demo tracks (this takes a few seconds)...');
  const songs = new Map<string, number>();
  const songSpecs = new Map<string, SongSpec>();
  for (let i = 0; i < SONGS.length; i++) {
    const spec = SONGS[i];
    const media = await renderSong(spec, i);
    const id = insertSong(spec, i, users.get(spec.creator)!, media);
    songs.set(spec.slug, id);
    songSpecs.set(spec.slug, spec);
    if ((i + 1) % 4 === 0 || i === SONGS.length - 1) console.log(`  rendered ${i + 1}/${SONGS.length}`);
  }

  console.log('Seeding finished battles, live battles, votes, predictions, and chat...');
  finishedBattle({
    a: 'wildfire-radio', b: 'coral-circuit', mode: 'open_war', title: 'Open War: Fire vs Wires',
    votes: [
      { fan: 'rileyfan', vote: 'wildfire-radio', predict: 'wildfire-radio' },
      { fan: 'jordanears', vote: 'wildfire-radio', predict: 'coral-circuit' },
      { fan: 'mikavoss', vote: 'wildfire-radio', predict: 'wildfire-radio' },
      { fan: 'andrelake', vote: 'coral-circuit', predict: 'coral-circuit' },
      { fan: 'sanapark', vote: 'wildfire-radio', predict: 'wildfire-radio' },
      { fan: 'theomiles', vote: 'wildfire-radio', predict: 'coral-circuit' },
      { fan: 'niacruz', vote: 'wildfire-radio', predict: 'wildfire-radio' },
      { fan: 'devshah', vote: 'coral-circuit', predict: 'coral-circuit' },
    ],
  }, songs, users, 180);
  finishedBattle({
    a: 'harbor-lights', b: 'rooftop-sermon', mode: 'open_war', title: 'Open War: Harbor vs Rooftop',
    votes: [
      { fan: 'rileyfan', vote: 'rooftop-sermon', predict: 'rooftop-sermon' },
      { fan: 'jordanears', vote: 'harbor-lights', predict: 'rooftop-sermon' },
      { fan: 'mikavoss', vote: 'rooftop-sermon', predict: 'harbor-lights' },
      { fan: 'andrelake', vote: 'rooftop-sermon', predict: 'rooftop-sermon' },
      { fan: 'sanapark', vote: 'harbor-lights', predict: 'rooftop-sermon' },
      { fan: 'theomiles', vote: 'rooftop-sermon', predict: 'rooftop-sermon' },
      { fan: 'niacruz', vote: 'rooftop-sermon', predict: 'harbor-lights' },
      { fan: 'devshah', vote: 'harbor-lights', predict: 'harbor-lights' },
    ],
  }, songs, users, 420);
  finishedBattle({
    a: 'glass-parade', b: 'electric-dust', mode: 'category_war', title: 'Category War: Hybrid vs Hybrid',
    votes: [
      { fan: 'rileyfan', vote: 'glass-parade' },
      { fan: 'jordanears', vote: 'electric-dust' },
      { fan: 'mikavoss', vote: 'glass-parade' },
      { fan: 'andrelake', vote: 'electric-dust' },
      { fan: 'sanapark', vote: 'glass-parade' },
    ],
  }, songs, users, 780);

  // Live battles: IDs are fixed in creation order for the demo chat below.
  const featuredId = liveBattle({ a: 'neon-heartbeat', b: 'velvet-thunder', mode: 'open_war', title: 'Open War: Pop vs Rock', hours: 36, featuredHours: 48 }, songs);
  const openId = liveBattle({ a: 'static-crown', b: 'paper-sun', mode: 'open_war', title: 'Open War: Crown vs Sun', hours: 40 }, songs);
  const genreId = liveBattle({ a: 'sugar-static', b: 'porchlight-serenade', mode: 'genre_war', title: 'Genre War: Pop Night', hours: 44 }, songs);
  const categoryId = liveBattle({ a: 'midnight-algorithm', b: 'concrete-halo', mode: 'category_war', title: 'Category War: AI vs AI', hours: 44 }, songs);
  const dailyId = liveBattle({ a: 'gold-on-the-wire', b: 'ghost-in-the-garden', mode: 'daily', title: 'Daily Champion', hours: 20 }, songs);

  const now = Date.now();
  addSeedVotes(featuredId, [
    { fan: 'jordanears', vote: 'neon-heartbeat', predict: 'neon-heartbeat' },
    { fan: 'mikavoss', vote: 'velvet-thunder', predict: 'velvet-thunder' },
    { fan: 'andrelake', vote: 'neon-heartbeat', predict: 'neon-heartbeat' },
    { fan: 'theomiles', vote: 'neon-heartbeat' },
  ], users, songs, now - 9 * 60_000);
  addSeedVotes(openId, [
    { fan: 'jordanears', vote: 'static-crown', predict: 'static-crown' },
    { fan: 'mikavoss', vote: 'paper-sun' },
    { fan: 'niacruz', vote: 'static-crown' },
  ], users, songs, now - 8 * 60_000);
  addSeedVotes(genreId, [
    { fan: 'andrelake', vote: 'sugar-static' },
    { fan: 'sanapark', vote: 'sugar-static', predict: 'porchlight-serenade' },
    { fan: 'devshah', vote: 'porchlight-serenade' },
  ], users, songs, now - 7 * 60_000);
  addSeedVotes(categoryId, [
    { fan: 'jordanears', vote: 'midnight-algorithm', predict: 'midnight-algorithm' },
    { fan: 'mikavoss', vote: 'concrete-halo' },
    { fan: 'andrelake', vote: 'midnight-algorithm' },
  ], users, songs, now - 6 * 60_000);
  addSeedVotes(dailyId, [
    { fan: 'rileyfan', vote: 'gold-on-the-wire', predict: 'gold-on-the-wire' },
    { fan: 'jordanears', vote: 'ghost-in-the-garden' },
    { fan: 'mikavoss', vote: 'gold-on-the-wire', predict: 'ghost-in-the-garden' },
    { fan: 'sanapark', vote: 'gold-on-the-wire' },
  ], users, songs, now - 5 * 60_000);

  // Seed chat for live battle rooms.
  addMessage('battle', featuredId, users.get('rileyfan')!, 'Okay, A has a hook that will not leave my head.', 22);
  addMessage('battle', featuredId, users.get('jordanears')!, 'B is hitting harder on the drums though. This is close.', 18);
  addMessage('battle', featuredId, users.get('mikavoss')!, 'I need 20 seconds? I needed one. Both go hard.', 12);
  addMessage('battle', featuredId, users.get('sanapark')!, 'Listen twice. Then vote with your chest.', 7);
  addMessage('battle', openId, users.get('theomiles')!, 'The beat switch on A is nasty.', 15);
  addMessage('battle', openId, users.get('niacruz')!, 'B feels like a rainy window. Different energy.', 9);
  addMessage('battle', genreId, users.get('devshah')!, 'Pop night is stacked. Do not make me choose.', 11);
  addMessage('battle', categoryId, users.get('jordanears')!, 'Two electronic heavyweights. Speakers up.', 13);
  addMessage('battle', dailyId, users.get('rileyfan')!, 'Daily Champion is live. Winner takes the belt.', 16);

  // Seed DMs as creator profile comments.
  addMessage('profile', users.get('novavale')!, users.get('rileyfan')!, 'Neon Heartbeat has been on repeat all week. 🔥', 200);
  addMessage('profile', users.get('novavale')!, users.get('jordanears')!, 'That chorus is huge. When is the next battle?', 140);
  addMessage('profile', users.get('lunahart')!, users.get('mikavoss')!, 'Velvet Thunder live would break the roof.', 100);

  console.log('Seed complete.');
  console.log(`  Demo fan:     ${DEMO.fan.email} / ${DEMO.fan.password} (Fan Pass)`);
  console.log(`  Demo creator: ${DEMO.creator.email} / ${DEMO.creator.password} (Creator Pro)`);
  console.log(`  Other creators: echo@stage.test, kairo@stage.test, luna@stage.test, otis@stage.test / ${DEMO.creator.password}`);
  console.log(`  Demo admin:   ${DEMO.admin.email} / ${DEMO.admin.password}`);
  console.log(`  Live battles: featured=#${featuredId}, daily=#${dailyId}, open=#${openId}, genre=#${genreId}, category=#${categoryId}`);
}

// Stage 3 demo records: a pending rematch, an upcoming weekend tournament, a finished
// tournament with prize payout records, and sample items for the admin money queue.
function seedStage3Demo(users: Map<string, number>, songs: Map<string, number>, popFinishedId: number, openWarLiveId: number): void {
  const now = Date.now();
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
  const adminId = users.get('stageadmin')!;
  const addLedgerRow = (userId: number, kind: string, amountCents: number, description: string, refType: string | null, refId: number | null, at: string) => {
    db.prepare('INSERT INTO ledger (user_id, kind, amount_cents, description, ref_type, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      userId, kind, amountCents, description, refType, refId, at,
    );
  };
  let receiptSeq = 0;
  const nextReceipt = () => `SBS-TDEMO${String(++receiptSeq).padStart(4, '0')}`;

  // Pending rematch on the Pop Battle (Nova asks Priya for another round).
  const rematchExisting = db.prepare("SELECT id FROM challenges WHERE kind = 'rematch' AND battle_id = ? LIMIT 1").get(popFinishedId);
  if (!rematchExisting) {
    db.prepare(
      `INSERT INTO challenges (kind, challenger_id, challenged_id, challenger_song_id, challenged_song_id, battle_id, status, message, created_at, expires_at)
       VALUES ('rematch', ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    ).run(
      users.get('novavale')!, users.get('priyarao')!, songs.get('sugar-static')!, songs.get('paper-crown')!, popFinishedId,
      'Run it back.', iso(20 * 60_000), addHoursIso(24),
    );
  }

  // Upcoming weekend tournament: same genre by default (Pop) with early access for Creator Pro members.
  // Open Genre is not forced. An Open Genre tournament only happens when the organizer chooses it.
  const tInfo = db
    .prepare(
      `INSERT INTO tournaments (name, mode, description, status, entry_fee_cents, prize_pool_cents, platform_fee_cents, max_entries, starts_at, early_access_until, genre, created_by, created_at)
       VALUES (?, 'weekend', ?, 'upcoming', 500, 0, 0, 8, ?, ?, ?, ?, ?)`,
    )
    .run(
      'Weekend Knockout · Pop',
      '8 Pop songs. One bracket. Same genre stays the default. Bracket battles start and advance automatically when the tournament fills or the start time arrives.',
      addDaysIso(2), addHoursIso(12), 'Pop', adminId, nowIso(),
    );
  const upcomingId = Number(tInfo.lastInsertRowid);

  // Finished weekend tournament with a full 8-song bracket and prize payout records.
  const entryDefs: Array<[string, string]> = [
    ['echobloom', 'cosmic-accordion'], ['kairojune', 'gold-on-the-wire'], ['lunahart', 'wildfire-radio'], ['otisgrey', 'tailgate-moon'],
    ['mayastone', 'backroad-hallelujah'], ['jaxriver', 'trap-house-prayer'], ['priyarao', 'paper-crown'], ['felixfrost', 'blackout-psalm'],
  ];
  const startedAt = iso(3 * 24 * 3600_000);
  const finishedAt = iso(2 * 24 * 3600_000 + 3600_000);
  const ftInfo = db
    .prepare(
      `INSERT INTO tournaments (name, mode, description, status, entry_fee_cents, prize_pool_cents, platform_fee_cents, max_entries, starts_at, early_access_until, winner_song_id, runner_up_song_id, genre, created_by, created_at, started_at, finished_at)
       VALUES (?, 'weekend', ?, 'finished', 500, 4000, 600, 8, ?, NULL, ?, ?, NULL, ?, ?, ?, ?)`,
    )
    .run(
      'Last Weekend · Open Genre Cup',
      'The first weekend knockout. Full 8-song bracket, automatic advances, prize payout records for the champion and runner-up.',
      startedAt, songs.get('cosmic-accordion')!, songs.get('gold-on-the-wire')!, adminId, startedAt, startedAt, finishedAt,
    );
  const finishedTournamentId = Number(ftInfo.lastInsertRowid);
  const entryIds = new Map<string, number>();
  entryDefs.forEach(([handle, slug], index) => {
    const userId = users.get(handle)!;
    const songId = songs.get(slug)!;
    const receipt = nextReceipt();
    const pInfo = db
      .prepare(
        `INSERT INTO payments (user_id, purpose, amount_cents, platform_fee_cents, creator_id, status, provider, meta, receipt_code, created_at, paid_at)
         VALUES (?, 'tournament_entry', 500, 0, NULL, 'paid', 'test', ?, ?, ?, ?)`,
      )
      .run(userId, JSON.stringify({ tournamentId: finishedTournamentId, songId, summary: 'Last Weekend · Open Genre Cup · entry fee' }), receipt, startedAt, startedAt);
    const eInfo = db
      .prepare('INSERT INTO tournament_entries (tournament_id, user_id, song_id, seed, paid_cents, created_at) VALUES (?, ?, ?, ?, 500, ?)')
      .run(finishedTournamentId, userId, songId, index + 1, startedAt);
    entryIds.set(handle, Number(eInfo.lastInsertRowid));
    addLedgerRow(userId, 'entry_fee', -500, 'Last Weekend · Open Genre Cup · entry fee', 'payment', Number(pInfo.lastInsertRowid), startedAt);
  });
  const match = (round: number, position: number, aHandle: string, bHandle: string, winnerHandle: string) => {
    db.prepare(
      `INSERT INTO tournament_matches (tournament_id, round, position, song_a_id, song_b_id, winner_song_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'done', ?)`,
    ).run(
      finishedTournamentId, round, position,
      songs.get(entryDefs.find(([h]) => h === aHandle)![1])!, songs.get(entryDefs.find(([h]) => h === bHandle)![1])!,
      songs.get(entryDefs.find(([h]) => h === winnerHandle)![1])!, startedAt,
    );
  };
  match(1, 0, 'echobloom', 'felixfrost', 'echobloom');
  match(1, 1, 'otisgrey', 'mayastone', 'mayastone');
  match(1, 2, 'kairojune', 'priyarao', 'kairojune');
  match(1, 3, 'lunahart', 'jaxriver', 'lunahart');
  match(2, 0, 'echobloom', 'mayastone', 'echobloom');
  match(2, 1, 'kairojune', 'lunahart', 'kairojune');
  match(3, 0, 'echobloom', 'kairojune', 'echobloom');

  // Prize payout records: pool $40.00, platform cut $6.00, net $34.00 → champion $23.80, runner-up $10.20.
  const awards: Array<{ handle: string; slug: string; place: number; label: string; cents: number }> = [
    { handle: 'echobloom', slug: 'cosmic-accordion', place: 1, label: 'Champion', cents: 2380 },
    { handle: 'kairojune', slug: 'gold-on-the-wire', place: 2, label: 'Runner-up', cents: 1020 },
  ];
  for (const a of awards) {
    const userId = users.get(a.handle)!;
    db.prepare('UPDATE users SET wallet_cents = wallet_cents + ?, total_earnings_cents = total_earnings_cents + ? WHERE id = ?').run(a.cents, a.cents, userId);
    db.prepare('INSERT INTO prize_awards (tournament_id, user_id, song_id, place, label, amount_cents, platform_fee_cents, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      finishedTournamentId, userId, songs.get(a.slug)!, a.place, a.label, a.cents, a.place === 1 ? 600 : 0, finishedAt,
    );
    addLedgerRow(userId, 'prize', a.cents, `Last Weekend · Open Genre Cup · ${a.label} prize`, 'tournament', finishedTournamentId, finishedAt);
  }
  addLedgerRow(adminId, 'platform_fee', 600, 'Platform cut (15%) · Last Weekend · Open Genre Cup prize pool', 'tournament', finishedTournamentId, finishedAt);

  // Admin money queue demo: one payout request, one payout dispute, one refund request, one failed payment.
  // 1) Echo requests a $10.00 test payout from prize money.
  const echoId = users.get('echobloom')!;
  const payoutReqAt = iso(30 * 3600_000);
  db.prepare('UPDATE users SET wallet_cents = wallet_cents - 1000 WHERE id = ?').run(echoId);
  const prInfo = db
    .prepare("INSERT INTO payouts (user_id, amount_cents, method, destination, status, created_at) VALUES (?, 1000, 'bank_test', ?, 'requested', ?)")
    .run(echoId, 'Test bank •••• 4242', payoutReqAt);
  addLedgerRow(echoId, 'payout_requested', -1000, 'Payout request · Test bank transfer', 'payout', Number(prInfo.lastInsertRowid), payoutReqAt);

  // 2) Kairo was marked paid in test mode, then opened a dispute.
  const kairoId = users.get('kairojune')!;
  const payoutPaidAt = iso(26 * 3600_000);
  db.prepare('UPDATE users SET wallet_cents = wallet_cents - 1000 WHERE id = ?').run(kairoId);
  const dpInfo = db
    .prepare(
      "INSERT INTO payouts (user_id, amount_cents, method, destination, status, admin_note, reference, created_at, processed_at, processed_by, dispute_reason) VALUES (?, 1000, 'paypal', ?, 'disputed', 'Marked paid in test mode. No real money moved.', 'TEST-PAYOUT-0002', ?, ?, ?, ?)",
    )
    .run(kairoId, 'kairo@stage.test (PayPal test)', payoutPaidAt, payoutPaidAt, adminId, 'I did not get the test payout. Please check.');
  addLedgerRow(kairoId, 'payout_requested', -1000, 'Payout request · PayPal (test)', 'payout', Number(dpInfo.lastInsertRowid), payoutPaidAt);

  // 3) Riley tipped $3.00 in the live Open War battle, then asked for a refund.
  const rileyId = users.get('rileyfan')!;
  const jaxId = users.get('jaxriver')!;
  const tipAt = iso(40 * 60_000);
  const tipFee = 30;
  const tipNet = 270;
  const tipInfo = db
    .prepare(
      `INSERT INTO payments (user_id, purpose, amount_cents, platform_fee_cents, creator_id, status, provider, meta, receipt_code, created_at, paid_at)
       VALUES (?, 'tip', 300, ?, ?, 'paid', 'test', ?, ?, ?, ?)`,
    )
    .run(rileyId, tipFee, jaxId, JSON.stringify({ battleId: openWarLiveId, battleTitle: 'Open War · Open Genre', side: 'A', summary: 'Tip · Song A in "Open War · Open Genre"' }), nextReceipt(), tipAt, tipAt);
  const tipPaymentId = Number(tipInfo.lastInsertRowid);
  db.prepare('UPDATE users SET wallet_cents = wallet_cents + ?, total_earnings_cents = total_earnings_cents + ? WHERE id = ?').run(tipNet, tipNet, jaxId);
  addLedgerRow(jaxId, 'tip', tipNet, 'Tip from Riley Fan in "Open War · Open Genre"', 'payment', tipPaymentId, tipAt);
  addLedgerRow(rileyId, 'tip_sent', -300, 'Tip to the artist behind Song A in "Open War · Open Genre"', 'payment', tipPaymentId, tipAt);
  addLedgerRow(adminId, 'platform_fee', tipFee, `Platform cut (10%) on tip payment #${tipPaymentId}`, 'payment', tipPaymentId, tipAt);
  db.prepare("INSERT INTO refunds (payment_id, user_id, amount_cents, reason, status, created_at) VALUES (?, ?, 300, ?, 'requested', ?)").run(
    tipPaymentId, rileyId, 'I tapped tip by mistake. Please refund.', iso(35 * 60_000),
  );

  // 4) Jordan tried to tip $5.00 with the declined test card.
  const jordanId = users.get('jordanears')!;
  db.prepare(
    `INSERT INTO payments (user_id, purpose, amount_cents, platform_fee_cents, creator_id, status, provider, meta, failure_reason, created_at)
     VALUES (?, 'tip', 500, 50, ?, 'failed', 'test', ?, 'Test card declined.', ?)`,
  ).run(jordanId, jaxId, JSON.stringify({ battleId: openWarLiveId, battleTitle: 'Open War · Open Genre', side: 'A', summary: 'Tip · Song A in "Open War · Open Genre"' }), iso(25 * 60_000));

  console.log(`  Stage 3 demo: upcoming tournament #${upcomingId}, finished tournament #${finishedTournamentId} with prize records, sample admin money queue items.`);
}

async function seedStage2(): Promise<void> {
  const force = process.argv.includes('--reset');
  const count = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as any).c;
  if (count > 0 && !force) {
    console.log('Database already has accounts. Use "npm run seed -- --reset" to rebuild the demo.');
    return;
  }
  if (force) resetDatabase();

  console.log('Creating demo accounts...');
  const users = new Map<string, number>();
  users.set('stageadmin', createUser({ ...DEMO.admin, name: 'Stage Admin', handle: 'stageadmin', role: 'admin', bio: 'Keeps the stage fair.', accent: '#f5b942' }));
  users.set('novavale', createUser({ email: 'nova@stage.test', password: DEMO.creator.password, name: 'Nova Vale', handle: 'novavale', role: 'creator', pro: true, bio: 'Synth-pop architect. Built in the lab, felt in the chest.', accent: '#ff4d8d', points: 180 }));
  users.set('echobloom', createUser({ email: 'echo@stage.test', password: DEMO.creator.password, name: 'Echo Bloom', handle: 'echobloom', role: 'creator', bio: 'Folk / Americana and What-cha-Wanna-call-it from a bedroom full of pedals.', accent: '#2ec4b6', points: 120 }));
  users.set('kairojune', createUser({ email: 'kairo@stage.test', password: DEMO.creator.password, name: 'Kairo June', handle: 'kairojune', role: 'creator', pro: true, bio: 'Hip-Hop / Rap and Trap producer. Drums first, questions later.', accent: '#9b7bff', points: 160 }));
  users.set('lunahart', createUser({ email: 'luna@stage.test', password: DEMO.creator.password, name: 'Luna Hart', handle: 'lunahart', role: 'creator', bio: 'Loud guitars, soft heart.', accent: '#ff6b4a', points: 90 }));
  users.set('otisgrey', createUser({ email: 'otis@stage.test', password: DEMO.creator.password, name: 'Otis Grey', handle: 'otisgrey', role: 'creator', bio: 'Country porch songs and dirty synths.', accent: '#f5b942', points: 70 }));
  users.set('mayastone', createUser({ email: 'maya@stage.test', password: DEMO.creator.password, name: 'Maya Stone', handle: 'mayastone', role: 'creator', pro: true, bio: 'Country, soul, and gospel with a story in every verse.', accent: '#fb923c', points: 110 }));
  users.set('jaxriver', createUser({ email: 'jax@stage.test', password: DEMO.creator.password, name: 'Jax River', handle: 'jaxriver', role: 'creator', bio: 'Trap producer, comedy writer, and What-cha-Wanna-call-it tinkerer.', accent: '#a78bfa', points: 95 }));
  users.set('priyarao', createUser({ email: 'priya@stage.test', password: DEMO.creator.password, name: 'Priya Rao', handle: 'priyarao', role: 'creator', bio: 'Pop and R&B / Soul singer with a soft spot for love songs.', accent: '#f472b6', points: 85 }));
  users.set('felixfrost', createUser({ email: 'felix@stage.test', password: DEMO.creator.password, name: 'Felix Frost', handle: 'felixfrost', role: 'creator', bio: 'Metal riffs, rock edges, and one very strange group chat.', accent: '#9ca3af', points: 80 }));

  const fans: Array<[string, string, boolean, string]> = [
    ['rileyfan', 'Riley Fan', true, '#f5b942'],
    ['jordanears', 'Jordan Ears', true, '#22d3ee'],
    ['mikavoss', 'Mika Voss', false, '#ff6b9d'],
    ['andrelake', 'Andre Lake', false, '#84cc16'],
    ['sanapark', 'Sana Park', false, '#a78bfa'],
    ['theomiles', 'Theo Miles', false, '#fb923c'],
    ['niacruz', 'Nia Cruz', false, '#34d399'],
    ['devshah', 'Dev Shah', false, '#60a5fa'],
  ];
  fans.forEach(([handle, name, pass, accent], i) => {
    users.set(handle, createUser({
      email: `fan${i + 1}@stage.test`, password: DEMO.fan.password, name, handle, role: 'fan', fanPass: pass,
      fanPassDays: 20, accent, bio: i === 0 ? 'Judge the song, not the label.' : 'Here for the blind battles.',
    }));
  });
  console.log(`  ${users.size} accounts`);

  console.log(`Rendering ${SONGS.length} original demo tracks across ${GENRES.length} locked genres (this takes a little while)...`);
  const songs = new Map<string, number>();
  for (let i = 0; i < SONGS.length; i++) {
    const spec = SONGS[i];
    const media = await renderSong(spec, i);
    const id = insertSong(spec, i, users.get(spec.creator)!, media);
    songs.set(spec.slug, id);
    if ((i + 1) % 8 === 0 || i === SONGS.length - 1) console.log(`  rendered ${i + 1}/${SONGS.length}`);
  }

  console.log('Seeding follows, finished battles, 13 live Daily Champion battles, and an Open War...');
  const followPairs: Array<[string, string]> = [
    ['rileyfan', 'novavale'], ['rileyfan', 'mayastone'], ['jordanears', 'novavale'], ['jordanears', 'kairojune'],
    ['mikavoss', 'lunahart'], ['mikavoss', 'priyarao'], ['andrelake', 'echobloom'], ['andrelake', 'jaxriver'],
    ['sanapark', 'novavale'], ['sanapark', 'otisgrey'], ['theomiles', 'felixfrost'], ['theomiles', 'mayastone'],
    ['niacruz', 'priyarao'], ['devshah', 'kairojune'], ['devshah', 'echobloom'], ['novavale', 'mayastone'],
  ];
  for (const [follower, creator] of followPairs) {
    db.prepare('INSERT OR IGNORE INTO follows (follower_id, creator_id, created_at) VALUES (?, ?, ?)').run(users.get(follower)!, users.get(creator)!, new Date(Date.now() - 6 * 3600_000).toISOString());
  }

  const countryFinishedId = finishedBattle({
    a: 'tailgate-moon', b: 'dust-on-the-radio', mode: 'quick', title: 'Country Battle', battleGenre: 'Country',
    matchReason: 'Same genre (Country) · Similar win record · Both creators active recently',
    votes: [
      { fan: 'rileyfan', vote: 'tailgate-moon', predict: 'tailgate-moon' },
      { fan: 'jordanears', vote: 'tailgate-moon', predict: 'dust-on-the-radio' },
      { fan: 'mikavoss', vote: 'dust-on-the-radio', predict: 'dust-on-the-radio' },
      { fan: 'andrelake', vote: 'tailgate-moon', predict: 'tailgate-moon' },
      { fan: 'sanapark', vote: 'tailgate-moon' },
      { fan: 'theomiles', vote: 'dust-on-the-radio' },
    ],
  }, songs, users, 240);

  const popFinishedId = finishedBattle({
    a: 'sugar-static', b: 'paper-crown', mode: 'quick', title: 'Pop Battle', battleGenre: 'Pop',
    matchReason: 'Same genre (Pop) · Open category (AI-Assisted vs Hybrid) · Similar win record',
    votes: [
      { fan: 'rileyfan', vote: 'sugar-static', predict: 'sugar-static' },
      { fan: 'jordanears', vote: 'paper-crown', predict: 'paper-crown' },
      { fan: 'mikavoss', vote: 'paper-crown', predict: 'sugar-static' },
      { fan: 'andrelake', vote: 'sugar-static', predict: 'sugar-static' },
      { fan: 'sanapark', vote: 'paper-crown', predict: 'paper-crown' },
      { fan: 'theomiles', vote: 'paper-crown', predict: 'sugar-static' },
      { fan: 'niacruz', vote: 'paper-crown', predict: 'paper-crown' },
    ],
  }, songs, users, 420);

  const trapFinishedId = finishedBattle({
    a: 'trap-house-prayer', b: 'ice-on-the-wire', mode: 'quick', title: 'Trap Battle', battleGenre: 'Trap',
    matchReason: 'Same genre (Trap) · Similar win record · Both creators active recently',
    votes: [
      { fan: 'rileyfan', vote: 'trap-house-prayer' },
      { fan: 'jordanears', vote: 'trap-house-prayer', predict: 'trap-house-prayer' },
      { fan: 'mikavoss', vote: 'ice-on-the-wire', predict: 'ice-on-the-wire' },
      { fan: 'andrelake', vote: 'trap-house-prayer' },
      { fan: 'sanapark', vote: 'trap-house-prayer' },
      { fan: 'theomiles', vote: 'ice-on-the-wire' },
      { fan: 'niacruz', vote: 'trap-house-prayer' },
    ],
  }, songs, users, 600);

  const whatchFinishedId = finishedBattle({
    a: 'static-lullaby', b: 'cosmic-accordion', mode: 'quick', title: 'What-cha-Wanna-call-it Battle', battleGenre: 'What-cha-Wanna-call-it',
    matchReason: 'Same genre (What-cha-Wanna-call-it) · Open category (AI vs Organic) · Similar win record',
    votes: [
      { fan: 'rileyfan', vote: 'cosmic-accordion', predict: 'cosmic-accordion' },
      { fan: 'jordanears', vote: 'static-lullaby', predict: 'static-lullaby' },
      { fan: 'mikavoss', vote: 'cosmic-accordion' },
      { fan: 'andrelake', vote: 'cosmic-accordion' },
      { fan: 'sanapark', vote: 'static-lullaby' },
      { fan: 'theomiles', vote: 'cosmic-accordion' },
    ],
  }, songs, users, 780);

  const openFinishedId = finishedBattle({
    a: 'backroad-hallelujah', b: 'paper-crown', mode: 'open_genre', title: 'Open Genre: Backroad vs Paper Crown',
    battleGenre: null, openGenreUsed: true, matchReason: 'Open Genre chosen by both · Similar win record',
    votes: [
      { fan: 'rileyfan', vote: 'backroad-hallelujah', predict: 'paper-crown' },
      { fan: 'jordanears', vote: 'paper-crown', predict: 'paper-crown' },
      { fan: 'mikavoss', vote: 'paper-crown', predict: 'backroad-hallelujah' },
      { fan: 'andrelake', vote: 'backroad-hallelujah' },
      { fan: 'sanapark', vote: 'paper-crown' },
      { fan: 'theomiles', vote: 'paper-crown' },
      { fan: 'niacruz', vote: 'backroad-hallelujah' },
    ],
  }, songs, users, 960);

  const dailyPairs: Record<string, [string, string]> = {
    Country: ['porchlight-serenade', 'dust-on-the-radio'],
    'Hip-Hop / Rap': ['static-crown', 'rooftop-sermon'],
    Trap: ['concrete-halo', 'ice-on-the-wire'],
    Rock: ['velvet-thunder', 'afterglow-riot'],
    Metal: ['iron-halo', 'thunder-in-the-bone'],
    Pop: ['neon-heartbeat', 'harbor-lights'],
    'R&B / Soul': ['velvet-morning', 'slow-gold'],
    'Gospel / Christian': ['morning-mercy', 'rise-up-river'],
    "Valentine's Day": ['candy-heart-radio', 'february-dreamer'],
    Comedy: ['my-cat-ate-the-setlist', 'group-chat-anthem'],
    Electronic: ['midnight-algorithm', 'electric-dust'],
    'Folk / Americana': ['paper-sun', 'glass-parade'],
    'What-cha-Wanna-call-it': ['moon-milk-machine', 'static-lullaby'],
  };
  const dailyIds: Record<string, number> = {};
  for (const genre of GENRES) {
    const [a, b] = dailyPairs[genre];
    dailyIds[genre] = liveBattle({
      a, b, mode: 'daily', title: `Daily Champion · ${genre}`, endsAt: addHoursIso(20), battleGenre: genre,
      matchReason: `Daily Champion · Same genre (${genre}) · Similar win record`, openGenreUsed: false,
    }, songs);
  }
  const openWarLiveId = liveBattle({
    a: 'low-end-prophecy', b: 'glitch-in-the-choir', mode: 'open_war', title: 'Open War · Open Genre', hours: 8,
    battleGenre: null, openGenreUsed: true, matchReason: 'Open Genre chosen by both · Same category (AI) · Similar win record',
  }, songs);

  const now = Date.now();
  const seedLiveVotes = (battleId: number, baseOffsetMin: number, votes: SeedVote[]) => {
    addSeedVotes(battleId, votes, users, songs, now - baseOffsetMin * 60_000);
  };
  seedLiveVotes(dailyIds.Country, 5, [
    { fan: 'rileyfan', vote: 'porchlight-serenade', predict: 'porchlight-serenade' },
    { fan: 'jordanears', vote: 'dust-on-the-radio', predict: 'dust-on-the-radio' },
    { fan: 'mikavoss', vote: 'porchlight-serenade' },
  ]);
  seedLiveVotes(dailyIds.Trap, 6, [
    { fan: 'andrelake', vote: 'concrete-halo', predict: 'concrete-halo' },
    { fan: 'sanapark', vote: 'ice-on-the-wire' },
    { fan: 'theomiles', vote: 'concrete-halo' },
  ]);
  seedLiveVotes(dailyIds.Pop, 7, [
    { fan: 'niacruz', vote: 'neon-heartbeat', predict: 'neon-heartbeat' },
    { fan: 'devshah', vote: 'harbor-lights' },
    { fan: 'rileyfan', vote: 'neon-heartbeat' },
  ]);
  seedLiveVotes(dailyIds['What-cha-Wanna-call-it'], 8, [
    { fan: 'jordanears', vote: 'moon-milk-machine', predict: 'moon-milk-machine' },
    { fan: 'mikavoss', vote: 'static-lullaby' },
    { fan: 'andrelake', vote: 'moon-milk-machine' },
  ]);
  seedLiveVotes(openWarLiveId, 9, [
    { fan: 'sanapark', vote: 'low-end-prophecy', predict: 'low-end-prophecy' },
    { fan: 'theomiles', vote: 'glitch-in-the-choir' },
    { fan: 'niacruz', vote: 'low-end-prophecy' },
  ]);

  // A past Daily Champion for Country, to show champion history.
  db.prepare(
    'INSERT INTO champions (user_id, song_id, battle_id, category, genre, belt_until, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(users.get('otisgrey')!, songs.get('tailgate-moon')!, countryFinishedId, 'Hybrid', 'Country', new Date(now - 3600_000).toISOString(), new Date(now - 25 * 3600_000).toISOString());
  notify(users.get('otisgrey')!, 'daily_champion', 'Daily Champion: Country', '"Tailgate Moon" was Daily Champion for Country. +100 bonus points.', '/genres/country');

  // One pending challenge for the demo: Maya Stone challenges Otis Grey in Country.
  const chInfo = db
    .prepare(
      `INSERT INTO challenges (kind, challenger_id, challenged_id, challenger_song_id, challenged_song_id, status, message, created_at, expires_at)
       VALUES ('challenge', ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    )
    .run(
      users.get('mayastone')!, users.get('otisgrey')!, songs.get('backroad-hallelujah')!, songs.get('tailgate-moon')!,
      'Porch versus pasture. Let us settle it in Country.', nowIso(), addDaysIso(3),
    );
  notify(users.get('otisgrey')!, 'challenge_received', 'New challenge received!', 'Maya Stone challenged "Tailgate Moon" with "Backroad Hallelujah". Accept or decline in Challenges.', '/challenges');

  // Sample reports for the human review queue (never auto-ban on first report).
  db.prepare("INSERT INTO reports (reporter_id, target_type, target_id, reason, details, source, created_at) VALUES (?, 'genre', ?, 'Genre cheating', ?, 'user', ?)").run(
    users.get('rileyfan')!, songs.get('ice-on-the-wire')!, 'The vocal twang sounds Country. The 808s sound Trap. Please check the genre.', new Date(now - 55 * 60_000).toISOString(),
  );
  db.prepare("INSERT INTO reports (reporter_id, target_type, target_id, reason, details, source, created_at) VALUES (?, 'copyright', ?, 'Copyright claim', ?, 'user', ?)").run(
    users.get('jordanears')!, songs.get('neon-heartbeat')!, 'Rights holder says the chorus melody matches a 2019 pop demo. Human review requested.', new Date(now - 35 * 60_000).toISOString(),
  );

  addMessage('battle', openWarLiveId, users.get('rileyfan')!, 'Open Genre chosen by both. Two different lanes, one stage.', 22);
  addMessage('battle', openWarLiveId, users.get('jordanears')!, 'Low End Prophecy has that heavy bounce.', 16);
  addMessage('battle', dailyIds.Country, users.get('rileyfan')!, 'Daily Champion Country is live. Porchlight all day.', 14);
  addMessage('battle', dailyIds.Country, users.get('jordanears')!, 'Dust on the Radio is pure highway gold.', 9);
  addMessage('battle', dailyIds.Trap, users.get('andrelake')!, 'Trap stays in Trap. This daily is stacked.', 12);
  addMessage('battle', dailyIds['What-cha-Wanna-call-it'], users.get('mikavoss')!, 'What-cha-Wanna-call-it battles What-cha-Wanna-call-it. Weird and proud.', 11);
  addMessage('battle', dailyIds.Pop, users.get('niacruz')!, 'Neon Heartbeat for the win.', 8);

  addMessage('profile', users.get('novavale')!, users.get('rileyfan')!, 'Neon Heartbeat has been on repeat all week.', 200);
  addMessage('profile', users.get('novavale')!, users.get('jordanears')!, 'That chorus is huge. When is the next battle?', 140);
  addMessage('profile', users.get('lunahart')!, users.get('mikavoss')!, 'Velvet Thunder live would break the roof.', 100);

  seedStage3Demo(users, songs, popFinishedId, openWarLiveId);

  console.log('Seed complete.');
  console.log(`  Demo fan:      ${DEMO.fan.email} / ${DEMO.fan.password} (Fan Pass)`);
  console.log(`  Demo creator:  ${DEMO.creator.email} / ${DEMO.creator.password} (Creator Pro)`);
  console.log(`  More creators: echo@, kairo@, luna@, otis@, maya@, jax@, priya@, felix@stage.test / ${DEMO.creator.password}`);
  console.log(`  Demo admin:    ${DEMO.admin.email} / ${DEMO.admin.password}`);
  console.log(`  Songs: ${songs.size} across ${GENRES.length} genres. Daily Champion battles: ${GENRES.length} live.`);
  console.log(`  Live battle IDs: openWar=#${openWarLiveId}, countryDaily=#${dailyIds.Country}, whatchDaily=#${dailyIds['What-cha-Wanna-call-it']}, trapDaily=#${dailyIds.Trap}`);
  console.log(`  Finished battle IDs: country=#${countryFinishedId}, pop=#${popFinishedId}, trap=#${trapFinishedId}, whatch=#${whatchFinishedId}, openGenre=#${openFinishedId}; challenge=#${chInfo.lastInsertRowid}`);
}

seedStage2()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
