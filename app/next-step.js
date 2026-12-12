/* Wire Bender: the next step (no DOM; also runs in Node for the tests). One button under the ribbon always
   says what to do next: draw, fix the drawing, fix a hit, check the plan, send it, connect, start the part.
   This file decides which step it is and its words; design.js gathers the facts and does the step.

   The facts are read in the order below, and only as far as the decision needs them, so design.js can pass
   getters for the costly ones (the plan, the G-code that was sent). */
(function (root) {
  'use strict';
  /* grbl-sender.js loads after this file in the page, so its job states are read when they are needed */
  const load = typeof require !== 'undefined' ? require : null;
  const jobStates = () => (root.WBGrblSender || load('./grbl-sender.js')).JOB;

  /* what the button does when pressed; design.js maps each one to the workspace and control it opens */
  const ACTION = Object.freeze({
    OPEN_RUN: 'openRun',
    SHOW_RUN: 'showRun',
    DRAW: 'draw',
    SHOW_CHECK: 'showCheck',
    OPEN_FIX: 'openFix',
    SEND_FROM_PROGRAM: 'sendFromProgram',
    OPEN_PROGRAM: 'openProgram',
    SEARCH_PLAN: 'searchPlan',
    SEND: 'send',
    CONNECT: 'connect',
    START_PART: 'startPart',
  });

  /**
   * @typedef {object} NextStepFacts
   * @property {string | null} jobState the loaded job's state (WBGrblSender.JOB), null without a job
   * @property {number} points bend points in the part
   * @property {number} drawingErrors errors in Design's drawing check
   * @property {boolean} machineCheckRunning the background check on the machine is running
   * @property {{coll: boolean, errors: unknown[], hit?: {pt: number, prim: string}} | null} machineCheck its result
   * @property {string} workspace 'design', 'program' or 'control'
   * @property {{coll: boolean, errors: unknown[]} | null} plan Program's plan
   * @property {boolean} planCurrent the plan was made for the part as it is now
   * @property {boolean} sent the loaded job is this plan's G-code
   * @property {boolean} connected the machine is connected
   */

  /**
   * @typedef {object} NextStep
   * @property {string} key the short word on the left: Running, Next, Fix, Wait, Done
   * @property {string} text what to do
   * @property {string} [level] 'err' or 'ok' colours the button
   * @property {boolean} [disabled] nothing to press yet
   * @property {string} [action] one of ACTION
   */

  /** @param {number} count */
  const problems = (count) => `${count} problem${count > 1 ? 's' : ''} in the drawing`;

  /** @param {NonNullable<NextStepFacts['machineCheck']>} check */
  const hitText = (check) =>
    check.coll
      ? `Bend at point ${check.hit && check.hit.pt} hits the ${check.hit ? check.hit.prim : 'machine'}`
      : "A bend can't be made";

  /**
   * The step before the plan is on the machine: check it in Program, then send it.
   * @param {NextStepFacts} facts
   * @returns {NextStep}
   */
  function planStep(facts) {
    const plan = facts.plan;
    if (facts.workspace !== 'program') {
      /* a current plan that clears: the next step is sending it (Program asks to confirm first) */
      if (plan && !plan.coll && !plan.errors.length && facts.planCurrent)
        return { key: 'Next', text: 'Send the plan to Control', action: ACTION.SEND_FROM_PROGRAM };
      return { key: 'Next', text: 'Check the plan in Program', action: ACTION.OPEN_PROGRAM };
    }
    if (!plan) return { key: 'Wait', text: 'Simulating…', disabled: true };
    if (plan.coll)
      return {
        key: 'Fix',
        text: 'Find a better plan or change the part',
        level: 'err',
        action: ACTION.SEARCH_PLAN,
      };
    return { key: 'Next', text: 'Send to Control', action: ACTION.SEND };
  }

  /**
   * @param {NextStepFacts} facts
   * @returns {NextStep}
   */
  function nextStep(facts) {
    const JOB = jobStates();
    const job = facts.jobState;
    if (job === JOB.RUN || job === JOB.PAUSED)
      return {
        key: 'Running',
        text: job === JOB.PAUSED ? 'Paused: open the run screen' : 'Open the run screen',
        level: '',
        action: ACTION.OPEN_RUN,
      };
    if (facts.points < 2)
      return { key: 'Next', text: 'Draw the part (or pick a shape)', action: ACTION.DRAW };
    const errors = facts.drawingErrors;
    if (errors)
      return { key: 'Fix', text: problems(errors), level: 'err', action: ACTION.SHOW_CHECK };
    if (facts.machineCheckRunning)
      return { key: 'Wait', text: 'Checking on the machine…', disabled: true };
    const check = facts.machineCheck;
    if (check && (check.coll || check.errors.length))
      return { key: 'Fix', text: hitText(check), level: 'err', action: ACTION.OPEN_FIX };
    if (!facts.sent) return planStep(facts);
    if (!facts.connected)
      return { key: 'Next', text: 'Connect the machine', action: ACTION.CONNECT };
    if (job === JOB.DONE)
      return {
        key: 'Done',
        text: 'Part finished: measure it or run another',
        level: 'ok',
        action: ACTION.SHOW_RUN,
      };
    return { key: 'Next', text: 'Start the part (check list first)', action: ACTION.START_PART };
  }

  const API = { ACTION, nextStep };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBNextStep = API;
})(typeof window !== 'undefined' ? window : globalThis);
