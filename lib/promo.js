'use strict';
// Kode promo: fungsi murni (tanpa akses database) supaya mudah diuji.
// Bentuk data: { id, code, type: 'percent'|'fixed', value, minSubtotal, maxDiscount, limit, used, expiresAt, branch, active, note }

const TYPES = ['percent', 'fixed'];
const CODE_RE = /^[A-Z0-9]{3,20}$/;

const num = v => Number(v === '' || v == null ? 0 : v);
const intIn = (v, min, max) => { const n = num(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };

// Rapikan dan periksa input admin. `partial` = ubah sebagian (PUT).
function clean(input, existing) {
  const b = input && typeof input === 'object' ? input : {};
  const base = existing || { type: 'percent', value: 10, minSubtotal: 0, maxDiscount: 0, limit: 0, used: 0, expiresAt: '', branch: '', active: true, note: '' };
  const out = { ...base };
  if (!existing || b.code !== undefined) {
    const code = String(b.code || '').toUpperCase().replace(/\s+/g, '');
    if (!CODE_RE.test(code)) return { error: 'Kode promo 3 – 20 karakter, hanya huruf dan angka.' };
    out.code = code;
  }
  if (b.type !== undefined) {
    if (!TYPES.includes(b.type)) return { error: 'Jenis promo tidak valid.' };
    out.type = b.type;
  }
  if (b.value !== undefined || !existing) {
    const v = intIn(b.value, 1, out.type === 'percent' ? 90 : 10000000);
    if (v === null) return { error: out.type === 'percent' ? 'Potongan persen harus 1 – 90.' : 'Potongan nominal harus 1 – 10.000.000.' };
    out.value = v;
  } else if (out.type === 'percent' && out.value > 90) return { error: 'Potongan persen harus 1 – 90.' };
  if (b.minSubtotal !== undefined) { const v = intIn(b.minSubtotal, 0, 100000000); if (v === null) return { error: 'Minimal belanja tidak valid.' }; out.minSubtotal = v; }
  if (b.maxDiscount !== undefined) { const v = intIn(b.maxDiscount, 0, 100000000); if (v === null) return { error: 'Batas potongan tidak valid.' }; out.maxDiscount = v; }
  if (b.limit !== undefined) { const v = intIn(b.limit, 0, 1000000); if (v === null) return { error: 'Kuota pemakaian tidak valid (0 = tanpa batas).' }; out.limit = v; }
  if (b.expiresAt !== undefined) {
    const d = String(b.expiresAt || '').trim();
    if (d && (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d)))) return { error: 'Tanggal berakhir tidak valid.' };
    out.expiresAt = d;
  }
  if (b.branch !== undefined) out.branch = String(b.branch || '');
  if (b.active !== undefined) out.active = !!b.active;
  if (b.note !== undefined) out.note = String(b.note || '').trim().slice(0, 80);
  return { value: out };
}

// Hari terakhir berlaku (sampai akhir hari itu di zona waktu server).
const endOfDay = d => Date.parse(d + 'T23:59:59.999');

// Hitung potongan untuk subtotal tertentu. Mengembalikan { discount } atau { error }.
function evaluate(p, { subtotal, branchId, now = Date.now() }) {
  if (!p || !p.active) return { error: 'Kode promo tidak berlaku.' };
  if (p.expiresAt && now > endOfDay(p.expiresAt)) return { error: 'Kode promo sudah berakhir.' };
  if (p.branch && branchId && p.branch !== branchId) return { error: 'Kode promo tidak berlaku di cabang ini.' };
  if (p.limit > 0 && p.used >= p.limit) return { error: 'Kuota kode promo sudah habis.' };
  if (subtotal < p.minSubtotal) return { error: `Minimal belanja Rp${p.minSubtotal.toLocaleString('id-ID')} untuk kode ini.` };
  let d = p.type === 'percent' ? Math.round(subtotal * p.value / 100) : p.value;
  if (p.type === 'percent' && p.maxDiscount > 0) d = Math.min(d, p.maxDiscount);
  d = Math.max(0, Math.min(d, subtotal));
  return { discount: d };
}

const label = p => (p.type === 'percent' ? `${p.value}%` : `Rp${p.value.toLocaleString('id-ID')}`) + (p.maxDiscount && p.type === 'percent' ? ` (maks Rp${p.maxDiscount.toLocaleString('id-ID')})` : '');

module.exports = { clean, evaluate, label, TYPES };
