// Interface font chosen by the person (top bar, next to search). The theme's
// fonts apply until one is picked; a pick overrides --font, --mono and
// --display on <html> for the whole UI (code blocks keep their monospace
// when the theme has one). Fonts load from Google Fonts on demand.

export const FONTS = [
  // Sans serif
  { id: 'inter', name: 'Inter', family: "'Inter'", kind: 'sans', g: 'Inter:wght@400;500;600;700' },
  { id: 'geist', name: 'Geist', family: "'Geist'", kind: 'sans', g: 'Geist:wght@400;500;600;700' },
  { id: 'ibm-plex-sans', name: 'IBM Plex Sans', family: "'IBM Plex Sans'", kind: 'sans', g: 'IBM+Plex+Sans:wght@400;500;600;700' },
  { id: 'roboto', name: 'Roboto', family: "'Roboto'", kind: 'sans', g: 'Roboto:wght@400;500;700' },
  { id: 'lato', name: 'Lato', family: "'Lato'", kind: 'sans', g: 'Lato:wght@400;700' },
  { id: 'source-sans', name: 'Source Sans 3', family: "'Source Sans 3'", kind: 'sans', g: 'Source+Sans+3:wght@400;500;600;700' },
  { id: 'nunito', name: 'Nunito', family: "'Nunito'", kind: 'sans', g: 'Nunito:wght@400;500;600;700' },
  { id: 'work-sans', name: 'Work Sans', family: "'Work Sans'", kind: 'sans', g: 'Work+Sans:wght@400;500;600;700' },
  { id: 'manrope', name: 'Manrope', family: "'Manrope'", kind: 'sans', g: 'Manrope:wght@400;500;600;700' },
  { id: 'dm-sans', name: 'DM Sans', family: "'DM Sans'", kind: 'sans', g: 'DM+Sans:wght@400;500;600;700' },
  { id: 'space-grotesk', name: 'Space Grotesk', family: "'Space Grotesk'", kind: 'sans', g: 'Space+Grotesk:wght@400;500;600;700' },
  { id: 'outfit', name: 'Outfit', family: "'Outfit'", kind: 'sans', g: 'Outfit:wght@400;500;600;700' },
  { id: 'figtree', name: 'Figtree', family: "'Figtree'", kind: 'sans', g: 'Figtree:wght@400;500;600;700' },
  // Serif
  { id: 'merriweather', name: 'Merriweather', family: "'Merriweather'", kind: 'serif', g: 'Merriweather:wght@400;700' },
  { id: 'source-serif', name: 'Source Serif 4', family: "'Source Serif 4'", kind: 'serif', g: 'Source+Serif+4:wght@400;500;600;700' },
  // Monospace
  { id: 'jetbrains-mono', name: 'JetBrains Mono', family: "'JetBrains Mono'", kind: 'mono', g: 'JetBrains+Mono:wght@400;500;600;700' },
  { id: 'fira-code', name: 'Fira Code', family: "'Fira Code'", kind: 'mono', g: 'Fira+Code:wght@400;500;600;700' },
  { id: 'ibm-plex-mono', name: 'IBM Plex Mono', family: "'IBM Plex Mono'", kind: 'mono', g: 'IBM+Plex+Mono:wght@400;500;600;700' },
  { id: 'space-mono', name: 'Space Mono', family: "'Space Mono'", kind: 'mono', g: 'Space+Mono:wght@400;700' },
  { id: 'roboto-mono', name: 'Roboto Mono', family: "'Roboto Mono'", kind: 'mono', g: 'Roboto+Mono:wght@400;500;600;700' },
];

export const FONT_KEY = 'oop-ui:font';
const FALLBACK = { sans: 'system-ui, sans-serif', serif: 'Georgia, serif', mono: 'ui-monospace, Menlo, monospace' };

export const fontById = (id) => FONTS.find((f) => f.id === id) || null;

/** The CSS stack of a font, with a fallback of its kind. */
export const stackOf = (f) => `${f.family}, ${FALLBACK[f.kind]}`;

/** Google Fonts stylesheet URL for some fonts (one request). */
export function fontsHref(list) {
  return `https://fonts.googleapis.com/css2?${list.map((f) => `family=${f.g}`).join('&')}&display=swap`;
}

/** Adds a stylesheet link once (keyed by id). */
function ensureLink(doc, id, href) {
  if (doc.getElementById(id)) return;
  const l = doc.createElement('link');
  l.id = id;
  l.rel = 'stylesheet';
  l.href = href;
  doc.head.appendChild(l);
}

/** Loads every font once, for the previews in the picker. */
export function loadAllFonts(doc = document) {
  ensureLink(doc, 'oop-fonts-all', fontsHref(FONTS));
}

/**
 * Applies a font to the whole UI (null or unknown: the theme's own fonts)
 * and remembers it. Inline !important wins over themes and skins.
 */
export function applyFont(id, doc = document, storage = globalThis.localStorage) {
  const root = doc.documentElement;
  const f = fontById(id);
  for (const v of ['--font', '--mono', '--display']) root.style.removeProperty(v);
  delete root.dataset.font;
  if (f) {
    ensureLink(doc, `oop-font-${f.id}`, fontsHref([f]));
    const stack = stackOf(f);
    for (const v of ['--font', '--mono', '--display']) root.style.setProperty(v, stack, 'important');
    root.dataset.font = f.id;
  }
  try {
    if (f) storage?.setItem(FONT_KEY, f.id);
    else storage?.removeItem(FONT_KEY);
  } catch {
    /* storage unavailable: the font lasts for this page */
  }
  return f;
}

/** The saved font id, or null. */
export function savedFont(storage = globalThis.localStorage) {
  try {
    const id = storage?.getItem(FONT_KEY);
    return fontById(id) ? id : null;
  } catch {
    return null;
  }
}
