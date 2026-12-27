/* When the app looks for a new version, downloads and installs it (desktop/updater.js), above all: never while
   the machine is connected. And the Mac's download with its checksum (desktop/update-source.js). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { existsSync } = require('node:fs');
const { mkdtemp, readFile, readdir, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Updater, LOOK_EVERY_MS, RETRY_MS } = require('../desktop/updater.js');
const { RELEASES, diskImage, downloadFile } = require('../desktop/update-source.js');

/* an updater on a stand-in release; the download runs until the test ends it */
function setUp({ newest = '0.3.0' } = {}) {
  const calls = { checks: 0, downloads: 0, prepared: 0, finished: 0, quits: 0 };
  const world = {
    newest,
    connected: false,
    enabled: true,
    time: 0,
    checkFails: false,
    prepareFails: false,
    endDownload: /** @type {(error?: Error) => void} */ (() => {}),
  };
  const phases = [];
  const updater = new Updater({
    source: {
      how: 'restart',
      async check() {
        calls.checks++;
        if (world.checkFails) throw new Error('no internet');
        return world.newest;
      },
      download(onPercent, signal) {
        calls.downloads++;
        onPercent(41.7);
        return new Promise((resolve, reject) => {
          world.endDownload = (error) => (error ? reject(error) : resolve(undefined));
          signal.addEventListener('abort', () => reject(new Error('cancelled')));
        });
      },
      async prepare() {
        calls.prepared++;
        if (world.prepareFails) throw new Error('cannot open');
      },
      finish: () => calls.finished++,
    },
    isConnected: () => world.connected,
    isEnabled: () => world.enabled,
    onState: (state) => phases.push(state.phase),
    quit: () => calls.quits++,
    now: () => world.time,
  });
  return { updater, world, calls, phases };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test.beforeEach((t) => t.mock.method(console, 'warn', () => {}));

test('a new version is found, downloaded and ready, by itself', async () => {
  const { updater, world, phases } = setUp();
  const looking = updater.tick();
  await settle();
  assert.deepEqual(
    [updater.state.phase, updater.state.version, updater.state.percent],
    ['downloading', '0.3.0', 41],
  );
  world.endDownload();
  await looking;
  assert.equal(updater.state.phase, 'ready');
  assert.deepEqual([...new Set(phases)], ['checking', 'downloading', 'ready']);
});

test('with nothing new it looks again after some hours, and after a failure sooner', async () => {
  const { updater, world, calls } = setUp({ newest: null });
  await updater.tick();
  assert.equal(updater.state.phase, 'current');
  world.time = LOOK_EVERY_MS - 1;
  await updater.tick();
  assert.equal(calls.checks, 1);
  world.time = LOOK_EVERY_MS;
  world.checkFails = true;
  await updater.tick();
  assert.deepEqual([calls.checks, updater.state.phase], [2, 'failed']);
  world.time += RETRY_MS;
  world.checkFails = false;
  await updater.tick();
  assert.deepEqual([calls.checks, updater.state.phase], [3, 'current']);
});

test('switched off, it looks only when asked', async () => {
  const { updater, world, calls } = setUp({ newest: null });
  world.enabled = false;
  await updater.tick();
  assert.equal(calls.checks, 0);
  await updater.look(true);
  assert.deepEqual([calls.checks, updater.state.byHand], [1, true]);
});

test('nothing is downloaded while the machine is connected; it follows once it is disconnected', async () => {
  const { updater, world, calls } = setUp();
  world.connected = true;
  await updater.tick();
  assert.deepEqual([updater.state.phase, updater.state.version], ['waiting', '0.3.0']);
  await updater.tick();
  assert.equal(calls.downloads, 0);
  world.connected = false;
  const looking = updater.tick();
  await settle();
  world.endDownload();
  await looking;
  assert.deepEqual([calls.downloads, updater.state.phase], [1, 'ready']);
});

test('connecting the machine drops a running download, and it starts again afterwards', async () => {
  const { updater, world, calls } = setUp();
  const looking = updater.tick();
  await settle();
  updater.machineConnecting();
  world.connected = true;
  await looking;
  assert.equal(updater.state.phase, 'waiting');
  world.connected = false;
  const again = updater.tick();
  await settle();
  world.endDownload();
  await again;
  assert.deepEqual([calls.downloads, updater.state.phase], [2, 'ready']);
});

test('a download that breaks off is a failure, not a new version', async () => {
  const { updater, world } = setUp();
  const looking = updater.tick();
  await settle();
  world.endDownload(new Error('connection lost'));
  await looking;
  assert.deepEqual([updater.state.phase, updater.state.version], ['failed', '0.3.0']);
  assert.equal(await updater.install(), 'not-ready');
});

/* an updater with a downloaded version */
async function setUpReady() {
  const all = setUp();
  const looking = all.updater.tick();
  await settle();
  all.world.endDownload();
  await looking;
  return all;
}

test('installing is refused while the machine is connected', async () => {
  const { updater, world, calls } = await setUpReady();
  world.connected = true;
  assert.equal(await updater.install(), 'connected');
  updater.closed();
  assert.deepEqual([calls.prepared, calls.quits, calls.finished], [0, 0, 0]);
});

test('the installer starts only after the windows have closed', async () => {
  const { updater, calls } = await setUpReady();
  assert.equal(await updater.install(), 'closing');
  assert.deepEqual([calls.quits, calls.finished], [1, 0]);
  updater.closed();
  assert.equal(calls.finished, 1);
});

test('a user who keeps a running program does not get the installer at a later close', async () => {
  const { updater, calls } = await setUpReady();
  await updater.install();
  updater.stayOpen();
  updater.closed();
  assert.equal(calls.finished, 0);
});

test('an installer that does not open leaves the app running', async () => {
  const { updater, world, calls } = await setUpReady();
  world.prepareFails = true;
  assert.equal(await updater.install(), 'failed');
  assert.equal(calls.quits, 0);
});

test('a copy that cannot update itself never looks', async () => {
  const updater = new Updater({
    source: null,
    isConnected: () => false,
    isEnabled: () => true,
    onState: () => assert.fail('no change'),
    quit: () => {},
  });
  updater.start();
  await updater.look(true);
  assert.equal(updater.state.phase, 'off');
});

test('Mac: each processor gets its own disk image, and the name must be a plain file name', () => {
  const files = ['arm64', 'x64'].map((arch) => ({
    url: `Wire-Bender-0.3.0-${arch}.dmg`,
    sha512: '',
  }));
  assert.equal(diskImage(files, 'arm64').url, 'Wire-Bender-0.3.0-arm64.dmg');
  assert.equal(diskImage(files, 'x64').url, 'Wire-Bender-0.3.0-x64.dmg');
  assert.throws(() => diskImage([], 'x64'), /no disk image/);
  assert.throws(
    () => diskImage([{ url: '../../evil-x64.dmg', sha512: '' }], 'x64'),
    /Unexpected file name/,
  );
});

test('Mac: the download is checked, kept once complete, and older ones are removed', async (t) => {
  const content = Buffer.alloc(300_000, 'wire');
  const file = {
    url: 'Wire-Bender-0.3.0-x64.dmg',
    sha512: createHash('sha512').update(content).digest('base64'),
  };
  let requests = 0;
  const server = createServer((_request, response) => {
    requests++;
    response.setHeader('content-length', content.length);
    response.end(content);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const dir = await mkdtemp(join(tmpdir(), 'wire-bender-update-'));
  t.after(async () => {
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(join(dir, 'Wire-Bender-0.2.0-x64.dmg'), 'old');
  const percents = [];
  const options = {
    url: `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/${file.url}`,
    file,
    dir,
    fetch,
    onPercent: (percent) => percents.push(percent),
    signal: new AbortController().signal,
  };
  const target = await downloadFile(options);
  assert.deepEqual(await readFile(target), content);
  assert.deepEqual(await readdir(dir), [file.url]);
  assert.equal(percents.at(-1), 100);

  assert.equal(await downloadFile(options), target);
  assert.equal(requests, 1, 'a complete file is not downloaded twice');

  await writeFile(target, 'cut off');
  await assert.rejects(
    downloadFile({ ...options, file: { ...file, sha512: 'other' } }),
    /does not match its checksum/,
  );
  assert.equal(existsSync(`${target}.part`), false);
});

test('the app looks where the release workflow publishes', () => {
  const { build, dependencies } = require('../package.json');
  const { provider, owner, repo } = build.publish;
  assert.equal(provider, 'github');
  assert.equal(RELEASES, `https://github.com/${owner}/${repo}/releases/download`);
  /* GitHub changes spaces in the name of a release file, and the app would then ask for a file that is not there */
  for (const name of [build.nsis.artifactName, build.dmg.artifactName])
    assert.doesNotMatch(name, /\s/);
  assert.ok(dependencies['electron-updater'], 'part of the packaged app, not a development tool');
});

test('updater guards ready ticks and re-checks machine connection after async prepare()', async () => {
  const ready = await setUpReady();
  const checksBefore = ready.calls.checks;
  await ready.updater.tick();
  assert.equal(ready.calls.checks, checksBefore, 'tick() does not re-check when already ready');

  // Connecting the machine while prepare() runs aborts install instead of quitting
  const race = await setUpReady();
  const origPrepare = race.updater.source.prepare;
  race.updater.source.prepare = async () => {
    race.world.connected = true;
    return origPrepare();
  };
  assert.equal(await race.updater.install(), 'connected');
  assert.equal(race.calls.quits, 0);
});
