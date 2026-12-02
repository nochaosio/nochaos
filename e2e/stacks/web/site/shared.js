// Shared by every page of the test site: the SDK init with the config the
// host serves (config.js), plus the buttons the cases drive.
window.tfRecorder = window.Nochaos && window.TF_CONFIG
  ? Nochaos.init({ endpoint: TF_CONFIG.endpoint, apiKey: TF_CONFIG.apiKey, privacy: TF_CONFIG.privacy || 'balanced', attributes: { release: TF_CONFIG.release || 'tf-1', app: 'tf-web' }, debug: true })
  : null;
function tfLog(m) { const el = document.getElementById('log'); if (el) el.textContent += m + '\n'; }
function tfActions() {
  return `
  <p class="actions">
    <button id="btn-click" onclick="tfLog('clicked')">Normal click</button>
    <button id="btn-dead" class="dead">Dead button</button>
    <button id="btn-console" onclick="console.error('tf console error'); tfLog('console.error')">Console error</button>
    <button id="btn-fetch404" onclick="fetch('/missing.json').then(r => tfLog('fetch ' + r.status))">Fetch 404</button>
    <button id="btn-fetch500" onclick="fetch(TF_CONFIG.apiBase + '/error').then(r => tfLog('api ' + r.status)).catch(() => tfLog('api failed'))">API 500</button>
    <button id="btn-throw" onclick="setTimeout(function(){ throw new Error('tf uncaught exception') }); tfLog('threw')">JS exception</button>
    <button id="btn-reject" onclick="Promise.reject(new Error('tf unhandled rejection')); tfLog('rejected')">Unhandled rejection</button>
    <button id="btn-identify" onclick="tfRecorder && tfRecorder.identify({ id: 'tf-user-7', email: 'tf@example.com', name: 'TF User' }); tfLog('identified')">Identify</button>
    <button id="btn-marker" onclick="tfRecorder && tfRecorder.addMarker({ type: 'custom', label: 'tf custom marker' }); tfLog('marker')">Custom marker</button>
    <button id="btn-flush" onclick="tfRecorder && tfRecorder.flush().then(() => tfLog('flushed'))">Flush</button>
  </p>
  <form id="form" onsubmit="event.preventDefault(); tfLog('submitted')">
    <input id="secret" name="secret" placeholder="Type something private" />
    <input id="card" name="card" type="tel" placeholder="Card number" />
    <input id="password" name="password" type="password" placeholder="Password" />
    <button type="submit">Submit</button>
  </form>
  <nav><a href="/">Home</a> · <a href="/products.html">Products</a> · <a href="/checkout.html">Checkout</a> · <a href="/slow.html">Slow page</a></nav>
  <pre id="log"></pre>`;
}
