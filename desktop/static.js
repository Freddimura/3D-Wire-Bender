'use strict';

/* Reads the page's files from app/. Shared by the desktop app (the app:// protocol in main.js) and the
   browser version (web/serve.js), so both serve the same files with the same types. */

const fs = require('node:fs');
const path = require('node:path');

const APP_DIR = path.resolve(__dirname, '..', 'app');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
};

const plain = (status, text) => ({ status, type: MIME_TYPES['.txt'], data: Buffer.from(text) });

/* urlPathname is the path part of a URL, still percent-encoded. Always resolves to {status, type, data}. */
async function readAppFile(urlPathname) {
  let pathname;
  try {
    pathname = decodeURIComponent(String(urlPathname || '/'));
  } catch (_) {
    return plain(400, 'Bad Request');
  }
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  if (pathname.includes('\0')) return plain(400, 'Bad Request');

  // Prevent path traversal outside APP_DIR
  const filePath = path.resolve(APP_DIR, '.' + pathname);
  const rel = path.relative(APP_DIR, filePath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return plain(403, 'Forbidden');

  try {
    const realRoot = await fs.promises.realpath(APP_DIR);
    const realFile = await fs.promises.realpath(filePath);
    const realRel = path.relative(realRoot, realFile);
    if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel))
      return plain(403, 'Forbidden');
    const data = await fs.promises.readFile(realFile);
    const ext = path.extname(realFile).toLowerCase();
    return { status: 200, type: MIME_TYPES[ext] || 'application/octet-stream', data };
  } catch (err) {
    return plain(404, 'Not Found');
  }
}

module.exports = { APP_DIR, MIME_TYPES, readAppFile };
