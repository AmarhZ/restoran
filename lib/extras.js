'use strict';
// Fitur tambahan: panggilan pelayan, kode promo (kelola), dan buka tutup kasir (shift).
// Dipasang dari server.js dengan alat bersama (db, audit, limiter, dst.) supaya tidak ada salinan logika.

const crypto = require('crypto');
const promo = require('./promo');

const CALL_TYPES = { waiter: 'Panggil pelayan', bill: 'Minta tagihan', help: 'Butuh bantuan' };
const SOLD = ['paid', 'preparing', 'ready', 'completed'];
const MAX_CALLS = 200, MAX_SHIFTS = 300, MAX_PROMOS = 100;
const newId = p => p + '-' + crypto.randomBytes(5).toString('hex');

module.exports = function mount({ app, admin, db, bus, audit, limiter, str, findBranch, inScope, rpFmt, ratePerMin }) {
  const s = () => db.settings;
  const calls = () => (Array.isArray(s().calls) ? s().calls : (s().calls = []));
  const shifts = () => (Array.isArray(s().shifts) ? s().shifts : (s().shifts = []));
  const promos = () => (Array.isArray(s().promos) ? s().promos : (s().promos = []));
  const ping = () => bus.emit('orders');

  // ---------- Panggilan pelayan ----------
  const openCall = (b, table, type) => calls().find(c => !c.doneAt && c.branch.id === b.id && c.table === table && c.type === type);

  // Pelanggan melihat panggilan mana yang masih terbuka di mejanya, supaya tombol tidak ditekan dua kali.
  app.get('/api/calls', (req, res) => {
    const b = findBranch(req.query.cabang);
    const table = str(req.query.meja, 10);
    if (!b || !table) return res.json({ open: [] });
    res.json({ open: calls().filter(c => !c.doneAt && c.branch.id === b.id && c.table === table).map(c => c.type) });
  });
  app.post('/api/calls', limiter(Math.max(6, Math.round(ratePerMin * 0.6)), 60000), (req, res) => {
    const body = req.body || {};
    const b = findBranch(body.branch);
    if (!b) return res.status(400).json({ error: 'Cabang tidak dikenali.' });
    if (!b.open) return res.status(403).json({ error: `${b.name} sedang tutup.` });
    const type = String(body.type || '');
    if (!CALL_TYPES[type]) return res.status(400).json({ error: 'Jenis panggilan tidak valid.' });
    const table = str(body.table, 10);
    if (!table) return res.status(400).json({ error: 'Isi nomor mejamu dulu.' });
    const dup = openCall(b, table, type);
    if (dup) return res.json({ ok: true, id: dup.id, duplicate: true });
    const c = { id: newId('c'), branch: { id: b.id, code: b.code, name: b.name }, table, type, at: new Date().toISOString(), doneAt: null, by: '' };
    calls().unshift(c);
    // Simpan yang terbuka dan panggilan selesai terbaru saja.
    const open = calls().filter(x => !x.doneAt), done = calls().filter(x => x.doneAt).slice(0, MAX_CALLS - open.length);
    s().calls = [...open, ...done].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
    db.save(); ping();
    res.status(201).json({ ok: true, id: c.id });
  });

  const callOut = c => ({ id: c.id, branch: c.branch, table: c.table, type: c.type, label: CALL_TYPES[c.type], at: c.at, doneAt: c.doneAt, by: c.by });
  admin.get('/calls', (req, res) => {
    const mine = calls().filter(c => inScope(req, c.branch.id));
    res.json([...mine.filter(c => !c.doneAt).reverse(), ...mine.filter(c => c.doneAt).slice(0, 10)].map(callOut));
  });
  admin.post('/calls/:id/done', (req, res) => {
    const c = calls().find(x => x.id === req.params.id);
    if (!c || !inScope(req, c.branch.id)) return res.status(404).json({ error: 'Panggilan tidak ditemukan.' });
    if (!c.doneAt) {
      c.doneAt = new Date().toISOString(); c.by = req.user.name;
      audit(req.user, 'panggilan_selesai', `Meja ${c.table}: ${CALL_TYPES[c.type]}`, c.branch.id);
      db.save(); ping();
    }
    res.json(callOut(c));
  });

  // ---------- Kode promo (Admin) ----------
  const promoOut = p => ({ ...p, label: promo.label(p), expired: !!(p.expiresAt && Date.now() > Date.parse(p.expiresAt + 'T23:59:59.999')) });
  admin.get('/promos', (req, res) => res.json(promos().map(promoOut)));
  admin.post('/promos', (req, res) => {
    if (promos().length >= MAX_PROMOS) return res.status(400).json({ error: `Maksimal ${MAX_PROMOS} kode promo. Hapus yang tidak dipakai.` });
    const r = promo.clean(req.body);
    if (r.error) return res.status(400).json({ error: r.error });
    if (promos().some(p => p.code === r.value.code)) return res.status(400).json({ error: 'Kode itu sudah ada.' });
    if (r.value.branch && !db.branches.some(b => b.id === r.value.branch)) return res.status(400).json({ error: 'Cabang tidak ditemukan.' });
    const p = { ...r.value, id: newId('p'), used: 0, createdAt: new Date().toISOString() };
    promos().push(p);
    audit(req.user, 'promo_dibuat', `${p.code} (${promo.label(p)})`);
    db.save();
    res.status(201).json(promoOut(p));
  });
  admin.put('/promos/:id', (req, res) => {
    const p = promos().find(x => x.id === req.params.id);
    if (!p) return res.status(404).json({ error: 'Kode promo tidak ditemukan.' });
    const r = promo.clean(req.body, p);
    if (r.error) return res.status(400).json({ error: r.error });
    if (promos().some(x => x !== p && x.code === r.value.code)) return res.status(400).json({ error: 'Kode itu sudah ada.' });
    if (r.value.branch && !db.branches.some(b => b.id === r.value.branch)) return res.status(400).json({ error: 'Cabang tidak ditemukan.' });
    Object.assign(p, r.value, { id: p.id, used: p.used });
    audit(req.user, 'promo_diubah', `${p.code}${p.active ? '' : ' (nonaktif)'}`);
    db.save();
    res.json(promoOut(p));
  });
  admin.delete('/promos/:id', (req, res) => {
    const i = promos().findIndex(x => x.id === req.params.id);
    if (i < 0) return res.status(404).json({ error: 'Kode promo tidak ditemukan.' });
    const [p] = promos().splice(i, 1);
    audit(req.user, 'promo_dihapus', p.code);
    db.save();
    res.json({ ok: true });
  });

  // ---------- Buka tutup kasir ----------
  // Satu shift terbuka per cabang. Uang tunai yang seharusnya ada = modal awal + penjualan tunai sejak dibuka.
  const sums = sh => {
    const t0 = Date.parse(sh.openedAt), t1 = sh.closedAt ? Date.parse(sh.closedAt) : Infinity;
    let cashSales = 0, qrisSales = 0, orders = 0;
    for (const o of db.orders) {
      if (!SOLD.includes(o.status) || !o.branch || o.branch.id !== sh.branch.id) continue;
      const t = Date.parse((o.payment && o.payment.paidAt) || o.createdAt);
      if (t < t0 || t > t1) continue;
      orders++;
      if (o.payment && o.payment.method === 'cash') cashSales += o.total; else qrisSales += o.total;
    }
    return { cashSales, qrisSales, orders };
  };
  const shiftOut = sh => {
    const live = sh.closedAt ? { cashSales: sh.cashSales, qrisSales: sh.qrisSales, orders: sh.orders } : sums(sh);
    return { ...sh, ...live, expectedCash: sh.closedAt ? sh.expectedCash : sh.openingCash + live.cashSales };
  };
  const shiftBranch = (req, code) => (req.user.branch ? db.branches.find(b => b.id === req.user.branch) : findBranch(code));
  const openShift = b => shifts().find(x => !x.closedAt && x.branch.id === b.id);

  admin.get('/shift', (req, res) => {
    const b = shiftBranch(req, req.query.cabang);
    if (!b) return res.json({ branch: null, shift: null });
    const sh = openShift(b);
    res.json({ branch: { id: b.id, code: b.code, name: b.name }, shift: sh ? shiftOut(sh) : null });
  });
  admin.get('/shifts', (req, res) => {
    res.json(shifts().filter(x => inScope(req, x.branch.id)).slice(0, 60).map(shiftOut));
  });
  const money = v => { const n = Number(v === '' || v == null ? NaN : v); return Number.isInteger(n) && n >= 0 && n <= 1000000000 ? n : null; };
  admin.post('/shift/open', (req, res) => {
    const b = shiftBranch(req, req.body && req.body.branch);
    if (!b) return res.status(400).json({ error: 'Pilih cabang untuk shift ini.' });
    if (openShift(b)) return res.status(409).json({ error: `Shift di ${b.name} masih terbuka. Tutup dulu sebelum membuka yang baru.` });
    const cash = money(req.body && req.body.openingCash);
    if (cash === null) return res.status(400).json({ error: 'Isi modal awal di laci kasir (angka rupiah, boleh 0).' });
    const sh = { id: newId('s'), branch: { id: b.id, code: b.code, name: b.name }, openedBy: req.user.name, openedAt: new Date().toISOString(), openingCash: cash, closedBy: '', closedAt: null, countedCash: null, expectedCash: null, diff: null, cashSales: 0, qrisSales: 0, orders: 0, note: '' };
    shifts().unshift(sh);
    if (shifts().length > MAX_SHIFTS) shifts().length = MAX_SHIFTS;
    audit(req.user, 'shift_buka', `${b.name}, modal ${rpFmt(cash)}`, b.id);
    db.save();
    res.status(201).json(shiftOut(sh));
  });
  admin.post('/shift/close', (req, res) => {
    const b = shiftBranch(req, req.body && req.body.branch);
    const sh = b && openShift(b);
    if (!sh) return res.status(409).json({ error: 'Tidak ada shift yang terbuka di cabang ini.' });
    const counted = money(req.body && req.body.countedCash);
    if (counted === null) return res.status(400).json({ error: 'Isi uang tunai yang dihitung di laci (angka rupiah).' });
    const live = sums(sh);
    sh.closedAt = new Date().toISOString(); sh.closedBy = req.user.name;
    Object.assign(sh, live);
    sh.countedCash = counted; sh.expectedCash = sh.openingCash + live.cashSales; sh.diff = counted - sh.expectedCash;
    sh.note = str(req.body && req.body.note, 120);
    audit(req.user, 'shift_tutup', `${b.name}: seharusnya ${rpFmt(sh.expectedCash)}, dihitung ${rpFmt(counted)}${sh.diff ? ', selisih ' + (sh.diff > 0 ? '+' : '-') + rpFmt(Math.abs(sh.diff)) : ', pas'}`, b.id);
    db.save();
    res.json(shiftOut(sh));
  });
};

module.exports.CALL_TYPES = CALL_TYPES;
