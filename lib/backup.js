'use strict';
// Cadangan otomatis harian (gzip) ke data/backups/, dan pembantu untuk unduh/pulihkan lewat admin.
// Hanya berjalan bila penyimpanan permanen; di hosting dengan disk sementara, gunakan unduhan manual.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const db = require('./db');
const { persistent } = require('./paths');

const DIR = path.join(db.dir, 'backups');
const KEEP_DAILY = 14;
const KEEP_SAFETY = 5;
const NAME_RE = /^(senja|pra-pulihkan)-[0-9T-]+\.json\.gz$/;
const pad = n => String(n).padStart(2, '0');
const day = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const full = d => `${day(d)}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;

function write(name) {
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, name);
  fs.writeFileSync(file + '.tmp', zlib.gzipSync(JSON.stringify(db.exportAll())));
  fs.renameSync(file + '.tmp', file);
  return name;
}

function list() {
  try {
    return fs.readdirSync(DIR).filter(n => NAME_RE.test(n)).map(n => {
      const st = fs.statSync(path.join(DIR, n));
      return { name: n, size: st.size, at: st.mtime.toISOString(), safety: n.startsWith('pra-') };
    }).sort((a, b) => b.at.localeCompare(a.at));
  } catch { return []; }
}

function prune() {
  const rm = n => { try { fs.unlinkSync(path.join(DIR, n)); } catch { /* sudah hilang */ } };
  const all = list();
  all.filter(b => !b.safety).slice(KEEP_DAILY).forEach(b => rm(b.name));
  all.filter(b => b.safety).slice(KEEP_SAFETY).forEach(b => rm(b.name));
}

function read(name) {
  if (!NAME_RE.test(String(name))) return null;
  try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DIR, name))).toString('utf8')); } catch { return null; }
}
const filePath = name => (NAME_RE.test(String(name)) ? path.join(DIR, name) : null);

// Cadangan hari ini diperbarui bila ada perubahan data sejak cadangan terakhir.
let lastVersion = -1;
function tick() {
  if (db.version === lastVersion) return;
  try { write(`senja-${day(new Date())}.json.gz`); prune(); lastVersion = db.version; }
  catch (e) { if (!tick.warned) { tick.warned = true; console.warn('[backup] Gagal membuat cadangan otomatis:', e.code || e.message); } }
}
function start() {
  if (!persistent || process.env.AUTO_BACKUP === '0') return;
  setTimeout(tick, 3000).unref();
  setInterval(tick, 60 * 60 * 1000).unref();
}

module.exports = { start, tick, write, list, read, filePath, full, day, persistent, NAME_RE };
