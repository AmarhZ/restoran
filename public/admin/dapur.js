(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* abaikan */ } },
    del: k => { try { localStorage.removeItem(k); } catch { /* abaikan */ } }
  };
  const LANES = [
    { id: 'paid', title: 'Baru masuk', next: 'preparing', btn: 'Mulai siapkan' },
    { id: 'preparing', title: 'Disiapkan', next: 'ready', btn: 'Siap diantar' },
    { id: 'ready', title: 'Siap diantar', next: 'completed', btn: 'Sudah diantar', done: true }
  ];
  const WARN_MIN = 10, LATE_MIN = 20;

  let token = '';
  let orders = [], info = null;
  let branch = store.get('ws_kds_branch', 'all');
  let lane = 'paid'; // tab aktif di layar sempit
  let known = null;  // id pesanan baru yang sudah pernah terlihat
  let live = false, streamCtl = null, pollTimer = null;
  let audio = null;

  // Token: dapur (PIN) tersimpan di perangkat; sesi admin yang sedang masuk juga boleh dipakai.
  const pickToken = () => store.get('ws_kds', '') || sessionStorage.getItem('ws_admin') || '';

  async function API(path, opts = {}) {
    const res = await fetch('/api/kitchen' + path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { signOut(false); throw new Error(data.error || 'Sesi berakhir.'); }
    if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan.');
    return data;
  }

  function toast(msg, bad) {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3500);
  }

  // ---------- Bunyi ----------
  function unlockAudio() {
    try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch { /* tidak didukung */ }
    $('#b-hint').hidden = true;
  }
  document.addEventListener('pointerdown', unlockAudio, { once: true });
  function beep() {
    if (!$('#b-sound').checked || !audio) return;
    try {
      [660, 880, 660].forEach((f, i) => {
        const o = audio.createOscillator(), g = audio.createGain(), t0 = audio.currentTime + i * 0.2;
        o.frequency.value = f; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
        o.start(t0); o.stop(t0 + 0.2);
      });
    } catch { /* abaikan */ }
  }
  $('#b-sound').checked = store.get('ws_kds_sound', '1') === '1';
  $('#b-sound').addEventListener('change', e => store.set('ws_kds_sound', e.target.checked ? '1' : '0'));

  // ---------- Tampilan ----------
  const minutes = o => Math.max(0, Math.floor((Date.now() - Date.parse(o.paidAt)) / 60000));
  function age(o) {
    const m = minutes(o);
    const cls = m >= LATE_MIN ? ' late' : m >= WARN_MIN ? ' warn' : '';
    const label = m >= LATE_MIN ? ' · terlambat' : m >= WARN_MIN ? ' · agak lama' : '';
    return `<span class="age${cls}">${m < 1 ? 'Baru saja' : m + ' mnt'}${label}</span>`;
  }
  function ticket(o, ln, fresh) {
    return `<article class="tk${fresh ? ' baru' : ''}" data-id="${esc(o.id)}" aria-label="Pesanan ${esc(o.code)}">
      <div class="tk-head">
        ${o.type === 'delivery' ? '<div class="tk-table">ANTAR</div>' : o.type === 'pickup' ? '<div class="tk-table">AMBIL</div>' : o.table ? `<div class="tk-table">Meja ${esc(o.table)}</div>` : '<div class="tk-table none">Tanpa meja</div>'}
        <div class="tk-meta"><b>${esc(o.code)}</b>${age(o)}</div>
      </div>
      <p class="tk-sub">${esc(o.name)}${branch === 'all' && o.branch && (info && info.branches.length > 1) ? ' · ' + esc(o.branch.name) : ''}</p>
      <ul>${o.items.map(i => `<li><span class="q">${i.qty}</span><span><span class="nm">${esc(i.name)}</span>${i.options.length ? `<span class="op">${esc(i.options.join(', '))}</span>` : ''}${i.note ? `<span class="note">${esc(i.note)}</span>` : ''}</span></li>`).join('')}</ul>
      <button class="go${ln.done ? ' done' : ''}" type="button" data-go="${esc(o.id)}" data-to="${ln.next}">${ln.btn}</button>
    </article>`;
  }
  let fresh = new Set();
  function render() {
    $('#lane-tabs').innerHTML = LANES.map(l => `<button type="button" role="tab" data-lane="${l.id}" aria-selected="${l.id === lane}">${l.title} (${orders.filter(o => o.status === l.id).length})</button>`).join('');
    $('#lanes').innerHTML = LANES.map(l => {
      const list = orders.filter(o => o.status === l.id);
      return `<section class="lane${l.id === lane ? ' show' : ''}" aria-label="${l.title}"><h2>${l.title}<b>${list.length}</b></h2>${list.length ? list.map(o => ticket(o, l, fresh.has(o.id))).join('') : '<div class="empty">Tidak ada pesanan.</div>'}</section>`;
    }).join('');
  }

  async function load() {
    try {
      const list = await API('/orders?cabang=' + encodeURIComponent(branch));
      const ids = new Set(list.filter(o => o.status === 'paid').map(o => o.id));
      if (known === null) known = ids;
      else {
        const added = [...ids].filter(id => !known.has(id));
        if (added.length) {
          added.forEach(id => fresh.add(id)); beep();
          toast(added.length === 1 ? 'Pesanan baru masuk.' : `${added.length} pesanan baru masuk.`);
          setTimeout(() => { fresh.clear(); render(); }, 7000);
        }
        known = ids;
      }
      orders = list;
      render();
    } catch (e) { if (token) { setLive(false); } }
    clearTimeout(pollTimer);
    pollTimer = setTimeout(load, live ? 40000 : 8000);
  }
  function setLive(v) { live = v; const el = $('#b-live'); el.textContent = v ? 'Langsung' : 'Memuat berkala'; el.classList.toggle('on', v); }

  // Perubahan datang lewat SSE; fetch dipakai supaya token tetap di header, bukan di URL.
  async function stream() {
    if (streamCtl) streamCtl.abort();
    const ctl = streamCtl = new AbortController();
    try {
      const res = await fetch('/api/kitchen/stream', { headers: { Authorization: 'Bearer ' + token }, signal: ctl.signal });
      if (!res.ok || !res.body) throw new Error('stream');
      setLive(true);
      const rd = res.body.getReader(), dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); if (/event: orders/.test(chunk)) load(); }
      }
    } catch { /* putus: coba lagi di bawah */ }
    if (ctl.signal.aborted) return;
    setLive(false);
    setTimeout(() => { if (token && streamCtl === ctl) stream(); }, 3000);
  }

  // ---------- Aksi ----------
  $('#lanes').addEventListener('click', async e => {
    const b = e.target.closest('[data-go]'); if (!b) return;
    b.disabled = true;
    try { await API('/orders/' + encodeURIComponent(b.dataset.go), { method: 'PATCH', body: { status: b.dataset.to } }); await load(); }
    catch (ex) { toast(ex.message, true); load(); }
  });
  $('#lane-tabs').addEventListener('click', e => { const b = e.target.closest('[data-lane]'); if (b) { lane = b.dataset.lane; render(); } });
  $('#b-branch').addEventListener('change', e => { branch = e.target.value; store.set('ws_kds_branch', branch); known = null; load(); });
  $('#b-full').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {}); });
  $('#b-out').addEventListener('click', () => signOut(true));
  setInterval(() => { if (token && orders.length) render(); }, 30000); // perbarui umur pesanan

  // Layar tablet tetap menyala selama papan dibuka.
  let lock = null;
  async function keepAwake() { try { if ('wakeLock' in navigator && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } } catch { /* tidak didukung */ } }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && token) keepAwake(); });

  // ---------- Masuk / keluar ----------
  function showPin(msg) {
    $('#board-view').hidden = true; $('#pin-view').hidden = false;
    const er = $('#pin-err'); er.textContent = msg || ''; er.hidden = !msg;
    $('#pin-in').value = ''; $('#pin-in').focus();
  }
  function signOut(manual) {
    token = ''; store.del('ws_kds'); known = null; orders = [];
    if (streamCtl) { streamCtl.abort(); streamCtl = null; }
    clearTimeout(pollTimer);
    showPin(manual ? '' : 'Sesi berakhir. Masukkan PIN lagi.');
  }
  $('#pin-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      const res = await fetch('/api/kitchen/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: $('#pin-in').value }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal masuk.');
      store.set('ws_kds', data.token); token = data.token; start();
    } catch (ex) { showPin(ex.message); }
  });

  // Masuk dengan akun koki (atau admin)
  const showMode = acc => { $('#pin-form').hidden = acc; $('#acc-form').hidden = !acc; (acc ? $('#acc-user') : $('#pin-in')).focus(); };
  $('#to-acc').addEventListener('click', () => showMode(true));
  $('#to-pin').addEventListener('click', () => showMode(false));
  $('#acc-form').addEventListener('submit', async e => {
    e.preventDefault();
    const er = $('#acc-err'); er.hidden = true;
    try {
      const res = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('#acc-user').value, password: $('#acc-pass').value }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal masuk.');
      if (data.role !== 'cook' && data.role !== 'owner') throw new Error('Akun ini bukan koki atau admin. Pakai akun koki.');
      $('#acc-pass').value = '';
      store.set('ws_kds', data.token); token = data.token; start();
    } catch (ex) { er.textContent = ex.message; er.hidden = false; }
  });

  async function start() {
    token = pickToken();
    if (!token) return showPin();
    try { info = await API('/info'); } catch { return; }
    $('#pin-view').hidden = true; $('#board-view').hidden = false;
    $('#b-name').textContent = 'Dapur ' + info.name + (info.user && info.user !== 'dapur (PIN)' ? ' (' + info.user + ')' : '');
    const many = info.branches.length > 1;
    $('#b-branch-wrap').hidden = !many;
    $('#b-branch').innerHTML = '<option value="all">Semua cabang</option>' + info.branches.map(b => `<option value="${esc(b.code)}">${esc(b.name)}</option>`).join('');
    if (!many || ![...$('#b-branch').options].some(o => o.value === branch)) branch = 'all';
    $('#b-branch').value = branch;
    if (!audio) $('#b-hint').hidden = false;
    keepAwake();
    await load();
    stream();
  }
  start();
})();
