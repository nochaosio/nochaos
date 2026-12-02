import { useEffect } from 'react';
import { Check } from '../components/icons.jsx';
import { NAV_LAYOUTS, Page, useNavPrefs } from '../components/Shell.jsx';
import { PageHeader, Segmented } from '../components/ui.jsx';
import { useOmarchy } from '../lib/context.jsx';

/** A tiny tiled desktop painted with the theme's own palette. */
function Preview({ t }) {
  const c = t.colors;
  const border = t.border.colors.length > 1 ? `linear-gradient(${t.border.angle}deg, ${t.border.colors.join(', ')})` : t.border.colors[0];
  return (
    <div className="tp-desk" style={{ background: c.darker_background || c.background }} aria-hidden="true">
      <div className="tp-bar" style={{ background: c.dark_background || c.background, color: c.foreground }}>
        <i style={{ background: c.accent }} /><i style={{ background: c.muted }} /><i style={{ background: c.muted }} />
      </div>
      <div className="tp-tiles">
        <div className="tp-win active" style={{ background: border }}>
          <div style={{ background: c.background }}>
            <b style={{ background: c.foreground }} />
            <span style={{ background: c.blue, width: '70%' }} />
            <span style={{ background: c.magenta, width: '45%' }} />
            <span style={{ background: c.cyan, width: '58%' }} />
          </div>
        </div>
        <div className="tp-col">
          <div className="tp-win" style={{ background: c.muted }}><div style={{ background: c.background }}><em style={{ background: c.green }} /><em style={{ background: c.yellow }} /><em style={{ background: c.red }} /></div></div>
          <div className="tp-win" style={{ background: c.muted }}><div style={{ background: c.background }}><b style={{ background: c.accent, width: '50%' }} /></div></div>
        </div>
      </div>
    </div>
  );
}

/** Every Omarchy theme as a live preview; choosing one restyles the whole portal. */
export default function Appearance() {
  const { theme, themes, setTheme, ensureThemes } = useOmarchy();
  useEffect(() => { ensureThemes(); }, [ensureThemes]);
  const nav = useNavPrefs();
  const groups = [['dark', 'Dark'], ['light', 'Light']].map(([mode, title]) => [title, themes.filter((t) => t.mode === mode)]);
  return (
    <Page crumbs={[['Settings'], ['Appearance']]}>
      <PageHeader title="Appearance"
        subtitle={`The portal wears the look of omarchy.org in every Omarchy theme: ${themes.length > 1 ? `${themes.length} themes, ` : ''}built from each colors.toml and the site's own design tokens. Press T anywhere to cycle them. Saved in this browser; share one with ?theme= in any link.`} />
      <section style={{ marginBottom: 20 }}>
        <h2 className="section-title">Menu</h2>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          <Segmented options={NAV_LAYOUTS} value={nav.layout} onChange={nav.setLayout} />
          {nav.layout === 'side' && (
            <Segmented options={[['full', 'Labels'], ['rail', 'Icons only']]} value={nav.collapsed ? 'rail' : 'full'} onChange={(v) => nav.setCollapsed(v === 'rail')} />
          )}
        </div>
      </section>
      {groups.map(([title, list]) => list.length > 0 && (
        <section key={title} style={{ marginBottom: 20 }}>
          <h2 className="section-title">{title} ({list.length})</h2>
          <div className="theme-grid">
            {list.map((t) => (
              <button key={t.id} type="button" className={`theme-card ${t.id === theme.id ? 'on' : ''}`} aria-pressed={t.id === theme.id} onClick={() => setTheme(t.id)}>
                <Preview t={t} />
                <span className="row-between">
                  <span className="strong">{t.name}</span>
                  {t.id === theme.id ? <span className="badge brand"><Check size={11} />active</span> : <span className="subtle small">{t.id}</span>}
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </Page>
  );
}
