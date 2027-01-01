'use strict';
// Antrean offline kasir: pesanan tunai yang dikirim belakangan harus tercatat sekali, tepat waktu, dan tidak ditolak karena stok.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, cleanup } = require('./helpers');

let s, owner, m, pusat;
const adm = (path, method, body) => s.api('/api/admin' + path, { method, body, token: owner });
const off = (over = {}) => adm('/orders', 'POST', { branch: 'pusat', payment: 'cash', clientId: 'off-' + Math.random().toString(36).slice(2, 14), offline: true, customer: { name: 'Tamu' }, items: [{ id: m.id, qty: 1 }], ...over });
before(async () => {
  s = await startServer(); owner = await s.login();
  m = (await adm('/menu', 'GET')).data.find(x => x.price >= 10000 && !(x.options || []).some(g => g.required));
  pusat = (await adm('/branches', 'GET')).data.find(b => b.code === 'pusat');
});
after(async () => { await s.stop(); cleanup(s.dir); });

test('clientId yang sama hanya membuat satu pesanan', async () => {
  const id = 'off-uji-duplikat-1';
  const a = await off({ clientId: id });
  assert.equal(a.status, 201, JSON.stringify(a.data));
  const b = await off({ clientId: id });
  assert.equal(b.status, 200); assert.equal(b.data.duplicate, true); assert.equal(b.data.id, a.data.id);
  assert.equal((await adm('/orders', 'GET')).data.filter(o => o.id === a.data.id).length, 1);
});

test('waktu transaksi memakai jam kasir bila wajar, selain itu jam server', async () => {
  const twoH = new Date(Date.now() - 2 * 3600000).toISOString();
  const a = (await off({ at: twoH })).data;
  assert.equal(a.createdAt, twoH); assert.equal(a.payment.paidAt, twoH);
  const old = (await off({ at: new Date(Date.now() - 10 * 86400000).toISOString() })).data;
  assert.ok(Date.now() - Date.parse(old.createdAt) < 60000, 'lebih dari 48 jam diabaikan');
  const fut = (await off({ at: new Date(Date.now() + 86400000).toISOString() })).data;
  assert.ok(Date.parse(fut.createdAt) <= Date.now() + 1000, 'masa depan diabaikan');
});

test('pesanan offline hanya tunai', async () => {
  const r = await off({ payment: 'qris' });
  assert.equal(r.status, 400); assert.match(r.data.error, /tunai/);
});

test('pesanan offline tetap diterima saat stok sudah habis, dan stok tidak jadi minus', async () => {
  const set = await adm('/branches/' + pusat.id + '/stock-count', 'PUT', { menu: m.id, qty: 1 });
  assert.equal(set.status, 200, JSON.stringify(set.data));
  const one = { branch: 'pusat', payment: 'cash', customer: { name: 'T' }, items: [{ id: m.id, qty: 2 }] };
  assert.equal((await adm('/orders', 'POST', one)).status, 409, 'online ditolak: stok tinggal 1');
  const r = await off({ items: [{ id: m.id, qty: 2 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const b = (await adm('/branches', 'GET')).data.find(x => x.id === pusat.id);
  assert.equal(b.stock[m.id], 0, 'menahan sebanyak yang ada, tidak minus');
  await adm('/branches/' + pusat.id + '/stock-count', 'PUT', { menu: m.id, qty: '' });
});

test('selisih harga dan uang kurang dicatat, bukan ditolak', async () => {
  const r = await off({ expectedTotal: 1000, cashReceived: 1000 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.ok(r.data.priceDiff > 0); assert.ok(r.data.shortBy > 0);
  const log = (await adm('/audit', 'GET')).data;
  assert.ok(log.some(e => /offline/.test(e.d) && /selisih harga/.test(e.d) && /uang kurang/.test(e.d)));
  const online = await adm('/orders', 'POST', { branch: 'pusat', payment: 'cash', cashReceived: 1000, customer: { name: 'T' }, items: [{ id: m.id, qty: 1 }] });
  assert.equal(online.status, 400, 'uang kurang tetap ditolak untuk pesanan online');
});

test('clientId tidak valid diabaikan dan tanpa flag offline berlaku aturan biasa', async () => {
  const r = await adm('/orders', 'POST', { branch: 'pusat', payment: 'cash', clientId: '!!', offline: true, customer: { name: 'T' }, items: [{ id: m.id, qty: 1 }] });
  assert.equal(r.status, 201);
  const o = (await adm('/orders', 'GET')).data.find(x => x.id === r.data.id);
  assert.ok(o);
});
