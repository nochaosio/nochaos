import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import * as icons from './icons.jsx';

describe('icons', () => {
  const entries = Object.entries(icons);

  it('exports every role used by the screens', () => {
    expect(entries.length).toBeGreaterThanOrEqual(98);
  });

  it.each(entries)('%s renders a duotone SVG', (role, Icon) => {
    const svg = renderToStaticMarkup(createElement(Icon, { size: 20 }));
    expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 256 256"/);
    expect(svg).toContain('width="20"');
    expect(svg).toContain('aria-hidden="true"');
    expect(svg).toMatch(/<(path|circle|rect|line|polyline|polygon|ellipse)\b/);
    expect(Icon.displayName).toBe(role);
  });

  it('is announced when labelled', () => {
    const svg = renderToStaticMarkup(createElement(icons.Bell, { 'aria-label': 'Alerts' }));
    expect(svg).toContain('aria-label="Alerts"');
    expect(svg).not.toContain('aria-hidden');
  });
});
