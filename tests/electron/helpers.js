'use strict';

/* Shared start-up for the Electron tests, so every test file launches the same test build the same way. */
const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { _electron: electron } = require('playwright');

/**
 * Launch the test build (main.js in this folder: the real entry point with native serial disabled)
 * on a throw-away profile.
 * @param {string} profile directory for the Electron profile, made by the test
 * @param {string[]} [more] further command-line switches (main.js in this folder reads --test-update)
 */
function launch(profile, more = []) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return electron.launch({
    executablePath: require('electron'),
    env,
    args: [
      join(__dirname, 'main.js'),
      `--user-data-dir=${profile}`,
      // the interface follows the system language on a fresh profile: the tests read English whatever the machine speaks
      '--lang=en-US',
      // Xvfb has no hardware GPU. Select ANGLE's software renderer explicitly.
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      ...more,
    ],
    timeout: 30_000,
  });
}

/**
 * Write the stored settings the app starts with (data/settings.json in the profile). Call it before launch.
 * @param {string} profile
 * @param {Record<string, string>} settings stored `wirecam.*` keys and their values
 */
async function seedSettings(profile, settings) {
  await mkdir(join(profile, 'data'), { recursive: true });
  await writeFile(join(profile, 'data', 'settings.json'), JSON.stringify(settings));
}

module.exports = { launch, seedSettings };
