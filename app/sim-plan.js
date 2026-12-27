/* Wire Bender planner (sim.js), part: the bend planner. planGen plans a part: the greedy pass from each end
   (planDir, and runPlan with its phases: feed, checks, candidates, the first candidate that clears, moves run
   together, tail, warnings, shape check), the whole-part search over the bends' other choices, and the result.
   It builds and simulates moves through the machine functions sim.js hands it once (connect); the prefix cache of part
   states lives here.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { add, DEG, len, sub, TOUCHING, wrap180 } = root.WBSimVector || load('./sim-vector.js');
  const { bendSides, headAngle, turnWithinTravel, withinTravel } =
    root.WBSimTravel || load('./sim-travel.js');
  const { axisEnd, crossAt, discFor, forkReach, liftDrift, pusherAlign, pusherCross, pusherHold } =
    root.WBSimKinematics || load('./sim-kinematics.js');
  const { besideLeg } = root.WBSimBeside || load('./sim-beside.js');
  const { partName } = root.WBSimModel || load('./sim-model.js');
  const { keeps } = root.WBSimClear || load('./sim-clear.js');
  const {
    camGeometry,
    designToMachine,
    expandSteps,
    materialPoints,
    pointAtLam,
    prepPart,
    shapeOf,
    shapeSeeds,
    tangentLength,
  } = root.WBSimPart || load('./sim-part.js');
  const {
    bendName,
    bendSpeedNote,
    designBend,
    explainChanges,
    fx,
    noReachMsg,
    partNotes,
    searchNote,
  } = root.WBSimNotes || load('./sim-notes.js');
  const {
    beats,
    bendMin,
    closest,
    countTrouble,
    cutsCritical,
    fullScore,
    hasTrouble,
    isClean,
    ...Score
  } = root.WBSimScore || load('./sim-score.js');
  const { better, later, leastOf, noteTried, roomier, scoresBelow, settle } = Score;

  /* what the planner uses from sim.js, set once by connect() before the first plan */
  let tooling,
    buildModel,
    simMove,
    traceOf,
    moveName,
    moveDur,
    moveRange,
    runTime,
    mvFeed,
    mvLift,
    mvDisc,
    mvRot,
    mvMulti,
    mvBend,
    machineId;
  /**
   * Hands the planner the machine side it plans with. sim.js calls this once when it loads.
   * @param {{tooling: Function, buildModel: Function, simMove: Function, traceOf: Function, moveName: Function,
   *   moveDur: Function, moveRange: Function, runTime: Function, mvFeed: Function, mvLift: Function, mvDisc: Function, mvRot: Function,
   *   mvMulti: Function, mvBend: Function, machineId: (P: any) => string}} machine tooling and model builders, the move
   *   builders, their simulation and its record, and the machine a profile asks for as a short text (cached moves and part
   *   states belong to one machine)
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
      runTime,
      mvFeed,
      mvLift,
      mvDisc,
      mvRot,
      mvMulti,
      mvBend,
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
   the prefix cache key, the part's corrections, the forced sequence the next run must follow (job.force), the
   directions already planned, and for shiftIfHit: whether a bend that hits had spare candidates (mayShift) and whether
   such a bend uses them (spare). */
  function planJob(part, P, opt) {
    const rawD = +part.wireD,
      wireD = Number.isFinite(rawD) && rawD > 0 ? rawD : 2,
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
              !!opt.verdict,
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
      mayShift: false,
      spare: false,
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
  /* Generator: yields {progress} between moves so a page can stay responsive; plan() runs it to the end. */
  function* planGen(part, P, opt = {}) {
    const t0 = Date.now(),
      job = planJob(part, P, opt),
      res = emptyResult(job);
    const base = prepPart(part);
    if (base.length < 2) {
      res.errors.push({ msg: 'The part needs at least two points.' });
      res.ms = 0;
      return res;
    }
    job.base = base;
    const over = tooMuch(job);
    if (over) {
      res.errors = res.errors.concat(over);
      res.ms = 0;
      return res;
    }
    const shape = shapeOf(base, job.T),
      dirs = directionsOf(job);
    res.shape = { kind: shape.kind, label: shape.label, sig: shape.sig };
    partNotes(res, part, job.T, base, job.wireD);
    if (opt.verdict) return yield* verdict(job, dirs, res);
    const canOpt = opt.optimize !== false && !job.forced && !opt.stopAtHit && !job.ctx.replay,
      found = yield* shiftIfHit(job, () => bestPlan(job, dirs, res, shape, canOpt)),
      { srch } = found;
    let { best } = found;
    const forceOut = chosenSequence(best);
    res.sides = best && best.bends.length ? best.bends.map((b) => b.s) : null;
    if (canOpt && srch && job.ctx.rec && forceOut) best = yield* recordChosen(job, best, forceOut);
    settle(best, !!job.ctx.rec);
    if (srch) {
      if (srch.improved) srch.greedy.minC = closest(srch.greedy, Infinity);
      searchNote(res, srch, best, shape);
    }
    finishResult(job, res, best, srch, forceOut, t0);
    return res;
  }
  /* the greedy pass from each end, then the whole-part search if there is something to gain */
  function* bestPlan(job, dirs, res, shape, canOpt) {
    const sc = canOpt ? 0.4 : 1;
    let best = yield* planEachDirection(job, dirs, sc);
    best = yield* preferCutEnd(job, dirs, best, res);
    if (canOpt && worthSearching(job, best))
      return yield* wholePartSearch(job, dirs, best, shape, sc);
    return { best, srch: null };
  }
  /* A part that hits the machine is planned once more, now with the pin shift for bends that hit without it: with both
   pins to one side of the wire the disc stops 37° earlier. The better of the two plans counts. */
  function* shiftIfHit(job, makePlan) {
    const first = yield* makePlan();
    if (!first.best.coll || !job.mayShift) return first;
    job.spare = true;
    job.planned.clear();
    const again = makePlan();
    let step = again.next();
    while (!step.done) {
      yield { progress: 0.99 };
      step = again.next();
    }
    const second = step.value;
    if (scoresBelow(second.best, first.best, !job.opt.verdict)) return second;
    job.spare = false;
    return first;
  }
  /* a clean plan with full clearance is left as it is unless a search is asked for (Find a better plan) */
  const worthSearching = ({ P, opt }, best) =>
    !!best && best.bends.length > 0 && (!isClean(best, P) || typeof opt.optimize === 'object');
  /* opt.verdict asks only whether the part bends without a hit or an error (safe ranges and Where next ask that for
   hundreds of parts): the result has the same hits and errors as a full plan, and no moves, distances or warnings. */
  function* verdict(job, dirs, res) {
    const free = res.errors.length ? null : yield* bendsFreely(job, dirs);
    if (free) return verdictOf(res, free);
    const { best } = yield* shiftIfHit(job, function* () {
      return { best: yield* planEachDirection(job, dirs, 1) };
    });
    return verdictOf(res, best);
  }
  function verdictOf(res, run) {
    res.errors = res.errors.concat(run.errors);
    res.ok = !run.coll && !res.errors.length;
    return Object.assign(res, {
      coll: run.coll,
      warn: null,
      minC: null,
      minAt: null,
      rev: run.rev,
    });
  }
  /* Moves run one after the other are enough to tell that a part bends: a coordinated move that hits is never kept, so
   when none of the separate moves hits, the plan has no hit. The pass from the first end that works, or null: then the
   plan is worked out the usual way, because running moves together may still avoid a hit. */
  function* bendsFreely(job, dirs) {
    job.light = true;
    job.spare = true;
    try {
      for (let k = 0; k < dirs.length; k++) {
        const run = yield* planDir(
          job,
          pointsFor(job, dirs[k]),
          dirs[k],
          k / dirs.length,
          1 / dirs.length,
        );
        if (!run.cut && !run.coll && !run.errors.length && run.moves.length < 1000) return run;
      }
    } finally {
      job.light = false;
      job.spare = false;
    }
    return null;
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
    takeBest(res, best, job.P);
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
      !cutsCritical(job, best.rev) ||
      cutsCritical(job, !best.rev) ||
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
        (sd.why === 'proven' && !r.coll && !r.errors.length && fullScore(job, r) <= state.cs + 1e-6)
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
  function takeBest(res, best, P) {
    const pre = { errors: res.errors.slice(), warnings: res.warnings.slice() };
    Object.assign(res, best);
    res.errors = pre.errors.concat(best.errors.filter((e) => !pre.errors.includes(e)));
    later(res, 'warnings', () => moveWarnings(P, best).concat(pre.warnings));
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
  /* one greedy pass from one end: the CAM geometry, the part's own errors, the moves (runPlan) */
  function* planDir(job, P0s, rev, p0, pw) {
    const { T, P, opt } = job;
    const Pts = expandSteps(P0s, T, P),
      G = camGeometry(Pts, T);
    const { dn, ndb } = designNumbers(Pts);
    G.Rc = T.Rc;
    const nb = G.n - 2,
      errs = geometryErrors(G, Pts, P0s, T, P);
    const ov = (opt.overrides || {})[rev ? 'rev' : 'fwd'] || {};
    const geo = { G, Pts, nb, ov, dn, ndb },
      first = yield* runPlan(job, geo, firstTurn(job, geo), p0, pw),
      run = mayTurnHead(job, geo, first) ? yield* turnHead(job, geo, first, p0, pw) : first;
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
  /* How far the wire is turned when it goes in (rho, °). Usually so that the first bend is made with the head at 0°;
   opt.rho asks for more or less than that (Find a better plan tries it). */
  const usualTurn = ({ G, nb }) => (nb > 0 ? -G.a[1] : 0);
  function firstTurn({ P, opt, force }, geo) {
    if (force && force.rho != null) return force.rho;
    return turnWithinTravel(planesOf(P, geo), P.rotLimit, usualTurn(geo) + (+opt.rho || 0));
  }
  /* the bends that choose a head angle: their planes and sides (later steps of a curve stay at the first step's angle) */
  function planesOf(P, { G, Pts, nb, ov }) {
    const bends = [];
    for (let i = 1; i <= nb; i++)
      if (!Pts.step[i] || Pts.step[i].k === 1)
        bends.push({ plane: G.a[i], sides: bendSides(P.bidir, ov[Pts.idx[i]]) });
    return bends;
  }
  /* The wire touches, or nearly touches, a part of the machine that doesn't turn with the head: with the wire turned
   some other way at the start it may not. When the head's travel is what turned it, that also decides which way round
   the head goes between bends, so then every problem is worth another try. */
  function mayTurnHead({ P, opt, force, light }, geo, first) {
    if (opt.rho != null || light || (force && force.keys)) return false;
    if (first.rho !== usualTurn(geo)) return hasTrouble(first.out);
    return first.out.moves.some((m) => m.res.nearFixed(P.margin));
  }
  function* turnHead(job, geo, first, p0, pw) {
    const least = first.out.errors.length,
      bends = planesOf(job.P, geo),
      tried = [first.rho];
    let best = first;
    for (const by of [180, 90, -90]) {
      const rho = turnWithinTravel(bends, job.P.rotLimit, usualTurn(geo) + by);
      if (tried.some((other) => Math.abs(wrap180(rho - other)) < 1e-6)) continue;
      tried.push(rho);
      const run = yield* runPlan(job, geo, rho, p0, pw);
      if (scoresBelow(run.out, best.out, !job.opt.verdict)) best = run;
      if (!run.coll && !run.warn && run.out.errors.length <= least) break;
    }
    return best;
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
  /* What the part's geometry alone rules out: more wire than a rod, and bends that overlap. A curve made in steps takes up
     its drawn arc: the steps still fit when the arc is a little too long for the straight, but another part comes out. */
  function geometryErrors(G, Pts, P0s, T, P) {
    const errs = [],
      curves = new Set(Pts.info.map((q) => q.pt).concat(Pts.unfit)),
      takes = P0s.map((_, i) => tangentLength(P0s, i, curves.has(P0s.idx[i]) ? P0s.rad[i] : T.Rc));
    if (G.U > P.maxStock + 1e-6)
      errs.push({
        msg: `The part needs ${fx(G.U, 1)} mm of wire, more than the ${fx(P.maxStock)} mm rod length.`,
      });
    for (let k = 0; k < P0s.length - 1; k++) {
      const [from, to] = [P0s.idx[k], P0s.idx[k + 1]],
        over = takes[k] + takes[k + 1] - len(sub(P0s[k + 1], P0s[k]));
      if (over <= TOUCHING) continue;
      const curve = curves.has(from) || curves.has(to);
      errs.push({
        bend: Pts.idx.lastIndexOf(from),
        msg: `Segment ${Math.min(from, to)}–${Math.max(from, to)}: ${curve ? '' : `with the machine's bend radius (R ${fx(T.Rc)}) `}the bends at each end overlap by ${fx(over)} mm.`,
      });
    }
    return errs;
  }
  /* A plan keeps the wire as it is at every bend, so its time and its memory grow with the bends (a curve counts every
     step) times the wire. This many bends times mm of wire take about two minutes and 2 GB: a spring of 50 turns, 15 mm
     wide, which is all of a 2.5 m rod. Much more would close the app. */
  const MOST_WORK = 4.5e6;
  /* what is wrong with a part that is more than this, else null */
  function tooMuch({ base, T, P }) {
    const Pts = expandSteps(base, T, P),
      G = camGeometry(Pts, T),
      nb = G.n - 2;
    if (!(nb * G.U > MOST_WORK)) return null;
    return geometryErrors(G, Pts, base, T, P).concat({
      msg: `The part takes ${nb} bends (a curve counts every step) and ${fx(G.U, 0)} mm of wire: too much to check in one piece. Make it shorter, or give curves a larger arc tolerance (Program › Tooling).`,
    });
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
    if (run.out.split) job.mayShift = true;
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
        minC: Infinity,
        minAt: null,
        coll: 0,
        warn: 0,
        split: false,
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
    };
  }
  /* PREFIX: the machine and wire at the start of bend i depend only on the bends before it (the rest of the part is
   still behind the nozzle). The state there is cached under a key made of the settings and those bends; a later plan
   of the same part with a change further on (safe ranges, the geometry helper, edits) starts from there. A forced
   choice (the whole-part search) only shapes its own bend, so each bend's forced side and key go into the key at that
   bend: the search's candidates then share the bends before the one they change. The part's bend count goes in too,
   because every bend record carries it. A plan with spare candidates (shiftIfHit) shares the states up to the first bend
   that needs them; from there on the two go their own ways (out.split). */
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
        pt = Pts.idx[j],
        next = G.e[j + 1] - G.e[j];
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
          (st ? next : Math.min(next, liftDrift(0, job.P))).toFixed(6) +
          '|' +
          forcedAt(j),
      );
    }
    return pk;
  }
  const ownKey = (job, key) => key + (job.spare ? '|spare' : '|usual');
  /* start from the latest cached bend of this part, if any */
  function restorePrefix(job, geo, rho, run) {
    const pk = prefixKeys(job, geo, rho);
    run.pk = pk;
    for (let j = geo.nb; j >= 2; j--) {
      const key = [ownKey(job, pk[j]), pk[j]].find((k) => PREFIX.has(k)),
        c = PREFIX.get(key);
      if (c) {
        run.S = c.S;
        run.prevBend = c.prevBend;
        run.carry = c.carry.slice();
        run.out = copyOut(c.out);
        PREFIX.delete(key);
        PREFIX.set(key, c);
        run.i0 = j;
        PREFIX.hits = (PREFIX.hits || 0) + 1;
        break;
      }
    }
  }
  /* cache the state at the start of bend i (not for the first bend planned in this pass) */
  function savePrefix(job, run, i) {
    const key = run.out.split ? ownKey(job, run.pk[i]) : run.pk[i];
    if (!job.pcOn || i <= run.i0 || !run.pk[i] || PREFIX.has(key)) return;
    PREFIX.set(key, {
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
    const { ctx } = job,
      i = step.i;
    const b = bendFacts(job, geo, i);
    const pre = feedToBend(job, run, b.X);
    const keep = keepPins(job, geo, run, i);
    if (!leftOut(run, b)) reachErrors(job, geo, run, b);
    const cands = candidates(job, geo, run, b, step.rho),
      firstStep = !(b.step && b.step.k > 1 && run.prevBend),
      spares = firstStep ? forceChoice(job, b, cands) : [];
    const bc = { job, run, b, cands, spares, keep, at: step.at };
    let pick = yield* choose(bc, run.S, keep.up);
    /* pins kept up didn't work out: lower them after the feed and do this step the plain way */
    if (pick && pick.hit && (run.S.Y > 1e-9 || keep.up))
      pick = yield* pinsDownRetry(bc, run, pre, pick);
    if (!pick) return noAngle(job, run, b, pre);
    if (pick.rivals && !job.light) pick = amongRivals(job, run, pre, pick);
    if (pick.rs.length < pick.seq.length || pick.rs.some((r) => r.partial))
      pick.rs = pick.seq.map((m) => simMove(m, ctx));
    pick.tried = pick.rs;
    joinMoves(job, run, pre, pick);
    takePick(job, run, b, pre, pick, firstStep);
    if (job.light)
      return pick.hit || pre.some((x) => x[1].hit) ? cutHere(run) : afterError(job, run, b);
    if (!job.opt.stopAtHit || !pick.hit) return 'next';
    flushCarry(run, i);
    return cutHere(run);
  }
  /* the moves up to the bend, with those that waited for it: run together where that clears */
  function joinMoves(job, run, pre, pick) {
    if (job.P.combine !== false && !job.light) combineMoves(job, run, pre, pick);
    else {
      pre.unshift(...run.carry);
      run.carry = [];
    }
  }
  /* the pass ends here, without the rest of the part */
  function cutHere(run) {
    run.out.cut = true;
    return 'stop';
  }
  /* an error ends the pass that only asks whether the part bends (bendsFreely) */
  const afterError = (job, run, b) => (job.light && b.errors.length ? cutHere(run) : 'next');
  /* no head angle works for bend b: it goes in without moves of its own. A curve made in steps says so once. */
  function noAngle(job, run, b, pre) {
    flushCarry(run, b.i - 1);
    pre.forEach(([m, r]) => pushMove(run, m, r, b.i));
    if (!b.step || b.step.k === 1)
      b.errors.push(`${designBend(b)}: no head angle within ±${job.P.rotLimit}°.`);
    recordBend(run, b);
    return afterError(job, run, b);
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
  /* how far the wire is fed for bend i, or for the cut after the last one */
  const feedTo = ({ P, T }, { G, nb }, i) => (i > nb ? G.U + (+P.cutAllow || 0) : G.e[i] - T.rn);
  /* the bend record before its moves are chosen: angle, springback, disc command, feed position */
  function bendFacts(job, geo, i) {
    const { T, corr } = job,
      { G, Pts, dn, ndb } = geo;
    const st = Pts.step[i],
      pt = Pts.idx[i],
      rawCr = Number(corr[pt]),
      cr = (Number.isFinite(rawCr) ? Math.max(-60, Math.min(60, rawCr)) : 0) / (st ? st.N : 1);
    const th = G.th[i] / DEG,
      sbv = (th * T.sb.k) / 100 + T.sb.c;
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
      zlong: zc /* stays: the disc's travel with a long leg, which springback learns from */,
      X: feedTo(job, geo, i),
      shift: false,
      s: 1,
      A: 0,
      errors: [],
      min: Infinity,
    };
    if (th > 179) bend.errors.push(`${bendName(bend)} folds the wire back on itself.`);
    return bend;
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
        const ld = mvLift(run.S, run.yLow, ctx, Xi);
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
  /* The pins after this step: they stay up when the next one carries on the same curve (no lift down and up between
   steps). Otherwise how far they go down, and where the wire is fed next. */
  function keepPins(job, geo, run, i) {
    const { T, P } = job,
      { G, Pts, nb } = geo;
    const st = Pts.step[i],
      nxS = Pts.step[i + 1],
      same =
        !!st &&
        i < nb &&
        !!nxS &&
        (nxS.k > 1 || (st.k === st.N && nxS.k === 1 && G.e[i + 1] - G.e[i] < T.pinX));
    return {
      up: P.stepKeepUp !== false && same,
      down: same ? run.yLow : 0,
      next: feedTo(job, geo, i + 1),
    };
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
    } else if (pusherCross(S.W, S.A, T, P) == null) b.errors.push(noReachMsg(b, P));
    const lim = P.allowShift ? T.shift : T.direct;
    if (zc > lim + 1e-6)
      b.errors.push(
        `${nm}: ${fx(th, 1)}° needs ${fx(zc, 1)}° at the disc (springback and lost motion included), more than the ${fx(lim, 1)}° the pins can reach.`,
      );
  }
  /* a later step of a curve whose first step has no head angle: the whole curve is left out */
  const leftOut = ({ prevBend }, b) =>
    !!b.step && b.step.k > 1 && !(prevBend && prevBend.i === b.i - 1);
  /* candidates: bend side, head angle wrap, pin order, pin shift, cheapest first. Later steps of a curve repeat the
   first step's choice. */
  function candidates(job, geo, run, b, rho) {
    const { T, P } = job,
      { G, ov } = geo,
      { prevBend } = run,
      { step: st, zcmd: zc, pt, i } = b;
    const cands = [];
    if (leftOut(run, b)) return cands;
    if (st && st.k > 1) {
      cands.push({ s: prevBend.s, A: prevBend.A, shift: false, order: 'down', cost: 0 });
      return cands;
    }
    const shifts = !P.allowShift || st ? [{ shift: false }] : shiftOptions(zc, T.direct);
    for (const s of bendSides(P.bidir, ov[pt])) {
      const b0 = headAngle(G.a[i], rho, s);
      for (const w of [0, 360, -360]) {
        const A = b0 + w;
        if (!withinTravel(A, P.rotLimit)) continue;
        for (const { shift, spare = false } of shifts)
          for (const order of st ? ['down'] : ['down', 'up'])
            cands.push({
              s,
              A,
              shift,
              spare,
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
  /* pin shift: needed near the direct reach, tried as well a little below it. Farther below it is spare: only for a bend
   that hits the machine without it. */
  function shiftOptions(zc, direct) {
    if (zc > direct - 0.05) return [{ shift: true }];
    return [{ shift: false }, { shift: true, spare: zc <= direct - 5 }];
  }
  function candKey(c) {
    return `${c.s}|${+c.A.toFixed(3)}|${c.shift ? 1 : 0}|${c.order}`;
  }
  /* the whole-part search's forced side or candidate at this bend; the bend keeps the list of its choices (alts). Takes
   the spare candidates out of the list and returns them. */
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
    const spares = cands.filter((c) => c.spare),
      usual = cands.filter((c) => !c.spare);
    b.alts = usual.map(candKey);
    const fk = FORCE && FORCE.keys && FORCE.keys[i],
      forced = fk && cands.find((c) => candKey(c) === fk);
    cands.length = 0;
    cands.push(...(forced ? [forced] : usual));
    if (forced) b.forced = true;
    return forced ? [] : spares;
  }
  /* the moves of one candidate from state St: turn the head and set the disc, pins up (or pins up first, then turn),
   bend and release, pins down unless up stays true */
  function buildBend(bc, c, St, up) {
    const { job, b, keep } = bc,
      { T, P, ctx } = job,
      { step: st, theta: th, sb: sbv, corr: cr } = b;
    const seq = [];
    const addMove = (m) => {
      if (m.V >= 1e-9 || m.kind === 'bend') seq.push(m);
      St = m.end;
    };
    const gs = Math.max(0.3, T.gap);
    let lostB = T.lost,
      hold = null,
      zcB = b.zcmd,
      beside = null,
      noReach = false;
    /* the disc angle the pins come up at, with the head at A */
    const toFork = (A) => {
      if (st) {
        const al = pusherAlign(St.W, A, c.s, gs, T, P);
        noReach = !al.reach;
        lostB = al.lost;
        hold = al.reach
          ? pusherHold(St.W, th + sbv, { A, s: c.s, zp: al.zp, lost: al.lost }, T, P)
          : al.lost + th + sbv;
        zcB = Math.max(0.1, hold + cr);
        return al.zs;
      }
      const { s, shift } = c;
      beside = besideLeg(
        St.W,
        { A: c.A, rise: A, s, shift, theta: th, full: th + sbv, corr: cr },
        T,
        P,
      );
      if (beside) {
        zcB = beside.zcmd;
        lostB = beside.lost;
      }
      return (beside ? s * beside.ahead : 0) + (shift ? -s * 2 * P.pinAng : 0);
    };
    const dm = (z) => {
      const m = mvDisc(St, z, ctx);
      m.shift = c.shift;
      m.fork = !c.shift;
      return m;
    };
    if (c.order === 'down') {
      addMove(mvRot(St, c.A, ctx));
      const zs = toFork(c.A);
      if (St.Y > 1e-9) St = { ...St, forkLen: forkReach(St.W, c.A, T, P) };
      if (Math.abs(zs - St.Z) > 0.01) addMove(dm(zs));
      St = { ...St, forkLen: forkReach(St.W, St.A, T, P) };
      addMove(mvLift(St, P.lift, ctx));
    } else {
      const zs = toFork(St.A);
      if (Math.abs(zs - St.Z) > 0.01) addMove(dm(zs));
      St = { ...St, forkLen: forkReach(St.W, St.A, T, P) };
      addMove(mvLift(St, P.lift, ctx));
      addMove(mvRot(St, c.A, ctx));
    }
    const [bm, rm] = mvBend(
      St,
      { s: c.s, zcmd: zcB, theta: th, sb: sbv, lost: lostB, hold, beside },
      ctx,
    );
    if (P.dwell > 0) bm.dwell = P.dwell;
    addMove(bm);
    addMove(rm);
    if (!up) addMove(mvLift(St, keep.down, ctx, keep.next));
    return { seq, end: St, zc: zcB, lost: lostB, noReach };
  }
  /* the best candidate, or one of the spare ones when all others hit the machine and the pin shift may help */
  function* choose(bc, St, up) {
    const { job, run, cands, spares } = bc,
      hits = [],
      pick = yield* bestOf(bc, cands, { pick: null, hits }, St, up);
    if (!pick || !pick.into || !spares.length || !hits.some((c) => onlyDisc(c.into, job.ctx)))
      return pick;
    run.out.split = true;
    return job.spare ? yield* bestOf(bc, spares, { pick, hits }, St, up) : pick;
  }
  /* Is nothing but the bend disc, with its pins, in the way of the move that hits? With the pin shift the wire goes the
   same way, so it meets every other part of the machine again. */
  const DISC = 1,
    ALL_BUT_DISC = 14; // sim-clear.js: the groups lift, head and fixed
  const onlyDisc = (move, ctx) => keeps(move, ctx, 0, ALL_BUT_DISC) >= 0;
  /* The feed over the pins once they are down, if a pin is in the way there: the arm tilts, so the farther the disc is
   turned the less they go down, and thick wire touches them. */
  function feedOnto(S, { P, ctx }) {
    const feed = mvFeed({ ...S, forkLen: 0, bend: null }, S.X + 2 * P.pinR, ctx),
      clear = keeps(feed, ctx, 0, DISC);
    return clear > 0 || !onlyDisc(feed, ctx) || !simMove(feed, ctx, true).hit ? null : feed;
  }
  /* try the candidates in order (at most 24) and keep the best: no hit, then a later first hit, then more clearance;
   stop at the first that clears by the margin. pick is the best so far; those that hit go into hits. */
  function* bestOf(bc, cands, { pick, hits }, St, up) {
    const { job } = bc,
      { P, ctx } = job;
    for (let ci = 0; ci < cands.length && ci < 24; ci++) {
      const cand = tryCandidate(ctx, bc, cands[ci], ci < cands.length - 1, St, up);
      if (cand.into) hits.push(cand);
      if (job.opt.verdict && pick && cand.hit && pick.hit && cand.hitAt === pick.hitAt)
        (pick.rivals = pick.rivals || []).push(cand);
      else if (better(cand, pick, P.margin)) pick = cand;
      if (!cand.into && cand.rs.every((r) => r.clears(P.margin))) break;
      if (ci % 2 === 1) yield { progress: bc.at };
    }
    return pick;
  }
  /* one candidate's moves, simulated until the first hit (stop: only up to where it is). into: the move that hits,
   also the feed after them */
  function tryCandidate(ctx, bc, c, stop, St, up) {
    const { seq, end, zc: zcB, lost: lostB, noReach } = buildBend(bc, c, St, up),
      rs = [];
    for (const m of seq) {
      rs.push(simMove(m, ctx, stop));
      if (rs.at(-1).hit) break;
    }
    const hit = rs.at(-1).hit,
      into = hit ? seq[rs.length - 1] : up ? null : feedOnto(end, bc.job),
      hitAt = hit ? rs.length - 1 : Infinity;
    return { c, seq, rs, end, zc: zcB, lost: lostB, noReach, hit, hitAt, into };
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
      zcmd: pick.zc,
      lost: pick.lost,
    });
    noteTried(b, [...pick.tried, ...pre.map((x) => x[1])]);
    pick.seq.forEach((m, k) => pushMove(run, m, pick.rs[k], i));
    run.S = { ...pick.end, forkLen: pick.end.Y > 1e-9 ? pick.end.forkLen : 0, bend: null };
    run.prevBend = b;
    const zmax = discTravel([...pre, ...pick.seq.map((m) => [m])]);
    if (zmax > zLimit(P))
      b.errors.push(`${bendName(b)}: the disc would go to ${fx(zmax, 1)}°, past its travel.`);
    /* the head turned for this step (a coil's roll) and took the curve made so far out of the pins' reach */
    const nr = noReachMsg(b, P);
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
      nb = geo.nb,
      Xt = feedTo(job, geo, nb + 1);
    if (run.S.Y > 1e-9) {
      const ld = mvLift(run.S, 0, ctx, Xt);
      pushMove(run, ld, simMove(ld, ctx), nb + 1);
      run.S = { ...ld.end, forkLen: 0 };
    }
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
  /* each move's collision, close call or capped check in words */
  function moveWarnings(P, out) {
    const list = [];
    out.moves.forEach((m, k) => {
      const r = m.res;
      if (!r.hit && r.clears(P.margin) && !r.capped) return;
      const nm = r.prim ? partName(r.prim.n) : 'machine';
      if (r.min < 0) {
        list.push({
          move: k,
          bend: m.bend,
          lvl: 'err',
          msg: `${moveName(m, out)}: the wire hits the ${nm}.`,
        });
      } else if (r.min < P.margin) {
        list.push({
          move: k,
          bend: m.bend,
          lvl: 'warn',
          msg: `${moveName(m, out)}: only ${fx(r.min)} mm between the wire and the ${nm}.`,
        });
      }
      if (r.capped) {
        list.push({
          move: k,
          bend: m.bend,
          lvl: 'warn',
          msg: `${moveName(m, out)}: the collision check stopped after ${r.n} samples and did not check the end of this move. Watch it on the first part.`,
        });
      }
    });
    return list;
  }
  /* shape check: the simulated wire against the drawing, placed where it should hang; and the cycle time */
  function shapeCheck(job, geo, run, rho) {
    const out = run.out,
      S = run.S;
    if (out.cut) {
      out.shapeDev = 0;
      out.final = S;
      out.map = (q) => q;
      out.time = out.moves.reduce((a, m) => a + runTime(m), 0);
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
    out.time = out.moves.reduce((a, m) => a + runTime(m), 0);
  }
  /** Forgets the cached part states (another collision model was loaded). */
  function clearPrefix() {
    PREFIX.clear();
  }

  const API = { connect, planGen, clearPrefix };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimPlan = API;
})(typeof window !== 'undefined' ? window : globalThis);
