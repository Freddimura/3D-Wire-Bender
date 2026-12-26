/* Wire Bender planner (sim.js), part: how good a plan is, and which of two is better. Collisions, close calls and the
   closest approach come from the plan's move results (sim-result.js), which know a move's exact closest approach only
   when something asks for it: that takes a simulation of the move. So everything in here asks for as little as settles
   the question, with the same outcome as comparing the exact numbers.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';

  /* a value of an object that is worked out when it is first read */
  function later(o, key, work) {
    const rest = { enumerable: true, configurable: true },
      keep = (value) => Object.defineProperty(o, key, { value, writable: true, ...rest });
    Object.defineProperty(o, key, { get: () => (keep(work()), o[key]), set: keep, ...rest });
  }

  /* ---------------- the closest approach ---------------- */
  /**
   * The smallest of these results' closest approaches, or cap when that is smaller. A result that clears the smallest so
   * far can't lower it, so its own exact value isn't needed.
   * @param {any[]} results move results
   * @param {number} cap (mm)
   * @returns {number}
   */
  function leastOf(results, cap) {
    for (const level of [1, 4, 16, 64, cap]) {
      const from = Math.min(level, cap);
      let least = from;
      for (const r of results) if (!r.clears(least)) least = Math.min(least, r.min);
      if (least < from || level >= cap) return least;
    }
    return cap;
  }
  /** The closest approach of a plan's moves, or cap when that is smaller. */
  const closest = (plan, cap) =>
    leastOf(
      plan.moves.map((m) => m.res),
      cap,
    );
  /** Is the first candidate's closest approach (rs: its move results) larger than the second's? */
  const roomier = (a, b) => leastOf(a.rs, Infinity) > leastOf(b.rs, Infinity);
  /**
   * Is a candidate for a bend better than the pick so far? No hit first (into: the move that hits), then a later first
   * hit (hitAt), then more clearance when the pick has less than the margin.
   * @param {any} cand
   * @param {any} pick null: none so far
   * @param {number} margin (mm)
   * @returns {boolean}
   */
  function better(cand, pick, margin) {
    if (!pick || !cand.into !== !pick.into) return !pick || !cand.into;
    if (cand.into)
      return cand.hitAt > pick.hitAt || (cand.hitAt === pick.hitAt && roomier(cand, pick));
    return leastOf(pick.rs, margin) < margin && roomier(cand, pick);
  }

  /* clearance beyond this is as good as any: 3× the margin, at least 1 mm */
  const enough = (P) => Math.max(1, P.margin * 3);
  /** No problems and full clearance. */
  function isClean(plan, P) {
    const full = enough(P) - 1e-6;
    return !hasTrouble(plan) && plan.moves.every((m) => m.res.clears(full));
  }
  const hasTrouble = (plan) => plan.coll > 0 || plan.warn > 0 || plan.errors.length > 0;

  /* ---------------- scores: lower is better ---------------- */
  /**
   * Is plan a better than plan b? Errors count first, then collisions, then close calls; the closest approach only
   * between equals.
   * @param {any} a
   * @param {any} b
   * @param {boolean} exactly false: equals stay equal
   * @returns {boolean}
   */
  function scoresBelow(a, b, exactly) {
    const points = (r) => r.errors.length * 1e9 + r.coll * 1e6 + r.warn * 1e3,
      pa = points(a),
      pb = points(b);
    if (Math.abs(pa - pb) > 2) return pa < pb;
    if (!exactly) return false;
    return pa - closest(a, 999) / 1000 < pb - closest(b, 999) / 1000;
  }
  /**
   * The whole-part score: errors, then colliding moves (a later first hit is better), then close calls, then clearance up
   * to 3× the margin (4 s of cycle time per mm), then cycle time.
   * @param {any} job the plan's inputs (sim-plan.js planJob)
   * @param {any} plan
   * @returns {number}
   */
  function fullScore(job, plan) {
    return scoreWith(job, plan, closest(plan, enough(job.P)));
  }
  /**
   * Is the whole-part score below the limit? Where even full clearance would not do, the closest approach isn't needed.
   */
  function beats(job, plan, limit) {
    return scoreWith(job, plan, enough(job.P)) < limit + 1e-3 && fullScore(job, plan) < limit;
  }
  function scoreWith(job, plan, clearance) {
    const bends = Math.max(1, plan.bends.length);
    let firstHit = Infinity;
    if (plan.coll)
      for (const m of plan.moves)
        if (m.res.hit && m.bend != null) firstHit = Math.min(firstHit, m.bend);
    return (
      plan.errors.length * 1e9 +
      plan.coll * 1e6 -
      (plan.coll && isFinite(firstHit) ? (firstHit / (bends + 2)) * 9e5 : 0) +
      plan.warn * 1e3 +
      (cutsCritical(job, plan.rev) ? 200 : 0) -
      4 * clearance +
      (plan.time || 0)
    );
  }
  /** The leg cut off the rod is the least accurate one (shear position): keep it off the critical lengths. */
  function cutsCritical(job, rev) {
    const legs = job.opt.critLegs;
    if (!legs || !legs.length) return false;
    const last = (job.part.pts || []).length - 1;
    return legs.includes(rev ? 0 : last - 1);
  }

  /* ---------------- what a plan tells about itself ---------------- */
  /** How many moves hit (coll), and how many come too close or couldn't be checked to the end (warn). */
  function countTrouble(P, plan) {
    for (const { res: r } of plan.moves) {
      if (r.hit) plan.coll++;
      else if (!r.clears(P.margin)) plan.warn++;
      if (r.capped) plan.warn++;
    }
  }
  /* the results a bend's closest approach comes from: the moves tried for it, and the ones they were run together as */
  /** @type {WeakMap<object, any[]>} */
  const TRIED = new WeakMap();
  const noteTried = (bend, results) => TRIED.set(bend, results);
  /** A bend's closest approach, now. */
  function bendMin(bend) {
    const results = TRIED.get(bend);
    if (results) {
      bend.min = leastOf(results, Infinity);
      TRIED.delete(bend);
    }
    return bend.min;
  }
  /**
   * The chosen plan's closest approach (minC) and its move (minAt). A move's own result and a bend's closest approach are
   * worked out when something asks for them; a recorded plan has them all, for the page.
   * @param {any} plan
   * @param {boolean} recorded
   */
  function settle(plan, recorded) {
    if (recorded) for (const m of plan.moves) m.res = m.res.settle();
    const least = closest(plan, Infinity),
      isIt = (m) => !m.res.clears(least + 1e-6) && m.res.min === least,
      at = least < Infinity ? plan.moves.findIndex(isIt) : -1;
    if (at >= 0) {
      plan.minC = least;
      plan.minAt = at;
    }
    for (const bend of plan.bends)
      if (recorded) bendMin(bend);
      else if (TRIED.has(bend)) later(bend, 'min', () => leastOf(TRIED.get(bend), Infinity));
  }

  const API = {
    beats,
    bendMin,
    better,
    closest,
    countTrouble,
    cutsCritical,
    fullScore,
    hasTrouble,
    isClean,
    later,
    leastOf,
    noteTried,
    roomier,
    scoresBelow,
    settle,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimScore = API;
})(typeof window !== 'undefined' ? window : globalThis);
