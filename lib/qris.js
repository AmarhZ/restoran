// QRIS statis -> dinamis. Mengikuti format EMV QR Code: deretan field TLV
// (tag 2 digit, panjang 2 digit, nilai). Perubahan yang dibuat:
//   01 "11" (statis) -> "12" (dinamis), sisipkan 54 (nominal) sebelum 58, hitung ulang 63 (CRC16).
// Semua field lain (merchant, NMID, dll.) dipertahankan apa adanya.

function parse(payload) {
  const out = [];
  let i = 0;
  while (i < payload.length) {
    const tag = payload.slice(i, i + 2), len = Number(payload.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(tag) || !Number.isInteger(len) || payload.length < i + 4 + len) return null;
    out.push({ tag, value: payload.slice(i + 4, i + 4 + len) });
    i += 4 + len;
  }
  return out;
}

// CRC16-CCITT (poly 0x1021, init 0xFFFF), hasil 4 digit heksadesimal huruf besar.
function crc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

const enc = fields => fields.map(f => f.tag + String(f.value.length).padStart(2, '0') + f.value).join('');

// Cek bentuk dan CRC. Mengembalikan { ok, error, merchant }.
function validate(payload) {
  if (typeof payload !== 'string' || payload.length < 40 || payload.length > 1000) return { ok: false, error: 'Teks QRIS tidak valid.' };
  const f = parse(payload);
  if (!f) return { ok: false, error: 'Format QRIS tidak dikenali.' };
  const last = f[f.length - 1];
  if (f[0].tag !== '00' || !last || last.tag !== '63' || last.value.length !== 4) return { ok: false, error: 'Format QRIS tidak dikenali.' };
  if (crc16(payload.slice(0, -4)) !== last.value.toUpperCase()) return { ok: false, error: 'Kode pengaman (CRC) QRIS tidak cocok. Pastikan teksnya utuh.' };
  const name = f.find(x => x.tag === '59');
  return { ok: true, merchant: name ? name.value : '' };
}

// Buat QRIS dinamis dengan nominal rupiah (bilangan bulat > 0).
function toDynamic(payload, amount) {
  const v = validate(payload);
  if (!v.ok) throw new Error(v.error);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 99999999999) throw new Error('Nominal tidak valid.');
  const fields = parse(payload).filter(x => x.tag !== '63' && x.tag !== '54');
  for (const x of fields) if (x.tag === '01') x.value = '12';
  const at = fields.findIndex(x => x.tag === '58');
  fields.splice(at < 0 ? fields.length : at, 0, { tag: '54', value: String(amount) });
  const body = enc(fields) + '6304';
  return body + crc16(body);
}

module.exports = { parse, crc16, validate, toDynamic };
