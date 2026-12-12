/* Wire Bender: how Design says what the background simulation found, in words (no DOM; also runs in Node for
   the tests): how close each straight and bend comes to the machine and when, the machine part it meets, and
   the safe range of a dimension. design.js shows these in the hover tip, the bend bar and the dimension labels.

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

  const API = {
    NEAR_MM,
    LEVEL,
    clearanceLevel,
    machinePartName,
    whenText,
    clearanceText,
    rangeText,
    rangeTip,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBDesignExplain = API;
})(typeof window !== 'undefined' ? window : globalThis);
