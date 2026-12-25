// Halaman Akun (Admin): memantau semua pengguna, aktivitas mereka, dan pelanggan. Juga tempat membuat akun staf.
(() => {
  'use strict';
  const K = window.AdminKit;
  const { $, $$, esc, rp, API, ART } = K;
  const ROLE = { owner: 'Admin', cashier: 'Kasir', warehouse: 'Gudang', cook: 'Koki' };
  const ACTION = {
    masuk: 'Masuk', login_gagal: 'Gagal masuk', bayar_konfirmasi: 'Konfirmasi bayar', pesanan_batal: 'Batalkan pesanan', pesanan_status: 'Ubah status pesanan',
    pesan_manual: 'Pesan manual', dapur_status: 'Dapur', stok_isi: 'Isi stok', stok_ketersediaan: 'Ketersediaan menu', stok_reset: 'Isi ulang stok harian',
    akun_buat: 'Buat akun', akun_ubah: 'Ubah akun', akun_hapus: 'Hapus akun', menu_tambah: 'Tambah menu', menu_ubah: 'Ubah menu', menu_hapus: 'Hapus menu',
    pengaturan: 'Pengaturan', pemulihan: 'Pemulihan data', pin_dapur: 'PIN dapur',
    panggilan_selesai: 'Panggilan selesai', promo_dibuat: 'Buat promo', promo_diubah: 'Ubah promo', promo_dihapus: 'Hapus promo', shift_buka: 'Buka shift', shift_tutup: 'Tutup shift'
  };
  let data = null, part = 'users', editing = null;

  const when = iso => new Date(iso).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  function ago(iso) {
    if (!iso) return 'Belum pernah';
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 90) return 'Baru saja';
    if (s < 3600) return `${Math.round(s / 60)} menit lalu`;
    if (s < 86400) return `${Math.round(s / 3600)} jam lalu`;
    return `${Math.round(s / 86400)} hari lalu`;
  }
  const work = u => {
    const t = u.stats;
    if (u.role === 'cashier') return `${t.confirmed} pembayaran dikonfirmasi, ${t.manual} pesanan manual`;
    if (u.role === 'cook') return `${t.cooked} pesanan dimasak`;
    return `${t.actions} aktivitas tercatat`;
  };

  async function load() {
    try { data = await API('/users'); } catch (ex) { K.toast(ex.message, true); return; }
    render();
    if (part === 'activity') loadLog();
  }

  function render() {
    const s = data.summary, r = s.byRole;
    $('#ac-stats').innerHTML = `
      <div class="stat"><b>${s.users}</b><span>Akun (${['owner', 'cashier', 'warehouse', 'cook'].filter(k => r[k]).map(k => `${r[k]} ${ROLE[k].toLowerCase()}`).join(', ')})${s.disabled ? `, ${s.disabled} nonaktif` : ''}</span></div>
      <div class="stat"><b>${s.online}</b><span>Aktif dalam 5 menit terakhir</span></div>
      <div class="stat"><b>${s.failedLogins24h}</b><span>Percobaan masuk gagal (24 jam). ${s.customers} pelanggan, ${s.orders24h} pesanan 24 jam.</span></div>`;
    $('#staff-rows').innerHTML = data.users.map(u => `
      <tr class="${u.disabled ? 'off' : ''}">
        <td><strong>${esc(u.username)}</strong>${u.root ? ' <span class="tag">Akun utama</span>' : ''}</td>
        <td>${esc(ROLE[u.role] || u.role)}</td>
        <td>${u.role === 'owner' ? 'Semua cabang' : esc(u.branchName || 'Semua cabang')}</td>
        <td><span class="pill ${u.disabled ? 'cancelled' : 'paid'}">${u.disabled ? 'Nonaktif' : 'Aktif'}</span>${u.online ? ' <span class="pill completed">Sedang aktif</span>' : ''}</td>
        <td><span title="${u.lastSeen ? esc(when(u.lastSeen)) : ''}">${esc(ago(u.lastSeen))}</span><small class="sub">Masuk: ${u.lastLogin ? esc(when(u.lastLogin)) : 'belum pernah'}</small></td>
        <td class="wk">${esc(work(u))}</td>
        <td><div class="acts"><button class="btn small" data-log="${esc(u.username)}">Aktivitas</button>${u.root ? '' : `<button class="btn small" data-sedit="${esc(u.id)}">Ubah</button>`}</div></td>
      </tr>`).join('');
    $('#ac-cust').innerHTML = data.customers.length ? data.customers.map(c => `
      <tr><td><strong>${esc(c.name)}</strong><small class="sub">${esc(c.branch)}</small></td><td>${esc(c.phone || '-')}</td><td class="r">${c.orders}</td><td class="r">${rp(c.spent)}</td><td>${esc(when(c.last))}</td></tr>`).join('')
      : `<tr><td colspan="5"><div class="empty">${ART}<strong>Belum ada pelanggan</strong><p>Pelanggan muncul di sini setelah memesan. Nomor HP dipakai untuk mengenali pelanggan yang sama.</p></div></td></tr>`;
    const sel = $('#ac-user-filter'), cur = sel.value;
    sel.innerHTML = '<option value="">Semua pengguna</option>' + data.users.map(u => `<option value="${esc(u.username)}">${esc(u.username)} (${esc(ROLE[u.role])})</option>`).join('') + '<option value="dapur (PIN)">dapur (PIN)</option>';
    sel.value = [...sel.options].some(o => o.value === cur) ? cur : '';
  }

  async function loadLog() {
    const u = $('#ac-user-filter').value;
    try {
      const log = await API('/audit?limit=150' + (u ? '&user=' + encodeURIComponent(u) : ''));
      $('#ac-log').innerHTML = log.length ? log.map(e => `
        <tr><td>${esc(when(e.t))}</td><td>${esc(e.u)}${e.r && e.r !== '-' ? `<small class="sub">${esc(ROLE[e.r] || e.r)}</small>` : ''}</td><td>${esc(ACTION[e.a] || e.a)}</td><td>${esc(e.d)}</td></tr>`).join('')
        : `<tr><td colspan="4"><div class="empty">${ART}<strong>Belum ada aktivitas</strong><p>Aktivitas muncul setelah pengguna masuk dan bekerja.</p></div></td></tr>`;
    } catch (ex) { K.toast(ex.message, true); }
  }

  function showPart(name) {
    part = name;
    $$('#ac-tabs [data-actab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.actab === name)));
    $('#ac-users').hidden = name !== 'users';
    $('#ac-activity').hidden = name !== 'activity';
    $('#ac-customers').hidden = name !== 'customers';
    $('#add-staff').classList.toggle('role-off', false);
    if (name === 'activity') loadLog();
  }
  $('#ac-tabs').addEventListener('click', e => { const b = e.target.closest('[data-actab]'); if (b) showPart(b.dataset.actab); });
  $('#ac-user-filter').addEventListener('change', loadLog);
  $('#ac-refresh').addEventListener('click', load);
  $('#ac-users').addEventListener('click', e => {
    const lg = e.target.closest('[data-log]');
    if (lg) { $('#ac-user-filter').value = lg.dataset.log; showPart('activity'); return; }
    const ed = e.target.closest('[data-sedit]');
    if (ed) openDialog(data.users.find(u => u.id === ed.dataset.sedit));
  });

  // ---- Dialog akun ----
  const dlg = $('#staff-dialog');
  const syncRole = () => { $('#st-branch-wrap').hidden = $('#st-role').value === 'owner'; };
  function openDialog(u) {
    editing = u || null;
    $('#staff-dialog-title').textContent = u ? 'Ubah akun' : 'Tambah akun';
    $('#st-user').value = u ? u.username : ''; $('#st-user').readOnly = !!u;
    $('#st-pass').value = ''; $('#st-pass').required = !u;
    $('#st-pass-label').textContent = u ? 'Password baru (kosongkan bila tidak diganti)' : 'Password (minimal 8 karakter)';
    $('#st-role').value = u ? u.role : 'cashier';
    $('#st-branch').innerHTML = '<option value="">Semua cabang</option>' + K.branches().map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
    $('#st-branch').value = u ? u.branch : '';
    $('#st-off').checked = !!(u && u.disabled);
    $('#st-off-wrap').hidden = !u; $('#st-del').hidden = !u;
    $('#staff-err').hidden = true;
    syncRole();
    dlg.showModal(); (u ? $('#st-pass') : $('#st-user')).focus();
  }
  $('#st-role').addEventListener('change', syncRole);
  $('#add-staff').addEventListener('click', () => openDialog(null));
  $('#st-cancel').addEventListener('click', () => dlg.close());
  $('#staff-form').addEventListener('submit', async e => {
    e.preventDefault();
    const role = $('#st-role').value;
    const body = { role, branch: role === 'owner' ? '' : $('#st-branch').value, password: $('#st-pass').value };
    try {
      if (editing) { body.disabled = $('#st-off').checked; await API('/staff/' + encodeURIComponent(editing.id), { method: 'PUT', body }); }
      else await API('/staff', { method: 'POST', body: { ...body, username: $('#st-user').value } });
      dlg.close(); await load(); K.toast('Akun disimpan.');
    } catch (ex) { const er = $('#staff-err'); er.textContent = ex.message; er.hidden = false; }
  });
  $('#st-del').addEventListener('click', async () => {
    if (!editing || !confirm(`Hapus akun "${editing.username}"? Sesinya langsung berakhir. Riwayat aktivitasnya tetap tersimpan.`)) return;
    try { await API('/staff/' + encodeURIComponent(editing.id), { method: 'DELETE' }); dlg.close(); await load(); K.toast('Akun dihapus.'); }
    catch (ex) { const er = $('#staff-err'); er.textContent = ex.message; er.hidden = false; }
  });

  window.addEventListener('admin:tab', e => { if (e.detail === 'accounts') load(); });
})();
