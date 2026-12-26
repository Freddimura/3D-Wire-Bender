/* Wire Bender planner (sim.js), part: what the planner says about a plan in words: the notes and warnings
   about the part and its tooling, what the whole-part search changed and why, the bend speed per leg, and what helps
   against a collision.
   No DOM; also runs in Node and in the planning worker. Split out of planGen in sim.js (code quality plan,
   step 11): the words and numbers are unchanged, which the golden files check. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { partName } = root.WBSimModel || load('./sim-model.js');

  /**
   * A number for a sentence: at most d decimals, no trailing zeros, '—' when not finite.
   * @param {number} v
   * @param {number} [d]
   * @returns {string}
   */
  function fx(v, d = 2) {
    if (!isFinite(v)) return '—';
    let s = (+v).toFixed(d);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
  }

  /**
   * The part's notes and warnings before planning: bends drawn tighter than the machine bends, where the
   * springback comes from, the bend torque and the risk of cracking. Adds them to the plan result.
   * @param {{errors: object[], warnings: object[], notes: object[]}} res the plan result being built
   * @param {{material?: string}} part
   * @param {any} T tooling (sim.js tooling)
   * @param {any} base the part's points (sim-part.js prepPart), with their radii in base.rad
   * @param {number} wireD
   */
  function partNotes(res, part, T, base, wireD) {
    const small = base.rad.slice(1, -1).filter((r) => r < T.Rc - 0.05);
    if (small.length)
      res.notes.push({
        msg: `${small.length} bend${small.length > 1 ? 's are' : ' is'} drawn tighter than the machine can bend; ${small.length > 1 ? 'they come' : 'it comes'} out at R ${fx(T.Rc)} (nozzle exit R ${fx(T.rn)} plus half the wire). The bend points stay where you drew them.`,
        fix: 'radius',
      });
    if (!T.sb.known)
      res.notes.push({
        msg: `No springback values for “${part.material || 'this material'}”. Bends will come out short until you calibrate it in Tooling.`,
      });
    else if (T.sb.src !== 'calibrated')
      res.notes.push({
        msg: `Springback for Ø${fx(wireD)} ${part.material} ${T.sb.src === 'model' ? `comes from the material model fitted on Ø${T.sb.fit.gauges.map((x) => fx(x)).join(', Ø')} (${T.sb.n} bends)` : T.sb.src === 'physics' ? 'is calculated from catalogue material data, not measured' : T.sb.src === 'preset' ? 'is a starting guess' : 'is set for the material, not this wire size'}. Calibrate it for accurate angles.`,
        cal: true,
      });
    if (T.force && T.force.lvl !== 'ok' && base.length > 2)
      res[T.force.lvl === 'err' ? 'errors' : 'warnings'].push({
        lvl: T.force.lvl,
        force: true,
        msg:
          T.force.lvl === 'err'
            ? `Bending Ø${fx(wireD)} ${part.material} needs about ${fx(T.force.T, 0)} N·m at the disc, more than the ${fx(T.force.avail, 0)} N·m available (bend motor through the gearbox). The bend would likely stall.`
            : `Bending Ø${fx(wireD)} ${part.material} needs about ${fx(T.force.T, 0)} N·m at the disc (${fx(T.force.pct, 0)} % of what's available). That is over the gearbox's nominal ${fx(T.force.nom, 0)} N·m: fine for a few parts, but it wears the gearbox.`,
      });
    if (T.crack && base.length > 2)
      res.warnings.push({
        lvl: 'warn',
        crack: true,
        msg: `The inside bend radius is ${fx(T.crack.rn, 1)} mm (the nozzle exit radius). ${part.material} of Ø${fx(wireD)} usually needs at least ${fx(T.crack.need, 1)} mm inside radius; tight bends may crack. Check the first parts.`,
      });
  }

  /**
   * After a whole-part search: says on each changed bend (b.why) what changed against the first plan.
   * @param {{bends: any[]}} best the chosen plan
   * @param {{bends: any[]}} greedy the first plan
   */
  function explainChanges(best, greedy) {
    for (const b of best.bends) {
      const g = greedy.bends.find((x) => x.i === b.i);
      if (!g || !b.key || !g.key || b.key === g.key) continue;
      const [s1, a1, h1, o1] = b.key.split('|'),
        [s0, a0, h0, o0] = g.key.split('|'),
        w = [];
      if (s1 !== s0) w.push('head flipped 180°, bending with the other pin');
      else if (a1 !== a0)
        w.push(`head turned the other way round (A ${fx(+a1, 0)}° instead of ${fx(+a0, 0)}°)`);
      if (h1 !== h0) w.push(h1 === '1' ? 'with a pin shift' : 'without the pin shift');
      if (o1 !== o0)
        w.push(o1 === 'up' ? 'pins up before the head turns' : 'head turns before the pins go up');
      b.why = w.join(', ') + ': gives the whole part a better result';
    }
  }

  /**
   * What the chosen plan gained over the first one, in words.
   * @param {any} g the first plan
   * @param {any} b the chosen plan
   * @returns {string[]}
   */
  function gains(g, b) {
    const parts = [];
    if (g.coll && !b.coll) parts.push('no collisions instead of ' + g.coll);
    else if (b.coll < g.coll) parts.push(`${b.coll} instead of ${g.coll} colliding moves`);
    if (!g.coll && !b.coll && b.warn < g.warn)
      parts.push(`${b.warn || 'no'} close call${b.warn === 1 ? '' : 's'} instead of ${g.warn}`);
    if (isFinite(b.minC) && isFinite(g.minC) && b.minC > g.minC + 0.05)
      parts.push(`closest approach ${fx(Math.max(g.minC, 0), 1)} → ${fx(b.minC, 1)} mm`);
    if (Math.abs(b.time - g.time) > 0.5) parts.push(`cycle ${fx(g.time, 1)} → ${fx(b.time, 1)} s`);
    if (b.rev !== g.rev) parts.push('started from the other end');
    return parts;
  }

  /**
   * The note on what the whole-part search did: what it improved, or that the first plan was best.
   * @param {{notes: object[]}} res the plan result being built
   * @param {{n: number, greedy: any, improved: boolean, seeded: any}} srch the search's record
   * @param {any} best the chosen plan
   * @param {{label: string}} shape the recognised shape
   */
  function searchNote(res, srch, best, shape) {
    if (srch.improved) {
      const g = srch.greedy,
        b = best,
        parts = gains(g, b);
      const ch = b.bends.filter((q) => {
        const o = g.bends.find((x) => x.i === q.i);
        return o && q.key && o.key && q.key !== o.key;
      }).length;
      res.notes.unshift({
        opt: true,
        msg: `${srch.seeded ? (srch.seeded.why === 'proven' ? `Recognised ${shape.label}: started from the sequence that worked on this shape before (${srch.seeded.n}×). ` : `Recognised ${shape.label}: started from its usual side pattern. `) : ''}Whole-part planning tried ${srch.n} sequences${ch ? ` and changed ${ch} bend${ch === 1 ? '' : 's'}` : ''}: ${parts.join(', ') || 'a better overall score'}.${ch ? ' The bends list says what changed.' : ''}`,
      });
    } else
      res.notes.push({
        opt: true,
        quiet: true,
        msg: `Whole-part planning tried ${srch.n} other sequences; the first plan was already the best.`,
      });
  }

  /**
   * When the bend speed follows each leg (P.whip), the note on what it changed.
   * @param {{notes: object[], moves: any[]}} res the plan result
   * @param {any} P the profile
   */
  function bendSpeedNote(res, P) {
    if (+P.whip > 0 && res.moves.length) {
      let tf = 0,
        ta = 0,
        lo = Infinity,
        hi = 0;
      for (const m of res.moves)
        if (m.kind === 'bend' || m.kind === 'release') {
          const dz = Math.abs(m.to - m.from);
          ta += (dz / m.F) * 60;
          tf += (dz / P.bendF) * 60;
          if (m.kind === 'bend') {
            lo = Math.min(lo, m.F);
            hi = Math.max(hi, m.F);
          }
        }
      if (Math.abs(ta - tf) > 0.3)
        res.notes.push({
          speed: true,
          msg: `Bend speed follows each leg: ${lo === hi ? fx(lo, 0) : fx(lo, 0) + '–' + fx(hi, 0)}°/min (${ta < tf ? 'short legs bend faster' : "long legs bend slower so they don't whip"}). Bending takes ${fx(ta, 1)} s instead of ${fx(tf, 1)} s at one speed.`,
        });
    }
  }

  /**
   * What usually helps when the wire hits a machine part at a bend.
   * @param {{n: string, g: string, pin?: boolean}} shape the part's shape in the machine model
   * @param {{dn: number, theta: number}} bend
   * @param {{maxDesign: number}} T tooling (sim.js tooling)
   */
  function hitAdvice(shape, bend, T) {
    if (shape.pin || shape.g === 'disc')
      return `The wire meets the bend tooling. A longer straight before bend ${bend.dn} gives the pins room.`;
    if (bend.theta > T.maxDesign)
      return `This wire can be bent to ${fx(T.maxDesign, 1)}° in one bend. A larger radius goes farther: such a curve is made in small steps.`;
    return `The leg made so far swings into the ${partName(shape.n)}. A shorter leg before bend ${bend.dn}, or a different bend order (other start end), usually clears it.`;
  }

  /** @typedef {{dn: number, pt: number, step?: {k: number, N: number} | null}} BendRef a bend, or a step of a curve */
  /** A bend of the drawing in messages. @param {BendRef} b */
  const designBend = (b) => `Bend ${b.dn} (point ${b.pt})`;
  /** The same with the one step of it when it is a curve made in steps. @param {BendRef} b */
  const bendName = (b) => designBend(b) + (b.step ? `, step ${b.step.k} of ${b.step.N}` : '');
  /**
   * The pins find no wire to push on.
   * @param {BendRef} b
   * @param {{pinR: number}} P machine profile
   */
  const noReachMsg = (b, P) =>
    `${bendName(b)}: the wire made so far doesn't reach the pins. Lengthen the straight before this curve, or make the curve larger: the pins are ${fx(P.pinR, 0)} mm from the bend axis.`;

  const API = {
    fx,
    partNotes,
    explainChanges,
    searchNote,
    bendSpeedNote,
    hitAdvice,
    designBend,
    bendName,
    noReachMsg,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBSimNotes = API;
})(typeof window !== 'undefined' ? window : globalThis);
