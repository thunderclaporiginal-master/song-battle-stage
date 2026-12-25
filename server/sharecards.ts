import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { Resvg } from '@resvg/resvg-js';
import { ROOT, UPLOAD_DIR } from './config.ts';
import { db, nowIso } from './db.ts';
import { HttpError } from './errors.ts';
import { modeLabel } from './engine.ts';

// Stage 5: share cards (1200x630 PNG) and short clips (720x1280 MP4) for
// battles, songs, rooms, room nights, and artist profiles.
// Cards are drawn as SVG and turned into PNG. Clips put the same art over
// the song audio with ffmpeg. Both are cached on disk.

const execFileAsync = promisify(execFile);
const SHARE_DIR = path.join(UPLOAD_DIR, 'share');
fs.mkdirSync(SHARE_DIR, { recursive: true });

export const SHARE_CARD_TYPES = ['battle', 'song', 'profile', 'room', 'night'] as const;
export type ShareCardType = (typeof SHARE_CARD_TYPES)[number];

const FONT_FILES = [
  path.join(ROOT, 'assets', 'fonts', 'BebasNeue-Regular.ttf'),
  path.join(ROOT, 'assets', 'fonts', 'DMSans-Regular.ttf'),
  path.join(ROOT, 'assets', 'fonts', 'DMSans-700.ttf'),
  path.join(ROOT, 'assets', 'fonts', 'DMSans-800.ttf'),
];

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sha1(text: string): string {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);
}

function uploadFilePath(url?: string | null): string | null {
  if (!url || !url.startsWith('/uploads/')) return null;
  const rel = url.slice('/uploads/'.length).split('?')[0];
  const full = path.resolve(UPLOAD_DIR, rel);
  if (!full.startsWith(path.resolve(UPLOAD_DIR) + path.sep)) return null;
  try {
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
    return full;
  } catch {
    return null;
  }
}

const svgCoverCache = new Map<string, string | null>();

function svgCoverDataUri(file: string): string | null {
  if (svgCoverCache.has(file)) return svgCoverCache.get(file) || null;
  try {
    const text = fs.readFileSync(file, 'utf8');
    const png = new Resvg(text, { fitTo: { mode: 'width', value: 700 } }).render().asPng();
    const uri = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
    svgCoverCache.set(file, uri);
    return uri;
  } catch {
    svgCoverCache.set(file, null);
    return null;
  }
}

function dataUri(url?: string | null): string | null {
  const file = uploadFilePath(url);
  if (!file) return null;
  const ext = path.extname(file).toLowerCase();
  if (ext === '.svg') return svgCoverDataUri(file);
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
  try {
    return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
  } catch {
    return null;
  }
}

// Rough text width so long titles wrap inside the card.
function wrapText(text: string, maxWidth: number, fontSize: number, factor: number, maxLines = 2): string[] {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const perLine = Math.max(6, Math.floor(maxWidth / (fontSize * factor)));
  const words = clean.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length <= perLine) {
      line = next;
    } else {
      if (line) lines.push(line);
      line = word.length > perLine ? `${word.slice(0, perLine - 1)}…` : word;
      if (lines.length >= maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

function wrapAll(text: string, maxWidth: number, fontSize: number, factor: number, maxLines = 2): string[] {
  const lines = wrapText(text, maxWidth, fontSize, factor, maxLines + 4);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const last = kept[maxLines - 1];
  kept[maxLines - 1] = last.length > 1 ? `${last.slice(0, Math.max(1, last.length - 1))}…` : `${last}…`;
  return kept;
}

export interface ShareCardData {
  kind: string;
  title: string;
  subtitle: string;
  details: string[];
  statusLabel: string;
  accent: string;
  live: boolean;
  coverUrl: string | null;
  coverUrlB: string | null;
  sideALabel: string;
  sideBLabel: string;
  audioUrls: string[];
  host: string;
  // Fields used for link previews (plain text).
  previewTitle: string;
  previewDescription: string;
}

function fmtCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function getUserRow(id: number): any {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
}

function songTitleFor(id: number | null | undefined): any {
  if (!id) return null;
  return db.prepare('SELECT * FROM songs WHERE id = ?').get(id) as any;
}

export function buildShareCardData(rawType: string, rawId: number, host = ''): ShareCardData {
  const type = String(rawType || '').toLowerCase();
  const id = Number(rawId);
  if (!Number.isFinite(id) || id <= 0) throw new HttpError(404, 'Nothing to share here.');
  const hostText = host.replace(/^https?:\/\//, '').replace(/\/$/, '').slice(0, 60);

  if (type === 'battle') {
    const battle = db.prepare('SELECT * FROM battles WHERE id = ?').get(id) as any;
    if (!battle) throw new HttpError(404, 'Battle not found.');
    const songA = songTitleFor(battle.song_a_id);
    const songB = songTitleFor(battle.song_b_id);
    const creatorA = songA ? getUserRow(songA.creator_id) : null;
    const creatorB = songB ? getUserRow(songB.creator_id) : null;
    const live = battle.status === 'live';
    const genre = battle.battle_genre || (battle.open_genre_used ? 'Open Genre' : songA?.genre || songB?.genre || '');
    const title = battle.title || modeLabel(battle.mode);
    if (live) {
      return {
        kind: 'battle',
        title,
        subtitle: genre ? `${genre} · Blind battle` : 'Blind battle',
        details: ['Two songs. One vote.', 'Listen to A and B. Labels drop after you vote.'],
        statusLabel: 'LIVE NOW',
        accent: '#ff4d5a',
        live: true,
        coverUrl: null,
        coverUrlB: null,
        sideALabel: 'A',
        sideBLabel: 'B',
        audioUrls: [songA?.audio_url || '', songB?.audio_url || ''].filter(Boolean),
        host: hostText,
        previewTitle: `${title} · Live on Song Face-Off`,
        previewDescription: 'Two songs. Hear Artist A. Hear Artist B. Vote to reveal the labels. Join free to vote.',
      };
    }
    const winner = battle.winner_song_id ? songTitleFor(battle.winner_song_id) : null;
    if (!winner && battle.status !== 'finished') throw new HttpError(404, 'Battle not found.');
    const winnerCreator = winner ? getUserRow(winner.creator_id) : null;
    const votes = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ?').get(battle.id) as any).c || 0;
    const votesA = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?').get(battle.id, battle.song_a_id) as any).c || 0;
    const votesB = (db.prepare('SELECT COUNT(*) AS c FROM votes WHERE battle_id = ? AND song_id = ?').get(battle.id, battle.song_b_id) as any).c || 0;
    const gap = Math.abs(votesA - votesB);
    const marginText = gap > 0 ? `won by ${gap} vote${gap === 1 ? '' : 's'}` : battle.tie_break ? `tied vote, won on ${battle.tie_break}` : 'tied vote';
    const labelA = songA?.category || 'label hidden';
    const labelB = songB?.category || 'label hidden';
    const artistA = creatorA?.name || 'Artist';
    const artistB = creatorB?.name || 'Artist';
    return {
      kind: 'battle',
      title: winner ? winner.title : title,
      subtitle: winner ? `Winner · ${winnerCreator?.name || 'Artist'}` : title,
      details: [
        winner ? `“${winner.title}” by ${winnerCreator?.name || 'Artist'} won ${title}.` : title,
        `${marginText} · A: ${labelA} (${artistA}) vs B: ${labelB} (${artistB})`,
        `${genre || 'Battle'} · ${votes} vote${votes === 1 ? '' : 's'} cast`,
      ],
      statusLabel: 'WINNER',
      accent: '#f5b942',
      live: false,
      coverUrl: winner?.cover_url || null,
      coverUrlB: null,
      sideALabel: 'A',
      sideBLabel: 'B',
      audioUrls: [songA?.audio_url || '', songB?.audio_url || ''].filter(Boolean),
      host: hostText,
      previewTitle: winner ? `“${winner.title}” by ${winnerCreator?.name || 'Artist'} won ${title}` : `${title} · Song Face-Off`,
      previewDescription: winner
        ? `Winner of ${title}: “${winner.title}” by ${winnerCreator?.name || 'Artist'} ${marginText}. A: ${labelA} (${artistA}) vs B: ${labelB} (${artistB}). Hear both songs and vote in the next battle.`
        : 'Blind song battle on Song Face-Off.',
    };
  }

  if (type === 'song') {
    const song = songTitleFor(id);
    if (!song || song.status !== 'active') throw new HttpError(404, 'Song not found.');
    const creator = getUserRow(song.creator_id);
    // A song card shared while its song is in a live blind battle stays blind too.
    const blindNow = !!db
      .prepare("SELECT 1 FROM battles WHERE status = 'live' AND (song_a_id = ? OR song_b_id = ?) LIMIT 1")
      .get(song.id, song.id);
    return {
      kind: 'song',
      title: song.title,
      subtitle: blindNow ? 'Artist hidden until the reveal' : `by ${creator?.name || 'Artist'}`,
      details: blindNow
        ? [song.genre, 'In a live blind battle. Listen, vote, and watch the reveal.']
        : [`${song.genre} · ${song.category}`, `On ${creator?.name || 'the artist'}'s profile. Listen, vote, and share.`],
      statusLabel: 'SONG',
      accent: '#f5b942',
      live: false,
      coverUrl: song.cover_url || null,
      coverUrlB: null,
      sideALabel: (song.title || '?').slice(0, 1).toUpperCase(),
      sideBLabel: '',
      audioUrls: song.audio_url ? [song.audio_url] : [],
      host: hostText,
      previewTitle: blindNow ? `“${song.title}” on Song Face-Off` : `“${song.title}” by ${creator?.name || 'Artist'}`,
      previewDescription: blindNow
        ? `${song.genre}. Listen to “${song.title}” on Song Face-Off.`
        : `${song.genre} · ${song.category}. Listen to “${song.title}” on Song Face-Off.`,
    };
  }

  if (type === 'profile' || type === 'artist' || type === 'user') {
    const user = getUserRow(id);
    if (!user) throw new HttpError(404, 'Artist profile not found.');
    const followers = (db.prepare('SELECT COUNT(*) AS c FROM follows WHERE creator_id = ?').get(user.id) as any).c || 0;
    const songs = db.prepare("SELECT * FROM songs WHERE creator_id = ? AND status = 'active' ORDER BY wins DESC, plays DESC, id DESC").all(user.id) as any[];
    const top = songs[0] || null;
    return {
      kind: 'profile',
      title: user.name,
      subtitle: `@${user.handle}`,
      details: [`${followers} follower${followers === 1 ? '' : 's'} · ${songs.length} song${songs.length === 1 ? '' : 's'}`, user.tagline || 'Artist on Song Face-Off'],
      statusLabel: 'ARTIST',
      accent: user.accent_color || '#f5b942',
      live: false,
      coverUrl: user.avatar_url || null,
      coverUrlB: null,
      sideALabel: (user.name || '?').slice(0, 1).toUpperCase(),
      sideBLabel: '',
      audioUrls: top?.audio_url ? [top.audio_url] : [],
      host: hostText,
      previewTitle: `${user.name} (@${user.handle}) · Song Face-Off`,
      previewDescription: `${followers} follower${followers === 1 ? '' : 's'} · ${songs.length} song${songs.length === 1 ? '' : 's'}. Follow ${user.name} on Song Face-Off.`,
    };
  }

  if (type === 'room') {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(id) as any;
    if (!room || room.status === 'rejected' || room.status === 'cancelled') throw new HttpError(404, 'Room not found.');
    const owner = getUserRow(room.owner_id);
    const liveNight = db.prepare("SELECT * FROM room_nights WHERE room_id = ? AND status = 'live' ORDER BY id DESC LIMIT 1").get(room.id) as any;
    const lastNight = liveNight || (db.prepare('SELECT * FROM room_nights WHERE room_id = ? ORDER BY id DESC LIMIT 1').get(room.id) as any);
    const champ = lastNight?.champion_song_id ? songTitleFor(lastNight.champion_song_id) : null;
    const roomBattle = db.prepare('SELECT * FROM battles WHERE room_id = ? ORDER BY id DESC LIMIT 1').get(room.id) as any;
    const battleSong = roomBattle ? songTitleFor(roomBattle.song_a_id) : null;
    const ownerTop = db.prepare("SELECT * FROM songs WHERE creator_id = ? AND status = 'active' ORDER BY wins DESC, plays DESC, id DESC LIMIT 1").get(room.owner_id) as any;
    const audio = champ?.audio_url || battleSong?.audio_url || ownerTop?.audio_url || '';
    return {
      kind: 'room',
      title: room.name,
      subtitle: room.tagline || `Hosted by ${room.host_name || owner?.name || 'the host'}`,
      details: ['White-label battle room', `${room.genre || 'Open to all genres'}${room.entry_price_cents ? ` · Entry ${fmtCents(room.entry_price_cents)}` : ''}${liveNight ? ` · Night #${liveNight.number} is live` : ''}`],
      statusLabel: liveNight ? 'LIVE NOW' : 'ROOM',
      accent: room.accent_color || '#f5b942',
      live: !!liveNight,
      coverUrl: room.logo_url || null,
      coverUrlB: null,
      sideALabel: (room.logo_text || room.name || '?').slice(0, 2).toUpperCase(),
      sideBLabel: '',
      audioUrls: audio ? [audio] : [],
      host: hostText,
      previewTitle: `${room.name} · White-label battle room`,
      previewDescription: room.tagline || `Join ${room.name} on Song Face-Off. Vote in the room battles for free.`,
    };
  }

  if (type === 'night') {
    const night = db.prepare('SELECT * FROM room_nights WHERE id = ?').get(id) as any;
    if (!night) throw new HttpError(404, 'Room night not found.');
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(night.room_id) as any;
    if (!room || room.status === 'rejected' || room.status === 'cancelled') throw new HttpError(404, 'Room not found.');
    const live = night.status === 'live';
    const champ = night.champion_song_id ? songTitleFor(night.champion_song_id) : null;
    const champCreator = champ ? getUserRow(champ.creator_id) : null;
    const firstMatch = db.prepare('SELECT * FROM room_matches WHERE night_id = ? AND song_a_id IS NOT NULL ORDER BY round ASC, position ASC LIMIT 1').get(night.id) as any;
    const firstSong = firstMatch ? songTitleFor(firstMatch.song_a_id) : null;
    const audio = champ?.audio_url || firstSong?.audio_url || '';
    return {
      kind: 'night',
      title: room.name,
      subtitle: live ? `Night #${night.number} is live — vote now` : champ ? `Night #${night.number} · Champion: ${champ.title}` : `Night #${night.number} · Finished`,
      details: [
        room.tagline || 'White-label battle room',
        live ? `${night.entries_count} entries · Bracket runs by itself` : champ ? `${champ.title} by ${champCreator?.name || 'Artist'}` : `${night.entries_count} entries`,
      ],
      statusLabel: live ? 'LIVE NOW' : 'FINISHED',
      accent: room.accent_color || '#f5b942',
      live,
      coverUrl: room.logo_url || null,
      coverUrlB: null,
      sideALabel: (room.logo_text || room.name || '?').slice(0, 2).toUpperCase(),
      sideBLabel: '',
      audioUrls: audio ? [audio] : [],
      host: hostText,
      previewTitle: `${room.name} · Night #${night.number}${live ? ' is live' : ''}`,
      previewDescription: live ? `Night #${night.number} is live in ${room.name}. Watch the battles and vote free.` : champ ? `Champion: “${champ.title}” by ${champCreator?.name || 'Artist'}.` : `Room night in ${room.name}.`,
    };
  }

  throw new HttpError(404, 'Nothing to share here.');
}

// ---------------------------------------------------------------------------
// SVG art
// ---------------------------------------------------------------------------
function posterSvg(data: ShareCardData, width: number, height: number): string {
  const vertical = height > width;
  const pad = vertical ? 56 : 64;
  const accent = esc(data.accent || '#f5b942');
  const chipColor = data.live ? '#ff4d5a' : data.accent || '#f5b942';

  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  parts.push(`<defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1a0b22"/><stop offset="0.55" stop-color="#0d0712"/><stop offset="1" stop-color="#06040a"/></linearGradient>
    <radialGradient id="glowA" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#f5b942" stop-opacity="0.42"/><stop offset="1" stop-color="#f5b942" stop-opacity="0"/></radialGradient>
    <radialGradient id="glowB" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#e0364b" stop-opacity="0.4"/><stop offset="1" stop-color="#e0364b" stop-opacity="0"/></radialGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffe08a"/><stop offset="1" stop-color="#f5b942"/></linearGradient>
  </defs>`);
  parts.push(`<rect width="${width}" height="${height}" fill="url(#bg)"/>`);
  parts.push(`<circle cx="${width * 0.12}" cy="${height * 0.08}" r="${width * 0.5}" fill="url(#glowA)"/>`);
  parts.push(`<circle cx="${width * 0.95}" cy="${height * 0.95}" r="${width * 0.55}" fill="url(#glowB)"/>`);

  // Brand line.
  parts.push(`<rect x="${pad}" y="${pad - 18}" width="10" height="34" rx="4" fill="${accent}"/>`);
  parts.push(`<text x="${pad + 24}" y="${pad + 8}" font-family="Bebas Neue" font-size="34" letter-spacing="3" fill="url(#gold)">SONG FACE-OFF</text>`);

  // Status chip (top right).
  const chipText = data.statusLabel || 'STAGE';
  const chipW = Math.max(96, chipText.length * 19 + 36);
  const chipX = width - pad - chipW;
  parts.push(`<rect x="${chipX}" y="${pad - 26}" width="${chipW}" height="42" rx="21" fill="${chipColor}"/>`);
  parts.push(`<text x="${chipX + chipW / 2}" y="${pad + 3}" text-anchor="middle" font-family="DM Sans" font-weight="800" font-size="20" letter-spacing="2" fill="#150a05">${esc(chipText)}</text>`);

  const coverA = dataUri(data.coverUrl);
  const coverB = dataUri(data.coverUrlB);
  const battleLive = data.kind === 'battle' && data.live && !coverA;

  const tile = (x: number, y: number, w: number, h: number, rx: number, label: string, fontSize: number) => {
    const cx = x + w / 2;
    const cy = y + h / 2;
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="#241130" stroke="${accent}" stroke-width="4"/>`);
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${Math.min(w, h) * 0.33}" fill="#120818" stroke="${accent}" stroke-width="6"/>`);
    parts.push(`<text x="${cx}" y="${cy + fontSize * 0.32}" text-anchor="middle" font-family="Bebas Neue" font-size="${fontSize}" fill="url(#gold)">${esc(label)}</text>`);
  };

  if (vertical) {
    // Big art block in the middle.
    const artSize = 520;
    const artX = (width - artSize) / 2;
    const artY = 190;
    if (battleLive) {
      // Live blind battle: two hidden sides, A and B. No labels or covers are shown.
      const side = 250;
      tile((width - side * 2 - 20) / 2, artY + 20, side, side, 30, 'A', 130);
      tile((width - side * 2 - 20) / 2 + side + 20, artY + 20, side, side, 30, 'B', 130);
    } else {
      parts.push(`<clipPath id="clipArt"><rect x="${artX}" y="${artY}" width="${artSize}" height="${artSize}" rx="36"/></clipPath>`);
      if (coverA) {
        parts.push(`<image x="${artX}" y="${artY}" width="${artSize}" height="${artSize}" preserveAspectRatio="xMidYMid slice" clip-path="url(#clipArt)" href="${coverA}"/>`);
      } else {
        tile(artX, artY, artSize, artSize, 36, data.sideALabel || '?', 200);
      }
    }
    let y = artY + artSize + 92;
    const maxW = width - pad * 2;
    for (const line of wrapAll(data.title, maxW, 86, 0.45, 2)) {
      parts.push(`<text x="${width / 2}" y="${y}" text-anchor="middle" font-family="Bebas Neue" font-size="86" fill="#ffffff">${esc(line)}</text>`);
      y += 88;
    }
    y -= 12;
    for (const line of wrapAll(data.subtitle, maxW, 36, 0.55, 1)) {
      parts.push(`<text x="${width / 2}" y="${y + 44}" text-anchor="middle" font-family="DM Sans" font-weight="800" font-size="36" fill="${accent}">${esc(line)}</text>`);
      y += 50;
    }
    let d = y + 50;
    for (const line of wrapAll(data.details.join(' · '), maxW, 27, 0.56, 2)) {
      parts.push(`<text x="${width / 2}" y="${d}" text-anchor="middle" font-family="DM Sans" font-weight="500" font-size="27" fill="#d9cfe2">${esc(line)}</text>`);
      d += 38;
    }
    // Bottom bar.
    parts.push(`<rect x="${pad}" y="${height - 132}" width="${width - pad * 2}" height="72" rx="36" fill="${data.live ? '#ff4d5a' : '#f5b942'}"/>`);
    parts.push(`<text x="${width / 2}" y="${height - 86}" text-anchor="middle" font-family="Bebas Neue" font-size="${data.live ? 32 : 34}" letter-spacing="1" fill="#150a05">${data.live ? 'HEAR ARTIST A. HEAR ARTIST B. VOTE NOW.' : 'HEAR ARTIST A. HEAR ARTIST B. VOTE.'}</text>`);
    if (data.host) parts.push(`<text x="${width / 2}" y="${height - 34}" text-anchor="middle" font-family="DM Sans" font-weight="700" font-size="22" fill="#b9a9c9">${esc(data.host)}</text>`);
    parts.push('</svg>');
    return parts.join('\n');
  }

  // Landscape card: text on the left, art on the right.
  const artSize = 300;
  const artX = width - pad - artSize;
  const artY = 150;
  const textX = pad;
  const textW = width - pad * 2 - artSize - 40;

  if (battleLive) {
    const sideW = 142;
    tile(artX, artY, sideW, artSize, 24, 'A', 120);
    tile(artX + sideW + 16, artY, sideW, artSize, 24, 'B', 120);
  } else {
    parts.push(`<clipPath id="clipArt"><rect x="${artX}" y="${artY}" width="${artSize}" height="${artSize}" rx="28"/></clipPath>`);
    if (coverA) {
      parts.push(`<image x="${artX}" y="${artY}" width="${artSize}" height="${artSize}" preserveAspectRatio="xMidYMid slice" clip-path="url(#clipArt)" href="${coverA}"/>`);
    } else {
      tile(artX, artY, artSize, artSize, 28, data.sideALabel || '?', 130);
    }
    if (coverB) {
      parts.push(`<image x="${artX + artSize - 112}" y="${artY + artSize - 112}" width="112" height="112" preserveAspectRatio="xMidYMid slice" clip-path="url(#clipArt)" href="${coverB}"/>`);
    }
  }

  let y = 214;
  for (const line of wrapAll(data.title, textW, 88, 0.45, 2)) {
    parts.push(`<text x="${textX}" y="${y}" font-family="Bebas Neue" font-size="88" fill="#ffffff">${esc(line)}</text>`);
    y += 88;
  }
  y += 8;
  for (const line of wrapAll(data.subtitle, textW, 32, 0.55, 1)) {
    parts.push(`<text x="${textX}" y="${y + 36}" font-family="DM Sans" font-weight="800" font-size="32" fill="${accent}">${esc(line)}</text>`);
    y += 42;
  }
  y += 24;
  const detailLines: string[] = [];
  for (const detail of data.details.slice(0, 2)) {
    for (const line of wrapAll(detail, textW, 24, 0.56, 1)) detailLines.push(line);
  }
  for (const line of detailLines.slice(0, 2)) {
    parts.push(`<text x="${textX}" y="${y}" font-family="DM Sans" font-weight="500" font-size="24" fill="#d9cfe2">${esc(line)}</text>`);
    y += 32;
  }

  // Bottom strip.
  parts.push(`<rect x="${pad}" y="${height - 122}" width="${width - pad * 2}" height="2" fill="#ffffff" fill-opacity="0.12"/>`);
  parts.push(`<text x="${pad}" y="${height - 66}" font-family="Bebas Neue" font-size="40" letter-spacing="1" fill="url(#gold)">${data.live ? 'HEAR ARTIST A. HEAR ARTIST B. VOTE NOW.' : 'HEAR ARTIST A. HEAR ARTIST B. VOTE.'}</text>`);
  parts.push(`<text x="${pad}" y="${height - 32}" font-family="DM Sans" font-weight="500" font-size="21" fill="#b9a9c9">Join free to chat and vote. Blind vote. Labels reveal after you vote.</text>`);
  if (data.host) parts.push(`<text x="${width - pad}" y="${height - 32}" text-anchor="end" font-family="DM Sans" font-weight="700" font-size="21" fill="#b9a9c9">${esc(data.host)}</text>`);
  parts.push('</svg>');
  return parts.join('\n');
}

function renderPng(svg: string, width: number): Buffer {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: width },
    font: { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: 'DM Sans' },
    background: '#0d0712',
  });
  return Buffer.from(resvg.render().asPng());
}

function removeOld(prefix: string, keepName: string): void {
  try {
    for (const name of fs.readdirSync(SHARE_DIR)) {
      if (name.startsWith(prefix) && name !== keepName) {
        fs.rmSync(path.join(SHARE_DIR, name), { force: true });
      }
    }
  } catch {
    // Cache cleanup is best effort.
  }
}

// 1200x630 card, PNG. Same data always gives the same cached file.
export function renderShareCard(type: string, id: number, host = ''): Buffer {
  const data = buildShareCardData(type, id, host);
  const hash = sha1(JSON.stringify({ v: 6, data, w: 1200, h: 630 }));
  const file = path.join(SHARE_DIR, `card-${data.kind}-${id}-${hash}.png`);
  if (!fs.existsSync(file)) {
    const png = renderPng(posterSvg(data, 1200, 630), 1200);
    fs.writeFileSync(file, png);
    removeOld(`card-${data.kind}-${id}-`, path.basename(file));
  }
  return fs.readFileSync(file);
}

// 720x1280 frame for clips (not served directly).
function clipFrame(data: ShareCardData, id: number): string {
  const hash = sha1(JSON.stringify({ v: 5, data, w: 720, h: 1280 }));
  const file = path.join(SHARE_DIR, `frame-${data.kind}-${id}-${hash}.png`);
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, renderPng(posterSvg(data, 720, 1280), 720));
    removeOld(`frame-${data.kind}-${id}-`, path.basename(file));
  }
  return file;
}

export function clipAudioFiles(data: ShareCardData): string[] {
  return data.audioUrls.map((u) => uploadFilePath(u)).filter((p): p is string => !!p);
}

// Short MP4 clip: 12 seconds, vertical 720x1280, H.264 + AAC. Returns the file path.
export async function renderShareClip(type: string, id: number, host = ''): Promise<{ file: string; durationSec: number }> {
  const data = buildShareCardData(type, id, host);
  const audio = clipAudioFiles(data).slice(0, 2);
  if (!audio.length) throw new HttpError(404, 'No clip is ready for this item yet.');
  const hash = sha1(JSON.stringify({ v: 5, data, audio: audio.map((a) => `${a}:${fs.statSync(a).mtimeMs}:${fs.statSync(a).size}`) }));
  const out = path.join(SHARE_DIR, `clip-${data.kind}-${id}-${hash}.mp4`);
  if (!fs.existsSync(out)) {
    const frame = clipFrame(data, id);
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-loop', '1', '-framerate', '24', '-t', '12', '-i', frame];
    const duration = audio.length === 2 ? 12 : 12;
    if (audio.length === 2) {
      args.push('-ss', '0', '-t', '6', '-i', audio[0], '-ss', '0', '-t', '6', '-i', audio[1]);
      args.push(
        '-filter_complex',
        '[1:a]aresample=44100,atrim=0:6,asetpts=PTS-STARTPTS[a1];[2:a]aresample=44100,atrim=0:6,asetpts=PTS-STARTPTS[a2];[a1][a2]concat=n=2:v=0:a=1[a]',
        '-map', '0:v', '-map', '[a]',
      );
    } else {
      args.push('-ss', '0', '-t', '12', '-i', audio[0]);
      args.push('-filter_complex', '[1:a]aresample=44100,atrim=0:12,asetpts=PTS-STARTPTS[a]', '-map', '0:v', '-map', '[a]');
    }
    args.push(
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25', '-pix_fmt', 'yuv420p', '-r', '24',
      '-c:a', 'aac', '-b:a', '128k', '-t', String(duration), '-movflags', '+faststart', out,
    );
    if (!ffmpegPath) throw new HttpError(500, 'Video tool is not ready.');
    try {
      await execFileAsync(ffmpegPath, args, { timeout: 120_000 });
    } catch (err) {
      try { fs.rmSync(out, { force: true }); } catch { /* ignore */ }
      console.error('Clip render failed:', err);
      throw new HttpError(500, 'Could not make the clip right now. Try again.');
    }
    removeOld(`clip-${data.kind}-${id}-`, path.basename(out));
  }
  return { file: out, durationSec: 12 };
}

// Share pages for social apps: bots get Open Graph tags so the card shows as a preview.
const BOT_UA = /facebookexternalhit|twitterbot|tiktok|slackbot|discordbot|whatsapp|telegrambot|linkedinbot|pinterest|googlebot|bingbot|applebot|embedly|quora|outbrain|vkshare|w3c_validator|redditbot|snapchat|skypeuripreview|ia_archiver|mastodon|bluesky|cardyb/i;

export function isPreviewBot(userAgent: string): boolean {
  return BOT_UA.test(String(userAgent || ''));
}

export function renderSharePreviewHtml(link: { code: string; target_type: string; target_id: number }, origin: string): string {
  let data: ShareCardData | null = null;
  try {
    data = buildShareCardData(link.target_type, link.target_id, origin);
  } catch {
    data = null;
  }
  let targetPath = '/';
  try {
    targetPath = sharePathFor(link.target_type, link.target_id);
  } catch {
    targetPath = '/';
  }
  if (!data) {
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${esc(targetPath)}"><title>Song Face-Off</title></head><body><a href="${esc(targetPath)}">Open Song Face-Off</a></body></html>`;
  }
  const image = `${origin}/share/card/${encodeURIComponent(link.target_type)}/${link.target_id}.png`;
  const pageUrl = `${origin}${targetPath}`;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(data.previewTitle)}</title>
<meta name="description" content="${esc(data.previewDescription)}">
<link rel="canonical" href="${esc(pageUrl)}">
<meta property="og:site_name" content="Song Face-Off">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(data.previewTitle)}">
<meta property="og:description" content="${esc(data.previewDescription)}">
<meta property="og:url" content="${esc(pageUrl)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(data.title)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(data.previewTitle)}">
<meta name="twitter:description" content="${esc(data.previewDescription)}">
<meta name="twitter:image" content="${esc(image)}">
<meta http-equiv="refresh" content="0;url=${esc(targetPath)}">
</head><body>
<p><a href="${esc(targetPath)}">Open on Song Face-Off: ${esc(data.previewTitle)}</a></p>
</body></html>`;
}

function sharePathFor(targetType: string, targetId: number): string {
  if (targetType === 'battle') return `/battle/${targetId}`;
  if (targetType === 'song') return `/song/${targetId}`;
  if (targetType === 'profile' || targetType === 'artist' || targetType === 'user') return `/u/${targetId}`;
  if (targetType === 'room') {
    const room = db.prepare('SELECT slug FROM rooms WHERE id = ?').get(targetId) as any;
    return room ? `/rooms/${room.slug}` : '/rooms';
  }
  if (targetType === 'night') {
    const night = db.prepare('SELECT room_id FROM room_nights WHERE id = ?').get(targetId) as any;
    const room = night ? (db.prepare('SELECT slug FROM rooms WHERE id = ?').get(night.room_id) as any) : null;
    return room ? `/rooms/${room.slug}?night=${targetId}` : '/rooms';
  }
  return '/';
}

void nowIso;
