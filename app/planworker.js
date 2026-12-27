/* Wire Bender: runs plans off the page (searches, the geometry helper, the coil check) and returns summaries. */
'use strict';
importScripts(
  'sim-vector.js',
  'sim-travel.js',
  'sim-nest.js',
  'sim-accuracy.js',
  'sim-kinematics.js',
  'sim-model.js',
  'sim-shapes.js',
  'sim-distance.js',
  'sim-beside.js',
  'sim-pose.js',
  'sim-notice.js',
  'sim-clear.js',
  'sim-wire.js',
  'sim-track.js',
  'sim-moves.js',
  'sim-result.js',
  'sim-insight.js',
  'sim-resume.js',
  'sim-part.js',
  'sim-notes.js',
  'sim-score.js',
  'sim-plan.js',
  'sim.js',
);
/* what the page asked for, by id, worked on one after the other in this order */
const jobs = new Map();
/* Yield between 40 ms slices without Chromium's 4 ms nested-setTimeout clamp, while still letting cancel messages run. */
const yieldQueue = [];
let yieldPort = null;
if (typeof MessageChannel !== 'undefined') {
  const ch = new MessageChannel();
  yieldPort = ch.port2;
  ch.port1.onmessage = () => {
    const fn = yieldQueue.shift();
    if (fn) fn();
  };
}
function yieldSoon(fn) {
  if (yieldPort) {
    yieldQueue.push(fn);
    yieldPort.postMessage(null);
  } else {
    setTimeout(fn, 0);
  }
}
/* The first plans of a new worker take several times as long as later ones, because the browser compiles the planner while
   it runs. So a new worker plans a small part that nobody waits for whenever it has nothing else to do, and tells the page
   when that is done ('warm'). */
const WARM_UP = {
  wireD: 2,
  material: 'Mild steel',
  pts: [
    [0, 0, 0],
    [40, 0, 0],
    [40, 0, 40],
    [40, 30, 40],
    [20, 30, 40],
  ],
  opts: [{ insight: true }, { stopAtHit: true, quick: true, verdict: true }],
};
function* warmUp() {
  const P = WBSim.cleanProfile(null),
    { wireD, material, pts, opts } = WARM_UP,
    r = WBSim.tooling(P, wireD, material).Rc,
    part = { name: 'Warm-up', wireD, material, pts: pts.map(([x, y, z]) => ({ x, y, z, r })) };
  for (const opt of opts) {
    const R = yield* WBSim.planGen(part, P, opt);
    WBSim.summarize(R);
    if (opt.insight) WBSim.insight(R);
  }
}
let warming = null,
  warm = false;
/* goes on with it for a moment, unless the page asked for a plan */
function warmUpSoon() {
  if (warm || jobs.size) return;
  yieldSoon(() => {
    if (warm || jobs.size) return;
    if (!warming) warming = warmUp();
    const t0 = Date.now();
    try {
      do {
        warm = warming.next().done;
      } while (!warm && Date.now() - t0 < 8);
    } catch (e) {
      warm = true;
      console.warn('planning worker warm-up', e);
    }
    if (warm) postMessage({ t: 'warm' });
    else warmUpSoon();
  });
}
let working = false;
/* works on the first plan of the list for 40 ms and goes on after a break, in which a cancel gets through */
function work() {
  const job = jobs.values().next().value;
  working = !!job;
  if (!job) {
    warmUpSoon();
    return;
  }
  const t0 = Date.now();
  let answer = null;
  try {
    if (!job.plan) job.plan = WBSim.planGen(job.part, job.P, job.opt);
    let r;
    do {
      r = job.plan.next();
    } while (!r.done && Date.now() - t0 < 40);
    if (r.done) answer = { t: 'done', res: summary(r.value, job.opt) };
    else progress(job, (r.value && r.value.progress) || 0);
  } catch (e) {
    answer = { t: 'err', msg: String((e && e.message) || e) };
  }
  if (answer) finish(job, answer);
  yieldSoon(work);
}
function summary(R, opt) {
  const s = WBSim.summarize(R);
  if (R.trace) s.trace = R.trace;
  if (opt.insight) s.ins = WBSim.insight(R);
  return s;
}
function progress(job, f) {
  if (Date.now() - job.told <= 80) return;
  job.told = Date.now();
  postMessage({ t: 'prog', id: job.id, f });
}
function finish(job, answer) {
  jobs.delete(job.id);
  postMessage({ ...answer, id: job.id });
}
onmessage = (ev) => {
  const m = ev.data;
  if (!m || typeof m !== 'object') return;
  if (m.t === 'model') {
    WBSim.setBuiltinModel(m.model);
    warmUpSoon();
  } else if (m.t === 'cancel') {
    const job = jobs.get(m.id);
    if (job) finish(job, { t: 'cancelled' });
  } else if (m.t === 'plan') {
    const prev = jobs.get(m.id);
    if (prev) finish(prev, { t: 'cancelled' });
    jobs.set(m.id, { id: m.id, part: m.part, P: m.P, opt: m.opt || {}, plan: null, told: 0 });
    if (!working) work();
  }
};
