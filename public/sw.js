// Service worker Warung Senja. Penanda versi di bawah diganti server dan berubah saat file situs berubah.
// Aturan: data pesanan (API) dan halaman admin tidak pernah disimpan; hanya tampilan dasar.
const VERSION = '__VERSION__';
const CACHE = 'ws-' + VERSION;
const SHELL = [
  '/', '/bayar.html', '/offline.html',
  '/css/site.css', '/css/shell.css', '/css/bold.css',
  '/js/app.js', '/js/bayar.js', '/js/pwa.js',
  '/vendor/qrcode.min.js', '/vendor/confetti.min.js',
  '/img/mark.svg', '/img/icon-192.png'
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map(u => c.add(u).catch(() => { /* satu file gagal tidak membatalkan pemasangan */ })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('ws-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // font dan lainnya: biarkan browser
  const p = url.pathname;
  if (p === '/sw.js' || p.startsWith('/admin') || (p.startsWith('/api/') && !p.startsWith('/api/media/'))) return;

  // Halaman: ambil yang terbaru dari jaringan; saat offline pakai salinan terakhir.
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) { const c = await caches.open(CACHE); c.put(req, res.clone()).catch(() => {}); }
        return res;
      } catch {
        return (await caches.match(req, { ignoreSearch: true })) || (await caches.match('/offline.html')) || Response.error();
      }
    })());
    return;
  }

  // Gambar menu: id tidak berubah, jadi salinan cache selalu benar.
  if (p.startsWith('/api/media/')) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) { const c = await caches.open(CACHE); c.put(req, res.clone()).catch(() => {}); }
      return res;
    })());
    return;
  }

  // File tampilan: tampilkan salinan cache dulu, lalu segarkan di belakang layar.
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req);
    const net = fetch(req).then(res => { if (res.ok) c.put(req, res.clone()).catch(() => {}); return res; }).catch(() => null);
    return hit || (await net) || Response.error();
  })());
});
