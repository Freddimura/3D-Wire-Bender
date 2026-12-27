'use strict';

const fs = require('node:fs');
const { SerialPort } = require('serialport');

// Known USB-to-serial vendor IDs for CNC controllers (CP210x, Pico, CH340, FTDI, ESP32)
const KNOWN_VENDORS = {
  '10c4': 'Silicon Labs CP210x',
  '2e8a': 'Raspberry Pi Pico',
  '1a86': 'WCH CH340',
  '0403': 'FTDI',
  '303a': 'Espressif ESP32',
  2341: 'Arduino',
};

function isUsbPort(info) {
  const vid = String(info.vendorId || '').toLowerCase();
  if (vid && KNOWN_VENDORS[vid]) return 0;
  if (
    vid ||
    info.productId ||
    /usb|slab|cp210|ch340|ftdi|acm|pico|serial/i.test(
      `${info.path} ${info.friendlyName || ''} ${info.manufacturer || ''}`,
    )
  ) {
    return 1;
  }
  return 2;
}

function normalizePath(p) {
  // On macOS, /dev/cu.* avoids waiting for DCD carrier detect (required for CP210x & Pico)
  if (process.platform === 'darwin' && p.startsWith('/dev/tty.')) {
    const cu = '/dev/cu.' + p.slice('/dev/tty.'.length);
    if (fs.existsSync(cu)) return cu;
  }
  return p;
}

function formatPortLabel(info, portPath) {
  const vid = String(info.vendorId || '').toLowerCase();
  const known = KNOWN_VENDORS[vid] || '';
  if (process.platform === 'win32') {
    const fn = info.friendlyName || '';
    if (fn && fn.includes(portPath))
      return known && !fn.toLowerCase().includes(known.split(' ')[0].toLowerCase())
        ? `${fn} [${known}]`
        : fn;
    const desc = fn || known || info.manufacturer || '';
    return desc ? `${portPath} — ${desc}` : portPath;
  }
  const short = portPath.replace(/^\/dev\/(cu\.|tty\.)?/, '');
  const hint = known || info.manufacturer || '';
  return hint ? `${short} — ${hint}` : short;
}

class SerialManager {
  /** @param {{onProblem?: (reason: string) => void}} [opts] onProblem: a port works, but not everything was set */
  constructor(opts = {}) {
    this.onProblem = opts.onProblem || (() => {});
    this.ports = new Map();
    this.opening = new Set();
    this.nextId = 1;
  }

  /** @returns {boolean} a port is open or opening: the machine or the feed monitor is connected */
  hasOpenPort() {
    return this.ports.size > 0 || this.opening.size > 0;
  }

  async isAllowedPath(portPath) {
    if (!portPath || portPath.includes('\0') || portPath.includes('..')) return false;
    if (/^(\/dev\/(tty|cu\.|pts\/)|COM\d+|\\\\\.\\COM\d+)/i.test(portPath)) return true;
    const listed = await this.list().catch(() => []);
    return listed.some((p) => p.p === portPath);
  }

  async list() {
    const raw = await SerialPort.list();
    const seen = new Set();
    const out = [];
    for (const info of raw) {
      const p = normalizePath(info.path);
      if (seen.has(p)) continue;
      if (process.platform === 'darwin' && /Bluetooth|debug-console|wlan/i.test(p)) continue;
      seen.add(p);
      out.push({
        p,
        n: formatPortLabel(info, p),
        vendorId: info.vendorId || '',
        productId: info.productId || '',
        manufacturer: info.manufacturer || '',
        rank: isUsbPort(info),
      });
    }
    out.sort((a, b) => a.rank - b.rank || a.p.localeCompare(b.p, undefined, { numeric: true }));
    return out.map(({ rank, ...rest }) => rest);
  }

  async open(webContents, opts) {
    const portPath = String((opts && opts.path) || '').trim();
    const baudRate = Math.max(300, Math.round(Number(opts && opts.baudRate) || 115200));
    const dtr = Boolean(opts && opts.dtr);
    const rts = Boolean(opts && opts.rts);

    if (!portPath) throw new Error('Select a serial port first.');
    if (!(await this.isAllowedPath(portPath))) throw new Error('Invalid serial port path.');

    const id = this.nextId++;
    const port = new SerialPort({
      path: portPath,
      baudRate,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      rtscts: false,
      xon: false,
      xoff: false,
      hupcl: false,
      autoOpen: false,
    });
    const earlyError = (err) => {
      console.warn(`[serial] open error on ${portPath}:`, err && err.message);
    };
    port.on('error', earlyError);
    this.opening.add(id);

    try {
      await new Promise((resolve, reject) => {
        port.open((err) => {
          if (err) return reject(err);
          // Set DTR/RTS explicitly: ESP32 needs DTR=false/RTS=false (no reset), Pico USB CDC needs DTR=true
          port.set({ dtr, rts }, (setErr) => {
            /* some adapters can't set the lines and work all the same, so the port stays open. The Pico sends
               nothing without DTR: the note in the diagnostics report then says why */
            if (setErr) this.onProblem(`${portPath}: DTR/RTS not set (${setErr.message})`);
            resolve(undefined);
          });
        });
      });
    } catch (err) {
      this.opening.delete(id);
      port.removeListener('error', earlyError);
      if (port.isOpen) port.close(() => {});
      throw err;
    }
    this.opening.delete(id);
    if (webContents.isDestroyed()) {
      port.removeListener('error', earlyError);
      if (port.isOpen) port.close(() => {});
      throw new Error('Window closed while opening serial port.');
    }

    const entry = { port, webContents, closed: false };
    this.ports.set(id, entry);

    const notifyClose = (reason) => {
      if (entry.closed) return;
      entry.closed = true;
      this.ports.delete(id);
      if (!webContents.isDestroyed()) {
        webContents.send('serial:close', id, reason || '');
      }
    };

    const closeQuietly = () => {
      try {
        if (port.isOpen) port.close(() => {});
      } catch (_) {
        /* the failure is reported above; a port that will not close is gone already */
      }
    };

    port.on('data', (chunk) => {
      if (entry.closed || webContents.isDestroyed()) return;
      webContents.send(
        'serial:data',
        id,
        new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
      );
    });

    // A failed write (the board gone, a driver fault) must not pass silently: a lost feed hold or reset
    // byte looks like a machine that ignores it. Report it like any other port failure.
    entry.fail = (err) => {
      notifyClose(`Write failed: ${err && err.message ? err.message : 'serial port error'}`);
      closeQuietly();
    };

    port.removeListener('error', earlyError);
    port.on('error', (err) => {
      notifyClose(err && err.message ? err.message : 'Serial port error');
      closeQuietly();
    });

    port.on('close', () => {
      notifyClose('');
    });

    return { id, path: portPath, baudRate };
  }

  write(id, data) {
    const entry = this.ports.get(id);
    if (!entry || entry.closed || !entry.port.isOpen) return false;
    if (!(
      Buffer.isBuffer(data) ||
      data instanceof Uint8Array ||
      ArrayBuffer.isView(data) ||
      Array.isArray(data) ||
      typeof data === 'string'
    ))
      return false;
    const buf = Buffer.isBuffer(data)
      ? data
      : ArrayBuffer.isView(data)
        ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
        : Buffer.from(data);
    entry.port.write(buf, (err) => {
      if (err) {
        console.warn(`[serial] write error on #${id}:`, err.message);
        if (entry.fail) entry.fail(err);
      }
    });
    return true;
  }

  async close(id) {
    const entry = this.ports.get(id);
    if (!entry) return;
    entry.closed = true;
    this.ports.delete(id);
    if (entry.port.isOpen) {
      /* let a last realtime byte (feed hold) reach the board before the port goes away */
      if (typeof entry.port.drain === 'function')
        await Promise.race([
          new Promise((resolve) => entry.port.drain(() => resolve(undefined))),
          new Promise((resolve) => setTimeout(resolve, 300)),
        ]);
      await new Promise((resolve) => entry.port.close(() => resolve(undefined)));
    }
  }

  async closeForWebContents(webContents, opts = {}) {
    const closing = [];
    for (const [id, entry] of this.ports.entries()) {
      if (entry.webContents === webContents) {
        // GRBL feed hold ('!'); the Pico feed monitor ignores the byte
        if (opts.hold) this.write(id, Buffer.from([0x21]));
        closing.push(this.close(id));
      }
    }
    await Promise.all(closing);
  }

  async closeAll() {
    const ids = [...this.ports.keys()];
    await Promise.all(ids.map((id) => this.close(id)));
  }
}

module.exports = { SerialManager };
