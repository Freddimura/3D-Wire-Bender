/* Wire Bender: homing search for the point targets (CAD v3; no DOM; also runs in Node).
   Each homed axis has one small steel target read by an inductive sensor with a 0.3–0.5 mm gap (it switches within 1 mm):
     Y (pin lift): M6 screw head on the Igus nut block pointing down at an M8 sensor; it switches about 0.5 mm above
       Y0 and stays on below. The nut block lands on a hard stop at Y0, so the Y search uses short, slow steps.
     Z (bend disc, ±155°): M3 screw head in the disc rim, radial sensor; on about ±3–5° around Z0 (once per turn).
     A (head, ±180° cable sweep set in the app): one screw head that turns with the head; on once per
       turn, so A0 is the only trigger within the sweep. On v5 it is an M12 sensor (LJ12A3-4) in the front plate
       facing a screw head in head plate HD-01, 111.8 mm from the head's axis (measured in the v5 model): estimated
       to be on for 5–8° in total, 11° at the very most, less with a wider gap.
   A point target can only be found by moving toward it, so before $H the app finds each target itself with short,
   bounded jogs: Y down first (pins away from the wire), then Z and A toward their target from the saved position.
   It then backs each axis just off the + side of its target, so $H (homing toward −, $23=14) only has a few
   degrees to go; $131–$133 keep GRBL's own seek short in case a sensor fails in between.
   Positions here are relative to the home point (machine position after the last $H), so 0 = at the target.
   run(io, opt) talks to the board only through io, which makes it testable against the GRBL simulator:
     io.jog(axis, delta, feed) → Promise<bool>  relative jog, resolves once the board is idle again
     io.pins()                 → Promise<string> fresh Pn: field
     io.home()                 → Promise<bool>   $H, resolves when homing ended
     io.blocked()              → string          interlock reason ('' = fine), checked before every move
     io.ask(axes)              → Promise<bool>   the position of these axes is unknown: the user brings them
                                                 within opt.near of their target by eye (false = cancel)
     io.say(text)              progress line
   opt.last = {Z: v|null, A: v|null}: saved positions relative to the home point (null = unknown). */
(function (root) {
  'use strict';
  /* step must stay below half the narrowest trigger zone, so a step can never jump over the target.
     far: from a known position, longer steps as long as the target is still more than margin away */
  const AXES = {
    Y: { unit: 'mm', step: 0.25, F: 150, search: 14, clear: 6, extra: 1 }, // ≤ half the 0.5 mm from trigger to hard stop
    Z: { unit: '°', step: 2, F: 900, margin: 15, clear: 30, extra: 3, travel: 155 },
    A: { unit: '°', step: 1, far: 4, F: 1800, margin: 15, clear: 40, extra: 3, travel: 180 },
  };
  const NEAR = 30; // an unknown axis is brought this close to its target by eye
  const fx = (v) => String(Math.round(v * 10) / 10);
  const on = (pn, k) => String(pn || '').includes(k);

  /* where to look for the target of axis k (Z or A): a list of {dir, max, far} legs, run in order; far = how much of
     the leg may be done in the axis's longer steps (none on an axis without them).
     Known position v: straight toward 0, |v| + margin. Unknown: −(near+margin), then back up to +(near+margin). */
  function legs(k, v, near = NEAR) {
    const a = AXES[k];
    if (v != null && isFinite(v)) {
      const cv = a.travel ? Math.max(-a.travel, Math.min(a.travel, v)) : v;
      const dir = cv >= 0 ? -1 : 1; // the home point is just on the + side of the target
      return [
        {
          dir,
          max: Math.abs(cv) + a.margin,
          far: a.far ? Math.max(0, Math.abs(cv) - a.margin) : 0,
        },
      ];
    }
    const r = near + a.margin;
    return [
      { dir: -1, max: r, far: 0 },
      { dir: 1, max: 2 * r, far: 0 },
    ];
  }

  class HomeError extends Error {}
  function stop(why) {
    throw new HomeError(why);
  }

  function cleanLast(rawLast) {
    const pick = (k) => {
      const v = rawLast && rawLast[k];
      return v != null && isFinite(v) && Math.abs(v) <= AXES[k].travel + 1 ? v : null;
    };
    return { Z: pick('Z'), A: pick('A') };
  }
  async function findAxis(k, lastVal, near, io, seek) {
    if (on(await io.pins(), k)) return;
    const a = AXES[k],
      ls = legs(k, lastVal, near);
    io.say && io.say(`Homing: looking for the ${k} target…`);
    let found = false;
    for (const l of ls) if ((found = await seek(k, l.dir, l.max, l.far))) break;
    if (!found)
      stop(
        lastVal != null
          ? `${k} target not found within ${fx(ls[0].max)}${a.unit} of the saved position (${fx(lastVal)}${a.unit}). Check the sensor and its gap (0.3–0.5 mm), then home again with the axis brought near its screw by eye.`
          : `${k} target not found within ±${fx(near + a.margin)}${a.unit}. Check the sensor and its gap (0.3–0.5 mm), and that the axis really was near its screw.`,
      );
  }

  async function run(io, opt = {}) {
    const last = cleanLast(opt.last),
      near = opt.near || NEAR,
      moved = { Y: 0, Z: 0, A: 0 },
      checkCancelled = () => {
        if (io.cancelled && io.cancelled()) stop('Homing stopped.');
      };
    const jog = async (k, d) => {
      checkCancelled();
      const w = io.blocked && io.blocked();
      if (w) stop('Homing stopped: ' + w);
      if (!(await io.jog(k, +d.toFixed(3), AXES[k].F))) {
        checkCancelled();
        stop(`The ${k} jog was refused or did not finish`);
      }
      moved[k] += d;
    };
    /* step in dir until the sensor of k reads active; false if max is used up. The first far of it goes in long steps */
    const seek = async (k, dir, max, far = 0) => {
      const a = AXES[k];
      for (let go = 0; go < max - 1e-6;) {
        const s = go < far - 1e-6 ? Math.min(a.far, far - go) : Math.min(a.step, max - go);
        await jog(k, dir * s);
        go += s;
        if (on(await io.pins(), k)) return true;
      }
      return false;
    };
    /* step + until the sensor of k reads clear, then extra more: k ends just on the + side of its target */
    const clear = async (k) => {
      const a = AXES[k];
      for (let go = 0; on(await io.pins(), k); go += a.step) {
        checkCancelled();
        if (go >= a.clear)
          stop(
            `${k} sensor stays on after ${fx(go)} ${a.unit}: check that nothing but the screw head is in front of it`,
          );
        await jog(k, a.step);
      }
      await jog(k, a.extra);
    };

    let pn = await io.pins();
    const unknown = ['Z', 'A'].filter((k) => !on(pn, k) && last[k] == null);
    if (unknown.length) {
      if (!(await io.ask(unknown))) return { ok: false, cancelled: true, moved };
      checkCancelled();
      pn = await io.pins();
    }

    io.say && io.say('Homing: lowering the pins onto the Y target…');
    if (!on(pn, 'Y') && !(await seek('Y', -1, AXES.Y.search)))
      stop(
        `Y target not found within ${AXES.Y.search} mm down: check the Y sensor, its gap (0.3–0.5 mm) and its wiring`,
      );

    for (const k of ['Z', 'A']) {
      checkCancelled();
      await findAxis(k, last[k], near, io, seek);
    }

    io.say && io.say('Homing: backing off the targets…');
    for (const k of ['Z', 'A', 'Y']) await clear(k);

    checkCancelled();
    io.say && io.say('Homing: Y, then Z, then A…');
    if (!(await io.home())) {
      checkCancelled();
      stop('Homing did not finish (see the console)');
    }
    return { ok: true, moved };
  }

  /* a new report at this many runs of the save timer (every 0.5 s) must follow a move: 1.5 to 2 s */
  const REST_REPORTS = 4;
  /**
   * Whether the last reported position may be saved as "at rest". After a move was sent the state can still read Idle
   * from before it, so rest needs new reports. Runs that saw a new report are counted, not seconds: while the app is
   * frozen time passes, but no report is read.
   * @returns {{moved: (reportAt: number) => void, moving: (state: string | undefined, reportAt: number) => boolean}}
   *   moved: a line that turns the disc or the head goes out; moving: asked at each run of the save timer.
   *   reportAt is when the last status report arrived (ms)
   */
  function restWatch() {
    let missing = 0,
      seen = 0;
    return {
      moved(reportAt) {
        missing = REST_REPORTS;
        seen = reportAt;
      },
      moving(state, reportAt) {
        if (missing && reportAt !== seen) missing--;
        seen = reportAt;
        return state !== 'Idle' || missing > 0;
      },
    };
  }

  const API = { AXES, NEAR, legs, run, restWatch, HomeError };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBHoming = API;
})(typeof window !== 'undefined' ? window : globalThis);
