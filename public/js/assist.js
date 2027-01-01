/* Pembantu bersama: panggil pelayan, struk WhatsApp, dan pesan ulang.
   Dipakai halaman menu, halaman status pesanan, dan admin. Tanpa dependensi. */
(function () {
  'use strict';
  var rp = function (n) { return 'Rp' + Number(n).toLocaleString('id-ID'); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var CALLS = [['waiter', 'Panggil pelayan', 'Untuk memesan tambahan atau bertanya'], ['bill', 'Minta tagihan', 'Kasir datang ke mejamu'], ['help', 'Butuh bantuan', 'Ada yang kurang atau keliru']];
  var STATUS = { pending_payment: 'Menunggu pembayaran', paid: 'Sudah dibayar', preparing: 'Sedang disiapkan', ready: 'Siap diantar', completed: 'Selesai', cancelled: 'Dibatalkan', expired: 'Kedaluwarsa' };

  // Nomor lokal 08xx atau 8xx menjadi format internasional 628xx untuk tautan wa.me. Kosong bila bukan nomor yang masuk akal.
  function waNumber(p) {
    var d = String(p || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.indexOf('62') === 0) { /* sudah internasional */ }
    else if (d.charAt(0) === '0') d = '62' + d.slice(1);
    else if (d.charAt(0) === '8') d = '62' + d;
    return d.length >= 10 && d.length <= 15 ? d : '';
  }
  function waLink(phone, text) {
    var n = waNumber(phone);
    return 'https://wa.me/' + n + '?text=' + encodeURIComponent(text);
  }
  // Isi struk yang rapi di WhatsApp: tebal dengan tanda bintang, satu baris per menu.
  function receiptText(o, shop) {
    var L = [];
    L.push('*' + (shop || 'Warung Senja') + '*' + (o.branch ? ' (' + o.branch.name + ')' : ''));
    L.push('Struk pesanan ' + o.id.slice(-6) + (o.no ? ', antrean ' + o.no : ''));
    L.push((o.type === 'delivery' ? 'Diantar, ' : o.type === 'pickup' ? 'Ambil sendiri, ' : o.customer.table ? 'Meja ' + o.customer.table + ', ' : '') + 'atas nama ' + o.customer.name);
    if (o.type === 'delivery' && o.customer.address) L.push('Alamat: ' + o.customer.address);
    L.push('');
    o.items.forEach(function (i) {
      var opt = i.options && i.options.length ? ' (' + i.options.map(function (x) { return x.name; }).join(', ') + ')' : '';
      L.push(i.qty + '× ' + i.name + opt + ': ' + rp(i.price * i.qty));
    });
    L.push('');
    L.push('Subtotal: ' + rp(o.subtotal));
    if (o.discount > 0) L.push('Diskon' + (o.promo ? ' ' + o.promo : '') + ': -' + rp(o.discount));
    if (o.fee > 0) L.push('Ongkos kirim: ' + rp(o.fee));
    if (o.tax > 0) L.push('Pajak ' + o.taxPercent + '%: ' + rp(o.tax));
    L.push('*Total: ' + rp(o.total) + '*');
    L.push('Status: ' + (STATUS[o.status] || o.status));
    L.push('');
    L.push('Terima kasih sudah makan di sini.');
    return L.join('\n');
  }

  // ---- Pesan ulang: item pesanan terakhir disimpan di peramban dan dimasukkan lagi ke keranjang ----
  var RK = 'ws_lastitems';
  function saveReorder(o) {
    try {
      localStorage.setItem(RK, JSON.stringify({ branch: o.branch ? o.branch.code : '', table: o.customer.table || '', items: o.items.map(function (i) { return { id: i.id, qty: i.qty, note: i.note || '', sel: i.sel || {} }; }) }));
    } catch (e) { /* abaikan */ }
  }
  function loadReorder() { try { var r = JSON.parse(localStorage.getItem(RK)); return r && Array.isArray(r.items) && r.items.length ? r : null; } catch (e) { return null; } }

  // ---- Panggil pelayan ----
  function api(path, body) {
    return fetch(path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Terjadi kesalahan. Coba lagi.'); return d; }); });
  }
  function lastTable() { try { return sessionStorage.getItem('ws_meja') || (JSON.parse(localStorage.getItem('ws_name')) || {}).table || ''; } catch (e) { return ''; } }

  // box: elemen tujuan. opts: { branch: kode cabang, table: nomor meja awal, toast: fungsi(pesan, buruk) }
  function mountCall(box, opts) {
    var open = [], timer = null, busy = false;
    var table = String(opts.table || lastTable() || '').slice(0, 10);
    var uid = 'call-t-' + Math.random().toString(36).slice(2, 7);
    function html() {
      return '<div class="call-box">' +
        '<label class="field call-table"><span>Nomor meja</span><input id="' + uid + '" type="text" maxlength="10" inputmode="text" autocomplete="off" placeholder="Contoh: 12" value="' + esc(table) + '"></label>' +
        '<div class="call-btns">' + CALLS.map(function (c) {
          var on = open.indexOf(c[0]) >= 0;
          return '<button type="button" class="call-btn" data-call="' + c[0] + '"' + (on || busy ? ' disabled' : '') + '><b>' + (on ? 'Sudah dipanggil' : c[1]) + '</b><small>' + (on ? c[1] + '. Tunggu sebentar.' : c[2]) + '</small></button>';
        }).join('') + '</div></div>';
    }
    function paint() {
      var focus = document.activeElement && document.activeElement.id === uid;
      var pos = focus ? document.activeElement.selectionStart : 0;
      box.innerHTML = html();
      if (focus) { var i = document.getElementById(uid); i.focus(); try { i.setSelectionRange(pos, pos); } catch (e) { /* abaikan */ } }
    }
    function refresh() {
      if (!table) { open = []; return Promise.resolve(); }
      return api('/api/calls?cabang=' + encodeURIComponent(opts.branch) + '&meja=' + encodeURIComponent(table))
        .then(function (d) { open = d.open || []; }, function () { /* biarkan status terakhir */ });
    }
    box.addEventListener('input', function (e) {
      if (e.target.id !== uid) return;
      table = e.target.value.trim().slice(0, 10);
      clearTimeout(timer);
      timer = setTimeout(function () { refresh().then(paint); }, 350);
    });
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-call]');
      if (!b || b.disabled) return;
      if (!table) { var i = document.getElementById(uid); if (i) i.focus(); return opts.toast('Isi nomor mejamu dulu supaya kami tahu ke mana datang.', true); }
      busy = true; paint();
      api('/api/calls', { branch: opts.branch, table: table, type: b.dataset.call })
        .then(function () { opts.toast('Sudah kami teruskan ke staf. Mohon tunggu sebentar.'); try { sessionStorage.setItem('ws_meja', table); } catch (x) { /* abaikan */ } })
        .catch(function (err) { opts.toast(err.message, true); })
        .then(function () { busy = false; return refresh(); }).then(paint);
    });
    // Status "sudah dipanggil" kembali normal setelah staf menandai selesai.
    var poll = setInterval(function () { if (!box.isConnected) return clearInterval(poll); if (document.hidden) return; refresh().then(paint); }, 15000);
    refresh().then(paint);
    return { refresh: function () { return refresh().then(paint); } };
  }

  window.WSAssist = { rp: rp, waNumber: waNumber, waLink: waLink, receiptText: receiptText, saveReorder: saveReorder, loadReorder: loadReorder, mountCall: mountCall };
})();
