import { Link } from 'react-router-dom';
import { ArrowRight, BadgeCheck, BarChart3, Check, CreditCard, ShoppingBag, Sparkles, Wallet as WalletIcon } from 'lucide-react';
import { useAuth } from '../auth';
import { STORE_FEES_DETAILS } from '../ruleCopy';

const FEATURES = [
  { icon: <ShoppingBag size={18} />, title: 'Sell your own songs', body: 'List any active song on your profile with your own price.' },
  { icon: <WalletIcon size={18} />, title: 'You keep the sale', body: 'The artist keeps the sale money minus payment processor fees. No platform cut on song sales.' },
  { icon: <BadgeCheck size={18} />, title: 'Wallet payouts', body: 'Song sales go to your wallet. Request a payout from the wallet. The stage team sends it by PayPal or Cash App after review and records the transfer reference.' },
  { icon: <BarChart3 size={18} />, title: 'Creator analytics', body: 'See plays, votes, win rate, followers, tips, prizes, shares, clicks, and store sales for every song.' },
];

// Public Artist Store page: shows the features and the monthly price once, on the plan card.
export default function StoreLanding() {
  const { user, loading } = useAuth();
  return (
    <div className="container section stage2-page m3-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <ShoppingBag size={14} /> Artist Store
          </span>
          <h2 className="display section-title">YOUR SONGS. YOUR STORE.</h2>
        </div>
        <p className="section-sub">
          Sell your own songs on your profile. You set the prices and keep the sale money minus payment processor fees. No platform cut on song sales.{' '}
          <Link to="/pricing" className="text-link">
            See all pricing
          </Link>
        </p>
      </div>

      <div className="card m3-plan-card">
        <div className="m3-plan-head">
          <div>
            <span className="section-kicker">Artist Store add-on</span>
            <h3 className="display m3-plan-title">ARTIST STORE · $4.99 / month</h3>
            <p className="muted small">Renews monthly until you cancel. Cancel any time before renewal. Not included in Creator Pro.</p>
          </div>
        </div>

        <ul className="m3-benefits">
          {FEATURES.map((f) => (
            <li key={f.title}>
              <span className="m3-benefit-icon">{f.icon}</span>
              <span>
                <strong>{f.title}</strong>
                <small>{f.body}</small>
              </span>
            </li>
          ))}
        </ul>

        {!loading && user ? (
          user.role === 'admin' ? (
            <div className="notice notice-info">
              Admin accounts only run the site. Use a creator account to sell songs.
            </div>
          ) : (
            <div className="m3-plan-actions">
              <Link to="/me" className="btn btn-gold">
                {user.role === 'fan' ? 'Open My Stage' : user.storeActive ? 'Manage my Artist Store' : 'Add Artist Store'} <ArrowRight size={15} />
              </Link>
              <Link to="/wallet" className="btn btn-ghost">
                <WalletIcon size={15} /> Wallet
              </Link>
            </div>
          )
        ) : (
          <div className="m3-plan-actions">
            <Link to="/register" className="btn btn-gold">
              <CreditCard size={16} /> Create an account to add Artist Store <ArrowRight size={15} />
            </Link>
            <Link to="/login?next=/me" className="btn btn-ghost">
              Log in
            </Link>
          </div>
        )}

        <p className="field-hint">
          <Check size={13} /> Artist Store never buys votes or wins. Battles stay one account, one blind vote. Artist Store is separate from Creator Pro.
          Fan accounts are free to join, chat, and vote.
        </p>
      </div>

      <details className="card stage4-card">
        <summary>
          <Sparkles size={15} /> Fees and payouts
        </summary>
        <p className="muted small">{STORE_FEES_DETAILS}</p>
      </details>
    </div>
  );
}
