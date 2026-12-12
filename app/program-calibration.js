/* Wire Bender: the springback calibration wizard's decisions (no DOM; also runs in Node for the tests).
   The wizard bends one L-shaped test piece per disc angle, the operator measures them, and the fit becomes
   the springback correction for that wire size and material. This file picks the angles, writes the test
   program (G-code), turns the measurements into bends and keeps the stored bends within their limit.
   program.js draws the wizard's steps and saves the result. */
(function (root) {
  'use strict';
  /* sim.js has the tooling, the number format and the ASCII filter for G-code comments */
  const load = typeof require !== 'undefined' ? require : null;
  const sim = () => root.WBSim || load('./sim.js');
  const DEG = Math.PI / 180;

  const WIZARD_STEPS = Object.freeze(['Choose', 'Bend test pieces', 'Measure', 'Result']);
  /* angles used when the plan suggests none */
  const DEFAULT_ANGLES = '20, 45, 90, 120';
  /* at most this many test pieces in one program */
  const MAX_PIECES = 10;
  /* a calibration keeps this many measured bends (the newest) */
  const MAX_BENDS = 120;
  /* the second leg of each test piece (mm), and the wire it takes beyond the lead (for the estimate) */
  const SECOND_LEG = 40;
  const WIRE_PER_PIECE = 45;
  /* bends flatter than this (°) are not counted as used angles */
  const MIN_USED_ANGLE = 2;

  /**
   * @typedef {{x: number, y: number, z: number}} Point
   * @typedef {{minEnd: number, Rc: number, rn: number, lost: number, set?: unknown, bore: number,
   *   bushOD: unknown}} Tooling the parts of sim.js tooling() the test program uses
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
   * The disc angles of the test pieces, from the typed list: positive, never past the disc travel (they go
   * into the G-code as they are), with 5° and 10° when asked, sorted, without repeats, at most MAX_PIECES.
   * @param {string} text angles separated by commas, semicolons or spaces
   * @param {boolean} small add 5° and 10°
   * @param {{zMax: number, zMin: number}} profile
   * @returns {number[]}
   */
  function testAngles(text, small, profile) {
    const a = text
      .split(/[,;\s]+/)
      .map(Number)
      .filter((v) => v > 0 && v <= Math.min(profile.zMax, -profile.zMin));
    if (small) a.unshift(5, 10);
    return [...new Set(a)].sort((x, y) => x - y).slice(0, MAX_PIECES);
  }

  /**
   * The wire straight before each bend (mm): enough for the tooling, at least 40.
   * @param {Tooling} tooling
   */
  const leadLength = (tooling) => Math.max(tooling.minEnd + 8, 40);

  /**
   * About how much wire the test pieces take (mm).
   * @param {Tooling} tooling
   * @param {number} pieces
   */
  const wireNeeded = (tooling, pieces) => pieces * (leadLength(tooling) + WIRE_PER_PIECE);

  /**
   * The test program: one L-shaped piece per disc angle, no springback correction, a pause after each
   * piece to cut it off and number it.
   * @param {any} profile the machine/CAM profile (feeds, lift, travel)
   * @param {number} wireD
   * @param {string} material
   * @param {number[]} angles the disc angles (testAngles)
   * @returns {string} G-code
   */
  function testProgram(profile, wireD, material, angles) {
    const S = sim(),
      fx = S.fx,
      P = profile,
      T = S.tooling(P, wireD, material),
      lead = leadLength(T),
      L = [];
    let x = 0;
    L.push(
      `; Springback test: D${fx(wireD)} mm ${material}, tooling set ${T.set || '?'}, nozzle ${fx(T.bore)} x ${T.bushOD}. One L-shaped piece per disc angle, no springback correction.`,
      'G21 G90 G94',
      'G92 X0',
      `G1 Y0 F${P.liftF}`,
      `G1 Z0 F${P.discF}`,
      `G1 A0 F${P.rotF}`,
      `M0 (Fit tooling set ${T.set || '?'} and the ${fx(T.bore)} x ${T.bushOD} nozzle bushing. Load D${fx(wireD)} mm ${S.ascii(material).replace(/[()]/g, '')} wire, tip flush with the nozzle. Then press Resume.)`,
    );
    angles.forEach((z, n) => {
      x += lead + T.Rc * z * DEG - T.rn;
      const back = Math.max(0, z - T.lost);
      L.push(
        `; --- piece ${n + 1}: disc ${fx(z, 2)} deg`,
        `G1 X${fx(x, 3)} F${P.feedF}`,
        `G1 Y${P.lift} F${P.liftF}`,
        `G1 Z${fx(z, 3)} F${P.bendF}`,
        `G1 Z${fx(back, 3)} F${P.bendF}`,
        `G1 Y0 F${P.liftF}`,
        `G1 Z0 F${P.discF}`,
      );
      x += SECOND_LEG + T.rn;
      L.push(
        `G1 X${fx(x, 3)} F${P.feedF}`,
        `M0 (Piece ${n + 1} of ${angles.length}: disc ${fx(z, 1)} deg. Cut it off at the nozzle, write ${n + 1} on it, then press Resume.)`,
      );
    });
    L.push('G92.1', 'M30');
    return L.map(S.ascii).join('\n') + '\n';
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
    bendAngles,
    usedAngles,
    testAngles,
    wireNeeded,
    testProgram,
    programName,
    measuredPairs,
    keptBends,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBProgramCalibration = API;
})(typeof window !== 'undefined' ? window : globalThis);
