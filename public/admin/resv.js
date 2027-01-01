// Reservasi meja di admin: daftar per hari, konfirmasi, tandai duduk atau tidak datang.
(() => {
  'use strict';
  const K = window.AdminKit;
  const { $, esc, API } = K;
  const me = () => K.me();
  const LABEL = { pending: 'Menunggu', confirmed: 'Dikonfirmasi', seated: 'Sudah duduk', noshow: 'Tidak datang', cancelled: 'Dibatalkan' };
  const ACTIONS = { pending: [['confirmed', 'Konfirmasi', 'primary'], ['cancelled', 'Tolak', 'danger']], confirmed: [['seated', 'Sudah duduk', 'primary'], ['noshow', 'Tidak datang', ''], ['cancelled', 'Batalkan', 'danger']] };
  let date = '', today = '', branch = 'all', seen = null;

  const branches = () => { const m = me(), all = K.branches(); return m.branch ? all.filter(b => b.id === m.branch.id) : all; };
  function fillBranches() {
    const list = branches(), sel = $('#rv-branch');
    sel.parentElement.hidden = list.length < 2;
    sel.innerHTML = (list.length > 1 ? '<option value="all">Semua cabang</option>' : '') + list.map(b => `<option value="${esc(b.code)}">${esc(b.name)}</option>`).join('');
    sel.value = list.length > 1 ? branch : (list[0] ? list[0].code : 'all');
    branch = sel.value;
  }
  const waLink = r => (window.WSAssist ? WSAssist.waLink(r.phone, `Halo ${r.name}, reservasi ${r.code} di ${r.branch.name} untuk ${r.people} orang pada ${r.date} pukul ${r.time.replace(':', '.')} sudah ${r.status === 'confirmed' ? 'kami konfirmasi. Sampai jumpa!' : 'kami terima. Kami konfirmasi sebentar lagi.'}`) : '');

  function render(d) {
    date = d.date; today = d.today; $('#rv-date').value = date;
    const b = $('#resv-badge'); b.textContent = d.waiting; b.hidden = !d.waiting;
    const seats = d.list.filter(r => ['pending', 'confirmed', 'seated'].includes(r.status)).reduce((a, r) => a + r.people, 0);
    $('#rv-list').innerHTML = d.list.length ? `<p class="muted">${d.list.length} reservasi, ${seats} kursi terpakai pada hari ini.</p>` + `<div class="rv-grid">${d.list.map(r => `
      <article class="rv" data-s="${esc(r.status)}">
        <div class="rv-top"><b class="rv-time">${esc(r.time.replace(':', '.'))}</b><span class="pill ${esc(r.status)}">${esc(LABEL[r.status])}</span></div>
        <div class="rv-name">${esc(r.name)} <span class="muted">· ${r.people} orang</span></div>
        <div class="muted">${esc(r.branch.name)} · Kode ${esc(r.code)}${r.note ? ` · ${esc(r.note)}` : ''}</div>
        <div class="muted"><a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>${waLink(r) ? ` · <a href="${esc(waLink(r))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</div>
        <div class="acts">${(ACTIONS[r.status] || []).map(([to, t, cls]) => `<button class="btn small ${cls}" data-id="${esc(r.id)}" data-to="${to}">${t}</button>`).join('')}</div>
      </article>`).join('')}</div>` : `<div class="empty">${K.ART}<strong>Belum ada reservasi</strong><p>Reservasi untuk ${date === today ? 'hari ini' : esc(date)} akan tampil di sini.</p></div>`;
  }
  async function load(quiet) {
    try {
      const d = await API('/reservations?tanggal=' + encodeURIComponent(date || '') + '&cabang=' + encodeURIComponent(branch));
      if (seen !== null && d.waiting > seen && !quiet) { K.toast('Ada reservasi baru menunggu konfirmasi.'); K.beep(); }
      seen = d.waiting; render(d);
    } catch (e) { if (!quiet) K.toast(e.message, true); }
  }
  $('#rv-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-to]'); if (!b) return;
    if (b.dataset.to === 'cancelled' && !confirm('Batalkan reservasi ini?')) return;
    b.disabled = true;
    try { await API('/reservations/' + encodeURIComponent(b.dataset.id), { method: 'PATCH', body: { status: b.dataset.to } }); await load(true); }
    catch (ex) { K.toast(ex.message, true); b.disabled = false; }
  });
  $('#rv-date').addEventListener('change', e => { date = e.target.value; load(); });
  $('#rv-branch').addEventListener('change', e => { branch = e.target.value; load(); });
  $('#rv-today').addEventListener('click', () => { date = ''; load(); });
  window.addEventListener('admin:tab', e => { if (e.detail === 'resv') { fillBranches(); load(); } });
  window.addEventListener('admin:ready', () => { fillBranches(); load(true); });
  window.addEventListener('admin:orders', () => load(true)); // aliran SSE yang sama memicu pembaruan
  setInterval(() => { if (!document.hidden) load(true); }, 60000);
})();
