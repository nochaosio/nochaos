# Authoring the product documentation

How the product documentation site in this repository is written, built and
published. The index of every nochaos document is the
[README](README.md).

The site has the portal's look: a dark masthead closed by a red line, a
navigation column in the order of the product's menu, surfaces with a hard
edge, the pixel wordmark.

The **Modules** section (`content/modules/`) is generated: its source is
`docs/modules/*.md` and `catalog/modules/*.yaml` at the repository root, and
`scripts/catalog.py` writes the pages. Edit the sources, never the copies.

Plain Markdown in, plain HTML out: `build.mjs` (Node, one dependency: `marked`)
turns `content/**/*.md` into static pages, a search index, a sitemap and an Atom
feed. No client framework; `theme/site.js` is the only script.

```bash
npm ci
npm run dev        # build, serve dist/ on http://localhost:4000, rebuild on change
npm test           # build + fail on broken internal links and anchors
docker build -t oop/docs .
```

## Writing

| Path | What |
|---|---|
| `content/index.md` | Text of the home page (below the section cards) |
| `content/<section>/<page>.md` | A page; the directory is the section (`SECTIONS` in `build.mjs`) |
| `content/blog/<date>-<slug>.md` | A blog post (`date:` in the front matter orders the list and the feed) |
| `theme/styles.css` | Look; tokens copied from the platform's `apps/portal/src/styles.css` |
| `theme/wordmark.js`, `theme/pixel.js` | Copied from the platform's portal (`src/lib/`); keep in sync |

Front matter: `title` (required), `description` (the lead under the title and
the meta description), `order` (position in the section), and for posts `date`
and `author`.

Markdown extras:

- callouts: `> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`, `> [!IMPORTANT]`;
- ` ```flow ` blocks: one row of boxes per line, `Title | detail -> Title | detail`;
- ` ```mermaid ` blocks: drawn in the browser by the copy of Mermaid the site serves itself.

Tables: aligning the columns (`|---|:---:|:---:|`) makes a comparison grid
(equal value columns, centered); a header of empty cells (`| | |`) makes a
key/value list. A paragraph holding only an image (`![Caption](/screens/x.webp)`)
becomes a captioned screenshot.

Screenshots of the portal come from a local platform with data on every page
(`scripts/dev.sh up` and `dev/populate.py`, see the repository README):
`OOP_URL=http://localhost:18080 OOP_LOGIN=... OOP_PASSWORD=... node scripts/screenshots.mjs`
(needs Chromium and ImageMagick) rewrites `theme/public/screens/*.webp`;
`ONLY=services,traces` retakes a few.

Link between pages with absolute paths (`/send-data/collector/#sizing-the-batch`);
`npm test` fails on any link or anchor that does not exist.

Write from what the platform actually does (`nochaosio/nochaos`):
endpoints, limits and messages are quoted from its code. Internal details
(cluster names, IPs, repositories) stay out of public pages.

## Delivery

The site is static: `npm run build` writes `dist/`, which any web server can
serve. `npm test` builds it and fails on broken links; CI runs it on every
pull request.
