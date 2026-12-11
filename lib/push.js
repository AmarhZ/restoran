'use strict';
// Web Push tanpa dependensi. Server hanya mengirim "ping" kosong yang ditandatangani VAPID (ES256, crypto bawaan Node);
// service worker lalu mengambil teks notifikasinya dari /api/push/inbox. Jadi tidak ada payload terenkripsi,
// dan endpoint langganan tidak pernah dipakai sebagai alamat bebas (hanya host layanan push resmi yang diizinkan).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./paths');

const b64u = buf => Buffer.from(buf).toString('base64url');
const FILE = path.join(DATA_DIR, 'vapid.json');

// Kunci VAPID: dari environment (untuk hosting dengan disk sementara) atau dibuat sekali di data/vapid.json.
function loadKeys() {
  const envPub = process.env.VAPID_PUBLIC_KEY, envPriv = process.env.VAPID_PRIVATE_KEY;
  let publicKey, d;
  if (envPub && envPriv) { publicKey = envPub; d = envPriv; }
  else {
    try { ({ publicKey, d } = JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch { /* belum ada */ }
  }
  if (!publicKey || !d) {
    const { privateKey: pk } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = pk.export({ format: 'jwk' });
    publicKey = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
    d = jwk.d;
    try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify({ publicKey, d }), { mode: 0o600 }); }
    catch { /* disk tidak bisa ditulis: kunci hanya hidup selama server menyala */ }
  }
  const raw = Buffer.from(publicKey, 'base64url');
  if (raw.length !== 65 || raw[0] !== 4) throw new Error('VAPID_PUBLIC_KEY tidak valid (harus titik EC P-256 65 byte, base64url).');
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33)), d }, format: 'jwk' });
  return { publicKey, key };
}
const keys = loadKeys();

function jwt(aud) {
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: process.env.VAPID_SUBJECT || 'mailto:admin@example.com' }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key: keys.key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64u(sig)}`;
}

// Hanya layanan push resmi browser. Mencegah endpoint buatan penyerang dipakai untuk meminta server membuka alamat lain.
const HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
function allowedEndpoint(raw) {
  if (typeof raw !== 'string' || raw.length > 1000) return null;
  let u;
  try { u = new URL(raw); } catch { return null; }
  const testing = process.env.PUSH_ALLOW_HTTP === '1';
  if (!(u.protocol === 'https:' || (testing && u.protocol === 'http:'))) return null;
  if (u.username || u.password) return null;
  if (!testing && u.port && u.port !== '443') return null;
  const host = u.hostname.toLowerCase();
  const extra = String(process.env.PUSH_ENDPOINT_ALLOW || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const ok = [...HOSTS, ...extra].some(h => host === h || host.endsWith('.' + h));
  return ok ? u.toString() : null;
}

// Kirim ping. Mengembalikan kode HTTP, atau 0 bila gagal terhubung.
async function ping(endpoint) {
  const u = new URL(endpoint);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `vapid t=${jwt(u.origin)}, k=${keys.publicKey}`, TTL: '3600', Urgency: 'high' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    });
    await res.arrayBuffer().catch(() => {});
    return res.status;
  } catch { return 0; }
}

module.exports = { publicKey: keys.publicKey, allowedEndpoint, ping };
