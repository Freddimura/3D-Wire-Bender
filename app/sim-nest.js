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
      /* fill the rest with 2D parts: bounded knapsack on mm */
      const cap = Math.floor(R - pos),
        two = left.filter((x) => x.n > 0 && !x.threeD);
      if (two.length && cap > 0) {
        const best = new Int32Array(cap + 1).fill(-1),
          from = new Int32Array(cap + 1).fill(-1),
          prev = new Int32Array(cap + 1).fill(-1);
        best[0] = 0;
        const units = [];
        for (const x of two) {
          const u = Math.max(1, Math.ceil(x.U));
          for (let k = 0; k < x.n && k * u <= cap; k++) units.push([x, u]);
        }
        const reach = new Uint8Array(cap + 1);
        reach[0] = 1;
        for (let ui = 0; ui < units.length; ui++) {
          const u = units[ui][1];
          for (let c2 = cap; c2 >= u; c2--)
            if (!reach[c2] && reach[c2 - u]) {
              reach[c2] = 1;
              from[c2] = ui;
              prev[c2] = c2 - u;
            }
        }
        let c2 = cap;
        while (c2 > 0 && !reach[c2]) c2--;
        const pick = [];
        while (c2 > 0 && from[c2] >= 0) {
          pick.push(units[from[c2]][0]);
          c2 = prev[c2];
        }
        pick
          .sort((a, b) => b.U - a.U)
          .forEach((x) => {
            rod.push(x.key);
            x.n--;
            pos += x.U;
          });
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
