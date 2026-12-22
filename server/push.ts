import crypto from 'node:crypto';
import { db, nowIso } from './db.ts';

// Stage 5: Web Push for phone notices. This uses the standard Web Push protocol
// (VAPID + aes128gcm, RFC 8030 / 8291 / 8292) with Node crypto only.
// A browser subscribes with the public key below, and the server sends an
// encrypted notice to the push service. No third-party push account is needed.

type StoredKeys = { publicKey: string; privateKey: string };

function b64url(buffer: Buffer | ArrayBuffer | Uint8Array): string {
  return Buffer.from(buffer as any).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text: string): Buffer {
  const pad = text.length % 4 === 0 ? '' : '='.repeat(4 - (text.length % 4));
  return Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

function settingGet(key: string): string | null {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as any;
  return row ? String(row.value) : null;
}

function settingSet(key: string, value: string): void {
  db.prepare('INSERT INTO app_settings (key, value, created_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value, nowIso());
}

let cachedKeys: StoredKeys | null = null;

// VAPID keys come from env when set. Otherwise the server makes one key pair
// the first time and keeps it in the database, so notices keep working after a restart.
export function vapidKeys(): StoredKeys {
  if (cachedKeys) return cachedKeys;
  const envPublic = process.env.SBS_VAPID_PUBLIC_KEY || '';
  const envPrivate = process.env.SBS_VAPID_PRIVATE_KEY || '';
  if (envPublic && envPrivate) {
    cachedKeys = { publicKey: envPublic, privateKey: envPrivate };
    return cachedKeys;
  }
  const stored = settingGet('vapid_keys');
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as StoredKeys;
      if (parsed.publicKey && parsed.privateKey) {
        cachedKeys = parsed;
        return cachedKeys;
      }
    } catch {
      // Make a new pair below.
    }
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pubDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const pubRaw = pubDer.subarray(pubDer.length - 65);
  const privJwk = privateKey.export({ format: 'jwk' }) as { d?: string };
  const keys: StoredKeys = { publicKey: b64url(pubRaw), privateKey: String(privJwk.d || '') };
  settingSet('vapid_keys', JSON.stringify(keys));
  cachedKeys = keys;
  return keys;
}

function privateKeyObject(): crypto.KeyObject {
  const { privateKey } = vapidKeys();
  return crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d: privateKey, x: b64url(fromB64url(vapidKeys().publicKey).subarray(1, 33)), y: b64url(fromB64url(vapidKeys().publicKey).subarray(33, 65)) },
    format: 'jwk',
  });
}

function vapidJwt(audience: string): string {
  const { publicKey, privateKey } = vapidKeys();
  void publicKey;
  const header = b64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const subject = process.env.SBS_VAPID_SUBJECT || 'mailto:notices@songbattlestage.test';
  const payload = b64url(
    Buffer.from(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: subject,
      }),
    ),
  );
  const unsigned = `${header}.${payload}`;
  const sig = crypto.sign('sha256', Buffer.from(unsigned), { key: privateKeyObject(), dsaEncoding: 'ieee-p1363' });
  void privateKey;
  return `${unsigned}.${b64url(sig)}`;
}

export interface PushSubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// Encrypt a notice for one browser subscription (RFC 8291, aes128gcm).
export function encryptPushPayload(subscription: PushSubscriptionKeys, plaintext: string | Buffer): Buffer {
  const uaPublic = fromB64url(subscription.p256dh);
  const authSecret = fromB64url(subscription.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error('Bad push subscription key.');
  if (authSecret.length !== 16) throw new Error('Bad push subscription auth secret.');

  const eph = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const asPublicDer = eph.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const asPublic = asPublicDer.subarray(asPublicDer.length - 65);
  const ephPrivate = crypto.createPrivateKey({ key: eph.privateKey.export({ format: 'jwk' }) as any, format: 'jwk' });

  const uaKey = crypto.createPublicKey({
    key: { kty: 'EC', crv: 'P-256', x: b64url(uaPublic.subarray(1, 33)), y: b64url(uaPublic.subarray(33, 65)) },
    format: 'jwk',
  });
  const shared = crypto.diffieHellman({ privateKey: ephPrivate, publicKey: uaKey });

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12));

  const body = Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(plaintext, 'utf8');
  // 0x02 marks the last record in aes128gcm.
  const data = Buffer.concat([body, Buffer.from([0x02])]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const encrypted = Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(16 + 4 + 1 + 65);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(65, 20);
  asPublic.copy(header, 21);
  return Buffer.concat([header, encrypted]);
}

// Send one notice to one subscription. Returns 'ok', 'gone' (subscription is dead), or 'fail'.
export async function sendPushToSubscription(subscription: PushSubscriptionKeys, payload: any, ttlSeconds = 3600): Promise<'ok' | 'gone' | 'fail'> {
  let endpointUrl: URL;
  try {
    endpointUrl = new URL(subscription.endpoint);
  } catch {
    return 'gone';
  }
  try {
    const body = encryptPushPayload(subscription, JSON.stringify(payload));
    const jwt = vapidJwt(endpointUrl.origin);
    const res = await fetch(subscription.endpoint, {
      method: 'POST',
      headers: {
        TTL: String(ttlSeconds),
        Urgency: payload?.urgency === 'high' ? 'high' : 'normal',
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        Authorization: `vapid t=${jwt}, k=${vapidKeys().publicKey}`,
      },
      body,
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 200 || res.status === 201 || res.status === 202) return 'ok';
    if (res.status === 404 || res.status === 410) return 'gone';
    return 'fail';
  } catch {
    return 'fail';
  }
}

// ---------------------------------------------------------------------------
// Subscription storage
// ---------------------------------------------------------------------------
export function savePushSubscription(userId: number, input: any, userAgent = ''): any {
  const endpoint = String(input?.endpoint || '').trim();
  const p256dh = String(input?.keys?.p256dh || '').trim();
  const auth = String(input?.keys?.auth || '').trim();
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1500) {
    throw new Error('Push subscription endpoint is not valid.');
  }
  try {
    const raw = fromB64url(p256dh);
    if (raw.length !== 65 || raw[0] !== 0x04) throw new Error('bad key');
    if (fromB64url(auth).length !== 16) throw new Error('bad auth');
  } catch {
    throw new Error('Push subscription keys are not valid.');
  }
  const now = nowIso();
  db.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent, created_at, fail_count)
     VALUES (?, ?, ?, ?, ?, ?, 0)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent, fail_count = 0`,
  ).run(userId, endpoint, p256dh, auth, String(userAgent || '').slice(0, 300), now);
  const count = (db.prepare('SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ?').get(userId) as any).c;
  return { subscribed: true, devices: count };
}

export function removePushSubscription(userId: number, endpointRaw: unknown): { subscribed: boolean; devices: number } {
  const endpoint = String(endpointRaw || '').trim();
  if (endpoint) {
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(userId, endpoint);
  } else {
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(userId);
  }
  const count = (db.prepare('SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ?').get(userId) as any).c;
  return { subscribed: count > 0, devices: count };
}

export function countPushDevices(userId: number): number {
  return (db.prepare('SELECT COUNT(*) AS c FROM push_subscriptions WHERE user_id = ?').get(userId) as any).c || 0;
}

// Send a notice to every device of one user. Dead subscriptions are removed.
export async function sendPushToUser(userId: number, payload: { title: string; body: string; link?: string; kind?: string }): Promise<number> {
  const user = db.prepare('SELECT id, suspended, notify_push FROM users WHERE id = ?').get(userId) as any;
  if (!user || user.suspended || !user.notify_push) return 0;
  const subs = db.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?').all(userId) as any[];
  let delivered = 0;
  for (const s of subs) {
    const result = await sendPushToSubscription({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, payload);
    if (result === 'ok') {
      delivered += 1;
      db.prepare('UPDATE push_subscriptions SET last_ok_at = ?, fail_count = 0 WHERE id = ?').run(nowIso(), s.id);
    } else if (result === 'gone') {
      db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(s.id);
    } else {
      db.prepare('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?').run(s.id);
      if ((s.fail_count || 0) + 1 >= 10) db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(s.id);
    }
  }
  return delivered;
}
