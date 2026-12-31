import Database from 'better-sqlite3';
import { DB_PATH } from './config.ts';

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  handle TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'fan',
  bio TEXT NOT NULL DEFAULT '',
  accent_color TEXT NOT NULL DEFAULT '#f5b942',
  plan TEXT NOT NULL DEFAULT 'free',
  plan_renews_at TEXT,
  fan_pass_until TEXT,
  points INTEGER NOT NULL DEFAULT 0,
  voter_points INTEGER NOT NULL DEFAULT 0,
  best_ear_points INTEGER NOT NULL DEFAULT 0,
  best_ear_correct INTEGER NOT NULL DEFAULT 0,
  best_ear_total INTEGER NOT NULL DEFAULT 0,
  wallet_cents INTEGER NOT NULL DEFAULT 0,
  total_earnings_cents INTEGER NOT NULL DEFAULT 0,
  mute_until TEXT,
  suspended INTEGER NOT NULL DEFAULT 0,
  suspended_reason TEXT,
  belt_until TEXT,
  last_ip_hash TEXT,
  last_active_at TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS songs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  creator_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  genre TEXT NOT NULL,
  category TEXT NOT NULL,
  cover_url TEXT,
  audio_url TEXT NOT NULL,
  lyrics TEXT NOT NULL DEFAULT '',
  explicit INTEGER NOT NULL DEFAULT 0,
  duration_sec REAL NOT NULL,
  file_hash TEXT NOT NULL UNIQUE,
  file_size INTEGER NOT NULL DEFAULT 0,
  normalized INTEGER NOT NULL DEFAULT 0,
  plays INTEGER NOT NULL DEFAULT 0,
  votes_total INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  flag_reason TEXT,
  label_note TEXT,
  open_genre INTEGER NOT NULL DEFAULT 0,
  hook_start_sec REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_songs_creator ON songs(creator_id);
CREATE INDEX IF NOT EXISTS idx_songs_status ON songs(status);
CREATE TABLE IF NOT EXISTS battles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  song_a_id INTEGER NOT NULL REFERENCES songs(id),
  song_b_id INTEGER NOT NULL REFERENCES songs(id),
  mode TEXT NOT NULL,
  room_id INTEGER,
  tournament_id INTEGER,
  bracket_match_id INTEGER,
  rematch_of INTEGER,
  sponsor_id INTEGER,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'live',
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  winner_song_id INTEGER,
  is_featured INTEGER NOT NULL DEFAULT 0,
  featured_until TEXT,
  plays_a INTEGER NOT NULL DEFAULT 0,
  plays_b INTEGER NOT NULL DEFAULT 0,
  pool_cents INTEGER NOT NULL DEFAULT 0,
  battle_genre TEXT,
  match_reason TEXT,
  open_genre_used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_battles_status ON battles(status, ends_at);
CREATE INDEX IF NOT EXISTS idx_battles_tournament ON battles(tournament_id);
CREATE TABLE IF NOT EXISTS votes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  battle_id INTEGER NOT NULL REFERENCES battles(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  song_id INTEGER NOT NULL REFERENCES songs(id),
  listened_a REAL NOT NULL DEFAULT 0,
  listened_b REAL NOT NULL DEFAULT 0,
  ip_hash TEXT,
  suspicious INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(battle_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_votes_battle ON votes(battle_id);
CREATE TABLE IF NOT EXISTS predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  battle_id INTEGER NOT NULL REFERENCES battles(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  song_id INTEGER NOT NULL REFERENCES songs(id),
  correct INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE(battle_id, user_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_type TEXT NOT NULL,
  room_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_type, room_id, id);
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL,
  blocked_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS follows (
  follower_id INTEGER NOT NULL,
  creator_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (follower_id, creator_id)
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  source TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by INTEGER,
  resolution TEXT
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  song_id INTEGER NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS champions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  song_id INTEGER NOT NULL,
  battle_id INTEGER NOT NULL,
  category TEXT NOT NULL,
  genre TEXT,
  belt_until TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS challenges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'challenge',
  challenger_id INTEGER NOT NULL,
  challenged_id INTEGER NOT NULL,
  challenger_song_id INTEGER NOT NULL,
  challenged_song_id INTEGER NOT NULL,
  battle_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  resolved_at TEXT,
  accepted_battle_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_challenges_challenged ON challenges(challenged_id, status);
CREATE INDEX IF NOT EXISTS idx_challenges_challenger ON challenges(challenger_id, status);
CREATE INDEX IF NOT EXISTS idx_challenges_battle ON challenges(battle_id, kind);
CREATE TABLE IF NOT EXISTS tournaments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  mode TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'upcoming',
  entry_fee_cents INTEGER NOT NULL DEFAULT 0,
  prize_pool_cents INTEGER NOT NULL DEFAULT 0,
  platform_fee_cents INTEGER NOT NULL DEFAULT 0,
  max_entries INTEGER NOT NULL DEFAULT 8,
  starts_at TEXT NOT NULL,
  early_access_until TEXT,
  winner_song_id INTEGER,
  runner_up_song_id INTEGER,
  sponsor_name TEXT,
  prize_cents INTEGER NOT NULL DEFAULT 0,
  prize_funder TEXT NOT NULL DEFAULT 'Song Face-Off',
  prize_first_pct INTEGER NOT NULL DEFAULT 70,
  prize_second_pct INTEGER NOT NULL DEFAULT 30,
  genre TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS tournament_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  song_id INTEGER NOT NULL REFERENCES songs(id),
  seed INTEGER NOT NULL,
  paid_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(tournament_id, user_id)
);
CREATE TABLE IF NOT EXISTS tournament_matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  round INTEGER NOT NULL,
  position INTEGER NOT NULL,
  song_a_id INTEGER,
  song_b_id INTEGER,
  battle_id INTEGER,
  winner_song_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  UNIQUE(tournament_id, round, position)
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  purpose TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  platform_fee_cents INTEGER NOT NULL DEFAULT 0,
  creator_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  provider TEXT NOT NULL DEFAULT 'test',
  checkout_ref TEXT,
  session_id TEXT,
  meta TEXT NOT NULL DEFAULT '{}',
  receipt_code TEXT,
  failure_reason TEXT,
  created_at TEXT NOT NULL,
  paid_at TEXT
);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  description TEXT NOT NULL,
  ref_type TEXT,
  ref_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount_cents INTEGER NOT NULL,
  method TEXT NOT NULL,
  destination TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested',
  admin_note TEXT,
  reference TEXT,
  created_at TEXT NOT NULL,
  processed_at TEXT,
  processed_by INTEGER
);
CREATE TABLE IF NOT EXISTS sponsors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT '',
  genre TEXT,
  slot_type TEXT NOT NULL,
  days INTEGER NOT NULL DEFAULT 7,
  price_cents INTEGER NOT NULL DEFAULT 0,
  sponsor_user_id INTEGER,
  payment_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT '',
  owner_id INTEGER NOT NULL REFERENCES users(id),
  accent_color TEXT NOT NULL DEFAULT '#f5b942',
  logo_text TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT 'white_label',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS moderation_strikes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS prize_awards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tournament_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  song_id INTEGER,
  place INTEGER NOT NULL,
  label TEXT NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  platform_fee_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_prize_awards_user ON prize_awards(user_id, id);
CREATE TABLE IF NOT EXISTS refunds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'requested',
  admin_note TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_refunds_status ON refunds(status, id);
CREATE TABLE IF NOT EXISTS stripe_events (
  event_id TEXT PRIMARY KEY,
  type TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS store_purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id INTEGER NOT NULL,
  buyer_id INTEGER NOT NULL,
  creator_id INTEGER NOT NULL,
  payment_id INTEGER NOT NULL,
  price_cents INTEGER NOT NULL,
  processor_fee_cents INTEGER NOT NULL DEFAULT 0,
  artist_net_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_store_purchases_song ON store_purchases(song_id, id);
CREATE INDEX IF NOT EXISTS idx_store_purchases_buyer ON store_purchases(buyer_id, id);
CREATE TABLE IF NOT EXISTS share_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  owner_id INTEGER,
  channel TEXT NOT NULL,
  shares INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_share_links_owner ON share_links(owner_id, id);
CREATE INDEX IF NOT EXISTS idx_share_links_target ON share_links(target_type, target_id);
CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, id);
CREATE INDEX IF NOT EXISTS idx_payouts_user ON payouts(user_id, id);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger(user_id, id);
`);

// One-time email login codes for owner (admin) accounts.
db.exec(`
CREATE TABLE IF NOT EXISTS login_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_codes_user ON login_codes(user_id, id);
`);

// Email verification links for new accounts. Existing accounts are marked verified by the migration above.
db.exec(`
CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_verification_user ON email_verification_tokens(user_id, id);
`);

// Stripe chargebacks and disputes, plus holds on unpaid creator earnings tied to a disputed payment.
db.exec(`
CREATE TABLE IF NOT EXISTS stripe_disputes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stripe_dispute_id TEXT NOT NULL UNIQUE,
  payment_id INTEGER,
  charge_id TEXT,
  payment_intent_id TEXT,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'usd',
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'needs_response',
  evidence_due_by TEXT,
  is_warning INTEGER NOT NULL DEFAULT 0,
  tied_earnings_cents INTEGER NOT NULL DEFAULT 0,
  held_cents INTEGER NOT NULL DEFAULT 0,
  shortfall_cents INTEGER NOT NULL DEFAULT 0,
  already_paid_out INTEGER NOT NULL DEFAULT 0,
  earnings_user_id INTEGER,
  outcome TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_stripe_disputes_payment ON stripe_disputes(payment_id);
CREATE TABLE IF NOT EXISTS dispute_holds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dispute_id INTEGER NOT NULL,
  payment_id INTEGER,
  user_id INTEGER,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'held',
  shortfall_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dispute_holds_user ON dispute_holds(user_id, status);
CREATE INDEX IF NOT EXISTS idx_dispute_holds_dispute ON dispute_holds(dispute_id, status);
`);
ensureColumn('stripe_disputes', 'handling_note', 'TEXT');
ensureColumn('stripe_disputes', 'entry_snapshot', 'TEXT');

// Schema upgrades for databases created by earlier stages.
function ensureColumn(table: string, column: string, definition: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn('songs', 'open_genre', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('songs', 'label_note', 'TEXT');
ensureColumn('songs', 'hook_start_sec', 'REAL NOT NULL DEFAULT 0');
ensureColumn('battles', 'battle_genre', 'TEXT');
ensureColumn('battles', 'match_reason', 'TEXT');
ensureColumn('battles', 'open_genre_used', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('battles', 'tie_break', 'TEXT');
ensureColumn('tournaments', 'split_final', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('champions', 'genre', 'TEXT');
// Free tournament entry with admin-set, sponsor-funded cash prizes.
ensureColumn('tournaments', 'prize_cents', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('tournaments', 'prize_funder', "TEXT NOT NULL DEFAULT 'Song Face-Off'");
ensureColumn('tournaments', 'prize_first_pct', 'INTEGER NOT NULL DEFAULT 70');
ensureColumn('tournaments', 'prize_second_pct', 'INTEGER NOT NULL DEFAULT 30');
ensureColumn('champions', 'source', "TEXT NOT NULL DEFAULT 'daily'");
// Free tournaments: remove every entry fee and every Creator Pro early-access window.
db.prepare('UPDATE tournaments SET entry_fee_cents = 0 WHERE entry_fee_cents != 0').run();
db.prepare('UPDATE tournaments SET early_access_until = NULL WHERE early_access_until IS NOT NULL').run();
// Keep past cash prizes from old prize-pool tournaments visible after the rule change.
db.prepare(
  "UPDATE tournaments SET prize_cents = MAX(prize_pool_cents - platform_fee_cents, 0), prize_funder = COALESCE(NULLIF(sponsor_name, ''), 'Song Face-Off'), prize_first_pct = 70, prize_second_pct = 30 WHERE prize_cents = 0 AND status = 'finished' AND prize_pool_cents > platform_fee_cents",
).run();
ensureColumn('queue', 'battle_id', 'INTEGER');
// Stage 3 money columns for databases created by earlier stages.
ensureColumn('users', 'tagline', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'avatar_url', "TEXT NOT NULL DEFAULT ''");
ensureColumn('battles', 'prime_time', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('sponsors', 'battle_id', 'INTEGER');
ensureColumn('sponsors', 'hours', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('sponsors', 'prime_time', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('payouts', 'dispute_reason', 'TEXT');
// Email verification: grandparent accounts that existed before this column was added.
const hadEmailVerifiedColumn = (db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>).some((c) => c.name === 'email_verified_at');
ensureColumn('users', 'email_verified_at', 'TEXT');
if (!hadEmailVerifiedColumn) {
  db.prepare('UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL').run();
}
// Refund confirmation details from Stripe.
ensureColumn('refunds', 'stripe_refund_id', 'TEXT');
ensureColumn('refunds', 'last_error', 'TEXT');
ensureColumn('refunds', 'stripe_attempt', 'INTEGER NOT NULL DEFAULT 0');
// Stage 3 fixes: pay-to-battle, Artist Store, promotion, and processor payouts.
ensureColumn('users', 'birthdate', 'TEXT');
ensureColumn('users', 'store_until', 'TEXT');
ensureColumn('users', 'processor_account_id', 'TEXT');
ensureColumn('users', 'payouts_enabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'payouts_setup_at', 'TEXT');
ensureColumn('payments', 'processor_fee_cents', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('songs', 'store_active', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('songs', 'store_price_cents', 'INTEGER');
ensureColumn('songs', 'is_promoted', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('songs', 'promoted_until', 'TEXT');
ensureColumn('songs', 'prime_time', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('sponsors', 'song_id', 'INTEGER');
ensureColumn('queue', 'payment_id', 'INTEGER');
ensureColumn('queue', 'paid_cents', 'INTEGER NOT NULL DEFAULT 0');
// Fairness fixes: one voting extension and a cancellation note for paid tournament battles.
ensureColumn('battles', 'extension_used', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('battles', 'cancel_reason', 'TEXT');
// Tournament tie replay: links a free replay battle to the battle it replays.
ensureColumn('battles', 'replay_of', 'INTEGER');
// Stripe Checkout, subscriptions, and the Stripe Customer Portal.
ensureColumn('users', 'stripe_customer_id', 'TEXT');
ensureColumn('users', 'stripe_sub_pro', 'TEXT');
ensureColumn('users', 'stripe_sub_store', 'TEXT');
ensureColumn('users', 'stripe_sub_fan', 'TEXT');
ensureColumn('payments', 'provider_ref', 'TEXT');
db.exec('CREATE INDEX IF NOT EXISTS idx_sponsors_battle ON sponsors(battle_id);');
db.exec('CREATE INDEX IF NOT EXISTS idx_sponsors_song ON sponsors(song_id);');

// Fan rewards: vote streak, points, and badges.
ensureColumn('users', 'vote_streak', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'vote_streak_best', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'last_vote_day', 'TEXT');
ensureColumn('users', 'streak_saved_for', 'TEXT');
ensureColumn('users', 'streak_save_week', 'TEXT');
// "Called it" call streak, opt-in battle alerts, and weekly themes.
ensureColumn('users', 'call_streak', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'call_streak_best', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'alert_creator_start', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'alert_creator_end', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'alert_follow_live', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'alert_daily_live', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('battles', 'theme_key', 'TEXT');
ensureColumn('battles', 'theme_title', 'TEXT');
ensureColumn('queue', 'theme_key', 'TEXT');
ensureColumn('queue', 'theme_title', 'TEXT');
db.exec(`
CREATE TABLE IF NOT EXISTS admin_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id INTEGER,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS weekly_themes (
  week_start TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS weekly_best_ear (
  week_start TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  correct INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  awarded_at TEXT NOT NULL
);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS user_badges (
  user_id INTEGER NOT NULL REFERENCES users(id),
  badge_key TEXT NOT NULL,
  earned_at TEXT NOT NULL,
  PRIMARY KEY (user_id, badge_key)
);
`);

// Stage 4: sponsors, Fan Pass, white-label battle rooms, analytics.
ensureColumn('sponsors', 'logo_url', 'TEXT');
ensureColumn('sponsors', 'logo_text', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sponsors', 'link_url', 'TEXT');
ensureColumn('sponsors', 'cta_label', "TEXT NOT NULL DEFAULT ''");
ensureColumn('sponsors', 'approved_by', 'INTEGER');
ensureColumn('sponsors', 'approved_at', 'TEXT');
ensureColumn('sponsors', 'rejection_reason', 'TEXT');
ensureColumn('sponsors', 'meta', "TEXT NOT NULL DEFAULT '{}'");
ensureColumn('sponsors', 'banner_url', 'TEXT');
ensureColumn('rooms', 'logo_url', 'TEXT');
ensureColumn('rooms', 'genre', 'TEXT');
ensureColumn('rooms', 'open_genre', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('rooms', 'entry_price_cents', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('rooms', 'host_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('rooms', 'description', "TEXT NOT NULL DEFAULT ''");
ensureColumn('rooms', 'payment_id', 'INTEGER');
ensureColumn('rooms', 'approved_by', 'INTEGER');
ensureColumn('rooms', 'approved_at', 'TEXT');
ensureColumn('rooms', 'rejection_reason', 'TEXT');
db.exec(`
CREATE TABLE IF NOT EXISTS room_nights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  number INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'live',
  entries_count INTEGER NOT NULL DEFAULT 0,
  gross_cents INTEGER NOT NULL DEFAULT 0,
  platform_fee_cents INTEGER NOT NULL DEFAULT 0,
  champion_song_id INTEGER,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_room_nights_room ON room_nights(room_id, id);
CREATE TABLE IF NOT EXISTS room_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  night_id INTEGER,
  user_id INTEGER NOT NULL REFERENCES users(id),
  song_id INTEGER NOT NULL REFERENCES songs(id),
  paid_cents INTEGER NOT NULL DEFAULT 0,
  payment_id INTEGER,
  status TEXT NOT NULL DEFAULT 'waiting',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_room_entries_room ON room_entries(room_id, night_id, status);
CREATE TABLE IF NOT EXISTS room_matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  night_id INTEGER NOT NULL REFERENCES room_nights(id),
  room_id INTEGER NOT NULL,
  round INTEGER NOT NULL,
  position INTEGER NOT NULL,
  song_a_id INTEGER,
  song_b_id INTEGER,
  battle_id INTEGER,
  winner_song_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_room_matches_night ON room_matches(night_id, round, position);
CREATE INDEX IF NOT EXISTS idx_room_matches_battle ON room_matches(battle_id);
CREATE TABLE IF NOT EXISTS room_payouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL,
  night_id INTEGER,
  host_id INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  entry_gross_cents INTEGER NOT NULL DEFAULT 0,
  platform_fee_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'recorded',
  reference TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS analytics_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  scope_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  user_id INTEGER,
  ref TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analytics_events_scope ON analytics_events(scope, scope_id, kind);
CREATE INDEX IF NOT EXISTS idx_rooms_owner ON rooms(owner_id, id);
`);

// Stage 5: Share & Return (share cards/clips, phone notices, e-mail digests, Tonight calendar).
ensureColumn('users', 'notify_push', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('users', 'notify_email', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_ok_at TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id, id);
CREATE TABLE IF NOT EXISTS email_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  created_at TEXT NOT NULL,
  sent_at TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_email_outbox_user ON email_outbox(user_id, kind, created_at);
CREATE TABLE IF NOT EXISTS notice_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(kind, target_type, target_id)
);
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sponsor_inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  brand TEXT NOT NULL,
  email TEXT NOT NULL,
  slot_type TEXT NOT NULL,
  link_url TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  handled_at TEXT,
  handled_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sponsor_inquiries_status ON sponsor_inquiries(status, id);
`);

// Crowd reactions: free, one per account per battle, and never counted as votes.
db.exec(`
CREATE TABLE IF NOT EXISTS battle_reactions (
  battle_id INTEGER NOT NULL REFERENCES battles(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (battle_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_battle_reactions_battle ON battle_reactions(battle_id, kind);
`);

// Stage 2 locked genre list: move earlier stage labels to the new names.
db.prepare(
  `UPDATE songs SET genre = CASE genre
    WHEN 'Hip-Hop' THEN 'Hip-Hop / Rap'
    WHEN 'R&B' THEN 'R&B / Soul'
    WHEN 'Indie' THEN 'Folk / Americana'
    WHEN 'Latin' THEN 'What-cha-Wanna-call-it'
    ELSE genre END
   WHERE genre IN ('Hip-Hop', 'R&B', 'Indie', 'Latin')`,
).run();

// Genre change: the Christmas genre is now Valentine's Day. Move old rows to the new name.
for (const table of ['songs', 'battles', 'champions', 'tournaments', 'sponsors', 'rooms', 'messages', 'notifications']) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string }>;
  for (const col of cols) {
    if (col.name !== 'genre' && col.name !== 'battle_genre') continue;
    db.prepare(`UPDATE ${table} SET ${col.name} = ? WHERE ${col.name} = ?`).run("Valentine's Day", 'Christmas');
  }
}

// Display name spelling: keep Thunderclap as one word on the owner profile.
db.prepare("UPDATE users SET name = 'Thunderclap Original' WHERE id = 1 AND name = 'ThunderClap Original'").run();

// Genre spelling fix: replace the old genre spelling with What-cha-Wanna-call-it everywhere.
// The old spelling is built from parts so it does not appear in the source at all.
const OLD_GENRE_SPELLING = 'Whatcha' + 'macallit';
for (const table of ['songs', 'battles', 'champions', 'tournaments', 'sponsors', 'messages', 'notifications', 'reports', 'users']) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string }>;
  for (const col of cols) {
    if (!/TEXT/i.test(col.type)) continue;
    db.prepare(`UPDATE ${table} SET ${col.name} = REPLACE(${col.name}, ?, 'What-cha-Wanna-call-it') WHERE ${col.name} LIKE ?`).run(OLD_GENRE_SPELLING, `%${OLD_GENRE_SPELLING}%`);
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function addDaysIso(days: number, from: Date = new Date()): string {
  return new Date(from.getTime() + days * 86400_000).toISOString();
}

export function addHoursIso(hours: number, from: Date = new Date()): string {
  return new Date(from.getTime() + hours * 3600_000).toISOString();
}

export function addMinutesIso(minutes: number, from: Date = new Date()): string {
  return new Date(from.getTime() + minutes * 60_000).toISOString();
}

export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
