// Paints the saved Omarchy theme before the first frame. src/lib/themes.js
// stores the computed CSS variables on every theme change; this file only
// replays them (kept tiny on purpose: it blocks rendering, and the CSP
// forbids inline scripts). Without a saved theme the stylesheet defaults apply.
(function () {
  try {
    var d = document.documentElement;
    var saved = JSON.parse(localStorage.getItem('oop-omarchy-vars') || 'null');
    if (!saved || !saved.vars) return;
    for (var k in saved.vars) if (k.indexOf('--') === 0) d.style.setProperty(k, String(saved.vars[k]));
    d.dataset.theme = saved.mode === 'light' ? 'light' : 'dark';
    d.dataset.style = saved.style === 'formal' ? 'formal' : 'omarchy';
  } catch (e) { /* storage blocked or corrupt: defaults apply */ }
})();
