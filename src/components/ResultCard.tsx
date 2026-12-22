import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Download, Share2, X } from 'lucide-react';
import { api, errorMessage } from '../api';

// Share card: a picture a fan can post after a vote or after a result.
// It only shows public battle facts. It never changes votes or wins.

export interface CardData {
  kind: 'vote' | 'winner';
  battleId: number;
  battleTitle: string;
  modeLabel: string;
  songA: { title: string; artist: string };
  songB: { title: string; artist: string };
  mySide?: 'A' | 'B' | null;
  winnerSide?: 'A' | 'B' | null;
  pickedWinner?: boolean | null;
  scoreA?: number;
  scoreB?: number;
  totalVotes?: number;
  streak?: number;
}

const W = 1080;
const H = 1350;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function drawCard(canvas: HTMLCanvasElement, data: CardData): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.width = W;
  canvas.height = H;

  // Dark stage background.
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#140a24');
  bg.addColorStop(0.55, '#2a1038');
  bg.addColorStop(1, '#3a1220');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Soft glow circles.
  const glowA = ctx.createRadialGradient(140, 200, 10, 140, 200, 460);
  glowA.addColorStop(0, 'rgba(245, 185, 66, 0.28)');
  glowA.addColorStop(1, 'rgba(245, 185, 66, 0)');
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, W, 800);
  const glowB = ctx.createRadialGradient(980, 1180, 10, 980, 1180, 520);
  glowB.addColorStop(0, 'rgba(255, 77, 90, 0.26)');
  glowB.addColorStop(1, 'rgba(255, 77, 90, 0)');
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 600, W, 750);

  // Gold top bar.
  ctx.fillStyle = '#f5b942';
  ctx.fillRect(0, 0, W, 20);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // Brand.
  ctx.fillStyle = '#f5b942';
  ctx.font = '700 34px Arial, Helvetica, sans-serif';
  ctx.fillText('S O N G   B A T T L E   S T A G E', W / 2, 116);

  // Battle line.
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.font = '500 30px Arial, Helvetica, sans-serif';
  const titleUpper = data.battleTitle.toUpperCase();
  const battleLine = titleUpper.startsWith(data.modeLabel.toUpperCase())
    ? titleUpper
    : `${data.modeLabel.toUpperCase()}  ·  ${titleUpper}`;
  ctx.fillText(battleLine.length > 58 ? `${battleLine.slice(0, 57)}…` : battleLine, W / 2, 166);

  const isWinner = data.kind === 'winner';
  const side = isWinner ? data.winnerSide || 'A' : data.mySide || 'A';
  const accent = side === 'B' ? '#ff5562' : '#f5b942';
  const focusSong = isWinner
    ? side === 'B'
      ? data.songB
      : data.songA
    : data.mySide === 'B'
      ? data.songB
      : data.songA;

  // Headline.
  ctx.fillStyle = accent;
  ctx.font = '900 156px Georgia, "Times New Roman", serif';
  ctx.fillText(isWinner ? 'WINNER!' : 'I VOTED!', W / 2, 356);

  // Small label.
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 34px Arial, Helvetica, sans-serif';
  ctx.fillText(isWinner ? 'THE WINNING SONG' : `MY PICK  ·  SONG ${data.mySide || 'A'}`, W / 2, 446);

  // Song title, wrapped.
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 86px Georgia, "Times New Roman", serif';
  const titleLines = wrapLines(ctx, `“${focusSong.title}”`, 930).slice(0, 3);
  let y = 562;
  for (const line of titleLines) {
    ctx.fillText(line, W / 2, y);
    y += 92;
  }

  // Artist.
  ctx.fillStyle = accent;
  ctx.font = '700 44px Arial, Helvetica, sans-serif';
  ctx.fillText(`by ${focusSong.artist || 'Mystery artist'}`, W / 2, y + 22);

  // Panel: fight card / score.
  const panelX = 80;
  const panelY = 880;
  const panelW = W - 160;
  const panelH = 250;
  roundRect(ctx, panelX, panelY, panelW, panelH, 34);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(245, 185, 66, 0.45)';
  ctx.stroke();

  const lineA = `A · ${data.songA.title}`;
  const lineB = `B · ${data.songB.title}`;
  ctx.font = '700 36px Arial, Helvetica, sans-serif';
  const clip = (text: string) => (ctx.measureText(text).width > panelW - 80 ? `${text.slice(0, 34)}…` : text);
  ctx.fillStyle = side === 'A' ? accent : 'rgba(255,255,255,0.82)';
  ctx.fillText(clip(lineA), W / 2, panelY + 78);
  ctx.fillStyle = side === 'B' ? accent : 'rgba(255,255,255,0.82)';
  ctx.fillText(clip(lineB), W / 2, panelY + 134);

  if (isWinner) {
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 34px Arial, Helvetica, sans-serif';
    const total = data.totalVotes ?? 0;
    ctx.fillText(`${data.scoreA ?? 0}  —  ${data.scoreB ?? 0}  ·  ${total} vote${total === 1 ? '' : 's'}`, W / 2, panelY + 190);
    if (data.pickedWinner) {
      ctx.fillStyle = '#4ade80';
      ctx.font = '800 34px Arial, Helvetica, sans-serif';
      ctx.fillText('✓ I picked the winner', W / 2, panelY + 232);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.62)';
      ctx.font = '700 30px Arial, Helvetica, sans-serif';
      ctx.fillText('The crowd has spoken. Next battle: pick again.', W / 2, panelY + 232);
    }
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.font = '700 30px Arial, Helvetica, sans-serif';
    ctx.fillText('Blind vote. Labels revealed after I voted.', W / 2, panelY + 196);
    if (data.streak && data.streak > 1) {
      ctx.fillStyle = accent;
      ctx.fillText(`🔥 ${data.streak}-day vote streak`, W / 2, panelY + 236);
    }
  }

  // Footer call to action.
  const origin = typeof window !== 'undefined' ? window.location.host : 'songbattlestage.app';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 40px Arial, Helvetica, sans-serif';
  ctx.fillText(isWinner ? 'Tap to listen. Voting is free.' : 'Who do you hear? Vote free.', W / 2, 1215);
  ctx.fillStyle = '#f5b942';
  ctx.font = '700 34px Arial, Helvetica, sans-serif';
  ctx.fillText(origin, W / 2, 1268);
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.font = '500 26px Arial, Helvetica, sans-serif';
  ctx.fillText('One account. One vote. Every battle.', W / 2, 1312);
}

function cardCaption(data: CardData): string {
  if (data.kind === 'winner') {
    const side = data.winnerSide === 'B' ? data.songB : data.songA;
    return `🏆 “${side.title}” by ${side.artist} wins ${data.battleTitle} on Song Battle Stage! ${data.scoreA ?? 0}–${data.scoreB ?? 0}. Listen and vote free:`;
  }
  const side = data.mySide === 'B' ? data.songB : data.songA;
  return `🗳️ I voted for “${side.title}” by ${side.artist} in ${data.battleTitle} on Song Battle Stage. Who do you hear? Listen and vote free:`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Use the older copy path below.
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

interface Props {
  data: CardData;
  onClose: () => void;
}

export default function ResultCard({ data, onClose }: Props) {
  const [imageUrl, setImageUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const canvas = document.createElement('canvas');
    try {
      drawCard(canvas, data);
      setImageUrl(canvas.toDataURL('image/png'));
    } catch {
      setError('Could not make the share card on this device. Use the copy text button instead.');
    }
  }, [data]);

  const fileName = `song-battle-stage-${data.kind}-${data.battleId}.png`;
  const caption = cardCaption(data);

  const download = useCallback(() => {
    if (!imageUrl) return;
    const a = document.createElement('a');
    a.href = imageUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setNotice('Card saved to your device. Post it in your story or feed.');
  }, [imageUrl, fileName]);

  const shareCard = async () => {
    setError('');
    setNotice('');
    setBusy('share');
    try {
      const blob = await (await fetch(imageUrl)).blob();
      const file = new File([blob], fileName, { type: 'image/png' });
      const nav = navigator as any;
      if (nav.canShare && nav.share && nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title: 'Song Battle Stage', text: caption });
        setNotice('Card shared.');
      } else {
        download();
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') setError('Sharing the picture did not work here. Use Download PNG instead.');
    } finally {
      setBusy('');
    }
  };

  const copyShareText = async () => {
    setError('');
    setNotice('');
    setBusy('copy');
    try {
      let url = `${window.location.origin}/battle/${data.battleId}`;
      try {
        const res = await api<{ url: string }>('/api/share-links', {
          body: { targetType: 'battle', targetId: data.battleId, channel: 'instagram', origin: window.location.origin },
        });
        if (res.url) url = res.url;
      } catch {
        // The plain battle link still works.
      }
      const ok = await copyText(`${caption} ${url}`);
      setNotice(ok ? 'Text and link copied. Paste it in your post.' : `Copy this text: ${caption} ${url}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="modal-backdrop result-card-backdrop" role="dialog" aria-modal="true" aria-label="Share card" onClick={onClose}>
      <div className="card modal-card result-card-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <span className="section-kicker">
              <Share2 size={14} /> Share card
            </span>
            <h3 className="display">{data.kind === 'winner' ? 'SHARE THE RESULT' : 'SHARE YOUR VOTE'}</h3>
            <p className="muted small">A picture for your story, feed, or group chat.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close share card">
            <X size={20} />
          </button>
        </div>

        {imageUrl ? (
          <img className="result-card-preview" src={imageUrl} alt="Share card preview" />
        ) : (
          <div className="result-card-loading">Making your card…</div>
        )}

        <div className="result-card-actions">
          <button type="button" className="btn btn-gold" onClick={shareCard} disabled={!imageUrl || !!busy}>
            <Share2 size={16} /> {busy === 'share' ? 'Opening share…' : 'Share picture'}
          </button>
          <button type="button" className="btn btn-outline" onClick={download} disabled={!imageUrl}>
            <Download size={16} /> Download PNG
          </button>
          <button type="button" className="btn btn-ghost" onClick={copyShareText} disabled={!!busy}>
            <Copy size={16} /> {busy === 'copy' ? 'Copying…' : 'Copy text + link'}
          </button>
        </div>
        <p className="field-hint">The card shows public battle facts only. A share is not a vote and never changes who wins.</p>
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
  );
}
