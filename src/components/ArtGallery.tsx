import { Link } from 'react-router-dom';
import { useAuth } from '../auth';
import PageArt from './PageArt';

// One place to see all 13 Sheet 2 tiles. Each card links to its page.
const CARDS: Array<{ name: string; label: string; to: string }> = [
  { name: 'home-stage', label: 'Home', to: '/' },
  { name: 'live-battles', label: 'Live battles', to: '/#live-battles' },
  { name: 'genres', label: 'Genres', to: '/genres' },
  { name: 'tonight', label: 'Tonight', to: '/tonight' },
  { name: 'boards', label: 'Leaderboards', to: '/leaderboards' },
  { name: 'tournaments', label: 'Tournaments', to: '/tournaments' },
  { name: 'rooms', label: 'Rooms', to: '/rooms' },
  { name: 'creator-pro', label: 'Creator Pro', to: '/pro' },
  { name: 'fan-pass', label: 'Fan Pass', to: '/fan-pass' },
  { name: 'sponsors', label: 'Sponsors', to: '/sponsors' },
  { name: 'upload', label: 'Upload', to: '/upload' },
  { name: 'wallet', label: 'Wallet', to: '/wallet' },
  { name: 'how-it-works', label: 'How it works', to: '/how-it-works' },
];

export default function ArtGallery() {
  const { user } = useAuth();
  const cards = CARDS.filter((c) => !(user?.role === 'admin' && c.to === '/upload'));
  return (
    <section className="section container art-gallery-section" aria-label="Stage graphics gallery">
      <details className="card closed-details">
        <summary>
          <strong className="display">See all stage cards</strong>
        </summary>
        <div className="section-head compact">
          <div>
            <span className="section-kicker">Stage graphics</span>
            <h2 className="display section-title">ALL {cards.length} STAGE CARDS</h2>
          </div>
          <p className="section-sub">Every card opens its page.</p>
        </div>
        <div className="art-gallery">
          {cards.map((c) => (
            <Link key={c.name} to={c.to} className="art-gallery-card">
              <PageArt name={c.name} />
              <span>{c.label}</span>
            </Link>
          ))}
        </div>
      </details>
    </section>
  );
}
