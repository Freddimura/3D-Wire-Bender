/* Wire Bender: the GRBL sender (no DOM; also runs in Node). It streams lines to a GRBL 1.1 board with the
   character-counting protocol (or one line at a time, 'ping'), matches every ok and error to its line, sends the
   realtime bytes, reads status reports, alarms and resets, and runs the loaded program (the job).

   PROTECTED CODE (CLAUDE.md, "Safety first"): streaming, feed hold, cycle start, soft reset and the interlock
   checks live here. Change it only with the owner's go-ahead, and test it against the GRBL simulator first
   (tests/grbl-sender.test.js, then the Electron run-safety tests).

   createSender(env) talks to the rest of the app only through env:
     env.cfg()          → {proto, rx, verbose}   'ping' or character counting, receive buffer bytes, console detail
     env.log(text, kind) console line ('tx', 'rx', 'info', 'err')
     env.toast(text)     short message to the operator
     env.interlock()    → string                 why nothing may move now ('' = fine): E-stop, driver alarm, lid
     env.jobBlock()     → string                 optional: why a program may not start or resume ('' = fine), e.g. not homed
     env.feed()         → {gate, ack, prb, status} the feed monitor's hooks (feed.js), read at each call
     env.errorText(code), env.alarmText(code)    GRBL error and alarm descriptions
     env.on.<event>(…)   optional: job, state, status, conn, all, setting, alarm(code), ended(state),
                         finished(job), noResponse(), write(line)
     env.now, env.setTimeout, env.clearTimeout, env.setInterval, env.clearInterval   clock (for tests)
   The sender's state is one object, G (the board's last report, the queue, the lines in flight and the job). */
(function (root) {
  'use strict';

  /* usable receive buffer of a stock GRBL 1.1 board (128 bytes) */
  const RX_STOCK = 127;

  /* GRBL 1.1 realtime bytes */
  const RT = Object.freeze({
    FEED_HOLD: 0x21,
    CYCLE_START: 0x7e,
    SOFT_RESET: 0x18,
    STATUS: 0x3f,
    JOG_CANCEL: 0x85,
    /* feed overrides 0x90–0x94, rapid overrides 0x95–0x97 */
    OVERRIDE_FIRST: 0x90,
    FEED_100: 0x90,
    FEED_PLUS_10: 0x91,
    FEED_MINUS_10: 0x92,
    OVERRIDE_LAST: 0x97,
  });
  /* the code a callback gets when its line was dropped by a reset or a lost link */
  const DROPPED = 'dropped';
  /* a board that sends no status report for this long is taken as not answering */
  const NO_RESPONSE_MS = 4000;
  const POLL_MS = 200;
  /* polls further apart than this: the app itself was frozen and did not ask */
  const FROZEN_MS = 1000;
  /* how long Stop waits in feed hold before the soft reset, if the board never reports the hold */
  const STOP_RESET_MS = 3000;

  /* the states of a job (the loaded program) */
  const JOB = Object.freeze({
    READY: 'ready',
    RUN: 'run',
    PAUSED: 'paused',
    STOPPING: 'stopping',
    STOPPED: 'stopped',
    DONE: 'done',
  });
  /* what each event does to a job: the states it is allowed in, and the state it leads to. Anything else is
     refused, so a late callback cannot, for example, restart a part that was stopped. */
  const JOB_EVENTS = Object.freeze({
    /* Start (again): a loaded, stopped or finished program */
    start: { from: [JOB.READY, JOB.STOPPED, JOB.DONE], to: JOB.RUN },
    /* feed hold, an error, an alarm, a lost board, the feed monitor or the path check pauses the part */
    hold: { from: [JOB.RUN, JOB.PAUSED], to: JOB.PAUSED },
    resume: { from: [JOB.PAUSED], to: JOB.RUN },
    /* Stop: feed hold first, the reset follows */
    stop: { from: [JOB.RUN, JOB.PAUSED], to: JOB.STOPPING },
    /* the part ended early: reset, Stop finished, link lost */
    end: { from: [JOB.READY, JOB.RUN, JOB.PAUSED, JOB.STOPPING, JOB.STOPPED], to: JOB.STOPPED },
    /* every line answered and the machine idle */
    finish: { from: [JOB.RUN, JOB.PAUSED], to: JOB.DONE },
  });
  /**
   * The state a job moves to on an event, or null if the event is not allowed in that state.
   * @param {string} state
   * @param {string} event one of the keys of JOB_EVENTS
   * @returns {string|null}
   */
  function nextJobState(state, event) {
    const e = /** @type {Record<string, {from: string[], to: string}>} */ (JOB_EVENTS)[event];
    return e && e.from.includes(state) ? e.to : null;
  }
  /** program lines are streaming or held: run, paused or stopping @param {string} state */
  const jobBusy = (state) => state === JOB.RUN || state === JOB.PAUSED || state === JOB.STOPPING;

  /**
   * The line a board prints when it starts or restarts: "Grbl 1.1h ['$' for help]" on stock GRBL and Grbl_Esp32,
   * "Rabbit GRBL v1.6.2 Build 20260322" on Rabbit GRBL. After it the board has forgotten every line it held.
   * @param {string} line one trimmed line from the board
   * @returns {boolean}
   */
  function isWelcome(line) {
    return /^(?:Rabbit\s+)?Grbl\s/i.test(line);
  }

  /**
   * Why a part may not carry on ('' = it may): GRBL refused one of its lines and skipped it, and the operator has
   * not confirmed going on without it. A skipped line can be the one that lowers the pins before the head turns,
   * so Resume asks first; Stop always works.
   * @param {{refused?: {ln: number, line: string}[]} | null | undefined} job
   * @returns {string}
   */
  function refusedReason(job) {
    const refused = (job && job.refused) || [];
    if (!refused.length) return '';
    const r = refused[0];
    return `GRBL refused line ${r.ln + 1} (${r.line}) and skipped it. Confirm on the run screen that the part may go on without it, or Stop`;
  }

  /**
   * Why a part may not carry on ('' = it may): the path check saw the machine leave the planned path and the
   * operator has not confirmed going on from the run screen. Stop always works.
   * @param {{dev?: {move?: string, bad?: string[]} | string | boolean} | null | undefined} job
   * @returns {string}
   */
  function devReason(job) {
    const d = job && job.dev;
    if (!d) return '';
    if (typeof d === 'object' && Array.isArray(d.bad) && d.bad.length)
      return `path check flagged ${d.move || 'a move'} (${d.bad.join('; ')}). Confirm on the run screen or Stop`;
    return typeof d === 'string'
      ? d
      : 'path check paused the part. Confirm on the run screen or Stop';
  }

  /** @param {unknown} s */
  const asciiOnly = (s) =>
    String(s)
      .replace(/[−–—]/g, '-')
      .replace(/°/g, ' deg')
      .replace(/[^\x20-\x7e]/g, '');

  /** remove closed (...) and ; comments, strip spaces, uppercase @param {string} line */
  const stripComments = (line) =>
    String(line)
      .replace(/\(.*?\)/g, '')
      .replace(/;.*$/, '')
      .replace(/\s+/g, '')
      .toUpperCase();

  /** G28 or G30: a rapid of every axis to a stored position, with or without axis words. G28.1 and G30.1 only store one
   * @param {string} line */
  const goesToStored = (line) => /^[^$]*G0*(28|30)(?!\d|\.0*[1-9])/.test(stripComments(line));

  /** would this line move an axis? jogs, homing, a stored position (G28, G30), and any line with an axis word that is
   * not strictly an offset (G92, G10 without a motion word)
   * @param {string} line */
  const movesAxis = (line) => {
    const t = stripComments(line);
    if (!t || (/^\$/.test(t) && !/^\$(J=|H)/.test(t))) return false;
    if (goesToStored(t) || /^\$(J=|H)/.test(t)) return true;
    if (!/[XYZA][-+.\d]/.test(t)) return false;
    const isOffsetOnly =
      /^(?:N\d+)?G0*(?:92|10)(?!\d|\.\d)/.test(t) && !/G0*[0123](?!\d)|G0*38\.\d/.test(t);
    return !isOffsetOnly;
  };

  /** is this program line a move (G0/G1 or a bare axis word)? @param {string} t */
  const isMotion = (t) =>
    /^(N\d+)?(G0?[01](?!\d)|[XYZABC][-+.\d])/i.test(t) && !/^(N\d+)?G(92|10|4|28|30|53)/i.test(t);

  /** seconds as m:ss or h:mm:ss @param {number} s */
  const formatDuration = (s) => {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600),
      m = Math.floor((s % 3600) / 60),
      x = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
  };

  /** a line as it may go to the board: ASCII without the bytes GRBL acts on wherever they stand, inside a comment too
   * (~ cycle start, ! feed hold, ? status) @param {unknown} s */
  const lineOnly = (s) => asciiOnly(s).replace(/[~!?]/g, '');

  /**
   * Split a G-code file into the commands that go to the board: comments and % lines removed, upper case,
   * characters GRBL would read as realtime commands replaced.
   * @param {string} text
   * @param {boolean} [strip] also remove all spaces
   * @returns {{raw: string[], cmds: {t: string, ln: number}[], nonAscii: number}}
   */
  function parseProgram(text, strip) {
    const raw = text.replace(/\r/g, '').split('\n');
    /** @type {{t: string, ln: number}[]} */
    const cmds = [];
    let nonAscii = 0;
    raw.forEach((r, ln) => {
      let t = r
        .replace(/\(.*?\)/g, '')
        .replace(/;.*$/, '')
        .trim();
      /* anything but printable ASCII and tabs (a soft reset is 0x18), and ~ ! ?: a comment that is not closed keeps
         its text in the line */
      if (/[^\x20-\x7e\t]|[~!?]/.test(t)) {
        nonAscii++;
        t = lineOnly(t).trim();
      }
      if (/^%/.test(t)) t = '';
      if (strip) t = t.replace(/\s+/g, '');
      t = t.toUpperCase();
      if (t) cmds.push({ t, ln });
    });
    return { raw, cmds, nonAscii };
  }

  /** fresh sender state: the board's last report, the queue, the lines in flight and the job */
  function newState() {
    return {
      link: null,
      connected: false,
      connecting: false,
      st: 'Disconnected',
      sub: '',
      mpos: [],
      wco: [0, 0, 0, 0, 0, 0],
      fs: [0, 0],
      ov: [100, 100, 100],
      bf: null,
      pins: '',
      ver: '',
      /* the welcome line last seen: the only place Rabbit GRBL names itself ([VER:] does not) */
      welcome: '',
      opt: '',
      inflight: [],
      queue: [],
      job: null,
      settings: {},
      gc: '',
      rxbuf: '',
      poll: null,
      lastStatus: 0,
      /* the last move sent outside a program and when (see WBOperator.interlockStop) */
      lastMove: null,
    };
  }

  const enc = new TextEncoder();

  class GrblSender {
    /** @param {any} env see the comment at the top of this file */
    constructor(env) {
      this.env = env;
      this.on = env.on || {};
      /** @type {any} */
      this.G = newState();
      /* when poll() last asked for a report, and the end of the app's own last freeze (see silentFor) */
      this.lastPoll = 0;
      this.thawed = 0;
      /** @type {any} */
      this._stopTimer = null;
      /** @type {any} */
      this._flushTimer = null;
      /** @type {any[]} */
      this._initTimers = [];
      this._resetSeen = false;
    }

    /* ---------- the app around the sender (env) ---------- */
    now() {
      return this.env.now ? this.env.now() : Date.now();
    }
    /** @param {() => void} fn @param {number} ms */
    later(fn, ms) {
      return this.env.setTimeout ? this.env.setTimeout(fn, ms) : setTimeout(fn, ms);
    }
    /** @param {any} id */
    clearLater(id) {
      if (id == null) return;
      if (this.env.clearTimeout) this.env.clearTimeout(id);
      else clearTimeout(id);
    }
    clearTimers() {
      this.clearLater(this._stopTimer);
      this._stopTimer = null;
      this.clearLater(this._flushTimer);
      this._flushTimer = null;
      for (const id of this._initTimers) this.clearLater(id);
      this._initTimers = [];
    }
    /** @param {() => void} fn @param {number} ms */
    every(fn, ms) {
      return this.env.setInterval ? this.env.setInterval(fn, ms) : setInterval(fn, ms);
    }
    /** @param {any} id */
    stopEvery(id) {
      if (this.env.clearInterval) this.env.clearInterval(id);
      else clearInterval(id);
    }
    /** @param {string} name @param {...any} args */
    emit(name, ...args) {
      if (this.on[name]) this.on[name](...args);
    }
    cfg() {
      return this.env.cfg();
    }
    /** @param {string} t @param {string} k */
    log(t, k) {
      this.env.log(t, k);
    }
    /** @param {string} t */
    toast(t) {
      this.env.toast(t);
    }
    /** @returns {string} */
    interlock() {
      return (this.env.interlock && this.env.interlock()) || '';
    }
    /** @returns {string} */
    jobBlock() {
      return (this.env.jobBlock && this.env.jobBlock()) || '';
    }
    feed() {
      return (this.env.feed && this.env.feed()) || {};
    }

    /* ---------- reading the state ---------- */
    /** @returns {number[]} */
    wpos() {
      const G = this.G;
      return G.mpos.map((/** @type {number} */ v, /** @type {number} */ i) => v - (G.wco[i] || 0));
    }
    jobActive() {
      const G = this.G;
      return !!(G.job && jobBusy(G.job.state));
    }

    /**
     * Move a job to its next state. An event the state does not allow is refused and logged.
     * @param {any} j
     * @param {string} event one of the keys of JOB_EVENTS
     * @returns {boolean}
     */
    jobEvent(j, event) {
      const to = nextJobState(j.state, event);
      if (!to) {
        this.log(
          `Program: "${event}" is not possible while the part is ${j.state}; ignored.`,
          'err',
        );
        return false;
      }
      j.state = to;
      return true;
    }

    /* ---------- writing to the board ---------- */
    /** @param {Uint8Array} bytes */
    rawWrite(bytes) {
      if (this.G.link) this.G.link.write(bytes);
    }
    /** one realtime byte; Cycle start is refused while an interlock holds, while a program is loaded and
     * running or paused on a machine that lost its home (a driver alarm), and while GRBL refused one of its lines
     * and the operator has not confirmed carrying on without it (confirmRefused) @param {number} code */
    realtime(code) {
      if (!this.G.connected) return;
      if (code === RT.CYCLE_START) {
        const w =
          this.interlock() ||
          (this.jobActive() &&
            (this.jobBlock() || refusedReason(this.G.job) || devReason(this.G.job)));
        if (w) {
          this.toast('Resume refused: ' + w);
          this.log('Resume refused: ' + w + '.', 'err');
          return false;
        }
      }
      this.rawWrite(new Uint8Array([code]));
      return true;
    }
    /**
     * Queue one line for the board.
     * @param {string} line
     * @param {{job?: boolean, src?: string, cb?: (ok: boolean, code?: number|string) => void, quiet?: boolean}} [o]
     */
    send(line, o = {}) {
      const G = this.G;
      if (!G.connected) {
        this.toast('Not connected');
        return false;
      }
      line = lineOnly(line).trim();
      if (!line) return false;
      /* nothing typed, clicked or jogged may slip in between the lines of a running program: only read-only reports */
      if (this.jobActive() && !o.job && !/^\$[$IG#]$/i.test(line.replace(/\s+/g, ''))) {
        this.toast('A program is running or paused. Stop it first.');
        this.log(`Not sent while a program is running or paused: ${line}`, 'err');
        return false;
      }
      /* a move from any button, test, wizard or the console obeys the E-stop, driver alarms and the lid, like
         Start, Home and Jog do. Program lines are checked when the program starts and before every resume. */
      if (!o.job && movesAxis(line)) {
        const w = this.interlock();
        if (w) {
          this.toast('Not moving: ' + w);
          this.log(`Not sent (${w}): ${line}`, 'err');
          return false;
        }
      }
      G.queue.push({ line, src: o.src || 'user', cb: o.cb, quiet: o.quiet });
      this.pump();
      return true;
    }
    /**
     * Ask the feed monitor gate whether to hold the stream or inject correction lines first.
     * @param {any} j
     * @param {any} c
     * @returns {{hold?: boolean, line?: any}}
     */
    applyFeedGate(j, c) {
      const gate = this.feed().gate;
      if (!gate || j.check) return {};
      const g = gate(j, c);
      if (!g) return {};
      if (g.hold) return { hold: true };
      if (g.lines && g.lines.length) {
        const quiet = !this.cfg().verbose;
        for (const l of g.lines) this.G.queue.push({ line: l, src: 'feed', quiet });
        return { line: this.G.queue[0] };
      }
      return {};
    }
    /* the next program line, or null while the job waits (feed monitor, step mode) or is finished */
    jobNext() {
      const G = this.G;
      const j = G.job;
      if (!j || j.state !== JOB.RUN) return null;
      while (j.idx < j.cmds.length && j.skip && j.skip.has(j.idx)) {
        const c = j.cmds[j.idx++];
        j.acked++;
        j.sent++;
        j.done[c.ln] = 1;
      }
      if (j.idx >= j.cmds.length) {
        if (
          j.acked >= j.cmds.length &&
          !G.inflight.some((/** @type {any} */ x) => x.src === 'job')
        ) {
          const g = this.applyFeedGate(j, { t: '', ln: -1, end: true });
          if (g.hold) return null;
          if (g.line) return g.line;
          this.jobDone();
        }
        return null;
      }
      const c = j.cmds[j.idx];
      /* feed monitor: may hold the stream (waiting to measure a feed) or put correction lines first */
      const g = this.applyFeedGate(j, c);
      if (g.hold) return null;
      if (g.line) return g.line;
      if (j.stepMode && isMotion(c.t)) {
        if (!(j.gate > 0)) return null;
        j.gate--;
      }
      j.idx++;
      return { line: c.t, src: 'job', ln: c.ln };
    }
    /**
     * The most bytes that may wait at the board (character counting): the receive buffer from Setup, but never more
     * than the board reports ([OPT:]), or than a stock GRBL board has while it has not reported one. An overfilled
     * buffer drops characters, and what is left of a line can still read as another move.
     * @returns {number}
     */
    rxLimit() {
      const reported = +String(this.G.opt || '').split(',')[2];
      return Math.min(this.cfg().rx, reported > 1 ? reported - 1 : RX_STOCK);
    }
    /* send queued lines while they fit in the board's receive buffer (character counting) */
    pump() {
      const G = this.G;
      if (!G.connected) return;
      const c = this.cfg(),
        limit = this.rxLimit();
      for (;;) {
        let it = G.queue[0];
        if (!it) {
          it = this.jobNext();
          if (!it) break;
          if (G.queue[0] !== it) G.queue.push(it);
        }
        const len = it.line.length + 1,
          used = G.inflight.reduce((/** @type {number} */ a, /** @type {any} */ b) => a + b.len, 0);
        if (
          c.proto === 'ping' ? G.inflight.length > 0 : used + len > limit && G.inflight.length > 0
        )
          break;
        G.queue.shift();
        G.inflight.push({ ...it, len });
        this.emit('write', it.line);
        this.rawWrite(enc.encode(it.line + '\n'));
        /* the status report lags: an interlock tripping before it shows this move still has to stop it */
        if (it.src !== 'job' && movesAxis(it.line)) G.lastMove = { line: it.line, t: this.now() };
        if (!G.connected) break;
        if (it.src === 'job') {
          G.job.sent++;
          if (c.verbose) this.log('> ' + it.line, 'tx');
        } else if (!it.quiet) this.log('> ' + it.line, 'tx');
      }
      this.emit('job');
    }

    /* ---------- answers from the board ---------- */
    /** the board answered the oldest line in flight @param {boolean} ok @param {number} [code] */
    ack(ok, code) {
      const G = this.G;
      const it = G.inflight.shift();
      const feedAck = this.feed().ack;
      if (feedAck && it)
        try {
          feedAck(it, ok);
        } catch (e) {
          console.warn(e);
        }
      this.logAck(it, ok, code);
      if (it && it.cb)
        try {
          it.cb(ok, code);
        } catch (e) {
          console.warn(e);
        }
      if (it && it.src === 'job' && G.job) this.jobLineAnswered(G.job, it, ok);
      else if (it && it.src === 'feed' && !ok) this.feedLineRefused();
      this.pump();
      this.emit('job');
    }
    /** @param {any} it @param {boolean} ok @param {number} [code] */
    logAck(it, ok, code) {
      if (!ok) {
        const text = (this.env.errorText && this.env.errorText(code)) || 'Unknown error';
        this.log(`error:${code}  ${text}${it ? '  ← ' + it.line : ''}`, 'err');
      } else if (it && (this.cfg().verbose || (it.src !== 'job' && !it.quiet)))
        this.log('ok', 'rx');
    }
    /** @param {any} j @param {any} it @param {boolean} ok */
    jobLineAnswered(j, it, ok) {
      j.acked++;
      j.done[it.ln] = ok ? 1 : 2;
      if (!ok) {
        j.errors++;
        /* a part carries on past a refused line only once the operator has confirmed it (refusedReason) */
        if (!j.check) j.refused = [...(j.refused || []), { ln: it.ln, line: it.line }];
        if (j.state === JOB.RUN) {
          this.jobEvent(j, 'hold');
          /* GRBL skipped that line but keeps running what is already in its buffer: hold the machine too */
          if (!j.check) this.realtime(RT.FEED_HOLD);
          this.log(
            j.check
              ? `Program paused at line ${it.ln + 1} because of the error.`
              : `Program paused at line ${it.ln + 1} because of the error (feed hold). GRBL skipped that line: Stop ends the part; Resume first asks you to confirm carrying on without it.`,
            'err',
          );
        }
      }
      /* a paused part is not finished (GRBL is held with moves still in its buffer; Resume completes it),
         and a stopping one ends as stopped */
      if (j.acked >= j.cmds.length && (j.state === JOB.RUN || (j.state === JOB.PAUSED && j.check)))
        this.jobDone();
    }
    /* GRBL refused a line the feed monitor put in: hold a running part */
    feedLineRefused() {
      const j = this.G.job;
      if (!j || j.state !== JOB.RUN || j.check) return;
      this.jobEvent(j, 'hold');
      j.errors++;
      this.realtime(RT.FEED_HOLD);
      this.log(
        'Program paused (feed hold): GRBL refused a feed-monitor line. Resume or Stop.',
        'err',
      );
    }
    jobDone() {
      const G = this.G;
      const j = G.job;
      if (!j || j.state === JOB.DONE) return;
      /* GRBL answers ok when a move is planned, not when it has been made. A program that does not end in
         M30 or M2 can still be moving here, so it stays a running job (Stop, Pause and the hold on closing
         keep working) until a status report shows the machine idle: see settleJob */
      if (!j.check && G.connected && !j.settled) {
        if (!j.finishing) j.finishing = this.now();
        return;
      }
      if (!this.jobEvent(j, 'finish')) return;
      j.end = this.now();
      if (!j.check) this.emit('finished', j);
      this.log(
        `Program finished: ${j.cmds.length} lines in ${formatDuration((j.end - j.t0) / 1000)}${j.errors ? `, ${j.errors} error${j.errors > 1 ? 's' : ''}` : ''}.`,
        'info',
      );
      if (j.check) {
        this.send('$C', { quiet: true });
        return;
      }
      this.emit('ended', JOB.DONE);
    }
    /* a command dropped by a reset or a lost link never gets its ok or error: tell whoever waits for it (homing,
       a wizard step, a machine test) that it failed, so nothing stays busy forever */
    /** @param {any[]} items */
    failDropped(items) {
      for (const it of items)
        if (it && it.cb)
          try {
            it.cb(false, DROPPED);
          } catch (e) {
            console.warn(e);
          }
    }
    flushBuffers() {
      const G = this.G;
      const dropped = G.inflight.concat(G.queue);
      G.inflight = [];
      G.queue = [];
      if (this.jobActive()) this.endStopped(G.job);
      this.emit('job');
      this.failDropped(dropped);
    }
    /** the part ends as stopped: say so and close its run log entry, once @param {any} j */
    endStopped(j) {
      this.jobEvent(j, 'end');
      j.end = this.now();
      this.log('Program stopped.', 'info');
      if (!j.check) this.emit('ended', JOB.STOPPED);
    }
    /** bytes from the board, split into lines @param {string} chunk */
    onData(chunk) {
      const G = this.G;
      G.rxbuf += chunk;
      let i;
      while ((i = G.rxbuf.indexOf('\n')) >= 0) {
        const line = G.rxbuf.slice(0, i).replace(/\r$/, '');
        G.rxbuf = G.rxbuf.slice(i + 1);
        if (line.trim()) this.onLine(line.trim());
      }
      if (G.rxbuf.length > 4096) G.rxbuf = '';
    }
    /** @param {string} l one line from the board */
    onLine(l) {
      const G = this.G;
      if (l[0] === '<') {
        this.parseStatus(l);
        if (this.cfg().verbose && G.showStatus) this.log(l, 'rx');
        return;
      }
      if (l === 'ok') return this.ack(true);
      let m = /^error:(\d+)/.exec(l);
      if (m) return this.ack(false, +m[1]);
      m = /^ALARM:(\d+)/.exec(l);
      if (m) return this.onAlarm(m[1]);
      if (isWelcome(l)) return this.onReset(l);
      m = /^\$(\d+)=(.*)$/.exec(l);
      if (m) {
        G.settings[+m[1]] = m[2].trim();
        this.emit('setting');
        if (this.cfg().verbose) this.log(l, 'rx');
        return;
      }
      this.onMessage(l);
    }
    /** @param {string} code */
    onAlarm(code) {
      const G = this.G;
      const text = (this.env.alarmText && this.env.alarmText(code)) || '';
      this.log(`ALARM:${code}  ${text}`, 'err');
      G.st = 'Alarm';
      G.homed = false;
      if (G.job && G.job.state === JOB.RUN) this.jobEvent(G.job, 'hold');
      this.emit('state');
      this.emit('alarm', +code);
    }
    /** the board restarted (its welcome line): everything buffered is gone @param {string} l */
    onReset(l) {
      const G = this.G;
      const had = G.inflight.length || G.queue.length;
      this._resetSeen = true;
      this.clearLater(this._flushTimer);
      this._flushTimer = null;
      G.welcome = l;
      this.log(l, 'info');
      this.flushBuffers();
      if (had) this.log('GRBL reset: buffered commands were dropped.', 'info');
      G.ver = G.ver || l;
      const tid = this.later(() => {
        if (!G.connected) return;
        this.send('$I', { quiet: true });
        this.send('$G', { quiet: true });
        /* a $$ sent while the board was still starting was lost with everything else */
        if (!Object.keys(G.settings).length) this.send('$$', { quiet: true });
      }, 200);
      this._initTimers.push(tid);
      this.emit('conn');
    }
    /** [VER:], [OPT:], [PRB:], [GC:] and other messages @param {string} l */
    onMessage(l) {
      const G = this.G;
      let m = /^\[VER:(.*)\]$/.exec(l);
      if (m) {
        G.ver = m[1];
        this.emit('conn');
      }
      m = /^\[OPT:(.*)\]$/.exec(l);
      if (m) this.onOptions(m[1]);
      m = /^\[PRB:([-\d.,]+):([01])\]$/.exec(l);
      const prb = this.feed().prb;
      if (m && prb)
        try {
          prb(m[1].split(',').map(Number), m[2] === '1');
        } catch (e) {
          console.warn(e);
        }
      m = /^\[GC:(.*)\]$/.exec(l);
      if (m) {
        G.gc = m[1];
        this.emit('state');
      }
      this.log(
        l,
        /^\[MSG|^\[GC|^\[VER|^\[OPT|^\[HLP|^\[G5|^\[G9|^\[TLO|^\[PRB/.test(l) ? 'info' : 'rx',
      );
    }
    /** [OPT:V,15,128]: the third field is the board's receive buffer @param {string} opt */
    onOptions(opt) {
      const G = this.G;
      G.opt = opt;
      const p = opt.split(',');
      if (p[2] && +p[2] > 0 && !G.rxNoted) {
        const rx = this.cfg().rx,
          limit = this.rxLimit();
        G.rxNoted = true;
        this.log(
          `Firmware reports a ${p[2]}-byte receive buffer.` +
            (limit < rx
              ? ` Streaming uses ${limit} bytes, not the ${rx} in Setup.`
              : +p[2] - 1 !== rx
                ? ` Streaming uses ${rx} bytes (Setup).`
                : ''),
          'info',
        );
      }
      this.emit('conn');
    }
    /** a status report <State|MPos:…|…> @param {string} l */
    parseStatus(l) {
      const G = this.G;
      const parts = l.slice(1, -1).split('|');
      const [st, sub] = parts[0].split(':');
      if (G.st === 'Home' && st === 'Idle') G.homed = true;
      if (st === 'Alarm') G.homed = false;
      G.st = st;
      G.sub = sub || '';
      G.lastStatus = this.now();
      this.readStatusFields(parts);
      this.settleJob();
      this.emit('state');
      this.emit('status');
      const status = this.feed().status;
      if (status)
        try {
          status();
        } catch (e) {
          console.warn(e);
        }
      if (G.job && G.job.state === JOB.RUN && !G.inflight.length) this.pump();
    }
    /** @param {string[]} parts */
    readStatusFields(parts) {
      const G = this.G;
      /** @type {number[] | null} */
      let wpos = null;
      for (const p of parts.slice(1)) {
        const [k, v] = p.split(':');
        if (v == null) continue;
        const nums = v.split(',').map(Number);
        if (k === 'MPos') G.mpos = nums;
        else if (k === 'WPos') wpos = nums;
        else if (k === 'WCO') {
          G.wco = nums;
          G.wcoSeen = true;
        } else if (k === 'FS' || k === 'F') G.fs = nums;
        else if (k === 'Ov') G.ov = nums;
        else if (k === 'Bf') G.bf = nums;
        else if (k === 'Pn') G.pins = v;
      }
      if (wpos) G.mpos = wpos.map((x, i) => x + (G.wco[i] || 0));
      if (!parts.some((p) => p.startsWith('Pn:'))) G.pins = '';
    }
    /* after a status report: a stopping job is reset once the board holds still, a finishing one ends once idle */
    settleJob() {
      const G = this.G;
      const j = G.job;
      if (
        j &&
        j.state === JOB.STOPPING &&
        (G.st === 'Idle' || (G.st === 'Hold' && G.sub === '0'))
      ) {
        this._resetSeen = false;
        this.realtime(RT.SOFT_RESET);
        this.endStopped(j);
        this.clearLater(this._flushTimer);
        this._flushTimer = this.later(() => {
          this._flushTimer = null;
          if (G.job === j && !this._resetSeen) this.flushBuffers();
        }, 50);
      }
      if (
        j &&
        j.finishing &&
        j.state === JOB.RUN &&
        G.st === 'Idle' &&
        !G.inflight.length &&
        !G.queue.some((/** @type {any} */ x) => x.src === 'feed') &&
        G.lastStatus - j.finishing > 250
      ) {
        j.settled = true;
        this.jobDone();
      }
    }

    /* ---------- connection ---------- */
    /**
     * Open a transport ({open(baud), write(bytes), close(), onData, onClose}) and start talking to GRBL.
     * @param {any} link
     * @param {number} baud
     * @returns {Promise<boolean>} false if the link did not open
     */
    async open(link, baud) {
      const G = this.G;
      G.connecting = true;
      this.emit('conn');
      link.onData = (/** @type {string} */ chunk) => this.onData(chunk);
      link.onClose = (/** @type {string} */ msg) => {
        if (G.link === link) this.disconnected(msg || 'Connection closed.');
      };
      try {
        await link.open(baud);
      } catch (e) {
        G.connecting = false;
        this.log('Could not connect: ' + String((e && e.message) || e), 'err');
        this.emit('conn');
        try {
          await link.close();
        } catch (x) {
          /* it never opened, so there is nothing to close */
        }
        return false;
      }
      this.opened(link);
      return true;
    }
    /** @param {any} link */
    opened(link) {
      const G = this.G;
      this.clearTimers();
      this._resetSeen = false;
      G.link = link;
      G.connected = true;
      G.connecting = false;
      G.ver = '';
      G.welcome = '';
      G.opt = '';
      G.rxNoted = false;
      G.settings = {};
      G.rxbuf = '';
      G.inflight = [];
      G.queue = [];
      G.st = 'Connecting';
      G.homed = false;
      G.wcoSeen = false;
      this.emit('all');
      if (!Object.keys(G.settings).length)
        this._initTimers.push(
          this.later(() => {
            if (G.connected) this.send('$$', { quiet: true });
          }, 1500),
        );
      this.log('Connected. Waiting for GRBL…', 'info');
      this.stopEvery(G.poll);
      this.lastPoll = this.now();
      G.poll = this.every(() => this.poll(), POLL_MS);
      this._initTimers.push(
        this.later(() => {
          if (G.connected && !G.ver) {
            this.send('$I', { quiet: true });
            this.send('$G', { quiet: true });
          }
        }, 1600),
      );
    }
    /* how long the board has not answered while the app was asking. A freeze of the app (a slow drawing, a sleeping
       computer) is not the board's silence, so the count starts again when it ends. Only once until the next
       report: an app that keeps freezing must still notice a board that is gone */
    silentFor() {
      const now = this.now();
      if (now - this.lastPoll > FROZEN_MS && this.thawed <= this.G.lastStatus) this.thawed = now;
      this.lastPoll = now;
      return now - Math.max(this.G.lastStatus, this.thawed);
    }
    /* ask for a status report; hold a running part if the board stopped answering */
    poll() {
      const G = this.G;
      this.realtime(RT.STATUS);
      const silent = this.silentFor();
      if (G.connected && G.lastStatus && silent > NO_RESPONSE_MS && G.st !== 'No response') {
        G.st = 'No response';
        const j = G.job;
        if (j && j.state === JOB.RUN) {
          /* the board stopped answering mid-part: stop streaming, try a hold, and tell the operator */
          this.jobEvent(j, 'hold');
          this.rawWrite(new Uint8Array([RT.FEED_HOLD]));
          this.log(
            'GRBL stopped answering: the part is paused and a feed hold was sent. Check the machine and the USB cable.',
            'err',
          );
          this.emit('noResponse');
          this.emit('job');
        }
        this.emit('state');
      }
    }
    async close() {
      const G = this.G;
      const l = G.link;
      G.link = null;
      this.stopEvery(G.poll);
      if (l)
        try {
          await l.close();
        } catch (e) {
          /* the port is gone either way: carry on as disconnected */
        }
      this.disconnected('Disconnected.');
    }
    /** @param {string} msg */
    disconnected(msg) {
      const G = this.G;
      this.stopEvery(G.poll);
      this.clearTimers();
      G.connected = false;
      G.connecting = false;
      G.link = null;
      G.st = 'Disconnected';
      G.sub = '';
      G.lastStatus = 0;
      if (G.job && G.job.state !== JOB.DONE) {
        const was = G.job.state;
        this.jobEvent(G.job, 'end');
        /* close the run log entry of a part that was cut off (not a loaded-but-idle or check run) */
        if (!G.job.check && jobBusy(was)) this.emit('ended', JOB.STOPPED);
      }
      const dropped = G.inflight.concat(G.queue);
      G.inflight = [];
      G.queue = [];
      this.log(msg, 'info');
      this.emit('all');
      this.failDropped(dropped);
    }

    /* ---------- job control ---------- */
    /* Pause sends a feed hold; on a paused job it resumes with cycle start (refused while an interlock holds).
       Returns true if the job changed state. */
    pauseJob() {
      const j = this.G.job;
      if (!j) return false;
      let changed = false;
      if (j.state === JOB.RUN) {
        this.realtime(RT.FEED_HOLD);
        changed = this.jobEvent(j, 'hold');
        this.log('Paused (feed hold).', 'info');
      } else if (j.state === JOB.PAUSED) {
        if (this.realtime(RT.CYCLE_START) === false) return false;
        changed = this.jobEvent(j, 'resume');
        this.log('Resumed.', 'info');
        this.pump();
      }
      this.emit('job');
      return changed;
    }
    /** The operator confirmed carrying on without the lines GRBL refused: Resume may go on. */
    confirmRefused() {
      const j = this.G.job;
      if (!j || !(j.refused || []).length) return;
      this.log(
        `Carrying on without ${j.refused.map((/** @type {any} */ r) => `line ${r.ln + 1} (${r.line})`).join(', ')}: confirmed by the operator.`,
        'err',
      );
      j.refused = [];
    }
    /* Stop: feed hold, then a soft reset once the board holds still (or after STOP_RESET_MS) */
    stopJob() {
      const G = this.G;
      const j = G.job;
      /* Stop with nothing running does nothing, quietly */
      if (!j || !nextJobState(j.state, 'stop')) return;
      this.jobEvent(j, 'stop');
      this.log('Stopping: feed hold, then reset…', 'info');
      this.realtime(RT.FEED_HOLD);
      G.queue = [];
      this.clearLater(this._stopTimer);
      this.emit('job');
      this._stopTimer = this.later(() => {
        this._stopTimer = null;
        if (this.G.job === j && j.state === JOB.STOPPING) {
          this.realtime(RT.SOFT_RESET);
          this.flushBuffers();
        }
      }, STOP_RESET_MS);
    }
  }

  /** @param {any} env see the comment at the top of this file */
  const createSender = (env) => new GrblSender(env);

  const API = {
    GrblSender,
    RT,
    JOB,
    JOB_EVENTS,
    nextJobState,
    jobBusy,
    refusedReason,
    devReason,
    isWelcome,
    DROPPED,
    asciiOnly,
    lineOnly,
    stripComments,
    movesAxis,
    goesToStored,
    isMotion,
    formatDuration,
    parseProgram,
    createSender,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBGrblSender = API;
})(typeof window !== 'undefined' ? window : globalThis);
