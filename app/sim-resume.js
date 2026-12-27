/* Wire Bender planner (sim.js), part: a part that was stopped goes on where it stopped. The half-made part is still in
   the machine, and only the rest of the plan fits it, from the very move it was stopped in: a bend that is begun again is
   bent twice, and wire that is out can't go back. This finds the machine's place in the plan, and the way back to it when
   the pins, the disc or the head were moved in the meantime, each move simulated against the part made so far.
   No DOM; also runs in Node. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { clamp } = root.WBSimVector || load('./sim-vector.js');
  const { buildModel, partName } = root.WBSimModel || load('./sim-model.js');
  const { moveRange, mvDisc, mvLift, mvRot } = root.WBSimMoves || load('./sim-moves.js');
  const { simMove } = root.WBSimResult || load('./sim-result.js');

  /** @typedef {{Y: number, Z: number, A: number}} Pose where the pins, the disc and the head stand (mm, degrees) */
  /** @typedef {{X: number, Y: number, Z: number, A: number}} Place the same with the wire fed for this part (X, mm) */
  /** @typedef {Place & {k: number, t: number}} Stop a place in the plan: its move, and how much of that is done (0..1) */
  /**
   * @typedef {object} Way how a stopped part goes on
   * @property {number} k the first move of the plan that is still to do, or to finish
   * @property {Place} cur where the machine stands when the plan goes on
   * @property {{ax: string, to: number, F: number, min: number, hit: boolean, prim: string | null}[]} moves the way back
   *   to that place (none when nothing was moved)
   * @property {boolean} hit one of them touches the machine
   * @property {number} min the closest any of them comes (mm)
   * @property {string | null} prim to this part of the machine
   */

  /* within this it is the same place (mm, degrees): a step of the motors and the last digit of a report */
  const SAME = 0.05;
  const same = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) <= SAME;
  const AXES = /** @type {const} */ (['X', 'Y', 'Z', 'A']);
  const POSE = /** @type {const} */ (['Y', 'Z', 'A']);

  /**
   * Where in the plan the machine stands.
   * @param {any} R the plan
   * @param {Place} place
   * @param {number} [from] the move it was seen in last: it is looked for from there on
   * @returns {Stop | null} null: nowhere in the plan
   */
  function placeIn(R, place, from = 0) {
    for (let k = from; k < R.moves.length; k++) {
      const range = moveRange(R.moves[k]),
        far = (/** @type {string} */ ax) => Math.abs(range[ax][1] - range[ax][0]),
        axis = AXES.reduce((a, b) => (far(b) > far(a) ? b : a)),
        [start, end] = range[axis],
        t = far(axis) > 0 ? clamp((place[axis] - start) / (end - start), 0, 1) : 1;
      if (AXES.every((ax) => same(place[ax], range[ax][0] + (range[ax][1] - range[ax][0]) * t)))
        return { X: place.X, Y: place.Y, Z: place.Z, A: place.A, k, t };
    }
    return null;
  }

  /* the wire is pressed against a pin there: once the pins leave it, it springs back */
  const pressed = (/** @type {any} */ move, /** @type {any} */ state) =>
    (move.kind === 'bend' || move.kind === 'release') && state.bend.al > 0;
  const moved = (/** @type {Pose} */ from, /** @type {Pose} */ to) =>
    POSE.some((ax) => !same(from[ax], to[ax]));

  /**
   * Is the wire in the middle of a bend? Then the pins must stay where they are: they can't take it up again once they
   * have let go of it.
   * @param {any} R the plan
   * @param {Stop} stop
   */
  function midBend(R, stop) {
    const move = R.moves[stop.k];
    return move.kind === 'bend' && pressed(move, move.at(stop.t)) && !same(stop.Z, move.to);
  }

  /**
   * Can a stopped part be finished with the pins, the disc and the head where they are now?
   * @param {any} R the plan
   * @param {Stop} stop
   * @param {Pose} now
   */
  const canGoOn = (R, stop, now) => !moved(stop, now) || !midBend(R, stop);

  /**
   * How a stopped part goes on. When the pins, the disc or the head were moved, they go back first, in the planner's own
   * order around a part: pins down, head, disc, pins up. Only pins that stood beside the wire, and are up somewhere else
   * now, go back as they are: when they came there through the wire they bent it, and that way shows it.
   * @param {any} R the plan
   * @param {Stop} stop
   * @param {Pose} [now] where they stand now
   * @returns {Way | null} null: it can't be finished (canGoOn)
   */
  function resumeWay(R, stop, now = stop) {
    if (!canGoOn(R, stop, now)) return null;
    const move = R.moves[stop.k],
      { X, Y, Z, A } = stop;
    /** @type {Way} */
    const way = {
      k: stop.k,
      cur: { X, Y, Z, A },
      moves: [],
      hit: false,
      min: Infinity,
      prim: null,
    };
    if (!moved(stop, now)) return way;
    let state = move.at(stop.t);
    /* the bend is made, and the wire sprang back when the pins left it: on to the end of the release */
    if (pressed(move, state)) {
      const release = move.kind === 'bend' ? stop.k + 1 : stop.k;
      state = R.moves[release].end;
      way.k = release + 1;
    }
    /* the pins were going down, or would next: they stay down (unless that drop needs X drift compensation) */
    const next = R.moves[way.k];
    const [from, to] = next ? moveRange(next).Y : [state.Y, state.Y];
    const drifts = !!(next && moveRange(next).X[1] > moveRange(next).X[0] + 1e-3);
    way.cur = {
      X,
      Y: to < from && (!drifts || now.Y <= to + SAME) ? to : state.Y,
      Z: state.Z,
      A: state.A,
    };
    const reach = (/** @type {number} */ lift) => lift > R.P.lift - R.P.pinTop - R.T.wr;
    wayBack(R, way, { ...state, ...now, bend: null, forkLen: 0 }, reach(Y) && reach(now.Y));
    return way;
  }

  /**
   * Adds the moves back to way.cur, simulated against the part made so far.
   * @param {any} R the plan
   * @param {Way} way
   * @param {any} from the wire as it is, and where the machine stands
   * @param {boolean} pinsUp the pins stay up while the head and the disc turn back
   */
  function wayBack({ P, T }, way, from, pinsUp) {
    const ctx = { P, T, M: buildModel(P, T) },
      { cur } = way,
      away = (/** @type {'Y' | 'Z' | 'A'} */ ax) => Math.abs(cur[ax] - from[ax]) >= 1e-3;
    let state = from;
    const go = (
      /** @type {Function} */ build,
      /** @type {'Y' | 'Z' | 'A'} */ ax,
      /** @type {number} */ to,
      /** @type {number} */ F,
    ) => {
      if (Math.abs(to - state[ax]) < 1e-3) return;
      const move = build(state, to, ctx),
        { min, hit, prim: at } = simMove(move, ctx, false),
        prim = at ? partName(at.n) : null;
      way.moves.push({ ax, to, F, min, hit, prim });
      if (min < way.min) Object.assign(way, { min, prim });
      if (hit) way.hit = true;
      state = move.end;
    };
    if (!pinsUp && (away('A') || away('Z'))) go(mvLift, 'Y', 0, P.liftF);
    go(mvRot, 'A', cur.A, P.rotF);
    go(mvDisc, 'Z', cur.Z, P.discF);
    go(mvLift, 'Y', cur.Y, P.liftF);
  }

  const API = { placeIn, midBend, canGoOn, resumeWay };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimResume = API;
})(typeof window !== 'undefined' ? window : globalThis);
