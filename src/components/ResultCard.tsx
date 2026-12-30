import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, Share2, Video, X } from 'lucide-react';
import { errorMessage } from '../api';
import { captionWithLink, copyText, createTrackedShareUrl, shareOrDownloadClip } from '../shareClip';

// Share card: a picture a fan can post after a vote or after a result.
// It only shows public battle facts. It never changes votes or wins.

export interface CardData {
  kind: 'vote' | 'winner' | 'fan_result' | 'creator_result';
  battleId: number;
  battleTitle: string;
  modeLabel: string;
  songA: { title: string; artist: string; label?: string | null };
  songB: { title: string; artist: string; label?: string | null };
  mySide?: 'A' | 'B' | null;
  winnerSide?: 'A' | 'B' | null;
  pickedWinner?: boolean | null;
  scoreA?: number;
  scoreB?: number;
  totalVotes?: number;
  streak?: number;
  tieBreak?: string | null;
  // Called-it score card, after reveal only.
  called?: boolean;
  callStreak?: number;
  callAccuracy?: number;
  callCorrect?: number;
  callTotal?: number;
  resultTitle?: string;
  resultArtist?: string;
  resultLine?: string;
  mySongTitle?: string | null;
  // Creator result card, after reveal only.
  songTitle?: string;
  genre?: string;
  creatorName?: string;
  resultLabel?: string;
  theme?: string | null;
}

const W = 1080;
const H = 1350;
const LABEL_COLORS: Record<string, string> = {
  AI: '#c084fc',
  Hybrid: '#38bdf8',
  'AI-Assisted': '#fbbf24',
  Organic: '#4ade80',
};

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

function clipText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 1 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped.trimEnd()}…`;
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

  if (data.kind === 'fan_result') {
    const called = !!data.called;
    const accent = called ? '#4ade80' : '#f5b942';
    ctx.fillStyle = accent;
    ctx.font = '900 132px Georgia, "Times New Roman", serif';
    ctx.fillText(called ? 'I CALLED IT!' : 'I VOTED', W / 2, 330);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 34px Arial, Helvetica, sans-serif';
    ctx.fillText(data.battleTitle.toUpperCase().slice(0, 52), W / 2, 398);

    const px = 70;
    const py = 470;
    const pw = W - 140;
    roundRect(ctx, px, py, pw, 600, 34);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(245, 185, 66, 0.45)';
    ctx.stroke();

    ctx.fillStyle = '#f5b942';
    ctx.font = '800 28px Arial, Helvetica, sans-serif';
    ctx.fillText('BATTLE RESULT', W / 2, py + 62);
    ctx.fillStyle = '#ffffff';
    let titleFont = 76;
    let lines: string[] = [];
    for (; titleFont >= 46; titleFont -= 8) {
      ctx.font = `900 ${titleFont}px Georgia, "Times New Roman", serif`;
      lines = wrapLines(ctx, `“${data.resultTitle || 'Draw'}”`, pw - 100);
      if (lines.length <= 2) break;
    }
    let ty = py + 152;
    for (const line of lines.slice(0, 2)) {
      ctx.fillText(clipText(ctx, line, pw - 80), W / 2, ty);
      ty += Math.round(titleFont * 1.06);
    }
    ctx.fillStyle = '#f5b942';
    ctx.font = '700 36px Arial, Helvetica, sans-serif';
    ctx.fillText(clipText(ctx, data.resultArtist ? `by ${data.resultArtist}` : 'No winner', pw - 80), W / 2, ty + 8);

    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(px + 40, py + 360, pw - 80, 2);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 34px Arial, Helvetica, sans-serif';
    ctx.fillText(`Final vote: ${data.resultLine || '0–0'}`, W / 2, py + 414);
    ctx.fillStyle = accent;
    ctx.font = '800 30px Arial, Helvetica, sans-serif';
    ctx.fillText(
      clipText(ctx, `Called it: ${data.callCorrect ?? 0}/${data.callTotal ?? 0} (${data.callAccuracy ?? 0}%)`, pw - 70),
      W / 2,
      py + 468,
    );
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 29px Arial, Helvetica, sans-serif';
    ctx.fillText(
      clipText(ctx, `Current streak: ${data.callStreak ?? 0} correct call${(data.callStreak ?? 0) === 1 ? '' : 's'}`, pw - 70),
      W / 2,
      py + 518,
    );
    if (data.mySongTitle) {
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = '600 26px Arial, Helvetica, sans-serif';
      ctx.fillText(clipText(ctx, `My pick: ${data.mySongTitle}`, pw - 70), W / 2, py + 566);
    }

    if (data.theme) {
      ctx.fillStyle = '#f5b942';
      ctx.font = '700 30px Arial, Helvetica, sans-serif';
      ctx.fillText(clipText(ctx, `Theme: ${data.theme}`, 900), W / 2, 1138);
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 38px Arial, Helvetica, sans-serif';
    ctx.fillText('Who do you hear? Vote free.', W / 2, 1215);
    const fanOrigin = typeof window !== 'undefined' ? window.location.host : 'songfaceoff.com';
    ctx.fillStyle = '#f5b942';
    ctx.font = '700 32px Arial, Helvetica, sans-serif';
    ctx.fillText(fanOrigin, W / 2, 1270);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '500 25px Arial, Helvetica, sans-serif';
    ctx.fillText('One account. One vote. Every battle.', W / 2, 1318);
    return;
  }

  if (data.kind === 'creator_result') {
    const label = (data.resultLabel || 'Result').toUpperCase();
    ctx.fillStyle = label === 'WON' ? '#f5b942' : label === 'LOST' ? '#ff8a94' : '#ffffff';
    ctx.font = '900 132px Georgia, "Times New Roman", serif';
    ctx.fillText(clipText(ctx, label, 900), W / 2, 330);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 32px Arial, Helvetica, sans-serif';
    ctx.fillText('CREATOR RESULT', W / 2, 398);

    const px = 70;
    const py = 470;
    const pw = W - 140;
    roundRect(ctx, px, py, pw, 590, 34);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(245, 185, 66, 0.45)';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    let titleFont = 82;
    let lines: string[] = [];
    for (; titleFont >= 48; titleFont -= 8) {
      ctx.font = `900 ${titleFont}px Georgia, "Times New Roman", serif`;
      lines = wrapLines(ctx, `“${data.songTitle || 'My song'}”`, pw - 100);
      if (lines.length <= 2) break;
    }
    let ty = py + 150;
    for (const line of lines.slice(0, 2)) {
      ctx.fillText(clipText(ctx, line, pw - 80), W / 2, ty);
      ty += Math.round(titleFont * 1.06);
    }
    ctx.fillStyle = '#f5b942';
    ctx.font = '700 40px Arial, Helvetica, sans-serif';
    ctx.fillText(clipText(ctx, `by ${data.creatorName || 'Artist'}`, pw - 80), W / 2, ty + 8);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 34px Arial, Helvetica, sans-serif';
    ctx.fillText(clipText(ctx, `Genre: ${data.genre || 'Open'}`, pw - 80), W / 2, ty + 82);

    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(px + 40, py + 400, pw - 80, 2);
    ctx.fillStyle = '#f5b942';
    ctx.font = '800 36px Arial, Helvetica, sans-serif';
    ctx.fillText(clipText(ctx, `${label} · ${data.battleTitle}`, pw - 70), W / 2, py + 462);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 32px Arial, Helvetica, sans-serif';
    const resultText = data.resultTitle ? `${data.resultTitle}${data.resultArtist ? ` by ${data.resultArtist}` : ''} · ${data.resultLine || ''}` : '';
    ctx.fillText(clipText(ctx, resultText, pw - 70), W / 2, py + 516);
    if (data.theme) {
      ctx.fillStyle = '#f5b942';
      ctx.font = '700 28px Arial, Helvetica, sans-serif';
      ctx.fillText(clipText(ctx, `Theme: ${data.theme}`, pw - 70), W / 2, py + 560);
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 38px Arial, Helvetica, sans-serif';
    ctx.fillText('Hear both songs. Vote free.', W / 2, 1215);
    const crOrigin = typeof window !== 'undefined' ? window.location.host : 'songfaceoff.com';
    ctx.fillStyle = '#f5b942';
    ctx.font = '700 32px Arial, Helvetica, sans-serif';
    ctx.fillText(crOrigin, W / 2, 1270);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '500 25px Arial, Helvetica, sans-serif';
    ctx.fillText('One account. One vote. Every battle.', W / 2, 1318);
    return;
  }

  const isWinner = data.kind === 'winner';

  if (isWinner) {
    const side = data.winnerSide || 'A';
    const focusSong = side === 'B' ? data.songB : data.songA;
    const scoreA = data.scoreA ?? 0;
    const scoreB = data.scoreB ?? 0;
    const gap = Math.abs(scoreA - scoreB);
    const total = data.totalVotes ?? scoreA + scoreB;

    // Headline.
    ctx.fillStyle = '#f5b942';
    ctx.font = '900 148px Georgia, "Times New Roman", serif';
    ctx.fillText('WINNER!', W / 2, 334);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 32px Arial, Helvetica, sans-serif';
    ctx.fillText('THE WINNING SONG', W / 2, 406);

    // Winner song title, fitted to at most two lines.
    let titleFont = 82;
    let titleLines: string[] = [];
    for (; titleFont >= 54; titleFont -= 8) {
      ctx.font = `900 ${titleFont}px Georgia, "Times New Roman", serif`;
      titleLines = wrapLines(ctx, `“${focusSong.title}”`, 930);
      if (titleLines.length <= 2) break;
    }
    if (titleLines.length > 2) {
      const allLines = titleLines;
      titleLines = [allLines[0], clipText(ctx, allLines[1], 930)];
    }
    const titleStep = Math.round(titleFont * 1.06);
    let y = 502;
    ctx.fillStyle = '#ffffff';
    for (const line of titleLines) {
      ctx.fillText(line, W / 2, y);
      y += titleStep;
    }
    ctx.fillStyle = '#f5b942';
    ctx.font = '700 42px Arial, Helvetica, sans-serif';
    ctx.fillText(clipText(ctx, `by ${focusSong.artist || 'Mystery artist'}`, 920), W / 2, y + 2);

    // Fight card: both songs, both artists, both labels, and the vote gap.
    const panelX = 70;
    const panelY = 752;
    const panelW = W - 140;
    const panelH = 380;
    roundRect(ctx, panelX, panelY, panelW, panelH, 34);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(245, 185, 66, 0.45)';
    ctx.stroke();

    const rows: Array<{ key: 'A' | 'B'; song: CardData['songA']; rowY: number }> = [
      { key: 'A', song: data.songA, rowY: panelY + 58 },
      { key: 'B', song: data.songB, rowY: panelY + 166 },
    ];
    for (const row of rows) {
      const isWinRow = row.key === side;
      const sideColor = row.key === 'A' ? '#f5b942' : '#ff5562';
      const label = row.song.label || 'Label hidden';
      const labelColor = LABEL_COLORS[label] || '#f5b942';

      // Label badge on the right.
      ctx.font = '800 26px Arial, Helvetica, sans-serif';
      const labelW = Math.min(220, Math.max(128, ctx.measureText(label).width + 32));
      const labelX = panelX + panelW - 34 - labelW;
      const labelY = row.rowY - 28;
      roundRect(ctx, labelX, labelY, labelW, 40, 20);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = labelColor;
      ctx.stroke();
      ctx.fillStyle = labelColor;
      ctx.textAlign = 'center';
      ctx.fillText(clipText(ctx, label, labelW - 24), labelX + labelW / 2, row.rowY + 1);

      // Song title on the left.
      ctx.textAlign = 'left';
      ctx.fillStyle = isWinRow ? sideColor : 'rgba(255,255,255,0.86)';
      ctx.font = '800 36px Arial, Helvetica, sans-serif';
      const titleLine = `${row.key} · ${row.song.title}`;
      ctx.fillText(clipText(ctx, titleLine, labelX - 24 - (panelX + 34)), panelX + 34, row.rowY);

      // Artist below the song.
      ctx.fillStyle = 'rgba(255,255,255,0.68)';
      ctx.font = '600 27px Arial, Helvetica, sans-serif';
      ctx.fillText(clipText(ctx, `by ${row.song.artist || 'Mystery artist'}`, panelW - 68), panelX + 34, row.rowY + 40);
    }
    ctx.textAlign = 'center';

    // Divider.
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(panelX + 34, panelY + 244, panelW - 68, 2);

    // Vote gap.
    const gapLine = gap > 0 ? `WON BY ${gap} VOTE${gap === 1 ? '' : 'S'}` : 'DRAW';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 40px Arial, Helvetica, sans-serif';
    ctx.fillText(clipText(ctx, gapLine, panelW - 68), W / 2, panelY + 296);
    ctx.fillStyle = 'rgba(255,255,255,0.68)';
    ctx.font = '700 28px Arial, Helvetica, sans-serif';
    ctx.fillText(`${scoreA} – ${scoreB}  ·  ${total} vote${total === 1 ? '' : 's'} cast`, W / 2, panelY + 338);

    // Fan pick line below the panel.
    if (data.pickedWinner) {
      ctx.fillStyle = '#4ade80';
      ctx.font = '800 30px Arial, Helvetica, sans-serif';
      ctx.fillText('✓ I picked the winner', W / 2, 1176);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.62)';
      ctx.font = '700 27px Arial, Helvetica, sans-serif';
      ctx.fillText('The crowd has spoken. Next battle: pick again.', W / 2, 1176);
    }

    // Footer call to action.
    const origin = typeof window !== 'undefined' ? window.location.host : 'songfaceoff.com';
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 38px Arial, Helvetica, sans-serif';
    ctx.fillText('Tap to listen. Voting is free.', W / 2, 1232);
    ctx.fillStyle = '#f5b942';
    ctx.font = '700 32px Arial, Helvetica, sans-serif';
    const originSize = Math.min(32, Math.max(18, Math.floor((32 * 880) / Math.max(1, ctx.measureText(origin).width))));
    ctx.font = `700 ${originSize}px Arial, Helvetica, sans-serif`;
    ctx.fillText(origin, W / 2, 1280);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '500 24px Arial, Helvetica, sans-serif';
    ctx.fillText('One account. One vote. Every battle.', W / 2, 1322);
    return;
  }

  // Vote card layout.
  const side = data.mySide || 'A';
  const accent = side === 'B' ? '#ff5562' : '#f5b942';
  const focusSong = data.mySide === 'B' ? data.songB : data.songA;

  // Headline.
  ctx.fillStyle = accent;
  ctx.font = '900 156px Georgia, "Times New Roman", serif';
  ctx.fillText('I VOTED!', W / 2, 356);

  // Small label.
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 34px Arial, Helvetica, sans-serif';
  ctx.fillText(`MY PICK  ·  SONG ${data.mySide || 'A'}`, W / 2, 446);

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

  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.font = '700 30px Arial, Helvetica, sans-serif';
  ctx.fillText('Blind vote. Labels revealed after I voted.', W / 2, panelY + 196);
  if (data.streak && data.streak > 1) {
    ctx.fillStyle = accent;
    ctx.fillText(`🔥 ${data.streak}-day vote streak`, W / 2, panelY + 236);
  }

  // Footer call to action.
  const origin = typeof window !== 'undefined' ? window.location.host : 'songfaceoff.com';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 40px Arial, Helvetica, sans-serif';
  ctx.fillText('Who do you hear? Vote free.', W / 2, 1215);
  ctx.fillStyle = '#f5b942';
  ctx.font = '700 34px Arial, Helvetica, sans-serif';
  const originSize = Math.min(34, Math.max(18, Math.floor((34 * 880) / Math.max(1, ctx.measureText(origin).width))));
  ctx.font = `700 ${originSize}px Arial, Helvetica, sans-serif`;
  ctx.fillText(origin, W / 2, 1268);
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.font = '500 26px Arial, Helvetica, sans-serif';
  ctx.fillText('One account. One vote. Every battle.', W / 2, 1312);
}

function cardCaption(data: CardData): string {
  if (data.kind === 'fan_result') {
    return `${data.called ? '✅ I called it!' : '🗳️ I voted'} ${data.resultTitle || 'Draw'} won ${data.battleTitle} on Song Face-Off (${data.resultLine || '0–0'}). My call score: ${data.callCorrect ?? 0}/${data.callTotal ?? 0} (${data.callAccuracy ?? 0}%), ${data.callStreak ?? 0} in a row. Listen and vote free:`;
  }
  if (data.kind === 'creator_result') {
    return `🎵 “${data.songTitle || 'My song'}” (${data.genre || 'Open'}) ${data.resultLabel || 'finished'} in ${data.battleTitle} on Song Face-Off. Listen and vote free:`;
  }
  const labelA = data.songA.label || 'Label hidden';
  const labelB = data.songB.label || 'Label hidden';
  if (data.kind === 'winner') {
    const side = data.winnerSide === 'B' ? data.songB : data.songA;
    const scoreA = data.scoreA ?? 0;
    const scoreB = data.scoreB ?? 0;
    const gap = Math.abs(scoreA - scoreB);
    const margin = gap > 0 ? `won by ${gap} vote${gap === 1 ? '' : 's'}` : 'ended in a draw';
    return `🏆 “${side.title}” by ${side.artist} wins ${data.battleTitle} on Song Face-Off! ${scoreA}–${scoreB}, ${margin}. A: ${labelA} · B: ${labelB}. Listen and vote free:`;
  }
  const side = data.mySide === 'B' ? data.songB : data.songA;
  return `🗳️ I voted for “${side.title}” by ${side.artist} in ${data.battleTitle} on Song Face-Off. Who do you hear? Listen and vote free:`;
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
  const [clipReady, setClipReady] = useState<boolean | null>(null);
  const [captionTemplate, setCaptionTemplate] = useState<string | null>(null);
  const clipBlobRef = useRef<Blob | null>(null);

  useEffect(() => {
    const canvas = document.createElement('canvas');
    try {
      drawCard(canvas, data);
      setImageUrl(canvas.toDataURL('image/png'));
    } catch {
      setError('Could not make the share card on this device. Use the copy text button instead.');
    }
  }, [data]);

  // Winner cards get the ready caption and prefetch the MP4 so the phone share sheet opens fast.
  useEffect(() => {
    if (data.kind !== 'winner') {
      setClipReady(null);
      setCaptionTemplate(null);
      clipBlobRef.current = null;
      return;
    }
    let alive = true;
    const clipUrl = `/share/clip/battle/${data.battleId}.mp4`;
    fetch(`/share/clip/battle/${data.battleId}/ready`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: any) => {
        if (!alive || !d) return;
        setClipReady(!!d.ready);
        setCaptionTemplate(d.captionTemplate || null);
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
        if (alive) setClipReady(false);
      });
    return () => {
      alive = false;
    };
  }, [data.kind, data.battleId]);

  const fileName =
    data.kind === 'fan_result'
      ? `song-face-off-fan-result-${data.battleId}.png`
      : data.kind === 'creator_result'
        ? `song-face-off-creator-result-${data.battleId}.png`
        : `song-face-off-${data.kind}-${data.battleId}.png`;
  const caption = cardCaption(data);
  const fallbackUrl = `${window.location.origin}/battle/${data.battleId}`;
  const displayCaption = captionTemplate ? captionWithLink(captionTemplate, fallbackUrl) : `${caption} ${fallbackUrl}`;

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
        await nav.share({ files: [file], title: 'Song Face-Off', text: caption });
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
      const url = await createTrackedShareUrl('battle', data.battleId, 'instagram', fallbackUrl);
      const text = captionTemplate ? captionWithLink(captionTemplate, url) : `${caption} ${url}`;
      const ok = await copyText(text);
      setNotice(ok ? 'Caption and tracked link copied. Paste it in your post.' : `Copy this text: ${text}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const shareClip = async () => {
    setError('');
    setNotice('');
    setBusy('clip');
    try {
      const url = await createTrackedShareUrl('battle', data.battleId, 'copy', fallbackUrl);
      const text = captionTemplate ? captionWithLink(captionTemplate, url) : `${caption} ${url}`;
      const res = await shareOrDownloadClip({
        clipUrl: `/share/clip/battle/${data.battleId}.mp4`,
        blob: clipBlobRef.current,
        fileName: `song-face-off-battle-${data.battleId}.mp4`,
        title: 'Song Face-Off',
        text,
      });
      clipBlobRef.current = res.blob;
      if (res.result === 'shared') {
        setNotice('Video and caption sent to the share sheet. Pick an app and post.');
      } else if (res.result === 'downloaded') {
        const copied = await copyText(text);
        setNotice(copied ? 'Video downloaded and caption copied. Paste both into your post.' : 'Video downloaded. Paste your caption in the post.');
      }
    } catch (err: any) {
      setError(errorMessage(err) || 'Could not share the video. Try Download PNG instead.');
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
            <h3 className="display">
              {data.kind === 'winner'
                ? 'SHARE THE RESULT'
                : data.kind === 'fan_result'
                  ? data.called
                    ? 'SHARE YOUR CALL'
                    : 'SHARE YOUR VOTE'
                  : data.kind === 'creator_result'
                    ? 'SHARE YOUR RESULT'
                    : 'SHARE YOUR VOTE'}
            </h3>
            <p className="muted small">
              {data.kind === 'winner'
                ? 'A clip with the matchup, vote split, winner reveal, and vote gap. Or save the picture.'
                : data.kind === 'fan_result'
                  ? 'Your call and streak after the reveal. A picture for your story, feed, or group chat.'
                  : data.kind === 'creator_result'
                    ? 'Your song, genre and result after the reveal. A picture for your story, feed, or group chat.'
                    : 'A picture for your story, feed, or group chat.'}
            </p>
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

        {data.kind === 'winner' && captionTemplate && (
          <div className="s5-caption-box">
            <div className="s5-caption-head">
              <strong>
                <Copy size={15} /> Ready caption
              </strong>
              <button type="button" className="btn btn-outline btn-sm" onClick={copyShareText} disabled={!!busy}>
                <Copy size={14} /> {busy === 'copy' ? 'Copying…' : 'Copy caption'}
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
            <p className="field-hint">Both artists, final score, vote gap, link, and 3 to 5 hashtags. Copy uses a tracked link.</p>
          </div>
        )}

        <div className="result-card-actions">
          {data.kind === 'winner' && (
            <button type="button" className="btn btn-gold" onClick={shareClip} disabled={clipReady !== true || !!busy}>
              <Video size={16} />{' '}
              {busy === 'clip'
                ? 'Preparing video…'
                : clipReady === null
                  ? 'Checking clip…'
                  : clipReady === false
                    ? 'Clip coming soon'
                    : 'Share clip'}
            </button>
          )}
          <button
            type="button"
            className={`btn ${data.kind === 'winner' ? 'btn-outline' : 'btn-gold'}`}
            onClick={shareCard}
            disabled={!imageUrl || !!busy}
          >
            <Share2 size={16} /> {busy === 'share' ? 'Opening share…' : 'Share picture'}
          </button>
          <button type="button" className="btn btn-outline" onClick={download} disabled={!imageUrl}>
            <Download size={16} /> Download PNG
          </button>
          {(data.kind !== 'winner' || !captionTemplate) && (
            <button type="button" className="btn btn-ghost" onClick={copyShareText} disabled={!!busy}>
              <Copy size={16} /> {busy === 'copy' ? 'Copying…' : 'Copy caption'}
            </button>
          )}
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
