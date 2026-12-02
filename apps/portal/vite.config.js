import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// In dev, API and embedded UIs are proxied to the make dev entry point (or OOP_URL).
const target = process.env.OOP_URL || 'http://localhost:18080';

// Extension slots (src/lib/extensions.js): the community build resolves
// @nochaos/extensions to src/extensions/index.js, which adds nothing. Another
// build points NOCHAOS_PORTAL_EXTENSIONS at its own module (an absolute path);
// that module imports the portal's code as @nochaos/portal/<file>.
const extensions = process.env.NOCHAOS_PORTAL_EXTENSIONS
  ? resolve(process.env.NOCHAOS_PORTAL_EXTENSIONS)
  : resolve(here, 'src/extensions/index.js');

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^@nochaos\/extensions$/, replacement: extensions },
      { find: /^@nochaos\/portal\//, replacement: `${resolve(here, 'src')}/` },
    ],
    // One React for the portal and an extension kept outside this folder.
    dedupe: ['react', 'react-dom', 'react-router-dom'],
  },
  server: {
    fs: { allow: [here, dirname(extensions)] },
    proxy: {
      // Regex so /api-keys (a portal page) is not proxied.
      '^/api/': { target, changeOrigin: true, secure: false },
      '/grafana': { target, changeOrigin: true, secure: false, ws: true },
      '/jaeger': { target, changeOrigin: true, secure: false },
      // Telemetry Flow lab (module flow), served by the BFF at /flow-lab/
      // (the portal page itself is /flow). Without this, vite answers the
      // iframe with the portal, which embeds itself again and again.
      '^/flow-lab/': { target, changeOrigin: true, secure: false },
    },
  },
});
