# @nochaos/browser

The browser SDK of the real user monitoring module: records what a visitor did with
[rrweb](https://github.com/rrweb-io/rrweb), measures Core Web Vitals, and streams both
to the platform's ingest endpoint (`/v1/rum/*`, authenticated with an API key).

```html
<script src="https://app.example/sdk/nochaos.js"></script>
<script>
  Nochaos.init({ endpoint: 'https://ingest.example', apiKey: 'oop_…', user: { id: 'u1' } });
</script>
```

Or with a bundler:

```ts
import { Nochaos } from '@nochaos/browser';
const recorder = Nochaos.init({ endpoint: 'https://ingest.example', apiKey: 'oop_…', attributes: { release: '2026.10.3' } });
recorder?.identify({ email: 'ana@example.com' });
```

The API key is scoped to one account and one environment and can only write: it is
safe in a page. Inputs are masked in the browser before any event leaves it
(`privacy: 'balanced'` by default; `strict` masks every text node too). Query strings
are stripped from recorded urls. The full option list is in `src/types.ts` and the
product documentation in `docs/rum.md` of the repository.

```bash
npm ci && npm test && npm run build   # dist/nochaos.{mjs,cjs,iife.js}
```
