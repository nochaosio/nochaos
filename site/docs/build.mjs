// Builds docs.nochaos.io: content/**/*.md -> dist/ as plain HTML pages,
// with the portal's look (theme/styles.css) and no client framework.
//
//   node build.mjs           build into dist/
//   node build.mjs --check   build, then fail on broken internal links
//   node build.mjs --watch   rebuild on change and serve dist/ on :4000
//
// A page is a Markdown file with a small front matter (title, description,
// order; blog posts also date). The directory is the section (SECTIONS below,
// the numbered workspaces of the top bar). Extras on top of GitHub Markdown:
// callouts (> [!NOTE] / [!TIP] / [!WARNING]) and ```flow blocks, one row of
// boxes per line: `Title | detail -> Title | detail`.

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import { fieldCells } from './theme/pixel.js';
import { wordmarkRuns } from './theme/wordmark.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const CONTENT = join(ROOT, 'content');
const THEME = join(ROOT, 'theme');
const DIST = join(ROOT, 'dist');

export const SITE = {
  name: 'nochaos docs',
  url: 'https://docs.nochaos.io',
  app: 'https://nochaos.io',
  ingest: 'https://ingest.nochaos.io',
};

// Order of the top bar. `home` is the landing page of the section.
// The navigation column, in the order of the product's own menu: getting
// data in, then one group per menu group of the portal, then the account,
// the modules (architecture and maturity of each) and the reference.
// `home` is the landing page of the section.
export const SECTIONS = [
  { id: 'start', label: 'Start', home: '/start/quickstart/' },
  { id: 'send-data', label: 'Send data', home: '/send-data/endpoints/' },
  { id: 'respond', label: 'Respond', home: '/respond/alerts/' },
  { id: 'apm', label: 'APM', home: '/apm/services/' },
  { id: 'infrastructure', label: 'Infrastructure', home: '/infrastructure/hosts-and-kubernetes/' },
  { id: 'explore', label: 'Explore', home: '/explore/logs/' },
  { id: 'dashboards', label: 'Dashboards', home: '/dashboards/dashboards/' },
  { id: 'reliability', label: 'Reliability', home: '/reliability/slos/' },
  { id: 'frontend', label: 'Frontend', home: '/frontend/web-vitals-and-sessions/' },
  { id: 'ai', label: 'AI observability', home: '/ai/llm/' },
  { id: 'account', label: 'Account', home: '/account/members-and-roles/' },
  { id: 'modules', label: 'Modules', home: '/modules/' },
  { id: 'reference', label: 'Reference', home: '/reference/architecture/' },
  { id: 'tdd', label: 'TDD', home: '/tdd/' },
  { id: 'blog', label: 'Blog', home: '/blog/' },
];

// ------------------------------------------------------------- content

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : extname(n) === '.md' ? [p] : [];
  });
}

export function frontMatter(src) {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(src);
  if (!m) return { meta: {}, body: src };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^"(.*)"$/, '$1');
  }
  return { meta, body: src.slice(m[0].length) };
}

export const slugify = (s) => String(s).toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '')
  .replace(/[`*_]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function loadPages() {
  const pages = walk(CONTENT).map((file) => {
    const rel = relative(CONTENT, file).replace(/\\/g, '/');
    const { meta, body } = frontMatter(readFileSync(file, 'utf8'));
    const parts = rel.replace(/\.md$/, '').split('/');
    const section = parts.length > 1 ? parts[0] : null;
    const slug = parts.at(-1);
    const url = rel === 'index.md' ? '/' : slug === 'index' ? `/${parts.slice(0, -1).join('/')}/` : `/${parts.join('/')}/`;
    if (!meta.title) throw new Error(`${rel}: front matter needs a title`);
    return { file: rel, url, section, slug, body, title: meta.title, description: meta.description || '',
      order: Number(meta.order || 999), date: meta.date || '', author: meta.author || '' };
  });
  const bySection = new Map(SECTIONS.map((s) => [s.id, []]));
  for (const p of pages) {
    if (p.section && !bySection.has(p.section)) throw new Error(`${p.file}: unknown section "${p.section}"`);
    if (p.section) bySection.get(p.section).push(p);
  }
  for (const [id, list] of bySection) {
    list.sort(id === 'blog'
      ? (a, b) => (a.slug === 'index' ? -1 : b.slug === 'index' ? 1 : b.date.localeCompare(a.date))
      : (a, b) => a.order - b.order || a.title.localeCompare(b.title));
  }
  return { pages, bySection };
}

// ------------------------------------------------------------ markdown

function flowBlock(src) {
  const rows = src.trim().split('\n').filter(Boolean).map((line) => line.split('->').map((node) => {
    const [title, ...rest] = node.split('|').map((s) => s.trim());
    return `<div class="flow-node"><b>${esc(title)}</b>${rest.length ? `<span>${esc(rest.join(', '))}</span>` : ''}</div>`;
  }).join('<div class="flow-arrow" aria-hidden="true"></div>'));
  return `<div class="flow" role="img" aria-label="Flow diagram">${rows.map((r) => `<div class="flow-row">${r}</div>`).join('')}</div>`;
}

const CALLOUTS = { NOTE: 'Note', TIP: 'Tip', WARNING: 'Warning', IMPORTANT: 'Important' };

function markdown(page) {
  const toc = [];
  const md = new Marked({ gfm: true });
  md.use({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const id = slugify(html);
        if (depth === 2 || depth === 3) toc.push({ id, depth, text: html.replace(/<[^>]+>/g, '') });
        if (depth === 1) return `<h2>${html}</h2>\n`;
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-label="Link to this section">#</a>${html}</h${depth}>\n`;
      },
      code({ text, lang }) {
        if (lang === 'flow') return flowBlock(text);
        // Rendered in the browser by theme/public/mermaid.min.js (site.js loads it
        // only on pages that have a diagram).
        if (lang === 'mermaid') return `<pre class="mermaid">${esc(text)}</pre>\n`;
        const label = lang ? `<span class="code-lang">${esc(lang)}</span>` : '';
        return `<div class="codeblock">${label}<button class="copy" type="button" aria-label="Copy code">copy</button><pre><code${lang ? ` class="language-${esc(lang)}"` : ''}>${esc(text.replace(/\n$/, ''))}</code></pre></div>\n`;
      },
      // A table with aligned columns (`:---:` or `---:`) holds values to compare:
      // it becomes a grid of equal columns with the values centered. A header
      // row of empty cells (`| | |`) is a key/value list: no header at all.
      table(token) {
        const grid = token.align.some(Boolean);
        const cls = (c) => (grid && c.align ? ' class="c"' : '');
        const cell = (c, tag) => `<${tag}${cls(c)}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        const empty = token.header.every((c) => !c.text.trim());
        const head = empty ? '' : `<thead><tr>${token.header.map((c) => cell(c, 'th')).join('')}</tr></thead>`;
        const body = token.rows.map((r) => `<tr>${r.map((c) => cell(c, 'td')).join('')}</tr>`).join('');
        const kind = grid ? ' table-grid' : empty ? ' table-kv' : '';
        const cols = grid ? ` style="--cols:${token.header.length}"` : '';
        return `<div class="table-wrap"><table class="table${kind}"${cols}>${head}<tbody>${body}</tbody></table></div>\n`;
      },
      // A paragraph holding only an image is a screenshot: a figure with its
      // alt text as the caption, linking to the full-size file.
      paragraph({ tokens }) {
        const only = tokens.filter((t) => !(t.type === 'text' && !t.text.trim()));
        if (only.length === 1 && only[0].type === 'image') {
          const { href, text } = only[0];
          return `<figure class="shot"><a href="${esc(href)}" target="_blank" rel="noopener"><img src="${esc(href)}" alt="${esc(text)}" width="1440" height="900" loading="lazy" decoding="async"></a><figcaption>${esc(text)}</figcaption></figure>\n`;
        }
        return `<p>${this.parser.parseInline(tokens)}</p>\n`;
      },
      blockquote({ tokens }) {
        const html = this.parser.parse(tokens);
        const m = /^<p>\[!(NOTE|TIP|WARNING|IMPORTANT)\]\s*/.exec(html);
        if (!m) return `<blockquote>${html}</blockquote>\n`;
        const kind = m[1].toLowerCase();
        return `<div class="callout ${kind}"><div class="callout-title">${CALLOUTS[m[1]]}</div><p>${html.slice(m[0].length)}</div>\n`;
      },
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        const external = /^https?:\/\//.test(href) && !href.startsWith(SITE.url);
        return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}${external ? ' rel="noopener" target="_blank"' : ''}>${text}</a>`;
      },
    },
  });
  const html = md.parse(page.body);
  return { html, toc };
}

const plain = (body) => body.replace(/```[\s\S]*?```/g, ' ').replace(/<[^>]+>/g, ' ').replace(/[#>*_`|[\]()-]/g, ' ')
  .replace(/\s+/g, ' ').trim();

// -------------------------------------------------------------- pixel art

function wordmarkSvg({ className = '', rise = false, title = 'nochaos' } = {}) {
  const { runs, width, height } = wordmarkRuns('nochaos');
  const rects = runs.map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="1.08" class="wm-${r.band}"${rise ? ` style="--x:${r.x};--y:${r.y}"` : ''}/>`).join('');
  return `<svg class="wordmark ${rise ? 'rise' : ''} ${className}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges" role="img" aria-label="${title}">${rects}</svg>`;
}

function pixelField({ cols = 64, rows = 14, seed = 7, density = 0.1 } = {}) {
  const cells = fieldCells(cols, rows, { seed, density });
  const rects = cells.map((c, i) => `<rect x="${c.x * 2}" y="${c.y * 2}" width="1" height="1" class="pf-${c.tone}"${c.tone === 'lit' ? ` style="animation-delay:${(i % 9) * 0.7}s"` : ''}/>`).join('');
  return `<svg class="pixel-field" viewBox="0 0 ${cols * 2} ${rows * 2}" preserveAspectRatio="xMidYMid slice" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
}

// ---------------------------------------------------------------- layout

function topbar(active, assets) {
  return `<header class="waybar">
  <button class="wb-item wb-menu" type="button" aria-label="Menu" aria-controls="sidebar" aria-expanded="false"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor" stroke-width="1.6" fill="none"/></svg></button>
  <a class="wb-logo" href="/" aria-label="nochaos docs, home">${wordmarkSvg({ className: 'mono', title: 'nochaos' })}<span class="wb-tag">docs</span></a>
  <div class="wb-right">
    <button class="wb-item wb-launch" type="button" data-search aria-label="Search the docs"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M10.5 10.5 14 14" stroke="currentColor" stroke-width="1.5"/></svg><span>Search docs</span><kbd>/</kbd></button>
    <a class="wb-item wb-user" href="${SITE.app}">Open app</a>
  </div>
</header>`;
}

function statusline(page, extra = '') {
  const path = page.url === '/' ? '~' : `~${page.url.replace(/\/$/, '')}`;
  return `<footer class="statusline" aria-label="Status line">
  <span class="sl-mode">DOCS</span>
  <span class="sl-seg"><b>${esc(path)}</b></span>
  ${extra}
  <span class="sl-seg sl-wide">OpenTelemetry-native observability</span>
  <span class="sl-fill"></span>
  <span class="sl-seg sl-wide"><a href="${SITE.app}">nochaos.io</a></span>
  <span class="sl-seg sl-theme">kanagawa</span>
</footer>`;
}

function sidebar(page, bySection) {
  const groups = SECTIONS.map((s) => {
    const list = bySection.get(s.id).filter((p) => s.id !== 'blog' || p.slug === 'index');
    if (!list.length) return '';
    const on = s.id === page?.section;
    const items = list.map((p) => `<li><a href="${p.url}"${p.url === page?.url ? ' class="on" aria-current="page"' : ''}>${esc(p.slug === 'index' ? (s.id === 'modules' ? 'All modules' : s.label) : p.title)}</a></li>`).join('');
    return `<details class="side-group"${on || !page?.section ? ' open' : ''}><summary class="side-title">${s.label}</summary><ul>${items}</ul></details>`;
  }).join('');
  return `<nav class="sidebar" id="sidebar" aria-label="Documentation">${groups}</nav>`;
}

function head(page, assets) {
  const title = page.url === '/' ? 'nochaos docs' : `${page.title} | nochaos docs`;
  const desc = page.description || 'Documentation for nochaos, OpenTelemetry-native observability.';
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${SITE.url}${page.url}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE.url}${page.url}">
<meta property="og:type" content="${page.section === 'blog' && page.slug !== 'index' ? 'article' : 'website'}">
<meta name="theme-color" content="#1f1f28">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/atom+xml" title="nochaos blog" href="/blog/feed.xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${assets.css}">
<script src="${assets.js}" defer></script>
</head>`;
}

function fmtDate(d) {
  if (!d) return '';
  return new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function docPage(page, ctx) {
  const { html, toc } = markdown(page);
  const { bySection, assets } = ctx;
  const sec = SECTIONS.find((s) => s.id === page.section);
  const list = bySection.get(page.section).filter((p) => page.section !== 'blog' || p.slug !== 'index');
  const idx = list.indexOf(page);
  const isPost = page.section === 'blog';
  const prev = isPost ? list[idx + 1] : list[idx - 1];
  const next = isPost ? list[idx - 1] : list[idx + 1];
  const pager = (prev || next) ? `<nav class="pager" aria-label="Pages">
    ${prev ? `<a class="card pager-prev" href="${prev.url}"><span class="eyebrow">${isPost ? 'Older' : 'Previous'}</span><b>${esc(prev.title)}</b></a>` : '<span></span>'}
    ${next ? `<a class="card pager-next" href="${next.url}"><span class="eyebrow">${isPost ? 'Newer' : 'Next'}</span><b>${esc(next.title)}</b></a>` : '<span></span>'}
  </nav>` : '';
  const tocHtml = toc.length > 1 ? `<aside class="toc" aria-label="On this page"><div class="eyebrow">On this page</div><ul>${toc.map((t) => `<li class="d${t.depth}"><a href="#${t.id}">${t.text}</a></li>`).join('')}</ul></aside>` : '<aside class="toc"></aside>';
  const crumbs = `<div class="crumbs"><a class="crumb-home" href="/">docs</a><span class="crumb-sep">/</span><a href="${sec.home}">${sec.label.toLowerCase()}</a>${page.slug !== 'index' ? `<span class="crumb-sep">/</span><span class="current">${esc(page.slug)}</span>` : ''}</div>`;
  const byline = isPost && page.date ? `<div class="byline"><time datetime="${page.date}">${fmtDate(page.date)}</time>${page.author ? `, by ${esc(page.author)}` : ''}</div>` : '';
  return `${head(page, assets)}
<body>
<a class="skip-link" href="#main">Skip to content</a>
${topbar(page.section, assets)}
<div class="groupbar">${crumbs}</div>
<div class="layout">
${sidebar(page, bySection)}
<main class="doc" id="main" tabindex="-1">
  <header class="page-header"><div class="page-title">
    <span class="eyebrow">${esc(sec.label)}</span>
    <h1>${esc(page.title)}</h1>
    ${byline}
    ${page.description ? `<p class="lead">${esc(page.description)}</p>` : ''}
  </div></header>
  <article class="prose">${html}</article>
  ${pager}
</main>
${tocHtml}
</div>
<div class="scrim" hidden></div>
${statusline(page)}
</body>
</html>
`;
}

function blogIndex(page, ctx) {
  const posts = ctx.bySection.get('blog').filter((p) => p.slug !== 'index');
  const body = posts.map((p) => `<a class="card post-card" href="${p.url}">
    <span class="eyebrow"><time datetime="${p.date}">${fmtDate(p.date)}</time></span>
    <h2>${esc(p.title)}</h2>
    <p>${esc(p.description)}</p>
    <span class="more">Read →</span>
  </a>`).join('\n');
  const intro = markdown(page).html;
  return docPage({ ...page, body: '' }, ctx).replace('<article class="prose"></article>', `<article class="prose">${intro}</article><div class="post-list">${body}</div>`);
}

function homePage(page, ctx) {
  const { bySection, assets } = ctx;
  const { html } = markdown(page);
  const posts = bySection.get('blog').filter((p) => p.slug !== 'index');
  // One card per section.
  const cards = SECTIONS.map((s, i) => {
    const list = s.id === 'blog' ? posts : bySection.get(s.id);
    const blurb = { start: 'Create an account, get an API key and see your first trace in a few minutes.',
      'send-data': 'OTLP endpoints, SDKs, the Collector, Kubernetes, hosts, events, browsers and heartbeats.',
      explore: 'Logs, metrics, business events and the telemetry flow lab.',
      account: 'Usage and limits, members and roles, security, data privacy, schema changes.',
      respond: 'Alert rules and where notifications go.',
      apm: 'Services, the service map, traces, deployments and failure patterns.',
      infrastructure: 'Hosts and Kubernetes.',
      dashboards: 'Dashboards over metrics, logs, spans and events.',
      reliability: 'SLOs, synthetic probes and heartbeats.',
      frontend: 'Web vitals and sessions of real visitors.',
      ai: 'Cost and behaviour of LLM calls, and the MCP server.',
      modules: 'Architecture, data paths and maturity of every module.',
      reference: 'How the platform works, ingestion responses, limits and troubleshooting.',
      tdd: 'The Technical Design Document of the platform.',
      blog: 'What changed in the product and why, written by the people building it.' }[s.id];
    return `<a class="card home-card" href="${s.home}">
      <span class="home-n">${String(i + 1).padStart(2, '0')}</span>
      <h2>${s.label}</h2>
      <p>${blurb}</p>
      <ul>${list.slice(0, 4).map((p) => `<li>${esc(p.title)}</li>`).join('')}</ul>
    </a>`;
  }).join('\n');
  const shots = [
    ['services', 'APM: RED for every service', '/apm/services/'],
    ['service-map', 'Service map from your traces', '/apm/service-map/'],
    ['web-vitals', 'Web vitals from real visitors', '/frontend/web-vitals-and-sessions/'],
  ].map(([img, cap, href]) => `<a class="card shot-card" href="${href}"><img src="/screens/${img}.webp" alt="${cap}" width="1440" height="900" loading="lazy" decoding="async"><span>${cap}</span></a>`).join('');
  const latest = posts.slice(0, 2).map((p) => `<a class="card post-card" href="${p.url}">
    <span class="eyebrow"><time datetime="${p.date}">${fmtDate(p.date)}</time></span><h2>${esc(p.title)}</h2><p>${esc(p.description)}</p></a>`).join('');
  return `${head(page, assets)}
<body class="home">
<a class="skip-link" href="#main">Skip to content</a>
${topbar(null, assets)}
<div class="layout layout-home">
${sidebar(null, bySection)}
<main id="main" tabindex="-1">
<section class="hero">
  ${pixelField({ cols: 72, rows: 18, seed: 11, density: 0.09 })}
  <div class="hero-inner">
    ${wordmarkSvg({ className: 'hero-wordmark', rise: true })}
    <div class="hero-tagline">Documentation</div>
    <h1>Everything you need to observe<br>your services with OpenTelemetry.</h1>
    <p class="lead">One endpoint and one API key for traces, metrics, logs, events and browser sessions. These pages explain how to send them, what each screen answers and how your account works.</p>
    <div class="hero-why card">
      <span class="eyebrow">How it is built</span>
      <p>nochaos is a layer on top of open-source tools you already know: OpenTelemetry, VictoriaMetrics, VictoriaLogs, VictoriaTraces, ClickHouse, Grafana, Kafka and Flink. The platform is a backbone (accounts, permissions, flags) and every feature is a module with its own architecture. The Modules section shows how each one works and how mature it is.</p>
    </div>
    <div class="hero-actions">
      <a class="btn primary" href="/start/quickstart/">Quickstart</a>
      <a class="btn" href="/send-data/endpoints/">Ingestion endpoints</a>
      <a class="btn" href="/modules/">Modules and maturity</a>
    </div>
  </div>
</section>
<section class="home-body">
  <div class="home-head"><span class="eyebrow">A look inside</span><h2>The portal, with sample traffic</h2></div>
  <figure class="shot home-hero-shot"><a href="/apm/services/"><img src="/screens/overview.webp" alt="The Overview of an installation with sample traffic" width="1440" height="900" decoding="async"></a><figcaption>Overview: RED of the busiest services, errors, alerts and ingestion on one screen.</figcaption></figure>
  <div class="home-shots">${shots}</div>
  <div class="home-head"><span class="eyebrow">The docs</span><h2>Organized like the product's menu</h2></div>
  <div class="home-grid">${cards}</div>
  <div class="home-split">
    <div class="prose">${html}</div>
    <div class="home-posts"><div class="row-between"><span class="eyebrow">From the blog</span><a class="small" href="/blog/">All posts →</a></div>${latest}</div>
  </div>
</section>
</main>
</div>
<div class="scrim" hidden></div>
${statusline(page)}
</body>
</html>
`;
}

function notFound(ctx) {
  const page = { url: '/404/', title: 'Page not found', section: null, slug: '404', description: '' };
  return `${head(page, ctx.assets)}
<body class="home">
${topbar(null, ctx.assets)}
<main id="main" class="nf"><section class="hero">${pixelField({ cols: 64, rows: 14, seed: 404, density: 0.1 })}
<div class="hero-inner"><div class="hero-tagline">404</div><h1>This page is not in the docs.</h1>
<p class="lead">It may have moved. Try the search, or start from the home page.</p>
<div class="hero-actions"><a class="btn primary" href="/">Docs home</a><button class="btn" type="button" data-search>Search <kbd>/</kbd></button></div></div></section></main>
${statusline(page)}
</body></html>
`;
}

// ----------------------------------------------------------------- build

function hashed(name, content) {
  const h = createHash('sha256').update(content).digest('hex').slice(0, 10);
  const ext = extname(name);
  return `/assets/${name.slice(0, -ext.length)}.${h}${ext}`;
}

function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export function build() {
  rmSync(DIST, { recursive: true, force: true });
  const { pages, bySection } = loadPages();

  const css = readFileSync(join(THEME, 'styles.css'));
  const js = readFileSync(join(THEME, 'site.js'));
  const assets = { css: hashed('styles.css', css), js: hashed('site.js', js) };
  write(join(DIST, assets.css), css);
  write(join(DIST, assets.js), js);
  cpSync(join(THEME, 'public'), DIST, { recursive: true });
  // Diagrams of the Modules pages (```mermaid): the library is served from
  // this site, because the CSP allows scripts from 'self' only.
  const mermaid = join(ROOT, 'node_modules/mermaid/dist/mermaid.min.js');
  if (existsSync(mermaid)) cpSync(mermaid, join(DIST, 'assets/mermaid.min.js'));

  const ctx = { bySection, assets };
  for (const page of pages) {
    const out = page.url === '/' ? homePage(page, ctx)
      : page.section === 'blog' && page.slug === 'index' ? blogIndex(page, ctx)
        : docPage(page, ctx);
    write(join(DIST, page.url, 'index.html'), out);
  }
  write(join(DIST, '404.html'), notFound(ctx));

  // Search: titles, headings and text of every page, fetched on first use.
  const index = pages.filter((p) => p.url !== '/').map((p) => ({
    u: p.url, t: p.title, s: SECTIONS.find((s) => s.id === p.section)?.label || '',
    d: p.description, h: [...p.body.matchAll(/^#{2,3} (.+)$/gm)].map((m) => m[1].replace(/[`*]/g, '')),
    x: plain(p.body).slice(0, 4000),
  }));
  write(join(DIST, 'search.json'), JSON.stringify(index));

  const urls = pages.map((p) => `<url><loc>${SITE.url}${p.url}</loc></url>`).join('');
  write(join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>\n`);
  write(join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE.url}/sitemap.xml\n`);

  const posts = bySection.get('blog').filter((p) => p.slug !== 'index');
  const entries = posts.map((p) => `<entry><title>${esc(p.title)}</title><link href="${SITE.url}${p.url}"/><id>${SITE.url}${p.url}</id><updated>${p.date}T12:00:00Z</updated><summary>${esc(p.description)}</summary></entry>`).join('');
  write(join(DIST, 'blog/feed.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom"><title>nochaos blog</title><link href="${SITE.url}/blog/"/><id>${SITE.url}/blog/</id><updated>${(posts[0]?.date || '2026-01-01')}T12:00:00Z</updated>${entries}</feed>\n`);

  return { pages };
}

// Every internal href must point at a built page, file or anchor.
function check() {
  const problems = [];
  const html = [];
  (function list(dir) {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) list(p); else if (n.endsWith('.html')) html.push(p);
    }
  })(DIST);
  const ids = new Map(html.map((f) => [f, new Set([...readFileSync(f, 'utf8').matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))]));
  for (const f of html) {
    for (const [, href] of readFileSync(f, 'utf8').matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|mailto:)/.test(href)) continue;
      const [path, hash] = href.split('#');
      let target = f;
      if (path) {
        const p = join(DIST, path);
        target = path.endsWith('/') ? join(p, 'index.html') : p;
        if (!existsSync(target)) { problems.push(`${relative(DIST, f)}: ${href}`); continue; }
      }
      if (hash && target.endsWith('.html') && !ids.get(target)?.has(hash)) problems.push(`${relative(DIST, f)}: ${href} (anchor)`);
    }
  }
  if (problems.length) {
    console.error(`broken links:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`links ok (${html.length} pages)`);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.xml': 'application/xml', '.txt': 'text/plain' };

function serve() {
  createServer((req, res) => {
    let p = join(DIST, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
    if (!existsSync(p)) { res.writeHead(404, { 'content-type': TYPES['.html'] }); return res.end(readFileSync(join(DIST, '404.html'))); }
    res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' });
    res.end(readFileSync(p));
  }).listen(4000, () => console.log('http://localhost:4000'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { pages } = build();
  console.log(`built ${pages.length} pages into dist/`);
  if (process.argv.includes('--check')) check();
  if (process.argv.includes('--watch')) {
    serve();
    let t;
    for (const dir of [CONTENT, THEME]) watch(dir, { recursive: true }, () => {
      clearTimeout(t);
      t = setTimeout(() => { try { build(); console.log('rebuilt'); } catch (e) { console.error(e.message); } }, 80);
    });
  }
}
