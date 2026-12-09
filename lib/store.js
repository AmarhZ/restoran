'use strict';
// Lapisan penyimpanan. Dua mesin dengan antarmuka sama:
//   sqlite : file data/senja.sqlite (node:sqlite bawaan Node >= 22.5, tanpa dependensi). Dipilih otomatis.
//   json   : data/db.json + data/media.json. Cadangan untuk Node lama, atau paksa dengan DB_ENGINE=json.
// Antarmuka: kind, readAll() -> { state|null, media }, writeState(state), writeMedia(media).
// Penulisan hanya mengirim bagian yang berubah (dibandingkan lewat JSON), jadi aman dipanggil sering.
const fs = require('fs');
const path = require('path');

function jsonStore(dir) {
  const FILE = path.join(dir, 'db.json');
  const MEDIA = path.join(dir, 'media.json');
  const atomic = (file, text) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file + '.tmp', text);
    fs.renameSync(file + '.tmp', file);
  };
  const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  return {
    kind: 'json',
    readAll: () => ({ state: read(FILE), media: read(MEDIA) || {} }),
    writeState: state => atomic(FILE, JSON.stringify(state)),
    writeMedia: media => atomic(MEDIA, JSON.stringify(media)),
    files: () => [FILE, MEDIA]
  };
}

function sqliteStore(dir) {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'senja.sqlite');
  const sql = new DatabaseSync(file);
  sql.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, created TEXT NOT NULL, status TEXT NOT NULL, j TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS orders_created ON orders (created);
    CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, j TEXT NOT NULL);
  `);
  const q = {
    kvAll: sql.prepare('SELECT k, v FROM kv'),
    kvSet: sql.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v'),
    orders: sql.prepare('SELECT j FROM orders ORDER BY created, rowid'),
    orderSet: sql.prepare('INSERT INTO orders (id, created, status, j) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, j = excluded.j'),
    orderDel: sql.prepare('DELETE FROM orders WHERE id = ?'),
    mediaAll: sql.prepare('SELECT id, j FROM media'),
    mediaSet: sql.prepare('INSERT INTO media (id, j) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET j = excluded.j'),
    mediaDel: sql.prepare('DELETE FROM media WHERE id = ?')
  };
  // Salinan terakhir yang sudah tersimpan, untuk menulis hanya yang berubah.
  const kvSeen = new Map(), orderSeen = new Map(), mediaSeen = new Map();
  const tx = fn => {
    sql.exec('BEGIN');
    try { fn(); sql.exec('COMMIT'); } catch (e) { try { sql.exec('ROLLBACK'); } catch { /* sudah batal */ } throw e; }
  };
  return {
    kind: 'sqlite',
    readAll() {
      const kv = {};
      for (const r of q.kvAll.all()) { kv[r.k] = JSON.parse(r.v); kvSeen.set(r.k, r.v); }
      const orders = q.orders.all().map(r => { const o = JSON.parse(r.j); orderSeen.set(o.id, r.j); return o; });
      const media = {};
      for (const r of q.mediaAll.all()) { media[r.id] = JSON.parse(r.j); mediaSeen.set(r.id, r.j); }
      const state = kv.settings ? { settings: kv.settings, menu: kv.menu || [], branches: kv.branches || [], orders } : null;
      return { state, media };
    },
    writeState(state) {
      const kv = { settings: JSON.stringify(state.settings), menu: JSON.stringify(state.menu), branches: JSON.stringify(state.branches) };
      const sets = [], seen = new Set();
      for (const o of state.orders) {
        const j = JSON.stringify(o); seen.add(o.id);
        if (orderSeen.get(o.id) !== j) sets.push([o, j]);
      }
      const gone = [...orderSeen.keys()].filter(id => !seen.has(id));
      tx(() => {
        for (const [k, v] of Object.entries(kv)) if (kvSeen.get(k) !== v) q.kvSet.run(k, v);
        for (const [o, j] of sets) q.orderSet.run(o.id, o.createdAt || '', o.status || '', j);
        for (const id of gone) q.orderDel.run(id);
      });
      for (const [k, v] of Object.entries(kv)) kvSeen.set(k, v);
      for (const [o, j] of sets) orderSeen.set(o.id, j);
      for (const id of gone) orderSeen.delete(id);
    },
    writeMedia(media) {
      const now = new Map(Object.entries(media).map(([id, m]) => [id, JSON.stringify(m)]));
      tx(() => {
        for (const [id, j] of now) if (mediaSeen.get(id) !== j) q.mediaSet.run(id, j);
        for (const id of mediaSeen.keys()) if (!now.has(id)) q.mediaDel.run(id);
      });
      mediaSeen.clear();
      for (const [id, j] of now) mediaSeen.set(id, j);
    },
    close() { try { sql.close(); } catch { /* sudah tertutup */ } },
    files: () => [file, file + '-wal', file + '-shm']
  };
}

// Node menampilkan ExperimentalWarning untuk node:sqlite; itu hanya kebisingan di log.
function quietSqliteWarning() {
  const orig = process.emitWarning;
  process.emitWarning = function (w, ...rest) {
    const type = typeof rest[0] === 'string' ? rest[0] : rest[0] && rest[0].type;
    if (type === 'ExperimentalWarning' && /sqlite/i.test(String(w && w.message ? w.message : w))) return;
    return orig.call(process, w, ...rest);
  };
  return () => { process.emitWarning = orig; };
}

function openStore(dir) {
  const want = String(process.env.DB_ENGINE || 'auto').toLowerCase();
  if (want !== 'json') {
    const restore = quietSqliteWarning();
    try { return sqliteStore(dir); }
    catch (e) {
      if (want === 'sqlite') throw e;
      console.warn(`[db] SQLite tidak tersedia (${e.code || e.message}). Memakai penyimpanan JSON.`);
    } finally { restore(); }
  }
  return jsonStore(dir);
}

module.exports = { openStore, jsonStore };
