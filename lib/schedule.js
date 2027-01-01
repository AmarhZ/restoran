'use strict';
// Jadwal menu dan harga: waktu setempat restoran (zona IANA), jendela jam (boleh lewat tengah malam),
// harga menurut jam, dan tanda "habis hari ini". Semua fungsi murni supaya mudah diuji.

const DAY_NAMES = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_RULES = 6;

function validTz(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

// Waktu setempat: { date: 'YYYY-MM-DD', day: 0-6 (0 = Minggu), min: menit sejak 00.00, hm: 'HH:MM' }.
function nowIn(tz, at) {
  const d = at instanceof Date ? at : new Date(at === undefined ? Date.now() : at);
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: validTz(tz) ? tz : 'Asia/Jakarta', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
  const p = {};
  for (const x of f.formatToParts(d)) p[x.type] = x.value;
  const hh = Number(p.hour) % 24, mm = Number(p.minute);
  return { date: `${p.year}-${p.month}-${p.day}`, day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), min: hh * 60 + mm, hm: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` };
}

const toMin = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));

// Aturan { days: [0-6] (kosong = setiap hari), from, to } cocok di waktu `now`?
// from == to berarti sehari penuh; from > to melewati tengah malam (hari mengikuti hari mulai).
function inWindow(rule, now) {
  if (!rule) return true;
  const days = Array.isArray(rule.days) && rule.days.length ? rule.days : [0, 1, 2, 3, 4, 5, 6];
  const from = rule.from && TIME_RE.test(rule.from) ? toMin(rule.from) : 0;
  const to = rule.to && TIME_RE.test(rule.to) ? toMin(rule.to) : 0;
  if (from === to) return days.includes(now.day);
  if (from < to) return days.includes(now.day) && now.min >= from && now.min < to;
  if (now.min >= from) return days.includes(now.day);
  return days.includes((now.day + 6) % 7) && now.min < to;
}

function cleanRule(r, withPrice) {
  if (!r || typeof r !== 'object') return { error: 'Aturan jadwal tidak valid.' };
  const days = [...new Set((Array.isArray(r.days) ? r.days : []).map(Number))].filter(n => Number.isInteger(n) && n >= 0 && n <= 6).sort();
  const from = String(r.from || '00:00'), to = String(r.to || '00:00');
  if (!TIME_RE.test(from) || !TIME_RE.test(to)) return { error: 'Jam harus berformat JJ:MM, mis. 06:00.' };
  const out = { days: days.length === 7 ? [] : days, from, to };
  if (withPrice) {
    const p = Number(r.price);
    if (!Number.isInteger(p) || p < 0 || p > 10000000) return { error: 'Harga jadwal harus bilangan bulat rupiah (0 – 10.000.000).' };
    out.price = p;
  }
  return { value: out };
}

// Bersihkan masukan dari admin. schedule: null atau satu jendela; prices: daftar aturan harga.
function cleanSchedule(v) {
  if (v === null || v === undefined || v === '') return { value: null };
  const r = cleanRule(v, false);
  if (r.error) return r;
  // Jendela yang selalu aktif sama dengan tanpa jadwal.
  if (!r.value.days.length && r.value.from === r.value.to) return { value: null };
  return r;
}
function cleanPrices(v) {
  if (v === null || v === undefined || v === '') return { value: [] };
  if (!Array.isArray(v) || v.length > MAX_RULES) return { error: `Maksimal ${MAX_RULES} aturan harga.` };
  const out = [];
  for (const x of v) { const r = cleanRule(x, true); if (r.error) return r; out.push(r.value); }
  return { value: out };
}

// Menu ditandai habis untuk hari ini saja: otomatis tersedia lagi besok.
const soldToday = (m, now) => !!m.soldOutOn && m.soldOutOn === now.date;
const scheduledNow = (m, now) => inWindow(m.schedule, now);

// Harga yang berlaku sekarang: aturan pertama yang cocok, bila tidak ada harga dasar.
function priceNow(m, now) {
  for (const r of (m.prices || [])) if (inWindow(r, now)) return r.price;
  return m.price;
}

const dayText = days => (!days || !days.length ? 'setiap hari' : days.map(d => DAY_NAMES[d]).join(', '));
const dots = hm => hm.replace(':', '.');
function windowText(r) {
  if (!r) return '';
  const t = r.from === r.to ? 'sepanjang hari' : `${dots(r.from)} – ${dots(r.to)}`;
  return `${dayText(r.days)}, ${t}`;
}

module.exports = { nowIn, inWindow, cleanSchedule, cleanPrices, soldToday, scheduledNow, priceNow, windowText, validTz, DAY_NAMES };
