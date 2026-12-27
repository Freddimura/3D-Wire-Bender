/* Tests for desktop/store.js (DiskStore atomic persistence, parts library, corrupt-file resilience). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DiskStore } = require('../desktop/store.js');

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wire-bender-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function silenceConsoleWarn(t) {
  const orig = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  t.after(() => {
    console.warn = orig;
  });
  return warnings;
}

test('DiskStore persists and reloads KV settings atomically without leftover temp files', (t) => {
  const dir = makeTempDir(t);
  const store = new DiskStore(dir);
  t.after(() => store.flushSync());

  store.setKV('wirecam.lang', 'de');
  store.setKV('wirecam.count', 42);
  store.setKV('', 'ignored');
  store.setKV(null, 'ignored');
  store.flushSync();

  const snapshot = store.getAllKV();
  assert.deepEqual(snapshot, { 'wirecam.lang': 'de', 'wirecam.count': '42' });
  snapshot['wirecam.lang'] = 'mutated';
  assert.equal(store.getAllKV()['wirecam.lang'], 'de');

  const dataFiles = fs.readdirSync(store.dataDir);
  assert.ok(dataFiles.includes('settings.json'));
  assert.equal(
    dataFiles.filter((name) => name.endsWith('.tmp')).length,
    0,
    'atomic write should not leave .tmp files',
  );

  const reloaded = new DiskStore(dir);
  assert.deepEqual(reloaded.getAllKV(), { 'wirecam.lang': 'de', 'wirecam.count': '42' });

  reloaded.setKV('wirecam.count', null);
  reloaded.deleteKV('wirecam.lang');
  reloaded.deleteKV('wirecam.missing');
  reloaded.flushSync();

  const afterDelete = new DiskStore(dir);
  assert.deepEqual(afterDelete.getAllKV(), {});
});

test('DiskStore debounced KV flush writes settings to disk', async (t) => {
  const dir = makeTempDir(t);
  const store = new DiskStore(dir);
  t.after(() => store.flushSync());

  store.setKV('wirecam.theme', 'dark');
  store.setKV('wirecam.theme', 'light');
  await saved(store);

  const reloaded = new DiskStore(dir);
  assert.equal(reloaded.getAllKV()['wirecam.theme'], 'light');
});

/* count the synchronous disk calls while fn runs: they hold up the process that feeds the serial port */
async function syncCalls(t, fn) {
  const mocks = [t.mock.method(fs, 'writeFileSync'), t.mock.method(fs, 'fsyncSync')];
  await fn();
  const calls = mocks.map((m) => m.mock.callCount());
  t.mock.restoreAll();
  return calls;
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/* hold the next background write at its start, as a slow disk would: returns once it waits there, with the
   function that lets it go on (a store that writes no such way fails here instead of hanging) */
async function slowDisk(t, store) {
  const { open } = fs.promises;
  let release = () => {};
  const mock = t.mock.method(fs.promises, 'open', async (...args) => {
    await new Promise((resolve) => (release = () => resolve(undefined)));
    return open(...args);
  });
  for (let i = 0; i < 100 && !mock.mock.callCount(); i++) await wait(10);
  assert.equal(mock.mock.callCount(), 1, 'a background write started');
  return async () => {
    mock.mock.restore();
    release();
    await store._kvWrite;
  };
}
/* wait until the background writes are through: 150 ms after a change plus the write itself, which takes longer on
   a slow disk than any fixed time allowed for it */
async function saved(store) {
  const until = Date.now() + 10_000;
  while ((store._kvTimer || store._kvWrite) && Date.now() < until) await wait(10);
}
const onDisk = (store) => JSON.parse(fs.readFileSync(store.kvFile, 'utf8'));

test('settings are saved in the background, without a synchronous write', async (t) => {
  const store = new DiskStore(makeTempDir(t));
  const calls = await syncCalls(t, async () => {
    store.setKV('wirecam.lastA', '1');
    await saved(store);
    store.setKV('wirecam.lastA', '2');
    await saved(store);
  });
  assert.deepEqual(calls, [0, 0]);
  assert.deepEqual(onDisk(store), { 'wirecam.lastA': '2' });
  assert.equal(store._kvDirty, false);
  assert.deepEqual(
    fs.readdirSync(store.dataDir).filter((name) => name.endsWith('.tmp')),
    [],
  );
});

test('a change during a background write is saved by the next one', async (t) => {
  const store = new DiskStore(makeTempDir(t));
  store.setKV('wirecam.lastA', '1');
  const goOn = await slowDisk(t, store);
  store.setKV('wirecam.lastA', '2');
  await goOn();
  assert.equal(store._kvDirty, true, 'the write held the older value');
  await saved(store);
  assert.deepEqual(onDisk(store), { 'wirecam.lastA': '2' });
});

test('a flush on quit wins over a background write still under way', async (t) => {
  const store = new DiskStore(makeTempDir(t));
  store.setKV('wirecam.lastA', '1');
  const goOn = await slowDisk(t, store);
  store.setKV('wirecam.lastA', '2');
  store.flushSync();
  assert.deepEqual(onDisk(store), { 'wirecam.lastA': '2' });
  await goOn();
  assert.deepEqual(onDisk(store), { 'wirecam.lastA': '2' }, 'the older copy did not replace it');
  assert.deepEqual(
    fs.readdirSync(store.dataDir).filter((name) => name.endsWith('.tmp')),
    [],
  );
});

test('a failed background write is tried again with the next change', async (t) => {
  const store = new DiskStore(makeTempDir(t));
  const errors = t.mock.method(console, 'error', () => {});
  const open = t.mock.method(fs.promises, 'open', async () => {
    throw new Error('disk full');
  });
  store.setKV('wirecam.lastA', '1');
  await wait(400);
  assert.equal(errors.mock.callCount(), 1, 'one message, not one every 150 ms');
  assert.equal(store._kvDirty, true);
  open.mock.restore();
  store.setKV('wirecam.lang', 'de');
  await saved(store);
  assert.deepEqual(onDisk(store), { 'wirecam.lastA': '1', 'wirecam.lang': 'de' });
});

test('a failed settings write is told once, until a write works again', async (t) => {
  const told = [];
  const store = new DiskStore(makeTempDir(t), { onSaveFailed: (reason) => told.push(reason) });
  t.mock.method(console, 'error', () => {});
  const fail = async () => {
    throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
  };
  const open = t.mock.method(fs.promises, 'open', fail);
  store.setKV('wirecam.lastA', '1');
  await saved(store);
  store.setKV('wirecam.lastA', '2');
  await saved(store);
  assert.deepEqual(told, ['ENOSPC']);
  open.mock.restore();
  store.setKV('wirecam.lastA', '3');
  await saved(store);
  t.mock.method(fs.promises, 'open', fail);
  store.setKV('wirecam.lastA', '4');
  await saved(store);
  assert.deepEqual(told, ['ENOSPC', 'ENOSPC']);
});

test('parts and the window place are saved without a synchronous write', async (t) => {
  const store = new DiskStore(makeTempDir(t), { windowSaveDelayMs: 0 });
  const calls = await syncCalls(t, async () => {
    /* two saves of one part at once: the newer one stays */
    await Promise.all([
      store.savePart('a', { name: 'older' }),
      store.savePart('b', { name: 'other' }),
      store.savePart('a', { name: 'newer' }),
    ]);
    store.saveWindowState({ width: 800, height: 600 });
    const until = Date.now() + 10_000;
    while (store._winDirty && Date.now() < until) await wait(5);
  });
  assert.deepEqual(calls, [0, 0]);
  assert.deepEqual(
    store
      .listParts()
      .map((p) => p.name)
      .sort(),
    ['newer', 'other'],
  );
  assert.equal(new DiskStore(path.dirname(store.dataDir)).getWindowState().width, 800);
  /* a delete after a save that is still under way wins */
  await Promise.all([store.savePart('a', { name: 'again' }), store.deletePart('a')]);
  assert.deepEqual(
    store.listParts().map((p) => p.name),
    ['other'],
  );
});

test('a part save still under way is finished on quit', async (t) => {
  const store = new DiskStore(makeTempDir(t));
  const saving = store.savePart('a', { name: 'last' });
  store.flushSync();
  assert.equal(store.listParts()[0].name, 'last');
  await saving;
  assert.equal(store.listParts()[0].name, 'last');
});

test('DiskStore parts library supports CRUD, versioning/updates, sorting, and safe IDs', async (t) => {
  const dir = makeTempDir(t);
  const store = new DiskStore(dir);

  const older = await store.savePart('bracket-a', { name: 'Bracket A', version: 1, updated: 1000 });
  assert.equal(older.id, 'bracket-a');
  await store.savePart('clip-b', { name: 'Clip B', version: 1, updated: 2000 });

  let parts = store.listParts();
  assert.deepEqual(
    parts.map((p) => p.id),
    ['clip-b', 'bracket-a'],
  );

  // Update an existing part to a newer version and timestamp
  const updated = await store.savePart('bracket-a', {
    name: 'Bracket A rev 2',
    version: 2,
    updated: 3000,
  });
  assert.equal(updated.version, 2);

  parts = store.listParts();
  assert.deepEqual(
    parts.map((p) => [p.id, p.version]),
    [
      ['bracket-a', 2],
      ['clip-b', 1],
    ],
  );

  // Unsafe path characters are sanitized so files stay inside partsDir
  const sanitized = await store.savePart('../escape/part?1', { name: 'Safe', updated: 4000 });
  assert.doesNotMatch(sanitized.id, /[\\/]/);
  assert.ok(fs.existsSync(path.join(store.partsDir, `${sanitized.id}.json`)));
  assert.equal(
    (await store.savePart(sanitized.id, { name: 'Safe', updated: 4000 })).id,
    sanitized.id,
    'a cleaned ID maps to itself',
  );

  // IDs that clean to the same name keep separate files
  const a = await store.savePart('hook a', { name: 'A' }),
    b = await store.savePart('hook_a', { name: 'B' }),
    long1 = await store.savePart('x'.repeat(80) + '1', { name: 'L1' }),
    long2 = await store.savePart('x'.repeat(80) + '2', { name: 'L2' });
  assert.notEqual(a.id, b.id);
  assert.notEqual(long1.id, long2.id);
  assert.ok(long1.id.length <= 80);
  const names = store.listParts().map((p) => p.name);
  for (const n of ['A', 'B', 'L1', 'L2']) assert.ok(names.includes(n), n);
  for (const p of [a, b, long1, long2]) await store.deletePart(p.id);

  // Invalid IDs are rejected
  for (const badId of ['', '.', '..', null, undefined]) {
    await assert.rejects(store.savePart(badId, { name: 'Bad' }), /Invalid part ID/);
    await assert.rejects(store.deletePart(badId), /Invalid part ID/);
  }

  // Delete existing and missing parts
  assert.equal(await store.deletePart('clip-b'), true);
  assert.equal(await store.deletePart('does-not-exist'), true);
  assert.deepEqual(
    store.listParts().map((p) => p.id),
    [sanitized.id, 'bracket-a'],
  );
  assert.equal(fs.readdirSync(store.partsDir).filter((name) => name.endsWith('.tmp')).length, 0);
});

test('DiskStore persists window state and falls back to defaults when missing or corrupt', (t) => {
  const dir = makeTempDir(t);
  const warnings = silenceConsoleWarn(t);
  const store = new DiskStore(dir);
  t.after(() => store.flushSync());

  assert.deepEqual(store.getWindowState(), { width: 1440, height: 900, maximized: false });

  store.saveWindowState({ x: 50, y: 80, width: 1200, height: 800, maximized: true });
  store.flushSync();
  assert.deepEqual(store.getWindowState(), {
    x: 50,
    y: 80,
    width: 1200,
    height: 800,
    maximized: true,
  });

  fs.writeFileSync(store.winFile, '{corrupt json', 'utf8');
  assert.deepEqual(store.getWindowState(), { width: 1440, height: 900, maximized: false });
  assert.ok(warnings.some((w) => w.includes('window-state.json')));
});

test('DiskStore tolerates corrupt settings.json and corrupt or non-JSON part files', (t) => {
  const dir = makeTempDir(t);
  const warnings = silenceConsoleWarn(t);
  const dataDir = path.join(dir, 'data');
  const partsDir = path.join(dataDir, 'parts');
  fs.mkdirSync(partsDir, { recursive: true });

  fs.writeFileSync(path.join(dataDir, 'settings.json'), '{not valid json', 'utf8');
  fs.writeFileSync(path.join(partsDir, 'corrupt.json'), '{{{', 'utf8');
  fs.writeFileSync(path.join(partsDir, 'notes.txt'), 'not a part', 'utf8');
  fs.writeFileSync(
    path.join(partsDir, 'no-id.json'),
    JSON.stringify({ name: 'Recovered', updated: 500 }),
    'utf8',
  );
  fs.mkdirSync(path.join(partsDir, 'nested.json'));

  const store = new DiskStore(dir);
  assert.deepEqual(store.getAllKV(), {});
  // The damaged file is kept beside the original, so the next save does not destroy it
  const kept = fs.readdirSync(dataDir).filter((f) => f.startsWith('settings.json.bad-'));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(dataDir, kept[0]), 'utf8'), '{not valid json');

  const parts = store.listParts();
  assert.equal(parts.length, 1);
  assert.equal(parts[0].id, 'no-id');
  assert.equal(parts[0].name, 'Recovered');
  assert.ok(warnings.some((w) => w.includes('settings.json')));
  assert.ok(warnings.some((w) => w.includes('corrupt.json')));

  // Primitive JSON value in settings.json also falls back cleanly
  fs.writeFileSync(path.join(dataDir, 'settings.json'), '"just a string"', 'utf8');
  assert.deepEqual(new DiskStore(dir).getAllKV(), {});
  // A top-level array is not a settings object either
  fs.writeFileSync(path.join(dataDir, 'settings.json'), '["a"]', 'utf8');
  assert.deepEqual(new DiskStore(dir).getAllKV(), {});
});

test('concurrent window state saves and pending part deletes stay consistent', async (t) => {
  const dir = makeTempDir(t);
  const store = new DiskStore(dir, { windowSaveDelayMs: 0 });
  for (let i = 0; i < 10; i++) store.saveWindowState({ x: i, y: i, width: 1000 + i, height: 700 });
  const until = Date.now() + 10_000;
  while ((store._winDirty || store._winWrite) && Date.now() < until) await wait(5);
  assert.equal(store.getWindowState().width, 1009);
  assert.equal(
    fs.readdirSync(store.dataDir).filter((f) => f.endsWith('.tmp')).length,
    0,
    'no leftover temp files',
  );

  // Reserved Windows names are hashed so they never collide with device files
  const con = await store.savePart('CON', { name: 'ConPart' });
  assert.notEqual(con.id.toUpperCase(), 'CON');
  const nul = await store.savePart('NUL', { name: 'NulPart' });
  assert.notEqual(nul.id.toUpperCase(), 'NUL');

  // Pending delete is flushed by flushSync and hidden immediately in listParts
  const delPromise = store.deletePart(con.id);
  assert.ok(!store.listParts().some((p) => p.id === con.id));
  store.flushSync();
  await delPromise;
  assert.ok(!new DiskStore(dir).listParts().some((p) => p.id === con.id));

  // JSON array part file is skipped cleanly
  fs.writeFileSync(path.join(store.partsDir, 'array-part.json'), '[1,2,3]', 'utf8');
  assert.ok(!store.listParts().some((p) => p.id === 'array-part'));

  // deleteKV ignores prototype properties
  assert.doesNotThrow(() => store.deleteKV('toString'));
  assert.equal(typeof store.getAllKV().toString, 'function');
});
