'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { startServer, cleanup } = require('./helpers');

let s, token, mock, hits = [], mockStatus = 201, pubKey;
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await wait(40); } return null; };

before(async () => {
  // Layanan push palsu: mencatat setiap ping yang diterima server.
  mock = http.createServer((req, res) => { hits.push({ url: req.url, headers: req.headers, method: req.method }); res.statusCode = mockStatus; res.end(); });
  await new Promise(r => mock.listen(0, r));
  s = await startServer({ env: { PUSH_ALLOW_HTTP: '1', PUSH_ENDPOINT_ALLOW: 'localhost' } });
  token = await s.login();
  pubKey = (await s.api('/api/push/key')).data.publicKey;
});
after(async () => { await s.stop(); mock.close(); cleanup(s.dir); });

const endpoint = n => `http://localhost:${mock.address().port}/push/${n}`;
const mkOrder = async (table = '5') => (await s.api('/api/orders', { method: 'POST', body: { items: [{ id: 'm-pisang', qty: 1 }], customer: { name: 'Uji', table }, branch: 'pusat' } })).data;
const sub = (id, ep) => s.api(`/api/orders/${id}/push`, { method: 'POST', body: { subscription: { endpoint: ep, keys: { p256dh: 'x', auth: 'y' } } } });
const patch = (id, status) => s.api('/api/admin/orders/' + id, { method: 'PATCH', token, body: { status } });
const pushed = async id => (await s.api('/api/orders/' + id)).data.push;

test('kunci VAPID publik adalah titik EC P-256 yang valid', () => {
  const raw = Buffer.from(pubKey, 'base64url');
  assert.equal(raw.length, 65);
  assert.equal(raw[0], 4);
  crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
});

test('endpoint di luar layanan push resmi ditolak', async () => {
  const o = await mkOrder();
  const bad = ['https://evil.example.com/x', 'https://fcm.googleapis.com.evil.com/x', 'http://127.0.0.1:9/x', 'http://169.254.169.254/latest', 'ftp://fcm.googleapis.com/x', 'https://user:pw@fcm.googleapis.com/x', '', null, 'https://fcm.googleapis.com/' + 'a'.repeat(1100)];
  for (const ep of bad) assert.equal((await sub(o.id, ep)).status, 400, String(ep).slice(0, 50));
  assert.equal((await s.api(`/api/orders/${o.id}/push`, { method: 'POST', body: {} })).status, 400);
  assert.equal((await sub('WS-TIDAK-ADA', endpoint(1))).status, 404);
  assert.equal((await sub(o.id, 'https://fcm.googleapis.com/fcm/send/abc')).status, 200, 'host resmi diterima');
});

test('ping dikirim saat dibayar dan siap, bukan saat disiapkan; tanda tangan VAPID sah', async () => {
  hits = []; mockStatus = 201;
  const o = await mkOrder('5');
  assert.equal((await sub(o.id, endpoint('a'))).status, 200);
  assert.equal(await pushed(o.id), true);

  await patch(o.id, 'paid');
  assert.ok(await until(() => hits.length === 1), 'ping saat dibayar');
  await patch(o.id, 'preparing');
  await wait(300);
  assert.equal(hits.length, 1, 'tidak ada ping saat disiapkan');
  await patch(o.id, 'ready');
  assert.ok(await until(() => hits.length === 2), 'ping saat siap');

  const h = hits[1];
  assert.equal(h.method, 'POST');
  assert.equal(h.url, '/push/a');
  assert.ok(h.headers.ttl);
  const m = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/.exec(h.headers.authorization);
  assert.ok(m, 'format header Authorization: ' + h.headers.authorization);
  assert.equal(m[2], pubKey);
  const [head, body, sig] = m[1].split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { typ: 'JWT', alg: 'ES256' });
  const claims = JSON.parse(Buffer.from(body, 'base64url'));
  assert.equal(claims.aud, `http://localhost:${mock.address().port}`);
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 13 * 3600);
  assert.match(claims.sub, /^(mailto:|https:)/);
  const raw = Buffer.from(pubKey, 'base64url');
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')), 'tanda tangan sah');
});

test('teks notifikasi untuk service worker mengikuti status pesanan', async () => {
  const o = await mkOrder('8');
  const ep = endpoint('b');
  await sub(o.id, ep);
  await patch(o.id, 'paid');
  let m = (await s.api('/api/push/inbox', { method: 'POST', body: { endpoint: ep } })).data;
  assert.match(m.title, /Pembayaran diterima/);
  await patch(o.id, 'preparing'); await patch(o.id, 'ready');
  m = (await s.api('/api/push/inbox', { method: 'POST', body: { endpoint: ep } })).data;
  assert.equal(m.title, 'Pesananmu siap!');
  assert.match(m.body, /Meja 8/);
  assert.equal(m.url, `/bayar.html?o=${encodeURIComponent(o.id)}`);
  assert.ok(m.tag.startsWith('pesanan-'));
  // endpoint tak dikenal: teks umum, tidak membocorkan pesanan lain
  const u = (await s.api('/api/push/inbox', { method: 'POST', body: { endpoint: 'https://fcm.googleapis.com/fcm/send/tidak-ada' } })).data;
  assert.equal(u.url, '/');
  assert.ok(!JSON.stringify(u).includes(o.id));
  assert.equal((await s.api('/api/push/inbox', { method: 'POST', body: {} })).status, 200);
});

test('jika ada dua pesanan di perangkat yang sama, teks mengikuti yang terbaru berubah', async () => {
  const ep = endpoint('dua');
  const a = await mkOrder('1'), b = await mkOrder('2');
  await sub(a.id, ep); await sub(b.id, ep);
  await patch(a.id, 'paid'); await wait(20); await patch(b.id, 'paid');
  const m = (await s.api('/api/push/inbox', { method: 'POST', body: { endpoint: ep } })).data;
  assert.ok(m.url.includes(encodeURIComponent(b.id)));
});

test('layanan push menjawab 410: langganan dihapus dari pesanan', async () => {
  mockStatus = 410;
  const o = await mkOrder();
  await sub(o.id, endpoint('mati'));
  await patch(o.id, 'paid');
  assert.ok(await until(async () => (await pushed(o.id)) === false), 'langganan dibuang');
  mockStatus = 201;
});

test('layanan push mati: pesanan tetap berjalan normal', async () => {
  const o = await mkOrder();
  await sub(o.id, 'http://localhost:1/tidak-ada');
  assert.equal((await patch(o.id, 'paid')).status, 200);
  assert.equal((await s.api('/api/orders/' + o.id)).data.status, 'paid');
});

test('berhenti berlangganan, dan tidak bisa berlangganan pada pesanan selesai', async () => {
  hits = [];
  const o = await mkOrder();
  await sub(o.id, endpoint('off'));
  assert.equal((await s.api(`/api/orders/${o.id}/push`, { method: 'DELETE' })).status, 200);
  assert.equal(await pushed(o.id), false);
  await patch(o.id, 'paid'); await wait(250);
  assert.equal(hits.length, 0, 'tidak ada ping setelah dimatikan');
  await patch(o.id, 'preparing'); await patch(o.id, 'ready'); await patch(o.id, 'completed');
  assert.equal((await sub(o.id, endpoint('off'))).status, 409);
});

test('pembatalan juga memberi tahu pelanggan', async () => {
  hits = [];
  const o = await mkOrder();
  assert.equal((await sub(o.id, endpoint('batal'))).status, 200);
  await patch(o.id, 'paid'); await patch(o.id, 'cancelled');
  await until(() => hits.length >= 2);
  assert.ok(hits.filter(h => h.url === '/push/batal').length === 2, 'dua ping: dibayar dan dibatalkan');
  const m = (await s.api('/api/push/inbox', { method: 'POST', body: { endpoint: endpoint('batal') } })).data;
  assert.equal(m.title, 'Pesanan dibatalkan');
});

test('kunci VAPID tersimpan dan sama setelah restart; file tidak masuk cadangan', async () => {
  const file = path.join(s.dir, 'vapid.json');
  assert.ok(fs.existsSync(file));
  const snap = (await s.api('/api/admin/backup', { token })).text;
  assert.ok(!snap.includes(JSON.parse(fs.readFileSync(file, 'utf8')).d), 'kunci privat tidak ada di cadangan');
  const dir = s.dir, key = pubKey;
  await s.stop();
  s = await startServer({ dir, env: { PUSH_ALLOW_HTTP: '1', PUSH_ENDPOINT_ALLOW: 'localhost' } });
  assert.equal((await s.api('/api/push/key')).data.publicKey, key);
  token = await s.login();
});
