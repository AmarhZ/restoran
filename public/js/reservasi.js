/* Reservasi meja untuk pelanggan: pilih cabang, tanggal, orang, jam; lalu pantau status dengan kode. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var root = $('#root');
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var KEY = 'ws_resv';
  var info, state = { branch: '', date: '', people: 2, time: '' }, timer = 0;

  function toast(m, bad) { var t = $('#toast'); t.textContent = m; t.className = 'toast show' + (bad ? ' bad' : ''); clearTimeout(toast.t); toast.t = setTimeout(function () { t.className = 'toast'; }, 3800); }
  function api(path, opt) {
    opt = opt || {};
    return fetch(path, { method: opt.method || 'GET', headers: opt.body ? { 'Content-Type': 'application/json' } : {}, body: opt.body ? JSON.stringify(opt.body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || 'Terjadi kesalahan.'); return d; }); });
  }
  var load = function () { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
  var save = function (id) { try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch (e) { /* abaikan */ } };
  var dateText = function (d) { return new Date(d + 'T00:00:00').toLocaleDateString(window.WSI18n ? WSI18n.locale : 'id-ID', { weekday: 'long', day: 'numeric', month: 'long' }); };

  function closedView() {
    root.innerHTML = '<div class="panel"><h1>Reservasi belum dibuka</h1><p class="muted">Untuk saat ini kamu bisa langsung datang dan memesan dari meja.</p><a class="btn primary" href="/">Lihat menu</a></div>';
  }

  // ---------- Status reservasi ----------
  function statusView(r) {
    var live = r.status === 'pending' || r.status === 'confirmed';
    var note = { pending: 'Kami akan mengonfirmasi lewat WhatsApp atau telepon. Halaman ini diperbarui otomatis.', confirmed: 'Mejamu sudah dicadangkan. Datang sebelum jam yang dipilih; meja ditahan 15 menit.', seated: 'Selamat menikmati.', noshow: 'Kamu tidak datang sampai batas waktu, jadi mejanya kami lepas.', cancelled: 'Reservasi ini dibatalkan.' }[r.status] || '';
    root.innerHTML = '<div class="panel resv-card" data-s="' + esc(r.status) + '">' +
      '<p class="muted" style="margin:0">Kode reservasi</p><h1 class="resv-code">' + esc(r.code) + '</h1>' +
      '<span class="pill ' + esc(r.status) + '">' + esc(r.statusText) + '</span>' +
      '<dl class="resv-dl"><div><dt>Cabang</dt><dd>' + esc(r.branch.name) + '</dd></div><div><dt>Tanggal</dt><dd>' + esc(dateText(r.date)) + '</dd></div><div><dt>Jam</dt><dd>' + esc(r.time.replace(':', '.')) + '</dd></div><div><dt>Jumlah</dt><dd>' + r.people + ' orang</dd></div><div><dt>Atas nama</dt><dd>' + esc(r.name) + '</dd></div></dl>' +
      '<p class="muted">' + esc(note) + '</p>' +
      '<div class="resv-acts">' + (live ? '<button class="btn danger" id="r-cancel" type="button">Batalkan reservasi</button>' : '') + '<button class="btn" id="r-new" type="button">Buat reservasi baru</button><a class="btn" href="/">Lihat menu</a></div></div>';
    var c = $('#r-cancel');
    if (c) c.addEventListener('click', function () {
      if (!confirm('Batalkan reservasi ini?')) return;
      api('/api/reservations/' + encodeURIComponent(r.id) + '/cancel', { method: 'POST' }).then(statusView).catch(function (e) { toast(e.message, true); });
    });
    $('#r-new').addEventListener('click', function () { save(''); clearInterval(timer); formView(); });
    clearInterval(timer);
    if (live) timer = setInterval(function () { api('/api/reservations/' + encodeURIComponent(r.id)).then(function (n) { if (n.status !== r.status) statusView(n); }).catch(function () { /* coba lagi nanti */ }); }, 20000);
  }

  // ---------- Formulir ----------
  function chips(slots) {
    var box = $('#r-slots');
    if (!slots.length) { box.innerHTML = '<p class="muted">Tidak ada jam untuk tanggal ini.</p>'; return; }
    box.innerHTML = slots.map(function (s) {
      return '<label class="slot"><input type="radio" name="time" value="' + esc(s.time) + '"' + (s.ok ? '' : ' disabled') + (state.time === s.time && s.ok ? ' checked' : '') + '><span>' + esc(s.time.replace(':', '.')) + '</span></label>';
    }).join('');
    if (!slots.some(function (s) { return s.ok && s.time === state.time; })) state.time = '';
    if (!slots.some(function (s) { return s.ok; })) box.insertAdjacentHTML('beforeend', '<p class="muted" style="flex-basis:100%">Semua jam penuh untuk ' + state.people + ' orang di tanggal ini. Coba tanggal lain atau kurangi jumlah orang.</p>');
  }
  function refreshSlots() {
    if (!state.branch || !state.date) return;
    api('/api/reservations/slots?cabang=' + encodeURIComponent(state.branch) + '&tanggal=' + state.date + '&orang=' + state.people).then(function (d) { chips(d.slots); }).catch(function (e) { $('#r-slots').innerHTML = ''; toast(e.message, true); });
  }
  function formView() {
    if (!state.branch) state.branch = info.branches[0] ? info.branches[0].code : '';
    if (!state.date) state.date = info.today;
    var max = new Date(Date.parse(info.today + 'T00:00:00Z') + info.days * 86400000).toISOString().slice(0, 10);
    var prev = {}; try { prev = JSON.parse(localStorage.getItem('ws_name')) || {}; } catch (e) { /* abaikan */ }
    root.innerHTML = '<div class="panel"><h1>Reservasi meja</h1><p class="muted">Pilih waktu, lalu isi nama dan nomor HP. ' + (info.auto ? 'Reservasi langsung dikonfirmasi.' : 'Restoran akan mengonfirmasi lewat HP.') + ' Meja ditahan 15 menit dari jam yang dipilih.</p>' +
      '<form id="r-form" novalidate>' +
      (info.branches.length > 1 ? '<label class="field"><span>Cabang</span><select id="r-branch">' + info.branches.map(function (b) { return '<option value="' + esc(b.code) + '"' + (b.code === state.branch ? ' selected' : '') + '>' + esc(b.name) + '</option>'; }).join('') + '</select></label>' : '') +
      '<div class="field-row"><label class="field"><span>Tanggal</span><input id="r-date" type="date" min="' + info.today + '" max="' + max + '" value="' + esc(state.date) + '" required></label>' +
      '<label class="field"><span>Jumlah orang</span><input id="r-people" type="number" min="1" max="' + info.maxParty + '" value="' + state.people + '" inputmode="numeric" required></label></div>' +
      '<fieldset class="otype" style="margin-top:4px"><legend>Jam</legend><div id="r-slots" class="slots" role="radiogroup" aria-label="Jam"></div></fieldset>' +
      '<label class="field"><span>Nama</span><input id="r-name" maxlength="60" autocomplete="name" required value="' + esc(prev.name || '') + '"></label>' +
      '<label class="field"><span>No. HP</span><input id="r-phone" type="tel" maxlength="20" autocomplete="tel" inputmode="tel" required placeholder="08xxxxxxxxxx" value="' + esc(prev.phone || '') + '"></label>' +
      '<label class="field"><span>Catatan (opsional)</span><input id="r-note" maxlength="200" placeholder="Mis. ulang tahun, kursi bayi"></label>' +
      '<div id="r-err" class="notice bad" role="alert" hidden></div>' +
      '<button class="btn primary" id="r-go" type="submit">Reservasi sekarang</button></form></div>';
    var b = $('#r-branch');
    if (b) b.addEventListener('change', function () { state.branch = b.value; state.time = ''; refreshSlots(); });
    $('#r-date').addEventListener('change', function (e) { state.date = e.target.value; state.time = ''; refreshSlots(); });
    $('#r-people').addEventListener('change', function (e) { state.people = Math.max(1, Math.min(info.maxParty, parseInt(e.target.value, 10) || 1)); e.target.value = state.people; refreshSlots(); });
    $('#r-slots').addEventListener('change', function (e) { state.time = e.target.value; });
    $('#r-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var er = $('#r-err'), go = $('#r-go');
      var fail = function (m) { er.textContent = m; er.hidden = false; };
      er.hidden = true;
      if (!state.time) return fail('Pilih jamnya dulu.');
      go.disabled = true;
      api('/api/reservations', { method: 'POST', body: { branch: state.branch, date: state.date, time: state.time, people: state.people, name: $('#r-name').value, phone: $('#r-phone').value, note: $('#r-note').value } })
        .then(function (r) {
          save(r.id);
          try { var p = JSON.parse(localStorage.getItem('ws_name')) || {}; p.name = p.name || $('#r-name').value; p.phone = p.phone || $('#r-phone').value; localStorage.setItem('ws_name', JSON.stringify(p)); } catch (x) { /* abaikan */ }
          statusView(r);
        })
        .catch(function (x) { fail(x.message); refreshSlots(); })
        .then(function () { go.disabled = false; });
    });
    refreshSlots();
  }

  api('/api/config').then(function (c) { $('#brand-name').textContent = c.name; document.title = 'Reservasi meja | ' + c.name; });
  api('/api/reservations/info').then(function (i) {
    info = i;
    if (!i.on) return closedView();
    var id = load();
    if (id) return api('/api/reservations/' + encodeURIComponent(id)).then(statusView).catch(function () { save(''); formView(); });
    formView();
  }).catch(function () { root.innerHTML = '<div class="panel"><h1>Tidak bisa dimuat</h1><p class="muted">Periksa koneksi internetmu, lalu muat ulang.</p></div>'; });
})();
