// Stage 5: installable web app and phone notices helpers.

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let installEvent: InstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

export function initPwa(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e as InstallPromptEvent;
    installListeners.forEach((fn) => fn());
  });
  window.addEventListener('appinstalled', () => {
    installEvent = null;
    installListeners.forEach((fn) => fn());
  });
  if ('serviceWorker' in navigator) {
    // When a new service worker takes over an open page, reload once so the
    // page shows the new build at once and never stays on an old cached one.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      window.location.reload();
    });
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => reg.update().catch(() => {}))
        .catch(() => {
          // Notices need the service worker; the rest of the app works without it.
        });
    });
  }
}

export function canInstall(): boolean {
  return !!installEvent;
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const iosStandalone = (navigator as any).standalone === true;
  return window.matchMedia('(display-mode: standalone)').matches || iosStandalone;
}

export function onInstallChange(fn: () => void): () => void {
  installListeners.add(fn);
  return () => installListeners.delete(fn);
}

export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!installEvent) return 'unavailable';
  const ev = installEvent;
  await ev.prompt();
  const choice = await ev.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
  installEvent = null;
  installListeners.forEach((fn) => fn());
  return choice.outcome;
}

function urlBase64ToArrayBuffer(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return buffer;
}

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export type PushState = 'unsupported' | 'default' | 'granted' | 'denied';

export async function getPushState(): Promise<{ supported: boolean; permission: PushState; subscribed: boolean; endpoint: string }> {
  if (!pushSupported()) return { supported: false, permission: 'unsupported', subscribed: false, endpoint: '' };
  const permission = (Notification.permission as PushState) || 'default';
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return { supported: true, permission, subscribed: !!sub, endpoint: sub?.endpoint || '' };
  } catch {
    return { supported: true, permission, subscribed: false, endpoint: '' };
  }
}

// Ask the browser for notice permission and link this device to the account.
export async function enablePushNotices(vapidPublicKey: string): Promise<{ ok: boolean; endpoint: string; message: string }> {
  if (!pushSupported()) {
    return { ok: false, endpoint: '', message: 'This browser does not support phone notices. On iPhone, add the app to your home screen first, then turn notices on.' };
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { ok: false, endpoint: '', message: 'Notices are blocked. Allow notices in your browser settings for this site, then try again.' };
  }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToArrayBuffer(vapidPublicKey),
    });
  }
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  const token = localStorage.getItem('sbs_token');
  const res = await fetch('/api/notices/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ subscription: { endpoint: json.endpoint, keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth } } }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, endpoint: sub.endpoint, message: data?.error || 'Could not turn on notices for this device.' };
  return { ok: true, endpoint: sub.endpoint, message: 'Phone notices are on for this device.' };
}

export async function disablePushNotices(): Promise<{ ok: boolean; message: string }> {
  if (!pushSupported()) return { ok: true, message: 'Phone notices are off.' };
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    const endpoint = sub?.endpoint || '';
    if (sub) await sub.unsubscribe();
    const token = localStorage.getItem('sbs_token');
    await fetch('/api/notices/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ endpoint }),
    });
    return { ok: true, message: 'Phone notices are off for this device.' };
  } catch {
    return { ok: false, message: 'Could not turn off notices on this device. Try again.' };
  }
}
