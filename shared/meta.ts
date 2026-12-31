// Page titles, descriptions, and sharing metadata for the server (link previews)
// and the client (title updates during in-app navigation).

export interface PageMeta {
  title: string;
  description: string;
  image: string;
  noindex?: boolean;
}

export const SITE_ORIGIN = 'https://songfaceoff.com';
export const SITE_NAME = 'Song Face-Off';
export const DEFAULT_DESCRIPTION =
  'Song Face-Off: blind song battles. Hear Artist A. Hear Artist B. Vote. Then the labels drop.';
export const DEFAULT_IMAGE = '/og-image.jpg';

// Genre list for /genres/:slug titles and descriptions. Keep in sync with server/config.ts.
export const GENRE_NAMES = [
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

export function genrePageSlug(genre: string): string {
  return genre.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

const GENRE_BY_SLUG: Record<string, string> = Object.fromEntries(GENRE_NAMES.map((g) => [genrePageSlug(g), g]));

const STATIC_PATHS = new Set([
  '/', '/stage', '/login', '/register', '/signup', '/sponsor', '/forgot-password', '/reset-password', '/verify-email',
  '/upload', '/me', '/genres', '/leaderboards', '/challenges', '/tournaments', '/wallet', '/pro',
  '/creator-pro', '/store', '/store/payouts/connect', '/artist-store', '/payment/complete', '/fan-pass',
  '/sponsors', '/rooms', '/tonight', '/admin', '/admin-poster', '/how-it-works', '/terms', '/privacy',
  '/rules', '/community', '/community-rules', '/chat-rules', '/copyright', '/refunds', '/contest-rules', '/pricing',
]);

// True when the address matches a real app route. Used to send a real 404 for junk addresses.
export function isKnownPath(pathname: string): boolean {
  const path = (pathname || '/').replace(/\/+$/, '') || '/';
  if (STATIC_PATHS.has(path)) return true;
  if (/^\/(battle|song|u|tournaments|rooms)\/[^/]+$/.test(path)) return true;
  const genre = /^\/genres\/([^/]+)$/.exec(path);
  return !!genre && !!GENRE_BY_SLUG[genre[1]];
}

interface Entry {
  match: (path: string) => boolean;
  title: string;
  description?: string;
  noindex?: boolean;
}

const exact = (path: string) => (p: string) => p === path;
const starts = (prefix: string) => (p: string) => p === prefix || p.startsWith(`${prefix}/`);

const ENTRIES: Entry[] = [
  {
    match: exact('/'),
    title: 'Song Face-Off · Blind song battles',
    description: DEFAULT_DESCRIPTION,
  },
  { match: exact('/upload'), title: 'Upload a song · Song Face-Off', description: 'Put your song on stage. Add your audio, title, genre, and label, then enter a blind battle.', noindex: true },
  { match: exact('/login'), title: 'Log in · Song Face-Off', description: 'Log in to Song Face-Off to vote, chat, enter battles, and manage your wallet.' },
  { match: exact('/register'), title: 'Join free · Song Face-Off', description: 'Create a free Song Face-Off account. Hear both songs, vote blind, chat, and enter your first regular battle free.' },
  { match: exact('/signup'), title: 'Join free · Song Face-Off' },
  { match: (p) => p === '/forgot-password' || p === '/reset-password', title: 'Reset password · Song Face-Off', description: 'Reset your Song Face-Off account password.' },
  { match: exact('/verify-email'), title: 'Verify email · Song Face-Off', description: 'Verify your email address for Song Face-Off.', noindex: true },
  { match: starts('/battle'), title: 'Blind battle · Song Face-Off', description: 'Two songs. Labels hidden. Both songs play in full. Vote after 20 seconds on each song. Then the labels drop.' },
  { match: starts('/song'), title: 'Song · Song Face-Off', description: 'Listen to a song on Song Face-Off, see its battles, and start a blind battle.' },
  { match: (p) => p === '/me' || starts('/u')(p), title: 'Creator profile · Song Face-Off', description: 'Songs, battles, wins, and badges on Song Face-Off.' },
  { match: exact('/genres'), title: 'Genres · Song Face-Off', description: 'Pick your lane. Same-genre blind song battles across country, hip-hop, rock, pop, metal, and more.' },
  { match: starts('/leaderboards'), title: 'Leaderboards · Song Face-Off', description: 'Top creators, voters, and Best Ear scores on Song Face-Off.' },
  { match: starts('/challenges'), title: 'Challenges · Song Face-Off', description: 'Send a blind song challenge to another creator on Song Face-Off.' },
  { match: (p) => /^\/tournaments\/[^/]+$/.test(p), title: 'Tournament bracket · Song Face-Off', description: 'Weekend song tournament: 8 songs, one bracket, free entry. Fans pick the winner by votes. Cash prizes, when offered, are funded by the named sponsor or Song Face-Off.' },
  { match: starts('/tournaments'), title: 'Tournaments · Song Face-Off', description: 'Weekend song tournaments. 8 songs, one bracket, free entry. No purchase is needed to enter or win. The prize and its sponsor show on each tournament page.' },
  { match: starts('/wallet'), title: 'Wallet · Song Face-Off', description: 'Your Song Face-Off wallet, receipts, payouts, and refund requests.', noindex: true },
  { match: (p) => p === '/pro' || p === '/creator-pro', title: 'Creator Pro · Song Face-Off', description: 'Creator Pro is $9.99 per month: 50 active songs, analytics, a verified badge, a custom profile, and 4 regular battle entries each month. It gives no tournament advantage.' },
  { match: (p) => starts('/store')(p) || p === '/artist-store', title: 'Artist Store · Song Face-Off', description: 'Artist Store is $4.99 per month. Sell your own songs, keep the price minus the card fee, and get paid from your wallet.', noindex: true },
  { match: exact('/payment/complete'), title: 'Payment complete · Song Face-Off', noindex: true },
  { match: starts('/fan-pass'), title: 'Fan Pass · Song Face-Off', description: 'Fan Pass is $4.99 per month. PASS badge, private Fan Lounge, and Finals Night predictions. Finals Night voting stays free for every verified account.' },
  { match: starts('/sponsors'), title: 'Sponsor slots · Song Face-Off', description: 'Sponsor a genre night, a live battle, or the homepage spotlight. Sponsors never add votes, picks, or wins.' },
  { match: starts('/rooms'), title: 'Battle rooms · Song Face-Off', description: 'Battle rooms for bars, schools, churches, radio, and creators. $9.99 per 30 days buys host controls only.' },
  { match: starts('/tonight'), title: 'Tonight on stage · Song Face-Off', description: 'See what is live tonight on Song Face-Off. Battles, rooms, tournaments, and Finals Night.' },
  { match: exact('/stage'), title: 'The Stage · Song Face-Off', description: 'Live blind battles, paid spotlights, and results on Song Face-Off.' },
  { match: exact('/admin'), title: 'Song Face-Off Team · Song Face-Off', noindex: true },
  { match: exact('/admin-poster'), title: 'Home intro poster · Song Face-Off', noindex: true },
  { match: exact('/how-it-works'), title: 'How it works · Song Face-Off', description: 'How Song Face-Off works: hear both songs, vote blind, then the labels drop. Upload a song, install the app, and get alerts.' },
  { match: exact('/rules'), title: 'Rules · Song Face-Off', description: 'Song Face-Off rules: vote rule, prizes, tournament bracket, rooms, spotlight, sponsors, and fair play.' },
  { match: (p) => p === '/community' || p === '/community-rules' || p === '/chat-rules', title: 'Rules · Song Face-Off', description: 'Song Face-Off rules: vote rule, prizes, tournament bracket, rooms, spotlight, sponsors, and fair play.' },
  { match: exact('/terms'), title: 'Terms of Service · Song Face-Off', description: 'Terms of Service for Song Face-Off.' },
  { match: exact('/privacy'), title: 'Privacy Policy · Song Face-Off', description: 'Privacy Policy for Song Face-Off.' },
  { match: exact('/copyright'), title: 'Copyright · Song Face-Off', description: 'Copyright and takedown notice for Song Face-Off.' },
  { match: exact('/refunds'), title: 'Refunds and billing · Song Face-Off', description: 'Prices, renewals, cancellations, and refunds for Song Face-Off.' },
  { match: exact('/contest-rules'), title: 'Contest rules · Song Face-Off', description: 'Official contest rules for Song Face-Off battles and tournaments.' },
  { match: exact('/pricing'), title: 'Pricing · Song Face-Off', description: 'All Song Face-Off prices in one place: battles, tournaments, Creator Pro, Artist Store, Fan Pass, spotlights, rooms, tips, and sponsors.' },
];

export function pageMeta(pathname: string): PageMeta {
  const path = (pathname || '/').replace(/\/+$/, '') || '/';
  const genreMatch = /^\/genres\/([^/]+)$/.exec(path);
  if (genreMatch) {
    const genre = GENRE_BY_SLUG[genreMatch[1]];
    if (genre) {
      return {
        title: `${genre} blind battles · Song Face-Off`,
        description: `Hear two ${genre} songs blind on Song Face-Off. Vote after 20 seconds on each song. Then the labels drop. Start a ${genre} battle or join the daily ${genre} champion night.`,
        image: DEFAULT_IMAGE,
      };
    }
  }
  for (const entry of ENTRIES) {
    if (entry.match(path)) {
      return {
        title: entry.title,
        description: entry.description || DEFAULT_DESCRIPTION,
        image: DEFAULT_IMAGE,
        noindex: entry.noindex,
      };
    }
  }
  return {
    title: 'Page not found · Song Face-Off',
    description: DEFAULT_DESCRIPTION,
    image: DEFAULT_IMAGE,
    noindex: true,
  };
}
