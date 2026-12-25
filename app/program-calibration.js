/* Wire Bender: the springback calibration wizard's decisions (no DOM; also runs in Node for the tests).
   The wizard bends one L-shaped test piece per disc angle, the operator measures them, and the fit becomes
   the springback correction for that wire size and material. This file picks the angles, writes the test
   program (G-code, with the pieces from program-testpiece.js), turns the measurements into bends and keeps the
   stored bends within their limit. program.js draws the wizard's steps and saves the result. */
(function (root) {
  'use strict';
  /* sim.js has the tooling and the number format */
  const load = typeof require !== 'undefined' ? require : null;
  const sim = () => root.WBSim || load('./sim.js');
  const { testGcode, testPiece } = root.WBProgramTestPiece || load('./program-testpiece.js');

  const WIZARD_STEPS = Object.freeze(['Choose', 'Bend test pieces', 'Measure', 'Result']);
  /* angles used when the plan suggests none */
  const DEFAULT_ANGLES = '20, 45, 90, 120';
  /* at most this many test pieces in one program */
  const MAX_PIECES = 10;
  /* a calibration keeps this many measured bends (the newest) */
  const MAX_BENDS = 120;
  /* bends flatter than this (°) are not counted as used angles */
  const MIN_USED_ANGLE = 2;
  /* what a wire that isn't calibrated is bent with, by the source of its springback (sim.js) */
  const UNCALIBRATED = Object.freeze({
    model: 'the fit to your other wires of this material',
    material: 'a per-material value',
    physics: 'a value calculated from material data',
    preset: 'a starting guess',
    none: 'no correction',
  });

  /**
   * @typedef {{x: number, y: number, z: number}} Point
   * @typedef {{disc: number, problem: string, plan: any, wire: number}} TestPiece see program-testpiece.js
   */

  /**
   * The bend angles (°) at a part's inner points, from the directions of the straights either side.
   * @param {Point[]} pts
   * @returns {number[]}
   */
  function bendAngles(pts) {
    const out = [];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = [pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z],
        b = [pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y, pts[i + 1].z - pts[i].z],
        la = Math.hypot(...a),
        lb = Math.hypot(...b);
      if (la > 1e-6 && lb > 1e-6)
        out.push(
          (Math.acos(
            Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / la / lb)),
          ) *
            180) /
            Math.PI,
        );
    }
    return out;
  }

  /**
   * The bend angles this wire is used for: the open part (its wire defaults to 2 mm) plus the library parts
   * of the same wire and material.
   * @param {number} wireD
   * @param {string} material
   * @param {{wireD?: unknown, material?: string, pts?: Point[]}} current the open part
   * @param {any[]} library
   * @returns {number[]}
   */
  function usedAngles(wireD, material, current, library) {
    const out = [];
    if (
      Math.abs((Number(current.wireD) || 2) - wireD) < 1e-6 &&
      (current.material || '') === material
    )
      out.push(...bendAngles(current.pts || []));
    for (const q of library)
      if (
        q &&
        Array.isArray(q.pts) &&
        Math.abs((+q.wireD || 0) - wireD) < 1e-6 &&
        (q.material || '') === material
      )
        out.push(...bendAngles(q.pts));
    return out.filter((a) => a > MIN_USED_ANGLE);
  }

  /**
   * The disc angles of the test pieces, from the typed list: positive, with 5° and 10° when asked, sorted, without
   * repeats.
   * @param {string} text angles separated by commas, semicolons or spaces
   * @param {boolean} small add 5° and 10°
   * @returns {number[]}
   */
  function testAngles(text, small) {
    const a = text
      .split(/[,;\s]+/)
      .map(Number)
      .filter((v) => v > 0 && v < Infinity);
    if (small) a.unshift(5, 10);
    return [...new Set(a)].sort((x, y) => x - y);
  }

  /**
   * What the test program makes of the wizard's choice: the pieces in its order, their disc angles and the wire they
   * take (mm). Angles that can't be bent are left out, and so are those past MAX_PIECES pieces: listed by the reason.
   * @param {any} profile the machine/CAM profile
   * @param {{d: number, mat: string, angles: string, small: boolean}} choice the wire, and what testAngles reads
   * @returns {{pieces: TestPiece[], angles: number[], wire: number, leftOut: {problem: string, angles: number[]}[]}}
   */
  function testPlan(profile, { d, mat, angles, small }) {
    /** @type {TestPiece[]} */
    const pieces = [];
    /** @type {Map<string, number[]>} */
    const reasons = new Map();
    for (const disc of testAngles(angles, small)) {
      const full = pieces.length >= MAX_PIECES,
        piece = full ? null : testPiece(profile, d, mat, disc),
        problem = piece ? piece.problem : `One program makes ${MAX_PIECES} pieces at most.`;
      if (problem) reasons.set(problem, [...(reasons.get(problem) || []), disc]);
      else pieces.push(piece);
    }
    return {
      pieces,
      angles: pieces.map((piece) => piece.disc),
      wire: pieces.reduce((sum, piece) => sum + piece.wire, 0),
      leftOut: [...reasons].map(([problem, discs]) => ({ problem, angles: discs })),
    };
  }

  /**
   * The test program: one L-shaped piece per disc angle, no springback correction, a pause after each
   * piece to cut it off and number it.
   * @param {any} profile the machine/CAM profile (feeds, lift, travel)
   * @param {number} wireD
   * @param {string} material
   * @param {TestPiece[]} pieces the pieces to make (testPlan)
   * @returns {string} G-code
   */
  function testProgram(profile, wireD, material, pieces) {
    const S = sim(),
      fx = S.fx,
      T = S.tooling(profile, wireD, material),
      wire = `D${fx(wireD)} mm ${material}`,
      set = T.set || '?',
      bushing = `${fx(T.bore)} x ${T.bushOD}`;
    return testGcode(profile, {
      title: `Springback test: ${wire}, tooling set ${set}, nozzle ${bushing}. One L-shaped piece per disc angle, no springback correction.`,
      loading: `Fit tooling set ${set} and the ${bushing} nozzle bushing. Load ${wire} wire, tip flush with the nozzle. Then press Resume.`,
      pieces: pieces.map((piece, n) => ({
        name: `piece ${n + 1}: disc ${fx(piece.disc, 2)} deg`,
        piece,
        cut: `Piece ${n + 1} of ${pieces.length}: disc ${fx(piece.disc, 1)} deg. Cut it off at the nozzle, write ${n + 1} on it, then press Resume.`,
      })),
    });
  }

  /**
   * The test program's file name.
   * @param {number} wireD
   * @param {string} material
   */
  const programName = (wireD, material) =>
    `springback-${sim().fx(wireD)}-${material.replace(/\W+/g, '_')}.nc`;

  /**
   * The measured pieces as [disc angle, bend angle] pairs; an inside angle is turned into the bend angle.
   * Pieces without a measurement are left out.
   * @param {number[]} angles
   * @param {Record<string, number>} measured by disc angle
   * @param {boolean} inside the inside angle between the legs was measured
   * @returns {[number, number][]}
   */
  const measuredPairs = (angles, measured, inside) =>
    angles
      .filter((z) => measured[z] > 0)
      .map((z) => [z, inside ? 180 - measured[z] : +measured[z]]);

  /**
   * The bends a calibration keeps after new pieces: the old ones, then the new ones with their time and
   * wire batch, the newest MAX_BENDS.
   * @param {{pts?: unknown[]} | undefined} old
   * @param {[number, number][]} pairs
   * @param {number} time
   * @param {number} batch
   * @returns {unknown[]}
   */
  const keptBends = (old, pairs, time, batch) =>
    [...(old && old.pts ? old.pts : []), ...pairs.map(([z, a]) => [z, a, time, batch])].slice(
      -MAX_BENDS,
    );

  const API = {
    WIZARD_STEPS,
    DEFAULT_ANGLES,
    MAX_PIECES,
    MAX_BENDS,
    UNCALIBRATED,
    bendAngles,
    usedAngles,
    testAngles,
    testPlan,
    testProgram,
    programName,
    measuredPairs,
    keptBends,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBProgramCalibration = API;
})(typeof window !== 'undefined' ? window : globalThis);
