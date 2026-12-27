'use strict';

/* The browser version: serves app/ on this computer so Wire Bender opens in a browser tab
   (npm run web). Design, Program and the built-in simulators work there; USB serial does not, so the
   real machine stays with the desktop app. Nothing leaves this computer: the server only hands out
   the files in app/, and the page keeps its own rule of loading nothing from the network.

   Settings and the parts library live in the browser's storage for the address the page is opened
   at, so keep the same host and port to keep them. */

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { MIME_TYPES, readAppFile } = require('../desktop/static');

const ICON_PATH = path.resolve(__dirname, '..', 'build', 'icon.ico');

const DEFAULT_PORT = 8137;

async function readIcon() {
  try {
    return { status: 200, type: MIME_TYPES['.ico'], data: await fs.promises.readFile(ICON_PATH) };
  } catch (_) {
    return { status: 404, type: MIME_TYPES['.txt'], data: Buffer.from('Not Found') };
  }
}

function createServer() {
  return http.createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' });
      res.end();
      return;
    }
    const pathname = String(req.url || '/').split(/[?#]/)[0];
    // the tab icon browsers ask for; the desktop app takes its icon from build/ too
    const file = pathname === '/favicon.ico' ? await readIcon() : await readAppFile(pathname);
    res.writeHead(file.status, {
      'content-type': file.type,
      'content-length': file.data.length,
      // always ask again, so the tab picks up a newer app/ after an update
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "frame-ancestors 'none'",
    });
    res.end(req.method === 'HEAD' ? undefined : file.data);
  });
}

function parseArgs(argv, env) {
  const hasEnvPort = env.PORT != null && String(env.PORT).trim() !== '';
  const opt = { host: 'localhost', port: hasEnvPort ? Number(env.PORT) : DEFAULT_PORT };
  for (let i = 0; i < argv.length; i++) {
    const [key, inline] = argv[i].split('=');
    const value = () => (inline !== undefined ? inline : argv[++i]);
    if (key === '--port') {
      const raw = value();
      if (raw == null || String(raw).trim() === '')
        throw new Error('The port must be a number from 0 to 65535.');
      opt.port = Number(raw);
    } else if (key === '--host') opt.host = String(value() || '');
    else throw new Error(`Unknown option ${argv[i]}. Use --port <number> or --host <name>.`);
  }
  if (!Number.isInteger(opt.port) || opt.port < 0 || opt.port > 65535)
    throw new Error('The port must be a number from 0 to 65535.');
  if (!opt.host) throw new Error('The host must not be empty.');
  return opt;
}

if (require.main === module) {
  let opt;
  try {
    opt = parseArgs(process.argv.slice(2), process.env);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const server = createServer();
  server.on('error', (/** @type {NodeJS.ErrnoException} */ err) => {
    console.error(
      err.code === 'EADDRINUSE'
        ? `Port ${opt.port} is already in use. Is Wire Bender already being served? Otherwise pick another with --port.`
        : `Could not start the server: ${err.message}`,
    );
    process.exit(1);
  });
  server.listen(opt.port, opt.host, () => {
    const host = opt.host.includes(':') ? `[${opt.host}]` : opt.host;
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
    console.log(`Wire Bender is running in the browser at http://${host}:${port}`);
    console.log(
      'Design, Program and the simulators work here. Use the desktop app (npm start) for the real machine.',
    );
    console.log('Press Ctrl+C to stop.');
  });
}

module.exports = { createServer, parseArgs, DEFAULT_PORT };
