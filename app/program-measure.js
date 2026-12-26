/* Wire Bender: Program › Measure (no DOM; also runs in Node for the tests). The operator measures a bent
   part; each bend's correction moves toward the drawing, the springback calibration learns from the bends,
   and a new wire rod gets its own springback factor from one 90° test bend. This file decides those
   numbers and writes the rod's test program (with the piece from program-testpiece.js); program.js draws the
   table and saves the results. */
(function (root) {
  'use strict';
  /* sim.js has the number format and the disc angle of a bend */
  const load = typeof require !== 'undefined' ? require : null;
  const sim = () => root.WBSim || load('./sim.js');
  const { testGcode, testPiece } = root.WBProgramTestPiece || load('./program-testpiece.js');

  /* a typed angle this far from the drawn one is a typo (9 for 90), not springback */
  const MAX_OFF = 30;
  /* each bend keeps this many measurements */
  const MAX_LOG = 12;
  /* from the second measurement on, a correction moves this part of the way, so one odd part doesn't throw
     it off and repeated runs settle on the right value */
  const LATER_GAIN = 0.6;
  /* the rod test: one bend of this angle (°) */
  const ROD_ANGLE = 90;
  /* a rod's measured angle is accepted in this range (°), and its factor is kept within these limits */
  const ROD_MEASURE_RANGE = Object.freeze([20, 160]);
  const ROD_FACTOR_RANGE = Object.freeze([0.4, 2.5]);
  /* below this expected springback (°) a factor would mean nothing */
  const ROD_MIN_SPRINGBACK = 0.05;

  /**
   * @typedef {{pt: number, dn: number, theta: number, step?: unknown,
   *   first: {zcmd: number, zlong: number}}} BendGroup
   * @typedef {{m: number, d: number, t: number}} LogEntry one measurement: angle, error, time
   * @typedef {{sb: {k: number, c: number}, lost: number, minEnd: number, Rc: number}} Tooling
   */

  /**
   * The bend angle from a typed measurement: an inside angle between the legs is turned round.
   * @param {number} measured
   * @param {boolean} inside
   */
  const bendAngle = (measured, inside) => (inside ? 180 - measured : measured);

  /**
   * A typed angle far from the drawn one: a typo, not springback.
   * @param {number} drawn
   * @param {number} angle
   */
  const isTypo = (drawn, angle) => Math.abs(drawn - angle) >= MAX_OFF;

  /**
   * The bends whose measured angle is far from the drawn one (isTypo), by bend number.
   * @param {BendGroup[]} groups
   * @param {Record<string, unknown>} byNumber bend angles by bend number
   * @returns {number[]}
   */
  const typos = (groups, byNumber) =>
    groups
      .filter((g) => {
        const angle = Number(byNumber[g.dn]);
        return angle > 0 && isTypo(g.theta, angle);
      })
      .map((g) => g.dn);

  /**
   * One row of the Measure table: the measured bend angle, its difference from the drawing, the bend's
   * correction, how many runs were measured and how far the last three spread.
   * @param {BendGroup} group
   * @param {number | undefined} measured as typed
   * @param {boolean} inside
   * @param {Record<string, unknown>} corrections the part's corrections by point
   * @param {LogEntry[]} log the bend's earlier measurements
   */
  function bendRow(group, measured, inside, corrections, log) {
    const angle = measured == null ? null : bendAngle(measured, inside),
      last = log.slice(-3).map((x) => x.d);
    return {
      angle,
      diff: angle == null ? null : group.theta - angle,
      correction: +(/** @type {number} */ (corrections[group.pt])) || 0,
      runs: log.length,
      spread: last.length > 1 ? Math.max(...last) - Math.min(...last) : null,
    };
  }

  /**
   * The measured bends the springback calibration learns from: [disc command, bend angle] for each normal
   * (not step-bent) bend measured. The disc command is the one of such a bend with a long leg: beside a short leg the
   * disc starts and stops somewhere else for the same bend.
   * @param {BendGroup[]} groups
   * @param {Record<string, unknown>} byNumber bend angles by bend number
   * @returns {[number, number][]}
   */
  function learnedPairs(groups, byNumber) {
    /** @type {[number, number][]} */
    const out = [];
    for (const g of groups) {
      const v = +(/** @type {number} */ (byNumber[g.dn]));
      if (!(v > 0) || g.step) continue;
      out.push([+g.first.zlong.toFixed(3), +v.toFixed(2)]);
    }
    return out;
  }

  /**
   * The corrections and logs after a measured part: each measured bend's correction moves toward the
   * drawing (all the way the first time, LATER_GAIN after that), less what the new springback already
   * fixes, and the measurement joins its log.
   * @param {BendGroup[]} groups
   * @param {Record<string, number>} measured as typed, by point
   * @param {boolean} inside
   * @param {{corrections: Record<string, unknown>, log: Record<string, LogEntry[]>,
   *   springbackChange: ((theta: number) => number) | null, now: number}} state
   * @returns {{corrections: Record<string, number>, log: Record<string, LogEntry[]>, count: number}}
   */
  function applyMeasurements(groups, measured, inside, state) {
    const corrections = /** @type {Record<string, number>} */ ({ ...state.corrections }),
      log = { ...state.log };
    let count = 0;
    for (const g of groups) {
      const m = measured[g.pt];
      if (m == null) continue;
      const v = bendAngle(m, inside),
        d = g.theta - v,
        prev = log[g.pt] || [],
        gain = prev.length ? LATER_GAIN : 1,
        learned = state.springbackChange && !g.step ? state.springbackChange(g.theta) : 0;
      corrections[g.pt] = +((+corrections[g.pt] || 0) + gain * d - learned).toFixed(2);
      log[g.pt] = [...prev, { m: +v.toFixed(2), d: +d.toFixed(3), t: state.now }].slice(-MAX_LOG);
      count++;
    }
    return { corrections, log, count };
  }

  /**
   * The rod test: one 90° bend with the calibrated springback. Returns the program, the springback the
   * calibration expects, the disc angle and why the machine can't make the bend ('' when it can).
   * @param {any} profile the machine/CAM profile
   * @param {{mat: string, d: number, T: Tooling & {[k: string]: any}}} rod the wire and its tooling, without a rod factor
   */
  function rodTest(profile, rod) {
    const S = sim(),
      fx = S.fx,
      { T, d, mat } = rod,
      springback = (ROD_ANGLE * T.sb.k) / 100 + T.sb.c,
      disc = S.discFor(ROD_ANGLE + springback, T, profile),
      piece = testPiece({ ...profile, rod: null }, d, mat, disc),
      wire = `D${fx(d)} mm ${mat}`;
    const gcode = piece.problem
      ? ''
      : testGcode(profile, {
          title: `Rod test bend: ${wire}, 90 deg with the calibrated springback (${fx(T.sb.k, 2)} % + ${fx(T.sb.c, 2)} deg), disc ${fx(disc, 2)} deg`,
          loading: `New rod: load ${wire} wire, tip flush with the nozzle. Then press Resume.`,
          pieces: [
            {
              name: 'test bend',
              piece,
              cut: 'Cut the test piece off at the nozzle, measure the bend angle and enter it under Program > Measure > New wire rod. Then press Resume.',
            },
          ],
        });
    return { gcode, springback, disc, problem: piece.problem };
  }

  /**
   * The rod's springback factor from the test bend: the disc went to 90° + the expected springback and the
   * wire kept the measured angle, so it sprang back 90° + expected − measured.
   * @param {number} measured the test bend's angle (°)
   * @param {number} expected the springback the calibration expects at 90° (°)
   * @returns {{error: 'measure' | 'tooSmall'} | {factor: number, actual: number}}
   */
  function rodFactor(measured, expected) {
    if (!(measured > ROD_MEASURE_RANGE[0] && measured < ROD_MEASURE_RANGE[1]))
      return { error: 'measure' };
    const actual = expected + (ROD_ANGLE - measured);
    if (!(expected > ROD_MIN_SPRINGBACK)) return { error: 'tooSmall' };
    const factor = Math.max(ROD_FACTOR_RANGE[0], Math.min(ROD_FACTOR_RANGE[1], actual / expected));
    return { factor, actual };
  }

  /**
   * The rod test program's file name.
   * @param {number} wireD
   * @param {string} material
   */
  const rodProgramName = (wireD, material) =>
    `rod-test-${sim().fx(wireD)}-${material.replace(/\W+/g, '_')}.nc`;

  const API = {
    MAX_OFF,
    MAX_LOG,
    LATER_GAIN,
    bendAngle,
    isTypo,
    typos,
    bendRow,
    learnedPairs,
    applyMeasurements,
    rodTest,
    rodFactor,
    rodProgramName,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBProgramMeasure = API;
})(typeof window !== 'undefined' ? window : globalThis);
