import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ffmpegPath from 'ffmpeg-static';
import { AUDIO_DIR, AUDIO_MAX_BYTES, COVER_MAX_BYTES } from './config.ts';
import { HttpError } from './errors.ts';

const execFileAsync = promisify(execFile);

export const AUDIO_TYPES: Record<string, string[]> = {
  '.mp3': ['audio/mpeg', 'audio/mp3', 'audio/mpeg3', 'audio/x-mpeg-3'],
  '.wav': ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'],
  '.m4a': ['audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac', 'audio/m4a-latm'],
};

export const COVER_TYPES: Record<string, string[]> = {
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.png': ['image/png'],
  '.webp': ['image/webp'],
};

export function fileExt(name: string): string {
  return path.extname(name || '').toLowerCase();
}

export function assertAudioFile(file: Express.Multer.File): string {
  const ext = fileExt(file.originalname);
  const allowed = AUDIO_TYPES[ext];
  if (!allowed) {
    throw new HttpError(400, 'Audio must be an MP3, WAV, or M4A file.');
  }
  if (file.mimetype && file.mimetype !== 'application/octet-stream' && !allowed.includes(file.mimetype.toLowerCase())) {
    throw new HttpError(400, 'The audio file type does not match its extension.');
  }
  if (file.size > AUDIO_MAX_BYTES) {
    throw new HttpError(400, 'Audio file is too large. Maximum size is 20 MB.');
  }
  return ext;
}

export function assertCoverFile(file: Express.Multer.File): string {
  const ext = fileExt(file.originalname);
  const allowed = COVER_TYPES[ext];
  if (!allowed) throw new HttpError(400, 'Cover image must be JPG, PNG, or WebP.');
  if (file.mimetype && file.mimetype !== 'application/octet-stream' && !allowed.includes(file.mimetype.toLowerCase())) {
    throw new HttpError(400, 'The cover image type does not match its extension.');
  }
  if (file.size > COVER_MAX_BYTES) throw new HttpError(400, 'Cover image is too large. Maximum size is 3 MB.');
  return ext;
}

export function sha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Normalize loudness to -14 LUFS (streaming standard) and transcode to MP3.
 * Returns the stored public URL, file size in bytes, and processing metadata.
 */
export async function normalizeAndStoreAudio(
  buffer: Buffer,
  ext: string,
  id: string,
): Promise<{ url: string; filePath: string; size: number; normalized: boolean }> {
  const inputPath = path.join(AUDIO_DIR, `${id}.source${ext}`);
  const outputPath = path.join(AUDIO_DIR, `${id}.mp3`);
  fs.writeFileSync(inputPath, buffer);

  if (!ffmpegPath) {
    // Extremely unlikely fallback: keep the source file playable.
    const fallbackPath = path.join(AUDIO_DIR, `${id}${ext}`);
    fs.renameSync(inputPath, fallbackPath);
    return { url: `/uploads/audio/${id}${ext}`, filePath: fallbackPath, size: buffer.length, normalized: false };
  }

  try {
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-i', inputPath,
        '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11',
        '-ar', '44100',
        '-ac', '2',
        '-c:a', 'libmp3lame',
        '-b:a', '192k',
        outputPath,
      ],
      { timeout: 120_000 },
    );
  } catch (err) {
    try { fs.rmSync(inputPath, { force: true }); } catch { /* ignore */ }
    try { fs.rmSync(outputPath, { force: true }); } catch { /* ignore */ }
    console.error('Audio normalization failed:', err);
    throw new HttpError(500, 'Audio processing failed. Try a different MP3, WAV, or M4A file.');
  }

  try { fs.rmSync(inputPath, { force: true }); } catch { /* ignore */ }
  const size = fs.statSync(outputPath).size;
  return { url: `/uploads/audio/${id}.mp3`, filePath: outputPath, size, normalized: true };
}

export function storeCover(buffer: Buffer, ext: string, id: string): { url: string; filePath: string } {
  const filePath = path.join(path.dirname(AUDIO_DIR), 'covers', `${id}${ext}`);
  fs.writeFileSync(filePath, buffer);
  return { url: `/uploads/covers/${id}${ext}`, filePath };
}
