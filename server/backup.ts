import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { db } from './db.ts';
import { UPLOAD_DIR } from './config.ts';

// Daily database backup to a private GitHub repo (off the Render server).
// Set SBS_BACKUP_GH_TOKEN (a GitHub token with repo access) and, if needed,
// SBS_BACKUP_REPO (owner/name, defaults to the private backup repo below).

const DEFAULT_REPO = 'thunderclaporiginal-master/song-face-off-backups';
const KEEP_DAYS = 14;
const PREFIX = 'song-face-off-';
const UPLOAD_PREFIX = 'song-face-off-uploads-';

export function backupRepo(): string {
  return (process.env.SBS_BACKUP_REPO || DEFAULT_REPO).trim();
}

export function backupConfigured(): boolean {
  return !!process.env.SBS_BACKUP_GH_TOKEN;
}

function ghHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${process.env.SBS_BACKUP_GH_TOKEN || ''}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
    'User-Agent': 'song-face-off-backup',
  };
}

interface BackupEntry {
  name: string;
  size: number;
  sha: string;
  date: string;
  files?: number;
}

export async function listBackups(): Promise<BackupEntry[]> {
  if (!backupConfigured()) return [];
  const res = await fetch(`https://api.github.com/repos/${backupRepo()}/contents/backups`, {
    headers: ghHeaders(),
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`GitHub list returned ${res.status}.`);
  const rows = (await res.json()) as any[];
  return rows
    .filter((r) => r.type === 'file' && String(r.name).startsWith(PREFIX) && String(r.name).endsWith('.db.gz'))
    .map((r) => ({
      name: r.name,
      size: r.size,
      sha: r.sha,
      date: String(r.name).slice(PREFIX.length, PREFIX.length + 10),
    }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

export async function listUploadBackups(): Promise<BackupEntry[]> {
  if (!backupConfigured()) return [];
  const res = await fetch(`https://api.github.com/repos/${backupRepo()}/contents/uploads`, {
    headers: ghHeaders(),
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`GitHub list returned ${res.status}.`);
  const rows = (await res.json()) as any[];
  return rows
    .filter((r) => r.type === 'file' && String(r.name).startsWith(UPLOAD_PREFIX) && String(r.name).endsWith('.tar.gz'))
    .map((r) => ({
      name: r.name,
      size: r.size,
      sha: r.sha,
      date: String(r.name).slice(UPLOAD_PREFIX.length, UPLOAD_PREFIX.length + 10),
    }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

// Minimal POSIX tar writer so uploaded songs and covers are backed up without adding
// a dependency. Trailing /share files are generated cards and are left out on purpose.
function tarHeader(name: string, size: number, mtimeMs: number): Buffer {
  const header = Buffer.alloc(512);
  const safeName = name.replace(/\\/g, '/').replace(/^\/+/, '').slice(0, 100);
  header.write(safeName, 0, 100, 'utf8');
  header.write('0000644\0', 100, 8, 'ascii');
  header.write('0000000\0', 108, 8, 'ascii');
  header.write('0000000\0', 116, 8, 'ascii');
  header.write(size.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
  header.write(Math.floor(mtimeMs / 1000).toString(8).padStart(11, '0') + '\0', 136, 12, 'ascii');
  header.fill(0x20, 148, 156);
  header.write('0', 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return header;
}

function collectUploadFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectUploadFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function buildUploadsTar(root: string): { tar: Buffer; files: number; bytes: number } {
  const chunks: Buffer[] = [];
  let files = 0;
  let bytes = 0;
  for (const folder of ['audio', 'covers']) {
    const base = path.join(root, folder);
    for (const full of collectUploadFiles(base)) {
      const rel = path.relative(root, full).split(path.sep).join('/');
      const stat = fs.statSync(full);
      const data = fs.readFileSync(full);
      chunks.push(tarHeader(rel, data.length, stat.mtimeMs), data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad) chunks.push(Buffer.alloc(pad));
      files += 1;
      bytes += data.length;
    }
  }
  chunks.push(Buffer.alloc(1024));
  return { tar: Buffer.concat(chunks), files, bytes };
}

export async function runUploadsBackup(reason = 'daily'): Promise<{ ok: boolean; file?: string; size?: number; files?: number; bytes?: number; message: string }> {
  if (!backupConfigured()) {
    return { ok: false, message: 'Backup is not set up yet.' };
  }
  const day = new Date().toISOString().slice(0, 10);
  const fileName = `${UPLOAD_PREFIX}${day}.tar.gz`;
  try {
    const { tar, files, bytes } = buildUploadsTar(UPLOAD_DIR);
    const gz = zlib.gzipSync(tar, { level: 9 });
    const base = `https://api.github.com/repos/${backupRepo()}/contents/uploads/${fileName}`;
    let sha: string | undefined;
    const head = await fetch(base, { headers: ghHeaders(), signal: AbortSignal.timeout(15000) });
    if (head.ok) {
      const cur = (await head.json()) as any;
      sha = cur.sha;
    }
    const put = await fetch(base, {
      method: 'PUT',
      headers: ghHeaders(),
      body: JSON.stringify({
        message: `Uploads backup ${day} (${reason})`,
        content: gz.toString('base64'),
        ...(sha ? { sha } : {}),
      }),
      signal: AbortSignal.timeout(120000),
    });
    if (!put.ok) {
      const detail = (await put.text().catch(() => '')).slice(0, 200);
      return { ok: false, file: fileName, message: `GitHub upload returned ${put.status}. ${detail}` };
    }
    const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    try {
      const all = await listUploadBackups();
      for (const old of all.filter((b) => b.date < cutoff)) {
        await fetch(`https://api.github.com/repos/${backupRepo()}/contents/uploads/${old.name}`, {
          method: 'DELETE',
          headers: ghHeaders(),
          body: JSON.stringify({ message: `Remove old upload backup ${old.date}`, sha: old.sha }),
          signal: AbortSignal.timeout(15000),
        }).catch(() => {});
      }
    } catch {
      // Old-file cleanup is best effort; the new backup is already saved.
    }
    return {
      ok: true,
      file: fileName,
      size: gz.length,
      files,
      bytes,
      message: `Upload backup saved: ${fileName} (${files} file${files === 1 ? '' : 's'}, ${Math.round(gz.length / 1024)} KB).`,
    };
  } catch (err: any) {
    return { ok: false, file: fileName, message: String(err?.message || 'Upload backup failed.').slice(0, 200) };
  }
}

export async function runFullBackup(reason = 'daily'): Promise<{
  ok: boolean;
  message: string;
  database: { ok: boolean; file?: string; size?: number; message: string };
  uploads: { ok: boolean; file?: string; size?: number; files?: number; message: string };
}> {
  const database = await runDatabaseBackup(reason);
  const uploads = await runUploadsBackup(reason);
  return {
    ok: database.ok && uploads.ok,
    message: `${database.message} ${uploads.message}`.trim(),
    database,
    uploads,
  };
}

export async function runDatabaseBackup(reason = 'daily'): Promise<{ ok: boolean; file?: string; size?: number; message: string }> {
  if (!backupConfigured()) {
    return { ok: false, message: 'Backup is not set up yet.' };
  }
  const day = new Date().toISOString().slice(0, 10);
  const fileName = `${PREFIX}${day}.db.gz`;
  const tmp = path.join('/tmp', `sbs-backup-${Date.now()}.db`);
  try {
    // VACUUM INTO writes a clean, consistent copy of the live database.
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const raw = fs.readFileSync(tmp);
    const gz = zlib.gzipSync(raw, { level: 9 });
    fs.rmSync(tmp, { force: true });

    const base = `https://api.github.com/repos/${backupRepo()}/contents/backups/${fileName}`;
    // If today's file already exists (for example after a restart), replace it.
    let sha: string | undefined;
    const head = await fetch(base, { headers: ghHeaders(), signal: AbortSignal.timeout(15000) });
    if (head.ok) {
      const cur = (await head.json()) as any;
      sha = cur.sha;
    }
    const put = await fetch(base, {
      method: 'PUT',
      headers: ghHeaders(),
      body: JSON.stringify({
        message: `Database backup ${day} (${reason})`,
        content: gz.toString('base64'),
        ...(sha ? { sha } : {}),
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!put.ok) {
      const detail = (await put.text().catch(() => '')).slice(0, 200);
      return { ok: false, file: fileName, message: `GitHub upload returned ${put.status}. ${detail}` };
    }

    // Keep the last KEEP_DAYS days; delete older files.
    const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    try {
      const all = await listBackups();
      for (const old of all.filter((b) => b.date < cutoff)) {
        await fetch(`https://api.github.com/repos/${backupRepo()}/contents/backups/${old.name}`, {
          method: 'DELETE',
          headers: ghHeaders(),
          body: JSON.stringify({ message: `Remove old backup ${old.date}`, sha: old.sha }),
          signal: AbortSignal.timeout(15000),
        }).catch(() => {});
      }
    } catch {
      // Old-file cleanup is best effort; the new backup is already saved.
    }
    return { ok: true, file: fileName, size: gz.length, message: `Database backup saved: ${fileName} (${Math.round(gz.length / 1024)} KB).` };
  } catch (err: any) {
    fs.rmSync(tmp, { force: true });
    return { ok: false, file: fileName, message: String(err?.message || 'Backup failed.').slice(0, 200) };
  }
}

let lastAttemptDay = '';

// Runs once per UTC day. Safe to call often; it only acts when the day changes.
export async function runDailyBackupIfDue(): Promise<void> {
  if (!backupConfigured()) return;
  const day = new Date().toISOString().slice(0, 10);
  if (lastAttemptDay === day) return;
  lastAttemptDay = day;
  const result = await runFullBackup('daily');
  if (!result.ok) {
    lastAttemptDay = ''; // Try again on the next tick.
    console.error('Daily backup failed:', result.message);
  } else {
    console.log('Daily backup:', result.message);
  }
}
