import { Link } from 'react-router-dom';
import { ArrowRight, BadgeCheck, BarChart3, Check, CreditCard, ShoppingBag, Sparkles, Wallet as WalletIcon } from 'lucide-react';
import { useAuth } from '../auth';
import { ARTIST_STORE_RULE, STORE_DETAILS } from '../ruleCopy';

const FEATURES = [
  { icon: <ShoppingBag size={18} />, title: 'Sell your own songs', body: 'List any active song on your profile with your own price, from $1.00 to $500.00.' },
  { icon: <WalletIcon size={18} />, title: 'You keep the sale', body: 'The artist keeps the sale money minus payment processor fees. No platform cut on song sales.' },
  { icon: <BadgeCheck size={18} />, title: 'Automatic payouts', body: 'Connect payouts on the secure processor page. No bank details are stored in this app.' },
  { icon: <BarChart3 size={18} />, title: 'Creator analytics', body: 'See plays, votes, win rate, followers, tips, prizes, shares, clicks, and store sales for every song.' },
];

// Public Artist Store page: shows the features and the $4.99/month price before login.
export default function StoreLanding() {
  const { user, loading } = useAuth();
  const price = '$4.99';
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
          {price} per month. Sell your own songs on your profile. You set the prices and keep the sale money minus payment processor fees. No platform cut on
          song sales. {ARTIST_STORE_RULE}
        </p>
      </div>

      <div className="card m3-plan-card">
        <div className="m3-plan-head">
          <div>
            <span className="section-kicker">Artist Store add-on</span>
            <h3 className="display m3-plan-title">ARTIST STORE · {price} / MONTH</h3>
            <p className="muted small">
              Cancel any time before the next renewal date. You keep the store until the paid month ends. New earnings wait 7 days before a payout request.
            </p>
          </div>
          <span className="meta-chip">{price} / month</span>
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
          <div className="m3-plan-actions">
            <Link to="/me" className="btn btn-gold">
              {user.role === 'fan' ? 'Open My Stage' : user.storeActive ? 'Manage my Artist Store' : 'Add Artist Store'} <ArrowRight size={15} />
            </Link>
            <Link to="/wallet" className="btn btn-ghost">
              <WalletIcon size={15} /> Wallet
            </Link>
          </div>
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
          <Check size={13} /> Artist Store never buys votes or wins. Battles stay one account, one blind vote.
        </p>
      </div>

      <div className="notice notice-info">
        <Sparkles size={15} />
        <span>{STORE_DETAILS}</span>
      </div>

      <div className="notice notice-gold">
        <Sparkles size={15} />
        <span>
          Artist Store is a monthly add-on for creator accounts at {price} per month. It is separate from Creator Pro. Creator Pro does not include Artist
          Store. Fan accounts are free to join, chat, and vote.
        </span>
      </div>
    </div>
  );
}
