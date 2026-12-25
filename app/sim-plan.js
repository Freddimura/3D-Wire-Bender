/* Wire Bender planner (sim.js), part: the bend planner. planGen plans a part: the greedy pass from each end
   (planDir, and runPlan with its phases: feed, checks, candidates, the first candidate that clears, moves run
   together, tail, warnings, shape check), the whole-part search over the bends' other choices, and the result.
   It builds and simulates moves through the machine functions sim.js hands it once (connect), so tooling, the
   collision model, the move builders and the move cache stay in sim.js; the prefix cache of part states lives here.
   No DOM; also runs in Node and in the planning worker. Moved out of sim.js (code quality plan, step 11) with the
   code unchanged, which the golden files check. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { add, DEG, len, sub, wrap180 } = root.WBSimVector || load('./sim-vector.js');
  const { axisEnd, crossAt, discFor, forkAngle, forkReach, pusherAlign, pusherCross } =
    root.WBSimKinematics || load('./sim-kinematics.js');
  const {
    camGeometry,
    designToMachine,
    expandSteps,
    materialPoints,
    pointAtLam,
    prepPart,
    shapeOf,
    shapeSeeds,
  } = root.WBSimPart || load('./sim-part.js');
  const { bendSpeedNote, explainChanges, fx, partNotes, searchNote } =
    root.WBSimNotes || load('./sim-notes.js');

  /* what the planner uses from sim.js, set once by connect() before the first plan */
  let tooling,
    buildModel,
    simMove,
    traceOf,
    moveName,
    moveDur,
    moveRange,
    mvFeed,
    mvLift,
    mvDisc,
    mvRot,
    mvMulti,
    mvBend,
    S_lc,
    machineId;
  /**
   * Hands the planner the machine side it plans with. sim.js calls this once when it loads.
   * @param {{tooling: Function, buildModel: Function, simMove: Function, moveName: Function, moveDur: Function,
   *   moveRange: Function, mvFeed: Function, mvLift: Function, mvDisc: Function, mvRot: Function, mvMulti: Function,
   *   mvBend: Function, lc: Function, machineId: (P: any) => string}} machine tooling and model builders, the
   *   move builders and their simulation, a machine part's name in lower case, and the machine a profile asks for as a
   *   short text (cached moves and part states belong to one machine)
   */
  function connect(machine) {
    ({
      tooling,
      buildModel,
      simMove,
      traceOf,
      moveName,
      moveDur,
      moveRange,
      mvFeed,
      mvLift,
      mvDisc,
      mvRot,
      mvMulti,
      mvBend,
      lc: S_lc,
      machineId,
    } = machine);
  }
  /* the prefix cache (see prefixKeys); hits counts the plans that started from a cached bend */
  const PREFIX = /** @type {Map<string, any> & {hits?: number}} */ (new Map()),
    PREFIX_MAX = 1200;
  function hashStr(str) {
    let h1 = 0x811c9dc5,
      h2 = 0x1b873593;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ c, 2246822519);
    }
    return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
  }
  /* the profile as text, an imported machine by its number instead of its thousands of shapes */
  function settingsKey(P) {
    return JSON.stringify(P.model ? { ...P, model: null } : P) + '|' + machineId(P);
  }
  /* the chosen candidate keys of a plan's bends before bend i (the whole-part search keeps them) */
  function keysBefore(result, i) {
    const keys = {};
    for (const q of result.bends) if (q.i < i && q.key) keys[q.i] = q.key;
    return keys;
  }
  /* One plan's fixed inputs and the state its phases share: the settings, tooling and machine model, the move context,
   the prefix cache key, the part's corrections, the forced sequence the next run must follow (job.force) and the
   directions already planned. */
  function planJob(part, P, opt) {
    const wireD = +part.wireD || 2,
      T = tooling(P, wireD, part.material || ''),
      M = buildModel(P, T),
      ctx = { P, T, M };
    if (opt.record) ctx.rec = [];
    if (opt.replay) {
      ctx.replay = opt.replay;
      ctx.ri = 0;
    }
    if (opt.quick) ctx.quick = true;
    /* what a move's result depends on besides the move itself: the settings, the wire (tooling), quick and the machine */
    const settings = settingsKey(P);
    ctx.mkey = hashStr(JSON.stringify([settings, wireD, part.material || '', !!opt.quick]));
    /* prefix cache (see PREFIX below): disabled during recording/replay of a single pass, but enabled inside
     wholePartSearch even when opt.record is set (recordChosen records the winning sequence cleanly afterwards) */
    const pcAllow = !opt.replay && opt.cache !== false,
      pcOn = !opt.record && pcAllow,
      pcBase = pcAllow
        ? hashStr(
            JSON.stringify([
              settings,
              wireD,
              part.material || '',
              part.corr || {},
              opt.overrides || {},
              !!opt.stopAtHit,
              !!opt.quick,
              opt.force || null,
            ]),
          )
        : '';
    /* opt.force = {rev, rho, keys:{bend index: candidate key}} replays a chosen sequence exactly (no search) */
    const forced = opt.force && typeof opt.force === 'object' ? opt.force : null;
    return {
      part,
      P,
      opt,
      wireD,
      T,
      M,
      ctx,
      pcAllow,
      pcOn,
      pcBase,
      corr: part.corr && typeof part.corr === 'object' ? part.corr : {},
      forced,
      force: forced,
      base: null,
      planned: new Set(),
    };
  }
  /* the design points in bending order: as drawn, or from the last point */
  function pointsFor(job, rev) {
    const base = job.base;
    return rev
      ? Object.assign(base.slice().reverse(), {
          idx: base.idx.slice().reverse(),
          rad: base.rad.slice().reverse(),
        })
      : base;
  }
  /* which ends to start bending from: the forced one, the asked one, or both (first point first) */
  function directionsOf(job) {
    const { forced, opt } = job;
    if (forced) return [!!forced.rev];
    if (opt.dir === 'rev') return [true];
    if (opt.dir === 'fwd') return [false];
    return [false, true];
  }
  /* no problems and full clearance (3× the margin, at least 1 mm) */
  function isClean(r, P) {
    const full = Math.max(1, P.margin * 3) - 1e-6;
    return !r.coll && !r.warn && !r.errors.length && r.moves.every((m) => m.res.clears(full));
  }
  /* Generator: yields {progress} between moves so a page can stay responsive; plan() runs it to the end. */
  function* planGen(part, P, opt = {}) {
    const t0 = Date.now(),
      job = planJob(part, P, opt),
      { T, wireD } = job,
      res = emptyResult(job);
    const base = prepPart(part);
    if (base.length < 2) {
      res.errors.push({ msg: 'The part needs at least two points.' });
      res.ms = 0;
      return res;
    }
    job.base = base;
    const shape = shapeOf(base, T);
    res.shape = { kind: shape.kind, label: shape.label, sig: shape.sig };
    partNotes(res, part, T, base, wireD);
    const dirs = directionsOf(job);
    if (opt.verdict && (yield* bendsFreely(job, dirs, res))) return res;
    const canOpt = opt.optimize !== false && !job.forced && !opt.stopAtHit && !job.ctx.replay,
      sc = canOpt ? 0.4 : 1;
    let best = yield* planEachDirection(job, dirs, sc);
    if (opt.verdict) return verdictOf(res, best);
    best = yield* preferCutEnd(job, dirs, best, res);
    let srch = null;
    /* a clean plan with full clearance is left as it is unless a search is asked for (Find a better plan) */
    if (
      canOpt &&
      best &&
      best.bends.length &&
      (!isClean(best, P) || typeof opt.optimize === 'object')
    )
      ({ best, srch } = yield* wholePartSearch(job, dirs, best, shape, sc));
    const forceOut = chosenSequence(best);
    res.sides = best && best.bends.length ? best.bends.map((b) => b.s) : null;
    if (canOpt && srch && job.ctx.rec && forceOut) best = yield* recordChosen(job, best, forceOut);
    settle(best, job);
    if (srch) {
      if (srch.improved) srch.greedy.minC = closest(srch.greedy, Infinity);
      searchNote(res, srch, best, shape);
    }
    finishResult(job, res, best, srch, forceOut, t0);
    return res;
  }
  /* opt.verdict asks only whether the part bends without a hit or an error (safe ranges and Where next ask that for
   hundreds of parts). Moves run one after the other are enough for that: a coordinated move that hits is never kept,
   so when none of the separate moves hits, the plan has no hit. True with the result filled in when one of the ends
   works; otherwise the plan is worked out the usual way, because running moves together may still avoid a hit. */
  function* bendsFreely(job, dirs, res) {
    if (res.errors.length) return false;
    job.light = true;
    try {
      for (let k = 0; k < dirs.length; k++) {
        const run = yield* planDir(job, pointsFor(job, dirs[k]), dirs[k], k / dirs.length, 1 / dirs.length);
        if (run.cut || run.coll || run.errors.length || run.moves.length >= 1000) continue;
        verdictOf(res, run);
        return true;
      }
    } finally {
      job.light = false;
    }
    return false;
  }
  /* what opt.verdict returns: hits and errors, and no moves, distances or warnings */
  function verdictOf(res, run) {
    res.errors = res.errors.concat(run.errors);
    res.ok = !run.coll && !res.errors.length;
    return Object.assign(res, { coll: run.coll, warn: null, minC: null, minAt: null, rev: run.rev });
  }
  /* the result before planning: the part's tooling problem, if any */
  function emptyResult(job) {
    const { T, P, part, wireD } = job;
    const res = {
      ok: false,
      errors: [],
      warnings: [],
      notes: [],
      bends: [],
      moves: [],
      T,
      M: job.M,
      P,
      part: { name: part.name, wireD, material: part.material },
    };
    if (!T.set)
      res.errors.push({
        msg: `No tooling set fits Ø${wireD} mm wire (sets T1–T5 cover 0.5 to 5 mm).`,
      });
    return res;
  }
  /* the chosen plan into the result, with the direction note, the bend speed note, the time taken, the trace and the
   sequence */
  function finishResult(job, res, best, srch, forceOut, t0) {
    const opt = job.opt;
    if (opt.dir !== 'fwd' && opt.dir !== 'rev' && best.rev)
      res.notes.unshift({
        msg: 'Bending starts from the last point of the drawing: that direction planned better than starting from the first point.',
      });
    takeBest(res, best);
    bendSpeedNote(res, job.P);
    res.ok = !res.errors.length && !res.coll;
    res.ms = Date.now() - t0;
    if (job.ctx.rec) res.trace = traceOf(job.ctx.rec);
    res.force = srch ? forceOut : null;
    res.search = srch ? { n: srch.n, improved: srch.improved } : null;
  }
  /* the greedy pass from each end in turn; stops at the first plan without problems */
  function* planEachDirection(job, dirs, sc) {
    let best = null;
    for (let k = 0; k < dirs.length; k++) {
      const rev = dirs[k];
      const run = yield* planDir(
        job,
        pointsFor(job, rev),
        rev,
        (k / dirs.length) * sc,
        sc / dirs.length,
      );
      job.planned.add(rev);
      if (!best || scoresBelow(run, best, !job.opt.verdict)) best = run;
      if (!run.coll && !run.warn && !run.errors.length) break;
    }
    return best;
  }
  /* tolerance: if the leg cut off the rod is a critical length and starting from the other end avoids that, do so when
   that plan is just as clean */
  function* preferCutEnd(job, dirs, best, res) {
    if (
      job.forced ||
      dirs.length < 2 ||
      !best ||
      !cutCrit(job, best.rev) ||
      cutCrit(job, !best.rev) ||
      best.coll ||
      best.errors.length
    )
      return best;
    let o2 = null;
    if (!job.planned.has(!best.rev)) {
      o2 = yield* planDir(job, pointsFor(job, !best.rev), !best.rev, 0.35, 0.05);
      job.planned.add(!best.rev);
    }
    if (!o2 || o2.coll || o2.errors.length || o2.warn > best.warn) return best;
    res.notes.push({
      tol: true,
      msg: `Bending starts from the ${o2.rev ? 'last' : 'first'} point so the leg cut off the rod (the least accurate, ±${fx(+job.opt.cutSd || 0.5, 1)} mm) isn't one of your critical lengths.`,
    });
    return o2;
  }
  /* whole-part planning: the greedy pass takes, bend by bend, the first choice that clears. Here every bend's other
   choices (flip the head 180° and use the other pin, turn the head the other way round, pins up before turning, pin
   shift) are tried with the bends before it kept and the rest planned again, and a sequence is kept when the whole
   part scores better: fewer problems, then more clearance (up to 3× the margin), then a shorter cycle. */
  function* wholePartSearch(job, dirs, best, shape, sc) {
    /* during the search, discarded candidates don't need trace recording (recordChosen records the winner at the end),
       so pause ctx.rec and turn on the prefix cache so search candidates reuse shared bend prefixes */
    const savedRec = job.ctx.rec,
      savedPc = job.pcOn;
    job.ctx.rec = null;
    if (job.pcAllow) job.pcOn = true;
    try {
      const budget = searchBudget(job.opt, isClean(best, job.P), sc);
      const greedy = best,
        fs0 = fullScore(job, best);
      if (dirs.length > 1 && !job.planned.has(!best.rev) && budget.left()) {
        const r = yield* planDir(
          job,
          pointsFor(job, !best.rev),
          !best.rev,
          budget.prog().progress,
          0.02,
        );
        budget.n++;
        job.planned.add(!best.rev);
        if (beats(job, r, fullScore(job, best) - 0.5)) best = r;
      }
      const state = { cur: best, cs: fullScore(job, best), seeded: null };
      yield* trySeeds(job, seedList(job, dirs, shape, best), best, budget, state);
      yield* tryAlternatives(job, budget, state);
      const srch = {
        n: budget.n,
        greedy,
        from: fs0,
        to: state.cs,
        improved: state.cur !== greedy,
        seeded: state.seeded,
      };
      if (srch.improved && state.cur.rev === greedy.rev) explainChanges(state.cur, greedy);
      return { best: state.cur, srch };
    } finally {
      job.ctx.rec = savedRec;
      job.pcOn = savedPc;
    }
  }
  /* the search's budget: a clean plan with full clearance can only gain cycle time, so it gets a short search; a plan
   with problems gets the full budget. n counts the plans tried. */
  function searchBudget(opt, clean, sc) {
    const o2 = typeof opt.optimize === 'object' ? opt.optimize : clean ? { ms: 1500, max: 10 } : {},
      ms = +o2.ms || 4000,
      tEnd = Date.now() + ms,
      maxN = +o2.max || 48;
    const budget = {
      n: 0,
      left: () => Date.now() < tEnd && budget.n < maxN,
      prog: () => ({
        progress: Math.min(
          0.99,
          sc + (1 - sc) * Math.max(budget.n / maxN, (Date.now() - (tEnd - ms)) / ms),
        ),
      }),
    };
    return budget;
  }
  /* one plan that follows a forced sequence (sides or candidate keys); job.force is cleared again afterwards */
  function* forcedRun(job, sequence, rev, p0) {
    job.force = sequence;
    try {
      return yield* planDir(job, pointsFor(job, rev), rev, p0, 0.01);
    } finally {
      job.force = null;
    }
  }
  /* seeds: a proven sequence of the same shape first, then the shape's side patterns, from both ends */
  function seedList(job, dirs, shape, best) {
    const seeds = [];
    const pv = job.P.proven && job.P.proven[shape.sig];
    if (
      pv &&
      Array.isArray(pv.sides) &&
      pv.sides.length === best.bends.length &&
      dirs.includes(!!pv.rev)
    )
      seeds.push({ sides: pv.sides, rev: !!pv.rev, why: 'proven', n: pv.n || 1 });
    for (const sd of shapeSeeds(shape, best.bends.length))
      for (const rev of dirs.length > 1 ? [best.rev, !best.rev] : [best.rev])
        seeds.push({ ...sd, rev, sides: rev ? sd.sides.slice().reverse() : sd.sides });
    return seeds;
  }
  /* plan each seed; a proven sequence is kept when it is clean and no worse */
  function* trySeeds(job, seeds, best, budget, state) {
    for (const sd of seeds) {
      if (!budget.left()) break;
      const sides = {};
      best.bends.forEach((b, k) => {
        if (sd.sides[k]) sides[b.i] = sd.sides[k];
      });
      const r = yield* forcedRun(
        job,
        { rev: sd.rev, rho: null, sides },
        sd.rev,
        budget.prog().progress,
      );
      budget.n++;
      yield budget.prog();
      if (
        beats(job, r, state.cs - 0.5) ||
        (sd.why === 'proven' &&
          !r.coll &&
          !r.errors.length &&
          fullScore(job, r) <= state.cs + 1e-6)
      ) {
        state.cur = r;
        state.cs = fullScore(job, r);
        state.seeded = sd;
      }
    }
  }
  /* up to two passes over the bends, trying each bend's other choices with the bends before it kept */
  function* tryAlternatives(job, budget, state) {
    for (let pass = 0; pass < 2; pass++) {
      const outcome = yield* alternativesPass(job, budget, state);
      if (outcome !== 'improved') break;
    }
  }
  /* one pass: at each bend the first other choice that scores better is kept and the pass moves to the next bend.
   'out' when the budget ran out, 'improved' or 'none' otherwise. */
  function* alternativesPass(job, budget, state) {
    let imp = false;
    for (const b of bendOrder(job, state.cur)) {
      for (const alt of altsOf(b)) {
        if (!budget.left()) return 'out';
        const keys = keysBefore(state.cur, b.i);
        keys[b.i] = alt;
        const r = yield* forcedRun(
          job,
          { rev: state.cur.rev, rho: state.cur.rho, keys },
          state.cur.rev,
          budget.prog().progress,
        );
        budget.n++;
        yield budget.prog();
        if (beats(job, r, state.cs - 0.5)) {
          state.cur = r;
          state.cs = fullScore(job, r);
          imp = true;
          break;
        }
      }
    }
    return imp ? 'improved' : 'none';
  }
  /* the chosen sequence, so a replay (or another device) can rebuild it exactly */
  function chosenSequence(best) {
    return best && best.bends.length
      ? {
          rev: !!best.rev,
          rho: best.rho,
          keys: Object.fromEntries(best.bends.filter((b) => b.key).map((b) => [b.i, b.key])),
        }
      : null;
  }
  /* a recorded trace is made from one clean run of the chosen sequence */
  function* recordChosen(job, best, forceOut) {
    job.ctx.rec = [];
    const b2 = yield* forcedRun(job, forceOut, forceOut.rev, 0.99);
    b2.bends.forEach((q, k) => {
      q.why = best.bends[k] && best.bends[k].why;
    });
    return b2;
  }
  /* the chosen plan into the result: the part's own errors first, the plan's warnings first */
  function takeBest(res, best) {
    const pre = { errors: res.errors.slice(), warnings: res.warnings.slice() };
    Object.assign(res, best);
    res.errors = pre.errors.concat(best.errors.filter((e) => !pre.errors.includes(e)));
    res.warnings = best.warnings.concat(pre.warnings);
  }
  /* whole-part score: errors, then colliding moves (a later first hit is better), then close calls, then clearance up to
   3× the margin (4 s of cycle time per mm), then cycle time */
  function fullScore(job, r) {
    const cap = Math.max(1, job.P.margin * 3);
    return scoreWith(job, r, closest(r, cap));
  }
  /* is the whole-part score below the limit? Clearance is worth 4 s per mm up to its cap: where even the full cap would
     not do, the closest approach needn't be known */
  function beats(job, r, limit) {
    const cap = Math.max(1, job.P.margin * 3);
    return scoreWith(job, r, cap) < limit + 1e-3 && fullScore(job, r) < limit;
  }
  /* the smallest of these results' closest approaches, or cap when that is smaller. A result that clears the smallest so
     far can't lower it, so its own exact value needn't be worked out */
  function leastOf(results, cap) {
    for (const level of [1, 4, 16, 64, cap]) {
      let least = Math.min(level, cap);
      const from = least;
      for (const r of results) if (!r.clears(least)) least = Math.min(least, r.min);
      if (least < from || level >= cap) return least;
    }
    return cap;
  }
  const closest = (r, cap) => leastOf(
      r.moves.map((m) => m.res),
      cap,
    );
  function scoreWith(job, r, mc) {
    const nb = Math.max(1, r.bends.length);
    let fh = Infinity;
    if (r.coll) for (const m of r.moves) if (m.res.hit && m.bend != null) fh = Math.min(fh, m.bend);
    return (
      r.errors.length * 1e9 +
      r.coll * 1e6 -
      (r.coll && isFinite(fh) ? (fh / (nb + 2)) * 9e5 : 0) +
      r.warn * 1e3 +
      (cutCrit(job, r.rev) ? 200 : 0) -
      4 * mc +
      (r.time || 0)
    );
  }
  /* the leg cut off the rod is the least accurate one (shear position): keep it off the critical lengths */
  function cutCrit(job, rev) {
    const cl = job.opt.critLegs;
    if (!cl || !cl.length) return false;
    const m = (job.part.pts || []).length - 1;
    return cl.includes(rev ? 0 : m - 1);
  }
  /* which bends to change first: the one that hits and the two before it, then close calls, then the rest */
  function bendOrder(job, r) {
    const bs = r.bends.filter((b) => b.alts && b.alts.length > 1);
    let fh = null;
    for (const m of r.moves)
      if (m.res.hit && m.bend != null) {
        fh = m.bend;
        break;
      }
    const eb = r.errors.find((e) => e.bend != null),
      first = fh != null ? fh : eb ? eb.bend : null,
      rank = (b) =>
        first != null && b.i <= first && b.i >= first - 2
          ? b.i === first
            ? 0
            : 1
          : b.min < job.P.margin
            ? 2
            : 3;
    bs.forEach(bendMin);
    return bs.slice().sort((a, b) => rank(a) - rank(b) || a.min - b.min || a.i - b.i);
  }
  /* the other choices worth a try at one bend: each other head angle (flip / other way round) with the same pin order,
   then the other pin order and the pin shift at the current angle */
  function altsOf(b) {
    const cur = b.key.split('|'),
      out = [],
      seenSA = new Set([cur[0] + '|' + cur[1]]);
    for (const k of b.alts) {
      const q = k.split('|'),
        sa = q[0] + '|' + q[1];
      if (seenSA.has(sa)) continue;
      const same = b.alts.find((x) => {
        const y = x.split('|');
        return y[0] === q[0] && y[1] === q[1] && y[2] === cur[2] && y[3] === cur[3];
      });
      out.push(same || k);
      seenSA.add(sa);
    }
    for (const k of b.alts) {
      const q = k.split('|');
      if (q[0] === cur[0] && q[1] === cur[1] && k !== b.key && !out.includes(k)) out.push(k);
    }
    return out.slice(0, 5);
  }
  /* errors first, then collisions, then close calls; the closest approach only between equals (and only when asked) */
  function scoresBelow(a, b, exactly) {
    const points = (r) => r.errors.length * 1e9 + r.coll * 1e6 + r.warn * 1e3,
      pa = points(a),
      pb = points(b);
    if (Math.abs(pa - pb) > 2) return pa < pb;
    if (!exactly) return false;
    return pa - closest(a, 999) / 1000 < pb - closest(b, 999) / 1000;
  }
  /* a bend's closest approach: over the moves tried for it and the ones they were run together as */
  const TRIED = new WeakMap();
  function bendMin(b) {
    const rs = TRIED.get(b);
    if (rs) {
      b.min = leastOf(rs, Infinity);
      TRIED.delete(b);
    }
    return b.min;
  }
  /* one greedy pass from one end: the CAM geometry, the part's own errors, the moves (runPlan), and a second head
   angle when the wire hits the fixed parts */
  function* planDir(job, P0s, rev, p0, pw) {
    const { T, P, opt } = job,
      FORCE = job.force;
    const Pts = expandSteps(P0s, T, P),
      G = camGeometry(Pts, T);
    const { dn, ndb } = designNumbers(Pts);
    G.Rc = T.Rc;
    const nb = G.n - 2,
      errs = geometryErrors(G, Pts, T, P);
    const a1 = nb > 0 ? G.a[1] : 0,
      ov = (opt.overrides || {})[rev ? 'rev' : 'fwd'] || {};
    const geo = { G, Pts, nb, ov, dn, ndb };
    let run = yield* runPlan(
      job,
      geo,
      FORCE && FORCE.rho != null ? FORCE.rho : -a1 + (+opt.rho || 0),
      p0,
      pw,
    );
    if (
      opt.rho == null &&
      !job.light &&
      !(FORCE && FORCE.keys) &&
      (!opt.verdict || run.coll || run.out.errors.length) &&
      hitsFixed(run.out, P.margin)
    )
      for (const dr of [180, 90, -90]) {
        const r2 = yield* runPlan(job, geo, -a1 + dr, p0, pw);
        if (scoresBelow(r2.out, run.out, !opt.verdict)) run = r2;
        if (!r2.coll && !r2.warn) break;
      }
    const o = run.out;
    o.errors = errs.concat(o.errors);
    o.rev = rev;
    o.rho = run.rho;
    o.G = G;
    o.U = G.U;
    o.Pts = Pts;
    o.designPts = P0s;
    o.steps = Pts.info;
    o.nDesign = ndb;
    if (Pts.info.length) {
      const n = Pts.info.reduce((a, q) => a + q.N, 0),
        dv = Math.max(...Pts.info.map((q) => q.dev));
      o.stepNote = { bends: Pts.info.length, steps: n, dev: dv };
    }
    return o;
  }
  /* design bend numbering (step bends count once): dn[i] for each bend, ndb bends in all */
  function designNumbers(Pts) {
    const dn = [],
      seen = new Map();
    for (let i = 1; i < Pts.length - 1; i++) {
      const k = Pts.idx[i];
      if (!seen.has(k)) seen.set(k, seen.size + 1);
      dn[i] = seen.get(k);
    }
    return { dn, ndb: seen.size };
  }
  /* what the part's geometry alone rules out: more wire than a rod, bends that overlap at the machine's radius */
  function geometryErrors(G, Pts, T, P) {
    const errs = [];
    if (G.U > P.maxStock + 1e-6)
      errs.push({
        msg: `The part needs ${fx(G.U, 1)} mm of wire, more than the ${fx(P.maxStock)} mm rod length.`,
      });
    for (let j = 0; j < G.n - 1; j++)
      if (G.s[j] < -1e-6)
        errs.push({
          bend: j,
          msg: `Segment ${Pts.idx[j]}–${Pts.idx[j + 1]}: with the machine's bend radius (R ${fx(T.Rc)}) the bends at each end overlap by ${fx(-G.s[j])} mm.`,
        });
    return errs;
  }
  /* does a move of this pass touch, or nearly touch, a part of the machine that doesn't turn with the head? */
  function hitsFixed(out, margin) {
    return out.moves.some((m) => m.res.nearFixed(margin));
  }
  /* the moves of one greedy pass at one head-angle offset rho: bend by bend, the first candidate that clears; then the
   tail, the warnings and the shape check */
  function* runPlan(job, geo, rho, p0, pw) {
    const nb = geo.nb,
      run = startRun(job, geo, rho);
    for (let i = run.i0; i <= nb; i++) {
      savePrefix(job, run, i);
      const at = p0 + (pw * (i - 1)) / (nb + 1);
      yield { progress: at };
      if ((yield* planBend(job, geo, run, { i, rho, at })) === 'stop') break;
    }
    flushCarry(run, nb);
    yield { progress: p0 + (pw * nb) / (nb + 1) };
    if (!run.out.cut) planTail(job, geo, run);
    countTrouble(job.P, run.out);
    if (!job.light) shapeCheck(job, geo, run, rho);
    const out = run.out;
    return { rho, out, coll: out.coll, warn: out.warn };
  }
  /* one pass's running state: the result so far (out), the machine and wire (S), the bend before, the moves after the
   last release that wait for the next feed (carry), the prefix cache keys and the first bend still to plan */
  function startRun(job, geo, rho) {
    const { T, P } = job;
    const run = {
      out: {
        bends: [],
        moves: [],
        errors: [],
        warnings: [],
        minC: Infinity,
        minAt: null,
        coll: 0,
        warn: 0,
      },
      S: {
        X: 0,
        Y: 0,
        Z: 0,
        A: 0,
        W: {
          p: [
            [-T.rn, 0, 0],
            [0, 0, 0],
          ],
          lam: [0, T.rn],
        },
        arcEnd: null,
        forkLen: 0,
      },
      prevBend: null,
      carry: [],
      pk: [],
      i0: 1,
      yLow: 0,
    };
    if (job.pcOn) restorePrefix(job, geo, rho, run);
    /* between bends the pins only drop until their tops are 0.8 mm under the wire, not all the way to Y0 */
    run.yLow =
      P.liftLow !== false ? Math.max(0, Math.min(P.lift, P.lift - P.pinTop - T.wr - 0.8)) : 0;
    return run;
  }
  /* a move and its simulation result into the pass, under bend bi */
  function pushMove(run, m, r, bi) {
    const out = run.out;
    m.res = r;
    m.bend = bi;
    out.moves.push(m);
  }
  /* the moves waiting for the next feed go in under bend bi */
  function flushCarry(run, bi) {
    run.carry.forEach(([m, r]) => pushMove(run, m, r, bi));
    run.carry = [];
  }
  function copyOut(out) {
    return {
      ...out,
      bends: out.bends.slice(),
      moves: out.moves.slice(),
      errors: out.errors.slice(),
      warnings: out.warnings.slice(),
    };
  }
  /* PREFIX: the machine and wire at the start of bend i depend only on the bends before it (the rest of the part is
   still behind the nozzle). The state there is cached under a key made of the settings and those bends; a later plan
   of the same part with a change further on (safe ranges, the geometry helper, edits) starts from there. A forced
   choice (the whole-part search) only shapes its own bend, so each bend's forced side and key go into the key at that
   bend: the search's candidates then share the bends before the one they change. The part's bend count goes in too,
   because every bend record carries it. */
  function prefixKeys(job, geo, rho) {
    const { pcBase, corr } = job,
      FORCE = job.force,
      { G, Pts, nb, ov, dn, ndb } = geo,
      pk = [];
    const h = hashStr(
      pcBase +
        (job.light ? 'light|' : '|') +
        (+rho).toFixed(6) +
        '|' +
        JSON.stringify(ov) +
        '|' +
        (FORCE ? (FORCE.rev ? 'r' : 'f') : '-') +
        '|' +
        ndb,
    );
    const forcedAt = (j) =>
      FORCE
        ? JSON.stringify([
            (FORCE.sides && FORCE.sides[j]) || null,
            (FORCE.keys && FORCE.keys[j]) || null,
          ])
        : '';
    pk[1] = hashStr(h + '|' + JSON.stringify(Pts.step[1] || 0));
    for (let j = 1; j < nb; j++) {
      const st = Pts.step[j],
        pt = Pts.idx[j];
      pk[j + 1] = hashStr(
        pk[j] +
          '|' +
          [G.e[j], G.th[j], G.a[j], pt, dn[j], +corr[pt] || 0, Pts.rad ? Pts.rad[j] : 0]
            .map((v) => (typeof v === 'number' ? v.toFixed(6) : v))
            .join(',') +
          '|' +
          JSON.stringify(st || 0) +
          '|' +
          JSON.stringify(Pts.step[j + 1] || 0) +
          '|' +
          (st ? (G.e[j + 1] - G.e[j]).toFixed(6) : '') +
          '|' +
          forcedAt(j),
      );
    }
    return pk;
  }
  /* start from the latest cached bend of this part, if any */
  function restorePrefix(job, geo, rho, run) {
    const pk = prefixKeys(job, geo, rho);
    run.pk = pk;
    for (let j = geo.nb; j >= 2; j--) {
      const c = PREFIX.get(pk[j]);
      if (c) {
        run.S = c.S;
        run.prevBend = c.prevBend;
        run.carry = c.carry.slice();
        run.out = copyOut(c.out);
        PREFIX.delete(pk[j]);
        PREFIX.set(pk[j], c);
        run.i0 = j;
        PREFIX.hits = (PREFIX.hits || 0) + 1;
        break;
      }
    }
  }
  /* cache the state at the start of bend i (not for the first bend planned in this pass) */
  function savePrefix(job, run, i) {
    const pk = run.pk;
    if (!job.pcOn || i <= run.i0 || !pk[i] || PREFIX.has(pk[i])) return;
    PREFIX.set(pk[i], {
      S: run.S,
      prevBend: run.prevBend,
      carry: run.carry.slice(),
      out: copyOut(run.out),
    });
    if (PREFIX.size > PREFIX_MAX) PREFIX.delete(PREFIX.keys().next().value);
  }
  /* one bend: feed, checks, candidates, the first candidate that clears, the moves run together, the bend record.
   'stop' ends the pass (opt.stopAtHit). */
  function* planBend(job, geo, run, step) {
    const { P, ctx } = job,
      i = step.i;
    const b = bendFacts(job, geo, i);
    const pre = feedToBend(job, run, b.X);
    const keep = keepPins(job, geo, i, b.step);
    reachErrors(job, geo, run, b);
    const cands = candidates(job, geo, run, b, step.rho),
      firstStep = !(b.step && b.step.k > 1 && run.prevBend);
    if (firstStep) forceChoice(job, b, cands);
    const bc = { job, b, cands, stayLow: keep.low, yLow: run.yLow, at: step.at };
    let pick = yield* choose(bc, run.S, keep.up);
    /* pins kept up didn't work out: lower them after the feed and do this step the plain way */
    if (pick && pick.hit && (run.S.Y > 1e-9 || keep.up))
      pick = yield* pinsDownRetry(bc, run, pre, pick);
    if (!pick) {
      flushCarry(run, i - 1);
      pre.forEach(([m, r]) => pushMove(run, m, r, i));
      b.errors.push(`${bendName(b)}: no head angle within ±${P.rotLimit}°.`);
      recordBend(run, b);
      return giveUp(job, run);
    }
    if (pick.rivals && !job.light) pick = amongRivals(job, run, pre, pick);
    if (pick.rs.length < pick.seq.length || pick.rs.some((r) => r.partial)) {
      pick.rs = pick.seq.map((m) => simMove(m, ctx));
    }
    pick.tried = pick.rs;
    if (P.combine !== false && !job.light) combineMoves(job, run, pre, pick);
    else if (run.carry.length) {
      pre.unshift(...run.carry);
      run.carry = [];
    }
    takePick(job, run, b, pre, pick, firstStep);
    if (pick.hit || b.errors.length || (job.light && pre.some((x) => x[1].hit))) {
      if (giveUp(job, run) === 'stop') return 'stop';
    }
    if (job.opt.stopAtHit && pick.hit) {
      flushCarry(run, i);
      run.out.cut = true;
      return 'stop';
    }
    return 'next';
  }
  /* Candidates that all hit in the same move: which of them the plan takes (the one with the most clearance, which
   needs their exact simulation) matters to opt.verdict only when they don't come to the same thing. The pass ends
   here, so that is: does a hit remain once moves run together, is there an error, does a fixed part come near. */
  function amongRivals(job, run, pre, pick) {
    const all = [pick, ...pick.rivals],
      ends = all.map((c) => endWith(job, run, pre, c)),
      same = (f) => {
        const first = f(ends[0]);
        return ends.every((e) => f(e) === first);
      };
    if (
      same((e) => e.moves.some((x) => x[1].hit)) &&
      same((e) => e.noReach) &&
      same((e) => e.zmax > zLimit(job.P)) &&
      same((e) => e.moves.some((x) => x[1].nearFixed(job.P.margin)))
    )
      return pick;
    for (const c of pick.rivals) if (roomier(c, pick)) pick = c;
    return pick;
  }
  /* the pass's last moves when this candidate ends it, as takePick would add them */
  function endWith(job, run, pre, c) {
    const last = { carry: run.carry.slice() },
      before = pre.slice(),
      own = { seq: c.seq, rs: c.seq.map((m) => simMove(m, job.ctx)) };
    if (job.P.combine !== false) combineMoves(job, last, before, own);
    const moves = [...before, ...last.carry, ...own.seq.map((m, k) => [m, own.rs[k]])];
    return { moves, noReach: c.noReach, zmax: discTravel([...before, ...own.seq.map((m) => [m])]) };
  }
  /* a hit or an error ends the pass that only asks whether the part bends (bendsFreely) */
  function giveUp(job, run) {
    if (!job.light) return 'next';
    run.out.cut = true;
    return 'stop';
  }
  /* the bend record before its moves are chosen: angle, springback, disc command, feed position */
  function bendFacts(job, geo, i) {
    const { T, corr } = job,
      { G, Pts, dn, ndb } = geo;
    const st = Pts.step[i],
      pt = Pts.idx[i],
      cr = (+corr[pt] || 0) / (st ? st.N : 1);
    const th = G.th[i] / DEG,
      sbv = (th * T.sb.k) / 100 + T.sb.c,
      Xi = G.e[i] - T.rn;
    const zc = Math.max(0.1, discFor(th + sbv, T, job.P) + cr);
    const bend = {
      i,
      pt,
      dn: dn[i],
      ndb,
      step: st,
      corr: cr,
      theta: th,
      sb: sbv,
      zcmd: zc,
      X: Xi,
      shift: false,
      s: 1,
      A: 0,
      psi: 0,
      errors: [],
      min: Infinity,
    };
    if (th > 179) bend.errors.push(`${bendName(bend)} folds the wire back on itself.`);
    return bend;
  }
  /* a bend (or one step of a step-bent curve) in messages */
  function bendName(b) {
    const st = b.step;
    return st
      ? `Bend ${b.dn} (point ${b.pt}), step ${st.k} of ${st.N}`
      : `Bend ${b.dn} (point ${b.pt})`;
  }
  /* the pins may still be up from the previous step of the same curve: feed between them if that clears, else lower them
   first. Returns the moves before the bend ([move, result] pairs). */
  function feedToBend(job, run, Xi) {
    const ctx = job.ctx,
      pre = [];
    let fm = null,
      fr = null;
    if (run.S.Y > 1e-9) {
      fm = mvFeed(run.S, Xi, ctx, true);
      fr = simMove(fm, ctx, true);
      if (fr.hit) {
        const ld = mvLift(run.S, run.yLow, ctx);
        pre.push([ld, simMove(ld, ctx)]);
        run.S = { ...ld.end, forkLen: 0 };
        fm = null;
      }
    }
    if (!fm) {
      fm = mvFeed(run.S, Xi, ctx);
      fr = simMove(fm, ctx);
    }
    pre.push([fm, fr]);
    run.S = fm.end;
    return pre;
  }
  /* keep the pins up after this step when the next one carries on the same curve (no lift down and up between steps) */
  function keepPins(job, geo, i, st) {
    const { T, P } = job,
      { G, Pts, nb } = geo;
    const nxS = Pts.step[i + 1],
      same =
        !!st &&
        i < nb &&
        !!nxS &&
        (nxS.k > 1 || (st.k === st.N && nxS.k === 1 && G.e[i + 1] - G.e[i] < T.pinX));
    return { low: same, up: P.stepKeepUp !== false && same };
  }
  /* reach: the pushing pin must find wire to push on (straight for a normal bend; the arc made so far for later steps).
   The first step of a curve that follows straight on from another step-bent curve (coils, S-curves) pushes on the curve
   made so far, like any later step. Also: the disc angle the bend needs must be within the pins' reach. */
  function reachErrors(job, geo, run, b) {
    const { T, P } = job,
      { S, prevBend } = run,
      { step: st, theta: th, sb: sbv, zcmd: zc } = b,
      nm = bendName(b);
    const cont =
      st &&
      st.k === 1 &&
      prevBend &&
      prevBend.step &&
      prevBend.i === b.i - 1 &&
      crossAt(S.W, S.A, P.pinR);
    if (!(st && st.k > 1) && !cont) {
      const ae = axisEnd(S.W);
      let need = 0;
      for (let k = 0; k <= 8; k++) {
        const al = (((th + sbv) * k) / 8) * DEG;
        need = Math.max(need, T.pinX + 1 - (T.Rc * Math.sin(al) - T.rn * Math.cos(al)) + T.Rc * al);
      }
      if (ae < need - 1e-6)
        b.errors.push(
          `${nm}: only ${fx(Math.max(0, ae - T.rn), 1)} mm of straight wire sticks out of the nozzle; the pin needs ${fx(need - T.rn, 1)} mm to push on. Lengthen the straight before this bend.`,
        );
    } else if (pusherCross(S.W, S.A, T, P) == null) b.errors.push(noReachMsg(nm, P));
    const lim = P.allowShift ? T.shift : T.direct;
    if (zc > lim + 1e-6)
      b.errors.push(
        `${nm}: ${fx(th, 1)}° needs ${fx(zc, 1)}° at the disc (springback and lost motion included), more than the ${fx(lim, 1)}° the pins can reach.`,
      );
  }
  function noReachMsg(nm, P) {
    return `${nm}: the wire made so far doesn't reach the pins. Lengthen the straight before this curve, or make the curve larger: the pins are ${fx(P.pinR, 0)} mm from the bend axis.`;
  }
  /* candidates: bend side, head angle wrap, pin order, pin shift, cheapest first. Later steps of a curve repeat the
   first step's choice. */
  function candidates(job, geo, run, b, rho) {
    const { T, P } = job,
      { G, ov } = geo,
      { prevBend } = run,
      { step: st, zcmd: zc, pt, i } = b;
    const cands = [];
    if (st && st.k > 1 && prevBend) {
      cands.push({ s: prevBend.s, A: prevBend.A, shift: false, order: 'down', cost: 0 });
      return cands;
    }
    const sides = ov[pt] === '+' ? [1] : ov[pt] === '-' ? [-1] : P.bidir ? [1, -1] : [1];
    const shifts = !P.allowShift || st ? [false] : shiftOptions(zc, T.direct);
    for (const s of sides) {
      const b0 = wrap180(G.a[i] + rho + (s < 0 ? 180 : 0));
      for (const w of [0, 360, -360]) {
        const A = b0 + w;
        if (Math.abs(A) > P.rotLimit + 1e-9) continue;
        for (const shift of shifts)
          for (const order of st ? ['down'] : ['down', 'up'])
            cands.push({
              s,
              A,
              shift,
              order,
              cost:
                Math.abs(A - run.S.A) +
                (order === 'up' ? 0.5 : 0) +
                (shift ? 20 : 0) +
                (s < 0 ? 0.01 : 0),
            });
      }
    }
    cands.sort((a, c) => a.cost - c.cost);
    return cands;
  }
  /* pin shift: needed near the direct reach, tried as well a little below it */
  function shiftOptions(zc, direct) {
    if (zc > direct - 0.05) return [true];
    if (zc > direct - 5) return [false, true];
    return [false];
  }
  function candKey(c) {
    return `${c.s}|${+c.A.toFixed(3)}|${c.shift ? 1 : 0}|${c.order}`;
  }
  /* the whole-part search's forced side or candidate at this bend; the bend keeps the list of its choices (alts) */
  function forceChoice(job, b, cands) {
    const FORCE = job.force,
      i = b.i;
    const fsd = FORCE && FORCE.sides && FORCE.sides[i];
    if (fsd) {
      const f = cands.filter((c) => c.s === fsd);
      if (f.length) {
        cands.length = 0;
        cands.push(...f);
      }
    }
    b.alts = cands.map(candKey);
    const fk = FORCE && FORCE.keys && FORCE.keys[i];
    if (fk) {
      const f = cands.find((c) => candKey(c) === fk);
      if (f) {
        cands.length = 0;
        cands.push(f);
        b.forced = true;
      }
    }
  }
  /* the moves of one candidate from state St: turn the head and set the disc, pins up (or pins up first, then turn),
   bend and release, pins down unless up stays true */
  function buildBend(bc, c, St, up) {
    const { job, b, stayLow, yLow } = bc,
      { T, P, ctx } = job,
      { step: st, theta: th, sb: sbv, corr: cr } = b;
    const seq = [];
    const addMove = (m) => {
      if (m.V >= 1e-9 || m.kind === 'bend') seq.push(m);
      St = m.end;
    };
    const gs = Math.max(0.3, T.gap);
    let lostB = T.lost,
      zcB = b.zcmd,
      noReach = false;
    const toFork = (A) => {
      if (st) {
        const al = pusherAlign(St.W, A, c.s, gs, T, P);
        noReach = !al.reach;
        lostB = al.lost;
        zcB = Math.max(0.1, th + sbv + al.lost + cr);
        return { psi: al.zp + c.s * P.pinAng, zs: al.zs };
      }
      const psi = forkAngle(St.W, A, T, P);
      return { psi, zs: psi + (c.shift ? -c.s * 2 * P.pinAng : 0) };
    };
    const dm = (z) => {
      const m = mvDisc(St, z, ctx);
      m.shift = c.shift;
      m.fork = !c.shift;
      return m;
    };
    let f;
    if (c.order === 'down') {
      addMove(mvRot(St, c.A, ctx));
      f = toFork(c.A);
      if (St.Y > 1e-9) St = { ...St, forkLen: forkReach(St.W, c.A, T, P) };
      if (Math.abs(f.zs - St.Z) > 0.01) addMove(dm(f.zs));
      St = { ...St, forkLen: forkReach(St.W, St.A, T, P) };
      addMove(mvLift(St, P.lift, ctx));
    } else {
      f = toFork(St.A);
      if (Math.abs(f.zs - St.Z) > 0.01) addMove(dm(f.zs));
      St = { ...St, forkLen: forkReach(St.W, St.A, T, P) };
      addMove(mvLift(St, P.lift, ctx));
      addMove(mvRot(St, c.A, ctx));
    }
    const [bm, rm] = mvBend(
      St,
      { s: c.s, zcmd: zcB, theta: th, sb: sbv, lost: lostB, exact: !st },
      ctx,
    );
    if (P.dwell > 0) bm.dwell = P.dwell;
    addMove(bm);
    addMove(rm);
    if (!up) addMove(mvLift(St, stayLow ? yLow : 0, ctx));
    return { seq, end: St, psi: f.psi, zc: zcB, lost: lostB, noReach };
  }
  /* try the candidates in order (at most 24) and keep the best: no hit, then a later first hit, then more clearance;
   stop at the first that clears by the margin */
  function* choose(bc, St, up) {
    const { job, cands } = bc,
      { P, ctx } = job;
    let pick = null;
    for (let ci = 0; ci < cands.length && ci < 24; ci++) {
      const cand = tryCandidate(ctx, bc, ci, St, up);
      if (job.opt.verdict && pick && cand.hit && pick.hit && cand.hitAt === pick.hitAt)
        (pick.rivals = pick.rivals || []).push(cand);
      else if (better(cand, pick, P.margin)) pick = cand;
      if (!cand.hit && cand.rs.every((r) => r.clears(P.margin))) break;
      if (ci % 2 === 1) yield { progress: bc.at };
    }
    return pick;
  }
  /* one candidate's moves, simulated until the first hit */
  function tryCandidate(ctx, bc, ci, St, up) {
    const cands = bc.cands,
      c = cands[ci],
      { seq, end, psi, zc: zcB, lost: lostB, noReach } = buildBend(bc, c, St, up),
      rs = [];
    let hitAt = -1;
    for (let k = 0; k < seq.length; k++) {
      const r = simMove(seq[k], ctx, ci < cands.length - 1);
      rs.push(r);
      if (r.hit) {
        hitAt = k;
        break;
      }
    }
    return { c, seq, rs, end, psi, zc: zcB, lost: lostB, noReach, hit: hitAt >= 0, hitAt };
  }
  const roomier = (a, b) => leastOf(a.rs, Infinity) > leastOf(b.rs, Infinity);
  function better(cand, pick, margin) {
    if (!pick || cand.hit !== pick.hit) return !pick || !cand.hit;
    if (cand.hit) return cand.hitAt > pick.hitAt || (cand.hitAt === pick.hitAt && roomier(cand, pick));
    return leastOf(pick.rs, margin) < margin && roomier(cand, pick);
  }
  /* the pins down first (if up), then the plain way; kept when it hits no earlier */
  function* pinsDownRetry(bc, run, pre, pick) {
    const ctx = bc.job.ctx;
    let S2 = run.S;
    const ex = [];
    if (run.S.Y > 1e-9) {
      const ld = mvLift(run.S, run.yLow, ctx);
      ex.push([ld, simMove(ld, ctx)]);
      S2 = { ...ld.end, forkLen: 0 };
    }
    const p2 = yield* choose(bc, S2, false);
    if (p2 && (!p2.hit || p2.hitAt >= pick.hitAt)) {
      pre.push(...ex);
      run.S = S2;
      return p2;
    }
    return pick;
  }
  function combinable(m) {
    return m.kind === 'feed' || m.kind === 'rot' || m.kind === 'disc' || m.kind === 'lift';
  }
  /* moves between bends run as coordinated moves where the simulation shows they clear as well as one after the other:
   feed + head turn + disc, and pins down/up overlapping the feed and disc. Bending and release stay on their own.
   The bend's moves end up in pre; the moves after the release wait in run.carry for the next bend's feed. */
  function combineMoves(job, run, pre, pick) {
    const L0 = [...run.carry, ...pre, ...pick.seq.map((m, k) => [m, pick.rs[k]])],
      OUT = [];
    let a = 0;
    run.carry = [];
    while (a < L0.length) {
      const best = combinable(L0[a][0]) ? bestGroup(job, L0, a) : null;
      if (best) {
        OUT.push([best.mm, best.mr]);
        a += best.n;
      } else {
        OUT.push(L0[a]);
        a++;
      }
    }
    /* moves after the release wait for the next bend, so pins down can overlap its feed */
    let e = OUT.length;
    while (e > 0 && combinable(OUT[e - 1][0])) e--;
    run.carry = OUT.slice(e);
    pre.length = 0;
    OUT.slice(0, e).forEach((x) => pre.push(x));
    pick.seq = [];
    pick.rs = [];
  }
  /* the longest run of up to four combinable moves from a that one coordinated move does faster and as safely (at most
   one lift in it) */
  function bestGroup(job, L0, a) {
    const { P, ctx } = job;
    let best = null,
      b = a + 1;
    while (b < L0.length && combinable(L0[b][0]) && b - a < 4) {
      const grp = L0.slice(a, b + 1),
        last = grp[grp.length - 1][0].end,
        tg = { X: last.X, Y: last.Y, Z: last.Z, A: last.A };
      if (
        grp.filter(
          (x) =>
            x[0].kind === 'lift' || (x[0].also && x[0].also.Y && x[0].also.Y[0] !== x[0].also.Y[1]),
        ).length > 1
      )
        break;
      const mm = mvMulti(grp[0][0].start, tg, ctx);
      /* the moves one after the other; a plain loop, because moveDur comes from connect() */
      let dSep = 0;
      for (const x of grp) dSep += moveDur(x[0]);
      if (moveDur(mm) >= dSep - 1e-6) {
        b++;
        continue;
      }
      /* Any hit rejects this combined move, so stop simulating on the first contact. */
      const mr = simMove(mm, ctx, true);
      if (mr.hit) break;
      if (!mr.clears(P.margin)) {
        const sep = leastOf(
          grp.map((x) => x[1]),
          P.margin,
        );
        if (!mr.clears(sep - 1e-6)) break;
      }
      const ds = grp
        .map((x) => x[0])
        .filter((m) => m.kind === 'disc')
        .pop();
      if (ds) Object.assign(mm, { shift: ds.shift, fork: ds.fork });
      mm.end = { ...mm.end, ...last, W: mm.end.W };
      best = { n: b - a + 1, mm, mr };
      b++;
    }
    return best;
  }
  /* the chosen candidate into the pass: its moves, the bend record, the state after it, the disc travel check */
  function takePick(job, run, b, pre, pick, firstStep) {
    const P = job.P,
      i = b.i;
    pre.forEach(([m, r]) => pushMove(run, m, r, i));
    Object.assign(b, {
      key: firstStep ? candKey(pick.c) : null,
      s: pick.c.s,
      A: pick.c.A,
      shift: pick.c.shift || !!b.step,
      order: pick.c.order,
      psi: pick.psi,
      zcmd: pick.zc,
      lost: pick.lost,
    });
    TRIED.set(b, [...pick.tried, ...pre.map((x) => x[1])]);
    pick.seq.forEach((m, k) => pushMove(run, m, pick.rs[k], i));
    run.S = { ...pick.end, forkLen: pick.end.Y > 1e-9 ? pick.end.forkLen : 0, bend: null };
    run.prevBend = b;
    const zmax = discTravel([...pre, ...pick.seq.map((m) => [m])]);
    if (zmax > zLimit(P))
      b.errors.push(`${bendName(b)}: the disc would go to ${fx(zmax, 1)}°, past its travel.`);
    /* the head turned for this step (a coil's roll) and took the curve made so far out of the pins' reach */
    const nr = noReachMsg(bendName(b), P);
    if (pick.noReach && !b.errors.includes(nr)) b.errors.push(nr);
    recordBend(run, b);
  }
  /* the farthest these moves turn the disc, and how far it may turn */
  function discTravel(list) {
    let z = 0;
    for (const [m] of list) for (const at of moveRange(m).Z) z = Math.max(z, Math.abs(at));
    return z;
  }
  const zLimit = (P) => Math.min(-P.zMin, P.zMax) + 1e-6;
  function recordBend(run, b) {
    run.out.bends.push(b);
    run.out.errors.push(...b.errors.map((msg) => ({ bend: b.i, msg })));
  }
  /* tail: pins down, then feed the last leg out to the cut (with the disc back to 0 at the same time when that clears) */
  function planTail(job, geo, run) {
    const { P, ctx } = job,
      nb = geo.nb;
    if (run.S.Y > 1e-9) {
      const ld = mvLift(run.S, 0, ctx);
      pushMove(run, ld, simMove(ld, ctx), nb + 1);
      run.S = { ...ld.end, forkLen: 0 };
    }
    const Xt = geo.G.U + (+P.cutAllow || 0);
    if (Math.abs(run.S.Z) > 0.01 && P.combine !== false) {
      const mm = mvMulti(run.S, { X: Xt, Z: 0 }, ctx);
      mm.tail = true;
      const mr = simMove(mm, ctx, true);
      if (!mr.hit) {
        pushMove(run, mm, mr, nb + 1);
        run.S = mm.end;
        return;
      }
    }
    const tm = mvFeed(run.S, Xt, ctx);
    tm.tail = true;
    const tr = simMove(tm, ctx);
    pushMove(run, tm, tr, nb + 1);
    run.S = tm.end;
    if (Math.abs(run.S.Z) > 0.01) {
      const dz = mvDisc(run.S, 0, ctx);
      dz.tail = true;
      pushMove(run, dz, simMove(dz, ctx), nb + 1);
      run.S = dz.end;
    }
  }
  /* how many moves hit, and how many come too close or couldn't be checked to the end */
  function countTrouble(P, out) {
    for (const { res: r } of out.moves) {
      if (r.hit) out.coll++;
      else if (!r.clears(P.margin)) out.warn++;
      if (r.capped) out.warn++;
    }
  }
  /* The chosen plan's results: the closest approach and the warnings. A move's own result is worked out when something
     asks for it; a recorded plan has them all, for the page. */
  function settle(out, job) {
    if (job.ctx.rec) for (const m of out.moves) m.res = m.res.settle();
    const least = closest(out, Infinity),
      at = least < Infinity ? out.moves.findIndex((m) => !m.res.clears(least + 1e-6) && m.res.min === least) : -1;
    if (at >= 0) {
      out.minC = least;
      out.minAt = at;
    }
    out.bends.forEach(job.ctx.rec ? bendMin : bendMinLater);
    moveWarnings(job.P, out);
  }
  /* a bend's closest approach, worked out when it is first asked for */
  function bendMinLater(b) {
    if (!TRIED.has(b)) return;
    const settled = (min) => Object.defineProperty(b, 'min', { value: min, writable: true, enumerable: true, configurable: true });
    Object.defineProperty(b, 'min', {
      get: () => (settled(leastOf(TRIED.get(b), Infinity)), TRIED.delete(b), b.min),
      set: settled,
      enumerable: true,
      configurable: true,
    });
  }
  /* each move's collision, close call or capped check in words */
  function moveWarnings(P, out) {
    out.moves.forEach((m, k) => {
      const r = m.res;
      if (!r.hit && r.clears(P.margin) && !r.capped) return;
      const nm = r.prim ? S_lc(r.prim.n) : 'machine';
      if (r.min < 0) {
        out.warnings.push({
          move: k,
          bend: m.bend,
          lvl: 'err',
          msg: `${moveName(m, out)}: the wire hits the ${nm}.`,
        });
      } else if (r.min < P.margin) {
        out.warnings.push({
          move: k,
          bend: m.bend,
          lvl: 'warn',
          msg: `${moveName(m, out)}: only ${fx(r.min)} mm between the wire and the ${nm}.`,
        });
      }
      if (r.capped) {
        out.warnings.push({
          move: k,
          bend: m.bend,
          lvl: 'warn',
          msg: `${moveName(m, out)}: the collision check stopped after ${r.n} samples and did not check the end of this move. Watch it on the first part.`,
        });
      }
    });
  }
  /* shape check: the simulated wire against the drawing, placed where it should hang; and the cycle time */
  function shapeCheck(job, geo, run, rho) {
    const out = run.out,
      S = run.S;
    if (out.cut) {
      out.shapeDev = 0;
      out.final = S;
      out.map = (q) => q;
      out.time = out.moves.reduce((a, m) => a + moveDur(m), 0);
      return;
    }
    const { G, Pts } = geo;
    const map = designToMachine(G, Pts, rho),
      mp = materialPoints(G, Pts);
    let dev = 0;
    const Xe = S.X,
      off = [Xe - G.U, 0, 0];
    for (const q of mp) {
      const sim = pointAtLam(S.W, Xe + job.T.rn - q.u),
        exp = add(map(q.p), off);
      dev = Math.max(dev, len(sub(sim, exp)));
    }
    out.shapeDev = dev;
    out.final = S;
    out.map = (q) => add(map(q), off);
    out.time = out.moves.reduce((a, m) => a + moveDur(m), 0);
  }
  /** Forgets the cached part states (another collision model was loaded). */
  function clearPrefix() {
    PREFIX.clear();
  }

  const API = { connect, planGen, clearPrefix };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimPlan = API;
})(typeof window !== 'undefined' ? window : globalThis);
