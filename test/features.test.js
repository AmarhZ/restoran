'use strict';
// Kode promo, nomor antrean + estimasi, panggilan pelayan, dan buka tutup kasir.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, cleanup } = require('./helpers');
const promo = require('../lib/promo');

let s, owner, kasir, kasir2, pusat, dua;
const adm = (path, method, body, token = owner) => s.api('/api/admin' + path, { method, body, token });
const order = (items, extra = {}) => s.api('/api/orders', { method: 'POST', body: { items, customer: { name: 'Tamu', table: '4' }, branch: 'pusat', ...extra } });
const mkPromo = (over = {}) => adm('/promos', 'POST', { code: 'HEMAT10', type: 'percent', value: 10, ...over });
const rm = async () => { for (const p of (await adm('/promos', 'GET')).data) await adm('/promos/' + p.id, 'DELETE'); };

before(async () => {
  s = await startServer();
  owner = await s.login();
  const branches = (await adm('/branches', 'GET')).data;
  pusat = branches.find(b => b.code === 'pusat').id;
  dua = (await adm('/branches', 'POST', { name: 'Cabang Dua', code: 'dua' })).data.id;
  const mk = async (username, branch) => {
    const r = await adm('/staff', 'POST', { name: username, username, password: 'sandi-' + username, role: 'cashier', branch });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return (await s.api('/api/admin/login', { method: 'POST', body: { username, password: 'sandi-' + username } })).data.token;
  };
  kasir = await mk('kasir1', pusat);
  kasir2 = await mk('kasir2', dua);
});
after(async () => { await s.stop(); cleanup(s.dir); });

// ---------- logika promo (murni) ----------
test('promo.clean menormalkan kode dan menolak isian yang tidak masuk akal', () => {
  const ok = promo.clean({ code: ' hemat 10 ', type: 'percent', value: 10 });
  assert.equal(ok.error, undefined);
  assert.equal(ok.value.code, 'HEMAT10');
  for (const bad of [{ code: 'ab', type: 'percent', value: 10 }, { code: 'OKE1', type: 'percent', value: 0 }, { code: 'OKE1', type: 'percent', value: 95 }, { code: 'OKE1', type: 'fixed', value: 0 }, { code: 'OKE1', type: 'lain', value: 5 }, { code: 'OKE1', type: 'percent', value: 10, expiresAt: '31-12-2026' }]) {
    assert.ok(promo.clean(bad).error, JSON.stringify(bad));
  }
});

test('promo.evaluate: persen dengan batas potongan, tetap, minimum, kuota, kedaluwarsa, nonaktif, cabang', () => {
  const base = promo.clean({ code: 'UJI', type: 'percent', value: 20, maxDiscount: 5000, minSubtotal: 20000 }).value;
  assert.equal(promo.evaluate(base, { subtotal: 20000, branchId: 'x' }).discount, 4000);
  assert.equal(promo.evaluate(base, { subtotal: 100000, branchId: 'x' }).discount, 5000, 'dibatasi maksimum');
  assert.match(promo.evaluate(base, { subtotal: 19999, branchId: 'x' }).error, /minimal/i);
  const fixed = promo.clean({ code: 'POTONG', type: 'fixed', value: 50000 }).value;
  assert.equal(promo.evaluate(fixed, { subtotal: 12000, branchId: 'x' }).discount, 12000, 'tidak melebihi subtotal');
  assert.ok(promo.evaluate({ ...base, active: false }, { subtotal: 50000, branchId: 'x' }).error);
  assert.ok(promo.evaluate({ ...base, limit: 3, used: 3 }, { subtotal: 50000, branchId: 'x' }).error);
  assert.ok(promo.evaluate({ ...base, expiresAt: '2020-01-01' }, { subtotal: 50000, branchId: 'x' }).error);
  assert.ok(promo.evaluate({ ...base, branch: 'b-1' }, { subtotal: 50000, branchId: 'b-2' }).error);
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; // tanggal setempat, sama dengan yang dipakai server
  assert.equal(promo.evaluate({ ...base, expiresAt: today }, { subtotal: 50000, branchId: 'x', now: Date.now() }).error, undefined, 'berlaku sampai akhir hari');
});

// ---------- promo lewat server ----------
test('hanya admin yang mengelola promo; kasir ditolak', async () => {
  assert.equal((await adm('/promos', 'GET', undefined, kasir)).status, 403);
  assert.equal((await mkPromo()).status, 201);
  assert.equal((await adm('/promos', 'POST', { code: 'X1Y2Z', type: 'percent', value: 5 }, kasir)).status, 403);
  assert.equal((await mkPromo()).status, 400, 'kode kembar ditolak');
  assert.equal((await mkPromo({ code: 'CABANG', branch: 'tidak-ada' })).status, 400);
});

test('quote menghitung potongan, pajak dihitung setelah potongan, dan kode salah ditolak', async () => {
  const items = [{ id: 'm-tahu', qty: 2 }];
  const plain = (await s.api('/api/quote', { method: 'POST', body: { items, branch: 'pusat' } })).data;
  const q = await s.api('/api/quote', { method: 'POST', body: { items, branch: 'pusat', promo: ' hemat10 ' } });
  assert.equal(q.status, 200, JSON.stringify(q.data));
  assert.equal(q.data.discount, Math.round(plain.subtotal * 0.1));
  const taxable = plain.subtotal - q.data.discount;
  assert.equal(q.data.tax, Math.round(taxable * plain.taxPercent / 100));
  assert.equal(q.data.total, taxable + q.data.tax);
  assert.equal(q.data.promo.code, 'HEMAT10');
  const bad = await s.api('/api/quote', { method: 'POST', body: { items, branch: 'pusat', promo: 'NGAWUR' } });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /tidak ditemukan/i);
});

test('pesanan memakai kode: total benar, kuota terpakai, batal mengembalikan kuota sekali saja', async () => {
  await rm();
  const p = (await mkPromo({ code: 'TERBATAS', limit: 2 })).data;
  const o1 = await order([{ id: 'm-tahu', qty: 2 }], { promo: 'TERBATAS' });
  assert.equal(o1.status, 201, JSON.stringify(o1.data));
  assert.equal(o1.data.promo, 'TERBATAS');
  assert.ok(o1.data.discount > 0);
  assert.equal(o1.data.total, o1.data.subtotal - o1.data.discount + o1.data.tax);
  assert.equal((await order([{ id: 'm-tahu', qty: 2 }], { promo: 'TERBATAS' })).status, 201);
  const habis = await order([{ id: 'm-tahu', qty: 2 }], { promo: 'TERBATAS' });
  assert.equal(habis.status, 400, 'kuota 2 sudah terpakai');
  const used = async () => (await adm('/promos', 'GET')).data.find(x => x.id === p.id).used;
  assert.equal(await used(), 2);
  assert.equal((await adm('/orders/' + o1.data.id, 'PATCH', { status: 'cancelled' })).status, 200);
  assert.equal(await used(), 1, 'kuota kembali');
  await adm('/orders/' + o1.data.id, 'PATCH', { status: 'cancelled' });
  assert.equal(await used(), 1, 'tidak kembali dua kali');
  assert.equal((await order([{ id: 'm-tahu', qty: 2 }], { promo: 'TERBATAS' })).status, 201, 'kuota yang kembali bisa dipakai lagi');
});

test('promo nonaktif, kedaluwarsa, minimum belanja, dan khusus cabang ditolak saat memesan', async () => {
  await rm();
  const items = [{ id: 'm-tahu', qty: 1 }];
  await mkPromo({ code: 'MATI', active: false });
  await mkPromo({ code: 'LAMA', expiresAt: '2020-01-01' });
  await mkPromo({ code: 'MINIM', minSubtotal: 9000000 });
  await mkPromo({ code: 'CABDUA', branch: dua });
  for (const code of ['MATI', 'LAMA', 'MINIM', 'CABDUA']) assert.equal((await order(items, { promo: code })).status, 400, code);
  const ok = await s.api('/api/orders', { method: 'POST', body: { items, customer: { name: 'Tamu', table: '2' }, branch: 'dua', promo: 'CABDUA' } });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
});

test('kode promo tidak mengubah total saat pelanggan tidak memakainya, dan semua item punya sel', async () => {
  const r = await order([{ id: 'm-tahu', qty: 1 }]);
  assert.equal(r.status, 201);
  assert.equal(r.data.discount, 0);
  assert.equal(r.data.promo, '');
  const row = (await adm('/orders', 'GET')).data.find(o => o.id === r.data.id);
  assert.deepEqual(row.items[0].sel, {});
});

// ---------- nomor antrean dan estimasi ----------
test('nomor antrean naik per cabang, dan estimasi memperhitungkan antrean di depan', async () => {
  const a = (await order([{ id: 'm-tahu', qty: 1 }])).data;
  const b = (await order([{ id: 'm-tahu', qty: 1 }])).data;
  assert.equal(b.no, a.no + 1);
  const d = (await s.api('/api/orders', { method: 'POST', body: { items: [{ id: 'm-tahu', qty: 1 }], customer: { name: 'T', table: '1' }, branch: 'dua' } })).data;
  assert.equal(typeof d.no, 'number');
  assert.equal(a.eta, null, 'belum dibayar belum ada estimasi');
  await adm('/orders/' + a.id, 'PATCH', { status: 'paid' });
  await adm('/orders/' + b.id, 'PATCH', { status: 'paid' });
  const ea = (await s.api('/api/orders/' + a.id)).data.eta, eb = (await s.api('/api/orders/' + b.id)).data.eta;
  const st = (await adm('/settings', 'GET')).data;
  assert.equal(ea.minutes, st.prepMinutes + ea.ahead * st.prepPerOrder);
  assert.ok(eb.ahead >= ea.ahead + 1 && eb.minutes > ea.minutes, 'pesanan yang bayar belakangan menunggu lebih lama');
  assert.equal((await s.api('/api/orders/' + d.id)).data.eta, null);
});

test('pengaturan estimasi dan jumlah meja divalidasi', async () => {
  for (const body of [{ prepMinutes: 0 }, { prepMinutes: 500 }, { prepPerOrder: -1 }, { tableCount: 1.5 }, { tableCount: 9999 }, { prepMinutes: 'abc' }]) {
    assert.equal((await adm('/settings', 'PUT', body)).status, 400, JSON.stringify(body));
  }
  const ok = await adm('/settings', 'PUT', { prepMinutes: 15, prepPerOrder: 2, tableCount: 20 });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.data.prepMinutes, ok.data.prepPerOrder, ok.data.tableCount], [15, 2, 20]);
});

test('API pengaturan tidak membocorkan daftar promo, panggilan, shift, staf, atau log', async () => {
  const g = (await adm('/settings', 'GET')).data;
  for (const k of ['promos', 'calls', 'shifts', 'staff', 'audit', 'rootSeen', 'kitchenPinHash', 'qrisPayload']) assert.equal(g[k], undefined, k);
  const put = (await adm('/settings', 'PUT', { name: 'Warung Senja' })).data;
  for (const k of ['promos', 'calls', 'shifts', 'staff', 'audit']) assert.equal(put[k], undefined, 'PUT ' + k);
  const pub = (await s.api('/api/config')).data;
  for (const k of ['promos', 'calls', 'shifts']) assert.equal(pub[k], undefined);
});

// ---------- panggilan pelayan ----------
test('pelanggan memanggil pelayan: wajib meja, jenis valid, tidak dobel, cabang tutup ditolak', async () => {
  const call = body => s.api('/api/calls', { method: 'POST', body });
  assert.equal((await call({ branch: 'pusat', table: '', type: 'waiter' })).status, 400);
  assert.equal((await call({ branch: 'pusat', table: '7', type: 'dansa' })).status, 400);
  assert.equal((await call({ branch: 'nope', table: '7', type: 'waiter' })).status, 400);
  const r1 = await call({ branch: 'pusat', table: '7', type: 'waiter' });
  assert.equal(r1.status, 201);
  const r2 = await call({ branch: 'pusat', table: '7', type: 'waiter' });
  assert.equal(r2.data.duplicate, true);
  assert.equal(r2.data.id, r1.data.id);
  assert.equal((await call({ branch: 'pusat', table: '7', type: 'bill' })).status, 201, 'jenis lain boleh');
  const open = (await s.api('/api/calls?cabang=pusat&meja=7')).data.open.sort();
  assert.deepEqual(open, ['bill', 'waiter']);
  assert.deepEqual((await s.api('/api/calls?cabang=pusat&meja=8')).data.open, []);
  assert.deepEqual((await s.api('/api/calls?cabang=dua&meja=7')).data.open, [], 'cabang lain terpisah');
});

test('kasir hanya melihat panggilan cabangnya dan bisa menandai selesai', async () => {
  await s.api('/api/calls', { method: 'POST', body: { branch: 'dua', table: '3', type: 'help' } });
  const mine = (await adm('/calls', 'GET', undefined, kasir)).data;
  assert.ok(mine.length >= 2 && mine.every(c => c.branch.id === pusat));
  assert.ok(mine.every(c => c.label));
  const theirs = (await adm('/calls', 'GET', undefined, kasir2)).data;
  assert.ok(theirs.length === 1 && theirs[0].branch.id === dua);
  assert.equal((await adm(`/calls/${theirs[0].id}/done`, 'POST', {}, kasir)).status, 404, 'lintas cabang ditolak');
  const c = mine.find(x => !x.doneAt && x.type === 'waiter');
  const done = await adm(`/calls/${c.id}/done`, 'POST', {}, kasir);
  assert.equal(done.status, 200);
  assert.equal(done.data.by, 'kasir1');
  assert.ok(!(await s.api('/api/calls?cabang=pusat&meja=7')).data.open.includes('waiter'));
  assert.equal((await s.api('/api/calls', { method: 'POST', body: { branch: 'pusat', table: '7', type: 'waiter' } })).status, 201, 'setelah selesai bisa memanggil lagi');
});

test('cabang tutup tidak menerima panggilan', async () => {
  await adm('/branches/' + dua, 'PUT', { open: false });
  assert.equal((await s.api('/api/calls', { method: 'POST', body: { branch: 'dua', table: '5', type: 'waiter' } })).status, 403);
  await adm('/branches/' + dua, 'PUT', { open: true });
});

// ---------- buka tutup kasir ----------
test('shift: buka, tidak bisa dobel, hitung tunai dan QRIS, tutup dengan selisih', async () => {
  assert.equal((await adm('/shift/open', 'POST', { openingCash: -5 }, kasir)).status, 400);
  assert.equal((await adm('/shift/open', 'POST', { openingCash: '' }, kasir)).status, 400);
  const open = await adm('/shift/open', 'POST', { openingCash: 100000 }, kasir);
  assert.equal(open.status, 201, JSON.stringify(open.data));
  assert.equal(open.data.openedBy, 'kasir1');
  assert.equal((await adm('/shift/open', 'POST', { openingCash: 0 }, kasir)).status, 409, 'satu shift terbuka per cabang');
  assert.equal((await adm('/shift/open', 'POST', { openingCash: 0, branch: pusat }, kasir2)).status, 201, 'kasir cabang lain bebas: terikat cabangnya sendiri');

  const cash = await adm('/orders', 'POST', { items: [{ id: 'm-tahu', qty: 2 }], customer: { name: 'Meja 9', table: '9' }, payment: 'cash', cashReceived: 500000 }, kasir);
  assert.equal(cash.status, 201, JSON.stringify(cash.data));
  const qr = await order([{ id: 'm-tahu', qty: 1 }]);
  await adm('/orders/' + qr.data.id, 'PATCH', { status: 'paid' }, kasir);

  const live = (await adm('/shift', 'GET', undefined, kasir)).data.shift;
  assert.equal(live.cashSales, cash.data.total);
  assert.equal(live.qrisSales, qr.data.total);
  assert.equal(live.expectedCash, 100000 + cash.data.total);
  assert.equal(live.orders, 2);

  assert.equal((await adm('/shift/close', 'POST', { countedCash: 'x' }, kasir)).status, 400);
  const closed = await adm('/shift/close', 'POST', { countedCash: live.expectedCash - 2000, note: 'uang kecil kurang' }, kasir);
  assert.equal(closed.status, 200);
  assert.equal(closed.data.diff, -2000);
  assert.equal(closed.data.note, 'uang kecil kurang');
  assert.ok(closed.data.closedAt);
  assert.equal((await adm('/shift/close', 'POST', { countedCash: 0 }, kasir)).status, 409, 'sudah tertutup');
  assert.equal((await adm('/shift', 'GET', undefined, kasir)).data.shift, null);

  const log = (await adm('/audit', 'GET')).data;
  const text = JSON.stringify(log);
  assert.match(text, /shift_buka/);
  assert.match(text, /shift_tutup/);
});

test('riwayat shift terikat cabang; admin melihat semuanya', async () => {
  const mine = (await adm('/shifts', 'GET', undefined, kasir)).data;
  assert.ok(mine.length >= 1 && mine.every(x => x.branch.id === pusat));
  const all = (await adm('/shifts', 'GET')).data;
  assert.ok(all.length >= mine.length);
});

test('laporan memuat total diskon dan CSV memuat kolom diskon serta kode promo', async () => {
  await rm();
  await mkPromo({ code: 'LAPOR' });
  const o = (await order([{ id: 'm-tahu', qty: 1 }], { promo: 'LAPOR' })).data;
  assert.ok(o.discount > 0);
  await adm('/orders/' + o.id, 'PATCH', { status: 'paid' });
  const rep = (await adm('/report', 'GET')).data;
  assert.ok(rep.totals.discount >= o.discount);
  const csv = (await s.api('/api/admin/report.csv', { token: owner })).text;
  const [head, ...lines] = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  assert.match(head, /Diskon.*Kode promo,Tipe,Ongkir$/);
  assert.ok(lines.some(l => l.includes('LAPOR')));
});

test('data baru ikut cadangan dan pulih utuh', async () => {
  await mkPromo({ code: 'CADANGAN' });
  const bk = await s.api('/api/admin/backup', { token: owner });
  assert.equal(bk.status, 200);
  const data = JSON.parse(bk.text);
  assert.ok(data.settings.promos.some(p => p.code === 'CADANGAN'));
  assert.ok(Array.isArray(data.settings.shifts) && data.settings.shifts.length >= 1);
  assert.ok(Array.isArray(data.settings.calls));
});
