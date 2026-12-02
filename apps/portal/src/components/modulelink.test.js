import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { MeContext } from '../lib/context.jsx';
import { ModuleLink, useModuleOn } from './ui.jsx';

const render = (modules, el) => renderToStaticMarkup(
  h(MemoryRouter, null, h(MeContext.Provider, { value: { me: { modules }, refresh: () => {} } }, el)),
);

function Probe({ module }) {
  return h('i', null, useModuleOn(module) ? 'on' : 'off');
}

describe('ModuleLink', () => {
  it('is a plain link while the target module is on', () => {
    const html = render({ apm: true }, h(ModuleLink, { to: '/traces/abc?range=1h', className: 'btn sm' }, 'View trace'));
    expect(html).toBe('<a class="btn sm" href="/traces/abc?range=1h" data-discover="true">View trace</a>');
  });

  it('drops a button-styled link when the module is off', () => {
    expect(render({ apm: false }, h(ModuleLink, { to: '/traces/abc', className: 'btn sm' }, 'View trace'))).toBe('');
  });

  it('keeps the text of a text link when the module is off', () => {
    expect(render({ apm: false }, h(ModuleLink, { to: '/services/cart', className: 'strong' }, 'cart'))).toBe('<span class="strong">cart</span>');
  });

  it('renders the fallback when one is given', () => {
    const html = render({ apm: false }, h(ModuleLink, { to: '/traces/abc', fallback: h('code', null, 'abc') }, 'x'));
    expect(html).toBe('<code>abc</code>');
  });

  it('never gates core pages', () => {
    const off = { apm: false, logs: false, alerts: false };
    expect(render(off, h(ModuleLink, { to: '/setup', className: 'btn' }, 'Setup'))).toContain('href="/setup"');
  });

  it('follows the fail-closed modules like the API', () => {
    expect(render({}, h(Probe, { module: 'llm' }))).toBe('<i>off</i>');
    expect(render({}, h(Probe, { module: 'apm' }))).toBe('<i>on</i>');
    expect(render({ llm: true }, h(Probe, { module: 'llm' }))).toBe('<i>on</i>');
  });
});
