'use strict';

/* Planning worker pool with a local fallback for Program. */
window.WBProgramWorkers = function ({ S, modelReadyP, planAsync }) {
  let builtinModel = null;
  /* A worker gets up to this many short questions (does the part clear, yes or no: opt.verdict) at once. Each takes a few
     milliseconds, so without that the worker would wait most of the time for a page that is busy drawing. */
  const AHEAD = 6;
  const POOL = {
    ws: [],
    q: [],
    n: Math.max(
      1,
      Math.min(8, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1),
    ),
    id: 0,
    stalls: 0,
    ok: typeof Worker !== 'undefined',
  };
  function poolWorker() {
    const w = new Worker('planworker.js');
    w.jobs = new Map(); // what it has to do, by id, in the order it was handed over
    w.seen = 0; // when it last said something, or got something to do
    w.works = false; // whether it ever said something
    if (builtinModel) w.postMessage({ t: 'model', model: builtinModel });
    w.onmessage = (e) => {
      const m = e.data,
        j = w.jobs.get(m.id);
      w.seen = Date.now();
      w.works = true;
      if (m.t === 'warm') bootSoon();
      if (!j) return;
      if (m.t === 'prog') {
        if (j.onp) j.onp(m.f);
        return;
      }
      w.jobs.delete(j.id);
      POOL.stalls = 0;
      if (m.t === 'done') j.res(m.res);
      else if (m.t === 'cancelled') j.res(null);
      else j.rej(new Error(m.msg));
      poolNext();
    };
    w.onerror = (e) => {
      e.preventDefault && e.preventDefault();
      /* A worker that never said anything can't run here: the page plans by itself. One that did ran out of memory over
         its plan. The page would too, and close with it. */
      if (!w.works) POOL.ok = false;
      retire(w, w.works);
    };
    POOL.ws.push(w);
    return w;
  }
  /* gives up on a worker: the page makes the plan it was at (or, if the worker died of that plan, nobody does), the ones
     behind that go to another worker */
  function retire(w, died = false) {
    const [current, ...waiting] = w.jobs.values();
    w.jobs.clear();
    POOL.ws = POOL.ws.filter((x) => x !== w);
    try {
      w.terminate();
    } catch (_) {
      /* the worker is already gone */
    }
    POOL.q.unshift(...waiting);
    if (current && died) current.rej(new Error('The part is too large to check'));
    else if (current) current.fallback();
    poolNext();
  }
  setInterval(() => {
    const now = Date.now();
    for (const w of POOL.ws)
      if (w.jobs.size && now - w.seen > 20000) {
        /* one slow plan only replaces that worker; the page plans by itself after three stalls in a row */
        if (++POOL.stalls >= 3) POOL.ok = false;
        retire(w);
      }
  }, 5000);
  const bgMax = Math.max(1, Math.floor(POOL.n / 2)),
    first = (w) => w.jobs.values().next().value,
    bgBusy = () => POOL.ws.filter((w) => w.jobs.size && first(w).bg).length;
  /* The workers start ahead of the first plan, one after the other while the page is idle: each warms up (planworker.js)
     before the next one starts, so that takes no more than one core. */
  function bootSoon() {
    const boot = () => {
      if (!POOL.ok || POOL.ws.length >= POOL.n) return;
      try {
        poolWorker();
      } catch (e) {
        POOL.ok = false;
      }
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(boot, { timeout: 600 });
    else setTimeout(boot, 50);
  }
  /* The worker for a job: one with nothing to do, or a new one. When there is none, a short question goes to the worker
     with the fewest others of its kind. Background jobs (the automatic geometry fixes) use at most half the workers, so
     the simulation and the 3D view keep their CPU. */
  function workerFor(job) {
    if (!job.bg || bgBusy() < bgMax) {
      const idle = POOL.ws.find((w) => !w.jobs.size);
      if (idle) return idle;
      if (POOL.ws.length < POOL.n) return poolWorker();
    }
    if (!job.opt.verdict) return null;
    const alike = (j) => j.opt.verdict && j.bg === job.bg;
    return (
      POOL.ws
        .filter((w) => w.jobs.size && w.jobs.size < AHEAD && [...w.jobs.values()].every(alike))
        .sort((a, b) => a.jobs.size - b.jobs.size)[0] || null
    );
  }
  function poolNext() {
    while (POOL.q.length) {
      /* background jobs wait behind the page's own plans */
      const j = POOL.q.find((x) => !x.bg) || POOL.q[0];
      let w = null;
      if (POOL.ok && !j.cancelled) {
        try {
          w = workerFor(j);
        } catch (e) {
          POOL.ok = false;
          continue;
        }
        if (!w) break;
      }
      POOL.q.splice(POOL.q.indexOf(j), 1);
      if (!w) {
        j.fallback();
        continue;
      }
      if (!w.jobs.size) w.seen = Date.now();
      w.jobs.set(j.id, j);
      j.w = w;
      w.postMessage({ t: 'plan', id: j.id, part: j.part, P: j.P, opt: j.opt });
    }
  }
  const cloneVal = (v) =>
    typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));
  /* Results of finished checks (stopAtHit plans), the most recent DONE_MAX. Such a plan runs no time-bounded search, so
   the same part, settings and machine always give the same result: Where next, safe ranges and the geometry helper
   ask for many of the same plans again (another drawing plane and back, undo, the helper toggled), and those come back
   at once. Changing the machine model (setModel) starts a new generation, so no older result is used. */
  const DONE = new Map(),
    DONE_MAX = 600;
  let modelGen = 0;
  function doneKey(part, PP, opt) {
    if (!opt || !opt.stopAtHit || opt.record || opt.replay || opt.insight) return null;
    return JSON.stringify([modelGen, part, PP, opt]);
  }
  function remembered(key) {
    const r = DONE.get(key);
    if (!r) return null;
    DONE.delete(key);
    DONE.set(key, r); // most recently used last
    return cloneVal(r);
  }
  function remember(key, r) {
    if (!key || !r) return;
    DONE.set(key, cloneVal(r));
    if (DONE.size > DONE_MAX) DONE.delete(DONE.keys().next().value);
  }
  /* plan in a worker; resolves to the plan summary (null when cancelled); the promise has .cancel(). Runs on the page if workers are blocked. */
  function planJob(part, PP, opt, onp) {
    const bg = !!(opt && opt.bg);
    if (bg) {
      opt = { ...opt };
      delete opt.bg;
    }
    const j = {
      id: ++POOL.id,
      bg,
      part: cloneVal(part),
      P: cloneVal(PP),
      opt: opt || {},
      onp,
    };
    const key = doneKey(j.part, j.P, j.opt),
      known = key ? remembered(key) : null;
    if (known) {
      const done = /** @type {Promise<any> & {cancel?: () => void}} */ (Promise.resolve(known));
      done.cancel = () => {};
      return done;
    }
    const pr = new Promise((res, rej) => {
      j.res = (r) => {
        if (!j.cancelled) remember(key, r);
        res(r);
      };
      j.rej = rej;
    });
    j.fallback = () => {
      if (j.cancelled) return j.res(null);
      const a = planAsync(j.part, j.P, j.opt, j.onp);
      j.local = a;
      a.then((r) => {
        if (!r) return j.res(null);
        const sm = S.summarize(r);
        if (r.trace) sm.trace = r.trace;
        if (j.opt.insight)
          try {
            sm.ins = S.insight(r);
          } catch (e) {
            /* the insight is an extra: the plan is still handed back without it */
          }
        j.res(sm);
      }).catch(j.rej); /* also when summarize itself throws: the job must not wait forever */
    };
    pr.cancel = () => {
      j.cancelled = true;
      if (j.local) j.local.cancel();
      else if (j.w && j.w.jobs.has(j.id)) j.w.postMessage({ t: 'cancel', id: j.id });
      else {
        POOL.q = POOL.q.filter((x) => x !== j);
        j.res(null);
      }
    };
    modelReadyP.then(() => {
      if (j.cancelled) return;
      POOL.q.push(j);
      poolNext();
    });
    return pr;
  }

  return {
    planJob,
    setModel(model) {
      builtinModel = model;
      modelGen++;
      DONE.clear();
      POOL.ws.forEach((w) => w.postMessage({ t: 'model', model }));
      if (!POOL.ws.length) bootSoon();
    },
    get available() {
      return POOL.ok;
    },
    get parallelism() {
      return POOL.ok ? POOL.n : 1;
    },
    /* how many short questions (opt.verdict) at once keep all workers busy */
    get questions() {
      return POOL.ok ? POOL.n * AHEAD : 1;
    },
  };
};
