'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, cleanup } = require('./helpers');

let s, token;
before(async () => { s = await startServer(); token = await s.login(); });
after(async () => { await s.stop(); cleanup(s.dir); });

const order = (items, cabang = 'pusat', extra = {}) =>
  s.api('/api/orders', { method: 'POST', body: { items, customer: { name: 'Uji', table: '5' }, branch: cabang, ...extra } });

test('halaman admin butuh login', async () => {
  for (const p of ['/api/admin/orders', '/api/admin/settings', '/api/admin/report', '/api/admin/report.csv', '/api/admin/backup', '/api/admin/storage']) {
    assert.equal((await s.api(p)).status, 401, p);
  }
});

test('menu publik membawa opsi, dan harga opsi dihitung server', async () => {
  const menu = (await s.api('/api/menu?cabang=pusat')).data;
  const nasgor = menu.find(m => m.id === 'm-nasgor');
  assert.ok(nasgor.options.length >= 2);
  const r = await order([{ id: 'm-nasgor', qty: 2, sel: { pedas: ['ekstra'], tambah: ['telur', 'nasi'] } }]);
  assert.equal(r.status, 201);
  const it = r.data.items[0];
  assert.equal(it.price, 32000 + 2000 + 5000 + 4000);
  assert.equal(it.options.length, 3);
  assert.equal(r.data.subtotal, it.price * 2);
});

test('klien tidak bisa menyetel harga sendiri', async () => {
  const r = await order([{ id: 'm-pisang', qty: 1, price: 1, sel: {} }]);
  assert.equal(r.status, 201);
  assert.equal(r.data.items[0].price, 18000);
});

test('validasi pilihan: wajib, asing, ganda, grup tak dikenal', async () => {
  assert.equal((await order([{ id: 'm-nasgor', qty: 1, sel: {} }])).status, 409);
  assert.equal((await order([{ id: 'm-nasgor', qty: 1, sel: { pedas: ['xx'] } }])).status, 409);
  assert.equal((await order([{ id: 'm-nasgor', qty: 1, sel: { pedas: ['sedang', 'pedas'] } }])).status, 409);
  assert.equal((await order([{ id: 'm-nasgor', qty: 1, sel: { pedas: ['sedang'], zz: ['a'] } }])).status, 409);
});

test('baris dengan menu dan pilihan sama digabung', async () => {
  const r = await order([{ id: 'm-nasgor', qty: 1, sel: { pedas: ['sedang'] } }, { id: 'm-nasgor', qty: 2, sel: { pedas: ['sedang'] } }]);
  assert.equal(r.status, 201);
  assert.equal(r.data.items.length, 1);
  assert.equal(r.data.items[0].qty, 3);
});

test('menu habis per cabang: hanya cabang itu yang terkena', async () => {
  const b = (await s.api('/api/admin/branches', { method: 'POST', token, body: { name: 'Cabang Timur', code: 'timur', address: 'Jl. Timur 1', hours: '10-22' } })).data;
  assert.equal((await s.api(`/api/admin/branches/${b.id}/stock`, { method: 'PUT', token, body: { menu: 'm-esteh', available: false } })).status, 200);
  const at = c => s.api(`/api/menu?cabang=${c}`).then(r => Object.fromEntries(r.data.map(m => [m.id, m])));
  assert.equal((await at('timur'))['m-esteh'].available, false);
  assert.equal((await at('pusat'))['m-esteh'].available, true);
  const sel = { ukuran: ['reg'], gula: ['normal'] };
  assert.equal((await order([{ id: 'm-esteh', qty: 1, sel }], 'timur')).status, 409);
  assert.equal((await order([{ id: 'm-esteh', qty: 1, sel }], 'pusat')).status, 201);
  assert.equal((await order([{ id: 'm-pisang', qty: 1 }], 'timur')).status, 201);
  // tersedia lagi
  await s.api(`/api/admin/branches/${b.id}/stock`, { method: 'PUT', token, body: { menu: 'm-esteh', available: true } });
  assert.equal((await at('timur'))['m-esteh'].available, true);
});

test('menu dinonaktifkan: habis di semua cabang', async () => {
  await s.api('/api/admin/menu/m-kopi', { method: 'PUT', token, body: { available: false } });
  const sel = { ukuran: ['reg'] };
  assert.equal((await order([{ id: 'm-kopi', qty: 1, sel }])).status, 409);
  await s.api('/api/admin/menu/m-kopi', { method: 'PUT', token, body: { available: true } });
});

test('opsi menu dari admin divalidasi', async () => {
  const put = options => s.api('/api/admin/menu/m-tahu', { method: 'PUT', token, body: { options } });
  assert.equal((await put([{ name: 'X', choices: [] }])).status, 400);
  assert.equal((await put([{ name: 'Saus', type: 'multi', choices: [{ name: 'Pedas', price: -5 }] }])).status, 400);
  assert.equal((await put([{ name: '', choices: [{ name: 'a', price: 0 }] }])).status, 400);
  assert.equal((await put([{ name: 'Saus', type: 'multi', choices: [{ name: 'Pedas', price: 1000 }] }])).status, 200);
});

test('alur status pesanan: hanya urutan yang sah', async () => {
  const o = (await order([{ id: 'm-pisang', qty: 1 }])).data;
  const patch = status => s.api('/api/admin/orders/' + o.id, { method: 'PATCH', token, body: { status } });
  assert.equal((await patch('ready')).status, 400);      // tidak boleh loncat
  assert.equal((await patch('paid')).status, 200);
  assert.equal((await patch('preparing')).status, 200);
  assert.equal((await patch('paid')).status, 400);       // tidak boleh mundur
  assert.equal((await patch('ready')).status, 200);
  assert.equal((await patch('completed')).status, 200);
});

test('laporan: total cocok dengan pesanan yang dibayar, CSV aman', async () => {
  const mk = async (items, name) => {
    const r = await s.api('/api/orders', { method: 'POST', body: { items, customer: { name, table: '1' }, branch: 'pusat' } });
    await s.api('/api/admin/orders/' + r.data.id, { method: 'PATCH', token, body: { status: 'paid' } });
    return r.data;
  };
  const before = (await s.api('/api/admin/report?cabang=pusat', { token })).data.totals;
  const a = await mk([{ id: 'm-pisang', qty: 2 }], 'Rina');
  const x = await mk([{ id: 'm-tahu', qty: 1, sel: { saus: [] } }].map(i => ({ id: 'm-pisang', qty: 1 })), '=HYPERLINK("http://x")');
  const after = (await s.api('/api/admin/report?cabang=pusat', { token })).data;
  assert.equal(after.totals.orders, before.orders + 2);
  assert.equal(after.totals.revenue, before.revenue + a.total + x.total);
  assert.ok(after.byBranch.some(b => b.code === 'pusat'));
  assert.ok(after.top.length >= 1);
  const csv = await s.api('/api/admin/report.csv?jenis=pesanan&cabang=pusat', { token });
  assert.ok(csv.text.startsWith('﻿Tanggal'), 'CSV memakai BOM');
  assert.match(csv.headers.get('content-disposition'), /\.csv"/);
  assert.ok(csv.text.includes(`'=HYPERLINK`), 'teks rumus dinetralkan');
  assert.ok(!/(^|,)=HYPERLINK/m.test(csv.text), 'tidak ada sel yang diawali =');
  const items = await s.api('/api/admin/report.csv?jenis=item&cabang=pusat', { token });
  assert.ok(items.text.split('\r\n').length > 3);
  // rentang tanpa penjualan
  const empty = (await s.api('/api/admin/report?from=2001-01-01&to=2001-01-07', { token })).data;
  assert.equal(empty.totals.revenue, 0);
});

test('status pesanan terkirim langsung lewat SSE', async () => {
  const o = (await order([{ id: 'm-pisang', qty: 1 }])).data;
  const ctl = new AbortController();
  const res = await fetch(`${s.base}/api/orders/${o.id}/events`, { signal: ctl.signal });
  assert.equal(res.status, 200);
  const rd = res.body.getReader(), dec = new TextDecoder();
  let seen = '';
  const t0 = Date.now();
  setTimeout(() => s.api('/api/admin/orders/' + o.id, { method: 'PATCH', token, body: { status: 'paid' } }), 200);
  while (!/"status":"paid"/.test(seen) && Date.now() - t0 < 5000) {
    const { value, done } = await rd.read();
    if (done) break;
    seen += dec.decode(value);
  }
  ctl.abort();
  await rd.cancel().catch(() => {});
  assert.match(seen, /"status":"paid"/);
});
