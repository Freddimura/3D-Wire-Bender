'use strict';

/* When the app looks for a new version, downloads it and installs it. The app runs a machine from this same
   process, so nothing is downloaded or installed while a serial port is open: a download that is running when
   the machine is connected is dropped and starts again later. Where the new version comes from and how it is
   installed differs per system: desktop/update-source.js. */

/**
 * @typedef {object} UpdateState what the page shows (app/update-core.js puts it into words)
 * @property {'off' | 'idle' | 'checking' | 'current' | 'waiting' | 'downloading' | 'ready' | 'failed'} phase
 *   off: not an installed app; waiting: found, but the machine is connected
 * @property {string} version the new version, '' when none is known
 * @property {number} percent of the download
 * @property {'restart' | 'open'} how what installing does: restart the app, or open the installer
 * @property {boolean} byHand the user asked for this look, so its outcome is told even when there is nothing new
 */
/**
 * @typedef {object} UpdateSource
 * @property {'restart' | 'open'} how
 * @property {() => Promise<string | null>} check the version of a newer release, or null
 * @property {(onPercent: (percent: number) => void, signal: AbortSignal) => Promise<unknown>} download
 * @property {() => Promise<unknown>} prepare the user asked to install, the app is about to close
 * @property {() => void} finish the app's windows are closed after `prepare`
 */

const MINUTE = 60_000;
const FIRST_LOOK_MS = 10_000;
const LOOK_EVERY_MS = 6 * 60 * MINUTE;
/* after a failure (no internet yet, a release being replaced) */
const RETRY_MS = 30 * MINUTE;

class Updater {
  /**
   * @param {object} options
   * @param {UpdateSource | null} options.source null: this copy cannot update itself (npm start)
   * @param {() => boolean} options.isConnected a serial port is open
   * @param {() => boolean} options.isEnabled the setting: look by itself
   * @param {(state: UpdateState) => void} options.onState
   * @param {() => void} options.quit close the app the normal way, which asks first while a program runs
   * @param {() => number} [options.now]
   */
  constructor({ source, isConnected, isEnabled, onState, quit, now = Date.now }) {
    this.source = source;
    this.isConnected = isConnected;
    this.isEnabled = isEnabled;
    this.onState = onState;
    this.quit = quit;
    this.now = now;
    this.lookedAt = -Infinity;
    this.isInstalling = false;
    this.preparing = false;
    /** @type {AbortController | null} */
    this.downloading = null;
    /** @type {UpdateState} */
    this.state = {
      phase: source ? 'idle' : 'off',
      version: '',
      percent: 0,
      how: source ? source.how : 'restart',
      byHand: false,
    };
  }

  /** Start looking: shortly after the start of the app, then every few hours. */
  start() {
    if (!this.source) return;
    setTimeout(() => this.tick(), FIRST_LOOK_MS).unref();
    setInterval(() => this.tick(), MINUTE).unref();
  }

  /** Look again when it is time to, or when a version was waiting for the machine to be disconnected. */
  async tick() {
    const { phase, byHand } = this.state;
    if (phase === 'ready' || phase === 'checking' || phase === 'downloading') return;
    if (phase === 'waiting' && (byHand || this.isEnabled())) {
      if (!this.isConnected()) await this.look(byHand);
      return;
    }
    const wait = phase === 'failed' ? RETRY_MS : LOOK_EVERY_MS;
    if (this.isEnabled() && this.now() - this.lookedAt >= wait) await this.look(false);
  }

  /**
   * Look for a new version and download it.
   * @param {boolean} byHand
   */
  async look(byHand) {
    if (!this.source) return;
    if (['checking', 'downloading', 'ready'].includes(this.state.phase)) {
      /* asked again: the page tells where it stands, every time */
      this.set({ byHand: false });
      this.set({ byHand });
      return;
    }
    this.lookedAt = this.now();
    this.set({ phase: 'checking', percent: 0, byHand });
    let version = '';
    try {
      version = (await this.source.check()) || '';
      if (!version) return this.set({ phase: 'current', version });
      if (this.isConnected()) return this.set({ phase: 'waiting', version });
      await this.download(version);
    } catch (err) {
      console.warn('[update]', err && err.message ? err.message : err);
      this.set({ phase: 'failed', version });
    }
  }

  /** @param {string} version */
  async download(version) {
    const stop = new AbortController();
    this.downloading = stop;
    this.set({ phase: 'downloading', version, percent: 0 });
    try {
      await this.source.download((percent) => {
        const whole = Math.floor(percent);
        if (!stop.signal.aborted && whole !== this.state.percent) this.set({ percent: whole });
      }, stop.signal);
      this.set({ phase: 'ready', percent: 100 });
    } catch (err) {
      if (!stop.signal.aborted) throw err;
      this.set({ phase: 'waiting' });
    } finally {
      this.downloading = null;
    }
  }

  /** The machine is about to be connected: it gets the computer to itself. */
  machineConnecting() {
    if (this.downloading) this.downloading.abort();
  }

  /**
   * The user asked to install the downloaded version now. The app closes for it.
   * @returns {Promise<'closing' | 'connected' | 'failed' | 'not-ready'>}
   */
  async install() {
    if (this.state.phase !== 'ready') return 'not-ready';
    if (this.preparing || this.isInstalling) return 'closing';
    if (this.isConnected()) return 'connected';
    this.preparing = true;
    try {
      await this.source.prepare();
    } catch (err) {
      console.warn('[update]', err && err.message ? err.message : err);
      return 'failed';
    } finally {
      this.preparing = false;
    }
    if (this.isConnected()) return 'connected';
    this.isInstalling = true;
    this.quit();
    return 'closing';
  }

  /** The user kept the app open after all (a program was running). */
  stayOpen() {
    this.isInstalling = false;
  }

  /** The windows are closed and the app ends. */
  closed() {
    if (this.isInstalling) this.source.finish();
  }

  /** @param {Partial<UpdateState>} change */
  set(change) {
    this.state = { ...this.state, ...change };
    this.onState(this.state);
  }
}

module.exports = { Updater, FIRST_LOOK_MS, LOOK_EVERY_MS, RETRY_MS };
