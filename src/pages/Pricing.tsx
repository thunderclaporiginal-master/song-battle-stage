import { Link } from 'react-router-dom';
import { ArrowRight, Receipt } from '../components/icons';
import { HOST_PRICE_RULE, TIP_FEE_RULE } from '../ruleCopy';

interface PriceItem {
  name: string;
  price: string;
  note?: string;
  to: string;
  linkLabel: string;
}

const ITEMS: PriceItem[] = [
  {
    name: 'Regular battle',
    price: 'First regular battle free, then $5.00 per battle',
    note: 'Creator Pro includes 4 regular battle credits each calendar month.',
    to: '/upload',
    linkLabel: 'Upload a song',
  },
  {
    name: 'Tournament entry',
    price: 'Free for everyone',
    note: 'No purchase is needed to enter or win. Cash prizes, when offered, are funded by the named sponsor or Song Face-Off. Creator Pro, Fan Pass and paid spotlights give no tournament advantage. Tournament battles need at least 10 valid votes. Ties use one free replay.',
    to: '/tournaments',
    linkLabel: 'See tournaments',
  },
  {
    name: 'Creator Pro',
    price: '$9.99 per month',
    note: 'Includes up to 50 active songs and 4 regular battle credits each calendar month. Renews monthly until you cancel. Artist Store is not included. Gives no tournament advantage.',
    to: '/pro',
    linkLabel: 'See Creator Pro',
  },
  {
    name: 'Artist Store',
    price: '$4.99 per month',
    note: 'Separate from Creator Pro. No platform cut on song sales.',
    to: '/store',
    linkLabel: 'See Artist Store',
  },
  {
    name: 'Featured spotlight and Prime Time spotlight',
    price: '$4.99 for 24 hours, $9.99 for 72 hours, or Prime Time spotlight $14.99 for 72 hours',
    note: 'One paid spotlight booking per song and one per battle. No new booking after voting starts. It never buys votes, a win, or a better bracket position.',
    to: '/pro',
    linkLabel: 'See paid spotlight rules',
  },
  {
    name: 'Battle room',
    price: '$9.99 per 30 days',
    note: 'Host-set entry per song. Hosts and admins cannot enter their own rooms. Room rent is separate from room entry.',
    to: '/rooms',
    linkLabel: 'See battle rooms',
  },
  {
    name: 'Fan Pass',
    price: '$4.99 per month',
    note: 'Renews monthly until you cancel. Voting is always free. Gives no tournament advantage.',
    to: '/fan-pass',
    linkLabel: 'See Fan Pass',
  },
  {
    name: 'Tips',
    price: '$1.00 to $500.00',
    note: 'A tip never counts as a vote and never changes who wins.',
    to: '/wallet',
    linkLabel: 'Open wallet',
  },
  {
    name: 'Sponsor slots',
    price: 'Homepage $29.99 for 7 days, genre night $19.99 for 7 days, battle slot $9.99 for 3 days',
    note: 'Sponsors never add votes, picks, or wins.',
    to: '/sponsors',
    linkLabel: 'See sponsor slots',
  },
];

export default function Pricing() {
  return (
    <div className="container section stage2-page m3-page">
      <div className="section-head">
        <div>
          <span className="section-kicker">
            <Receipt size={14} /> Pricing
          </span>
          <h1 className="display section-title">EVERY PRICE. ONE PAGE.</h1>
        </div>
        <p className="section-sub">Every price in one place. Money never buys votes or wins.</p>
      </div>

      <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>
        {ITEMS.map((item) => (
          <section key={item.name} className="card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'baseline', justifyContent: 'space-between' }}>
              <h2 className="display" style={{ fontSize: 22, margin: 0 }}>
                {item.name}
              </h2>
              <strong>{item.price}</strong>
            </div>
            {item.note && (
              <p className="muted small" style={{ margin: '8px 0 0' }}>
                {item.note}
              </p>
            )}
            <p style={{ margin: '8px 0 0' }}>
              <Link to={item.to} className="text-link">
                {item.linkLabel} <ArrowRight size={14} />
              </Link>
            </p>
          </section>
        ))}
      </div>

      <details className="card closed-details" style={{ marginTop: 16 }}>
        <summary>Room entry prices</summary>
        <p className="muted small">{HOST_PRICE_RULE}</p>
      </details>

      <details className="card closed-details" style={{ marginTop: 16 }}>
        <summary>Tip fees</summary>
        <p className="muted small">{TIP_FEE_RULE}</p>
      </details>

      <div className="notice notice-gold" style={{ marginTop: 16 }}>
        <Receipt size={15} />
        <span>
          Full price lists also show in the{' '}
          <Link to="/terms" className="text-link">
            Terms of Service
          </Link>{' '}
          and{' '}
          <Link to="/refunds" className="text-link">
            Refunds and billing
          </Link>
          . Full tournament and spotlight rules are on the{' '}
          <Link to="/contest-rules" className="text-link">
            Contest Rules
          </Link>{' '}
          page.
        </span>
      </div>
    </div>
  );
}
