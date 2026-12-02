import { describe, expect, it } from 'vitest';
import { FONTS, applyFont, fontsHref, savedFont, stackOf } from './fonts.js';

function fakeDoc() {
  const props = new Map();
  const links = [];
  const root = { dataset: {}, style: { setProperty: (k, v, p) => props.set(k, [v, p]), removeProperty: (k) => props.delete(k) } };
  return {
    props, links,
    documentElement: root,
    head: { appendChild: (l) => links.push(l) },
    getElementById: (id) => links.find((l) => l.id === id) || null,
    createElement: () => ({}),
  };
}
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };

describe('interface font', () => {
  it('offers 20 distinct fonts', () => {
    expect(FONTS).toHaveLength(20);
    expect(new Set(FONTS.map((f) => f.id)).size).toBe(20);
  });

  it('applies a font to the whole UI and remembers it; null restores the theme', () => {
    const doc = fakeDoc();
    const st = mem();
    applyFont('fira-code', doc, st);
    expect(doc.props.get('--font')).toEqual([stackOf(FONTS.find((f) => f.id === 'fira-code')), 'important']);
    expect(doc.props.get('--display')[0]).toContain('Fira Code');
    expect(doc.documentElement.dataset.font).toBe('fira-code');
    expect(doc.links).toHaveLength(1);
    expect(savedFont(st)).toBe('fira-code');
    applyFont('fira-code', doc, st);
    expect(doc.links).toHaveLength(1); // loaded once
    applyFont(null, doc, st);
    expect(doc.props.has('--font')).toBe(false);
    expect(savedFont(st)).toBeNull();
  });

  it('builds one Google Fonts request', () => {
    const href = fontsHref(FONTS.slice(0, 2));
    expect(href).toMatch(/^https:\/\/fonts\.googleapis\.com\/css2\?family=Inter.*&family=Geist.*&display=swap$/);
  });
});
