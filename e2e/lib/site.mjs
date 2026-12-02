// A small customer site served on 127.0.0.1 for the browser SDK: pages
// /shop and /shop/checkout with the SDK snippet in the <head>, a form, a
// dead button (rage clicks), a console error, a failing request and an
// uncaught exception.
import { createServer } from 'node:http';

export function page(head, title = 'E2E shop') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font:16px system-ui,sans-serif;margin:0;padding:32px;max-width:720px}button{padding:10px 16px;margin:6px}
.hero{height:320px;background:linear-gradient(90deg,#345,#7a9);color:#fff;font-size:42px;padding:24px}</style>
${head}
</head><body>
<div class="hero" id="hero">${title}</div>
<form id="f" onsubmit="event.preventDefault();log('submitted')"><input id="secret" placeholder="card number"><button id="submit">Pay</button></form>
<p><button id="ok" onclick="log('clicked')">Normal</button><button id="dead">Dead</button>
<button id="cerr" onclick="console.error('e2e console error')">Console error</button>
<button id="f404" onclick="fetch('/missing.json').then(r=>log('fetch '+r.status))">404</button>
<button id="boom" onclick="setTimeout(function(){throw new Error('e2e uncaught exception')})">Exception</button>
<a id="next" href="/shop/checkout">Checkout</a></p><pre id="log"></pre>
<script>function log(m){document.getElementById('log').textContent+=m+'\\n'}</script>
</body></html>`;
}

// head(path) returns what goes in each page's <head>.
export async function serveSite(head) {
  const server = createServer((req, res) => {
    const path = req.url.split('?')[0];
    if (path === '/missing.json') { res.writeHead(404); res.end('{}'); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page(head(path), path === '/shop/checkout' ? 'Checkout' : 'E2E shop'));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

export const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
export const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
