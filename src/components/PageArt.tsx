// Decorative poster tile cropped from the Sheet 2 graphic sheet.
// Each page shows its own tile.
const LABELS: Record<string, string> = {
  'how-it-works': 'How it works poster: 1 hear both, 2 vote, 3 reveal',
  tournaments: 'Tournaments poster',
  'fan-pass': 'Fan Pass poster',
  'creator-pro': 'Creator Pro poster',
  sponsors: 'Sponsor slots poster',
  rooms: 'Battle rooms poster',
  wallet: 'Wallet poster',
  tonight: 'Tonight on stage poster',
  genres: 'Genres poster',
  'live-battles': 'Live battles poster',
  upload: 'Upload a song poster',
  'home-stage': 'Song Face-Off stage poster',
  boards: 'Leaderboards poster',
};

export default function PageArt({ name, className = '' }: { name: string; className?: string }) {
  return (
    <figure className={`page-art ${className}`.trim()}>
      <img src={`/graphics/${name}.jpg`} alt={LABELS[name] || 'Song Face-Off poster'} loading="lazy" decoding="async" />
    </figure>
  );
}
