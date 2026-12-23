import { HttpError } from './errors.ts';

// Age rules: anyone 13 or older can use the site. Only adults (18+) can buy, sell, or earn.
export const MIN_AGE_TO_JOIN = 13;
export const MIN_AGE_FOR_MONEY = 18;

export function parseBirthdate(value: unknown): string | null {
  const text = String(value || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  if (date.getTime() > Date.now()) return null;
  return text;
}

export function ageFromBirthdate(birthdate: string | null | undefined, now: Date = new Date()): number | null {
  if (!birthdate) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthdate);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  let age = now.getUTCFullYear() - year;
  const beforeBirthday =
    now.getUTCMonth() + 1 < month || (now.getUTCMonth() + 1 === month && now.getUTCDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}

// Old accounts made before birth dates were collected have no birthdate. They are not blocked.
export function isUnder18(user: { birthdate?: string | null } | null | undefined): boolean {
  const age = ageFromBirthdate(user?.birthdate);
  return age !== null && age < MIN_AGE_FOR_MONEY;
}

export function requireAdult(user: { birthdate?: string | null } | null | undefined): void {
  if (isUnder18(user)) {
    throw new HttpError(403, 'You must be 18 or older to buy, sell, or earn on Song Face-Off.');
  }
}
