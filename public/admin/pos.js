// Pesan manual di kasir: pelanggan datang langsung, kasir memilih menu, lalu menerima tunai atau QRIS.
(() => {
  'use strict';
  const K = window.AdminKit;
  const { $, $$, esc, rp, API } = K;
  const CATS = [['all', 'Semua'], ['makanan', 'Makanan'], ['minuman', 'Minuman'], ['snack', 'Snack']];

  let offlineMode = false, ready = false, menu = [], cat = 'all', q = '', cart = [], branch = null, taxPercent = 0, pay = 'cash', busy = false;
  let promo = null, quoteSeq = 0, quoteTimer = null; // kode promo: { code, discount, sig } dari /api/quote
  let optM = null;

  const lineKey = (id, sel) => id + '|' + Object.entries(sel || {}).flatMap(([g, ids]) => ids.map(c => g + ':' + c)).sort().join(',');
  const picked = (m, sel) => (m.options || []).flatMap(g => (sel[g.id] || []).map(cid => ({ g, c: g.choices.find(x => x.id === cid) }))).filter(x => x.c);
  const unit = (m, sel) => m.price + picked(m, sel).reduce((a, x) => a + (x.c.price || 0), 0);
  const qtyOf = id => cart.filter(l => l.m.id === id).reduce((a, l) => a + l.qty, 0);
  const sub = () => cart.reduce((a, l) => a + unit(l.m, l.sel) * l.qty, 0);
  const disc = () => (promo ? Math.min(promo.discount, sub()) : 0);
  const tax = () => Math.round((sub() - disc()) * taxPercent / 100);
  let types = {};
  const fee = () => ($('#pos-type') && $('#pos-type').value === 'delivery' ? (types.freeAbove && sub() - disc() >= types.freeAbove ? 0 : (types.fee || 0)) : 0);
  const total = () => sub() - disc() + tax() + fee();
  const sig = () => branch + '#' + cart.map(l => l.key + 'x' + l.qty).join(',');
  function promoMsg(text, bad) { const m = $('#pos-promo-msg'); m.textContent = text || ''; m.hidden = !text; m.dataset.kind = bad ? 'bad' : 'ok'; }
  function paintPromo() { const on = !!promo; $('#pos-promo').readOnly = on; $('#pos-promo-apply').textContent = on ? 'Lepas' : 'Pakai'; if (on) $('#pos-promo').value = promo.code; }
  function dropPromo(msg) { promo = null; quoteSeq++; clearTimeout(quoteTimer); $('#pos-promo').value = ''; paintPromo(); promoMsg(msg || ''); renderCart(); }
  async function applyPromo(code, silent) {
    code = String(code || '').toUpperCase().replace(/\s+/g, '');
    if (!code) { promoMsg('Masukkan kodenya dulu.', true); return; }
    if (!cart.length) { promoMsg('Pilih menu dulu.', true); return; }
    const seq = ++quoteSeq, s = sig(), btn = $('#pos-promo-apply'); btn.disabled = true;
    try {
      const r = await fetch('/api/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ branch, promo: code, items: cart.map(l => ({ id: l.m.id, qty: l.qty, note: '', sel: l.sel })) }) });
      const d = await r.json().catch(() => ({}));
      if (seq !== quoteSeq) return;
      if (!r.ok) throw new Error(d.error || 'Kode tidak bisa dipakai.');
      const was = promo ? promo.discount : null;
      promo = { code: d.promo.code, discount: d.discount, sig: s }; paintPromo();
      if (!silent || was !== d.discount) promoMsg(`Kode ${d.promo.code} dipakai: hemat ${rp(d.discount)}.`);
    } catch (e) { if (seq !== quoteSeq) return; promo = null; paintPromo(); promoMsg(e.message, true); }
    finally { btn.disabled = false; }
    renderCart();
  }

  const isOffline = () => offlineMode || !navigator.onLine;
  const fmtAt = iso => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  function paintOffline() {
    const off = isOffline(), box = $('#pos-off');
    box.hidden = !off;
    if (off) box.textContent = 'Tidak ada koneksi. Kamu tetap bisa mencatat pesanan tunai; pesanan dikirim otomatis begitu internet kembali. QRIS dan kode promo butuh koneksi.';
    const qris = $('input[name="pos-pay"][value="qris"]');
    if (qris) { qris.disabled = off; if (off && pay === 'qris') { pay = 'cash'; $('input[name="pos-pay"][value="cash"]').checked = true; } }
    $('#pos-promo-apply').disabled = off;
    renderPay();
  }
  function paintQueue() {
    const list = window.PosQueue ? PosQueue.list() : [], box = $('#pos-queue');
    box.hidden = !list.length;
    if (!list.length) return;
    box.innerHTML = `<h2>Menunggu dikirim (${list.length})</h2><p class="muted">Pesanan ini sudah tercatat di perangkat ini dan akan masuk ke sistem saat internet ada.</p><ul class="offq">${list.map(x => `<li><span><b>${esc(x.meta.code || '')}</b> ${fmtAt(x.at)} · ${esc(x.meta.summary || '')} · ${rp(x.meta.total || 0)}${x.error ? `<small class="bad">Ditolak: ${esc(x.error)}</small>` : ''}</span>${x.error ? `<span class="acts"><button class="btn small" data-offq-retry="${esc(x.id)}">Coba lagi</button><button class="btn small danger" data-offq-drop="${esc(x.id)}">Buang</button></span>` : ''}</li>`).join('')}</ul><button class="btn small" type="button" id="offq-sync">Kirim sekarang</button>`;
  }
  window.addEventListener('online', () => { offlineMode = false; paintOffline(); load(); });
  window.addEventListener('offline', paintOffline);
  if (window.PosQueue) {
    PosQueue.onChange(paintQueue);
    window.addEventListener('offq:synced', e => { const d = e.detail; if (d.sent) K.toast(`${d.sent} pesanan offline sudah masuk ke sistem.`); if (d.failed) K.toast(`${d.failed} pesanan offline ditolak server. Lihat daftar di Pesan manual.`, true); K.loadOrders(); load(); });
  }
  $('#pos-queue').addEventListener('click', async e => {
    if (e.target.closest('#offq-sync')) { if (!navigator.onLine) return K.toast('Belum ada koneksi.', true); return PosQueue.sync(); }
    const r = e.target.closest('[data-offq-retry]'), d = e.target.closest('[data-offq-drop]');
    if (r) PosQueue.retry(r.dataset.offqRetry);
    if (d && confirm('Buang pesanan ini dari antrean? Pesanan tidak akan tercatat di sistem.')) PosQueue.discard(d.dataset.offqDrop);
  });

  function err(msg) { const e = $('#pos-err'); e.textContent = msg || ''; e.hidden = !msg; }

  function branches() {
    const me = K.me(), all = K.branches();
    return me.branch ? all.filter(b => b.id === me.branch.id) : all;
  }
  function pickBranch() {
    const list = branches(), sel = $('#pos-branch');
    $('#pos-branch-wrap').hidden = list.length < 2;
    sel.innerHTML = list.map(b => `<option value="${esc(b.code)}">${esc(b.name)}</option>`).join('');
    if (!branch || !list.some(b => b.code === branch)) branch = list[0] && list[0].code;
    sel.value = branch;
  }

  async function load() {
    pickBranch();
    if (!branch) { $('#pos-items').innerHTML = '<p class="muted">Belum ada cabang.</p>'; return; }
    try {
      const [m, cfg] = await Promise.all([fetch('/api/menu?cabang=' + encodeURIComponent(branch)).then(r => r.json()), fetch('/api/config').then(r => r.json())]);
      menu = m; taxPercent = Number(cfg.taxPercent) || 0; types = cfg.types || {};
      if (window.PosQueue) PosQueue.saveMenu(branch, { menu, taxPercent, types });
      offlineMode = false;
    } catch (e) {
      // Tanpa koneksi: pakai menu terakhir yang tersimpan di perangkat ini.
      const c = window.PosQueue && PosQueue.loadMenu(branch);
      if (!c || !c.menu) { $('#pos-items').innerHTML = '<p class="muted">Menu tidak dapat dimuat. Coba lagi.</p>'; return; }
      menu = c.menu; taxPercent = c.taxPercent || 0; types = c.types || {}; offlineMode = true;
    }
    paintOffline();
    // Buang baris yang menunya sudah habis atau melebihi sisa
    cart = cart.filter(l => { const m = menu.find(x => x.id === l.m.id); if (!m || !m.available) return false; l.m = m; return true; });
    render();
  }

  function renderCats() {
    $('#pos-cats').innerHTML = CATS.map(([id, label]) => `<button type="button" class="chip" role="tab" data-cat="${id}" aria-selected="${cat === id}">${label}</button>`).join('');
  }
  function renderItems() {
    const term = q.trim().toLowerCase();
    const list = menu.filter(m => (cat === 'all' || m.category === cat) && (!term || m.name.toLowerCase().includes(term)));
    $('#pos-items').innerHTML = list.length ? list.map(m => {
      const n = qtyOf(m.id), left = Number.isInteger(m.left) ? m.left : null;
      return `<button type="button" class="pos-item${n ? ' on' : ''}" data-add="${esc(m.id)}" ${m.available ? '' : 'disabled'}>
        <b>${esc(m.name)}</b>
        <span>${rp(m.price)}${m.options && m.options.length ? ' + pilihan' : ''}</span>
        <small>${!m.available ? 'Habis' : left !== null && left <= 5 ? `Sisa ${left}` : ''}${n ? `${!m.available || (left !== null && left <= 5) ? ' · ' : ''}${n} di pesanan` : ''}</small>
      </button>`;
    }).join('') : '<p class="muted">Tidak ada menu yang cocok.</p>';
  }
  function renderCart() {
    $('#pos-lines').innerHTML = cart.length ? cart.map(l => {
      const ps = picked(l.m, l.sel);
      return `<div class="pos-line">
        <div><b>${esc(l.m.name)}</b>${ps.length ? `<small>${esc(ps.map(x => x.c.name).join(', '))}</small>` : ''}${l.note ? `<small>Catatan: ${esc(l.note)}</small>` : ''}</div>
        <div class="pos-qty"><button type="button" data-dec="${esc(l.key)}" aria-label="Kurangi ${esc(l.m.name)}">−</button><span>${l.qty}</span><button type="button" data-inc="${esc(l.key)}" aria-label="Tambah ${esc(l.m.name)}">+</button></div>
        <span class="pos-price">${rp(unit(l.m, l.sel) * l.qty)}</span>
      </div>`;
    }).join('') : '<p class="muted">Pilih menu di sebelah kiri.</p>';
    if (!cart.length && promo) { promo = null; quoteSeq++; $('#pos-promo').value = ''; paintPromo(); promoMsg(''); }
    $('#pos-sum').innerHTML = `<div><dt>Subtotal</dt><dd>${rp(sub())}</dd></div>${disc() > 0 ? `<div class="disc"><dt>Diskon ${esc(promo.code)}</dt><dd>-${rp(disc())}</dd></div>` : ''}${taxPercent ? `<div><dt>Pajak ${taxPercent}%</dt><dd>${rp(tax())}</dd></div>` : ''}<div class="t"><dt>Total</dt><dd>${rp(total())}</dd></div>`;
    renderPay();
    if (promo && promo.sig !== sig()) { clearTimeout(quoteTimer); const c = promo.code; quoteTimer = setTimeout(() => applyPromo(c, true), 250); }
  }
  function renderPay() {
    const t = total(), cash = pay === 'cash';
    $('#pos-cash').hidden = !cash;
    const quick = [...new Set([t, Math.ceil(t / 10000) * 10000, Math.ceil(t / 50000) * 50000, Math.ceil(t / 100000) * 100000])].filter(v => v >= t && t > 0);
    $('#pos-quick').innerHTML = quick.map((v, i) => `<button type="button" class="chip" data-quick="${v}">${i === 0 ? 'Uang pas' : rp(v)}</button>`).join('');
    const raw = $('#pos-received').value.trim(), got = raw === '' ? t : Number(raw);
    const c = $('#pos-change');
    if (!cash || !cart.length) c.textContent = '';
    else if (got >= t) { c.textContent = got === t ? 'Uang pas, tanpa kembalian.' : `Kembalian ${rp(got - t)}`; c.className = 'pos-change ok'; }
    else { c.textContent = `Uang kurang ${rp(t - got)}`; c.className = 'pos-change bad'; }
    $('#pos-submit').disabled = busy || !cart.length || (cash && raw !== '' && got < t);
    $('#pos-submit').textContent = cash ? 'Terima tunai dan buat pesanan' : 'Buat pesanan QRIS';
  }
  function render() { renderCats(); renderItems(); renderCart(); }

  // ---- Menambah item ----
  function room(m, extra) {
    if (!Number.isInteger(m.left)) return Infinity;
    return m.left - qtyOf(m.id) - extra;
  }
  function addLine(m, sel, qty, note) {
    if (room(m, qty - 1) <= 0) { err(`Stok ${m.name} tinggal ${m.left} porsi dan semuanya sudah ada di pesanan.`); return; }
    err('');
    const key = lineKey(m.id, sel), l = cart.find(x => x.key === key);
    if (l) l.qty = Math.min(20, l.qty + qty); else cart.push({ key, m, sel, qty, note: note || '' });
    $('#pos-result').hidden = true;
    renderItems(); renderCart();
  }
  function openOpt(m) {
    optM = m;
    $('#pos-opt-title').textContent = m.name;
    $('#pos-opt-note').value = ''; $('#pos-opt-err').hidden = true;
    $('#pos-opt-groups').innerHTML = m.options.map(g => `
      <fieldset class="opt-group"><legend>${esc(g.name)}${g.required ? ' <small>wajib</small>' : ''}</legend>
        ${g.choices.map((c, i) => `<label><input type="${g.type === 'multi' ? 'checkbox' : 'radio'}" name="og-${esc(g.id)}" value="${esc(c.id)}" ${g.type === 'single' && g.required && i === 0 ? 'checked' : ''}> ${esc(c.name)}${c.price ? ` <span class="muted">+${rp(c.price)}</span>` : ''}</label>`).join('')}
      </fieldset>`).join('');
    $('#pos-opt').showModal();
  }
  $('#pos-opt-form').addEventListener('submit', e => {
    e.preventDefault();
    const sel = {};
    for (const g of optM.options) {
      const ids = $$(`input[name="og-${CSS.escape(g.id)}"]:checked`, $('#pos-opt')).map(i => i.value);
      if (g.required && !ids.length) { const er = $('#pos-opt-err'); er.textContent = `Pilih ${g.name.toLowerCase()} dulu.`; er.hidden = false; return; }
      if (g.type === 'single' && ids.length > 1) ids.length = 1;
      if (ids.length) sel[g.id] = ids;
    }
    $('#pos-opt').close();
    addLine(optM, sel, 1, $('#pos-opt-note').value.trim());
  });
  $('#pos-opt-cancel').addEventListener('click', () => $('#pos-opt').close());

  // ---- Interaksi ----
  $('#pos-cats').addEventListener('click', e => { const b = e.target.closest('[data-cat]'); if (b) { cat = b.dataset.cat; renderCats(); renderItems(); } });
  $('#pos-search').addEventListener('input', e => { q = e.target.value; renderItems(); });
  $('#pos-items').addEventListener('click', e => {
    const b = e.target.closest('[data-add]'); if (!b) return;
    const m = menu.find(x => x.id === b.dataset.add);
    if (m && m.available) (m.options && m.options.length ? openOpt(m) : addLine(m, {}, 1, ''));
  });
  $('#pos-lines').addEventListener('click', e => {
    const inc = e.target.closest('[data-inc]'), dec = e.target.closest('[data-dec]');
    const l = cart.find(x => x.key === (inc || dec || {}).dataset?.[inc ? 'inc' : 'dec']);
    if (!l) return;
    if (inc) { if (room(l.m, 0) <= 0) return err(`Stok ${l.m.name} tinggal ${l.m.left} porsi.`); l.qty = Math.min(20, l.qty + 1); }
    else { l.qty -= 1; if (l.qty <= 0) cart = cart.filter(x => x !== l); }
    err(''); renderItems(); renderCart();
  });
  $$('input[name="pos-pay"]').forEach(r => r.addEventListener('change', () => { pay = r.value; renderPay(); }));
  $('#pos-received').addEventListener('input', renderPay);
  $('#pos-quick').addEventListener('click', e => { const b = e.target.closest('[data-quick]'); if (b) { $('#pos-received').value = b.dataset.quick; renderPay(); } });
  $('#pos-branch').addEventListener('change', e => { branch = e.target.value; cart = []; dropPromo(); load(); });
  $('#pos-promo-apply').addEventListener('click', () => (promo ? dropPromo() : applyPromo($('#pos-promo').value)));
  $('#pos-promo').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (!promo) applyPromo(e.target.value); } });
  $('#pos-promo').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/\s+/g, ''); promoMsg(''); });

  function reset() {
    cart = []; $('#pos-addr').value = $('#pos-phone').value = ''; $('#pos-name').value = $('#pos-table').value = $('#pos-received').value = ''; err('');
    promo = null; quoteSeq++; $('#pos-promo').value = ''; paintPromo(); promoMsg('');
    render();
  }
  $('#pos-submit').addEventListener('click', async () => {
    if (busy || !cart.length) return;
    busy = true; renderPay(); err('');
    const cash = pay === 'cash', raw = $('#pos-received').value.trim();
    const body = {
      branch, payment: pay, promo: promo ? promo.code : '', ...(cash && raw !== '' ? { cashReceived: Number(raw) } : {}),
      type: $('#pos-type').value,
      customer: { name: $('#pos-name').value.trim(), table: $('#pos-table').value.trim(), address: $('#pos-addr').value.trim(), phone: $('#pos-phone').value.trim() },
      items: cart.map(l => ({ id: l.m.id, qty: l.qty, note: l.note, sel: l.sel }))
    };
    // Catat di perangkat bila tidak ada koneksi (hanya tunai, tanpa promo).
    const queueIt = () => {
      const t = total(), got = raw === '' ? t : Number(raw);
      const code = 'OFF-' + String((PosQueue.list().length + 1)).padStart(2, '0');
      PosQueue.add({ ...body, promo: '', expectedTotal: t, offlineBy: K.me().name }, { code, total: t, summary: cart.map(l => `${l.qty}× ${l.m.name}`).join(', ').slice(0, 80) });
      const box = $('#pos-result');
      box.innerHTML = `<strong>Tersimpan offline (${esc(code)}).</strong><p>${got > t ? `Kembalian ${rp(got - t)}. ` : ''}Pesanan dikirim ke dapur otomatis begitu internet kembali.</p><button class="btn small" type="button" id="pos-new">Pesanan baru</button>`;
      box.hidden = false; reset(); K.toast('Pesanan disimpan di perangkat ini.');
    };
    if (window.PosQueue && isOffline()) {
      if (!cash) { err('Saat offline hanya bisa tunai.'); busy = false; renderPay(); return; }
      if (promo) dropPromo();
      queueIt(); busy = false; renderPay(); return;
    }
    try {
      const o = await API('/orders', { method: 'POST', body });
      const code = o.id.slice(-6);
      const box = $('#pos-result');
      box.innerHTML = cash
        ? `<strong>Lunas, pesanan ${esc(code)} masuk ke dapur.</strong><p>${o.change ? `Kembalian ${rp(o.change)}` : 'Uang pas, tanpa kembalian.'}</p><button class="btn small" type="button" id="pos-new">Pesanan baru</button>`
        : `<strong>Pesanan ${esc(code)} menunggu pembayaran QRIS.</strong><p>Tunjukkan QR ke pelanggan, lalu konfirmasi di tab Pesanan setelah uangnya masuk.</p><a class="btn small" href="/bayar.html?o=${encodeURIComponent(o.id)}" target="_blank" rel="noopener">Buka halaman bayar</a> <button class="btn small" type="button" id="pos-new">Pesanan baru</button>`;
      box.hidden = false;
      reset(); K.loadOrders(); load();
      K.toast(cash ? 'Pesanan tunai tercatat.' : 'Pesanan QRIS dibuat.');
    } catch (ex) {
      if (window.PosQueue && PosQueue.isNet(ex) && cash) { offlineMode = true; paintOffline(); queueIt(); }
      else err(ex.message);
      load();
    }
    finally { busy = false; renderPay(); }
  });
  $('#pos-result').addEventListener('click', e => { if (e.target.closest('#pos-new')) { $('#pos-result').hidden = true; $('#pos-search').focus(); } });

  window.addEventListener('admin:tab', e => { if (e.detail === 'manual') { if (!ready) { ready = true; render(); } load(); paintQueue(); } });
  window.addEventListener('admin:ready', paintQueue);
})();

(function () { var t = document.getElementById('pos-type'); if (t) t.addEventListener('change', function () { document.getElementById('pos-addr-wrap').hidden = t.value !== 'delivery'; document.querySelectorAll('#pos-received').forEach(function (i) { i.dispatchEvent(new Event('input')); }); }); })();
