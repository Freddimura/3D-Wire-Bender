/* Wire Bender: runs plans off the page (searches, the geometry helper, the coil check) and returns summaries. */
'use strict';
importScripts(
  'sim-vector.js',
  'sim-nest.js',
  'sim-accuracy.js',
  'sim-distance.js',
  'sim-kinematics.js',
  'sim-part.js',
  'sim-notes.js',
  'sim-plan.js',
  'sim.js',
);
const jobs = new Map();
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
        setTimeout(step, 0);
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
