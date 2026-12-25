/* Wire Bender: Program's hardware insights (no DOM; also runs in Node for the tests). Each planned part is
   recorded with what the wire hits; the panel shows which machine parts get in the way most, and "Try
   machine changes" plans the recent parts again on changed machines (a longer nozzle nose, a smaller pin circle; on
   the simple machine model also a slimmer cone and lower tower decks) and counts the parts each change makes clean.

   Stored under wirecam.hwstats: {parts: {<sig>: record}, last: the last "Try machine changes" run | null}.
   program.js plans the parts, stores the statistics and draws the panel. */
(function (root) {
  'use strict';

  /* the statistics keep this many recent parts */
  const MAX_PARTS_KEPT = 30;
  /* "Try machine changes" plans this many recent parts */
  const MAX_PARTS_TRIED = 20;
  /* the panel lists this many machine parts the wire hits */
  const MAX_HIT_ROWS = 8;
  /* what lies behind this X (mm from the nozzle face) moves back when the nose gets longer */
  const NOSE_X = -20;
  /* the id of the machine as it is */
  const CURRENT = 'now';

  /* machine variants: what lies behind X −20 moves back (longer nozzle nose and carriage), a slimmer holder
     flange, a smaller pin circle, lower tower decks */
  const VARIANTS = Object.freeze([
    { id: CURRENT, label: 'The machine as it is' },
    { id: 'n10', label: 'Nozzle nose 10 mm longer', nose: 10 },
    { id: 'n20', label: 'Nozzle nose 20 mm longer', nose: 20 },
    { id: 'n30', label: 'Nozzle nose 30 mm longer', nose: 30 },
    { id: 'f40', label: 'Slimmer cone nose: Ø40 at the head plate instead of Ø58', flange: 40 },
    { id: 'f32', label: 'Cone nose Ø32 at the head plate', flange: 32 },
    { id: 'p20', label: 'Pin circle R 20 instead of R 25', pinR: 20 },
    { id: 'n20f40', label: 'Nose 20 mm longer + cone Ø40', nose: 20, flange: 40 },
    { id: 't10', label: 'Tower decks 10 mm lower', tower: 10 },
  ]);

  /**
   * @typedef {{id: string, label: string, nose?: number, flange?: number, pinR?: number, tower?: number}} Variant
   * @typedef {{c: number, w: number, g?: unknown, gen: boolean}} HitCount c parts hit, w parts close
   * @typedef {{sig: string, name: string, t: number, part: object, coll: number, warn: number, err: number,
   *   hits: Record<string, HitCount>}} PartRecord
   * @typedef {{ok: boolean, hit: string | null, err: unknown}} PartResult
   * @typedef {{id: string, label: string, clean: number, parts: Record<string, PartResult>}} VariantResult
   * @typedef {{t: number, n: number, names: Record<string, string>, res: VariantResult[]}} LastRun
   * @typedef {{parts: Record<string, PartRecord>, last: LastRun | null}} Stats
   */

  /** @returns {Stats} */
  const emptyStats = () => ({ parts: {}, last: null });

  /**
   * The stored statistics, or empty ones when they are missing or damaged.
   * @param {unknown} saved the parsed wirecam.hwstats value
   * @returns {Stats}
   */
  const cleanStats = (saved) =>
    saved && /** @type {any} */ (saved).parts ? /** @type {Stats} */ (saved) : emptyStats();

  /**
   * A short signature of the part's shape, wire and material (FNV-1a of the rounded points).
   * @param {{wireD?: unknown, material?: unknown, pts: {x: unknown, y: unknown, z: unknown, r?: unknown}[]}} part
   * @returns {string}
   */
  function partSignature(part) {
    const text = JSON.stringify([
      part.wireD,
      part.material,
      part.pts.map((q) => [
        +(+(/** @type {number} */ (q.x))).toFixed(2),
        +(+(/** @type {number} */ (q.y))).toFixed(2),
        +(+(/** @type {number} */ (q.z))).toFixed(2),
        +(+(/** @type {number} */ (q.r)) || 0).toFixed(2),
      ]),
    ]);
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  /**
   * What the wire hits in a plan, per machine part: moves into it (c) and moves closer than the margin (w).
   * @param {{res?: {prim?: {n: string, g?: unknown, gen?: unknown}, min: number}}[]} moves
   * @param {number} margin
   * @returns {Record<string, HitCount>}
   */
  function hitsOf(moves, margin) {
    /** @type {Record<string, HitCount>} */
    const hits = {};
    for (const m of moves) {
      const prim = m.res && m.res.prim;
      if (!prim || !m.res || m.res.min >= margin) continue;
      const name = prim.n;
      const h = hits[name] || (hits[name] = { c: 0, w: 0, g: prim.g, gen: !!prim.gen });
      if (m.res.min < 0) h.c++;
      else h.w++;
    }
    return hits;
  }

  /**
   * Records a planned part (parts under three points are not kept): the statistics after it, the newest
   * MAX_PARTS_KEPT parts. Changes and returns stats.
   * @param {Stats} stats
   * @param {any} part
   * @param {any} plan the plan (moves, coll, warn, errors)
   * @param {number} margin the clearance margin (mm)
   * @param {number} now
   * @returns {Stats | null} null when nothing was recorded
   */
  function recordPart(stats, part, plan, margin, now) {
    if (!part || !part.pts || part.pts.length < 3 || !plan || !plan.moves) return null;
    const sig = partSignature(part);
    stats.parts[sig] = {
      sig,
      name: part.name || 'Part',
      t: now,
      part: {
        name: part.name,
        material: part.material,
        wireD: part.wireD,
        pts: part.pts.map((/** @type {any} */ q) => ({ x: +q.x, y: +q.y, z: +q.z, r: +q.r || 0 })),
        ...(part.corr ? { corr: part.corr } : {}),
      },
      coll: plan.coll,
      warn: plan.warn,
      err: plan.errors.length,
      hits: hitsOf(plan.moves, margin),
    };
    const keep = recentParts(stats, MAX_PARTS_KEPT);
    stats.parts = {};
    keep.forEach((q) => (stats.parts[q.sig] = q));
    return stats;
  }

  /**
   * The recorded parts, newest first.
   * @param {Stats} stats
   * @param {number} [max]
   * @returns {PartRecord[]}
   */
  const recentParts = (stats, max = Infinity) =>
    Object.values(stats.parts)
      .sort((a, b) => b.t - a.t)
      .slice(0, max);

  /**
   * The machine model with a variant's changes (a deep copy; the base is not changed).
   * @param {any[]} base the collision model's primitives (box: min/max, cyl: ax/lo/hi/c/r)
   * @param {Variant} variant
   * @returns {any[]}
   */
  function variantModel(base, variant) {
    const out = base.map((q) => JSON.parse(JSON.stringify(q)));
    for (const q of out) {
      if (variant.nose) moveBack(q, variant.nose);
      if (
        variant.flange &&
        q.t === 'cyl' &&
        +q.ax === 0 &&
        /BH-02|nozzle holder/i.test(q.n) &&
        q.r > variant.flange / 2
      )
        q.r = variant.flange / 2;
      if (variant.tower && /BH-21|tower cover/i.test(q.n)) {
        if (q.t === 'box') q.max[2] -= variant.tower;
        else q.hi -= variant.tower;
      }
    }
    return out;
  }

  /**
   * A longer nose: what lies behind NOSE_X moves back, and what reaches across it gets longer, so no gap opens in a part
   * that is made of many boxes.
   * @param {any} q
   * @param {number} nose mm
   */
  function moveBack(q, nose) {
    /** @param {number} x */
    const back = (x) => (x <= NOSE_X ? x - nose : x);
    if (q.t === 'box') {
      q.min[0] = back(q.min[0]);
      q.max[0] = back(q.max[0]);
    } else if (q.t === 'cyl') {
      if (+q.ax === 0) {
        q.lo = back(q.lo);
        q.hi = back(q.hi);
      } else if (q.c[0] + q.r <= NOSE_X) q.c[0] -= nose;
    }
  }

  /* what a variant can change in the model */
  const MODEL_CHANGES = /** @type {const} */ (['nose', 'flange', 'tower']);
  /** @param {Variant} variant */
  const changesModel = (variant) => MODEL_CHANGES.some((key) => !!variant[key]);

  /**
   * The variants that change something on this machine: a pin circle smaller than its own, and in the model only what it
   * has (the v5 machine has no cone and no tower).
   * @param {number} pinR the machine's pin circle radius
   * @param {any[]} base the collision model's shapes
   * @returns {Variant[]}
   */
  function variantsToTry(pinR, base) {
    const before = base.map((q) => JSON.stringify(q));
    /** @param {Variant} variant */
    const differs = (variant) =>
      variantModel(base, variant).some((q, i) => JSON.stringify(q) !== before[i]);
    return VARIANTS.filter(
      (v) =>
        (!v.pinR || v.pinR < pinR - 0.5) &&
        MODEL_CHANGES.every(
          (key) => !v[key] || differs({ id: v.id, label: v.label, [key]: v[key] }),
        ),
    );
  }

  /**
   * A part's result on a variant: clean, or what it hit, or its first error.
   * @param {any} plan the plan, null when it failed or was cancelled
   * @returns {PartResult}
   */
  function partResult(plan) {
    return {
      ok: !!plan && !plan.coll && !plan.errors.length,
      hit: plan && plan.hit ? plan.hit.prim : null,
      err: plan && plan.errors.length ? plan.errors[0] : null,
    };
  }

  /**
   * The best change and what it says: the variant (other than the machine as it is) with the most clean
   * parts, when it beats the machine as it is.
   * @param {VariantResult[]} results
   * @param {number} partCount
   * @returns {{base: number, best: VariantResult | null, notice: string, summary: string}}
   */
  function bestChange(results, partCount) {
    const now = results.find((x) => x.id === CURRENT);
    const base = now ? now.clean : 0;
    const best =
      results.filter((x) => x.id !== CURRENT).sort((a, b) => b.clean - a.clean)[0] || null;
    const better = !!best && best.clean > base;
    return {
      base,
      best: better ? best : null,
      notice: better
        ? `${best.label}: ${best.clean} of ${partCount} parts clean`
        : 'No change beats the machine as it is',
      summary: better
        ? `${best.label}: ${best.clean} of ${partCount} parts bend without collisions (now ${base}).`
        : `No change here beats the machine as it is (${base} of ${partCount} clean).`,
    };
  }

  /**
   * The panel's summary of the recorded parts: how many bend clean, and the machine parts the wire hits
   * most (parts hit, then parts close).
   * @param {PartRecord[]} parts
   * @param {(name: string) => string} partName a machine part as messages name it (sim-model.js)
   * @returns {{n: number, clean: number, rows: [string, {c: number, w: number, gen: boolean}][]}}
   */
  function hitSummary(parts, partName) {
    /** @type {Record<string, {c: number, w: number, gen: boolean}>} */
    const agg = {};
    for (const q of parts) {
      /* two shapes with the same name count once for a part */
      /** @type {Record<string, HitCount>} */
      const hits = {};
      for (const [name, h] of Object.entries(q.hits)) {
        const k = partName(name),
          sum = hits[k] || (hits[k] = { c: 0, w: 0, gen: h.gen });
        sum.c += h.c;
        sum.w += h.w;
      }
      for (const [k, h] of Object.entries(hits)) {
        const a = agg[k] || (agg[k] = { c: 0, w: 0, gen: h.gen });
        if (h.c) a.c++;
        else if (h.w) a.w++;
      }
    }
    const rows = Object.entries(agg)
      .sort((a, b) => b[1].c - a[1].c || b[1].w - a[1].w)
      .slice(0, MAX_HIT_ROWS);
    return { n: parts.length, clean: parts.filter((q) => !q.coll && !q.err).length, rows };
  }

  /**
   * The rows of the last run's table: each change, its clean parts, the change against the machine as it
   * is, whether it is the best, the parts it fixes and how many it breaks.
   * @param {LastRun} last
   */
  function changeRows(last) {
    const now = last.res.find((y) => y.id === CURRENT);
    const base = (now || { clean: 0 }).clean || 0,
      best = Math.max(...last.res.map((x) => x.clean));
    /** @param {string} sig */
    const okNow = (sig) => !!((now || { parts: {} }).parts[sig] || { ok: false }).ok;
    return last.res.map((x) => {
      const entries = Object.entries(x.parts);
      return {
        id: x.id,
        label: x.label,
        current: x.id === CURRENT,
        clean: x.clean,
        delta: x.clean - base,
        best: x.id !== CURRENT && x.clean === best && best > base,
        fixed: entries.filter(([s, v]) => v.ok && !okNow(s)).map(([s]) => last.names[s] || 'part'),
        broke: entries.filter(([s, v]) => !v.ok && okNow(s)).length,
      };
    });
  }

  const API = {
    MAX_PARTS_KEPT,
    MAX_PARTS_TRIED,
    CURRENT,
    VARIANTS,
    emptyStats,
    cleanStats,
    partSignature,
    hitsOf,
    recordPart,
    recentParts,
    variantModel,
    changesModel,
    variantsToTry,
    partResult,
    bestChange,
    hitSummary,
    changeRows,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBProgramInsights = API;
})(typeof window !== 'undefined' ? window : globalThis);
