(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const rp = n => 'Rp' + Number(n).toLocaleString('id-ID');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CATS = [
    { id: 'all', label: 'Semua', icon: '🍽️' },
    { id: 'makanan', label: 'Makanan', icon: '🍛' },
    { id: 'minuman', label: 'Minuman', icon: '🧋' },
    { id: 'snack', label: 'Snack', icon: '🍟' }
  ];
  const mq = window.matchMedia('(max-width: 1099px)');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Animasi kecil saat angka berubah (hanya transform, murah untuk GPU)
  function bump(el) {
    if (!el || reduceMotion) return;
    el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
  }

  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* abaikan */ } }
  };

  let config = null;
  let menu = [];
  let cart = store.get('ws_cart2', []); // [{ k, id, sel:{grup:[pilihan]}, qty, note }]
  try { localStorage.removeItem('ws_cart'); } catch { /* abaikan */ }
  let fav = store.get('ws_fav', []);
  let branch = null; // cabang toko yang dipilih pengunjung
  let lastAdded = null; // id menu yang baru masuk keranjang (untuk animasi)
  let promo = null; // kode promo yang dipakai: { code, label, discount, sig } dari /api/quote
  let quoteSeq = 0, quoteTimer = null;
  const view = { cat: 'all', tab: 'all', q: '', sort: 'default' };

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || 'Terjadi kesalahan. Coba lagi.'); e.data = data; throw e; }
    return data;
  }

  let toastTimer;
  function toast(msg, kind) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast on' + (kind === 'bad' ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), 4200);
  }

  const menuById = id => menu.find(m => m.id === id);
  const saveCart = () => store.set('ws_cart2', cart);
  const lineKey = (id, sel) => id + '|' + Object.entries(sel || {}).flatMap(([g, ids]) => ids.map(c => g + ':' + c)).sort().join(',');
  const qtyOf = id => cart.filter(l => l.id === id).reduce((a, l) => a + l.qty, 0);
  const hasOpts = m => !!(m.options && m.options.length);
  // Pilihan yang dipilih menjadi daftar { group, name, price } sesuai data menu terbaru
  function picks(m, sel) {
    const out = [];
    for (const g of m.options || []) for (const cid of (sel && sel[g.id]) || []) { const c = g.choices.find(x => x.id === cid); if (c) out.push({ group: g.name, name: c.name, price: c.price }); }
    return out;
  }
  const unitPrice = (m, sel) => m.price + picks(m, sel).reduce((a, p) => a + p.price, 0);
  // Pilihan lama yang sudah tidak ada di menu membuat baris tidak valid
  function selValid(m, sel) {
    const gs = m.options || [];
    for (const g of gs) {
      const ids = (sel && sel[g.id]) || [];
      if (g.required && !ids.length) return false;
      if (g.type === 'single' && ids.length > 1) return false;
      if (ids.some(c => !g.choices.some(x => x.id === c))) return false;
    }
    return Object.keys(sel || {}).every(g => gs.some(x => x.id === g));
  }
  const saveFav = () => store.set('ws_fav', fav);

  // Menjaga fokus keyboard saat elemen dirender ulang
  function keepFocus(fn) {
    const a = document.activeElement;
    let sel = null;
    if (a && a.dataset) {
      for (const k of ['add', 'dec', 'fav', 'linc', 'ldec']) {
        if (k in a.dataset) {
          const box = a.closest('.dish, .inv-item');
          if (box) sel = { box: box.classList.contains('dish') ? '.dish' : '.inv-item', id: a.dataset[k], k };
        }
      }
    }
    fn();
    if (sel) {
      const box = document.querySelector(`${sel.box}[data-id="${CSS.escape(sel.id)}"]`);
      const el = box && (box.querySelector(`[data-${sel.k}]`) || box.querySelector('[data-add]'));
      if (el) el.focus();
    }
  }

  // ---------- Config & cabang ----------
  const branchOpen = b => !!(config.open && b && b.open);

  function renderConfig() {
    document.title = `${config.name} | Pesan dari meja`;
    $('#brand-name').textContent = config.name;
    $('#foot-name').textContent = `${config.name} © ${new Date().getFullYear()}`;
    if (config.tagline) $('#banner-tagline').textContent = config.tagline;
    if (!config.payment.ready) {
      const n = $('#geo-notice');
      n.className = 'notice bad';
      n.textContent = 'Pembayaran QRIS belum diatur oleh restoran, jadi pesanan belum bisa dibuat.';
    }
    const last = store.get('ws_last', null);
    if (last) { const a = $('#nav-order'); a.href = '/bayar.html?o=' + encodeURIComponent(last); a.hidden = false; }
    renderBranch();
  }

  // Isi bagian yang bergantung pada cabang terpilih
  function renderBranch() {
    const many = config.branches.length > 1;
    const b = branch;
    $('#branch-chip-txt').textContent = b ? b.name : 'Pilih cabang';
    $('#branch-chip').dataset.state = !b ? 'idle' : branchOpen(b) ? 'ok' : 'bad';
    $('#bc-name').textContent = b ? b.name : 'Belum memilih cabang';
    $('#bc-address').textContent = b ? (b.address || 'Alamat belum diisi') : 'Pilih cabang supaya pesananmu sampai ke tempat yang tepat.';
    $('#bc-hours').textContent = b ? (b.hours || '') : '';
    const pill = $('#bc-open');
    pill.hidden = !b; pill.textContent = branchOpen(b) ? 'Buka' : 'Tutup'; pill.dataset.open = branchOpen(b) ? '1' : '0';
    $('#branch-change').hidden = !(b && many);
    $('#branch-pick').hidden = !!b || !many;
    $('#banner-open').textContent = !b ? 'Pilih cabang' : branchOpen(b) ? 'Buka' : 'Tutup';
    $('#banner-open').dataset.open = branchOpen(b) ? '1' : '0';
    $('#banner-hours').textContent = (b && b.hours) || config.hours || 'Belum diisi';
    $('#info-address').textContent = (b && b.address) || config.address || 'Belum diisi';
    $('#info-hours').textContent = (b && b.hours) || config.hours || 'Belum diisi';
    $('#info-branch').textContent = b ? b.name : 'Belum dipilih';
    const q = encodeURIComponent((b && b.address) || config.address || config.name);
    $('#map-link').href = `https://www.google.com/maps/search/?api=1&query=${q}`;
    $('#closed').hidden = !b || branchOpen(b);
    $('#closed').textContent = !config.open ? 'Restoran sedang tutup. Pemesanan dibuka kembali saat jam buka.' : `${b ? b.name : 'Cabang ini'} sedang tutup. Pilih cabang lain atau coba lagi nanti.`;
    renderCart();
  }

  // Nomor meja dari QR di meja: terisi otomatis dan tampil di pesanan.
  function applyTable() {
    let t = '';
    try { t = sessionStorage.getItem('ws_meja') || ''; } catch { /* abaikan */ }
    if (!t) return;
    const f = $('#f-table');
    f.value = t; f.readOnly = false;
  }

  function selectBranch(code, notify) {
    const b = config.branches.find(x => x.code === code);
    if (!b) return false;
    branch = b; store.set('ws_branch', b.code);
    renderBranch();
    loadMenu().then(() => { if (notify) toast(`Cabang dipilih: ${b.name}.`); });
    return true;
  }

  function openBranchDialog() {
    $('#bd-list').innerHTML = config.branches.map(b => `
      <button type="button" class="bd-opt" data-branch="${esc(b.code)}" aria-current="${branch && branch.code === b.code}">
        <b>${esc(b.name)}</b>
        <small>${esc(b.address || '')}${b.hours ? ` · ${esc(b.hours)}` : ''}</small>
        ${branchOpen(b) ? '' : '<small class="closed">Sedang tutup</small>'}
      </button>`).join('');
    const d = $('#branch-dialog');
    if (!d.open) { d.showModal(); $('#bd-title').focus(); }
  }

  // ---------- Menu ----------
  function renderCats() {
    $('#cats').innerHTML = CATS
      .filter(c => c.id === 'all' || menu.some(m => m.category === c.id))
      .map((c, i) => {
        const n = c.id === 'all' ? menu.length : menu.filter(m => m.category === c.id).length;
        return `<button type="button" class="cat" style="--i:${i}" data-cat="${c.id}" aria-pressed="${view.cat === c.id}">
          <span class="ico" aria-hidden="true">${c.icon}</span>${c.label}<small>${n}</small></button>`;
      }).join('');
  }

  function visibleMenu() {
    const q = view.q.trim().toLowerCase();
    let list = menu.filter(m =>
      (view.cat === 'all' || m.category === view.cat) &&
      (view.tab === 'all' || fav.includes(m.id)) &&
      (!q || m.name.toLowerCase().includes(q) || (m.desc || '').toLowerCase().includes(q)));
    if (view.sort === 'default' && view.cat === 'all') {
      const order = id => { const i = CATS.findIndex(c => c.id === id); return i < 0 ? 99 : i; };
      list = list.map((m, i) => [m, i]).sort((a, b) => order(a[0].category) - order(b[0].category) || a[1] - b[1]).map(x => x[0]);
    }
    if (view.sort === 'price-asc') list = [...list].sort((a, b) => a.price - b.price);
    else if (view.sort === 'price-desc') list = [...list].sort((a, b) => b.price - a.price);
    else if (view.sort === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name, 'id'));
    return list;
  }

  // Ilustrasi garis untuk empty state: mangkuk beruap di atas alas
  const ART = '<svg class="art" viewBox="0 0 104 80" aria-hidden="true"><ellipse class="fill" cx="52" cy="70" rx="40" ry="5"/><path d="M20 44h64a32 28 0 0 1-64 0z"/><path d="M36 74h32"/><path class="soft" d="M40 34c-4-5 4-8 0-13M52 34c-4-5 4-8 0-13M64 34c-4-5 4-8 0-13"/></svg>';

  const heart = on => `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="${on ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7C19.5 15.9 12 20.5 12 20.5z"/></svg>`;
  const pic = m => (m.imageUrl && /^(https?:\/\/|\/api\/media\/)/i.test(m.imageUrl)) ? `<img src="${esc(m.imageUrl)}" alt="" loading="lazy" decoding="async">` : `<span class="emo ph" title="Foto belum diunggah">${esc(String(m.name||'?').trim().charAt(0).toUpperCase())}</span>`;

  function dishControl(m, q) {
    if (!m.available) return `<span class="soldout-tag">${m.soldToday ? 'Habis hari ini' : m.hours ? 'Belum tersedia' : 'Habis'}</span>`;
    if (hasOpts(m)) return `<button class="btn-main" type="button" data-pick="${esc(m.id)}" aria-label="Pilih ${esc(m.name)}">${q ? q + ' · ' : ''}Pilih</button>`;
    if (!q) return `<button class="btn-main" type="button" data-add="${esc(m.id)}" aria-label="Tambah ${esc(m.name)}">Tambah</button>`;
    return `<div class="stepper"><button type="button" data-dec="${esc(m.id)}" aria-label="Kurangi ${esc(m.name)}">−</button><span aria-live="polite">${q}</span><button type="button" data-add="${esc(m.id)}" aria-label="Tambah ${esc(m.name)}">+</button></div>`;
  }

  function dishHTML(m, o = {}) {
    const q = qtyOf(m.id);
    const isFav = fav.includes(m.id);
    return `<article class="dish${q ? ' selected' : ''}${m.available ? '' : ' soldout'}${o.enter ? ' in' : ''}${o.pop ? ' pop' : ''}"${o.enter ? ` style="--i:${Math.min(o.i || 0, 8)}"` : ''} data-id="${esc(m.id)}">
      <div class="dish-img" data-cat="${esc(m.category)}">${pic(m)}<span class="tick" aria-hidden="true">${q ? '✓' : ''}</span></div>
      <h3 class="dish-name">${esc(m.name)}</h3>
      <p class="dish-desc">${esc(m.desc || '')}</p>
      <div class="dish-price">${m.promoPrice ? `<s class="was">${rp(m.basePrice)}</s> ` : ''}${rp(m.price)}${m.hours ? `<small class="dish-hours">${esc(m.hours)}</small>` : ''}${m.available && Number.isInteger(m.left) && m.left <= 5 ? `<small class="dish-left">Sisa ${m.left}</small>` : ""}</div>
      <div class="dish-act">
        <button class="btn-soft" type="button" data-fav="${esc(m.id)}" aria-pressed="${isFav}" aria-label="${isFav ? 'Hapus' : 'Tambahkan'} ${esc(m.name)} ${isFav ? 'dari' : 'ke'} favorit">${heart(isFav)}<span class="t">Favorit</span></button>
        ${dishControl(m, q)}
      </div>
    </article>`;
  }

  function renderMenu(anim = true) {
    const root = $('#menu-root');
    root.removeAttribute('aria-busy');
    const list = visibleMenu();
    if (!list.length) {
      const msg = view.q ? [`Menu tidak ditemukan`, `Tidak ada hasil untuk “${esc(view.q)}”. Coba kata lain.`, 'clear', 'Hapus pencarian']
        : view.tab === 'fav' ? ['Belum ada favorit', 'Tekan tombol hati pada menu yang kamu suka, nanti muncul di sini.', 'all', 'Lihat semua menu']
          : ['Menu belum tersedia', 'Pemilik restoran belum menambahkan menu di kategori ini.', 'all', 'Lihat semua menu'];
      root.innerHTML = `<div class="cards-empty">${ART}<strong>${msg[0]}</strong><span>${msg[1]}</span><button class="btn alt" style="margin-top:14px" type="button" data-reset="${msg[2]}">${msg[3]}</button></div>`;
    } else {
      const grouped = view.cat === 'all' && view.sort === 'default' && !view.q.trim();
      let prev = null;
      root.innerHTML = list.map((m, i) => {
        let h = '';
        if (grouped && m.category !== prev) {
          const c = CATS.find(c => c.id === m.category);
          h = `<h3 class="grp"><span>${esc(c ? c.label : m.category)}</span></h3>`;
        }
        prev = m.category;
        return h + dishHTML(m, { enter: anim && !reduceMotion, i });
      }).join('');
    }
    $('#fav-count').textContent = fav.length ? `(${fav.length})` : '';
  }

  function refreshDish(id, o) {
    const card = document.querySelector(`.dish[data-id="${CSS.escape(id)}"]`);
    const m = menuById(id);
    if (card && m) card.outerHTML = dishHTML(m, o);
  }

  // Gambar kecil "terbang" dari menu ke pesanan. Hanya transform dan opacity, dan dilewati bila gerak dikurangi.
  function fly(btn) {
    if (reduceMotion || !btn.animate || btn.closest('.invoice')) return;
    const card = btn.closest('.dish'); if (!card) return;
    const src = card.querySelector('.dish-img'); if (!src) return;
    const target = $('#mobile-bar') && $('#mobile-bar').offsetParent ? $('#mobile-bar') : $('.invoice .inv-head h2');
    if (!target) return;
    const a = src.getBoundingClientRect(), b = target.getBoundingClientRect();
    if (!a.width || !b.width) return;
    const ghost = src.cloneNode(true);
    Object.assign(ghost.style, { position: 'fixed', left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px', margin: 0, zIndex: 90, pointerEvents: 'none', transformOrigin: '0 0' });
    document.body.appendChild(ghost);
    const dx = b.left + Math.min(40, b.width / 2) - a.left - 14, dy = b.top + b.height / 2 - a.top - 14, k = 28 / a.width;
    ghost.animate([
      { transform: 'translate(0,0) scale(1)', opacity: 0.95 },
      { transform: `translate(${dx}px, ${dy}px) scale(${k})`, opacity: 0.25 }
    ], { duration: 520, easing: 'cubic-bezier(.5,0,.2,1)' }).onfinish = () => {
      ghost.remove();
      target.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
    };
  }

  // Ubah jumlah satu baris pesanan (menu + pilihannya). Baris baru dibuat bila belum ada.
  function setLine(id, sel, qty, note) {
    const m = menuById(id);
    if (!m || !m.available) return;
    const k = lineKey(id, sel);
    let l = cart.find(x => x.k === k);
    const prev = l ? l.qty : 0;
    qty = Math.max(0, Math.min(20, qty));
    // Batasi sesuai sisa porsi di cabang ini (menu yang sama berbagi satu sisa).
    if (Number.isInteger(m.left)) {
      const room = m.left - (qtyOf(id) - prev);
      if (qty > room) { qty = Math.max(0, room); toast(room > 0 ? `Stok ${m.name} tinggal ${m.left} porsi.` : `${m.name} sudah habis.`, 'bad'); }
    }
    if (qty === 0) cart = cart.filter(x => x.k !== k);
    else if (l) l.qty = qty;
    else cart.push({ k, id, sel: sel || {}, qty, note: note || '' });
    saveCart();
    const first = qtyOf(id) > 0 && prev === 0 && !cart.some(x => x.id === id && x.k !== k);
    if (first) lastAdded = k;
    keepFocus(() => { refreshDish(id, { pop: first }); renderCart(); });
    if (qty > prev) { bump($('#cart-count')); bump($('#mb-total')); }
  }
  const setQty = (id, qty) => setLine(id, {}, qty);
  const bumpLine = (k, d) => { const l = cart.find(x => x.k === k); if (l) setLine(l.id, l.sel, l.qty + d); };

  // ---------- Pilihan menu (level pedas, tambahan, ukuran) ----------
  let opt = null; // { m, sel: {grup: [pilihan]}, qty }
  function openOptions(id) {
    const m = menuById(id);
    if (!m || !m.available) return;
    if (Number.isInteger(m.left) && m.left - qtyOf(id) <= 0) { toast(`Stok ${m.name} tinggal ${m.left} porsi dan semuanya sudah ada di pesananmu.`, 'bad'); return; }
    opt = { m, sel: {}, qty: 1 };
    for (const g of m.options) if (g.type === 'single' && g.required) opt.sel[g.id] = [g.choices[0].id];
    $('#od-title').textContent = m.name;
    $('#od-desc').textContent = m.desc || '';
    $('#od-groups').innerHTML = m.options.map(g => `
      <fieldset class="od-group"><legend>${esc(g.name)}<small>${g.type === 'multi' ? (g.required ? 'Pilih minimal satu' : 'Boleh lebih dari satu') : (g.required ? 'Pilih satu' : 'Opsional')}</small></legend>
        ${g.choices.map(c => `<label class="od-opt"><input type="${g.type === 'multi' ? 'checkbox' : 'radio'}" name="g-${esc(g.id)}" value="${esc(c.id)}" data-g="${esc(g.id)}"${(opt.sel[g.id] || []).includes(c.id) ? ' checked' : ''}><span>${esc(c.name)}</span>${c.price ? `<em>+${rp(c.price)}</em>` : ''}</label>`).join('')}
      </fieldset>`).join('');
    $('#od-err').hidden = true;
    updateOpt();
    const d = $('#opt-dialog');
    if (!d.open) { d.showModal(); $('#od-title').focus(); d.scrollTop = 0; }
  }
  function updateOpt() {
    $('#od-qty').textContent = opt.qty;
    $('#od-add').textContent = `Tambah · ${rp(unitPrice(opt.m, opt.sel) * opt.qty)}`;
  }
  function submitOpt(e) {
    e.preventDefault();
    const missing = opt.m.options.find(g => g.required && !(opt.sel[g.id] || []).length);
    if (missing) { const er = $('#od-err'); er.textContent = `Pilih ${missing.name.toLowerCase()} dulu.`; er.hidden = false; return; }
    const sel = {};
    for (const [g, ids] of Object.entries(opt.sel)) if (ids.length) sel[g] = [...ids].sort();
    const cur = cart.find(x => x.k === lineKey(opt.m.id, sel));
    $('#opt-dialog').close();
    setLine(opt.m.id, sel, (cur ? cur.qty : 0) + opt.qty);
    toast(`${opt.m.name} masuk ke pesanan.`);
  }

  function toggleFav(id) {
    fav = fav.includes(id) ? fav.filter(x => x !== id) : [...fav, id];
    saveFav();
    keepFocus(() => { if (view.tab === 'fav') renderMenu(); else { refreshDish(id); $('#fav-count').textContent = fav.length ? `(${fav.length})` : ''; } });
  }

  // ---------- Panel pesanan ----------
  function cartLines() {
    return cart.map(l => ({ ...l, m: menuById(l.id) })).filter(l => l.m && l.m.available && l.qty > 0 && selValid(l.m, l.sel));
  }

  // Cara menerima pesanan: makan di tempat, ambil sendiri, atau diantar.
  let otype = 'dine';
  function applyType() {
    const tc = (config && config.types) || {};
    const avail = { dine: true, pickup: !!tc.pickup, delivery: !!tc.delivery };
    if (!avail[otype]) otype = 'dine';
    $('#otype').hidden = !(avail.pickup || avail.delivery);
    $('#ot-pickup').hidden = !avail.pickup; $('#ot-delivery').hidden = !avail.delivery;
    const r = $(`input[name=otype][value=${otype}]`); if (r) r.checked = true;
    $('#f-table-wrap').hidden = otype !== 'dine';
    $('#f-addr-wrap').hidden = otype !== 'delivery';
    $('#f-phone-lbl').textContent = otype === 'delivery' ? 'No. HP (wajib, untuk kurir)' : 'No. HP (opsional)';
    const n = $('#ot-note'), parts = [];
    if (otype === 'delivery') {
      if (tc.fee) parts.push(`Ongkos kirim ${rp(tc.fee)}${tc.freeAbove ? `, gratis untuk belanja mulai ${rp(tc.freeAbove)}` : ''}.`);
      if (tc.min) parts.push(`Minimal pesanan ${rp(tc.min)}.`);
      if (tc.note) parts.push(tc.note);
    } else if (otype === 'pickup') parts.push('Ambil di kasir saat pesananmu siap. Kami beri tahu lewat halaman status.');
    n.textContent = parts.join(' '); n.hidden = !parts.length;
  }
  document.addEventListener('change', e => {
    if (!e.target.matches || !e.target.matches('input[name=otype]')) return;
    otype = e.target.value; store.set('ws_otype', otype); applyType(); renderCart(); if (promo) applyPromo(promo.code, true);
  });

  function totals() {
    const lines = cartLines();
    const subtotal = lines.reduce((a, l) => a + unitPrice(l.m, l.sel) * l.qty, 0);
    // Potongan dihitung server (/api/quote); pajak dihitung dari subtotal setelah potongan, sama seperti di server.
    const discount = promo ? Math.min(promo.discount, subtotal) : 0;
    const tax = Math.round(((subtotal - discount) * config.taxPercent) / 100);
    const tc = config.types || {};
    const fee = otype === 'delivery' ? (tc.freeAbove && subtotal - discount >= tc.freeAbove ? 0 : (tc.fee || 0)) : 0;
    return { subtotal, discount, tax, fee, total: subtotal - discount + tax + fee, count: lines.reduce((a, l) => a + l.qty, 0) };
  }

  // ---------- Kode promo ----------
  const cartSig = () => (branch ? branch.code : '') + '#' + cartLines().map(l => l.k + 'x' + l.qty).join(',');
  const quoteItems = () => cartLines().map(l => ({ id: l.m.id, qty: l.qty, note: '', sel: l.sel }));
  function promoMsg(text, bad) {
    const m = $('#promo-msg');
    m.textContent = text || ''; m.hidden = !text; m.dataset.kind = bad ? 'bad' : 'ok';
  }
  function paintPromo() {
    const on = !!promo, inp = $('#f-promo'), btn = $('#promo-apply');
    inp.readOnly = on; btn.textContent = on ? 'Lepas' : 'Pakai'; btn.dataset.state = on ? 'on' : 'off';
    if (on) inp.value = promo.code;
  }
  function clearPromo(msg) {
    promo = null; quoteSeq++; clearTimeout(quoteTimer);
    $('#f-promo').value = ''; paintPromo(); promoMsg(msg || ''); renderCart();
  }
  // silent: hitung ulang diam-diam karena isi keranjang berubah.
  async function applyPromo(code, silent) {
    code = String(code || '').toUpperCase().replace(/\s+/g, '');
    if (!code) { promoMsg('Masukkan kodenya dulu.', true); return $('#f-promo').focus(); }
    if (!branch) return promoMsg('Pilih cabang dulu sebelum memakai kode.', true);
    if (!cartLines().length) return;
    const seq = ++quoteSeq, sig = cartSig();
    const btn = $('#promo-apply'); btn.disabled = true;
    try {
      const q = await api('/api/quote', { method: 'POST', body: { items: quoteItems(), branch: branch.code, promo: code, type: otype } });
      if (seq !== quoteSeq) return;
      const was = promo ? promo.discount : null;
      promo = { code: q.promo.code, label: q.promo.label, discount: q.discount, sig };
      paintPromo();
      if (!silent || was !== q.discount) promoMsg(`Kode ${q.promo.code} dipakai: hemat ${rp(q.discount)}.`);
    } catch (e) {
      if (seq !== quoteSeq) return;
      promo = null; paintPromo(); promoMsg(e.message, true);
    } finally { btn.disabled = false; }
    renderCart();
  }

  function renderCart() {
    const lines = cartLines();
    const t = totals();
    const has = lines.length > 0;
    $('#cart-count').textContent = t.count;
    $('#cart-form').hidden = !has;
    $('#cart-foot').hidden = !has;
    $('#pay-btn').disabled = !config.payment.ready;
    $('#mobile-bar').hidden = !has;
    $('#mb-count').textContent = t.count;
    $('#mb-total').textContent = rp(t.total);

    const items = $('#cart-items');
    const added = lastAdded; lastAdded = null;
    if (!has) {
      if (promo) { promo = null; quoteSeq++; $('#f-promo').value = ''; paintPromo(); promoMsg(''); }
      const re = lastOrder();
      const cats = CATS.filter(c => c.id !== 'all' && menu.some(m => m.category === c.id && m.available));
      items.innerHTML = `<div class="inv-empty">${ART}<strong>Meja ini belum memesan</strong>
        <p>Pilih menu, lalu pesananmu muncul di sini lengkap dengan total bayar.</p>
        ${re ? `<button type="button" class="btn alt block" data-reorder>Pesan lagi seperti terakhir<small class="re-n"> (${re} menu)</small></button>` : ''}
        <div class="inv-cta">${cats.map(c => `<button type="button" data-goto="${c.id}"><span class="emo-lbl"><span aria-hidden="true">${c.icon}</span>Lihat ${c.label.toLowerCase()}</span><span class="go">${menu.filter(m => m.category === c.id && m.available).length} menu</span></button>`).join('')}</div></div>`;
      return;
    }
    items.innerHTML = lines.map(l => {
      const ps = picks(l.m, l.sel);
      return `
      <div class="inv-item${l.k === added ? ' new' : ''}" data-id="${esc(l.k)}">
        <div class="thumb" data-cat="${esc(l.m.category)}" aria-hidden="true">${pic(l.m)}</div>
        <div class="inv-info"><b>${esc(l.m.name)}</b>${ps.length ? `<span class="inv-opts">${esc(ps.map(p => p.name).join(', '))}</span>` : ''}<span>${rp(unitPrice(l.m, l.sel) * l.qty)}</span></div>
        <div class="stepper"><button type="button" data-ldec="${esc(l.k)}" aria-label="Kurangi ${esc(l.m.name)}">−</button><span>${l.qty}</span><button type="button" data-linc="${esc(l.k)}" aria-label="Tambah ${esc(l.m.name)}">+</button></div>
        <input class="note" type="text" maxlength="100" placeholder="Catatan, mis. tanpa bawang" value="${esc(l.note || '')}" data-note="${esc(l.k)}" aria-label="Catatan untuk ${esc(l.m.name)}">
      </div>`;
    }).join('');

    $('#sum-sub').textContent = rp(t.subtotal);
    $('#sum-disc-row').hidden = !(t.discount > 0);
    $('#sum-disc-lbl').textContent = promo ? `Diskon ${promo.code}` : 'Diskon';
    $('#sum-disc').textContent = '-' + rp(t.discount);
    $('#sum-fee-row').hidden = !(t.fee > 0);
    $('#sum-fee').textContent = rp(t.fee);
    $('#sum-tax-row').hidden = !(config.taxPercent > 0);
    $('#sum-tax-lbl').textContent = `Pajak ${config.taxPercent}%`;
    $('#sum-tax').textContent = rp(t.tax);
    $('#sum-total').textContent = rp(t.total);
    $('#pay-btn').textContent = `Pesan sekarang · ${rp(t.total)}`;
    // Isi keranjang berubah: hitung ulang potongan di server (ditunda sebentar agar tidak berondong).
    if (promo && promo.sig !== cartSig()) { clearTimeout(quoteTimer); const c = promo.code; quoteTimer = setTimeout(() => applyPromo(c, true), 250); }
  }

  // ---------- Pesan ulang ----------
  // Jumlah menu dari pesanan terakhir yang masih bisa dipesan sekarang (0 bila tidak ada).
  function lastOrder() {
    const r = WSAssist.loadReorder();
    return r ? r.items.filter(it => { const m = menuById(it.id); return m && m.available && selValid(m, it.sel || {}); }).length : 0;
  }
  function reorder() {
    const r = WSAssist.loadReorder();
    if (!r) return toast('Belum ada pesanan sebelumnya di perangkat ini.', 'bad');
    let added = 0, skipped = 0;
    for (const it of r.items) {
      const m = menuById(it.id), sel = it.sel || {};
      if (!m || !m.available || !selValid(m, sel)) { skipped++; continue; }
      const cur = cart.find(x => x.k === lineKey(it.id, sel));
      const before = cur ? cur.qty : 0;
      setLine(it.id, sel, before + it.qty, it.note);
      const now = cart.find(x => x.k === lineKey(it.id, sel));
      if (now && now.qty > before) added++; else skipped++;
    }
    if (!added) return toast('Menu dari pesanan terakhir sedang habis semua.', 'bad');
    toast(`${added} menu masuk ke pesanan${skipped ? `, ${skipped} tidak tersedia lagi` : ''}. Periksa lagi sebelum memesan.`);
    if (mq.matches) openCart();
  }

  // Di layar kecil panel pesanan berupa laci geser
  function openCart() {
    const inv = $('#invoice');
    inv.classList.add('on'); $('#scrim').classList.add('on');
    inv.setAttribute('role', 'dialog'); inv.setAttribute('aria-modal', 'true'); inv.setAttribute('aria-labelledby', 'inv-title');
    document.body.style.overflow = 'hidden';
    setTimeout(() => $('#close-cart').focus(), 50);
  }
  function closeCart(restoreFocus = true) {
    const inv = $('#invoice');
    const wasOpen = inv.classList.contains('on');
    inv.classList.remove('on'); $('#scrim').classList.remove('on');
    inv.removeAttribute('role'); inv.removeAttribute('aria-modal'); inv.removeAttribute('aria-labelledby');
    document.body.style.overflow = '';
    if (wasOpen && restoreFocus) ($('#open-cart').offsetParent ? $('#open-cart') : $('#mobile-bar')).focus();
  }
  function syncInvoiceHidden() { $('#invoice').setAttribute('aria-hidden', mq.matches && !$('#invoice').classList.contains('on') ? 'true' : 'false'); }

  function setGeoNotice(text, kind) {
    const n = $('#geo-notice');
    n.className = 'notice ' + kind;
    n.textContent = text;
    n.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  async function checkout(e) {
    e.preventDefault();
    if (!config.payment.ready) return toast('Pembayaran QRIS belum diatur oleh restoran.', 'bad');
    const lines = cartLines();
    if (!lines.length) return toast('Pesanan masih kosong.', 'bad');
    if (!branch) { setGeoNotice('Pilih cabang dulu sebelum memesan.', 'bad'); if (config.branches.length > 1) { closeCart(false); openBranchDialog(); } return; }
    if (!branchOpen(branch)) return setGeoNotice(`${branch.name} sedang tutup. Pilih cabang lain atau coba lagi nanti.`, 'bad');
    const name = $('#f-name').value.trim();
    if (!name) { $('#f-name').focus(); return setGeoNotice('Isi nama pemesan dulu.', 'bad'); }
    if (otype === 'delivery') {
      if (!$('#f-phone').value.trim()) { $('#f-phone').focus(); return setGeoNotice('Nomor HP wajib diisi untuk pesan antar.', 'bad'); }
      if ($('#f-addr').value.trim().length < 8) { $('#f-addr').focus(); return setGeoNotice('Isi alamat antar yang lengkap.', 'bad'); }
    }

    const btn = $('#pay-btn');
    btn.disabled = true;
    try {
      setGeoNotice(`Membuat pesanan untuk ${branch.name}…`, 'info');
      const order = await api('/api/orders', {
        method: 'POST',
        body: {
          items: lines.map(l => ({ id: l.m.id, qty: l.qty, note: l.note || '', sel: l.sel })),
          type: otype,
          customer: { name, phone: $('#f-phone').value.trim(), table: $('#f-table').value.trim(), address: $('#f-addr').value.trim() },
          branch: branch.code,
          promo: promo ? promo.code : ''
        }
      });
      WSAssist.saveReorder(order);
      cart = []; saveCart();
      store.set('ws_name', { name, phone: $('#f-phone').value.trim(), table: $('#f-table').value.trim(), address: $('#f-addr').value.trim() });
      store.set('ws_last', order.id);
      window.location.href = '/bayar.html?o=' + encodeURIComponent(order.id);
    } catch (err) {
      setGeoNotice(err.message, 'bad');
      if (promo) applyPromo(promo.code, true); // kode mungkin sudah habis kuota atau berakhir
      loadMenu(); // stok mungkin berubah: perbarui sisa porsi
    } finally {
      btn.disabled = !config.payment.ready;
    }
  }

  // ---------- Events ----------
  document.addEventListener('click', e => {
    const add = e.target.closest('[data-add]');
    const dec = e.target.closest('[data-dec]');
    const fv = e.target.closest('[data-fav]');
    const pick = e.target.closest('[data-pick]');
    const linc = e.target.closest('[data-linc]');
    const ldec = e.target.closest('[data-ldec]');
    if (pick) openOptions(pick.dataset.pick);
    else if (linc) bumpLine(linc.dataset.linc, 1);
    else if (ldec) bumpLine(ldec.dataset.ldec, -1);
    else if (add) { const id = add.dataset.add; fly(add); setQty(id, qtyOf(id) + 1); }
    else if (dec) { const id = dec.dataset.dec; setQty(id, qtyOf(id) - 1); }
    else if (fv) toggleFav(fv.dataset.fav);

    if (e.target.closest('[data-reorder]')) reorder();
    const go = e.target.closest('[data-goto]');
    if (go) {
      view.cat = go.dataset.goto; view.tab = 'all';
      $$('.tabs2 [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === 'all')));
      $$('.cat').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cat === view.cat)));
      renderMenu();
      if (mq.matches) closeCart(false);
      $('#menu').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    }
    const rs = e.target.closest('[data-reset]');
    if (rs) {
      if (rs.dataset.reset === 'clear') { view.q = ''; $('#q').value = ''; }
      else { view.tab = 'all'; view.cat = 'all'; }
      $$('.tabs2 [data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === 'all')));
      $$('.cat').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cat === view.cat)));
      renderMenu();
    }

    const cat = e.target.closest('.cat');
    if (cat) { view.cat = cat.dataset.cat; $$('.cat').forEach(b => b.setAttribute('aria-pressed', String(b === cat))); renderMenu(); }
    const tab = e.target.closest('.tabs2 [data-tab]');
    if (tab) {
      view.tab = tab.dataset.tab;
      $$('.tabs2 [data-tab]').forEach(b => b.setAttribute('aria-selected', b === tab ? 'true' : 'false'));
      renderMenu();
    }
  });
  document.addEventListener('input', e => {
    const n = e.target.closest('[data-note]');
    const nl = n && cart.find(x => x.k === n.dataset.note);
    if (nl) { nl.note = n.value.slice(0, 100); saveCart(); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#invoice').classList.contains('on')) closeCart(); });

  let qTimer;
  $('#q').addEventListener('input', e => { view.q = e.target.value; clearTimeout(qTimer); qTimer = setTimeout(() => renderMenu(false), 120); });
  $('#sort').addEventListener('change', e => { view.sort = e.target.value; renderMenu(); });
  $('#open-cart').addEventListener('click', openCart);
  $('#mobile-bar').addEventListener('click', openCart);
  $('#close-cart').addEventListener('click', () => closeCart());
  $('#scrim').addEventListener('click', () => closeCart());
  $('#checkout').addEventListener('submit', checkout);
  $('#promo-apply').addEventListener('click', () => (promo ? clearPromo() : applyPromo($('#f-promo').value)));
  $('#f-promo').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (!promo) applyPromo(e.target.value); } });
  $('#f-promo').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/\s+/g, ''); promoMsg(''); });
  // Panggil staf dari halaman menu (pelanggan yang belum memesan, atau butuh bantuan lain)
  $('#call-open').addEventListener('click', () => {
    if (!branch) { toast('Pilih cabang dulu.', 'bad'); if (config.branches.length > 1) openBranchDialog(); return; }
    if (!branchOpen(branch)) return toast(`${branch.name} sedang tutup.`, 'bad');
    const body = $('#cd-body'); body.innerHTML = '';
    WSAssist.mountCall(body, { branch: branch.code, table: $('#f-table').value.trim(), toast: (m, bad) => toast(m, bad ? 'bad' : '') });
    const d = $('#call-dialog'); if (!d.open) { d.showModal(); $('#cd-title').focus(); }
  });
  $('#cd-close').addEventListener('click', () => $('#call-dialog').close());
  $('#opt-form').addEventListener('submit', submitOpt);
  $('#od-close').addEventListener('click', () => $('#opt-dialog').close());
  $('#od-inc').addEventListener('click', () => { opt.qty = Math.min(20, opt.qty + 1, Number.isInteger(opt.m.left) ? Math.max(1, opt.m.left - qtyOf(opt.m.id)) : 20); updateOpt(); });
  $('#od-dec').addEventListener('click', () => { opt.qty = Math.max(1, opt.qty - 1); updateOpt(); });
  $('#od-groups').addEventListener('change', e => {
    const i = e.target.closest('input[data-g]');
    if (!i) return;
    const g = opt.m.options.find(x => x.id === i.dataset.g);
    const cur = new Set(opt.sel[g.id] || []);
    if (g.type === 'single') { cur.clear(); cur.add(i.value); } else if (i.checked) cur.add(i.value); else cur.delete(i.value);
    opt.sel[g.id] = [...cur];
    $('#od-err').hidden = true;
    updateOpt();
  });
  const askBranch = () => (config.branches.length > 1 ? openBranchDialog() : toast(`Cabang: ${branch ? branch.name : config.name}.`));
  $('#branch-chip').addEventListener('click', askBranch);
  $('#branch-change').addEventListener('click', openBranchDialog);
  $('#branch-pick').addEventListener('click', openBranchDialog);
  $('#bd-close').addEventListener('click', () => $('#branch-dialog').close());
  $('#bd-list').addEventListener('click', e => {
    const o = e.target.closest('[data-branch]');
    if (!o) return;
    selectBranch(o.dataset.branch, true);
    $('#branch-dialog').close();
  });
  mq.addEventListener('change', () => { closeCart(false); syncInvoiceHidden(); });

  // Penanda navigasi mengikuti bagian yang sedang dilihat
  function watchSections() {
    if (!('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(entries => {
      entries.forEach(en => {
        if (!en.isIntersecting) return;
        $$('.top-nav a[href^="#"]').forEach(a => {
          if (a.getAttribute('href') === '#' + en.target.id) a.setAttribute('aria-current', 'true');
          else a.removeAttribute('aria-current');
        });
      });
    }, { rootMargin: '-30% 0px -60% 0px' });
    ['menu', 'cara', 'info'].forEach(id => { const s = document.getElementById(id); if (s) io.observe(s); });
  }

  // Bagian di bawah layar muncul halus saat digulir (sekali saja, tanpa listener scroll)
  function watchReveal() {
    if (reduceMotion || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(entries => entries.forEach(en => {
      if (en.isIntersecting) { en.target.classList.add('on'); io.unobserve(en.target); }
    }), { rootMargin: '0px 0px -8% 0px' });
    $$('#cara, #info').forEach(el => { el.classList.add('rv'); io.observe(el); });
  }

  // Menu dimuat per cabang: menu yang habis di cabang ini ditandai "Habis".
  async function loadMenu() {
    menu = await api('/api/menu' + (branch ? '?cabang=' + encodeURIComponent(branch.code) : ''));
    cart = cart.filter(l => { const m = menuById(l.id); return m && m.available && selValid(m, l.sel); });
    fav = fav.filter(id => menuById(id));
    saveCart(); saveFav();
    renderCats(); renderMenu(false); renderCart();
  }
  // Harga dan jadwal menu berubah menurut jam: muat ulang diam-diam tiap menit saat tab terlihat.
  setInterval(() => { if (!document.hidden && branch && menu) loadMenu().catch(() => {}); }, 60000);

  // ---------- Mulai ----------
  (async function init() {
    try {
      config = await api('/api/config');
    } catch (e) {
      $('#menu-root').innerHTML = `<div class="cards-empty">${ART}<strong>Menu gagal dimuat</strong><span>Periksa koneksi internetmu, lalu muat ulang halaman.</span><button class="btn alt" style="margin-top:14px" type="button" onclick="location.reload()">Muat ulang</button></div>`;
      return;
    }
    $('#nav-resv').hidden = !config.reservations;
    const prev = store.get('ws_name', null);
    if (prev) { $('#f-name').value = prev.name || ''; $('#f-phone').value = prev.phone || ''; $('#f-table').value = prev.table || ''; $('#f-addr').value = prev.address || ''; }
    otype = store.get('ws_otype', 'dine'); applyType();
    applyTable();
    // Kenali cabang: tautan/QR (?cabang=kode) paling utama, lalu pilihan terakhir, lalu cabang tunggal.
    const qs = new URLSearchParams(location.search);
    const fromUrl = qs.get('cabang');
    const meja = (qs.get('meja') || '').replace(/[^\w .-]/g, '').slice(0, 10);
    const again = qs.get('ulang') === '1';
    if (meja) { try { sessionStorage.setItem('ws_meja', meja); } catch { /* abaikan */ } }
    const want = (fromUrl || '').toLowerCase() || store.get('ws_branch', '');
    let known = !!config.branches.find(b => b.code === want);
    if (known) branch = config.branches.find(b => b.code === want);
    else if (config.branches.length === 1) { branch = config.branches[0]; known = true; }
    if (branch) store.set('ws_branch', branch.code);
    if ((fromUrl || meja || again) && history.replaceState) history.replaceState(null, '', location.pathname + location.hash);
    applyTable();
    try { await loadMenu(); } catch (e) {
      $('#menu-root').innerHTML = `<div class="cards-empty">${ART}<strong>Menu gagal dimuat</strong><span>Periksa koneksi internetmu, lalu muat ulang halaman.</span><button class="btn alt" style="margin-top:14px" type="button" onclick="location.reload()">Muat ulang</button></div>`;
      return;
    }
    renderConfig(); renderCats(); renderMenu(); renderCart(); watchSections(); watchReveal(); syncInvoiceHidden();
    if (!branch && config.branches.length > 1) openBranchDialog();
    else if (again) reorder();
  })();
})();
