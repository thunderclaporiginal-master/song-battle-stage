/* Song Battle Stage service worker: phone notices for live battles and room nights,
   plus a cached app shell so the app paints at once when it launches from the
   home screen. Android keeps its launch splash (mic icon) up until the first
   paint, so a fast shell means the splash disappears right away.

   - Page loads: serve the cached shell at once, then refresh it in the background.
     The refreshed page and its new script/style files are cached for the next launch.
   - Hashed script/style files: cache first (their names change on every build).
   - API calls, uploads, and server redirect links (/s sponsor links, /r share links):
     never intercepted, so the server can redirect them or send the file.
*/

const VERSION = 'v12';
const SHELL_CACHE = `sbs-shell-${VERSION}`;
const ASSET_CACHE = `sbs-assets-${VERSION}`;
const SHELL_KEY = '/__app-shell';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== ASSET_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Store any /assets/ files that the fresh page refers to, so the next launch
// has a complete set for the new build.
async function warmAssets(html) {
  const urls = new Set();
  const re = /(?:src|href)="(\/assets\/[^"]+)"/g;
  let m;
  while ((m = re.exec(html))) urls.add(m[1]);
  const cache = await caches.open(ASSET_CACHE);
  await Promise.all(
    [...urls].map(async (url) => {
      try {
        if (await cache.match(url)) return;
        const res = await fetch(url, { cache: 'no-cache' });
        if (res.ok) await cache.put(url, res);
      } catch {
        // The next page load will fetch this file from the network.
      }
    }),
  );
}

async function refreshShell() {
  try {
    const res = await fetch('/?source=pwa', { cache: 'no-cache' });
    if (!res.ok) return;
    const html = await res.clone().text();
    const cache = await caches.open(SHELL_CACHE);
    // Store under the shell key so every route (/, /battle/1, ...) gets it.
    const headers = new Headers(res.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    await cache.put(SHELL_KEY, new Response(html, { status: 200, headers }));
    await warmAssets(html);
  } catch {
    // Keep the old shell if the network is down.
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) return;
  // Server redirect links and share files must reach the server, never the cached app shell.
  // Without this, /s/1 and /r/CODE open the app and show the 404 page instead of redirecting.
  if (
    url.pathname.startsWith('/s/') ||
    url.pathname.startsWith('/r/') ||
    url.pathname.startsWith('/share/') ||
    url.pathname.startsWith('/socket.io/')
  ) {
    return;
  }

  // Page loads: cached shell at once, refresh in the background.
  if (req.mode === 'navigate') {
    // Start the refresh now so its promise is tied to this event.
    event.waitUntil(refreshShell());
    event.respondWith(
      (async () => {
        const cached = await caches.match(SHELL_KEY);
        if (cached) return cached;
        try {
          return await fetch(req);
        } catch {
          return new Response('You are offline. Check your connection and try again.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        }
      })(),
    );
    return;
  }

  // Hashed app files: cache first, then network.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSET_CACHE);
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      })(),
    );
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (err) {
    data = { title: 'Song Battle Stage', body: event.data ? event.data.text() : 'Something is live on stage.' };
  }
  const title = data.title || 'Song Battle Stage';
  const options = {
    body: data.body || 'Something is live on stage. Tap to listen and vote.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.kind ? `sbs-${data.kind}` : 'sbs-notice',
    renotify: true,
    data: { link: data.link || '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          client.navigate(link).catch(() => {});
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(link);
      return null;
    }),
  );
});
