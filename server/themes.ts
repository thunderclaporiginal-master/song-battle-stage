import { db, nowIso } from './db.ts';
import { HttpError } from './errors.ts';
import { centralWeekRange } from './time.ts';

// Weekly themes: one theme per Central week (Monday 00:00 Central).
// Themes never change voting rules, matching or prices. They only label a battle
// and give the winning creator that week's badge.

function cleanTitle(raw: unknown): string {
  const title = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (title.length < 2) throw new HttpError(400, 'Enter a theme title of 2 to 40 characters.');
  if (title.length > 40) throw new HttpError(400, 'Theme titles can be up to 40 characters.');
  return title;
}

function cleanDescription(raw: unknown): string {
  const desc = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (desc.length > 140) throw new HttpError(400, 'Theme descriptions can be up to 140 characters.');
  return desc;
}

function serialize(row: any, now: Date = new Date()): any {
  const week = centralWeekRange(now);
  return {
    key: row.week_start,
    title: row.title,
    description: row.description || '',
    weekStart: week.key === row.week_start ? week.startIso : row.week_start,
    weekEnd: week.key === row.week_start ? week.endIso : null,
    updatedAt: row.updated_at || row.created_at || null,
  };
}

export function getCurrentTheme(now: Date = new Date()): any | null {
  const week = centralWeekRange(now);
  const row = db.prepare('SELECT * FROM weekly_themes WHERE week_start = ?').get(week.key) as any;
  if (!row) return null;
  return {
    key: row.week_start,
    title: row.title,
    description: row.description || '',
    weekStart: week.startIso,
    weekEnd: week.endIso,
    updatedAt: row.updated_at || row.created_at || null,
  };
}

export function getWeeklyThemeForEntry(now: Date = new Date()): { key: string; title: string } | null {
  const theme = getCurrentTheme(now);
  return theme ? { key: theme.key, title: theme.title } : null;
}

export function listWeeklyThemes(limit = 12): any[] {
  const rows = db.prepare('SELECT * FROM weekly_themes ORDER BY week_start DESC LIMIT ?').all(Math.min(Math.max(limit, 1), 52)) as any[];
  return rows.map((r) => serialize(r));
}

// Admin sets the theme for the current week (or a given week key YYYY-MM-DD that starts a week).
export function setWeeklyTheme(input: any, adminId: number): any {
  const now = new Date();
  const title = cleanTitle(input?.title);
  const description = cleanDescription(input?.description);
  let weekKey = centralWeekRange(now).key;
  const wanted = typeof input?.weekKey === 'string' ? input.weekKey.trim() : '';
  if (wanted) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(wanted)) throw new HttpError(400, 'Week must look like 2026-12-28.');
    const d = new Date(`${wanted}T12:00:00Z`);
    if (!Number.isFinite(d.getTime()) || centralWeekRange(d).key !== wanted) {
      throw new HttpError(400, 'Pick a week that starts on Monday (Central Time).');
    }
    weekKey = wanted;
  }
  const nowText = nowIso();
  const existing = db.prepare('SELECT * FROM weekly_themes WHERE week_start = ?').get(weekKey) as any;
  if (existing) {
    db.prepare('UPDATE weekly_themes SET title = ?, description = ?, updated_at = ? WHERE week_start = ?').run(title, description, nowText, weekKey);
  } else {
    db.prepare('INSERT INTO weekly_themes (week_start, title, description, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      weekKey,
      title,
      description,
      adminId,
      nowText,
      nowText,
    );
  }
  return { theme: getCurrentTheme(), saved: { key: weekKey, title, description }, message: `Theme saved for the week of ${weekKey}: ${title}.` };
}

// Only the current week's theme can be tagged when entering a battle.
export function resolveBattleTheme(rawKey: unknown): { themeKey: string | null; themeTitle: string | null } {
  if (typeof rawKey !== 'string' || !rawKey.trim()) return { themeKey: null, themeTitle: null };
  const current = getCurrentTheme();
  if (!current || current.key !== rawKey.trim()) {
    throw new HttpError(409, 'That weekly theme has ended. Pick the current theme or enter without a theme.');
  }
  return { themeKey: current.key, themeTitle: current.title };
}
