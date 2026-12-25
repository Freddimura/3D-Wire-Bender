'use strict';

/* Planning worker pool with a local fallback for Program. */
window.WBProgramWorkers = function ({ S, modelReadyP, planAsync }) {
  let builtinModel = null;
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
    w.busy = null;
    if (builtinModel) w.postMessage({ t: 'model', model: builtinModel });
    w.onmessage = (e) => {
      const m = e.data,
        j = w.busy;
      if (m.t === 'warm') bootSoon();
      if (!j || j.id !== m.id) return;
      j.seen = Date.now();
      if (m.t === 'prog') {
        if (j.onp) j.onp(m.f);
        return;
      }
      w.busy = null;
      POOL.stalls = 0;
      if (m.t === 'done') j.res(m.res);
      else if (m.t === 'cancelled') j.res(null);
      else j.rej(new Error(m.msg));
      poolNext();
    };
    w.onerror = (e) => {
      e.preventDefault && e.preventDefault();
      const j = w.busy;
      w.busy = null;
      POOL.ws = POOL.ws.filter((x) => x !== w);
      try {
        w.terminate();
      } catch (_) {
        /* the worker is already gone */
      }
      POOL.ok = false;
      if (j) j.fallback();
      poolNext();
    };
    return w;
  }
  setInterval(() => {
    const now = Date.now();
    for (const w of POOL.ws) {
      const j = w.busy;
      if (j && now - (j.seen || j.sent || now) > 20000) {
        POOL.ws = POOL.ws.filter((x) => x !== w);
        try {
          w.terminate();
        } catch (_) {
          /* the worker is already gone */
        }
        /* one slow plan only replaces that worker; the page plans by itself after three stalls in a row */
        if (++POOL.stalls >= 3) POOL.ok = false;
        w.busy = null;
        j.fallback();
        poolNext();
      }
    }
  }, 5000);
  /* background jobs (the automatic geometry fixes) wait behind the page's own plans and use at most half the workers,
   so the simulation and the 3D view keep their CPU */
  function poolTake() {
    const fi = POOL.q.findIndex((j) => !j.bg);
    if (fi >= 0) return POOL.q.splice(fi, 1)[0];
    return bgBusy() < bgMax ? POOL.q.shift() : null;
  }
  const bgMax = Math.max(1, Math.floor(POOL.n / 2)),
    bgBusy = () => POOL.ws.filter((w) => w.busy && w.busy.bg).length;
  /* As many workers as background jobs may use start ahead of the first plan, one after the other while the page is idle:
     each warms up (planworker.js) before the next one starts, so that takes no more than one core. */
  function bootSoon() {
    const boot = () => {
      if (!POOL.ok || POOL.ws.length >= bgMax) return;
      try {
        POOL.ws.push(poolWorker());
      } catch (e) {
        POOL.ok = false;
      }
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(boot, { timeout: 600 });
    else setTimeout(boot, 50);
  }
  function poolNext() {
    while (POOL.q.length) {
      if (!POOL.ok) {
        const j = POOL.q.shift();
        j.fallback();
        continue;
      }
      if (!POOL.q.some((j) => !j.bg) && bgBusy() >= bgMax) break;
      let w = POOL.ws.find((x) => !x.busy);
      if (!w && POOL.ws.length < POOL.n) {
        try {
          w = poolWorker();
          POOL.ws.push(w);
        } catch (e) {
          POOL.ok = false;
          continue;
        }
      }
      if (!w) break;
      const j = poolTake();
      if (!j) break;
      if (j.cancelled) {
        j.res(null);
        continue;
      }
      w.busy = j;
      j.w = w;
      j.sent = Date.now();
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
      else if (j.w && j.w.busy === j) j.w.postMessage({ t: 'cancel', id: j.id });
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
    get model() {
      return builtinModel;
    },
    get available() {
      return POOL.ok;
    },
    get parallelism() {
      return POOL.ok ? POOL.n : 1;
    },
  };
};
