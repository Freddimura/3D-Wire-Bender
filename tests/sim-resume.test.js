/* The resume program (sim.js gcode with opt.from, resumeMoves): a part stopped mid-way is finished from a design
   bend. The way from where the machine stands to that bend lowers the pins before the head or the disc turns,
   raises them last, and is simulated against the part made so far. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadExamples, loadSim } = require('./helpers');

const S = loadSim();
const EXAMPLES = loadExamples();

function planOf(name) {
  const ex = EXAMPLES.find((e) => e.n === name);
  const P = S.cleanProfile(null);
  const part = {
    name: ex.n,
    material: 'Mild steel',
    wireD: 2,
    pts: ex.p.map(([x, y, z]) => ({ x, y, z, r: P.defR })),
  };
  return S.plan(part, P, { optimize: false });
}

/* the G1 lines between G92 X… and the first prompt or bend */
function preamble(text) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => /^G92 X/.test(l));
  const out = [];
  for (const l of lines.slice(i + 1)) {
    if (!/^G1 [XYZA]-?[\d.]+ F[\d.]+$/.test(l)) break;
    out.push(l.slice(3, 4));
  }
  return out;
}

test('resume: the head and the disc turn only with the pins down, and the pins go up last', () => {
  const R = planOf('Cable hook');
  /* stopped after bend 2's release: pins up, disc at the release angle */
  const text = S.gcode({ ...R }, { from: 3, at: { Y: 10, Z: 87.58, A: 0 } });
  assert.deepEqual(preamble(text), ['Y', 'A', 'Z', 'Y']);
  const lines = text.split('\n');
  const y0 = lines.findIndex((l) => /^G1 Y0 F/.test(l));
  const a = lines.findIndex((l) => /^G1 A-90 F/.test(l));
  assert.ok(y0 >= 0 && a > y0, 'pins down before the head turns');
  assert.match(text, /; Way to bend 3 \(pins down, head, disc, pins up\): clears/);
});

test('resume from home: no lift before the turns (the pins are down), pins up at the bend start', () => {
  const R = planOf('Cable hook');
  const rm = S.resumeMoves(R, 3);
  assert.deepEqual(
    rm.moves.map((m) => m.ax),
    ['A', 'Z', 'Y'],
  );
  assert.equal(rm.moves[2].to, rm.st.Y);
});

test('resume: the pins are not lowered when neither the head nor the disc has to turn', () => {
  const R = planOf('Cable hook');
  const st = S.resumeMoves(R, 2).st;
  const rm = S.resumeMoves(R, 2, { Y: 0, Z: st.Z, A: st.A });
  assert.deepEqual(
    rm.moves.map((m) => m.ax),
    st.Y > 0 ? ['Y'] : [],
  );
});

test('resume: every way to every bend of the examples is simulated and clears', () => {
  for (const ex of EXAMPLES) {
    const R = planOf(ex.n);
    const n = R.nDesign || R.bends.length;
    for (let dn = 1; dn <= n; dn++) {
      const rm = S.resumeMoves(R, dn, { Y: 10, Z: 87.58, A: 0 });
      assert.equal(rm.hit, false, `${ex.n} from bend ${dn}`);
      for (const m of rm.moves) {
        assert.ok('min' in m && 'hit' in m, 'each move is simulated');
        assert.equal(m.prim, m.prim && S.partName(m.prim), 'the part it comes closest to, by name');
      }
      if (rm.prim) assert.ok(rm.moves.some((m) => m.prim === rm.prim && m.min === rm.min));
    }
  }
});

test('resume: what the check found is kept with the resume program, not on the plan', () => {
  const R = planOf('Cable hook');
  const text = S.gcode({ ...R }, { from: 3, at: { Y: 10, Z: 87.58, A: 0 } });
  assert.ok(text.length > 0);
  assert.equal(typeof R.resume, 'undefined', 'the plan itself is not changed');
  const r2 = { ...R };
  S.gcode(r2, { from: 3 });
  assert.equal(r2.resume.hit, false);
  assert.ok(isFinite(r2.resume.min));
});
