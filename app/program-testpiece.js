/* Wire Bender: the L-shaped test pieces of the springback calibration and of a new wire rod (no DOM; also runs in Node
   for the tests). A piece is planned and simulated like any part. So its bend is made as the bends of real parts are:
   with the pin shift where one is needed, with the speeds, the dwell and the release of the settings, and only when
   nothing is in the way. The disc turns by the angle asked for, whatever springback is expected. */
(function (root) {
  'use strict';
  /* sim.js has the tooling, the planner, the number format and the ASCII filter for G-code comments */
  const load = typeof require !== 'undefined' ? require : null;
  const sim = () => root.WBSim || load('./sim.js');
  const DEG = Math.PI / 180;

  /* the straight before the bend (mm): this much more than the tooling needs, and never shorter than MIN_LEAD */
  const MORE_LEAD = 8;
  const MIN_LEAD = 40;
  /* the straight after the bend (mm) */
  const SECOND_LEG = 40;
  /* the flattest bend (°) a piece is drawn with: a small disc angle may give less than the springback expected */
  const MIN_BEND = 1;

  /**
   * @typedef {object} TestPiece
   * @property {number} disc how far the disc turns for its bend (°)
   * @property {string} problem why the machine can't make it ('' when it can)
   * @property {any} plan its plan, from the tip at the nozzle to the cut (null when there is none)
   * @property {number} wire the wire it takes (mm)
   */

  /* the piece as a part: drawn with the bend the disc angle is expected to leave, and corrected to that disc angle */
  function testPart(profile, wireD, material, disc) {
    const S = sim(),
      T = S.tooling(profile, wireD, material),
      { k, c } = T.sb,
      bend = Math.max(MIN_BEND, (S.legAngle(disc, T, profile) - c) / (1 + k / 100)),
      corner = T.Rc * Math.tan((bend * DEG) / 2),
      lead = Math.max(T.minEnd + MORE_LEAD, MIN_LEAD) + corner,
      leg = SECOND_LEG + corner;
    return {
      name: 'Test piece',
      material,
      wireD,
      corr: { 1: +(disc - S.discFor(bend + (bend * k) / 100 + c, T, profile)).toFixed(6) },
      pts: [
        { x: 0, y: 0, z: 0, r: T.Rc },
        { x: lead, y: 0, z: 0, r: T.Rc },
        { x: lead + leg * Math.cos(bend * DEG), y: leg * Math.sin(bend * DEG), z: 0, r: T.Rc },
      ],
    };
  }

  /* why a plan can't be made, in words */
  function problemOf(plan) {
    const hit = plan.moves.find((m) => m.res.hit);
    if (hit) return `The wire would hit the ${sim().partName(hit.res.prim.n)}.`;
    return plan.errors.length ? plan.errors[0].msg : '';
  }

  /**
   * One test piece.
   * @param {any} profile the machine/CAM profile
   * @param {number} wireD
   * @param {string} material
   * @param {number} disc how far the disc turns (°)
   * @returns {TestPiece}
   */
  function testPiece(profile, wireD, material, disc) {
    const S = sim(),
      { shift, direct } = S.tooling(profile, wireD, material),
      reach = Math.floor((profile.allowShift ? shift : direct) * 10) / 10;
    if (disc > reach)
      return { disc, problem: `The pins reach ${S.fx(reach, 1)}° at most.`, plan: null, wire: 0 };
    const plan = S.plan(testPart(profile, wireD, material, disc), profile, {
      optimize: false,
      dir: 'fwd',
    });
    const last = plan.moves[plan.moves.length - 1];
    return {
      disc,
      problem: problemOf(plan) || (!last ? 'The test piece could not be planned.' : ''),
      plan,
      wire: last ? last.end.X : 0,
    };
  }

  /**
   * A program that makes test pieces. Each is cut off by hand at the end, so the next one starts as a part does: with
   * the tip at the nozzle and the machine at zero.
   * @param {any} profile the machine/CAM profile (feeds, lid)
   * @param {{title: string, loading: string, pieces: {name: string, piece: TestPiece, cut: string}[]}} test title and
   *   name are comments; loading and cut are what the operator is told before the first piece and after each
   * @returns {string} G-code
   */
  function testGcode(profile, { title, loading, pieces }) {
    const S = sim(),
      toZero = [`G1 Y0 F${profile.liftF}`, `G1 Z0 F${profile.discF}`, `G1 A0 F${profile.rotF}`],
      pause = (text) => `M0 (${text.replace(/[()]/g, '')})`,
      L = [`; ${title}`, 'G21 G90 G94', 'G92 X0', ...toZero, pause(loading)];
    let fed = 0;
    for (const { name, piece, cut } of pieces) {
      L.push(`; --- ${name}`);
      if (fed) L.push(...toZero); // the piece before may have left the head turned
      if (profile.lidMode === 2) L.push(pause('Close the lid of the machine. Then press Resume.'));
      S.moveLines(piece.plan, L, { x0: fed });
      L.push(pause(cut));
      fed += piece.wire;
    }
    L.push('G92.1', 'M30');
    return L.map(S.ascii).join('\n') + '\n';
  }

  const API = { testGcode, testPiece };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBProgramTestPiece = API;
})(typeof window !== 'undefined' ? window : globalThis);
