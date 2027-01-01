(() => {
  'use strict';
  const ART = '<svg class="art" viewBox="0 0 104 80" aria-hidden="true"><ellipse class="fill" cx="52" cy="70" rx="40" ry="5"/><path d="M20 44h64a32 28 0 0 1-64 0z"/><path d="M36 74h32"/><path class="soft" d="M40 34c-4-5 4-8 0-13M52 34c-4-5 4-8 0-13M64 34c-4-5 4-8 0-13"/></svg>';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const rp = n => 'Rp' + Number(n).toLocaleString('id-ID');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CAT_LABEL = { makanan: 'Makanan', minuman: 'Minuman', snack: 'Snack' };
  const STATUS_LABEL = {
    pending_payment: 'Menunggu bayar', paid: 'Sudah dibayar', preparing: 'Disiapkan',
    ready: 'Siap diantar', completed: 'Selesai', cancelled: 'Dibatalkan', expired: 'Kedaluwarsa'
  };
  const NEXT = {
    paid: { to: 'preparing', label: 'Mulai siapkan' },
    preparing: { to: 'ready', label: 'Tandai siap' },
    ready: { to: 'completed', label: 'Selesaikan' },
    pending_payment: { to: 'paid', label: 'Konfirmasi pembayaran' },
    expired: { to: 'paid', label: 'Konfirmasi pembayaran' }
  };
  const PRINTABLE = ['paid', 'preparing', 'ready', 'completed'];
  const CAN_CANCEL = ['pending_payment', 'paid', 'preparing', 'ready'];
  const FILTERS = [
    { id: 'confirm', label: 'Perlu konfirmasi', test: o => o.status === 'pending_payment' && !!o.payment.claimedAt },
    { id: 'active', label: 'Perlu diproses', test: o => ['paid', 'preparing', 'ready'].includes(o.status) },
    { id: 'pending', label: 'Belum bayar', test: o => o.status === 'pending_payment' && !o.payment.claimedAt },
    { id: 'done', label: 'Selesai', test: o => o.status === 'completed' },
    { id: 'closed', label: 'Batal / kedaluwarsa', test: o => ['cancelled', 'expired'].includes(o.status) },
    { id: 'all', label: 'Semua', test: () => true }
  ];

  let token = sessionStorage.getItem('ws_admin') || '';
  let me = { role: 'owner', root: true };
  const isOwner = () => me.role === 'owner';
  const ROLE_LABEL = { owner: 'Admin', cashier: 'Kasir', warehouse: 'Gudang', cook: 'Koki' };
  const HOME_TAB = { owner: 'orders', cashier: 'orders', warehouse: 'menu' };
  // Elemen bertanda data-roles="..." hanya tampil untuk peran yang tertulis.
  function applyRole() {
    document.body.dataset.role = me.role;
    $$('[data-roles]').forEach(el => el.classList.toggle('role-off', !el.dataset.roles.split(' ').includes(me.role)));
    const wh = me.role === 'warehouse';
    $('#nav-menu').textContent = wh ? 'Stok' : 'Menu';
    $('#menu-h1').textContent = wh ? 'Stok' : 'Menu';
    $('#menu-sub').textContent = wh ? 'Atur sisa porsi, stok harian, dan ketersediaan menu. Setiap perubahan tercatat di riwayat.' : 'Kelola makanan, minuman, dan snack.';
  }
  let orders = [], menu = [], branches = [], settings = null;
  let branchFilter = 'all';
  let filter = 'active';
  let knownClaims = null; // id pesanan yang sudah pernah terlihat mengaku sudah bayar
  let fresh = new Set();
  let pollTimer;
  let streamCtl = null, live = false;

  async function API(path, opts = {}) {
    const res = await fetch('/api/admin' + path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { logout(); throw new Error(data.error || 'Sesi berakhir. Masuk lagi.'); }
    if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan.');
    return data;
  }

  let toastTimer;
  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast on' + (bad ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), 3800);
  }

  // ---------- Auth ----------
  let authMode = 'file';
  async function showLogin() {
    $('#login-view').hidden = false; $('#app-view').hidden = true; clearTimeout(pollTimer);
    try { authMode = (await (await fetch('/api/admin/status')).json()).mode; } catch { /* anggap sudah ada akun */ }
    $('#setup-form').hidden = authMode !== 'setup';
    $('#login-form').hidden = authMode === 'setup';
  }
  function logout() { document.body.removeAttribute('data-role'); me = { role: 'owner', root: true }; if (streamCtl) { streamCtl.abort(); streamCtl = null; } live = false; token = ''; sessionStorage.removeItem('ws_admin'); showLogin(); }

  $('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#login-err'); err.hidden = true;
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: $('#l-user').value, password: $('#l-pass').value })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal masuk.');
      token = data.token; sessionStorage.setItem('ws_admin', token);
      $('#l-pass').value = '';
      start();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
  $('#logout').addEventListener('click', logout);

  $('#setup-form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#setup-err'); err.hidden = true;
    try {
      if ($('#su-pass').value !== $('#su-pass2').value) throw new Error('Kedua password tidak sama.');
      const res = await fetch('/api/admin/setup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: $('#su-code').value, username: $('#su-user').value, password: $('#su-pass').value })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal membuat akun.');
      token = data.token; sessionStorage.setItem('ws_admin', token);
      $('#su-pass').value = $('#su-pass2').value = $('#su-code').value = '';
      start();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });

  $('#account-form').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('#account-msg'); msg.hidden = true;
    try {
      const data = await API('/password', { method: 'POST', body: { current: $('#ac-cur').value, username: $('#ac-user').value, password: $('#ac-new').value } });
      token = data.token; sessionStorage.setItem('ws_admin', token);
      $('#ac-cur').value = $('#ac-new').value = '';
      msg.className = 'notice ok'; msg.textContent = 'Password diganti. Sesi di perangkat lain berakhir.'; msg.hidden = false;
    } catch (ex) { msg.className = 'notice bad'; msg.textContent = ex.message; msg.hidden = false; }
  });

  async function loadAccountMode() {
    try { authMode = (await (await fetch('/api/admin/status')).json()).mode; } catch { return; }
    if (authMode === 'env') {
      $('#account-note').textContent = 'Akun ini diatur lewat environment variable di hosting (ADMIN_USER dan ADMIN_PASSWORD). Untuk mengganti, ubah nilainya di pengaturan hosting lalu jalankan ulang server.';
      $('#account-fields').hidden = true;
    }
  }

  // ---------- Tab ----------
  function setTab(name) {
    const nav = $(`.side-nav [data-tab="${name}"]`);
    if (!nav || nav.classList.contains('role-off')) name = HOME_TAB[me.role] || 'orders';
    window.dispatchEvent(new CustomEvent('admin:tab', { detail: name }));
    $$('.side-nav button').forEach(b => b.setAttribute('aria-current', b.dataset.tab === name ? 'page' : 'false'));
    $$('.tab').forEach(t => { t.hidden = t.id !== 'tab-' + name; });
  }
  $$('.side-nav button').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));

  // ---------- Pesanan ----------
  const timeFmt = iso => new Date(iso).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

  function beep() {
    if (!$('#sound').checked) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [660, 880].forEach((f, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
        g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.18 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.16);
        o.start(ctx.currentTime + i * 0.18); o.stop(ctx.currentTime + i * 0.18 + 0.18);
      });
    } catch { /* browser memblokir audio sebelum ada interaksi */ }
  }

  const scoped = () => (branchFilter === 'all' ? orders : orders.filter(o => o.branch && o.branch.code === branchFilter));

  function renderBranchFilter() {
    const wrap = $('#branch-filter-wrap'), sel = $('#branch-filter');
    wrap.hidden = branches.length < 2;
    if (branchFilter !== 'all' && !branches.some(b => b.code === branchFilter)) branchFilter = 'all';
    sel.innerHTML = `<option value="all">Semua cabang</option>` + branches.map(b => `<option value="${esc(b.code)}">${esc(b.name)}</option>`).join('');
    sel.value = branchFilter;
  }
  $('#branch-filter').addEventListener('change', e => { branchFilter = e.target.value; renderOrders(); });

  function renderStats() {
    const all = orders, orders_ = scoped();
    const today = new Date().toDateString();
    const paidStatuses = ['paid', 'preparing', 'ready', 'completed'];
    const todays = orders_.filter(o => new Date(o.createdAt).toDateString() === today && paidStatuses.includes(o.status));
    const revenue = todays.reduce((a, o) => a + o.total, 0);
    const active = orders_.filter(o => ['paid', 'preparing', 'ready'].includes(o.status)).length;
    $('#stats').innerHTML = `
      <div class="stat"><b>${active}</b><span>Perlu diproses</span></div>
      <div class="stat"><b>${todays.length}</b><span>Pesanan dibayar hari ini</span></div>
      <div class="stat"><b>${rp(revenue)}</b><span>Pendapatan hari ini</span></div>`;
    const badge = $('#orders-badge');
    const nActive = all.filter(o => ['paid', 'preparing', 'ready'].includes(o.status)).length;
    const claims = all.filter(o => o.status === 'pending_payment' && o.payment.claimedAt).length;
    badge.textContent = nActive + claims; badge.hidden = nActive + claims === 0;
  }

  function renderFilters() {
    $('#filters').innerHTML = FILTERS.map(f => {
      const n = scoped().filter(f.test).length;
      return `<button class="chip${f.id === 'confirm' && n > 0 ? ' alert' : ''}" role="tab" aria-selected="${f.id === filter}" data-f="${f.id}">${f.label} (${n})</button>`;
    }).join('');
  }

  function renderOrders() {
    renderStats(); renderFilters();
    const f = FILTERS.find(x => x.id === filter);
    let list = scoped().filter(f.test);
    if (f.id === 'confirm') list = [...list].sort((a, b) => new Date(a.payment.claimedAt) - new Date(b.payment.claimedAt));
    const root = $('#orders-list');
    if (!list.length) {
      root.innerHTML = scoped().length
        ? `<div class="empty">${ART}<strong>Tidak ada pesanan di tab ini</strong><p>Ada ${scoped().length} pesanan di tab lain.</p><div class="empty-act"><button class="btn primary" type="button" data-f="all">Lihat semua pesanan</button></div></div>`
        : `<div class="empty">${ART}<strong>Belum ada pesanan masuk</strong><p>Halaman ini memperbarui diri sendiri. Begitu pelanggan memesan, pesanannya muncul di sini dan kamu mendengar bunyi pemberitahuan.</p><div class="empty-act"><a class="btn primary" href="/" target="_blank" rel="noopener">Buka halaman pelanggan</a><button class="btn" type="button" data-go="settings" data-roles="owner">Cek pengaturan</button></div></div>`;
      return;
    }
    root.innerHTML = list.map(o => {
      const next = NEXT[o.status] && (isOwner() || ['paid', 'completed'].includes(NEXT[o.status].to)) ? NEXT[o.status] : null; // koki yang memasak
      const claimed = o.status === 'pending_payment' && o.payment.claimedAt;
      return `<article class="order${fresh.has(o.id) ? ' fresh' : ''}${claimed ? ' claimed' : ''}">
        <div class="order-top">
          <div>
            <div class="order-code">${esc(o.id.slice(-6))}</div>
            <div class="order-meta">${o.no ? `<strong>Antrean ${o.no}</strong> · ` : ''}${esc(o.customer.name)}${o.type === 'delivery' ? ' · <strong>Diantar</strong>' : o.type === 'pickup' ? ' · <strong>Ambil sendiri</strong>' : ''}${o.customer.table ? ` · Meja ${esc(o.customer.table)}` : ''}${o.phone ? ` · ${esc(o.phone)}` : ''}</div>${o.type === 'delivery' && o.customer.address ? `<div class="order-meta">Alamat: ${esc(o.customer.address)}</div>` : ''}
            <div class="order-meta">${o.branch ? `<strong>${esc(o.branch.name)}</strong> · ` : ''}${esc(timeFmt(o.createdAt))} · ${o.payment.method === 'cash' ? 'Tunai' : 'QRIS'}${o.source === 'kasir' ? ` · manual oleh ${esc(o.createdBy)}` : ''}${o.confirmedBy && o.confirmedBy !== o.createdBy ? ` · dikonfirmasi ${esc(o.confirmedBy)}` : ''}</div>
          </div>
          <span class="pill ${esc(o.status)}">${esc(STATUS_LABEL[o.status] || o.status)}</span>
        </div>
        ${claimed ? `<div class="notice info" style="margin:10px 0 0">Pelanggan mengaku sudah bayar pukul ${esc(new Date(o.payment.claimedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }))}. Cek mutasi atau notifikasi QRIS dulu, lalu konfirmasi.</div>` : ''}
        <ul>${o.items.map(i => `<li><span>${i.qty}× ${esc(i.name)}${i.options && i.options.length ? `<small>${esc(i.options.map(x => x.name).join(', '))}</small>` : ''}${i.note ? `<small>Catatan: ${esc(i.note)}</small>` : ''}</span><span>${rp(i.price * i.qty)}</span></li>`).join('')}</ul>
        ${o.discount > 0 ? `<div class="order-disc"><span>Diskon ${esc(o.promo)}</span><span>-${rp(o.discount)}</span></div>` : ''}
        ${o.eta && o.status !== 'ready' ? `<div class="order-eta">Estimasi siap ${o.eta.minutes} menit${o.eta.ahead ? `, ${o.eta.ahead} antrean di depan` : ''}</div>` : ''}
        <div class="order-total"><span>Total</span><span>${rp(o.total)}</span></div>
        <div class="order-actions">
          ${next ? `<button class="btn primary small" data-adv="${esc(o.id)}" data-to="${next.to}">${next.label}</button>` : ''}
          ${PRINTABLE.includes(o.status) ? `<button class="btn small" data-print="${esc(o.id)}">Cetak tiket dapur</button>` : ''}
          ${PRINTABLE.includes(o.status) ? `<a class="btn small" target="_blank" rel="noopener" href="${esc(WSAssist.waLink(o.phone, WSAssist.receiptText(o, me.restaurant)))}">${WSAssist.waNumber(o.phone) ? 'Kirim struk ke WhatsApp' : 'Bagikan struk'}</a>` : ''}
          ${CAN_CANCEL.includes(o.status) ? `<button class="btn danger small" data-cancel="${esc(o.id)}">Batalkan</button>` : ''}
        </div>
      </article>`;
    }).join('');
  }

  async function loadOrders(initial) {
    try {
      orders = await API('/orders');
      const claims = new Set(orders.filter(o => o.status === 'pending_payment' && o.payment.claimedAt).map(o => o.id));
      if (knownClaims === null) {
        knownClaims = claims;
        if (claims.size) filter = 'confirm';
      } else {
        const added = [...claims].filter(id => !knownClaims.has(id));
        if (added.length) {
          added.forEach(id => fresh.add(id));
          if (filter === 'active') filter = 'confirm'; // klaim baru perlu dilihat kasir sekarang
          beep();
          toast(added.length === 1 ? 'Pelanggan mengaku sudah bayar. Cek mutasi lalu konfirmasi.' : `${added.length} pelanggan mengaku sudah bayar. Cek mutasi lalu konfirmasi.`);
          setTimeout(() => { fresh.clear(); renderOrders(); }, 2600);
        }
        knownClaims = claims;
      }
      renderOrders();
      window.dispatchEvent(new CustomEvent('admin:orders', { detail: orders }));
    } catch (e) { if (initial) toast(e.message, true); }
    clearTimeout(pollTimer);
    pollTimer = setTimeout(loadOrders, live ? 30000 : 7000);
  }

  // Perubahan pesanan datang seketika lewat SSE. fetch dipakai (bukan EventSource) supaya token tetap di header, bukan di URL.
  async function startStream() {
    if (streamCtl) streamCtl.abort();
    const ctl = streamCtl = new AbortController();
    let wait = 2000;
    while (!ctl.signal.aborted && token) {
      try {
        const res = await fetch('/api/admin/stream', { headers: { Authorization: 'Bearer ' + token }, signal: ctl.signal });
        if (res.status === 401) return;
        if (!res.ok || !res.body) throw new Error('stream');
        live = true; wait = 2000;
        const reader = res.body.getReader(), dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            if (/^event: orders/m.test(block)) loadOrders(false);
          }
        }
      } catch { /* putus atau dibatalkan */ }
      live = false;
      if (ctl.signal.aborted) return;
      await new Promise(r => setTimeout(r, wait)); wait = Math.min(wait * 2, 20000);
    }
  }

  // Tombol aksi di dalam empty state
  document.addEventListener('click', e => {
    const f = e.target.closest('#orders-list [data-f]');
    if (f) { filter = f.dataset.f; renderOrders(); return; }
    const g = e.target.closest('[data-go]');
    if (!g) return;
    if (g.dataset.go === 'settings') setTab('settings');
    else if (g.dataset.go === 'add') openMenuDialog(null);
  });
  $('#filters').addEventListener('click', e => {
    const b = e.target.closest('[data-f]');
    if (b) { filter = b.dataset.f; renderOrders(); }
  });
  $('#orders-list').addEventListener('click', async e => {
    const adv = e.target.closest('[data-adv]');
    const can = e.target.closest('[data-cancel]');
    if (!adv && !can) return;
    const id = (adv || can).dataset[adv ? 'adv' : 'cancel'];
    const to = adv ? adv.dataset.to : 'cancelled';
    if (can && !confirm('Batalkan pesanan ini? Jika pelanggan sudah membayar, kembalikan uangnya secara manual.')) return;
    if (adv && to === 'paid') {
      const o = orders.find(x => x.id === id);
      if (!confirm(`Pastikan uang ${rp(o ? o.total : 0)} untuk pesanan ${id.slice(-6)} sudah masuk. Konfirmasi pembayaran?`)) return;
    }
    try {
      await API('/orders/' + encodeURIComponent(id), { method: 'PATCH', body: { status: to } });
      const o = orders.find(x => x.id === id); if (o) o.status = to;
      renderOrders();
      toast(to === 'cancelled' ? 'Pesanan dibatalkan.' : to === 'paid' ? 'Pembayaran dikonfirmasi. Pesanan masuk ke dapur.' : 'Status pesanan diperbarui.');
    } catch (ex) { toast(ex.message, true); }
  });

  // ---------- Menu ----------
  // stockView: 'all' = pengaturan umum menu; selain itu id cabang (menu habis hanya di cabang itu)
  let stockView = 'all';
  function renderStockSelect() {
    const sel = $('#stock-branch');
    sel.hidden = branches.length < 2;
    // Kasir tidak punya izin mengubah menu di semua cabang sekaligus.
    if (!isOwner() && stockView === 'all' && branches.length) stockView = branches[0].id;
    sel.innerHTML = (isOwner() ? '<option value="all">Ketersediaan: semua cabang</option>' : '') + branches.map(b => `<option value="${esc(b.id)}">Ketersediaan: ${esc(b.name)}</option>`).join('');
    if (stockView !== 'all' && !branches.some(b => b.id === stockView)) stockView = 'all';
    sel.value = stockView;
  }
  // Cabang yang dipakai untuk kolom sisa porsi: cabang terpilih, atau satu-satunya cabang.
  const stockBranch = () => branches.find(b => b.id === stockView) || (branches.length === 1 ? branches[0] : null);
  const leftOf = (b, id) => (b && b.stock && Number.isInteger(b.stock[id])) ? b.stock[id] : null;
  function rowState(m) {
    const br = branches.find(b => b.id === stockView);
    const sb = stockBranch();
    const left = leftOf(sb, m.id);
    const soldIn = branches.filter(b => (b.soldOut || []).includes(m.id));
    const on = (br ? (m.available && !(br.soldOut || []).includes(m.id)) : m.available) && left !== 0 && !m.soldToday;
    const tags = (m.options && m.options.length ? `<span class="tag">${m.options.length} grup pilihan</span>` : '') +
      (!br && soldIn.length ? `<span class="tag bad">Habis di ${soldIn.length} cabang</span>` : '') +
      (br && !m.available ? '<span class="tag bad">Nonaktif di semua cabang</span>' : '') +
      (m.schedule ? `<span class="tag">Jam ${esc(schedText(m))}</span>` : '') +
      (m.prices && m.prices.length ? `<span class="tag${m.priceNow !== m.price ? ' warn' : ''}">${m.priceNow !== m.price ? 'Harga jam ini ' + rp(m.priceNow) : m.prices.length + ' harga jam'}</span>` : '') +
      (m.soldToday ? '<span class="tag bad">Habis hari ini</span>' : '') +
      (left === 0 ? '<span class="tag bad">Stok habis, isi sisa porsi untuk membuka</span>' : left !== null && left <= 5 ? `<span class="tag warn">Sisa ${left}</span>` : '');
    return { on, left, tags, lock: (br && !m.available) || left === 0 };
  }
  function renderMenu() {
    const br = branches.find(b => b.id === stockView);
    const sb = stockBranch();
    $('#stock-hint').textContent = (br ? `Mengatur menu yang habis di ${br.name} saja. Cabang lain tidak terpengaruh.` : (branches.length > 1 ? 'Saklar ini mematikan menu di semua cabang. Pilih satu cabang di atas untuk menandai habis hanya di sana dan mengisi sisa porsi.' : '')) +
      (sb ? ' Sisa porsi dikosongkan = tidak dibatasi. Setiap pesanan menahan porsinya, dan stok 0 menandai menu habis otomatis.' : '');
    $('#stock-reset').hidden = !sb || !menu.some(m => m.dailyStock);
    const rows = [...menu].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    $('#menu-rows').innerHTML = rows.length ? rows.map(m => {
      const st = rowState(m);
      return `
      <tr data-row="${esc(m.id)}">
        <td class="em" aria-hidden="true">${m.photo ? `<img class="mthumb" src="${esc(m.photo)}" alt="" loading="lazy">` : esc(m.emoji || '🍽️')}</td>
        <td><strong>${esc(m.name)}</strong><span class="sub"><span data-tags>${st.tags}</span>${esc(m.desc || '')}</span></td>
        <td>${esc(CAT_LABEL[m.category] || m.category)}</td>
        <td class="r">${rp(m.price)}</td>
        <td>${sb ? `<input class="stock-in" type="number" min="0" max="9999" step="1" inputmode="numeric" placeholder="Bebas" value="${st.left === null ? '' : st.left}" data-stock="${esc(m.id)}" aria-label="Sisa porsi ${esc(m.name)}${branches.length > 1 ? ' di ' + esc(sb.name) : ''}">` : '<span class="muted">Pilih cabang</span>'}</td>
        <td><label class="switch"><input type="checkbox" data-avail="${esc(m.id)}" ${st.on ? 'checked' : ''} ${st.lock ? 'disabled' : ''} aria-label="Tersedia: ${esc(m.name)}"><i></i></label></td>
        <td>${isOwner() ? `<div class="acts"><button class="btn small" data-edit="${esc(m.id)}">Ubah</button><button class="btn small danger" data-del="${esc(m.id)}">Hapus</button></div>` : ''}</td>
      </tr>`;
    }).join('') : `<tr><td colspan="7"><div class="empty">${ART}<strong>Menu masih kosong</strong><p>Pelanggan belum bisa memesan apa pun.</p><div class="empty-act"><button class="btn primary" type="button" data-go="add" data-roles="owner">Tambah menu pertama</button></div></div></td></tr>`;
  }
  // Perbarui satu baris tanpa menggambar ulang tabel, supaya fokus keyboard tidak hilang.
  function refreshRow(id) {
    const m = menu.find(x => x.id === id), tr = $(`#menu-rows tr[data-row="${CSS.escape(id)}"]`);
    if (!m || !tr) return;
    const st = rowState(m), sw = $('[data-avail]', tr);
    $('[data-tags]', tr).innerHTML = st.tags;
    sw.checked = st.on; sw.disabled = st.lock;
  }
  $('#stock-branch').addEventListener('change', e => { stockView = e.target.value; renderMenu(); });
  async function loadMenu() { menu = await API('/menu'); renderMenu(); }

  const dlg = $('#menu-dialog');
  let editingId = null;
  let photoId = '', photoUrl = '';

  // ---- Editor posisi foto: seret untuk menggeser, zoom, lalu dipotong persegi sesuai bingkai ----
  const OUT = 800; // sisi hasil potong (px)
  const crop = { img: null, w: 0, h: 0, z: 1, ox: 0, oy: 0, F: 260, url: null };
  const frame = () => $('#crop-frame');
  const baseScale = () => Math.max(crop.F / crop.w, crop.F / crop.h);
  function paintCrop() {
    const k = baseScale() * crop.z, im = $('#crop-img');
    crop.ox = Math.min(0, Math.max(crop.F - crop.w * k, crop.ox));
    crop.oy = Math.min(0, Math.max(crop.F - crop.h * k, crop.oy));
    im.style.width = crop.w * k + 'px'; im.style.height = crop.h * k + 'px';
    im.style.transform = `translate(${crop.ox}px, ${crop.oy}px)`;
    $('#crop-zoom').value = crop.z;
  }
  function setZoom(z, cx = crop.F / 2, cy = crop.F / 2) {
    z = Math.min(3, Math.max(1, z));
    const before = baseScale() * crop.z, after = baseScale() * z;
    // pertahankan titik di bawah kursor/tengah bingkai
    crop.ox = cx - ((cx - crop.ox) / before) * after;
    crop.oy = cy - ((cy - crop.oy) / before) * after;
    crop.z = z; paintCrop();
  }
  function openCrop(src, isObjectUrl) {
    const im = new Image();
    im.onload = () => {
      if (crop.url) URL.revokeObjectURL(crop.url);
      crop.url = isObjectUrl ? src : null;
      crop.img = im; crop.w = im.naturalWidth; crop.h = im.naturalHeight; crop.z = 1;
      crop.F = frame().clientWidth || 260;
      const k = baseScale();
      crop.ox = (crop.F - crop.w * k) / 2; crop.oy = (crop.F - crop.h * k) / 2;
      $('#crop-img').src = src;
      $('#crop').hidden = false; $('.photo-row').hidden = true;
      paintCrop(); frame().focus();
    };
    im.onerror = () => toast('Gambar tidak bisa dibaca.', true);
    im.src = src;
  }
  function closeCrop() {
    $('#crop').hidden = true; $('.photo-row').hidden = false;
    if (crop.url) { URL.revokeObjectURL(crop.url); crop.url = null; }
    crop.img = null;
  }
  (function bindCrop() {
    const f = frame();
    let drag = null;
    f.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, ox: crop.ox, oy: crop.oy }; f.setPointerCapture(e.pointerId); f.classList.add('drag'); });
    f.addEventListener('pointermove', e => { if (!drag) return; crop.ox = drag.ox + (e.clientX - drag.x); crop.oy = drag.oy + (e.clientY - drag.y); paintCrop(); });
    const end = () => { drag = null; f.classList.remove('drag'); };
    f.addEventListener('pointerup', end); f.addEventListener('pointercancel', end);
    f.addEventListener('wheel', e => { e.preventDefault(); const r = f.getBoundingClientRect(); setZoom(crop.z * (e.deltaY < 0 ? 1.08 : 1 / 1.08), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    f.addEventListener('keydown', e => {
      const step = e.shiftKey ? 20 : 6;
      const map = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
      if (map[e.key]) { e.preventDefault(); crop.ox += map[e.key][0]; crop.oy += map[e.key][1]; paintCrop(); }
      else if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom(crop.z * 1.1); }
      else if (e.key === '-') { e.preventDefault(); setZoom(crop.z / 1.1); }
    });
    $('#crop-zoom').addEventListener('input', e => setZoom(Number(e.target.value)));
    $('#crop-cancel').addEventListener('click', closeCrop);
    $('#crop-apply').addEventListener('click', async () => {
      if (!crop.img) return;
      const k = baseScale() * crop.z, c = document.createElement('canvas');
      c.width = c.height = OUT;
      c.getContext('2d').drawImage(crop.img, -crop.ox / k, -crop.oy / k, crop.F / k, crop.F / k, 0, 0, OUT, OUT);
      let data = c.toDataURL('image/webp', 0.84);
      if (!data.startsWith('data:image/webp')) data = c.toDataURL('image/jpeg', 0.86);
      const btn = $('#crop-apply'); btn.disabled = true; btn.textContent = 'Mengunggah…';
      try {
        const r = await API('/media', { method: 'POST', body: { image: data } });
        photoId = r.id; photoUrl = r.url; closeCrop(); renderPhoto();
      } catch (ex) { toast(ex.message, true); }
      btn.disabled = false; btn.textContent = 'Pakai foto ini';
    });
  })();
  function renderPhoto() {
    $('#m-photo-prev').innerHTML = photoUrl ? `<img src="${esc(photoUrl)}" alt="">` : `<span>${esc($('#m-emoji').value || '🍽️')}</span>`;
    $('#m-photo-del').hidden = !photoId;
    $('#m-photo-adjust').hidden = !photoId;
    $('#m-photo-btn').textContent = photoId ? 'Ganti foto' : 'Pilih foto';
  }
  $('#m-emoji').addEventListener('input', () => { if (!photoUrl) renderPhoto(); });
  $('#m-photo').addEventListener('change', e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('File harus PNG, JPG, atau WebP.', true);
    if (file.size > 15 * 1024 * 1024) return toast('Ukuran foto terlalu besar (maks. 15 MB).', true);
    openCrop(URL.createObjectURL(file), true);
  });
  $('#m-photo-adjust').addEventListener('click', () => { if (photoUrl) openCrop(photoUrl, false); });
  $('#m-photo-del').addEventListener('click', () => { photoId = ''; photoUrl = ''; renderPhoto(); });
  // ---- Jadwal menu dan harga ----
  const DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
  let priceRules = [];
  const dayChips = (id, sel) => DAYS.map((d, i) => `<label class="chip-check"><input type="checkbox" data-day="${i}" ${(!sel.length || sel.includes(i)) ? 'checked' : ''}><span>${d}</span></label>`).join('');
  const readDays = el => { const v = $$('[data-day]', el).filter(x => x.checked).map(x => Number(x.dataset.day)); return v.length === 7 ? [] : v; };
  function renderPrices() {
    $('#m-prices').innerHTML = priceRules.map((r, i) => `<div class="price-rule" data-pr="${i}"><div class="days">${dayChips('', r.days || [])}</div><div class="grid3"><label class="field"><span>Mulai</span><input type="time" data-f="from" value="${esc(r.from)}"></label><label class="field"><span>Selesai</span><input type="time" data-f="to" value="${esc(r.to)}"></label><label class="field"><span>Harga (Rp)</span><input type="number" data-f="price" min="0" max="10000000" step="500" value="${r.price ?? ''}"></label></div><button class="btn small danger" type="button" data-pr-del="${i}">Hapus aturan</button></div>`).join('');
  }
  function syncPriceRules() {
    priceRules = $$('[data-pr]').map(el => ({ days: readDays(el), from: $('[data-f=from]', el).value, to: $('[data-f=to]', el).value, price: $('[data-f=price]', el).value === '' ? NaN : Number($('[data-f=price]', el).value) }));
  }
  $('#m-price-add').addEventListener('click', () => { syncPriceRules(); if (priceRules.length >= 6) return toast('Maksimal 6 aturan harga.', true); priceRules.push({ days: [], from: '16:00', to: '18:00', price: '' }); renderPrices(); });
  $('#m-prices').addEventListener('click', e => { const d = e.target.closest('[data-pr-del]'); if (!d) return; syncPriceRules(); priceRules.splice(Number(d.dataset.prDel), 1); renderPrices(); });
  $('#m-sc-on').addEventListener('change', e => { $('#m-sc-fields').hidden = !e.target.checked; });
  function fillSchedule(m) {
    const sc = m && m.schedule;
    $('#m-sc-on').checked = !!sc; $('#m-sc-fields').hidden = !sc;
    $('#m-sc-days').innerHTML = dayChips('', sc ? sc.days : []);
    $('#m-sc-from').value = sc ? sc.from : '06:00'; $('#m-sc-to').value = sc ? sc.to : '10:00';
    priceRules = m && m.prices ? JSON.parse(JSON.stringify(m.prices)) : [];
    renderPrices();
    $('#m-today').checked = !!(m && m.soldToday);
    $('#m-sched-box').open = !!(sc || priceRules.length || (m && m.soldToday));
  }
  function readSchedule() {
    syncPriceRules();
    return {
      schedule: $('#m-sc-on').checked ? { days: readDays($('#m-sc-days')), from: $('#m-sc-from').value, to: $('#m-sc-to').value } : null,
      prices: priceRules, soldToday: $('#m-today').checked
    };
  }
  const schedText = m => m.schedule ? `${m.schedule.days.length ? m.schedule.days.map(d => DAYS[d]).join(', ') : 'Setiap hari'} ${m.schedule.from.replace(':', '.')} – ${m.schedule.to.replace(':', '.')}` : '';

  function openMenuDialog(m) {
    editingId = m ? m.id : null;
    $('#menu-dialog-title').textContent = m ? 'Ubah menu' : 'Tambah menu';
    $('#m-name').value = m ? m.name : '';
    $('#m-desc').value = m ? m.desc || '' : '';
    $('#m-cat').value = m ? m.category : 'makanan';
    $('#m-price').value = m ? m.price : '';
    $('#m-emoji').value = m ? m.emoji || '' : '';
    closeCrop();
    photoId = m ? m.image || '' : '';
    photoUrl = m ? m.photo || '' : '';
    renderPhoto();
    opts = m ? JSON.parse(JSON.stringify(m.options || [])) : [];
    renderOpts();
    $('#m-daily').value = m && m.dailyStock ? m.dailyStock : '';
    $('#m-avail').checked = m ? !!m.available : true;
    fillSchedule(m);
    $('#menu-err').hidden = true;
    dlg.showModal();
    $('#m-name').focus();
  }
  $('#add-menu').addEventListener('click', () => openMenuDialog(null));
  $('#menu-cancel').addEventListener('click', () => dlg.close());
  $('#menu-form').addEventListener('submit', async e => {
    e.preventDefault();
    const body = {
      name: $('#m-name').value, desc: $('#m-desc').value, category: $('#m-cat').value,
      price: Number($('#m-price').value), emoji: $('#m-emoji').value, image: photoId,
      available: $('#m-avail').checked, ...readSchedule(),
      dailyStock: $('#m-daily').value.trim() === '' ? null : Number($('#m-daily').value),
      options: opts.filter(g => g.name.trim() || g.choices.some(c => c.name.trim())).map(g => ({ ...g, choices: g.choices.filter(c => c.name.trim() || c.price) }))
    };
    try {
      if (editingId) await API('/menu/' + encodeURIComponent(editingId), { method: 'PUT', body });
      else await API('/menu', { method: 'POST', body });
      dlg.close(); await loadMenu(); toast('Menu disimpan.');
    } catch (ex) { const er = $('#menu-err'); er.textContent = ex.message; er.hidden = false; }
  });
  $('#menu-rows').addEventListener('click', async e => {
    const ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
    if (ed) openMenuDialog(menu.find(m => m.id === ed.dataset.edit));
    if (del) {
      const m = menu.find(x => x.id === del.dataset.del);
      if (!m || !confirm(`Hapus "${m.name}" dari menu? Pesanan lama tidak terpengaruh.`)) return;
      try { await API('/menu/' + encodeURIComponent(m.id), { method: 'DELETE' }); await loadMenu(); toast('Menu dihapus.'); }
      catch (ex) { toast(ex.message, true); }
    }
  });
  $('#menu-rows').addEventListener('change', async e => {
    const t = e.target.closest('[data-avail]');
    if (!t) return;
    const id = t.dataset.avail;
    try {
      if (stockView === 'all') {
        await API('/menu/' + encodeURIComponent(id), { method: 'PUT', body: { available: t.checked } });
        const m = menu.find(x => x.id === id); if (m) m.available = t.checked;
        toast(t.checked ? 'Menu tersedia.' : 'Menu ditandai habis di semua cabang.');
      } else {
        const r = await API('/branches/' + encodeURIComponent(stockView) + '/stock', { method: 'PUT', body: { menu: id, available: t.checked } });
        const b = branches.find(x => x.id === stockView); if (b) b.soldOut = r.soldOut;
        loadStockLog(); toast(t.checked ? `Tersedia lagi di ${b.name}.` : `Ditandai habis di ${b.name}.`);
      }
    } catch (ex) { t.checked = !t.checked; toast(ex.message, true); }
  });
  $('#menu-rows').addEventListener('change', async e => {
    const t = e.target.closest('[data-stock]');
    if (!t) return;
    const sb = stockBranch(), id = t.dataset.stock;
    if (!sb) return;
    const qty = t.value.trim() === '' ? null : Number(t.value);
    try {
      const r = await API('/branches/' + encodeURIComponent(sb.id) + '/stock-count', { method: 'PUT', body: { menu: id, qty } });
      sb.stock = r.stock; sb.soldOut = r.soldOut;
      refreshRow(id); loadStockLog();
      const m = menu.find(x => x.id === id);
      toast(qty === null ? `${m.name}: stok tidak dibatasi.` : `${m.name}: sisa ${qty} porsi.`);
    } catch (ex) {
      t.value = leftOf(sb, id) ?? ''; toast(ex.message, true);
    }
  });
  $('#stock-reset').addEventListener('click', async () => {
    const sb = stockBranch(); if (!sb) return;
    if (!confirm(`Isi ulang sisa porsi di ${sb.name} sesuai stok harian tiap menu? Angka sisa porsi saat ini akan ditimpa.`)) return;
    try {
      const r = await API('/branches/' + encodeURIComponent(sb.id) + '/stock-reset', { method: 'POST' });
      sb.stock = r.stock; sb.soldOut = r.soldOut;
      renderMenu(); loadStockLog(); toast(`Stok harian diisi untuk ${r.count} menu.`);
    } catch (ex) { toast(ex.message, true); }
  });

  // ---------- Opsi menu ----------
  let opts = []; // [{ id, name, type, required, choices: [{ id, name, price }] }]
  const PRESETS = {
    pedas: { name: 'Level pedas', type: 'single', required: true, choices: [['Tidak pedas', 0], ['Sedang', 0], ['Pedas', 0], ['Extra pedas', 2000]] },
    ukuran: { name: 'Ukuran', type: 'single', required: true, choices: [['Reguler', 0], ['Large', 5000]] },
    tambahan: { name: 'Tambahan', type: 'multi', required: false, choices: [['Telur', 5000], ['Keju', 4000]] }
  };
  function renderOpts() {
    $('#m-opts').innerHTML = opts.map((g, gi) => `
      <div class="og" data-g="${gi}">
        <div class="og-head">
          <input type="text" maxlength="40" value="${esc(g.name)}" placeholder="Nama grup, mis. Level pedas" data-f="gname" aria-label="Nama grup pilihan">
          <select data-f="gtype" aria-label="Jenis pilihan"><option value="single"${g.type === 'single' ? ' selected' : ''}>Pilih satu</option><option value="multi"${g.type === 'multi' ? ' selected' : ''}>Boleh banyak</option></select>
          <label class="og-req"><input type="checkbox" data-f="greq"${g.required ? ' checked' : ''}> Wajib</label>
        </div>
        ${g.choices.map((c, ci) => `
        <div class="oc" data-c="${ci}">
          <input type="text" maxlength="40" value="${esc(c.name)}" placeholder="Nama pilihan" data-f="cname" aria-label="Nama pilihan">
          <input type="number" min="0" max="1000000" step="500" value="${esc(c.price)}" placeholder="+Rp" data-f="cprice" aria-label="Harga tambahan (Rp)">
          <button class="btn small danger" type="button" data-f="cdel" aria-label="Hapus pilihan">×</button>
        </div>`).join('')}
        <div class="acts" style="justify-content:space-between">
          <button class="btn small" type="button" data-f="cadd">Tambah pilihan</button>
          <button class="btn small danger" type="button" data-f="gdel">Hapus grup</button>
        </div>
      </div>`).join('');
  }
  const addGroup = (g) => { if (opts.length >= 6) return toast('Maksimal 6 grup pilihan.', true); opts.push(g || { id: '', name: '', type: 'single', required: false, choices: [{ id: '', name: '', price: 0 }] }); renderOpts(); };
  $('#opt-add-group').addEventListener('click', () => addGroup());
  $('#m-opts').parentElement.addEventListener('click', e => {
    const pr = e.target.closest('[data-preset]');
    if (pr) { const p = PRESETS[pr.dataset.preset]; addGroup({ id: '', name: p.name, type: p.type, required: p.required, choices: p.choices.map(([name, price]) => ({ id: '', name, price })) }); return; }
    const f = e.target.closest('[data-f]'); if (!f) return;
    const gi = Number(e.target.closest('.og')?.dataset.g), g = opts[gi];
    if (!g) return;
    if (f.dataset.f === 'gdel') { opts.splice(gi, 1); renderOpts(); }
    else if (f.dataset.f === 'cadd') { if (g.choices.length >= 12) return toast('Maksimal 12 pilihan per grup.', true); g.choices.push({ id: '', name: '', price: 0 }); renderOpts(); }
    else if (f.dataset.f === 'cdel') { g.choices.splice(Number(e.target.closest('.oc').dataset.c), 1); if (!g.choices.length) opts.splice(gi, 1); renderOpts(); }
  });
  // Nilai disalin ke state saat diketik, tanpa render ulang supaya fokus tidak hilang
  $('#m-opts').addEventListener('input', e => {
    const f = e.target.dataset.f, og = e.target.closest('.og'); if (!f || !og) return;
    const g = opts[Number(og.dataset.g)]; if (!g) return;
    if (f === 'gname') g.name = e.target.value;
    else if (f === 'gtype') g.type = e.target.value;
    else if (f === 'greq') g.required = e.target.checked;
    else { const c = g.choices[Number(e.target.closest('.oc').dataset.c)]; if (!c) return; if (f === 'cname') c.name = e.target.value; else if (f === 'cprice') c.price = Number(e.target.value) || 0; }
  });

  // ---------- Cabang ----------
  const bdlg = $('#branch-dialog');
  let editingBranch = null;
  const branchLink = code => `${location.origin}/?cabang=${encodeURIComponent(code || 'kode')}`;
  function renderBranches() {
    $('#branch-list').innerHTML = branches.map(b => `
      <article class="branch">
        <div>
          <h2>${esc(b.name)} <span class="pill ${b.open ? 'paid' : 'cancelled'}">${b.open ? 'Buka' : 'Tutup'}</span></h2>
          <p class="muted">${esc(b.address || 'Alamat belum diisi')}${b.hours ? ` · ${esc(b.hours)}` : ''}</p>
          <p class="hint">Tautan pelanggan (cetak jadi QR di meja): <a href="${esc(branchLink(b.code))}" target="_blank" rel="noopener">${esc(branchLink(b.code))}</a> · ${b.orders} pesanan</p>
        </div>
        <div class="acts"><button class="btn small" data-bqr="${esc(b.id)}">Cetak QR meja</button><button class="btn small" data-bedit="${esc(b.id)}">Ubah</button><button class="btn small danger" data-bdel="${esc(b.id)}">Hapus</button></div>
      </article>`).join('');
    renderBranchFilter();
  }
  async function loadBranches() { branches = await API('/branches'); renderBranches(); renderStockSelect(); renderMenu(); renderReportBranches(); }
  function openBranchDialog(b) {
    editingBranch = b ? b.id : null;
    $('#branch-dialog-title').textContent = b ? 'Ubah cabang' : 'Tambah cabang';
    $('#b-name').value = b ? b.name : ''; $('#b-code').value = b ? b.code : '';
    $('#b-address').value = b ? b.address || '' : ''; $('#b-hours').value = b ? b.hours || '' : '';
    $('#b-open').checked = b ? !!b.open : true;
    $('#b-link').textContent = 'Tautan: ' + branchLink(b ? b.code : '');
    $('#branch-err').hidden = true;
    bdlg.showModal(); $('#b-name').focus();
  }
  $('#b-code').addEventListener('input', e => { $('#b-link').textContent = 'Tautan: ' + branchLink(e.target.value.trim().toLowerCase()); });
  $('#add-branch').addEventListener('click', () => openBranchDialog(null));
  $('#branch-cancel').addEventListener('click', () => bdlg.close());
  $('#branch-form').addEventListener('submit', async e => {
    e.preventDefault();
    const body = { name: $('#b-name').value, code: $('#b-code').value, address: $('#b-address').value, hours: $('#b-hours').value, open: $('#b-open').checked };
    try {
      if (editingBranch) await API('/branches/' + encodeURIComponent(editingBranch), { method: 'PUT', body });
      else await API('/branches', { method: 'POST', body });
      bdlg.close(); await loadBranches(); toast('Cabang disimpan.');
    } catch (ex) { const er = $('#branch-err'); er.textContent = ex.message; er.hidden = false; }
  });
  $('#branch-list').addEventListener('click', async e => {
    const qr = e.target.closest('[data-bqr]');
    if (qr) {
      const b = branches.find(x => x.id === qr.dataset.bqr);
      const n = Number(prompt(`Jumlah meja di ${b.name}? (1 – 200)`, '20'));
      if (b && Number.isInteger(n) && n >= 1 && n <= 200) window.open(`/admin/qr.html?cabang=${encodeURIComponent(b.code)}&nama=${encodeURIComponent(b.name)}&n=${n}`, '_blank');
      return;
    }
    const ed = e.target.closest('[data-bedit]'), del = e.target.closest('[data-bdel]');
    if (ed) openBranchDialog(branches.find(b => b.id === ed.dataset.bedit));
    if (del) {
      const b = branches.find(x => x.id === del.dataset.bdel);
      if (!b || !confirm(`Hapus ${b.name}? Pesanan lama tetap tersimpan, tetapi tautan cabang ini tidak berlaku lagi.`)) return;
      try { await API('/branches/' + encodeURIComponent(b.id), { method: 'DELETE' }); await loadBranches(); toast('Cabang dihapus.'); }
      catch (ex) { toast(ex.message, true); }
    }
  });
  // Kode cabang yang diubah memutus tautan lama; beri tahu lewat teks bantuan di dialog.

  // ---------- Pengaturan ----------
  function fillSettings() {
    const s = settings;
    $('#s-open').checked = s.open;
    $('#s-name-in').value = s.name; $('#s-tagline').value = s.tagline || '';
    $('#s-tax').value = s.taxPercent;
    $('#s-prep').value = s.prepMinutes; $('#s-prep-per').value = s.prepPerOrder; $('#s-tables').value = s.tableCount; $('#s-tz').value = s.tz || 'Asia/Jakarta';
    $('#s-resv').checked = !!s.resvOn; $('#s-resv-auto').checked = !!s.resvAuto; $('#s-rseats').value = s.resvSeats; $('#s-rdur').value = s.resvDuration; $('#s-rmax').value = s.resvMaxParty; $('#s-rdays').value = s.resvDays; $('#s-rlead').value = s.resvLead; $('#s-rstep').value = s.resvStep; $('#s-rfrom').value = s.resvFrom; $('#s-rto').value = s.resvTo;
    $('#s-pickup').checked = !!s.pickupOn; $('#s-delivery').checked = !!s.deliveryOn; $('#s-dfee').value = s.deliveryFee || 0; $('#s-dmin').value = s.deliveryMin || 0; $('#s-dfree').value = s.deliveryFreeAbove || 0; $('#s-dnote').value = s.deliveryNote || '';
    $('#s-name').textContent = s.name;
    document.title = `Admin | ${s.name}`;
    $('#s-merchant').value = s.qrisMerchant || '';
    renderQris();
  }

  $('#settings-form').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('#settings-msg');
    try {
      settings = await API('/settings', {
        method: 'PUT',
        body: {
          open: $('#s-open').checked,
          name: $('#s-name-in').value, tagline: $('#s-tagline').value,
          taxPercent: Number($('#s-tax').value),
          prepMinutes: Number($('#s-prep').value), prepPerOrder: Number($('#s-prep-per').value), tableCount: Number($('#s-tables').value), tz: $('#s-tz').value,
          resvOn: $('#s-resv').checked, resvAuto: $('#s-resv-auto').checked, resvSeats: Number($('#s-rseats').value), resvDuration: Number($('#s-rdur').value), resvMaxParty: Number($('#s-rmax').value), resvDays: Number($('#s-rdays').value), resvLead: Number($('#s-rlead').value), resvStep: Number($('#s-rstep').value), resvFrom: $('#s-rfrom').value, resvTo: $('#s-rto').value,
          pickupOn: $('#s-pickup').checked, deliveryOn: $('#s-delivery').checked, deliveryFee: Number($('#s-dfee').value || 0), deliveryMin: Number($('#s-dmin').value || 0), deliveryFreeAbove: Number($('#s-dfree').value || 0), deliveryNote: $('#s-dnote').value,
          qrisMerchant: $('#s-merchant').value, qrisDynamic: $('#s-dynamic').checked
        }
      });
      fillSettings();
      msg.className = 'notice ok'; msg.textContent = 'Pengaturan disimpan.'; msg.hidden = false;
      setTimeout(() => { msg.hidden = true; }, 3000);
    } catch (ex) { msg.className = 'notice bad'; msg.textContent = ex.message; msg.hidden = false; }
  });

  // ---------- QRIS ----------
  function renderQris() {
    const has = !!(settings && settings.qrisReady);
    const uploaded = !!(settings && settings.qrisImage && !settings.qrisIsDefault);
    $('#qris-prev').innerHTML = has
      ? `<img src="/api/qris?v=${encodeURIComponent(settings.qrisVersion)}" alt="Gambar QRIS saat ini">`
      : '<span>Belum ada gambar</span>';
    $('#qris-del').hidden = !uploaded;
    $('#qris-note').textContent = has && settings.qrisIsDefault ? `Memakai QRIS bawaan${settings.qrisDefaultMerchant ? ' (' + settings.qrisDefaultMerchant + ')' : ''}. Unggah gambar baru untuk menggantinya.` : '';
    $('#qris-btn-text').textContent = has ? 'Ganti gambar QRIS' : 'Unggah gambar QRIS';
    $('#qris-warn').hidden = has;
    $('#s-dynamic').checked = !!(settings && settings.qrisDynamic);
    $('#s-dynamic').disabled = !(settings && settings.qrisHasPayload);
    $('#qris-dyn-note').textContent = !has ? '' : settings.qrisHasPayload
      ? (settings.qrisDynamic ? 'Aktif. Setiap pesanan menampilkan QR dengan nominalnya, jadi pelanggan tidak perlu mengetik jumlah.' : 'Dimatikan. Pelanggan memakai gambar QRIS biasa dan mengetik nominal sendiri.')
      : 'Belum aktif: teks QRIS belum terbaca dari gambar. Tempel teksnya di bawah, atau unggah ulang gambar QRIS yang lebih jelas.';
  }
  // Baca teks QRIS dari gambar (jsQR dimuat hanya saat ini). Hasil dicek server; kosong jika tidak terbaca.
  let jsqrP;
  async function decodeQris(dataUrl) {
    try {
      jsqrP = jsqrP || new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = '/admin/vendor/jsqr.min.js'; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc); });
      await jsqrP;
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = dataUrl; });
      for (const max of [1600, 2400, 1000]) {
        const k = Math.min(max / Math.max(img.naturalWidth, img.naturalHeight), max > 2000 ? 3 : 1);
        const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        const d = x.getImageData(0, 0, c.width, c.height);
        const r = window.jsQR(d.data, d.width, d.height, { inversionAttempts: 'attemptBoth' });
        if (r && /^000201/.test(r.data)) return r.data;
      }
    } catch { /* tidak terbaca */ }
    return '';
  }
  $('#s-payload-save').addEventListener('click', async () => {
    try {
      const r = await API('/qris-payload', { method: 'PUT', body: { payload: $('#s-payload').value } });
      settings = await API('/settings'); $('#s-payload').value = ''; renderQris();
      toast(r.dynamic ? 'Teks QRIS disimpan. Nominal otomatis aktif.' : 'Teks QRIS dikosongkan.');
    } catch (ex) { toast(ex.message, true); }
  });
  $('#qris-file').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('File harus PNG, JPG, atau WebP.', true);
    if (file.size > 2 * 1024 * 1024) return toast('Ukuran gambar maksimal 2 MB.', true);
    try {
      const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Gagal membaca file.')); r.readAsDataURL(file); });
      const payload = await decodeQris(dataUrl);
      const r = await API('/qris', { method: 'PUT', body: { image: dataUrl, payload } });
      settings = await API('/settings'); settings.qrisImage = r.qrisImage;
      renderQris();
      toast(r.dynamic ? 'QRIS disimpan. Nominal otomatis aktif.' : 'Gambar QRIS disimpan, tetapi teksnya tidak terbaca. Tempel teks QRIS agar nominal otomatis.');
    } catch (ex) { toast(ex.message, true); }
  });
  $('#qris-del').addEventListener('click', async () => {
    if (!confirm('Hapus gambar QRIS? Pelanggan tidak bisa memesan sampai gambar baru diunggah.')) return;
    try { await API('/qris', { method: 'DELETE' }); settings = await API('/settings'); renderQris(); toast('Gambar unggahan dihapus. QRIS bawaan dipakai kembali.'); }
    catch (ex) { toast(ex.message, true); }
  });
  $('#go-settings').addEventListener('click', () => setTab('settings'));

  // ---------- Tiket dapur ----------
  // Dicetak lewat iframe tersembunyi: lebar kertas struk 80 mm, huruf besar supaya terbaca di dapur.
  function printTicket(o) {
    const t = new Date(o.createdAt).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    const html = `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Tiket ${esc(o.id.slice(-6))}</title><style>
      @page { size: 80mm auto; margin: 3mm; }
      * { box-sizing: border-box; }
      body { margin: 0; width: 72mm; font: 700 14px/1.35 'Courier New', ui-monospace, monospace; color: #000; }
      h1 { margin: 0; font-size: 20px; text-align: center; }
      .c { text-align: center; } .big { font-size: 34px; line-height: 1.05; margin: 4px 0; }
      hr { border: 0; border-top: 2px dashed #000; margin: 8px 0; }
      .it { margin: 0 0 8px; } .it b { font-size: 18px; } .op { padding-left: 22px; font-weight: 600; } .nt { margin: 2px 0 0 22px; padding: 2px 6px; border: 2px solid #000; font-weight: 700; }
      .m { font-weight: 600; font-size: 12px; }
    </style></head><body>
      <h1>${esc(o.branch ? o.branch.name : 'Dapur')}</h1>
      <div class="c big">${esc(o.id.slice(-6))}</div>
      <div class="c">${o.customer.table ? `<span class="big">MEJA ${esc(o.customer.table)}</span>` : '<span class="m">Tanpa nomor meja</span>'}</div>
      <div class="c m">${esc(o.customer.name)} · ${esc(t)}</div>
      <hr>
      ${o.items.map(i => `<div class="it"><b>${i.qty}× ${esc(i.name)}</b>${(i.options || []).map(x => `<div class="op">- ${esc(x.name)}</div>`).join('')}${i.note ? `<div class="nt">${esc(i.note)}</div>` : ''}</div>`).join('')}
      <hr>
      <div class="c m">${o.items.reduce((a, i) => a + i.qty, 0)} porsi · dicetak ${esc(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }))}</div>
    </body></html>`;
    const fr = document.createElement('iframe');
    fr.setAttribute('aria-hidden', 'true');
    Object.assign(fr.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
    fr.srcdoc = html;
    fr.onload = () => {
      try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch { toast('Browser tidak bisa mencetak dari sini.', true); }
      setTimeout(() => fr.remove(), 60000);
    };
    document.body.appendChild(fr);
  }
  $('#orders-list').addEventListener('click', e => {
    const b = e.target.closest('[data-print]'); if (!b) return;
    const o = orders.find(x => x.id === b.dataset.print);
    if (o) printTicket(o);
  });

  // ---------- Laporan ----------
  const dstr = d => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); };
  const tzOff = () => -new Date().getTimezoneOffset();
  function renderReportBranches() {
    const sel = $('#r-branch'); const cur = sel.value || 'all';
    sel.innerHTML = '<option value="all">Semua cabang</option>' + branches.map(b => `<option value="${esc(b.code)}">${esc(b.name)}</option>`).join('');
    sel.value = [...sel.options].some(o => o.value === cur) ? cur : 'all';
  }
  function setRange(days) { const t = new Date(); $('#r-to').value = dstr(t); t.setDate(t.getDate() - days); $('#r-from').value = dstr(t); }
  const rq = () => `from=${$('#r-from').value}&to=${$('#r-to').value}&cabang=${encodeURIComponent($('#r-branch').value)}&tz=${tzOff()}`;
  async function loadReport() {
    if (!$('#r-from').value) setRange(6);
    try {
      const r = await API('/report?' + rq());
      const t = r.totals;
      $('#r-stats').innerHTML = `<div class="stat"><b>${rp(t.revenue)}</b><span>Pendapatan</span></div><div class="stat"><b>${t.orders}</b><span>Pesanan dibayar</span></div><div class="stat"><b>${rp(t.avg)}</b><span>Rata-rata per pesanan</span></div><div class="stat"><b>${t.cancelled}</b><span>Batal / kedaluwarsa</span></div>${t.discount > 0 ? `<div class="stat"><b>${rp(t.discount)}</b><span>Diskon dari kode promo</span></div>` : ''}`;
      const max = Math.max(1, ...r.byDay.map(d => d.revenue));
      $('#r-days').innerHTML = r.byDay.length > 62 ? '<p class="muted">Rentang terlalu panjang untuk grafik harian. Pakai ekspor CSV.</p>' : r.byDay.map(d => `<div class="bar${d.revenue ? '' : ' zero'}" title="${esc(d.date)}: ${rp(d.revenue)} (${d.orders} pesanan)"><i style="height:${Math.max(2, Math.round(d.revenue / max * 100))}%"></i><span>${esc(d.date.slice(8))}</span></div>`).join('');
      $('#r-branches').innerHTML = r.byBranch.length ? `<table class="rtbl"><thead><tr><th>Cabang</th><th class="r">Pesanan</th><th class="r">Pendapatan</th></tr></thead><tbody>${r.byBranch.map(b => `<tr><td>${esc(b.name)}</td><td class="r">${b.orders}</td><td class="r">${rp(b.revenue)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Belum ada penjualan di rentang ini.</p>';
      $('#r-top').innerHTML = r.top.length ? `<table class="rtbl"><thead><tr><th>Menu</th><th class="r">Terjual</th><th class="r">Nilai</th></tr></thead><tbody>${r.top.map(x => `<tr><td>${esc(x.name)}</td><td class="r">${x.qty}</td><td class="r">${rp(x.revenue)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Belum ada penjualan di rentang ini.</p>';
    } catch (ex) { toast(ex.message, true); }
  }
  $('#report-form').addEventListener('change', loadReport);
  $('#report-form').addEventListener('submit', e => e.preventDefault());
  $('#r-presets').addEventListener('click', e => { const b = e.target.closest('[data-days]'); if (b) { setRange(Number(b.dataset.days)); loadReport(); } });
  $$('.side-nav button').forEach(b => b.addEventListener('click', () => { if (b.dataset.tab === 'report') loadReport(); }));
  $('#tab-report').addEventListener('click', async e => {
    const b = e.target.closest('[data-csv]'); if (!b) return;
    try {
      const res = await fetch('/api/admin/report.csv?jenis=' + b.dataset.csv + '&' + rq(), { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Gagal mengunduh laporan.');
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'penjualan.csv';
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (ex) { toast(ex.message, true); }
  });

  // ---------- Layar dapur & cadangan ----------
  const fmtDate = iso => new Date(iso).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  function renderKds() {
    const on = !!(settings && settings.kitchenPinSet);
    $('#kds-state').textContent = on ? 'PIN dapur aktif. Mengganti PIN membuat semua tablet dapur harus masuk lagi.' : 'PIN dapur belum diatur, jadi layar dapur belum bisa dipakai tablet.';
    $('#kds-off').hidden = !on;
  }
  $('#kds-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await API('/kitchen-pin', { method: 'PUT', body: { pin: $('#kds-pin').value } });
      settings = await API('/settings'); $('#kds-pin').value = ''; renderKds(); toast('PIN dapur disimpan.');
    } catch (ex) { toast(ex.message, true); }
  });
  $('#kds-off').addEventListener('click', async () => {
    if (!confirm('Matikan layar dapur? Semua tablet dapur akan keluar.')) return;
    try { await API('/kitchen-pin', { method: 'PUT', body: { pin: '' } }); settings = await API('/settings'); renderKds(); toast('Layar dapur dimatikan.'); }
    catch (ex) { toast(ex.message, true); }
  });

  function bkMsg(text, bad) { const m = $('#bk-msg'); m.textContent = text; m.className = 'notice' + (bad ? ' bad' : ' info'); m.hidden = !text; }
  async function download(path, fallbackName) {
    const res = await fetch('/api/admin' + path, { headers: { Authorization: 'Bearer ' + token } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Gagal mengunduh.');
    const name = /filename="?([^";]+)"?/.exec(res.headers.get('Content-Disposition') || '')?.[1] || fallbackName;
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  async function loadStorage() {
    try {
      const st = await API('/storage');
      const c = st.counts;
      $('#bk-info').textContent = `Penyimpanan: ${st.engine === 'sqlite' ? 'SQLite' : 'file JSON'} · ${c.orders} pesanan, ${c.menu} menu, ${c.branches} cabang, ${c.images} foto. ` + (st.auto ? 'Salinan otomatis dibuat setiap hari (14 terakhir disimpan).' : '');
      const w = $('#bk-warn');
      w.hidden = st.persistent;
      w.textContent = st.persistent ? '' : 'Penyimpanan server ini tidak permanen: data bisa hilang saat server restart atau deploy ulang, dan salinan otomatis tidak dibuat. Unduh cadangan secara berkala, atau pindah ke hosting dengan disk/volume persisten.';
      $('#bk-list').innerHTML = st.backups.length ? `<table class="rtbl"><thead><tr><th>Salinan otomatis</th><th>Ukuran</th><th class="r"></th></tr></thead><tbody>${st.backups.map(b => `<tr><td>${esc(fmtDate(b.at))}${b.safety ? ' <small class="muted">(sebelum pemulihan)</small>' : ''}</td><td>${fmtSize(b.size)}</td><td class="r"><button class="btn small" data-bk-dl="${esc(b.name)}">Unduh</button> <button class="btn small danger" data-bk-restore="${esc(b.name)}">Pulihkan</button></td></tr>`).join('')}</tbody></table>` : '';
    } catch (ex) { $('#bk-info').textContent = ex.message; }
  }
  $('#bk-download').addEventListener('click', async () => { try { await download('/backup', 'warung-senja-cadangan.json'); toast('Cadangan diunduh. Simpan di tempat aman.'); } catch (ex) { toast(ex.message, true); } });
  async function restore(body, label) {
    if (!confirm(`Pulihkan data dari ${label}?\n\nSemua menu, cabang, pengaturan, dan pesanan saat ini akan DIGANTI dengan isi cadangan. Akun admin tidak berubah. Pastikan kamu sudah mengunduh cadangan terbaru.`)) return;
    try {
      const r = await API('/restore', { method: 'POST', body });
      bkMsg(`Data dipulihkan: ${r.orders} pesanan, ${r.menu} menu, ${r.branches} cabang.${r.safety ? ' Salinan data sebelumnya disimpan otomatis.' : ''}`);
      settings = await API('/settings'); fillSettings(); renderKds();
      await Promise.all([loadMenu(), loadBranches(), loadOrders(true)]); loadStorage();
    } catch (ex) { bkMsg(ex.message, true); }
  }
  $('#bk-file').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    if (f.size > 55 * 1024 * 1024) return bkMsg('Berkas terlalu besar (maks. 55 MB).', true);
    let data;
    try { data = JSON.parse(await f.text()); } catch { return bkMsg('Berkas ini bukan JSON yang valid.', true); }
    restore(data, `berkas "${f.name}"`);
  });
  $('#bk-list').addEventListener('click', async e => {
    const dl = e.target.closest('[data-bk-dl]'), rs = e.target.closest('[data-bk-restore]');
    if (dl) { try { await download('/backups/' + encodeURIComponent(dl.dataset.bkDl), dl.dataset.bkDl); } catch (ex) { toast(ex.message, true); } }
    if (rs) restore({ fromBackup: rs.dataset.bkRestore }, 'salinan otomatis ini');
  });
  $$('.side-nav button').forEach(b => b.addEventListener('click', () => { if (b.dataset.tab === 'settings') { renderKds(); loadStorage(); } }));

  // ---------- Mulai ----------
  // Ganti password sendiri (akun staf)
  const pdlg = $('#pw-dialog');
  $('#own-pw').addEventListener('click', () => { $('#pw-cur').value = $('#pw-new').value = ''; $('#pw-err').hidden = true; pdlg.showModal(); $('#pw-cur').focus(); });
  $('#pw-cancel').addEventListener('click', () => pdlg.close());
  $('#pw-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const d = await API('/me/password', { method: 'POST', body: { current: $('#pw-cur').value, password: $('#pw-new').value } });
      token = d.token; sessionStorage.setItem('ws_admin', token);
      pdlg.close(); toast('Password diganti.');
    } catch (ex) { const er = $('#pw-err'); er.textContent = ex.message; er.hidden = false; }
  });

  // Riwayat stok (Admin dan Gudang)
  async function loadStockLog() {
    if (!(isOwner() || me.role === 'warehouse')) return;
    try {
      const log = await API('/stock-log?limit=40');
      $('#stock-log').innerHTML = log.length
        ? `<table class="tbl"><thead><tr><th>Waktu</th><th>Oleh</th><th>Perubahan</th></tr></thead><tbody>${log.map(e => `<tr><td>${esc(timeFmt(e.t))}</td><td>${esc(e.u)}</td><td>${esc(e.d)}</td></tr>`).join('')}</tbody></table>`
        : '<p class="muted">Belum ada perubahan stok yang tercatat.</p>';
    } catch (ex) { /* sesi berakhir ditangani API() */ }
  }

  async function start() {
    $('#login-view').hidden = true; $('#app-view').hidden = false;
    try {
      me = await API('/me');
      if (me.role === 'cook') { location.replace('/admin/dapur.html'); return; } // koki bekerja di layar dapur
      applyRole();
      const who = $('#who');
      who.textContent = `${me.name} (${ROLE_LABEL[me.role] || me.role}${me.branch ? ', ' + me.branch.name : ''})`; who.hidden = false;
      $('#own-pw').hidden = me.root;
      $('#s-name').textContent = me.restaurant || 'Warung Senja';
      if (isOwner()) {
        loadAccountMode();
        settings = await API('/settings');
        fillSettings();
      }
      setTab(HOME_TAB[me.role] || 'orders');
      const jobs = [loadBranches()];
      if (isOwner() || me.role === 'warehouse') jobs.push(loadMenu(), loadStockLog());
      if (isOwner() || me.role === 'cashier') jobs.push(loadOrders(true));
      await Promise.all(jobs);
      if (isOwner() || me.role === 'cashier') startStream();
      window.dispatchEvent(new CustomEvent('admin:ready', { detail: me }));
    } catch (e) { /* 401 sudah ditangani logout() */ }
  }

  // Jembatan untuk pos.js dan akun.js
  window.AdminKit = { API, toast, esc, rp, $, $$, ART, timeFmt, beep, setTab, me: () => me, branches: () => branches, orders: () => orders, loadOrders: () => loadOrders(false), loadBranches };

  if (token) start(); else showLogin();
})();
