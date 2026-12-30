import { Link } from 'react-router-dom';
import { Image as ImageIcon, Lock } from '../components/icons';
import { useAuth } from '../auth';
import IntroPosterCard from '../components/IntroPosterCard';

/**
 * Owner-only page: one link, log in, pick the Home intro picture.
 * /admin has the same card under the Intro poster tab.
 */
export default function IntroPoster() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="container page-narrow song-state">
        <div className="card gate-card">
          <ImageIcon className="spin-slow" size={28} />
          <h1 className="display">LOADING…</h1>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="container page-narrow upload-gate">
        <div className="card gate-card">
          <span className="gate-icon">
            <Lock size={26} />
          </span>
          <span className="section-kicker">Owner page</span>
          <h1 className="display">HOME INTRO POSTER</h1>
          <p>Log in with the owner account to upload the Home opening picture.</p>
          <Link to="/login?next=%2Fadmin-poster" className="btn btn-gold btn-lg">
            Log in
          </Link>
        </div>
      </div>
    );
  }

  if (user.role !== 'admin') {
    return (
      <div className="container page-narrow upload-gate">
        <div className="card gate-card">
          <span className="gate-icon">
            <Lock size={26} />
          </span>
          <span className="section-kicker">Owner only</span>
          <h1 className="display">HOME INTRO POSTER</h1>
          <p>This page is for the site owner account. You are logged in as another account.</p>
          <Link to="/" className="btn btn-gold btn-lg">
            Back to the stage
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="container section stage2-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <ImageIcon size={14} /> Owner only
          </span>
          <h2 className="display section-title">HOME INTRO POSTER</h2>
        </div>
        <p className="section-sub">Pick the picture that shows on Home when the app opens in a new session.</p>
      </div>
      <IntroPosterCard />
    </div>
  );
}
