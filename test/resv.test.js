'use strict';
// Reservasi meja: kapasitas, batas waktu, status, izin kasir.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, cleanup } = require('./helpers');
const sch = require('../lib/schedule');
const resv = require('../lib/resv');

let s, owner, kasir, pusat;
const adm = (path, method, body, token = owner) => s.api('/api/admin' + path, { method, body, token });
const tz = 'Asia/Jakarta';
const today = () => sch.nowIn(tz).date;
const future = n => resv.addDays(today(), n);
const book = (over = {}) => s.api('/api/reservations', { method: 'POST', body: { branch: 'pusat', date: future(2), time: '12:00', people: 4, name: 'Sari', phone: '08123456789', ...over } });

before(async () => {
  s = await startServer(); owner = await s.login();
  pusat = (await adm('/branches', 'GET')).data.find(b => b.code === 'pusat').id;
  await adm('/staff', 'POST', { name: 'k1', username: 'kasir1', password: 'sandi-kasir1', role: 'cashier', branch: pusat });
  kasir = (await s.api('/api/admin/login', { method: 'POST', body: { username: 'kasir1', password: 'sandi-kasir1' } })).data.token;
});
after(async () => { await s.stop(); cleanup(s.dir); });

test('reservasi tertutup secara bawaan', async () => {
  assert.equal((await s.api('/api/reservations/info')).data.on, false);
  assert.equal((await book()).status, 403);
});

test('pengaturan reservasi divalidasi lalu dibuka', async () => {
  assert.equal((await adm('/settings', 'PUT', { resvStep: 20 })).status, 400);
  assert.equal((await adm('/settings', 'PUT', { resvFrom: '25:00' })).status, 400);
  assert.equal((await adm('/settings', 'PUT', { resvFrom: '22:00', resvTo: '10:00' })).status, 400);
  assert.equal((await adm('/settings', 'PUT', { resvOn: true, resvSeats: 10, resvDuration: 90, resvMaxParty: 8 })).status, 200);
  assert.equal((await s.api('/api/config')).data.reservations, true);
});

test('slots: kursi terpakai mengurangi sisa dan jam yang bertumpuk ikut terpengaruh', async () => {
  const r = await book({ people: 6 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.status, 'pending'); assert.match(r.data.code, /^[A-Z2-9]{5}$/);
  const d = (await s.api(`/api/reservations/slots?cabang=pusat&tanggal=${future(2)}&orang=4`)).data;
  const at = t => d.slots.find(x => x.time === t);
  assert.equal(at('12:00').free, 4); assert.equal(at('12:00').ok, true);
  assert.equal(at('13:00').free, 4, '13.00 bertumpuk dengan 12.00 + 90 menit');
  assert.equal(at('14:00').free, 10, '14.00 sudah lewat 13.30');
  const full = (await s.api(`/api/reservations/slots?cabang=pusat&tanggal=${future(2)}&orang=5`)).data;
  assert.equal(full.slots.find(x => x.time === '12:00').ok, false);
});

test('melebihi kapasitas ditolak; batal atau tolak membebaskan kursi', async () => {
  const over = await book({ people: 5 });
  assert.equal(over.status, 409); assert.match(over.data.error, /penuh/);
  const list = (await adm('/reservations?tanggal=' + future(2), 'GET')).data.list;
  const first = list[0];
  assert.equal((await adm('/reservations/' + first.id, 'PATCH', { status: 'cancelled' })).status, 200);
  assert.equal((await book({ people: 5 })).status, 201);
});

test('validasi: tanggal, jam, orang, nomor HP, batas waktu minimal, dan batas 3 per nomor', async () => {
  assert.equal((await book({ date: future(-1) })).status, 400);
  assert.equal((await book({ date: future(500) })).status, 400);
  assert.equal((await book({ time: '03:00' })).status, 400, 'di luar jam reservasi');
  assert.equal((await book({ people: 0 })).status, 400);
  assert.equal((await book({ people: 99 })).status, 400);
  assert.equal((await book({ phone: 'abc' })).status, 400);
  assert.equal((await book({ name: '' })).status, 400);
  const now = sch.nowIn(tz);
  const soon = `${String(Math.floor((now.min + 10) / 60) % 24).padStart(2, '0')}:${String((Math.floor((now.min + 10) / 30) * 30) % 60).padStart(2, '0')}`;
  const r = await book({ date: today(), time: '10:00', people: 1 });
  if (now.min + 60 > 10 * 60) assert.ok([400, 409].includes(r.status), 'terlalu mepet: ' + soon);
  const ph = '0899000111';
  for (let i = 0; i < 3; i++) assert.equal((await book({ date: future(10 + i), phone: ph, people: 1 })).status, 201);
  assert.equal((await book({ date: future(14), phone: ph, people: 1 })).status, 429);
});

test('pelanggan melihat status lewat id dan bisa membatalkan', async () => {
  const r = (await book({ date: future(20), people: 2, phone: '0877111222' })).data;
  const g = await s.api('/api/reservations/' + r.id);
  assert.equal(g.status, 200); assert.equal(g.data.phone, undefined, 'nomor HP tidak dikirim balik');
  assert.equal((await s.api('/api/reservations/r-tidakada')).status, 404);
  assert.equal((await s.api(`/api/reservations/${r.id}/cancel`, { method: 'POST' })).data.status, 'cancelled');
  assert.equal((await s.api(`/api/reservations/${r.id}/cancel`, { method: 'POST' })).status, 409);
});

test('admin dan kasir mengelola status; urutan status dijaga', async () => {
  const r = (await book({ date: future(5), time: '18:00', people: 2, phone: '0866000111' })).data;
  assert.equal((await adm('/reservations/' + r.id, 'PATCH', { status: 'seated' })).status, 400, 'belum dikonfirmasi');
  assert.equal((await adm('/reservations/' + r.id, 'PATCH', { status: 'confirmed' }, kasir)).status, 200, 'kasir boleh');
  assert.equal((await adm('/reservations/' + r.id, 'PATCH', { status: 'seated' }, kasir)).status, 200);
  assert.equal((await adm('/reservations/' + r.id, 'PATCH', { status: 'cancelled' })).status, 400, 'sudah duduk');
  const list = (await adm('/reservations?tanggal=' + future(5), 'GET', undefined, kasir)).data;
  assert.equal(list.list[0].phone, '0866000111');
  assert.ok(typeof list.waiting === 'number');
});

test('konfirmasi otomatis dan cadangan memuat reservasi, pengaturan publik tidak', async () => {
  await adm('/settings', 'PUT', { resvAuto: true });
  assert.equal((await book({ date: future(7), people: 1, phone: '0855000111' })).data.status, 'confirmed');
  const settings = (await adm('/settings', 'GET')).data;
  assert.equal(settings.reservations, undefined);
  const bk = JSON.stringify((await adm('/backup', 'GET')).data);
  assert.ok(bk.includes('"reservations"'));
});
