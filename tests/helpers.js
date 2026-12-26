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

/* the way the next leg goes: this one ([x, y, z]) turned by a about z, then by b about y */
function turnWay([u, v, w], a, b) {
  const ahead = u * Math.cos(a) - v * Math.sin(a);
  return [
    ahead * Math.cos(b) - w * Math.sin(b),
    u * Math.sin(a) + v * Math.cos(a),
    ahead * Math.sin(b) + w * Math.cos(b),
  ];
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
        b = flat ? 0 : (rnd() * 2 - 1) * 1.6;
      [u, v, w] = turnWay([u, v, w], a, b);
    }
    return { name: `random ${seed}-${k}`, material, wireD, pts };
  });
}

/* Parts whose legs between the bends are hardly longer than the pins reach out, some a little too short: while a bend is
   made, the pins come near the wire past the bend before it. The same ones for the same seed. */
function shortLegs(S, P, seed, count) {
  const rnd = randomFrom(17 * seed + 3),
    pick = (list) => list[Math.floor(rnd() * list.length)],
    round = (v) => +v.toFixed(3);
  return Array.from({ length: count }, (_, k) => {
    const wireD = pick([0.5, 1, 1.5, 2, 3, 4, 5]),
      material = pick(['Mild steel', 'Stainless steel', 'Copper']),
      { Rc: r } = S.tooling(P, wireD, material),
      corners = 4 + Math.floor(4 * rnd()),
      flat = rnd() < 0.35,
      most = pick([1.2, 1.7, 2.2]),
      angle = () => (rnd() * 2 - 1) * most,
      pts = [];
    let x = 0,
      y = 0,
      z = 0,
      [u, v, w] = [1, 0, 0]; // the way the next leg goes
    for (let i = 0; i < corners; i++) {
      const isEnd = i === 0 || i === corners - 2,
        leg = isEnd ? 30 + 60 * rnd() : P.pinR + 20 * rnd() * rnd() - (rnd() < 0.2 ? 8 * rnd() : 0);
      pts.push({ x: round(x), y: round(y), z: round(z), r });
      x += u * leg;
      y += v * leg;
      z += w * leg;
      [u, v, w] = turnWay([u, v, w], angle(), flat ? 0 : angle());
    }
    return { name: `short legs ${seed}-${k}`, material, wireD, pts };
  });
}

/* The same part at another size. Much smaller, and its bends overlap: that is an error, but it is planned all the same. */
const smaller = (part, factor) => ({
  ...part,
  name: `${part.name} at ${factor}`,
  pts: part.pts.map((q) => ({ ...q, x: q.x * factor, y: q.y * factor, z: q.z * factor })),
});

/* A made-up machine with parts in odd places, many of them right beside the wire (the real machine hardly has any there),
   and parts to bend on it: random ones, and one whose end comes back to the feed axis. The same for the same seed. */
function oddMachine(S, seed) {
  const rnd = randomFrom(97 * seed + 13),
    pick = (list) => list[Math.floor(rnd() * list.length)],
    near = pick([25, 60, 120]),
    anywhere = () => (rnd() * 2 - 1) * near;
  function shape(_, i) {
    const g = pick(['fixed', 'fixed', 'head', 'head', 'lift', 'disc']),
      half = 0.5 + 12 * rnd() * rnd(),
      long = half * pick([1, 1, 4, 10]),
      at = [rnd() < 0.5 ? 4 + 1.5 * near * rnd() : anywhere(), anywhere(), anywhere()];
    if (rnd() < 0.5) {
      const size = [half, long, half],
        min = at.map((v, k) => v - size[k]),
        max = at.map((v, k) => v + size[k]);
      return {
        n: `Box ${i}`,
        g,
        t: 'box',
        min,
        max,
        ...(rnd() < 0.3 && { part: `Part ${i % 4}` }),
      };
    }
    const ax = pick([0, 1, 2]),
      c = at.filter((_v, k) => k !== ax);
    return { n: `Post ${i}`, g, t: 'cyl', ax, c, r: half, lo: at[ax] - long, hi: at[ax] + long };
  }
  const P = S.cleanProfile(
    pick([{}, { margin: 2 }, { margin: 0.4 }, { liftPivotX: 0 }, { rotLimit: 120 }]),
  );
  P.model = S.cleanModel(Array.from({ length: pick([3, 8, 20, 50]) }, shape));
  const wires = pick([
      [0.5, 0.75, 1],
      [1.25, 1.5, 1.75, 2],
      [1, 2, 4],
      [2.25, 2.5, 3],
      [4.5, 5],
    ]),
    a = 25 + 50 * rnd(),
    b = 20 + 50 * rnd(),
    corners = [
      [0.4 * a, 0],
      [a, 0],
      [a, b],
      [0, b],
      [0, 0],
      [a * (0.2 + rnd()), 0],
    ],
    closed = {
      name: `closed ${seed}`,
      material: 'Mild steel',
      pts: corners.map(([x, y]) => ({ x: +x.toFixed(3), y: +y.toFixed(3), z: 0 })),
    };
  const parts = [...randomParts(S, P, 13 * seed + 5, 4), closed].map((part) => {
    const wireD = pick(wires),
      { Rc } = S.tooling(P, wireD, part.material);
    return { ...part, wireD, pts: part.pts.map((q) => ({ ...q, r: Rc })) };
  });
  return { P, parts, rnd };
}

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

/* places on a shape that reach farthest: the corners of a box, points on both rims of a cylinder */
function farPoints(q) {
  if (q.t === 'box')
    return [0, 1, 2, 3, 4, 5, 6, 7].map((c) =>
      [0, 1, 2].map((k) => ((c >> k) & 1 ? q.max : q.min)[k]),
    );
  const [a, b] = [0, 1, 2].filter((k) => k !== q.ax),
    out = [];
  for (const end of [q.lo, q.hi])
    for (let turn = 0; turn < 24; turn++) {
      const p = [0, 0, 0];
      p[q.ax] = end;
      p[a] = q.c[0] + q.r * Math.cos((turn * Math.PI) / 12);
      p[b] = q.c[1] + q.r * Math.sin((turn * Math.PI) / 12);
      out.push(p);
    }
  return out;
}

/* A part turned on the lathe round the wire's axis, as a mesh: its outline [x, radius] round and closed. `sides` flat faces
   go round it, and `outside` can change the radius by the direction: a flat on a round part. */
function turnedMesh(outline, { sides = 64, outside = (_direction) => 1 } = {}) {
  const pos = [],
    idx = [],
    n = outline.length,
    bore = Math.min(...outline.map(([, r]) => r));
  for (let turn = 0; turn < sides; turn++) {
    const a = (2 * Math.PI * turn) / sides;
    for (const [x, r] of outline) {
      const out = r > bore ? r * outside(a) : r;
      pos.push(x, out * Math.cos(a), out * Math.sin(a));
    }
  }
  for (let turn = 0; turn < sides; turn++)
    for (let k = 0; k < n; k++) {
      const [a, b] = [turn * n + k, turn * n + ((k + 1) % n)],
        [c, d] = [((turn + 1) % sides) * n + k, ((turn + 1) % sides) * n + ((k + 1) % n)];
      idx.push(a, b, d, a, d, c);
    }
  return { pos, idx };
}

module.exports = {
  farPoints,
  ROOT,
  APP,
  loadExamples,
  loadSim,
  examplePart,
  oddMachine,
  randomFrom,
  randomParts,
  shortLegs,
  slug,
  smaller,
  roundDeep,
  turnedMesh,
};
