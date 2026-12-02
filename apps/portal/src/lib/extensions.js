// Extension slots of the portal: what a build adds on top of the community
// screens, resolved at build time (@nochaos/extensions, vite.config.js).
// Community: src/extensions/index.js, every slot empty. The portal reads the
// slots only through this module, so a slot left out is simply empty.
//
// Slots (default export of the extension module):
//
//   routes           [{ path, page, core?, when?(me), redirect? }] pages inside
//                    the portal shell for a signed-in user. path is absolute
//                    ('/usage'); page a component (React.lazy is fine);
//                    redirect a path or (me) => path instead of a page; core
//                    true when no module flag governs it; when(me) false hides it.
//   publicRoutes     [{ path, page, when?(siteOrMe) }] full-screen pages shown
//                    with or without a session; page receives { me }.
//   signedOutRoutes  [{ path, page, when?(site) }] pages before sign-in.
//   nav              [[id, label, items]] product sections (lib/nav.js NAV
//                    shape); an existing id gets the items appended.
//   settingsNav      [[group, items]] settings groups; an existing group gets
//                    the items appended.
//   workspaces       { id: { short, icon } } for new product sections.
//   icons            { iconKey: Component } for the items above.
//   accountMenu      [{ path, label, icon, when?(me) }] links in the account menu.
//   commands         { path: 'search keywords' } for the command palette.
//   banners          [Component({ me })] strips under the top bar.
//   overview         [Component({ me, usage })] banners on the overview.
//   gates            [(me) => Component | null] a full screen shown instead of
//                    the portal (it receives { me, refresh }); the first wins.
//   auth             { SignUp, LoginExtras }: SignUp({ site, onAuthed,
//                    onSignIn, Frame }) replaces the sign-in card when the API
//                    says sign-up is open (/api/setup "signup"); LoginExtras({
//                    site, onAuthed }) renders under the sign-in form then.
//   labels           functions that word the account: account(me) (subtitle
//                    of what the account runs on), usedOf(me, used, max),
//                    limitReached(me, what) -> { text, to?, action? },
//                    notAvailable(me) -> { text, to?, action? },
//                    ingestionLink(me) -> { to, label }, limitsTitle(me),
//                    replayMissing(me). Return undefined for the default.
//   auditLabels      { action: label } extra audit log actions.
//   auditFilters     [[domain, label]] extra audit log filters.
//   readOnly(me)     a reason string when the whole account is read-only.
//   setup(me)        { token?, hideMethods?, grpc?, protocols?, rum? }
//                    overrides of the Get started page.
//
// The portal's own modules import this one, so the extension module must
// not import them back at load time: components go in as React.lazy (every
// slot that renders one is under a Suspense), and the module itself imports
// only leaf modules (react, components/icons.jsx, its own pure helpers).
import ext from '@nochaos/extensions';

const e = ext || {};
const list = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === 'object' ? v : {});
const fn = (v) => (typeof v === 'function' ? v : null);

const strip = (p) => String(p ?? '').split(/[?#]/)[0];
const under = (base, p) => p === base || p.startsWith(`${base}/`);

export const extRoutes = list(e.routes);
export const extPublicRoutes = list(e.publicRoutes);
export const extSignedOutRoutes = list(e.signedOutRoutes);
export const extNav = list(e.nav);
export const extSettingsNav = list(e.settingsNav);
export const extWorkspaces = obj(e.workspaces);
export const extIcons = obj(e.icons);
export const extAccountMenu = list(e.accountMenu);
export const extCommands = obj(e.commands);
export const extBanners = list(e.banners);
export const extOverview = list(e.overview);
export const extGates = list(e.gates);
export const extAuth = obj(e.auth);
export const extAuditLabels = obj(e.auditLabels);
export const extAuditFilters = list(e.auditFilters);
const labels = obj(e.labels);
const readOnlyHook = fn(e.readOnly);
const setupHook = fn(e.setup);

/** Whether a route entry is shown for this session (no when: always). */
export function routeOn(route, me) {
  return !route.when || !!route.when(me);
}

/** The extension route owning a path (query and hash allowed), or null. */
export function extRouteOf(path) {
  const p = strip(path);
  return extRoutes.find((r) => under(r.path, p)) || null;
}

/** Paths of the extension routes that no module governs. */
export function extCorePaths() {
  return extRoutes.filter((r) => r.core !== false).map((r) => r.path);
}

/** The public route (with or without a session) for a path, when shown. */
export function publicRouteFor(path, who) {
  const p = strip(path);
  return extPublicRoutes.find((r) => r.path === p && routeOn(r, who)) || null;
}

/** A label from the extension, or the fallback when it gives none. */
export function label(name, fallback, ...args) {
  const f = fn(labels[name]);
  const v = f ? f(...args) : undefined;
  return v === undefined || v === null ? fallback : v;
}

/** Why the whole account is read-only (a shared account), or null. */
export function accountReadOnly(me) {
  return (me && readOnlyHook?.(me)) || null;
}

/** Overrides of the Get started page for this account ({} for none). */
export function setupOverrides(me) {
  return obj(me && setupHook?.(me));
}

/** The first gate that wants a full screen for this account, or null. */
export function gateFor(me) {
  for (const g of extGates) {
    const C = fn(g)?.(me);
    if (C) return C;
  }
  return null;
}
