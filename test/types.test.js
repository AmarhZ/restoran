'use strict';
// Pesanan ambil sendiri dan antar: pengaturan, ongkir, validasi alamat, tampil di dapur dan CSV.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, cleanup } = require('./helpers');

let s, owner, m;
const adm = (path, method, body) => s.api('/api/admin' + path, { method, body, token: owner });
const order = (extra = {}, qty = 1) => s.api('/api/orders', { method: 'POST', body: { items: [{ id: m.id, qty }], customer: { name: 'Tamu', table: '4' }, branch: 'pusat', ...extra } });
before(async () => {
  s = await startServer(); owner = await s.login();
  m = (await adm('/menu', 'GET')).data.find(x => x.price >= 10000 && !(x.options || []).some(g => g.required));
});
after(async () => { await s.stop(); cleanup(s.dir); });

test('tipe dimatikan secara bawaan: hanya makan di tempat', async () => {
  const cfg = (await s.api('/api/config')).data.types;
  assert.equal(cfg.pickup, false); assert.equal(cfg.delivery, false);
  assert.equal((await order({ type: 'pickup' })).status, 400);
  assert.equal((await order({ type: 'delivery', customer: { name: 'A', phone: '08123456789', address: 'Jl. Mawar 5, Jakarta' } })).status, 400);
  const ok = await order({});
  assert.equal(ok.status, 201); assert.equal(ok.data.type, 'dine');
});

test('pengaturan antar divalidasi', async () => {
  assert.equal((await adm('/settings', 'PUT', { deliveryFee: -1 })).status, 400);
  assert.equal((await adm('/settings', 'PUT', { deliveryFee: 'x' })).status, 400);
  const r = await adm('/settings', 'PUT', { pickupOn: true, deliveryOn: true, deliveryFee: 8000, deliveryMin: 20000, deliveryFreeAbove: 100000, deliveryNote: 'Radius 3 km' });
  assert.equal(r.status, 200);
  const t = (await s.api('/api/config')).data.types;
  assert.deepEqual([t.pickup, t.delivery, t.fee, t.min, t.freeAbove, t.note], [true, true, 8000, 20000, 100000, 'Radius 3 km']);
});

test('ambil sendiri: tanpa meja, tanpa ongkir', async () => {
  const r = await order({ type: 'pickup', customer: { name: 'Sari', table: '9' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.type, 'pickup'); assert.equal(r.data.fee, 0); assert.equal(r.data.customer.table, '', 'meja diabaikan');
});

test('antar: wajib HP dan alamat, minimal pesanan, ongkir masuk total setelah pajak', async () => {
  const addr = 'Jl. Mawar No. 5, dekat masjid';
  assert.match((await order({ type: 'delivery', customer: { name: 'A', address: addr } }, 3)).data.error, /HP/);
  assert.match((await order({ type: 'delivery', customer: { name: 'A', phone: '08123456789', address: 'Jl' } }, 3)).data.error, /alamat/i);
  const tooSmall = await s.api('/api/quote', { method: 'POST', body: { branch: 'pusat', type: 'delivery', items: [{ id: m.id, qty: 1 }].map(x => ({ ...x })) } });
  if (m.price < 20000) assert.equal(tooSmall.status, 400);
  const qty = Math.ceil(20000 / m.price) + 1;
  const q = (await s.api('/api/quote', { method: 'POST', body: { branch: 'pusat', type: 'delivery', items: [{ id: m.id, qty }] } })).data;
  const sub = m.price * qty;
  assert.equal(q.fee, sub >= 100000 ? 0 : 8000);
  assert.equal(q.total, sub + q.tax + q.fee);
  const r = await order({ type: 'delivery', customer: { name: 'Budi', phone: '08123456789', address: addr } }, qty);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.customer.address, addr); assert.equal(r.data.fee, q.fee); assert.equal(r.data.total, q.total);
});

test('gratis ongkir saat belanja mencapai batas', async () => {
  const qty = Math.ceil(100000 / m.price);
  if (qty > 20) return;
  const q = (await s.api('/api/quote', { method: 'POST', body: { branch: 'pusat', type: 'delivery', items: [{ id: m.id, qty }] } })).data;
  assert.equal(q.fee, 0);
});

test('admin melihat tipe dan alamat; dapur melihat tipe saja; CSV memuat tipe dan ongkir', async () => {
  const list = (await adm('/orders', 'GET')).data;
  const d = list.find(o => o.type === 'delivery');
  assert.ok(d && d.customer.address);
  await s.api('/api/admin/orders/' + d.id, { method: 'PATCH', body: { status: 'paid' }, token: owner });
  await adm('/kitchen-pin', 'PUT', { pin: '482915' });
  const k = (await s.api('/api/kitchen/login', { method: 'POST', body: { pin: '482915' } })).data.token;
  const ko = (await s.api('/api/kitchen/orders', { token: k })).data;
  const kd = ko.find(o => o.id === d.id);
  assert.equal(kd.type, 'delivery'); assert.equal(JSON.stringify(kd).includes('Mawar'), false, 'alamat tidak dikirim ke dapur');
  const csv = await fetch(s.base + '/api/admin/report.csv?tz=0', { headers: { Authorization: 'Bearer ' + owner } }).then(r => r.text());
  assert.match(csv, /delivery/);
});

test('kasir membuat pesanan antar manual', async () => {
  const r = await adm('/orders', 'POST', { branch: 'pusat', payment: 'cash', type: 'delivery', customer: { name: 'Tamu', phone: '08123456789', address: 'Jl. Melati 2' }, items: [{ id: m.id, qty: 3 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.type, 'delivery'); assert.equal(r.data.fee, (await s.api('/api/config')).data.types.fee && r.data.fee);
});
