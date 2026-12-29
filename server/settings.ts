import { db, nowIso } from './db.ts';
import { HttpError } from './errors.ts';

// Small key/value site settings kept in app_settings.
export function getAppSetting(key: string): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as any;
  return row?.value ?? '';
}

export function setAppSetting(key: string, value: string): void {
  db.prepare(
    'INSERT INTO app_settings (key, value, created_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value, nowIso());
}

// DMCA designated agent details. They are filled in by the site owner in Admin
// and shown on the public Copyright page. Nothing is invented here.
const DMCA_NAME = 'dmca_agent_name';
const DMCA_ADDRESS = 'dmca_agent_address';
const DMCA_PHONE = 'dmca_agent_phone';
const DMCA_EMAIL = 'dmca_agent_email';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function getCopyrightAgent(): { name: string; address: string; phone: string; email: string; configured: boolean } {
  const agent = {
    name: getAppSetting(DMCA_NAME),
    address: getAppSetting(DMCA_ADDRESS),
    phone: getAppSetting(DMCA_PHONE),
    email: getAppSetting(DMCA_EMAIL),
  };
  const configured = !!(agent.name && agent.address && agent.phone && agent.email);
  return { ...agent, configured };
}

export function setCopyrightAgent(input: any): any {
  const name = String(input?.name ?? '').trim();
  const address = String(input?.address ?? '').trim();
  const phone = String(input?.phone ?? '').trim();
  const email = String(input?.email ?? '').trim().toLowerCase();
  if (name.length > 120) throw new HttpError(400, 'Agent name must be 120 characters or less.');
  if (address.length > 300) throw new HttpError(400, 'Agent mailing address must be 300 characters or less.');
  if (phone.length > 40) throw new HttpError(400, 'Agent phone number must be 40 characters or less.');
  if (phone && !/^[0-9+().\-\s]+$/.test(phone)) throw new HttpError(400, 'Enter a phone number using digits and normal phone symbols only.');
  if (email.length > 120) throw new HttpError(400, 'Agent e-mail must be 120 characters or less.');
  if (email && !EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid agent e-mail address.');
  setAppSetting(DMCA_NAME, name);
  setAppSetting(DMCA_ADDRESS, address);
  setAppSetting(DMCA_PHONE, phone);
  setAppSetting(DMCA_EMAIL, email);
  const agent = getCopyrightAgent();
  return {
    agent,
    message: agent.configured
      ? 'Copyright agent details saved. They now show on the Copyright page.'
      : 'Copyright agent details saved. Add all four details so the Copyright page can show the full agent contact.',
  };
}
