'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---- Muat .env (tanpa dependensi) ----
try {
  const raw = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
} catch { /* .env opsional */ }

const express = require('express');
const db = require('./lib/db');
const auth = require('./lib/admin');
const staff = require('./lib/staff')(db, () => auth.username());
const backup = require('./lib/backup');
const push = require('./lib/push');
const promoLib = require('./lib/promo');
const mountExtras = require('./lib/extras');

const PORT = Number(process.env.PORT) || 3000;

const { DATA_DIR, persistent } = require('./lib/paths');
const PAY_WINDOW_MIN = Number(process.env.PAY_WINDOW_MIN) || 30;
const PAY_GRACE_MS = process.env.PAY_GRACE_MS !== undefined ? Number(process.env.PAY_GRACE_MS) : 60000; // tenggang setelah batas // batas waktu bayar jika pelanggan belum menekan "Saya sudah bayar"
const qris = require('./lib/qris');
const { EventEmitter } = require('events');

// Penyiar kejadian pesanan: pelanggan dan admin menerima perubahan lewat Server-Sent Events,
// jadi status berubah seketika tanpa menunggu putaran polling.
const bus = new EventEmitter();
bus.setMaxListeners(0);
const emitOrder = o => { bus.emit('o:' + o.id, o); bus.emit('orders'); };

// Notifikasi ke ponsel pelanggan (bila mengaktifkannya) saat pembayaran diterima, pesanan siap, atau dibatalkan.
// Langganan dihapus begitu pesanan selesai, supaya server tidak menyimpan endpoint lebih lama dari perlu.
const PUSH_ON = ['paid', 'ready', 'cancelled'];
const PUSH_END = ['completed', 'cancelled', 'expired'];
function pushStatus(order) {
  if (!order.push) return;
  const end = PUSH_END.includes(order.status);
  if (PUSH_ON.includes(order.status)) {
    order.push.at = Date.now();
    const ep = order.push.endpoint;
    push.ping(ep).then(code => {
      if (code === 404 || code === 410) { delete order.push; db.save(); }
      else if (code && code >= 400) console.warn(`[push] Layanan push menolak (${code}).`);
    });
  }
  if (end) { const keep = order.push; setTimeout(() => { if (order.push === keep) { delete order.push; db.save(); } }, 15000).unref(); }
  db.save();
}
let streams = 0;
const MAX_STREAMS = 400;
function openStream(req, res, onBeat) {
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders && res.flushHeaders();
  res.write('retry: 3000\n\n');
  streams++;
  const beat = setInterval(() => { res.write(': ping\n\n'); if (onBeat) onBeat(); }, 25000);
  let closed = false;
  const close = fn => { if (closed) return; closed = true; clearInterval(beat); streams--; if (fn) fn(); };
  return close;
}
const MAX_QRIS_BYTES = 2 * 1024 * 1024;
const MAX_MEDIA_BYTES = 1536 * 1024;
const QRIS_EXT = ['png', 'jpg', 'webp'];
const CATEGORIES = ['makanan', 'minuman', 'snack'];
const STATUS_TEXT = { pending_payment: 'menunggu bayar', paid: 'dibayar', preparing: 'disiapkan', ready: 'siap diantar', completed: 'selesai', cancelled: 'dibatalkan', expired: 'kedaluwarsa' };
const rpFmt = n => 'Rp' + Number(n).toLocaleString('id-ID');
const ORDER_STATUSES = ['pending_payment', 'paid', 'preparing', 'ready', 'completed', 'cancelled', 'expired'];

// ---------- Utilitas ----------
function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  }, windowMs).unref();
  return (req, res, next) => {
    const now = Date.now();
    const h = hits.get(req.ip);
    if (!h || h.reset < now) { hits.set(req.ip, { n: 1, reset: now + windowMs }); return next(); }
    if (++h.n > max) return res.status(429).json({ error: 'Terlalu banyak percobaan. Coba lagi sebentar lagi.' });
    next();
  };
}

const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Cabang aktif dicari lewat kode (mis. dari tautan/QR cabang) atau id.
function findBranch(key) {
  const k = String(key || '').trim().toLowerCase();
  if (!k) return null;
  return db.branches.find(b => b.code === k || b.id.toLowerCase() === k) || null;
}
const publicBranch = b => ({ id: b.id, code: b.code, name: b.name, address: b.address, hours: b.hours, open: !!b.open });

// Menu tersedia di cabang bila menu aktif secara umum dan tidak ditandai habis di cabang itu.
// Sisa porsi menu di satu cabang. null = tidak dibatasi.
const stockOf = (b, id) => (b && b.stock && Number.isInteger(b.stock[id])) ? b.stock[id] : null;
const schedule = require('./lib/schedule');
const tzOf = () => (schedule.validTz(db.settings.tz) ? db.settings.tz : 'Asia/Jakarta');
const nowLocal = () => schedule.nowIn(tzOf());
// Alasan menu tidak tersedia: 'off' (dimatikan), 'branch' (habis di cabang), 'stock', 'today' (ditandai habis hari ini), 'schedule' (di luar jam).
function whyUnavailable(m, b, now) {
  now = now || nowLocal();
  if (!m.available) return 'off';
  if (b && (b.soldOut || []).includes(m.id)) return 'branch';
  if (stockOf(b, m.id) === 0) return 'stock';
  if (schedule.soldToday(m, now)) return 'today';
  if (!schedule.scheduledNow(m, now)) return 'schedule';
  return '';
}
const availableAt = (m, b, now) => !whyUnavailable(m, b, now);
const priceOf = (m, now) => schedule.priceNow(m, now || nowLocal());
// Stok ditahan saat pesanan dibuat dan dikembalikan bila pesanan batal atau kedaluwarsa.
function promoOf(order) { return order.promo && order.promo.id ? (db.settings.promos || []).find(p => p.id === order.promo.id) : null; }
function releaseStock(order) {
  // Kuota kode promo ikut kembali bila pesanan batal atau kedaluwarsa.
  if (order.promo && order.promo.id && !order.promo.released) { const p = promoOf(order); if (p && p.used > 0) p.used--; order.promo.released = true; }
  if (!order.holds || order.released) return;
  const b = db.branches.find(x => order.branch && x.id === order.branch.id);
  if (b) for (const [id, q] of Object.entries(order.holds)) if (stockOf(b, id) !== null) b.stock[id] += q;
  order.released = true;
}
// Pelanggan terlambat bayar tetapi uangnya masuk: tahan stok lagi (tidak pernah di bawah nol).
function holdStockAgain(order) {
  if (order.promo && order.promo.released) { const p = promoOf(order); if (p) p.used++; order.promo.released = false; }
  if (!order.holds || !order.released) return;
  const b = db.branches.find(x => order.branch && x.id === order.branch.id);
  if (b) for (const [id, q] of Object.entries(order.holds)) if (stockOf(b, id) !== null) b.stock[id] = Math.max(0, b.stock[id] - q);
  order.released = false;
}

const rid = () => crypto.randomBytes(3).toString('hex');

// Opsi menu (level pedas, tambahan, ukuran): dibersihkan dan divalidasi dari input admin.
function cleanOptions(raw) {
  if (raw == null) return { value: [] };
  if (!Array.isArray(raw) || raw.length > 6) return { error: 'Maksimal 6 grup pilihan per menu.' };
  const out = [];
  const gids = new Set();
  for (const g of raw) {
    const name = str(g && g.name, 40);
    if (!name) return { error: 'Setiap grup pilihan perlu nama, mis. "Level pedas".' };
    if (!Array.isArray(g.choices) || g.choices.length < 1 || g.choices.length > 12) return { error: `Grup "${name}" perlu 1 – 12 pilihan.` };
    let id = /^[a-z0-9]{2,12}$/.test(g.id || '') && !gids.has(g.id) ? g.id : rid();
    while (gids.has(id)) id = rid();
    gids.add(id);
    const cids = new Set();
    const choices = [];
    for (const c of g.choices) {
      const cname = str(c && c.name, 40);
      if (!cname) return { error: `Setiap pilihan di grup "${name}" perlu nama.` };
      const price = Number(c.price || 0);
      if (!Number.isInteger(price) || price < 0 || price > 1000000) return { error: `Harga tambahan "${cname}" harus 0 – 1.000.000.` };
      let cid = /^[a-z0-9]{2,12}$/.test(c.id || '') && !cids.has(c.id) ? c.id : rid();
      while (cids.has(cid)) cid = rid();
      cids.add(cid);
      choices.push({ id: cid, name: cname, price });
    }
    out.push({ id, name, type: g.type === 'multi' ? 'multi' : 'single', required: !!g.required, choices });
  }
  return { value: out };
}

// Cocokkan pilihan pelanggan dengan opsi menu. Harga tambahan selalu diambil dari data server.
function resolveSelection(m, sel) {
  const groups = m.options || [];
  sel = sel && typeof sel === 'object' && !Array.isArray(sel) ? sel : {};
  for (const gid of Object.keys(sel)) if (!groups.some(g => g.id === gid)) return { error: `Pilihan untuk "${m.name}" sudah berubah. Perbarui pesananmu.` };
  const picked = [];
  for (const g of groups) {
    const raw = sel[g.id];
    const ids = [...new Set((Array.isArray(raw) ? raw : raw ? [raw] : []).map(String))];
    if (g.type === 'single' && ids.length > 1) return { error: `${g.name} untuk "${m.name}" hanya boleh satu pilihan.` };
    if (g.required && !ids.length) return { error: `Pilih ${g.name.toLowerCase()} untuk "${m.name}".` };
    for (const cid of ids) {
      const ch = g.choices.find(c => c.id === cid);
      if (!ch) return { error: `Pilihan untuk "${m.name}" sudah berubah. Perbarui pesananmu.` };
      picked.push({ gid: g.id, cid, group: g.name, name: ch.name, price: ch.price });
    }
  }
  return { picked };
}

const newOrderId = () => 'WS-' + Date.now().toString(36).toUpperCase() + '-' + crypto.randomBytes(6).toString('hex').toUpperCase();

// QRIS dinamis: nominal pesanan disisipkan ke teks QRIS restoran, jadi pelanggan tidak perlu mengetik nominal.
// Kosong jika teks QRIS belum tersedia atau admin mematikan fitur ini; halaman bayar lalu memakai gambar statis.
function dynamicPayload(total) {
  const q = qrisSource();
  if (!q || !q.payload || db.settings.qrisDynamic === false) return '';
  try { return qris.toDynamic(q.payload, total); } catch { return ''; }
}

// Nomor antrean per cabang, mulai dari 1 setiap hari.
function nextNo(branch) {
  const day = new Date().toDateString();
  let n = 0;
  for (let i = db.orders.length - 1; i >= 0; i--) {
    const o = db.orders[i];
    if (new Date(o.createdAt).toDateString() !== day) break;
    if (o.branch && o.branch.id === branch.id && o.no > n) n = o.no;
  }
  return n + 1;
}
// Perkiraan menit sampai pesanan siap: waktu dasar + tambahan untuk tiap pesanan yang lebih dulu dibayar di cabang yang sama.
const paidAtOf = o => Date.parse((o.payment && o.payment.paidAt) || o.createdAt);
function etaOf(o) {
  if (o.status !== 'paid' && o.status !== 'preparing') return null;
  const s = db.settings;
  let ahead = 0;
  for (let i = db.orders.length - 1; i >= 0; i--) {
    const x = db.orders[i];
    if (Date.now() - Date.parse(x.createdAt) > 12 * 3600000) break;
    if (x === o || !x.branch || !o.branch || x.branch.id !== o.branch.id) continue;
    if ((x.status === 'paid' || x.status === 'preparing') && paidAtOf(x) < paidAtOf(o)) ahead++;
  }
  let minutes = s.prepMinutes + ahead * s.prepPerOrder;
  if (o.status === 'preparing' && o.preparingAt) minutes -= Math.floor((Date.now() - Date.parse(o.preparingAt)) / 60000);
  return { minutes: Math.max(o.status === 'preparing' ? 1 : s.prepMinutes, Math.min(minutes, 180)), ahead };
}

function publicOrder(o) {
  return {
    id: o.id,
    createdAt: o.createdAt,
    status: o.status,
    items: o.items,
    no: o.no || null,
    subtotal: o.subtotal,
    discount: o.discount || 0,
    promo: o.promo ? o.promo.code : '',
    taxPercent: o.taxPercent,
    tax: o.tax,
    total: o.total,
    type: o.type || 'dine',
    fee: o.fee || 0,
    eta: etaOf(o),
    customer: { name: o.customer.name, table: o.customer.table, ...(o.customer.address ? { address: o.customer.address } : {}), ...(o.customer.pickupAt ? { pickupAt: o.customer.pickupAt } : {}) },
    branch: o.branch ? { code: o.branch.code, name: o.branch.name } : null,
    push: !!o.push,
    payment: {
      method: o.payment.method,
      expiresAt: o.payment.expiresAt,
      claimedAt: o.payment.claimedAt || null,
      paidAt: o.payment.paidAt || null,
      qrPayload: o.status === 'pending_payment' ? dynamicPayload(o.total) : ''
    }
  };
}

// Pesanan kedaluwarsa jika tidak dibayar. Jika pelanggan sudah menekan "Saya sudah bayar",
// pesanan menunggu kasir dan tidak kedaluwarsa otomatis.
function expireIfNeeded(order) {
  if (order.status === 'pending_payment' && !order.payment.claimedAt &&
      Date.now() > new Date(order.payment.expiresAt).getTime() + PAY_GRACE_MS) {
    order.status = 'expired';
    releaseStock(order);
    db.save();
    emitOrder(order);
    pushStatus(order);
  }
}

function sweepExpired() { for (const o of db.orders) if (o.status === 'pending_payment') expireIfNeeded(o); }
setInterval(sweepExpired, 60000).unref();

// ---------- Auth admin ----------
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', auth.secret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function verifyToken(token) {
  if (typeof token !== 'string') return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const exp = crypto.createHmac('sha256', auth.secret()).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(exp);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp > Date.now() && p.v === auth.version() ? p : null;
  } catch { return null; }
}
const bearer = req => { const h = req.get('authorization') || ''; return verifyToken(h.startsWith('Bearer ') ? h.slice(7) : ''); };
// Token admin penuh tidak punya field "s"; token layar dapur (s: 'kitchen') hanya berlaku untuk /api/kitchen.
// Pengguna admin dibaca dari token, tetapi peran dan status akun selalu dari database,
// sehingga akun yang dinonaktifkan, dihapus, atau diganti password langsung kehilangan akses.
function adminUser(p) {
  if (!p || p.s) return null;
  if (p.i) {
    const st = staff.find(p.i);
    if (!st || st.disabled || p.k !== staff.key(st)) return null;
    return { id: st.id, name: st.username, role: st.role, branch: st.branch || '' };
  }
  return { id: 'root', name: p.u, role: 'owner', branch: '' };
}
// Tiap peran hanya boleh yang tertulis di sini; semua rute lain khusus Admin (owner).
const COMMON_ALLOWED = [['GET', /^\/api\/admin\/me$/], ['POST', /^\/api\/admin\/me\/password$/]];
const ROLE_ALLOWED = {
  cashier: [...COMMON_ALLOWED, ['GET', /^\/api\/admin\/(orders|stream|branches|calls|shift|shifts|reservations)$/], ['PATCH', /^\/api\/admin\/(orders|reservations)\/[^/]+$/], ['POST', /^\/api\/admin\/orders$/], ['POST', /^\/api\/admin\/calls\/[^/]+\/done$/], ['POST', /^\/api\/admin\/shift\/(open|close)$/]],
  warehouse: [...COMMON_ALLOWED, ['GET', /^\/api\/admin\/(menu|branches|stock-log)$/], ['PUT', /^\/api\/admin\/branches\/[^/]+\/(stock|stock-count)$/], ['POST', /^\/api\/admin\/branches\/[^/]+\/stock-reset$/]],
  cook: [...COMMON_ALLOWED] // koki memakai layar dapur (/api/kitchen)
};
const ROLE_LABEL = { owner: 'Admin', cashier: 'Kasir', warehouse: 'Gudang', cook: 'Koki' };
// Langkah status yang boleh dikerjakan kasir (koki memajukan "disiapkan" dan "siap").
const CASHIER_STATUS = ['paid', 'cancelled', 'completed'];

// Log aktivitas: siapa mengerjakan apa. Disimpan di pengaturan (ikut cadangan), 500 terbaru.
const AUDIT_MAX = 500;
function audit(user, action, detail, branchId) {
  const a = Array.isArray(db.settings.audit) ? db.settings.audit : (db.settings.audit = []);
  a.unshift({ t: new Date().toISOString(), u: user.name, r: user.role, a: action, d: String(detail || '').slice(0, 200), b: branchId || '' });
  if (a.length > AUDIT_MAX) a.length = AUDIT_MAX;
}
// "Terakhir aktif": dicatat paling sering sekali per menit per pengguna.
const lastTouch = new Map();
function touchSeen(u) {
  const now = Date.now();
  if (now - (lastTouch.get(u.id) || 0) < 60000) return;
  lastTouch.set(u.id, now);
  const iso = new Date(now).toISOString();
  if (u.id === 'root') db.settings.rootSeen.lastSeen = iso;
  else { const st = staff.find(u.id); if (st) st.lastSeen = iso; }
  db.save();
}
function markLogin(u) {
  const iso = new Date().toISOString();
  if (u.id === 'root') { db.settings.rootSeen.lastLogin = iso; db.settings.rootSeen.lastSeen = iso; }
  else { const st = staff.find(u.id); if (st) { st.lastLogin = iso; st.lastSeen = iso; } }
  lastTouch.set(u.id, Date.now());
  audit(u, 'masuk', '');
  db.save();
}
function adminAuth(req, res, next) {
  const u = adminUser(bearer(req));
  if (!u) return res.status(401).json({ error: 'Sesi berakhir. Masuk lagi.' });
  if (u.role !== 'owner') {
    const path = req.baseUrl + req.path;
    if (!(ROLE_ALLOWED[u.role] || []).some(([m, re]) => m === req.method && re.test(path))) return res.status(403).json({ error: `Akun ${ROLE_LABEL[u.role] || u.role} tidak punya izin untuk ini. Hubungi admin.` });
  }
  req.user = u;
  touchSeen(u);
  next();
}
const inScope = (req, branchId) => !req.user.branch || req.user.branch === branchId;
// PIN dapur disimpan sebagai hash scrypt; token dapur otomatis tidak berlaku bila PIN diganti.
const pinKey = () => String(db.settings.kitchenPinHash || '').slice(0, 16);
function pinHash(pin) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + crypto.scryptSync(pin, salt, 32).toString('hex');
}
function pinOk(pin) {
  const [salt, hash] = String(db.settings.kitchenPinHash || '').split(':');
  if (!salt || !hash) return false;
  const got = crypto.scryptSync(String(pin), Buffer.from(salt, 'hex'), 32);
  return crypto.timingSafeEqual(got, Buffer.from(hash, 'hex'));
}
function kitchenAuth(req, res, next) {
  const p = bearer(req);
  if (p && p.s) {
    if (!(p.s === 'kitchen' && p.k && p.k === pinKey())) return res.status(401).json({ error: 'Sesi dapur berakhir. Masukkan PIN lagi.' });
    req.kuser = { id: 'pin', name: 'dapur (PIN)', role: 'cook', branch: '' };
    return next();
  }
  // Akun koki (atau Admin) masuk dengan username dan password.
  const u = adminUser(p);
  if (!u || (u.role !== 'cook' && u.role !== 'owner')) return res.status(401).json({ error: 'Sesi dapur berakhir. Masuk lagi.' });
  req.kuser = u;
  touchSeen(u);
  next();
}

// ---------- Gambar QRIS ----------
function sniffImage(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}
function removeQrisFiles(except) {
  for (const ext of QRIS_EXT) {
    if (ext === except) continue;
    try { fs.unlinkSync(path.join(DATA_DIR, `qris.${ext}`)); } catch { /* tidak ada */ }
  }
}

// Gambar menu: hasil unggahan (di penyimpanan gambar) diutamakan, lalu URL luar.
const menuImage = m => (m.image && db.media[m.image] ? `/api/media/${m.image}` : (m.imageUrl || ''));
// Hapus gambar yang sudah tidak dipakai menu mana pun.
function pruneMedia() {
  const used = new Set(db.menu.map(m => m.image).filter(Boolean));
  let n = 0;
  for (const id of Object.keys(db.media)) if (!used.has(id)) { delete db.media[id]; n++; }
  if (n) db.saveMedia();
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  res.set('Permissions-Policy', 'geolocation=()');
  next();
});

// Unggah QRIS memakai parser JSON sendiri (batas lebih besar), jadi harus sebelum parser global.
app.put('/api/admin/qris', adminAuth, express.json({ limit: '3mb' }), (req, res) => {
  const data = req.body && typeof req.body.image === 'string' ? req.body.image : '';
  const comma = data.indexOf(',');
  if (comma < 0 || !/^data:image\/(png|jpeg|webp);base64$/.test(data.slice(0, comma))) {
    return res.status(400).json({ error: 'File harus berupa gambar PNG, JPG, atau WebP.' });
  }
  const buf = Buffer.from(data.slice(comma + 1), 'base64');
  if (buf.length > MAX_QRIS_BYTES) return res.status(400).json({ error: 'Ukuran gambar maksimal 2 MB.' });
  const ext = sniffImage(buf);
  if (!ext) return res.status(400).json({ error: 'Isi file bukan gambar PNG, JPG, atau WebP yang valid.' });

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const target = path.join(DATA_DIR, `qris.${ext}`);
  fs.writeFileSync(target + '.tmp', buf);
  fs.renameSync(target + '.tmp', target);
  removeQrisFiles(ext);
  db.settings.qrisImage = `qris.${ext}`;
  db.settings.qrisVersion = Date.now();
  // Teks QRIS ikut disimpan jika terbaca dari gambar; jika tidak, kosongkan agar tidak memakai teks QRIS lama.
  const pl = req.body && typeof req.body.payload === 'string' ? req.body.payload.trim() : '';
  const chk = pl ? qris.validate(pl) : null;
  db.settings.qrisPayload = chk && chk.ok ? pl : '';
  if (chk && chk.ok && chk.merchant && !db.settings.qrisMerchant) db.settings.qrisMerchant = chk.merchant;
  db.save();
  res.json({ qrisImage: db.settings.qrisImage, qrisVersion: db.settings.qrisVersion, dynamic: !!db.settings.qrisPayload });
});

// Unggah foto menu. Browser admin mengecilkan gambar dulu (maks. ±900 px), server tetap membatasi ukuran.
// Pulihkan dari berkas cadangan (unggahan) atau dari salinan otomatis di server ({ fromBackup: nama }).
app.post('/api/admin/restore', adminAuth, express.json({ limit: '60mb' }), (req, res) => {
  let snap = req.body;
  if (snap && typeof snap.fromBackup === 'string') {
    snap = backup.read(snap.fromBackup);
    if (!snap) return res.status(404).json({ error: 'Salinan cadangan tidak ditemukan atau rusak.' });
  }
  const err = db.checkSnapshot(snap);
  if (err) return res.status(400).json({ error: err });
  let safety = null;
  if (backup.persistent) { try { safety = backup.write(`pra-pulihkan-${backup.full(new Date())}.json.gz`); backup.tick(); } catch { /* lanjut tanpa salinan pengaman */ } }
  const e2 = db.importAll(snap);
  if (e2) return res.status(400).json({ error: e2 });
  audit(req.user, 'pemulihan', `Data dipulihkan: ${db.orders.length} pesanan, ${db.menu.length} menu`); db.save();
  bus.emit('orders');
  res.json({ ok: true, safety, orders: db.orders.length, menu: db.menu.length, branches: db.branches.length });
});

app.post('/api/admin/media', adminAuth, express.json({ limit: '2mb' }), (req, res) => {
  const data = req.body && typeof req.body.image === 'string' ? req.body.image : '';
  const comma = data.indexOf(',');
  if (comma < 0 || !/^data:image\/(png|jpeg|webp);base64$/.test(data.slice(0, comma))) {
    return res.status(400).json({ error: 'File harus berupa gambar PNG, JPG, atau WebP.' });
  }
  const buf = Buffer.from(data.slice(comma + 1), 'base64');
  if (buf.length > MAX_MEDIA_BYTES) return res.status(400).json({ error: 'Ukuran gambar maksimal 1,5 MB.' });
  const ext = sniffImage(buf);
  if (!ext) return res.status(400).json({ error: 'Isi file bukan gambar PNG, JPG, atau WebP yang valid.' });
  if (Object.keys(db.media).length >= 300) return res.status(400).json({ error: 'Penyimpanan gambar penuh. Hapus menu yang tidak dipakai dulu.' });
  const id = 'img-' + crypto.randomBytes(8).toString('hex');
  db.media[id] = { mime: { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[ext], data: buf.toString('base64'), size: buf.length, createdAt: new Date().toISOString() };
  db.saveMedia();
  res.status(201).json({ id, url: `/api/media/${id}` });
});

app.use(express.json({ limit: '50kb' }));

// ---------- API publik ----------
app.get('/api/config', (req, res) => {
  const s = db.settings;
  res.json({
    name: s.name, tagline: s.tagline, address: s.address, hours: s.hours,
    branches: db.branches.map(publicBranch),
    open: s.open, taxPercent: s.taxPercent, types: typeConfig(), reservations: !!s.resvOn,
    payment: (() => { const q = qrisSource(); return { ready: !!q, merchant: q ? q.merchant : '', version: q ? q.version : 0, dynamic: !!dynamicPayload(1000) }; })()
  });
});

// Menu untuk satu cabang (?cabang=kode): menu yang habis di cabang itu ditandai tidak tersedia.
app.get('/api/menu', (req, res) => {
  const b = findBranch(req.query.cabang);
  sweepExpired(); // pesanan yang tidak dibayar mengembalikan stoknya
  const now = nowLocal();
  res.json(db.menu.map(m => {
    const left = stockOf(b, m.id);
    const why = whyUnavailable(m, b, now), price = priceOf(m, now);
    return {
      id: m.id, category: m.category, name: m.name, desc: m.desc, price, emoji: m.emoji, imageUrl: menuImage(m), available: !why, options: m.options || [],
      ...(price !== m.price ? { basePrice: m.price, promoPrice: true } : {}),
      ...(why === 'schedule' || (m.schedule && !why) ? { hours: schedule.windowText(m.schedule) } : {}),
      ...(why === 'today' ? { soldToday: true } : {}),
      ...(left === null ? {} : { left })
    };
  }));
});

// QRIS yang dipakai: hasil unggahan admin; jika belum ada, QRIS bawaan project (assets/qris-default.png).
// QRIS bawaan ikut ter-deploy bersama kode, jadi tetap ada walau disk hosting dikosongkan.
const DEFAULT_QRIS = path.join(__dirname, 'assets', 'qris-default.png');
const DEFAULT_META = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'assets', 'qris-default.json'), 'utf8')); } catch { return {}; } })();
const DEFAULT_MERCHANT = String(DEFAULT_META.merchant || '');
const DEFAULT_PAYLOAD = qris.validate(DEFAULT_META.payload).ok ? DEFAULT_META.payload : '';
function qrisSource() {
  const s = db.settings;
  const m = /^qris\.(png|jpg|webp)$/.exec(s.qrisImage || '');
  const up = m && path.join(DATA_DIR, m[0]);
  if (up && fs.existsSync(up)) return { file: up, uploaded: true, merchant: s.qrisMerchant || '', version: s.qrisVersion || 0, payload: s.qrisPayload || '' };
  if (fs.existsSync(DEFAULT_QRIS)) return { file: DEFAULT_QRIS, uploaded: false, merchant: s.qrisMerchant || DEFAULT_MERCHANT, version: 1, payload: DEFAULT_PAYLOAD };
  return null;
}

app.get('/api/qris', (req, res) => {
  const q = qrisSource();
  if (!q) return res.status(404).json({ error: 'Gambar QRIS belum diunggah.' });
  res.set('Cache-Control', 'no-cache');
  res.sendFile(q.file);
});

// Gambar menu: dibaca dari penyimpanan gambar. id acak dan tidak berubah, jadi aman di-cache lama.
app.get('/api/media/:id', (req, res) => {
  const m = db.media[req.params.id];
  if (!m) return res.status(404).end();
  res.set('Content-Type', m.mime);
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.send(Buffer.from(m.data, 'base64'));
});


// Tipe pesanan: makan di tempat (dine), ambil sendiri (pickup), atau diantar (delivery).
const ORDER_TYPES = ['dine', 'pickup', 'delivery'];
function typeConfig() {
  const s = db.settings;
  return { pickup: !!s.pickupOn, delivery: !!s.deliveryOn, fee: s.deliveryFee || 0, min: s.deliveryMin || 0, freeAbove: s.deliveryFreeAbove || 0, note: s.deliveryNote || '' };
}
// Validasi tipe dan hitung ongkir dari subtotal setelah potongan. strict = pelanggan (harus diaktifkan di pengaturan).
function resolveType(body, afterDiscount, strict) {
  const type = ORDER_TYPES.includes(body.type) ? body.type : 'dine';
  const c = typeConfig();
  if (strict && type === 'pickup' && !c.pickup) return { status: 400, error: 'Ambil sendiri belum dibuka oleh restoran.' };
  if (strict && type === 'delivery' && !c.delivery) return { status: 400, error: 'Pesan antar belum dibuka oleh restoran.' };
  let fee = 0;
  if (type === 'delivery') {
    if (c.min && afterDiscount < c.min) return { status: 400, error: `Pesanan antar minimal ${rpFmt(c.min)} (sebelum pajak). Tambah menu dulu.` };
    fee = c.freeAbove && afterDiscount >= c.freeAbove ? 0 : c.fee;
  }
  return { type, fee };
}
// Data pelanggan menurut tipe. Antar wajib punya alamat dan nomor HP; makan di tempat memakai nomor meja.
function readCustomer(body, type, strict) {
  const c = body.customer || {};
  const out = { name: str(c.name, 60), phone: str(c.phone, 20), table: type === 'dine' ? str(c.table, 10) : '' };
  if (type === 'delivery') out.address = str(c.address, 200);
  if (type === 'pickup' && c.pickupAt) out.pickupAt = str(c.pickupAt, 5);
  if (out.phone && !/^[0-9+\-\s]{6,20}$/.test(out.phone)) return { error: 'Nomor HP tidak valid.' };
  if (type === 'delivery' && strict) {
    if (!out.phone) return { error: 'Nomor HP wajib diisi untuk pesan antar, supaya kurir bisa menghubungimu.' };
    if (!out.address || out.address.length < 8) return { error: 'Isi alamat antar yang lengkap (jalan, nomor, patokan).' };
  }
  if (out.pickupAt && !/^([01]\d|2[0-3]):[0-5]\d$/.test(out.pickupAt)) delete out.pickupAt;
  return { value: out };
}

// Validasi item, hitung harga di server, dan periksa stok. Dipakai pesanan pelanggan dan pesanan manual kasir.
function prepareOrder(body, branch, opts = {}) {
  const s = db.settings;
  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 50) {
    return { status: 400, error: 'Pesanan kosong.' };
  }
  sweepExpired();
  // Baris pesanan digabung bila menu dan pilihannya sama.
  const merged = new Map();
  for (const it of body.items) {
    const qty = Number(it && it.qty);
    if (!it || typeof it.id !== 'string' || !Number.isInteger(qty) || qty < 1 || qty > 20) {
      return { status: 400, error: 'Data pesanan tidak valid.' };
    }
    const m = db.menu.find(x => x.id === it.id);
    const why = m && !opts.lenient ? whyUnavailable(m, branch) : (m ? '' : 'off');
    if (why === 'schedule') return { status: 409, error: `Menu "${m.name}" hanya tersedia ${schedule.windowText(m.schedule)}. Perbarui pesananmu.` };
    if (why) return { status: 409, error: `Menu "${m ? m.name : it.id}" sedang habis di ${branch.name}. Perbarui pesananmu.` };
    const r = resolveSelection(m, it.sel);
    if (r.error) return { status: 409, error: r.error };
    const key = m.id + '|' + r.picked.map(p => p.gid + ':' + p.cid).sort().join(',');
    const cur = merged.get(key) || { m, picked: r.picked, qty: 0, note: '' };
    cur.qty += qty;
    cur.note = cur.note || str(it.note, 100);
    merged.set(key, cur);
  }

  const items = [];
  const nowT = nowLocal();
  for (const v of merged.values()) {
    if (v.qty > 20) return { status: 400, error: 'Maksimal 20 porsi per menu.' };
    const extra = v.picked.reduce((a, p) => a + p.price, 0);
    const unit = priceOf(v.m, nowT);
    items.push({
      id: v.m.id, name: v.m.name, price: unit + extra, basePrice: unit, qty: v.qty, note: v.note,
      options: v.picked.map(p => ({ group: p.group, name: p.name, price: p.price })),
      sel: v.picked.reduce((a, p) => { (a[p.gid] = a[p.gid] || []).push(p.cid); return a; }, {})
    });
  }

  // Stok: semua baris dari menu yang sama berbagi satu sisa porsi.
  const per = new Map();
  for (const v of merged.values()) per.set(v.m.id, { m: v.m, q: (per.get(v.m.id) || { q: 0 }).q + v.qty });
  const holds = {};
  for (const [id, { m, q }] of per) {
    const left = stockOf(branch, id);
    if (left === null) continue;
    if (opts.lenient) { holds[id] = Math.min(q, left); continue; } // pesanan offline sudah dilayani: tahan sebanyak yang ada
    if (q > left) return { status: 409, error: `Stok "${m.name}" tinggal ${left} porsi di ${branch.name}. Kurangi jumlahnya.` };
    holds[id] = q;
  }

  // Harga selalu dihitung ulang di server dari daftar menu.
  const subtotal = items.reduce((a, i) => a + i.price * i.qty, 0);
  // Kode promo: potongan dihitung dari subtotal, pajak dari subtotal setelah potongan.
  let discount = 0, promo = null, promoRef = null;
  const code = str(body.promo, 20).toUpperCase().replace(/\s+/g, '');
  if (code) {
    const p = (s.promos || []).find(x => x.code === code);
    const e = p ? promoLib.evaluate(p, { subtotal, branchId: branch.id }) : { error: 'Kode promo tidak ditemukan.' };
    if (e.error) return { status: 400, error: e.error };
    discount = e.discount; promoRef = p; promo = { id: p.id, code: p.code, label: promoLib.label(p) };
  }
  const tax = Math.round(((subtotal - discount) * s.taxPercent) / 100);
  const ty = resolveType(body, subtotal - discount, opts.strict !== false);
  if (ty.error) return ty;
  const total = subtotal - discount + tax + ty.fee;
  if (total < 1000) return { status: 400, error: 'Total pesanan terlalu kecil.' };
  return { items, subtotal, discount, promo, promoRef, tax, total, holds, type: ty.type, fee: ty.fee };
}

const ORDER_RATE = Number(process.env.ORDER_RATE_PER_MIN) || 10; // pesanan per menit per IP; batas lain mengikutinya
app.post('/api/orders', limiter(ORDER_RATE, 60000), (req, res) => {
  const s = db.settings;
  if (!s.open) return res.status(403).json({ error: 'Restoran sedang tutup. Pemesanan belum bisa dilakukan.' });
  if (!qrisSource()) return res.status(503).json({ error: 'Pembayaran QRIS belum diatur oleh restoran. Silakan hubungi kasir.' });

  const body = req.body || {};
  const type = ORDER_TYPES.includes(body.type) ? body.type : 'dine';
  const cu = readCustomer(body, type, true);
  if (cu.error) return res.status(400).json({ error: cu.error });
  if (!cu.value.name) return res.status(400).json({ error: 'Nama pemesan wajib diisi.' });

  // Pengunjung dikenali lewat cabang toko yang dipilih. Dicek ulang di server.
  const branch = findBranch(body.branch);
  if (!branch) return res.status(400).json({ error: 'Pilih cabang toko dulu sebelum memesan.' });
  if (!branch.open) return res.status(403).json({ error: `${branch.name} sedang tutup. Pilih cabang lain atau coba lagi nanti.` });

  const r = prepareOrder(body, branch);
  if (r.error) return res.status(r.status).json({ error: r.error });
  const { items, subtotal, discount, promo, tax, total, holds } = r;

  const order = {
    id: newOrderId(),
    createdAt: new Date().toISOString(),
    status: 'pending_payment',
    no: nextNo(branch),
    type: r.type, ...(r.fee ? { fee: r.fee } : {}),
    items, subtotal, ...(promo ? { discount, promo: { id: promo.id, code: promo.code } } : {}), taxPercent: s.taxPercent, tax, total,
    customer: cu.value,
    branch: { id: branch.id, code: branch.code, name: branch.name },
    payment: { method: 'qris_static', expiresAt: new Date(Date.now() + PAY_WINDOW_MIN * 60000).toISOString(), claimedAt: null, paidAt: null }
  };
  if (Object.keys(holds).length) {
    order.holds = holds;
    for (const [id, q] of Object.entries(holds)) branch.stock[id] -= q;
  }
  if (r.promoRef) r.promoRef.used++;
  db.orders.push(order);
  db.save();
  emitOrder(order);
  res.status(201).json(publicOrder(order));
});

// Hitung ulang total di server (termasuk kode promo) untuk ditampilkan sebelum pelanggan memesan.
app.post('/api/quote', limiter(ORDER_RATE * 6, 60000), (req, res) => {
  const branch = findBranch(req.body && req.body.branch);
  if (!branch) return res.status(400).json({ error: 'Pilih cabang dulu.' });
  const r = prepareOrder(req.body || {}, branch);
  if (r.error) return res.status(r.status).json({ error: r.error });
  res.json({ subtotal: r.subtotal, discount: r.discount, tax: r.tax, fee: r.fee || 0, type: r.type, total: r.total, taxPercent: db.settings.taxPercent, promo: r.promo ? { code: r.promo.code, label: r.promo.label } : null });
});

app.get('/api/orders/:id', (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
  expireIfNeeded(order);
  res.json(publicOrder(order));
});

// Pelanggan menekan "Saya sudah bayar". Ini hanya menandai; kasir yang mengonfirmasi.
// ---- Notifikasi push ----
const PUSH_OPEN = ['pending_payment', 'paid', 'preparing', 'ready'];
app.get('/api/push/key', (req, res) => res.json({ publicKey: push.publicKey }));
app.post('/api/orders/:id/push', limiter(ORDER_RATE * 2, 60000), (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
  if (!PUSH_OPEN.includes(order.status)) return res.status(409).json({ error: 'Pesanan ini sudah selesai.' });
  const ep = push.allowedEndpoint(req.body && req.body.subscription && req.body.subscription.endpoint);
  if (!ep) return res.status(400).json({ error: 'Langganan notifikasi tidak valid.' });
  order.push = { endpoint: ep, at: Date.now() };
  db.save();
  res.json({ ok: true });
});
app.delete('/api/orders/:id/push', limiter(ORDER_RATE * 2, 60000), (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
  delete order.push;
  db.save();
  res.json({ ok: true });
});
// Dipanggil service worker saat ada ping: kembalikan teks notifikasi untuk pesanan milik langganan itu.
app.post('/api/push/inbox', limiter(ORDER_RATE * 6, 60000), (req, res) => {
  const ep = req.body && req.body.endpoint;
  const mine = typeof ep === 'string' ? db.orders.filter(o => o.push && o.push.endpoint === ep) : [];
  const o = mine.sort((a, b) => (b.push.at || 0) - (a.push.at || 0))[0];
  const name = db.settings.name;
  if (!o) return res.json({ title: name, body: 'Ada pembaruan untuk pesananmu.', url: '/', tag: 'pesanan' });
  const code = o.id.slice(-6);
  const text = {
    paid: ['Pembayaran diterima', 'Pesananmu sudah masuk ke dapur.'],
    preparing: ['Pesananmu sedang disiapkan', 'Dapur sedang memasak.'],
    ready: ['Pesananmu siap!', o.type === 'delivery' ? 'Kurir segera mengantar ke alamatmu.' : o.customer.table ? `Segera diantar ke Meja ${o.customer.table}.` : 'Silakan ambil pesananmu.'],
    cancelled: ['Pesanan dibatalkan', 'Hubungi kasir jika kamu sudah membayar.']
  }[o.status] || ['Pembaruan pesanan', 'Buka untuk melihat status pesananmu.'];
  res.json({ title: text[0], body: `${text[1]} (${name} · ${code})`, url: `/bayar.html?o=${encodeURIComponent(o.id)}`, tag: 'pesanan-' + code });
});

app.post('/api/orders/:id/claim', limiter(20, 60000), (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
  expireIfNeeded(order);
  if (order.status !== 'pending_payment') return res.status(409).json({ error: 'Pesanan ini sudah tidak menunggu pembayaran.' });
  if (!order.payment.claimedAt) {
    order.payment.claimedAt = new Date().toISOString();
    db.save();
    emitOrder(order);
  }
  res.json(publicOrder(order));
});

// Aliran status untuk satu pesanan (halaman bayar pelanggan).
app.get('/api/orders/:id/events', (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
  if (streams >= MAX_STREAMS) return res.status(503).json({ error: 'Terlalu banyak koneksi. Coba lagi sebentar.' });
  let last = '';
  const send = () => {
    const data = JSON.stringify(publicOrder(order));
    if (data === last) return;
    last = data;
    res.write(`event: order\ndata: ${data}\n\n`);
  };
  const close = openStream(req, res, () => { expireIfNeeded(order); send(); });
  const on = () => send();
  bus.on('o:' + order.id, on);
  send();
  req.on('close', () => close(() => bus.off('o:' + order.id, on)));
});

// ---------- Admin ----------
app.get('/api/admin/status', (req, res) => res.json({ mode: auth.mode() }));

const issue = () => sign({ u: auth.username(), v: auth.version(), exp: Date.now() + 12 * 3600 * 1000 });
// Tablet dapur dipakai seharian, jadi sesi koki lebih panjang (7 hari). Tetap bisa dicabut kapan saja.
const issueStaff = st => sign({ u: st.username, i: st.id, k: staff.key(st), v: auth.version(), exp: Date.now() + (st.role === 'cook' ? 7 * 24 : 12) * 3600 * 1000 });

app.post('/api/admin/login', limiter(Number(process.env.LOGIN_RATE_PER_10MIN) || 10, 10 * 60000), (req, res) => {
  const { username, password } = req.body || {};
  const u = String(username || '').trim(), pw = String(password || '');
  if (auth.mode() !== 'setup' && auth.verify(u, pw)) { markLogin({ id: 'root', name: auth.username(), role: 'owner' }); return res.json({ token: issue(), role: 'owner' }); }
  const st = staff.verify(u, pw);
  if (st) { markLogin({ id: st.id, name: st.username, role: st.role }); return res.json({ token: issueStaff(st), role: st.role }); }
  if (auth.mode() === 'setup' && !staff.all().length) return res.status(409).json({ error: 'Akun admin belum dibuat.' });
  if (u) { audit({ name: u.slice(0, 30), role: '-' }, 'login_gagal', 'Username atau password salah'); db.save(); }
  res.status(401).json({ error: 'Username atau password salah.' });
});

// Pembuatan akun pertama: butuh kode setup yang hanya tampil di terminal server
app.post('/api/admin/setup', limiter(8, 10 * 60000), (req, res) => {
  const { code, username, password } = req.body || {};
  const err = auth.setup(code, String(username || '').trim(), password);
  if (err) return res.status(400).json({ error: err });
  res.json({ token: issue() });
});

const admin = express.Router();
admin.use(adminAuth);

admin.get('/me', (req, res) => {
  const b = db.branches.find(x => x.id === req.user.branch);
  res.json({ name: req.user.name, restaurant: db.settings.name, role: req.user.role, root: req.user.id === 'root', branch: b ? { id: b.id, name: b.name } : null, tableCount: db.settings.tableCount });
});
// Staf mengganti password sendiri. Akun utama memakai /password.
admin.post('/me/password', limiter(8, 10 * 60000), (req, res) => {
  const st = req.user.id !== 'root' && staff.find(req.user.id);
  if (!st) return res.status(400).json({ error: 'Akun utama diganti lewat Pengaturan > Akun admin.' });
  const err = staff.changeOwn(st, String((req.body || {}).current || ''), (req.body || {}).password);
  if (err) return res.status(400).json({ error: err });
  db.save();
  res.json({ token: issueStaff(st) });
});

// ---- Riwayat stok (Admin dan Gudang) ----
admin.get('/stock-log', (req, res) => {
  const lim = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  res.json((db.settings.audit || []).filter(e => e.a.startsWith('stok') && (!req.user.branch || e.b === req.user.branch)).slice(0, lim));
});

// ---- Pemantauan pengguna (khusus Admin) ----
const ONLINE_MS = 5 * 60000;
admin.get('/users', (req, res) => {
  const now = Date.now(), log = db.settings.audit || [], seen = db.settings.rootSeen || {};
  const bname = id => (db.branches.find(b => b.id === id) || {}).name || '';
  const stat = name => {
    let confirmed = 0, manual = 0, cooked = 0;
    for (const o of db.orders) {
      if (o.payment && o.payment.confirmedBy === name) confirmed++;
      if (o.createdBy === name) manual++;
      if (o.kitchenBy === name) cooked++;
    }
    return { confirmed, manual, cooked, actions: log.filter(e => e.u === name).length };
  };
  const rows = [
    { id: 'root', username: auth.username(), role: 'owner', branch: '', disabled: false, root: true, createdAt: null, lastLogin: seen.lastLogin || null, lastSeen: seen.lastSeen || null },
    ...staff.all().map(st => staff.pub(st))
  ].map(u => ({ ...u, branchName: bname(u.branch), online: !u.disabled && !!u.lastSeen && now - Date.parse(u.lastSeen) < ONLINE_MS, stats: stat(u.username) }));

  // Pelanggan: dikelompokkan dari pesanan (nomor HP bila ada, kalau tidak nama). Tamu kasir tanpa HP tidak dihitung.
  const cm = new Map();
  for (const o of db.orders) {
    const phone = (o.customer.phone || '').replace(/\D/g, ''), nm = o.customer.name || '';
    if (!phone && o.source === 'kasir') continue;
    const key = phone || 'n:' + nm.toLowerCase();
    const c = cm.get(key) || { name: nm, phone: o.customer.phone || '', orders: 0, spent: 0, last: o.createdAt, branch: o.branch ? o.branch.name : '' };
    c.orders++;
    if (SOLD.includes(o.status)) c.spent += o.total;
    if (o.createdAt >= c.last) { c.last = o.createdAt; c.name = nm || c.name; c.branch = o.branch ? o.branch.name : c.branch; }
    cm.set(key, c);
  }
  const customers = [...cm.values()].sort((a, b) => (a.last < b.last ? 1 : -1));
  const day = now - 24 * 3600 * 1000;
  const byRole = {};
  for (const u of rows) byRole[u.role] = (byRole[u.role] || 0) + 1;
  res.json({
    summary: {
      users: rows.length, online: rows.filter(u => u.online).length, disabled: rows.filter(u => u.disabled).length, byRole,
      customers: customers.length, orders24h: db.orders.filter(o => Date.parse(o.createdAt) >= day).length,
      failedLogins24h: log.filter(e => e.a === 'login_gagal' && Date.parse(e.t) >= day).length
    },
    users: rows,
    customers: customers.slice(0, 100)
  });
});
admin.get('/audit', (req, res) => {
  const lim = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
  const u = typeof req.query.user === 'string' ? req.query.user : '';
  res.json((db.settings.audit || []).filter(e => !u || e.u === u).slice(0, lim));
});

// ---- Akun staf (khusus pemilik) ----
admin.get('/staff', (req, res) => res.json(staff.list()));
admin.post('/staff', limiter(20, 10 * 60000), (req, res) => {
  const r = staff.create(req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  audit(req.user, 'akun_buat', `${r.value.username} (${ROLE_LABEL[r.value.role]})`);
  db.save();
  res.status(201).json(staff.pub(r.value));
});
admin.put('/staff/:id', limiter(40, 10 * 60000), (req, res) => {
  const st = staff.find(req.params.id);
  if (!st) return res.status(404).json({ error: 'Akun tidak ditemukan.' });
  const b = req.body || {};
  if (st.id === req.user.id && (b.disabled || (b.role && b.role !== st.role))) return res.status(400).json({ error: 'Kamu tidak bisa menonaktifkan atau menurunkan akunmu sendiri.' });
  const err = staff.update(st, b);
  if (err) return res.status(400).json({ error: err });
  audit(req.user, 'akun_ubah', `${st.username}: ${ROLE_LABEL[st.role]}${st.disabled ? ', nonaktif' : ''}${b.password ? ', password direset' : ''}`);
  db.save();
  res.json(staff.pub(st));
});
admin.delete('/staff/:id', (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'Kamu tidak bisa menghapus akunmu sendiri.' });
  const gone = staff.find(req.params.id);
  if (!staff.remove(req.params.id)) return res.status(404).json({ error: 'Akun tidak ditemukan.' });
  audit(req.user, 'akun_hapus', gone.username);
  db.save();
  res.json({ ok: true });
});

admin.post('/password', limiter(8, 10 * 60000), (req, res) => {
  const { current, username, password } = req.body || {};
  const err = auth.change(String(current || ''), String(username || '').trim(), password);
  if (err) return res.status(400).json({ error: err });
  res.json({ token: issue() });
});

// Aliran untuk admin: tanda "ada perubahan pesanan"; browser lalu memuat ulang daftar.
function orderStream(req, res) {
  if (streams >= MAX_STREAMS) return res.status(503).json({ error: 'Terlalu banyak koneksi.' });
  const close = openStream(req, res);
  let timer = null;
  const on = () => { clearTimeout(timer); timer = setTimeout(() => res.write('event: orders\ndata: 1\n\n'), 150); };
  bus.on('orders', on);
  res.write('event: ready\ndata: 1\n\n');
  req.on('close', () => close(() => { clearTimeout(timer); bus.off('orders', on); }));
}
admin.get('/stream', orderStream);

admin.get('/orders', (req, res) => {
  sweepExpired();
  const list = db.orders.filter(o => !req.user.branch || (o.branch && o.branch.id === req.user.branch)).reverse().slice(0, 300).map(o => ({
    ...publicOrder(o),
    phone: o.customer.phone,
    confirmedBy: o.payment.confirmedBy || '',
    source: o.source || 'pelanggan',
    createdBy: o.createdBy || ''
  }));
  res.json(list);
});

// Pesanan manual di kasir (pelanggan datang langsung). Tunai langsung lunas; QRIS menunggu konfirmasi seperti biasa.
admin.post('/orders', limiter(120, 60000), (req, res) => {
  const body = req.body || {};
  // Pesanan dari antrean offline kasir: clientId menjamin satu pesanan hanya tercatat sekali walau dikirim ulang.
  const clientId = /^[A-Za-z0-9_-]{8,64}$/.test(String(body.clientId || '')) ? String(body.clientId) : '';
  if (clientId) {
    const dup = db.orders.find(o => o.clientId === clientId);
    if (dup) return res.status(200).json({ ...publicOrder(dup), duplicate: true });
  }
  const offline = !!clientId && body.offline === true;
  if (offline && body.payment !== 'cash') return res.status(400).json({ error: 'Pesanan offline hanya untuk pembayaran tunai.' });
  const branch = req.user.branch ? db.branches.find(b => b.id === req.user.branch) : findBranch(body.branch);
  if (!branch) return res.status(400).json({ error: 'Pilih cabang untuk pesanan ini.' });
  const mtype = ORDER_TYPES.includes(body.type) ? body.type : 'dine';
  const mc = readCustomer(body, mtype, false);
  if (mc.error) return res.status(400).json({ error: mc.error });
  if (!mc.value.name) mc.value.name = 'Tamu';
  const cash = body.payment === 'cash';
  if (!cash && !qrisSource()) return res.status(503).json({ error: 'QRIS belum diatur. Pilih bayar tunai atau atur QRIS dulu.' });
  const r = prepareOrder(body, branch, { strict: false, lenient: offline });
  if (r.error) return res.status(r.status).json({ error: r.error });
  let received = null, change = 0, shortBy = 0;
  if (cash) {
    received = body.cashReceived === undefined || body.cashReceived === '' ? r.total : Number(body.cashReceived);
    if (!Number.isInteger(received) || received < 0 || received > 100000000) return res.status(400).json({ error: 'Uang yang diterima tidak valid.' });
    if (received < r.total) {
      if (!offline) return res.status(400).json({ error: `Uang diterima kurang ${rpFmt(r.total - received)}.` });
      shortBy = r.total - received; // harga berubah sejak pesanan dicatat offline; uangnya sudah diterima, catat selisihnya
    } else change = received - r.total;
  }
  // Waktu transaksi offline memakai jam perangkat kasir, selama masih wajar (48 jam ke belakang).
  let at = Date.now();
  if (offline && body.at) { const t = Date.parse(body.at); if (Number.isFinite(t) && t > Date.now() - 48 * 3600000 && t < Date.now() + 5 * 60000) at = t; }
  const now = new Date(at).toISOString();
  const order = {
    id: newOrderId(), createdAt: now, status: cash ? 'paid' : 'pending_payment', no: nextNo(branch),
    type: r.type, ...(r.fee ? { fee: r.fee } : {}),
    items: r.items, subtotal: r.subtotal, ...(r.promo ? { discount: r.discount, promo: { id: r.promo.id, code: r.promo.code } } : {}), taxPercent: db.settings.taxPercent, tax: r.tax, total: r.total,
    customer: mc.value,
    branch: { id: branch.id, code: branch.code, name: branch.name },
    source: 'kasir', createdBy: req.user.name,
    ...(clientId ? { clientId } : {}), ...(offline ? { offline: true, offlineBy: str(body.offlineBy, 60) } : {}),
    payment: cash
      ? { method: 'cash', expiresAt: now, claimedAt: null, paidAt: now, confirmedBy: req.user.name, cashReceived: received, change }
      : { method: 'qris_static', expiresAt: new Date(Date.now() + PAY_WINDOW_MIN * 60000).toISOString(), claimedAt: null, paidAt: null }
  };
  if (Object.keys(r.holds).length) { order.holds = r.holds; for (const [id, q] of Object.entries(r.holds)) branch.stock[id] -= q; }
  if (r.promoRef) r.promoRef.used++;
  db.orders.push(order);
  const expected = Number(body.expectedTotal);
  const diff = offline && Number.isInteger(expected) && expected !== r.total ? r.total - expected : 0;
  audit(req.user, 'pesan_manual', `#${order.id.slice(-6)} ${cash ? 'tunai' : 'QRIS'} ${rpFmt(order.total)} di ${branch.name}${r.promo ? ' dengan kode ' + r.promo.code : ''}${offline ? ` (offline${order.offlineBy ? ', ' + order.offlineBy : ''}${diff ? ', selisih harga ' + rpFmt(Math.abs(diff)) : ''}${shortBy ? ', uang kurang ' + rpFmt(shortBy) : ''})` : ''}`, branch.id);
  db.save();
  emitOrder(order);
  res.status(201).json({ ...publicOrder(order), change, cashReceived: received, ...(shortBy ? { shortBy } : {}), ...(diff ? { priceDiff: diff } : {}) });
});

admin.patch('/orders/:id', (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order || !inScope(req, order.branch && order.branch.id)) return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
  const next = req.body && req.body.status;
  const allowed = {
    pending_payment: ['paid', 'cancelled'], // 'paid' = kasir mengonfirmasi uang sudah masuk
    paid: ['preparing', 'cancelled'],
    preparing: ['ready', 'cancelled'],
    ready: ['completed', 'cancelled'],
    completed: [], cancelled: [],
    expired: ['paid'] // pelanggan terlambat bayar tetapi uangnya masuk
  };
  if (!ORDER_STATUSES.includes(next) || !(allowed[order.status] || []).includes(next)) {
    return res.status(400).json({ error: 'Perubahan status tidak diizinkan.' });
  }
  if (req.user.role === 'cashier' && !CASHIER_STATUS.includes(next)) return res.status(403).json({ error: 'Langkah ini dikerjakan koki di layar dapur.' });
  const wasExpired = order.status === 'expired';
  const was = order.status;
  order.status = next;
  if (next === 'preparing') order.preparingAt = new Date().toISOString();
  if (next === 'paid') { order.payment.paidAt = new Date().toISOString(); order.payment.confirmedBy = req.user.name; if (wasExpired) holdStockAgain(order); }
  if (next === 'cancelled') releaseStock(order);
  audit(req.user, next === 'paid' ? 'bayar_konfirmasi' : next === 'cancelled' ? 'pesanan_batal' : 'pesanan_status', `#${order.id.slice(-6)} ${STATUS_TEXT[was] || was} ke ${STATUS_TEXT[next] || next}${next === 'paid' ? ' (' + rpFmt(order.total) + ')' : ''}`, order.branch && order.branch.id);
  db.save();
  emitOrder(order);
  pushStatus(order);
  res.json({ ok: true, status: next });
});

function readMenuBody(b, partial) {
  const out = {};
  if (!partial || b.name !== undefined) { out.name = str(b.name, 60); if (!out.name) return { error: 'Nama menu wajib diisi.' }; }
  if (!partial || b.category !== undefined) { if (!CATEGORIES.includes(b.category)) return { error: 'Kategori tidak valid.' }; out.category = b.category; }
  if (!partial || b.price !== undefined) {
    const p = Number(b.price);
    if (!Number.isInteger(p) || p < 0 || p > 10000000) return { error: 'Harga harus bilangan bulat rupiah (0 – 10.000.000).' };
    out.price = p;
  }
  if (b.desc !== undefined) out.desc = str(b.desc, 160);
  if (b.emoji !== undefined) out.emoji = str(b.emoji, 8) || '🍽️';
  if (b.imageUrl !== undefined) {
    const u = str(b.imageUrl, 300);
    if (u && !/^https?:\/\//i.test(u)) return { error: 'URL gambar harus diawali http:// atau https://' };
    out.imageUrl = u;
  }
  if (b.image !== undefined) {
    const id = str(b.image, 40);
    if (id && !db.media[id]) return { error: 'Gambar yang diunggah tidak ditemukan. Unggah ulang.' };
    out.image = id;
  }
  if (b.available !== undefined) out.available = !!b.available;
  if (b.dailyStock !== undefined) {
    if (b.dailyStock === null || b.dailyStock === '') out.dailyStock = null;
    else { const n = Number(b.dailyStock); if (!Number.isInteger(n) || n < 1 || n > 9999) return { error: 'Stok harian harus bilangan bulat 1 sampai 9.999, atau kosong bila tidak dibatasi.' }; out.dailyStock = n; }
  }
  if (b.options !== undefined) { const o = cleanOptions(b.options); if (o.error) return { error: o.error }; out.options = o.value; }
  if (b.schedule !== undefined) { const o = schedule.cleanSchedule(b.schedule); if (o.error) return { error: o.error }; out.schedule = o.value; }
  if (b.prices !== undefined) { const o = schedule.cleanPrices(b.prices); if (o.error) return { error: o.error }; out.prices = o.value; }
  if (b.soldToday !== undefined) out.soldOutOn = b.soldToday ? nowLocal().date : '';
  return { value: out };
}

admin.get('/menu', (req, res) => { const now = nowLocal(); res.json(db.menu.map(m => ({ ...m, photo: menuImage(m), soldToday: schedule.soldToday(m, now), priceNow: priceOf(m, now) }))); });
admin.post('/menu', (req, res) => {
  const r = readMenuBody(req.body || {}, false);
  if (r.error) return res.status(400).json({ error: r.error });
  const item = { id: 'm-' + crypto.randomBytes(4).toString('hex'), desc: '', emoji: '🍽️', available: true, options: [], dailyStock: null, ...r.value };
  db.menu.push(item);
  audit(req.user, 'menu_tambah', item.name);
  db.save();
  pruneMedia();
  res.status(201).json(item);
});
admin.put('/menu/:id', (req, res) => {
  const item = db.menu.find(m => m.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Menu tidak ditemukan.' });
  const r = readMenuBody(req.body || {}, true);
  if (r.error) return res.status(400).json({ error: r.error });
  Object.assign(item, r.value);
  audit(req.user, 'menu_ubah', item.name);
  db.save();
  pruneMedia();
  res.json(item);
});
admin.delete('/menu/:id', (req, res) => {
  const i = db.menu.findIndex(m => m.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Menu tidak ditemukan.' });
  const gone = db.menu.splice(i, 1)[0];
  audit(req.user, 'menu_hapus', gone.name);
  for (const b of db.branches) { b.soldOut = (b.soldOut || []).filter(x => x !== gone.id); if (b.stock) delete b.stock[gone.id]; }
  db.save();
  pruneMedia();
  res.json({ ok: true });
});

// ---- Cabang toko ----
function readBranchBody(b, current) {
  const out = {};
  if (!current || b.name !== undefined) { out.name = str(b.name, 60); if (!out.name) return { error: 'Nama cabang wajib diisi.' }; }
  if (!current || b.code !== undefined) {
    const code = String(b.code || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(code)) return { error: 'Kode cabang 2 – 30 karakter: huruf kecil, angka, atau tanda hubung.' };
    if (db.branches.some(x => x.code === code && (!current || x.id !== current.id))) return { error: 'Kode cabang sudah dipakai cabang lain.' };
    out.code = code;
  }
  if (b.address !== undefined) out.address = str(b.address, 200);
  if (b.hours !== undefined) out.hours = str(b.hours, 80);
  if (b.open !== undefined) out.open = !!b.open;
  return { value: out };
}
admin.get('/branches', (req, res) => {
  const counts = {};
  for (const o of db.orders) if (o.branch) counts[o.branch.id] = (counts[o.branch.id] || 0) + 1;
  res.json(db.branches.filter(b => inScope(req, b.id)).map(b => ({ ...b, orders: counts[b.id] || 0 })));
});
admin.post('/branches', (req, res) => {
  if (db.branches.length >= 50) return res.status(400).json({ error: 'Maksimal 50 cabang.' });
  const r = readBranchBody(req.body || {}, null);
  if (r.error) return res.status(400).json({ error: r.error });
  const item = { id: 'b-' + crypto.randomBytes(4).toString('hex'), address: '', hours: '', open: true, soldOut: [], stock: {}, ...r.value };
  db.branches.push(item);
  db.save();
  res.status(201).json(item);
});
admin.put('/branches/:id', (req, res) => {
  const item = db.branches.find(b => b.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Cabang tidak ditemukan.' });
  const r = readBranchBody(req.body || {}, item);
  if (r.error) return res.status(400).json({ error: r.error });
  Object.assign(item, r.value);
  db.save();
  res.json(item);
});
// Tandai menu habis / tersedia lagi di satu cabang saja.
admin.put('/branches/:id/stock', (req, res) => {
  const b = db.branches.find(x => x.id === req.params.id);
  if (!b || !inScope(req, b.id)) return res.status(404).json({ error: 'Cabang tidak ditemukan.' });
  const mid = str(req.body && req.body.menu, 40);
  if (!db.menu.some(m => m.id === mid)) return res.status(404).json({ error: 'Menu tidak ditemukan.' });
  const set = new Set(b.soldOut || []);
  if (req.body.available === false) set.add(mid); else set.delete(mid);
  b.soldOut = [...set];
  audit(req.user, 'stok_ketersediaan', `${db.menu.find(m => m.id === mid).name} di ${b.name}: ${req.body.available === false ? 'ditandai habis' : 'tersedia lagi'}`, b.id);
  db.save();
  res.json({ ok: true, soldOut: b.soldOut });
});
// Isi sisa porsi satu menu di satu cabang. qty kosong (null) = tidak dibatasi.
admin.put('/branches/:id/stock-count', (req, res) => {
  const b = db.branches.find(x => x.id === req.params.id);
  if (!b || !inScope(req, b.id)) return res.status(404).json({ error: 'Cabang tidak ditemukan.' });
  const mid = str(req.body && req.body.menu, 40);
  if (!db.menu.some(m => m.id === mid)) return res.status(404).json({ error: 'Menu tidak ditemukan.' });
  const q = req.body && req.body.qty;
  b.stock = b.stock || {};
  const before = stockOf(b, mid);
  const showQty = v => v === null ? 'tidak dibatasi' : `${v} porsi`;
  if (q === null || q === '' || q === undefined) delete b.stock[mid];
  else {
    const n = Number(q);
    if (!Number.isInteger(n) || n < 0 || n > 9999) return res.status(400).json({ error: 'Stok harus bilangan bulat 0 sampai 9.999.' });
    b.stock[mid] = n;
    if (n > 0) b.soldOut = (b.soldOut || []).filter(x => x !== mid);
  }
  audit(req.user, 'stok_isi', `${db.menu.find(m => m.id === mid).name} di ${b.name}: ${showQty(before)} menjadi ${showQty(stockOf(b, mid))}`, b.id);
  db.save();
  res.json({ ok: true, stock: b.stock, soldOut: b.soldOut });
});
// Awal hari: isi ulang stok semua menu yang punya stok harian.
admin.post('/branches/:id/stock-reset', (req, res) => {
  const b = db.branches.find(x => x.id === req.params.id);
  if (!b || !inScope(req, b.id)) return res.status(404).json({ error: 'Cabang tidak ditemukan.' });
  let n = 0;
  b.stock = b.stock || {};
  for (const m of db.menu) if (m.dailyStock) { b.stock[m.id] = m.dailyStock; b.soldOut = (b.soldOut || []).filter(x => x !== m.id); n++; }
  audit(req.user, 'stok_reset', `Stok harian diisi ulang untuk ${n} menu di ${b.name}`, b.id);
  db.save();
  res.json({ ok: true, count: n, stock: b.stock, soldOut: b.soldOut });
});
admin.delete('/branches/:id', (req, res) => {
  const i = db.branches.findIndex(b => b.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Cabang tidak ditemukan.' });
  if (db.branches.length === 1) return res.status(400).json({ error: 'Minimal harus ada satu cabang.' });
  db.branches.splice(i, 1);
  db.save();
  res.json({ ok: true });
});

// Atur teks QRIS tanpa mengunggah ulang gambar (mis. ditempel manual).
admin.put('/qris-payload', (req, res) => {
  const pl = String((req.body && req.body.payload) || '').trim();
  if (!pl) { db.settings.qrisPayload = ''; db.save(); return res.json({ ok: true, dynamic: false }); }
  const chk = qris.validate(pl);
  if (!chk.ok) return res.status(400).json({ error: chk.error });
  db.settings.qrisPayload = pl;
  if (chk.merchant && !db.settings.qrisMerchant) db.settings.qrisMerchant = chk.merchant;
  db.save();
  res.json({ ok: true, dynamic: true, merchant: chk.merchant });
});

admin.delete('/qris', (req, res) => {
  removeQrisFiles();
  db.settings.qrisPayload = '';
  db.settings.qrisImage = '';
  db.save();
  res.json({ ok: true });
});

// Data internal yang tidak boleh keluar lewat API pengaturan (ada endpoint khusus untuk tiap datanya).
const INTERNAL_SETTINGS = ['staff', 'audit', 'rootSeen', 'calls', 'shifts', 'promos', 'reservations', 'cloud'];
function settingsPub() {
  const o = { ...db.settings };
  for (const k of INTERNAL_SETTINGS) delete o[k];
  return o;
}
admin.get('/settings', (req, res) => {
  const q = qrisSource();
  const { qrisPayload, kitchenPinHash, ...pub } = settingsPub();
  res.json({ ...pub, kitchenPinSet: !!kitchenPinHash, qrisReady: !!q, qrisIsDefault: !!q && !q.uploaded, qrisDefaultMerchant: DEFAULT_MERCHANT, qrisHasPayload: !!(q && q.payload), qrisDynamic: db.settings.qrisDynamic !== false });
});
admin.put('/settings', (req, res) => {
  const b = req.body || {};
  const s = db.settings;
  const next = { ...s };
  if (b.name !== undefined) { next.name = str(b.name, 60); if (!next.name) return res.status(400).json({ error: 'Nama restoran wajib diisi.' }); }
  if (b.tagline !== undefined) next.tagline = str(b.tagline, 120);
  if (b.address !== undefined) next.address = str(b.address, 200);
  if (b.hours !== undefined) next.hours = str(b.hours, 80);
  if (b.qrisMerchant !== undefined) next.qrisMerchant = str(b.qrisMerchant, 80);
  if (b.taxPercent !== undefined) {
    const t = Number(b.taxPercent);
    if (!Number.isFinite(t) || t < 0 || t > 30) return res.status(400).json({ error: 'Pajak harus 0 – 30%.' });
    next.taxPercent = t;
  }
  for (const [k, lo, hi, label] of [['prepMinutes', 1, 120, 'Waktu dasar'], ['prepPerOrder', 0, 30, 'Tambahan per antrean'], ['tableCount', 0, 200, 'Jumlah meja']]) {
    if (b[k] === undefined) continue;
    const n = Number(b[k]);
    if (!Number.isInteger(n) || n < lo || n > hi) return res.status(400).json({ error: `${label} harus bilangan bulat ${lo} – ${hi}.` });
    next[k] = n;
  }
  if (b.resvOn !== undefined) next.resvOn = !!b.resvOn;
  if (b.resvAuto !== undefined) next.resvAuto = !!b.resvAuto;
  for (const [k, lo, hi, label] of [['resvSeats', 1, 1000, 'Kapasitas kursi'], ['resvDuration', 30, 480, 'Lama duduk'], ['resvMaxParty', 1, 100, 'Maksimal orang'], ['resvDays', 1, 180, 'Jangkauan hari'], ['resvLead', 0, 1440, 'Batas waktu minimal']]) {
    if (b[k] === undefined || b[k] === '') continue;
    const n = Number(b[k]);
    if (!Number.isInteger(n) || n < lo || n > hi) return res.status(400).json({ error: `${label} harus bilangan bulat ${lo} – ${hi}.` });
    next[k] = n;
  }
  if (b.resvStep !== undefined) { if (![15, 30, 60].includes(Number(b.resvStep))) return res.status(400).json({ error: 'Selang jam reservasi: 15, 30, atau 60 menit.' }); next.resvStep = Number(b.resvStep); }
  for (const k of ['resvFrom', 'resvTo']) if (b[k] !== undefined) { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b[k]))) return res.status(400).json({ error: 'Jam reservasi harus berformat JJ:MM.' }); next[k] = String(b[k]); }
  if (next.resvFrom > next.resvTo) return res.status(400).json({ error: 'Jam mulai reservasi harus sebelum jam terakhir.' });
  if (b.pickupOn !== undefined) next.pickupOn = !!b.pickupOn;
  if (b.deliveryOn !== undefined) next.deliveryOn = !!b.deliveryOn;
  for (const [k, hi, label] of [['deliveryFee', 200000, 'Ongkir'], ['deliveryMin', 5000000, 'Minimal pesanan antar'], ['deliveryFreeAbove', 5000000, 'Gratis ongkir mulai']]) {
    if (b[k] === undefined || b[k] === '') continue;
    const n = Number(b[k]);
    if (!Number.isInteger(n) || n < 0 || n > hi) return res.status(400).json({ error: `${label} harus bilangan bulat rupiah 0 – ${hi.toLocaleString('id-ID')}.` });
    next[k] = n;
  }
  if (b.deliveryNote !== undefined) next.deliveryNote = str(b.deliveryNote, 160);
  if (b.tz !== undefined) { const z = str(b.tz, 60); if (!schedule.validTz(z)) return res.status(400).json({ error: 'Zona waktu tidak dikenal. Contoh: Asia/Jakarta, Asia/Makassar, Asia/Jayapura.' }); next.tz = z; }
  if (b.open !== undefined) next.open = !!b.open;
  if (b.qrisDynamic !== undefined) next.qrisDynamic = !!b.qrisDynamic;
  Object.assign(db.settings, next);
  audit(req.user, 'pengaturan', 'Pengaturan restoran diubah');
  db.save();
  const { qrisPayload, kitchenPinHash, ...pub } = settingsPub();
  res.json({ ...pub, kitchenPinSet: !!kitchenPinHash });
});

// ---- Penyimpanan & cadangan ----
admin.get('/storage', (req, res) => {
  const bk = backup.list();
  res.json({
    engine: db.engine, persistent, auto: backup.persistent && process.env.AUTO_BACKUP !== '0',
    counts: { orders: db.orders.length, menu: db.menu.length, branches: db.branches.length, images: Object.keys(db.media).length },
    backups: bk
  });
});
admin.get('/backup', (req, res) => {
  const snap = db.exportAll();
  const body = JSON.stringify({ ...snap, settings: { ...snap.settings, ...(snap.settings.cloud ? { cloud: { ...snap.settings.cloud, secret: '' } } : {}) } }); // rahasia cloud tidak ikut diunduh
  res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="warung-senja-cadangan-${backup.day(new Date())}.json"`, 'Cache-Control': 'no-store' });
  res.send(body);
});
admin.get('/backups/:name', (req, res) => {
  const f = backup.filePath(req.params.name);
  if (!f || !fs.existsSync(f)) return res.status(404).json({ error: 'Salinan tidak ditemukan.' });
  res.set({ 'Cache-Control': 'no-store' });
  res.download(f, req.params.name);
});
admin.put('/kitchen-pin', (req, res) => {
  const pin = String((req.body && req.body.pin) ?? '').trim();
  if (pin === '') { delete db.settings.kitchenPinHash; db.save(); return res.json({ ok: true, kitchenPinSet: false }); }
  if (!/^\d{4,8}$/.test(pin)) return res.status(400).json({ error: 'PIN dapur harus 4 – 8 angka.' });
  db.settings.kitchenPinHash = pinHash(pin);
  audit(req.user, 'pin_dapur', 'PIN dapur diganti');
  db.save();
  res.json({ ok: true, kitchenPinSet: true });
});

// ---- Laporan penjualan ----
// Pesanan dihitung sebagai penjualan sejak kasir mengonfirmasi pembayaran (paid dan sesudahnya).
const SOLD = ['paid', 'preparing', 'ready', 'completed'];
function reportQuery(q) {
  const tz = Math.max(-720, Math.min(840, parseInt(q.tz, 10) || 0)); // menit di depan UTC
  const dayOf = t => new Date(t + tz * 60000).toISOString().slice(0, 10);
  const today = dayOf(Date.now());
  const ok = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && !Number.isNaN(Date.parse(d));
  let to = ok(q.to) ? q.to : today;
  let from = ok(q.from) ? q.from : dayOf(Date.parse(to) - 6 * 86400000 + tz * 60000);
  if (from > to) [from, to] = [to, from];
  if (Date.parse(to) - Date.parse(from) > 365 * 86400000) from = dayOf(Date.parse(to) - 365 * 86400000 + tz * 60000);
  const code = String(q.cabang || 'all').toLowerCase();
  const branch = code === 'all' ? null : findBranch(code);
  const list = db.orders.filter(o => {
    if (!SOLD.includes(o.status)) return false;
    const d = dayOf(Date.parse((o.payment && o.payment.paidAt) || o.createdAt));
    if (d < from || d > to) return false;
    return !branch || (o.branch && o.branch.id === branch.id);
  }).sort((a, b) => Date.parse((a.payment && a.payment.paidAt) || a.createdAt) - Date.parse((b.payment && b.payment.paidAt) || b.createdAt));
  return { tz, dayOf, from, to, branch, code: branch ? branch.code : 'all', list };
}

admin.get('/report', (req, res) => {
  const r = reportQuery(req.query);
  const totals = { orders: r.list.length, items: 0, subtotal: 0, discount: 0, tax: 0, revenue: 0 };
  const byBranch = new Map(), byDay = new Map(), top = new Map();
  for (const o of r.list) {
    const n = o.items.reduce((a, i) => a + i.qty, 0);
    totals.items += n; totals.subtotal += o.subtotal; totals.discount += o.discount || 0; totals.tax += o.tax; totals.revenue += o.total;
    const bk = o.branch ? o.branch.id : '-';
    const b = byBranch.get(bk) || { code: o.branch ? o.branch.code : '-', name: o.branch ? o.branch.name : 'Tanpa cabang', orders: 0, items: 0, revenue: 0 };
    b.orders++; b.items += n; b.revenue += o.total; byBranch.set(bk, b);
    const d = r.dayOf(Date.parse((o.payment && o.payment.paidAt) || o.createdAt));
    const dd = byDay.get(d) || { date: d, orders: 0, revenue: 0 };
    dd.orders++; dd.revenue += o.total; byDay.set(d, dd);
    for (const i of o.items) {
      const t = top.get(i.id) || { name: i.name, qty: 0, revenue: 0 };
      t.qty += i.qty; t.revenue += i.price * i.qty; top.set(i.id, t);
    }
  }
  const days = [];
  for (let t = Date.parse(r.from); t <= Date.parse(r.to); t += 86400000) { const k = new Date(t).toISOString().slice(0, 10); days.push(byDay.get(k) || { date: k, orders: 0, revenue: 0 }); }
  const cancelled = db.orders.filter(o => (o.status === 'cancelled' || o.status === 'expired') && (!r.branch || (o.branch && o.branch.id === r.branch.id)) && (() => { const d = r.dayOf(Date.parse(o.createdAt)); return d >= r.from && d <= r.to; })()).length;
  res.json({
    from: r.from, to: r.to, cabang: r.code, totals: { ...totals, avg: totals.orders ? Math.round(totals.revenue / totals.orders) : 0, cancelled },
    byBranch: [...byBranch.values()].sort((a, b) => b.revenue - a.revenue),
    byDay: days,
    top: [...top.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue).slice(0, 10)
  });
});

const csvCell = v => {
  let t = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(t) && !/^-?\d+([.,]\d+)?$/.test(t)) t = "'" + t; // cegah injeksi rumus di Excel
  return /[",\n\r;]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
};
function buildCsv(q) {
  const r = reportQuery(q);
  const type = q.jenis === 'item' ? 'item' : 'pesanan';
  const stamp = t => { const d = new Date(Date.parse(t) + r.tz * 60000).toISOString(); return [d.slice(0, 10), d.slice(11, 16)]; };
  const rows = [];
  if (type === 'pesanan') {
    rows.push(['Tanggal', 'Jam', 'Kode', 'Cabang', 'Meja', 'Pemesan', 'Status', 'Item', 'Subtotal', 'Pajak', 'Total', 'Diskon', 'Kode promo', 'Tipe', 'Ongkir']);
    for (const o of r.list) {
      const [d, h] = stamp((o.payment && o.payment.paidAt) || o.createdAt);
      const itemTxt = o.items.map(i => `${i.qty}x ${i.name}${i.options && i.options.length ? ' (' + i.options.map(x => x.name).join(', ') + ')' : ''}`).join('; ');
      rows.push([d, h, o.id, o.branch ? o.branch.name : '', o.customer.table, o.customer.name, o.status, itemTxt, o.subtotal, o.tax, o.total, o.discount || 0, o.promo ? o.promo.code : '', o.type || 'dine', o.fee || 0]);
    }
  } else {
    rows.push(['Tanggal', 'Kode', 'Cabang', 'Menu', 'Pilihan', 'Jumlah', 'Harga satuan', 'Subtotal', 'Catatan']);
    for (const o of r.list) {
      const [d] = stamp((o.payment && o.payment.paidAt) || o.createdAt);
      for (const i of o.items) rows.push([d, o.id, o.branch ? o.branch.name : '', i.name, (i.options || []).map(x => x.name).join(', '), i.qty, i.price, i.price * i.qty, i.note || '']);
    }
  }
  const body = '﻿' + rows.map(r2 => r2.map(csvCell).join(',')).join('\r\n') + '\r\n';
  return { name: `penjualan-${type}-${r.code}-${r.from}_${r.to}.csv`, body };
}
admin.get('/report.csv', (req, res) => {
  const f = buildCsv(req.query);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${f.name}"`, 'Cache-Control': 'no-store' });
  res.send(f.body);
});


// ---- Cadangan ke penyimpanan luar ----
const cloudLib = require('./lib/cloud');
// Tanggal setempat -> selisih menit terhadap UTC, untuk laporan harian terjadwal.
function tzOffsetMin() { const n = schedule.nowIn(tzOf()); const loc = Date.parse(n.date + 'T' + n.hm + ':00Z'); return Math.round((loc - Math.floor(Date.now() / 60000) * 60000) / 60000); }
const cloud = cloudLib.start({ db, csvFor: day => ['pesanan', 'item'].map(jenis => buildCsv({ from: day, to: day, cabang: 'all', jenis, tz: String(tzOffsetMin()) })) });
admin.get('/cloud', (req, res) => res.json(cloudLib.view(db.settings.cloud)));
admin.put('/cloud', limiter(20, 10 * 60000), (req, res) => {
  const r = cloudLib.clean(req.body || {}, db.settings.cloud);
  if (r.error) return res.status(400).json({ error: r.error });
  db.settings.cloud = r.value;
  audit(req.user, 'cloud_atur', `Cadangan luar ${r.value.on ? 'aktif' : 'nonaktif'} (${r.value.kind})`);
  db.save();
  res.json(cloudLib.view(r.value));
});
admin.post('/cloud/run', limiter(6, 10 * 60000), async (req, res) => {
  try {
    const r = await cloud.run('manual');
    audit(req.user, 'cloud_kirim', r.ok ? `Terkirim: ${r.files.length} berkas` : `Gagal: ${r.error}`.slice(0, 120));
    db.save();
    res.status(r.ok ? 200 : 502).json({ ...r, ...(r.ok ? {} : { error: r.error }) });
  } catch (e) { res.status(409).json({ error: e.message }); }
});

mountExtras({ app, admin, db, bus, audit, limiter, str, findBranch, inScope, rpFmt, ratePerMin: ORDER_RATE });
require('./lib/resv')({ app, admin, db, bus, audit, limiter, str, findBranch, inScope, ratePerMin: ORDER_RATE });
app.use('/api/admin', admin);

// ---------- Layar dapur ----------
// Tablet dapur masuk dengan PIN dan hanya mendapat izin sempit: melihat pesanan yang sudah dibayar
// dan memajukan statusnya (disiapkan, siap, diantar). Tidak bisa membatalkan, mengubah menu, atau melihat laporan.
const KITCHEN_ACTIVE = ['paid', 'preparing', 'ready'];
const KITCHEN_NEXT = { paid: 'preparing', preparing: 'ready', ready: 'completed' };
app.post('/api/kitchen/login', limiter(8, 10 * 60000), (req, res) => {
  if (!db.settings.kitchenPinHash) return res.status(409).json({ error: 'PIN dapur belum diatur. Atur di Admin > Pengaturan > Layar dapur.' });
  if (!pinOk((req.body && req.body.pin) || '')) return res.status(401).json({ error: 'PIN salah.' });
  res.json({ token: sign({ u: 'dapur', s: 'kitchen', k: pinKey(), v: auth.version(), exp: Date.now() + 30 * 24 * 3600 * 1000 }) });
});
const kitchen = express.Router();
kitchen.use(kitchenAuth);
const kitchenOrder = o => ({
  id: o.id, code: o.id.slice(-6), status: o.status, createdAt: o.createdAt, paidAt: (o.payment && o.payment.paidAt) || o.createdAt,
  table: o.customer.table || '', name: o.customer.name || '', type: o.type || 'dine',
  branch: o.branch ? { code: o.branch.code, name: o.branch.name } : null,
  items: o.items.map(i => ({ qty: i.qty, name: i.name, options: (i.options || []).map(x => x.name), note: i.note || '' }))
});
const kScope = (req, o) => !req.kuser.branch || (o.branch && o.branch.id === req.kuser.branch);
kitchen.get('/info', (req, res) => res.json({ name: db.settings.name, user: req.kuser.name, branches: db.branches.filter(b => !req.kuser.branch || b.id === req.kuser.branch).map(b => ({ code: b.code, name: b.name })) }));
kitchen.get('/orders', (req, res) => {
  const b = req.query.cabang && req.query.cabang !== 'all' ? findBranch(req.query.cabang) : null;
  const list = db.orders.filter(o => KITCHEN_ACTIVE.includes(o.status) && kScope(req, o) && (!b || (o.branch && o.branch.id === b.id)))
    .map(kitchenOrder).sort((x, y) => Date.parse(x.paidAt) - Date.parse(y.paidAt));
  res.json(list);
});
kitchen.patch('/orders/:id', (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  if (!order || !kScope(req, order)) return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
  const next = req.body && req.body.status;
  if (KITCHEN_NEXT[order.status] !== next) return res.status(400).json({ error: 'Status ini sudah berubah. Layar akan diperbarui.' });
  const was = order.status;
  order.status = next;
  if (next === 'preparing') order.preparingAt = new Date().toISOString();
  order.kitchenBy = req.kuser.name;
  audit(req.kuser, 'dapur_status', `#${order.id.slice(-6)} ${STATUS_TEXT[was]} ke ${STATUS_TEXT[next]}`, order.branch && order.branch.id);
  db.save();
  emitOrder(order);
  pushStatus(order);
  res.json({ ok: true, status: next });
});
kitchen.get('/stream', orderStream);
app.use('/api/kitchen', kitchen);

// Service worker: versi cache mengikuti perubahan file di public/, jadi pembaruan situs ikut menyegarkan cache.
const SW_VERSION = (() => {
  let latest = 0;
  const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else latest = Math.max(latest, fs.statSync(p).mtimeMs); } };
  try { walk(path.join(__dirname, 'public')); } catch { latest = Date.now(); }
  return Math.round(latest).toString(36);
})();
app.get('/sw.js', (req, res) => {
  let src = '';
  try { src = fs.readFileSync(path.join(__dirname, 'public', 'sw.js'), 'utf8'); } catch { return res.status(404).end(); }
  res.set({ 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
  res.send(src.split('__VERSION__').join(SW_VERSION));
});
app.get('/manifest.webmanifest', (req, res) => {
  res.set({ 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.json({
    name: db.settings.name, short_name: db.settings.name.slice(0, 12), description: db.settings.tagline || 'Pesan dari meja, bayar dengan QRIS.',
    lang: 'id', start_url: '/?src=pwa', scope: '/', display: 'standalone', orientation: 'portrait',
    background_color: '#12151c', theme_color: '#12151c',
    icons: [
      { src: '/img/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/img/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/img/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
    ]
  });
});

// ---------- Statis ----------
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'], maxAge: '5m' }));

app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint tidak ditemukan.' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Ukuran data terlalu besar.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Format data tidak valid.' });
  console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Terjadi kesalahan di server.' });
});

backup.start();
app.listen(PORT, () => {
  console.log(`\n  ${db.settings.name} berjalan di http://localhost:${PORT}`);
  console.log(`  Admin:      http://localhost:${PORT}/admin/`);
  console.log(`  Pembayaran: QRIS statis dengan konfirmasi kasir`);
  if (!qrisSource()) console.log('  ⚠  Gambar QRIS belum diunggah. Buka Admin > Pengaturan > Pembayaran QRIS agar pelanggan bisa memesan.');
  if (!persistent) console.log('  ⚠  Penyimpanan tidak permanen (disk read-only/sementara). Pesanan, menu, dan gambar QRIS bisa hilang saat restart. Gunakan hosting dengan volume persisten, atau set DATA_DIR.');
  if (auth.mode() === 'setup') {
    console.log('  ⚠  Akun admin belum dibuat. Buka /admin/ lalu masukkan kode setup berikut:');
    console.log(`        KODE SETUP: ${auth.setupCode}   (berlaku selama server ini menyala)`);
  }
  console.log('');
});
