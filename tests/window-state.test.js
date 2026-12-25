/* Unit tests for debounced and flushed window-state saving in desktop/store.js. */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { DiskStore } = require('../desktop/store');

function makeTempDir() {
  return mkdtempSync(path.join(tmpdir(), 'wire-bender-winstate-'));
}

function countWindowWrites(spy, winFile) {
  return spy.mock.calls.filter((call) => String(call.arguments[0]).startsWith(winFile)).length;
}

test('debounces rapid window move/resize saves into a single disk write', async (t) => {
  const dir = makeTempDir();
  const writeSpy = t.mock.method(fs, 'writeFileSync');
  const openSpy = t.mock.method(fs.promises, 'open');
  let store;
  try {
    store = new DiskStore(dir, { windowSaveDelayMs: 60 });

    store.saveWindowState({ x: 10, y: 20, width: 1000, height: 700, maximized: false });
    store.saveWindowState({ x: 15, y: 25, width: 1020, height: 710, maximized: false });
    store.saveWindowState({ x: 40, y: 50, width: 1280, height: 820, maximized: false });

    // No synchronous write should have happened during the burst
    assert.equal(countWindowWrites(writeSpy, store.winFile), 0);
    assert.equal(fs.existsSync(store.winFile), false);

    // In-memory state already reflects the latest bounds
    assert.deepEqual(store.getWindowState(), {
      x: 40,
      y: 50,
      width: 1280,
      height: 820,
      maximized: false,
    });

    // Another update before the debounce expires resets the timer
    await delay(30);
    store.saveWindowState({ x: 80, y: 90, width: 1360, height: 860, maximized: true });
    assert.equal(countWindowWrites(writeSpy, store.winFile), 0);

    // Wait past the debounce window for the single coalesced write, which goes in the background
    assert.equal(countWindowWrites(openSpy, store.winFile), 0);
    const until = Date.now() + 10_000;
    while (store._winDirty && Date.now() < until) await delay(10);
    assert.equal(countWindowWrites(openSpy, store.winFile), 1);
    assert.equal(countWindowWrites(writeSpy, store.winFile), 0);

    const onDisk = JSON.parse(readFileSync(store.winFile, 'utf8'));
    assert.deepEqual(onDisk, {
      x: 80,
      y: 90,
      width: 1360,
      height: 860,
      maximized: true,
    });
  } finally {
    if (store) store.flushSync();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('flushWindowStateSync writes pending state immediately and cancels the timer', async (t) => {
  const dir = makeTempDir();
  const writeSpy = t.mock.method(fs, 'writeFileSync');
  let store;
  try {
    store = new DiskStore(dir, { windowSaveDelayMs: 80 });

    store.saveWindowState({ x: 100, y: 120, width: 1100, height: 760, maximized: false });
    assert.equal(countWindowWrites(writeSpy, store.winFile), 0);

    assert.equal(store.flushWindowStateSync(), true);
    assert.equal(countWindowWrites(writeSpy, store.winFile), 1);
    assert.deepEqual(JSON.parse(readFileSync(store.winFile, 'utf8')), {
      x: 100,
      y: 120,
      width: 1100,
      height: 760,
      maximized: false,
    });

    // Second flush with no new changes is a no-op
    assert.equal(store.flushWindowStateSync(), false);
    assert.equal(countWindowWrites(writeSpy, store.winFile), 1);

    // Timer was cancelled so no delayed duplicate write occurs
    await delay(120);
    assert.equal(countWindowWrites(writeSpy, store.winFile), 1);
  } finally {
    if (store) store.flushSync();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('flushSync flushes both KV settings and pending window state, and immediate option writes right away', async (t) => {
  const dir = makeTempDir();
  const writeSpy = t.mock.method(fs, 'writeFileSync');
  let store;
  try {
    store = new DiskStore(dir, { windowSaveDelayMs: 120 });

    store.setKV('wirecam.test', 'ok');
    store.saveWindowState({ x: 12, y: 34, width: 1200, height: 800, maximized: false });
    assert.equal(countWindowWrites(writeSpy, store.winFile), 0);

    store.flushSync();
    assert.equal(countWindowWrites(writeSpy, store.winFile), 1);
    assert.equal(JSON.parse(readFileSync(store.kvFile, 'utf8'))['wirecam.test'], 'ok');
    assert.deepEqual(JSON.parse(readFileSync(store.winFile, 'utf8')), {
      x: 12,
      y: 34,
      width: 1200,
      height: 800,
      maximized: false,
    });

    // Immediate save cancels any queued debounced update and writes synchronously
    store.saveWindowState({ x: 50, y: 60, width: 1220, height: 810, maximized: false });
    store.saveWindowState(
      { x: 75, y: 85, width: 1400, height: 900, maximized: true },
      { immediate: true },
    );
    assert.equal(countWindowWrites(writeSpy, store.winFile), 2);

    await delay(160);
    assert.equal(countWindowWrites(writeSpy, store.winFile), 2);

    // A fresh DiskStore reads back the flushed state
    const reloaded = new DiskStore(dir);
    assert.deepEqual(reloaded.getWindowState(), {
      x: 75,
      y: 85,
      width: 1400,
      height: 900,
      maximized: true,
    });
  } finally {
    if (store) store.flushSync();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
