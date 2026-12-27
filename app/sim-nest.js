/* Wire Bender planner (sim.js), part: nesting parts on feed rods: the rods of a part sequence and a nested order that uses them up.
   No DOM; also runs in Node and in the planning worker. sim.js re-exports what its callers use. */
(function (root) {
  'use strict';
  /* ---------- parts on rods ----------
   Rod-to-rod pushing makes the wire one long stream with a joint every rod length. A part may not cross a joint, and a
   3D part (head turns) may not start in the last `loose` mm of a rod, where the old rod is only pushed, unless allowed.
   The run decides that before every part (feed-core.js, jointCheck). What it does there is repeated here, so that the
   numbers are the ones it comes to: a part has to end JOINT_MARGIN before the joint, and the joint is cut off with
   JOINT_CUT of the next rod, which is that much shorter then. */
  const JOINT_MARGIN = 1,
    JOINT_CUT = 3;
  /**
   * @typedef {object} RodOptions
   * @property {number} [rodLen] mm of a rod that can be fed
   * @property {number} [loose] mm at a rod's end where it is only pushed
   * @property {boolean} [tail3D] parts with head turns (3D parts) may start there too
   * @property {boolean} [pushed] each rod is pushed on by the next one (the default); false: there is no joint
   * @typedef {object} RodPart
   * @property {number} U mm of wire
   * @property {boolean} [threeD] the head turns
   * @typedef {{key: string, qty: number} & RodPart} RodItem
   */
  /** @param {RodOptions} options */
  function rodRules({ rodLen, loose, tail3D, pushed }) {
    const R = Number(rodLen) || 1000,
      joint = pushed !== false;
    return {
      R,
      loose: loose != null ? Number(loose) : 419,
      tail3D: !!tail3D,
      /** parts end here at the latest */
      end: joint ? R - JOINT_MARGIN : R,
      /** a rod after the first one starts here */
      start: joint ? JOINT_CUT : 0,
    };
  }
  /** @typedef {ReturnType<typeof rodRules>} Rules */
  /**
   * May a 3D part start on a rod that is used up to pos?
   * @param {number} pos
   * @param {Rules} rules
   */
  const starts3D = (pos, { R, loose, tail3D }) => tail3D || R - pos > loose;
  /**
   * Can this part be made from a rod that is used up to pos?
   * @param {RodPart} part
   * @param {number} pos
   * @param {Rules} rules
   */
  const fits = (part, pos, rules) =>
    pos + part.U <= rules.end && (!part.threeD || starts3D(pos, rules));

  /**
   * The rods that these parts take in this order, Infinity when one of them can't be made.
   * @param {RodPart[]} parts
   * @param {RodOptions} [options]
   * @returns {{rods: number, scrap: number, used: number}} scrap: everything of these rods that is not in a part (mm)
   */
  function rodSim(parts, options = {}) {
    if (!parts.length) return { rods: 0, scrap: 0, used: 0 };
    const rules = rodRules(options);
    let pos = 0,
      rods = 1,
      used = 0;
    for (const part of parts) {
      if (!fits(part, pos, rules)) {
        rods++;
        pos = rules.start;
        if (!fits(part, pos, rules)) return { rods: Infinity, scrap: Infinity, used };
      }
      pos += part.U;
      used += part.U;
    }
    return { rods, scrap: rods * rules.R - used, used };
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
  /* Why an order can't be made, '' when it can. alone: its parts that don't fit on a rod after a joint. The first rod has
     no joint in front of it, so one such part (nearly as long as a rod) can still go there. */
  function whyNot(alone, rules) {
    const { R, loose, start, end } = rules,
      [first] = alone;
    if (!first || (alone.length === 1 && first.n === 1 && fits(first, 0, rules))) return '';
    if (alone.some((x) => x.threeD) && !starts3D(start, rules))
      return `A 3D part can't be made from a ${Math.round(R)} mm rod: it has to start before the last ${Math.round(loose)} mm, where the rod is only pushed. Use longer rods, or allow 3D parts from the loose end in the feed monitor settings.`;
    return `A part is longer than the ${Math.floor(end - start)} mm that can be used of each rod.`;
  }
  /* Takes the parts of one rod out of `left`: first the ones it has to begin with, then 3D parts while they may start (before
     the loose end), the longest first, then the 2D parts that fill the rest best. Returns them in cutting order, and where
     the last one ends. */
  function cutRod(left, first, start, rules) {
    const parts = [];
    let end = start;
    const put = (x) => {
      parts.push(x.key);
      x.n--;
      end += x.U;
    };
    const putLongest = (may) => {
      for (;;) {
        const [next] = left
          .filter((x) => x.n > 0 && may(x) && fits(x, end, rules))
          .sort((a, b) => b.U - a.U);
        if (!next) return;
        put(next);
      }
    };
    first.forEach(put);
    putLongest((x) => x.threeD);
    fillRod(left, Math.floor(rules.end - end)).forEach(put);
    /* what still fits when the lengths are not rounded up to whole millimetres */
    putLongest(() => true);
    return { parts, end };
  }
  /**
   * An order that uses the rods up, one rod after the other.
   * @param {RodItem[]} items
   * @param {RodOptions} [options]
   * @returns {{rods: {parts: string[], used: number, scrap: number}[], err?: string, R?: number, loose?: number,
   *   use?: number, scrap?: number}} the rods with their parts in cutting order and what is left at the end of each; use
   *   (0 to 1) and scrap (mm) of all of them together; err: why it can't be done
   */
  function nestRods(items, options = {}) {
    const rules = rodRules(options),
      { R, loose } = rules,
      left = items.map((x) => ({ ...x, n: x.qty })).filter((x) => x.n > 0),
      alone = left.filter((x) => !fits(x, rules.start, rules)),
      err = whyNot(alone, rules),
      rods = [];
    if (err) return { err, rods };
    while (left.some((x) => x.n > 0)) {
      const start = rods.length ? rules.start : 0,
        { parts, end } = cutRod(left, rods.length ? [] : alone, start, rules);
      rods.push({ parts, used: end - start, scrap: R - end });
    }
    const total = rods.reduce((sum, rod) => sum + rod.used, 0);
    return {
      rods,
      R,
      loose,
      use: rods.length ? total / (rods.length * R) : 0,
      scrap: rods.length * R - total,
    };
  }

  const API = { nestRods, rodSim };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimNest = API;
})(typeof window !== 'undefined' ? window : globalThis);
