/* Wire Bender: the decisions of the feed monitor (no DOM; also runs in Node). feed.js keeps the state (the wheel,
   the rod tracking, the pauses) and does what these functions decide; each one is a pure function of the job,
   the GRBL state and the monitor state it is given.

   PROTECTED CODE (CLAUDE.md, "Safety first"): the feed-length check (slip and jam), the rod joint and rod change
   rules and the interlock decision (WBFeedBlock: E-stop, lost or silent monitor, driver alarm, lid) live here.
   Change them only with the owner's go-ahead, and test them first (tests/feed-core.test.js, then the Electron
   interlock tests). See docs/feed-control.md. */
(function (root) {
  'use strict';

  /* the four stepper drivers, in the bit order of the Pico's "A <mask>" line */
  const AXIS_NAMES = Object.freeze(['X feed', 'Y lift', 'Z bend', 'A rotate']);

  /* what a measured feed means (feedCheck) */
  const FEED = Object.freeze({
    OK: 'ok' /* within the tolerance */,
    TOP_UP: 'top-up' /* short by up to maxFix: feed the rest */,
    TOO_LONG: 'too-long' /* long by up to maxFix: the wire can't go back, the part is flagged */,
    SLIP_OR_JAM: 'slip-or-jam' /* further off: stop and ask the operator */,
  });

  /* why the program waits for the operator (feed.js shows the matching dialog) */
  const PAUSE = Object.freeze({
    ROD: 'rod' /* push the next rod in */,
    ROD_END: 'rodend' /* the rod is used up and rods are not pushed through one another */,
    JOINT: 'joint' /* the rod is expected to end so that its joint would lie in the next part */,
    INSIDE: 'inside' /* the rod ended while a part is made, and its joint will lie in this part */,
    SCRAP: 'scrap' /* cut off the scrap fed in front of the rod joint */,
    JAM: 'jam' /* the wheel disagrees with the command */,
  });

  /* a feed that would bring the joint closer than this to the front roll pair pauses this far past the rear pair */
  const ROD_PAUSE_PAST_X2 = 2;
  /* without pushing rods through, stop this far before the rod's end leaves the front roll pair */
  const ROD_END_MARGIN = 5;
  /* scrap fed past the rod joint, so the joint is just outside the nozzle */
  const SCRAP_PAST_JOINT = 3;
  /* the part counts as crossing the joint when it ends closer than this to it */
  const JOINT_MARGIN = 1;
  /* scrap is fed in steps of this length until the rod's tail is seen, when the sensor can't stop the move */
  const SEEK_STEP = 20;

  /**
   * The wire feed target (program X) of a program line, or null when the line does not feed: no X, an
   * offset or machine-coordinate line (G92, G10, G53, G28, G30) or a relative move (G91).
   * @param {string} text
   * @returns {number | null}
   */
  function feedTarget(text) {
    if (/^(N\d+)?G(92|10|53|28|30)(?!\.)/.test(text) || /G91(?!\.)/.test(text)) return null;
    const m = /X(-?\d*\.?\d+)/.exec(text);
    return m ? +m[1] : null;
  }

  /** Where a program line sends each axis it names. @param {string} text @returns {[string, number][]} */
  const axisTargets = (text) =>
    [...text.matchAll(/([XYZA])(-?\d*\.?\d+)/g)].map((m) => [m[1], +m[2]]);
  /** @param {[string, number][]} words */
  const wordsOf = (words) => words.map(([axis, v]) => axis + +v.toFixed(3)).join('');

  /**
   * A feed line as a probe move (G38.5) that stops exactly at the rod's tail. Every axis of the line comes along: the
   * wire that is fed while the pins go down or the head turns would run into the machine if it were fed first.
   * @param {string} text program line with a feed (see feedTarget)
   */
  function probeLine(text) {
    const speed = /F(\d*\.?\d+)/.exec(text);
    return `G38.5${wordsOf(axisTargets(text))}F${speed ? speed[1] : 1500}`;
  }

  /**
   * The axis words of a relative move that makes the first `mm` of a feed line: every axis goes its share, so the
   * machine stands on the line's own way when the program pauses there, and the line itself does the rest.
   * @param {string} text program line with a feed (see feedTarget)
   * @param {number} mm how much of its wire to feed
   * @param {number[]} at where the axes stand now, in the program's numbers (X, Y, Z, A)
   */
  function lineStart(text, mm, at) {
    const words = axisTargets(text).map(
      ([axis, to]) => /** @type {[string, number]} */ ([axis, to - at['XYZA'.indexOf(axis)]]),
    );
    const feed = words.find(([axis]) => axis === 'X'),
      share = feed && feed[1] > 0 ? Math.min(1, mm / feed[1]) : 0;
    return wordsOf(words.map(([axis, way]) => [axis, way * share]));
  }

  /**
   * The wire a whole part uses: the furthest feed target in the program.
   * @param {{t: string}[]} cmds program lines
   */
  function partLength(cmds) {
    let most = 0;
    for (const cmd of cmds) {
      const x = feedTarget(cmd.t);
      if (x != null && x > most) most = x;
    }
    return most;
  }

  /**
   * Does the program turn the head (any non-zero A word)? 3D parts are not made from a rod's loose tail.
   * @param {{t: string}[]} cmds
   */
  const turnsHead = (cmds) => cmds.some((cmd) => /A-?\d*\.?\d*[1-9]/.test(cmd.t));

  /**
   * Where the rod joint is, once the rod's tail has passed the inlet sensor (null before that).
   * @param {{tailAt: number | null, joint: number | null, newRod: boolean}} rod wire fed when the tail passed the
   *   sensor, wire fed when the joint reaches the nozzle, whether the next rod is already in
   * @param {number} fed wire fed so far (mm)
   * @param {{toX2: number, toX1: number}} cfg sensor to the rear and to the front roll pair (mm)
   */
  function rodPosition(rod, fed, cfg) {
    if (rod.tailAt == null) return null;
    const past = fed - rod.tailAt;
    return {
      past,
      toExit: /** @type {number} */ (rod.joint) - fed,
      pastX2: past >= cfg.toX2,
      pastX1: past >= cfg.toX1,
      loose: past >= cfg.toX1,
      newRod: rod.newRod,
    };
  }

  /**
   * Before a part starts: must scrap be fed first so the part does not cross the joint between two rods, and
   * 3D parts are not made from the loose end of the old rod? A resume program finishes a half-made part that is
   * still in the machine, so it never feeds scrap (cutting would cut that part off).
   * @param {{rod: ReturnType<typeof rodPosition>, partLength: number, turnsHead: boolean, tail3D: boolean,
   *   resume?: boolean}} input
   * @returns {{scrap: number, why: string} | null}
   */
  function jointCheck(input) {
    const rod = input.resume ? null : input.rod;
    if (!rod || !(rod.toExit > 0)) return null;
    const spans = input.partLength > rod.toExit - JOINT_MARGIN;
    const loose3D = rod.loose && input.turnsHead && !input.tail3D;
    if (!spans && !loose3D) return null;
    return {
      scrap: rod.toExit + SCRAP_PAST_JOINT,
      why: spans
        ? 'the part would cross the joint between two rods'
        : '3D parts are not made from the loose end of the old rod',
    };
  }

  /**
   * Where the rod's tail and the joint behind it are expected before the sensor has seen the tail: from the rod
   * length and the wire fed since the rod's front passed the sensor. Null when nothing can be said: no wire at the
   * sensor, tail seen, no rod length, or the rod is longer than its setting. A rod that was in the machine before
   * the app counted ends sooner than this, never later.
   * @param {{wire: number | null, tailSeen: boolean, rodLen: number, used: number, sensorToExit: number,
   *   probeWin: number}} input
   * @returns {{tailIn: number, toExit: number} | null} mm of feed until each passes its place
   */
  function expectedJoint(input) {
    if (input.wire !== 1 || input.tailSeen || !(input.rodLen > 0)) return null;
    const tailIn = input.rodLen - input.used;
    if (tailIn < -input.probeWin) return null;
    return { tailIn: Math.max(0, tailIn), toExit: tailIn + input.sensorToExit };
  }

  /**
   * Would a part that starts now end past the joint that is expected (see expectedJoint)?
   * @param {{expected: ReturnType<typeof expectedJoint>, partLength: number, push: boolean, resume?: boolean}} input
   */
  const crossesExpected = (input) =>
    !!input.expected &&
    input.push &&
    !input.resume &&
    input.partLength > input.expected.toExit - JOINT_MARGIN;

  /**
   * The rod ended while a part is made: will its joint lie in this part? The check before the part can't know that
   * when the rod's end comes sooner than expected.
   * @param {{rod: ReturnType<typeof rodPosition>, left: number, push: boolean}} input left = wire this part still
   *   needs (mm)
   */
  const jointInside = (input) =>
    !!input.rod && input.push && input.rod.toExit > 0 && input.left > input.rod.toExit;

  /**
   * The next piece of the scrap that is fed before a part: up to the rod's tail while that is not seen yet, up to
   * the rod change, or the rest. The caller feeds it, waits for the end of the move and asks again.
   * @param {{left: number | null, seek: number}} scrap left = mm still to feed, null while the tail is not seen;
   *   seek = mm after which the tail must have come
   * @param {ReturnType<typeof rodPosition>} rod
   * @param {{push: boolean, toX2: number, toX1: number, sensor: string}} cfg
   * @returns {{seek: number} | {pause: string} | {feed: number, left: number} | null} null = all of it is out
   */
  function scrapStep(scrap, rod, cfg) {
    let left = scrap.left;
    if (left == null && rod) left = rod.toExit + SCRAP_PAST_JOINT;
    if (left == null) {
      if (!(scrap.seek > 0)) return null;
      /* a probe move stops at the tail by itself; without it the tail must not run far past the sensor */
      return { seek: cfg.sensor === 'probe' ? scrap.seek : Math.min(scrap.seek, SEEK_STEP) };
    }
    if (left < 0.05) return null;
    const change = rodChange(rod, left, cfg);
    if (change && 'pause' in change) return change;
    const feed = change && 'split' in change ? change.split : left;
    return { feed, left: left - feed };
  }

  /**
   * Compare what the wheel measured with what the feed commanded.
   * @param {number} commanded mm
   * @param {number} measured mm
   * @param {{tol: number, maxFix: number}} cfg tolerance and the most that is topped up or accepted (mm)
   * @returns {{kind: string, error: number}} error = commanded − measured (positive: the wire came up short)
   */
  function feedCheck(commanded, measured, cfg) {
    const error = commanded - measured;
    /** @type {string} */
    let kind = FEED.SLIP_OR_JAM;
    if (Math.abs(error) <= cfg.tol) kind = FEED.OK;
    else if (error > cfg.tol && error <= cfg.maxFix) kind = FEED.TOP_UP;
    else if (error < -cfg.tol && error >= -cfg.maxFix) kind = FEED.TOO_LONG;
    return { kind, error };
  }

  /**
   * Before a feed of `len` mm while the rod's tail is past the sensor: pause for a rod change, split the feed so
   * it stops just past the rear roll pair (and pause there), or go on.
   * @param {ReturnType<typeof rodPosition>} rod
   * @param {number} len
   * @param {{push: boolean, toX2: number, toX1: number}} cfg push rods through one another, roll pair distances
   * @returns {{pause: string} | {split: number} | null} split = the mm to feed before the pause
   */
  function rodChange(rod, len, cfg) {
    if (!rod) return null;
    if (cfg.push && !rod.newRod) {
      if (rod.pastX2) return { pause: PAUSE.ROD };
      /* never more than the feed itself: the wire can't go back */
      if (rod.past + len > cfg.toX2)
        return { split: Math.min(len, cfg.toX2 + ROD_PAUSE_PAST_X2 - rod.past) };
    }
    if (!cfg.push && rod.past + len > cfg.toX1 - ROD_END_MARGIN) return { pause: PAUSE.ROD_END };
    return null;
  }

  /**
   * Is the rod's tail due within this feed, so it goes as a probe move (G38.5) that stops exactly at the tail?
   * Only with the wire sensor on GRBL's probe input, wire present and the tail not seen yet.
   * @param {{wire: number | null, tailSeen: boolean, sensor: string, rodLen: number, used: number, len: number,
   *   probeWin: number}} input used = wire fed from this rod so far (mm)
   */
  function probeDue(input) {
    return (
      input.wire === 1 &&
      !input.tailSeen &&
      input.sensor === 'probe' &&
      input.rodLen > 0 &&
      input.used + input.len > input.rodLen - input.probeWin
    );
  }

  /**
   * The axes named in a driver alarm mask.
   * @param {number} mask
   */
  const axisList = (mask) => AXIS_NAMES.filter((_, i) => (mask >> i) & 1).join(', ');

  /**
   * Why the machine must not move or resume now ('' = fine). control.js and the sender ask before every resume.
   * @param {{estop: boolean, stale: boolean, lost: boolean, connected: boolean, alarm: number, lid: number}} pico
   *   E-stop on GRBL's X limit input, monitor silent, monitor link dropped, monitor connected, driver alarm mask,
   *   lid (1 = open, 0 = closed, -1 = not fitted or unknown)
   */
  function blockReason(pico) {
    if (pico.estop) return 'the E-stop is pressed';
    if (pico.stale) return 'the feed monitor stopped answering';
    if (pico.lost) return 'the feed monitor disconnected';
    if (pico.connected && pico.alarm) return `driver alarm on ${axisList(pico.alarm)}`;
    if (pico.connected && pico.lid === 1) return 'the lid is open';
    return '';
  }

  /**
   * Why a program may not start or resume for lack of the feed monitor ('' = fine). On the real machine it is
   * required: only it watches the driver alarms, the lid and the hold and start buttons. The built-in simulator
   * runs without it. Jogs, homing and the machine tests do not ask this.
   * @param {{simulator: boolean, connected: boolean}} facts
   * @returns {string}
   */
  function monitorMissing(facts) {
    if (facts.connected || facts.simulator) return '';
    return 'the feed monitor is not connected (it watches the driver alarms, the lid and the buttons). Connect it in the feed card';
  }

  const API = {
    AXIS_NAMES,
    FEED,
    PAUSE,
    feedTarget,
    probeLine,
    lineStart,
    partLength,
    turnsHead,
    rodPosition,
    jointCheck,
    expectedJoint,
    crossesExpected,
    jointInside,
    scrapStep,
    feedCheck,
    rodChange,
    probeDue,
    axisList,
    blockReason,
    monitorMissing,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBFeedCore = API;
})(typeof window !== 'undefined' ? window : globalThis);
