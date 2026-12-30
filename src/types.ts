export interface Creator {
  id: number;
  name: string;
  handle: string;
  role: 'fan' | 'creator' | 'admin';
  bio: string;
  tagline?: string;
  accentColor: string;
  avatarUrl?: string;
  plan?: 'free' | 'pro';
  isPro?: boolean;
  storeActive?: boolean;
  verified: boolean;
  publicBadges?: { pro: boolean; pass: boolean };
  hasFanPass?: boolean;
  fanPassUntil?: string | null;
  points: number;
  voterPoints: number;
  bestEarPoints: number;
  bestEarCorrect: number;
  bestEarTotal: number;
  voteStreak?: number;
  voteStreakBest?: number;
  votedToday?: boolean;
  canSaveStreak?: boolean;
  savableStreak?: number;
  beltUntil: string | null;
  followers: number;
  songsCount: number;
  totalEarningsCents?: number;
  createdAt: string;
}

export interface User extends Creator {
  email?: string;
  emailVerified?: boolean;
  walletCents?: number;
  planRenewsAt?: string | null;
  storeUntil?: string | null;
  payoutsEnabled?: boolean;
  processorConnected?: boolean;
  muteUntil?: string | null;
  suspended?: boolean;
  suspendedReason?: string | null;
}

export interface CreatorStats {
  wins: number;
  losses: number;
  streak: number;
  streakType: 'win' | 'loss' | null;
  followers: number;
  songs: number;
  earningsCents?: number;
  championTitles: number;
}

export interface Song {
  id: number;
  title: string;
  genre: string;
  category: 'AI' | 'Hybrid' | 'AI-Assisted' | 'Organic' | null;
  coverUrl: string | null;
  audioUrl: string;
  lyrics: string;
  explicit: boolean;
  durationSec: number;
  hookStartSec?: number;
  plays: number;
  votesTotal: number | null;
  wins: number | null;
  losses: number | null;
  status?: string;
  openGenre?: boolean;
  storeActive?: boolean;
  storePriceCents?: number | null;
  isPromoted?: boolean;
  promotedUntil?: string | null;
  primeTime?: boolean;
  createdAt?: string;
  flagReason?: string | null;
  creatorId?: number | null;
  creator?: Creator | null;
}

export interface RematchRequest {
  id: number;
  kind: string;
  challengerId: number;
  challengedId: number;
  challengerName: string;
  challengedName: string;
  createdAt: string;
  expiresAt: string;
  canRespond: boolean;
}

export interface BadgeInfo {
  key: string;
  name: string;
  blurb: string;
  icon: string;
  earned: boolean;
  earnedAt: string | null;
}

export interface RewardsSummary {
  streak: number;
  streakBest: number;
  votedToday?: boolean;
  canSaveStreak?: boolean;
  savableStreak?: number;
  votesCast: number;
  correctCalls: number;
  predictionsTotal: number;
  accuracy: number;
  callStreak: number;
  callStreakBest: number;
  bestEarCorrect: number;
  points: number;
  voterPoints: number;
  badges: BadgeInfo[];
}

export interface VoteRewards {
  pointsEarned: number;
  streak: number;
  streakBest: number;
  streakContinued: boolean;
  votesCast: number;
  newBadges: BadgeInfo[];
}

export type CrowdReactionKind = 'fire' | 'laugh' | 'wow' | 'cry';

export interface CrowdReactions {
  counts: Record<CrowdReactionKind, number>;
  mine: CrowdReactionKind | null;
}

export interface Battle {
  id: number;
  mode: string;
  modeLabel: string;
  title: string;
  battleGenre: string | null;
  matchReason: string | null;
  openGenreUsed: boolean;
  status: 'live' | 'finished' | 'cancelled';
  startsAt: string;
  endsAt: string;
  createdAt: string;
  finishedAt: string | null;
  serverNow: string;
  songA: Song;
  songB: Song;
  score: { a: number; b: number; total: number } | null;
  totalVotes: number;
  labelsRevealed: boolean;
  requiresFanPass: boolean;
  viewerVote: { songId: number; listenedA: number; listenedB: number; createdAt: string } | null;
  viewerPrediction: { songId: number; correct: boolean | null } | null;
  viewerCall?: { called: boolean; correct: number; total: number; accuracy: number; streak: number; bestStreak: number } | null;
  theme?: { key: string; title: string } | null;
  predictionsCount: number;
  reactions: CrowdReactions;
  canVote: boolean;
  voteBlockReason: string | null;
  viewerStreak?: number;
  viewerRewards?: VoteRewards;
  winnerSongId: number | null;
  tieBreak: string | null;
  isDraw?: boolean;
  isReplay?: boolean;
  replayOf?: number | null;
  extensionUsed?: boolean;
  cancelReason?: string | null;
  canRematch: boolean;
  rematchOf: number | null;
  existingRematchId: number | null;
  rematchRequest: RematchRequest | null;
  isFeatured: boolean;
  primeTime?: boolean;
  featuredUntil: string | null;
  viewerIsArtist?: boolean;
  tournament: { id: number; name: string; mode: string; status: string } | null;
  room: { id: number; slug: string; name: string; accentColor: string; logoText: string } | null;
  poolCents: number;
}

export interface ChatMessage {
  id: number;
  roomType: string;
  roomId: number;
  body: string;
  createdAt: string;
  masked?: boolean;
  mutedUntil?: string | null;
  user: {
    id: number;
    name: string;
    handle: string;
    accentColor: string;
    avatarUrl?: string;
    publicBadges?: { pro: boolean; pass: boolean };
    isPro?: boolean;
    hasFanPass?: boolean;
    role: string;
  } | null;
}

export interface StoreItem {
  songId: number;
  title: string;
  genre: string;
  category: string | null;
  coverUrl: string | null;
  priceCents: number;
  owned: boolean;
}

export interface Profile extends User {
  stats: CreatorStats;
  isFollowing: boolean;
  rewards?: RewardsSummary;
  songs: Song[];
  store?: { active?: boolean; until?: string | null; items: StoreItem[] };
}

export interface SongHistoryItem {
  id: number;
  mode: string;
  modeLabel: string;
  title: string;
  status: string;
  battleGenre: string | null;
  openGenreUsed: boolean;
  matchReason: string | null;
  startsAt: string;
  endsAt: string;
  finishedAt: string | null;
  opponent: { id: number; title: string; genre: string; coverUrl: string | null; creator: Creator | null };
  myScore: number | null;
  opponentScore: number | null;
  won: boolean | null;
  isLive: boolean;
}

export interface SongDetail {
  song: Song & { creatorId: number | null; status: string; openGenre: boolean };
  creator: Creator | null;
  hidden?: boolean;
  liveBattleId: number | null;
  isOwner: boolean;
  canEnterBattle: boolean;
  owned?: boolean;
  store?: { forSale: boolean; priceCents: number | null; owned: boolean };
  history: SongHistoryItem[];
}

export interface Champion {
  id: number;
  genre: string;
  userId: number;
  userName: string;
  userHandle: string;
  accentColor: string;
  songId: number;
  songTitle: string;
  battleId: number;
  beltUntil: string | null;
  crownedAt: string;
  isCurrent: boolean;
}

export interface GenreOverview {
  genre: string;
  slug: string;
  blurb: string;
  dailyBattleId: number | null;
  champion: Champion | null;
  championHidden?: boolean;
  topCreator: { rank: number; userId: number; name: string; handle: string; wins: number; losses: number; score: number } | null;
  stats: { liveBattles: number; finishedBattles: number; songs: number; creators: number };
  updatedAt: string;
}

export interface GenrePageData {
  genre: string;
  slug: string;
  blurb: string;
  stats: { songs: number; creators: number; liveBattles: number; finishedBattles: number };
  daily: { battle: Battle | null; champion: Champion | null; championHidden?: boolean };
  champions: Champion[];
  liveBattles: Battle[];
  finishedBattles: Battle[];
  topSongs: Song[];
  topCreators: Array<{ rank: number; userId: number; name: string; handle: string; accentColor: string; avatarUrl?: string; wins: number; losses: number; score: number; championTitles: number }>;
  updatedAt: string;
}

export interface LeaderRow {
  rank: number;
  userId: number;
  name: string;
  handle: string;
  accentColor: string;
  avatarUrl?: string;
  wins?: number;
  losses?: number;
  score?: number;
  championTitles?: number;
  voterPoints?: number;
  votesCast?: number;
  correctCalls?: number;
  bestEarPoints?: number;
  correct?: number;
  total?: number;
  accuracy?: number;
}

export interface LeaderboardData {
  genre: string | null;
  category: string | null;
  genres: string[];
  categories: string[];
  genreLeaders: LeaderRow[];
  categoryLeaders: LeaderRow[];
  genreSummaries: Array<{ genre: string; slug: string; topCreator: LeaderRow | null; champion: Champion | null }>;
  topVoters: LeaderRow[];
  bestEars: LeaderRow[];
  bestEarsWeekly: LeaderRow[];
  bestEarWeek: { key: string; start: string; end: string; resetsLabel: string };
  weeklyWinner: { week: string; userId: number; name: string; handle: string; points: number; correct: number; total: number; badge: string } | null;
  updatedAt: string;
}

export interface Challenge {
  id: number;
  kind: 'challenge' | 'rematch';
  status: 'pending' | 'accepted' | 'declined' | 'expired';
  message: string;
  createdAt: string;
  expiresAt: string;
  resolvedAt: string | null;
  battleId: number | null;
  acceptedBattleId: number | null;
  challenger: { id: number; name: string; handle: string; accentColor: string; bio: string } | null;
  challenged: { id: number; name: string; handle: string; accentColor: string; bio: string } | null;
  challengerSong: Song | null;
  challengedSong: Song | null;
  genreRule: { sameGenre: boolean; bothOpenGenre: boolean; allowed: boolean };
  canRespond: boolean;
  canCancel: boolean;
}

export interface NotificationItem {
  id: number;
  kind: string;
  title: string;
  body: string;
  link: string;
  read: boolean;
  createdAt: string;
}

export interface QueueEntry {
  queueId: number;
  songId: number;
  songTitle: string;
  songGenre: string;
  songCategory: string;
  mode: string;
  modeLabel: string;
  status: string;
  position: number;
  totalWaiting: number;
  createdAt: string;
}

export interface TournamentSong {
  id: number;
  title: string;
  genre: string;
  category: string | null;
  coverUrl: string | null;
  openGenre: boolean;
  creatorId: number;
  creator: { id: number; name: string; handle: string; accentColor: string; publicBadges?: { pro: boolean; pass: boolean }; isPro?: boolean } | null;
}

export interface TournamentEntry {
  id: number;
  seed: number;
  userId: number;
  userName: string;
  songId: number;
  song: TournamentSong | null;
  paidCents: number;
  createdAt: string;
}

export interface TournamentMatch {
  id: number;
  round: number;
  position: number;
  songA: TournamentSong | null;
  songB: TournamentSong | null;
  battleId: number | null;
  battleStatus: string | null;
  battleCancelReason?: string | null;
  battleIsDraw?: boolean;
  battleIsReplay?: boolean;
  battleWinnerSongId?: number | null;
  winnerSongId: number | null;
  status: string;
}

export interface TournamentRound {
  round: number;
  label: string;
  matches: TournamentMatch[];
}

export interface PrizeAward {
  id: number;
  place: number;
  label: string;
  amountCents: number;
  platformFeeCents: number;
  userId: number;
  userName: string;
  songId: number | null;
  songTitle: string | null;
}

export interface Tournament {
  id: number;
  name: string;
  description: string;
  status: 'upcoming' | 'live' | 'finished' | 'cancelled';
  genre: string | null;
  isOpenGenre?: boolean;
  genreRule: string;
  entryFeeCents: number;
  prizePoolCents: number;
  platformFeeCents: number;
  platformFeePct: number;
  prizeFirstCents: number;
  prizeSecondCents: number;
  maxEntries: number;
  entriesCount: number;
  startsAt: string;
  earlyAccessUntil: string | null;
  earlyAccessActive: boolean;
  viewerIsPro: boolean;
  canEnter: boolean;
  blockReason: string | null;
  reentrySongIds?: number[];
  myEntry: TournamentEntry | null;
  entries: TournamentEntry[];
  rounds: TournamentRound[];
  winner: TournamentSong | null;
  runnerUp: TournamentSong | null;
  splitFinal?: boolean;
  awards: PrizeAward[];
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  serverNow: string;
}

export interface WalletPayment {
  id: number;
  purpose: string;
  purposeLabel: string;
  summary: string;
  amountCents: number;
  platformFeeCents: number;
  processorFeeCents?: number;
  status: 'paid' | 'failed' | 'refunded' | 'closed' | 'disputed' | 'chargeback';
  provider: string;
  receiptCode: string | null;
  failureReason: string | null;
  createdAt: string;
  paidAt: string | null;
  refundable: boolean;
  refund: { id: number; status: string; reason: string; amountCents: number; adminNote: string; createdAt: string; resolvedAt: string | null } | null;
}

export interface WalletPayout {
  id: number;
  userId: number;
  userName: string;
  userHandle: string;
  amountCents: number;
  method: string;
  methodLabel: string;
  destination: string;
  status: string;
  adminNote: string;
  disputeReason: string;
  reference: string | null;
  createdAt: string;
  processedAt: string | null;
}

export interface WalletData {
  balanceCents: number;
  availableCents?: number;
  totalEarningsCents: number;
  isPro: boolean;
  planRenewsAt: string | null;
  summary: {
    tipsReceivedCents: number;
    tipsSentCents: number;
    prizesCents: number;
    entriesCents: number;
    minPayoutCents: number;
    maturedPrizeCents?: number;
    platformFeePct: number;
    pendingHoldCents?: number;
    disputeHoldCents?: number;
    payoutHoldDays?: number;
  };
  payments: WalletPayment[];
  receipts: WalletPayment[];
  ledger: Array<{ id: number; kind: string; amountCents: number; description: string; refType: string | null; refId: number | null; createdAt: string }>;
  payouts: WalletPayout[];
  payoutMethods?: Array<{ value: string; label: string }>;
  paymentMode?: 'test' | 'stripe-test' | 'live';
  prizes: Array<{ id: number; tournamentId: number; tournamentName: string; place: number; label: string; amountCents: number; songId: number | null; createdAt: string }>;
}

export const CATEGORY_META: Record<string, { blurb: string; color: string }> = {
  AI: { blurb: 'Generated mainly by AI.', color: '#c084fc' },
  Hybrid: { blurb: 'AI and human work are both central.', color: '#38bdf8' },
  'AI-Assisted': { blurb: 'Human-made, with AI tools as support.', color: '#fbbf24' },
  Organic: { blurb: 'No AI used in the song.', color: '#4ade80' },
};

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
];
