#!/usr/bin/env node
// ---------------------------------------------------------------------------
// Minimal static file server for the LinCity-NG web build.
//
//   node scripts/serve.js [port] [rootdir]
//
// Defaults: port 8130, rootdir <repo>/web
//
// DELIBERATELY does NOT send Cross-Origin-Opener-Policy /
// Cross-Origin-Embedder-Policy headers -> the page must work without
// cross-origin isolation (the game does not use pthreads).
// ---------------------------------------------------------------------------
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const port = parseInt(process.argv[2] || '8130', 10);
const root = path.resolve(process.argv[3] || path.join(__dirname, '..', 'web'));
// optional artificial latency (ms) for asset responses, so that the game can
// be tested with a slow connection.
const delayMs = parseInt(process.env.SERVE_DELAY_MS || '0', 10);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.scn': 'application/octet-stream',
  '.gz': 'application/gzip',
};

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(url.parse(req.url).pathname);
  if (p === '/' || p === '') { p = '/index.html'; }
  const file = path.join(root, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(root)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('403');
    return;
  }
  const send = (file2, data) => {
    const type = MIME[path.extname(file2).toLowerCase()] || 'application/octet-stream';
    const write = () => {
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': data.length,
        'Cache-Control': 'no-store',
        // NOTE: no Cross-Origin-Opener-Policy / Cross-Origin-Embedder-Policy here.
      });
      res.end(data);
    };
    if (delayMs > 0) { setTimeout(write, delayMs); } else { write(); }
  };
  const notFound = () => {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('404 not found');
  };
  fs.readFile(file, (err, data) => {
    if (err) {
      // A directory is served with its index.html, like a normal web server
      // (the page of the web component test lives in a directory).
      if (err.code === 'EISDIR') {
        const index = path.join(file, 'index.html');
        fs.readFile(index, (err2, data2) => {
          if (err2) { notFound(); return; }
          send(index, data2);
        });
        return;
      }
      notFound();
      return;
    }
    send(file, data);
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`serving ${root} at http://127.0.0.1:${port}/ (no COOP/COEP headers)`);
});
