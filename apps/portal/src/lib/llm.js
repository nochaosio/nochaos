// AI observability helpers (pages LlmOverview, LlmRuns, LlmPrices): labels,
// shares, the budget state and the price form. Pure functions, tested in
// llm.test.js. Money is US dollars: model prices are listed in dollars.
import { usd } from './alerts.js';

export { usd };

const PROVIDERS = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  'gcp.gemini': 'Google Gemini',
  'gcp.vertex_ai': 'Google Vertex AI',
  'gcp.gen_ai': 'Google',
  'aws.bedrock': 'AWS Bedrock',
  'azure.ai.openai': 'Azure OpenAI',
  'azure.ai.inference': 'Azure AI',
  mistral_ai: 'Mistral',
  cohere: 'Cohere',
  groq: 'Groq',
  deepseek: 'DeepSeek',
  ollama: 'Ollama',
  ibm: 'IBM watsonx',
  perplexity: 'Perplexity',
  x_ai: 'xAI',
};

/** Human name of a gen_ai.provider.name value. */
export function providerLabel(p) {
  if (!p) return '—';
  return PROVIDERS[p] || p;
}

/** Share of each group's cost in the total, 0..1 (calls when nothing is priced). */
export function withShare(groups = []) {
  const cost = groups.reduce((n, g) => n + (g.cost_usd || 0), 0);
  const calls = groups.reduce((n, g) => n + (g.calls || 0), 0);
  return groups.map((g) => ({ ...g, share: cost > 0 ? (g.cost_usd || 0) / cost : calls > 0 ? (g.calls || 0) / calls : 0 }));
}

/** Error rate of a group, or null without calls. */
export function errorRate(g) {
  return g?.calls > 0 ? g.errors / g.calls : null;
}

/** Share of input tokens read from the prompt cache, or null. */
export function cacheRatio(t) {
  return t?.input > 0 ? Math.min(1, (t.cache_read || 0) / t.input) : null;
}

/**
 * The month against the budget: share spent, share projected and how it
 * reads. null without a budget.
 */
export function budgetState(b) {
  if (!b || !(b.monthly_usd > 0)) return null;
  const spent = b.spent_usd / b.monthly_usd;
  const projected = b.projected_usd / b.monthly_usd;
  let kind = 'ok';
  let text = `On track: ${usd(b.projected_usd)} projected for the month.`;
  if (spent >= 1) {
    kind = 'error';
    text = `Over budget: ${usd(b.spent_usd)} spent of ${usd(b.monthly_usd)}.`;
  } else if (projected > 1) {
    kind = 'warn';
    text = `At this pace the month ends at ${usd(b.projected_usd)}, ${Math.round((projected - 1) * 100)}% over the budget.`;
  }
  return { spent, projected, kind, text };
}

/** "span_attr:app.team" -> { scope: 'span', key: 'app.team' }. */
export function splitAttribution(a) {
  const m = /^(span_attr|resource_attr):(.+)$/.exec(a || '');
  if (!m) return { scope: 'span', key: '' };
  return { scope: m[1] === 'resource_attr' ? 'resource' : 'span', key: m[2] };
}

/** The other way round; an empty key means no attribution. */
export function joinAttribution(scope, key) {
  const k = String(key || '').trim();
  if (!k) return '';
  return `${scope === 'resource' ? 'resource_attr' : 'span_attr'}:${k}`;
}

export const ATTRIBUTION_KEY = /^[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,99}$/;

/** Kind of a run flag, for its badge. */
export function flagKind(flag) {
  if (flag.startsWith('runaway')) return 'error';
  if (flag.startsWith('loop')) return 'warn';
  return '';
}

const num = (v) => {
  const s = String(v ?? '').trim().replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * Checks the price form (strings as typed) and returns { price } to send or
 * { error }. Cache prices left empty mean "same as input".
 */
export function parsePrice(form) {
  const model = String(form.model || '').trim().toLowerCase();
  if (!model) return { error: 'Type the model id, or a prefix that covers several models.' };
  if (model.length > 200 || /[\s"\\]/.test(model)) return { error: 'The model id has no spaces or quotes and at most 200 characters.' };
  const price = { model, provider: String(form.provider || '').trim() };
  for (const [k, label, required] of [['input', 'Input', true], ['output', 'Output', true], ['cache_read', 'Cache read', false], ['cache_write', 'Cache write', false]]) {
    const v = num(form[k]);
    if (v === null) {
      if (required) return { error: `${label} price is required (0 for free).` };
      continue;
    }
    if (Number.isNaN(v) || v < 0 || v > 100000) return { error: `${label} price must be a number between 0 and 100000.` };
    price[k] = v;
  }
  return { price };
}

/** Price form fields from a catalog entry. */
export function priceForm(p = {}) {
  const s = (v) => (v === undefined || v === null ? '' : String(v));
  return { model: p.model || '', provider: p.provider || '', input: s(p.input), output: s(p.output), cache_read: s(p.cache_read), cache_write: s(p.cache_write) };
}

/** Price per million tokens as text. */
export function perMillion(v) {
  if (v === undefined || v === null) return '—';
  const n = Number(Number(v).toPrecision(3));
  const decimals = (String(n).split('.')[1] || '').length;
  return `$${n.toFixed(Math.max(2, decimals))}`;
}

/** Catalog filter by model or provider text. */
export function filterPrices(prices = [], q = '', onlyCustom = false) {
  const t = q.trim().toLowerCase();
  return prices.filter((p) => (!onlyCustom || p.custom) && (!t || p.model.includes(t) || (p.provider || '').toLowerCase().includes(t) || providerLabel(p.provider).toLowerCase().includes(t)));
}
