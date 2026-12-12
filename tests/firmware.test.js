'use strict';

/* The Pico feed monitor firmware (MicroPython) runs under CPython with stand-ins for the Pico's modules:
   tests/firmware/pico_test.py checks the driver alarm, lid (not fitted: LID_PIN = None) and button lines.
   Skipped when no Python 3 is installed, except on CI, where it must run. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

const SCRIPT = join(__dirname, 'firmware', 'pico_test.py');

/** @returns {string | undefined} a Python 3 command that runs here */
function findPython() {
  for (const cmd of ['python3', 'python']) {
    const r = spawnSync(cmd, ['-c', 'import sys; print(sys.version_info[0])'], {
      encoding: 'utf8',
    });
    if (r.status === 0 && r.stdout.trim() === '3') return cmd;
  }
  return undefined;
}

const python = findPython();

test(
  'Pico firmware: driver alarms, lid switch and buttons',
  { skip: !python && !process.env.CI ? 'no Python 3 found' : false },
  () => {
    assert.ok(python, 'CI must have Python 3 for the firmware test');
    const r = spawnSync(python, ['-B', SCRIPT], { encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /^OK$/m);
  },
);
