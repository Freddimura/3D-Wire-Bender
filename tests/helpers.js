/* Shared helpers for the Node test suite (node --test). No dependencies. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app');

/* The example parts live in the Design workspace (app/index.html, `const EXAMPLES=[...]`).
   Read them from there so the tests and Design › Shapes › Examples never drift apart. */
function loadExamples() {
  const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
  const start = html.indexOf('const EXAMPLES=[');
  if (start < 0) throw new Error('const EXAMPLES=[ not found in app/index.html');
  const end = html.indexOf('}];', start);
  if (end < 0) throw new Error('end of EXAMPLES not found in app/index.html');
  const src = html.slice(start + 'const EXAMPLES='.length, end + 2);
  return Function(`'use strict';return (${src});`)();
}

/* A fresh copy of sim.js with the built-in machine model loaded (sim.js keeps module state). */
function loadSim() {
  const S = require(path.join(APP, 'sim.js'));
  const machine = JSON.parse(fs.readFileSync(path.join(APP, 'machine', 'wb2.json'), 'utf8'));
  if (!S.setBuiltinModel(machine.model)) throw new Error('built-in machine model did not load');
  return S;
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/* Round every number so tiny float noise across platforms does not break a snapshot. */
function roundDeep(v, dp = 4) {
  if (typeof v === 'number') return Number.isFinite(v) ? +v.toFixed(dp) : String(v);
  if (Array.isArray(v)) return v.map((x) => roundDeep(x, dp));
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) o[k] = roundDeep(v[k], dp);
    return o;
  }
  return v;
}

module.exports = { ROOT, APP, loadExamples, loadSim, slug, roundDeep };
