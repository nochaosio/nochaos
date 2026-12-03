// Settings > Get started, scenario 01: clicking each method switches the snippet; all carry the account endpoint and the key placeholder.
import { scenario } from '../../../lib/scenario.mjs';

const METHODS = [
  ['OpenTelemetry SDK', 'OTEL_EXPORTER_OTLP_ENDPOINT'], ['OpenTelemetry Collector', 'otlphttp/nochaos'], ['Kubernetes operator', 'kind: Instrumentation'],
  ['Linux hosts', 'hostmetrics:'], ['Kubernetes cluster', 'kubeletstats'], ['Send test data', 'telemetrygen'], ['Business events', '/v1/events'], ['Browser (RUM)', '/sdk/nochaos.js'],
];
await scenario(import.meta.url, {
  title: 'Settings > Get started: each method shows the snippet with the account endpoint',
  objetivo: 'Someone arriving to instrument picks the method (SDK, Collector, operator, hosts, cluster, test, events, browser) and gets a ready snippet, with the account\'s own ingestion endpoint and a clear placeholder for the key, like "Add data" in Datadog/New Relic.',
  pre: ['Account `e2e-tests` signed in (no freshly created key in the browsing state)'],
  passos: ['Open Settings > Get started', 'Click each of the 8 method buttons', 'Read the code block after each click', 'In SDK, toggle HTTP/gRPC', 'Check the "Your connection" card'],
  entrada: METHODS.map(([m, n]) => `- ${m}: excerpt \`${n}\``).join('\n') + '\n- Endpoint: `ingest_url` from `/api/me`; key: `<YOUR_API_KEY>`',
  esperado: ['Each click switches to the snippet of the method (button becomes primary)', 'All with the endpoint (telemetrygen as host:port) and `<YOUR_API_KEY>`', 'gRPC switches `OTEL_EXPORTER_OTLP_PROTOCOL` to `grpc`', '"Your connection" shows the endpoint and the "Create or view keys" link'],
}, async (f) => {
  const c = await f.signIn();
  const ep = c.me.ingest_url;
  // telemetrygen takes host:port (ingest.nochaos.io:443, or localhost:14318 on a local install), the others take the URL.
  const u = new URL(ep); const hostPort = `${u.hostname}:${u.port || (u.protocol === 'https:' ? 443 : 80)}`;
  const t = await f.desk('/setup');
  const code = () => t.page.evaluate(() => document.querySelector('#main .codeblock pre')?.innerText || '');
  for (const [label, needle] of METHODS) {
    await t.click(label, { within: '#main' });
    const tx = await code();
    const primary = await t.page.evaluate((l) => [...document.querySelectorAll('#main .method-grid button')].find((b) => b.innerText.trim() === l)?.classList.contains('primary'), label);
    f.ui(`${label}: method snippet, with endpoint and key placeholder`, tx.includes(needle) && (tx.includes(ep) || tx.includes(hostPort)) && tx.includes('<YOUR_API_KEY>') && primary,
      `${needle}: ${tx.includes(needle)}; endpoint: ${tx.includes(ep) || tx.includes(hostPort)}; key: ${tx.includes('<YOUR_API_KEY>')}; active button: ${primary}`);
  }
  const url = t.url().search;
  f.info('URL after switching method', `${t.url().pathname}${url} (the method does not go into the URL; only ?method= on entry is read)`);
  if (!/method=/.test(url)) f.bug({ sev: 'low', title: 'Get started: the chosen method does not go into the URL', detail: 'Setup.jsx reads ?method= on open, but setMethod does not update the URL: reloading goes back to SDK and you cannot send a colleague the link to the Collector snippet.' });
  await t.click('OpenTelemetry SDK', { within: '#main' });
  await t.click('gRPC', { within: '#main', exact: true });
  f.ui('gRPC: grpc protocol in the snippet', /OTEL_EXPORTER_OTLP_PROTOCOL="grpc"/.test(await code()));
  await t.click('HTTP', { within: '#main', exact: true });
  f.ui('HTTP: back to http/protobuf', /OTEL_EXPORTER_OTLP_PROTOCOL="http\/protobuf"/.test(await code()));
  await t.see([ep, 'Create or view keys', 'Authorization: Bearer'], { label: '"Your connection" with endpoint and keys link' });
  await t.shot('snippet-sdk', { text: '1. Choose how to send data' }, 'SDK snippet with the account endpoint');
  await t.shot('conexao', { text: 'Your connection' }, '"Your connection" card');
  t.clean();
});
