/* Partikel latar: titik halus yang melayang pelan ke atas seperti uap. Berhenti saat tab tersembunyi; statis bila gerak dikurangi. */
(function () {
  'use strict';
  var c = document.createElement('canvas'); c.id = 'bg-dust'; c.setAttribute('aria-hidden', 'true');
  document.body.insertBefore(c, document.body.firstChild);
  var ctx = c.getContext('2d'), W = 0, H = 0, P = [], raf = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function rgb() { return getComputedStyle(document.documentElement).getPropertyValue('--dust').trim() || '241, 238, 232'; }
  function make(y) { return { x: Math.random() * W, y: y == null ? Math.random() * H : y, r: 1 + Math.random() * 2.6, v: 6 + Math.random() * 14, a: .08 + Math.random() * .16, ph: Math.random() * 6.28, sw: 8 + Math.random() * 18 }; }
  function size() {
    W = window.innerWidth; H = window.innerHeight; c.width = W * dpr; c.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var n = Math.round(Math.min(46, Math.max(16, W * H / 32000)));
    P = []; for (var i = 0; i < n; i++) P.push(make());
  }
  var last = 0;
  function draw(t, still) {
    var dt = Math.min(.05, (t - last) / 1000) || 0; last = t;
    ctx.clearRect(0, 0, W, H); var col = rgb();
    for (var i = 0; i < P.length; i++) {
      var p = P[i];
      if (!still) { p.y -= p.v * dt; if (p.y < -10) P[i] = p = make(H + 10); }
      var x = p.x + Math.sin(t / 2600 + p.ph) * p.sw;
      var fade = Math.min(1, Math.max(0, p.y / (H * .25)), (H - p.y) / 60 + .3);
      ctx.beginPath(); ctx.arc(x, p.y, p.r, 0, 6.2832); ctx.fillStyle = 'rgba(' + col + ',' + (p.a * fade).toFixed(3) + ')'; ctx.fill();
    }
  }
  function loop(t) { draw(t, false); raf = requestAnimationFrame(loop); }
  function start() { if (reduce) { draw(0, true); return; } cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); }
  window.addEventListener('resize', function () { size(); if (reduce) draw(0, true); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) cancelAnimationFrame(raf); else start(); });
  new MutationObserver(function () { if (reduce) draw(0, true); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  size(); start();
})();
