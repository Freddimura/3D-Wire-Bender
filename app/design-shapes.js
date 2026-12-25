/* Wire Bender: the parametric shapes of Design › Shapes (coil, frames, polygon, …): their fields and the bend
   points each one makes. No DOM; runs in Node for the tests. make(env) binds them to the live part and machine:
   env() returns {M, wireD}. */
(function (root) {
  'use strict';
  const THREE =
    root.THREE || (typeof require !== 'undefined' ? require('./vendor/three/three.min.js') : null);
  const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  function make(env) {
    const legD = () => Math.max(30, Math.ceil((env().M.minEnd || 0) + 5));
    const SHAPES = {
      coil: {
        name: 'Coil',
        f: () => [
          ['D', 'Coil Ø', 'mm', 30],
          [
            'dm',
            'Ø measured',
            '',
            'out',
            [
              ['out', 'Outside'],
              ['mean', 'Mean'],
              ['in', 'Inside'],
            ],
          ],
          ['p', 'Pitch', 'mm', 12],
          ['t', 'Turns', '', 2],
          [
            'hand',
            'Winding',
            '',
            1,
            [
              [1, 'Right hand'],
              [-1, 'Left hand'],
            ],
          ],
          [
            'k',
            'Arcs per turn',
            '',
            8,
            [
              [4, '4'],
              [6, '6'],
              [8, '8'],
              [12, '12'],
            ],
          ],
          ['Li', 'Lead-in leg', 'mm', legD()],
          ['Lo', 'Tail leg', 'mm', legD()],
        ],
        most: { t: 160 },
        gen: (o) => coilGeom(o).pts,
      },
      rect: {
        name: 'Rectangle frame',
        f: () => [
          ['W', 'Width', 'mm', 80],
          ['H', 'Height', 'mm', 50],
          ['g', 'End gap', 'mm', 4],
        ],
        gen: (p) =>
          [
            [p.W / 2, 0],
            [p.W, 0],
            [p.W, p.H],
            [0, p.H],
            [0, 0],
            [p.W / 2 - p.g, 0],
          ].map(([x, y]) => V3(x, y, 0)),
      },
      poly: {
        name: 'Polygon',
        f: () => [
          ['N', 'Sides', '', 6],
          ['s', 'Side', 'mm', 40],
          ['g', 'End gap', 'mm', 4],
        ],
        most: { N: 40 },
        gen: (p) => {
          const N = clamp(Math.round(p.N), 3, SHAPES.poly.most.N),
            R = p.s / (2 * Math.sin(Math.PI / N)),
            v = [];
          for (let k = 0; k < N; k++) {
            const a = -Math.PI / 2 - Math.PI / N + (k * 2 * Math.PI) / N;
            v.push(V3(R * Math.cos(a), R * Math.sin(a), 0));
          }
          const u = v[1].clone().sub(v[0]).normalize(),
            h = p.s / 2,
            g = clamp(p.g, 0, h * 0.9),
            pts = [v[0].clone().addScaledVector(u, h)];
          for (let k = 1; k < N; k++) pts.push(v[k]);
          pts.push(v[0]);
          pts.push(v[0].clone().addScaledVector(u, h - g));
          return pts;
        },
      },
      zig: {
        name: 'Zigzag',
        f: () => [
          ['A', 'Height', 'mm', 40],
          ['P', 'Pitch', 'mm', 60],
          ['n', 'Peaks', '', 4],
          ['L', 'End legs', 'mm', legD()],
        ],
        most: { n: 500 },
        gen: (p) => {
          const k = clamp(Math.round(p.n), 1, SHAPES.zig.most.n) * 2,
            pts = [V3(-p.L, 0, 0)];
          for (let i = 0; i <= k; i++) pts.push(V3((i * p.P) / 2, i % 2 ? p.A : 0, 0));
          pts.push(V3((k * p.P) / 2 + p.L, 0, 0));
          return pts;
        },
      },
      brk: {
        name: 'Bracket',
        f: () => [
          ['a', 'First leg', 'mm', 60],
          ['b', 'Width', 'mm', 40],
          ['c', 'Height', 'mm', 35],
          ['d', 'Return', 'mm', 40],
          ['e', 'Last leg', 'mm', 35],
        ],
        gen: (p) =>
          [
            [0, 0, 0],
            [p.a, 0, 0],
            [p.a, p.b, 0],
            [p.a, p.b, p.c],
            [p.a - p.d, p.b, p.c],
            [p.a - p.d, p.b + p.e, p.c],
          ].map((q) => V3(...q)),
      },
    };

    /* Coil: the helix is drawn as k arcs per turn. Each arc is one bend whose radius is the coil radius, so Program makes it
     by step bending; arcs meet tangentially at the middle of each polygon side (no straight in between), and the head rolls
     a little between arcs to lay in the pitch. */
    function coilGeom(o) {
      const d = env().wireD,
        Dm = o.dm === 'out' ? o.D - d : o.dm === 'in' ? o.D + d : o.D,
        Rh = Math.max(0.5, Dm / 2),
        k = clamp(Math.round(o.k || 8), 3, 36),
        N = clamp(Math.round(o.t * k), 1, SHAPES.coil.most.t * k),
        h = +o.hand < 0 ? -1 : 1,
        p = Math.max(0, o.p);
      const Rv = Rh / Math.cos(Math.PI / k),
        V = (i) => {
          const a = (h * i * 2 * Math.PI) / k;
          return V3(Rv * Math.cos(a), Rv * Math.sin(a), (p * i) / k);
        };
      const v0 = V(0),
        v1 = V(1),
        v2 = V(2),
        v3 = V(3),
        u = v1.clone().sub(v0).normalize(),
        w = v2.clone().sub(v1).normalize(),
        th = u.angleTo(w),
        l = v1.distanceTo(v0);
      const R = l / 2 / Math.tan(th / 2),
        r = Math.floor((R - 0.005) * 1000) / 1000;
      const n1 = u.clone().cross(w).normalize(),
        n2 = w.clone().cross(v3.clone().sub(v2).normalize()).normalize(),
        roll = n1.angleTo(n2) / DEG;
      const pts = [v0.clone().add(v1).multiplyScalar(0.5).addScaledVector(u, -Math.max(0, o.Li))];
      for (let i = 1; i <= N; i++) pts.push(V(i));
      const a = V(N),
        b = V(N + 1);
      pts.push(
        a
          .clone()
          .add(b)
          .multiplyScalar(0.5)
          .addScaledVector(b.clone().sub(a).normalize(), Math.max(0, o.Lo)),
      );
      pts.forEach((q, i) => (q.r = i === 0 || i === pts.length - 1 ? env().M.defR : r));
      return { pts, r, R, th, k, N, turns: N / k, Dm, Rh, roll, p };
    }
    /**
     * What a shape keeps of a typed value: turns, peaks and sides have a most, so the wire never gets more points than a
     * part may have (design-core.js MOST).
     * @param {string} id the shape
     * @param {string} k its field
     * @param {any} v
     */
    const kept = (id, k, v) => (SHAPES[id].most && v > SHAPES[id].most[k] ? SHAPES[id].most[k] : v);
    return { SHAPES, coilGeom, kept };
  }
  const API = { make };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBShapes = API;
})(typeof window !== 'undefined' ? window : globalThis);
