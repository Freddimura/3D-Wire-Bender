// Use the real Electron entry point with a disposable profile and no access to USB serial.
const { app, dialog } = require('electron');
const { SerialManager } = require('../../desktop/serial');

const profile = app.commandLine.getSwitchValue('user-data-dir');
if (!profile) throw new Error('The smoke test requires a temporary Electron profile');
app.setPath('userData', profile);
SerialManager.prototype.list = async function () {
  return [];
};
SerialManager.prototype.open = async function () {
  throw new Error('Native serial is disabled in the simulator smoke test');
};
/* Nobody answers a native dialog here. Closing the app while a program runs asks first (main.js), so a test that
   failed in the middle of a run hung on that question until its time was up, and the real error was lost. Answer
   with "Hold and close"; a test about a dialog puts its own answer in place. */
dialog.showMessageBoxSync = () => 1;

/* --test-update: a stand-in for the releases on GitHub with version 9.9.9, for updates.test.js. The download ends
   when the test says so, and what the app does with it is noted in testUpdate. */
if (app.commandLine.hasSwitch('test-update')) {
  const testUpdate = { finished: false, endDownload: () => {} };
  /** @type {any} */ (globalThis).testUpdate = testUpdate;
  require('../../desktop/update-source').updateSource = () => ({
    how: 'restart',
    check: async () => '9.9.9',
    download: (onPercent) => {
      onPercent(40);
      return new Promise((resolve) => (testUpdate.endDownload = () => resolve(undefined)));
    },
    prepare: async () => {},
    finish: () => (testUpdate.finished = true),
  });
}

require('../../desktop/main');
