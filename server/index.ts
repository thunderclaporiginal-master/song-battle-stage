import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { Server } from 'socket.io';
import { PORT, ROOT, UPLOAD_DIR, IS_PROD, ADMIN_EMAIL } from './config.ts';
import { db } from './db.ts';
import { api } from './routes.ts';
import { attachSocket } from './socket.ts';
import { HttpError } from './errors.ts';
import { setBroadcaster } from './bus.ts';
import { finalizeExpiredBattles } from './engine.ts';
import { ensureDailyChampions, notifyBattleStarting, runMatchmakingQueue } from './matchmaking.ts';
import { expireChallenges } from './social.ts';
import { runMoneyClock } from './money.ts';
import { recordShareClick, getShareLinkByCode } from './share.ts';
import { recordSponsorClick, runStage4Clock } from './stage4.ts';
import { buildShareCardData, catchUpRecentBattleClips, getClipMeta, isPreviewBot, renderShareCard, renderShareClip, renderSharePreviewHtml } from './sharecards.ts';
import { runStage5Clock } from './stage5.ts';
import { runDailyBackupIfDue } from './backup.ts';
import { stripeWebhookHandler } from './checkout.ts';
import { pageMeta, isKnownPath, SITE_ORIGIN, SITE_NAME, DEFAULT_DESCRIPTION } from '../shared/meta.ts';
import { markStageTick } from './heartbeat.ts';

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, credentials: true },
  serveClient: false,
});

setBroadcaster((event, payload, room) => {
  if (room) io.to(room).emit(event, payload);
  else io.emit(event, payload);
});

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Security headers for every response. HSTS is sent only in production.
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
  );
  if (IS_PROD) res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  next();
});
// Stripe webhook needs the raw body for signature checks, so mount it before the JSON parser.
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), stripeWebhookHandler);
app.use(express.json({ limit: '1mb' }));

app.use(
  '/uploads',
  express.static(UPLOAD_DIR, {
    fallthrough: false,
    maxAge: IS_PROD ? '7d' : 0,
    setHeaders: (res) => {
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  }),
);

// Tracked share links: count the click, then send the visitor to the page.
// Social apps and chat apps get a small preview page with the share card, so the link shows a picture.
app.get('/r/:code', (req, res) => {
  const code = String(req.params.code || '');
  const link = getShareLinkByCode(code);
  const ua = String(req.get('user-agent') || '');
  if (link && isPreviewBot(ua)) {
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
    const origin = `${proto}://${req.get('host')}`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(renderSharePreviewHtml(link, origin));
    return;
  }
  const path = recordShareClick(code);
  if (!path) {
    res.redirect(302, '/');
    return;
  }
  res.redirect(302, path);
});

// Stage 5: public share card (1200x630 PNG) and short clip (720x1280 MP4).
app.get('/share/card/:type/:id.png', (req, res) => {
  try {
    const type = String(req.params.type || '');
    const id = Number(req.params.id);
    const origin = `${(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim()}://${req.get('host')}`;
    const png = renderShareCard(type, id, origin);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(png);
  } catch (err: any) {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    console.error('Share card failed:', err);
    res.status(500).json({ error: 'Could not make the share card right now. Try again.' });
  }
});

app.get('/share/clip/:type/:id/ready', (req, res) => {
  try {
    const type = String(req.params.type || '');
    const id = Number(req.params.id);
    const origin = `${(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim()}://${req.get('host')}`;
    res.setHeader('Cache-Control', 'no-store');
    res.json(getClipMeta(type, id, origin));
  } catch (err: any) {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Could not check the clip right now.' });
  }
});

app.get('/share/clip/:type/:id.mp4', async (req, res) => {
  try {
    const type = String(req.params.type || '');
    const id = Number(req.params.id);
    const origin = `${(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim()}://${req.get('host')}`;
    const clip = await renderShareClip(type, id, origin);
    const size = fs.statSync(clip.file).size;
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', String(size));
    res.setHeader('Content-Disposition', `inline; filename="song-face-off-${type}-${id}.mp4"`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=300');
    fs.createReadStream(clip.file).pipe(res);
  } catch (err: any) {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    console.error('Share clip failed:', err);
    res.status(500).json({ error: 'Could not make the clip right now. Try again.' });
  }
});

// Sponsor links: count the click, then send the visitor to the sponsor page or site.
app.get('/s/:id', (req, res) => {
  const target = recordSponsorClick(Number(req.params.id));
  res.redirect(302, target);
});

// Old or typed sponsor address without the "s": send it to the sponsor page.
app.get('/sponsor', (_req, res) => {
  res.redirect(301, '/sponsors');
});

// Old rule links from an earlier menu: send them to the rules page.
app.get(['/community', '/community-rules', '/chat-rules'], (_req, res) => {
  res.redirect(301, '/rules');
});

app.use('/api', api);

// Public sitemap: /pricing and every public song page. Host-only /stage is left out.
const SITEMAP_PAGES: Array<{ path: string; changefreq: string; priority: string }> = [
  { path: '/', changefreq: 'daily', priority: '1.0' },
  { path: '/how-it-works', changefreq: 'monthly', priority: '0.8' },
  { path: '/rules', changefreq: 'monthly', priority: '0.8' },
  { path: '/tournaments', changefreq: 'daily', priority: '0.8' },
  { path: '/genres', changefreq: 'weekly', priority: '0.7' },
  { path: '/leaderboards', changefreq: 'daily', priority: '0.6' },
  { path: '/tonight', changefreq: 'daily', priority: '0.7' },
  { path: '/pricing', changefreq: 'monthly', priority: '0.7' },
  { path: '/pro', changefreq: 'monthly', priority: '0.7' },
  { path: '/fan-pass', changefreq: 'monthly', priority: '0.7' },
  { path: '/rooms', changefreq: 'monthly', priority: '0.6' },
  { path: '/sponsors', changefreq: 'monthly', priority: '0.6' },
  { path: '/store', changefreq: 'monthly', priority: '0.5' },
  { path: '/terms', changefreq: 'yearly', priority: '0.3' },
  { path: '/privacy', changefreq: 'yearly', priority: '0.3' },
  { path: '/refunds', changefreq: 'yearly', priority: '0.3' },
  { path: '/contest-rules', changefreq: 'yearly', priority: '0.3' },
  { path: '/copyright', changefreq: 'yearly', priority: '0.3' },
];

app.get('/sitemap.xml', (_req, res) => {
  const songs = db.prepare("SELECT id FROM songs WHERE status = 'active' ORDER BY id").all() as Array<{ id: number }>;
  const rows = [
    ...SITEMAP_PAGES.map((p) => `<url><loc>${SITE_ORIGIN}${p.path}</loc><changefreq>${p.changefreq}</changefreq><priority>${p.priority}</priority></url>`),
    ...songs.map((s) => `<url><loc>${SITE_ORIGIN}/song/${s.id}</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>`),
  ];
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ${rows.join('\n  ')}\n</urlset>\n`);
});

const distDir = path.join(ROOT, 'dist');
const indexFile = path.join(distDir, 'index.html');
if (fs.existsSync(indexFile)) {
  app.use(
    express.static(distDir, {
      maxAge: IS_PROD ? '1h' : 0,
      index: false,
      setHeaders: (res, filePath) => {
        // Files under /assets/ have a hash in the name, so they can cache for a year. The name changes with the code.
        if (filePath.split(path.sep).join('/').includes('/assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
        // The app shell and service worker must refresh so phones get new builds.
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-store');
        if (filePath.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache');
        // The app file list (manifest) must refresh so phones pick up new names and icons.
        if (filePath.endsWith('manifest.webmanifest')) res.setHeader('Cache-Control', 'no-cache');
      },
    }),
  );
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads') || req.path.startsWith('/socket.io')) return next();
    res.setHeader('Cache-Control', 'no-store');
    // A real 404 for unknown addresses, so search engines do not index junk pages.
    const known = isKnownPath(req.path);
    // Put the page title, description, canonical link, and sharing tags into the HTML
    // before it reaches the browser or a link-preview bot.
    const cleanPath = req.path === '/' ? '/' : req.path.replace(/\/+$/, '');
    let meta = pageMeta(req.path);
    // Song and creator pages get their own preview title and card image. Song previews use
    // the same blind-battle check as share cards, so a live battle never leaks the creator.
    const songMatch = /^\/song\/(\d+)$/.exec(cleanPath);
    const profileMatch = /^\/u\/(\d+)$/.exec(cleanPath);
    if (songMatch || profileMatch) {
      try {
        const kind = songMatch ? 'song' : 'profile';
        const id = Number((songMatch || profileMatch)![1]);
        const card = buildShareCardData(kind, id);
        meta = { title: card.previewTitle, description: card.previewDescription, image: `/share/card/${kind}/${id}.png` };
      } catch {
        // Keep the static page metadata when the page has no public preview.
      }
    }
    const url = `${SITE_ORIGIN}${cleanPath}`;
    const image = meta.image.startsWith('http') ? meta.image : `${SITE_ORIGIN}${meta.image}`;
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const tags = [
      `<title>${esc(meta.title)}</title>`,
      `<meta name="description" content="${esc(meta.description)}" />`,
      meta.noindex ? '<meta name="robots" content="noindex" />' : '',
      `<link rel="canonical" href="${esc(url)}" />`,
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="Song Face-Off" />`,
      `<meta property="og:title" content="${esc(meta.title)}" />`,
      `<meta property="og:description" content="${esc(meta.description)}" />`,
      `<meta property="og:url" content="${esc(url)}" />`,
      `<meta property="og:image" content="${esc(image)}" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta property="og:image:alt" content="Song Face-Off. Two songs. One winner. Drop your track, listen, vote." />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:title" content="${esc(meta.title)}" />`,
      `<meta name="twitter:description" content="${esc(meta.description)}" />`,
      `<meta name="twitter:image" content="${esc(image)}" />`,
      `<script type="application/ld+json">${structuredData()}</script>`,
    ]
      .filter(Boolean)
      .join('\n    ');
    const html = fs.readFileSync(indexFile, 'utf8').replace(/<!--META_START-->[\s\S]*?<!--META_END-->/, `<!--META_START-->\n    ${tags}\n    <!--META_END-->`);
    res.status(known ? 200 : 404).type('html').send(html);
  });
} else {
  app.get('/', (_req, res) => {
    res.status(200).send('Song Face-Off API is running. Build the client with "npm run build".');
  });
}

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent) return;
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
    return;
  }
  if (err instanceof multer.MulterError) {
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'File is too large. Audio can be up to 20 MB and covers up to 3 MB.'
        : `Upload failed: ${err.message}`;
    res.status(400).json({ error: message });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON body.' });
    return;
  }
  if (err?.status === 404) {
    res.status(404).json({ error: 'File not found.' });
    return;
  }
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Something went wrong on the stage. Try again.' });
});

attachSocket(io);

// The automated stage clock: finalizes battles, runs matchmaking, crowns daily genres,
// sends battle-start notices, and expires old challenges.
function structuredData(): string {
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${SITE_ORIGIN}/#website`,
        name: SITE_NAME,
        url: `${SITE_ORIGIN}/`,
        description: DEFAULT_DESCRIPTION,
      },
      {
        '@type': 'Organization',
        '@id': `${SITE_ORIGIN}/#organization`,
        name: SITE_NAME,
        url: `${SITE_ORIGIN}/`,
        logo: `${SITE_ORIGIN}/icons/icon-512.png`,
      },
    ],
  };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

setInterval(() => {
  try {
    markStageTick();
    finalizeExpiredBattles();
    runMatchmakingQueue();
    if (!process.env.SBS_DISABLE_DAILY) ensureDailyChampions();
    notifyBattleStarting();
    expireChallenges();
    runMoneyClock();
    runStage4Clock();
    runStage5Clock();
  } catch (err) {
    console.error('Stage clock error:', err);
  }
}, 2000);

// Story clip catch-up: build a missing clip for a recently finished battle, one at a time.
const clipCatchUpTick = () => {
  catchUpRecentBattleClips().catch((err) => console.error('Clip catch-up error:', err));
};
setTimeout(clipCatchUpTick, 15_000);
setInterval(clipCatchUpTick, 45_000);

// Daily database backup: check every 30 minutes; it runs once per UTC day.
// A first check runs soon after the server starts, in case the day rolled over.
const backupTick = () => {
  runDailyBackupIfDue().catch((err) => console.error('Backup tick error:', err));
};
setTimeout(backupTick, 20_000);
setInterval(backupTick, 30 * 60_000);

// If an admin email is set and that user already exists (for example after a restart), make sure it has the admin role.
if (ADMIN_EMAIL) {
  const changed = db
    .prepare("UPDATE users SET role = 'admin' WHERE lower(email) = ? AND role <> 'admin'")
    .run(ADMIN_EMAIL);
  if (changed.changes) console.log('Admin role set for the account with SBS_ADMIN_EMAIL.');
}

server.listen(PORT, '0.0.0.0', () => {
  const users = (db.prepare('SELECT COUNT(*) AS c FROM users').get() as any).c;
  console.log(`Song Face-Off server running on http://localhost:${PORT} (${users} accounts)`);
});
