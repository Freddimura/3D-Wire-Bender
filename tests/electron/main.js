// Use the real Electron entry point with a disposable profile and no access to USB serial.
const { app } = require('electron');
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

require('../../desktop/main');
