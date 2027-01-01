'use strict';
// Cadangan ke penyimpanan luar: tanda tangan S3, WebDAV, webhook, rahasia tidak bocor.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const zlib = require('zlib');
const { startServer, cleanup } = require('./helpers');
const cloud = require('../lib/cloud');

let s, owner, sink, got = [], failNext = 0;
const adm = (path, method, body, token = owner) => s.api('/api/admin' + path, { method, body, token });

before(async () => {
  sink = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => {
      got.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      if (failNext) { failNext--; res.statusCode = 403; return res.end('no'); }
      res.statusCode = 201; res.end('ok');
    });
  });
  await new Promise(r => sink.listen(0, '127.0.0.1', r));
  s = await startServer(); owner = await s.login();
});
after(async () => { await s.stop(); sink.close(); cleanup(s.dir); });
const base = () => `http://127.0.0.1:${sink.address().port}`;

test('SigV4 cocok dengan contoh resmi AWS (PUT objek)', () => {
  const r = cloud.signS3({
    url: 'https://examplebucket.s3.amazonaws.com/test$file.text', region: 'us-east-1', accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    body: Buffer.from('Welcome to Amazon S3.'), amzDate: '20130524T000000Z',
    headers: { Date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }
  });
  assert.equal(r.signature, '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');
});

test('alamat tujuan divalidasi: https, bukan jaringan internal', () => {
  assert.ok(cloud.checkUrl('ftp://x.com').error);
  assert.ok(cloud.checkUrl('http://contoh.com/a').error);
  assert.ok(cloud.checkUrl('https://192.168.1.5/a').error);
  assert.ok(cloud.checkUrl('https://169.254.169.254/latest').error);
  assert.ok(!cloud.checkUrl('https://dav.contoh.com/remote.php').error);
  assert.ok(!cloud.checkUrl('http://127.0.0.1:9/x').error, 'localhost untuk uji');
});

test('pengaturan cloud: validasi, rahasia tidak pernah dikembalikan', async () => {
  assert.equal((await adm('/cloud', 'PUT', { on: true, kind: 's3', url: base() })).status, 400, 'S3 butuh bucket dan kunci');
  assert.equal((await adm('/cloud', 'PUT', { kind: 'ftp' })).status, 400);
  assert.equal((await adm('/cloud', 'PUT', { hour: 30 })).status, 400);
  const r = await adm('/cloud', 'PUT', { on: true, kind: 'webdav', url: base() + '/dav', user: 'budi', secret: 'rahasia-super', prefix: 'senja', hour: 1, reports: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.hasSecret, true);
  assert.equal(JSON.stringify(r.data).includes('rahasia-super'), false);
  assert.equal(JSON.stringify((await adm('/settings', 'GET')).data).includes('rahasia-super'), false, 'tidak bocor lewat pengaturan');
  assert.equal(JSON.stringify((await adm('/backup', 'GET')).data).includes('rahasia-super'), false, 'tidak ikut unduhan cadangan');
  const again = await adm('/cloud', 'PUT', { user: 'budi2' });
  assert.equal(again.data.hasSecret, true, 'rahasia lama bertahan');
  await adm('/cloud', 'PUT', { user: 'budi' });
});

test('kasir tidak boleh menyentuh pengaturan cloud', async () => {
  const b = (await adm('/branches', 'GET')).data[0].id;
  await adm('/staff', 'POST', { name: 'k', username: 'kasirc', password: 'sandi-kasirc', role: 'cashier', branch: b });
  const t = (await s.api('/api/admin/login', { method: 'POST', body: { username: 'kasirc', password: 'sandi-kasirc' } })).data.token;
  assert.equal((await adm('/cloud', 'GET', undefined, t)).status, 403);
  assert.equal((await adm('/cloud/run', 'POST', {}, t)).status, 403);
});

test('WebDAV: kirim sekarang mengunggah cadangan dan laporan dengan Basic auth, tanpa rahasia cloud di dalamnya', async () => {
  got = [];
  const r = await adm('/cloud/run', 'POST', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ok, true);
  assert.equal(got.length, 3, 'cadangan + 2 laporan');
  const bk = got.find(x => /senja-cadangan-.*\.json\.gz$/.test(x.url));
  assert.ok(bk.url.startsWith('/dav/senja/'));
  assert.equal(bk.method, 'PUT');
  assert.equal(bk.headers.authorization, 'Basic ' + Buffer.from('budi:rahasia-super').toString('base64'));
  const snap = JSON.parse(zlib.gunzipSync(bk.body).toString());
  assert.equal(snap.app, 'warung-senja');
  assert.equal(snap.settings.cloud, undefined, 'pengaturan cloud tidak diunggah');
  assert.ok(got.some(x => /penjualan-pesanan-.*\.csv$/.test(x.url)) && got.some(x => /penjualan-item-.*\.csv$/.test(x.url)));
  const st = (await adm('/cloud', 'GET')).data;
  assert.equal(st.last.ok, true); assert.ok(st.lastDate);
});

test('kegagalan tujuan dilaporkan jelas dan tidak menandai hari itu selesai', async () => {
  await adm('/cloud', 'PUT', { reports: false });
  const before = (await adm('/cloud', 'GET')).data.lastDate;
  failNext = 1;
  const r = await adm('/cloud/run', 'POST', {});
  assert.equal(r.status, 502);
  assert.match(r.data.error, /403.*akses ditolak/);
  assert.equal((await adm('/cloud', 'GET')).data.last.ok, false);
  assert.equal((await adm('/cloud', 'GET')).data.lastDate, before);
});

test('S3 memakai tanda tangan SigV4 dan gaya path; webhook mengirim POST dengan nama berkas', async () => {
  got = [];
  await adm('/cloud', 'PUT', { kind: 's3', url: base(), bucket: 'senja-bak', user: 'AKTEST', secret: 'SKTEST', region: 'auto', prefix: 'harian', reports: false });
  assert.equal((await adm('/cloud/run', 'POST', {})).status, 200);
  assert.match(got[0].url, /^\/senja-bak\/harian\/senja-cadangan-/);
  assert.match(got[0].headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKTEST\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
  got = [];
  await adm('/cloud', 'PUT', { kind: 'webhook', url: base() + '/hook', secret: 'token-hook', reports: true });
  assert.equal((await adm('/cloud/run', 'POST', {})).status, 200);
  assert.equal(got[0].method, 'POST'); assert.equal(got[0].url, '/hook');
  assert.match(got[0].headers['x-filename'], /^senja-cadangan-/);
  assert.equal(got[0].headers.authorization, 'Bearer token-hook');
});

test('tanpa tujuan, kirim sekarang ditolak', async () => {
  const f = await startServer(); const t = await f.login();
  const r = await f.api('/api/admin/cloud/run', { method: 'POST', body: {}, token: t });
  assert.equal(r.status, 409);
  await f.stop(); cleanup(f.dir);
});
