// Pasang di layar utama: mendaftarkan service worker dan menyediakan tombol pasang.
(() => {
  'use strict';
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => { /* abaikan */ }));
  }

  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const btns = () => [...document.querySelectorAll('[data-install]')];
  let deferred = null;

  const show = on => btns().forEach(b => { b.hidden = !on; });
  const refresh = () => show(!standalone() && (!!deferred || ios));

  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; refresh(); });
  window.addEventListener('appinstalled', () => { deferred = null; show(false); });
  document.addEventListener('DOMContentLoaded', refresh);

  document.addEventListener('click', async e => {
    if (!e.target.closest('[data-install]')) return;
    if (deferred) {
      deferred.prompt();
      try { await deferred.userChoice; } catch { /* abaikan */ }
      deferred = null; refresh();
    } else if (ios) {
      const d = document.getElementById('install-dialog');
      if (d && !d.open) d.showModal();
    }
  });
})();

// Transisi antar halaman (View Transitions) bersifat tambahan: bila browser membatalkannya
// (mis. halaman tujuan lambat tampil), halaman tetap dibuka normal tanpa error di konsol.
const quiet = e => {
  const t = e.viewTransition;
  if (t) for (const k of ['ready', 'finished', 'updateCallbackDone']) t[k] && t[k].catch(() => {});
};
window.addEventListener('pagereveal', quiet);
window.addEventListener('pageswap', quiet);
