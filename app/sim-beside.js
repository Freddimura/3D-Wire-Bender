/* Wire Bender planner (sim.js), part: a plain bend with a short leg. How far the disc turns for a bend comes from a pin
   that pushes on a long straight leg. With a short leg the pins come near the wire past it too, the bend made before: the
   fork then starts a little to one side, the pin may touch that wire before the leg, or the other pin may run into it.
   Here is where the pins start and end, how the wire follows them, and the disc's travel that bends it as drawn.
   No DOM; also runs in Node and in the planning worker. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { clamp, DEG } = root.WBSimVector || load('./sim-vector.js');
  const { forkOn, legAngle } = root.WBSimKinematics || load('./sim-kinematics.js');
  const { exactCyl, RUN } = root.WBSimDistance || load('./sim-distance.js');

  const ROOMY = 1 /* mm: no pin comes nearer than this to wire farther out than the pins get on the leg */,
    PRESS = 0.095 /* mm: a pin may press on the wire this much (the collision check allows 0.1) */,
    LOOKS = 100 /* at a pin on its way, at most */,
    STEP = 1 /* deg of the leg: how the wire follows a pin that meets the wire past the leg is worked out this often */,
    BOW = 0.02 /* mm: a pin's way during such a step is longer than straight by no more than this */,
    MOST_TURN = 15 /* deg: the fork starts and ends no farther than this from the middle */,
    LEAP = 5 /* times as fast as the disc: the leg turns no faster than that */,
    TINY = 1e-3 /* mm: so near a limit a closer look is given up */,
    SAME = 1e-6; // mm

  /* Angles (deg) are seen from the bend: 0 along the feed, + the way it bends. The fork's angle is 0 when the straight
     wire is in its middle; the pushing pin is pinAng behind it and the other pin pinAng ahead, or after a pin shift
     3 x pinAng behind. */

  /* ---------------- the wire past the leg ---------------- */
  /* its points in the head's frame (x along the feed, across, up), and which of its pieces the pins can reach */
  const PAST = { q: new Float64Array(3 << 8), near: new Int32Array(1 << 8), n: 0, s: 1 };
  const isStraight = (p) => Math.abs(p[1]) < 1e-7 && Math.abs(p[2]) < 1e-7;
  function legEnd({ p }) {
    let i = 0;
    while (i < p.length - 1 && isStraight(p[i + 1])) i++;
    return i;
  }
  /* how far out along the feed the wire past the leg begins: a sharp hook comes back beyond the end of the leg */
  function nearestPast({ p }, from) {
    let x = p[from][0];
    for (let i = from + 1; i < p.length; i++) if (p[i][0] < x) x = p[i][0];
    return x;
  }
  /* takes in the wire from point `from` on, seen with the head at A: what comes closer than `room` to where a pin can be */
  function takeWire({ p }, from, { A, s, full }, room, T, P) {
    const ca = Math.cos(A * DEG),
      sa = Math.sin(A * DEG),
      side = room + T.wr,
      far = P.pinR + T.hr + side + 2 * T.rn + T.Rc * (2 + full * DEG);
    if (PAST.near.length < p.length) {
      PAST.q = new Float64Array(6 * p.length);
      PAST.near = new Int32Array(2 * p.length);
    }
    const { q, near } = PAST;
    PAST.n = 0;
    PAST.s = s;
    for (let i = from; i < p.length; i++) {
      const [x, y, z] = p[i],
        j = 3 * (i - from);
      q[j] = x;
      q[j + 1] = y * ca + z * sa;
      q[j + 2] = z * ca - y * sa;
      if (i === from) continue;
      if (Math.min(q[j - 1], q[j + 2]) > P.pinTop + side) continue;
      if (Math.max(q[j - 1], q[j + 2]) < P.discTop - side) continue;
      if (fromAxis(q, j - 3) < far) near[PAST.n++] = i - from - 1;
    }
  }
  /* how near the disc's axis the piece from the point at j comes, seen from above */
  function fromAxis(q, j) {
    const ux = q[j + 3] - q[j],
      uy = q[j + 4] - q[j + 1],
      l2 = ux * ux + uy * uy,
      t = l2 ? clamp(-(q[j] * ux + q[j + 1] * uy) / l2, 0, 1) : 0;
    return Math.hypot(q[j] + ux * t, q[j + 1] + uy * t);
  }

  /* ---------------- a pin beside the wire ---------------- */
  const PIN = { x: 0.5, h: 0.5 },
    ROUND = new Float64Array(5); // the pin as sim-distance.js takes a cylinder
  /* The pin at angle phi, seen from the wire as it was before the bend, once that is bent by al: the pin turned back about
     the centre of the bend. x along the leg, h to the side it bends to. */
  function seenFromWire(phi, al, T, P) {
    const a = al * DEG,
      c = Math.cos(a),
      sn = Math.sin(a),
      dx = P.pinR * Math.cos(phi * DEG) + T.rn,
      dh = P.pinR * Math.sin(phi * DEG) - T.Rc;
    PIN.x = T.Rc * a - T.rn + dx * c + dh * sn;
    PIN.h = T.Rc - dx * sn + dh * c;
  }
  /* from the pin seen last to the wire past the leg (mm, negative: in it) */
  function gapPast(T, P) {
    ROUND[0] = PIN.x;
    ROUND[1] = PAST.s * PIN.h;
    ROUND[2] = T.hr;
    ROUND[3] = P.discTop;
    ROUND[4] = P.pinTop;
    let least = Infinity;
    for (let k = 0; k < PAST.n; k++) {
      exactCyl(PAST.q, PAST.near[k], 2, ROUND, 0);
      if (RUN.d < least) least = RUN.d;
    }
    return least - T.wr;
  }
  /* from the pin seen last to the leg (mm) */
  const gapLeg = (T) => Math.abs(PIN.h) - T.hr - T.wr;
  /* the pushing pin's angle where it touches a leg bent by al from behind */
  function touching(al, T, P) {
    const a = al * DEG,
      h = T.rn * Math.sin(a) + T.Rc * Math.cos(a) - T.Rc - T.hr - T.wr;
    return al + Math.asin(clamp(h / P.pinR, -1, 1)) / DEG;
  }
  /* the pins' gaps with the fork at angle `fork` and the wire bent by al: [pushing pin, other pin], each to the wire past
     the leg only (past) or to the leg as well */
  function gaps(fork, al, { shift }, T, P, past) {
    return [-P.pinAng, shift ? -3 * P.pinAng : P.pinAng].map((pin) => {
      seenFromWire(fork + pin, al, T, P);
      const beyond = gapPast(T, P);
      return past ? beyond : Math.min(beyond, gapLeg(T));
    });
  }

  /* ---------------- where the fork starts and ends ---------------- */
  /* The fork's angle at which both pins are equally far from the wire bent by al. `middle`: the angle for a long leg. */
  function roomiest(middle, al, bend, T, P) {
    const least = Math.min(...gaps(middle, al, bend, T, P, true));
    seenFromWire(middle - P.pinAng, al, T, P);
    const usual = gapLeg(T);
    if (least >= usual - SAME) return middle;
    if (bend.shift) return fartherBack(middle, al, bend, usual, T, P);
    /* more than 0 when the fork can go on */
    const room = (fork) => {
      const [push, other] = gaps(fork, al, bend, T, P, false);
      return push - other;
    };
    const back = middle - MOST_TURN,
      on = middle + MOST_TURN,
      a = room(back),
      b = room(on);
    return a > 0 && b < 0 ? zeroOf(room, back, a, on, b) : middle;
  }
  /* After a pin shift no pin is ahead of the leg, so the fork can go farther back: to the first place where both pins are
     as far from the wire past the leg as the pushing pin usually is from the leg, or else to where they have most room. */
  function fartherBack(middle, al, bend, usual, T, P) {
    const spare = (fork) => Math.min(...gaps(fork, al, bend, T, P, true)) - usual;
    let best = middle,
      most = spare(middle);
    for (let fork = middle, now = most, k = 0; k < MOST_TURN; k++) {
      const next = fork - 1,
        there = spare(next);
      if (there >= 0) return zeroOf(spare, next, there, fork, now);
      if (there > most) [best, most] = [next, there];
      [fork, now] = [next, there];
    }
    return best;
  }
  /* where a value that is a > 0 at `from` and b < 0 at `to` gets to 0, or a hair before */
  function zeroOf(value, from, a, to, b) {
    for (let k = 0; k < 40 && to - from > 1e-9; k++) {
      const m = k % 3 === 2 ? (from + to) / 2 : from + ((to - from) * a) / (a - b),
        v = value(m);
      if (Math.abs(v) < SAME / 100) return m;
      if (v > 0) [from, a] = [m, v];
      else [to, b] = [m, v];
    }
    return from;
  }

  /* ---------------- the bend ---------------- */
  /* how far out along the wire the pins come while the leg is bent by up to `full` */
  function farthestOut({ full, shift }, T, P) {
    let most = 0;
    for (let k = 0; k <= 6; k++) {
      const al = (full * k) / 6,
        phi = touching(al, T, P);
      for (const pin of shift ? [phi] : [phi, phi + 2 * P.pinAng]) {
        seenFromWire(pin, al, T, P);
        most = Math.max(most, PIN.x);
      }
    }
    return most;
  }
  /* How far a pin can move against the wire at most while the leg turns by a radian (mm), up to the angle al. The pushing pin
     slides along the leg, because they turn about different centres; the fork turns against the leg, so the other pin moves
     a little more. */
  function slide(al, isOther, T, P) {
    const e = Math.hypot(T.rn, T.Rc),
      sin = (e + T.Rc + T.hr + T.wr) / P.pinR,
      cos = Math.sqrt(1 - sin * sin);
    if (!(sin < 1)) return Infinity;
    return (
      T.Rc * (1 - Math.cos(al * DEG)) +
      T.rn +
      (e * sin) / cos +
      (isOther ? (2 * Math.sin(P.pinAng * DEG) * e) / cos : 0)
    );
  }
  /* Does a pin stay `least` mm from the wire past the leg on its way (u from 0 to 1, `long` mm at most)? What is farther
     away than it can go until then can't come too close. */
  function keepsAlong(gapAt, long, least) {
    let u = 0;
    for (let k = 0; k < LOOKS; k++) {
      const spare = gapAt(u) - least;
      if (spare >= long * (1 - u)) return true;
      if (!(spare > TINY)) return false;
      u += spare / long;
    }
    return false;
  }
  /* Do both pins stay `least` mm from it (less than 0: at most so deep in it) from the start of the bend to the end of its
     release? The fork goes from `start` to where the leg is bent to `most`, and back to `end`. */
  function staysClear(least, { start, end, most, path }, { theta, shift }, T, P) {
    const on = P.pinAng,
      pins = [-on, shift ? -3 * on : on],
      forkFor = (al) => (path ? forkAlong(path, al) : touching(al, T, P) + on);
    const gapAt = (pin, fork, al) => {
      seenFromWire(fork + pin, al, T, P);
      return gapPast(T, P);
    };
    const turns = (pin, from, to, al) =>
      keepsAlong(
        (u) => gapAt(pin, from + (to - from) * u, al),
        P.pinR * DEG * Math.abs(to - from),
        least,
      );
    const bends = (pin) =>
      path
        ? pin === pins[0]
          ? path.into <= -least
          : keepsPath(pin, path, least, T, P)
        : keepsAlong(
            (u) => gapAt(pin, forkFor(most * u), most * u),
            slide(most, pin !== pins[0], T, P) * most * DEG,
            least,
          );
    return pins.every(
      (pin) =>
        turns(pin, start, forkFor(0), 0) && bends(pin) && turns(pin, forkFor(theta), end, theta),
    );
  }
  /* The same for the other pin while the pushing pin follows a path. The leg then goes ahead of the fork, so it may meet
     this pin too. */
  function keepsPath(pin, { at, al }, least, T, P) {
    let spare = -Infinity,
      seen = 0,
      way = 0;
    const look = (k) => {
      seenFromWire(at[k] + pin, al[k], T, P);
      seen = k;
      way = 0;
      spare = Math.min(gapPast(T, P), gapLeg(T)) - least;
      return spare;
    };
    if (look(0) < 0) return false;
    let { x, h } = PIN;
    for (let k = 1; k < at.length; k++) {
      seenFromWire(at[k] + pin, al[k], T, P);
      const step = Math.hypot(PIN.x - x, PIN.h - h) + BOW;
      [x, h] = [PIN.x, PIN.h];
      if (way + step <= spare) {
        way += step;
        continue;
      }
      const before = seen < k - 1 ? look(k - 1) : spare;
      if (before < 0 || look(k) < 0 || before + spare < step) return false;
    }
    return true;
  }

  /* The leg's angle (al) for the fork's (at) when the pushing pin meets the wire past the leg as well: where it first touches
     the wire bent by each of these angles, on its way from `start`. Goes on past `full` until the fork is at `upTo`. into:
     how deep the pin is in the wire at most, where that doesn't give way. null: the pin only ever touches the leg. */
  function followPast(start, upTo, bend, T, P) {
    const { full } = bend,
      on = P.pinAng,
      parts = Math.ceil(full / STEP),
      least = full / parts / LEAP,
      at = [],
      al = [];
    let last = start,
      met = false,
      into = 0;
    for (let k = 0; k <= parts || (last < upTo && k < 2 * parts + 60); k++) {
      const angle = (full * k) / parts,
        long = Math.max(touching(angle, T, P) + on, last);
      const gap = (fork) => {
        seenFromWire(fork - on, angle, T, P);
        return gapPast(T, P);
      };
      const now = gap(last);
      let fork = long;
      if (now > -SAME) fork = firstTouch(gap, last, now, long, P);
      else into = Math.max(into, -gap(long));
      if (fork < long) met = true;
      if (k) fork = Math.max(fork, last + least);
      at.push(fork);
      al.push(angle);
      last = fork;
    }
    return met ? { at, al, holds: at[parts], lead: steepest(at, al), into } : null;
  }
  /* the first place on a pin's way where it touches the wire past the leg, or the end of the way; now: its gap at `from` */
  function firstTouch(gap, from, now, to, P) {
    while (from < to) {
      const next = Math.min(to, from + Math.max(1, now / (P.pinR * DEG))),
        there = gap(next);
      if (there < -SAME) return zeroOf(gap, from, now, next, there);
      [from, now] = [next, there];
    }
    return to;
  }
  function steepest(at, al) {
    let most = 0;
    for (let k = 1; k < at.length; k++)
      most = Math.max(most, (al[k] - al[k - 1]) / (at[k] - at[k - 1]));
    return most;
  }
  /* the fork's angle that bends the leg to al */
  function forkAlong({ at, al }, angle) {
    const k = clamp(Math.floor(angle / al[1]), 0, at.length - 2);
    return at[k] + ((at[k + 1] - at[k]) * (angle - al[k])) / (al[k + 1] - al[k]);
  }
  /** The leg's angle with the fork at this angle, along a path from besideLeg(). */
  function legAlong({ at, al }, fork) {
    if (!(fork > at[0])) return 0;
    let a = 0,
      b = at.length - 1;
    if (fork >= at[b]) return al[b];
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (at[m] <= fork) a = m;
      else b = m;
    }
    return al[a] + ((al[b] - al[a]) * (fork - at[a])) / (at[b] - at[a]);
  }

  /**
   * @typedef {object} Beside what is different from a bend with a long leg
   * @property {number} ahead how far the fork starts ahead of the middle (deg, the way it bends)
   * @property {number} zcmd the disc's travel from there
   * @property {number} lost its travel until the pin touches the wire
   * @property {number} back its travel, from the start, where the release ends
   * @property {boolean} pins a pin may run into the wire past the leg: the collision check has to look at them
   * @property {{at: number[], al: number[], lead: number} | null} path the leg's angle for the fork's, when the pin pushes on
   *   the wire past the leg (lead: how much faster than the disc the leg turns, at most)
   */
  /**
   * A plain bend whose pins may come near the wire past the straight leg.
   * @param {{p: number[][], lam: number[]}} W the wire before the bend
   * @param {{A: number, rise: number, s: number, shift: boolean, theta: number, full: number, corr: number}} bend the head's
   *   angle, and the one at which the pins come up; the side; whether the pins are shifted; the bend angle without and with
   *   its springback; the bend's correction at the disc
   * @param {any} T tooling
   * @param {any} P machine profile
   * @returns {Beside | null} null: as with a long leg
   */
  function besideLeg(W, bend, T, P) {
    const from = legEnd(W),
      room = Math.max(ROOMY, T.gap),
      reach = T.hr + T.wr + room;
    if (nearestPast(W, from) > farthestOut(bend, T, P) + reach + ROOMY) return null;
    const ahead = startOf(W, from, bend, room, T, P);
    takeWire(W, from, bend, room, T, P);
    return strokeOf(ahead, bend, T, P);
  }
  /* How far ahead of the middle the fork starts, for the wire as it is when the pins come up. After a pin shift the pushing
     pin also stays clear of it once the head has turned. */
  function startOf(W, from, bend, room, T, P) {
    const { A, rise, shift } = bend,
      startAt = (angle) => {
        takeWire(W, from, { ...bend, A: angle }, room, T, P);
        return PAST.n ? roomiest(0, 0, bend, T, P) : 0;
      },
      up = startAt(rise);
    return shift && rise !== A ? Math.min(up, startAt(A)) : up;
  }
  function strokeOf(ahead, bend, T, P) {
    const { full, theta, corr } = bend,
      on = P.pinAng,
      middle = forkOn(theta, T, P),
      long = touching(full, T, P) + on,
      out = {
        ahead,
        zcmd: Math.max(0.1, long - ahead + corr),
        lost: touching(0, T, P) + on - ahead,
        back: middle - ahead,
        pins: false,
        path: null,
      };
    if (!PAST.n) return ahead ? out : null;
    /* pins that come up in the wire: nothing after that matters */
    if (Math.min(...gaps(ahead, 0, bend, T, P, true)) < -0.101) return { ...out, pins: true };
    const end = roomiest(middle, theta, bend, T, P),
      way = { start: ahead, end, most: full, path: null };
    if (corr > 0) way.most = legAngle(long + corr, T, P);
    out.back = end - ahead;
    if (!staysClear(0, way, bend, T, P)) {
      const path = followPast(ahead, long + corr, bend, T, P);
      if (path) {
        way.path = out.path = path;
        out.zcmd = Math.max(0.1, path.holds - ahead + corr);
        out.lost = path.at[0] - ahead;
      }
      out.pins = !staysClear(-PRESS, way, bend, T, P);
    }
    return ahead || out.path || out.pins || end !== middle ? out : null;
  }

  const API = { besideLeg, legAlong };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimBeside = API;
})(typeof window !== 'undefined' ? window : globalThis);
