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
onmessage = (ev) => {
  const m = ev.data;
  if (m.t === 'model') {
    WBSim.setBuiltinModel(m.model);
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
      jobs.delete(m.id);
      postMessage({ t: 'err', id: m.id, msg: String((e && e.message) || e) });
      return;
    }
    let last = 0;
    const step = () => {
      if (job.stop) {
        jobs.delete(m.id);
        postMessage({ t: 'cancelled', id: m.id });
        return;
      }
      const t0 = Date.now();
      let r;
      try {
        do {
          r = g.next();
        } while (!r.done && Date.now() - t0 < 40);
      } catch (e) {
        jobs.delete(m.id);
        postMessage({ t: 'err', id: m.id, msg: String((e && e.message) || e) });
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
      jobs.delete(m.id);
      let s;
      try {
        s = WBSim.summarize(r.value);
        if (r.value.trace) s.trace = r.value.trace;
        if (m.opt && m.opt.insight) s.ins = WBSim.insight(r.value);
      } catch (e) {
        postMessage({ t: 'err', id: m.id, msg: String((e && e.message) || e) });
        return;
      }
      postMessage({ t: 'done', id: m.id, res: s });
    };
    step();
  }
};
