/* A wire bender in a few functions, for the tests. It reads nothing but the G-code text and pushes a wire with two round
   pins, so it tells what the machine would make of a program. It has its own geometry, on purpose: the planner
   (app/sim-*.js) draws the wire it means to bend, this bends the wire that its G-code asks for.

   A wire is a list of points from the nozzle to the tip: {p: [x, y, z], u: length from where it can start to bend}. */
'use strict';
const DEG = Math.PI / 180;
const add = (a, b, f = 1) => a.map((v, k) => v + f * b[k]);
const length = (a) => Math.hypot(...a);
const onAxis = ({ p }) => Math.abs(p[1]) + Math.abs(p[2]) < 1e-9;
/* the pins are up from this lift on (mm) */
const UP = 5;
/* a pin this deep in the wire only touches it (mm): what the planner allows as well, and the last digit of the G-code */
const TOUCH = 0.105;
/* what the last digit of the G-code can be off (mm) */
const ROUNDED = 0.005;

/* ---------------- the wire ---------------- */
/* While it bends, the wire is seen from the head: x along the feed, h the way it bends, v the height over the bend plane */
const toHead = ([x, y, z], { A, side }) => {
  const c = side * Math.cos(A * DEG),
    s = side * Math.sin(A * DEG);
  return [x, y * c + z * s, z * c - y * s];
};
/* a wire that ends at the nozzle */
const newWire = ({ rn }) => [
  { p: [-rn, 0, 0], u: 0 },
  { p: [0, 0, 0], u: rn },
];
const fromHead = ([x, h, v], { A, side }) => {
  const c = side * Math.cos(A * DEG),
    s = side * Math.sin(A * DEG);
  return [x, h * c - v * s, h * s + v * c];
};
function feed(wire, by, { rn }) {
  const moved = wire.map(({ p, u }) => ({ p: [p[0] + by, p[1], p[2]], u: u + by }));
  while (moved.length > 1 && onAxis(moved[0]) && onAxis(moved[1])) moved.shift();
  return [{ p: [-rn, 0, 0], u: 0 }, ...moved];
}
/* bent by `angle` round the nozzle's edge: an arc of radius Rc, then the rest of the wire turned about its centre */
function bend(wire, angle, head, { rn, Rc }) {
  const al = angle * DEG,
    c = Math.cos(al),
    s = Math.sin(al),
    parts = Math.max(3, Math.ceil(angle)),
    out = [];
  for (let k = 0; k <= parts; k++) {
    const b = (al * k) / parts;
    out.push({
      p: fromHead([-rn + Rc * Math.sin(b), Rc - Rc * Math.cos(b), 0], head),
      u: Rc * b,
    });
  }
  for (const { p, u } of wire) {
    if (u <= Rc * al + 1e-9) continue;
    const [x, h, v] = toHead(p, head),
      dx = x + rn - Rc * al,
      dh = h - Rc;
    out.push({ p: fromHead([-rn + dx * c - dh * s, Rc + dx * s + dh * c, v], head), u });
  }
  return out;
}

/* ---------------- the pins ---------------- */
/* the wire's segments within the height of the pins, in the bend plane: [x, h, x, h, length up to its end] */
function besidePins(wire, head, { discTop, pinTop, wr }) {
  const q = wire.map(({ p }) => toHead(p, head)),
    lo = discTop - wr,
    hi = pinTop + wr,
    out = [];
  for (let i = 1; i < q.length; i++) {
    const a = q[i - 1],
      b = q[i],
      rise = b[2] - a[2],
      at = (z) => Math.min(1, Math.max(0, (z - a[2]) / rise)),
      flat = Math.abs(rise) < 1e-12,
      [from, to] = flat ? [0, 1] : [at(lo), at(hi)].sort((m, n) => m - n);
    if (flat ? a[2] < lo || a[2] > hi : from === to) continue;
    const [ax, ah] = add(a, add(b, a, -1), from),
      [bx, bh] = add(a, add(b, a, -1), to);
    out.push([ax, ah, bx, bh, wire[i].u]);
  }
  return out;
}
/* How far a pin stands clear behind the wire (the side it is pushed from) once that is bent by `angle`; negative: the pin
   is in the wire or in front of it. Seen from the wire as it was: the pin turned back about the centre of the bend. */
function behind(segments, disc, angle, { side }, T) {
  const al = angle * DEG,
    dx = T.pinR * Math.cos(disc * DEG) + T.rn,
    dh = side * T.pinR * Math.sin(disc * DEG) - T.Rc,
    x = -T.rn + T.Rc * al + dx * Math.cos(al) + dh * Math.sin(al),
    h = T.Rc - dx * Math.sin(al) + dh * Math.cos(al);
  let least = Infinity,
    front = false;
  for (const [ax, ah, bx, bh, u] of segments) {
    if (u < T.Rc * al) continue;
    const ux = bx - ax,
      uh = bh - ah,
      t = Math.min(1, Math.max(0, ((x - ax) * ux + (h - ah) * uh) / (ux * ux + uh * uh || 1))),
      d = Math.hypot(ax + ux * t - x, ah + uh * t - h);
    if (d < least) {
      least = d;
      front = ux * (h - ah) - uh * (x - ax) > 0;
    }
  }
  const touch = T.hr + T.wr;
  return front ? -least - touch : least - touch;
}
/* the least angle from `from` up at which the wire is clear of this pin behind it */
function pushedTo(segments, disc, from, head, T) {
  if (behind(segments, disc, from, head, T) >= 0) return from;
  let lo = from,
    hi = from + 0.5;
  while (behind(segments, disc, hi, head, T) < 0 && hi < 200) [lo, hi] = [hi, hi + 0.5];
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (behind(segments, disc, mid, head, T) < 0) lo = mid;
    else hi = mid;
  }
  return hi;
}

/* ---------------- the nose of the nozzle ---------------- */
/* a round bar along the feed that ends bushOut before the exit, with this chamfer on its edge (mm) */
const CHAMFER = 0.5;
/* a pin that is up is level with it */
function inNose(pin, { pinR, hr, noseR, bushOut }) {
  const x = pinR * Math.cos(pin * DEG),
    h = Math.abs(pinR * Math.sin(pin * DEG));
  return Math.hypot(Math.max(0, x + bushOut), Math.max(0, h - noseR)) < hr - ROUNDED;
}
/* from a place to the nose: `front` mm before its end and `side` mm outside its round side (negative: behind, inside) */
function gapToNose(front, side) {
  const chamfer = Math.SQRT1_2 * (front + side + CHAMFER);
  if (Math.max(front, side, chamfer) <= 0) return Math.max(front, side, chamfer);
  if (side <= -CHAMFER) return front;
  if (front <= -CHAMFER) return side;
  return Math.hypot(chamfer, Math.SQRT1_2 * Math.max(0, Math.abs(front - side) - CHAMFER));
}
/* how deep a wire is in the nose (mm), looked at every 0.2 mm; what is still in the nozzle doesn't count */
function intoNose(wire, { noseR, bushOut, wr }) {
  let deepest = 0;
  for (let i = 1; i < wire.length; i++) {
    const [a, b] = [wire[i - 1].p, wire[i].p],
      way = add(b, a, -1),
      parts = Math.ceil(length(way) / 0.2);
    if (Math.min(a[0], b[0]) > wr - bushOut) continue;
    for (let k = 0; k <= parts; k++) {
      const [x, y, z] = add(a, way, k / parts);
      deepest = Math.max(deepest, wr - gapToNose(x + bushOut, Math.hypot(y, z) - noseR));
    }
  }
  return deepest;
}

/* ---------------- the machine ---------------- */
/* its sizes (mm, deg) and the springback of the wire (k: share of the bend, c: deg) */
const sizes = ({ rn, Rc, hr, wr, sb }, { pinR, pinAng, discTop, pinTop, noseR, bushOut }) => ({
  rn,
  Rc,
  hr,
  wr,
  k: sb.k / 100,
  c: sb.c,
  pinR,
  pinAng,
  discTop,
  pinTop,
  noseR,
  bushOut,
});
class Machine {
  /** @param {ReturnType<typeof sizes>} T */
  constructor(T) {
    this.T = T;
    this.at = { X: 0, Y: 0, Z: 0, A: 0 };
    this.wire = newWire(T);
    this.pieces = [];
    this.strokes = [];
    this.trouble = [];
    this.loaded = null;
  }
  move(to, line) {
    const { at } = this,
      pinsUp = at.Y > UP,
      others = to.X !== at.X || to.Y !== at.Y || to.A !== at.A;
    this.watchNose(to, line);
    if (pinsUp && to.Z !== at.Z && !others) this.turnDisc(to.Z, line);
    else {
      this.letGo(line);
      if (to.X < at.X) this.trouble.push(`line ${line}: the wire is pulled back`);
      if (to.X !== at.X) this.wire = feed(this.wire, to.X - at.X, this.T);
    }
    this.at = to;
  }
  /* the operator cuts the piece off at the nozzle */
  cutOff(line) {
    this.letGo(line);
    this.pieces.push({ wire: this.wire, T: this.T, strokes: this.strokes });
    this.wire = newWire(this.T);
    this.strokes = [];
  }
  watchNose(to, line) {
    const { at, T } = this,
      parts = Math.ceil(Math.abs(to.Z - at.Z)) || 1;
    for (let k = 0; k <= parts; k++) {
      const [Y, Z] = ['Y', 'Z'].map((axis) => at[axis] + ((to[axis] - at[axis]) * k) / parts);
      if (Y > UP && [Z - T.pinAng, Z + T.pinAng].some((pin) => inNose(pin, T)))
        return this.trouble.push(`line ${line}: a pin runs into the nozzle`);
    }
  }
  /* one pin pushes the wire from behind and the other one is in front of it: neither may stand in the wire. While a
     curve is fed past a pin the wire may press on it a little (TOUCH): it gives way */
  watchPins(segments, disc, angle, head, line) {
    const { T, trouble } = this,
      touch = T.hr + T.wr;
    for (const pin of [-T.pinAng, T.pinAng]) {
      const clear = behind(segments, disc + pin, angle, head, T),
        into = clear > -touch ? -clear : 2 * touch + clear;
      if (into > TOUCH)
        trouble.push(`line ${line}: a pin stands ${into.toFixed(2)} mm in the wire`);
    }
  }
  /* the pins are up: turning the disc bends the wire, or lets it spring back */
  turnDisc(Z, line) {
    const { loaded, T } = this,
      side = Math.sign(Z - this.at.Z);
    if (loaded && side === -loaded.head.side) {
      loaded.angle = Math.max(
        this.sprung(loaded),
        ...loaded.pins.map((pin) => pushedTo(loaded.segments, Z + pin, 0, loaded.head, T)),
      );
      this.watchPins(loaded.segments, Z, loaded.angle, loaded.head, line);
      return;
    }
    this.letGo(line);
    const head = { A: this.at.A, side },
      segments = besidePins(this.wire, head, T),
      pins = [-T.pinAng, T.pinAng].filter(
        (pin) => behind(segments, this.at.Z + pin, 0, head, T) > -TOUCH,
      ),
      turns = Math.ceil(Math.abs(Z - this.at.Z) / 2);
    let angle = 0;
    let deepest = 0;
    this.watchPins(segments, this.at.Z, 0, head, line);
    for (let k = 1; k <= turns; k++) {
      const disc = this.at.Z + ((Z - this.at.Z) * k) / turns;
      for (const pin of pins) angle = pushedTo(segments, disc + pin, angle, head, T);
      this.watchPins(segments, disc, angle, head, line);
      deepest = Math.max(deepest, intoNose(bend(this.wire, angle, head, T), T));
    }
    if (deepest > ROUNDED)
      this.trouble.push(`line ${line}: the wire runs ${deepest.toFixed(2)} mm into the nozzle`);
    if (angle > 0) this.loaded = { head, segments, pins, most: angle, angle, line };
  }
  clear = ({ segments, head }, pin, angle) =>
    behind(segments, this.at.Z + pin, angle, head, this.T);
  sprung = ({ most }) => Math.max(0, (most - this.T.c) / (1 + this.T.k));
  /* the pins leave the wire: what they bent stays, less the springback */
  letGo() {
    const { loaded } = this;
    this.loaded = null;
    const angle = loaded ? this.sprung(loaded) : 0;
    if (!angle) return;
    const { head, line, pins } = loaded,
      held = Math.max(...pins.map((pin) => -this.clear(loaded, pin, angle)));
    if (held > TOUCH)
      this.trouble.push(`line ${line}: a pin still holds the wire back by ${held.toFixed(2)} mm`);
    this.wire = bend(this.wire, angle, head, this.T);
    this.strokes.push({ line, angle, ...head });
  }
}
/**
 * Bends a wire by a program. Where the program stops for a piece to be cut off, the piece goes to `pieces`; what is left at
 * the end of the program is the wire in the machine.
 * @param {string} gcode
 * @param {any} T the tooling of the wire
 * @param {any} P the machine profile
 */
function run(gcode, T, P) {
  const machine = new Machine(sizes(T, P));
  gcode.split('\n').forEach((text, k) => {
    const words = text.replace(/;.*|\(.*?\)/g, ''),
      to = { ...machine.at };
    if (/^M0 .*\bcut the test piece off|^M0 .*\bcut it off/i.test(text)) machine.cutOff(k + 1);
    if (!/^G(1|92) /.test(words)) return;
    for (const [, axis, value] of words.matchAll(/([XYZA])(-?[\d.]+)/g)) to[axis] = +value;
    if (words.startsWith('G92')) machine.at = to;
    else machine.move(to, k + 1);
  });
  machine.letGo();
  return machine;
}

/* ---------------- against the drawing ---------------- */
/* the piece from the tip to the nozzle, where it is cut off, as [x, y, z, length from the tip] */
function piece({ wire, T }) {
  const end = wire[wire.length - 1].u,
    k = wire.findIndex(({ u }) => u > T.rn),
    a = wire[k - 1],
    b = wire[k],
    cut = add(a.p, add(b.p, a.p, -1), (T.rn - a.u) / (b.u - a.u));
  return [...wire.slice(k).map(({ p, u }) => [...p, end - u]), [...cut, end - T.rn]].sort(
    (p, q) => p[3] - q[3],
  );
}
/* the drawing's centre line with its bends as arcs, in the same form */
function drawn(points, radiusAt) {
  const q = points.map(({ x, y, z }) => [x, y, z]),
    out = [[...q[0], 0]];
  const goTo = (p, way) => out.push([...p, out[out.length - 1][3] + way]),
    last = () => out[out.length - 1].slice(0, 3);
  for (let i = 1; i < q.length - 1; i++) {
    const a = add(q[i], q[i - 1], -1),
      b = add(q[i + 1], q[i], -1),
      da = a.map((v) => v / length(a)),
      db = b.map((v) => v / length(b)),
      cos = da.reduce((sum, v, k) => sum + v * db[k], 0),
      angle = Math.acos(Math.min(1, Math.max(-1, cos))),
      R = radiusAt(i),
      start = add(q[i], da, -R * Math.tan(angle / 2)),
      inward = add(db, da, -cos).map((v) => v / Math.sin(angle)),
      parts = Math.ceil(angle / DEG);
    goTo(start, length(add(start, last(), -1)));
    for (let k = 1; k <= parts; k++) {
      const b1 = (angle * k) / parts;
      goTo(
        add(add(start, da, R * Math.sin(b1)), inward, R * (1 - Math.cos(b1))),
        (R * angle) / parts,
      );
    }
  }
  goTo(q[q.length - 1], length(add(q[q.length - 1], last(), -1)));
  return out;
}
/* evenly spaced places along a line */
function walk(line, count) {
  const whole = line[line.length - 1][3],
    out = [];
  for (let k = 0, i = 1; k <= count; k++) {
    const l = (whole * k) / count;
    while (i < line.length - 1 && line[i][3] < l) i++;
    const a = line[i - 1],
      b = line[i],
      f = b[3] > a[3] ? (l - a[3]) / (b[3] - a[3]) : 0;
    out.push(add(a.slice(0, 3), add(b.slice(0, 3), a.slice(0, 3), -1), f));
  }
  return out;
}
/* a square matrix times itself, scaled so that the numbers stay in range */
function squared(M) {
  const most = Math.max(...M.flat().map(Math.abs));
  return M.map((row) =>
    row.map((_, c) => row.reduce((t, v, j) => t + ((v / most) * M[j][c]) / most, 0)),
  );
}
/* The turn that lays points a (about their middle) best on points b, as a matrix: Horn's quaternion, the eigenvector of
   the largest eigenvalue, found by repeated multiplication. A turn only: a mirror image does not fit. */
function bestTurn(a, b) {
  const S = [0, 1, 2].map((r) =>
      [0, 1, 2].map((c) => a.reduce((t, p, i) => t + p[r] * b[i][c], 0)),
    ),
    [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S,
    size = a.reduce((t, p, i) => t + length(p) * length(b[i]), 0),
    N = [
      [xx + yy + zz, yz - zy, zx - xz, xy - yx],
      [yz - zy, xx - yy - zz, xy + yx, zx + xz],
      [zx - xz, xy + yx, yy - xx - zz, yz + zy],
      [xy - yx, zx + xz, yz + zy, zz - xx - yy],
    ].map((row, r) => row.map((v, c) => v / size + (r === c ? 1 : 0)));
  let M = N;
  for (let k = 0; k < 40; k++) M = squared(M);
  const column = [0, 1, 2, 3].reduce((m, c) => (M[c][c] > M[m][m] ? c : m), 0),
    q = M.map((row) => row[column]),
    [w, x, y, z] = q.map((v) => v / length(q));
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}
/**
 * How far the bent piece is from the drawing at most (mm), laid on it as well as it goes, without turning it over into its
 * mirror image. Both are walked from the tip, each place at the same share of the length.
 * @param {Machine} machine after run
 * @param {{x: number, y: number, z: number}[]} points the drawing's bend points, the end that is bent first at the front
 * @param {(i: number) => number} radiusAt the bend radius at point i
 */
function distanceTo(machine, points, radiusAt, count = 300) {
  const [a, b] = [piece(machine), drawn(points, radiusAt)].map((line) => {
      const places = walk(line, count),
        middle = [0, 1, 2].map((k) => places.reduce((t, p) => t + p[k], 0) / places.length);
      return places.map((p) => add(p, middle, -1));
    }),
    turn = bestTurn(a, b);
  return Math.max(
    ...a.map((p, i) =>
      length(turn.map((row, k) => row[0] * p[0] + row[1] * p[1] + row[2] * p[2] - b[i][k])),
    ),
  );
}

module.exports = { distanceTo, run };
