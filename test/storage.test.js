'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer, tmpDir, cleanup } = require('./helpers');

const mkOrder = (s, name = 'Uji') => s.api('/api/orders', { method: 'POST', body: { items: [{ id: 'm-pisang', qty: 1 }], customer: { name, table: '2' }, branch: 'pusat' } });

for (const engine of ['sqlite', 'json']) {
  test(`data bertahan setelah server restart (${engine})`, async () => {
    const dir = tmpDir();
    let s = await startServer({ dir, env: { DB_ENGINE: engine } });
    try {
      const token = await s.login();
      assert.equal((await s.api('/api/admin/storage', { token })).data.engine, engine);
      const o = (await mkOrder(s, 'Bertahan')).data;
      await s.api('/api/admin/orders/' + o.id, { method: 'PATCH', token, body: { status: 'paid' } });
      await s.api('/api/admin/menu/m-tahu', { method: 'PUT', token, body: { price: 16500 } });
      await s.stop();
      s = await startServer({ dir, env: { DB_ENGINE: engine } });
      const t2 = await s.login();
      const list = (await s.api('/api/admin/orders', { token: t2 })).data;
      const got = list.find(x => x.id === o.id);
      assert.ok(got, 'pesanan masih ada');
      assert.equal(got.status, 'paid');
      assert.equal((await s.api('/api/menu')).data.find(m => m.id === 'm-tahu').price, 16500);
    } finally { await s.stop(); cleanup(dir); }
  });
}

test('pindahan otomatis dari db.json lama ke SQLite', async () => {
  const dir = tmpDir();
  // buat data lewat mesin JSON, lalu buka dengan mesin SQLite
  let s = await startServer({ dir, env: { DB_ENGINE: 'json' } });
  const o = (await mkOrder(s, 'Dari JSON')).data;
  await s.stop();
  assert.ok(fs.existsSync(path.join(dir, 'db.json')));
  s = await startServer({ dir, env: { DB_ENGINE: 'sqlite' } });
  try {
    const token = await s.login();
    assert.ok((await s.api('/api/admin/orders', { token })).data.some(x => x.id === o.id), 'pesanan ikut pindah');
    assert.ok(fs.existsSync(path.join(dir, 'senja.sqlite')));
    assert.ok(fs.existsSync(path.join(dir, 'db.json.migrated')), 'file lama disimpan, tidak dihapus');
    assert.ok(!fs.existsSync(path.join(dir, 'db.json')));
  } finally { await s.stop(); cleanup(dir); }
});

test('cadangan: unduh lalu pulihkan mengembalikan data persis', async () => {
  const dir = tmpDir();
  const s = await startServer({ dir });
  try {
    const token = await s.login();
    const o = (await mkOrder(s, 'Sebelum')).data;
    const snap = (await s.api('/api/admin/backup', { token })).data;
    assert.equal(snap.app, 'warung-senja');
    assert.ok(snap.orders.some(x => x.id === o.id));
    // ubah data setelah cadangan
    await s.api('/api/admin/menu/m-pisang', { method: 'DELETE', token });
    const o2 = (await mkOrder(s, 'Sesudah').catch(() => ({ data: {} }))).data;
    assert.equal((await s.api('/api/menu')).data.some(m => m.id === 'm-pisang'), false);
    // pulihkan
    const r = await s.api('/api/admin/restore', { method: 'POST', token, body: snap });
    assert.equal(r.status, 200, r.text);
    assert.equal((await s.api('/api/menu')).data.some(m => m.id === 'm-pisang'), true);
    const orders = (await s.api('/api/admin/orders', { token })).data;
    assert.ok(orders.some(x => x.id === o.id));
    assert.ok(!orders.some(x => x.id === o2.id), 'pesanan setelah cadangan hilang');
    // kata sandi admin tidak ikut cadangan
    assert.ok(!JSON.stringify(snap).includes('scrypt'));
  } finally { await s.stop(); cleanup(dir); }
});

test('pemulihan menolak berkas yang salah dan tidak mengubah data', async () => {
  const dir = tmpDir();
  const s = await startServer({ dir });
  try {
    const token = await s.login();
    const menuBefore = (await s.api('/api/menu')).data.length;
    const bad = [
      {}, { app: 'lain', format: 1 }, { app: 'warung-senja', format: 99 },
      { app: 'warung-senja', format: 1, settings: {}, menu: [{ id: 'x' }], branches: [], orders: [] },
      { app: 'warung-senja', format: 1, settings: {}, menu: [], branches: [{ id: 'b', code: 'Bad Code!' }], orders: [] },
      { app: 'warung-senja', format: 1, settings: {}, menu: [], branches: [{ id: 'b', code: 'ok-1' }], orders: [{ id: 'o' }] }
    ];
    for (const b of bad) assert.equal((await s.api('/api/admin/restore', { method: 'POST', token, body: b })).status, 400, JSON.stringify(b).slice(0, 60));
    assert.equal((await s.api('/api/admin/restore', { method: 'POST', body: bad[0] })).status, 401);
    assert.equal((await s.api('/api/menu')).data.length, menuBefore);
  } finally { await s.stop(); cleanup(dir); }
});

test('cadangan otomatis harian dibuat, dan salinan pengaman dibuat sebelum pemulihan', async () => {
  const dir = tmpDir();
  const s = await startServer({ dir, env: { AUTO_BACKUP: '1' } });
  try {
    const token = await s.login();
    await new Promise(r => setTimeout(r, 4500)); // cadangan pertama berjalan 3 detik setelah start
    let st = (await s.api('/api/admin/storage', { token })).data;
    assert.ok(st.auto);
    assert.ok(st.backups.some(b => b.name.startsWith('senja-')), 'ada salinan harian');
    const name = st.backups.find(b => b.name.startsWith('senja-')).name;
    const dl = await fetch(`${s.base}/api/admin/backups/${name}`, { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(dl.status, 200);
    assert.equal((await s.api('/api/admin/backups/..%2Fserver.js', { token })).status, 404, 'nama berkas dibatasi');
    const r = await s.api('/api/admin/restore', { method: 'POST', token, body: { fromBackup: name } });
    assert.equal(r.status, 200, r.text);
    assert.ok(r.data.safety && r.data.safety.startsWith('pra-pulihkan-'));
    st = (await s.api('/api/admin/storage', { token })).data;
    assert.ok(st.backups.some(b => b.safety));
  } finally { await s.stop(); cleanup(dir); }
});
