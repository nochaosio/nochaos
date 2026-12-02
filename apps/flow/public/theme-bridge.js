// Theme bridge: inside the portal (iframe at /flow), the lab paints itself
// with the portal's theme. The portal posts {type: 'oop-theme', vars} with
// the colour tokens (--bg, --panel, --line, --text, --muted, --blue, ...);
// the lab asks for them once it loads. Same origin only.
(function () {
  if (window.parent === window) return;
  const apply = (msg) => {
    if (!msg || msg.type !== 'oop-theme' || !msg.vars) return;
    const root = document.documentElement;
    for (const [k, v] of Object.entries(msg.vars)) if (/^--[a-z-]+$/.test(k) && typeof v === 'string' && v) root.style.setProperty(k, v);
    if (msg.scheme) root.style.colorScheme = msg.scheme;
    if (msg.font) root.style.setProperty('--mono', msg.font);
  };
  window.addEventListener('message', (e) => { if (e.origin === location.origin) apply(e.data); });
  try { window.parent.postMessage({ type: 'oop-theme-request' }, location.origin); } catch (e) { /* not framed by the portal */ }
})();
