'use strict';
// Cadangan ke penyimpanan luar dan ekspor laporan terjadwal. Tiga tujuan tanpa pustaka tambahan:
//  - webdav  : Nextcloud, Synology, Box, dan sejenisnya (PUT dengan Basic auth)
//  - s3      : AWS S3, Cloudflare R2, Backblaze B2, MinIO (tanda tangan SigV4)
//  - webhook : POST isi berkas ke alamat milikmu (Apps Script, Zapier, Make, n8n) untuk diteruskan ke Drive atau email
// Rahasia (kata sandi/kunci) tidak pernah keluar lewat API dan tidak ikut dalam berkas yang diunggah.

const crypto = require('crypto');
const zlib = require('zlib');
const schedule = require('./schedule');

const KINDS = ['webdav', 's3', 'webhook'];
const sha256 = d => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

const isLoopback = h => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(h);
const isPrivate = h => /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || /\.(local|internal|lan)$/i.test(h);
// Hanya https (http diizinkan untuk localhost saat uji), dan bukan alamat jaringan internal.
function checkUrl(v) {
  let u;
  try { u = new URL(String(v)); } catch { return { error: 'Alamat tidak valid. Tulis lengkap, mis. https://contoh.com/folder' }; }
  if (u.protocol === 'http:' && !isLoopback(u.hostname)) return { error: 'Alamat harus diawali https://.' };
  if (!['http:', 'https:'].includes(u.protocol)) return { error: 'Alamat harus diawali https://.' };
  if (!isLoopback(u.hostname) && isPrivate(u.hostname)) return { error: 'Alamat jaringan internal tidak diizinkan.' };
  return { url: u };
}

// Bersihkan masukan admin. `cur` = konfigurasi sekarang (agar rahasia lama bertahan bila kolomnya dikosongkan).
function clean(b, cur) {
  cur = cur || {};
  const o = { ...cur };
  const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  if (b.on !== undefined) o.on = !!b.on;
  if (b.kind !== undefined) { if (!KINDS.includes(b.kind)) return { error: 'Jenis tujuan tidak dikenal.' }; o.kind = b.kind; }
  if (b.url !== undefined) { o.url = str(b.url, 300); if (o.url) { const c = checkUrl(o.url); if (c.error) return { error: c.error }; } }
  if (b.user !== undefined) o.user = str(b.user, 120);
  if (b.secret !== undefined && b.secret !== '') o.secret = str(b.secret, 300);
  if (b.clearSecret) o.secret = '';
  if (b.bucket !== undefined) { o.bucket = str(b.bucket, 80); if (o.bucket && !/^[a-z0-9][a-z0-9.\-_]{1,62}$/i.test(o.bucket)) return { error: 'Nama bucket tidak valid.' }; }
  if (b.region !== undefined) { o.region = str(b.region, 30) || 'auto'; if (!/^[a-z0-9-]+$/i.test(o.region)) return { error: 'Region tidak valid.' }; }
  if (b.prefix !== undefined) { o.prefix = str(b.prefix, 80).replace(/^\/+|\/+$/g, ''); if (/[^\w./-]/.test(o.prefix)) return { error: 'Folder hanya boleh huruf, angka, titik, garis, dan garis miring.' }; }
  if (b.hour !== undefined) { const h = Number(b.hour); if (!Number.isInteger(h) || h < 0 || h > 23) return { error: 'Jam kirim harus 0 – 23.' }; o.hour = h; }
  if (b.reports !== undefined) o.reports = !!b.reports;
  o.kind = o.kind || 'webdav'; o.url = o.url || ''; o.user = o.user || ''; o.secret = o.secret || ''; o.bucket = o.bucket || ''; o.region = o.region || 'auto';
  o.prefix = o.prefix || ''; o.hour = Number.isInteger(o.hour) ? o.hour : 2; o.reports = o.reports !== false; o.on = !!o.on;
  if (o.on) {
    if (!o.url) return { error: 'Isi alamat tujuan dulu.' };
    if (o.kind === 's3' && (!o.bucket || !o.user || !o.secret)) return { error: 'S3 butuh bucket, access key, dan secret key.' };
    if (o.kind === 'webdav' && !o.user) return { error: 'WebDAV butuh nama pengguna dan kata sandi.' };
  }
  return { value: o };
}
// Bentuk aman untuk API: tanpa rahasia.
const view = c => { const { secret, ...rest } = c || {}; return { on: false, kind: 'webdav', url: '', user: '', bucket: '', region: 'auto', prefix: '', hour: 2, reports: true, ...rest, hasSecret: !!secret }; };

// ---------- AWS Signature V4 (PUT objek) ----------
function signS3({ url, method = 'PUT', region, accessKey, secretKey, body, amzDate, headers = {} }) {
  const u = url instanceof URL ? url : new URL(url);
  const date = amzDate || new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = date.slice(0, 8);
  const payload = sha256(body);
  const h = { host: u.host, 'x-amz-content-sha256': payload, 'x-amz-date': date };
  for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = String(v).trim();
  const names = Object.keys(h).sort();
  const canonHeaders = names.map(n => `${n}:${h[n]}\n`).join('');
  const signed = names.join(';');
  const path = u.pathname.split('/').map(seg => enc(decodeURIComponent(seg))).join('/') || '/';
  const canonical = [method, path, u.searchParams.toString(), canonHeaders, signed, payload].join('\n');
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', date, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac('AWS4' + secretKey, day), region), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', key).update(toSign).digest('hex');
  return { authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signed}, Signature=${signature}`, 'x-amz-date': date, 'x-amz-content-sha256': payload, signature };
}

const join = (base, ...p) => base.replace(/\/+$/, '') + '/' + p.filter(Boolean).map(x => String(x).replace(/^\/+|\/+$/g, '')).filter(Boolean).map(s => s.split('/').map(enc).join('/')).join('/');

// Unggah satu berkas. Mengembalikan { ok } atau melempar galat dengan pesan yang bisa dibaca admin.
async function upload(cfg, name, buf, mime) {
  const c = checkUrl(cfg.url);
  if (c.error) throw new Error(c.error);
  let url, headers = { 'Content-Type': mime || 'application/octet-stream' }, method = 'PUT';
  if (cfg.kind === 's3') {
    url = join(cfg.url, cfg.bucket, cfg.prefix, name);
    const sig = signS3({ url, region: cfg.region || 'auto', accessKey: cfg.user, secretKey: cfg.secret, body: buf });
    headers = { ...headers, Authorization: sig.authorization, 'x-amz-date': sig['x-amz-date'], 'x-amz-content-sha256': sig['x-amz-content-sha256'] };
  } else if (cfg.kind === 'webdav') {
    url = join(cfg.url, cfg.prefix, name);
    headers.Authorization = 'Basic ' + Buffer.from(`${cfg.user}:${cfg.secret}`).toString('base64');
  } else {
    url = cfg.url; method = 'POST';
    headers['X-Filename'] = name;
    if (cfg.secret) headers.Authorization = 'Bearer ' + cfg.secret;
  }
  let res;
  try { res = await fetch(url, { method, headers, body: buf, redirect: 'error', signal: AbortSignal.timeout(60000) }); }
  catch (e) { throw new Error('Tidak bisa terhubung ke tujuan: ' + (e.cause && e.cause.code || e.name === 'TimeoutError' ? 'waktu habis' : e.message)); }
  if (!res.ok) {
    const hint = res.status === 401 || res.status === 403 ? ' (akses ditolak, cek nama pengguna dan kata sandi atau kunci)' : res.status === 404 ? ' (folder atau bucket tidak ditemukan)' : '';
    throw new Error(`Tujuan menjawab ${res.status}${hint}.`);
  }
  return { ok: true };
}

// ---------- Jadwal harian ----------
// deps: { db, backup (modul), csvFor(dateStr) -> [{name, body}] , log }
function start(deps) {
  const { db } = deps;
  let running = false;

  async function run(reason) {
    const cfg = db.settings.cloud;
    if (!cfg || !cfg.url) throw new Error('Tujuan cadangan belum diatur.');
    if (running) throw new Error('Pengiriman sedang berjalan.');
    running = true;
    const now = schedule.nowIn(db.settings.tz);
    const files = [];
    const result = { at: new Date().toISOString(), reason, ok: false, files, error: '' };
    try {
      const snap = db.exportAll();
      const { cloud, ...settings } = snap.settings; // pengaturan cloud (termasuk rahasia) tidak ikut diunggah
      void cloud;
      const gz = zlib.gzipSync(JSON.stringify({ ...snap, settings }));
      const stamp = now.date + '-' + now.hm.replace(':', '');
      await upload(cfg, `senja-cadangan-${stamp}.json.gz`, gz, 'application/gzip'); files.push(`senja-cadangan-${stamp}.json.gz`);
      if (cfg.reports) {
        const y = require('./resv').addDays(now.date, -1);
        for (const f of deps.csvFor(y)) { await upload(cfg, f.name, Buffer.from(f.body, 'utf8'), 'text/csv; charset=utf-8'); files.push(f.name); }
      }
      result.ok = true;
    } catch (e) { result.error = e.message; }
    finally { running = false; }
    cfg.last = result;
    if (result.ok) cfg.lastDate = now.date;
    db.save();
    return result;
  }

  // Cek tiap 10 menit: sekali sehari setelah jam yang dipilih; bila gagal, coba lagi paling cepat sejam kemudian.
  function tick() {
    const cfg = db.settings.cloud;
    if (!cfg || !cfg.on || !cfg.url) return;
    const now = schedule.nowIn(db.settings.tz);
    if (cfg.lastDate === now.date || now.min < cfg.hour * 60) return;
    if (cfg.last && !cfg.last.ok && Date.now() - Date.parse(cfg.last.at) < 3600000) return;
    run('jadwal').catch(() => { /* tercatat di cfg.last */ });
  }
  const t = setInterval(tick, 10 * 60 * 1000); t.unref();
  setTimeout(tick, 20000).unref();
  return { run, tick };
}

module.exports = { clean, view, upload, signS3, checkUrl, start, KINDS };
