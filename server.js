import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./public', import.meta.url));
const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.jpg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/vnd.microsoft.icon'],
  ['.woff2', 'font/woff2'],
  ['.txt', 'text/plain; charset=utf-8'],
]);

const config = JSON.parse(await readFile(new URL('./vercel.json', import.meta.url), 'utf8'));
const securityHeaders = config.headers[0].headers;

const server = createServer(async (request, response) => {
  for (const { key, value } of securityHeaders) response.setHeader(key, value);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  try {
    const url = new URL(request.url, 'http://localhost');
    // Match Vercel's cleanUrls: /page serves page.html, and /page.html redirects to /page.
    if (url.pathname.endsWith('.html')) {
      const clean = url.pathname === '/index.html' ? '/' : url.pathname.slice(0, -5);
      response.writeHead(308, { Location: clean + url.search }).end();
      return;
    }
    let pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    if (!extname(pathname)) pathname += '.html';
    const filename = resolve(root, `.${pathname}`);
    const contentType = types.get(extname(filename));
    if (!filename.startsWith(`${root}${sep}`) || !contentType) {
      response.writeHead(404).end();
      return;
    }

    const target = await realpath(filename);
    if (!target.startsWith(`${root}${sep}`)) {
      response.writeHead(404).end();
      return;
    }
    const body = await readFile(target);
    response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': body.length });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    const missing = error.code === 'ENOENT' || error.code === 'ENOTDIR';
    response.writeHead(error instanceof URIError ? 400 : missing ? 404 : 500).end();
  }
});

const port = Number(process.env.PORT || 4173);
server.listen(port, '127.0.0.1', () => {
  console.log(`PixelCipher is ready at http://localhost:${server.address().port}`);
});
