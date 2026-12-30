import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';

// Short shared vote rule box. The full rule stays on How it works and the legal pages.
export default function VoteRuleBox() {
  return (
    <div className="notice notice-info">
      <Sparkles size={15} />
      <span>
        Hear both songs, then vote. Money never buys votes or wins.{' '}
        <Link to="/how-it-works" className="text-link">
          See the rules
        </Link>
      </span>
    </div>
  );
}
