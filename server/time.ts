// Central time helpers. Song Face-Off weeks and quiet hours use America/Chicago
// (Central Time), including daylight saving changes.

const TZ = 'America/Chicago';

function partsInZone(date: Date): Record<string, number> {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const out: Record<string, number> = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  if (out.hour === 24) out.hour = 0;
  return out;
}

function offsetMs(date: Date): number {
  const p = partsInZone(date);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

// Monday 00:00 Central Time for the week that holds `date`.
export function centralWeekStart(date: Date = new Date()): Date {
  const p = partsInZone(date);
  const localMidnightUtc = Date.UTC(p.year, p.month - 1, p.day);
  const dow = new Date(localMidnightUtc).getUTCDay();
  const daysSinceMonday = (dow + 6) % 7;
  const mondayLocal = Date.UTC(p.year, p.month - 1, p.day - daysSinceMonday);
  const guess = new Date(mondayLocal - offsetMs(date));
  // Use the offset at the Monday midnight itself so a week that starts on a DST change stays exact.
  return new Date(mondayLocal - offsetMs(guess));
}

export function centralWeekRange(date: Date = new Date()): { key: string; start: Date; end: Date; startIso: string; endIso: string } {
  const start = centralWeekStart(date);
  const end = new Date(start.getTime() + 7 * 86400_000);
  const p = partsInZone(start);
  return {
    key: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    start,
    end,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

export function previousCentralWeekRange(date: Date = new Date()): { key: string; startIso: string; endIso: string } {
  const cur = centralWeekStart(date);
  const prevRef = new Date(cur.getTime() - 3600_000);
  const prev = centralWeekRange(prevRef);
  return { key: prev.key, startIso: prev.startIso, endIso: prev.endIso };
}

export function centralHour(date: Date = new Date()): number {
  return partsInZone(date).hour;
}

// No battle alerts between 10 PM and 8 AM Central.
export function isCentralQuietHours(date: Date = new Date()): boolean {
  const h = centralHour(date);
  return h >= 22 || h < 8;
}
