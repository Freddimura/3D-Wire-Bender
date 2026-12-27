/* Setup backup export/import round-trip, validation, backward compatibility, and library import retry tests. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP } = require('./helpers');
const {
  SETUP_BACKUP_KEYS,
  exportSetupBackup,
  validateSetupBackup,
  applySetupBackup,
  retryLibraryImport,
} = require('../app/setup-backup.js');

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    snapshot() {
      return Object.fromEntries(map.entries());
    },
  };
}

test('every wirecam.* storage key in app/ is explicitly classified as durable or ephemeral', () => {
  const durableKeys = new Set(SETUP_BACKUP_KEYS.map((entry) => entry.key));
  const ephemeralKeys = new Set([
    'wirecam.active',
    'wirecam.cmdhist',
    'wirecam.draft',
    'wirecam.errors',
    'wirecam.homeAt',
    // the bend zero belongs to the board it was stored on (G54 lives in its EEPROM)
    'wirecam.g54',
    'wirecam.lastA',
    'wirecam.mtest.rate',
    'wirecam.lastZ',
    'wirecam.lib',
    'wirecam.port',
    'wirecam.queue',
    'wirecam.runlog',
    'wirecam.savedSig',
    'wirecam.selftest',
    'wirecam.tree',
  ]);

  const found = new Set();
  for (const name of fs.readdirSync(APP)) {
    if (!name.endsWith('.js') || name === 'occt-import-js.js') continue;
    const src = fs.readFileSync(path.join(APP, name), 'utf8');
    for (const match of src.matchAll(/['"](wirecam\.[A-Za-z0-9_.]+)['"]/g)) {
      found.add(match[1]);
    }
  }

  for (const required of [
    'wirecam.s100cal',
    'wirecam.feed',
    'wirecam.setup',
    'wirecam.setup.backups',
    'wirecam.mtest',
    'wirecam.drawing',
    'wirecam.machgroups',
  ]) {
    assert.ok(durableKeys.has(required), `expected ${required} in SETUP_BACKUP_KEYS`);
  }

  const unclassified = [...found].filter((k) => !durableKeys.has(k) && !ephemeralKeys.has(k));
  assert.deepEqual(unclassified, [], `unclassified wirecam.* keys: ${unclassified.join(', ')}`);

  const overlap = [...durableKeys].filter((k) => ephemeralKeys.has(k));
  assert.deepEqual(overlap, [], `keys listed as both durable and ephemeral: ${overlap.join(', ')}`);
});

test('setup export and import round-trip all durable keys and exclude ephemeral/safety state', () => {
  const source = makeStorage({
    'wirecam.program': JSON.stringify({
      bendF: 3600,
      material: 'mild',
      cal: { 'mild|2': [[90, 84, 1, 1]] },
    }),
    'wirecam.control': JSON.stringify({ baud: 115200, rx: 127, axV: 2 }),
    'wirecam.machine': JSON.stringify({ wireD: 2, minR: 3, maxBend: 150 }),
    'wirecam.app': JSON.stringify({ theme: 'dark', lang: 'de', sound: false, expert: true }),
    'wirecam.hwstats': JSON.stringify({ jobs: 12 }),
    'wirecam.shapes': JSON.stringify({
      customClip: {
        pts: [
          [0, 0, 0],
          [40, 0, 0],
        ],
      },
    }),
    'wirecam.s100cal': JSON.stringify({ T1: 65.4, T2: 66.15, T5: 69.8 }),
    'wirecam.feed': JSON.stringify({ on: true, cpm: 25.4, rodLen: 1000, estopX: true }),
    'wirecam.feed.hist': JSON.stringify([{ t: 1700000001000, e: 0.12, L: 80, part: 'Bracket' }]),
    'wirecam.setup': JSON.stringify({
      date: 1700000000000,
      ver: 'Rabbit GRBL 1.1',
      settings: { 100: 66.15, 22: 1, 23: 14 },
      sens: { Y: true, Z: true, A: true },
      dir: { X: 1, Y: -1, Z: 1, A: 1 },
    }),
    'wirecam.setup.backups': JSON.stringify([
      { date: 1699999000000, ver: 'Rabbit GRBL 1.1', settings: { 100: 64, 22: 0 } },
    ]),
    'wirecam.setup.offered': JSON.stringify(1),
    'wirecam.mtest': JSON.stringify({
      lashZ: { v: 0.4, t: 1700000002000 },
      stepsX: { v: 66.15, t: 1700000003000 },
    }),
    'wirecam.bringup': JSON.stringify({
      v: 1,
      started: 1700000004000,
      pct: 25,
      checks: { wiring: { s: 'pass', t: 1700000005000 } },
    }),
    'wirecam.drawing': JSON.stringify({
      tolL: 0.25,
      tolA: 0.5,
      by: 'Freddi',
      notes: 'Deburr ends',
    }),
    'wirecam.machgroups': JSON.stringify({
      'Main Frame': 'fixed',
      'Bend Head': 'head',
      'Pin Lift': 'lift',
    }),
    'wirecam.ins': JSON.stringify({ col: true, rng: false, strip: true, reach: false }),
    'wirecam.ui': JSON.stringify({ browser: false, insp: true }),
    'wirecam.program.fc': JSON.stringify('follow'),
    'wirecam.program.cab': JSON.stringify(false),
    'wirecam.fpcheck': JSON.stringify(false),
    'wirecam.shop': JSON.stringify(true),
    'wirecam.noRisk': '1',
    'wirecam.firstRunTour': 'dismissed',
    // Ephemeral / safety-sensitive keys that must NOT be backed up
    'wirecam.lastA': JSON.stringify({ a: 175, moving: true, t: 1700000009000 }),
    'wirecam.active': JSON.stringify({ name: 'In-progress job', i: 4 }),
    'wirecam.port': JSON.stringify('COM7'),
    'wirecam.draft': JSON.stringify({ name: 'Unsaved draft', pts: [] }),
  });

  const library = [
    {
      id: 'part-1',
      name: 'L bracket',
      wireD: 2,
      pts: [
        { x: 0, y: 0, z: 0 },
        { x: 40, y: 0, z: 0 },
      ],
    },
  ];
  const exported = exportSetupBackup(source, library, new Date('2026-12-10T12:00:00.000Z'));
  assert.equal(exported.app, 'Wire Bender setup');
  assert.equal(exported.v, 2);
  assert.equal(exported.date, '2026-12-10T12:00:00.000Z');
  assert.equal(exported.no_risk, true);
  assert.equal(exported.first_run_tour, 'dismissed');
  assert.equal('lastA' in exported, false);
  assert.equal('active' in exported, false);
  assert.equal('port' in exported, false);
  assert.equal('draft' in exported, false);

  const wirePayload = JSON.parse(JSON.stringify(exported));
  const validated = validateSetupBackup(wirePayload);
  assert.deepEqual(validated.skipped, []);
  assert.equal(validated.date, '2026-12-10');
  assert.equal(validated.library.length, 1);
  assert.equal(validated.library[0].id, 'part-1');

  const dest = makeStorage();
  const written = applySetupBackup(validated, dest);
  assert.equal(written.length, SETUP_BACKUP_KEYS.length);

  for (const entry of SETUP_BACKUP_KEYS) {
    assert.equal(
      dest.getItem(entry.key),
      source.getItem(entry.key),
      `mismatch after round-trip for ${entry.key}`,
    );
  }
  assert.equal(dest.getItem('wirecam.lastA'), null);
  assert.equal(dest.getItem('wirecam.active'), null);
  assert.equal(dest.getItem('wirecam.port'), null);
  assert.equal(dest.getItem('wirecam.draft'), null);
});

test('older v1 setup backups lacking newer keys import cleanly without wiping existing settings', () => {
  const oldBackup = {
    app: 'Wire Bender setup',
    v: 1,
    date: '2026-06-01T08:30:00.000Z',
    program: { bendF: 2400 },
    control: { baud: 115200 },
    machine: { wireD: 3 },
    app_settings: { lang: 'en', theme: 'light' },
    hwstats: null,
    shapes: null,
    library: [
      {
        id: 'legacy-1',
        name: 'Clip',
        pts: [
          { x: 0, y: 0, z: 0 },
          { x: 25, y: 0, z: 0 },
        ],
      },
    ],
  };

  const existing = makeStorage({
    'wirecam.s100cal': JSON.stringify({ T2: 66.2 }),
    'wirecam.feed': JSON.stringify({ cpm: 25.1 }),
    'wirecam.drawing': JSON.stringify({ tolL: 0.3, tolA: 0.8, by: 'Alex', notes: '' }),
    'wirecam.noRisk': '1',
  });

  const validated = validateSetupBackup(oldBackup);
  assert.equal(validated.version, 1);
  assert.equal(validated.date, '2026-06-01');
  assert.deepEqual(validated.skipped, []);
  assert.equal(validated.library.length, 1);

  const written = applySetupBackup(validated, existing);
  assert.deepEqual(written, [
    'wirecam.program',
    'wirecam.control',
    'wirecam.machine',
    'wirecam.app',
  ]);
  assert.deepEqual(JSON.parse(existing.getItem('wirecam.program')), { bendF: 2400 });
  assert.deepEqual(JSON.parse(existing.getItem('wirecam.s100cal')), { T2: 66.2 });
  assert.deepEqual(JSON.parse(existing.getItem('wirecam.feed')), { cpm: 25.1 });
  assert.deepEqual(JSON.parse(existing.getItem('wirecam.drawing')), {
    tolL: 0.3,
    tolA: 0.8,
    by: 'Alex',
    notes: '',
  });
  assert.equal(existing.getItem('wirecam.noRisk'), '1');
});

test('setup import validation rejects malformed envelopes and safely filters bad fields', () => {
  for (const bad of [
    null,
    'not an object',
    [],
    { app: 'Other app', v: 1 },
    { app: 'Wire Bender setup', v: 0 },
    { app: 'Wire Bender setup', v: '2' },
    { app: 'Wire Bender setup', v: 2, library: 'not-an-array' },
  ]) {
    assert.throws(() => validateSetupBackup(bad));
  }

  const polluted = JSON.parse(
    JSON.stringify({
      app: 'Wire Bender setup',
      v: 2,
      date: 1700000000000,
      program: 'corrupted',
      s100cal: { T1: 66.5, T2: -10, T3: 'bad' },
      setup: { date: 123, settings: 'not-an-object' },
      setup_backups: [
        { date: 1, ver: 'v1', settings: { 100: 66 } },
        { date: 2, ver: 'v2' },
        { date: 3, ver: 'v3', settings: { 100: 67 } },
        { date: 4, ver: 'v4', settings: { 100: 68 } },
        { date: 5, ver: 'v5', settings: { 100: 69 } },
        { date: 6, ver: 'v6', settings: { 100: 70 } },
        { date: 7, ver: 'v7', settings: { 100: 71 } },
      ],
      machgroups: { Head: 'head', Bad: 'unknown-group' },
      program_fc: 'invalid-mode',
      fpcheck: 'yes',
      drawing: { tolL: -3, tolA: 0.5, by: 'Sam', notes: 'OK' },
      library: [
        null,
        { id: '../escape', name: 'Bad ID', pts: [{ x: 0, y: 0, z: 0 }] },
        { id: '..', name: 'Dotdot ID', pts: [{ x: 0, y: 0, z: 0 }] },
        { id: 'no-pts', name: 'Missing points' },
      ],
    }),
  );
  // Inject a prototype-polluting own key as JSON.parse does for {"__proto__": ...}
  polluted.feed = JSON.parse('{"cpm":25,"__proto__":{"polluted":true}}');

  const validated = validateSetupBackup(polluted);
  assert.equal(validated.date, null);
  assert.deepEqual(validated.skipped.sort(), ['fpcheck', 'program', 'program_fc', 'setup']);

  const store = makeStorage({ 'wirecam.program': JSON.stringify({ keep: true }) });
  applySetupBackup(validated, store);

  assert.deepEqual(JSON.parse(store.getItem('wirecam.program')), { keep: true });
  assert.deepEqual(JSON.parse(store.getItem('wirecam.s100cal')), { T1: 66.5 });
  assert.equal(store.getItem('wirecam.setup'), null);
  assert.equal(JSON.parse(store.getItem('wirecam.setup.backups')).length, 5);
  assert.deepEqual(JSON.parse(store.getItem('wirecam.machgroups')), { Head: 'head' });
  assert.deepEqual(JSON.parse(store.getItem('wirecam.drawing')), {
    tolL: 0.5,
    tolA: 0.5,
    by: 'Sam',
    notes: 'OK',
  });
  const feedStored = JSON.parse(store.getItem('wirecam.feed'));
  assert.equal(feedStored.cpm, 25);
  assert.equal(Object.prototype.hasOwnProperty.call(feedStored, '__proto__'), false);
  assert.equal({}.polluted, undefined);

  assert.equal(validated.library.length, 2);
  assert.equal(validated.library[0].id, undefined);
  assert.equal(validated.library[0].name, 'Bad ID');
  assert.equal(validated.library[1].id, undefined);
  assert.equal(validated.library[1].name, 'Dotdot ID');
});

test('library import error recovery clicks #libImp rather than the single-part #imp input', () => {
  const clicked = [];
  const inputs = {
    '#libImp': { id: 'libImp', click: () => clicked.push('#libImp') },
    '#imp': { id: 'imp', click: () => clicked.push('#imp') },
  };
  const chosen = retryLibraryImport((sel) => inputs[sel] || null);
  assert.equal(chosen, inputs['#libImp']);
  assert.deepEqual(clicked, ['#libImp']);

  const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8');
  assert.match(html, /<input\b[^>]*\bid="libImp"/, 'app/index.html must define #libImp');

  const designSrc = fs.readFileSync(path.join(APP, 'design.js'), 'utf8');
  assert.doesNotMatch(
    designSrc,
    /#lImp\b/,
    'stale #lImp selector must not remain in app/design.js',
  );
  assert.match(
    designSrc,
    /That file could not be read as a library\.[\s\S]*?retryLibraryImport\(\$\)/,
    'library import error toast must recover via retryLibraryImport($)',
  );
});

test('a setup backup brings back every part of a large library', () => {
  const library = Array.from({ length: 1500 }, (_, i) => ({
    id: `p${i}`,
    name: `Part ${i}`,
    pts: [
      { x: 0, y: 0, z: 0 },
      { x: 10 + i, y: 0, z: 0 },
    ],
  }));
  const { library: read, skipped } = validateSetupBackup({
    app: 'Wire Bender setup',
    v: 1,
    library,
  });
  assert.equal(read.length, 1500);
  assert.deepEqual(skipped, []);
});

test('stripUnsafeKeys drops unsafe keys and stops returning raw subtrees past depth 32', () => {
  let inner = JSON.parse('{"__proto__":{"polluted":true},"ok":1}');
  for (let i = 0; i < 36; i++) inner = { next: inner };
  const validated = validateSetupBackup({
    app: 'Wire Bender setup',
    v: 2,
    program: inner,
  });
  let cur = validated.program;
  while (cur && cur.next) cur = cur.next;
  assert.equal(cur, undefined, 'subtree past depth 32 is dropped instead of returned raw');
});
