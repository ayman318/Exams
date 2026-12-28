/* كاش الموقع: بيخلي الاختبار يشتغل من غير نت بعد أول زيارة */
const VERSION = 'srb-v14';

const CORE = [
  '/',
  '/index.html',
  '/questions.js',
  '/chat.js',
  '/ui.css',
  '/manifest.webmanifest',
  '/leaderboard',
  '/stats',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(VERSION).then(cache =>
      Promise.all(CORE.map(url => cache.add(new Request(url, { cache: 'reload' })).catch(() => {})))
    )
  );
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)));
    if (self.clients && self.clients.claim) await self.clients.claim();
  })());
});

async function networkFirst(req, fallback) {
  const cache = await caches.open(VERSION);
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    const hit = await cache.match(req);
    if (hit) return hit;
    if (fallback) {
      const fb = await cache.match(fallback);
      if (fb) return fb;
    }
    throw e;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
  return res;
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  // حالة الموقع والنبضة: شبكة بس، من غير كاش
  // (عشان مايتخزنش «الموقع متوقف» ويفضل ظاهر بعد ما يفتح)
  if (url.pathname === '/api/status' || url.pathname === '/api/presence') {
    event.respondWith(fetch(req).catch(() => new Response(
      JSON.stringify({ ok: false, error: 'offline' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )));
    return;
  }

  // الـ API: نجرب الشبكة الأول، ولو مفيش نت نرجع آخر نتيجة محفوظة
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirst(req, null).catch(() =>
      new Response(JSON.stringify({ ok: false, error: 'offline' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    ));
    return;
  }

  // صفحات: الشبكة الأول عشان التحديثات توصل، والكاش لو أوفلاين
  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req, '/').catch(async () => {
      const cache = await caches.open(VERSION);
      return (await cache.match('/index.html')) || Response.error();
    }));
    return;
  }

  event.respondWith(cacheFirst(req));
});
