'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, cleanup } = require('./helpers');

let s, owner, pusat, dua;
const order = (branch, items) => s.api('/api/orders', { method: 'POST', body: { items, customer: { name: 'Tamu' }, branch } });
const menu = async code => (await s.api('/api/menu?cabang=' + code)).data.find(m => m.id === 'm-tahu');
const setStock = (b, qty, tok = owner) => s.api(`/api/admin/branches/${b}/stock-count`, { method: 'PUT', token: tok, body: { menu: 'm-tahu', qty } });

before(async () => {
  s = await startServer();
  owner = await s.login();
  dua = (await s.api('/api/admin/branches', { method: 'POST', token: owner, body: { name: 'Cabang Dua', code: 'dua' } })).data.id;
  pusat = (await s.api('/api/admin/branches', { token: owner })).data.find(b => b.code === 'pusat').id;
});
after(async () => { await s.stop(); cleanup(s.dir); });

test('menu tanpa stok tercatat tidak dibatasi dan tidak menampilkan sisa', async () => {
  assert.equal((await menu('pusat')).left, undefined);
  assert.equal((await order('pusat', [{ id: 'm-tahu', qty: 20 }])).status, 201);
});

test('validasi isian stok', async () => {
  for (const qty of [-1, 1.5, 'abc', 10000]) assert.equal((await setStock(pusat, qty)).status, 400, String(qty));
  assert.equal((await s.api(`/api/admin/branches/${pusat}/stock-count`, { method: 'PUT', token: owner, body: { menu: 'tidak-ada', qty: 3 } })).status, 404);
  assert.equal((await s.api(`/api/admin/branches/xxx/stock-count`, { method: 'PUT', token: owner, body: { menu: 'm-tahu', qty: 3 } })).status, 404);
});

test('pesanan menahan stok; melebihi sisa ditolak dengan jumlah yang jelas', async () => {
  assert.equal((await setStock(pusat, 5)).status, 200);
  assert.equal((await menu('pusat')).left, 5);
  assert.equal((await order('pusat', [{ id: 'm-tahu', qty: 6 }])).status, 409);
  const r = await order('pusat', [{ id: 'm-tahu', qty: 3 }]);
  assert.equal(r.status, 201);
  assert.equal((await menu('pusat')).left, 2);
  const over = await order('pusat', [{ id: 'm-tahu', qty: 3 }]);
  assert.equal(over.status, 409);
  assert.match(over.data.error, /tinggal 2 porsi/);
  assert.equal((await menu('pusat')).left, 2, 'pesanan ditolak tidak mengurangi stok');
});

test('stok tiap cabang terpisah', async () => {
  assert.equal((await menu('dua')).left, undefined);
  assert.equal((await order('dua', [{ id: 'm-tahu', qty: 10 }])).status, 201);
});

test('stok habis menandai menu habis otomatis', async () => {
  assert.equal((await order('pusat', [{ id: 'm-tahu', qty: 2 }])).status, 201);
  const m = await menu('pusat');
  assert.equal(m.left, 0);
  assert.equal(m.available, false);
  assert.equal((await order('pusat', [{ id: 'm-tahu', qty: 1 }])).status, 409);
});

test('pembatalan mengembalikan stok, dan hanya sekali', async () => {
  const r = await order('pusat', [{ id: 'm-tahu', qty: 1 }]);
  assert.equal(r.status, 409, 'masih habis');
  assert.equal((await setStock(pusat, 4)).status, 200);
  const o = (await order('pusat', [{ id: 'm-tahu', qty: 4 }])).data;
  assert.equal((await menu('pusat')).left, 0);
  assert.equal((await s.api('/api/admin/orders/' + o.id, { method: 'PATCH', token: owner, body: { status: 'cancelled' } })).status, 200);
  assert.equal((await menu('pusat')).left, 4);
  assert.equal((await s.api('/api/admin/orders/' + o.id, { method: 'PATCH', token: owner, body: { status: 'cancelled' } })).status, 400, 'batal dua kali ditolak');
  assert.equal((await menu('pusat')).left, 4);
});

test('pesanan yang tidak dibayar kedaluwarsa dan mengembalikan stok', async () => {
  const s2 = await startServer({ env: { PAY_WINDOW_MIN: '0.01', PAY_GRACE_MS: '0' } });
  try {
    const t = await s2.login();
    await s2.api('/api/admin/branches/' + (await s2.api('/api/admin/branches', { token: t })).data[0].id + '/stock-count', { method: 'PUT', token: t, body: { menu: 'm-tahu', qty: 3 } });
    const o = await s2.api('/api/orders', { method: 'POST', body: { items: [{ id: 'm-tahu', qty: 3 }], customer: { name: 'Tamu' }, branch: 'pusat' } });
    assert.equal(o.status, 201);
    assert.equal((await s2.api('/api/menu?cabang=pusat')).data.find(m => m.id === 'm-tahu').left, 0);
    await new Promise(r => setTimeout(r, 1500));
    assert.equal((await s2.api('/api/menu?cabang=pusat')).data.find(m => m.id === 'm-tahu').left, 3);
    // terlambat bayar tetapi uang masuk: stok ditahan lagi
    assert.equal((await s2.api('/api/admin/orders/' + o.data.id, { method: 'PATCH', token: t, body: { status: 'paid' } })).status, 200);
    assert.equal((await s2.api('/api/menu?cabang=pusat')).data.find(m => m.id === 'm-tahu').left, 0);
  } finally { await s2.stop(); cleanup(s2.dir); }
});

test('mengosongkan isian membuat menu tidak dibatasi lagi; isi stok positif membatalkan tanda habis', async () => {
  assert.equal((await setStock(pusat, null)).status, 200);
  assert.equal((await menu('pusat')).left, undefined);
  assert.equal((await menu('pusat')).available, true);
  await s.api(`/api/admin/branches/${pusat}/stock`, { method: 'PUT', token: owner, body: { menu: 'm-tahu', available: false } });
  assert.equal((await menu('pusat')).available, false);
  await setStock(pusat, 2);
  assert.equal((await menu('pusat')).available, true);
});

test('stok harian: isi ulang semua menu yang punya stok harian', async () => {
  assert.equal((await s.api('/api/admin/menu/m-tahu', { method: 'PUT', token: owner, body: { dailyStock: 0 } })).status, 400);
  assert.equal((await s.api('/api/admin/menu/m-tahu', { method: 'PUT', token: owner, body: { dailyStock: 12 } })).status, 200);
  await s.api('/api/admin/menu/m-mendoan', { method: 'PUT', token: owner, body: { dailyStock: 7 } });
  await setStock(pusat, 0);
  const r = await s.api(`/api/admin/branches/${pusat}/stock-reset`, { method: 'POST', token: owner });
  assert.equal(r.status, 200);
  assert.equal(r.data.count, 2);
  assert.equal((await menu('pusat')).left, 12);
  assert.equal((await s.api('/api/menu?cabang=pusat')).data.find(m => m.id === 'm-mendoan').left, 7);
  assert.equal((await s.api('/api/admin/menu/m-tahu', { method: 'PUT', token: owner, body: { dailyStock: null } })).data.dailyStock, null);
});

test('stok ikut cadangan dan pulih; menu dihapus membersihkan stoknya', async () => {
  await setStock(pusat, 9);
  const snap = (await s.api('/api/admin/backup', { token: owner })).data;
  assert.equal(snap.branches.find(b => b.id === pusat).stock['m-tahu'], 9);
  await setStock(pusat, 1);
  assert.equal((await s.api('/api/admin/restore', { method: 'POST', token: owner, body: snap })).status, 200);
  assert.equal((await menu('pusat')).left, 9);
  assert.equal((await s.api('/api/admin/menu/m-tahu', { method: 'DELETE', token: owner })).status, 200);
  const b = (await s.api('/api/admin/branches', { token: owner })).data.find(x => x.id === pusat);
  assert.ok(!('m-tahu' in b.stock));
});
