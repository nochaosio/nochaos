// An HTTP server instrumented only by --require auto-instrumentations-node/register,
// called 20 times by itself.
const http = require('node:http');
const server = http.createServer((req, res) => { setTimeout(() => { res.writeHead(req.url === '/fail' ? 500 : 200); res.end('ok'); }, 5); });
// Port 0: a free one, so the app also runs on a host network (local installs).
server.listen(0, '127.0.0.1', async () => {
  const { port } = server.address();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => http.get(`http://127.0.0.1:${port}/${i < 2 ? 'fail' : 'orders'}`, (res) => { res.resume(); res.on('end', r); }));
  }
  setTimeout(() => { console.log('done'); process.exit(0); }, 8000); // let the batch and metric exporters flush
});
