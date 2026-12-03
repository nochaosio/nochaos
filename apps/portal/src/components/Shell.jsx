import { accountLabel, limitOf } from '../lib/edition.js';
import { extAccountMenu, extBanners, extIcons, routeOn } from '../lib/extensions.js';
import { createContext, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import NetProgress from './NetProgress.jsx';
import InternetStatus from './InternetStatus.jsx';
import { GrafanaMark, JaegerMark } from './toolIcons.jsx';
import FakeData from './FakeData.jsx';
import { accessFor } from '../lib/profiles.js';
import { applyOrder, isCustom, moveId } from '../lib/navorder.js';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { PageContext, RANGES, useFilters, useLinkWithFilters, useMe, useOmarchy } from '../lib/context.jsx';
import { moduleOf, moduleOn, pathOn, visibleNav } from '../lib/features.js';
import { useAlertSummary } from '../lib/alertsummary.js';
import { usePref } from '../lib/prefs.js';
import { NAV, SETTINGS_NAV, WORKSPACES, activeSection, isActive, isSettingsPath, pathLabel } from '../lib/nav.js';
import { pathAllowed } from '../lib/roles.js';
import { FONTS, applyFont, loadAllFonts, savedFont, stackOf } from '../lib/fonts.js';
import CommandPalette from './CommandPalette.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import {
  Activity, Bell, BellOff, Boxes, Braces, Bug, Building2, ChartLine, Check, Eye, FileText, Gauge, HeartPulse, KeyRound, Layers, Lock,
  Bot, Coins, LayoutDashboard, LayoutGrid, LogOut, Network, Palette, Play, Rocket, ScrollText, Search, Server, Settings, Shapes, ShieldCheck, Ship, Sparkles, Target, Users, Waypoints, Workflow, X, Zap, Flow,
  Waveform, Siren, Books, Notebook, Templates, Funnel, ListTree, TextAa, ChevronDown, ChevronRight, Pin, PinOff, PanelLeftClose, PanelLeftOpen, Sidebar, RowsTop, Upload,
} from './icons.jsx';
import { Wordmark } from './Pixel.jsx';
import Popover from './Popover.jsx';
import { EnvMultiPicker } from './pickers.jsx';
import { Loading } from './ui.jsx';

export const ICONS = {
  overview: LayoutDashboard, alerts: Bell, services: Boxes, map: Network, traces: Waypoints, errors: Bug, deployments: Rocket, patterns: Activity,
  slos: Target, hosts: Server, kubernetes: Ship, logs: ScrollText, logPatterns: FileText, metrics: ChartLine, dashboards: LayoutGrid, events: Zap,
  heartbeat: HeartPulse, probes: Target, probeModules: Shapes, llm: Bot, agentRuns: Workflow, llmPrices: Coins, flow: Flow,
  schema: Braces, vitals: Gauge, sessions: Play, setup: Rocket, environments: Layers, apiKeys: KeyRound, notifications: Bell, ai: Sparkles, members: Users, audit: ListTree, code: Braces, privacy: ShieldCheck, dataExport: Upload, appearance: Palette, security: Lock,
  settings: Settings,
  anomalies: Waveform, incidents: Siren, catalog: Books, notebooks: Notebook, templates: Templates, funnels: Funnel,
  ...extIcons,
};

/** True while the user types in a field, so single-key shortcuts stay out of the way. */
const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/** DOM node in the groupbar where the current page renders its breadcrumbs. */
const CrumbsSlot = createContext(null);

/**
 * Menu preferences of this browser: where the menu sits ('top' bar or 'side'
 * bar on the left), whether the side bar is an icon rail, the pinned pages
 * and the closed groups. Pages (Appearance) change them through useNavPrefs.
 */
const NavPrefs = createContext(null);
// The Kiali look already carries the coming name, nochaos, in the menu logo.
// (read at render: modules load before main.jsx marks the skin).
const logoText = () => 'nochaos';
export const NAV_LAYOUTS = [['top', 'Top bar'], ['side', 'Left sidebar']];
export function useNavPrefs() {
  return useContext(NavPrefs);
}
function useNavPrefsState() {
  // The Kiali skin opens with the menu on the left, like Kiali; any skin can switch.
  const [layout, setLayout] = usePref('nav-layout', document.documentElement.dataset.skin === 'kiali' ? 'side' : 'top');
  const [collapsed, setCollapsed] = usePref('nav-collapsed', false);
  const [pinned, setPinned] = usePref('nav-pinned', []);
  const [closed, setClosed] = usePref('nav-closed', {});
  // The member's own order of the left menu: { groups: [ids], items: { group: [paths] } }.
  const [order, setOrder] = usePref('nav-order', { groups: [], items: {} });
  return useMemo(() => ({
    layout: layout === 'side' ? 'side' : 'top',
    setLayout,
    collapsed,
    setCollapsed,
    pinned: Array.isArray(pinned) ? pinned : [],
    togglePin: (path) => setPinned((p) => {
      const list = Array.isArray(p) ? p : [];
      return list.includes(path) ? list.filter((x) => x !== path) : [...list, path].slice(-12);
    }),
    closed: closed && typeof closed === 'object' ? closed : {},
    toggleGroup: (id) => setClosed((c) => ({ ...c, [id]: !c?.[id] })),
    setAllClosed: (ids, value) => setClosed(Object.fromEntries(ids.map((id) => [id, value]))),
    order: order && typeof order === 'object' ? { groups: order.groups || [], items: order.items || {} } : { groups: [], items: {} },
    setOrder,
  }), [layout, setLayout, collapsed, setCollapsed, pinned, setPinned, closed, setClosed, order, setOrder]);
}

/**
 * Workspaces visible to this account: product sections (minus switched-off
 * modules) plus settings, numbered like Hyprland workspaces.
 */
function useWorkspaces(me) {
  return useMemo(() => {
    const list = visibleNav(NAV, me).map(([id, title, items], i) => ({
      id, n: i + 1, title: title || 'Home', ...WORKSPACES[id], items,
    }));
    const settings = SETTINGS_NAV.flatMap(([, items]) => items).filter(([to]) => (to !== '/members' || !limitOf(me, 'max_members') || limitOf(me, 'max_members') > 1) && pathOn(me, to) && pathAllowed(me, to));
    list.push({ id: 'settings', n: list.length + 1, title: 'Settings', short: 'Settings', icon: 'settings', items: settings });
    return list;
  }, [me]);
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);
  const day = now.toLocaleDateString('en-US', { weekday: 'long' });
  const hm = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return <time className="sl-seg" dateTime={now.toISOString()} title={now.toLocaleString()}>{day} {hm}</time>;
}

function AlertsIndicator({ firing }) {
  const list = firing || [];
  return (
    <Popover label="Firing alerts" width={340} trigger={(p) => (
      <button {...p} className={`wb-item ${list.length ? 'alerting' : ''}`} aria-label={list.length ? `${list.length} alerts firing` : 'Alerts: none firing'} title="Alerts">
        <Bell />{list.length > 0 && <span className="num">{list.length}</span>}
      </button>
    )}>
      <div className="menu-head">
        <b>alerts</b>
        <span className={`badge ${list.length ? 'error' : 'ok'}`}>{list.length ? `${list.length} firing` : 'all clear'}</span>
      </div>
      {list.length === 0 ? (
        <div className="menu-empty"><BellOff size={22} />No alert is firing right now.</div>
      ) : list.slice(0, 6).map((a) => (
        <Link key={a.id} role="menuitem" className="menu-link" to={`/alerts/${a.id}`}>
          <span className={`sev ${a.severity || 'critical'}`} />
          <span className="grow ellipsis">{a.name}</span>
        </Link>
      ))}
      <div className="sep" />
      <Link role="menuitem" className="menu-link accent-link" to="/alerts">view all alerts →</Link>
    </Popover>
  );
}

/** Interface font: 20 fonts, each shown in itself; the pick restyles the whole UI. */
function FontMenu() {
  const [current, setCurrent] = useState(() => savedFont());
  const pick = (id) => { applyFont(id); setCurrent(id); };
  const KINDS = [['sans', 'Sans serif'], ['serif', 'Serif'], ['mono', 'Monospace']];
  return (
    <Popover label="Font" width={280} trigger={(p) => (
      <button {...p} className="wb-item wb-font" aria-label={`Font: ${current ? FONTS.find((f) => f.id === current)?.name : 'theme default'}`} title="Interface font" onPointerEnter={() => loadAllFonts()} onFocus={() => loadAllFonts()}>
        <TextAa />
      </button>
    )}>
      <div className="menu-head"><b>font</b><span className="subtle small">{FONTS.length} fonts</span></div>
      <div className="font-list">
        <button type="button" role="menuitemradio" aria-checked={!current} className={!current ? 'on' : ''} onClick={() => pick(null)}>
          <span>Theme default</span>{!current && <Check size={14} />}
        </button>
        {KINDS.map(([kind, label]) => (
          <div key={kind}>
            <div className="menu-label">{label}</div>
            {FONTS.filter((f) => f.kind === kind).map((f) => (
              <button key={f.id} type="button" role="menuitemradio" aria-checked={current === f.id} className={current === f.id ? 'on' : ''}
                style={{ fontFamily: stackOf(f) }} onClick={() => pick(f.id)}>
                <span>{f.name}</span>{current === f.id ? <Check size={14} /> : <span className="subtle small">Aa 123</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
    </Popover>
  );
}

/**
 * Critical alerts only, as a small flame next to the bell (Kiali look): the
 * count of critical rules firing now, the list on click. Hidden when none.
 */
function CriticalFire({ firing }) {
  const list = (firing || []).filter((a) => (a.severity || 'critical') === 'critical');
  // Always there: grey and still when nothing critical fires, burning when something does.
  const quiet = list.length === 0;
  return (
    <Popover label="Critical alerts" width={320} trigger={(p) => (
      <button {...p} className={`wb-item wb-fire ${quiet ? 'quiet' : ''}`} aria-label={quiet ? 'No critical alert firing' : `${list.length} critical alerts firing`}
        title={quiet ? 'No critical alert firing' : 'Critical alerts firing'}>
        <span className="fire-icon" aria-hidden="true" />{!quiet && <span className="num">{list.length}</span>}
      </button>
    )}>
      <div className="menu-head"><b>critical</b>{quiet ? <span className="badge ok">nothing burning</span> : <span className="badge error">{list.length} firing</span>}</div>
      {quiet ? <div className="menu-empty subtle small">No critical alert is firing right now.</div> : list.slice(0, 8).map((a) => (
        <Link key={a.id} role="menuitem" className="menu-link" to={`/alerts/${a.id}`}>
          <span className="fire-icon sm" aria-hidden="true" /><span className="grow ellipsis">{a.name}</span>
        </Link>
      ))}
      <div className="sep" />
      <Link role="menuitem" className="menu-link accent-link" to="/alerts">view all alerts →</Link>
    </Popover>
  );
}

/** Theme switcher: the Omarchy themes with their palette, like `omarchy-theme-set`. */
function ThemeMenu() {
  const { theme, themes, setTheme, ensureThemes } = useOmarchy();
  return (
    <Popover label="Theme" width={300} trigger={(p) => (
      <button {...p} className="wb-item wb-theme" aria-label={`Theme: ${theme.name}`} title="Omarchy theme" onPointerEnter={ensureThemes} onFocus={ensureThemes}>
        <Palette /><span className="wb-hide-sm">{theme.id}</span>
      </button>
    )}>
      <div className="menu-head"><b>omarchy theme</b><span className="subtle small">{themes.length > 1 ? `${themes.length} themes` : 'loading…'}</span></div>
      <div className="theme-list">
        {themes.map((t) => (
          <button key={t.id} type="button" role="menuitemradio" aria-checked={t.id === theme.id} className={t.id === theme.id ? 'on' : ''} onClick={() => setTheme(t.id)}>
            <span className="row" style={{ minWidth: 0 }}>
              <span className="swatches" aria-hidden="true">
                {[t.colors.background, t.colors.accent, t.colors.red, t.colors.green, t.colors.blue].map((c, i) => <i key={i} style={{ background: c }} />)}
              </span>
              <span className="ellipsis">{t.name}</span>
            </span>
            {t.id === theme.id ? <Check size={14} /> : <span className="subtle small">{t.mode}</span>}
          </button>
        ))}
      </div>
      <div className="sep" />
      <Link role="menuitem" className="menu-link accent-link" to="/appearance">browse themes →</Link>
    </Popover>
  );
}

function UserMenu({ me, logout }) {
  const kind = { active: 'ok', provisioning: 'info', pending: 'info', grace: 'warn', expired: 'warn' }[me.tenant.status] || 'error';
  return (
    <Popover label="Account" width={270} trigger={(p) => (
      <button {...p} className="wb-item wb-user" aria-label={`Account menu for ${me.user.username}`}>
        <span className={`dot ${kind}`} /><span className="wb-hide-sm">{me.user.username}</span><span className="wb-show-sm">{me.user.username.slice(0, 2).toUpperCase()}</span>
      </button>
    )}>
      <div className="menu-head column">
        <b className="ellipsis">{me.user.username}@{me.namespace}</b>
        <span className="subtle small ellipsis">{me.user.email}</span>
        <span className="row small muted" style={{ gap: 6, marginTop: 4 }}>
          <span className={`dot ${kind}`} />{me.tenant.kind === 'company' ? `${me.tenant.org_name} (${me.role})` : `${accountLabel(me)}, ${me.tenant.status}`}
        </span>
      </div>
      {(me.accounts || []).length > 1 && (
        <>
          <div className="sep" />
          <div className="menu-label">switch account</div>
          {me.accounts.map((a) => (
            <button key={a.tenant_id} type="button" role="menuitemradio" aria-checked={a.tenant_id === me.tenant.id} className={a.tenant_id === me.tenant.id ? 'on' : ''}
              onClick={async () => { if (a.tenant_id !== me.tenant.id) { await api.switchAccount(a.tenant_id); window.location.href = '/'; } }}>
              <span className="row" style={{ minWidth: 0 }}>{a.kind === 'company' ? <Building2 size={14} /> : <Users size={14} />}<span className="ellipsis">{a.name}</span><span className="subtle small">{a.role}</span></span>
              {a.tenant_id === me.tenant.id && <Check size={14} />}
            </button>
          ))}
        </>
      )}
      <div className="sep" />
      <MenuLayoutSwitch />
      <div className="sep" />
      {extAccountMenu.filter((m) => routeOn(m, me) && pathOn(me, m.path)).map(({ path, label, icon: Icon }) => (
        <Link key={path} role="menuitem" className="menu-link" to={path}>{Icon && <Icon size={14} />}{label}</Link>
      ))}
      <Link role="menuitem" className="menu-link" to="/setup"><Settings size={14} />Settings</Link>
      <button type="button" role="menuitem" onClick={logout}><span className="row"><LogOut size={14} />Sign out</span></button>
    </Popover>
  );
}

/** Whether the viewport is phone sized (760 px or less), kept current. */
function useNarrow() {
  const query = '(max-width: 760px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(query).matches);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return undefined;
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** Top bar or left sidebar, from the account menu (also in Appearance). */
function MenuLayoutSwitch() {
  const { layout, setLayout } = useNavPrefs();
  return (
    <>
      <div className="menu-label">menu position</div>
      {NAV_LAYOUTS.map(([id, label]) => (
        <button key={id} type="button" role="menuitemradio" aria-checked={layout === id} className={layout === id ? 'on' : ''} onClick={() => setLayout(id)}>
          <span className="row">{id === 'side' ? <Sidebar size={14} /> : <RowsTop size={14} />}{label}</span>
          {layout === id && <Check size={14} />}
        </button>
      ))}
    </>
  );
}

/**
 * Left sidebar: every page grouped and visible at once, pinned pages on top,
 * settings at the bottom. Collapsed, it is an icon rail whose groups open on
 * hover or focus.
 */
function SideNav({ workspaces, current, narrow, open, onClose }) {
  const prefs = useNavPrefs();
  const { setCollapsed, pinned, togglePin, closed, toggleGroup, setAllClosed, order, setOrder } = prefs;
  const [drag, setDragState] = useState(null); // { kind: 'group' | 'item', group, id }
  // the drag in a ref too: drop may come before React renders the new state
  const dragRef = useRef(null);
  const setDrag = (d) => { dragRef.current = d; setDragState(d); };
  const [over, setOver] = useState(null);
  // Phones get the whole menu as a drawer over the page, opened from the top
  // bar: a rail would take a seventh of the screen and hide every page name.
  const collapsed = prefs.collapsed && !narrow;
  const { pathname } = useLocation();
  const link = useLinkWithFilters();
  const groups = applyOrder(workspaces.filter((w) => w.id !== 'settings'), order.groups, (w) => w.id)
    .map((w) => ({ ...w, items: applyOrder(w.items, order.items[w.id], (it) => it[0]) }));
  // Move a group, or an item inside its group, to the place of another.
  const moveGroup = (from, to) => {
    const ids = groups.map((w) => w.id);
    setOrder((o) => ({ ...(o || {}), groups: moveId(ids, ids.indexOf(from), ids.indexOf(to)), items: o?.items || {} }));
  };
  const moveItem = (group, from, to) => {
    const ids = groups.find((w) => w.id === group).items.map((it) => it[0]);
    setOrder((o) => ({ ...(o || {}), groups: o?.groups || [], items: { ...(o?.items || {}), [group]: moveId(ids, ids.indexOf(from), ids.indexOf(to)) } }));
  };
  const dnd = (kind, group, id) => (collapsed ? {} : {
    draggable: true,
    onDragStart: (e) => { e.stopPropagation(); setDrag({ kind, group, id }); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); },
    onDragOver: (e) => {
      const drag = dragRef.current;
      if (!drag || drag.kind !== kind || (kind === 'item' && drag.group !== group)) return;
      e.preventDefault(); e.stopPropagation(); setOver(id);
    },
    onDrop: (e) => {
      const drag = dragRef.current;
      if (!drag || drag.kind !== kind) return;
      e.preventDefault(); e.stopPropagation();
      if (kind === 'group') moveGroup(drag.id, id); else if (drag.group === group) moveItem(group, drag.id, id);
      setDrag(null); setOver(null);
    },
    onDragEnd: () => { setDrag(null); setOver(null); },
  });
  // Keyboard: Alt+Up / Alt+Down move the focused group or item.
  const keyMove = (kind, group, id) => (e) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const ids = kind === 'group' ? groups.map((w) => w.id) : groups.find((w) => w.id === group).items.map((it) => it[0]);
    const i = ids.indexOf(id);
    const j = e.key === 'ArrowUp' ? i - 1 : i + 1;
    if (j < 0 || j >= ids.length) return;
    if (kind === 'group') moveGroup(id, ids[j]); else moveItem(group, id, ids[j]);
    const target = e.currentTarget;
    requestAnimationFrame(() => target?.focus());
  };
  const settings = workspaces.find((w) => w.id === 'settings');
  const all = useMemo(() => new Map(workspaces.flatMap((w) => w.items.map((it) => [it[0], it]))), [workspaces]);
  const pins = pinned.map((p) => all.get(p)).filter(Boolean);
  const item = ([to, label, icon], { pin = true, group = null } = {}) => {
    const Icon = ICONS[icon];
    const on = isActive(to, pathname);
    const isPinned = pinned.includes(to);
    return (
      <li key={to} className={`sb-item ${on ? 'on' : ''} ${group && over === to && drag?.id !== to ? 'drop-target' : ''} ${drag?.id === to ? 'dragging' : ''}`} {...(group ? dnd('item', group, to) : {})}>
        <Link to={link(to)} className="sb-link" aria-current={on ? 'page' : undefined} title={collapsed ? label : group ? `${label} (drag, or Alt+arrows, to reorder)` : undefined}
          onKeyDown={group ? keyMove('item', group, to) : undefined}>
          <Icon size={16} /><span className="sb-label">{label}</span>
        </Link>
        {pin && !collapsed && (
          <button type="button" className={`sb-pin ${isPinned ? 'pinned' : ''}`} onClick={() => togglePin(to)}
            aria-label={isPinned ? `Unpin ${label}` : `Pin ${label}`} title={isPinned ? 'Unpin' : 'Pin to the top'}>
            {isPinned ? <PinOff size={13} /> : <Pin size={13} />}
          </button>
        )}
      </li>
    );
  };
  return (
    <>
    {narrow && open && <div className="sb-backdrop" onClick={onClose} aria-hidden="true" />}
    <aside id="main-menu" className={`sidebar ${collapsed ? 'collapsed' : ''} ${narrow ? 'drawer' : ''} ${narrow && open ? 'open' : ''}`} aria-label="Main menu" aria-hidden={narrow && !open ? true : undefined} inert={narrow && !open}>
      <div className="sb-head">
        <Link to={link('/')} className="wb-logo" aria-label="nochaos home">{collapsed ? <span className="sb-mark">{logoText()[0]}</span> : <Wordmark mono text={logoText()} />}</Link>
        {narrow && <button type="button" className="sb-close" onClick={onClose} aria-label="Close the menu"><X size={18} /></button>}
      </div>
      <nav className="sb-nav">
        {settings && isSettingsPath(pathname) && (
          // The settings area's own navigation (the groupbar of the top bar
          // layout): without it the settings pages were reachable only by search.
          <section className="sb-group sb-settings" aria-label="Settings pages">
            {SETTINGS_NAV.map(([title, items]) => {
              const shown = items.filter(([to]) => settings.items.some(([s]) => s === to));
              if (!shown.length) return null;
              return (
                <div key={title}>
                  {!collapsed && <div className="sb-group-head static"><span className="sb-label">{title}</span></div>}
                  <ul>{shown.map((it) => item(it, { pin: false }))}</ul>
                </div>
              );
            })}
          </section>
        )}
        {!collapsed && (() => {
          const ids = groups.map((w) => w.id);
          const allClosed = ids.every((id) => closed[id]);
          return (
            <div className="sb-toggle-all">
              <button type="button" onClick={() => setAllClosed(ids, !allClosed)} aria-label={allClosed ? 'Expand every group' : 'Collapse every group'}>
                {allClosed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}{allClosed ? 'Expand all' : 'Collapse all'}
              </button>
            </div>
          );
        })()}
        {pins.length > 0 && (
          <section className="sb-group">
            {!collapsed && <div className="sb-group-head static"><Pin size={13} /><span className="sb-label">Pinned</span></div>}
            <ul>{pins.map((it) => item(it))}</ul>
          </section>
        )}
        {groups.map((w) => {
          const Icon = ICONS[w.icon];
          // Every group opens and closes freely, the current page's too.
          const open = collapsed || !closed[w.id];
          return (
            <section key={w.id} className={`sb-group ${w.id === current ? 'current' : ''} ${over === w.id && drag?.id !== w.id ? 'drop-target' : ''} ${drag?.id === w.id ? 'dragging' : ''}`} {...dnd('group', null, w.id)}>
              {collapsed ? (
                <>
                  <Link to={link(w.items[0][0])} className={`sb-rail ${w.id === current ? 'on' : ''}`} aria-label={w.title} title={`${w.title} (g ${w.n})`}><Icon size={18} /></Link>
                  <div className="sb-flyout" role="menu" aria-label={`${w.title} pages`}>
                    <div className="ws-menu-title">{w.title}</div>
                    {w.items.map(([to, label, icon]) => {
                      const I = ICONS[icon];
                      return <Link key={to} role="menuitem" to={link(to)} className={`ws-menu-link ${isActive(to, pathname) ? 'on' : ''}`}><I size={15} />{label}</Link>;
                    })}
                  </div>
                </>
              ) : (
                <>
                  <button type="button" className="sb-group-head" aria-expanded={open} onClick={() => toggleGroup(w.id)} onKeyDown={keyMove('group', null, w.id)}
                    title="Drag, or Alt+arrows, to reorder">
                    <span className="sb-grip" aria-hidden="true">⋮⋮</span>
                    <span className="sb-label">{w.title}</span>
                    <span className="sb-num" aria-hidden="true">{w.n}</span>
                    {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </button>
                  {open && <ul>{w.items.map((it) => item(it, { group: w.id }))}</ul>}
                </>
              )}
            </section>
          );
        })}
      </nav>
      <div className="sb-foot">
        {!collapsed && isCustom(order) && <button type="button" className="sb-reset" onClick={() => setOrder({ groups: [], items: {} })} title="Back to the default order of the menu">Reset menu order</button>}
        {settings && <ul>{item([settings.items[0][0], 'Settings', 'settings'], { pin: false })}</ul>}
        {!narrow && <button type="button" className="sb-collapse" onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? 'Expand the menu' : 'Collapse the menu'} title={collapsed ? 'Expand (b)' : 'Collapse (b)'}>
          {collapsed ? <PanelLeftOpen size={16} /> : <><PanelLeftClose size={16} /><span className="sb-label">Collapse</span></>}
        </button>}
      </div>
    </aside>
    </>
  );
}

function Waybar({ me, workspaces, current, onLaunch, firing, logout, side, crumbsSlot, onMenu, menuOpen }) {
  const link = useLinkWithFilters();
  const { pathname } = useLocation();
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
  return (
    <header className="waybar">
      <div className="wb-left">
        {onMenu && (
          <>
            <button type="button" className="wb-item wb-menu" onClick={onMenu} aria-label="Open the menu" aria-expanded={menuOpen} aria-controls="main-menu">
              <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="2" strokeLinecap="square" fill="none" /></svg>
            </button>
            <Link to={link('/')} className="wb-logo wb-logo-sm" aria-label="nochaos home"><span className="sb-mark">{logoText()[0]}</span></Link>
          </>
        )}
        {!side && <Link to={link('/')} className="wb-logo" aria-label="nochaos home"><Wordmark mono text={logoText()} /></Link>}
        {side ? <nav className="crumbs wb-crumbs" aria-label="Breadcrumb" ref={crumbsSlot} /> : (
          <nav className="workspaces" aria-label="Main menu">
            {workspaces.map((w) => {
              const Icon = ICONS[w.icon];
              const on = w.id === current;
              return (
                <div key={w.id} className={`ws-wrap ${on ? 'on' : ''}`}>
                  <Link to={link(w.items[0][0])} className={`ws ${on ? 'on' : ''}`} aria-current={on ? 'true' : undefined}
                    title={`${w.title} (g ${w.n})`}>
                    <Icon size={14} />
                    <span className="ws-label">{w.short}</span>
                    {w.items.length > 1 && <ChevronDown size={11} className="ws-caret" />}
                  </Link>
                  {w.items.length > 1 && (
                    <div className="ws-menu" role="menu" aria-label={`${w.title} pages`}>
                      <div className="ws-menu-title">{w.title}</div>
                      {w.items.map(([to, label, icon]) => {
                        const I = ICONS[icon];
                        return (
                          <Link key={to} role="menuitem" to={link(to)} className={`ws-menu-link ${isActive(to, pathname) ? 'on' : ''}`}>
                            <I size={15} />{label}
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        )}
      </div>
      <div className="wb-right">
        {document.documentElement.dataset.skin === 'kiali' && <EnvMultiPicker />}
        <button type="button" className="wb-item wb-launch" onClick={onLaunch} aria-label="Search" aria-keyshortcuts="Control+K Meta+K /">
          <Search /><span className="wb-hide-sm">Search</span><kbd>{mac ? '⌘' : 'ctrl'}</kbd><kbd>k</kbd>
        </button>
        <FontMenu />
        <NativeTools me={me} />
        <FakeData me={me} />
        {moduleOn(me, 'alerts') && <AlertsIndicator firing={firing} />}
        {moduleOn(me, 'alerts') && document.documentElement.dataset.skin === 'kiali' && <CriticalFire firing={firing} />}
        {moduleOn(me, 'internet-status') && <InternetStatus />}
        <ThemeMenu />
        <UserMenu me={me} logout={logout} />
      </div>
    </header>
  );
}

/**
 * The embedded tools' own UIs, in a new tab: the portal shows their
 * features in its pages, and people who know Grafana or Jaeger can also use
 * them as they are. Same session (the BFF signs them in), so no second
 * login. Jaeger only with the APM module; Grafana always (dashboards are
 * core). Not on phones: their own UIs do not fit there, and the top bar
 * would scroll sideways.
 */
function NativeTools({ me }) {
  return (
    <>
      <a className="wb-item wb-hide-sm" href="/grafana/" target="_blank" rel="noreferrer" title="Grafana: open its own interface in a new tab" aria-label="Open Grafana in a new tab">
        <GrafanaMark />
      </a>
      {moduleOn(me, 'apm') && (
        <a className="wb-item wb-hide-sm" href="/jaeger/search" target="_blank" rel="noreferrer" title="Jaeger: open its own interface in a new tab" aria-label="Open Jaeger in a new tab">
          <JaegerMark />
        </a>
      )}
    </>
  );
}

/** Pages of the active workspace as tabs (Hyprland's groupbar), path on the right. */
function Groupbar({ workspace, crumbsSlot }) {
  const { pathname } = useLocation();
  const link = useLinkWithFilters();
  return (
    <div className={`groupbar ${workspace?.id === 'settings' ? 'gb-many' : ''}`}>
      <nav className="gb-tabs" aria-label={workspace ? `${workspace.title} pages` : 'Pages'}>
        {(workspace?.items || []).map(([to, label, icon]) => {
          const Icon = ICONS[icon];
          const on = isActive(to, pathname);
          return (
            <Link key={to} to={link(to)} className={`gb-tab ${on ? 'on' : ''}`} aria-current={on ? 'page' : undefined}>
              <Icon size={14} />{label}
            </Link>
          );
        })}
      </nav>
      <nav className="crumbs" aria-label="Breadcrumb" ref={crumbsSlot} />
    </div>
  );
}

/** Vim-style status line: workspace mode, who and what the page is scoped to. */
function Statusline({ me, workspace, firing, alertsOn }) {
  const { range, env } = useFilters();
  const { theme } = useOmarchy();
  const r = RANGES.find((x) => x.id === range);
  return (
    <footer className="statusline" aria-label="Status">
      <span className="sl-mode">{(workspace?.short || 'obs').toUpperCase()}</span>
      <span className="sl-seg sl-who">{me.user.username}@{me.namespace}</span>
      <span className="sl-seg">env <b>{env || 'all'}</b></span>
      <span className="sl-seg sl-range">range <b>{r?.short || range}</b></span>
      {alertsOn && <span className={`sl-seg ${firing?.length ? 'sl-alert' : ''}`}><span className={`dot ${firing?.length ? 'error' : 'ok'}`} />{firing?.length || 0} firing</span>}
      <span className="grow" />
      <span className="sl-seg sl-hide-sm"><kbd>ctrl</kbd><kbd>k</kbd> search, <kbd>g</kbd><kbd>0-9</kbd> workspace, <kbd>t</kbd> theme</span>
      <span className="sl-clock sl-hide-sm"><Clock /></span>
      <span className="sl-seg sl-theme">{theme.id}</span>
    </footer>
  );
}

/** omarchy.org's hint: "Change the theme, press T". Shown until dismissed. */
function ThemeHint() {
  const [seen, setSeen] = usePref('theme-hint-seen', false);
  const { theme, themes } = useOmarchy();
  if (seen) return null;
  return (
    <div className="toast" role="status">
      <Palette />
      <b>Change the theme</b>
      <button type="button" className="btn ghost" aria-label="Dismiss" onClick={() => setSeen(true)}><X size={14} /></button>
      <p>Press <kbd>t</kbd> to cycle the {themes.length > 1 ? `${themes.length} ` : ''}Omarchy themes (<kbd>shift</kbd><kbd>t</kbd> goes back). Now: {theme.name}.</p>
    </div>
  );
}

export default function Shell() {
  const prefs = useNavPrefsState();
  return <NavPrefs.Provider value={prefs}><ShellFrame /></NavPrefs.Provider>;
}

function ShellFrame() {
  const { me } = useMe();
  const { layout, setLayout, setCollapsed } = useNavPrefs();
  // Phones always use the drawer menu, whatever the layout chosen on a desk.
  const narrow = useNarrow();
  const side = layout === 'side' || narrow;
  const [menu, setMenu] = useState(false);
  const { theme, themes, setTheme, cycleTheme } = useOmarchy();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => { setMenu(false); }, [location.pathname, location.search, narrow]);
  useEffect(() => {
    if (!menu) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMenu(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);
  const link = useLinkWithFilters();
  const workspaces = useWorkspaces(me);
  const [recent, setRecent] = useState([]);
  const [palette, setPalette] = useState(false);
  const [slot, setSlot] = useState(null);
  const alertsOn = moduleOn(me, 'alerts');
  const alerts = useAlertSummary(30000, alertsOn);
  const firing = alerts.data?.firing || [];
  const current = isSettingsPath(location.pathname) ? 'settings' : activeSection(NAV, location.pathname);
  const workspace = workspaces.find((w) => w.id === current);
  const logout = useCallback(async () => {
    await api.logout().catch(() => {});
    window.location.href = '/login';
  }, []);

  useEffect(() => {
    const p = location.pathname;
    setRecent((r) => (r[0] === p ? r : [p, ...r.filter((x) => x !== p)].slice(0, 8)));
  }, [location.pathname]);

  // Keyboard: Ctrl/Cmd+K or / opens the launcher; "g" then a digit jumps to a workspace.
  useEffect(() => {
    let leader = 0;
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((o) => !o);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || typing(document.activeElement)) return;
      if (e.key === '/') {
        e.preventDefault();
        setPalette(true);
      } else if (e.key === 'g') {
        leader = Date.now();
      } else if (e.key === 'b' && side) {
        setCollapsed((c) => !c);
      } else if (e.key === 't' || e.key === 'T') {
        // Like omarchy.org: T steps through the themes.
        cycleTheme(e.shiftKey ? -1 : 1);
      } else if (/^[0-9]$/.test(e.key) && Date.now() - leader < 1200) {
        // 0 is the last workspace (settings), like the key after 9.
        const w = e.key === '0' ? workspaces[workspaces.length - 1] : workspaces[Number(e.key) - 1];
        leader = 0;
        if (w) navigate(link(w.items[0][0]));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [workspaces, navigate, link, cycleTheme, side, setCollapsed]);

  const actions = useMemo(() => [
    ...themes.filter((t) => t.id !== theme.id).map((t) => ({
      kind: 'action', id: `theme:${t.id}`, label: `Theme: ${t.name}`, hint: t.mode, icon: Palette, run: () => setTheme(t.id), keywords: `omarchy style ${t.id}`,
    })),
    side
      ? { kind: 'action', id: 'act:menu-top', label: 'Menu: move to the top bar', hint: 'Action', icon: RowsTop, run: () => setLayout('top'), keywords: 'navigation layout sidebar top' }
      : { kind: 'action', id: 'act:menu-side', label: 'Menu: move to the left sidebar', hint: 'Action', icon: Sidebar, run: () => setLayout('side'), keywords: 'navigation layout sidebar left' },
    { kind: 'action', id: 'act:logout', label: 'Sign out', hint: 'Action', icon: LogOut, run: logout, keywords: 'logout exit' },
  ], [theme, themes, setTheme, logout, side, setLayout]);

  return (
    <div className={`app ${side ? 'app-side' : 'app-top'}`}>
      <a className="skip-link" href="#main">Skip to content</a>
      {side && <SideNav workspaces={workspaces} current={current} narrow={narrow} open={menu} onClose={() => setMenu(false)} />}
      <div className="app-main">
        <NetProgress />
        <Waybar me={me} workspaces={workspaces} current={current} onLaunch={() => setPalette(true)} firing={alertsOn ? firing : null} logout={logout} side={side} crumbsSlot={setSlot} onMenu={narrow ? () => setMenu(true) : undefined} menuOpen={menu} />
        {!side && <Groupbar workspace={workspace} crumbsSlot={setSlot} />}
        {extBanners.length > 0 && <Suspense fallback={null}>{extBanners.map((Strip, i) => <Strip key={i} me={me} />)}</Suspense>}
        <CrumbsSlot.Provider value={slot}>
          <ErrorBoundary key={location.pathname}>
            <Suspense fallback={<main id="main" className="content" aria-busy="true"><Loading rows={6} /></main>}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </CrumbsSlot.Provider>
        <Statusline me={me} workspace={workspace} firing={firing} alertsOn={alertsOn} />
      </div>
      <ThemeHint />
      {palette && <CommandPalette me={me} icons={ICONS} actions={actions} recent={recent} onClose={() => setPalette(false)} onNavigate={(p) => navigate(link(p))} />}
    </div>
  );
}

function Crumbs({ crumbs }) {
  const link = useLinkWithFilters();
  // Omarchy themes show the path like a shell prompt; the formal style keeps the labels.
  const { theme } = useOmarchy();
  const plain = theme.style === 'formal' || document.documentElement.dataset.skin === 'kiali';
  const label = plain ? (x) => x : pathLabel;
  return (
    <>
      <span className="crumb-home">~</span>
      {crumbs.map(([text, to], i) => {
        const last = i === crumbs.length - 1;
        return (
          <span key={i} className="crumb">
            <span className="crumb-sep" aria-hidden="true">/</span>
            {to && !last
              ? <Link to={to.includes('?') ? to : link(to)}>{label(text)}</Link>
              : <span className={last ? 'current ellipsis' : 'ellipsis'} aria-current={last ? 'page' : undefined}>{label(text)}</span>}
          </span>
        );
      })}
    </>
  );
}

/**
 * Page frame: breadcrumbs go to the groupbar, then the content area. The
 * page's `actions` (filters, refresh) are rendered by its PageHeader next to
 * the title; pages without a header get them in a slim toolbar instead.
 */
/** A feature the member's access profile makes read-only says so on its pages. */
function ReadOnlyNotice() {
  const { pathname } = useLocation();
  const { me } = useMe();
  const mod = moduleOf(pathname);
  if (!mod || accessFor(me, mod) !== 'read') return null;
  return <div className="ro-notice" role="status"><Eye size={14} />Read only: your access profile ({me.access_profile.name}) lets you look at {mod}, not change it.</div>;
}

export function Page({ crumbs, actions, flush = false, children }) {
  const slot = useContext(CrumbsSlot);
  const [headers, setHeaders] = useState(0);
  const register = useCallback(() => {
    setHeaders((n) => n + 1);
    return () => setHeaders((n) => n - 1);
  }, []);
  const section = crumbs.length > 1 ? crumbs[0][0] : null;
  const ctx = useMemo(() => ({ actions, register, section }), [actions, register, section]);
  const title = crumbs[crumbs.length - 1]?.[0];

  useLayoutEffect(() => {
    if (typeof title === 'string') document.title = `${title} - nochaos`;
  }, [title]);

  return (
    <PageContext.Provider value={ctx}>
      {slot && createPortal(<Crumbs crumbs={crumbs} />, slot)}
      <main id="main" tabIndex={-1} className={`content ${flush ? 'flush' : ''}`}>
        {headers === 0 && actions && <div className="page-toolbar">{actions}</div>}
        <ReadOnlyNotice />
        {children}
      </main>
    </PageContext.Provider>
  );
}
