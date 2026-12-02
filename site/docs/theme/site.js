// The only script of the site (a file, so the CSP keeps script-src 'self'):
// copy buttons, the mobile menu, the "on this page" highlight and search over
// /search.json (built by build.mjs, fetched on first use).
(function () {
  'use strict';
  var body = document.body;

  // ------------------------------------------------------------ diagrams
  // Mermaid is loaded only where a page has a diagram.
  if (document.querySelector('pre.mermaid')) {
    var mm = document.createElement('script');
    mm.src = '/assets/mermaid.min.js';
    mm.onload = function () {
      var css = getComputedStyle(document.documentElement);
      var v = function (n) { return css.getPropertyValue(n).trim(); };
      window.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'base', fontFamily: v('--font'),
        flowchart: { useMaxWidth: false },
        themeVariables: { background: v('--surface'), primaryColor: v('--surface-2'), primaryTextColor: v('--text'),
          primaryBorderColor: v('--edge-line'), lineColor: v('--text-3'), secondaryColor: v('--surface-3'),
          tertiaryColor: v('--surface'), fontSize: '14px' } });
      window.mermaid.run({ querySelector: 'pre.mermaid' });
    };
    document.head.appendChild(mm);
  }

  // ---------------------------------------------------------- copy code
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('.codeblock .copy');
    if (!btn) return;
    var code = btn.parentNode.querySelector('code');
    var done = function () {
      btn.textContent = 'copied';
      btn.classList.add('done');
      setTimeout(function () { btn.textContent = 'copy'; btn.classList.remove('done'); }, 1400);
    };
    if (navigator.clipboard) navigator.clipboard.writeText(code.textContent).then(done, function () {});
  });

  // -------------------------------------------------------- mobile menu
  var menu = document.querySelector('.wb-menu');
  var scrim = document.querySelector('.scrim');
  function setNav(open) {
    body.classList.toggle('nav-open', open);
    if (menu) menu.setAttribute('aria-expanded', String(open));
    if (scrim) scrim.hidden = !open;
  }
  if (menu && document.getElementById('sidebar')) {
    menu.addEventListener('click', function () { setNav(!body.classList.contains('nav-open')); });
    if (scrim) scrim.addEventListener('click', function () { setNav(false); });
  } else if (menu) {
    menu.hidden = true;
  }

  // ------------------------------------------------- on this page (TOC)
  var tocLinks = Array.prototype.slice.call(document.querySelectorAll('.toc a'));
  if (tocLinks.length && 'IntersectionObserver' in window) {
    var byId = {};
    tocLinks.forEach(function (a) { byId[decodeURIComponent(a.hash.slice(1))] = a; });
    var visible = {};
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { visible[en.target.id] = en.isIntersecting; });
      var first = null;
      tocLinks.some(function (a) {
        var id = decodeURIComponent(a.hash.slice(1));
        if (visible[id]) { first = a; return true; }
        return false;
      });
      if (!first) return;
      tocLinks.forEach(function (a) { a.classList.toggle('on', a === first); });
    }, { rootMargin: '-100px 0px -60% 0px' });
    Object.keys(byId).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) observer.observe(el);
    });
  }

  // ------------------------------------------------------------- search
  var index = null;
  var overlay = null;
  var input = null;
  var results = null;
  var selected = 0;
  var lastFocus = null;

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function highlight(text, terms) {
    var out = esc(text);
    terms.forEach(function (t) {
      if (t.length < 2) return;
      out = out.replace(new RegExp('(' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig'), '<mark>$1</mark>');
    });
    return out;
  }
  function snippet(text, terms) {
    var lower = text.toLowerCase();
    var at = -1;
    terms.some(function (t) { at = lower.indexOf(t); return at >= 0; });
    if (at < 0) return '';
    var start = Math.max(0, at - 50);
    return (start > 0 ? '…' : '') + text.slice(start, at + 90) + '…';
  }
  function score(doc, terms) {
    var total = 0;
    var t = doc.t.toLowerCase();
    var h = doc.h.join(' ').toLowerCase();
    var d = doc.d.toLowerCase();
    var x = doc.x.toLowerCase();
    for (var i = 0; i < terms.length; i++) {
      var term = terms[i];
      var s = 0;
      if (t.indexOf(term) >= 0) s += t.indexOf(term) === 0 ? 14 : 10;
      if (h.indexOf(term) >= 0) s += 6;
      if (d.indexOf(term) >= 0) s += 4;
      if (x.indexOf(term) >= 0) s += 1 + Math.min(3, x.split(term).length - 2);
      if (!s) return 0;
      total += s;
    }
    return total;
  }
  function render() {
    var q = input.value.trim().toLowerCase();
    if (!index) { results.innerHTML = '<li class="search-empty">Loading…</li>'; return; }
    if (!q) { results.innerHTML = '<li class="search-empty">Type to search every page and heading.</li>'; return; }
    var terms = q.split(/\s+/).filter(Boolean);
    var hits = index.map(function (doc) { return { doc: doc, s: score(doc, terms) }; })
      .filter(function (r) { return r.s > 0; })
      .sort(function (a, b) { return b.s - a.s; })
      .slice(0, 12);
    if (!hits.length) { results.innerHTML = '<li class="search-empty">Nothing found for “' + esc(q) + '”.</li>'; return; }
    selected = 0;
    results.innerHTML = hits.map(function (r, i) {
      var doc = r.doc;
      var head = null;
      doc.h.some(function (h) { if (terms.every(function (t) { return h.toLowerCase().indexOf(t) >= 0; })) { head = h; return true; } return false; });
      var href = doc.u + (head ? '#' + head.toLowerCase().replace(/[`*_]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '');
      var sub = head ? doc.s + ' › ' + head : doc.s;
      var text = snippet(doc.x, terms) || doc.d;
      return '<li' + (i === 0 ? ' class="on"' : '') + '><a href="' + esc(href) + '"><b>' + highlight(doc.t, terms) + '</b><span>' + esc(sub) + '</span><span>' + highlight(text, terms) + '</span></a></li>';
    }).join('');
  }
  function move(delta) {
    var items = results.querySelectorAll('li a');
    if (!items.length) return;
    selected = (selected + delta + items.length) % items.length;
    Array.prototype.forEach.call(results.children, function (li, i) { li.classList.toggle('on', i === selected); });
    items[selected].scrollIntoView({ block: 'nearest' });
  }
  function build() {
    overlay = document.createElement('div');
    overlay.className = 'search-backdrop';
    overlay.hidden = true;
    overlay.innerHTML = '<div class="search-box" role="dialog" aria-modal="true" aria-label="Search the docs">' +
      '<label class="search-input"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M10.5 10.5 14 14" stroke="currentColor" stroke-width="1.5"/></svg>' +
      '<input type="search" placeholder="Search the docs" autocomplete="off" spellcheck="false" aria-label="Search"><kbd>esc</kbd></label>' +
      '<ul class="search-results" role="listbox"></ul>' +
      '<div class="search-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span></div></div>';
    body.appendChild(overlay);
    input = overlay.querySelector('input');
    results = overlay.querySelector('.search-results');
    input.addEventListener('input', render);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') {
        var a = results.querySelectorAll('li a')[selected];
        if (a) { e.preventDefault(); window.location.href = a.getAttribute('href'); close(); }
      }
    });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
  }
  function open() {
    if (!overlay) build();
    lastFocus = document.activeElement;
    overlay.hidden = false;
    input.value = '';
    render();
    input.focus();
    if (!index) {
      fetch('/search.json').then(function (r) { return r.json(); }).then(function (data) { index = data; render(); })
        .catch(function () { results.innerHTML = '<li class="search-empty">Search is unavailable right now.</li>'; });
    }
  }
  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-search]')) { e.preventDefault(); open(); }
  });
  document.addEventListener('keydown', function (e) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') || (e.target && e.target.isContentEditable);
    if (e.key === 'Escape') { close(); setNav(false); return; }
    if (typing) return;
    if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); open(); }
  });
})();
