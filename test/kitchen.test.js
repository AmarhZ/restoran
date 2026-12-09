'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, cleanup } = require('./helpers');

let s, admin, kds, order;
before(async () => {
  s = await startServer();
  admin = await s.login();
  order = (await s.api('/api/orders', { method: 'POST', body: { items: [{ id: 'm-nasgor', qty: 1, note: 'tanpa bawang', sel: { pedas: ['pedas'], tambah: ['telur'] } }], customer: { name: 'Sari', table: '7' }, branch: 'pusat' } })).data;
});
after(async () => { await s.stop(); cleanup(s.dir); });

test('login dapur butuh PIN yang sudah diatur', async () => {
  assert.equal((await s.api('/api/kitchen/login', { method: 'POST', body: { pin: '123456' } })).status, 409);
  assert.equal((await s.api('/api/admin/kitchen-pin', { method: 'PUT', token: admin, body: { pin: 'abc' } })).status, 400);
  assert.equal((await s.api('/api/admin/kitchen-pin', { method: 'PUT', token: admin, body: { pin: '123' } })).status, 400);
  assert.equal((await s.api('/api/admin/kitchen-pin', { method: 'PUT', token: admin, body: { pin: '482915' } })).status, 200);
  assert.equal((await s.api('/api/kitchen/login', { method: 'POST', body: { pin: '000000' } })).status, 401);
  const ok = await s.api('/api/kitchen/login', { method: 'POST', body: { pin: '482915' } });
  assert.equal(ok.status, 200);
  kds = ok.data.token;
});

test('PIN tidak bocor lewat pengaturan', async () => {
  const st = (await s.api('/api/admin/settings', { token: admin })).data;
  assert.equal(st.kitchenPinSet, true);
  assert.ok(!('kitchenPinHash' in st));
  assert.ok(!JSON.stringify((await s.api('/api/config')).data).includes('kitchenPin'));
});

test('token dapur tidak bisa dipakai untuk fungsi admin', async () => {
  for (const [m, p] of [['GET', '/api/admin/orders'], ['GET', '/api/admin/settings'], ['GET', '/api/admin/backup'], ['GET', '/api/admin/report'], ['DELETE', '/api/admin/menu/m-tahu'], ['PUT', '/api/admin/kitchen-pin']]) {
    assert.equal((await s.api(p, { method: m, token: kds, body: m === 'PUT' ? { pin: '111111' } : undefined })).status, 401, `${m} ${p}`);
  }
  assert.equal((await s.api('/api/kitchen/orders')).status, 401, 'tanpa token');
});

test('pesanan belum dibayar tidak tampil di dapur; yang dibayar tampil tanpa nomor telepon', async () => {
  assert.equal((await s.api('/api/kitchen/orders', { token: kds })).data.length, 0);
  await s.api('/api/admin/orders/' + order.id, { method: 'PATCH', token: admin, body: { status: 'paid' } });
  const list = (await s.api('/api/kitchen/orders', { token: kds })).data;
  assert.equal(list.length, 1);
  const k = list[0];
  assert.equal(k.table, '7');
  assert.equal(k.items[0].note, 'tanpa bawang');
  assert.deepEqual(k.items[0].options, ['Pedas', 'Telur dadar']);
  assert.ok(!('phone' in k) && !JSON.stringify(k).includes('payment'));
});

test('dapur hanya bisa memajukan status, tidak bisa batal atau loncat', async () => {
  const patch = (status, token = kds) => s.api('/api/kitchen/orders/' + order.id, { method: 'PATCH', token, body: { status } });
  assert.equal((await patch('cancelled')).status, 400);
  assert.equal((await patch('ready')).status, 400);
  assert.equal((await patch('preparing')).status, 200);
  assert.equal((await patch('preparing')).status, 400);
  assert.equal((await patch('ready')).status, 200);
  assert.equal((await patch('completed')).status, 200);
  assert.equal((await s.api('/api/kitchen/orders', { token: kds })).data.length, 0, 'selesai hilang dari papan');
});

test('token admin juga bisa membuka layar dapur', async () => {
  assert.equal((await s.api('/api/kitchen/orders', { token: admin })).status, 200);
});

test('mengganti PIN mencabut token dapur lama; mematikan PIN menutup login', async () => {
  await s.api('/api/admin/kitchen-pin', { method: 'PUT', token: admin, body: { pin: '999000' } });
  assert.equal((await s.api('/api/kitchen/orders', { token: kds })).status, 401);
  assert.equal((await s.api('/api/kitchen/login', { method: 'POST', body: { pin: '482915' } })).status, 401);
  assert.equal((await s.api('/api/kitchen/login', { method: 'POST', body: { pin: '999000' } })).status, 200);
  await s.api('/api/admin/kitchen-pin', { method: 'PUT', token: admin, body: { pin: '' } });
  assert.equal((await s.api('/api/kitchen/login', { method: 'POST', body: { pin: '999000' } })).status, 409);
});

test('aliran SSE dapur menerima pesanan baru', async () => {
  await s.api('/api/admin/kitchen-pin', { method: 'PUT', token: admin, body: { pin: '246810' } });
  const t = (await s.api('/api/kitchen/login', { method: 'POST', body: { pin: '246810' } })).data.token;
  const ctl = new AbortController();
  const res = await fetch(`${s.base}/api/kitchen/stream`, { headers: { Authorization: 'Bearer ' + t }, signal: ctl.signal });
  assert.equal(res.status, 200);
  const noTok = await fetch(`${s.base}/api/kitchen/stream`);
  assert.equal(noTok.status, 401);
  await noTok.arrayBuffer();
  const o = (await s.api('/api/orders', { method: 'POST', body: { items: [{ id: 'm-pisang', qty: 1 }], customer: { name: 'B', table: '3' }, branch: 'pusat' } })).data;
  const paid = new Promise(r => setTimeout(r, 150)).then(() => s.api('/api/admin/orders/' + o.id, { method: 'PATCH', token: admin, body: { status: 'paid' } }));
  const rd = res.body.getReader(), dec = new TextDecoder();
  let seen = ''; const t0 = Date.now();
  while (!/event: orders/.test(seen) && Date.now() - t0 < 5000) { const { value, done } = await rd.read(); if (done) break; seen += dec.decode(value); }
  assert.equal((await paid).status, 200);
  ctl.abort();
  await rd.cancel().catch(() => {});
  assert.match(seen, /event: orders/);
});
