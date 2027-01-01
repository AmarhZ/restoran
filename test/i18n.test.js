'use strict';
// Kamus terjemahan halaman pelanggan: istilah penting tidak boleh hilang dan pola angka harus benar.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');

function load() {
  const w = { addEventListener() {}, dispatchEvent() {} };
  const ctx = {
    window: w, localStorage: { getItem: () => 'en', setItem() {} }, CustomEvent: function () {},
    MutationObserver: class { observe() {} },
    document: { readyState: 'complete', documentElement: {}, body: { nodeType: 2 }, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, title: '' }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(__dirname + '/../public/js/i18n.js', 'utf8'), ctx);
  return ctx.window.WSI18n;
}

test('istilah utama dan pola dinamis diterjemahkan', () => {
  const t = load().t;
  assert.equal(t('Pesan sekarang'), 'Order now');
  assert.equal(t('  Tambah  '), '  Add  ', 'spasi di tepi dipertahankan');
  assert.equal(t('Sisa 3'), 'Only 3 left');
  assert.equal(t('Pesan sekarang · Rp69.600'), 'Order now · Rp69.600');
  assert.equal(t('Setiap hari, 10.00 – 22.00'), 'Every day, 10.00 – 22.00');
  assert.equal(t('Pajak 10%'), 'Tax 10%');
  assert.equal(t('1 pesanan dibuat lebih dulu.'), '1 order was placed before yours.');
  assert.equal(t('3 pesanan dibuat lebih dulu.'), '3 orders were placed before yours.');
  assert.equal(t('Menu "Soto" hanya tersedia Sen, 06.00 – 10.00. Perbarui pesananmu.'), 'Menu "Soto" is only available Sen, 06.00 – 10.00. Please update your order.');
});

test('ongkir dengan titik ribuan tidak terpotong', () => {
  const t = load().t;
  assert.equal(t('Ongkos kirim Rp8.000, gratis untuk belanja mulai Rp100.000. Minimal pesanan Rp20.000. Radius 3 km'),
    'Delivery fee Rp8.000, free for orders from Rp100.000. Minimum order Rp20.000. Radius 3 km');
  assert.equal(t('Ongkos kirim Rp8.000.'), 'Delivery fee Rp8.000.');
});

test('teks yang tidak dikenal (nama menu, isi restoran) tidak diubah', () => {
  const t = load().t;
  for (const s of ['Nasi Goreng Kampung', 'Telur mata sapi, acar, kerupuk', 'Jl. Contoh No. 12', '']) assert.equal(t(s), s);
});

test('bahasa tersimpan dan tombol tersedia', () => {
  const i = load();
  assert.equal(i.lang, 'en'); assert.equal(i.locale, 'en-GB');
});
