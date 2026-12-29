// Decorative poster tile cropped from the Sheet 2 graphic sheet.
// Each page shows its own tile.
// Original image sizes. They reserve space before the image loads, so the page does not jump.
const DIMENSIONS: Record<string, [number, number]> = {
  'how-it-works': [235, 397],
  tournaments: [289, 393],
  'fan-pass': [292, 384],
  'creator-pro': [309, 384],
  sponsors: [243, 397],
  rooms: [308, 384],
  wallet: [208, 397],
  tonight: [308, 393],
  genres: [309, 458],
  'live-battles': [321, 458],
  upload: [221, 397],
  'home-stage': [281, 458],
  boards: [312, 393],
};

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
  const [width, height] = DIMENSIONS[name] || [300, 400];
  return (
    <figure className={`page-art ${className}`.trim()}>
      <img
        src={`/graphics/${name}.jpg`}
        width={width}
        height={height}
        alt={LABELS[name] || 'Song Face-Off poster'}
        loading="lazy"
        decoding="async"
      />
    </figure>
  );
}
