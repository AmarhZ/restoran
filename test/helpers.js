'use strict';
// Pembantu tes: menjalankan server sungguhan di port acak dengan folder data sementara.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const USER = 'admin', PASS = 'tes-sandi-123';

const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); });
  s.on('error', rej);
});
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'senja-test-'));

async function startServer({ dir = tmpDir(), env = {} } = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATA_DIR: dir, ADMIN_USER: USER, ADMIN_PASSWORD: PASS, ORDER_RATE_PER_MIN: '1000', LOGIN_RATE_PER_10MIN: '1000', AUTO_BACKUP: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('Server tidak menyala:\n' + log)), 15000);
    const on = d => { log += d; if (/berjalan di/.test(log)) { clearTimeout(t); res(); } };
    child.stdout.on('data', on); child.stderr.on('data', on);
    child.on('exit', c => { clearTimeout(t); rej(new Error('Server berhenti (' + c + '):\n' + log)); });
  });
  const base = `http://localhost:${port}`;
  const api = async (p, { method = 'GET', body, token, raw } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    // Baca sebagai byte: res.text() membuang BOM UTF-8, padahal CSV perlu diuji persis.
    const text = Buffer.from(await res.arrayBuffer()).toString('utf8');
    let data = null;
    try { data = JSON.parse(text); } catch { /* bukan JSON */ }
    return { status: res.status, data, text, headers: res.headers };
  };
  const login = async () => (await api('/api/admin/login', { method: 'POST', body: { username: USER, password: PASS } })).data.token;
  const stop = () => new Promise(res => { if (child.exitCode !== null) return res(); child.once('exit', res); child.kill('SIGTERM'); });
  return { base, dir, api, login, stop, log: () => log };
}

const cleanup = dir => fs.rmSync(dir, { recursive: true, force: true });
module.exports = { startServer, tmpDir, cleanup, USER, PASS };
