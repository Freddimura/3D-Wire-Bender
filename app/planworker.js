/* Wire Bender: runs plans off the page (searches, the geometry helper, the coil check) and returns summaries. */
'use strict';
importScripts(
  'sim-vector.js',
  'sim-nest.js',
  'sim-accuracy.js',
  'sim-kinematics.js',
  'sim-model.js',
  'sim-shapes.js',
  'sim-distance.js',
  'sim-pose.js',
  'sim-notice.js',
  'sim-clear.js',
  'sim-wire.js',
  'sim-track.js',
  'sim-moves.js',
  'sim-result.js',
  'sim-insight.js',
  'sim-part.js',
  'sim-notes.js',
  'sim-score.js',
  'sim-plan.js',
  'sim.js',
);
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
/* a plan came to its end: back to the warm-up when that was the last one */
function jobDone(id, msg) {
  jobs.delete(id);
  postMessage({ ...msg, id });
  warmUpSoon();
}
const failed = (e) => ({ t: 'err', msg: String((e && e.message) || e) });
onmessage = (ev) => {
  const m = ev.data;
  if (m.t === 'model') {
    WBSim.setBuiltinModel(m.model);
    warmUpSoon();
    return;
  }
  if (m.t === 'cancel') {
    const j = jobs.get(m.id);
    if (j) j.stop = true;
    return;
  }
  if (m.t === 'plan') {
    const job = { stop: false };
    jobs.set(m.id, job);
    let g;
    try {
      g = WBSim.planGen(m.part, m.P, m.opt || {});
    } catch (e) {
      jobDone(m.id, failed(e));
      return;
    }
    let last = 0;
    const step = () => {
      if (job.stop) {
        jobDone(m.id, { t: 'cancelled' });
        return;
      }
      const t0 = Date.now();
      let r;
      try {
        do {
          r = g.next();
        } while (!r.done && Date.now() - t0 < 40);
      } catch (e) {
        jobDone(m.id, failed(e));
        return;
      }
      if (!r.done) {
        const f = (r.value && r.value.progress) || 0;
        if (Date.now() - last > 80) {
          last = Date.now();
          postMessage({ t: 'prog', id: m.id, f });
        }
        yieldSoon(step);
        return;
      }
      let s;
      try {
        s = WBSim.summarize(r.value);
        if (r.value.trace) s.trace = r.value.trace;
        if (m.opt && m.opt.insight) s.ins = WBSim.insight(r.value);
      } catch (e) {
        jobDone(m.id, failed(e));
        return;
      }
      jobDone(m.id, { t: 'done', res: s });
    };
    step();
  }
};
