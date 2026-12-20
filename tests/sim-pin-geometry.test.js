/* A plain bend follows the pushing pin by the exact geometry: the disc turns about its axis, the leg about the die, so
   the leg angle is not the disc angle less a constant lost motion. With that constant, the pin ended a 90° bend of 2 mm
   wire 1.1 mm inside the wire and the disc command was 2.4° off (more for thicker wire and larger angles). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadExamples, loadSim } = require('./helpers');

const S = loadSim();
const DEG = Math.PI / 180;

test('legAngle and discFor undo each other, and contact starts after the lost motion', () => {
  const P = S.cleanProfile(null);
  for (const d of [1, 2, 3, 4]) {
    const T = S.tooling(P, d, 'Mild steel');
    assert.ok(Math.abs(S.discFor(0, T, P) - T.lost) < 1e-6, `contact at the lost motion (${d} mm)`);
    assert.equal(S.legAngle(T.lost * 0.9, T, P), 0, 'no bend before the pin touches');
    for (const al of [5, 30, 60, 90, 120, 150]) {
      const z = S.discFor(al, T, P);
      assert.ok(
        Math.abs(S.legAngle(z, T, P) - al) < 1e-4,
        `${d} mm, ${al}°: ${S.legAngle(z, T, P)}`,
      );
    }
  }
});

test('the disc angle for a 90° leg is not 90° plus the lost motion', () => {
  const P = S.cleanProfile(null),
    T = S.tooling(P, 2, 'Mild steel');
  const z = S.discFor(90, T, P);
  assert.ok(90 + T.lost - z > 1.5, `disc ${z} for 90°, lost ${T.lost}`);
});

/* the gap (mm) from the nearer pin to the wire, in the bend plane */
function pinGap(st, P, T) {
  const ca = Math.cos(st.A * DEG),
    sa = Math.sin(st.A * DEG),
    H = (p) => [p[0], p[1] * ca + p[2] * sa],
    pts = st.W.p.map(H);
  let best = Infinity;
  for (const k of [1, -1]) {
    const a = (st.Z + k * P.pinAng) * DEG,
      c = [P.pinR * Math.cos(a), P.pinR * Math.sin(a)];
    for (let i = 0; i < pts.length - 1; i++) {
      const u = pts[i],
        v = pts[i + 1],
        ux = v[0] - u[0],
        uy = v[1] - u[1],
        l2 = ux * ux + uy * uy,
        t = l2 ? Math.max(0, Math.min(1, ((c[0] - u[0]) * ux + (c[1] - u[1]) * uy) / l2)) : 0;
      best = Math.min(best, Math.hypot(u[0] + ux * t - c[0], u[1] + uy * t - c[1]));
    }
  }
  return best - T.hr - T.wr;
}

test('while it bends, the pushing pin stays on the wire: not in the air, not inside it', () => {
  const P = S.cleanProfile(null),
    ex = loadExamples().find((e) => e.n === 'Stirrup');
  for (const wireD of [1, 2, 4]) {
    const part = {
      name: ex.n,
      material: 'Mild steel',
      wireD,
      pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
    };
    const R = S.plan(part, P, { optimize: false });
    for (const m of R.moves.filter((x) => x.kind === 'bend'))
      for (const t of [0.5, 0.8, 1]) {
        const g = pinGap(m.at(t), P, R.T);
        assert.ok(
          Math.abs(g) < 0.1,
          `${wireD} mm, bend at ${t}: pin ${g.toFixed(2)} mm from the wire`,
        );
      }
  }
});

test('the springback fit reads measured bends through the pin geometry', () => {
  const P = S.cleanProfile(null),
    T = S.tooling(P, 2, 'Mild steel');
  /* bends made with a true springback of 3° + 2 %: the disc commands come from the exact geometry */
  const pairs = [30, 60, 90, 120].map((a) => [S.discFor(a * 1.02 + 3, T, P), a]);
  const fit = S.fitSpringback(pairs, (d) => S.legAngle(d, T, P));
  assert.ok(Math.abs(fit.k - 2) < 0.01 && Math.abs(fit.c - 3) < 0.01, JSON.stringify(fit));
  assert.ok(fit.maxErr < 0.01);
  assert.equal(S.fitSpringback([[95, 90]], 1).c, 4, 'a number is still a constant lost motion');
});
