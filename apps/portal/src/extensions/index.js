// Portal extensions of this build. The community edition adds none: every
// slot below is empty and the portal shows only its own screens.
//
// A build replaces this module with its own (NOCHAOS_PORTAL_EXTENSIONS, see
// vite.config.js). The shape of each slot is documented in
// src/lib/extensions.js; any slot left out stays empty.
export default {
  routes: [],
  publicRoutes: [],
  signedOutRoutes: [],
  nav: [],
  settingsNav: [],
  workspaces: {},
  icons: {},
  accountMenu: [],
  commands: {},
  banners: [],
  overview: [],
  gates: [],
  auth: {},
  labels: {},
  auditLabels: {},
  auditFilters: [],
  readOnly: null,
  setup: null,
};
