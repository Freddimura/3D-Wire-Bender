/* Design's hover distances (sim-insight.js) look for the closest machine part through a tree of boxes, and leave out what
   can't be closer. They have to be the same as from every piece of wire against every shape. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  examplePart,
  loadExamples,
  loadSim,
  oddMachine,
  randomParts,
  shortLegs,
  smaller,
} = require('./helpers');
const {
  INDISC,
  INHEAD,
  INLIFT,
  LAM,
  RUN,
  SKIP,
  WORLD,
  exact,
  placeAll,
} = require('../app/sim-distance.js');
const { DIE, PIN, flatModel } = require('../app/sim-shapes.js');
const { lamMax } = require('../app/sim-kinematics.js');

const S = loadSim();
const P = S.cleanProfile(null);
const FAR = 30; // mm

/* the up to six closest samples of a move, at least 4 % of the move apart */
function moments({ t, min, samples }) {
  const out = [];
  for (const [at] of [[t, min], ...samples.filter((x) => x[1] < FAR)].sort((a, b) => a[1] - b[1]))
    if (out.length < 6 && out.every((x) => Math.abs(x - at) >= 0.04)) out.push(at);
  return out;
}
/* the design segments and points that the wire belongs to, u mm before its far end */
function keysAt({ G, Pts }, u) {
  const { idx, length: n } = Pts,
    inside = (from, to) => u >= from - 1e-6 && u <= to + 1e-6;
  for (let j = 0; j < n - 1; j++) {
    if (!inside(j ? G.e[j] : 0, j + 1 < n - 1 ? G.b[j + 1] : G.U)) continue;
    const [from, to] = [idx[j], idx[j + 1]].sort((a, b) => a - b);
    return from === to ? ['p' + from] : Array.from({ length: to - from }, (_, k) => `s${from + k}`);
  }
  for (let i = 1; i < n - 1; i++) if (inside(G.b[i], G.e[i])) return ['p' + idx[i]];
  return [];
}
/* squared distance of the box of wire segment i to the box at o in b */
function boxGapSq(q, i, b, o) {
  let sum = 0;
  for (let k = 0; k < 3; k++) {
    const u = q[3 * i + k],
      v = q[3 * i + 3 + k],
      gap = Math.max(b[o + k] - Math.max(u, v), Math.min(u, v) - b[o + 3 + k], 0);
    sum += gap * gap;
  }
  return sum;
}
/* wire segment i against every shape that is not too far away */
function closestTo(F, i) {
  const lam = Math.min(LAM[i], LAM[i + 1]),
    far = (FAR + RUN.wr) ** 2;
  let best = null;
  F.groups.forEach((G, g) => {
    const q = [INDISC, INLIFT, INHEAD, WORLD][g];
    for (let c = G.c0; c < G.c1; c++) {
      if (boxGapSq(q, i, F.cBox, 6 * c) > far) continue;
      for (const shape of F.clusters[c].prims) {
        const s = F.number.get(shape),
          flag = F.sFlag[s];
        if (shape.table || (flag & DIE && lam <= RUN.dieZone)) continue;
        if (boxGapSq(q, i, F.sBox, 6 * s) > far) continue;
        exact(q, i, F, s);
        const gap = RUN.d - RUN.wr;
        /* pins, disc and bushing touch the wire by design */
        if (flag & PIN && lam < RUN.forkEnd && (RUN.bending || gap > -0.1)) continue;
        if (shape.gen && gap >= 0) continue;
        if (!best || gap < best.gap) best = { gap, shape };
      }
    }
  });
  return best;
}
function plainly(R) {
  const ctx = { P: R.P, T: R.T, M: R.M },
    flat = flatModel(R.M),
    F = { ...flat, number: new Map(flat.shapes.map((q, s) => [q, s])) },
    out = {};
  R.moves.forEach((m, mi) => {
    if (!(m.res.min < FAR)) return;
    for (const t of moments(m.res)) {
      const state = m.at(t);
      placeAll(state, ctx);
      for (let i = 0; i < RUN.n - 1; i++) {
        const near = SKIP[i] ? null : closestTo(F, i);
        if (!near) continue;
        for (const key of keysAt(R, lamMax(state.W) - (LAM[i] + LAM[i + 1]) / 2))
          if (!out[key] || near.gap < out[key].c)
            out[key] = {
              c: +near.gap.toFixed(2),
              prim: S.partName(near.shape.n),
              mi,
              t: +t.toFixed(4),
            };
      }
    }
  });
  return out;
}
function sameForAll(parts, quick, profile = P) {
  let far = 0;
  for (const part of parts) {
    const R = S.plan(part, profile, { optimize: false, quick }),
      got = Object.entries(S.insight(R)).map(([k, { c, prim, mi, t }]) => [k, { c, prim, mi, t }]);
    assert.deepEqual(got, Object.entries(plainly(R)), part.name);
    for (const [, { c }] of got) if (c > FAR) far++;
  }
  return far;
}

test('the examples: the same as every piece of wire against every shape', () => {
  sameForAll(loadExamples().map((e) => examplePart(S, P, e.n)));
});

test('the same for random parts, also when their bends overlap', () => {
  sameForAll(randomParts(S, P, 3, 6), true);
  sameForAll(randomParts(S, P, 19, 6).map((part) => smaller(part, 0.2)));
});

test('the same beside short legs, where the pins count while they bend the wire', () => {
  const profile = S.cleanProfile({ allowShift: false });
  sameForAll(shortLegs(S, profile, 67, 6), false, profile);
});

test('the same on made-up machines with parts right beside the wire', () => {
  for (const seed of [2, 9, 31, 206]) {
    const { P: profile, parts } = oddMachine(S, seed);
    sameForAll(parts, false, profile);
  }
});

test('a slanted piece can be a little farther away than its box', () => {
  /* the nose is never that far from the wire, so this is the machine without it */
  const { shared } = S.buildModel(P, S.tooling(P, 2, 'Mild steel')),
    bare = S.cleanProfile({ model: shared.prims.filter((q) => !/nose/i.test(q.n)) }),
    tiny = (seed, i) => smaller(randomParts(S, bare, seed, 9)[i], 0.12);
  assert.ok(sameForAll([tiny(7, 0), tiny(13, 5), tiny(22, 5)], false, bare) >= 3);
});
