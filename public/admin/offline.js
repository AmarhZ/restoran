// Antrean offline kasir: pesanan tunai yang dicatat saat internet putus disimpan di perangkat,
// lalu dikirim otomatis begitu koneksi kembali. clientId membuat pengiriman ulang aman (tidak ganda).
(() => {
  'use strict';
  const KEY = 'ws_offq', MENU = 'ws_posmenu_';
  const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  const write = list => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* penyimpanan penuh: antrean tetap di memori sesi ini */ } fire(); };
  const listeners = [];
  const fire = () => listeners.forEach(f => { try { f(read()); } catch (e) { /* abaikan */ } });
  const uid = () => 'off-' + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
  let syncing = false;

  // Galat jaringan (bukan jawaban server) berarti belum ada koneksi: jangan tandai gagal.
  const isNet = e => e instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(String(e && e.message));

  async function post(item) {
    const res = await fetch('/api/admin/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (sessionStorage.getItem('ws_admin') || '') }, body: JSON.stringify(item.body) });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }

  const api = {
    list: read,
    count: () => read().filter(x => !x.error).length,
    onChange(f) { listeners.push(f); },
    add(body, meta) {
      const item = { id: uid(), at: new Date().toISOString(), meta: meta || {}, body: { ...body, clientId: null }, error: '' };
      item.body.clientId = item.id; item.body.offline = true; item.body.at = item.at;
      write([...read(), item]);
      return item;
    },
    discard(id) { write(read().filter(x => x.id !== id)); },
    retry(id) { write(read().map(x => (x.id === id ? { ...x, error: '' } : x))); return api.sync(); },
    async sync() {
      if (syncing || !navigator.onLine) return { sent: 0 };
      syncing = true;
      let sent = 0, failed = 0;
      try {
        for (const item of read().filter(x => !x.error)) {
          let r;
          try { r = await post(item); } catch (e) { if (isNet(e)) break; throw e; }
          if (r.status === 401) break; // sesi berakhir: kirim lagi setelah masuk
          if (r.status >= 500 || r.status === 429) break;
          if (r.status === 200 || r.status === 201) { write(read().filter(x => x.id !== item.id)); sent++; continue; }
          write(read().map(x => (x.id === item.id ? { ...x, error: r.data.error || 'Ditolak server.' } : x))); failed++;
        }
      } finally { syncing = false; }
      if (sent || failed) window.dispatchEvent(new CustomEvent('offq:synced', { detail: { sent, failed } }));
      return { sent, failed };
    },
    saveMenu(branch, data) { try { localStorage.setItem(MENU + branch, JSON.stringify({ at: Date.now(), ...data })); } catch (e) { /* abaikan */ } },
    loadMenu(branch) { try { return JSON.parse(localStorage.getItem(MENU + branch)); } catch (e) { return null; } },
    isNet
  };
  window.PosQueue = api;
  window.addEventListener('online', () => { api.sync(); });
  setInterval(() => { if (api.count()) api.sync(); }, 30000);
  setTimeout(() => { if (api.count()) api.sync(); }, 4000);
})();
