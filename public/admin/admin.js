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
  let orders = [], menu = [], branches = [], settings = null;
  let branchFilter = 'all';
  let filter = 'active';
  let knownClaims = null; // id pesanan yang sudah pernah terlihat mengaku sudah bayar
  let fresh = new Set();
  let pollTimer;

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
  function logout() { token = ''; sessionStorage.removeItem('ws_admin'); showLogin(); }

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
        : `<div class="empty">${ART}<strong>Belum ada pesanan masuk</strong><p>Halaman ini memperbarui diri sendiri. Begitu pelanggan memesan, pesanannya muncul di sini dan kamu mendengar bunyi pemberitahuan.</p><div class="empty-act"><a class="btn primary" href="/" target="_blank" rel="noopener">Buka halaman pelanggan</a><button class="btn" type="button" data-go="settings">Cek pengaturan</button></div></div>`;
      return;
    }
    root.innerHTML = list.map(o => {
      const next = NEXT[o.status];
      const claimed = o.status === 'pending_payment' && o.payment.claimedAt;
      return `<article class="order${fresh.has(o.id) ? ' fresh' : ''}${claimed ? ' claimed' : ''}">
        <div class="order-top">
          <div>
            <div class="order-code">${esc(o.id.slice(-6))}</div>
            <div class="order-meta">${esc(o.customer.name)}${o.customer.table ? ` · Meja ${esc(o.customer.table)}` : ''}${o.phone ? ` · ${esc(o.phone)}` : ''}</div>
            <div class="order-meta">${o.branch ? `<strong>${esc(o.branch.name)}</strong> · ` : ''}${esc(timeFmt(o.createdAt))} · QRIS</div>
          </div>
          <span class="pill ${esc(o.status)}">${esc(STATUS_LABEL[o.status] || o.status)}</span>
        </div>
        ${claimed ? `<div class="notice info" style="margin:10px 0 0">Pelanggan mengaku sudah bayar pukul ${esc(new Date(o.payment.claimedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }))}. Cek mutasi atau notifikasi QRIS dulu, lalu konfirmasi.</div>` : ''}
        <ul>${o.items.map(i => `<li><span>${i.qty}× ${esc(i.name)}${i.note ? `<small>Catatan: ${esc(i.note)}</small>` : ''}</span><span>${rp(i.price * i.qty)}</span></li>`).join('')}</ul>
        <div class="order-total"><span>Total</span><span>${rp(o.total)}</span></div>
        <div class="order-actions">
          ${next ? `<button class="btn primary small" data-adv="${esc(o.id)}" data-to="${next.to}">${next.label}</button>` : ''}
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
    } catch (e) { if (initial) toast(e.message, true); }
    clearTimeout(pollTimer);
    pollTimer = setTimeout(loadOrders, 7000);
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
  function renderMenu() {
    const rows = [...menu].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    $('#menu-rows').innerHTML = rows.length ? rows.map(m => `
      <tr>
        <td class="em" aria-hidden="true">${m.photo ? `<img class="mthumb" src="${esc(m.photo)}" alt="" loading="lazy">` : esc(m.emoji || '🍽️')}</td>
        <td><strong>${esc(m.name)}</strong><span class="sub">${esc(m.desc || '')}</span></td>
        <td>${esc(CAT_LABEL[m.category] || m.category)}</td>
        <td class="r">${rp(m.price)}</td>
        <td><label class="switch"><input type="checkbox" data-avail="${esc(m.id)}" ${m.available ? 'checked' : ''} aria-label="Tersedia: ${esc(m.name)}"><i></i></label></td>
        <td><div class="acts"><button class="btn small" data-edit="${esc(m.id)}">Ubah</button><button class="btn small danger" data-del="${esc(m.id)}">Hapus</button></div></td>
      </tr>`).join('') : `<tr><td colspan="6"><div class="empty">${ART}<strong>Menu masih kosong</strong><p>Pelanggan belum bisa memesan apa pun.</p><div class="empty-act"><button class="btn primary" type="button" data-go="add">Tambah menu pertama</button></div></div></td></tr>`;
  }
  async function loadMenu() { menu = await API('/menu'); renderMenu(); }

  const dlg = $('#menu-dialog');
  let editingId = null;
  let photoId = '', photoUrl = '';

  // Kecilkan foto di browser (maks. 900 px, WebP atau JPEG) supaya ringan disimpan dan dimuat pelanggan.
  async function shrink(file, max = 900) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Gambar tidak bisa dibaca.')); i.src = url; });
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      let out = c.toDataURL('image/webp', 0.82);
      if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/jpeg', 0.85);
      return out;
    } finally { URL.revokeObjectURL(url); }
  }
  function renderPhoto() {
    $('#m-photo-prev').innerHTML = photoUrl ? `<img src="${esc(photoUrl)}" alt="">` : `<span>${esc($('#m-emoji').value || '🍽️')}</span>`;
    $('#m-photo-del').hidden = !photoId;
    $('#m-photo-btn').textContent = photoId ? 'Ganti foto' : 'Pilih foto';
  }
  $('#m-emoji').addEventListener('input', () => { if (!photoUrl) renderPhoto(); });
  $('#m-photo').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('File harus PNG, JPG, atau WebP.', true);
    if (file.size > 15 * 1024 * 1024) return toast('Ukuran foto terlalu besar (maks. 15 MB).', true);
    const hint = $('#m-photo-hint'); const old = hint.textContent; hint.textContent = 'Mengunggah…';
    try {
      const r = await API('/media', { method: 'POST', body: { image: await shrink(file) } });
      photoId = r.id; photoUrl = r.url; renderPhoto();
    } catch (ex) { toast(ex.message, true); }
    hint.textContent = old;
  });
  $('#m-photo-del').addEventListener('click', () => { photoId = ''; photoUrl = ''; renderPhoto(); });
  function openMenuDialog(m) {
    editingId = m ? m.id : null;
    $('#menu-dialog-title').textContent = m ? 'Ubah menu' : 'Tambah menu';
    $('#m-name').value = m ? m.name : '';
    $('#m-desc').value = m ? m.desc || '' : '';
    $('#m-cat').value = m ? m.category : 'makanan';
    $('#m-price').value = m ? m.price : '';
    $('#m-emoji').value = m ? m.emoji || '' : '';
    photoId = m ? m.image || '' : '';
    photoUrl = m ? m.photo || '' : '';
    renderPhoto();
    $('#m-avail').checked = m ? !!m.available : true;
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
      available: $('#m-avail').checked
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
    try { await API('/menu/' + encodeURIComponent(t.dataset.avail), { method: 'PUT', body: { available: t.checked } }); toast(t.checked ? 'Menu tersedia.' : 'Menu ditandai habis.'); }
    catch (ex) { t.checked = !t.checked; toast(ex.message, true); }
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
        <div class="acts"><button class="btn small" data-bedit="${esc(b.id)}">Ubah</button><button class="btn small danger" data-bdel="${esc(b.id)}">Hapus</button></div>
      </article>`).join('');
    renderBranchFilter();
  }
  async function loadBranches() { branches = await API('/branches'); renderBranches(); }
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
    $('#s-name').textContent = s.name;
    document.title = `Admin — ${s.name}`;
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
          qrisMerchant: $('#s-merchant').value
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
  }
  $('#qris-file').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('File harus PNG, JPG, atau WebP.', true);
    if (file.size > 2 * 1024 * 1024) return toast('Ukuran gambar maksimal 2 MB.', true);
    try {
      const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Gagal membaca file.')); r.readAsDataURL(file); });
      const r = await API('/qris', { method: 'PUT', body: { image: dataUrl } });
      settings.qrisImage = r.qrisImage; settings.qrisVersion = r.qrisVersion; settings.qrisReady = true; settings.qrisIsDefault = false;
      renderQris(); toast('Gambar QRIS disimpan.');
    } catch (ex) { toast(ex.message, true); }
  });
  $('#qris-del').addEventListener('click', async () => {
    if (!confirm('Hapus gambar QRIS? Pelanggan tidak bisa memesan sampai gambar baru diunggah.')) return;
    try { await API('/qris', { method: 'DELETE' }); settings = await API('/settings'); renderQris(); toast('Gambar unggahan dihapus. QRIS bawaan dipakai kembali.'); }
    catch (ex) { toast(ex.message, true); }
  });
  $('#go-settings').addEventListener('click', () => setTab('settings'));

  // ---------- Mulai ----------
  async function start() {
    $('#login-view').hidden = true; $('#app-view').hidden = false;
    try {
      loadAccountMode();
      settings = await API('/settings');
      fillSettings();
      await Promise.all([loadMenu(), loadBranches(), loadOrders(true)]);
    } catch (e) { /* 401 sudah ditangani logout() */ }
  }

  if (token) start(); else showLogin();
})();
