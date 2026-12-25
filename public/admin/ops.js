// Operasional harian: panggilan pelanggan, denah meja, buka tutup kasir (shift), dan kode promo.
(() => {
  'use strict';
  const K = window.AdminKit;
  const { $, $$, esc, rp, API } = K;
  const me = () => K.me();
  const onFloor = () => ['owner', 'cashier'].includes(me().role); // pemilik dan kasir yang melayani lantai
  const clock = iso => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  const stamp = iso => new Date(iso).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  function ago(iso) {
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return 'baru saja';
    if (s < 3600) return `${Math.floor(s / 60)} menit`;
    return `${Math.floor(s / 3600)} jam ${Math.floor((s % 3600) / 60)} menit`;
  }
  const scopedBranches = () => { const m = me(), all = K.branches(); return m.branch ? all.filter(b => b.id === m.branch.id) : all; };
  const activeTab = () => { const t = $$('.tab').find(x => !x.hidden); return t ? t.id.replace('tab-', '') : ''; };
  function fillBranchSelect(sel, wrap, cur) {
    const list = scopedBranches();
    wrap.hidden = list.length < 2;
    sel.innerHTML = list.map(b => `<option value="${esc(b.code)}">${esc(b.name)}</option>`).join('');
    const code = list.some(b => b.code === cur) ? cur : (list[0] && list[0].code) || '';
    sel.value = code;
    return code;
  }

  // ================= Panggilan pelanggan =================
  let calls = [], knownCalls = null;
  const openCalls = () => calls.filter(c => !c.doneAt);

  async function loadCalls() {
    if (!onFloor()) return;
    try { calls = await API('/calls'); } catch { return; }
    const open = openCalls(), ids = new Set(open.map(c => c.id));
    if (knownCalls === null) knownCalls = ids; // pemuatan pertama tidak berbunyi
    else {
      const added = open.filter(c => !knownCalls.has(c.id));
      if (added.length) {
        K.beep();
        K.toast(added.length === 1 ? `Meja ${added[0].table}: ${added[0].label.toLowerCase()}.` : `${added.length} panggilan baru dari pelanggan.`);
      }
      knownCalls = ids;
    }
    renderCalls(); if (activeTab() === 'tables') renderTables();
  }
  function renderCalls() {
    const open = openCalls(), multi = K.branches().length > 1 && !me().branch;
    $('#calls-bar').innerHTML = open.length ? open.map(c => `
      <div class="call-row" data-type="${esc(c.type)}">
        <div><b>Meja ${esc(c.table)}</b><span>${esc(c.label)}${multi ? `, ${esc(c.branch.name)}` : ''}</span></div>
        <time>${esc(ago(c.at))}</time>
        <button class="btn small primary" type="button" data-call-done="${esc(c.id)}">Selesai</button>
      </div>`).join('') : '';
    const b = $('#tables-badge'); b.textContent = open.length; b.hidden = !open.length;
  }
  async function doneCall(id) {
    try { await API(`/calls/${encodeURIComponent(id)}/done`, { method: 'POST', body: {} }); await loadCalls(); }
    catch (ex) { K.toast(ex.message, true); }
  }

  // ================= Denah meja =================
  const LIVE = ['pending_payment', 'paid', 'preparing', 'ready'];
  const TM_LABEL = { free: 'Kosong', pay: 'Belum bayar', cook: 'Dimasak', ready: 'Siap diantar', call: 'Memanggil' };
  let tmBranch = '', tmSel = '';
  const norm = t => String(t || '').trim().toLowerCase();

  function tableList(code) {
    const n = Number(me().tableCount) || 0, names = [];
    for (let i = 1; i <= n; i++) names.push(String(i));
    // Meja di luar daftar (mis. "Teras 2") tetap tampil selama ada pesanannya.
    const seen = new Set(names.map(norm));
    for (const o of K.orders()) {
      const t = String(o.customer.table || '').trim();
      if (t && o.branch && o.branch.code === code && LIVE.includes(o.status) && !seen.has(norm(t))) { seen.add(norm(t)); names.push(t); }
    }
    for (const c of openCalls()) if (c.branch.code === code && !seen.has(norm(c.table))) { seen.add(norm(c.table)); names.push(c.table); }
    return names;
  }
  function tableInfo(code, t) {
    const os = K.orders().filter(o => o.branch && o.branch.code === code && norm(o.customer.table) === norm(t) && LIVE.includes(o.status));
    const cs = openCalls().filter(c => c.branch.code === code && norm(c.table) === norm(t));
    let s = 'free';
    if (os.some(o => o.status === 'pending_payment')) s = 'pay';
    if (os.some(o => o.status === 'paid' || o.status === 'preparing')) s = 'cook';
    if (os.some(o => o.status === 'ready')) s = 'ready';
    if (cs.length) s = 'call';
    return { s, os, cs };
  }
  function renderTables() {
    if (!onFloor()) return;
    tmBranch = fillBranchSelect($('#tm-branch'), $('#tm-branch-wrap'), tmBranch);
    if (!tmBranch) { $('#tm-grid').innerHTML = '<p class="muted">Belum ada cabang.</p>'; return; }
    const names = tableList(tmBranch);
    if (!names.length) { $('#tm-grid').innerHTML = `<p class="muted">Belum ada meja. ${me().role === 'owner' ? 'Isi jumlah meja di Pengaturan.' : 'Minta admin mengisi jumlah meja di Pengaturan.'}</p>`; $('#tm-detail').hidden = true; return; }
    $('#tm-grid').innerHTML = names.map(t => {
      const i = tableInfo(tmBranch, t), oldest = i.os.length ? ago(i.os.reduce((a, o) => (a < o.createdAt ? a : o.createdAt), i.os[0].createdAt)) : '';
      return `<button type="button" class="tm" data-table="${esc(t)}" data-s="${i.s}" aria-pressed="${norm(t) === norm(tmSel)}" aria-label="Meja ${esc(t)}: ${TM_LABEL[i.s].toLowerCase()}">
        <b>${esc(t)}</b><span>${TM_LABEL[i.s]}</span>${i.os.length ? `<small>${i.os.length} pesanan, ${esc(oldest)}</small>` : ''}</button>`;
    }).join('');
    renderTableDetail();
  }
  function renderTableDetail() {
    const box = $('#tm-detail');
    if (!tmSel) { box.hidden = true; return; }
    const i = tableInfo(tmBranch, tmSel);
    box.hidden = false;
    box.innerHTML = `
      <div class="tm-head"><h2>Meja ${esc(tmSel)}</h2><span class="tm-tag" data-s="${i.s}">${TM_LABEL[i.s]}</span></div>
      ${i.cs.length ? `<div class="tm-calls">${i.cs.map(c => `<div class="call-row" data-type="${esc(c.type)}"><div><b>${esc(c.label)}</b><span>sejak ${esc(clock(c.at))}</span></div><button class="btn small primary" type="button" data-call-done="${esc(c.id)}">Selesai</button></div>`).join('')}</div>` : ''}
      ${i.os.length ? i.os.map(o => `<article class="tm-order">
          <div><b>${esc(o.id.slice(-6))}</b>${o.no ? ` <small>antrean ${o.no}</small>` : ''} <span class="pill ${esc(o.status)}">${esc(({ pending_payment: 'Belum bayar', paid: 'Dibayar', preparing: 'Dimasak', ready: 'Siap diantar' })[o.status])}</span></div>
          <p>${o.items.map(x => `${x.qty}× ${esc(x.name)}`).join(', ')}</p>
          <div class="tm-foot"><span>${rp(o.total)}</span>${o.status === 'ready' ? `<button class="btn small primary" type="button" data-deliver="${esc(o.id)}">Sudah diantar</button>` : ''}</div>
        </article>`).join('') : '<p class="muted">Tidak ada pesanan yang berjalan di meja ini.</p>'}
      <div class="tm-actions"><button class="btn small" type="button" data-pos-table="${esc(tmSel)}">Pesan manual untuk meja ini</button><button class="btn small" type="button" data-close-table>Tutup</button></div>`;
  }
  $('#tm-branch').addEventListener('change', e => { tmBranch = e.target.value; tmSel = ''; renderTables(); });
  $('#tm-grid').addEventListener('click', e => {
    const b = e.target.closest('[data-table]'); if (!b) return;
    tmSel = norm(tmSel) === norm(b.dataset.table) ? '' : b.dataset.table; renderTables();
  });
  $('#tm-detail').addEventListener('click', async e => {
    if (e.target.closest('[data-close-table]')) { tmSel = ''; return renderTables(); }
    const pos = e.target.closest('[data-pos-table]');
    if (pos) { K.setTab('manual'); setTimeout(() => { $('#pos-table').value = pos.dataset.posTable; }, 0); return; }
    const dv = e.target.closest('[data-deliver]');
    if (dv) {
      try { await API('/orders/' + encodeURIComponent(dv.dataset.deliver), { method: 'PATCH', body: { status: 'completed' } }); K.toast('Pesanan ditandai sudah diantar.'); await K.loadOrders(); }
      catch (ex) { K.toast(ex.message, true); }
    }
  });

  // ================= Shift kasir =================
  let shBranch = '', shiftNow = null;
  const diffTxt = d => (d === 0 ? 'Pas, tidak ada selisih' : d > 0 ? `Lebih ${rp(d)}` : `Kurang ${rp(-d)}`);

  function renderShiftNow(branch, sh) {
    const box = $('#sh-now');
    if (!branch) { box.innerHTML = '<section class="panel"><p class="muted">Belum ada cabang.</p></section>'; return; }
    if (!sh) {
      box.innerHTML = `<section class="panel sh-open"><h2>Buka shift di ${esc(branch.name)}</h2>
        <p class="muted">Belum ada shift yang terbuka. Hitung uang di laci kasir, lalu isi sebagai modal awal.</p>
        <form id="sh-open-form" novalidate><label class="field"><span>Modal awal di laci (Rp)</span><input id="sh-open-cash" type="number" min="0" step="500" inputmode="numeric" placeholder="0" required></label>
        <p class="notice bad" id="sh-open-err" role="alert" hidden></p>
        <button class="btn primary" type="submit">Buka shift</button></form></section>`;
      return;
    }
    box.innerHTML = `<section class="panel sh-live"><h2>Shift berjalan di ${esc(branch.name)}</h2>
      <p class="muted">Dibuka ${esc(stamp(sh.openedAt))} oleh ${esc(sh.openedBy)}.</p>
      <div class="stats" id="sh-stats"></div>
      <form id="sh-close-form" novalidate>
        <div class="grid2">
          <label class="field"><span>Uang tunai yang dihitung di laci (Rp)</span><input id="sh-counted" type="number" min="0" step="500" inputmode="numeric" required></label>
          <label class="field"><span>Catatan (opsional)</span><input id="sh-note" maxlength="120" placeholder="Contoh: uang receh kurang"></label>
        </div>
        <p class="sh-diff" id="sh-diff" role="status"></p>
        <p class="notice bad" id="sh-close-err" role="alert" hidden></p>
        <button class="btn primary" type="submit">Tutup shift</button>
      </form></section>`;
    paintShiftStats(sh);
  }
  function paintShiftStats(sh) {
    const el = $('#sh-stats'); if (!el) return;
    el.innerHTML = `
      <div class="stat"><b>${rp(sh.openingCash)}</b><span>Modal awal</span></div>
      <div class="stat"><b>${rp(sh.cashSales)}</b><span>Penjualan tunai</span></div>
      <div class="stat"><b>${rp(sh.qrisSales)}</b><span>Penjualan QRIS (${sh.orders} pesanan)</span></div>
      <div class="stat hot"><b>${rp(sh.expectedCash)}</b><span>Seharusnya ada di laci</span></div>`;
    paintDiff();
  }
  function paintDiff() {
    const inp = $('#sh-counted'), out = $('#sh-diff'); if (!inp || !shiftNow) return;
    if (inp.value === '') { out.textContent = ''; return; }
    const d = Number(inp.value) - shiftNow.expectedCash;
    out.textContent = diffTxt(d); out.dataset.kind = d === 0 ? 'ok' : d > 0 ? 'warn' : 'bad';
  }
  function renderShiftHistory(list) {
    const box = $('#sh-history');
    const rows = list.filter(s => s.closedAt);
    box.innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>Cabang</th><th>Buka</th><th>Tutup</th><th class="r">Modal</th><th class="r">Tunai</th><th class="r">QRIS</th><th class="r">Seharusnya</th><th class="r">Dihitung</th><th>Selisih</th></tr></thead><tbody>${rows.map(s => `<tr>
      <td>${esc(s.branch.name)}</td><td>${esc(stamp(s.openedAt))}<br><small class="muted">${esc(s.openedBy)}</small></td><td>${esc(stamp(s.closedAt))}<br><small class="muted">${esc(s.closedBy)}</small></td>
      <td class="r">${rp(s.openingCash)}</td><td class="r">${rp(s.cashSales)}</td><td class="r">${rp(s.qrisSales)}</td><td class="r">${rp(s.expectedCash)}</td><td class="r">${rp(s.countedCash)}</td>
      <td><span class="diff" data-kind="${s.diff === 0 ? 'ok' : s.diff > 0 ? 'warn' : 'bad'}">${esc(diffTxt(s.diff))}</span>${s.note ? `<br><small class="muted">${esc(s.note)}</small>` : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Belum ada shift yang ditutup.</p>';
  }
  async function loadShift(keepForm) {
    if (!onFloor()) return;
    shBranch = fillBranchSelect($('#sh-branch'), $('#sh-branch-wrap'), shBranch);
    try {
      const [cur, hist] = await Promise.all([API('/shift?cabang=' + encodeURIComponent(shBranch)), API('/shifts')]);
      shiftNow = cur.shift;
      // Saat kasir sedang mengetik jumlah uang, hanya angka penjualan yang diperbarui.
      if (keepForm && shiftNow && $('#sh-stats')) paintShiftStats(shiftNow);
      else renderShiftNow(cur.branch, shiftNow);
      renderShiftHistory(hist);
    } catch (ex) { K.toast(ex.message, true); }
  }
  $('#sh-branch').addEventListener('change', e => { shBranch = e.target.value; loadShift(); });
  $('#sh-now').addEventListener('input', e => { if (e.target.id === 'sh-counted') paintDiff(); });
  $('#sh-now').addEventListener('submit', async e => {
    e.preventDefault();
    const open = e.target.id === 'sh-open-form';
    const err = $(open ? '#sh-open-err' : '#sh-close-err'); err.hidden = true;
    try {
      if (open) {
        const v = $('#sh-open-cash').value; if (v === '') throw new Error('Isi modal awal di laci kasir. Boleh 0.');
        await API('/shift/open', { method: 'POST', body: { openingCash: Number(v), branch: shBranch } });
        K.toast('Shift dibuka. Selamat bekerja.');
      } else {
        const v = $('#sh-counted').value; if (v === '') throw new Error('Isi uang tunai yang kamu hitung di laci.');
        const d = Number(v) - shiftNow.expectedCash;
        if (d !== 0 && !confirm(`${diffTxt(d)}. Tetap tutup shift?`)) return;
        const r = await API('/shift/close', { method: 'POST', body: { countedCash: Number(v), note: $('#sh-note').value, branch: shBranch } });
        K.toast(r.diff === 0 ? 'Shift ditutup. Uang di laci pas.' : `Shift ditutup. ${diffTxt(r.diff)}.`);
      }
      loadShift();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });

  // ================= Kode promo =================
  let promos = [], editing = null;
  const dlg = () => $('#promo-dialog');
  function promoRule(p) {
    const r = [];
    if (p.minSubtotal) r.push(`min belanja ${rp(p.minSubtotal)}`);
    return r.join(', ');
  }
  function renderPromos() {
    const box = $('#promo-list');
    if (!promos.length) { box.innerHTML = `<div class="empty">${K.ART}<strong>Belum ada kode promo</strong><p>Buat kode seperti HEMAT10, lalu bagikan ke pelanggan lewat media sosial atau tulis di meja.</p><div class="empty-act"><button class="btn primary" type="button" id="promo-add-2">Buat kode pertama</button></div></div>`; return; }
    const branchName = id => (K.branches().find(b => b.id === id) || {}).name || 'Cabang dihapus';
    box.innerHTML = `<table class="tbl"><thead><tr><th>Kode</th><th>Potongan</th><th>Dipakai</th><th>Berlaku</th><th>Cabang</th><th>Status</th><th></th></tr></thead><tbody>${promos.map(p => {
      const state = !p.active ? ['off', 'Nonaktif'] : p.expired ? ['off', 'Berakhir'] : p.limit && p.used >= p.limit ? ['off', 'Kuota habis'] : ['on', 'Aktif'];
      return `<tr><td><b class="code">${esc(p.code)}</b>${p.note ? `<br><small class="muted">${esc(p.note)}</small>` : ''}</td>
        <td>${esc(p.label)}${promoRule(p) ? `<br><small class="muted">${esc(promoRule(p))}</small>` : ''}</td>
        <td>${p.used}${p.limit ? ` dari ${p.limit}` : ''}</td>
        <td>${p.expiresAt ? esc(new Date(p.expiresAt + 'T00:00').toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })) : 'Tanpa batas'}</td>
        <td>${p.branch ? esc(branchName(p.branch)) : 'Semua cabang'}</td>
        <td><span class="state-pill" data-on="${state[0] === 'on'}">${state[1]}</span></td>
        <td class="r nowrap"><button class="btn small" type="button" data-promo-toggle="${esc(p.id)}">${p.active ? 'Nonaktifkan' : 'Aktifkan'}</button> <button class="btn small" type="button" data-promo-edit="${esc(p.id)}">Ubah</button> <button class="btn danger small" type="button" data-promo-del="${esc(p.id)}">Hapus</button></td></tr>`;
    }).join('')}</tbody></table>`;
  }
  async function loadPromos() {
    if (me().role !== 'owner') return;
    try { promos = await API('/promos'); renderPromos(); } catch (ex) { K.toast(ex.message, true); }
  }
  function syncPromoType() {
    const pct = $('#pm-type').value === 'percent';
    $('#pm-value-lbl').textContent = pct ? 'Besar potongan (%)' : 'Besar potongan (Rp)';
    $('#pm-value').max = pct ? 90 : 10000000;
    $('#pm-max-wrap').hidden = !pct;
  }
  function openPromo(p) {
    editing = p;
    $('#pm-title').textContent = p ? `Ubah kode ${p.code}` : 'Buat kode promo';
    $('#pm-code').value = p ? p.code : ''; $('#pm-code').readOnly = false;
    $('#pm-type').value = p ? p.type : 'percent';
    $('#pm-value').value = p ? p.value : '';
    $('#pm-max').value = p && p.maxDiscount ? p.maxDiscount : '';
    $('#pm-min').value = p && p.minSubtotal ? p.minSubtotal : '';
    $('#pm-limit').value = p ? p.limit : 0;
    $('#pm-exp').value = p ? p.expiresAt : '';
    $('#pm-note').value = p ? p.note : '';
    $('#pm-active').checked = p ? p.active : true;
    $('#pm-branch').innerHTML = '<option value="">Semua cabang</option>' + K.branches().map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
    $('#pm-branch').value = p ? p.branch : '';
    $('#pm-err').hidden = true;
    syncPromoType();
    if (!dlg().open) { dlg().showModal(); $('#pm-code').focus(); }
  }
  const num = id => { const v = $(id).value.trim(); return v === '' ? 0 : Number(v); };
  $('#promo-add').addEventListener('click', () => openPromo(null));
  $('#promo-list').addEventListener('click', async e => {
    if (e.target.closest('#promo-add-2')) return openPromo(null);
    const ed = e.target.closest('[data-promo-edit]'), tg = e.target.closest('[data-promo-toggle]'), dl = e.target.closest('[data-promo-del]');
    const find = id => promos.find(p => p.id === id);
    try {
      if (ed) openPromo(find(ed.dataset.promoEdit));
      else if (tg) {
        const p = find(tg.dataset.promoToggle);
        await API('/promos/' + encodeURIComponent(p.id), { method: 'PUT', body: { active: !p.active } });
        K.toast(p.active ? `${p.code} dinonaktifkan.` : `${p.code} diaktifkan.`); loadPromos();
      } else if (dl) {
        const p = find(dl.dataset.promoDel);
        if (!confirm(`Hapus kode ${p.code}? Pesanan yang sudah memakainya tidak berubah.`)) return;
        await API('/promos/' + encodeURIComponent(p.id), { method: 'DELETE' });
        K.toast(`${p.code} dihapus.`); loadPromos();
      }
    } catch (ex) { K.toast(ex.message, true); }
  });
  $('#pm-type').addEventListener('change', syncPromoType);
  $('#pm-code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  $('#pm-cancel').addEventListener('click', () => dlg().close());
  $('#promo-form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#pm-err'); err.hidden = true;
    const body = {
      code: $('#pm-code').value, type: $('#pm-type').value, value: num('#pm-value'), minSubtotal: num('#pm-min'),
      maxDiscount: $('#pm-type').value === 'percent' ? num('#pm-max') : 0, limit: num('#pm-limit'),
      expiresAt: $('#pm-exp').value, branch: $('#pm-branch').value, active: $('#pm-active').checked, note: $('#pm-note').value
    };
    try {
      if (editing) await API('/promos/' + encodeURIComponent(editing.id), { method: 'PUT', body });
      else await API('/promos', { method: 'POST', body });
      dlg().close(); K.toast(editing ? 'Kode promo disimpan.' : 'Kode promo dibuat.'); loadPromos();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });

  // ================= Penyambung =================
  document.addEventListener('click', e => { const d = e.target.closest('[data-call-done]'); if (d) doneCall(d.dataset.callDone); });
  window.addEventListener('admin:orders', () => {
    loadCalls();
    if (activeTab() === 'tables') renderTables();
    if (activeTab() === 'shift') loadShift(true);
  });
  window.addEventListener('admin:tab', e => {
    if (e.detail === 'tables') { renderTables(); loadCalls(); }
    else if (e.detail === 'shift') loadShift();
    else if (e.detail === 'promos') loadPromos();
  });
  window.addEventListener('admin:ready', () => { loadCalls(); });
  // Lama menunggu ("3 menit") ikut berjalan tanpa menunggu data baru.
  setInterval(() => { if (!document.hidden && onFloor() && K.me().role) { renderCalls(); if (activeTab() === 'tables') renderTables(); } }, 30000);
})();
