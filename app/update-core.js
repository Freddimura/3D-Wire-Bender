/* Wire Bender: what the app says about its own updates (no DOM; also runs in Node for the tests). The desktop
   shell looks for, downloads and installs a new version (desktop/updater.js) and hands its state to the page;
   this puts that state into words for Settings › App, and picks what is worth a message. */
(function (root) {
  'use strict';

  /**
   * @typedef {object} UpdateState see desktop/updater.js
   * @property {string} phase
   * @property {string} version the new version, '' when none is known
   * @property {number} percent
   * @property {string} how 'restart' or 'open'
   * @property {boolean} byHand
   */

  /** @param {UpdateState} state */
  const isReady = (state) => state.phase === 'ready';

  /** @param {UpdateState} state @returns {string} */
  function installLabel(state) {
    return state.how === 'open' ? 'Close and open the installer' : 'Restart and install';
  }

  /** @param {UpdateState} state @returns {string} */
  function readyText(state) {
    return state.how === 'open'
      ? `Version ${state.version} is downloaded. Open its installer and drag Wire Bender onto Applications to replace this version.`
      : `Version ${state.version} is downloaded. It is installed when you close Wire Bender.`;
  }

  /** @param {UpdateState} state @returns {string} */
  function failedText(state) {
    return state.version
      ? `Could not download version ${state.version}. The app tries again later.`
      : 'Could not look for a new version. Check the internet connection.';
  }

  /**
   * The line and the button in Settings › App.
   * @param {UpdateState} state
   * @param {string} current the version that runs now
   * @returns {{ text: string, button: string, does: 'check' | 'install' | null }} does null: nothing to press now
   */
  function describe(state, current) {
    const look = /** @type {const} */ ({ button: 'Look for a new version', does: 'check' });
    const wait = { button: look.button, does: null };
    switch (state.phase) {
      case 'off':
        return { text: 'Only the installed app looks for new versions.', ...wait };
      case 'checking':
        return { text: 'Looking for a new version…', ...wait };
      case 'current':
        return { text: `Version ${current} is the newest.`, ...look };
      case 'waiting':
        return { text: waitingText(state), ...look };
      case 'downloading':
        return { text: `Downloading version ${state.version}: ${state.percent} %`, ...wait };
      case 'ready':
        return { text: readyText(state), button: installLabel(state), does: 'install' };
      case 'failed':
        return { text: failedText(state), ...look };
      default:
        return { text: `This is version ${current}.`, ...look };
    }
  }

  /** @param {UpdateState} state @returns {string} */
  function waitingText(state) {
    return `Version ${state.version} is out. It downloads when the machine is disconnected.`;
  }

  /**
   * The message for a change of state, or null when it is not worth one. A new version is told when it is found
   * and when it is downloaded; that there is nothing new, or no internet, only to a user who asked.
   * @param {UpdateState} state
   * @param {UpdateState | null} before
   * @param {string} current the version that runs now
   * @returns {{ text: string, install?: string, pop?: boolean } | null} install: the label of the button to install
   */
  function announce(state, before, current) {
    const isSame =
      before &&
      before.phase === state.phase &&
      before.version === state.version &&
      (before.byHand || !state.byHand);
    if (isSame) return null;
    /* dropped for the machine and taken up again: it was told the first time */
    const isKnown = Boolean(before && before.version && before.version === state.version);
    switch (state.phase) {
      case 'waiting':
        return isKnown && !state.byHand ? null : { text: waitingText(state), pop: true };
      case 'downloading':
        return isKnown && !state.byHand
          ? null
          : { text: `Version ${state.version} is out. It is downloading now.`, pop: true };
      case 'ready':
        return { text: readyText(state), install: installLabel(state) };
      case 'current':
      case 'failed':
        return state.byHand ? { text: describe(state, current).text, pop: true } : null;
      default:
        return null;
    }
  }

  /**
   * What to tell when installing did not start.
   * @param {string} answer of the desktop shell
   * @returns {string | null}
   */
  function refusal(answer) {
    if (answer === 'connected')
      return 'Disconnect the machine first, then install the new version.';
    if (answer === 'failed') return 'Could not open the installer.';
    return null;
  }

  const API = { isReady, describe, announce, refusal };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else /** @type {any} */ (root).WBUpdateCore = API;
})(typeof window !== 'undefined' ? window : globalThis);
