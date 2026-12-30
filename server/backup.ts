import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { db } from './db.ts';
import { UPLOAD_DIR } from './config.ts';

// Daily backup to a private GitHub repo (off the Render server).
// Database: one compressed copy per day, last 14 days kept.
// Uploads: individual files with a manifest. Only new or changed files are uploaded,
// so unchanged files are never copied again. Removed files are removed from the backup.
// Set SBS_BACKUP_GH_TOKEN (a GitHub token with repo access) and, if needed,
// SBS_BACKUP_REPO (owner/name, defaults to the private backup repo below).

const DEFAULT_REPO = 'thunderclaporiginal-master/song-face-off-backups';
const KEEP_DAYS = 14;
const PREFIX = 'song-face-off-';
const UPLOAD_MANIFEST_PATH = 'uploads/manifest.json';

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

function contentsUrl(repoPath: string): string {
  const safePath = repoPath
    .split('/')
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `https://api.github.com/repos/${backupRepo()}/contents/${safePath}`;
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

interface UploadFileState {
  sha256: string;
  size: number;
  mtimeMs: number;
}

interface UploadManifest {
  version: 1;
  updatedAt: string;
  files: Record<string, UploadFileState>;
}

async function readUploadManifest(): Promise<{ manifest: UploadManifest; sha: string } | null> {
  const res = await fetch(contentsUrl(UPLOAD_MANIFEST_PATH), {
    headers: ghHeaders(),
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub manifest read returned ${res.status}.`);
  const row = (await res.json()) as any;
  const decoded = Buffer.from(String(row.content || '').replace(/\s+/g, ''), 'base64').toString('utf8');
  let parsed: any;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    parsed = {};
  }
  const manifest: UploadManifest = {
    version: 1,
    updatedAt: String(parsed?.updatedAt || ''),
    files: parsed && typeof parsed.files === 'object' && parsed.files ? parsed.files : {},
  };
  return { manifest, sha: String(row.sha || '') };
}

export async function listUploadBackups(): Promise<BackupEntry[]> {
  if (!backupConfigured()) return [];
  const remote = await readUploadManifest();
  if (!remote) return [];
  const entries = Object.values(remote.manifest.files);
  const size = entries.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
  return [
    {
      name: 'song-face-off-uploads',
      size,
      sha: remote.sha,
      date: String(remote.manifest.updatedAt || '').slice(0, 10),
      files: entries.length,
    },
  ];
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

function sha256Hex(data: Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

async function remoteFileSha(repoPath: string): Promise<{ exists: boolean; sha?: string }> {
  const res = await fetch(contentsUrl(repoPath), {
    headers: ghHeaders(),
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) return { exists: false };
  if (!res.ok) throw new Error(`GitHub file read returned ${res.status} for ${repoPath}.`);
  const row = (await res.json()) as any;
  return { exists: true, sha: String(row.sha || '') };
}

async function putUploadFile(repoPath: string, data: Buffer, message: string): Promise<void> {
  const current = await remoteFileSha(repoPath);
  const res = await fetch(contentsUrl(repoPath), {
    method: 'PUT',
    headers: ghHeaders(),
    body: JSON.stringify({
      message,
      content: data.toString('base64'),
      ...(current.exists && current.sha ? { sha: current.sha } : {}),
    }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    throw new Error(`GitHub upload returned ${res.status} for ${repoPath}. ${detail}`);
  }
}

async function deleteUploadFile(repoPath: string, message: string): Promise<boolean> {
  const current = await remoteFileSha(repoPath);
  if (!current.exists) return true;
  const res = await fetch(contentsUrl(repoPath), {
    method: 'DELETE',
    headers: ghHeaders(),
    body: JSON.stringify({ message, sha: current.sha }),
    signal: AbortSignal.timeout(30000),
  });
  return res.ok || res.status === 404;
}

export async function runUploadsBackup(reason = 'daily'): Promise<{
  ok: boolean;
  file?: string;
  size?: number;
  files?: number;
  uploaded?: number;
  deleted?: number;
  message: string;
}> {
  if (!backupConfigured()) {
    return { ok: false, message: 'Backup is not set up yet.' };
  }
  const day = new Date().toISOString().slice(0, 10);
  try {
    const local: Record<string, { full: string; data: Buffer; sha256: string; size: number; mtimeMs: number }> = {};
    for (const folder of ['audio', 'covers']) {
      for (const full of collectUploadFiles(path.join(UPLOAD_DIR, folder))) {
        const rel = path.relative(UPLOAD_DIR, full).split(path.sep).join('/');
        const data = fs.readFileSync(full);
        const stat = fs.statSync(full);
        local[rel] = { full, data, sha256: sha256Hex(data), size: data.length, mtimeMs: stat.mtimeMs };
      }
    }
    const localNames = Object.keys(local).sort();
    if (!localNames.length) {
      const remoteEmpty = await readUploadManifest();
      if (!remoteEmpty) {
        return { ok: true, files: 0, uploaded: 0, deleted: 0, size: 0, message: 'No uploaded files to back up yet.' };
      }
    }

    const remote = await readUploadManifest();
    const previous = remote?.manifest.files || {};
    const nextFiles: Record<string, UploadFileState> = {};
    let uploaded = 0;
    let unchanged = 0;
    let deleted = 0;
    let totalBytes = 0;

    for (const rel of localNames) {
      const cur = local[rel];
      totalBytes += cur.size;
      const old = previous[rel];
      if (old && old.sha256 === cur.sha256) {
        nextFiles[rel] = old;
        unchanged += 1;
        continue;
      }
      await putUploadFile(`uploads/files/${rel}`, cur.data, `Upload backup ${day}: add or update ${rel}`);
      nextFiles[rel] = { sha256: cur.sha256, size: cur.size, mtimeMs: Math.round(cur.mtimeMs) };
      uploaded += 1;
    }

    for (const oldRel of Object.keys(previous).sort()) {
      if (local[oldRel]) continue;
      const removed = await deleteUploadFile(`uploads/files/${oldRel}`, `Upload backup ${day}: remove ${oldRel}`);
      if (removed) deleted += 1;
      else nextFiles[oldRel] = previous[oldRel];
    }

    const totalFiles = Object.keys(nextFiles).length;
    const changedManifest = uploaded > 0 || deleted > 0 || !remote;
    if (changedManifest && (totalFiles > 0 || !!remote)) {
      const manifest: UploadManifest = {
        version: 1,
        updatedAt: new Date().toISOString(),
        files: nextFiles,
      };
      const res = await fetch(contentsUrl(UPLOAD_MANIFEST_PATH), {
        method: 'PUT',
        headers: ghHeaders(),
        body: JSON.stringify({
          message: `Upload backup manifest ${day} (${uploaded} added or changed, ${deleted} removed)`,
          content: Buffer.from(JSON.stringify(manifest, null, 2) + '\n').toString('base64'),
          ...(remote?.sha ? { sha: remote.sha } : {}),
        }),
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 200);
        return { ok: false, file: UPLOAD_MANIFEST_PATH, message: `GitHub manifest upload returned ${res.status}. ${detail}` };
      }
    }

    if (uploaded === 0 && deleted === 0) {
      return {
        ok: true,
        file: UPLOAD_MANIFEST_PATH,
        size: totalBytes,
        files: totalFiles,
        uploaded: 0,
        deleted: 0,
        message: `Upload backup up to date: ${totalFiles} file${totalFiles === 1 ? '' : 's'}, no new changes.`,
      };
    }
    return {
      ok: true,
      file: UPLOAD_MANIFEST_PATH,
      size: totalBytes,
      files: totalFiles,
      uploaded,
      deleted,
      message: `Upload backup saved: ${uploaded} new or changed, ${deleted} removed, ${totalFiles} file${totalFiles === 1 ? '' : 's'} in total (${Math.round(totalBytes / 1024)} KB).`,
    };
  } catch (err: any) {
    return { ok: false, file: UPLOAD_MANIFEST_PATH, message: String(err?.message || 'Upload backup failed.').slice(0, 200) };
  }
}

export async function runFullBackup(reason = 'daily'): Promise<{
  ok: boolean;
  message: string;
  database: { ok: boolean; file?: string; size?: number; message: string };
  uploads: { ok: boolean; file?: string; size?: number; files?: number; uploaded?: number; deleted?: number; message: string };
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

    const base = contentsUrl(`backups/${fileName}`);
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
        await fetch(contentsUrl(`backups/${old.name}`), {
          method: 'DELETE',
          headers: ghHeaders(),
          body: JSON.stringify({ message: `Remove old backup ${old.date}`, sha: old.sha }),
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
      message: `Database backup saved: ${fileName} (${Math.round(gz.length / 1024)} KB).`,
    };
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
