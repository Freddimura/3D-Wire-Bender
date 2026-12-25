/* Wire Bender planner (sim.js), part: which bends a head reaches that can't turn all the way round (Program › Settings:
   head rotation limit). A bend lies in a plane that is turned about the wire. The head makes the bend at that angle or,
   from the other side, at 180° more, and this head angle has to be within ± the limit. How far the wire is turned when
   it goes in moves the head angles of all bends together: the planner chooses it here, and Design's live check names the
   bends that no choice leaves within the limit.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { wrap180 } = root.WBSimVector || load('./sim-vector.js');

  /**
   * A bend: the angle of its plane about the wire (°) and the sides it may be bent from (1, −1).
   * @typedef {{plane: number, sides: number[]}} Bend
   */

  /**
   * The sides a bend may be bent from: the one asked for in Program, else both when the machine bends both ways.
   * @param {boolean} bothWays two-sided bending
   * @param {string} [asked] '+' or '-'
   * @returns {number[]}
   */
  function bendSides(bothWays, asked) {
    if (asked === '+') return [1];
    if (asked === '-') return [-1];
    return bothWays ? [1, -1] : [1];
  }
  /** The head angle (−180 to 180°) for a bend from this side, with the wire turned by turn (°) at the start. */
  const headAngle = (plane, turn, side) => wrap180(plane + turn + (side < 0 ? 180 : 0));
  const withinTravel = (angle, limit) => Math.abs(angle) <= limit + 1e-9;

  /**
   * The bends that have no head angle within ±limit when the wire is turned by turn (°) at the start.
   * @template {Bend} B
   * @param {B[]} bends
   * @param {number} limit
   * @param {number} turn
   * @returns {B[]}
   */
  function outOfTravel(bends, limit, turn) {
    return bends.filter(
      ({ plane, sides }) =>
        !sides.some((side) => withinTravel(headAngle(plane, turn, side), limit)),
    );
  }

  /**
   * How far to turn the wire at the start (°): as wanted, or when that leaves a bend without a head angle, the nearest
   * turn that leaves the fewest without. There a bend is made with the head at the end of its travel.
   * @param {Bend[]} bends
   * @param {number} limit
   * @param {number} wanted
   * @returns {number}
   */
  function turnWithinTravel(bends, limit, wanted) {
    let least = outOfTravel(bends, limit, wanted).length,
      turn = 0;
    if (!least) return wanted;
    for (const { plane, sides } of bends)
      for (const side of sides)
        for (const end of [limit, -limit]) {
          const by = wrap180(end - headAngle(plane, wanted, side)),
            left = outOfTravel(bends, limit, wanted + by).length;
          if (left < least || (left === least && Math.abs(by) < Math.abs(turn))) {
            least = left;
            turn = by;
          }
        }
    return wanted + turn;
  }

  const API = { bendSides, headAngle, outOfTravel, turnWithinTravel, withinTravel };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimTravel = API;
})(typeof window !== 'undefined' ? window : globalThis);
