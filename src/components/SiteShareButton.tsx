import { useState } from 'react';
import { Check, Copy, Share2 } from 'lucide-react';

// Plain "share the site" button for pages with no battle, song, or room yet
// (Home, Tonight). On a phone it opens the share sheet. On a computer it copies
// the site link. No tracked link is needed here.

function canNativeShare(): boolean {
  return typeof navigator !== 'undefined' && 'share' in navigator;
}

interface Props {
  label?: string;
  className?: string;
}

export default function SiteShareButton({ label = 'Share the site', className = 'btn btn-outline btn-lg' }: Props) {
  const [notice, setNotice] = useState('');

  const share = async () => {
    const url = `${window.location.origin}/`;
    const title = 'Song Face-Off';
    const text = 'Hear Artist A. Hear Artist B. Vote. Free to listen and vote.';
    setNotice('');
    try {
      if (canNativeShare() && navigator.share) {
        await navigator.share({ title, text, url });
        return;
      }
    } catch {
      // The user closed the share sheet. Fall through to copy.
    }
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Link copied.');
      window.setTimeout(() => setNotice(''), 2600);
    } catch {
      setNotice(url);
    }
  };

  return (
    <span className="site-share">
      <button type="button" className={className} onClick={share}>
        {notice === 'Link copied.' ? <Check size={17} /> : canNativeShare() ? <Share2 size={17} /> : <Copy size={17} />}
        {notice === 'Link copied.' ? 'Link copied' : label}
      </button>
      {notice && notice !== 'Link copied.' && (
        <span className="site-share-note" role="status">
          Copy this link: {notice}
        </span>
      )}
    </span>
  );
}
