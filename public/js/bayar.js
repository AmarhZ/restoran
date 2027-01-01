(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const rp = n => 'Rp' + Number(n).toLocaleString('id-ID');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const id = new URLSearchParams(location.search).get('o');
  const root = $('#root');

  let config, order, pollTimer, tickTimer, lastMain = '';

  async function api(path, opts = {}) {
    const res = await fetch(path, { method: opts.method || 'GET', headers: opts.body ? { 'Content-Type': 'application/json' } : undefined, body: opts.body ? JSON.stringify(opts.body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan. Coba lagi.');
    return data;
  }

  let toastTimer;
  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast on' + (bad ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), 4000);
  }

  const shortCode = o => o.id.slice(-6);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const loaded = {};
  const loadScript = src => loaded[src] || (loaded[src] = new Promise((ok, no) => {
    const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('gagal memuat ' + src));
    document.head.appendChild(s);
  }));
  let useStatic = false; // pelanggan memilih QRIS biasa jika QR bernominal tidak terbaca e-wallet-nya
  const qrisUrl = () => `/api/qris?v=${encodeURIComponent(config.payment.version)}`;

  function summary(o) {
    return `<div class="panel">
      <h2>Rincian pesanan</h2>
      <p class="muted" style="margin:0 0 12px">Kode <strong>${esc(shortCode(o))}</strong>${o.no ? ` · antrean <strong>${o.no}</strong>` : ''}${o.branch ? ` · ${esc(o.branch.name)}` : ''} · atas nama ${esc(o.customer.name)}${o.type === 'delivery' ? ' · diantar' : o.type === 'pickup' ? ' · ambil sendiri' : ''}${o.customer.table ? ` · meja ${esc(o.customer.table)}` : ''}</p>${o.type === 'delivery' && o.customer.address ? `<p class="muted" style="margin:-6px 0 12px">Alamat antar: ${esc(o.customer.address)}</p>` : ''}
      ${o.items.map(i => `<div class="sum-line"><span>${i.qty}× ${esc(i.name)}${i.options && i.options.length ? `<br><small class="muted">${esc(i.options.map(x => x.name).join(', '))}</small>` : ''}${i.note ? `<br><small class="muted">${esc(i.note)}</small>` : ''}</span><span>${rp(i.price * i.qty)}</span></div>`).join('')}
      <div class="sum-line"><span>Subtotal</span><span>${rp(o.subtotal)}</span></div>
      ${o.discount > 0 ? `<div class="sum-line disc"><span>Diskon ${esc(o.promo)}</span><span>-${rp(o.discount)}</span></div>` : ''}
      ${o.tax > 0 ? `<div class="sum-line"><span>Pajak ${esc(o.taxPercent)}%</span><span>${rp(o.tax)}</span></div>` : ''}
      <div class="sum-line total"><span>Total</span><span>${rp(o.total)}</span></div>
      ${['paid', 'preparing', 'ready', 'completed'].includes(o.status) ? '<a class="btn alt block" id="wa-receipt" target="_blank" rel="noopener" href="#" style="margin-top:14px">Kirim struk ke WhatsApp</a>' : ''}
    </div>`;
  }

  function track(status) {
    const steps = [['paid', 'Dibayar'], ['preparing', 'Disiapkan'], ['ready', 'Siap diantar'], ['completed', 'Selesai']];
    const idx = steps.findIndex(s => s[0] === status);
    return `<div class="track" aria-label="Status pesanan">${steps.map((s, i) =>
      `<div class="${i < idx || status === 'completed' ? 'done' : i === idx ? 'now' : ''}">${s[1]}</div>`).join('')}</div>`;
  }

  function pendingPanel(o) {
    const claimed = !!o.payment.claimedAt;
    const merchant = config.payment.merchant;
    return `<div class="panel hot">
      <h1>${claimed ? 'Menunggu konfirmasi kasir' : 'Bayar dengan QRIS'}</h1>
      ${claimed
        ? '<p class="muted" style="margin:0">Kasir sedang memeriksa pembayaranmu. Halaman ini berubah sendiri setelah pembayaran dikonfirmasi.</p><p class="waiting"><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>Menunggu kasir memeriksa</p>'
        : '<p class="muted" style="margin:0">Selesaikan dalam <span class="countdown" id="cd">--:--</span>, lalu tekan tombol <strong>Saya sudah bayar</strong>.</p>'}
      <div class="big-total">${rp(o.total)}</div>
      <p class="muted" id="amt-note" style="margin:4px 0 0"></p>

      <div class="qr-box" id="qr"></div>
      ${merchant ? `<p class="muted" style="text-align:center;margin:0 0 4px">Penerima: <strong>${esc(merchant)}</strong></p>` : ''}
      <p class="qr-switch" id="qr-switch" hidden><button class="link-btn" id="qr-toggle" type="button"></button></p>

      <ol class="how" id="how"></ol>

      ${claimed ? '' : '<button class="btn block" id="claim-btn" type="button">Saya sudah bayar</button>'}
      <div class="pay-tools">
        <button class="btn alt" id="copy-amt" type="button">Salin nominal</button>
        <a class="btn alt" id="save-qr" href="${qrisUrl()}" download="qris-${esc(config.name.replace(/\s+/g, '-').toLowerCase())}">Simpan gambar QRIS</a>
      </div>
      <p class="muted" style="margin:14px 0 0;font-size:.88rem">Membayar dari ponsel yang sama? Simpan gambar QRIS, lalu pilih dari galeri di menu Scan QR e-wallet-mu.</p>
    </div>`;
  }

  // Nomor antrean dan perkiraan waktu siap. Perkiraan hanya ada saat pesanan sudah dibayar dan belum siap.
  function queueEta(o) {
    const eta = o.eta;
    if (!o.no && !eta) return '';
    const etaTxt = !eta ? '' : o.status === 'preparing'
      ? 'Sedang dimasak di dapur.'
      : eta.ahead > 0 ? `${eta.ahead} pesanan dibuat lebih dulu.` : 'Pesananmu yang berikutnya dimasak.';
    return `<div class="qe">
      ${o.no ? `<div class="qe-no"><small>Nomor antrean</small><b>${o.no}</b></div>` : ''}
      ${etaTxt ? `<div class="qe-eta"><small>Estimasi</small><b>${eta.minutes} <i>menit</i></b><span>${esc(etaTxt)}</span></div>` : ''}
    </div>`;
  }

  function paidPanel(o) {
    const labels = {
      paid: ['Pembayaran diterima', 'Pesananmu sudah masuk ke dapur. Kami segera menyiapkannya.'],
      preparing: ['Pesananmu sedang disiapkan', 'Dapur sedang memasak. Tunggu di tempat dudukmu.'],
      ready: ['Pesananmu siap diantar', 'Pelayan segera membawa pesanan ke mejamu.'],
      completed: ['Pesanan selesai', 'Terima kasih sudah makan di sini. Sampai jumpa lagi.']
    }[o.status];
    return `<div class="panel hot">
      ${['paid', 'completed'].includes(o.status) ? '<svg class="check" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="23"/><path d="M15 27l8 8 14-16"/></svg>' : ''}
      <h1 class="state-title">${labels[0]}</h1>
      <p class="muted" style="margin:0">${labels[1]}</p>
      ${queueEta(o)}
      ${track(o.status)}
      <p style="margin:18px 0 0">Tunjukkan kode <strong style="font-size:1.4rem;letter-spacing:.06em">${esc(shortCode(o))}</strong> jika pelayan menanyakan pesananmu.</p>
      ${o.status === 'completed' ? '<button class="btn block" id="reorder" type="button" style="margin-top:20px">Pesan lagi yang sama</button><a class="btn alt block" style="margin-top:10px" href="/#menu">Lihat menu</a>' : ''}
    </div>`;
  }

  function endedPanel(o) {
    const expired = o.status === 'expired';
    return `<div class="panel hot">
      <h1 class="state-title">${expired ? 'Waktu pembayaran habis' : 'Pesanan dibatalkan'}</h1>
      <p class="muted">${expired ? 'Pembayaran tidak diterima sebelum batas waktu.' : 'Pesanan ini dibatalkan dan tidak akan diproses.'} Jika kamu sudah membayar, tunjukkan bukti bayar dan kode <strong>${esc(shortCode(o))}</strong> ke kasir. Jika belum, buat pesanan baru dari menu.</p>
      <a class="btn block" style="margin-top:16px" href="/#menu">Kembali ke menu</a>
    </div>`;
  }

  function render() {
    const status = order.status;
    const pending = status === 'pending_payment';
    const key = pending ? (order.payment.claimedAt ? 'claimed' : 'pending') : status;
    const main = pending ? pendingPanel(order)
      : ['paid', 'preparing', 'ready', 'completed'].includes(status) ? paidPanel(order) : endedPanel(order);
    // Panel yang sama tidak digambar ulang (gambar QRIS tidak berkedip)
    if (root.dataset.key !== key) {
      root.dataset.key = key;
      lastMain = main;
      root.innerHTML = `<div class="pay-grid"><div><div id="main">${main}</div><div id="notify"></div><div id="assist"></div></div><div id="side">${summary(order)}</div></div>`;
      if (pending) bindPending();
      bindDone(); mountAssist();
    } else if (!pending && main !== lastMain) {
      // hanya digambar ulang jika isinya berubah (animasi tidak berulang tiap polling)
      lastMain = main;
      $('#main').innerHTML = main;
      $('#side').innerHTML = summary(order);
      bindDone();
    }
  }

  // Tombol di panel selesai/ringkasan: pesan ulang dan struk WhatsApp.
  function bindDone() {
    const re = $('#reorder');
    if (re) re.addEventListener('click', () => {
      WSAssist.saveReorder(order);
      location.href = '/?ulang=1' + (order.branch ? '&cabang=' + encodeURIComponent(order.branch.code) : '') + (order.customer.table ? '&meja=' + encodeURIComponent(order.customer.table) : '');
    });
    const wa = $('#wa-receipt');
    if (wa) wa.href = WSAssist.waLink('', WSAssist.receiptText(order, config.name));
  }

  // Panggil pelayan: hanya saat pesanan sudah dibayar dan belum selesai, karena itulah saat pelanggan duduk di meja.
  let assistKey = '';
  function mountAssist() {
    const box = $('#assist'); if (!box) return;
    const on = order.branch && ['paid', 'preparing', 'ready'].includes(order.status);
    if (!on) { assistKey = ''; box.innerHTML = ''; return; }
    if (assistKey === 'on' && box.firstChild) return;
    assistKey = 'on';
    box.innerHTML = '<div class="panel assist"><h2>Butuh sesuatu?</h2><p class="muted" style="margin:0 0 12px">Tekan tombol, staf datang ke mejamu.</p><div id="assist-body"></div></div>';
    WSAssist.mountCall($('#assist-body'), { branch: order.branch.code, table: order.customer.table, toast });
  }

  // Gambar QR dinamis (nominal sudah terisi) di browser; gagal atau dimatikan -> gambar QRIS statis.
  async function drawQr() {
    const box = $('#qr'); if (!box) return;
    const o = order, payload = o.payment.qrPayload;
    const staticImg = () => {
      box.innerHTML = `<img src="${qrisUrl()}" alt="Kode QRIS${config.payment.merchant ? ' ' + esc(config.payment.merchant) : ''}">`;
      const img = box.querySelector('img');
      img.addEventListener('error', () => { box.textContent = 'Gambar QRIS tidak dapat dimuat. Minta bantuan kasir.'; });
      $('#amt-note').textContent = 'Masukkan nominal tepat seperti di atas.';
      $('#how').innerHTML = `<li>Buka e-wallet atau m-banking, pilih <strong>Scan QR</strong>.</li>
        <li>Arahkan ke kode di atas, lalu ketik nominal <strong>${rp(o.total)}</strong>.</li>
        <li>Setelah berhasil, tekan <strong>Saya sudah bayar</strong>.</li>`;
      const save = $('#save-qr'); save.href = qrisUrl(); save.removeAttribute('data-dyn');
    };
    const sw = $('#qr-switch'), tg = $('#qr-toggle');
    if (!payload) { sw.hidden = true; return staticImg(); }
    sw.hidden = false;
    if (useStatic) { tg.textContent = 'Kembali ke QR dengan nominal otomatis'; return staticImg(); }
    tg.textContent = 'QR tidak terbaca? Pakai QRIS biasa';
    try {
      await loadScript('/vendor/qrcode.min.js');
      const q = window.qrcode(0, 'M'); q.addData(payload); q.make();
      box.innerHTML = q.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
      const svg = box.querySelector('svg'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `Kode QRIS ${rp(o.total)}`);
      $('#amt-note').innerHTML = 'Nominal sudah terisi otomatis di QR ini. Periksa lagi jumlahnya di layar e-wallet.';
      $('#how').innerHTML = `<li>Buka e-wallet atau m-banking, pilih <strong>Scan QR</strong>.</li>
        <li>Arahkan ke kode di atas. Nominal <strong>${rp(o.total)}</strong> terisi sendiri.</li>
        <li>Setelah berhasil, tekan <strong>Saya sudah bayar</strong>.</li>`;
      const save = $('#save-qr'); save.dataset.dyn = '1'; save.removeAttribute('download'); save.href = '#';
    } catch { useStatic = true; drawQr(); }
  }

  // Simpan QR dinamis sebagai PNG (SVG -> kanvas), untuk dibayar dari galeri ponsel yang sama.
  function saveDynamicQr() {
    const svg = $('#qr svg'); if (!svg) return;
    const xml = new XMLSerializer().serializeToString(svg);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 800;
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 800, 800); x.imageSmoothingEnabled = false; x.drawImage(img, 0, 0, 800, 800);
      c.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `qris-${shortCode(order)}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }, 'image/png');
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
  }

  function bindPending() {
    drawQr();
    $('#qr-toggle').addEventListener('click', () => { useStatic = !useStatic; drawQr(); });
    $('#save-qr').addEventListener('click', e => { if (e.currentTarget.dataset.dyn) { e.preventDefault(); saveDynamicQr(); } });

    $('#copy-amt').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(String(order.total)); toast(`Nominal ${order.total} disalin.`); }
      catch { toast(`Ketik nominal ${rp(order.total)} secara manual.`); }
    });

    const claim = $('#claim-btn');
    if (claim) claim.addEventListener('click', async () => {
      claim.disabled = true;
      try { order = await api(`/api/orders/${encodeURIComponent(id)}/claim`, { method: 'POST' }); render(); toast('Terima kasih. Kasir akan memeriksa pembayaranmu.'); }
      catch (e) { toast(e.message, true); claim.disabled = false; }
    });
    tick();
  }

  function tick() {
    clearInterval(tickTimer);
    const run = () => {
      const el = $('#cd');
      if (!el) return clearInterval(tickTimer);
      const left = Math.max(0, new Date(order.payment.expiresAt).getTime() - Date.now());
      const m = String(Math.floor(left / 60000)).padStart(2, '0');
      const s = String(Math.floor((left % 60000) / 1000)).padStart(2, '0');
      el.textContent = `${m}:${s}`;
    };
    run();
    tickTimer = setInterval(run, 1000);
  }

  // Confetti sekali per pesanan saat pembayaran dikonfirmasi (dimuat hanya saat dibutuhkan).
  async function celebrate() {
    if (reduce) return;
    try { if (sessionStorage.getItem('ws_conf_' + id)) return; sessionStorage.setItem('ws_conf_' + id, '1'); } catch { /* abaikan */ }
    try {
      await loadScript('/vendor/confetti.min.js');
      const colors = ['#f2b84b', '#f1eee8', '#6fd09a', '#6aa6ff', '#ff9a8a'];
      const shot = (x, a) => window.confetti({ particleCount: 70, spread: 62, startVelocity: 48, angle: a, origin: { x, y: 0.75 }, colors, scalar: 1.05, disableForReducedMotion: true });
      shot(0.1, 60); shot(0.9, 120);
      setTimeout(() => window.confetti({ particleCount: 60, spread: 100, origin: { x: 0.5, y: 0.45 }, colors, disableForReducedMotion: true }), 250);
    } catch { /* tanpa confetti */ }
  }

  // ---------- Notifikasi saat pesanan siap ----------
  // Hanya di browser yang mendukung Web Push dan konteks aman (HTTPS atau localhost).
  const pushOk = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isFinal = () => ['completed', 'cancelled', 'expired'].includes(order.status);
  const keyBytes = b64 => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

  function renderNotify() {
    const box = $('#notify'); if (!box) return;
    let html = '';
    if (!isFinal()) {
      if (!pushOk) {
        html = ios && !standalone ? '<p class="muted">Ingin dikabari saat pesananmu siap? Di iPhone, pasang dulu di layar utama (Bagikan, lalu Tambah ke Layar Utama), lalu buka dari sana.</p>' : '';
      } else if (order.push) {
        html = '<p><strong>Notifikasi aktif.</strong> Kami kabari saat pesananmu siap.</p><button class="btn alt" id="push-off" type="button">Matikan notifikasi</button>';
      } else if (Notification.permission === 'denied') {
        html = '<p class="muted">Notifikasi diblokir di browser ini. Izinkan lewat pengaturan situs jika ingin dikabari saat pesanan siap.</p>';
      } else {
        html = '<p class="muted" style="margin:0 0 10px">Tidak perlu menunggu sambil menatap layar.</p><button class="btn alt" id="push-on" type="button">Kabari saya saat pesanan siap</button>';
      }
    }
    box.innerHTML = html ? `<div class="panel notify" style="margin-top:16px">${html}</div>` : '';
    const on = $('#push-on'), off = $('#push-off');
    if (on) on.addEventListener('click', enablePush);
    if (off) off.addEventListener('click', disablePush);
  }
  async function enablePush() {
    const btn = $('#push-on'); if (btn) btn.disabled = true;
    try {
      if ((await Notification.requestPermission()) !== 'granted') return renderNotify();
      const { publicKey } = await api('/api/push/key');
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
      await api(`/api/orders/${encodeURIComponent(id)}/push`, { method: 'POST', body: { subscription: sub.toJSON() } });
      order.push = true; renderNotify(); toast('Notifikasi aktif. Kami kabari saat pesananmu siap.');
    } catch (e) {
      // Langganan lama dengan kunci server berbeda: buang lalu coba sekali lagi di klik berikutnya.
      try { const r = await navigator.serviceWorker.ready; const s = await r.pushManager.getSubscription(); if (s) await s.unsubscribe(); } catch { /* abaikan */ }
      toast('Notifikasi belum bisa diaktifkan. Coba lagi.', true); renderNotify();
    }
  }
  async function disablePush() {
    try { await api(`/api/orders/${encodeURIComponent(id)}/push`, { method: 'DELETE' }); order.push = false; renderNotify(); toast('Notifikasi dimatikan.'); }
    catch (e) { toast(e.message, true); }
  }

  function apply(o) {
    const prev = order;
    const changed = o.status !== prev.status || !!o.payment.claimedAt !== !!prev.payment.claimedAt;
    order = o;
    if (changed || order.status !== 'pending_payment') render();
    if (changed || !!o.push !== !!prev.push) renderNotify();
    if (changed && order.status === 'paid') { toast('Pembayaran dikonfirmasi. Terima kasih!'); celebrate(); }
  }

  // Status datang lewat SSE (seketika). Polling tetap jalan sebagai cadangan: pelan jika SSE hidup,
  // cepat jika SSE terputus (mis. proxy hosting yang menahan koneksi panjang).
  let live = false;
  async function poll() {
    try { apply(await api(`/api/orders/${encodeURIComponent(id)}`)); } catch { /* coba lagi pada putaran berikutnya */ }
    const done = ['completed', 'cancelled', 'expired'].includes(order.status);
    clearTimeout(pollTimer);
    if (!done) pollTimer = setTimeout(poll, live ? 20000 : order.status === 'pending_payment' ? 3000 : 8000);
  }
  function stream() {
    if (!('EventSource' in window)) return;
    const es = new EventSource(`/api/orders/${encodeURIComponent(id)}/events`);
    es.addEventListener('order', e => { live = true; try { apply(JSON.parse(e.data)); } catch { /* abaikan */ } if (['completed', 'cancelled', 'expired'].includes(order.status)) es.close(); });
    es.onerror = () => { live = false; };
  }

  (async function init() {
    if (!id) { root.innerHTML = '<div class="panel"><h1>Pesanan tidak ditemukan</h1><p class="muted">Tautan ini tidak memuat kode pesanan.</p><a class="btn" href="/">Ke beranda</a></div>'; return; }
    try {
      [config, order] = await Promise.all([api('/api/config'), api(`/api/orders/${encodeURIComponent(id)}`)]);
    } catch (e) {
      root.innerHTML = `<div class="panel"><h1>Pesanan tidak ditemukan</h1><p class="muted">${esc(e.message)}</p><a class="btn" href="/">Ke beranda</a></div>`;
      return;
    }
    $('#brand-name').textContent = config.name;
    document.title = `Pembayaran | ${config.name}`;
    render();
    renderNotify();
    if (order.status === 'paid') celebrate();
    stream();
    poll();
  })();
})();
