// Minimal static server for local testing (no deps). Serves the repo root and,
// like the production .htaccess, maps clean URLs (/play) to play.html without redirecting.
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
// Send the same CSP as production so tests catch blocked resources locally.
const CSP = (fs.readFileSync(path.join(ROOT, '.htaccess'), 'utf8').match(/Content-Security-Policy "([^"]+)"/) || [])[1];
const PORT = Number(process.argv[2] || 4173);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json',
  '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  if (/^\/[a-z]+$/.test(p) && fs.existsSync(path.join(ROOT, p + '.html'))) p += '.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', ...(CSP ? { 'content-security-policy': CSP } : {}) });
    res.end(data);
  });
}).listen(PORT, () => console.log(`TinyTaps on http://localhost:${PORT}`));
