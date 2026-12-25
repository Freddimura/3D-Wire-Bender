/* Wire Bender planner (sim.js), part: where each piece of a part comes closest to the machine while it is made, for
   Design's hover tips and colours. It looks again at the closest moments of every move of a plan.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { DIE, PIN, flatModel } = root.WBSimShapes || load('./sim-shapes.js');
  const { lamMax } = root.WBSimKinematics || load('./sim-kinematics.js');
  const { WORLD, INHEAD, INLIFT, INDISC, LAM, SKIP, RUN, exact, exactBox, placeAll } =
    root.WBSimDistance || load('./sim-distance.js');
  const FRAMES = [INDISC, INLIFT, INHEAD, WORLD];

  const FAR = 30 /* mm: nothing is reported when even its box is farther away than this */,
    MOMENTS = 6 /* of each move, */,
    APART = 0.04; /* at least this much of the move apart */

  /* ---------------- which piece of the part is it? ---------------- */
  /**
   * @typedef {object} Piece a stretch of the wire, from u0 to u1 mm before its far end
   * @property {number} u0
   * @property {number} u1
   * @property {string[]} keys the design segments (s0, s1, …) and points (p1, …) it belongs to
   * @property {number} near the machine shape that was closest to it a moment ago, -1: none yet
   *
   * @typedef {object} Pieces
   * @property {Piece[]} list the straight ones, then the bends
   * @property {Piece[]} along the same in their order along the wire
   * @property {boolean} tidy none overlaps another
   */
  /** @returns {Pieces} */
  function pieces(R) {
    const { b, e, U } = R.G,
      { idx, length: n } = R.Pts,
      list = [],
      along = [];
    for (let j = 0; j < n - 1; j++) {
      /* a long curve bent in steps is one design point */
      const from = Math.min(idx[j], idx[j + 1]),
        to = Math.max(idx[j], idx[j + 1]),
        keys = from === to ? ['p' + from] : [];
      for (let k = from; k < to; k++) keys.push('s' + k);
      list.push({ u0: j ? e[j] : 0, u1: j + 1 < n - 1 ? b[j + 1] : U, keys, near: -1 });
      along.push(list[j]);
    }
    for (let i = 1; i < n - 1; i++) {
      list.push({ u0: b[i], u1: e[i], keys: ['p' + idx[i]], near: -1 });
      along.splice(2 * i - 1, 0, list[n - 2 + i]);
    }
    const tidy = along.every((q, k) => q.u0 <= q.u1 && (!k || along[k - 1].u1 <= q.u0));
    return { list, along, tidy };
  }
  const AT_EDGE = 1e-6;
  /** The piece at u mm before the far end. at: where in P.along to look first. */
  function pieceAt(P, u, at) {
    const q = P.along[at];
    if (P.tidy && q && u > q.u0 + AT_EDGE && u < q.u1 - AT_EDGE) return q;
    return P.list.find((x) => u >= x.u0 - AT_EDGE && u <= x.u1 + AT_EDGE);
  }

  /* ---------------- the closest moments of a move ---------------- */
  /* times (and clearances) of the closest samples */
  const MOMENT = { n: 0, t: new Float64Array(MOMENTS), c: new Float64Array(MOMENTS) };
  function closestMoments(r) {
    const all = r.samples || [];
    MOMENT.n = 0;
    while (MOMENT.n < MOMENTS) {
      let t = r.t,
        c = apart(r.t) ? r.min : Infinity;
      for (const q of all)
        if (q[1] < c && q[1] < FAR && apart(q[0])) {
          t = q[0];
          c = q[1];
        }
      if (!(c < Infinity)) return;
      MOMENT.t[MOMENT.n] = t;
      MOMENT.c[MOMENT.n++] = c;
    }
  }
  function apart(t) {
    for (let k = 0; k < MOMENT.n; k++) if (Math.abs(MOMENT.t[k] - t) < APART) return false;
    return true;
  }

  /* ---------------- the machine part closest to a run of wire segments ---------------- */
  const ROOM = 256,
    NEAR = { c: new Float64Array(ROOM), s: new Int32Array(ROOM), t: new Float64Array(ROOM) },
    STACK = new Int32Array(256),
    BOX = new Float64Array(6);
  /* of two shapes just as close, the one the machine model lists first */
  function before(F, a, b) {
    const { clusterOf, kidOf } = F.tree;
    return clusterOf[kidOf[a]] === clusterOf[kidOf[b]] ? F.shapes[a].id < F.shapes[b].id : a < b;
  }
  function boxAround(q, a, b) {
    BOX[0] = BOX[1] = BOX[2] = Infinity;
    BOX[3] = BOX[4] = BOX[5] = -Infinity;
    for (let j = 3 * a; j <= 3 * b; j += 3)
      for (let k = 0; k < 3; k++) {
        if (q[j + k] < BOX[k]) BOX[k] = q[j + k];
        if (q[j + k] > BOX[k + 3]) BOX[k + 3] = q[j + k];
      }
  }
  function gap(b, o) {
    const x = b[o] > BOX[3] ? b[o] - BOX[3] : BOX[0] > b[o + 3] ? BOX[0] - b[o + 3] : 0,
      y = b[o + 1] > BOX[4] ? b[o + 1] - BOX[4] : BOX[1] > b[o + 4] ? BOX[1] - b[o + 4] : 0,
      z = b[o + 2] > BOX[5] ? b[o + 2] - BOX[5] : BOX[2] > b[o + 5] ? BOX[2] - b[o + 5] : 0;
    return Math.sqrt(x * x + y * y + z * z);
  }
  /* Wire segments a to b - 1: the closest shape of each into NEAR, as far as it can matter: closer than cap, and not
     more than 0.01 mm farther than the closest of the run (that much is lost to rounding, see closestPlaces).
     hint: the shape that was closest to this piece of wire a moment ago (-1: none). Returns the closest one now. */
  function closest(F, a, b, cap, hint) {
    LOOK.lim = cap;
    LOOK.s = -1;
    for (let i = a; i < b; i++) {
      NEAR.c[i - a] = Infinity;
      NEAR.s[i - a] = -1;
    }
    if (hint >= 0) {
      const q = FRAMES[F.tree.group[F.tree.leafOf[hint]]];
      for (let i = a; i < b; i++) {
        boxAround(q, i, i + 1);
        meet(F, q, i, a, hint);
      }
    }
    for (let g = 0; g < 4; g++) if (F.tree.root[g] >= 0) walk(F, g, a, b, hint);
    return LOOK.s;
  }
  /* may all of these segments touch the parts at the die? */
  function atDie(a, b) {
    for (let i = a; i < b; i++) if (Math.min(LAM[i], LAM[i + 1]) > RUN.dieZone) return false;
    return true;
  }
  /* what is still worth finding: closer than lim; s: the closest shape so far */
  const LOOK = { lim: 0.5, s: -1 };
  function walk(F, g, a, b, hint) {
    const T = F.tree,
      q = FRAMES[g],
      { wr } = RUN,
      /* a long straight piece has a big box around nothing: its own distance to the box of a node says more */
      leg = b - a === 1,
      nearDie = atDie(a, b);
    boxAround(q, a, b);
    let top = 1;
    STACK[0] = T.root[g];
    while (top) {
      const v = STACK[--top];
      if ((nearDie && T.die[v]) || gap(T.box, 6 * v) - wr > Math.min(FAR + 1e-9, LOOK.lim))
        continue;
      if (leg) {
        exactBox(q, a, T.box, 6 * v);
        if (RUN.d - wr > LOOK.lim + 1e-9) continue;
      }
      if (T.right[v] < 0) {
        leaf(F, v, q, a, b, hint);
        if (!leg) boxAround(q, a, b);
        continue;
      }
      /* the closer half first */
      const l = v + 1,
        r = T.right[v],
        first = gap(T.box, 6 * l) <= gap(T.box, 6 * r);
      STACK[top++] = first ? r : l;
      STACK[top++] = first ? l : r;
    }
  }
  function leaf(F, v, q, a, b, hint) {
    const T = F.tree;
    for (let i = a; i < b; i++) {
      boxAround(q, i, i + 1);
      for (let k = T.from[v]; k < T.to[v]; k++)
        if (T.order[k] !== hint) meet(F, q, i, a, T.order[k]);
    }
  }
  /* wire segment i (its box is in BOX) of the run from a on, and shape s */
  function meet(F, q, i, a, s) {
    const d = gap(F.sBox, 6 * s),
      far = FAR + RUN.wr;
    if (d * d > far * far || d - RUN.wr > LOOK.lim || (F.shapes[s].gen && d >= RUN.wr)) return;
    const c = distance(F, q, i, s),
      j = i - a;
    if (c > LOOK.lim || c > NEAR.c[j] || (c === NEAR.c[j] && before(F, NEAR.s[j], s))) return;
    NEAR.c[j] = c;
    NEAR.s[j] = s;
    NEAR.t[j] = RUN.at;
    if (c + 0.011 < LOOK.lim) {
      LOOK.lim = c + 0.011;
      LOOK.s = s;
    }
  }
  /* clearance of wire segment i to shape s; Infinity where the wire touches it by design */
  function distance(F, q, i, s) {
    const shape = F.shapes[s],
      flag = F.sFlag[s],
      lam = LAM[i] < LAM[i + 1] ? LAM[i] : LAM[i + 1];
    if (shape.table || (flag & DIE && lam <= RUN.dieZone)) return Infinity;
    exact(q, i, F, s);
    const c = RUN.d - RUN.wr;
    if (flag & PIN && lam < RUN.forkEnd && (RUN.bending || c > -0.1)) return Infinity;
    /* the pins, disc and bushing touch the wire by design: they only count when they cut into it */
    return shape.gen && c >= 0 ? Infinity : c;
  }

  /**
   * @typedef {object} Closest where a piece of the part comes closest to the machine
   * @property {number} c the clearance (mm)
   * @property {any} shape the machine part
   * @property {number} mi the move's number
   * @property {number} t when during the move (0 to 1)
   * @property {'below' | 'behind' | 'side' | 'front'} where
   */
  function whereOf(S, i, t) {
    const at = (q, k) => q[3 * i + k] + (q[3 * i + 3 + k] - q[3 * i + k]) * t,
      a = (S.A * Math.PI) / 180,
      y = at(WORLD, 1),
      z = at(WORLD, 2);
    return -y * Math.sin(a) + z * Math.cos(a) < -6
      ? 'below'
      : at(WORLD, 0) < -8
        ? 'behind'
        : Math.abs(y * Math.cos(a) + z * Math.sin(a)) > 40
          ? 'side'
          : 'front';
  }
  /* the most that is still to be found out about these pieces: nothing farther away than this can change them */
  function worst(out, keys) {
    let c = -Infinity;
    for (const k of keys) c = Math.max(c, out[k] ? out[k].c : Infinity);
    return c;
  }
  /* one moment of move mi, at which the whole wire keeps at least `least` mm */
  function lookAt(job, mi, t, least) {
    const { P, F, out } = job,
      S = job.moves[mi].at(t),
      lm = lamMax(S.W),
      middle = (i) => lm - (LAM[i] + LAM[i + 1]) / 2;
    placeAll(S, job.ctx);
    let at = P.along.length - 1;
    for (let a = 0, b = 1; a < RUN.n - 1; a = b++) {
      if (SKIP[a]) continue;
      while (at > 0 && middle(a) < P.along[at].u0) at--;
      const piece = pieceAt(P, middle(a), at);
      if (!piece) continue;
      while (b < RUN.n - 1 && !SKIP[b] && b - a < ROOM && pieceAt(P, middle(b), at) === piece) b++;
      const cap = worst(out, piece.keys);
      if (cap <= least) continue;
      const near = closest(F, a, b, cap, piece.near);
      if (near >= 0) piece.near = near;
      for (let i = a; i < b; i++) {
        const c = NEAR.c[i - a],
          s = NEAR.s[i - a];
        for (const k of piece.keys)
          if (s >= 0 && (!out[k] || c < out[k].c))
            out[k] = {
              c: +c.toFixed(2),
              shape: F.shapes[s],
              mi,
              t,
              where: whereOf(S, i, NEAR.t[i - a]),
            };
      }
    }
  }
  /**
   * Every design segment and point of a planned part with the place where it comes closest to the machine.
   * @param {any} R the plan
   * @returns {Record<string, Closest>}
   */
  function closestPlaces(R) {
    const P = pieces(R),
      keys = [...new Set(P.list.flatMap((q) => q.keys))],
      job = { P, F: flatModel(R.M), ctx: { P: R.P, T: R.T, M: R.M }, moves: R.moves, out: {} };
    R.moves.forEach((m, mi) => {
      if (!m.res || !(m.res.min < FAR)) return;
      closestMoments(m.res);
      for (let k = 0; k < MOMENT.n; k++) {
        /* nothing is closer at that moment than its sample says (samples of a replayed plan are rounded) */
        const least = MOMENT.c[k] - 2e-4;
        if (worst(job.out, keys) > least) lookAt(job, mi, MOMENT.t[k], least);
      }
    });
    return job.out;
  }

  const API = { closestPlaces };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimInsight = API;
})(typeof window !== 'undefined' ? window : globalThis);
