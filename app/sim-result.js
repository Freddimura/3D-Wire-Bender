/* Wire Bender planner (sim.js), part: how close the wire comes to the machine during a move. A result is worked out only
   as far as something asks for it, by the cheapest check that settles the question: one check of the whole move
   (sim-clear.js), the distances at its two ends, or the step by step simulation (sim-track.js). All of them agree with
   the simulation. Results are kept, so the same move is never checked twice.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { flatModel } = root.WBSimShapes || load('./sim-shapes.js');
  const { CAP, RUN, closestPoint, scan } = root.WBSimDistance || load('./sim-distance.js');
  const Track = root.WBSimTrack || load('./sim-track.js');
  const Clear = root.WBSimClear || load('./sim-clear.js');

  const LONG = 3500 /* mm: a move this long could reach the sample limit, so it is always simulated */,
    NO_MOVE = 1e-12 /* mm: a move shorter than this is looked at once */,
    SAMPLES_MAX = 40000,
    FREE_STEP = 1; // mm, when nothing limits the step

  /* ---------------- simulation ---------------- */
  /* the closest place the kernel just found, into a result */
  function keepSpot(r, c, F) {
    r.min = c;
    r.prim = RUN.shape >= 0 ? F.shapes[RUN.shape] : null;
    r.p = closestPoint();
  }
  /* the exact distance at one moment of a move */
  function distanceAt(m, ctx, t) {
    const r = { min: Infinity, prim: null, t, p: null },
      F = scan(m.at(t), ctx, null, null);
    keepSpot(r, RUN.best - ctx.T.wr, F);
    return r;
  }
  /**
   * Runs one move with conservative advancement: between samples nothing can move further than the clearance found, so no
   * contact is skipped (down to a 0.1 mm floor near contact).
   * @param {any} m the move
   * @param {any} ctx settings, tooling and machine model
   * @param {'end' | 'hit' | 'deepest'} upTo where to stop: at the end of the move, at the first hit, or at the deepest a
   *   hit can be
   */
  function simulate(m, ctx, upTo) {
    let t = 0,
      n = 0;
    const r = { min: Infinity, prim: null, t: 0, p: null, samples: [], hit: false },
      wr = ctx.T.wr,
      F = flatModel(ctx.M);
    if (m.V < NO_MOVE) {
      scan(m.end, ctx, null, null);
      const c = RUN.best - wr;
      keepSpot(r, c, F);
      r.samples.push([0, c]);
      r.hit = c < 0;
      r.n = 1;
      return r;
    }
    Track.start(m, ctx);
    for (;;) {
      Track.step(t);
      const c = RUN.best - wr;
      n++;
      r.samples.push([t, c]);
      if (c < r.min) {
        keepSpot(r, c, F);
        r.t = t;
      }
      if (c < 0) {
        r.hit = true;
        if (upTo === 'hit' || (upTo === 'deepest' && c <= -wr)) {
          r.partial = true;
          break;
        }
      }
      if (t >= 1) break;
      if (n > SAMPLES_MAX) {
        r.capped = true; // the rest of the move is not checked
        break;
      }
      const step = RUN.dt < Infinity ? RUN.dt : FREE_STEP / m.V;
      t = Math.min(1, t + Math.max(step, 1e-6));
    }
    r.n = n;
    return r;
  }

  /* ---------------- what is known about a move ---------------- */
  /* shared by every plan that meets the same move */
  class Core {
    constructor(m, ctx) {
      this.m = m;
      this.ctx = ctx;
      this.sure = -Infinity; // a clearance the quick check proved
      this.tried = Infinity; // it can't prove this much
      this.over = Infinity; // the simulation is sure to find less than this
      this.even = false; // the quick check could not tell
      this.full = null; // the simulated move
      this.first = null; // the same up to the first hit
      this.deep = null; // up to the deepest a hit can be
      this.ends = null; // the closer end of the move
      this.low = undefined; // the same when the move comes no closer on the way, else null
    }
  }
  /* A move's result as a plan sees it (stop: up to the first hit). Whether the move keeps some clearance (clears) is
     usually settled by one check of the whole move; its exact closest approach, where that is and the samples take more. */
  class Finding {
    constructor(core, stop) {
      this.core = core;
      this.stop = stop;
    }
    /* one check of the whole move: does it keep mm? false: no, or that can't be told */
    quick(mm) {
      const c = this.core;
      if (!(mm < c.tried && mm + c.ctx.T.wr < CAP && c.m.V < LONG)) return false;
      const r = Clear.keeps(c.m, c.ctx, mm);
      if (r > 0) {
        c.sure = mm;
        return true;
      }
      c.tried = mm;
      c.even = r === 0;
      if (Clear.HIT.seen) c.over = Math.min(c.over, mm > 0 && Clear.evenCloser(0) ? 0 : mm);
      return false;
    }
    /* the simulation up to the first hit (the whole move when there is none) */
    upToHit() {
      const c = this.core;
      if (c.first || (c.full && !c.full.hit)) return c.first || c.full;
      const r = simulate(c.m, c.ctx, 'hit');
      return r.partial ? (c.first = r) : (c.full = r);
    }
    /* the result as simulated: up to the first hit when the move was asked to stop there */
    exact() {
      const c = this.core;
      return this.stop ? this.upToHit() : c.full || (c.full = simulate(c.m, c.ctx, 'end'));
    }
    /** @param {number} mm @returns {boolean} the wire keeps at least mm from the machine */
    clears(mm) {
      const c = this.core;
      if (mm <= c.sure || mm <= -c.ctx.T.wr) return true;
      /* how deep a hit is depends on where the move stops */
      if (mm < 0 && (this.stop || c.deep)) return this.min >= mm;
      if (c.full) return c.full.min >= mm;
      if (mm >= c.over || (mm >= 0 && c.first)) return false;
      if (this.quick(mm)) return true;
      if (mm >= c.over) return false;
      if (mm >= 0 && c.even && this.low) return this.low.min >= mm;
      return (mm < 0 ? this.spot : this.upToHit()).min >= mm;
    }
    /* where the wire comes closest when that is at the start or at the end of the move: two exact distances and one check
       of what is in between. null when it is closer on the way, or when that can't be told. */
    get low() {
      const c = this.core;
      if (c.low === undefined) {
        const e = c.m.V < LONG && c.m.V >= NO_MOVE ? this.ends : null;
        c.low =
          e && e.min >= 0 && e.min + c.ctx.T.wr < CAP && Clear.between(c.m, c.ctx, e.min) > 0
            ? e
            : null;
      }
      return c.low;
    }
    get ends() {
      const c = this.core;
      if (!c.ends) {
        const a = distanceAt(c.m, c.ctx, 0),
          b = distanceAt(c.m, c.ctx, 1);
        c.ends = b.min < a.min ? b : a;
      }
      return c.ends;
    }
    /* the result as far as the closest place goes. The wire can't be deeper in a part than with its centre line, so the
       simulation of a hit needn't go on from there. */
    get spot() {
      const c = this.core;
      if (c.full || this.stop || c.m.V >= LONG)
        return (!c.full && !c.first && !(c.over <= 0) && this.low) || this.exact();
      if (c.deep) return c.deep;
      const low = c.first || c.over <= 0 ? null : this.low;
      if (low) return low;
      const r = simulate(c.m, c.ctx, 'deepest');
      if (r.partial) c.deep = r;
      else c.full = r;
      return r;
    }
    get hit() {
      const c = this.core;
      if (c.full) return c.full.hit;
      if (c.first || c.deep) return true;
      if (c.sure >= 0) return false;
      if (c.over <= 0) return true;
      /* whether it keeps the margin is asked next, so try that first */
      return !(this.quick(c.ctx.P.margin) || this.clears(0));
    }
    /* did it stop at a hit before its end? */
    get partial() {
      return this.stop && this.core.m.V >= NO_MOVE && this.hit;
    }
    get min() {
      return this.spot.min;
    }
    get prim() {
      return this.spot.prim;
    }
    get t() {
      return this.spot.t;
    }
    get p() {
      return this.spot.p;
    }
    get n() {
      return this.exact().n;
    }
    get samples() {
      return this.exact().samples;
    }
    get capped() {
      const c = this.core;
      return c.m.V >= LONG && !!this.exact().capped;
    }
    /* what is known, for a recorded plan: the simulated result, or null when only sure is */
    get known() {
      const c = this.core;
      return c.full || c.first ? this.exact() : null;
    }
    /* a row of a recorded plan that answers what was asked so far the same way */
    outline() {
      const { sure, over, low, deep } = this.core,
        at = low || deep,
        hit = over <= 0 || deep ? 1 : 0,
        cut = hit && this.stop && this.core.m.V >= NO_MOVE ? 1 : 0;
      if (at) return [at.min, at.t, at.p, hit, cut, 0, at.prim ? at.prim.id : -1, [], 0];
      return [
        sure > -Infinity ? sure : over < Infinity ? over - 1e-3 : 0,
        0,
        null,
        hit,
        cut,
        0,
        -1,
        [],
        0,
      ];
    }
    /* does the move come closer than mm to a part that doesn't turn with the head, there where it is closest? */
    nearFixed(mm) {
      const c = this.core;
      if (
        !this.capped &&
        (this.clears(mm) || (!c.full && c.m.V < LONG && Clear.keeps(c.m, c.ctx, mm, 8) > 0))
      )
        return false;
      const { prim } = this;
      return !!prim && prim.g === 'fixed';
    }
    settle() {
      return new Result(this.exact());
    }
  }
  /* a finished result: plain data, with the same questions */
  class Result {
    /**
     * @param {{min: number, prim: any, p: number[] | null, t: number, n?: number, samples: number[][], hit: boolean,
     *   partial?: boolean, capped?: boolean}} r
     */
    constructor(r) {
      this.min = r.min;
      this.prim = r.prim;
      this.p = r.p;
      this.t = r.t;
      this.n = r.n;
      this.samples = r.samples;
      this.hit = r.hit;
      this.partial = r.partial;
      this.capped = r.capped;
    }
    clears(mm) {
      return this.min >= mm;
    }
    nearFixed(mm) {
      return (this.capped || this.min < mm) && !!this.prim && this.prim.g === 'fixed';
    }
    settle() {
      return this;
    }
  }

  /* ---------------- results kept across plans ---------------- */
  /* The whole-part search plans the part again for every choice it tries, Program plans the part again after an edit
   elsewhere or for Find a better plan, and Design's checks plan nearly the same part over and over: all meet the same
   moves. A move's result depends only on the numbers it was built from (vel.made), the state it starts from and the plan's
   settings, wire, quick and machine (ctx.mkey), so each such move is checked once. A result without a contact is the same
   whether or not the move would stop at one. */
  /* a table with the most recent entries: half of them in `now`, the ones before in `before`, which goes when now is full */
  class Recent {
    constructor(max) {
      this.max = max / 2;
      this.clear();
    }
    clear() {
      this.size = 0;
      this.now = new Map();
      this.before = new Map();
    }
    /* the entry under this hash that `same` accepts, else null */
    get(hash, same) {
      for (let e = this.now.get(hash); e; e = e.next) if (same(e)) return e;
      for (let e = this.before.get(hash); e; e = e.next)
        if (same(e)) {
          const found = { ...e, next: null };
          this.add(hash, found);
          return found;
        }
      return null;
    }
    add(hash, e) {
      if (this.size >= this.max) {
        this.before = this.now;
        this.now = new Map();
        this.size = 0;
      }
      this.size += e.weight;
      e.next = this.now.get(hash) || null;
      this.now.set(hash, e);
    }
  }
  /* numbers as bits, so that equal means the very same number */
  const BITS = { room: new Float64Array(1 << 10), words: new Uint32Array(0) };
  BITS.words = new Uint32Array(BITS.room.buffer);
  function roomFor(n) {
    if (BITS.room.length >= n) return;
    const room = new Float64Array(2 * n);
    room.set(BITS.room);
    BITS.room = room;
    BITS.words = new Uint32Array(room.buffer);
  }
  /* a hash of the first n numbers */
  function hashOf(n) {
    const { words } = BITS;
    let h = n | 0;
    for (let i = 0; i < 2 * n; i++) {
      h = Math.imul(h ^ words[i], 0x5bd1e995);
      h ^= h >>> 15;
    }
    return h;
  }
  const sameBits = (bits, n) => {
    const { words } = BITS;
    if (bits.length !== 2 * n) return false;
    for (let i = 0; i < 2 * n; i++) if (bits[i] !== words[i]) return false;
    return true;
  };
  /* Wires by number: the same points and lengths get the same number. */
  const WIRES = new Recent(400000 /* points */),
    WIRE_NO = new WeakMap();
  let wires = 0;
  function wireNo(W) {
    const known = WIRE_NO.get(W);
    if (known !== undefined) return known;
    const { p, lam } = W,
      n = 4 * p.length;
    roomFor(n);
    const { room } = BITS;
    for (let i = 0, k = 0; i < p.length; i++) {
      const q = p[i];
      room[k++] = q[0];
      room[k++] = q[1];
      room[k++] = q[2];
      room[k++] = lam[i];
    }
    const hash = hashOf(n);
    let e = WIRES.get(hash, (x) => sameBits(x.bits, n));
    if (!e) {
      e = { bits: BITS.words.slice(0, 2 * n), no: ++wires, weight: p.length, next: null };
      WIRES.add(hash, e);
    }
    WIRE_NO.set(W, e.no);
    return e.no;
  }
  /* the settings a move is checked with, by number */
  const SETTINGS = new Map();
  let settings = 0;
  function settingsNo(key) {
    let no = SETTINGS.get(key);
    if (no === undefined) {
      if (SETTINGS.size > 500) SETTINGS.clear();
      SETTINGS.set(key, (no = ++settings));
    }
    return no;
  }
  const MOVES = new Recent(4000);
  function coreOf(m, ctx) {
    const own = ctx.own || (ctx.own = { P: ctx.P, T: ctx.T, M: ctx.M, quick: ctx.quick }),
      { made, from: S } = m.vel;
    if (!made || !ctx.mkey) return new Core(m, own);
    const b = S.bend,
      wire = wireNo(S.W),
      bentFrom = b ? wireNo(b.B) : 0;
    roomFor(16 + made.length);
    const { room } = BITS;
    let n = 0;
    room[n++] = settingsNo(ctx.mkey);
    for (const v of made) room[n++] = v;
    room[n++] = S.X;
    room[n++] = S.Y;
    room[n++] = S.Z;
    room[n++] = S.A;
    room[n++] = S.arcEnd == null ? 0 : 1;
    room[n++] = S.arcEnd == null ? 0 : S.arcEnd;
    room[n++] = S.forkLen;
    room[n++] = b ? b.s : 0;
    room[n++] = b ? b.al : 0;
    room[n++] = b && b.pins ? 1 : 0;
    room[n++] = bentFrom;
    room[n++] = wire;
    const hash = hashOf(n);
    let e = MOVES.get(hash, (x) => sameBits(x.bits, n));
    if (!e) {
      e = { bits: BITS.words.slice(0, 2 * n), core: new Core(m, own), weight: 1, next: null };
      MOVES.add(hash, e);
    }
    return e.core;
  }

  /** Forgets the kept results (another collision model was loaded). */
  function forget() {
    MOVES.clear();
  }

  /* ---------------- record and replay ---------------- */
  /* A worker records every result in call order; the page plans the same part with those results (no collision maths), so
   the planner takes exactly the same path and the page gets the full plan. */
  /**
   * The result of a move, as far as it is asked for.
   * @param {any} m the move
   * @param {any} ctx settings, tooling, machine model, and the results to record (rec) or to use (replay)
   * @param {boolean} [stopOnHit] a hit ends the move
   * @returns {Finding | Result}
   */
  function simMove(m, ctx, stopOnHit) {
    if (ctx.replay) {
      const z = ctx.replay[ctx.ri++];
      if (!z) throw new Error('replay out of step');
      return new Result({
        min: z[0] >= 1e9 ? Infinity : z[0],
        t: z[1],
        p: z[2],
        hit: !!z[3],
        partial: !!z[4],
        n: z[5],
        prim: z[6] >= 0 ? ctx.M.prims[z[6]] : null,
        samples: z[7],
        capped: !!z[8],
      });
    }
    const r = new Finding(coreOf(m, ctx), !!stopOnHit);
    if (ctx.rec) ctx.rec.push(r);
    return r;
  }
  /* the recorded results as plain data: exact where the simulation ran, else the clearance that is certain */
  function traceOf(rec) {
    const q = (v) => Math.round(v * 1e4) / 1e4;
    return rec.map((f) => {
      const r = f instanceof Finding ? f.known : f;
      if (!r) return f.outline();
      const sm =
        r.samples.length > 160
          ? r.samples.filter(
              (x, i) => i % Math.ceil(r.samples.length / 160) === 0 || i === r.samples.length - 1,
            )
          : r.samples;
      return [
        isFinite(r.min) ? r.min : 1e9,
        r.t,
        r.p ? r.p.map(q) : null,
        r.hit ? 1 : 0,
        r.partial ? 1 : 0,
        r.n,
        r.prim ? r.prim.id : -1,
        sm.map((x) => [q(x[0]), q(x[1])]),
        r.capped ? 1 : 0,
      ];
    });
  }

  const API = { simMove, traceOf, simulate, distanceAt, forget };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimResult = API;
})(typeof window !== 'undefined' ? window : globalThis);
