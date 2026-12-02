/**
 * Bundles the SDK into three shapes:
 *   nochaos.mjs      ESM, rrweb left external so bundlers can dedupe it
 *   nochaos.cjs      CommonJS, same externals
 *   nochaos.iife.js  self-contained <script> drop-in with rrweb inlined
 *
 * The IIFE exists because the most common way to install a session recorder
 * is still a script tag pasted into a template by someone without a build step.
 * The portal image copies it to /sdk/nochaos.js.
 */
import * as esbuild from 'esbuild';

const shared = {
  entryPoints: ['src/index.ts'],
  bundle: true,
  minify: true,
  sourcemap: true,
  target: ['es2020', 'chrome90', 'firefox90', 'safari14.1', 'edge90'],
  logLevel: 'info',
};

await esbuild.build({ ...shared, format: 'esm', outfile: 'dist/nochaos.mjs', external: ['rrweb', '@rrweb/rrweb-plugin-console-record'] });
await esbuild.build({ ...shared, format: 'cjs', outfile: 'dist/nochaos.cjs', external: ['rrweb', '@rrweb/rrweb-plugin-console-record'] });
await esbuild.build({
  ...shared,
  format: 'iife',
  globalName: 'Nochaos',
  outfile: 'dist/nochaos.iife.js',
  footer: { js: 'window.Nochaos = Nochaos.Nochaos || Nochaos.default || Nochaos;' },
});
