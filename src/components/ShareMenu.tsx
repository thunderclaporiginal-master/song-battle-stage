import { useEffect, useState } from 'react';
import { Check, Copy, Download, Image as ImageIcon, Link2, Share2, X } from 'lucide-react';
import { api, errorMessage } from '../api';

interface Props {
  targetType: 'battle' | 'song' | 'profile' | 'room' | 'night';
  targetId: number;
  title: string;
  label?: string;
}

const CHANNELS: Array<{ key: 'tiktok' | 'facebook' | 'instagram' | 'x' | 'sms' | 'copy'; label: string }> = [
  { key: 'tiktok', label: 'TikTok' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'x', label: 'X' },
  { key: 'sms', label: 'Text' },
  { key: 'copy', label: 'Copy link' },
];

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the older copy path.
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

// Share and copy link for every battle, song, and artist profile.
// Every share creates a tracked /r/ link. Shares and clicks show in creator analytics.
export default function ShareMenu({ targetType, targetId, title, label = 'Share' }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [clipReady, setClipReady] = useState<boolean | null>(null);

  const cardUrl = `/share/card/${targetType}/${targetId}.png`;
  const clipUrl = `/share/clip/${targetType}/${targetId}.mp4`;

  // Ask the server if a short clip can be made for this item (some have no audio yet).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setClipReady(null);
    fetch(`/share/clip/${targetType}/${targetId}/ready`)
      .then((r) => (r.ok ? r.json() : { ready: false }))
      .then((d) => {
        if (alive) setClipReady(!!d.ready);
      })
      .catch(() => {
        if (alive) setClipReady(false);
      });
    return () => {
      alive = false;
    };
  }, [open, targetType, targetId]);

  const shareTo = async (channel: (typeof CHANNELS)[number]['key']) => {
    setBusy(channel);
    setError('');
    setNotice('');
    try {
      const res = await api<{ url: string; code: string; title: string; message: string }>('/api/share-links', {
        body: { targetType, targetId, channel, origin: window.location.origin },
      });
      const url = res.url;
      const shareText = `${title} ${url}`;
      if (channel === 'copy') {
        const ok = await copyText(url);
        setNotice(ok ? `Link copied. ${url}` : `Copy this link: ${url}`);
        return;
      }
      if (channel === 'x') {
        window.open(`https://twitter.com/intent/tweet?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}`, '_blank', 'noopener,noreferrer');
        setNotice('Opening X with your share link.');
        return;
      }
      if (channel === 'facebook') {
        window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`, '_blank', 'noopener,noreferrer');
        setNotice('Opening Facebook with your share link.');
        return;
      }
      if (channel === 'sms') {
        // Copy first, then open the text app with an empty message. Some phones block a
        // pre-filled share with a grey Send button; pasting inside the text app works.
        const ok = await copyText(url);
        setNotice(ok ? 'Link copied. Opening your text app. Paste the link in a message and send.' : `Opening your text app. Copy this link: ${url}`);
        window.location.href = 'sms:';
        return;
      }
      if (channel === 'tiktok') {
        // Copy the caption + tracked link, then try to open the phone share sheet
        // with the card image so TikTok opens ready for a photo post.
        const ok = await copyText(shareText);
        const fileName = `song-face-off-${targetType}-${targetId}.png`;
        const fallback = (saved: boolean) => {
          window.open('https://www.tiktok.com/', '_blank', 'noopener,noreferrer');
          setNotice(
            ok
              ? saved
                ? 'Caption and link copied. Card image saved. Open TikTok and post the image.'
                : 'Caption and link copied. Paste into TikTok. To post the card image, tap “Save share card” first.'
              : `Opening TikTok. Copy this link: ${url}`,
          );
        };
        try {
          const imgRes = await fetch(cardUrl);
          if (imgRes.ok) {
            const blob = await imgRes.blob();
            const file = new File([blob], fileName, { type: 'image/png' });
            const nav = navigator as any;
            if (nav.canShare && nav.canShare({ files: [file] })) {
              await nav.share({ files: [file], text: shareText });
              setNotice('Card image and caption are ready. Pick TikTok and post.');
              return;
            }
            // No share sheet here: save the card image so it can be posted by hand.
            const dl = document.createElement('a');
            dl.href = cardUrl;
            dl.download = fileName;
            document.body.appendChild(dl);
            dl.click();
            document.body.removeChild(dl);
            fallback(true);
            return;
          }
        } catch (err: any) {
          if (err?.name === 'AbortError') return;
        }
        fallback(false);
        return;
      }
      if (channel === 'instagram') {
        const ok = await copyText(shareText);
        window.open('https://www.instagram.com/', '_blank', 'noopener,noreferrer');
        setNotice(ok ? 'Caption and link copied. Paste into Instagram.' : `Opening Instagram. Copy this link: ${url}`);
        return;
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  return (
    <>
      <button type="button" className="btn btn-outline btn-sm m3-share-btn" onClick={() => setOpen(true)}>
        <Share2 size={15} /> <span className="m3-share-label">{label}</span>
      </button>
      {open && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Share ${title}`} onClick={() => setOpen(false)}>
          <div className="card modal-card m3-share-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <span className="section-kicker">
                  <Link2 size={14} /> Share and copy link
                </span>
                <h3 className="display">SHARE THIS</h3>
                <p className="muted small">{title}</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close share menu">
                <X size={20} />
              </button>
            </div>
            <div className="s5-share-preview">
              <img src={cardUrl} alt={`Share card for ${title}`} loading="lazy" />
            </div>
            <div className="s5-share-downloads">
              <a className="btn btn-outline btn-sm" href={cardUrl} download={`song-battle-stage-${targetType}-${targetId}.png`}>
                <ImageIcon size={15} /> Save share card
              </a>
              {clipReady === false ? (
                <span className="btn btn-outline btn-sm" aria-disabled="true">
                  <Download size={15} /> Clip coming soon
                </span>
              ) : (
                <a className="btn btn-outline btn-sm" href={clipUrl} download={`song-battle-stage-${targetType}-${targetId}.mp4`}>
                  <Download size={15} /> {clipReady === null ? 'Prepare 12s clip…' : 'Save 12s clip'}
                </a>
              )}
            </div>
            <p className="field-hint">Share the link to any app. The link shows this card as its picture. Post the clip on TikTok, Reels, or Shorts. Clips play the song audio over the card.</p>
            <div className="m3-share-grid">
              {CHANNELS.map((c) => (
                <button key={c.key} type="button" className="m3-share-choice" onClick={() => shareTo(c.key)} disabled={!!busy}>
                  {c.key === 'copy' ? <Copy size={16} /> : <Share2 size={16} />}
                  <span>{busy === c.key ? 'Opening…' : c.label}</span>
                </button>
              ))}
            </div>
            <p className="field-hint">Every share uses a tracked link. Shares and clicks show in creator analytics.</p>
            {notice && (
              <div className="notice notice-good" role="status">
                <Check size={16} /> {notice}
              </div>
            )}
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
