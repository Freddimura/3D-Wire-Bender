/* Shared helpers for the Node test suite (node --test). No dependencies. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app');

/* Use the same starter parts as Design › Shapes › Examples. */
function loadExamples() {
  return require(path.join(APP, 'design-examples.js'));
}

/* A fresh copy of sim.js with the built-in machine model loaded (sim.js keeps module state). */
function loadSim() {
  const S = require(path.join(APP, 'sim.js'));
  const machine = JSON.parse(fs.readFileSync(path.join(APP, 'machine', 'wb5.json'), 'utf8'));
  if (!S.setBuiltinModel(machine.model)) throw new Error('built-in machine model did not load');
  return S;
}

const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/* An example (design-examples.js) as a part with the bend radius of its wire's tooling. */
function examplePart(S, P, name, wireD = 2, material = 'Mild steel') {
  const { p } = loadExamples().find((e) => e.n === name),
    { Rc } = S.tooling(P, wireD, material);
  return { name, material, wireD, pts: p.map(([x, y, z]) => ({ x, y, z, r: Rc })) };
}

/* Numbers from 0 to 1 that look random, the same ones for the same seed. */
function randomFrom(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/* Parts with random legs, bends and wires, the same ones for the same seed: flat and in space, some with large radii,
   many of them hit the machine. */
function randomParts(S, P, seed, count) {
  const rnd = randomFrom(seed),
    pick = (list) => list[Math.floor(rnd() * list.length)],
    round = (v) => +v.toFixed(3);
  return Array.from({ length: count }, (_, k) => {
    const wireD = pick([0.75, 1, 1.5, 2, 2, 3, 4, 5]),
      material = pick(['Mild steel', 'Stainless steel', 'Copper', 'Music wire', 'Aluminium']),
      { Rc } = S.tooling(P, wireD, material),
      flat = rnd() < 0.4,
      pts = [];
    let x = 0,
      y = 0,
      z = 0,
      [u, v, w] = [1, 0, 0]; // the way the next leg goes
    for (let i = 3 + Math.floor(rnd() * 7); i > 0; i--) {
      const large = rnd() < 0.12,
        r = large ? +(Rc * (2 + 6 * rnd())).toFixed(2) : Rc,
        leg = (large ? 48 : 18) + 140 * rnd() * rnd();
      pts.push({ x: round(x), y: round(y), z: round(z), r });
      x += u * leg;
      y += v * leg;
      z += w * leg;
      const a = (rnd() * 2 - 1) * 2.4,
        b = flat ? 0 : (rnd() * 2 - 1) * 1.6,
        ahead = u * Math.cos(a) - v * Math.sin(a);
      v = u * Math.sin(a) + v * Math.cos(a);
      u = ahead * Math.cos(b) - w * Math.sin(b);
      w = ahead * Math.sin(b) + w * Math.cos(b);
    }
    return { name: `random ${seed}-${k}`, material, wireD, pts };
  });
}

/* The same part at another size. Much smaller, and its bends overlap: that is an error, but it is planned all the same. */
const smaller = (part, factor) => ({
  ...part,
  name: `${part.name} at ${factor}`,
  pts: part.pts.map((q) => ({ ...q, x: q.x * factor, y: q.y * factor, z: q.z * factor })),
});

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

module.exports = {
  ROOT,
  APP,
  loadExamples,
  loadSim,
  examplePart,
  randomFrom,
  randomParts,
  slug,
  smaller,
  roundDeep,
};
