// Copies the portal's menu (apps/portal/src/lib/nav.js) and module routes
// (apps/portal/src/lib/features.js) from the platform repository into
// lib/nav.json, the one place the suites read the menu from (suites/ui), and
// checks that qa/scenarios/lib/menu.json still names real menu items.
//
//   node lib/nav-sync.mjs                    # from this repository, HEAD
//   PLATFORM=/path/to/repo REF=HEAD node lib/nav-sync.mjs
//   node lib/nav-sync.mjs --check            # only compare, exit 1 on drift
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from './oop.mjs';

const PLATFORM = process.env.PLATFORM || join(ROOT, '..'); // e2e/ lives in the platform repository
const REF = process.env.REF || 'HEAD';
const check = process.argv.includes('--check');

const tmp = mkdtempSync(join(tmpdir(), 'nav-'));
try {
  const show = (path) => execFileSync('git', ['-C', PLATFORM, 'show', `${REF}:${path}`], { encoding: 'utf8' });
  // The menu as the community edition builds it: extensions.js with the
  // portal's own (empty) extensions module in place of '@nochaos/extensions'.
  writeFileSync(join(tmp, 'package.json'), '{"type":"module"}');
  writeFileSync(join(tmp, 'community-extensions.js'), show('apps/portal/src/extensions/index.js'));
  writeFileSync(join(tmp, 'extensions.js'), show('apps/portal/src/lib/extensions.js').replace("from '@nochaos/extensions'", "from './community-extensions.js'"));
  const load = async (path) => {
    const f = join(tmp, path.split('/').pop());
    writeFileSync(f, show(path));
    return import(f);
  };
  const nav = await load('apps/portal/src/lib/nav.js');
  const features = await load('apps/portal/src/lib/features.js');
  const commit = execFileSync('git', ['-C', PLATFORM, 'rev-parse', '--short', REF], { encoding: 'utf8' }).trim();
  const out = {
    source: `nochaosio/nochaos@${commit} apps/portal/src/lib/{nav,features}.js (node lib/nav-sync.mjs)`,
    sections: nav.NAV.map(([id, label, items]) => ({ id, label: label || 'Home', short: nav.WORKSPACES[id]?.short || id, items: items.map(([path, l]) => ({ path, label: l })) })),
    settings: nav.SETTINGS_NAV.map(([group, items]) => ({ group, items: items.map(([path, l]) => ({ path, label: l })) })),
    modulePaths: features.MODULE_PATHS,
    offByDefault: [...features.OFF_BY_DEFAULT],
  };
  const file = join(ROOT, 'lib', 'nav.json');
  const next = JSON.stringify(out, null, 2) + '\n';
  const prev = (() => { try { return readFileSync(file, 'utf8'); } catch { return ''; } })();
  const strip = (s) => s.replace(/"source":.*\n/, '');
  if (check) {
    if (strip(prev) !== strip(next)) { console.log(`lib/nav.json is out of date with ${REF} (${commit}): run node lib/nav-sync.mjs`); process.exitCode = 1; } else console.log(`lib/nav.json matches ${commit}`);
  } else { writeFileSync(file, next); console.log(`lib/nav.json from ${commit}: ${out.sections.length} sections + settings`); }

  // qa/scenarios labels: "Section > Item", "Settings > Item" or "Settings > Group > Item".
  const menu = JSON.parse(readFileSync(join(ROOT, 'qa', 'scenarios', 'lib', 'menu.json'), 'utf8'));
  const known = new Set(Object.values(menu));
  const items = [
    ...out.sections.flatMap((sec) => sec.items.map((it) => [sec.id === 'home' ? it.label : `${sec.label} > ${it.label}`])),
    ...out.settings.flatMap((g) => g.items.map((it) => [`Settings > ${it.label}`, `Settings > ${g.group} > ${it.label}`])),
  ];
  const labels = new Set(items.flat());
  const stale = Object.entries(menu).filter(([, l]) => !labels.has(l));
  if (stale.length) { console.log(`qa/scenarios/lib/menu.json names items the menu no longer has: ${stale.map(([k, l]) => `${k}=${l}`).join(', ')}`); process.exitCode = 1; }
  const uncovered = items.filter((forms) => !forms.some((l) => known.has(l))).map((f) => f[0]);
  if (uncovered.length) console.log(`menu items without a qa/scenarios entry: ${uncovered.join(', ')}`);
} finally { rmSync(tmp, { recursive: true, force: true }); }
