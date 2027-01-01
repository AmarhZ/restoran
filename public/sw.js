// Service worker Warung Senja. Penanda versi di bawah diganti server dan berubah saat file situs berubah.
// Aturan: data pesanan (API) tidak pernah disimpan; hanya tampilan dasar. Tampilan admin (tanpa data) disimpan agar kasir bisa bekerja offline.
const VERSION = '__VERSION__';
const CACHE = 'ws-' + VERSION;
const SHELL = [
  '/', '/bayar.html', '/reservasi.html', '/js/reservasi.js', '/offline.html',
  '/css/site.css', '/css/shell.css', '/css/bold.css', '/css/bento.css',
  '/js/app.js', '/js/theme.js', '/js/bayar.js', '/js/pwa.js', '/js/assist.js', '/js/bg.js', '/js/i18n.js',
  '/admin/', '/admin/admin.css', '/admin/bento.css', '/admin/admin.js', '/admin/akun.js', '/admin/ops.js', '/admin/resv.js', '/admin/cloud.js', '/admin/offline.js', '/admin/pos.js',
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
  if (p === '/sw.js' || (p.startsWith('/api/') && !p.startsWith('/api/media/'))) return;

  // Tampilan admin (HTML, JS, CSS; tanpa data) disimpan supaya kasir bisa memuat ulang saat offline.
  // Data tetap hanya lewat API yang butuh masuk. Layar dapur tidak ikut disimpan.
  if (p === '/admin' || p.startsWith('/admin/')) {
    if (p.includes('dapur')) return;
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      try {
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone()).catch(() => {});
        return res;
      } catch {
        return (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await c.match('/admin/') : null) || Response.error();
      }
    })());
    return;
  }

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

// ---- Notifikasi push ----
// Ping dari server kosong; teksnya diambil dari server berdasarkan langganan perangkat ini.
// Bila halaman pesanan sedang terbuka dan terlihat, notifikasi dilewati karena halamannya sudah berubah sendiri.
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (wins.some(w => w.visibilityState === 'visible' && w.focused)) return;
    let msg = { title: 'Warung Senja', body: 'Ada pembaruan untuk pesananmu.', url: '/', tag: 'pesanan' };
    try {
      const sub = await self.registration.pushManager.getSubscription();
      if (sub) {
        const r = await fetch('/api/push/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        if (r.ok) msg = { ...msg, ...(await r.json()) };
      }
    } catch { /* offline: pakai teks umum */ }
    await self.registration.showNotification(msg.title, { body: msg.body, tag: msg.tag, renotify: true, icon: '/img/icon-192.png', badge: '/img/icon-192.png', data: { url: msg.url } });
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const same = wins.find(w => new URL(w.url).pathname + new URL(w.url).search === url);
    if (same) return same.focus();
    if (wins[0] && 'navigate' in wins[0]) { try { await wins[0].navigate(url); return wins[0].focus(); } catch { /* buka jendela baru */ } }
    return self.clients.openWindow(url);
  })());
});
