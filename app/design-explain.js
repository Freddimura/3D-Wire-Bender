/* Wire Bender: how Design says what the background simulation found, in words (no DOM; also runs in Node for
   the tests): how close each straight and bend comes to the machine and when, the machine part it meets, the
   safe range of a dimension, and the entry for Design's issue list. design.js shows these in the hover tip, the
   bend bar, the dimension labels and Checks.

   A clearance record (from Program's check, per straight 's<i>' or bend 'p<i>'): {c, prim, kind, bend, tail,
   where}; c is the closest distance in mm (negative = into the part). */
(function (root) {
  'use strict';
  /* design-core.js loads three.js, which the type check must not read: hence the require through a variable */
  const load = typeof require !== 'undefined' ? require : null;
  const core = root.WBDesignCore || load('./design-core.js');
  const { fmt } = core;

  /* closer than this to the machine (mm) is shown as a warning */
  const NEAR_MM = 5;
  /* how close the clearance is: 'err' hits, 'warn' comes within NEAR_MM, 'ok' clears (or was not reached) */
  const LEVEL = Object.freeze({ OK: 'ok', WARN: 'warn', ERR: 'err' });

  /**
   * @param {{c: number} | null | undefined} clearance
   * @returns {string} one of LEVEL
   */
  const clearanceLevel = (clearance) =>
    !clearance
      ? LEVEL.OK
      : clearance.c < 0
        ? LEVEL.ERR
        : clearance.c < NEAR_MM
          ? LEVEL.WARN
          : LEVEL.OK;

  /**
   * A machine part's name without its drawing number ("BH-02 nozzle holder" → "nozzle holder").
   * @param {string} [name]
   */
  const machinePartName = (name) => String(name || 'machine').replace(/^[A-Z]{2}-\d+\s+/, '');

  /* when it happens, by the kind of machine move */
  const WHEN = {
    feed: (b) => `while the wire feeds out for bend ${b}`,
    rot: (b) => `while the head turns for bend ${b}`,
    lift: (b) => `while the pins move for bend ${b}`,
    disc: (b) => `while the disc moves for bend ${b}`,
    bend: (b) => `while bend ${b} is made`,
    release: (b) => `while bend ${b} springs back`,
  };
  /* where the wire is at that moment */
  const WHERE = {
    below: ' At that moment it hangs below the wire, over the bend tower.',
    behind: ' At that moment it swings back towards the head.',
    side: ' At that moment it passes beside the head.',
  };

  /**
   * When the closest moment happens, in words.
   * @param {{tail?: boolean, kind?: string, bend?: number}} clearance
   */
  function whenText(clearance) {
    if (clearance.tail) return 'while the tail feeds out';
    const b = clearance.bend != null ? clearance.bend : '';
    const when = Object.hasOwn(WHEN, clearance.kind) ? WHEN[clearance.kind] : null;
    return when ? when(b) : `while the machine moves to bend ${b}`;
  }

  /**
   * What a straight or bend does near the machine, for the hover tip.
   * @param {string} key 's<i>' for the straight from point i, 'p<i>' for the bend at point i
   * @param {any} clearance its clearance record, or none when it stays far from the machine
   */
  function clearanceText(key, clearance) {
    const what =
      key[0] === 's'
        ? `This straight (${+key.slice(1)}–${+key.slice(1) + 1})`
        : `The bend at point ${key.slice(1)}`;
    if (!clearance) return `${what} stays more than 30 mm from the machine all the way.`;
    const o = clearance,
      where = Object.hasOwn(WHERE, o.where) ? WHERE[o.where] : '',
      part = machinePartName(o.prim),
      level = clearanceLevel(o);
    if (level === LEVEL.ERR)
      return `${what} hits the ${part} ${whenText(o)} (${fmt(-o.c, 1)} mm into it).${where}`;
    if (level === LEVEL.WARN)
      return `${what} comes within ${fmt(o.c, 1)} mm of the ${part} ${whenText(o)}.${where}`;
    return `${what} clears the machine. Closest ${fmt(o.c, 0)} mm, to the ${part}, ${whenText(o)}.`;
  }

  /**
   * A dimension's safe range, rounded inwards to 0.01.
   * @param {{t: string, lo: {v: number}, hi: {v: number}}} range 'len' (mm) or an angle (°)
   */
  function rangeText(range) {
    const unit = range.t === 'len' ? '' : '°',
      lo = Math.ceil(+(range.lo.v * 100).toFixed(8)) / 100,
      hi = Math.floor(+(range.hi.v * 100).toFixed(8)) / 100;
    if (lo > hi) return 'Current value';
    return lo === hi ? `${fmt(lo)}${unit}` : `${fmt(lo)}–${fmt(hi)}${unit}`;
  }

  /**
   * The tooltip of a dimension's safe range.
   * @param {string} key 'L…' for a length, anything else for a bend angle
   * @param {{t: string, lo: {v: number}, hi: {v: number}}} range
   */
  function rangeTip(key, range) {
    const name = key[0] === 'L' ? 'Length (mm)' : 'Bend angle';
    return `${name}: ${rangeText(range)}. Estimated from sampled simulations with everything after this dimension moving along.`;
  }

  /** @param {number} n 1 → '1st' */
  const ordinal = (n) =>
    n + (['th', 'st', 'nd', 'rd'][n % 10 > 3 || [11, 12, 13].includes(n % 100) ? 0 : n % 10] || '');

  /**
   * A bend by its point in the drawing, with its place in the bending order when that is known.
   * @param {number | null | undefined} point
   * @param {number | null | undefined} order
   */
  const bendText = (point, order) =>
    point == null
      ? 'A bend'
      : `The bend at point ${point}${order ? ` (${ordinal(order)} in the bending order)` : ''}`;

  /**
   * The simulation's result for the part as it is now (WBProgram.inspect).
   * @typedef {object} MachineCheck
   * @property {number} coll moves that hit the machine
   * @property {number} [warn] close calls
   * @property {string[]} errors why the part can't be bent
   * @property {{pt: number | null, dn: number | null, prim: string} | null} [hit] the first hit
   * @property {{pt: number, dn: number} | null} [errAt] the first bend that can't be made
   */

  /**
   * What is wrong with a part that hits or can't be bent, in few words: the machine chip, the next-step button, the
   * tag at a dragged point and the example cards all show this sentence. It names the point in the drawing, not the
   * place in the bending order.
   * @param {{errors: string[], hit?: {pt: number | null, prim: string} | null, errAt?: {pt: number} | null}} check
   */
  function problemText(check) {
    if (check.errors.length)
      return check.errAt
        ? `Bend at point ${check.errAt.pt} can't be made`
        : "The part can't be bent";
    const { pt = null, prim = 'machine' } = check.hit || {};
    return `${pt == null ? 'The wire' : `Bend at point ${pt}`} hits the ${prim}`;
  }

  /**
   * What the simulation adds to the drawing's own issues in Design's issue list: the first hit, or why the part
   * can't be bent. The second is left out when the drawing has errors, because those are its cause.
   * @param {MachineCheck | null} check null while there is no result for the part as it is now
   * @param {{lvl: string}[]} drawingIssues
   * @returns {{lvl: string, msg: string, v?: number, helper: boolean}[]}
   */
  function machineIssues(check, drawingIssues) {
    if (!check) return [];
    const entry = (/** @type {string} */ msg, /** @type {number | null | undefined} */ point) => [
      {
        lvl: LEVEL.ERR,
        msg,
        ...(point == null ? {} : { v: point }),
        helper: true,
      },
    ];
    if (check.errors.length) {
      if (drawingIssues.some((issue) => issue.lvl === LEVEL.ERR)) return [];
      return entry(check.errors[0], check.errAt && check.errAt.pt);
    }
    if (!check.coll) return [];
    const { pt = null, dn = null, prim = 'machine' } = check.hit || {};
    return entry(
      `${pt == null ? 'The wire' : `${bendText(pt, dn)}: the wire`} hits the ${prim}`,
      pt,
    );
  }

  /**
   * What Checks says when the issue list is empty. Only a finished simulation without close calls means "no issues".
   * @param {MachineCheck | null} check
   * @param {boolean} running
   */
  function noIssuesText(check, running) {
    if (running) return 'No issues in the drawing. The check on the machine is still running.';
    if (!check) return 'No issues in the drawing. It was not checked on the machine.';
    if (check.warn) return `No collisions, ${check.warn} close call${check.warn > 1 ? 's' : ''}.`;
    return 'No issues found for this machine.';
  }

  const API = {
    NEAR_MM,
    LEVEL,
    clearanceLevel,
    machinePartName,
    whenText,
    clearanceText,
    rangeText,
    rangeTip,
    bendText,
    problemText,
    machineIssues,
    noIssuesText,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBDesignExplain = API;
})(typeof window !== 'undefined' ? window : globalThis);
