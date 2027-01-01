'use strict';
const schedule = require('./schedule');
// Data aplikasi (pengaturan, menu, cabang, pesanan, gambar) disimpan lewat lib/store.js:
// SQLite bila tersedia (Node >= 22.5), selain itu file JSON. Di memori data tetap berupa objek biasa;
// pemanggil cukup mengubahnya lalu memanggil save().

const fs = require('fs');
const path = require('path');

const { DATA_DIR: DIR } = require('./paths');
const { openStore, jsonStore } = require('./store');

// Opsi per menu: grup pilihan (satu pilihan / banyak pilihan) dengan harga tambahan per pilihan.
const pedas = { id: 'pedas', name: 'Level pedas', type: 'single', required: true, choices: [
  { id: 'tidak', name: 'Tidak pedas', price: 0 }, { id: 'sedang', name: 'Sedang', price: 0 }, { id: 'pedas', name: 'Pedas', price: 0 }, { id: 'ekstra', name: 'Extra pedas', price: 2000 }] };
const ukuran = { id: 'ukuran', name: 'Ukuran', type: 'single', required: true, choices: [
  { id: 'reg', name: 'Reguler', price: 0 }, { id: 'large', name: 'Large', price: 5000 }] };

const seed = () => ({
  settings: {
    name: 'Warung Senja',
    tagline: 'Masakan rumahan, diantar ke mejamu.',
    address: 'Jl. Contoh No. 12, Jakarta Pusat',
    hours: 'Setiap hari, 10.00 – 22.00',
    open: true,
    taxPercent: 10,
    // Estimasi waktu siap: dasar (menit) + tambahan per pesanan yang antre di depan.
    prepMinutes: 10,
    prepPerOrder: 3,
    // Jumlah meja yang ditampilkan di denah meja.
    tableCount: 12,
    // Zona waktu restoran untuk jadwal menu, harga, dan reservasi (nama IANA).
    tz: 'Asia/Jakarta',
    // Pesanan selain makan di tempat. Ongkir tetap; gratis bila belanja mencapai batas tertentu (0 = tidak ada).
    // Reservasi meja: kapasitas kursi per cabang, lama duduk, jam yang bisa dipesan.
    resvOn: false, resvAuto: false, resvSeats: 40, resvDuration: 90, resvMaxParty: 12, resvDays: 30, resvLead: 60, resvStep: 30, resvFrom: '10:00', resvTo: '21:00',
    pickupOn: false, deliveryOn: false, deliveryFee: 0, deliveryMin: 0, deliveryFreeAbove: 0, deliveryNote: '',
    // QRIS statis: gambar diunggah lewat admin, disimpan di data/qris.(png|jpg|webp)
    qrisImage: '',
    qrisVersion: 0,
    qrisMerchant: ''
  },
  // Cabang toko. Pengunjung memilih cabang (atau membuka tautan/QR cabang) sebelum memesan.
  branches: [
    { id: 'b-pusat', code: 'pusat', name: 'Cabang Pusat', address: 'Jl. Contoh No. 12, Jakarta Pusat', hours: 'Setiap hari, 10.00 – 22.00', open: true, soldOut: [] }
  ],
  menu: [
    { id: 'm-nasgor', category: 'makanan', name: 'Nasi Goreng Kampung', desc: 'Telur mata sapi, acar, kerupuk, sambal terasi.', price: 32000, emoji: '🍛', available: true, options: [pedas, { id: 'tambah', name: 'Tambahan', type: 'multi', required: false, choices: [{ id: 'telur', name: 'Telur dadar', price: 5000 }, { id: 'sate', name: 'Sate ayam (2 tusuk)', price: 10000 }, { id: 'nasi', name: 'Nasi tambah', price: 4000 }] }] },
    { id: 'm-ayam', category: 'makanan', name: 'Ayam Bakar Taliwang', desc: 'Ayam bakar pedas khas Lombok dengan plecing kangkung.', price: 38000, emoji: '🍗', available: true, options: [pedas] },
    { id: 'm-soto', category: 'makanan', name: 'Soto Ayam Lamongan', desc: 'Kuah kuning bening, koya gurih, perasan jeruk nipis.', price: 28000, emoji: '🍲', available: true },
    { id: 'm-gado', category: 'makanan', name: 'Gado-gado Siram', desc: 'Sayur rebus, tahu, tempe, lontong, saus kacang kental.', price: 25000, emoji: '🥗', available: true },
    { id: 'm-mie', category: 'makanan', name: 'Mie Aceh Goreng', desc: 'Mie tebal, bumbu kari, irisan daging sapi.', price: 34000, emoji: '🍜', available: true, options: [pedas] },
    { id: 'm-ikan', category: 'makanan', name: 'Ikan Bakar Rica-rica', desc: 'Ikan kakap bakar, sambal rica, nasi putih.', price: 45000, emoji: '🐟', available: true },
    { id: 'm-esteh', category: 'minuman', name: 'Es Teh Manis', desc: 'Teh melati, gula batu, es batu.', price: 8000, emoji: '🧋', available: true, options: [ukuran, { id: 'gula', name: 'Gula', type: 'single', required: true, choices: [{ id: 'normal', name: 'Normal', price: 0 }, { id: 'kurang', name: 'Kurang manis', price: 0 }, { id: 'tanpa', name: 'Tanpa gula', price: 0 }] }] },
    { id: 'm-kopi', category: 'minuman', name: 'Kopi Susu Gula Aren', desc: 'Espresso, susu segar, gula aren cair.', price: 20000, emoji: '☕', available: true, options: [ukuran, { id: 'extra', name: 'Tambahan', type: 'multi', required: false, choices: [{ id: 'shot', name: 'Extra espresso', price: 6000 }, { id: 'oat', name: 'Susu oat', price: 7000 }] }] },
    { id: 'm-jeruk', category: 'minuman', name: 'Es Jeruk Peras', desc: 'Jeruk peras asli tanpa pemanis tambahan.', price: 14000, emoji: '🍊', available: true },
    { id: 'm-wedang', category: 'minuman', name: 'Wedang Jahe', desc: 'Jahe bakar, serai, gula merah. Disajikan panas.', price: 12000, emoji: '🍵', available: true },
    { id: 'm-kelapa', category: 'minuman', name: 'Es Kelapa Muda', desc: 'Daging kelapa muda, sirup, es serut.', price: 18000, emoji: '🥥', available: true },
    { id: 'm-pisang', category: 'snack', name: 'Pisang Goreng Madu', desc: 'Pisang kepok, tepung renyah, siraman madu.', price: 18000, emoji: '🍌', available: true },
    { id: 'm-tahu', category: 'snack', name: 'Tahu Crispy', desc: 'Tahu putih goreng tepung, cabai garam.', price: 15000, emoji: '🥟', available: true },
    { id: 'm-kentang', category: 'snack', name: 'Kentang Goreng Sambal Matah', desc: 'Kentang goreng, sambal matah segar khas Bali.', price: 22000, emoji: '🍟', available: true },
    { id: 'm-mendoan', category: 'snack', name: 'Tempe Mendoan', desc: 'Tempe tipis setengah matang, sambal kecap.', price: 14000, emoji: '🌿', available: true },
    { id: 'm-singkong', category: 'snack', name: 'Singkong Goreng Keju', desc: 'Singkong empuk, taburan keju parut.', price: 15000, emoji: '🍠', available: true }
  ],
  orders: []
});

let state = null;
let media = {};
let store = null;

// Lengkapi dan rapikan data (juga untuk data lama atau hasil pemulihan).
function normalize(st) {
  const def = seed();
  st.settings = { ...def.settings, ...(st.settings || {}) };
  // Pengaturan lokasi (GPS) sudah dihapus; bersihkan sisa dari file lama.
  for (const k of ['lat', 'lng', 'radius', 'maxAccuracy', 'geofenceEnabled']) delete st.settings[k];
  st.menu = Array.isArray(st.menu) ? st.menu : def.menu;
  if (!Array.isArray(st.branches) || !st.branches.length) {
    // Data lama: jadikan alamat dan jam buka yang ada sebagai cabang pertama.
    st.branches = [{ ...def.branches[0], address: st.settings.address || def.branches[0].address, hours: st.settings.hours || def.branches[0].hours }];
  }
  // Daftar menu yang habis per cabang, dan opsi menu: pastikan bentuknya benar untuk data lama.
  for (const b of st.branches) {
    b.soldOut = Array.isArray(b.soldOut) ? b.soldOut : [];
    // Sisa porsi per menu di cabang ini. Menu yang tidak tercatat = tidak dibatasi.
    const stock = b.stock && typeof b.stock === 'object' && !Array.isArray(b.stock) ? b.stock : {};
    b.stock = {};
    for (const [k, v] of Object.entries(stock)) if (Number.isInteger(v) && v >= 0) b.stock[k] = v;
  }
  if (!Array.isArray(st.settings.staff)) st.settings.staff = [];
  if (!Array.isArray(st.settings.audit)) st.settings.audit = []; // log aktivitas (maks. 500 terbaru)
  if (!st.settings.rootSeen || typeof st.settings.rootSeen !== 'object') st.settings.rootSeen = {};
  if (st.settings.cloud && typeof st.settings.cloud !== 'object') st.settings.cloud = null;
  for (const k of ['promos', 'calls', 'shifts', 'reservations']) if (!Array.isArray(st.settings[k])) st.settings[k] = [];
  const clampInt = (v, d, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
  st.settings.prepMinutes = clampInt(st.settings.prepMinutes, 10, 1, 120);
  st.settings.prepPerOrder = clampInt(st.settings.prepPerOrder, 3, 0, 30);
  st.settings.tableCount = clampInt(st.settings.tableCount, 12, 0, 200);
  st.settings.pickupOn = !!st.settings.pickupOn; st.settings.deliveryOn = !!st.settings.deliveryOn;
  st.settings.deliveryFee = clampInt(st.settings.deliveryFee, 0, 0, 200000);
  st.settings.deliveryMin = clampInt(st.settings.deliveryMin, 0, 0, 5000000);
  st.settings.deliveryFreeAbove = clampInt(st.settings.deliveryFreeAbove, 0, 0, 5000000);
  st.settings.deliveryNote = typeof st.settings.deliveryNote === 'string' ? st.settings.deliveryNote.slice(0, 160) : '';
  for (const m of st.menu) m.dailyStock = Number.isInteger(m.dailyStock) && m.dailyStock > 0 ? m.dailyStock : null;
  for (const m of st.menu) m.options = Array.isArray(m.options) ? m.options : [];
  // Jadwal menu: jendela jam (null = selalu), harga menurut jam, dan tanda habis untuk satu hari.
  for (const m of st.menu) {
    const sc = schedule.cleanSchedule(m.schedule), pr = schedule.cleanPrices(m.prices);
    m.schedule = sc.error ? null : sc.value;
    m.prices = pr.error ? [] : pr.value;
    m.soldOutOn = /^\d{4}-\d{2}-\d{2}$/.test(m.soldOutOn || '') ? m.soldOutOn : '';
  }
  if (!schedule.validTz(st.settings.tz)) st.settings.tz = 'Asia/Jakarta';
  st.orders = Array.isArray(st.orders) ? st.orders : [];
  return st;
}

function load() {
  store = openStore(DIR);
  let read = { state: null, media: {} };
  try { read = store.readAll(); } catch (e) { console.warn('[db] Gagal membaca data:', e.message); }
  state = read.state;
  media = read.media || {};

  // Pindahan otomatis dari penyimpanan JSON lama (db.json + media.json) ke SQLite, sekali saja.
  if (!state && store.kind !== 'json') {
    const old = jsonStore(DIR).readAll();
    if (old.state) {
      state = old.state;
      media = old.media || {};
      flush(true);
      for (const f of ['db.json', 'media.json']) {
        try { fs.renameSync(path.join(DIR, f), path.join(DIR, f + '.migrated')); } catch { /* tidak ada / read-only */ }
      }
      console.log('[db] Data dari db.json dipindahkan ke SQLite. File lama disimpan sebagai db.json.migrated.');
    }
  }
  if (!state) { state = seed(); }
  normalize(state);
  flush(true);
}

// ---------- Simpan ----------
// save() boleh dipanggil berkali-kali dalam satu proses; penulisan digabung dan dilakukan sekali.
let timer = null, mediaDirty = false;
function flush(force) {
  if (timer) { clearImmediate(timer); timer = null; }
  try {
    if (state) store.writeState(state);
    if (mediaDirty || force) store.writeMedia(media);
    mediaDirty = false;
  } catch (e) {
    // Disk tidak bisa ditulis: data tetap ada di memori selama server hidup.
    if (!flush.warned) { flush.warned = true; console.warn('[db] Tidak bisa menyimpan data ke disk:', e.code || e.message); }
  }
}
let version = 0; // bertambah setiap ada perubahan; dipakai untuk memutuskan perlu tidaknya cadangan baru
function save() { version++; if (!timer) timer = setImmediate(() => flush(false)); }
function saveMedia() { mediaDirty = true; save(); }
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { flush(true); process.exit(0); });
process.once('exit', () => flush(true));

// ---------- Cadangan: ekspor dan pemulihan ----------
const SNAPSHOT_FORMAT = 1;
function exportAll() {
  return { app: 'warung-senja', format: SNAPSHOT_FORMAT, exportedAt: new Date().toISOString(), engine: store.kind, settings: state.settings, menu: state.menu, branches: state.branches, orders: state.orders, media };
}

// Periksa berkas cadangan sebelum menimpa data. Mengembalikan pesan galat, atau null bila aman.
function checkSnapshot(d) {
  if (!d || typeof d !== 'object' || d.app !== 'warung-senja') return 'Berkas ini bukan cadangan Warung Senja.';
  if (d.format !== SNAPSHOT_FORMAT) return 'Versi format cadangan tidak dikenali.';
  if (!d.settings || typeof d.settings !== 'object' || Array.isArray(d.settings)) return 'Cadangan rusak: pengaturan tidak ada.';
  for (const k of ['menu', 'branches', 'orders']) if (!Array.isArray(d[k])) return `Cadangan rusak: daftar ${k} tidak ada.`;
  if (!d.branches.length) return 'Cadangan rusak: tidak ada cabang.';
  const ids = new Set();
  for (const m of d.menu) {
    if (!m || typeof m.id !== 'string' || typeof m.name !== 'string' || !Number.isInteger(m.price) || m.price < 0) return 'Cadangan rusak: ada menu dengan data tidak valid.';
    if (ids.has(m.id)) return 'Cadangan rusak: ada ID menu ganda.';
    ids.add(m.id);
  }
  const codes = new Set();
  for (const b of d.branches) {
    if (!b || typeof b.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,29}$/.test(String(b.code))) return 'Cadangan rusak: ada cabang dengan data tidak valid.';
    if (codes.has(b.code)) return 'Cadangan rusak: ada kode cabang ganda.';
    codes.add(b.code);
  }
  const oids = new Set();
  for (const o of d.orders) {
    if (!o || typeof o.id !== 'string' || !Array.isArray(o.items) || !Number.isFinite(o.total) || typeof o.status !== 'string' || !o.customer || typeof o.customer !== 'object') return 'Cadangan rusak: ada pesanan dengan data tidak valid.';
    if (oids.has(o.id)) return 'Cadangan rusak: ada ID pesanan ganda.';
    oids.add(o.id);
  }
  const med = d.media == null ? {} : d.media;
  if (typeof med !== 'object' || Array.isArray(med)) return 'Cadangan rusak: data gambar tidak valid.';
  for (const [id, m] of Object.entries(med)) {
    if (!/^[A-Za-z0-9_-]{4,40}$/.test(id) || !m || !/^image\/(png|jpeg|webp)$/.test(m.mime) || typeof m.data !== 'string') return 'Cadangan rusak: ada gambar tidak valid.';
  }
  return null;
}

function importAll(d) {
  const err = checkSnapshot(d);
  if (err) return err;
  state = normalize({ settings: d.settings, menu: d.menu, branches: d.branches, orders: d.orders });
  media = d.media || {};
  version++;
  flush(true);
  return null;
}

load();

module.exports = {
  get branches() { return state.branches; },
  get media() { return media; },
  get engine() { return store.kind; },
  get version() { return version; },
  get settings() { return state.settings; },
  get menu() { return state.menu; },
  get orders() { return state.orders; },
  saveMedia,
  save,
  flush: () => flush(true),
  exportAll,
  checkSnapshot,
  importAll,
  dir: DIR
};
