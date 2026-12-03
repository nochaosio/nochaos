// Settings > Get started: each sending method shows the snippet with the account endpoint and confirms data arriving.
import { CFG } from '../../../../lib/oop.mjs';
import { Feature, open } from '../../lib/qa.mjs';

const METHODS = { sdk: 'OTEL_EXPORTER_OTLP_ENDPOINT', collector: 'otlphttp/nochaos', k8s: 'kind: Instrumentation', hosts: 'hostmetrics:', kubernetes: 'kubeletstats', test: 'telemetrygen', events: '/v1/events', browser: '/sdk/nochaos.js' };
const SPEC = {
  title: 'Settings > Get started',
  objetivo: 'Verify that each of the 8 methods in "Choose how to send data" shows a snippet with the account ingestion endpoint and the method-specific configuration, and that the "Verify data is arriving" step detects services. Each snippet is actually run in suites/onboarding/* (and qa/languages, qa/k8s-operator).',
  pre: ['Account `e2e-tests` with recent data (the run itself sends it)'],
  passos: ['For each method, open `/setup?method=<m>` and read the code blocks', 'Check the characteristic snippet and the endpoint `https://ingest.nochaos.io`', 'Check "Receiving data from N service"', 'Crop the method picker, the SDK snippet and "Your connection"; phone and light theme'],
  entrada: Object.entries(METHODS).map(([m, n]) => `- \`${m}\`: snippet contains \`${n}\``).join('\n'),
  esperado: ['8 methods with the snippet and the endpoint', 'check "Receiving data from N service(s)"', 'no horizontal scroll on the phone (code blocks scroll inside the card)'],
};
await new Feature(import.meta.url, SPEC).run(async (f) => {
  const c = await f.signIn();
  for (const [m, needle] of Object.entries(METHODS)) {
    const page = await open(f, `/setup?method=${m}`);
    await page.waitForSelector('.codeblock pre, pre', { timeout: 20000 }).catch(() => {});
    const code = await page.evaluate(() => [...document.querySelectorAll('pre')].map((p) => p.innerText).join('\n'));
    // telemetrygen takes host:port (--otlp-endpoint ingest.nochaos.io:443, or
    // localhost:14318 on a local install), the others take the URL.
    const u = new URL(c.ingest);
    const hostPort = `${u.hostname}:${u.port || (u.protocol === 'https:' ? 443 : 80)}`;
    const hasEp = code.includes(c.ingest) || code.includes(hostPort);
    f.check(`method ${m}: snippet with "${needle}" and the endpoint`, code.includes(needle) && hasEp, `${code.length} chars; endpoint ${hasEp ? 'ok' : 'missing'}`);
    if (m === 'sdk' || m === 'collector') await f.crop(page, `setup-${m}`, { text: '1. Choose how to send data' }, `Method ${m} with the snippet`);
  }
  await f.screen('/setup?method=sdk', { label: 'Get started', expect: [/Receiving data from \d+ service/i],
    crops: [{ name: 'setup-verification', text: '2. Verify data is arriving', caption: 'Data arriving check' }, { name: 'setup-connection', text: 'Your connection', caption: 'Account endpoint and key' }] });
});
