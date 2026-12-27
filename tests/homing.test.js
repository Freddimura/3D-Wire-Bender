/* Homing for the CAD v3 point targets (app/homing.js) run against the GRBL simulator, which models the screw-head
   targets: Y active at and below its home point, Z over a few degrees at Z0, A a few degrees once per turn.
   Fake clock: no timers, no waiting. Every test also records how far each axis travelled, so a search that runs
   the head into its cables or the disc past ±155° fails here first. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SimGrbl } = require('../app/grblsim.js');
const H = require('../app/homing.js');

/* a simulator with the CAD v3 settings, an io for WBHoming.run, and the min/max of every axis seen */
function rig(opt = {}) {
  let t = 0;
  let out = '';
  const g = new SimGrbl((s) => (out += s), { manual: true, now: () => t, zones: opt.zones });
  const seen = { Y: [0, 0], Z: [0, 0], A: [0, 0] };
  const note = () => {
    ['Y', 'Z', 'A'].forEach((k, j) => {
      const v = g.pos[j + 1];
      seen[k][0] = Math.min(seen[k][0], v);
      seen[k][1] = Math.max(seen[k][1], v);
    });
  };
  const send = (s) => {
    out = '';
    g.input(Buffer.from(s + '\n'));
    return out;
  };
  const run = (ms) => {
    for (let k = 0; k < ms; k += 20) {
      t += 20;
      g.tick();
      note();
    }
  };
  const until = (f, ms = 600000) => {
    for (let k = 0; k < ms && !f(); k += 20) run(20);
    return f();
  };
  send('$X'); // the board boots locked with homing on; the app unlocks before its search (control.js)
  for (const [k, v] of Object.entries({ 131: 12, 132: 20, 133: 20, ...(opt.set || {}) }))
    send(`$${k}=${v}`);
  const log = { jogs: 0, asked: null, said: [] };
  const io = {
    async jog(k, d, F) {
      log.jogs++;
      if (!/ok/.test(send(`$J=G91G21${k}${d}F${F}`))) return false;
      return until(() => g.st === 'Idle');
    },
    async pins() {
      out = '';
      g.report();
      const m = /Pn:([A-Z]*)/.exec(out);
      return m ? m[1] : '';
    },
    async home() {
      send('$H');
      until(() => g.st !== 'Home');
      return g.st === 'Idle';
    },
    blocked: () => (opt.blocked ? opt.blocked(log) : ''),
    async ask(axes) {
      log.asked = axes;
      return opt.ask !== false;
    },
    say: (s) => log.said.push(s),
  };
  /* put the machine somewhere (machine coordinates) without the recorder seeing the setup move */
  const place = (y, z, a) => {
    g.pos[1] = y;
    g.pos[2] = z;
    g.pos[3] = a;
    for (const k in seen) seen[k] = [Infinity, -Infinity];
    note();
  };
  return { g, io, log, seen, place, send };
}

test('known positions: finds each target straight from the saved side, then $H ends at 0', async () => {
  const r = rig();
  r.place(8, 100, -150);
  const res = await H.run(r.io, { last: { Z: 100, A: -150 } });
  assert.equal(res.ok, true);
  assert.equal(r.log.asked, null, 'no question when the positions are known');
  assert.deepEqual(r.g.pos.slice(1, 4), [0, 0, 0]);
  assert.equal(r.g.st, 'Idle');
  // never moved away from the target by more than a step before turning back
  assert.ok(r.seen.Z[1] <= 100 + 1e-6, `Z went up to ${r.seen.Z[1]}`);
  assert.ok(r.seen.A[0] >= -150 - 1e-6, `A went down to ${r.seen.A[0]}`);
  assert.ok(r.seen.Y[0] >= -2 - H.AXES.Y.step - 1e-6, `Y went down to ${r.seen.Y[0]}`);
});

test('the head past ±160° is fine now: from A +180 it unwinds toward the target and never further', async () => {
  const r = rig();
  r.place(0, 0, 180);
  const res = await H.run(r.io, { last: { Z: 0, A: 180 } });
  assert.equal(res.ok, true);
  assert.ok(r.seen.A[1] <= 180 + 1e-6);
  assert.ok(r.seen.A[0] >= -10 - 2 - 1e-6, `A went down to ${r.seen.A[0]}`);
});

test('unknown position: asks for Z and A by eye, then a bounded two-way search', async () => {
  const r = rig();
  r.place(5, 20, -25);
  const res = await H.run(r.io, { last: { Z: null, A: null } });
  assert.equal(res.ok, true);
  assert.deepEqual(r.log.asked, ['Z', 'A']);
  assert.deepEqual(r.g.pos.slice(1, 4), [0, 0, 0]);
  const reach = H.NEAR + H.AXES.Z.margin;
  assert.ok(r.seen.Z[0] >= 20 - reach - 1e-6 && r.seen.Z[1] <= 20 + reach + 1e-6, `Z ${r.seen.Z}`);
});

test('cancelling the by-eye question moves nothing', async () => {
  const r = rig({ ask: false });
  r.place(5, 20, -25);
  const res = await H.run(r.io, {});
  assert.equal(res.cancelled, true);
  assert.equal(r.log.jogs, 0);
});

test('an axis already on its target is not searched, only backed off before $H', async () => {
  const r = rig();
  r.place(-3, -5, -6); // all three sensors active
  assert.equal(await r.io.pins(), 'PYZA');
  const res = await H.run(r.io, { last: { Z: null, A: null } });
  assert.equal(res.ok, true);
  assert.equal(r.log.asked, null, 'on the target: nothing to ask');
  assert.deepEqual(r.g.pos.slice(1, 4), [0, 0, 0]);
});

test('a dead A sensor stops the search at the saved angle + margin, before $H', async () => {
  const r = rig({ zones: { A: 0 } });
  r.place(0, 0, 120);
  await assert.rejects(H.run(r.io, { last: { Z: 0, A: 120 } }), (e) => {
    assert.ok(e instanceof H.HomeError);
    assert.match(e.message, /A target not found within 135°/);
    // the sensors switch within 1 mm: the message gives the gap CAD v3 sets
    assert.match(e.message, /gap \(0\.3–0\.5 mm\)/);
    assert.doesNotMatch(e.message, /1\.5 mm/);
    return true;
  });
  assert.ok(r.seen.A[0] >= -15 - 1e-6, `A went down to ${r.seen.A[0]}`);
  assert.notEqual(r.g.st, 'Home');
});

test('a wrong by-eye guess fails inside ±45° instead of winding on', async () => {
  const r = rig();
  r.place(0, 0, 120); // user said "within 30°", but the head is at 120°
  await assert.rejects(H.run(r.io, { last: { Z: 0, A: null } }), /A target not found within ±45°/);
  assert.ok(r.seen.A[0] >= 75 - 1e-6 && r.seen.A[1] <= 165 + 1e-6, `A ${r.seen.A}`);
});

test('a sensor that never clears stops before $H', async () => {
  const r = rig();
  const sw = r.g.sw.bind(r.g);
  r.g.sw = () => ({ ...sw(), Z: true }); // as if a bolt sat in front of the Z sensor
  r.place(0, -5, 0);
  await assert.rejects(H.run(r.io, { last: { Z: 0, A: 0 } }), /Z sensor stays on/);
});

test('an interlock (lid, E-stop, driver alarm) stops the search between jogs', async () => {
  const r = rig({ blocked: (log) => (log.jogs >= 3 ? 'the lid is open' : '') });
  r.place(8, 100, 0);
  await assert.rejects(H.run(r.io, { last: { Z: 100, A: 0 } }), /Homing stopped: the lid is open/);
  assert.equal(r.log.jogs, 3);
});

test('legs(): known side goes straight to the target, unknown searches both ways', () => {
  assert.deepEqual(H.legs('A', 90), [{ dir: -1, max: 105, far: 75 }]);
  assert.deepEqual(H.legs('A', -90), [{ dir: 1, max: 105, far: 75 }]);
  assert.deepEqual(
    H.legs('Z', 0),
    [{ dir: -1, max: 15, far: 0 }],
    'at the home point the target is just below',
  );
  assert.deepEqual(H.legs('Z', null), [
    { dir: -1, max: 45, far: 0 },
    { dir: 1, max: 90, far: 0 },
  ]);
});

test('every search step is shorter than half the narrowest modelled target', () => {
  const sim = new SimGrbl(() => {}, { manual: true, now: () => 0 });
  const z = sim.zones();
  assert.ok(H.AXES.Z.step <= z.Z / 2);
  assert.ok(H.AXES.A.step <= z.A / 2);
});

test('a head target only 3° wide is found from every angle, known or brought near by eye', async () => {
  /* 4° steps, as up to CAD v4, step over it from one start angle in four */
  for (const known of [true, false])
    for (let k = 0; k < 8; k++) {
      const a = (known ? 100 : 20) + k / 2;
      const r = rig({ zones: { A: 3 } });
      r.place(0, 0, a);
      const res = await H.run(r.io, { last: { Z: 0, A: known ? a : null } });
      assert.equal(res.ok, true, `from A${a}`);
      assert.deepEqual(r.g.pos.slice(1, 4), [0, 0, 0]);
    }
});

test('the head takes long steps only while its target is more than the margin away', async () => {
  const r = rig();
  r.place(0, 0, 180);
  const steps = [];
  const { jog } = r.io;
  r.io.jog = (k, d, F) => {
    if (k === 'A' && d < 0) steps.push([r.g.pos[3], d]);
    return jog(k, d, F);
  };
  await H.run(r.io, { last: { Z: 0, A: 180 } });
  for (const [from, d] of steps)
    assert.ok(from + d >= H.AXES.A.margin - 1e-6 || d >= -H.AXES.A.step, `${d}° from A${from}`);
  assert.ok(steps.length < 65, `${steps.length} steps from A180`);
});

/* the rest watch: may the position in the last report be saved as "at rest"? A tick is one run of the app's save timer */
test('the position counts as at rest only after fresh Idle reports since the last move', () => {
  const rest = H.restWatch();
  assert.equal(rest.moving('Idle', 1000), false, 'nothing was sent yet');

  rest.moved(1000);
  /* a frozen app: the timer runs before the first new report is read, so the state still says Idle */
  for (let tick = 0; tick < 10; tick++)
    assert.equal(rest.moving('Idle', 1000), true, 'the only report is older than the move');

  assert.equal(
    rest.moving('Idle', 3500),
    true,
    'one report: it can have waited since before the move',
  );
  assert.equal(rest.moving('Idle', 3500), true, 'the same report does not count twice');
  assert.equal(rest.moving('Run', 4000), true);
  assert.equal(rest.moving('Idle', 4500), true);
  assert.equal(
    rest.moving('Idle', 5000),
    false,
    'at rest: the board reported Idle again and again',
  );
});

test('the position counts as moving in every state but Idle, and again after the next move', () => {
  const rest = H.restWatch();
  for (const st of ['Run', 'Jog', 'Hold', 'Home', 'Door', 'No response', '', undefined])
    assert.equal(rest.moving(st, 1000), true, String(st));
  assert.equal(rest.moving('Idle', 1500), false);
  rest.moved(1500);
  assert.equal(rest.moving('Idle', 2000), true);
});

test('cancelled homing stops before issuing the next search jog', async () => {
  const r = rig();
  let stopped = false;
  r.io.cancelled = () => stopped;
  const origJog = r.io.jog;
  r.io.jog = async (k, d, F) => {
    const ok = await origJog(k, d, F);
    stopped = true;
    return ok;
  };
  r.place(8, 100, 0);
  await assert.rejects(H.run(r.io, { last: { Z: 100, A: 0 } }), /Homing stopped/);
  assert.equal(r.log.jogs, 1);
  assert.notEqual(r.g.st, 'Home');
});

test('pins are re-read after the by-eye prompt before searching Y', async () => {
  const r = rig();
  r.place(8, 20, -25);
  let reads = 0;
  const origPins = r.io.pins;
  r.io.pins = async () => {
    reads++;
    return origPins();
  };
  r.io.ask = async (axes) => {
    r.log.asked = axes;
    r.g.pos[1] = -3; // operator lowered Y onto its sensor while dialog was open
    return true;
  };
  const yJogs = [];
  const origJog = r.io.jog;
  r.io.jog = (k, d, F) => {
    if (k === 'Y') yJogs.push(d);
    return origJog(k, d, F);
  };
  const res = await H.run(r.io, { last: { Z: null, A: null } });
  assert.equal(res.ok, true);
  assert.ok(reads >= 2, 'pins re-read after ask()');
  assert.ok(
    yJogs.every((d) => d > 0),
    `Y must not search down after sensor turned on, saw ${yJogs}`,
  );
});

test('saved positions beyond axis travel are rejected and treated as unknown', async () => {
  assert.equal(H.legs('Z', 999)[0].max, H.AXES.Z.travel + H.AXES.Z.margin);
  assert.equal(H.legs('A', -999)[0].max, H.AXES.A.travel + H.AXES.A.margin);
  const r = rig();
  r.place(8, 20, -25);
  r.io.ask = async (axes) => {
    r.log.asked = axes;
    return false;
  };
  const res = await H.run(r.io, { last: { Z: 999, A: -999 } });
  assert.equal(res.cancelled, true);
  assert.deepEqual(r.log.asked, ['Z', 'A']);
});
