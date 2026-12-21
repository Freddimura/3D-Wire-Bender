/* Wire Bender: Control's pre-flight check (no DOM; also runs in Node for the tests). Nothing starts until
   the board, the plan and the operator are ready: this file decides the list the "Before starting" dialog
   shows. An item marked 'bad' blocks Start; control.js checks the list again at the moment Start is
   pressed. control.js gathers the facts, draws the dialog and runs the one fix offered ($100). */
(function (root) {
  'use strict';
  /* sim.js gives each move's range on every axis (for the soft limits) */
  const load = typeof require !== 'undefined' ? require : null;
  const sim = () => root.WBSim || load('./sim.js');

  /* how ready an item is: 'bad' blocks Start */
  const STATUS = Object.freeze({ OK: 'ok', WARN: 'warn', BAD: 'bad' });
  /* the $ settings for the max travel of each axis */
  const TRAVEL_SETTING = Object.freeze({ X: 130, Y: 131, Z: 132, A: 133 });
  /* a $100 within this of the wanted value matches */
  const S100_TOLERANCE = 0.005;

  /**
   * @typedef {{status: string, text: string, fix?: {label: string, s100: number, set: unknown}}} Item
   * @typedef {object} PreflightFacts
   * @property {boolean} connected
   * @property {string} state GRBL's state: Idle, Run, Alarm, Door, …
   * @property {string} interlock why the feed monitor blocks motion, '' when it does not
   * @property {boolean} homed homed since connecting
   * @property {Record<string, string>} settings the board's $ settings as read ({} before $$)
   * @property {any} plan Program's plan (errors, coll, warn, moves, T, P), null without one
   * @property {Record<string, number>} feedCalibration the $100 calibrated for each tooling set
   * @property {boolean} simulator the built-in simulator is connected
   * @property {{Y: number, Z: number, A: number} | null} [workZero] the bend zero (G54) the setup stored, in
   *   machine coordinates; null when this app never recorded one
   * @property {number[] | null} [wco] the work offset the board last reported (WCO), null before the first one
   * @property {boolean} [feedMonitor] the feed monitor (Pico) is connected
   */

  /* a work offset within this of the stored bend zero matches (mm on Y, degrees on Z and A) */
  const ZERO_TOLERANCE = 0.01;
  const ZERO_AXES = Object.freeze({ Y: 1, Z: 2, A: 3 });

  /**
   * A text's short hash (FNV-1a), for telling plans apart.
   * @param {string} text
   */
  function hashText(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  /**
   * The $100 for a tooling set: a feed calibration on that set wins over the CAD value.
   * @param {{set?: unknown, s100?: number} | null} tooling
   * @param {Record<string, number>} calibration
   * @returns {number | null}
   */
  function s100For(tooling, calibration) {
    if (!tooling || !tooling.set) return null;
    const cal = calibration[/** @type {string} */ (tooling.set)];
    return isFinite(cal) && cal > 0 ? +cal : /** @type {number} */ (tooling.s100);
  }

  /**
   * How far the plan moves each axis (from 0), over all its moves.
   * @param {unknown[]} moves
   * @returns {Record<string, [number, number]>}
   */
  function axisRanges(moves) {
    const S = sim();
    /** @type {Record<string, [number, number]>} */
    const range = { X: [0, 0], Y: [0, 0], Z: [0, 0], A: [0, 0] };
    for (const m of moves) {
      const r = S.moveRange(m);
      for (const a in range) {
        range[a][0] = Math.min(range[a][0], ...r[a]);
        range[a][1] = Math.max(range[a][1], ...r[a]);
      }
    }
    return range;
  }

  /**
   * The axes whose travel the plan needs beyond the board's max travel ($130 to $133).
   * @param {Record<string, [number, number]>} range
   * @param {Record<string, string>} settings
   * @returns {string[]} in words
   */
  function softLimitProblems(range, settings) {
    const bad = [];
    for (const a in TRAVEL_SETTING) {
      const setting = /** @type {Record<string, number>} */ (TRAVEL_SETTING)[a],
        travel = parseFloat(settings[setting]),
        need = range[a][1] - range[a][0];
      if (isFinite(travel) && need > travel + 1e-6)
        bad.push(`${a} needs ${need.toFixed(1)} but $${setting} is ${travel}`);
    }
    return bad;
  }

  /**
   * Why a program may not start or resume now because the machine has no home ('' = fine). With homing off
   * ($22=0) nothing is required; with homing on, or with the settings not read yet, the machine must have been
   * homed since connecting and since anything that made it lose its position (a driver alarm, the E-stop, an
   * alarm). Start, Resume, cycle start and the feed monitor's Continue all ask this.
   * @param {Record<string, string>} settings the board's $ settings as read ({} before $$)
   * @param {boolean} homed
   * @returns {string}
   */
  function notHomedReason(settings, homed) {
    if (homed || (settings || {})[22] === '0') return '';
    return 'the machine is not homed (since connecting, a driver alarm or the E-stop). Home ($H) first';
  }

  /**
   * The feed monitor: required on the real machine (it watches the driver alarms, the lid and the buttons), a
   * warning only on the simulator. feed-core.js monitorMissing refuses Start and Resume the same way.
   * @param {PreflightFacts} facts
   * @returns {Item}
   */
  function feedMonitorItem(facts) {
    if (facts.feedMonitor) return { status: STATUS.OK, text: 'Feed monitor connected' };
    if (facts.simulator)
      return {
        status: STATUS.WARN,
        text: 'Feed monitor not connected (fine on the simulator; the real machine needs it)',
      };
    return {
      status: STATUS.BAD,
      text: 'The feed monitor is not connected. It watches the driver alarms, the lid and the buttons, so the real machine needs it. Connect it in the feed card.',
    };
  }

  /**
   * The machine: connected, idle, not blocked by an interlock, homed.
   * @param {PreflightFacts} facts
   * @returns {Item[]}
   */
  function machineItems(facts) {
    const { connected, state, settings } = facts;
    /** @type {Item[]} */
    const items = [
      {
        status: connected ? STATUS.OK : STATUS.BAD,
        text: connected ? 'Machine connected' : 'The machine is not connected',
      },
      {
        status: state === 'Idle' ? STATUS.OK : STATUS.BAD,
        text:
          state === 'Idle'
            ? 'GRBL is idle'
            : `GRBL is ${state}${state === 'Alarm' ? ': home ($H) or unlock ($X) first' : state === 'Door' ? ': close the lid' : ''}`,
      },
    ];
    if (facts.interlock) items.push({ status: STATUS.BAD, text: `Interlock: ${facts.interlock}` });
    if (connected) items.push(feedMonitorItem(facts));
    if (settings[22] !== '0')
      items.push({
        status: notHomedReason(settings, facts.homed) ? STATUS.BAD : STATUS.OK,
        text: facts.homed
          ? 'Homed since connecting'
          : 'Not homed since connecting (or since a driver alarm or the E-stop). Home ($H) first: with soft and hard limits off, nothing else keeps the pins, disc and head inside their travel.',
      });
    else
      items.push({
        status: STATUS.WARN,
        text: 'Homing is off ($22=0): the pins must be down, the disc at the fork (Z0) and the head at A0 before starting.',
      });
    if (!Object.keys(settings).length)
      items.push({
        status: STATUS.WARN,
        text: 'Board settings not read yet, so soft limits are not checked.',
      });
    return items;
  }

  /**
   * The plan: no errors, no collisions, inside the soft limits.
   * @param {any} plan
   * @param {Record<string, string>} settings
   * @returns {Item[]}
   */
  function planItems(plan, settings) {
    /** @type {Item[]} */
    const items = [];
    const errors = (plan.errors || []).length;
    if (errors)
      items.push({
        status: STATUS.BAD,
        text: `The plan has ${errors} error${errors > 1 ? 's' : ''} (${String(plan.errors[0].msg || plan.errors[0])}${errors > 1 ? ', …' : ''}). Fix it in Program first.`,
      });
    items.push({
      status: plan.coll ? STATUS.BAD : plan.warn ? STATUS.WARN : STATUS.OK,
      text: plan.coll
        ? `The plan still has ${plan.coll} collision${plan.coll > 1 ? 's' : ''}. Fix it in Program first.`
        : plan.warn
          ? `Plan clears, with ${plan.warn} close call${plan.warn > 1 ? 's' : ''}.`
          : 'The plan clears the machine',
    });
    if (settings[20] === '1') {
      const bad = softLimitProblems(axisRanges(plan.moves), settings);
      items.push({
        status: bad.length ? STATUS.BAD : STATUS.OK,
        text: bad.length
          ? `Soft limits ($20=1) would stop the run: ${bad.join('; ')}. Raise the max travel or turn soft limits off for the feed axis.`
          : 'The plan fits inside the soft limits',
      });
    }
    return items;
  }

  /**
   * The feed steps: $100 must match the tooling set (a warning only on the simulator). Offers to write it.
   * @param {PreflightFacts} facts
   * @returns {Item | null}
   */
  function feedStepsItem(facts) {
    const T = facts.plan.T,
      want = s100For(T, facts.feedCalibration),
      cur = parseFloat(facts.settings[100]);
    if (!want || !Object.keys(facts.settings).length || !isFinite(cur)) return null;
    const ok = Math.abs(cur - want) <= S100_TOLERANCE,
      calibrated = facts.feedCalibration[T.set];
    return {
      status: ok ? STATUS.OK : facts.simulator ? STATUS.WARN : STATUS.BAD,
      text: ok
        ? `Feed steps match tooling set ${T.set} ($100=${cur})`
        : `$100 is ${cur}, but tooling set ${T.set} for Ø${T.wireD} wire needs ${want}${calibrated ? ' (your calibration)' : ' (CAD value)'}. Lengths would be ${((cur / want - 1) * 100).toFixed(1)} % off.`,
      ...(ok ? {} : { fix: { label: `Write $100=${want}`, s100: want, set: T.set } }),
    };
  }

  /**
   * The bend zero (G54 Y0 Z0 A0) as the setup stored it, in machine coordinates (wirecam.g54), or null.
   * Not part of the setup backup: it belongs to the board it was stored on.
   * @param {unknown} v
   * @returns {{Y: number, Z: number, A: number, t: number} | null}
   */
  function cleanWorkZero(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const o = /** @type {Record<string, unknown>} */ (v);
    const num = (/** @type {unknown} */ x) =>
      typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e5 ? x : null;
    const Y = num(o.Y),
      Z = num(o.Z),
      A = num(o.A);
    if (Y == null || Z == null || A == null) return null;
    return { Y, Z, A, t: num(o.t) || 0 };
  }

  /**
   * The bend zero: every program starts from G54 Y0 Z0 A0, so the work offset must still be where the setup
   * stored it. A zero changed since (a G10 or G92 from the console, a reset board) bends every part wrong.
   * @param {PreflightFacts} facts
   * @returns {Item | null} null when not connected
   */
  function zeroItem(facts) {
    if (!facts.connected) return null;
    const zero = facts.workZero;
    if (!zero)
      return {
        status: STATUS.WARN,
        text: 'The bend zero (G54) was not recorded by this app, so it is not checked. Store it again in Machine setup (pins straddling the wire, bend plane level).',
      };
    const wco = facts.wco;
    if (!wco)
      return {
        status: STATUS.WARN,
        text: 'The board has not reported its work offset yet. Press Check again in a moment.',
      };
    const moved = [];
    for (const [axis, i] of Object.entries(ZERO_AXES)) {
      const now = +wco[i],
        want = /** @type {Record<string, number>} */ (zero)[axis];
      if (!(Math.abs(now - want) <= ZERO_TOLERANCE))
        moved.push(`${axis} ${isFinite(now) ? now.toFixed(2) : '?'} instead of ${want.toFixed(2)}`);
    }
    return moved.length
      ? {
          status: STATUS.BAD,
          text: `The bend zero (G54) moved since the setup stored it: ${moved.join(', ')}. Every bend would land wrong. Store the zero again in Machine setup, or put it back.`,
        }
      : { status: STATUS.OK, text: 'Bend zero (G54) where the setup stored it' };
  }

  /**
   * The list the "Before starting" dialog shows.
   * @param {PreflightFacts} facts
   * @returns {Item[]}
   */
  function checkItems(facts) {
    const items = machineItems(facts);
    const zero = zeroItem(facts);
    if (zero) items.push(zero);
    const plan = facts.plan;
    if (!plan) {
      /* a file opened in Control, or a plan changed since its G-code was sent: nothing checked its moves */
      items.push({
        status: STATUS.WARN,
        text: 'This program was not simulated: no plan in Program matches it, so its moves were not checked for collisions or travel. Plan the part in Program and send it to Control to check it.',
      });
      return items;
    }
    items.push(...planItems(plan, facts.settings));
    const feed = feedStepsItem(facts);
    if (feed) items.push(feed);
    if (plan.P && plan.P.lidMode === 1)
      items.push({
        status: facts.state === 'Door' ? STATUS.BAD : STATUS.OK,
        text: facts.state === 'Door' ? 'The lid is open (door input)' : 'Lid closed (door input)',
      });
    return items;
  }

  /**
   * Start stays blocked while any item is bad.
   * @param {Item[]} items
   */
  const isBlocked = (items) => items.some((x) => x.status === STATUS.BAD);

  /**
   * What the operator confirms by ticking: the tooling, the wire, a clear bending area, and the lid when
   * the profile asks for it.
   * @param {any} plan
   * @returns {string[]}
   */
  function confirmations(plan) {
    const P = plan ? plan.P : {},
      T = plan ? plan.T : null;
    const list = [
      T
        ? `Pin set ${T.set || '?'} and the ${T.bore}×${T.bushOD} mm nozzle bushing are fitted`
        : 'The tooling for this program is fitted',
      plan
        ? `Ø${plan.part.wireD} mm ${plan.part.material || ''} wire is loaded, tip flush with the nozzle`
        : 'The wire is loaded',
      'Nothing loose in the bending area; hands clear',
    ];
    if (P.lidMode === 2) list.push('The lid is closed');
    return list;
  }

  const API = {
    STATUS,
    hashText,
    s100For,
    notHomedReason,
    feedMonitorItem,
    axisRanges,
    softLimitProblems,
    cleanWorkZero,
    zeroItem,
    checkItems,
    isBlocked,
    confirmations,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBPreflight = API;
})(typeof window !== 'undefined' ? window : globalThis);
