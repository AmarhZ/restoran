'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, cleanup } = require('./helpers');

let s, owner, kasir, kasir2, cabang2, order1, order2, staffId;
const mk = async (branch, id = 'm-tahu') => (await s.api('/api/orders', { method: 'POST', body: { items: [{ id, qty: 1 }], customer: { name: 'Tamu' }, branch } })).data;

before(async () => {
  s = await startServer();
  owner = await s.login();
  cabang2 = (await s.api('/api/admin/branches', { method: 'POST', token: owner, body: { name: 'Cabang Dua', code: 'dua' } })).data;
  order1 = await mk('pusat');
  order2 = await mk('dua');
});
after(async () => { await s.stop(); cleanup(s.dir); });

test('pemilik membuat akun kasir; input tidak valid ditolak', async () => {
  const bad = [{ username: 'a', password: 'sandi-aman-1', role: 'cashier' }, { username: 'kasir1', password: 'pendek', role: 'cashier' }, { username: 'kasir1', password: 'sandi-aman-1', role: 'dewa' }, { username: 'admin', password: 'sandi-aman-1', role: 'cashier' }, { username: 'kasir1', password: 'sandi-aman-1', role: 'cashier', branch: 'tidak-ada' }];
  for (const body of bad) assert.equal((await s.api('/api/admin/staff', { method: 'POST', token: owner, body })).status, 400, JSON.stringify(body));
  const ok = await s.api('/api/admin/staff', { method: 'POST', token: owner, body: { username: 'kasir1', password: 'sandi-aman-1', role: 'cashier', branch: '' } });
  assert.equal(ok.status, 201);
  staffId = ok.data.id;
  assert.ok(!('hash' in ok.data) && !('salt' in ok.data));
  assert.equal((await s.api('/api/admin/staff', { method: 'POST', token: owner, body: { username: 'KASIR1', password: 'sandi-aman-1', role: 'cashier' } })).status, 400, 'username kembar tanpa peduli huruf besar');
  const c2 = await s.api('/api/admin/staff', { method: 'POST', token: owner, body: { username: 'kasir2', password: 'sandi-aman-2', role: 'cashier', branch: cabang2.id } });
  assert.equal(c2.status, 201);
});

test('login staf: sandi salah ditolak, benar mendapat peran', async () => {
  assert.equal((await s.api('/api/admin/login', { method: 'POST', body: { username: 'kasir1', password: 'salah-salah' } })).status, 401);
  const ok = await s.api('/api/admin/login', { method: 'POST', body: { username: 'kasir1', password: 'sandi-aman-1' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.role, 'cashier');
  kasir = ok.data.token;
  kasir2 = (await s.api('/api/admin/login', { method: 'POST', body: { username: 'kasir2', password: 'sandi-aman-2' } })).data.token;
  const me = (await s.api('/api/admin/me', { token: kasir })).data;
  assert.equal(me.role, 'cashier');
  assert.equal((await s.api('/api/admin/me', { token: owner })).data.role, 'owner');
});

test('kasir bisa mengurus pembayaran, dan konfirmasi tercatat atas namanya', async () => {
  assert.equal((await s.api('/api/admin/orders', { token: kasir })).data.length, 2);
  assert.equal((await s.api('/api/admin/orders/' + order1.id, { method: 'PATCH', token: kasir, body: { status: 'paid' } })).status, 200);
  const row = (await s.api('/api/admin/orders', { token: owner })).data.find(o => o.id === order1.id);
  assert.equal(row.confirmedBy, 'kasir1');
  const pusat = (await s.api('/api/admin/branches', { token: kasir })).data.find(b => b.code === 'pusat');
  assert.equal((await s.api(`/api/admin/branches/${pusat.id}/stock`, { method: 'PUT', token: kasir, body: { menu: 'm-tahu', available: false } })).status, 403, 'stok urusan gudang');
  assert.equal((await s.api('/api/admin/menu', { token: kasir })).status, 403);
  const kitchenStep = await s.api('/api/admin/orders/' + order1.id, { method: 'PATCH', token: kasir, body: { status: 'preparing' } });
  assert.equal(kitchenStep.status, 403, 'memasak urusan koki');
});

test('kasir tidak bisa fungsi pemilik (daftar tertulis, sisanya ditolak)', async () => {
  const denied = [['GET', '/api/admin/settings'], ['PUT', '/api/admin/settings'], ['GET', '/api/admin/report'], ['GET', '/api/admin/report.csv'], ['GET', '/api/admin/backup'], ['GET', '/api/admin/storage'], ['POST', '/api/admin/restore'], ['POST', '/api/admin/menu'], ['PUT', '/api/admin/menu/m-tahu'], ['DELETE', '/api/admin/menu/m-tahu'], ['POST', '/api/admin/branches'], ['PUT', '/api/admin/branches/' + cabang2.id], ['DELETE', '/api/admin/branches/' + cabang2.id], ['PUT', '/api/admin/kitchen-pin'], ['GET', '/api/admin/staff'], ['POST', '/api/admin/staff'], ['DELETE', '/api/admin/staff/' + staffId], ['POST', '/api/admin/password'], ['PUT', '/api/admin/qris-payload'], ['DELETE', '/api/admin/qris'], ['POST', '/api/admin/media'], ['PUT', '/api/admin/qris']];
  for (const [m, p] of denied) {
    const r = await s.api(p, { method: m, token: kasir, body: m === 'GET' ? undefined : {} });
    assert.equal(r.status, 403, `${m} ${p} -> ${r.status}`);
  }
  assert.equal((await s.api('/api/kitchen/orders', { token: kasir })).status, 401, 'kasir bukan layar dapur');
});

test('kasir terikat cabang hanya melihat dan mengubah cabangnya', async () => {
  const list = (await s.api('/api/admin/orders', { token: kasir2 })).data;
  assert.deepEqual(list.map(o => o.id), [order2.id]);
  assert.equal((await s.api('/api/admin/orders/' + order1.id, { method: 'PATCH', token: kasir2, body: { status: 'preparing' } })).status, 404);
  assert.deepEqual((await s.api('/api/admin/branches', { token: kasir2 })).data.map(b => b.id), [cabang2.id]);
  assert.equal((await s.api('/api/admin/me', { token: kasir2 })).data.branch.id, cabang2.id);
});

test('token staf tidak berlaku bila akun dinonaktifkan, password diganti, atau dihapus', async () => {
  assert.equal((await s.api('/api/admin/staff/' + staffId, { method: 'PUT', token: owner, body: { disabled: true } })).status, 200);
  assert.equal((await s.api('/api/admin/orders', { token: kasir })).status, 401);
  assert.equal((await s.api('/api/admin/login', { method: 'POST', body: { username: 'kasir1', password: 'sandi-aman-1' } })).status, 401, 'akun nonaktif tidak bisa masuk');
  await s.api('/api/admin/staff/' + staffId, { method: 'PUT', token: owner, body: { disabled: false, password: 'sandi-baru-99' } });
  assert.equal((await s.api('/api/admin/orders', { token: kasir })).status, 401, 'token lama mati setelah ganti password');
  const again = await s.api('/api/admin/login', { method: 'POST', body: { username: 'kasir1', password: 'sandi-baru-99' } });
  assert.equal(again.status, 200);
  // peran dibaca dari database: dinaikkan jadi pemilik langsung berlaku tanpa login ulang
  await s.api('/api/admin/staff/' + staffId, { method: 'PUT', token: owner, body: { role: 'owner' } });
  assert.equal((await s.api('/api/admin/settings', { token: again.data.token })).status, 200);
  await s.api('/api/admin/staff/' + staffId, { method: 'PUT', token: owner, body: { role: 'cashier' } });
  assert.equal((await s.api('/api/admin/settings', { token: again.data.token })).status, 403);
  assert.equal((await s.api('/api/admin/staff/' + staffId, { method: 'DELETE', token: owner })).status, 200);
  assert.equal((await s.api('/api/admin/orders', { token: again.data.token })).status, 401);
});

test('staf mengganti password sendiri, dan hash tidak bocor lewat pengaturan', async () => {
  const t = (await s.api('/api/admin/login', { method: 'POST', body: { username: 'kasir2', password: 'sandi-aman-2' } })).data.token;
  assert.equal((await s.api('/api/admin/me/password', { method: 'POST', token: t, body: { current: 'salah', password: 'sandi-aman-3' } })).status, 400);
  const ok = await s.api('/api/admin/me/password', { method: 'POST', token: t, body: { current: 'sandi-aman-2', password: 'sandi-aman-3' } });
  assert.equal(ok.status, 200);
  assert.equal((await s.api('/api/admin/orders', { token: t })).status, 401);
  assert.equal((await s.api('/api/admin/orders', { token: ok.data.token })).status, 200);
  const st = (await s.api('/api/admin/settings', { token: owner })).data;
  assert.ok(!('staff' in st));
  assert.ok(!JSON.stringify((await s.api('/api/config')).data).includes('hash'));
  assert.ok(!JSON.stringify((await s.api('/api/admin/staff', { token: owner })).data).match(/hash|salt/));
});

test('pemilik tidak bisa menghapus atau menonaktifkan dirinya sendiri lewat akun staf', async () => {
  const c = await s.api('/api/admin/staff', { method: 'POST', token: owner, body: { username: 'owner2', password: 'sandi-aman-9', role: 'owner' } });
  const t = (await s.api('/api/admin/login', { method: 'POST', body: { username: 'owner2', password: 'sandi-aman-9' } })).data.token;
  assert.equal((await s.api('/api/admin/staff/' + c.data.id, { method: 'DELETE', token: t })).status, 400);
  assert.equal((await s.api('/api/admin/staff/' + c.data.id, { method: 'PUT', token: t, body: { disabled: true } })).status, 400);
});

// ---------- Gudang, koki, pesan manual, dan pemantauan pengguna ----------
let gudang, gudang2, koki, kokiPusat, pusatId, kA, kB;
const mkUser = async (username, role, branch = '') => {
  const r = await s.api('/api/admin/staff', { method: 'POST', token: owner, body: { username, password: 'sandi-' + username, role, branch } });
  assert.equal(r.status, 201, username);
  return (await s.api('/api/admin/login', { method: 'POST', body: { username, password: 'sandi-' + username } })).data.token;
};

test('siapkan akun kasir untuk tes berikutnya', async () => {
  kA = await mkUser('kasirA', 'cashier', '');
  kB = await mkUser('kasirB', 'cashier', cabang2.id);
});

test('gudang mengatur stok di cabangnya saja, tanpa akses pesanan atau pengaturan', async () => {
  pusatId = (await s.api('/api/admin/branches', { token: owner })).data.find(b => b.code === 'pusat').id;
  gudang = await mkUser('gudang1', 'warehouse', pusatId);
  gudang2 = await mkUser('gudang2', 'warehouse', cabang2.id);
  assert.equal((await s.api(`/api/admin/branches/${pusatId}/stock-count`, { method: 'PUT', token: gudang, body: { menu: 'm-tahu', qty: 12 } })).status, 200);
  assert.equal((await s.api(`/api/admin/branches/${pusatId}/stock-count`, { method: 'PUT', token: gudang2, body: { menu: 'm-tahu', qty: 1 } })).status, 404, 'cabang lain');
  assert.equal((await s.api(`/api/admin/branches/${pusatId}/stock`, { method: 'PUT', token: gudang, body: { menu: 'm-tahu', available: false } })).status, 200);
  assert.equal((await s.api(`/api/admin/branches/${pusatId}/stock`, { method: 'PUT', token: gudang, body: { menu: 'm-tahu', available: true } })).status, 200);
  assert.equal((await s.api(`/api/admin/branches/${pusatId}/stock-reset`, { method: 'POST', token: gudang })).status, 200);
  for (const [m, p] of [['GET', '/api/admin/orders'], ['GET', '/api/admin/settings'], ['GET', '/api/admin/users'], ['GET', '/api/admin/audit'], ['PUT', '/api/admin/menu/m-tahu'], ['POST', '/api/admin/orders'], ['GET', '/api/admin/report']]) {
    assert.equal((await s.api(p, { method: m, token: gudang, body: m === 'GET' ? undefined : {} })).status, 403, `${m} ${p}`);
  }
  assert.equal((await s.api('/api/kitchen/orders', { token: gudang })).status, 401, 'gudang bukan layar dapur');
});

test('riwayat stok mencatat siapa mengubah apa, dan dibatasi ke cabang gudang', async () => {
  const log = (await s.api('/api/admin/stock-log', { token: gudang })).data;
  assert.ok(log.length >= 2);
  assert.ok(log.every(e => e.u === 'gudang1' && e.b === pusatId));
  assert.ok(log.some(e => e.a === 'stok_isi' && /12 porsi/.test(e.d)));
  assert.equal((await s.api('/api/admin/stock-log', { token: gudang2 })).data.length, 0);
  assert.ok((await s.api('/api/admin/stock-log', { token: owner })).data.length >= 2);
  assert.equal((await s.api('/api/admin/stock-log', { token: kB })).status, 403);
});

test('koki masuk dengan akun ke layar dapur, terbatas cabangnya, dan tidak bisa fungsi admin', async () => {
  kokiPusat = await mkUser('koki1', 'cook', pusatId);
  koki = await mkUser('koki2', 'cook', '');
  assert.equal((await s.api('/api/kitchen/orders', { token: kokiPusat })).status, 200);
  assert.equal((await s.api('/api/kitchen/info', { token: kokiPusat })).data.branches.length, 1);
  assert.equal((await s.api('/api/kitchen/info', { token: koki })).data.branches.length, 2);
  for (const [m, p] of [['GET', '/api/admin/orders'], ['GET', '/api/admin/menu'], ['GET', '/api/admin/settings'], ['PATCH', '/api/admin/orders/' + order1.id]]) {
    assert.equal((await s.api(p, { method: m, token: kokiPusat, body: m === 'GET' ? undefined : { status: 'preparing' } })).status, 403, `${m} ${p}`);
  }
  // order1 (pusat) sudah dibayar kasir1 di tes sebelumnya: koki cabang pusat melihatnya, koki cabang lain tidak
  const mine = (await s.api('/api/kitchen/orders', { token: kokiPusat })).data;
  assert.ok(mine.some(o => o.id === order1.id));
  const k2 = await mkUser('koki3', 'cook', cabang2.id);
  assert.ok(!(await s.api('/api/kitchen/orders', { token: k2 })).data.some(o => o.id === order1.id));
  assert.equal((await s.api('/api/kitchen/orders/' + order1.id, { method: 'PATCH', token: k2, body: { status: 'preparing' } })).status, 404);
  assert.equal((await s.api('/api/kitchen/orders/' + order1.id, { method: 'PATCH', token: kokiPusat, body: { status: 'preparing' } })).status, 200);
  const row = (await s.api('/api/admin/users', { token: owner })).data.users.find(u => u.username === 'koki1');
  assert.equal(row.stats.cooked, 1);
});

test('kasir membuat pesanan manual: tunai lunas langsung dengan kembalian, QRIS menunggu konfirmasi', async () => {
  const item = [{ id: 'm-tahu', qty: 2 }];
  const bad = await s.api('/api/admin/orders', { method: 'POST', token: kA, body: { branch: 'pusat', items: item, payment: 'cash', cashReceived: 1000 } });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /kurang/);
  const cash = await s.api('/api/admin/orders', { method: 'POST', token: kA, body: { branch: 'pusat', items: item, customer: { name: 'Pak Budi', table: 'Bawa pulang' }, payment: 'cash', cashReceived: 50000 } });
  assert.equal(cash.status, 201);
  assert.equal(cash.data.status, 'paid');
  assert.equal(cash.data.change, 50000 - cash.data.total);
  const list = (await s.api('/api/admin/orders', { token: owner })).data.find(o => o.id === cash.data.id);
  assert.equal(list.source, 'kasir');
  assert.equal(list.createdBy, 'kasirA');
  assert.equal(list.confirmedBy, 'kasirA');
  assert.equal(list.payment.method, 'cash');
  const q = await s.api('/api/admin/orders', { method: 'POST', token: kA, body: { branch: 'pusat', items: item, payment: 'qris' } });
  assert.equal(q.status, 201);
  assert.equal(q.data.status, 'pending_payment');
  assert.equal(q.data.customer.name, 'Tamu');
  // harga dihitung server, bukan dari klien; barang tidak ada ditolak
  assert.equal((await s.api('/api/admin/orders', { method: 'POST', token: kA, body: { branch: 'pusat', items: [{ id: 'm-xx', qty: 1 }], payment: 'cash' } })).status, 409);
  assert.equal((await s.api('/api/admin/orders', { method: 'POST', token: kA, body: { branch: 'pusat', items: [], payment: 'cash' } })).status, 400);
  // kasir terikat cabang tidak bisa menulis ke cabang lain: cabang dipaksa ke cabangnya
  const forced = await s.api('/api/admin/orders', { method: 'POST', token: kB, body: { branch: 'pusat', items: item, payment: 'cash' } });
  assert.equal(forced.status, 201);
  assert.equal(forced.data.branch.code, 'dua');
});

test('pesanan manual ikut menahan stok dan masuk ke dapur', async () => {
  await s.api(`/api/admin/branches/${pusatId}/stock-count`, { method: 'PUT', token: gudang, body: { menu: 'm-mendoan', qty: 2 } });
  const r = await s.api('/api/admin/orders', { method: 'POST', token: kA, body: { branch: 'pusat', items: [{ id: 'm-mendoan', qty: 3 }], payment: 'cash' } });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /tinggal 2 porsi/);
  const ok = await s.api('/api/admin/orders', { method: 'POST', token: kA, body: { branch: 'pusat', items: [{ id: 'm-mendoan', qty: 2 }], payment: 'cash' } });
  assert.equal(ok.status, 201);
  assert.equal((await s.api('/api/menu?cabang=pusat')).data.find(m => m.id === 'm-mendoan').left, 0);
  assert.ok((await s.api('/api/kitchen/orders', { token: kokiPusat })).data.some(o => o.id === ok.data.id));
});

test('admin memantau semua pengguna: ringkasan, statistik, aktivitas, dan pelanggan', async () => {
  assert.equal((await s.api('/api/admin/users', { token: kA })).status, 403);
  await s.api('/api/admin/login', { method: 'POST', body: { username: 'tidak-ada', password: 'salah-salah' } });
  const u = (await s.api('/api/admin/users', { token: owner })).data;
  assert.equal(u.users[0].root, true);
  assert.equal(u.users[0].role, 'owner');
  const byName = n => u.users.find(x => x.username === n);
  assert.equal(byName('gudang1').role, 'warehouse');
  assert.equal(byName('gudang1').branchName, 'Cabang Pusat');
  assert.ok(byName('gudang1').lastLogin);
  assert.equal(byName('gudang1').online, true);
  assert.ok(byName('kasirB').stats.manual >= 1);
  assert.ok(byName('kasirB').stats.actions >= 1);
  assert.equal(u.summary.byRole.cook, 3);
  assert.ok(u.summary.failedLogins24h >= 1);
  assert.ok(u.summary.users >= 8);
  assert.ok(!u.customers.some(c => c.name === 'Pak Budi'), 'tamu kasir tanpa HP tidak dihitung');
  assert.ok(u.customers.length >= 1);
  assert.ok(!JSON.stringify(u).match(/"hash"|"salt"/));
  const aud = (await s.api('/api/admin/audit?user=kasirA', { token: owner })).data;
  assert.ok(aud.length && aud.every(e => e.u === 'kasirA'));
  assert.ok(aud.some(e => e.a === 'pesan_manual'));
  assert.ok((await s.api('/api/admin/audit?limit=5', { token: owner })).data.length <= 5);
  assert.ok((await s.api('/api/admin/audit', { token: owner })).data.some(e => e.a === 'login_gagal' && e.u === 'tidak-ada'));
});

test('log aktivitas dan jejak login tidak bocor ke pengaturan maupun halaman publik', async () => {
  const st = (await s.api('/api/admin/settings', { token: owner })).data;
  assert.ok(!('audit' in st) && !('rootSeen' in st));
  assert.ok(!JSON.stringify((await s.api('/api/config')).data).match(/audit|lastSeen/));
});
