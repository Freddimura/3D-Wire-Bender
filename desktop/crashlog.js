'use strict';

/* Crash log: one JSON line per event the page cannot report itself (the page process crashed, a helper
   process died, the window stopped responding). Kept in <app data>/data/logs/crash.log and read back into
   the diagnostics report (File › Save diagnostics…). The file is trimmed to its newer half when it grows past
   MAX_BYTES, so it never fills the disk. */

const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 256 * 1024;

function logFile(dataDir) {
  return path.join(dataDir, 'logs', 'crash.log');
}

function appendCrash(dataDir, entry, now = new Date()) {
  const file = logFile(dataDir);
  try {
    const line = JSON.stringify({ at: now.toISOString(), ...entry }) + '\n';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let size = 0;
    try {
      size = fs.statSync(file).size;
    } catch (_) {
      /* no log yet: start at 0 */
    }
    if (size + Buffer.byteLength(line, 'utf8') > MAX_BYTES) {
      const old = fs.readFileSync(file, 'utf8');
      const keep = old.slice(Math.floor(old.length / 2));
      const nl = keep.indexOf('\n');
      fs.writeFileSync(file, nl >= 0 ? keep.slice(nl + 1) : '');
    }
    fs.appendFileSync(file, line);
    return true;
  } catch (_) {
    // logging must never take the app down with it
    return false;
  }
}

function readCrashes(dataDir, max = 50) {
  if (!(max > 0)) return [];
  let text;
  try {
    text = fs.readFileSync(logFile(dataDir), 'utf8');
  } catch (_) {
    return [];
  }
  const out = [];
  for (const l of text.split('\n')) {
    if (!l.trim()) continue;
    try {
      out.push(JSON.parse(l));
    } catch (_) {
      /* a line cut short by a crash mid-write: skip it */
    }
  }
  return out.slice(-max);
}

module.exports = { appendCrash, readCrashes, logFile, MAX_BYTES };
