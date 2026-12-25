/* Mode terang atau gelap. Tanpa pilihan, ikut pengaturan perangkat. Pilihan disimpan di peramban. */
(function () {
  var K = 'ws-theme', root = document.documentElement;
  function read() { try { return localStorage.getItem(K); } catch (e) { return null; } }
  function save(v) { try { localStorage.setItem(K, v); } catch (e) {} }
  var saved = read();
  if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved);
  function current() {
    var t = root.getAttribute('data-theme');
    if (t) return t;
    return window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  var SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/></svg>';
  function paint() {
    var t = current(), next = t === 'light' ? 'Mode gelap' : 'Mode terang';
    document.querySelectorAll('[data-theme-toggle]').forEach(function (b) {
      b.innerHTML = (t === 'light' ? MOON : SUN) + '<span class="lbl">' + next + '</span>';
      b.setAttribute('aria-label', 'Ganti ke ' + next.toLowerCase());
    });
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', t === 'light' ? '#f4f5f8' : '#12151c');
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-theme-toggle]');
    if (!b) return;
    var n = current() === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', n); save(n); paint();
  });
  if (window.matchMedia) matchMedia('(prefers-color-scheme: light)').addEventListener('change', paint);
  document.addEventListener('DOMContentLoaded', paint);
})();
