// Cropped screenshots: only the part of the page the test is about.
//
//   await crop(page, 'results/apm-latency.png', { selector: '.card:has(h3)' })
//   await crop(page, file, { text: 'Largest Contentful Paint' })      // closest card/section around the text
//   await crop(page, file, { selector: 'table', pad: 12, maxHeight: 700 })
//
// The element is found by CSS selector or by visible text (then grown to the
// nearest card / section / table / [role=dialog] that contains it), scrolled
// into view and clipped with `pad` px around it. Never a full-page shot.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const CONTAINER = 'section, article, table, form, [role=dialog], [class*="card" i], [class*="panel" i], [class*="kpi" i], [class*="chart" i]';

export async function crop(page, file, { selector, text, pad = 8, maxHeight = 900, container = CONTAINER } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  const rect = await page.evaluate(({ selector, text, container }) => {
    let el = null;
    if (selector) el = document.querySelector(selector);
    if (!el && text) {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) {
        if (n.textContent.includes(text) && n.parentElement && n.parentElement.offsetParent !== null) { el = n.parentElement; break; }
      }
      if (el && container) el = el.closest(container) || el;
    }
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height };
  }, { selector, text, container });
  if (!rect || rect.width < 2 || rect.height < 2) return false;
  const clip = {
    x: Math.max(0, rect.x - pad), y: Math.max(0, rect.y - pad),
    width: rect.width + pad * 2, height: Math.min(rect.height + pad * 2, maxHeight),
  };
  await page.screenshot({ path: file, clip, captureBeyondViewport: true });
  return true;
}

// Crop the union of several elements (e.g. a KPI row): pass selectors.
export async function cropMany(page, file, selectors, { pad = 8 } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  const rect = await page.evaluate((sels) => {
    const rs = sels.flatMap((s) => [...document.querySelectorAll(s)]).map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
    if (!rs.length) return null;
    const x = Math.min(...rs.map((r) => r.left)), y = Math.min(...rs.map((r) => r.top));
    const x2 = Math.max(...rs.map((r) => r.right)), y2 = Math.max(...rs.map((r) => r.bottom));
    return { x: x + scrollX, y: y + scrollY, width: x2 - x, height: y2 - y };
  }, selectors);
  if (!rect) return false;
  await page.screenshot({ path: file, clip: { x: Math.max(0, rect.x - pad), y: Math.max(0, rect.y - pad), width: rect.width + 2 * pad, height: rect.height + 2 * pad }, captureBeyondViewport: true });
  return true;
}
