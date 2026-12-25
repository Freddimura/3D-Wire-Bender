/* Wire Bender planner (sim.js), part: nesting parts on feed rods: the rods of a part sequence and a nested order that uses them up.
   No DOM; also runs in Node and in the planning worker. Split out of sim.js along its sections: the code is
   unchanged, sim.js loads it and re-exports what its callers use. */
(function (root) {
  'use strict';
  /* ---------- nesting parts on rods ----------
   Rod-to-rod pushing makes the wire one long stream with a joint every rod length R. A part may not cross a joint (the
   rest of the rod becomes scrap, plus 3 mm to cut the joint), and 3D parts (head turns) may not start in the last
   `loose` mm of a rod (the old rod is only pushed there) unless allowed. Items: [{key, U, threeD, qty}]. Greedy per rod:
   3D parts first while they may still start, longest first, then the rest of the rod filled with 2D parts by a bounded
   knapsack on whole millimetres. Returns the rods with their part order, scrap and use. */
  function rodSim(seq, R, loose, tail3D) {
    let pos = 0,
      rods = 1,
      scrap = 0;
    for (const it of seq) {
      if (it.U > R) return { rods: Infinity, scrap: Infinity, err: 'part longer than a rod' };
      const looseNow = pos > R - loose;
      if (pos + it.U > R || (it.threeD && !tail3D && looseNow)) {
        scrap += R - pos + (pos > 0 ? 3 : 0);
        rods++;
        pos = 0;
      }
      pos += it.U;
    }
    return { rods, scrap: scrap + (R - pos), used: seq.reduce((a, x) => a + x.U, 0) };
  }
  /* The 2D parts that fill `cap` mm best, longest first: a bounded knapsack on whole millimetres. The lengths that can be
     reached are bits side by side, 32 to a number, so that a part is added to all of them at once. */
  function fillRod(left, cap) {
    if (cap <= 0) return [];
    const words = (cap >> 5) + 1,
      reached = new Int32Array(words),
      last = new Array(cap + 1); // the part that first reached a length
    reached[0] = 1;
    const isReached = (mm) => (reached[mm >> 5] & (1 << (mm & 31))) !== 0;
    for (const x of left) {
      if (x.threeD) continue;
      const u = Math.max(1, Math.ceil(x.U));
      /* one more of the same part, until that reaches no new length (then more of them don't either) */
      for (let k = 0; k < x.n && (k + 1) * u <= cap; k++)
        if (!addPart(reached, last, x, u, cap)) break;
      if (isReached(cap)) break;
    }
    let mm = cap;
    while (mm > 0 && !isReached(mm)) mm--;
    const pick = [];
    while (mm > 0) {
      pick.push(last[mm]);
      mm -= Math.max(1, Math.ceil(last[mm].U));
    }
    return pick.sort((a, b) => b.U - a.U);
  }
  /* each length reached so far, and part x (u mm) after it. Returns whether that reaches a new length. */
  function addPart(reached, last, x, u, cap) {
    const skip = u >> 5,
      up = u & 31;
    let found = false;
    /* from the long end, so that the part is added once */
    for (let w = reached.length - 1; w >= skip; w--) {
      let bits = reached[w - skip] << up;
      if (up && w > skip) bits |= reached[w - skip - 1] >>> (32 - up);
      bits &= ~reached[w];
      if (!bits) continue;
      reached[w] |= bits;
      found = true;
      for (; bits; bits &= bits - 1) {
        const mm = 32 * w + 31 - Math.clz32(bits & -bits);
        if (mm <= cap) last[mm] = x;
      }
    }
    return found;
  }
  function nestRods(items, o = {}) {
    const R = +o.rodLen || 1000,
      loose = o.loose != null ? +o.loose : 419,
      tail3D = !!o.tail3D;
    const left = items.map((x) => ({ ...x, n: x.qty }));
    const rods = [];
    if (left.some((x) => x.U > R)) return { err: 'A part is longer than one rod.', rods: [] };
    while (left.some((x) => x.n > 0)) {
      const rod = [];
      let pos = 0;
      /* 3D parts while they may start (before the loose end) */
      for (;;) {
        const c = left
          .filter((x) => x.n > 0 && x.threeD && pos + x.U <= R && (tail3D || pos <= R - loose))
          .sort((a, b) => b.U - a.U)[0];
        if (!c) break;
        rod.push(c.key);
        c.n--;
        pos += c.U;
      }
      /* fill the rest with 2D parts */
      for (const x of fillRod(left, Math.floor(R - pos))) {
        rod.push(x.key);
        x.n--;
        pos += x.U;
      }
      if (!rod.length) {
        const c = left.filter((x) => x.n > 0).sort((a, b) => b.U - a.U)[0];
        rod.push(c.key);
        c.n--;
        pos += c.U;
      }
      rods.push({ parts: rod, used: pos, scrap: R - pos });
    }
    const total = rods.reduce((a, r) => a + r.used, 0);
    return {
      rods,
      R,
      loose,
      use: total / (rods.length * R),
      scrap: rods.reduce((a, r) => a + r.scrap, 0),
    };
  }

  const API = { nestRods, rodSim };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimNest = API;
})(typeof window !== 'undefined' ? window : globalThis);
