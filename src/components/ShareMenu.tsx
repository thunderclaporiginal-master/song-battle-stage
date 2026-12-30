import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Image as ImageIcon, Link2, Share2, Swords, Video, X } from 'lucide-react';
import { api, errorMessage } from '../api';
import { captionWithLink, copyText, createTrackedShareUrl, directTargetUrl, shareOrDownloadClip } from '../shareClip';

interface Props {
  targetType: 'battle' | 'song' | 'profile' | 'room' | 'night';
  targetId: number;
  title: string;
  label?: string;
}

interface ClipMeta {
  ready: boolean;
  prebuilt?: boolean;
  durationSec?: number;
  story?: boolean;
  captionTemplate?: string | null;
}

const CHANNELS: Array<{ key: 'tiktok' | 'facebook' | 'instagram' | 'x' | 'sms' | 'copy'; label: string }> = [
  { key: 'tiktok', label: 'TikTok' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'x', label: 'X' },
  { key: 'sms', label: 'Text' },
  { key: 'copy', label: 'Copy link' },
];

// Share and copy link for every battle, song, and artist profile.
// Every share creates a tracked /r/ link. Shares and clicks show in creator analytics.
export default function ShareMenu({ targetType, targetId, title, label = 'Share' }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [meta, setMeta] = useState<ClipMeta | null>(null);
  const clipBlobRef = useRef<Blob | null>(null);

  const cardUrl = `/share/card/${targetType}/${targetId}.png`;
  const clipUrl = `/share/clip/${targetType}/${targetId}.mp4`;
  const clipReady = meta?.ready ?? null;
  const clipSeconds = meta?.durationSec ?? 12;
  const captionTemplate = meta?.captionTemplate || null;
  const directUrl = directTargetUrl(targetType, targetId);
  const displayCaption = captionTemplate ? captionWithLink(captionTemplate, directUrl) : '';

  // Ask the server if a clip is ready and get the caption. Prefetch the MP4 so a phone can
  // open the share sheet right away from the Share button.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setMeta(null);
    clipBlobRef.current = null;
    setBusy('');
    setError('');
    setNotice('');
    fetch(`/share/clip/${targetType}/${targetId}/ready`)
      .then((r) => (r.ok ? r.json() : { ready: false }))
      .then((d: ClipMeta) => {
        if (!alive) return;
        setMeta(d);
        if (!d.ready) return;
        fetch(clipUrl)
          .then((r) => (r.ok ? r.blob() : null))
          .then((blob) => {
            if (alive && blob) clipBlobRef.current = blob;
          })
          .catch(() => {
            // The share click will try loading the clip again.
          });
      })
      .catch(() => {
        if (alive) setMeta({ ready: false });
      });
    return () => {
      alive = false;
    };
  }, [open, targetType, targetId, clipUrl]);

  const trackedUrl = (channel: string) => createTrackedShareUrl(targetType, targetId, channel, directUrl);

  // Challenge a friend: a tracked link to this blind battle. No money, no extra votes.
  const challengeFriend = async () => {
    setBusy('challenge');
    setError('');
    setNotice('');
    try {
      const url = await trackedUrl('challenge');
      const text = `I challenge you to a blind battle on Song Face-Off. Hear both songs, then vote who wins. No names until you vote. ${url}`;
      if (typeof navigator !== 'undefined' && navigator.share) {
        try {
          await navigator.share({ title: 'Challenge a friend', text, url });
          setNotice('Challenge link ready. Send it to your friend.');
          return;
        } catch (err: any) {
          if (err?.name === 'AbortError') return;
        }
      }
      const ok = await copyText(text);
      setNotice(ok ? `Challenge link copied. Send it to your friend: ${url}` : `Copy this challenge link: ${url}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const copyCaption = async () => {
    if (!captionTemplate) return;
    setBusy('caption');
    setError('');
    setNotice('');
    try {
      const link = await trackedUrl('copy');
      const text = captionWithLink(captionTemplate, link);
      const ok = await copyText(text);
      setNotice(ok ? 'Caption and tracked link copied. Paste it in your post.' : `Copy this caption: ${text}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  // Send the MP4 to the phone share sheet. Without a share sheet, save the file and copy the caption.
  const shareClipAction = async (labelKey: 'clip' | 'tiktok' | 'instagram', channel: string) => {
    setBusy(labelKey);
    setError('');
    setNotice('');
    try {
      const link = await trackedUrl(channel);
      const caption = captionTemplate ? captionWithLink(captionTemplate, link) : `${title} ${link}`;
      const res = await shareOrDownloadClip({
        clipUrl,
        blob: clipBlobRef.current,
        fileName: `song-face-off-${targetType}-${targetId}.mp4`,
        title,
        text: caption,
      });
      clipBlobRef.current = res.blob;
      if (res.result === 'shared') {
        setNotice(
          labelKey === 'tiktok'
            ? 'Video and caption sent to the share sheet. Pick TikTok and post.'
            : 'Video and caption sent to the share sheet. Pick an app and post.',
        );
      } else if (res.result === 'downloaded') {
        const copied = captionTemplate ? await copyText(caption) : false;
        setNotice(
          copied
            ? 'Video downloaded and caption copied. Paste both into your post.'
            : 'Video downloaded. Paste your caption in the post.',
        );
      }
    } catch (err: any) {
      setError(errorMessage(err) || 'Could not share the video. Try Save clip.');
    } finally {
      setBusy('');
    }
  };

  const shareTo = async (channel: (typeof CHANNELS)[number]['key']) => {
    if (channel === 'tiktok' && clipReady) {
      await shareClipAction('tiktok', 'tiktok');
      return;
    }
    if (channel === 'instagram' && clipReady) {
      await shareClipAction('instagram', 'instagram');
      return;
    }
    setBusy(channel);
    setError('');
    setNotice('');
    try {
      const url = await trackedUrl(channel);
      const shareText = captionTemplate ? captionWithLink(captionTemplate, url) : `${title} ${url}`;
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
        // Old clip path (for battles with no finished result): share the card image and caption.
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
              <button
                type="button"
                className="btn btn-gold btn-sm"
                onClick={() => shareClipAction('clip', 'copy')}
                disabled={clipReady !== true || !!busy}
              >
                <Video size={15} />{' '}
                {busy === 'clip'
                  ? 'Preparing video…'
                  : clipReady === null
                    ? 'Checking clip…'
                    : clipReady === false
                      ? 'Clip coming soon'
                      : 'Share video'}
              </button>
              {clipReady !== false && (
                <a className="btn btn-outline btn-sm" href={clipUrl} download={`song-face-off-${targetType}-${targetId}.mp4`}>
                  <Download size={15} /> Save clip{clipReady === true ? ` (${clipSeconds}s)` : ''}
                </a>
              )}
              <a className="btn btn-outline btn-sm" href={cardUrl} download={`song-face-off-${targetType}-${targetId}.png`}>
                <ImageIcon size={15} /> Save share card
              </a>
            </div>
            <p className="field-hint">
              {captionTemplate
                ? meta?.story
                  ? 'The video shows the matchup, the vote split with the winner reveal, and the winner card with the vote gap. Share video sends the MP4 to your phone share sheet. If the phone cannot do that, it downloads the video and copies the caption.'
                  : 'This 12-second clip plays the song audio over the card. Share video sends the MP4 to your phone share sheet. If the phone cannot do that, it downloads the video and copies the caption.'
                : 'Share the link to any app. The link shows this card as its picture. Clips play the song audio over the card.'}
            </p>
            {captionTemplate && (
              <div className="s5-caption-box">
                <div className="s5-caption-head">
                  <strong>
                    <Copy size={15} /> Ready caption
                  </strong>
                  <button type="button" className="btn btn-outline btn-sm" onClick={copyCaption} disabled={!!busy}>
                    <Copy size={14} /> {busy === 'caption' ? 'Copying…' : 'Copy caption'}
                  </button>
                </div>
                <textarea
                  className="s5-caption-text"
                  readOnly
                  rows={6}
                  value={displayCaption}
                  aria-label="Ready caption"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <p className="field-hint">Both artists, final score, vote gap, link, and 3 to 5 hashtags. Copy or share uses a tracked link.</p>
              </div>
            )}
            {targetType === 'battle' && (
              <div className="challenge-friend-box">
                <button type="button" className="btn btn-gold btn-block" onClick={challengeFriend} disabled={!!busy}>
                  <Swords size={16} /> {busy === 'challenge' ? 'Making link…' : 'Challenge a friend'}
                </button>
                <p className="field-hint">Send a blind battle link. Your friend hears both songs and votes. No names until then. No money, no extra votes.</p>
              </div>
            )}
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
