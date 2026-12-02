import { describe, expect, it } from 'vitest';
import {
  budgetState, cacheRatio, errorRate, filterPrices, flagKind, joinAttribution, parsePrice, perMillion, priceForm, providerLabel, splitAttribution, usd, withShare,
} from './llm.js';

describe('llm helpers', () => {
  it('formats dollars', () => {
    expect(usd(1234.5)).toBe('$1,235');
    expect(usd(12.345)).toBe('$12.35');
    expect(usd(0.0042)).toBe('$0.0042');
    expect(usd(0)).toBe('$0.00');
    expect(usd(NaN)).toBe('—');
  });

  it('names providers', () => {
    expect(providerLabel('anthropic')).toBe('Anthropic');
    expect(providerLabel('aws.bedrock')).toBe('AWS Bedrock');
    expect(providerLabel('my-gateway')).toBe('my-gateway');
    expect(providerLabel('')).toBe('—');
  });

  it('shares cost, or calls when nothing is priced', () => {
    expect(withShare([{ cost_usd: 3, calls: 1 }, { cost_usd: 1, calls: 9 }]).map((g) => g.share)).toEqual([0.75, 0.25]);
    expect(withShare([{ cost_usd: 0, calls: 1 }, { cost_usd: 0, calls: 3 }]).map((g) => g.share)).toEqual([0.25, 0.75]);
    expect(withShare([])).toEqual([]);
  });

  it('computes rates', () => {
    expect(errorRate({ calls: 10, errors: 1 })).toBe(0.1);
    expect(errorRate({ calls: 0, errors: 0 })).toBeNull();
    expect(cacheRatio({ input: 100, cache_read: 40 })).toBe(0.4);
    expect(cacheRatio({ input: 0 })).toBeNull();
  });

  it('reads the budget', () => {
    expect(budgetState(null)).toBeNull();
    expect(budgetState({ monthly_usd: 0 })).toBeNull();
    expect(budgetState({ monthly_usd: 100, spent_usd: 20, projected_usd: 80 }).kind).toBe('ok');
    const warn = budgetState({ monthly_usd: 100, spent_usd: 50, projected_usd: 150 });
    expect(warn.kind).toBe('warn');
    expect(warn.text).toContain('50% over');
    expect(budgetState({ monthly_usd: 100, spent_usd: 120, projected_usd: 300 }).kind).toBe('error');
  });

  it('splits and joins the attribution attribute', () => {
    expect(splitAttribution('span_attr:app.team')).toEqual({ scope: 'span', key: 'app.team' });
    expect(splitAttribution('resource_attr:team')).toEqual({ scope: 'resource', key: 'team' });
    expect(splitAttribution('')).toEqual({ scope: 'span', key: '' });
    expect(joinAttribution('resource', ' team ')).toBe('resource_attr:team');
    expect(joinAttribution('span', '')).toBe('');
  });

  it('kinds run flags', () => {
    expect(flagKind('runaway: 40 model calls')).toBe('error');
    expect(flagKind('loop: search called 9 times')).toBe('warn');
  });

  it('parses the price form', () => {
    expect(parsePrice({ model: ' My-Model ', input: '1,5', output: '6', cache_read: '' })).toEqual({ price: { model: 'my-model', provider: '', input: 1.5, output: 6 } });
    expect(parsePrice({ model: '', input: '1', output: '1' }).error).toMatch(/model id/);
    expect(parsePrice({ model: 'a b', input: '1', output: '1' }).error).toMatch(/spaces/);
    expect(parsePrice({ model: 'x', input: '', output: '1' }).error).toMatch(/Input price is required/);
    expect(parsePrice({ model: 'x', input: '-1', output: '1' }).error).toMatch(/between/);
    expect(parsePrice({ model: 'x', input: '1', output: '1', cache_read: 'abc' }).error).toMatch(/Cache read/);
    expect(priceForm({ model: 'm', input: 1, output: 2, cache_read: null })).toEqual({ model: 'm', provider: '', input: '1', output: '2', cache_read: '', cache_write: '' });
  });

  it('formats and filters prices', () => {
    expect(perMillion(4)).toBe('$4.00');
    expect(perMillion(0.025)).toBe('$0.025');
    expect(perMillion(0.4)).toBe('$0.40');
    expect(perMillion(0)).toBe('$0.00');
    expect(perMillion(12.5)).toBe('$12.50');
    expect(perMillion(null)).toBe('—');
    const ps = [{ model: 'claude-opus-5-5', provider: 'anthropic' }, { model: 'gpt-5', provider: 'openai', custom: true }];
    expect(filterPrices(ps, 'anthropic').map((p) => p.model)).toEqual(['claude-opus-5-5']);
    expect(filterPrices(ps, 'OpenAI').map((p) => p.model)).toEqual(['gpt-5']);
    expect(filterPrices(ps, '', true).map((p) => p.model)).toEqual(['gpt-5']);
  });
});
