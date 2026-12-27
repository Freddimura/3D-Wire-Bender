/* Wire Bender planner (sim.js), part: the machine model as flat arrays of numbers, with a tree of boxes over the shapes
   of each group. The collision check reads these thousands of times per plan, and numbers side by side are read many
   times faster than one object per shape. The first tooling of a machine is flattened in full; another tooling of the
   same machine copies the arrays and only writes its own five shapes.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';

  /* nearest groups first, so the closest approach found early rules out the rest */
  const GROUPS = ['disc', 'lift', 'head', 'fixed'];
  const DISC = 0,
    LIFT = 1,
    HEAD = 2,
    FIXED = 3;
  /* what the wire may do with a shape (F.sFlag) */
  const DIE = 1,
    PIN = 2;

  /**
   * @typedef {object} Group
   * @property {number} gi its number (DISC, LIFT, HEAD, FIXED)
   * @property {number} bit 1 << gi
   * @property {number} c0 its clusters: c0 to c1 - 1
   * @property {number} c1
   * @property {number} x0 the box around it
   * @property {number} y0
   * @property {number} z0
   * @property {number} x1
   * @property {number} y1
   * @property {number} z1
   *
   * @typedef {object} Flat
   * @property {Group[]} groups
   * @property {any[]} clusters the model's clusters, sub-clusters (kids) and shapes, in the order of the arrays
   * @property {any[]} kids
   * @property {any[]} shapes
   * @property {number} nc how many of each
   * @property {number} nk
   * @property {number} ns
   * @property {Float64Array} cBox boxes: six numbers each, the low corner and the high corner
   * @property {Float64Array} kBox
   * @property {Float64Array} sBox
   * @property {Float64Array} kMid sub-clusters' boxes as middle and half size
   * @property {Uint8Array} cMulti cluster of more than one shape: worth testing its box first
   * @property {Uint8Array} kOwn sub-cluster with a box of its own to test
   * @property {Uint8Array} kPlain sub-cluster without the die or a pin in it
   * @property {Int32Array} cKid the first sub-cluster of each cluster (one more at the end)
   * @property {Int32Array} kShape the first shape of each sub-cluster (one more at the end)
   * @property {Int8Array} sAxis axis of a cylinder, -1 for a box
   * @property {Float64Array} sCyl cylinders: centre across the axis (2), radius, low and high end
   * @property {Uint8Array} sFlag DIE, PIN
   * @property {Int32Array} sEnd the first shape after each group
   * @property {Float64Array} cV speeds during the move being checked (NaN: not worked out yet)
   * @property {Float64Array} kV
   * @property {Float64Array} sV
   * @property {Float64Array} gV
   * @property {any} vel that move's speeds
   * @property {Tree} tree
   *
   * @typedef {object} Tree nodes in walking order: the first child of node v is v + 1, the second right[v]
   * @property {number} n
   * @property {Int32Array} order shapes in the order of the leaves
   * @property {Float64Array} box
   * @property {Int32Array} right -1: a leaf
   * @property {Int32Array} from a node's shapes: order[from] to order[to - 1]
   * @property {Int32Array} to
   * @property {Uint8Array} group
   * @property {Uint8Array} pin has a pin in it
   * @property {Uint8Array} die only parts the wire may touch near the die
   * @property {Float64Array} any the same boxes, for what is on the disc: at any angle of the disc, in the arm's frame
   * @property {Uint8Array} round one shape, round about the disc's axis: turning the disc changes nothing
   * @property {Uint8Array} pillar shapes on the disc that are round about an axis along the disc's
   * @property {Float64Array} ra farthest from the head's axis
   * @property {Float64Array} rz farthest from the disc's axis
   * @property {Float64Array} lk movement per mm of pin lift, at most
   * @property {number} free no part that stands still is closer to the die (0, 0, 0) than this
   * @property {number[]} root the top node of each group, -1: none
   * @property {number[]} tool the nodes with shapes that come with the tooling, parents first
   * @property {Int32Array} kidOf the sub-cluster of each shape
   * @property {Int32Array} clusterOf the cluster of each sub-cluster
   * @property {Int32Array} leafOf the leaf each shape is in
   */

  /* ---------------- arrays ---------------- */
  function putBox(a, o, q) {
    for (let k = 0; k < 3; k++) {
      a[o + k] = +q.bmin[k];
      a[o + 3 + k] = +q.bmax[k];
    }
  }
  function groupBox(G, clusters) {
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (const c of clusters)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], c.bmin[k]);
        hi[k] = Math.max(hi[k], c.bmax[k]);
      }
    [G.x0, G.y0, G.z0] = lo;
    [G.x1, G.y1, G.z1] = hi;
    return G;
  }
  function putCluster(F, i, c) {
    F.clusters[i] = c;
    F.cMulti[i] = c.prims.length > 1 ? 1 : 0;
    putBox(F.cBox, 6 * i, c);
  }
  function putKid(F, i, kid, own) {
    F.kids[i] = kid;
    putBox(F.kBox, 6 * i, kid);
    for (let k = 6 * i; k < 6 * i + 3; k++) {
      F.kMid[k] = (F.kBox[k + 3] + F.kBox[k]) / 2;
      F.kMid[k + 3] = (F.kBox[k + 3] - F.kBox[k]) / 2;
    }
    F.kOwn[i] = own ? 1 : 0;
    F.kPlain[i] = kid.prims.some((q) => q.die || q.pin) ? 0 : 1;
  }
  function putShape(F, i, q) {
    const cyl = q.t === 'cyl';
    F.shapes[i] = q;
    putBox(F.sBox, 6 * i, q);
    F.sAxis[i] = cyl ? q.ax : -1;
    if (cyl) F.sCyl.set([+q.c[0], +q.c[1], +q.r, +q.lo, +q.hi], 5 * i);
    F.sFlag[i] = (q.die ? DIE : 0) | (q.pin ? PIN : 0);
  }
  /* speeds of the move being checked: every model has its own */
  function noSpeeds(F) {
    F.cV = new Float64Array(F.nc).fill(NaN);
    F.kV = new Float64Array(F.nk).fill(NaN);
    F.sV = new Float64Array(F.ns).fill(NaN);
    F.gV = new Float64Array(4).fill(NaN);
    F.vel = null;
    return F;
  }
  /** @returns {Flat} */
  function flatten(M) {
    const all = GROUPS.flatMap((g) => M.clusters[g]),
      kidsOf = (c) => c.kids || [c],
      nc = all.length,
      nk = all.reduce((n, c) => n + kidsOf(c).length, 0),
      ns = M.prims.length;
    const F = noSpeeds({
      groups: [],
      clusters: [],
      kids: [],
      shapes: [],
      nc,
      nk,
      ns,
      cBox: new Float64Array(6 * nc),
      cMulti: new Uint8Array(nc),
      cKid: new Int32Array(nc + 1),
      kBox: new Float64Array(6 * nk),
      kMid: new Float64Array(6 * nk),
      kOwn: new Uint8Array(nk),
      kPlain: new Uint8Array(nk),
      kShape: new Int32Array(nk + 1),
      sBox: new Float64Array(6 * ns),
      sAxis: new Int8Array(ns),
      sCyl: new Float64Array(5 * ns),
      sFlag: new Uint8Array(ns),
      sEnd: new Int32Array(4),
    });
    let c = 0,
      k = 0,
      s = 0;
    GROUPS.forEach((g, gi) => {
      const list = M.clusters[g];
      F.groups.push(groupBox({ gi, bit: 1 << gi, c0: c, c1: c + list.length }, list));
      for (const cl of list) {
        F.cKid[c] = k;
        putCluster(F, c++, cl);
        for (const kid of kidsOf(cl)) {
          F.kShape[k] = s;
          putKid(F, k++, kid, kid !== cl && kid.prims.length > 1);
          for (const q of kid.prims) putShape(F, s++, q);
        }
      }
      F.sEnd[gi] = s;
    });
    F.cKid[nc] = nk;
    F.kShape[nk] = ns;
    F.tree = buildTree(F, M);
    return F;
  }
  /* the same machine with another tooling: its shapes are the last clusters of their groups, one shape each */
  function retool(F0, M) {
    const F = noSpeeds({
      ...F0,
      groups: F0.groups.map((G) => groupBox({ ...G }, M.clusters[GROUPS[G.gi]])),
      clusters: F0.clusters.slice(),
      kids: F0.kids.slice(),
      shapes: F0.shapes.slice(),
      cBox: F0.cBox.slice(),
      kBox: F0.kBox.slice(),
      kMid: F0.kMid.slice(),
      sBox: F0.sBox.slice(),
      sCyl: F0.sCyl.slice(),
    });
    for (const G of F.groups) {
      const list = M.clusters[GROUPS[G.gi]];
      for (let c = G.c0 + M.shared.clusters[GROUPS[G.gi]].length; c < G.c1; c++) {
        const cl = list[c - G.c0],
          k = F.cKid[c];
        putCluster(F, c, cl);
        putKid(F, k, cl, false);
        putShape(F, F.kShape[k], cl.prims[0]);
      }
    }
    F.tree = retoolTree(F0.tree, F, M);
    return F;
  }
  const FLAT = new WeakMap(), // model -> its flat copy
    FIRST = new WeakMap(); // the shared part of a model -> the flat copy made first
  /**
   * The flat copy of a model (sim-model.js buildModel), made once.
   * @param {any} M
   * @returns {Flat}
   */
  function flatModel(M) {
    let F = FLAT.get(M);
    if (F) return F;
    const first = M.shared && FIRST.get(M.shared);
    F = first ? retool(first, M) : flatten(M);
    if (M.shared && !first) FIRST.set(M.shared, F);
    FLAT.set(M, F);
    return F;
  }

  /* ---------------- the tree ---------------- */
  const LEAF = 2 /* shapes in a leaf, at most */,
    BINS = 12 /* places to try to cut a node at, along each axis */,
    DEEP = 60 /* levels; below them nodes are cut in the middle, so that a search never needs much room */,
    SPREAD = 20 /* mm: about how far from a box the wire still has to look at what is in it */,
    TINY = 1e-7;
  function emptyBox(b, o) {
    b[o] = b[o + 1] = b[o + 2] = Infinity;
    b[o + 3] = b[o + 4] = b[o + 5] = -Infinity;
  }
  function growBox(b, o, c, p) {
    for (let k = 0; k < 3; k++) {
      if (c[p + k] < b[o + k]) b[o + k] = c[p + k];
      if (c[p + k + 3] > b[o + k + 3]) b[o + k + 3] = c[p + k + 3];
    }
  }
  /* how often a search looks into this box, next to others: its surface, once the wire's reach is added */
  function boxCost(b, o) {
    const x = b[o + 3] - b[o] + SPREAD,
      y = b[o + 4] - b[o + 1] + SPREAD,
      z = b[o + 5] - b[o + 2] + SPREAD;
    return x * y + y * z + z * x;
  }
  const BIN = {
      n: new Int32Array(BINS),
      box: new Float64Array(6 * BINS),
      acc: new Float64Array(6),
    },
    COST = new Float64Array(BINS);
  /* the cheapest place to cut shapes order[lo..hi-1] along one axis into best, when it beats what is there */
  function tryAxis(F, order, lo, hi, axis, best) {
    const { sBox } = F,
      { n, box, acc } = BIN,
      mid = (s) => (sBox[6 * s + axis] + sBox[6 * s + axis + 3]) / 2;
    let first = Infinity,
      last = -Infinity;
    for (let i = lo; i < hi; i++) {
      const c = mid(order[i]);
      if (c < first) first = c;
      if (c > last) last = c;
    }
    if (!(last - first > 1e-9)) return;
    const w = BINS / (last - first) / (1 + 1e-9);
    n.fill(0);
    for (let k = 0; k < BINS; k++) emptyBox(box, 6 * k);
    for (let i = lo; i < hi; i++) {
      const k = Math.floor((mid(order[i]) - first) * w);
      n[k]++;
      growBox(box, 6 * k, sBox, 6 * order[i]);
    }
    let count = 0;
    emptyBox(acc, 0);
    for (let k = BINS - 1; k > 0; k--) {
      count += n[k];
      growBox(acc, 0, box, 6 * k);
      COST[k] = count ? count * boxCost(acc, 0) : Infinity;
    }
    count = 0;
    emptyBox(acc, 0);
    for (let k = 0; k < BINS - 1; k++) {
      count += n[k];
      growBox(acc, 0, box, 6 * k);
      const cost = count ? count * boxCost(acc, 0) + COST[k + 1] : Infinity;
      if (cost < best.cost) Object.assign(best, { cost, axis, bin: k + 1, first, w });
    }
  }
  /* sorts order[lo..hi-1] into two halves that are cheap to search; returns where the second starts */
  function split(F, order, lo, hi) {
    const best = { cost: Infinity, axis: -1, bin: 0, first: 0, w: 1 };
    for (let axis = 0; axis < 3; axis++) tryAxis(F, order, lo, hi, axis, best);
    if (best.axis < 0) return (lo + hi) >> 1;
    const { sBox } = F,
      a = best.axis,
      inFirst = (s) =>
        Math.floor(((sBox[6 * s + a] + sBox[6 * s + a + 3]) / 2 - best.first) * best.w) < best.bin;
    let i = lo,
      j = hi - 1;
    while (i <= j) {
      if (inFirst(order[i])) i++;
      else {
        const s = order[i];
        order[i] = order[j];
        order[j--] = s;
      }
    }
    return i > lo && i < hi ? i : (lo + hi) >> 1;
  }
  /* how far a shape gets from the two axes, and its movement per mm of lift, into node v */
  function reach(T, v, F, s, lift) {
    const o = 6 * s,
      { sBox } = F,
      q = F.shapes[s],
      x = Math.max(Math.abs(sBox[o]), Math.abs(sBox[o + 3])),
      y = Math.max(Math.abs(sBox[o + 1]), Math.abs(sBox[o + 4])),
      z = Math.max(Math.abs(sBox[o + 2]), Math.abs(sBox[o + 5])),
      lk = q.lk || 0;
    let ra = 0,
      rz = 0;
    if (q.g === 'disc') {
      rz = Math.hypot(x, y) + TINY;
      ra = Math.hypot(rz, z + lift * lk) + TINY;
    } else if (q.g !== 'fixed') ra = Math.hypot(y, z) + lift * lk + TINY;
    if (ra > T.ra[v]) T.ra[v] = ra;
    if (rz > T.rz[v]) T.rz[v] = rz;
    if (lk > T.lk[v]) T.lk[v] = lk;
    if (F.sFlag[s] & PIN) T.pin[v] = 1;
    if (!(F.sFlag[s] & DIE)) T.die[v] = 0;
  }
  function fillNode(T, v, F, lift) {
    emptyBox(T.box, 6 * v);
    T.ra[v] = T.rz[v] = T.lk[v] = 0;
    T.pin[v] = 0;
    T.die[v] = 1;
    for (let i = T.from[v]; i < T.to[v]; i++) {
      growBox(T.box, 6 * v, F.sBox, 6 * T.order[i]);
      reach(T, v, F, T.order[i], lift);
    }
  }
  /** @returns {Tree} */
  function buildTree(F, M) {
    const { ns } = F,
      cap = 2 * ns + 8,
      lift = M.lift || 0,
      T = {
        n: 0,
        order: Int32Array.from({ length: ns }, (_, s) => s),
        box: new Float64Array(6 * cap),
        any: new Float64Array(6 * cap),
        pillar: new Uint8Array(ns),
        right: new Int32Array(cap).fill(-1),
        from: new Int32Array(cap),
        to: new Int32Array(cap),
        group: new Uint8Array(cap),
        pin: new Uint8Array(cap),
        die: new Uint8Array(cap),
        round: new Uint8Array(cap),
        ra: new Float64Array(cap),
        rz: new Float64Array(cap),
        lk: new Float64Array(cap),
        free: Infinity,
        root: [-1, -1, -1, -1],
        tool: /** @type {number[]} */ ([]),
        kidOf: new Int32Array(ns),
        clusterOf: new Int32Array(F.nk),
        leafOf: new Int32Array(ns),
      };
    for (let k = 0; k < F.nk; k++) T.kidOf.fill(k, F.kShape[k], F.kShape[k + 1]);
    for (let c = 0; c < F.nc; c++) T.clusterOf.fill(c, F.cKid[c], F.cKid[c + 1]);
    /* the shapes from `tool` on come with the tooling: they stay apart, so another tooling keeps the tree's form */
    const node = (lo, hi, g, tool, depth) => {
      const v = T.n++;
      T.group[v] = g;
      T.from[v] = lo;
      T.to[v] = hi;
      if (hi > tool) T.tool.push(v);
      fillNode(T, v, F, lift);
      if (hi - lo > (g === DISC ? 1 : LEAF) || (lo < tool && tool < hi)) {
        let m = lo + 1;
        if (lo < tool)
          m = tool < hi ? tool : depth > DEEP ? (lo + hi) >> 1 : split(F, T.order, lo, hi);
        node(lo, m, g, tool, depth + 1);
        T.right[v] = node(m, hi, g, tool, depth + 1);
      } else for (let i = lo; i < hi; i++) T.leafOf[T.order[i]] = v;
      return v;
    };
    F.groups.forEach((G, gi) => {
      if (G.c1 === G.c0) return;
      const from = gi ? F.sEnd[gi - 1] : 0,
        own = M.shared ? M.shared.groups[GROUPS[gi]].length : F.sEnd[gi] - from;
      T.root[gi] = node(from, F.sEnd[gi], gi, from + own, 0);
    });
    for (let v = 0; v < T.n; v++) markRound(T, v, F);
    anyAngle(T);
    for (let s = F.sEnd[HEAD]; s < ns; s++) T.free = Math.min(T.free, fromDie(F.sBox, 6 * s));
    return T;
  }
  /* a leaf on the disc with one upright round shape: round about the disc's axis, or a pillar beside it */
  function markRound(T, v, F) {
    const s = T.order[T.from[v]];
    if (T.group[v] !== DISC || T.to[v] - T.from[v] !== 1 || F.sAxis[s] !== 2) return;
    T.round[v] = F.sCyl[5 * s] === 0 && F.sCyl[5 * s + 1] === 0 ? 1 : 0;
    T.pillar[s] = T.round[v] ? 0 : 1;
  }
  function fromDie(b, o) {
    const away = (k) => Math.max(b[o + k], -b[o + 3 + k], 0);
    return Math.hypot(away(0), away(1), away(2));
  }
  function anyAngle(T) {
    T.any.set(T.box);
    for (let v = 0; v < T.n; v++) {
      if (T.group[v] !== DISC) continue;
      T.any[6 * v] = T.any[6 * v + 1] = -T.rz[v];
      T.any[6 * v + 3] = T.any[6 * v + 4] = T.rz[v];
    }
  }
  /* the same tree for another tooling: only the nodes with its shapes are worked out again, the smallest first */
  function retoolTree(T0, F, M) {
    const T = {
      ...T0,
      box: T0.box.slice(),
      any: T0.any.slice(),
      pin: T0.pin.slice(),
      die: T0.die.slice(),
      ra: T0.ra.slice(),
      rz: T0.rz.slice(),
      lk: T0.lk.slice(),
      round: T0.round.slice(),
      pillar: T0.pillar.slice(),
      free: Infinity,
    };
    for (let k = T.tool.length - 1; k >= 0; k--) {
      const v = T.tool[k],
        r = T.right[v];
      if (r < 0) {
        fillNode(T, v, F, M.lift || 0);
        markRound(T, v, F);
        continue;
      }
      emptyBox(T.box, 6 * v);
      for (const c of [v + 1, r]) growBox(T.box, 6 * v, T.box, 6 * c);
      for (const a of [T.ra, T.rz, T.lk]) a[v] = Math.max(a[v + 1], a[r]);
      T.pin[v] = T.pin[v + 1] | T.pin[r];
      T.die[v] = T.die[v + 1] & T.die[r];
    }
    anyAngle(T);
    for (let s = F.sEnd[HEAD]; s < F.ns; s++) T.free = Math.min(T.free, fromDie(F.sBox, 6 * s));
    return T;
  }

  const API = { DIE, DISC, FIXED, flatModel, GROUPS, HEAD, LIFT, PIN };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimShapes = API;
})(typeof window !== 'undefined' ? window : globalThis);
