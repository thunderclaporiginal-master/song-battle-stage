import { Link } from 'react-router-dom';
import { Mic2 } from '../components/icons';

export default function NotFound() {
  return (
    <div className="container page-narrow not-found">
      <Mic2 size={40} />
      <span className="section-kicker">Wrong stage door</span>
      <h1 className="display">THIS ROOM IS EMPTY</h1>
      <p>The page you wanted is not here. Head back to the live battles.</p>
      <Link to="/" className="btn btn-gold">
        Back to the stage
      </Link>
    </div>
  );
}
