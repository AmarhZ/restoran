'use strict';
// Penyimpanan sederhana berbasis file JSON (tanpa dependensi native).
// Cukup untuk satu restoran dengan trafik kecil-menengah.
// Untuk skala besar, ganti dengan PostgreSQL/MySQL tanpa mengubah API di server.js.

const fs = require('fs');
const path = require('path');

const { DATA_DIR: DIR } = require('./paths');
const FILE = path.join(DIR, 'db.json');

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

function load() {
  try {
    state = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    state = seed();
    save();
  }
  // Pastikan field baru tetap ada jika file lama dimuat.
  const def = seed();
  state.settings = { ...def.settings, ...(state.settings || {}) };
  // Pengaturan lokasi (GPS) sudah dihapus; bersihkan sisa dari file lama.
  for (const k of ['lat', 'lng', 'radius', 'maxAccuracy', 'geofenceEnabled']) delete state.settings[k];
  state.menu = Array.isArray(state.menu) ? state.menu : def.menu;
  if (!Array.isArray(state.branches) || !state.branches.length) {
    // Data lama: jadikan alamat dan jam buka yang ada sebagai cabang pertama.
    state.branches = [{ ...def.branches[0], address: state.settings.address || def.branches[0].address, hours: state.settings.hours || def.branches[0].hours }];
  }
  // Daftar menu yang habis per cabang, dan opsi menu: pastikan bentuknya benar untuk data lama.
  for (const b of state.branches) b.soldOut = Array.isArray(b.soldOut) ? b.soldOut : [];
  for (const m of state.menu) m.options = Array.isArray(m.options) ? m.options : [];
  state.orders = Array.isArray(state.orders) ? state.orders : [];
  return state;
}

let saving = false;
let dirty = false;

function save() {
  if (saving) { dirty = true; return; }
  saving = true;
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, FILE);
  } catch (e) {
    // Disk tidak bisa ditulis: data tetap ada di memori selama server hidup
    if (!save.warned) { save.warned = true; console.warn('[db] Tidak bisa menyimpan data ke disk:', e.code || e.message); }
  } finally {
    saving = false;
    if (dirty) { dirty = false; save(); }
  }
}

// ---------- Gambar (menu) ----------
// Disimpan di media.json (id -> { mime, data base64 }), terpisah dari db.json supaya
// pesanan yang sering berubah tidak ikut menulis ulang file gambar yang besar.
const MEDIA_FILE = path.join(DIR, 'media.json');
let media = {};
try { media = JSON.parse(fs.readFileSync(MEDIA_FILE, 'utf8')) || {}; } catch { media = {}; }
function saveMedia() {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(MEDIA_FILE + '.tmp', JSON.stringify(media));
    fs.renameSync(MEDIA_FILE + '.tmp', MEDIA_FILE);
  } catch (e) {
    if (!saveMedia.warned) { saveMedia.warned = true; console.warn('[db] Tidak bisa menyimpan gambar ke disk:', e.code || e.message); }
  }
}

load();

module.exports = {
  get branches() { return state.branches; },
  get media() { return media; },
  saveMedia,
  get settings() { return state.settings; },
  get menu() { return state.menu; },
  get orders() { return state.orders; },
  save
};
