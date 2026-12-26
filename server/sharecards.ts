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
import { addBattleFinalizedHook } from './hooks.ts';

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

export const CLIP_HOOK_SECONDS = 6;
export const STORY_CLIP_SECONDS = 14;
const STORY_CLIP_VERSION = 2;
const STORY_WIDTH = 720;
const STORY_HEIGHT = 1280;

const SIDE_A_COLOR = '#f5b942';
const SIDE_B_COLOR = '#ff5d6c';

function sideColor(side: 'A' | 'B'): string {
  return side === 'A' ? SIDE_A_COLOR : SIDE_B_COLOR;
}

export interface BattleStorySong {
  side: 'A' | 'B';
  title: string;
  artist: string;
  label: string;
  coverUrl: string | null;
  audioUrl: string;
  hookStartSec: number;
}

export interface BattleStory {
  title: string;
  genre: string;
  songA: BattleStorySong;
  songB: BattleStorySong;
  votesA: number;
  votesB: number;
  totalVotes: number;
  pctA: number;
  pctB: number;
  winnerSide: 'A' | 'B';
  winner: BattleStorySong;
  margin: number;
  marginText: string;
  scoreLine: string;
  tieBreak: string | null;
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
  hookStarts?: [number, number];
  story?: BattleStory;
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
    const hookA = Math.max(0, Number(songA?.hook_start_sec) || 0);
    const hookB = Math.max(0, Number(songB?.hook_start_sec) || 0);
    const storySongA: BattleStorySong = {
      side: 'A',
      title: songA?.title || 'Artist A',
      artist: artistA,
      label: labelA,
      coverUrl: songA?.cover_url || null,
      audioUrl: songA?.audio_url || '',
      hookStartSec: hookA,
    };
    const storySongB: BattleStorySong = {
      side: 'B',
      title: songB?.title || 'Artist B',
      artist: artistB,
      label: labelB,
      coverUrl: songB?.cover_url || null,
      audioUrl: songB?.audio_url || '',
      hookStartSec: hookB,
    };
    const winnerSide: 'A' | 'B' = battle.winner_song_id === battle.song_a_id ? 'A' : 'B';
    const story: BattleStory | undefined = winner && songA && songB
      ? {
          title,
          genre: genre || 'Open Genre',
          songA: storySongA,
          songB: storySongB,
          votesA,
          votesB,
          totalVotes: votes,
          pctA: votes > 0 ? Math.round((votesA / votes) * 100) : 0,
          pctB: votes > 0 ? Math.round((votesB / votes) * 100) : 0,
          winnerSide,
          winner: winnerSide === 'A' ? storySongA : storySongB,
          margin: gap,
          marginText,
          scoreLine: `${votesA}–${votesB}`,
          tieBreak: gap > 0 ? null : battle.tie_break || null,
        }
      : undefined;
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
      hookStarts: [hookA, hookB],
      story,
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

// Old 12-second still-card clip. Kept as the fallback for other clip types and failed story renders.
async function renderLegacyShareClip(data: ShareCardData, id: number): Promise<{ file: string; durationSec: number }> {
  const audio = clipAudioFiles(data).slice(0, 2);
  if (!audio.length) throw new HttpError(404, 'No clip is ready for this item yet.');
  const hash = sha1(JSON.stringify({ v: 5, data, audio: audio.map((a) => `${a}:${fs.statSync(a).mtimeMs}:${fs.statSync(a).size}`) }));
  const out = path.join(SHARE_DIR, `clip-${data.kind}-${id}-${hash}.mp4`);
  if (!fs.existsSync(out)) {
    const tmpOut = path.join(SHARE_DIR, `.tmp-clip-${data.kind}-${id}-${process.pid}-${Date.now()}.mp4`);
    const frame = clipFrame(data, id);
    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-loop', '1', '-framerate', '24', '-t', '12', '-i', frame];
    const duration = 12;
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
      '-c:a', 'aac', '-b:a', '128k', '-t', String(duration), '-movflags', '+faststart', tmpOut,
    );
    if (!ffmpegPath) throw new HttpError(500, 'Video tool is not ready.');
    try {
      await execFileAsync(ffmpegPath, args, { timeout: 120_000 });
      fs.renameSync(tmpOut, out);
    } catch (err) {
      try { fs.rmSync(tmpOut, { force: true }); } catch { /* ignore */ }
      console.error('Clip render failed:', err);
      throw new HttpError(500, 'Could not make the clip right now. Try again.');
    }
    removeOld(`clip-${data.kind}-${id}-`, path.basename(out));
  }
  return { file: out, durationSec: 12 };
}

// ---------------------------------------------------------------------------
// 14-second battle story clip: matchup, vote split with winner reveal, winner gap card.
// ---------------------------------------------------------------------------
function truncateText(text: string, max: number): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1))}…`;
}

function storyBase(sceneNo: number, kicker: string): string[] {
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${STORY_WIDTH}" height="${STORY_HEIGHT}" viewBox="0 0 ${STORY_WIDTH} ${STORY_HEIGHT}">`);
  parts.push(`<defs>
    <linearGradient id="sbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1a0b22"/><stop offset="0.55" stop-color="#0d0712"/><stop offset="1" stop-color="#06040a"/></linearGradient>
    <linearGradient id="sgold" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffe08a"/><stop offset="1" stop-color="#f5b942"/></linearGradient>
    <radialGradient id="sglowA" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#f5b942" stop-opacity="0.4"/><stop offset="1" stop-color="#f5b942" stop-opacity="0"/></radialGradient>
    <radialGradient id="sglowB" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ff4d5a" stop-opacity="0.38"/><stop offset="1" stop-color="#ff4d5a" stop-opacity="0"/></radialGradient>
  </defs>`);
  parts.push(`<rect width="${STORY_WIDTH}" height="${STORY_HEIGHT}" fill="url(#sbg)"/>`);
  parts.push(`<circle cx="70" cy="110" r="390" fill="url(#sglowA)"/>`);
  parts.push(`<circle cx="690" cy="1180" r="400" fill="url(#sglowB)"/>`);
  parts.push(`<rect x="48" y="44" width="10" height="34" rx="4" fill="#f5b942"/>`);
  parts.push(`<text x="70" y="70" font-family="Bebas Neue" font-size="34" letter-spacing="3" fill="url(#sgold)">SONG FACE-OFF</text>`);
  parts.push(`<text x="672" y="67" text-anchor="end" font-family="DM Sans" font-weight="800" font-size="18" letter-spacing="2" fill="#b9a9c9">${sceneNo} / 3</text>`);
  const pillW = Math.max(200, kicker.length * 15 + 64);
  parts.push(`<rect x="${(STORY_WIDTH - pillW) / 2}" y="114" width="${pillW}" height="46" rx="23" fill="#241130" stroke="#f5b942" stroke-width="2"/>`);
  parts.push(`<text x="360" y="146" text-anchor="middle" font-family="DM Sans" font-weight="800" font-size="22" letter-spacing="3" fill="#f5b942">${esc(kicker)}</text>`);
  return parts;
}

function storyArt(song: BattleStorySong, x: number, y: number, size: number, color: string, clipId: string): string {
  const uri = dataUri(song.coverUrl);
  const radius = Math.min(34, Math.round(size * 0.09));
  const parts: string[] = [];
  if (uri) {
    parts.push(`<clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${radius}"/></clipPath>`);
    parts.push(`<image x="${x}" y="${y}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" href="${uri}"/>`);
    parts.push(`<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${radius}" fill="none" stroke="${color}" stroke-width="4"/>`);
  } else {
    parts.push(`<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${radius}" fill="#241130" stroke="${color}" stroke-width="4"/>`);
    parts.push(`<text x="${x + size / 2}" y="${y + size / 2 + size * 0.2}" text-anchor="middle" font-family="Bebas Neue" font-size="${Math.round(size * 0.55)}" fill="url(#sgold)">${esc((song.title || song.side).slice(0, 1).toUpperCase())}</text>`);
  }
  return parts.join('\n');
}

function sceneMatchupSvg(story: BattleStory): string {
  const parts = storyBase(1, 'THE MATCHUP');
  parts.push(`<text x="360" y="204" text-anchor="middle" font-family="DM Sans" font-weight="800" font-size="26" fill="#d9cfe2">${esc(truncateText(story.title, 36))}</text>`);
  const card = (song: BattleStorySong, y: number) => {
    const color = sideColor(song.side);
    const artX = 70;
    const artY = y + 40;
    const tx = 350;
    const maxTextW = 300;
    parts.push(`<rect x="48" y="${y}" width="624" height="330" rx="34" fill="#160b20" stroke="${color}" stroke-width="3" stroke-opacity="0.75"/>`);
    parts.push(storyArt(song, artX, artY, 250, color, `s1art${song.side}`));
    parts.push(`<rect x="${artX + 14}" y="${artY + 14}" width="54" height="44" rx="22" fill="${color}"/>`);
    parts.push(`<text x="${artX + 41}" y="${artY + 46}" text-anchor="middle" font-family="Bebas Neue" font-size="32" fill="#150a05">${song.side}</text>`);
    const labelText = truncateText(song.label || 'Label', 18).toUpperCase();
    const labelW = Math.max(74, labelText.length * 10 + 26);
    parts.push(`<rect x="${tx}" y="${y + 40}" width="${labelW}" height="34" rx="17" fill="none" stroke="${color}" stroke-width="2"/>`);
    parts.push(`<text x="${tx + labelW / 2}" y="${y + 63}" text-anchor="middle" font-family="DM Sans" font-weight="800" font-size="16" letter-spacing="1" fill="${color}">${esc(labelText)}</text>`);
    let ty = y + 130;
    for (const line of wrapAll(song.title, maxTextW, 42, 0.45, 2)) {
      parts.push(`<text x="${tx}" y="${ty}" font-family="Bebas Neue" font-size="42" fill="#ffffff">${esc(line)}</text>`);
      ty += 44;
    }
    const artist = wrapAll(song.artist, maxTextW, 25, 0.55, 1)[0] || 'Artist';
    parts.push(`<text x="${tx}" y="${Math.min(y + 290, ty + 8)}" font-family="DM Sans" font-weight="700" font-size="25" fill="#d9cfe2">${esc(artist)}</text>`);
  };
  card(story.songA, 236);
  card(story.songB, 704);
  parts.push(`<circle cx="360" cy="637" r="52" fill="#f5b942" stroke="#0d0712" stroke-width="8"/>`);
  parts.push(`<text x="360" y="655" text-anchor="middle" font-family="Bebas Neue" font-size="46" fill="#150a05">VS</text>`);
  parts.push(`<rect x="48" y="1120" width="624" height="72" rx="36" fill="#f5b942"/>`);
  parts.push(`<text x="360" y="1166" text-anchor="middle" font-family="Bebas Neue" font-size="32" letter-spacing="1" fill="#150a05">HEAR BOTH HOOKS. WHO TOOK IT?</text>`);
  parts.push('</svg>');
  return parts.join('\n');
}

function sceneVoteSplitSvg(story: BattleStory): string {
  const parts = storyBase(2, 'THE VOTE SPLIT');
  const total = story.totalVotes;

  const row = (song: BattleStorySong, y: number) => {
    const color = sideColor(song.side);
    const won = song.side === story.winnerSide;
    parts.push(`<rect x="48" y="${y}" width="624" height="184" rx="30" fill="${won ? 'rgba(245,185,66,0.10)' : '#160b20'}" stroke="${color}" stroke-width="${won ? 4 : 2}" stroke-opacity="${won ? 1 : 0.5}"/>`);
    parts.push(storyArt(song, 68, y + 27, 130, color, `s2art${song.side}`));
    parts.push(`<rect x="224" y="${y + 26}" width="40" height="32" rx="10" fill="${color}"/>`);
    parts.push(`<text x="244" y="${y + 50}" text-anchor="middle" font-family="Bebas Neue" font-size="24" fill="#150a05">${song.side}</text>`);
    if (won) {
      parts.push(`<rect x="272" y="${y + 26}" width="96" height="32" rx="16" fill="#f5b942"/>`);
      parts.push(`<text x="320" y="${y + 49}" text-anchor="middle" font-family="DM Sans" font-weight="800" font-size="15" letter-spacing="1.5" fill="#150a05">WINNER</text>`);
    } else {
      const label = truncateText(song.label || '', 16).toUpperCase();
      if (label) parts.push(`<text x="274" y="${y + 48}" font-family="DM Sans" font-weight="800" font-size="15" letter-spacing="1" fill="${color}">${esc(label)}</text>`);
    }
    let ty = y + 106;
    for (const line of wrapAll(song.title, 290, 34, 0.45, 2)) {
      parts.push(`<text x="224" y="${ty}" font-family="Bebas Neue" font-size="34" fill="#ffffff">${esc(line)}</text>`);
      ty += 36;
    }
    const artist = wrapAll(song.artist, 290, 21, 0.55, 1)[0] || '';
    parts.push(`<text x="224" y="${Math.min(y + 164, ty + 2)}" font-family="DM Sans" font-weight="600" font-size="21" fill="#d9cfe2">${esc(artist)}</text>`);
    const votes = song.side === 'A' ? story.votesA : story.votesB;
    parts.push(`<text x="646" y="${y + 104}" text-anchor="end" font-family="Bebas Neue" font-size="62" fill="${color}">${votes}</text>`);
    parts.push(`<text x="646" y="${y + 134}" text-anchor="end" font-family="DM Sans" font-weight="700" font-size="17" fill="#b9a9c9">vote${votes === 1 ? '' : 's'}</text>`);
  };
  row(story.songA, 188);
  row(story.songB, 386);

  parts.push(`<text x="60" y="626" font-family="Bebas Neue" font-size="34" fill="${SIDE_A_COLOR}">A · ${story.pctA}%</text>`);
  parts.push(`<text x="660" y="626" text-anchor="end" font-family="Bebas Neue" font-size="34" fill="${SIDE_B_COLOR}">B · ${story.pctB}%</text>`);
  parts.push(`<clipPath id="s2bar"><rect x="60" y="644" width="600" height="56" rx="28"/></clipPath>`);
  parts.push('<g clip-path="url(#s2bar)">');
  parts.push('<rect x="60" y="644" width="600" height="56" fill="#241130"/>');
  if (total > 0) {
    const widthA = Math.round((600 * story.votesA) / total);
    parts.push(`<rect x="60" y="644" width="${widthA}" height="56" fill="${SIDE_A_COLOR}"/>`);
    parts.push(`<rect x="${60 + widthA}" y="644" width="${600 - widthA}" height="56" fill="${SIDE_B_COLOR}"/>`);
  }
  parts.push('</g>');
  if (total === 0) {
    parts.push('<text x="360" y="680" text-anchor="middle" font-family="DM Sans" font-weight="700" font-size="20" fill="#b9a9c9">No votes cast</text>');
  }
  parts.push(`<text x="60" y="740" font-family="DM Sans" font-weight="800" font-size="22" fill="${SIDE_A_COLOR}">${story.votesA} vote${story.votesA === 1 ? '' : 's'}</text>`);
  parts.push(`<text x="360" y="738" text-anchor="middle" font-family="DM Sans" font-weight="600" font-size="19" fill="#b9a9c9">${total} vote${total === 1 ? '' : 's'} cast</text>`);
  parts.push(`<text x="660" y="740" text-anchor="end" font-family="DM Sans" font-weight="800" font-size="22" fill="${SIDE_B_COLOR}">${story.votesB} vote${story.votesB === 1 ? '' : 's'}</text>`);

  parts.push('<rect x="48" y="782" width="624" height="256" rx="36" fill="#160b20" stroke="#f5b942" stroke-width="3"/>');
  parts.push('<text x="360" y="826" text-anchor="middle" font-family="DM Sans" font-weight="800" font-size="20" letter-spacing="3" fill="#f5b942">WINNER REVEALED</text>');
  parts.push(storyArt(story.winner, 74, 852, 150, sideColor(story.winner.side), 's2winner'));
  const wx = 250;
  const maxW = 388;
  let wy = 902;
  for (const line of wrapAll(story.winner.title, maxW, 40, 0.45, 2)) {
    parts.push(`<text x="${wx}" y="${wy}" font-family="Bebas Neue" font-size="40" fill="#ffffff">${esc(line)}</text>`);
    wy += 42;
  }
  const winnerArtist = wrapAll(story.winner.artist, maxW, 24, 0.55, 1)[0] || 'Artist';
  parts.push(`<text x="${wx}" y="${Math.min(988, wy + 4)}" font-family="DM Sans" font-weight="700" font-size="24" fill="#d9cfe2">${esc(winnerArtist)}</text>`);
  parts.push('<rect x="48" y="1120" width="624" height="72" rx="36" fill="#f5b942"/>');
  parts.push('<text x="360" y="1166" text-anchor="middle" font-family="Bebas Neue" font-size="32" letter-spacing="1" fill="#150a05">THE CROWD HAS SPOKEN.</text>');
  parts.push('</svg>');
  return parts.join('\n');
}

function sceneWinnerSvg(story: BattleStory): string {
  const parts = storyBase(3, 'THE WINNER');
  const win = story.winner;
  const coverSize = 370;
  parts.push(storyArt(win, (STORY_WIDTH - coverSize) / 2, 180, coverSize, '#f5b942', 's3winner'));
  let ty = 620;
  for (const line of wrapAll(win.title, 624, 64, 0.45, 2)) {
    parts.push(`<text x="360" y="${ty}" text-anchor="middle" font-family="Bebas Neue" font-size="64" fill="#ffffff">${esc(line)}</text>`);
    ty += 64;
  }
  const artistLine = wrapAll(win.artist, 560, 30, 0.55, 1)[0] || 'Artist';
  parts.push(`<text x="360" y="${ty - 4}" text-anchor="middle" font-family="DM Sans" font-weight="800" font-size="30" fill="#f5b942">by ${esc(artistLine)}</text>`);
  const labelText = truncateText(win.label || '', 22).toUpperCase();
  if (labelText) {
    const labelW = Math.max(100, labelText.length * 11 + 34);
    parts.push(`<rect x="${(STORY_WIDTH - labelW) / 2}" y="${ty + 8}" width="${labelW}" height="34" rx="17" fill="none" stroke="#f5b942" stroke-width="2"/>`);
    parts.push(`<text x="360" y="${ty + 31}" text-anchor="middle" font-family="DM Sans" font-weight="800" font-size="16" letter-spacing="1.5" fill="#f5b942">${esc(labelText)}</text>`);
  }

  const gapY = 830;
  const gap = story.margin;
  if (gap > 0) {
    parts.push(`<rect x="64" y="${gapY}" width="592" height="150" rx="40" fill="#f5b942"/>`);
    const gapLabel = `WON BY ${gap} VOTE${gap === 1 ? '' : 'S'}`;
    const gapFont = gapLabel.length > 16 ? 50 : 62;
    parts.push(`<text x="360" y="${gapY + 74}" text-anchor="middle" font-family="Bebas Neue" font-size="${gapFont}" letter-spacing="1" fill="#150a05">${esc(gapLabel)}</text>`);
    parts.push(`<text x="360" y="${gapY + 116}" text-anchor="middle" font-family="DM Sans" font-weight="800" font-size="24" letter-spacing="1" fill="#150a05">FINAL SCORE ${esc(story.scoreLine)}</text>`);
  } else {
    parts.push(`<rect x="64" y="${gapY}" width="592" height="150" rx="40" fill="#241130" stroke="#f5b942" stroke-width="3"/>`);
    parts.push(`<text x="360" y="${gapY + 68}" text-anchor="middle" font-family="Bebas Neue" font-size="58" fill="#f5b942">TIED VOTE</text>`);
    const tieText = story.tieBreak ? `WON ON ${truncateText(story.tieBreak, 22).toUpperCase()}` : 'TIED VOTE';
    const tieFont = tieText.length > 20 ? 28 : 34;
    parts.push(`<text x="360" y="${gapY + 114}" text-anchor="middle" font-family="DM Sans" font-weight="800" font-size="${tieFont}" letter-spacing="1" fill="#ffffff">${esc(tieText)}</text>`);
  }

  parts.push(`<text x="60" y="1036" font-family="Bebas Neue" font-size="36" fill="${SIDE_A_COLOR}">A · ${story.votesA}</text>`);
  parts.push(`<text x="360" y="1032" text-anchor="middle" font-family="DM Sans" font-weight="700" font-size="19" fill="#b9a9c9">${story.totalVotes} VOTE${story.totalVotes === 1 ? '' : 'S'} CAST</text>`);
  parts.push(`<text x="660" y="1036" text-anchor="end" font-family="Bebas Neue" font-size="36" fill="${SIDE_B_COLOR}">${story.votesB} · B</text>`);
  parts.push('<rect x="48" y="1120" width="624" height="72" rx="36" fill="#f5b942"/>');
  parts.push('<text x="360" y="1166" text-anchor="middle" font-family="Bebas Neue" font-size="34" letter-spacing="1" fill="#150a05">HEAR BOTH. VOTE NEXT.</text>');
  parts.push('</svg>');
  return parts.join('\n');
}

function genreHashtag(genre: string): string {
  const clean = String(genre || '')
    .replace(/&/g, 'And')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 24);
  return clean.length >= 2 ? `#${clean}` : '';
}

export function buildClipCaptionTemplate(story: BattleStory): string {
  const tags = ['#SongFaceOff', '#SongBattle'];
  const genreTag = genreHashtag(story.genre);
  if (genreTag) tags.push(genreTag);
  tags.push('#NewMusic', '#MusicBattle');
  const hashtags = Array.from(new Set(tags)).slice(0, 5);
  const a = story.songA;
  const b = story.songB;
  const w = story.winner;
  const result = story.margin > 0
    ? `won by ${story.margin} vote${story.margin === 1 ? '' : 's'}`
    : story.tieBreak
      ? `tied vote, won on ${story.tieBreak}`
      : 'tied vote';
  return [
    `🏆 “${w.title}” by ${w.artist} wins “${story.title}” on Song Face-Off!`,
    `“${a.title}” by ${a.artist} vs “${b.title}” by ${b.artist}. Final score: ${story.votesA}–${story.votesB}. “${w.title}” ${result}.`,
    `Who do you hear? Listen and vote free: {{link}}`,
    hashtags.join(' '),
  ].join('\n');
}

function fileStat(file: string): string {
  const st = fs.statSync(file);
  return `${file}:${st.mtimeMs}:${st.size}`;
}

interface StoryClipPlan {
  audioA: string;
  audioB: string;
  audioW: string;
  hookA: number;
  hookB: number;
  hookW: number;
  out: string;
}

function getStoryClipPlan(data: ShareCardData, id: number): StoryClipPlan | null {
  const story = data.story;
  if (!story) return null;
  try {
    const audioA = uploadFilePath(story.songA.audioUrl);
    const audioB = uploadFilePath(story.songB.audioUrl);
    if (!audioA || !audioB) return null;
    const hookA = Math.max(0, Number(story.songA.hookStartSec) || 0);
    const hookB = Math.max(0, Number(story.songB.hookStartSec) || 0);
    const hookW = story.winnerSide === 'A' ? hookA : hookB;
    const audioW = story.winnerSide === 'A' ? audioA : audioB;
    const hash = sha1(JSON.stringify({ v: STORY_CLIP_VERSION, story, audio: [fileStat(audioA), fileStat(audioB)] }));
    const out = path.join(SHARE_DIR, `clip-battle-${id}-${hash}.mp4`);
    return { audioA, audioB, audioW, hookA, hookB, hookW, out };
  } catch {
    return null;
  }
}

function storyFrame(data: ShareCardData, id: number, scene: 1 | 2 | 3): string {
  const story = data.story;
  if (!story) throw new HttpError(404, 'Battle story is not ready.');
  const svg = scene === 1 ? sceneMatchupSvg(story) : scene === 2 ? sceneVoteSplitSvg(story) : sceneWinnerSvg(story);
  const hash = sha1(JSON.stringify({ v: STORY_CLIP_VERSION, scene, story }));
  const file = path.join(SHARE_DIR, `storyframe-battle-${id}-${scene}-${hash}.png`);
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, renderPng(svg, STORY_WIDTH));
    removeOld(`storyframe-battle-${id}-${scene}-`, path.basename(file));
  }
  return file;
}

// Clips render one at a time. A small cloud instance does not have the memory for two
// ffmpeg jobs at once, so the background pre-render, the catch-up check, and Share wait in line.
let clipRenderQueue: Promise<unknown> = Promise.resolve();
function enqueueClipRender<T>(fn: () => Promise<T>): Promise<T> {
  const run = clipRenderQueue.then(fn, fn);
  clipRenderQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

// One scene of the story clip: one still frame plus its hook audio. fades give the soft
// change between scenes. Each scene is a single-input ffmpeg run to keep peak memory low.
function sceneSegmentArgs(input: {
  frame: string;
  audio: string;
  seek: number;
  duration: number;
  fadeIn: boolean;
  fadeOut: boolean;
  out: string;
}): string[] {
  const fades = [
    input.fadeIn ? 'fade=t=in:st=0:d=0.4' : '',
    input.fadeOut ? `fade=t=out:st=${(input.duration - 0.4).toFixed(1)}:d=0.4` : '',
  ]
    .filter(Boolean)
    .join(',');
  const vf = `[0:v]format=yuv420p,setsar=1${fades ? `,${fades}` : ''}[v]`;
  const af = `[1:a]aresample=44100,aformat=channel_layouts=stereo,apad,atrim=0:${input.duration},asetpts=PTS-STARTPTS[a]`;
  return [
    '-y', '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-loop', '1', '-framerate', '24', '-t', String(input.duration), '-i', input.frame,
    '-ss', String(input.seek), '-t', String(input.duration), '-i', input.audio,
    '-filter_complex', `${vf};${af}`,
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-r', '24',
    '-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1',
    '-c:a', 'aac', '-b:a', '128k', '-t', String(input.duration), input.out,
  ];
}

async function renderStoryShareClip(data: ShareCardData, id: number): Promise<{ file: string; durationSec: number }> {
  const plan = getStoryClipPlan(data, id);
  if (!plan) throw new HttpError(404, 'No clip is ready for this item yet. Both songs need audio.');
  if (fs.existsSync(plan.out)) return { file: plan.out, durationSec: STORY_CLIP_SECONDS };
  if (!ffmpegPath) throw new HttpError(500, 'Video tool is not ready.');
  const scene1 = storyFrame(data, id, 1);
  const scene2 = storyFrame(data, id, 2);
  const scene3 = storyFrame(data, id, 3);
  const stamp = `${id}-${process.pid}-${Date.now()}`;
  const seg1 = path.join(SHARE_DIR, `.tmp-story-${stamp}-1.mp4`);
  const seg2 = path.join(SHARE_DIR, `.tmp-story-${stamp}-2.mp4`);
  const seg3 = path.join(SHARE_DIR, `.tmp-story-${stamp}-3.mp4`);
  const listFile = path.join(SHARE_DIR, `.tmp-story-${stamp}-list.txt`);
  // Write to a temp file and rename only after ffmpeg finishes. This keeps the ready check
  // and the Share button from seeing a half-written MP4.
  const tmpOut = path.join(SHARE_DIR, `.tmp-story-${stamp}.mp4`);
  try {
    // Scene 1: matchup, 4s, song A hook. Scene 2: vote split, 4s, song B hook.
    // Scene 3: winner card, 6s, winner hook. Total 14s.
    await execFileAsync(ffmpegPath, sceneSegmentArgs({ frame: scene1, audio: plan.audioA, seek: plan.hookA, duration: 4, fadeIn: false, fadeOut: true, out: seg1 }), { timeout: 120_000 });
    await execFileAsync(ffmpegPath, sceneSegmentArgs({ frame: scene2, audio: plan.audioB, seek: plan.hookB, duration: 4, fadeIn: true, fadeOut: true, out: seg2 }), { timeout: 120_000 });
    await execFileAsync(ffmpegPath, sceneSegmentArgs({ frame: scene3, audio: plan.audioW, seek: plan.hookW, duration: 6, fadeIn: true, fadeOut: false, out: seg3 }), { timeout: 120_000 });
    fs.writeFileSync(listFile, [seg1, seg2, seg3].map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
    await execFileAsync(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', tmpOut], { timeout: 60_000 });
    fs.renameSync(tmpOut, plan.out);
  } catch (err) {
    try { fs.rmSync(tmpOut, { force: true }); } catch { /* ignore */ }
    throw err;
  } finally {
    for (const f of [seg1, seg2, seg3, listFile]) {
      try { fs.rmSync(f, { force: true }); } catch { /* ignore */ }
    }
  }
  removeOld(`clip-battle-${id}-`, path.basename(plan.out));
  return { file: plan.out, durationSec: STORY_CLIP_SECONDS };
}

// Use the 14s story clip for finished battles. Every other case uses the old 12s clip.
export async function renderShareClip(type: string, id: number, host = ''): Promise<{ file: string; durationSec: number }> {
  return enqueueClipRender(async () => {
    const data = buildShareCardData(type, id, host);
    if (data.story) {
      try {
        return await renderStoryShareClip(data, id);
      } catch (err) {
        console.error('Story clip failed. Using the 12s fallback:', err instanceof Error ? err.message : err);
      }
    }
    return renderLegacyShareClip(data, id);
  });
}

// Clip status and ready caption for the share UI. The clip itself is rendered on demand or at battle end.
export function getClipMeta(type: string, id: number, host = ''): {
  ready: boolean;
  prebuilt: boolean;
  durationSec: number;
  story: boolean;
  captionTemplate: string | null;
} {
  const data = buildShareCardData(type, id, host);
  const audio = clipAudioFiles(data);
  let durationSec = 12;
  let prebuilt = false;
  let story = false;
  if (data.story) {
    const plan = getStoryClipPlan(data, id);
    if (plan) {
      story = true;
      durationSec = STORY_CLIP_SECONDS;
      prebuilt = fs.existsSync(plan.out);
    }
  }
  return {
    ready: audio.length > 0,
    prebuilt,
    durationSec,
    story,
    captionTemplate: data.story ? buildClipCaptionTemplate(data.story) : null,
  };
}

// Background pre-render when a battle ends. The Share button then gets the saved MP4 at once.
export async function preRenderBattleClip(battleId: number): Promise<{ file: string; durationSec: number } | null> {
  return enqueueClipRender(async () => {
    const data = buildShareCardData('battle', battleId, '');
    if (!data.story) return null;
    if (!getStoryClipPlan(data, battleId)) return null;
    return renderStoryShareClip(data, battleId);
  });
}

// Safety net: if a background render did not finish (a restart or a failed job), the next
// check builds the missing clip for a finished battle from the last day. One clip per check.
let clipCatchUpBusy = false;
export async function catchUpRecentBattleClips(): Promise<void> {
  if (clipCatchUpBusy) return;
  clipCatchUpBusy = true;
  try {
    const since = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
    const rows = db
      .prepare("SELECT id FROM battles WHERE status = 'finished' AND winner_song_id IS NOT NULL AND finished_at >= ? ORDER BY finished_at DESC LIMIT 12")
      .all(since) as Array<{ id: number }>;
    for (const row of rows) {
      let data: ShareCardData;
      try {
        data = buildShareCardData('battle', row.id, '');
      } catch {
        continue;
      }
      if (!data.story) continue;
      const plan = getStoryClipPlan(data, row.id);
      if (!plan || fs.existsSync(plan.out)) continue;
      try {
        await preRenderBattleClip(row.id);
      } catch (err) {
        console.error(`Story clip catch-up failed for battle ${row.id}:`, err instanceof Error ? err.message : err);
      }
      break;
    }
  } finally {
    clipCatchUpBusy = false;
  }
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

addBattleFinalizedHook((battleId) => {
  setImmediate(() => {
    preRenderBattleClip(battleId).catch((err) => {
      console.error(`Story clip pre-render failed for battle ${battleId}:`, err instanceof Error ? err.message : err);
    });
  });
});

void nowIso;
