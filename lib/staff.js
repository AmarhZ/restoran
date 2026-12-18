'use strict';
// Akun staf (kasir dan pemilik tambahan). Disimpan di settings.staff dengan hash scrypt,
// jadi ikut cadangan dan pemulihan. Akun utama (lib/admin.js) tetap menjadi pemilik tertinggi.
const crypto = require('crypto');

// owner = Admin (mengatur semuanya). Peran lain terbatas pada tugasnya dan boleh diikat ke satu cabang.
const ROLES = ['owner', 'cashier', 'warehouse', 'cook'];
const MAX_STAFF = 30;
const hashPw = (pw, salt) => crypto.scryptSync(String(pw), salt, 64).toString('hex');
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');
const DUMMY_HASH = hashPw('tidak-dipakai', DUMMY_SALT);

const checkUser = u => /^[a-zA-Z0-9._-]{3,30}$/.test(u) ? null : 'Username 3 sampai 30 karakter: huruf, angka, titik, strip, atau garis bawah.';
const checkPw = pw => (typeof pw === 'string' && pw.length >= 8 && pw.length <= 100) ? null : 'Password minimal 8 karakter.';

module.exports = function staffStore(db, rootName) {
  const all = () => { if (!Array.isArray(db.settings.staff)) db.settings.staff = []; return db.settings.staff; };
  const find = id => all().find(s => s.id === id) || null;
  const byName = u => all().find(s => s.username.toLowerCase() === String(u).toLowerCase()) || null;
  const pub = s => ({ id: s.id, username: s.username, role: s.role, branch: s.branch || '', disabled: !!s.disabled, createdAt: s.createdAt, lastLogin: s.lastLogin || null, lastSeen: s.lastSeen || null });
  const branchOk = b => !b || db.branches.some(x => x.id === b);

  return {
    ROLES,
    all, find, pub,
    // Penanda sesi: berubah saat password diganti, jadi token lama otomatis tidak berlaku.
    key: s => s.hash.slice(0, 12),
    list: () => all().map(pub),

    verify(user, pw) {
      const s = byName(String(user || ''));
      const got = Buffer.from(hashPw(pw, s ? s.salt : DUMMY_SALT), 'hex'); // selalu hitung, supaya waktu respons sama
      const want = Buffer.from(s ? s.hash : DUMMY_HASH, 'hex');
      const ok = got.length === want.length && crypto.timingSafeEqual(got, want);
      return s && ok && !s.disabled ? s : null;
    },

    create({ username, password, role, branch }) {
      username = String(username || '').trim();
      const e = checkUser(username) || checkPw(password);
      if (e) return { error: e };
      if (!ROLES.includes(role)) return { error: 'Peran tidak valid.' };
      if (!branchOk(branch)) return { error: 'Cabang tidak ditemukan.' };
      if (all().length >= MAX_STAFF) return { error: `Maksimal ${MAX_STAFF} akun staf.` };
      if (byName(username) || username.toLowerCase() === String(rootName() || '').toLowerCase()) return { error: 'Username sudah dipakai.' };
      const salt = crypto.randomBytes(16).toString('hex');
      const s = { id: 's-' + crypto.randomBytes(4).toString('hex'), username, role, branch: role !== 'owner' ? (branch || '') : '', salt, hash: hashPw(password, salt), disabled: false, createdAt: new Date().toISOString() };
      all().push(s);
      return { value: s };
    },

    update(s, b) {
      if (b.role !== undefined) { if (!ROLES.includes(b.role)) return 'Peran tidak valid.'; s.role = b.role; }
      if (b.branch !== undefined) { if (!branchOk(b.branch)) return 'Cabang tidak ditemukan.'; s.branch = b.branch || ''; }
      if (s.role === 'owner') s.branch = '';
      if (b.disabled !== undefined) s.disabled = !!b.disabled;
      if (b.password !== undefined && b.password !== '') {
        const e = checkPw(b.password); if (e) return e;
        s.salt = crypto.randomBytes(16).toString('hex'); s.hash = hashPw(b.password, s.salt);
      }
      return null;
    },

    changeOwn(s, current, password) {
      if (!this.verify(s.username, current)) return 'Password saat ini salah.';
      const e = checkPw(password); if (e) return e;
      s.salt = crypto.randomBytes(16).toString('hex'); s.hash = hashPw(password, s.salt);
      return null;
    },

    remove(id) { const i = all().findIndex(s => s.id === id); if (i < 0) return false; all().splice(i, 1); return true; }
  };
};
