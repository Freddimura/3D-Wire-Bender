/* The planning workers: the worker itself (planworker.js, run here with the real planner) and the pool that hands it
   work (program-workers.js, run here with stand-ins for the workers). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { APP, loadExamples, loadSim } = require('./helpers');

const read = (file) => fs.readFileSync(path.join(APP, file), 'utf8');
const MODEL = JSON.parse(read('machine/wb5.json')).model;
const S = loadSim();
const P = S.cleanProfile(null);
const partOf = (name) => ({
  name,
  material: 'Mild steel',
  wireD: 2,
  pts: loadExamples()
    .find((e) => e.n === name)
    .p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
});
const plain = (v) => JSON.parse(JSON.stringify(v));

/* ---------------- the worker ---------------- */
/* a worker with this planner: tell() sends it a message, said has what it answered, until() waits for an answer */
function startWorker(planner = S) {
  const said = [],
    waiting = [];
  const post = (m) => {
    said.push(plain(m));
    for (const w of waiting.splice(0)) if (!w()) waiting.push(w);
  };
  const run = vm.compileFunction(
    `${read('planworker.js')}\nreturn (data) => onmessage({ data });`,
    ['WBSim', 'postMessage', 'importScripts', 'console', 'MessageChannel', 'onmessage'],
    { filename: 'planworker.js' },
  );
  const warnings = [];
  const tell = run(planner, post, () => {}, { warn: (...a) => warnings.push(a) }, undefined, null);
  const until = (found) =>
    new Promise((resolve) => {
      const look = () => {
        const m = said.find(found);
        if (m) resolve(m);
        return !!m;
      };
      if (!look()) waiting.push(look);
    });
  return { tell, said, until, warnings };
}
const answered = (id) => (m) => m.id === id && m.t !== 'prog';

test('a worker plans like the page does, with the trace and the distances when they are asked for', async () => {
  const w = startWorker(),
    part = partOf('Cable hook');
  w.tell({ t: 'plan', id: 1, part, P, opt: { optimize: false, record: true, insight: true } });
  w.tell({ t: 'plan', id: 2, part, P, opt: { stopAtHit: true, quick: true, verdict: true } });
  const full = await w.until(answered(1)),
    short = await w.until(answered(2));
  const R = S.plan(part, P, { optimize: false, record: true });
  assert.equal(full.t, 'done');
  assert.deepEqual(full.res.trace, plain(R.trace));
  assert.deepEqual(full.res.ins, plain(S.insight(R)));
  assert.equal(full.res.coll, R.coll);
  assert.equal(full.res.time, R.time);
  assert.equal(short.t, 'done');
  assert.equal(!!short.res.coll, !!R.coll);
});

test('a new worker warms up when it has nothing to do, once, and a plan it is asked for comes first', async () => {
  const w = startWorker();
  w.tell({ t: 'model', model: MODEL });
  w.tell({ t: 'plan', id: 7, part: partOf('L bracket'), P, opt: { optimize: false } });
  await w.until((m) => m.t === 'warm');
  assert.deepEqual(
    w.said.filter((m) => m.t !== 'prog').map((m) => m.t),
    ['done', 'warm'],
  );
  /* it is warm now: another plan or another machine model doesn't start that again */
  w.tell({ t: 'model', model: MODEL });
  w.tell({ t: 'plan', id: 8, part: partOf('L bracket'), P, opt: { optimize: false } });
  await w.until(answered(8));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(w.said.filter((m) => m.t === 'warm').length, 1);
  assert.deepEqual(w.warnings, []);
});

/* a planner that only counts: part.steps slices, each longer than a worker works without a break */
function slowPlanner() {
  const seen = [];
  return {
    seen,
    setBuiltinModel() {},
    cleanProfile: () => ({}),
    tooling: () => ({ Rc: 5 }),
    summarize: (R) => ({ ...R }),
    insight: () => ({}),
    *planGen(part) {
      if (part.name === 'Warm-up') return {};
      for (let k = 0; k < part.steps; k++) {
        seen.push(part.name + k);
        const t0 = Date.now();
        while (Date.now() - t0 < 41);
        yield { progress: (k + 1) / part.steps };
      }
      if (part.broken) throw new Error('no such wire');
      return { name: part.name };
    },
  };
}

test('a worker answers in the order it was asked, and a mistake in one plan does not stop the next', async () => {
  const planner = slowPlanner(),
    w = startWorker(planner);
  w.tell({ t: 'plan', id: 1, part: { name: 'a', steps: 2, broken: true } });
  w.tell({ t: 'plan', id: 2, part: { name: 'b', steps: 1 } });
  await w.until(answered(2));
  assert.deepEqual(planner.seen, ['a0', 'a1', 'b0']);
  assert.deepEqual(
    w.said.filter((m) => m.id && m.t !== 'prog'),
    [
      { t: 'err', msg: 'no such wire', id: 1 },
      { t: 'done', res: { name: 'b' }, id: 2 },
    ],
  );
  assert.ok(w.said.some((m) => m.t === 'prog' && m.id === 1 && m.f === 0.5));
});

test('a cancelled plan is answered as such, whether the worker is at it or it still waits', async () => {
  const planner = slowPlanner(),
    w = startWorker(planner);
  for (const [id, name, steps] of [
    [1, 'a', 50],
    [2, 'b', 50],
    [3, 'c', 1],
  ])
    w.tell({ t: 'plan', id, part: { name, steps } });
  w.tell({ t: 'cancel', id: 2 });
  w.tell({ t: 'cancel', id: 1 });
  w.tell({ t: 'cancel', id: 99 });
  await w.until(answered(3));
  assert.deepEqual(planner.seen, ['a0', 'c0']);
  assert.deepEqual(
    w.said.filter((m) => m.id && m.t !== 'prog').map((m) => [m.id, m.t]),
    [
      [2, 'cancelled'],
      [1, 'cancelled'],
      [3, 'done'],
    ],
  );
});

/* ---------------- the pool ---------------- */
/* the pool with stand-ins: workers that only note what they are given, a clock and idle time that the test moves on */
function startPool({ cores = 4, noWorkers = false } = {}) {
  const workers = [],
    idle = [],
    onPage = [];
  let every5s = null,
    now = 1e6;
  class StandIn {
    constructor() {
      if (noWorkers) throw new Error('blocked');
      this.given = [];
      this.gone = false;
      workers.push(this);
    }
    postMessage(m) {
      this.given.push(m);
    }
    terminate() {
      this.gone = true;
    }
    say(data) {
      this.onmessage({ data });
    }
    plans() {
      return this.given.filter((m) => m.t === 'plan').map((m) => m.part.name);
    }
    answer(name, res = { name }) {
      this.say({
        t: 'done',
        id: this.given.find((m) => m.t === 'plan' && m.part.name === name).id,
        res,
      });
    }
  }
  const window = {};
  vm.compileFunction(
    read('program-workers.js'),
    ['window', 'Worker', 'navigator', 'setInterval', 'requestIdleCallback', 'Date'],
    { filename: 'program-workers.js' },
  )(
    window,
    StandIn,
    { hardwareConcurrency: cores },
    (f) => (every5s = f),
    (f) => idle.push(f),
    { now: () => now },
  );
  const planAsync = (part, _P, _opt, _onp) => {
    onPage.push(part.name);
    const p = Promise.resolve({ page: part.name });
    p.cancel = () => {};
    return p;
  };
  const pool = window.WBProgramWorkers({
    S: { summarize: (r) => r, insight: () => ({}) },
    modelReadyP: Promise.resolve(),
    planAsync,
  });
  const ask = (name, opt = {}) => pool.planJob({ name }, {}, opt);
  return {
    pool,
    workers,
    onPage,
    ask,
    question: (name, more) => ask(name, { stopAtHit: true, verdict: true, ...more }),
    idle: () => idle.splice(0).forEach((f) => f()),
    wait: (ms) => {
      now += ms;
      every5s();
    },
  };
}
const settled = () => new Promise((r) => setImmediate(r));

test('long plans get a worker each and wait for a free one, short questions are handed over several at a time', async () => {
  const p = startPool();
  assert.equal(p.pool.parallelism, 3);
  for (const n of ['a', 'b', 'c', 'd']) p.ask(n);
  await settled();
  assert.deepEqual(
    p.workers.map((w) => w.plans()),
    [['a'], ['b'], ['c']],
  );
  p.workers[1].answer('b');
  assert.deepEqual(p.workers[1].plans(), ['b', 'd']);

  const q = startPool(),
    all = Array.from({ length: q.pool.questions + 2 }, (_, k) => 'q' + k);
  const answers = Promise.all(all.map((n) => q.question(n)));
  await settled();
  const share = q.pool.questions / 3;
  assert.ok(share > 1);
  assert.deepEqual(
    q.workers.map((w) => w.plans().length),
    [share, share, share],
  );
  /* each answer makes room for one more, and every question gets its own answer */
  q.workers[2].answer('q2');
  assert.equal(q.workers[2].plans().length, share + 1);
  for (let k = 0; k < all.length; k++)
    for (const w of q.workers)
      for (const n of w.plans().slice(k, k + 1)) if (n !== 'q2') w.answer(n);
  assert.deepEqual(
    (await answers).map((r) => r.name),
    all,
  );
});

test('long plans and questions never wait for each other in one worker', async () => {
  const p = startPool();
  p.question('q0');
  p.question('q1');
  p.ask('long');
  p.question('q2');
  p.question('q3');
  p.ask('longer');
  p.question('q4');
  await settled();
  assert.deepEqual(
    p.workers.map((w) => w.plans()),
    [['q0', 'q2'], ['q1', 'q3'], ['long']],
  );
  /* the next long plan gets the first worker that has nothing left to do */
  p.workers[0].answer('q0');
  p.workers[1].answer('q1');
  p.workers[1].answer('q3');
  assert.deepEqual(
    p.workers.map((w) => w.plans()),
    [['q0', 'q2', 'q4'], ['q1', 'q3', 'longer'], ['long']],
  );
  for (let k = 5; k < 30; k++) p.question('q' + k);
  await settled();
  assert.deepEqual(
    p.workers.map((w) => w.plans().at(-1)),
    [`q${2 + p.pool.questions / 3}`, 'longer', 'long'],
  );
});

test('background questions use at most half of the workers and never stand in front of the page’s own', async () => {
  const p = startPool({ cores: 5 });
  for (let k = 0; k < 20; k++) p.question('bg' + k, { bg: true });
  await settled();
  assert.equal(p.workers.length, 2);
  const room = p.pool.questions / p.pool.parallelism;
  assert.deepEqual(
    p.workers.map((w) => w.plans().length),
    [room, room],
  );
  assert.ok(p.workers[0].given.every((m) => !('bg' in m.opt)));
  p.ask('mine');
  p.question('mine too');
  await settled();
  assert.deepEqual(p.workers[2].plans(), ['mine']);
  assert.deepEqual(p.workers[3].plans(), ['mine too']);
  /* the page's own go first when a worker has room again */
  const q = startPool({ cores: 2 });
  q.ask('first');
  q.question('bg', { bg: true });
  q.ask('second');
  await settled();
  q.workers[0].answer('first');
  assert.deepEqual(q.workers[0].plans(), ['first', 'second']);
});

test('cancelling: a question in the worker, one that waits, and one that is finished', async () => {
  const p = startPool({ cores: 2 }),
    a = p.ask('a'),
    b = p.ask('b');
  await settled();
  b.cancel();
  assert.equal(await b, null);
  a.cancel();
  const [w] = p.workers,
    { id } = w.given[0];
  assert.deepEqual(w.given[1], { t: 'cancel', id });
  w.say({ t: 'cancelled', id });
  assert.equal(await a, null);
  const c = p.ask('c');
  await settled();
  assert.deepEqual(w.plans(), ['a', 'c']);
  w.answer('c');
  assert.deepEqual(await c, { name: 'c' });
  c.cancel();
  assert.equal(w.given.filter((m) => m.t === 'cancel').length, 1);
});

test('a worker that says nothing for 20 s is replaced: the page makes the plan it was at, the others go on', async () => {
  const p = startPool({ cores: 2 }),
    [a, b, c] = ['a', 'b', 'c'].map((n) => p.question(n));
  await settled();
  const [w] = p.workers;
  p.wait(15000);
  w.answer('a');
  p.wait(15000);
  assert.equal(w.gone, false, 'it answered in the meantime');
  p.wait(6000);
  assert.equal(w.gone, true);
  assert.deepEqual(p.onPage, ['b']);
  assert.deepEqual(p.workers[1].plans(), ['c']);
  p.workers[1].answer('c');
  assert.deepEqual(await Promise.all([a, b, c]), [{ name: 'a' }, { page: 'b' }, { name: 'c' }]);
  assert.equal(p.pool.available, true);
});

test('when workers fail, the page makes the plans itself', async () => {
  const p = startPool({ cores: 2 }),
    jobs = ['a', 'b'].map((n) => p.question(n));
  await settled();
  p.workers[0].onerror({ preventDefault() {} });
  assert.deepEqual(await Promise.all(jobs), [{ page: 'a' }, { page: 'b' }]);
  assert.equal(p.pool.parallelism, 1);
  assert.equal(p.pool.questions, 1);

  const q = startPool({ noWorkers: true });
  assert.deepEqual(await q.ask('a'), { page: 'a' });
  assert.equal(q.pool.available, false);

  /* a worker that dies while it plans (out of memory): the page doesn't try that plan, the next one gets a new worker */
  const d = startPool({ cores: 2 }),
    [large, next] = ['large', 'next'].map((n) => d.question(n));
  await settled();
  d.workers[0].say({ t: 'prog', id: d.workers[0].given[0].id, f: 0.1 });
  d.workers[0].onerror({ preventDefault() {} });
  await assert.rejects(large, /too large/);
  assert.deepEqual(d.onPage, []);
  assert.equal(d.pool.available, true);
  d.workers[1].answer('next');
  assert.deepEqual(await next, { name: 'next' });

  /* an error in one plan is that plan's own: the worker stays */
  const r = startPool({ cores: 2 }),
    bad = r.ask('a');
  await settled();
  r.workers[0].say({ t: 'err', id: r.workers[0].given[0].id, msg: 'no such wire' });
  await assert.rejects(bad, /no such wire/);
  assert.equal(r.pool.available, true);
});

test('the workers start before the first plan, one after the other, each when the one before is warm', () => {
  const p = startPool();
  assert.equal(p.workers.length, 0);
  p.pool.setModel([{ n: 'box' }]);
  p.idle();
  assert.equal(p.workers.length, 1);
  assert.deepEqual(p.workers[0].given, [{ t: 'model', model: [{ n: 'box' }] }]);
  p.idle();
  assert.equal(p.workers.length, 1);
  for (let k = 0; k < 5; k++) {
    p.workers.at(-1).say({ t: 'warm' });
    p.idle();
  }
  assert.equal(p.workers.length, 3, 'as many as the pool has');
  /* another machine model goes to all of them */
  p.pool.setModel([]);
  assert.ok(p.workers.every((w) => w.given.at(-1).t === 'model'));
});

test('a question that was asked before is answered at once, until the machine model changes', async () => {
  const p = startPool({ cores: 2 }),
    first = p.question('a');
  await settled();
  p.workers[0].answer('a', { coll: 1 });
  const known = await first;
  known.coll = 5; // the caller's own copy
  assert.deepEqual(await p.question('a'), { coll: 1 });
  p.pool.setModel([]);
  const again = p.question('a');
  await settled();
  assert.deepEqual(p.workers[0].plans(), ['a', 'a']);
  p.workers[0].answer('a', { coll: 1 });
  p.workers[0].say({ t: 'done', id: p.workers[0].given.at(-1).id, res: { coll: 2 } });
  assert.deepEqual(await again, { coll: 2 });
});
