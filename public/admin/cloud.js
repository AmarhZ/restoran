// Pengaturan cadangan ke penyimpanan luar (khusus Admin).
(() => {
  'use strict';
  const K = window.AdminKit;
  const { $, esc, API } = K;
  const KIND = {
    webdav: { url: 'Alamat folder WebDAV', ph: 'https://cloud.contoh.com/remote.php/dav/files/budi', user: 'Nama pengguna', secret: 'Kata sandi aplikasi', s3: false },
    s3: { url: 'Endpoint S3', ph: 'https://<akun>.r2.cloudflarestorage.com', user: 'Access key ID', secret: 'Secret access key', s3: true },
    webhook: { url: 'Alamat webhook', ph: 'https://script.google.com/macros/s/.../exec', user: '', secret: 'Token (opsional, dikirim sebagai Bearer)', s3: false }
  };
  let cfg = null;
  $('#cl-hour').innerHTML = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${String(h).padStart(2, '0')}.00</option>`).join('');

  function layout() {
    const k = KIND[$('#cl-kind').value];
    $('#cl-url-lbl').textContent = k.url; $('#cl-url').placeholder = k.ph;
    $('#cl-user-w').hidden = !k.user; $('#cl-user-lbl').textContent = k.user;
    $('#cl-secret-lbl').textContent = k.secret;
    $('#cl-bucket-w').hidden = !k.s3; $('#cl-region-w').hidden = !k.s3;
    $('#cl-secret').placeholder = cfg && cfg.hasSecret ? 'Tersimpan. Kosongkan bila tidak diganti.' : '';
  }
  function status() {
    const el = $('#cl-status');
    if (!cfg || !cfg.last) { el.hidden = true; return; }
    const t = new Date(cfg.last.at).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    el.hidden = false; el.className = 'notice ' + (cfg.last.ok ? 'info' : 'bad');
    el.textContent = cfg.last.ok ? `Terakhir terkirim ${t} (${cfg.last.files.length} berkas).` : `Pengiriman ${t} gagal: ${cfg.last.error}`;
  }
  function fill(c) {
    cfg = c;
    $('#cl-on').checked = !!c.on; $('#cl-kind').value = c.kind; $('#cl-url').value = c.url; $('#cl-user').value = c.user; $('#cl-secret').value = '';
    $('#cl-bucket').value = c.bucket; $('#cl-region').value = c.region; $('#cl-prefix').value = c.prefix; $('#cl-hour').value = c.hour; $('#cl-reports').checked = c.reports !== false;
    layout(); status();
  }
  const body = () => ({ on: $('#cl-on').checked, kind: $('#cl-kind').value, url: $('#cl-url').value, user: $('#cl-user').value, secret: $('#cl-secret').value, bucket: $('#cl-bucket').value, region: $('#cl-region').value, prefix: $('#cl-prefix').value, hour: Number($('#cl-hour').value), reports: $('#cl-reports').checked });
  const msg = (t, bad) => { const m = $('#cl-msg'); m.textContent = t; m.dataset.kind = bad ? 'bad' : 'ok'; };
  async function load() { if (K.me().role !== 'owner') return; try { fill(await API('/cloud')); } catch (e) { msg(e.message, true); } }
  $('#cl-kind').addEventListener('change', layout);
  $('#cl-save').addEventListener('click', async () => {
    try { fill(await API('/cloud', { method: 'PUT', body: body() })); msg('Tujuan disimpan.'); } catch (e) { msg(e.message, true); }
  });
  $('#cl-run').addEventListener('click', async () => {
    const b = $('#cl-run'); b.disabled = true; msg('Mengirim…');
    try {
      await API('/cloud', { method: 'PUT', body: body() }); // kirim memakai isian yang sedang tampil
      const r = await API('/cloud/run', { method: 'POST', body: {} });
      msg(`Terkirim: ${r.files.join(', ')}`); K.toast('Cadangan terkirim.');
    } catch (e) { msg(e.message, true); }
    finally { b.disabled = false; load(); }
  });
  window.addEventListener('admin:tab', e => { if (e.detail === 'settings') load(); });
  window.addEventListener('admin:ready', load);
})();
