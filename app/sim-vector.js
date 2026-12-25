/* Wire Bender planner (sim.js), part: the vector arithmetic and angle helpers every part of the planner uses.
   No DOM; also runs in Node and in the planning worker. Split out of sim.js along its sections: the code is
   unchanged, sim.js loads it and re-exports what its callers use. */
(function (root) {
  'use strict';
  const DEG = Math.PI / 180;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const axpy = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm = (a) => {
    const l = len(a);
    return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
  };
  function rotAx(v, k, ang) {
    const c = Math.cos(ang),
      s = Math.sin(ang),
      d = dot(k, v) * (1 - c),
      x = cross(k, v);
    return [
      v[0] * c + x[0] * s + k[0] * d,
      v[1] * c + x[1] * s + k[1] * d,
      v[2] * c + x[2] * s + k[2] * d,
    ];
  }
  function perp(d) {
    const a = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    return norm(axpy(a, d, -dot(a, d)));
  }
  const wrap180 = (a) => {
    a = ((((a + 180) % 360) + 360) % 360) - 180;
    return a;
  };
  const onAx = (p) => Math.abs(p[1]) < 1e-7 && Math.abs(p[2]) < 1e-7;
  /* Arcs drawn end to end (an S, a long arc cut in two by an import, a coil) only touch, but points rounded to 0.0001 mm
     may put them a hair into each other. Bends that overlap by less than this (mm) count as touching. */
  const TOUCHING = 0.01;

  const API = {
    add,
    axpy,
    clamp,
    cross,
    DEG,
    dot,
    len,
    mul,
    norm,
    onAx,
    perp,
    rotAx,
    sub,
    TOUCHING,
    wrap180,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimVector = API;
})(typeof window !== 'undefined' ? window : globalThis);
