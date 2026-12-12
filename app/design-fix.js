/* Wire Bender: the decisions of Design's geometry helper, without the page (no DOM; also runs in Node for the
   tests). When the part hits the machine, findProblem() works out which dimensions of the drawing may change to
   clear it and how far (within the part's tolerances), and the *Name / *Text functions say a change in words.
   design.js runs the search (it simulates each candidate through Program) and draws the result.

   A part's tolerances: part.tol = {len: 'free' | ±mm | 0, ang: ±°, roll: ±°, rad: bool, locks: bool,
   crit: {key: true}}; crit holds the dimensions the operator marked critical (dimensionKey). */
(function (root) {
  'use strict';
  /* design-core.js loads three.js, which the type check must not read: hence the require through a variable */
  const load = typeof require !== 'undefined' ? require : null;
  const core = root.WBDesignCore || load('./design-core.js');
  const { fmt, EPS } = core;

  /* what may change when nothing is set on the part */
  const TOLERANCE_DEFAULTS = Object.freeze({
    len: 'free',
    ang: 2,
    roll: 0,
    rad: false,
    locks: false,
  });
  /* the most dimensions one problem offers to change */
  const MAX_DIMENSIONS = 5;
  /* the most bends (angle, plane, radius) one problem offers to change */
  const MAX_BENDS = 4;
  /* a straight is kept this much longer than the machine's shortest feed */
  const LENGTH_MARGIN = 0.05;

  /**
   * The part's tolerances with the defaults filled in (a fresh copy: changing it does not change the part).
   * @param {{tol?: any}} part
   */
  const toleranceOf = (part) => ({
    ...TOLERANCE_DEFAULTS,
    ...(part.tol || {}),
    crit: { ...((part.tol || {}).crit || {}) },
  });

  /**
   * The key of a dimension in part.tol.crit: a straight by the ids of its two points, a bend by its point's id.
   * @param {{k: string}[]} pts bend points with ids
   * @param {string} type 'len', 'ang', 'roll' or 'rad'
   * @param {number} i the straight's first point or the bend's point
   */
  const dimensionKey = (pts, type, i) =>
    type === 'len' ? `len:${pts[i].k}-${pts[i + 1].k}` : `${type}:${pts[i].k}`;

  /**
   * Which straight of the drawing touches the machine, from the contact's distance along the wire.
   * @param {any} C the live check (design-core.js compute())
   * @param {number} dev distance along the wire (mm)
   * @param {boolean} rev the part is bent from its far end
   */
  function segmentAt(C, dev, rev) {
    const n = C.n,
      ord = [...Array(n - 1).keys()];
    if (rev) ord.reverse();
    let pos = 0;
    for (let j = 0; j < ord.length; j++) {
      const i = ord[j],
        L = Math.max(0, C.S[i].straight);
      if (dev <= pos + L + 1e-6) return i;
      pos += L;
      const k = rev ? i : i + 1;
      if (k > 0 && k < n - 1) {
        const v = C.V[k],
          arc = v.theta > EPS ? v.r * v.theta : 0;
        if (dev <= pos + arc) return dev - pos < arc / 2 || j === ord.length - 1 ? i : ord[j + 1];
        pos += arc;
      }
    }
    return ord[ord.length - 1];
  }

  /**
   * The range one dimension may take, or null when the tolerances keep it.
   * @param {string} type
   * @param {number} i
   * @param {{C: any, M: any, pts: any[], tol: any, rows: {L: number, A: number, R: number}[]}} ctx
   */
  function dimensionRange(type, i, ctx) {
    const { C, M, tol, rows } = ctx;
    const n = C.n;
    if (type === 'len') {
      if (tol.len === 0 || C.S[i].cont) return null;
      const end = i === 0 || i === n - 2,
        Lmin = (end ? M.minEnd : M.minFeed) + C.V[i].t + C.V[i + 1].t + LENGTH_MARGIN,
        L0 = C.S[i].len,
        lim = tol.len === 'free' ? Infinity : +tol.len;
      return {
        v0: L0,
        lo: Math.max(Math.min(L0, Lmin), L0 - lim),
        hi: L0 + Math.min(lim, Math.max(20, L0 * 0.6)),
        unit: 'mm',
      };
    }
    if (type === 'ang') {
      if (!(tol.ang > 0)) return null;
      const a0 = rows[i].A;
      return { v0: a0, lo: a0 - tol.ang, hi: a0 + tol.ang, unit: '°' };
    }
    if (type === 'roll') {
      if (!(tol.roll > 0)) return null;
      const r0 = rows[i].R || 0;
      return { v0: r0, lo: r0 - tol.roll, hi: r0 + tol.roll, unit: '°' };
    }
    if (!tol.rad) return null;
    const r0 = +ctx.pts[i].r || M.defR;
    return { v0: r0, lo: M.defR, hi: Math.max(r0 * 3, M.defR * 6), unit: 'mm' };
  }

  /**
   * Where a simulated part fails: the bend being made (pb), what it hits and which straight touches it (seg), or
   * the error that stops it.
   * @param {any} result
   * @param {any} C
   * @param {boolean} rev
   */
  function problemAt(result, C, rev) {
    const hit = result.hit,
      o = /** @type {any} */ ({ rev, res: result, dims: [], skipped: [] });
    if (hit) {
      o.pb = hit.pt;
      o.dn = hit.dn;
      o.prim = hit.prim;
      o.tool = hit.tool;
      o.kind = hit.kind;
      o.seg = hit.dev != null ? segmentAt(C, hit.dev, rev) : null;
    } else {
      const e = result.errAt || {};
      o.pb = e.pt;
      o.dn = e.dn;
      o.err = result.errors[0];
      o.tool = true;
    }
    return o;
  }

  /**
   * The bends that set where the swinging part goes: the bend being made and the ones between it and the straight
   * that hits.
   * @param {{pb?: number, seg?: number, rev: boolean}} o
   */
  function bendsNear(o) {
    const bends = [];
    if (o.pb == null) return bends;
    bends.push(o.pb);
    if (o.seg == null) return bends;
    if (!o.rev) for (let k = o.seg + 1; k < o.pb; k++) bends.push(k);
    else for (let k = o.pb + 1; k <= o.seg; k++) bends.push(k);
    return bends;
  }

  /**
   * Where a simulated part fails, and which dimensions near the problem may change to clear it.
   * @param {any} result the simulation (Program's check): {rev, hit, errAt, errors}
   * @param {{C: any, M: any, pts: any[], tol: any, rows: {L: number, A: number, R: number}[],
   *   isCritical: (type: string, i: number) => boolean}} ctx the live check, the machine limits, the bend points,
   *   the tolerances (toleranceOf), the length/angle/roll rows, and whether a dimension is kept
   * @returns {any} {rev, res, pb, dn, prim, tool, kind, seg, err, dims: [{t, i, why, v0, lo, hi, unit}],
   *   skipped: [{t, i}]}
   */
  function findProblem(result, ctx) {
    const { C } = ctx;
    const n = C.n,
      rev = !!result.rev,
      o = problemAt(result, C, rev);
    const isBend = (k) => k > 0 && k < n - 1 && C.V[k] && C.V[k].theta > EPS;
    const add = (type, i, why) => {
      if (i == null || i < 0) return;
      if (type === 'len' && i > n - 2) return;
      if (type !== 'len' && !isBend(i)) return;
      if (o.dims.some((d) => d.t === type && d.i === i)) return;
      if (ctx.isCritical(type, i)) {
        o.skipped.push({ t: type, i });
        return;
      }
      const range = dimensionRange(type, i, ctx);
      if (range) o.dims.push({ t: type, i, why, ...range });
    };
    if (o.tool && o.pb != null) add('len', rev ? o.pb : o.pb - 1, 'room');
    if (o.seg != null) {
      add('len', o.seg, 'hit');
      if (o.pb != null) {
        if (!rev)
          for (let i = o.seg + 1; i < o.pb && o.dims.length < MAX_DIMENSIONS; i++)
            add('len', i, 'between');
        else
          for (let i = o.seg - 1; i >= o.pb && o.dims.length < MAX_DIMENSIONS; i--)
            add('len', i, 'between');
      }
    }
    if (o.pb != null && !o.dims.some((d) => d.t === 'len'))
      add('len', rev ? o.pb : o.pb - 1, 'room');
    for (const k of bendsNear(o).slice(0, MAX_BENDS)) {
      add('ang', k, 'bend');
      add('roll', k, 'bend');
      add('rad', k, 'bend');
    }
    return o;
  }

  /**
   * A straight in words.
   * @param {number} i
   * @param {number} n points in the part
   */
  const segmentName = (i, n) =>
    i === 0
      ? 'the lead-in (0–1)'
      : i === n - 2
        ? `the tail (${n - 2}–${n - 1})`
        : `straight ${i}–${i + 1}`;

  /**
   * A dimension in words.
   * @param {{t: string, i: number}} d
   * @param {number} n
   */
  const dimensionName = (d, n) =>
    d.t === 'len'
      ? segmentName(d.i, n)
      : d.t === 'ang'
        ? `the angle at point ${d.i}`
        : d.t === 'roll'
          ? `the bend plane at point ${d.i}`
          : `the radius at point ${d.i}`;

  /**
   * One change in words.
   * @param {{d: any, v: number}} c the dimension and its new value
   * @param {number} n
   * @param {{defR: number}} M
   */
  function changeText(c, n, M) {
    const d = c.d;
    if (d.t === 'len')
      return `${c.v < d.v0 ? 'Shorten' : 'Lengthen'} ${segmentName(d.i, n)} from ${fmt(d.v0, 1)} to ${fmt(c.v, 1)} mm`;
    if (d.t === 'ang')
      return `Bend at point ${d.i}: ${fmt(Math.abs(d.v0), 1)}° → ${fmt(Math.abs(c.v), 1)}°`;
    if (d.t === 'roll')
      return `Roll the bend plane at point ${d.i} by ${c.v - d.v0 > 0 ? '+' : ''}${fmt(c.v - d.v0, 1)}°`;
    return `Bend at point ${d.i}: radius R ${fmt(d.v0, 1)} → R ${fmt(c.v, 1)}${c.v > M.defR + 0.01 ? ' (step bent)' : ''}`;
  }

  /**
   * A suggested fix in words: its changes, or a split.
   * @param {{split?: number, chs?: any[]}} fix
   * @param {number} n
   * @param {{defR: number}} M
   */
  const fixText = (fix, n, M) =>
    fix.split
      ? `Split at ${segmentName(fix.split, n)} into two parts`
      : (fix.chs || []).map((c) => changeText(c, n, M)).join(' and ');

  const API = {
    TOLERANCE_DEFAULTS,
    toleranceOf,
    dimensionKey,
    segmentAt,
    findProblem,
    segmentName,
    dimensionName,
    changeText,
    fixText,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBDesignFix = API;
})(typeof window !== 'undefined' ? window : globalThis);
