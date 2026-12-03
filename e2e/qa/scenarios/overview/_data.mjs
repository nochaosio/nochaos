// Helpers for the Overview scenarios (and anyone who needs the same formats):
// the portal formatters (apps/portal/src/format.js) to compare the on-screen
// text with the API number, and reading the KPI cards.
export function rate(n) {
  if (!Number.isFinite(n) || n === 0) return '0';
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 10) return n.toFixed(0);
  if (n >= 1) return n.toFixed(1);
  return n.toFixed(2);
}
export function pct(ratio) {
  if (!Number.isFinite(ratio)) return '—';
  const p = ratio * 100;
  if (p === 0) return '0%';
  if (p < 0.1) return '<0.1%';
  return `${p < 10 ? p.toFixed(1) : p.toFixed(0)}%`;
}
export function count(n) {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n));
}
/** { label: value } of the .kpi cards in the main area (value without the unit). */
export const kpis = (page) => page.$$eval('#main .kpi', (els) => Object.fromEntries(els.map((e) => {
  const v = e.querySelector('.kpi-value');
  const unit = v?.querySelector('.unit')?.textContent || '';
  return [(e.querySelector('.kpi-label')?.textContent || '').trim(), (v?.textContent || '').replace(unit, '').trim()];
}))).catch(() => ({}));
/** Accepts the page's window.confirm() (deleting asks for confirmation). */
export const acceptDialogs = (page) => { page.removeAllListeners('dialog'); page.on('dialog', (d) => d.accept().catch(() => {})); };
/** aria-label of the picker (`Environment: qa-scn`, `Time range: Past 1 hour`). */
export const picker = (page, what) => page.$eval(`#main button[aria-label^="${what}:"]`, (b) => b.getAttribute('aria-label')).catch(() => '');
/** Environment of the scenario keys, the one f.key() uses (run.sh exports qa-scn by default). */
export { QA_ENV as ENV } from '../../features/lib/qa.mjs';
/** aria-label of the environment checklist in the top bar (`Environments: qa-scn`, `Environments: All environments`). */
export const envPicker = (page) => page.$eval('header.waybar button[aria-label^="Environments:"]', (b) => b.getAttribute('aria-label')).catch(() => '');
