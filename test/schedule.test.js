'use strict';
// Jadwal menu dan harga: jendela jam, harga menurut jam, habis hari ini.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, cleanup } = require('./helpers');
const sch = require('../lib/schedule');

let s, owner;
const adm = (path, method, body) => s.api('/api/admin' + path, { method, body, token: owner });
before(async () => { s = await startServer(); owner = await s.login(); });
after(async () => { await s.stop(); cleanup(s.dir); });

// 2026-12-30 adalah hari Rabu (3). Jakarta = UTC+7.
const at = (hm, day = '2026-12-30') => sch.nowIn('Asia/Jakarta', new Date(`${day}T${hm}:00+07:00`));

test('nowIn membaca hari dan jam menurut zona waktu', () => {
  const n = at('23:30');
  assert.equal(n.date, '2026-12-30'); assert.equal(n.day, 3); assert.equal(n.hm, '23:30');
  const w = sch.nowIn('Asia/Jayapura', new Date('2026-12-30T20:00:00Z'));
  assert.equal(w.date, '2026-12-31'); assert.equal(w.hm, '05:00');
});

test('inWindow: jam biasa, sehari penuh, hari tertentu, dan lewat tengah malam', () => {
  const sarapan = { days: [], from: '06:00', to: '10:00' };
  assert.ok(sch.inWindow(sarapan, at('06:00')));
  assert.ok(!sch.inWindow(sarapan, at('10:00')), 'jam selesai tidak termasuk');
  assert.ok(!sch.inWindow(sarapan, at('05:59')));
  assert.ok(sch.inWindow({ days: [3], from: '00:00', to: '00:00' }, at('12:00')));
  assert.ok(!sch.inWindow({ days: [1], from: '00:00', to: '00:00' }, at('12:00')));
  const malam = { days: [3], from: '22:00', to: '02:00' }; // mulai Rabu malam
  assert.ok(sch.inWindow(malam, at('23:00')));
  assert.ok(sch.inWindow(malam, at('01:00', '2026-12-31')), 'Kamis dini hari masih bagian Rabu malam');
  assert.ok(!sch.inWindow(malam, at('01:00')), 'Rabu dini hari bukan bagian jadwal Rabu malam');
});

test('cleanSchedule dan cleanPrices menolak isian salah', () => {
  assert.equal(sch.cleanSchedule({ days: [], from: '00:00', to: '00:00' }).value, null);
  assert.ok(sch.cleanSchedule({ from: '25:00', to: '10:00' }).error);
  assert.ok(sch.cleanPrices([{ from: '16:00', to: '18:00', price: -1 }]).error);
  assert.ok(sch.cleanPrices(Array.from({ length: 7 }, () => ({ from: '16:00', to: '18:00', price: 1000 }))).error);
  assert.deepEqual(sch.cleanSchedule({ days: [1, 2, 3, 4, 5, 6, 0], from: '06:00', to: '10:00' }).value.days, []);
});

test('menu yang dijadwalkan di luar jam tampil tidak bisa dipesan', async () => {
  const menu = (await adm('/menu', 'GET')).data;
  const m = menu.find(x => x.price >= 5000 && (!x.options || !x.options.some(g => g.required)));
  // Jendela satu menit di masa lalu pasti tidak berlaku sekarang: pakai jam yang berjarak 12 jam dari sekarang.
  const now = sch.nowIn('Asia/Jakarta');
  const h = (Math.floor(now.min / 60) + 12) % 24, hh = String(h).padStart(2, '0');
  const put = await adm('/menu/' + m.id, 'PUT', { schedule: { days: [], from: `${hh}:00`, to: `${hh}:30` } });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  const pub = (await s.api('/api/menu?cabang=pusat')).data.find(x => x.id === m.id);
  assert.equal(pub.available, false);
  assert.match(pub.hours, /\d\d\.00/);
  const r = await s.api('/api/orders', { method: 'POST', body: { items: [{ id: m.id, qty: 1 }], customer: { name: 'T', table: '1' }, branch: 'pusat' } });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /hanya tersedia/);
  await adm('/menu/' + m.id, 'PUT', { schedule: null });
  assert.equal((await s.api('/api/menu?cabang=pusat')).data.find(x => x.id === m.id).available, true);
});

test('harga menurut jam dipakai server saat menghitung pesanan', async () => {
  const menu = (await adm('/menu', 'GET')).data;
  const m = menu.find(x => x.price >= 5000 && (!x.options || !x.options.some(g => g.required)));
  const now = sch.nowIn('Asia/Jakarta'), h = Math.floor(now.min / 60), hh = String(h).padStart(2, '0');
  // Aturan yang aktif sepanjang hari ini, harga setengahnya.
  const half = Math.round(m.price / 2 / 500) * 500;
  assert.equal((await adm('/menu/' + m.id, 'PUT', { prices: [{ days: [now.day], from: '00:00', to: '00:00', price: half }] })).status, 200);
  const pub = (await s.api('/api/menu?cabang=pusat')).data.find(x => x.id === m.id);
  assert.equal(pub.price, half); assert.equal(pub.basePrice, m.price); assert.equal(pub.promoPrice, true);
  const q = await s.api('/api/quote', { method: 'POST', body: { branch: 'pusat', items: [{ id: m.id, qty: 2 }] } });
  assert.equal(q.data.subtotal, half * 2);
  // Aturan di hari lain tidak berlaku.
  await adm('/menu/' + m.id, 'PUT', { prices: [{ days: [(now.day + 3) % 7], from: '00:00', to: '00:00', price: 1000 }] });
  assert.equal((await s.api('/api/menu?cabang=pusat')).data.find(x => x.id === m.id).price, m.price);
  await adm('/menu/' + m.id, 'PUT', { prices: [] });
  void hh;
});

test('"habis hari ini" menutup menu dan terhapus otomatis esok hari', async () => {
  const m = (await adm('/menu', 'GET')).data.find(x => x.available);
  await adm('/menu/' + m.id, 'PUT', { soldToday: true });
  let pub = (await s.api('/api/menu?cabang=pusat')).data.find(x => x.id === m.id);
  assert.equal(pub.available, false); assert.equal(pub.soldToday, true);
  assert.equal((await adm('/menu', 'GET')).data.find(x => x.id === m.id).soldToday, true);
  // Tanda tanggal kemarin sudah tidak berlaku.
  await adm('/menu/' + m.id, 'PUT', { soldToday: false });
  pub = (await s.api('/api/menu?cabang=pusat')).data.find(x => x.id === m.id);
  assert.equal(pub.available, true);
  const down = require('../lib/schedule');
  assert.equal(down.soldToday({ soldOutOn: '2026-01-01' }, { date: '2026-01-02' }), false);
});

test('zona waktu pengaturan divalidasi', async () => {
  assert.equal((await adm('/settings', 'PUT', { tz: 'Mars/Olympus' })).status, 400);
  assert.equal((await adm('/settings', 'PUT', { tz: 'Asia/Makassar' })).status, 200);
  assert.equal((await adm('/settings', 'GET')).data.tz, 'Asia/Makassar');
  await adm('/settings', 'PUT', { tz: 'Asia/Jakarta' });
});
