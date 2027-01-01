'use strict';
// Reservasi meja: pelanggan memilih tanggal, jam, dan jumlah orang; kapasitas kursi per cabang dijaga server.
// Data disimpan di db.settings.reservations supaya ikut cadangan.

const crypto = require('crypto');
const schedule = require('./schedule');

const STATUS = ['pending', 'confirmed', 'seated', 'noshow', 'cancelled'];
const STATUS_TEXT = { pending: 'Menunggu konfirmasi', confirmed: 'Dikonfirmasi', seated: 'Sudah duduk', noshow: 'Tidak datang', cancelled: 'Dibatalkan' };
const HOLDS = ['pending', 'confirmed', 'seated']; // status yang memakai kursi
const NEXT = { pending: ['confirmed', 'cancelled'], confirmed: ['seated', 'noshow', 'cancelled'], seated: [], noshow: [], cancelled: [] };
const KEEP_DAYS = 90;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/, DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const toMin = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(crypto.randomBytes(5), b => CODE_CHARS[b % CODE_CHARS.length]).join('');

// Tanggal YYYY-MM-DD ditambah n hari (murni kalender, tanpa zona waktu).
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

// Pengaturan yang berlaku, dipastikan masuk akal.
function conf(s) {
  const int = (v, d, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
  const from = TIME_RE.test(s.resvFrom) ? s.resvFrom : '10:00', to = TIME_RE.test(s.resvTo) ? s.resvTo : '21:00';
  return {
    on: !!s.resvOn, auto: !!s.resvAuto, seats: int(s.resvSeats, 40, 1, 1000), duration: int(s.resvDuration, 90, 30, 480), step: [15, 30, 60].includes(s.resvStep) ? s.resvStep : 30,
    maxParty: int(s.resvMaxParty, 12, 1, 100), days: int(s.resvDays, 30, 1, 180), lead: int(s.resvLead, 60, 0, 1440), from, to
  };
}

// Kursi terpakai di cabang pada [start, start+duration) hari itu.
function taken(list, branchId, date, startMin, duration, exceptId) {
  let n = 0;
  for (const r of list) {
    if (r.id === exceptId || r.branch.id !== branchId || r.date !== date || !HOLDS.includes(r.status)) continue;
    const a = toMin(r.time);
    if (a < startMin + duration && startMin < a + (r.duration || duration)) n += r.people;
  }
  return n;
}

// Daftar jam untuk satu tanggal dengan sisa kursi. `now` = waktu setempat (schedule.nowIn).
function slots(c, list, branchId, date, people, now) {
  const out = [];
  const last = toMin(c.to);
  for (let t = toMin(c.from); t <= last; t += c.step) {
    const free = c.seats - taken(list, branchId, date, t, c.duration);
    const past = date < now.date || (date === now.date && t < now.min + c.lead);
    out.push({ time: hm(t), free: Math.max(0, free), ok: !past && free >= people });
  }
  return out;
}

module.exports = function mount({ app, admin, db, bus, audit, limiter, str, findBranch, inScope, ratePerMin }) {
  const s = () => db.settings;
  const all = () => (Array.isArray(s().reservations) ? s().reservations : (s().reservations = []));
  const tz = () => (schedule.validTz(s().tz) ? s().tz : 'Asia/Jakarta');
  const ping = () => bus.emit('orders');
  const pub = r => ({ id: r.id, code: r.code, status: r.status, statusText: STATUS_TEXT[r.status], branch: { code: r.branch.code, name: r.branch.name }, date: r.date, time: r.time, duration: r.duration, people: r.people, name: r.name, note: r.note, createdAt: r.createdAt });
  const prune = () => {
    const now = schedule.nowIn(tz());
    const cut = addDays(now.date, -KEEP_DAYS);
    s().reservations = all().filter(r => r.date >= cut).slice(-2000);
  };

  app.get('/api/reservations/info', (req, res) => {
    const c = conf(s());
    res.json({ on: c.on, auto: c.auto, maxParty: c.maxParty, days: c.days, duration: c.duration, today: schedule.nowIn(tz()).date, branches: db.branches.filter(b => b.open).map(b => ({ code: b.code, name: b.name })) });
  });

  app.get('/api/reservations/slots', (req, res) => {
    const c = conf(s());
    if (!c.on) return res.status(403).json({ error: 'Reservasi belum dibuka.' });
    const b = findBranch(req.query.cabang);
    if (!b) return res.status(400).json({ error: 'Pilih cabang dulu.' });
    const now = schedule.nowIn(tz());
    const date = String(req.query.tanggal || '');
    if (!DATE_RE.test(date) || date < now.date || date > addDays(now.date, c.days)) return res.status(400).json({ error: `Pilih tanggal dari hari ini sampai ${c.days} hari ke depan.` });
    const people = Math.max(1, Math.min(c.maxParty, parseInt(req.query.orang, 10) || 1));
    res.json({ date, people, slots: slots(c, all(), b.id, date, people, now) });
  });

  app.post('/api/reservations', limiter(Math.max(4, Math.round(ratePerMin * 0.4)), 60000), (req, res) => {
    const c = conf(s());
    if (!c.on) return res.status(403).json({ error: 'Reservasi belum dibuka.' });
    const body = req.body || {};
    const b = findBranch(body.branch);
    if (!b) return res.status(400).json({ error: 'Pilih cabang dulu.' });
    if (!b.open) return res.status(403).json({ error: `${b.name} sedang tutup.` });
    const name = str(body.name, 60), phone = str(body.phone, 20), note = str(body.note, 200);
    if (!name) return res.status(400).json({ error: 'Nama wajib diisi.' });
    if (!/^[0-9+\-\s]{6,20}$/.test(phone)) return res.status(400).json({ error: 'Isi nomor HP yang valid supaya kami bisa mengonfirmasi.' });
    const people = Number(body.people);
    if (!Number.isInteger(people) || people < 1 || people > c.maxParty) return res.status(400).json({ error: `Jumlah orang 1 sampai ${c.maxParty}. Untuk rombongan lebih besar, hubungi restoran.` });
    const now = schedule.nowIn(tz());
    const date = String(body.date || ''), time = String(body.time || '');
    if (!DATE_RE.test(date) || date < now.date || date > addDays(now.date, c.days)) return res.status(400).json({ error: 'Tanggal tidak valid.' });
    if (!TIME_RE.test(time)) return res.status(400).json({ error: 'Pilih jamnya.' });
    const slot = slots(c, all(), b.id, date, people, now).find(x => x.time === time);
    if (!slot) return res.status(400).json({ error: 'Jam itu tidak tersedia untuk reservasi.' });
    if (!slot.ok) return res.status(409).json({ error: slot.free < people ? 'Jam itu sudah penuh. Pilih jam lain.' : `Reservasi harus dibuat minimal ${c.lead} menit sebelumnya.` });
    // Satu nomor HP maksimal 3 reservasi aktif, supaya kursi tidak diborong.
    const digits = phone.replace(/\D/g, '');
    if (all().filter(r => HOLDS.includes(r.status) && r.phone.replace(/\D/g, '') === digits && r.date >= now.date).length >= 3) return res.status(429).json({ error: 'Nomor ini sudah punya 3 reservasi aktif. Batalkan salah satu dulu.' });
    const r = { id: 'r-' + crypto.randomBytes(6).toString('hex'), code: newCode(), status: c.auto ? 'confirmed' : 'pending', branch: { id: b.id, code: b.code, name: b.name }, date, time, duration: c.duration, people, name, phone, note, createdAt: new Date().toISOString(), by: '' };
    all().push(r);
    prune();
    db.save(); ping();
    res.status(201).json(pub(r));
  });

  app.get('/api/reservations/:id', (req, res) => {
    const r = all().find(x => x.id === req.params.id);
    if (!r) return res.status(404).json({ error: 'Reservasi tidak ditemukan.' });
    res.json(pub(r));
  });
  app.post('/api/reservations/:id/cancel', limiter(10, 60000), (req, res) => {
    const r = all().find(x => x.id === req.params.id);
    if (!r) return res.status(404).json({ error: 'Reservasi tidak ditemukan.' });
    if (!['pending', 'confirmed'].includes(r.status)) return res.status(409).json({ error: 'Reservasi ini tidak bisa dibatalkan lagi.' });
    r.status = 'cancelled'; r.by = 'pelanggan';
    db.save(); ping();
    res.json(pub(r));
  });

  // ---------- Admin dan kasir ----------
  const adminOut = r => ({ ...pub(r), phone: r.phone, by: r.by || '' });
  admin.get('/reservations', (req, res) => {
    const now = schedule.nowIn(tz());
    const date = DATE_RE.test(req.query.tanggal || '') ? req.query.tanggal : now.date;
    const list = all().filter(r => r.date === date && inScope(req, r.branch.id) && (!req.query.cabang || req.query.cabang === 'all' || r.branch.code === req.query.cabang))
      .sort((a, b) => a.time.localeCompare(b.time) || a.createdAt.localeCompare(b.createdAt));
    const waiting = all().filter(r => r.status === 'pending' && r.date >= now.date && inScope(req, r.branch.id)).length;
    res.json({ date, today: now.date, waiting, list: list.map(adminOut) });
  });
  admin.patch('/reservations/:id', (req, res) => {
    const r = all().find(x => x.id === req.params.id);
    if (!r || !inScope(req, r.branch.id)) return res.status(404).json({ error: 'Reservasi tidak ditemukan.' });
    const next = req.body && req.body.status;
    if (!STATUS.includes(next) || !NEXT[r.status].includes(next)) return res.status(400).json({ error: 'Perubahan status tidak diizinkan.' });
    const was = r.status;
    r.status = next; r.by = req.user.name;
    audit(req.user, 'reservasi_status', `${r.code} ${r.name} (${r.people} orang, ${r.date} ${r.time}): ${STATUS_TEXT[was]} ke ${STATUS_TEXT[next]}`, r.branch.id);
    db.save(); ping();
    res.json(adminOut(r));
  });
};

module.exports.conf = conf;
module.exports.slots = slots;
module.exports.addDays = addDays;
module.exports.STATUS_TEXT = STATUS_TEXT;
