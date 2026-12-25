/* Wire Bender: what Control's run screen shows (no DOM; also runs in Node for the tests). From the
   machine and job facts it works out the state pill, the bend counter and progress bar, the time line,
   the bend ticks and the list of bends, the "Now" line, the bends a stopped run can resume from and the
   status-bar text. control.js gathers the facts, writes the results to the page and keeps every
   machine action (Start, Hold, Stop, Resume, step mode) where it was. */
(function (root) {
  'use strict';
  /* grbl-sender.js has the job states and the duration format */
  const load = typeof require !== 'undefined' ? require : null;
  const sender = () => root.WBGrblSender || load('./grbl-sender.js');

  /* the state pill: key, words, colour level */
  const STATE = {
    NOT_CONNECTED: 'notConnected',
    NO_PROGRAM: 'noProgram',
    PROMPT: 'prompt',
    OFF_PLAN: 'offPlan',
    HELD: 'held',
    CHECKING: 'checking',
    RUNNING: 'running',
    STOPPING: 'stopping',
    DONE: 'done',
    STOPPED: 'stopped',
    ALARM: 'alarm',
    READY: 'ready',
    NOT_READY: 'notReady',
  };
  const LABELS = {
    [STATE.NOT_CONNECTED]: 'Not connected',
    [STATE.NO_PROGRAM]: 'No program',
    [STATE.PROMPT]: 'Waiting for you',
    [STATE.OFF_PLAN]: 'Held: off the plan',
    [STATE.HELD]: 'Held',
    [STATE.CHECKING]: 'Checking',
    [STATE.RUNNING]: 'Running',
    [STATE.STOPPING]: 'Stopping',
    [STATE.DONE]: 'Done',
    [STATE.STOPPED]: 'Stopped',
    [STATE.ALARM]: 'Alarm',
    [STATE.READY]: 'Ready',
    [STATE.NOT_READY]: 'Not ready',
  };
  /* the remaining time is shown once this much of the part is made */
  const ETA_FROM = 0.02;

  /**
   * @typedef {object} RunFacts
   * @property {boolean} connected
   * @property {string} machineState GRBL's state: Idle, Run, Hold, Alarm, Door…
   * @property {boolean} hasJob
   * @property {string} [jobState] WBGrblSender.JOB
   * @property {boolean} [check] a check-mode run
   * @property {boolean} [offPlan] held because the machine left the planned path
   * @property {boolean} atPrompt the machine waits at an M0 prompt
   */

  /**
   * The state pill's key.
   * @param {RunFacts} facts
   * @returns {string} a STATE value (never NOT_READY: see stateOf)
   */
  function stateKey(facts) {
    const JOB = sender().JOB;
    if (!facts.connected) return STATE.NOT_CONNECTED;
    if (!facts.hasJob) return STATE.NO_PROGRAM;
    if (facts.atPrompt) return STATE.PROMPT;
    if (facts.offPlan) return STATE.OFF_PLAN;
    switch (facts.jobState) {
      case JOB.PAUSED:
        return STATE.HELD;
      case JOB.RUN:
        if (facts.check) return STATE.CHECKING;
        return facts.machineState === 'Hold' ? STATE.HELD : STATE.RUNNING;
      case JOB.STOPPING:
        return STATE.STOPPING;
      case JOB.DONE:
        return STATE.DONE;
      case JOB.STOPPED:
        return STATE.STOPPED;
      default:
        return facts.machineState === 'Alarm' ? STATE.ALARM : STATE.READY;
    }
  }

  /**
   * The state pill: key, words and colour level ('run', 'ok', 'warn', 'err' or 'off'). When the
   * readiness card lists something that blocks Start, control.js shows a ready machine's pill as
   * LABELS.notReady in 'warn'; the progress bar and status bar keep "Ready".
   * @param {RunFacts} facts
   * @returns {{key: string, label: string, level: string}}
   */
  function stateOf(facts) {
    const key = stateKey(facts);
    return { key, label: LABELS[key], level: levelOf(key, facts) };
  }

  /**
   * @param {string} key
   * @param {RunFacts} facts
   * @returns {string}
   */
  function levelOf(key, facts) {
    if (facts.atPrompt) return 'warn';
    if ((facts.hasJob && facts.offPlan) || facts.machineState === 'Alarm') return 'err';
    if (key === STATE.RUNNING || key === STATE.CHECKING) return 'run';
    if (key === STATE.DONE || key === STATE.READY) return 'ok';
    if (key === STATE.HELD || key === STATE.STOPPING) return 'warn';
    return 'off';
  }

  /**
   * True for the states the status bar shows with the progress figure.
   * @param {string} key
   * @returns {boolean}
   */
  function showsProgress(key) {
    return (
      key === STATE.RUNNING || key === STATE.PROMPT || key === STATE.HELD || key === STATE.OFF_PLAN
    );
  }

  /**
   * @typedef {object} PlanFacts
   * @property {number} moves number of planned moves
   * @property {number} nDesign bends of the part
   * @property {number} time cycle time (s)
   */
  /**
   * @typedef {object} JobProgress
   * @property {string} state WBGrblSender.JOB
   * @property {number} [k] the planned move the machine is on
   * @property {number} [lt] how far along that move (0..1)
   * @property {number} acked lines answered
   * @property {number} lines lines in the program
   */
  /**
   * The progress bar's fraction and the bend counter (HTML with numbers only). With a plan the
   * progress follows the planned moves; without one, the answered lines.
   * @param {PlanFacts | null} plan
   * @param {JobProgress | null} job
   * @param {boolean} busy the job is running, paused or stopping
   * @param {(k: number) => {dn?: number, of?: number, tail?: boolean} | null} bendOf the bend of move k
   * @returns {{fraction: number, bend: string}}
   */
  function progress(plan, job, busy, bendOf) {
    const JOB = sender().JOB;
    let fraction = job && job.lines ? job.acked / job.lines : 0;
    if (plan && job && (busy || job.state === JOB.DONE)) {
      const done = job.state === JOB.DONE;
      const k = done ? plan.moves : job.k || 0;
      fraction = Math.min(1, (k + (job.lt || 0)) / plan.moves);
      if (done)
        return {
          fraction,
          bend: plan.nDesign === 1 ? 'The bend is made' : `All ${plan.nDesign} bends made`,
        };
      const b = bendOf(Math.min(k, plan.moves - 1));
      const bend =
        b && b.dn ? `Bend <b>${b.dn}</b> of ${b.of}` : b && b.tail ? 'Tail: feed out' : 'Starting';
      return { fraction, bend };
    }
    if (plan)
      return {
        fraction,
        bend: `${plan.nDesign} bend${plan.nDesign === 1 ? '' : 's'} · about ${sender().formatDuration(plan.time)}`,
      };
    if (job)
      return { fraction, bend: `Line ${Math.min(job.acked + 1, job.lines)} of ${job.lines}` };
    return { fraction, bend: '' };
  }

  /**
   * The time line: elapsed, and the time left once the part is under way.
   * @param {{t0?: number, end?: number} | null} job
   * @param {number} now
   * @param {boolean} busy
   * @param {PlanFacts | null} plan
   * @param {number} fraction
   * @returns {string}
   */
  function timeText(job, now, busy, plan, fraction) {
    if (!job || !job.t0) return '';
    const dur = sender().formatDuration;
    const elapsed = ((job.end || now) - job.t0) / 1000;
    const left =
      busy && plan && fraction > ETA_FROM
        ? ` · about ${dur(Math.max(0, plan.time * (1 - fraction)))} left`
        : '';
    return dur(elapsed) + left;
  }

  /**
   * @typedef {object} PlanBend
   * @property {number} i
   * @property {number} dn the bend's number in the design
   * @property {number} theta
   * @property {number} A plane (°)
   * @property {{R: number} | null} [step] a stepped curve
   */
  /**
   * Where each design bend starts on the progress bar (percent of the moves), in bend order.
   * @param {{moves: {bend?: number}[], bends: PlanBend[]}} plan
   * @returns {{dn: number, left: string}[]}
   */
  function bendTicks(plan) {
    const first = new Map();
    plan.moves.forEach((move, k) => {
      const bend = plan.bends.find((b) => b.i === move.bend);
      if (bend && !first.has(bend.dn)) first.set(bend.dn, k);
    });
    return [...first].map(([dn, k]) => ({
      dn,
      left: ((k / plan.moves.length) * 100).toFixed(2),
    }));
  }

  /**
   * The bends list: one row per design bend (a stepped curve adds up its steps), marked 'done',
   * 'cur' (the one being made) or ''.
   * @param {PlanBend[]} bends
   * @param {{dn?: number, tail?: boolean} | null} current the bend being made, null when not running
   * @param {boolean} finished the part is done
   * @returns {{dn: number, mark: string, text: string, plane: string}[]}
   */
  function bendRows(bends, current, finished) {
    /** @type {Map<number, {dn: number, theta: number, step: {R: number} | null | undefined, A: number, n: number}>} */
    const groups = new Map();
    for (const b of bends) {
      const g = groups.get(b.dn) || { dn: b.dn, theta: 0, step: b.step, A: b.A, n: 0 };
      g.theta += b.theta;
      g.n++;
      groups.set(b.dn, g);
    }
    return [...groups.values()].map((g) => {
      const passed = current && ((current.dn || 0) > g.dn || current.tail);
      const mark = finished || passed ? 'done' : current && current.dn === g.dn ? 'cur' : '';
      return {
        dn: g.dn,
        mark,
        text: g.step
          ? `R ${g.step.R.toFixed(1)} curve, ${g.theta.toFixed(1)}° in ${g.n} steps`
          : `${g.theta.toFixed(1)}°`,
        plane: g.A.toFixed(1),
      };
    });
  }

  /**
   * The "Now" line's clearance words for the current move (the part name is escaped by the caller).
   * @param {{lvl: string, c?: {c: number, prim?: {n: string}} | null}} info
   * @param {(name: string) => string} partName a machine part as messages name it (sim-model.js)
   * @returns {{lead: string, part: string} | null} null: nothing nearby
   */
  function clearanceOf(info, partName) {
    if (!(info.c && info.c.prim)) return null;
    return {
      lead:
        info.lvl === 'err' ? 'Touching the ' : 'Clearance ' + info.c.c.toFixed(1) + ' mm to the ',
      part: partName(info.c.prim.n),
    };
  }

  /**
   * The bends a stopped run can resume from, the one where it stopped selected.
   * @param {number} bends
   * @param {number} stoppedAt
   * @returns {{value: number, label: string, selected: boolean}[]}
   */
  function resumeOptions(bends, stoppedAt) {
    return Array.from({ length: bends }, (_, i) => {
      const dn = i + 1;
      return {
        value: dn,
        label: `Bend ${dn}${dn === stoppedAt ? ' (where it stopped)' : ''}`,
        selected: dn === stoppedAt,
      };
    });
  }

  /**
   * The status bar's text and level for Control.
   * @param {{key: string, label: string, level: string}} state
   * @param {number} fraction
   * @param {boolean} withPercent a plan is open and the job is busy
   * @returns {{text: string, level: string}}
   */
  function statusLine(state, fraction, withPercent) {
    const text = showsProgress(state.key)
      ? `${state.label}${withPercent ? ' · ' + Math.round(fraction * 100) + '%' : ''}`
      : state.label;
    const level = state.level === 'off' ? '' : state.level === 'run' ? 'ok' : state.level;
    return { text, level };
  }

  const API = {
    STATE,
    LABELS,
    stateOf,
    showsProgress,
    progress,
    timeText,
    bendTicks,
    bendRows,
    clearanceOf,
    resumeOptions,
    statusLine,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBRunScreen = API;
})(typeof window !== 'undefined' ? window : globalThis);
