// An Express app with NO OpenTelemetry at all: in Kubernetes the OpenTelemetry
// Operator injects the Node auto-instrumentation into this pod from an
// Instrumentation resource (annotation instrumentation.opentelemetry.io/inject-nodejs).
const express = require('express');
const app = express();
app.get('/ok', (_, res) => res.json({ ok: true, app: 'tf-plain-node' }));
app.get('/chain', async (req, res) => { const r = await fetch(req.query.to); res.json({ downstream: r.status }); });
app.get('/error', () => { throw new Error('tf: injected failure'); });
app.listen(8080, '0.0.0.0');
