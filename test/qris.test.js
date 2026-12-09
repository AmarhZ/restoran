'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const qris = require('../lib/qris');
const { payload } = require('../assets/qris-default.json');

test('QRIS bawaan valid dan CRC cocok', () => {
  const v = qris.validate(payload);
  assert.equal(v.ok, true);
  assert.equal(payload.slice(-4), qris.crc16(payload.slice(0, -4)));
});

test('QRIS rusak ditolak', () => {
  assert.equal(qris.validate(payload.slice(0, -1) + (payload.endsWith('0') ? '1' : '0')).ok, false);
  assert.equal(qris.validate('abc').ok, false);
  assert.equal(qris.validate(payload.replace('MARR', 'MARX')).ok, false); // isi diubah tanpa hitung ulang CRC
});

test('toDynamic: nominal terisi, statis jadi dinamis, CRC valid, field lain utuh', () => {
  const dyn = qris.toDynamic(payload, 43000);
  assert.equal(qris.validate(dyn).ok, true);
  const f = qris.parse(dyn), g = tag => f.find(x => x.tag === tag);
  assert.equal(g('01').value, '12');
  assert.equal(g('54').value, '43000');
  const idx = t => f.findIndex(x => x.tag === t);
  assert.ok(idx('54') < idx('58'), 'tag 54 harus sebelum 58');
  const strip = p => qris.parse(p).filter(x => !['01', '54', '63'].includes(x.tag)).map(x => x.tag + x.value).join('|');
  assert.equal(strip(dyn), strip(payload));
});

test('toDynamic menolak nominal tidak valid', () => {
  for (const bad of [0, -1, 1.5, NaN, '100']) assert.throws(() => qris.toDynamic(payload, bad));
});
