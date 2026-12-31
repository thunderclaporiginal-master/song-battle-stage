import path from 'node:path';
import fs from 'node:fs';
import 'dotenv/config';

export const ROOT = process.cwd();
export const DATA_DIR = process.env.SBS_DATA_DIR || path.join(ROOT, 'data');
export const UPLOAD_DIR = process.env.SBS_UPLOAD_DIR || path.join(ROOT, 'uploads');
export const AUDIO_DIR = path.join(UPLOAD_DIR, 'audio');
export const COVER_DIR = path.join(UPLOAD_DIR, 'covers');
export const DB_PATH = process.env.SBS_DB_PATH || path.join(DATA_DIR, 'stage.db');

for (const dir of [DATA_DIR, UPLOAD_DIR, AUDIO_DIR, COVER_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const PORT = Number(process.env.PORT || 3001);
export const APP_URL = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
export const JWT_SECRET = process.env.JWT_SECRET || 'song-battle-stage-local-dev-secret';
export const IS_PROD = process.env.NODE_ENV === 'production';
// The public live site never falls back to local test-card payments.
const appHostname = (() => {
  try {
    return new URL(APP_URL).hostname.toLowerCase();
  } catch {
    return '';
  }
})();
export const LIVE_SITE =
  process.env.SBS_LIVE_SITE === '1' ||
  /(^|\.)songfaceoff\.com$/i.test(appHostname) ||
  (IS_PROD && !!appHostname && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(appHostname));
// Demo quick-login accounts (with passwords shown) are for local use and staging only.
// They are off in production unless SBS_DEMO_LOGIN=1 is set on purpose.
export const DEMO_LOGIN = process.env.SBS_DEMO_LOGIN ? process.env.SBS_DEMO_LOGIN === '1' : !IS_PROD;
// The first account that signs up with this email becomes the site admin.
export const ADMIN_EMAIL = (process.env.SBS_ADMIN_EMAIL || '').trim().toLowerCase();

export const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
export const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
export const STRIPE_ENABLED = /^(sk|rk)_(test|live)_/.test(STRIPE_SECRET_KEY);

export const TIP_PLATFORM_FEE_PCT = Number(process.env.TIP_PLATFORM_FEE_PCT || 10);

export const CATEGORIES = ['AI', 'Hybrid', 'AI-Assisted', 'Organic'] as const;
export type Category = (typeof CATEGORIES)[number];

export const GENRES = [
  'Country',
  'Hip-Hop / Rap',
  'Trap',
  'Rock',
  'Metal',
  'Pop',
  'R&B / Soul',
  'Gospel / Christian',
  "Valentine's Day",
  'Comedy',
  'Electronic',
  'Folk / Americana',
  'What-cha-Wanna-call-it',
] as const;

export const GENRE_BLURBS: Record<string, string> = {
  Country: 'Dust, boots, and stories that stick.',
  'Hip-Hop / Rap': 'Bars, beats, and pen games.',
  Trap: '808s, hi-hats, and heavy hooks.',
  Rock: 'Guitars up. Windows down.',
  Metal: 'Heavy riffs and heavier vocals.',
  Pop: 'Big hooks made for the crowd.',
  'R&B / Soul': 'Smooth grooves and real feelings.',
  'Gospel / Christian': 'Songs of faith and Sunday morning fire.',
  "Valentine's Day": 'Love songs and heartbreak songs for the lovers stage.',
  Comedy: 'Funny songs that land the punchline.',
  Electronic: 'Synths, drops, and late-night circuits.',
  'Folk / Americana': 'Porchlight stories and acoustic roots.',
  'What-cha-Wanna-call-it': 'New sounds and music that fits nowhere else.',
};

export function genreSlug(genre: string): string {
  return genre.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function genreFromSlug(slug: string): string | null {
  return (GENRES as readonly string[]).find((g) => genreSlug(g) === slug.toLowerCase()) || null;
}

export const PRICING = {
  // Test prices. Change these before live money is approved.
  battleEntryCents: Number(process.env.SBS_BATTLE_ENTRY_CENTS || 500),
  // Each new creator gets this many battle entries free before the first charge.
  freeBattles: Number(process.env.SBS_FREE_BATTLES ?? 1),
  creatorProCents: Number(process.env.SBS_CREATOR_PRO_CENTS || 999),
  artistStoreCents: Number(process.env.SBS_ARTIST_STORE_CENTS || 499),
  fanPassCents: 499,
  processorFeePct: Number(process.env.SBS_PROCESSOR_FEE_PCT || 2.9),
  processorFeeFixedCents: Number(process.env.SBS_PROCESSOR_FEE_FIXED_CENTS || 30),
  proDays: 30,
  fanPassDays: 30,
  minTipCents: 100,
  maxTipCents: 50000,
  minPayoutCents: 1000,
  // New earnings from tips, song sales, prizes, and room host payouts wait this many days before a payout request.
  payoutHoldDays: Number(process.env.SBS_PAYOUT_HOLD_DAYS ?? 7),
  featured: {
    feature_24h: { hours: 24, cents: 499, label: 'Spotlight · 24 hours', blurb: 'Homepage spotlight for 24 hours.', primeTime: false },
    feature_72h: { hours: 72, cents: 999, label: 'Spotlight · 72 hours', blurb: 'Homepage spotlight for 72 hours.', primeTime: false },
    prime_time: { hours: 72, cents: 1499, label: 'Prime Time spotlight · 72 hours', blurb: 'Prime Time homepage spotlight for 72 hours.', primeTime: true },
  },
  store: { songMinCents: 100, songMaxCents: 50000, days: 30 },
  // Launch sponsor prices. They are lower on purpose to get the first sponsors on stage.
  // Set SBS_SPONSOR_*_CENTS in the environment to change a price without a code change.
  sponsor: {
    genre_night: { days: 7, cents: Number(process.env.SBS_SPONSOR_GENRE_NIGHT_CENTS || 1999), label: 'Genre night sponsor · 7 days' },
    homepage: { days: 7, cents: Number(process.env.SBS_SPONSOR_HOMEPAGE_CENTS || 2999), label: 'Homepage sponsor slot · 7 days' },
    battle_slot: { days: 3, cents: Number(process.env.SBS_SPONSOR_BATTLE_CENTS || 999), label: 'Battle room sponsor slot · 3 days' },
  },
  whiteLabel: { days: 30, cents: Number(process.env.SBS_ROOM_FEE_CENTS || 999), label: 'White-label battle room · 30 days' },
} as const;

// Weekend tournament: 8 songs, automatic bracket. Entry is free. Prizes are set by the admin
// and funded by a named sponsor or Song Face-Off. Entry fees never fund prizes.
export const WEEKEND = {
  maxEntries: 8,
  battleMinutes: Number(process.env.SBS_TOURNAMENT_BATTLE_MINUTES || 20),
  defaultFirstPct: 70,
  defaultSecondPct: 30,
  maxPrizeCents: 10000000,
  defaultFunder: 'Song Face-Off',
};
// Payout methods for test modes only. Live mode uses LIVE_PAYOUT_METHODS.
export const PAYOUT_METHODS = ['bank_test', 'paypal', 'cashapp'] as const;
// Real payout methods in live mode. The stage team sends the money through the
// chosen method and records the transfer reference. The app does not send payouts by itself.
export const LIVE_PAYOUT_METHODS = ['paypal_live', 'cashapp_live'] as const;
export const TEST_CARD_OK = '4242424242424242';
export const TEST_CARD_DECLINE = '4000000000000002';

export const UPLOAD_LIMITS = { free: 5, pro: 50, admin: 5000 };
export const AUDIO_MAX_BYTES = 20 * 1024 * 1024;
export const COVER_MAX_BYTES = 3 * 1024 * 1024;
export const AUDIO_MIN_SECONDS = 20;
export const AUDIO_MAX_SECONDS = 480;
export const LISTEN_SECONDS_REQUIRED = 20;
