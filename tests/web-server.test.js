/* The browser version's local server (web/serve.js): serves app/ and nothing else. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createServer, parseArgs, DEFAULT_PORT } = require('../web/serve');

const APP = path.join(__dirname, '..', 'app');

/* http.request sends the path as written; fetch() would tidy "../" away before the server sees it */
function get(port, rawPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: rawPath, method }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

async function withServer(fn) {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await fn(server.address().port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('serves the page and its files with the right types', async () => {
  await withServer(async (port) => {
    const page = await get(port, '/');
    assert.equal(page.status, 200);
    assert.equal(page.headers['content-type'], 'text/html; charset=utf-8');
    assert.deepEqual(page.body, fs.readFileSync(path.join(APP, 'index.html')));
    assert.equal(page.headers['cache-control'], 'no-cache');

    const script = await get(port, '/sim.js?v=1');
    assert.equal(script.status, 200);
    assert.equal(script.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.deepEqual(script.body, fs.readFileSync(path.join(APP, 'sim.js')));

    // the STEP importer compiles its WebAssembly while it downloads, which needs this type
    assert.equal(
      (await get(port, '/occt-import-js.wasm', 'HEAD')).headers['content-type'],
      'application/wasm',
    );
    assert.equal(
      (await get(port, '/machine/wb5.json')).headers['content-type'],
      'application/json; charset=utf-8',
    );
    assert.equal((await get(port, '/favicon.ico')).headers['content-type'], 'image/x-icon');
  });
});

test('refuses anything outside app/', async () => {
  await withServer(async (port) => {
    for (const p of [
      '/../package.json',
      '/..%2Fpackage.json',
      '/%2e%2e/package.json',
      '/vendor/../../package.json',
    ])
      assert.equal((await get(port, p)).status, 403, p);
    // a backslash climbs out on Windows only; elsewhere it is just a file that does not exist
    assert.ok([403, 404].includes((await get(port, '/..%5Cpackage.json')).status));
    assert.equal((await get(port, '/missing.js')).status, 404);
    assert.equal((await get(port, '/%E0%A4%A')).status, 400);
    assert.equal((await get(port, '/', 'POST')).status, 405);
  });
});

test('reads the port and host options', () => {
  assert.deepEqual(parseArgs([], {}), { host: 'localhost', port: DEFAULT_PORT });
  assert.deepEqual(parseArgs([], { PORT: '9000' }), { host: 'localhost', port: 9000 });
  assert.deepEqual(parseArgs(['--port', '9001', '--host=0.0.0.0'], { PORT: '9000' }), {
    host: '0.0.0.0',
    port: 9001,
  });
  assert.throws(() => parseArgs(['--port', 'abc'], {}), /port must be a number/);
  assert.throws(() => parseArgs(['--open'], {}), /Unknown option/);
  assert.deepEqual(parseArgs([], { PORT: '0' }), { host: 'localhost', port: 0 });
  assert.throws(() => parseArgs(['--port='], {}), /port must be a number/);
});

test('sets framing and referrer security headers and rejects symlinks outside app/', async (t) => {
  const link = path.join(APP, '__audit_tmp_link__');
  fs.symlinkSync(path.join(APP, '..', 'package.json'), link);
  t.after(() => fs.rmSync(link, { force: true }));
  await withServer(async (port) => {
    const page = await get(port, '/');
    assert.equal(page.headers['x-frame-options'], 'DENY');
    assert.equal(page.headers['referrer-policy'], 'no-referrer');
    assert.equal(page.headers['content-security-policy'], "frame-ancestors 'none'");
    assert.equal((await get(port, '/__audit_tmp_link__')).status, 403);
  });
});
