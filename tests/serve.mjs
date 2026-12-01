#!/usr/bin/env node
// Static server for the game as built (no build step): the repository root is
// served at both / and /SPACE_COMMANDO/, as on GitHub Pages, with Range
// support for media. No dependencies.
//
//   node tests/serve.mjs [port]          (default 8080)
//   open http://localhost:8080/ or http://localhost:8080/SPACE_COMMANDO/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MOUNTS = ['/SPACE_COMMANDO/', '/'];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.webmanifest': 'application/manifest+json'
};

function resolve(urlPath, ROOT) {
  let rel = null;
  for (const mount of MOUNTS) {
    if (urlPath === mount.slice(0, -1) && mount !== '/') return { redirect: mount };
    if (urlPath.startsWith(mount)) { rel = urlPath.slice(mount.length); break; }
  }
  if (rel === null) return null;
  rel = decodeURIComponent(rel);
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  // No dotfiles (.git) and nothing outside the repository.
  if (rel.split('/').some(part => part.startsWith('.'))) return null;
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(ROOT + path.sep)) return null;
  return { file };
}

// `root` serves another folder (the update test serves an older build, then
// switches with server.setRoot to the repository).
export function start(port = 8080, { root = ROOT } = {}) {
  let current = path.resolve(root);
  const server = http.createServer((req, res) => {
    const target = resolve(new URL(req.url, 'http://x').pathname, current);
    if (target?.redirect) { res.writeHead(301, { Location: target.redirect }); res.end(); return; }
    let stat;
    try { stat = target && fs.statSync(target.file); } catch { stat = null; }
    if (!stat || !stat.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
    const type = TYPES[path.extname(target.file).toLowerCase()] || 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range) {
      let start = range[1] === '' ? stat.size - Number(range[2]) : Number(range[1]);
      let end = range[1] === '' || range[2] === '' ? stat.size - 1 : Number(range[2]);
      start = Math.max(0, start); end = Math.min(stat.size - 1, end);
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); res.end(); return; }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(target.file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Length': stat.size });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(target.file).pipe(res);
  });
  server.setRoot = dir => { current = path.resolve(dir); };
  return new Promise(done => server.listen(port, '127.0.0.1', () => done(server)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] || process.env.PORT || 8080);
  start(port).then(server => {
    const { port: p } = server.address();
    console.log(`SPACE COMMANDO at http://localhost:${p}/ and http://localhost:${p}/SPACE_COMMANDO/ (Ctrl+C to stop)`);
  });
}
