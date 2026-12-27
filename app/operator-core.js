/* Wire Bender: what the operator's controls do in each machine state (no DOM; also runs in Node).
   Control (control.js) and its run screen ask this module three things and draw the answer:
   - keyAction(): which machine action a key press means (Space holds, Escape stops, arrows jog only when
     keyboard jog is switched on), so a stray key never moves the machine;
   - safetyBar(): the always-visible bar with the state, the axis positions and the Hold and Stop buttons;
   - runButtons(): which of Start, Hold and Stop the run screen shows and enables;
   - interlockStop(): how to stop motion when a driver alarm, the lid or the feed hold button trips;
   - closingStop(): how to stop motion when the window closes or the page reloads.
   Nothing here sends bytes to the machine: it returns named actions, and control.js runs them through the
   handlers that already exist (feed hold, cycle start, job pause and job stop). */
(function (root) {
  'use strict';

  /* GRBL machine states (the part of the status report before ':') and the app's own link states */
  const MACHINE_STATES = {
    IDLE: 'Idle',
    RUN: 'Run',
    JOG: 'Jog',
    HOME: 'Home',
    HOLD: 'Hold',
    DOOR: 'Door',
    ALARM: 'Alarm',
    CHECK: 'Check',
    SLEEP: 'Sleep',
    DISCONNECTED: 'Disconnected',
    CONNECTING: 'Connecting',
    NO_RESPONSE: 'No response',
  };
  /* the colour class each state is drawn with */
  const STATE_TONE = {
    Idle: 'ok',
    Run: 'run',
    Jog: 'run',
    Home: 'run',
    Hold: 'warn',
    Door: 'warn',
    Alarm: 'err',
    Check: 'mute',
    Sleep: 'mute',
    Disconnected: 'off',
    Connecting: 'mute',
    'No response': 'err',
  };
  /* the job states control.js uses (G.job.state) */
  const JOB_STATES = {
    READY: 'ready',
    RUN: 'run',
    PAUSED: 'paused',
    STOPPING: 'stopping',
    STOPPED: 'stopped',
    DONE: 'done',
  };
  /* what a key press asks for */
  const KEY_ACTIONS = {
    HOLD: 'hold',
    STOP: 'stop',
    JOG_CANCEL: 'jogCancel',
    CLOSE_RUN: 'closeRun',
    JOG: 'jog',
  };
  /* what the Hold button of the safety bar does now */
  const HOLD_ACTIONS = {
    PAUSE_JOB: 'pauseJob' /* the program runs: pause it (feed hold) */,
    RESUME_JOB: 'resumeJob' /* the program is paused: carry on (cycle start) */,
    FEED_HOLD: 'feedHold' /* other motion (jog, homing, MDI): hold it */,
    CYCLE_START: 'cycleStart' /* held outside a program: carry on */,
    CANCEL_NEXT: 'cancelNext' /* the next part of a batch is about to start: it does not */,
  };
  /* arrow and page keys → [index into the enabled axes, direction] (X ←→, Y ↑↓, Z page up/down) */
  const JOG_KEYS = {
    ArrowRight: [0, 1],
    ArrowLeft: [0, -1],
    ArrowUp: [1, 1],
    ArrowDown: [1, -1],
    PageUp: [2, 1],
    PageDown: [2, -1],
  };

  /**
   * The machine state without its sub-state ('Hold:0' → 'Hold').
   * @param {string} [state]
   * @returns {string}
   */
  function baseState(state) {
    return String(state || '').split(':')[0];
  }
  /**
   * The machine moves (or is about to): a program line, a jog or homing.
   * @param {string} [state] GRBL state
   * @returns {boolean}
   */
  function isMoving(state) {
    const s = baseState(state);
    return s === MACHINE_STATES.RUN || s === MACHINE_STATES.JOG || s === MACHINE_STATES.HOME;
  }
  /**
   * A program is running or paused (it still owns the machine).
   * @param {string} [jobState]
   * @returns {boolean}
   */
  function isJobActive(jobState) {
    return jobState === JOB_STATES.RUN || jobState === JOB_STATES.PAUSED;
  }

  /**
   * @typedef {object} KeyEvent
   * @property {string} key KeyboardEvent.key
   * @property {boolean} [repeat] the key is held down and repeating
   * @property {boolean} [modifier] Ctrl, Alt or Meta is held
   * @property {boolean} [typing] focus is in a text field, a select or a text area
   * @property {boolean} [dialogOpen] a dialog is open over the page (it owns Escape)
   */
  /**
   * @typedef {object} KeyContext
   * @property {boolean} connected
   * @property {string} [state] GRBL state
   * @property {boolean} [controlShown] the Control workspace is on screen
   * @property {boolean} [runOpen] the run screen is open
   * @property {boolean} [nextPartDue] the next part of a batch starts by itself in a moment
   * @property {boolean} [keyboardJog] arrow-key jogging is switched on
   * @property {boolean} [homing] the app is homing (target search or $H)
   */
  /**
   * What a key press asks the machine to do. Space holds and Escape stops only while the machine moves (or the next
   * part of a batch is about to start), so the keys keep their usual meaning the rest of the time. Escape during a jog cancels the jog. Arrow keys jog only
   * when keyboard jog is on, Control is shown, the run screen is closed and nothing has the keyboard.
   * @param {KeyEvent} ev
   * @param {KeyContext} ctx
   * @returns {{action: string, axis?: number, dir?: number} | null}
   */
  function keyAction(ev, ctx) {
    if (!ev || ev.modifier || !ctx || !ctx.connected) return null;
    if (ev.key === 'Escape') return escapeAction(ev, ctx);
    if (ev.typing || ev.dialogOpen || ev.repeat) return null;
    if (ev.key === ' ' || ev.key === 'Spacebar')
      return isMoving(ctx.state) || ctx.homing || ctx.nextPartDue
        ? { action: KEY_ACTIONS.HOLD }
        : null;
    const jogKey = JOG_KEYS[ev.key];
    if (jogKey && ctx.keyboardJog && ctx.controlShown && !ctx.runOpen)
      return { action: KEY_ACTIONS.JOG, axis: jogKey[0], dir: jogKey[1] };
    return null;
  }
  /* Escape: cancel a jog, stop other motion, or close the run screen when nothing moves */
  function escapeAction(ev, ctx) {
    if (ctx.homing) return { action: KEY_ACTIONS.STOP };
    if (baseState(ctx.state) === MACHINE_STATES.JOG) return { action: KEY_ACTIONS.JOG_CANCEL };
    if (isMoving(ctx.state) || ctx.nextPartDue) return { action: KEY_ACTIONS.STOP };
    if (ctx.runOpen && !ev.dialogOpen) return { action: KEY_ACTIONS.CLOSE_RUN };
    return null;
  }

  /**
   * The jog buttons work: connected, not in alarm, no program owns the machine and the app is not homing.
   * @param {{connected: boolean, state?: string, jobState?: string, homing?: boolean}} s
   * @returns {boolean}
   */
  function canJog(s) {
    if (!s || !s.connected || s.homing) return false;
    if (baseState(s.state) === MACHINE_STATES.ALARM) return false;
    return !isJobActive(s.jobState);
  }

  /* a jog without a known travel (not homed, and always the feed) moves this far at most, in mm or degrees, so
     a lost button release can't run an axis into its end or wind the head */
  const JOG_BLIND = Object.freeze({ X: 100, Y: 5, Z: 45, A: 90 });

  /**
   * The jogs sent on one axis and not yet seen finished. GRBL queues jogs and the reported position lags, so
   * the next jog is measured from every place the axis can come to rest: where it was reported, where each
   * queued jog ends, and anywhere between (a cancel stops it on the way).
   * @typedef {{lo: number, hi: number, end: number, open: number}} JogSpan
   *   lo, hi: the range of rest positions; end: where the last jog sent ends; open: jog lines not answered yet
   */

  /**
   * How far one jog may go. Soft and hard limits are off on this machine ($20=0, $21=0), so the app bounds every
   * jog itself: a homed Y, Z or A stays inside its travel (work coordinates), counting the jogs already sent.
   * @param {{axis: string, dir: number, pos: number, homed: boolean, limits?: [number, number],
   *   span?: JogSpan | null}} j
   *   pos: the work position last reported; limits: the axis travel (preflight-core.js travelLimits)
   * @returns {number} mm or degrees, 0 at the end of the travel
   */
  function jogRoom(j) {
    const blind = JOG_BLIND[/** @type {keyof typeof JOG_BLIND} */ (j.axis)] || 10;
    if (j.axis === 'X' || !j.homed || !j.limits || !isFinite(j.pos)) return blind;
    const lo = j.span ? Math.min(j.span.lo, j.pos) : j.pos,
      hi = j.span ? Math.max(j.span.hi, j.pos) : j.pos;
    return Math.max(0, j.dir > 0 ? j.limits[1] - hi : lo - j.limits[0]);
  }

  /**
   * A jog of `delta` was sent while the axis was reported at `pos`.
   * @param {JogSpan | null} span the jogs sent before it, or null
   * @param {number} pos work position last reported
   * @param {number} delta signed distance of the new jog
   * @returns {JogSpan}
   */
  function jogSent(span, pos, delta) {
    const end = (span ? span.end : pos) + delta;
    return {
      lo: Math.min(span ? span.lo : pos, pos, end),
      hi: Math.max(span ? span.hi : pos, pos, end),
      end,
      open: (span ? span.open : 0) + 1,
    };
  }

  /**
   * GRBL answered one jog line (ok, error, or dropped by a reset).
   * @param {JogSpan | null} span
   * @returns {JogSpan | null}
   */
  function jogAnswered(span) {
    return span && { ...span, open: Math.max(0, span.open - 1) };
  }

  /**
   * A status report came in. The span is over (null) once every jog line is answered and the machine neither
   * jogs nor holds a jog: an Idle report can still be from before GRBL read a line it has not answered.
   * @param {JogSpan | null} span
   * @param {string} [state] the reported machine state
   * @returns {JogSpan | null}
   */
  function jogSettled(span, state) {
    if (!span || span.open > 0) return span;
    const s = baseState(state);
    const pending =
      s === MACHINE_STATES.JOG || s === MACHINE_STATES.HOLD || s === MACHINE_STATES.DOOR;
    return pending ? span : null;
  }

  /**
   * What the Hold button of the safety bar does, or null when there is nothing to hold.
   * @param {{connected: boolean, state?: string, jobState?: string, nextPartDue?: boolean, homing?: boolean}} s
   * @returns {string | null} one of HOLD_ACTIONS
   */
  function holdAction(s) {
    if (!s || !s.connected) return null;
    if (s.jobState === JOB_STATES.RUN) return HOLD_ACTIONS.PAUSE_JOB;
    if (s.jobState === JOB_STATES.PAUSED) return HOLD_ACTIONS.RESUME_JOB;
    const st = baseState(s.state);
    if (st === MACHINE_STATES.HOLD) return HOLD_ACTIONS.CYCLE_START;
    if (isMoving(st) || s.homing) return HOLD_ACTIONS.FEED_HOLD;
    if (s.nextPartDue) return HOLD_ACTIONS.CANCEL_NEXT;
    return null;
  }
  const HOLD_LABEL = {
    pauseJob: 'Hold',
    feedHold: 'Hold',
    resumeJob: 'Resume',
    cycleStart: 'Resume',
  };

  /**
   * @typedef {object} BarAxis
   * @property {string} k axis letter
   * @property {string} [label] e.g. "Bend"
   * @property {string} [unit] "mm" or "°"
   * @property {number} [value] work position
   */
  /** an interlock reason as a line of its own: "the lid is open" → "The lid is open" ('' stays '') */
  function interlockText(why) {
    const t = why ? String(why) : '';
    return t && t.charAt(0).toUpperCase() + t.slice(1);
  }
  /** the safety bar's Hold button: it never offers a resume while an interlock (why) is active */
  function barHold(action, why) {
    const resume = action === HOLD_ACTIONS.RESUME_JOB || action === HOLD_ACTIONS.CYCLE_START;
    return {
      action,
      label: (action && HOLD_LABEL[action]) || 'Hold',
      enabled: !!action && !(why && resume),
    };
  }
  /**
   * What the always-visible safety bar shows. `interlock` is why nothing may move or resume now (E-stop, driver
   * alarm, lid, feed monitor; '' = fine): the bar names it, and its Hold button doesn't offer a resume meanwhile.
   * @param {{connected: boolean, state?: string, jobState?: string, homing?: boolean, axes?: BarAxis[],
   *   interlock?: string, nextPartDue?: boolean}} s
   * @returns {{state: string, tone: string, axes: {k: string, label: string, text: string, unit: string}[],
   *   hold: {action: string | null, label: string, enabled: boolean}, stop: {enabled: boolean}, interlock: string}}
   */
  function safetyBar(s) {
    const connected = !!(s && s.connected);
    const st = connected ? baseState(s.state) || 'Connected' : MACHINE_STATES.DISCONNECTED;
    const state = connected && s.homing && st !== MACHINE_STATES.ALARM ? 'Homing' : st;
    const tone = state === 'Homing' ? 'run' : STATE_TONE[st] || 'mute';
    const axes = ((s && s.axes) || []).map((a) => ({
      k: a.k,
      label: a.label || '',
      unit: a.unit || 'mm',
      text: connected && Number.isFinite(a.value) ? (+a.value).toFixed(2) : '—',
    }));
    const moving = connected && (isMoving(st) || !!s.homing);
    const why = connected ? interlockText(s.interlock) : '';
    return {
      state,
      tone,
      axes,
      hold: barHold(holdAction(s), why),
      stop: { enabled: connected && (moving || isJobActive(s.jobState) || !!s.nextPartDue) },
      interlock: why,
    };
  }

  /**
   * A program can be held or resumed: not at a prompt (that has its own button), and no resume under an interlock.
   * @param {{jobState?: string, atPrompt?: boolean, interlock?: string}} s
   */
  function canHold(s) {
    const resume = s.jobState === JOB_STATES.PAUSED;
    return isJobActive(s.jobState) && !s.atPrompt && !(resume && s.interlock);
  }

  /**
   * Which run screen buttons show and work. Start is only shown while no program runs; Hold only while one does;
   * Stop is always there (greyed when there is nothing to stop) so it never moves. While an interlock is active
   * (`interlock` names it) a paused program's Resume is greyed. In the seconds before the next part of a batch
   * starts by itself (`nextPartDue`) Hold and Stop work as if it ran already: they keep it from starting.
   * @param {{connected: boolean, state?: string, jobState?: string, hasJob?: boolean, atPrompt?: boolean,
   *   interlock?: string, nextPartDue?: boolean}} s
   * @returns {{start: {shown: boolean, enabled: boolean, label: string},
   *   hold: {shown: boolean, enabled: boolean, label: string, resume: boolean},
   *   stop: {shown: boolean, enabled: boolean}}}
   */
  function runButtons(s) {
    const connected = !!(s && s.connected);
    const jobState = s && s.hasJob ? s.jobState : undefined;
    const due = connected && !!s.nextPartDue;
    const active = isJobActive(jobState) || jobState === JOB_STATES.STOPPING || due;
    const finished = jobState === JOB_STATES.DONE || jobState === JOB_STATES.STOPPED;
    const paused = jobState === JOB_STATES.PAUSED;
    return {
      start: {
        shown: !active,
        enabled:
          connected && !!(s && s.hasJob) && !active && baseState(s.state) === MACHINE_STATES.IDLE,
        label: finished ? 'Run again' : 'Start',
      },
      hold: {
        shown: active,
        enabled: due || (connected && active && canHold(s)),
        label: paused ? 'Resume' : 'Hold',
        resume: paused,
      },
      stop: { shown: true, enabled: connected && active },
    };
  }

  /* how an interlock (driver alarm, lid, feed hold button) stops what is moving */
  const STOP_ACTIONS = {
    PAUSE_JOB: 'pauseJob',
    RESET: 'reset',
    JOG_CANCEL: 'jogCancel',
    FEED_HOLD: 'feedHold',
  };
  /* a status report received this long after a move was sent shows that move (the app polls every 200 ms) */
  const STATUS_SETTLE_MS = 500;

  /**
   * How to stop motion when an interlock trips. A running program pauses, homing is reset (GRBL can't hold a
   * homing cycle), a jog or other move is held. The app's status lags by up to one poll, so a move sent since
   * the last settled status report counts as started: a $H is reset, a jog cancelled, anything else held.
   * @param {{connected: boolean, state?: string, jobState?: string,
   *   lastMove?: {line: string, t: number} | null, lastStatus?: number}} s
   *   lastMove: the last move the app sent outside a program, with the time it went out (ms);
   *   lastStatus: when the last status report arrived (ms)
   * @returns {string | null} one of STOP_ACTIONS, or null when nothing moves
   */
  function interlockStop(s) {
    if (!s || !s.connected) return null;
    if (s.jobState === JOB_STATES.RUN) return STOP_ACTIONS.PAUSE_JOB;
    const st = baseState(s.state);
    const move = s.lastMove;
    const unseen = !!move && !((s.lastStatus || 0) >= move.t + STATUS_SETTLE_MS);
    const line = unseen ? String(move.line).replace(/\s+/g, '').toUpperCase() : '';
    if (st === MACHINE_STATES.HOME || line.startsWith('$H')) return STOP_ACTIONS.RESET;
    if (isMoving(st)) return STOP_ACTIONS.FEED_HOLD;
    if (line.startsWith('$J=')) return STOP_ACTIONS.JOG_CANCEL;
    if (unseen) return STOP_ACTIONS.FEED_HOLD;
    return null;
  }

  /**
   * How to stop motion when the page goes away (the window closes, a reload): nothing sends lines or watches the
   * machine after that. A program is held, homing is reset, a jog is cancelled, any other move is held.
   * @param {{connected: boolean, state?: string, jobActive?: boolean,
   *   lastMove?: {line: string, t: number} | null, lastStatus?: number}} s
   *   jobActive: program lines are streaming or held (not a check run); the rest as for interlockStop
   * @returns {string | null} STOP_ACTIONS.FEED_HOLD, RESET or JOG_CANCEL, or null when nothing moves
   */
  function closingStop(s) {
    if (s && s.connected && s.jobActive) return STOP_ACTIONS.FEED_HOLD;
    return interlockStop({ ...s, jobState: undefined });
  }

  /**
   * May a test move of `delta` on `axis`, from work position `pos`, run? Soft and hard limits are off on this
   * machine, so the app keeps Y, Z and A inside their travel itself: the pins 0 (down) to lift, the disc ±zTravel,
   * the head ±rotLimit (its cables; 0 = it may not turn, as in the planner). The feed (X) has no end.
   * @param {string} axis X, Y, Z or A
   * @param {number} pos work position now (mm or degrees)
   * @param {number} delta the move (mm or degrees)
   * @param {{lift?: number, zTravel?: number, rotLimit?: number}} [limits]
   * @returns {string} '' when it fits, else why not in words
   */
  function testMoveRoom(axis, pos, delta, limits = {}) {
    if (axis === 'X') return '';
    const num = (/** @type {unknown} */ v, /** @type {number} */ d) =>
      typeof v === 'number' && isFinite(v) ? v : d;
    const rot = num(limits.rotLimit, 180);
    const range = /** @type {Record<string, [number, number, string, string]>} */ ({
      Y: [0, num(limits.lift, 10), 'mm', 'the pin lift'],
      Z: [-num(limits.zTravel, 155), num(limits.zTravel, 155), '°', 'the bend disc'],
      A: [-rot, rot, '°', 'the head'],
    })[axis];
    if (!range) return 'Unknown axis ' + axis;
    if (!isFinite(pos))
      return `The position of ${range[3]} is not known yet. Connect and home first.`;
    const to = pos + delta,
      [lo, hi, unit, name] = range,
      f = (/** @type {number} */ v) =>
        String(Math.round(v * 100) / 100) + (unit === '°' ? '°' : ' mm');
    if (to >= lo - 0.01 && to <= hi + 0.01 && pos >= lo - 0.01 && pos <= hi + 0.01) return '';
    return `That move would take ${name} from ${f(pos)} to ${f(to)}, outside ${f(lo)} to ${f(hi)}. Move it towards 0 first or use a shorter move.`;
  }

  /**
   * Why a machine test may not move `axis` by `delta` ('' = it may). Y, Z and A need a homed machine: before
   * homing the board counts from wherever each axis stood at power-on, so the travel check (testMoveRoom) would
   * pass on a made-up position. The feed (X) has no end and no home.
   * @param {{axis: string, pos: number, delta: number, homed: boolean,
   *   limits?: {lift?: number, zTravel?: number, rotLimit?: number}}} move
   *   pos: work position now; delta: the move (mm or degrees); homed: the machine is homed
   * @returns {string} '' when the move may run, else why not in words
   */
  function testMoveRefusal(move) {
    if (move.axis !== 'X' && !move.homed)
      return `The machine is not homed, so the app does not know where ${move.axis} stands and can't keep this move inside its travel. Home first.`;
    return testMoveRoom(move.axis, move.pos, move.delta, move.limits);
  }

  /**
   * Go to zero: the pins down first, then the head, then the disc, one axis at a time and never the feed, so
   * nothing swings through the wire with the pins up and the wire is never pulled back.
   * @param {string[]} axes the axis letters shown in Control
   * @returns {string[]} the lines to send
   */
  function goToZeroLines(axes) {
    const on = new Set(axes);
    return ['Y', 'A', 'Z'].filter((k) => on.has(k)).map((k, i) => `${i ? '' : 'G90 '}G0 ${k}0`);
  }

  const API = {
    MACHINE_STATES,
    STATE_TONE,
    JOB_STATES,
    KEY_ACTIONS,
    HOLD_ACTIONS,
    STOP_ACTIONS,
    STATUS_SETTLE_MS,
    JOG_KEYS,
    baseState,
    isMoving,
    isJobActive,
    keyAction,
    canJog,
    JOG_BLIND,
    jogRoom,
    jogSent,
    jogAnswered,
    jogSettled,
    holdAction,
    safetyBar,
    runButtons,
    interlockStop,
    closingStop,
    testMoveRoom,
    testMoveRefusal,
    goToZeroLines,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBOperator = API;
})(typeof window !== 'undefined' ? window : globalThis);
