/* Wire Bender: homing search for the point targets (CAD v3; no DOM; also runs in Node).
   Each homed axis has one small steel target read by an inductive sensor with a 0.3–0.5 mm gap (it switches within 1 mm):
     Y (pin lift): M6 screw head on the Igus nut block pointing down at an M8 sensor; it switches about 0.5 mm above
       Y0 and stays on below. The nut block lands on a hard stop at Y0, so the Y search uses short, slow steps.
     Z (bend disc, ±155°): M3 screw head in the disc rim, radial sensor; on about ±3–5° around Z0 (once per turn).
     A (head, ±200° cable sweep set in the app): one screw head that turns with the head, M8 sensor; on once per
       turn, so A0 is the only trigger within the sweep. Up to v4 it sat on the 72T pulley at r45 and was on for about
       ±5–8°. v5 has no pulley (the head turns on a rotary stage), and where its target sits is not recorded yet:
       measure how wide its zone is. The A step below needs a zone of more than 8° in total.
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
  /* step must stay below half the narrowest trigger zone, so a step can never jump over the target */
  const AXES = {
    Y: { unit: 'mm', step: 0.25, F: 150, search: 14, clear: 6, extra: 1 }, // ≤ half the 0.5 mm from trigger to hard stop
    Z: { unit: '°', step: 2, F: 900, margin: 15, clear: 30, extra: 3, travel: 155 },
    A: { unit: '°', step: 4, F: 1800, margin: 15, clear: 40, extra: 3, travel: 200 },
  };
  const NEAR = 30; // an unknown axis is brought this close to its target by eye
  const fx = (v) => String(Math.round(v * 10) / 10);
  const on = (pn, k) => String(pn || '').includes(k);

  /* where to look for the target of axis k (Z or A): a list of {dir, max} legs, run in order.
     Known position v: straight toward 0, |v| + margin. Unknown: −(near+margin), then back up to +(near+margin). */
  function legs(k, v, near = NEAR) {
    const a = AXES[k];
    if (v != null && isFinite(v)) {
      const dir = v >= 0 ? -1 : 1; // the home point is just on the + side of the target
      return [{ dir, max: Math.abs(v) + a.margin }];
    }
    const r = near + a.margin;
    return [
      { dir: -1, max: r },
      { dir: 1, max: 2 * r },
    ];
  }

  class HomeError extends Error {}
  function stop(why) {
    throw new HomeError(why);
  }

  async function run(io, opt = {}) {
    const last = opt.last || {},
      near = opt.near || NEAR,
      moved = { Y: 0, Z: 0, A: 0 };
    const jog = async (k, d) => {
      const w = io.blocked && io.blocked();
      if (w) stop('Homing stopped: ' + w);
      if (!(await io.jog(k, +d.toFixed(3), AXES[k].F)))
        stop(`The ${k} jog was refused or did not finish`);
      moved[k] += d;
    };
    /* step in dir until the sensor of k reads active; false if max is used up */
    const seek = async (k, dir, max) => {
      const a = AXES[k];
      for (let go = 0; go < max - 1e-6;) {
        const s = Math.min(a.step, max - go);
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
        if (go >= a.clear)
          stop(
            `${k} sensor stays on after ${fx(go)} ${a.unit}: check that nothing but the screw head is in front of it`,
          );
        await jog(k, a.step);
      }
      await jog(k, a.extra);
    };

    let pn = await io.pins();
    const unknown = ['Z', 'A'].filter((k) => !on(pn, k) && !(last[k] != null && isFinite(last[k])));
    if (unknown.length && !(await io.ask(unknown))) return { ok: false, cancelled: true, moved };

    io.say && io.say('Homing: lowering the pins onto the Y target…');
    if (!on(pn, 'Y') && !(await seek('Y', -1, AXES.Y.search)))
      stop(
        `Y target not found within ${AXES.Y.search} mm down: check the Y sensor, its gap (0.3–0.5 mm) and its wiring`,
      );

    for (const k of ['Z', 'A']) {
      if (on(await io.pins(), k)) continue;
      const a = AXES[k],
        ls = legs(k, last[k], near);
      io.say && io.say(`Homing: looking for the ${k} target…`);
      let found = false;
      for (const l of ls) if ((found = await seek(k, l.dir, l.max))) break;
      if (!found)
        stop(
          last[k] != null
            ? `${k} target not found within ${fx(ls[0].max)}${a.unit} of the saved position (${fx(last[k])}${a.unit}). Check the sensor and its gap (0.3–0.5 mm), then home again with the axis brought near its screw by eye.`
            : `${k} target not found within ±${fx(near + a.margin)}${a.unit}. Check the sensor and its gap (0.3–0.5 mm), and that the axis really was near its screw.`,
        );
    }

    io.say && io.say('Homing: backing off the targets…');
    for (const k of ['Z', 'A', 'Y']) await clear(k);

    io.say && io.say('Homing: Y, then Z, then A…');
    if (!(await io.home())) stop('Homing did not finish (see the console)');
    return { ok: true, moved };
  }

  const API = { AXES, NEAR, legs, run, HomeError };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBHoming = API;
})(typeof window !== 'undefined' ? window : globalThis);
