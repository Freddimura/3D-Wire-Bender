/* Wire Bender Control: GRBL sender (UGS-style). Transports: native USB serial, built-in simulator. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s),
    $$ = (s) => [...document.querySelectorAll(s)];
  /* shared helpers live in ui.js */
  const { esc, LS, sleep } = window.WBU;
  const f3 = (v) => (isFinite(v) ? (+v).toFixed(3) : '—');
  let toastT;
  const toast = (t, o) => {
    if (window.WBMsg) return window.WBMsg(t, o);
    const e = $('#toast');
    e.textContent = t;
    e.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => (e.hidden = true), 2800);
  };
  const AXK = ['X', 'Y', 'Z', 'A', 'B', 'C'];
  /* what the operator's keys and safety buttons mean in each state (operator-core.js) */
  const OP = window.WBOperator;
  /* the app's own homing run (smartHome): busy, cancel flag, and its last progress line */
  const HM = { busy: false, cancel: false, say: '' };

  /* ---------- workspace switching ---------- */
  function setWS(w, preview = false) {
    w = ['control', 'program'].includes(w) ? w : 'design';
    document.body.classList.toggle('ws-control', w === 'control');
    document.body.classList.toggle('ws-program', w === 'program');
    $$('[data-wsbtn]').forEach((b) => b.classList.toggle('on', b.dataset.wsbtn === w));
    if (w !== 'control') window.dispatchEvent(new Event('resize'));
    // A tour preview changes the view without running workspace entry actions.
    if (!preview) window.dispatchEvent(new CustomEvent('wb:ws', { detail: w }));
  }
  window.addEventListener('wb:preview-workspace', (e) => setWS(e.detail, true));
  $$('[data-wsbtn]').forEach(
    (b) =>
      (b.onclick = () => {
        location.hash = b.dataset.wsbtn;
      }),
  );
  addEventListener('hashchange', () => {
    setWS(location.hash.slice(1));
    if (innerWidth < 900) scrollTo(0, 0);
  });
  setWS(location.hash.slice(1));

  /* ---------- settings ---------- */
  const CDEF = {
    transport: 'bridge',
    baud: 115200,
    rx: 127,
    proto: 'count',
    strip: true,
    verbose: false,
    stepI: 2,
    steps: [0.1, 1, 10, 100],
    jogFeed: 1000,
    cont: false,
    keyJog: false,
    axes: AXK.map((k, i) => ({
      k,
      on: i < 4,
      label: ['Feed', 'Pin lift', 'Bend', 'Rotate'][i] || '',
      unit: k === 'Z' || k === 'A' ? '°' : 'mm',
    })),
    axV: 2,
    macros: [
      { n: 'Unlock', g: '$X' },
      { n: 'Home', g: '$H' },
      { n: 'Parser state', g: '$G' },
    ],
  };
  const OLD_ZERO_ALL = 'G10L20P0X0Y0Z0A0';
  const cleanC = (o) => {
    const c = JSON.parse(JSON.stringify(CDEF));
    if (!o || typeof o !== 'object') return c;
    for (const k of ['transport', 'proto']) if (typeof o[k] === 'string') c[k] = o[k].slice(0, 20);
    if (c.transport !== 'sim') c.transport = 'bridge';
    for (const k of ['baud', 'rx', 'jogFeed', 'stepI'])
      if (isFinite(+o[k]) && +o[k] >= 0) c[k] = +o[k];
    for (const k of ['strip', 'verbose', 'cont', 'keyJog'])
      if (typeof o[k] === 'boolean') c[k] = o[k];
    if (Array.isArray(o.steps) && o.steps.length)
      c.steps = o.steps
        .slice(0, 6)
        .map(Number)
        .filter((v) => v > 0);
    if (Array.isArray(o.axes))
      c.axes = AXK.map((k, i) => {
        const a = o.axes.find((x) => x && x.k === k) || {};
        return {
          k,
          on: typeof a.on === 'boolean' ? a.on : i < 4,
          label: String(a.label || '').slice(0, 20),
          unit: a.unit === '°' ? '°' : 'mm',
        };
      });
    /* older settings had every axis in mm: the bend disc (Z) and the head (A) turn in degrees */
    if (Array.isArray(o.axes) && o.axV !== 2) {
      c.axes.forEach((a, i) => {
        if ((a.k === 'Z' || a.k === 'A') && a.unit === 'mm') a.unit = '°';
        if (!a.label && i < 4) a.label = ['Feed', 'Pin lift', 'Bend', 'Rotate'][i];
      });
    }
    c.axV = 2;
    if (Array.isArray(o.macros))
      /* a macro is never cut: half a line is another command */
      c.macros = o.macros
        .map((m) => ({
          n: String((m && m.n) || 'Macro').slice(0, 30),
          g: String((m && m.g) || ''),
        }))
        /* the old default "Zero all" moved the bend zero (G54 Y0 Z0 A0) with one click: dropped (2026-12-21) */
        .filter((m) => m.g.replace(/\s+/g, '').toUpperCase() !== OLD_ZERO_ALL);
    if (!c.steps.length) c.steps = CDEF.steps.slice();
    c.stepI = Math.min(c.stepI, c.steps.length - 1);
    return c;
  };
  let cfg = cleanC(LS.get('wirecam.control'));
  function saveCfg() {
    LS.set('wirecam.control', cfg);
  }
  const axesOn = () => cfg.axes.map((a, i) => ({ ...a, i })).filter((a) => a.on);

  const { ERR, ALM, SETD } = window.WBControlReference(AXK);

  /* ---------- transports (native Electron SerialPort + built-in GRBL simulator) ---------- */
  const serialHost = () => window.WBHost && window.WBHost.serial;
  /* false in the browser version (webhost.js has no serial): only the simulator connects there */
  const bridgeOK = () => !!serialHost();
  async function listPorts() {
    const s = serialHost();
    return s ? await s.list() : [];
  }
  class BridgeTransport {
    constructor(port, o) {
      this.port = port;
      this.dtr = !!(o && o.dtr);
      this.rts = !!(o && o.rts);
      this.name = 'USB serial';
      this.id = null;
    }
    async open(baud) {
      const s = serialHost();
      if (!s) throw new Error('Native serial service is not available.');
      if (!this.port) throw new Error('Pick a serial port first.');
      const dec = new TextDecoder();
      this.id = await s.open(
        { path: this.port, baudRate: baud | 0, dtr: this.dtr, rts: this.rts },
        (bytes) => {
          if (this.onData) this.onData(dec.decode(bytes, { stream: true }));
        },
        (reason) => {
          this.id = null;
          if (this.onClose) this.onClose(reason || '');
        },
      );
    }
    write(bytes) {
      const s = serialHost();
      if (s && this.id != null) s.write(this.id, bytes);
    }
    async close() {
      const s = serialHost(),
        id = this.id;
      this.id = null;
      if (s && id != null) await s.close(id);
    }
  }

  /* ---------- simulator: a small virtual GRBL 1.1 with 4 axes (grblsim.js) ---------- */
  class SimTransport {
    constructor() {
      this.name = 'Simulator';
    }
    async open() {
      this.sim = new WBGrblSim.SimGrbl((t) => setTimeout(() => this.onData && this.onData(t), 1));
    }
    write(bytes) {
      this.sim && this.sim.input(bytes);
    }
    async close() {
      if (this.sim) this.sim.stop();
      this.sim = null;
    }
  }

  /* ---------- GRBL protocol engine: grbl-sender.js (protected, see CLAUDE.md) ---------- */
  /* why nothing may move now: E-stop, driver alarm or open lid from the feed monitor ('' = fine) */
  const interlock = () => (window.WBFeedBlock && window.WBFeedBlock()) || '';
  /* the built-in simulator is connected (not a real board) */
  const onSimulator = () => G.link instanceof SimTransport;
  const feedMonitorOn = () => !!(window.WBFeed && window.WBFeed.connected);
  /* why a program may not start or resume: the machine lost its home (preflight-core.js decides), or the real
     machine has no feed monitor (feed-core.js decides) */
  const jobBlock = () =>
    window.WBPreflight.notHomedReason(G.settings || {}, !!G.homed) ||
    window.WBFeedCore.monitorMissing({ simulator: onSimulator(), connected: feedMonitorOn() });
  const { RT, JOB, jobBusy, asciiOnly, isMotion, goesToStored } = WBGrblSender;
  const dur = WBGrblSender.formatDuration;
  /* the pre-flight check's decisions (preflight-core.js) */
  const Preflight = window.WBPreflight;
  /* the run log's entries, table text, CSV and batch figures (run-log-core.js) */
  const RunLog = window.WBRunLog;
  const Queue = window.WBQueue;
  const RunScreen = window.WBRunScreen;
  const Settings = window.WBMachineSettings;
  const sender = WBGrblSender.createSender({
    cfg: () => cfg,
    log: (t, k) => log(t, k),
    toast: (t) => toast(t),
    interlock,
    jobBlock: () => jobBlock(),
    feed: () => ({
      gate: window.WBFeedGate,
      ack: window.WBFeedAck,
      prb: window.WBFeedPrb,
      status: window.WBFeedStatus,
    }),
    errorText: (c) => ERR[c],
    alarmText: (c) => ALM[c],
    on: {
      job: () => {
        renderJob();
        jobBusyChanged();
      },
      state: () => renderDRO(),
      status: () => {
        jogsSettled();
        runStatus();
      },
      conn: () => renderConn(),
      all: () => {
        renderAll();
        jobBusyChanged();
      },
      setting: () => {
        renderSettingsSoon();
        clearTimeout(cwSetT);
        cwSetT = setTimeout(cwRender, 150);
      },
      alarm: (a) => alarmHelp(a),
      ended: (state) => runEnded(state),
      finished: (j) => {
        if (window.WBNotify)
          WBNotify('Part finished', `${j.name} in ${dur((j.end - j.t0) / 1000)}`);
      },
      noResponse: () => {
        if (window.WBNotify)
          WBNotify('No response', 'GRBL stopped answering during a part. It is paused.', {
            bad: true,
          });
      },
      write: (line) => markAMove(line),
    },
  });
  const G = sender.G;
  const wpos = () => sender.wpos();
  const jobActive = () => sender.jobActive();
  const rawWrite = (bytes) => sender.rawWrite(bytes);
  const realtime = (code) => sender.realtime(code);
  const pump = () => sender.pump();
  /* Hold, or Resume a paused part. After GRBL refused a line of it, Resume first asks whether the part may go on
     without that line (grbl-sender.js refusedReason); Stop is the other way out */
  async function pauseJob() {
    const j = G.job;
    if (j && j.state === JOB.PAUSED && WBGrblSender.refusedReason(j)) {
      const lines = j.refused.map((r) => `line ${r.ln + 1}: ${r.line}`).join('\n');
      const go = await WBAsk({
        title: 'Resume without the refused line?',
        text: `GRBL refused and skipped:\n${lines}\n\nIf that line lowered the pins, moved the disc or turned the head, the next moves start from the wrong place. Resume only if you are sure the part can go on without it; otherwise Stop and take the part out.`,
        ok: 'Resume without it',
        cancel: 'Keep paused',
      });
      if (!go || G.job !== j || j.state !== JOB.PAUSED) return false;
      sender.confirmRefused();
    }
    return !!sender.pauseJob();
  }
  function cancelHome(why) {
    if (!HM.busy) return false;
    HM.cancel = true;
    const lm = G.lastMove && String(G.lastMove.line || '').replace(/\s+/g, '');
    if (G.st === 'Home' || /^\$H/i.test(lm)) realtime(RT.SOFT_RESET);
    else realtime(G.st === 'Jog' ? RT.JOG_CANCEL : RT.FEED_HOLD);
    if (why) log(`Homing cancelled: ${why}.`, 'info');
    return true;
  }
  const stopJob = () => sender.stopJob();
  const feedCalibration = () => Preflight.cleanFeedCalibration(LS.get('wirecam.s100cal'));
  /* a $100 (X steps/mm) the user sends is remembered as the feed calibration of the current tooling set */
  function send(line, o = {}) {
    const m = /^\$100=([\d.]+)$/.exec(asciiOnly(line).trim().replace(/\s+/g, ''));
    if (m && !o.nocal) {
      const T = curTool(),
        id = (T && T.set) || G.set100,
        cb = o.cb;
      if (id)
        o = {
          ...o,
          cb: (ok, c) => {
            if (ok) {
              const cal = feedCalibration();
              cal[id] = +m[1];
              LS.set('wirecam.s100cal', cal);
              G.set100 = id;
            }
            if (cb) cb(ok, c);
          },
        };
    }
    return sender.send(line, o);
  }
  /* what the operator can do about an alarm: a toast with the next step, and a desktop notification */
  function alarmHelp(a) {
    const W = window.WBToast;
    if (W) {
      if (a === 1 || a === 2)
        W(
          `Alarm ${a}: ${a === 1 ? 'a limit switch was hit' : 'a move would pass the soft limits'}. Check the axis is free, then home.`,
          { label: 'Home', fn: () => smartHome() },
        );
      else if (a === 8 || a === 9)
        W(
          `Alarm ${a}: homing did not find a switch. Check the switch wiring and $23, then home again.`,
          { label: 'Home again', fn: () => smartHome() },
        );
      else if (a === 3)
        W('Alarm 3: reset while moving, so positions may be lost. Home before running.', {
          label: 'Home',
          fn: () => smartHome(),
        });
      else
        W(`Alarm ${a}: ${ALM[a] || 'see the console'}.`, {
          label: 'Unlock ($X)',
          fn: () => send('$X'),
        });
    }
    if (window.WBNotify) WBNotify('Machine alarm', `ALARM:${a} ${ALM[a] || ''}`, { bad: true });
  }

  /* the setup wizard's first step: is this the firmware the machine needs? The settings the board lists say
     so (machine-settings.js hasHomingOrder): Rabbit GRBL's version line names no firmware */
  function cwFirmwareHint() {
    const order = Settings.hasHomingOrder({ settings: G.settings, ver: G.ver, welcome: G.welcome });
    if (order) return 'Rabbit GRBL found: the board lists the homing order settings ($50–$55).';
    return order === false
      ? 'The board lists no homing order settings ($50–$55). They only exist on Rabbit GRBL and Grbl_Esp32 builds.'
      : 'Reading the board’s settings to see whether it is Rabbit GRBL…';
  }

  /* ---------- connection ---------- */
  let ports = [],
    portSel = LS.get('wirecam.port') || '';
  function pickTransport() {
    return cfg.transport === 'sim' || !bridgeOK() ? 'sim' : 'bridge';
  }
  async function refreshPorts() {
    if (!bridgeOK()) return;
    $('#cPortMsg').textContent = 'Looking for ports…';
    try {
      ports = await listPorts();
      $('#cPortMsg').textContent = ports.length
        ? ''
        : 'No serial ports found. Check the USB cable, then press Refresh.';
      if (!ports.some((p) => p.p === portSel) && ports.length) {
        portSel = ports[0].p;
        LS.set('wirecam.port', portSel);
      }
    } catch (e) {
      $('#cPortMsg').textContent = 'Could not list ports: ' + String(e.message || e);
    }
    renderConn();
  }
  async function connect() {
    if (G.connected || G.connecting) return;
    const kind = pickTransport();
    if (kind === 'bridge' && !portSel) {
      await refreshPorts();
      if (!portSel) {
        log('No serial port selected. Plug in the Rabbit Board and press Refresh.', 'err');
        return;
      }
    }
    const link = kind === 'sim' ? new SimTransport() : new BridgeTransport(portSel);
    log(
      `Connecting: ${link.name}${kind === 'bridge' ? ' ' + portSel : ''} at ${cfg.baud} baud…`,
      'info',
    );
    await sender.open(link, cfg.baud);
  }
  function disconnect() {
    return sender.close();
  }

  /* ---------- program (G-code file) ---------- */
  function loadProgram(name, text, meta) {
    const { raw, cmds, nonAscii: nonA } = WBGrblSender.parseProgram(text, cfg.strip);
    if (raw.length > 200000) return toast('That file is too long (over 200,000 lines)');
    if (nonA)
      log(
        `${nonA} line${nonA > 1 ? 's' : ''} had characters GRBL would read as realtime commands; they were removed.`,
        'err',
      );
    /* the quantity belongs to the program it was typed for: another program makes one part, not as many */
    if (G.job && G.job.name !== name) {
      Object.assign(RS.batch, { n: 1, i: 1, used: 0, hold: false, fp: false });
    }
    G.job = {
      name,
      raw,
      cmds,
      idx: 0,
      sent: 0,
      acked: 0,
      errors: 0,
      done: {},
      state: JOB.READY,
      t0: 0,
      end: 0,
      check: false,
      meta: meta || {},
      text,
      plan: planAtLoad(meta, text),
    };
    runLoaded();
    const long = cmds.filter((c) => c.t.length >= sender.rxLimit()).length;
    log(
      `Loaded ${name}: ${cmds.length} commands from ${raw.length} lines.` +
        (long
          ? ` ${long} line${long > 1 ? 's are' : ' is'} longer than the receive buffer and will fail.`
          : ''),
      'info',
    );
    if (!(meta && (meta.plan || meta.calibration || meta.appWritten)))
      log(
        'This program was not simulated, so Control shows it but will not start it. Plan the part in Program and send it from there.',
        'info',
      );
    $('#plist').scrollTop = 0;
    renderJob();
  }
  /* File › Save diagnostics…: a read-only snapshot of the connection, GRBL settings and the console */
  if (window.WBDiag)
    window.WBDiag.source('control', () => {
      const j = G.job;
      const box = document.getElementById('clog');
      const lines = box ? [...box.children].slice(-300).map((d) => d.textContent) : [];
      return {
        connected: !!G.connected,
        link: G.link ? G.link.name || 'link' : null,
        state: G.st,
        sub: G.sub,
        homed: !!G.homed,
        ver: G.ver,
        opt: G.opt,
        mpos: G.mpos,
        wco: G.wco,
        pins: G.pins,
        bf: G.bf,
        settings: G.settings,
        job: j
          ? {
              name: j.name,
              state: j.state,
              check: !!j.check,
              lines: j.cmds ? j.cmds.length : 0,
              sent: j.sent,
              acked: j.acked,
              errors: j.errors,
            }
          : null,
        console: lines.concat(logPending.map((p) => p[0])),
      };
    });
  /* the Program workspace hands generated G-code over here */
  window.WBControl = {
    load(name, text, meta) {
      const j = G.job;
      if (j && jobBusy(j.state)) {
        toast('A program is running. Stop it before loading another.');
        return false;
      }
      loadProgram(name, text, meta);
      if (meta && (meta.plan || meta.calibration)) runOpen();
      return true;
    },
    get connected() {
      return !!G.connected;
    },
    get connecting() {
      return !!G.connecting;
    },
    get _G() {
      return G;
    },
    openRun() {
      if (G.job) runOpen();
      else toast('Send a part from Program first');
    },
    /* a read-only copy of what the board last reported (the bring-up wizard watches it) */
    status() {
      return {
        connected: !!G.connected,
        state: G.st,
        homed: !!G.homed,
        ver: G.ver,
        opt: G.opt || '',
        pins: G.pins || '',
        ov: G.ov.slice(),
        rabbit: !!Settings.hasHomingOrder({ settings: G.settings, ver: G.ver, welcome: G.welcome }),
      };
    },
    /* send GRBL feed and rapid override bytes (0x90–0x97) only; anything else is refused */
    applyOverrides(codes) {
      if (!G.connected || !Array.isArray(codes)) return false;
      if (
        !codes.every((c) => Number.isInteger(c) && c >= RT.OVERRIDE_FIRST && c <= RT.OVERRIDE_LAST)
      )
        return false;
      for (const c of codes) realtime(c);
      return true;
    },
  };
  function startJob(check, o = {}) {
    const j = G.job;
    if (!j) return toast('Open a G-code file first');
    if (!G.connected) return toast('Connect first');
    if (G.st !== 'Idle' && G.st !== 'Check')
      return toast(`GRBL is ${G.st}. It must be Idle to start.`);
    if (!check) {
      /* a program nobody simulated, or one that leaves the travel, never starts: not from the dialog, a batch or
         the queue (preflight-core.js programReason) */
      const w = interlock() || jobBlock() || Preflight.programReason(programFacts());
      if (w) {
        toast('Start refused: ' + w);
        log('Start refused: ' + w + '.', 'err');
        return false;
      }
    }
    /* a part that runs, is paused or is stopping ends before it starts again */
    if (!WBGrblSender.nextJobState(j.state, 'start'))
      return toast('A program is running or paused. Stop it first.');
    /* in a batch, parts after the first skip the load prompt (the wire tip is already at the nozzle after the cut) */
    let skip = null;
    if (o.skipLoad) {
      const firstFeed = j.cmds.findIndex((q) => /^(N\d+)?G0?1(?!\d).*X/i.test(q.t));
      const pi = j.cmds.findIndex(
        (q, i) => (firstFeed < 0 || i < firstFeed) && /^(N\d+)?M0*[01](?!\d)/.test(q.t),
      );
      if (pi >= 0) skip = new Set([pi]);
    }
    sender.jobEvent(j, 'start');
    Object.assign(j, {
      idx: 0,
      sent: 0,
      acked: 0,
      errors: 0,
      done: {},
      t0: Date.now(),
      end: 0,
      check: !!check,
      finishing: 0,
      settled: false,
      k: (j.meta && j.meta.k0) || 0,
      lt: 0,
      locOk: false,
      devN: 0,
      dev: null,
      promptLn: -1,
      skip,
      stepMode: !check && !!RS.step,
      gate: 0,
      lastX: null,
      logId: null,
      refused: [],
    });
    if (!check) runStarted();
    if (check) {
      send('$C', {
        quiet: true,
        job: true,
        cb: (ok) => {
          if (!ok) {
            sender.jobEvent(j, 'end');
            renderJob();
          }
        },
      });
    }
    log(check ? `Checking ${j.name} (no motion)…` : `Running ${j.name}…`, 'info');
    pump();
  }
  /* The machine, for the feed monitor, the machine tests and the first setup (feed.js, mtest.js, setup.js).
     state is the sender's live state (grbl-sender.js G): read it, change it only through the calls below. */
  window.WBControl.machine = Object.freeze({
    state: G,
    /* GRBL: a line (false when it is refused), a realtime byte (WBGrblSender.RT), the next queued lines */
    send: (line, opt) => send(line, opt),
    realtime: (code) => realtime(code),
    pump: () => pump(),
    /* the loaded program: start (check = no motion), pause or resume, stop, and a move along JOB_EVENTS */
    startJob: (check, opt) => startJob(check, opt),
    pauseJob: () => pauseJob(),
    stopJob: () => stopJob(),
    /* the next part of a batch is about to start by itself: keep it from starting (true = there was one) */
    cancelNextPart: () => batchCancel(),
    jobEvent: (job, event) => sender.jobEvent(job, event),
    /* homing: run it; forget it when an axis may have lost its position (driver alarm, E-stop); why a
       program may not start or resume without it ('' = fine) */
    home: () => smartHome(),
    cancelHome: (why) => cancelHome(why),
    jobBlock: () => jobBlock(),
    /* a part is running, paused or stopping: Program keeps its plan until it ends (the wb:job event) */
    partRunning: () => jobActive(),
    /* the bend zero was stored here (setup.js): keep it for the pre-flight check */
    recordZero: () => recordZero(),
    /* the built-in simulator is connected, not a real board */
    simulator: () => onSimulator(),
    forgetHome: () => {
      G.homed = false;
      for (const k in KEEP) LS.set(KEEP[k].key, null);
    },
    /* the board's $ settings: forget the last read before reading them again with $$ */
    forgetSettings: () => {
      G.settings = {};
    },
    /* the connection settings, the $ values the first setup expects, and saving them */
    cfg: () => cfg,
    expected: () => expected(),
    saveCfg: () => saveCfg(),
    /* serial ports (the feed monitor opens its own) */
    listPorts: () => listPorts(),
    bridgeOK: () => bridgeOK(),
    Bridge: BridgeTransport,
    /* the screen: console line, program card, big button, first setup wizard */
    log: (text, kind) => log(text, kind),
    renderJob: () => renderJob(),
    renderBig: () => renderBig(),
    openSetup: () => cwOpen(),
  });
  /* ---------- console ---------- */
  const LOGMAX = 1500;
  let logPending = [],
    logRAF = 0;
  function log(t, c = 'rx') {
    logPending.push([t, c]);
    if (!logRAF) logRAF = requestAnimationFrame(flushLog);
  }
  function flushLog() {
    logRAF = 0;
    const box = $('#clog');
    if (!box) return;
    const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
    const frag = document.createDocumentFragment();
    for (const [t, c] of logPending) {
      const d = document.createElement('div');
      d.className = 'l ' + c;
      d.textContent = (c === 'info' || c === 'err') && window.WBI18N ? window.WBI18N.t(t) : t;
      frag.appendChild(d);
    }
    box.appendChild(frag);
    logPending = [];
    while (box.childElementCount > LOGMAX) box.firstElementChild.remove();
    if (atEnd) box.scrollTop = box.scrollHeight;
  }
  const hist = LS.get('wirecam.cmdhist') || [];
  let hi = hist.length;
  $('#cmdForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#cmdIn').value.trim();
    if (!v) return;
    if (v === '?' || v === '!' || v === '~') {
      if (realtime(v.charCodeAt(0)) !== false) log('> ' + v + '  (realtime)', 'tx');
    } else send(v);
    if (hist[hist.length - 1] !== v) {
      hist.push(v);
      if (hist.length > 100) hist.shift();
      LS.set('wirecam.cmdhist', hist);
    }
    hi = hist.length;
    $('#cmdIn').value = '';
  });
  $('#cmdIn').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (hi > 0) {
        hi--;
        e.target.value = hist[hi];
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (hi < hist.length) {
        hi++;
        e.target.value = hist[hi] || '';
      }
    }
  });
  $('#cClear').onclick = () => {
    $('#clog').textContent = '';
  };

  /* ---------- rendering ---------- */
  const STC = OP.STATE_TONE;
  function renderConn() {
    const c = G.connected,
      k = pickTransport(),
      box = $('#cConn');
    if (!box) return;
    $('#cTrans').value = k;
    $('#cTrans').querySelector('[value="bridge"]').disabled = !bridgeOK();
    $('#cBaud').value = String(cfg.baud);
    $('#cPortRow').hidden = k !== 'bridge';
    $('#cPort').innerHTML = ports.length
      ? ports
          .map(
            (p) =>
              `<option value="${esc(p.p)}"${p.p === portSel ? ' selected' : ''}>${esc(p.n)}</option>`,
          )
          .join('')
      : '<option value="">No ports listed</option>';
    $('#cConnect').textContent = G.connecting ? 'Connecting…' : c ? 'Disconnect' : 'Connect';
    $('#cConnect').classList.toggle('pri', !c);
    $('#cConnect').disabled = G.connecting;
    $('#cConnect').classList.toggle('busy', !!G.connecting);
    ['#cTrans', '#cBaud', '#cPort', '#cRefresh'].forEach((s) => {
      const e = $(s);
      if (e) e.disabled = c || G.connecting;
    });
    $('#cInfo').textContent = c ? `${G.link ? G.link.name : ''}${G.ver ? ' · ' + G.ver : ''}` : '';
    const note = $('#cNote');
    note.textContent = !bridgeOK()
      ? 'This is the browser version: it runs the built-in simulator. Use the desktop app to connect the bender.'
      : k === 'sim'
        ? 'The simulator acts like GRBL with 4 axes, so you can try everything without the machine.'
        : '';
    renderHero();
    renderHeaderState();
  }
  /* the header pill: the machine state, or Homing while the app's homing run is busy */
  function renderHeaderState() {
    const bar = safetyBarState();
    $('#hdrConn').textContent = G.connected ? bar.state : 'Offline';
    $('#hdrConn').className = 'pill ' + (G.connected ? bar.tone : 'off');
  }
  function safetyBarState() {
    const wp = wpos();
    return OP.safetyBar({
      connected: G.connected,
      state: G.st,
      jobState: G.job ? G.job.state : undefined,
      homing: HM.busy,
      interlock: interlock(),
      nextPartDue: !!RS.auto,
      axes: axesOn().map((a) => ({
        k: a.k,
        label: a.label,
        unit: a.unit,
        value: G.mpos.length > a.i ? wp[a.i] : undefined,
      })),
    });
  }
  /* the always-visible bar over Control: state, positions, Hold and Stop */
  function renderSafeBar() {
    const bar = safetyBarState(),
      pill = $('#sbState');
    if (!pill) return bar;
    pill.textContent = bar.state;
    pill.className = 'pill ' + bar.tone;
    const why = $('#sbWhy');
    why.textContent = bar.interlock;
    why.hidden = !bar.interlock;
    $('#sbAxes').innerHTML = bar.axes
      .map(
        (a) =>
          `<span class="sbax" title="${esc(a.label)}"><b>${esc(a.k)}</b>${esc(a.text)}<small>${esc(a.unit)}</small></span>`,
      )
      .join('');
    const hold = $('#sbHold');
    hold.textContent = bar.hold.label;
    hold.disabled = !bar.hold.enabled;
    hold.dataset.action = bar.hold.action || '';
    hold.classList.toggle('go', bar.hold.label === 'Resume');
    $('#cStop').disabled = !bar.stop.enabled;
    $('#sbKeys').hidden = !cfg.keyJog;
    return bar;
  }
  function renderDRO() {
    renderBig();
    const st = G.connected ? G.st : 'Disconnected',
      b = $('#dState');
    b.textContent = st + (G.sub && st !== 'Disconnected' ? ':' + G.sub : '');
    b.className = 'stbig ' + (STC[st] || 'mute');
    renderHeaderState();
    const wp = wpos(),
      ax = axesOn();
    $('#dro').innerHTML = ax
      .map(
        (a) =>
          `<div class="ax"><div class="an"><b>${a.k}</b><span>${esc(a.label)}</span></div><div class="av mono">${G.mpos.length > a.i ? f3(wp[a.i]) : '—'}<small>${a.unit}</small></div><div class="am mono">M ${G.mpos.length > a.i ? f3(G.mpos[a.i]) : '—'}</div>${a.k === 'X' ? `<button class="btn sm" data-zero="${a.k}" title="Set ${a.k} work position to 0">Zero</button>` : ''}</div>`,
      )
      .join('');
    $('#dFS').textContent = G.connected ? `Feed ${Math.round(G.fs[0] || 0)} /min` : '';
    $('#dOv').textContent = `Feed ${G.ov[0]}% · Rapid ${G.ov[1]}%`;
    $('#dPins').textContent = G.pins ? 'Inputs: ' + G.pins : '';
    $('#dGC').textContent = G.gc ? G.gc : '';
    const alarm = G.connected && st === 'Alarm';
    $('#dAlarm').hidden = !alarm;
    $$('.ctl [data-need]').forEach((e) => {
      e.disabled = !G.connected || (e.dataset.need === 'idle' && !(st === 'Idle' || st === 'Jog'));
    });
    renderJogLock();
    const j = G.job;
    $('#jRun').disabled = !G.connected || !j || !(st === 'Idle') || jobBusy(j.state);
    renderJobBtns();
  }
  function renderJobBtns() {
    const j = G.job,
      act = j && (j.state === JOB.RUN || j.state === JOB.PAUSED);
    $('#jPause').disabled = !G.connected || !act;
    $('#jPause').textContent = j && j.state === JOB.PAUSED ? 'Resume' : 'Pause';
    $('#jStop').disabled = !G.connected || !(act || RS.auto);
    $('#jCheck').disabled = !G.connected || !j || act || G.st !== 'Idle';
    renderBig();
  }
  /* one big button that does the next thing for the machine's state: Connect → Home → Run → Pause → Resume */
  let bigFn = null;
  function bigNext() {
    const st = G.st || '',
      j = G.job,
      run = j && j.state === JOB.RUN,
      paused = j && j.state === JOB.PAUSED,
      homing = G.settings && G.settings[22] === '1';
    if (!G.connected)
      return G.connecting
        ? { l: 'Connecting…', dis: 1 }
        : {
            l: pickTransport() === 'sim' ? 'Connect to the simulator' : 'Connect',
            w: 'Not connected.',
            fn: () => connect(),
          };
    if (st === 'Alarm')
      return homing
        ? {
            l: 'Home',
            w: 'GRBL is in alarm. Homing finds the zero of every axis and clears it.',
            fn: () => smartHome(),
          }
        : {
            l: 'Unlock',
            w: 'GRBL is in alarm. Unlock only if you are sure where the machine is.',
            fn: () => send('$X'),
          };
    if (HM.busy || st === 'Home')
      return { l: 'Homing…', dis: 1, w: HM.say || 'Homing. Stop is in the bar at the top.' };
    if (paused || st.startsWith('Hold') || st === 'Door')
      return {
        l: 'Resume',
        go: 1,
        w: paused ? 'Paused. Resume carries on from here.' : 'Held.',
        fn: () => (paused ? $('#jPause').click() : realtime(RT.CYCLE_START)),
      };
    if (run)
      return { l: 'Pause', w: 'Running ' + (j.name || '') + '.', fn: () => $('#jPause').click() };
    if (homing && !G.homed && st === 'Idle')
      return { l: 'Home', w: 'Not homed since connecting.', fn: () => smartHome() };
    if (j && st === 'Idle')
      return {
        l: 'Run…',
        go: 1,
        w:
          (j.state === JOB.DONE
            ? 'Done. Run it again? '
            : 'Ready: ' + (j.name || 'program') + '. ') + 'A short check comes first.',
        fn: () => $('#jRun').click(),
      };
    if (!j)
      return {
        l: 'Open a program',
        w: 'Open a G-code file, or press Send to Control in Program.',
        fn: () => $('#jOpen').click(),
      };
    return { l: st || 'Busy', dis: 1 };
  }
  function renderBig() {
    const b = $('#cBig');
    if (!b) return;
    const off = !G.connected && !G.connecting;
    b.parentNode.hidden = off;
    $('#cBigWhy').hidden = off;
    const n = bigNext();
    bigFn = n.fn || null;
    b.textContent = n.l;
    b.disabled = !!n.dis;
    b.classList.toggle('go', !!n.go);
    $('#cBigWhy').textContent = n.w || '';
    renderSafeBar();
  }
  const ROWH = 24;
  let jobRAF = 0;
  function renderJob() {
    if (!jobRAF)
      jobRAF = requestAnimationFrame(() => {
        jobRAF = 0;
        renderJobNow();
      });
  }
  function renderJobNow() {
    const j = G.job;
    $('#jName').textContent = j ? j.name : 'No program loaded';
    if (!j) {
      $('#jStats').textContent =
        'Open a .nc or .gcode file, or press Send to Control in the Program step.';
      $('#jBar').style.transform = 'scaleX(0)';
      $('#pin').style.height = '0px';
      $('#pin').innerHTML = '';
      renderJobBtns();
      return;
    }
    const n = j.cmds.length,
      pct = n ? (j.acked / n) * 100 : 0;
    $('#jBar').style.transform = `scaleX(${(pct / 100).toFixed(4)})`;
    $('#jBar').className =
      'bar ' +
      (j.state === JOB.PAUSED || j.state === JOB.STOPPING ? 'warn' : j.errors ? 'err' : '');
    const el = j.t0 ? ((j.end || Date.now()) - j.t0) / 1000 : 0,
      eta = j.acked > 0 && j.state === JOB.RUN ? (el / j.acked) * (n - j.acked) : null;
    const lbl = {
      ready: 'Ready',
      run: j.check ? 'Checking' : 'Running',
      paused: 'Paused',
      stopping: 'Stopping',
      stopped: 'Stopped',
      done: 'Done',
    }[j.state];
    $('#jStats').innerHTML =
      `<b>${lbl}</b> · ${j.acked} / ${n} lines · ${pct.toFixed(0)}%${j.t0 ? ` · elapsed ${dur(el)}` : ''}${eta != null ? ` · about ${dur(eta)} left` : ''}${j.errors ? ` · <span style="color:var(--err)">${j.errors} error${j.errors > 1 ? 's' : ''}</span>` : ''}`;
    const box = $('#plist'),
      inner = $('#pin');
    inner.style.height = j.raw.length * ROWH + 'px';
    const cur = j.cmds[Math.max(0, j.acked)] ? j.cmds[Math.max(0, j.acked)].ln : -1;
    if (j.state === JOB.RUN && cur >= 0 && !G.userScroll) {
      const want = cur * ROWH - box.clientHeight / 3;
      if (Math.abs(box.scrollTop - want) > ROWH * 2) box.scrollTop = want;
    }
    const a = Math.max(0, Math.floor(box.scrollTop / ROWH) - 5),
      b = Math.min(j.raw.length, a + Math.ceil(box.clientHeight / ROWH) + 10);
    let h = '';
    const sentLn = new Set(G.inflight.filter((x) => x.src === 'job').map((x) => x.ln));
    for (let i = a; i < b; i++) {
      const d = j.done[i],
        c =
          d === 1
            ? 'ok'
            : d === 2
              ? 'er'
              : sentLn.has(i)
                ? 'tx'
                : i === cur && j.state !== JOB.READY
                  ? 'cur'
                  : '';
      h += `<div class="pl ${c}" style="top:${i * ROWH}px"><span>${i + 1}</span>${esc(j.raw[i]) || '&nbsp;'}</div>`;
    }
    inner.innerHTML = h;
    renderJobBtns();
    runRender();
  }
  let userScrollT;
  $('#plist').addEventListener('scroll', () => {
    renderJobNow();
  });
  $('#plist').addEventListener(
    'wheel',
    () => {
      G.userScroll = true;
      clearTimeout(userScrollT);
      userScrollT = setTimeout(() => (G.userScroll = false), 4000);
    },
    { passive: true },
  );
  setInterval(() => {
    if (G.job && G.job.state === JOB.RUN) renderJob();
  }, 1000);

  function renderJog() {
    const ax = axesOn();
    $('#jogSteps').innerHTML = cfg.steps
      .map(
        (s, i) =>
          `<button class="btn sm${i === cfg.stepI ? ' on' : ''}" data-step="${i}">${s}</button>`,
      )
      .join('');
    $('#jogFeed').value = cfg.jogFeed;
    $('#jogCont').checked = cfg.cont;
    $('#jogKeys').checked = cfg.keyJog;
    $('#jogAxes').innerHTML =
      ax
        .map(
          (a) =>
            `<div class="jr"><div class="an"><b>${a.k}</b><span>${esc(a.label)}</span></div><button class="btn jb" data-need="1" data-jog="${a.k}" data-dir="-1" aria-label="Jog ${a.k} minus"><svg class="ic" aria-hidden="true"><use href="#i-minus"/></svg></button><button class="btn jb" data-need="1" data-jog="${a.k}" data-dir="1" aria-label="Jog ${a.k} plus"><svg class="ic" aria-hidden="true"><use href="#i-plus"/></svg></button></div>`,
        )
        .join('') || '<p class="hint">No axes are switched on. Turn some on in Setup.</p>';
    renderDRO();
  }
  const jogState = () => ({
    connected: G.connected,
    state: G.st,
    jobState: G.job ? G.job.state : undefined,
    homing: HM.busy,
  });
  /* jog buttons are greyed when a jog would be refused, with the reason under them */
  const JOG_WHY = [
    [(s) => !s.connected, ''],
    [(s) => s.homing, 'Jog is off while the app homes.'],
    [
      (s) => OP.baseState(s.state) === OP.MACHINE_STATES.ALARM,
      'Jog is off in alarm: home or unlock first.',
    ],
    [(s) => OP.isJobActive(s.jobState), 'Jog is off while a program runs or is paused.'],
  ];
  function renderJogLock() {
    const s = jogState(),
      ok = OP.canJog(s);
    $$('#jogAxes [data-jog]').forEach((b) => (b.disabled = !ok));
    const why = ok ? null : JOG_WHY.find(([test]) => test(s));
    const hint = $('#jogWhy');
    if (!hint) return;
    hint.textContent = why ? why[1] : '';
    hint.hidden = !hint.textContent;
  }
  function renderSetup() {
    $('#sRx').value = cfg.rx;
    $('#sProto').value = cfg.proto;
    $('#sStrip').checked = cfg.strip;
    $('#sVerb').checked = cfg.verbose;
    $('#sSteps').value = cfg.steps.join(', ');
    $('#sAxes').innerHTML = cfg.axes
      .map(
        (a, i) =>
          `<tr><td><label class="chk"><input type="checkbox" data-ax="${i}" data-f="on"${a.on ? ' checked' : ''}> ${a.k}</label></td><td><input class="ti" data-ax="${i}" data-f="label" value="${esc(a.label)}" placeholder="e.g. Feed" aria-label="${a.k} name"></td><td><select class="ti" data-ax="${i}" data-f="unit" aria-label="${a.k} unit"><option${a.unit === 'mm' ? ' selected' : ''}>mm</option><option${a.unit === '°' ? ' selected' : ''}>°</option></select></td></tr>`,
      )
      .join('');
  }
  function renderMacros() {
    $('#mList').innerHTML = cfg.macros
      .map(
        (m, i) =>
          `<div class="mc"><input class="ti" data-mi="${i}" data-mf="n" value="${esc(m.n)}" maxlength="30" aria-label="Macro name"><textarea class="ti" data-mi="${i}" data-mf="g" rows="2" aria-label="Macro G-code">${esc(m.g)}</textarea><div class="row"><button class="btn sm pri" data-need="1" data-mrun="${i}">Run</button><button class="btn sm danger" data-mdel="${i}">Delete</button></div></div>`,
      )
      .join('');
    $('#mBar').innerHTML = cfg.macros
      .map(
        (m, i) =>
          `<button class="btn sm" data-need="1" data-mrun="${i}" title="${esc(m.g)}">${esc(m.n)}</button>`,
      )
      .join('');
    renderDRO();
  }
  let setT;
  function renderSettingsSoon() {
    clearTimeout(setT);
    setT = setTimeout(renderSettings, 120);
  }
  function renderSettings() {
    const ks = Object.keys(G.settings)
      .map(Number)
      .sort((a, b) => a - b);
    $('#fsTab').innerHTML = ks.length
      ? '<thead><tr><th>$</th><th style="text-align:left">Setting</th><th>Value</th></tr></thead><tbody>' +
        ks
          .map((k) => {
            const d = SETD[k] || ['', ''];
            return `<tr><td class="mono">$${k}</td><td style="text-align:left">${esc(d[0])}<small> ${esc(d[1])}</small></td><td><input class="ti mono" data-set="${k}" value="${esc(G.settings[k])}" aria-label="$${k} value"></td></tr>`;
          })
          .join('') +
        '</tbody>'
      : '<tbody><tr><td class="hint" style="text-align:left">Connect and press Read settings to load them from the board.</td></tr></tbody>';
  }
  function renderAll() {
    renderConn();
    renderDRO();
    renderJog();
    renderSetup();
    renderMacros();
    renderJob();
    renderSettings();
  }

  /* ---------- events ---------- */
  $('#cTrans').onchange = (e) => {
    cfg.transport = e.target.value;
    saveCfg();
    renderConn();
    if (pickTransport() === 'bridge') refreshPorts();
  };
  $('#cBaud').onchange = (e) => {
    cfg.baud = +e.target.value;
    saveCfg();
  };
  $('#cPort').onchange = (e) => {
    portSel = e.target.value;
    LS.set('wirecam.port', portSel);
  };
  $('#cRefresh').onclick = refreshPorts;
  $('#cConnect').onclick = () => (G.connected ? disconnect() : connect());
  $('#cBig').onclick = () => {
    if (bigFn) bigFn();
  };
  $('#cStop').onclick = () => {
    const j = G.job;
    if (HM.busy) cancelHome('Stop pressed');
    else if (RS.auto || (j && (j.state === JOB.RUN || j.state === JOB.PAUSED))) $('#jStop').click();
    else {
      realtime(RT.FEED_HOLD);
      log('> !  (feed hold)', 'tx');
    }
  };
  const HOLD_RUN = {
    [OP.HOLD_ACTIONS.PAUSE_JOB]: () => pauseJob(),
    [OP.HOLD_ACTIONS.RESUME_JOB]: () => pauseJob(),
    [OP.HOLD_ACTIONS.FEED_HOLD]: () => (HM.busy ? cancelHome('Hold pressed') : $('#aHold').click()),
    [OP.HOLD_ACTIONS.CYCLE_START]: () => $('#aStart').click(),
    [OP.HOLD_ACTIONS.CANCEL_NEXT]: () => batchCancel(),
  };
  $('#sbHold').onclick = (e) => {
    const run = HOLD_RUN[e.currentTarget.dataset.action];
    if (run) run();
    renderDRO();
  };
  $('#aHome').onclick = () => smartHome();
  $('#aUnlock').onclick = () => send('$X');
  $('#aWZero').onclick = () => setWireZero();
  /* ---------- homing for CAD v3: Y, Z and A each have one point target (a screw head) read by an NPN NC inductive
   sensor with a 0.3–0.5 mm gap (it switches within 1 mm). Y: active at and below Y0; Z: active over a few degrees at Z0; A: active a few degrees
   once per turn. A point target is only found by moving toward it, so before $H the app finds each target itself
   with short, bounded jogs (WBHoming in homing.js): Y down first, then Z and A toward their target from the saved
   position, then each axis is backed just off the + side so GRBL's $H seek toward − is only a few degrees.
   The last machine Z and A are kept after every move (wirecam.lastZ, wirecam.lastA) and the machine position at
   the end of the last homing in wirecam.homeAt, so the side of each target is known after a power cycle. ---------- */
  const sendP = (l, o = {}) =>
    new Promise((r) => {
      if (!send(l, { quiet: o.quiet !== false, cb: (ok) => r(!!ok) })) r(false);
    });
  async function waitIdle(ms = 30000) {
    const t0 = Date.now();
    await sleep(250);
    while (Date.now() - t0 < ms) {
      if (!G.connected || (HM.busy && HM.cancel)) return false;
      if (G.st === 'Idle' && G.lastStatus > t0 + 150) return true;
      if (G.st === 'Alarm') return false;
      await sleep(100);
    }
    return false;
  }
  async function freshPins() {
    const t = Date.now();
    while (Date.now() - t < 1500) {
      if (G.lastStatus > t + 50) break;
      await sleep(60);
    }
    return String(G.pins || '');
  }
  /* a machine record the next start relies on (home position, last disc and head angle, bend zero): a failed write
     goes to the Control log once per key, because the next start would then read a stale record */
  const keepWarned = new Set();
  function unsaved(key) {
    if (keepWarned.has(key)) return false;
    keepWarned.add(key);
    log(
      `Could not save ${key} (storage full or blocked): the next start may use an older record.`,
      'err',
    );
    return false;
  }
  function keep(key, value) {
    if (!LS.set(key, value)) return unsaved(key);
    keepWarned.delete(key);
    return true;
  }
  /* axes whose position is kept across power cycles: their home target sits mid-travel (Z) or repeats every turn (A) */
  const KEEP = { Z: { i: 2, key: 'wirecam.lastZ' }, A: { i: 3, key: 'wirecam.lastA' } };
  const rest = window.WBHoming ? WBHoming.restWatch() : { moved() {}, moving: () => true };
  /* a line that can turn the disc or the head is about to go out: mark that axis as moving at once, so a crash
     before the next status report can't leave a stale "stopped" position behind (the status poll lags by up to 0.7 s) */
  function markAMove(line) {
    const clean = WBGrblSender.stripComments(line);
    const all = /^\$H/i.test(clean) || goesToStored(clean);
    for (const k in KEEP) {
      if (!all && (/^\s*\$\d/.test(clean) || !new RegExp(`${k}\\s*[-+.\\d]`, 'i').test(clean)))
        continue;
      const { i, key } = KEEP[k],
        o = LS.get(key),
        a =
          G.homed && Array.isArray(G.mpos) && isFinite(G.mpos[i])
            ? +G.mpos[i].toFixed(2)
            : o && isFinite(o.a)
              ? o.a
              : null;
      rest.moved(G.lastStatus);
      if (a != null) keep(key, { a, moving: true, t: Date.now() });
    }
  }
  function saveLastA() {
    if (!G.connected || !G.homed || !Array.isArray(G.mpos)) return;
    const moving = rest.moving(G.st, G.lastStatus);
    for (const k in KEEP) {
      const { i, key } = KEEP[k];
      if (!isFinite(G.mpos[i])) continue;
      const a = +G.mpos[i].toFixed(2),
        o = LS.get(key);
      if (o && o.a === a && o.moving === moving) continue;
      keep(key, { a, moving, t: Date.now() });
    }
  }
  setInterval(saveLastA, 500);
  /* saved position of Z or A relative to the home point (0 = at the target), null if unknown or cut off mid-move */
  function lastRel(k) {
    const o = LS.get(KEEP[k].key),
      h = LS.get('wirecam.homeAt') || {};
    if (!o || !isFinite(o.a) || o.moving) return null;
    return o.a - (isFinite(h[k]) ? h[k] : 0);
  }
  async function smartHome() {
    if (HM.busy) return toast('Homing is already running');
    if (!G.connected) return toast('Not connected');
    const set = G.settings || {};
    if (set[22] === '0')
      return toast('Homing is off on the board ($22=0). Turn it on in Machine setup › Settings.');
    if (!['Idle', 'Alarm'].includes(G.st))
      return toast(`The machine is ${G.st}: wait until it is idle`);
    if (jobActive()) return toast('A program is running or paused. Stop it first.');
    {
      const w = interlock();
      if (w) return toast('Homing refused: ' + w);
    }
    if (!window.WBHoming) return toast('Homing is not available (homing.js did not load)');
    HM.busy = true;
    HM.cancel = false;
    HM.say = '';
    renderDRO();
    const msg = (t, o) => (window.WBMsg ? WBMsg(t, o) : toast(t));
    const name = { Z: 'bend disc (Z)', A: 'head (A)' };
    try {
      if (G.st === 'Alarm' && !(await sendP('$X'))) throw new Error('Unlock ($X) was refused');
      await waitIdle(3000);
      const last = { Z: lastRel('Z'), A: lastRel('A') };
      const r = await WBHoming.run(
        {
          jog: async (k, d, F) => (await sendP(`$J=G91G21${k}${d}F${F}`)) && waitIdle(60000),
          pins: freshPins,
          blocked: interlock,
          cancelled: () => HM.cancel,
          say: (t) => {
            HM.say = t;
            renderBig();
            msg(t);
          },
          ask: (axes) =>
            WBAsk({
              title: 'Check by eye',
              text: `The app doesn't know where the ${axes.map((k) => name[k]).join(' and the ')} ${axes.length > 1 ? 'were' : 'was'} left (first homing, or the last move was cut off). Jog ${axes.length > 1 ? 'each' : 'it'} until its screw head is within about ${WBHoming.NEAR}° of its sensor (Jog card), with the pins down. The app then searches up to ${WBHoming.NEAR + 15}° each way.`,
              ok: `Within ${WBHoming.NEAR}°: home`,
              cancel: 'Cancel',
            }),
          home: async () => {
            log('> $H  (targets found, axes just past them)', 'tx');
            const ok = await sendP('$H', { quiet: false });
            if (!ok || HM.cancel) return false;
            const t0 = Date.now();
            while (
              Date.now() - t0 < 5000 &&
              G.connected &&
              !HM.cancel &&
              G.st !== 'Alarm' &&
              !(G.lastStatus > t0 && G.st !== 'Home')
            )
              await sleep(100);
            if (G.connected && !HM.cancel && G.st === 'Idle') return (G.homed = true);
            return false;
          },
        },
        { last },
      );
      if (!r.ok) throw 0;
      /* a driver alarm or the E-stop during $H means the position found is not to be trusted */
      const w = interlock();
      if (w) {
        G.homed = false;
        throw new Error(`Homing not accepted: ${w}. Clear it, then home again.`);
      }
      G.homed = true;
      if (Array.isArray(G.mpos) && isFinite(G.mpos[2]) && isFinite(G.mpos[3]))
        keep('wirecam.homeAt', { Z: +G.mpos[2].toFixed(2), A: +G.mpos[3].toFixed(2) });
      saveLastA();
      msg('Homed. Y, Z and A are at their zero.');
      renderAll();
    } catch (e) {
      if (e) msg(String(e.message || e), { pop: 1 });
    } finally {
      HM.busy = false;
      HM.cancel = false;
      HM.say = '';
      renderDRO();
    }
  }
  /* the bend zero (G54 Y0 Z0 A0) was just stored here: keep where it sits in machine coordinates, so the
     pre-flight check can tell when it has moved (a G10 or G92 typed in the console, a reflashed board) */
  function recordZero() {
    const z = Preflight.cleanWorkZero({
      Y: G.mpos[1],
      Z: G.mpos[2],
      A: G.mpos[3],
      t: Date.now(),
    });
    if (z) keep('wirecam.g54', z);
    return !!z;
  }
  async function setWireZero() {
    if (!G.connected) return toast('Not connected');
    if (G.st !== 'Idle') return toast('The machine must be Idle');
    if (
      !(await WBAsk({
        title: 'Set wire zero',
        text: 'Cut the wire flush with the nozzle exit first (trim cut). Then X is set to 0 here (G92 X0).',
        ok: 'Set X0',
      }))
    )
      return;
    if (await sendP('G92 X0', { quiet: false })) toast('Wire zero set: X0 is the nozzle exit');
    else toast('G92 X0 was refused');
  }
  window.WBHome = smartHome;
  $('#aReset').onclick = () => {
    realtime(RT.SOFT_RESET);
    log('> Ctrl-X  (soft reset)', 'tx');
  };
  $('#aHold').onclick = () => {
    realtime(RT.FEED_HOLD);
    log('> !  (feed hold)', 'tx');
  };
  $('#aStart').onclick = () => {
    if (realtime(RT.CYCLE_START) === false) return;
    log('> ~  (cycle start)', 'tx');
  };
  /* only the feed (X) has a zero button: Y0 Z0 A0 are the bend zero (G54) the setup stored, which every program
     starts from, so they are set in Machine setup only (recordZero) */
  /* the pins down first, then the head, then the disc, one at a time; never the feed (WBOperator.goToZeroLines) */
  $('#aGoZero').onclick = async () => {
    const w = Preflight.notHomedReason(G.settings || {}, !!G.homed);
    if (w) return toast('Go to zero refused: ' + w);
    const lines = OP.goToZeroLines(axesOn().map((a) => a.k));
    if (!lines.length) return;
    if (
      !(await WBAsk({
        title: 'Go to zero',
        text: 'The pins go down, then the head turns to A0 and the disc to Z0. The wire does not move. Is the bending area clear, with no part sticking out of the nozzle?',
        ok: 'Go',
      }))
    )
      return;
    const w2 = Preflight.notHomedReason(G.settings || {}, !!G.homed);
    if (w2) return toast('Go to zero refused: ' + w2);
    for (const l of lines) if (!send(l)) break;
  };
  $('#dro').addEventListener('click', (e) => {
    const b = e.target.closest('[data-zero]');
    if (b && b.dataset.zero === 'X') setWireZero();
  });
  $$('[data-ov]').forEach((b) => (b.onclick = () => realtime(parseInt(b.dataset.ov, 16))));
  $('#jogSteps').addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (b) {
      cfg.stepI = +b.dataset.step;
      saveCfg();
      renderJog();
    }
  });
  $('#jogFeed').onchange = (e) => {
    const v = +e.target.value;
    if (v > 0) {
      cfg.jogFeed = v;
      saveCfg();
    }
  };
  $('#jogCont').onchange = (e) => {
    cfg.cont = e.target.checked;
    saveCfg();
  };
  $('#jogKeys').onchange = (e) => {
    cfg.keyJog = e.target.checked;
    saveCfg();
    renderSafeBar();
  };
  let contJog = null;
  /* soft and hard limits are off on this machine ($20=0, $21=0), so the app bounds every jog itself
     (operator-core.js jogRoom). GRBL queues jogs and its position report lags, so the jogs sent and not seen
     finished count too: jogSpans holds them per axis until a status report shows the machine at rest. */
  const JOG_AXIS = { X: 0, Y: 1, Z: 2, A: 3 };
  const jogSpans = {};
  function jogsSettled() {
    for (const k of Object.keys(jogSpans)) {
      jogSpans[k] = OP.jogSettled(jogSpans[k], G.st);
      if (!jogSpans[k]) delete jogSpans[k];
    }
  }
  function jog(k, dir, cont) {
    if (!G.connected) return toast('Connect first');
    if (G.st === 'Alarm') return toast('GRBL is in alarm: home or unlock first');
    {
      const w = interlock();
      if (w) return toast('Jog refused: ' + w);
    }
    const pos = wpos()[JOG_AXIS[k]],
      bounded = k !== 'X' && G.homed && isFinite(pos),
      at = { axis: k, dir, pos, homed: !!G.homed, limits: travel()[k] },
      room = OP.jogRoom({ ...at, span: jogSpans[k] });
    let d = cont ? room : Math.min(cfg.steps[cfg.stepI], room);
    d = Math.floor(d * 1e4) / 1e4;
    if (!(d > 0.0005))
      return toast(
        OP.jogRoom(at) > 0.0005
          ? `${k}: the jogs already sent reach the end of its travel`
          : `${k} is at the end of its travel`,
      );
    const before = jogSpans[k] || null,
      cb = () => {
        if (jogSpans[k]) jogSpans[k] = OP.jogAnswered(jogSpans[k]);
      };
    if (bounded) jogSpans[k] = OP.jogSent(before, pos, dir * d);
    if (send(`$J=G91G21${k}${dir * d}F${cfg.jogFeed}`, { quiet: cont, cb })) {
      if (cont) contJog = k;
    } else if (before) jogSpans[k] = before;
    else delete jogSpans[k];
  }
  $('#jogAxes').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-jog]');
    if (!b || b.disabled) return;
    e.preventDefault();
    if (cfg.cont) {
      b.setPointerCapture(e.pointerId);
      jog(b.dataset.jog, +b.dataset.dir, true);
    } else jog(b.dataset.jog, +b.dataset.dir, false);
  });
  const endCont = () => {
    if (contJog) {
      contJog = null;
      realtime(RT.JOG_CANCEL);
    }
  };
  $('#jogAxes').addEventListener('pointerup', endCont);
  $('#jogAxes').addEventListener('pointercancel', endCont);
  addEventListener('blur', endCont);
  $('#jogAxes').addEventListener('keydown', (e) => {
    const b = e.target.closest('[data-jog]');
    if (b && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      jog(b.dataset.jog, +b.dataset.dir, false);
    }
  });
  /* the operator's keys, anywhere in the app: Space holds and Escape stops while the machine moves; Escape
     during a jog cancels it; arrows jog only with Keyboard jog switched on (operator-core.js decides) */
  const isTypingIn = (el) =>
    !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable === true);
  /* a modal dialog on screen (its own [hidden] or a hidden parent leaves it without a box) owns the keys */
  const isDialogOpen = () =>
    [...document.querySelectorAll('[aria-modal="true"], dialog[open]')].some(
      (el) => el.getClientRects().length > 0,
    );
  const KEY_RUN = {
    [OP.KEY_ACTIONS.HOLD]: () => $('#sbHold').click(),
    [OP.KEY_ACTIONS.STOP]: () => $('#cStop').click(),
    [OP.KEY_ACTIONS.JOG_CANCEL]: () => realtime(RT.JOG_CANCEL),
    [OP.KEY_ACTIONS.CLOSE_RUN]: () => runClose(),
  };
  addEventListener(
    'keydown',
    (e) => {
      const act = OP.keyAction(
        {
          key: e.key,
          repeat: e.repeat,
          modifier: e.ctrlKey || e.metaKey || e.altKey,
          typing: isTypingIn(e.target),
          dialogOpen: isDialogOpen(),
        },
        {
          connected: G.connected,
          state: G.st,
          controlShown: document.body.classList.contains('ws-control'),
          runOpen: !!RS.open,
          nextPartDue: !!RS.auto,
          homing: HM.busy,
          keyboardJog: cfg.keyJog,
        },
      );
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      if (act.action === OP.KEY_ACTIONS.JOG) {
        const ax = axesOn()[act.axis];
        if (ax && OP.canJog(jogState())) jog(ax.k, act.dir, false);
        return;
      }
      KEY_RUN[act.action]();
    },
    true,
  );
  $('#jOpen').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 20e6) return toast('That file is over 20 MB');
    loadProgram(f.name, await f.text());
  };
  /* counts the batch from its first part again */
  function newBatch() {
    Object.assign(RS.batch, { i: 1, used: 0, hold: false });
    clearTimeout(RS.auto);
    RS.auto = null;
  }
  /* Stop, Hold, Escape, Space or the hold button on the machine in the seconds before the next part (batchNext): it
     does not start. The parts that are left stay as the quantity, so Start makes them. False when no part was due */
  function batchCancel() {
    if (!RS.auto) return false;
    const left = RS.batch.n - RS.batch.i + 1;
    newBatch();
    RS.batch.n = left;
    log(`Batch stopped: ${left} part${left > 1 ? 's' : ''} left. Press Start to go on.`, 'info');
    renderDRO();
    runRender();
    return true;
  }
  const startBatch = () => {
    batchCancel();
    preflight(() => {
      newBatch();
      startJob(false);
      runRender();
    });
  };
  $('#jRun').onclick = startBatch;
  /* ---------- pre-flight check: nothing starts until the board, the plan and the operator are ready ---------- */
  const planHash = () =>
    hashS(
      WBProgram.gcode()
        .split('\n')
        .filter((l) => !l.startsWith(';'))
        .join('\n'),
    );
  function hashS(s) {
    return Preflight.hashText(s);
  }
  /* tooling set of the planned part, and the $100 to use for it: a feed calibration on that set wins over the CAD value */
  function curTool() {
    try {
      return planOK() ? WBProgram.plan().T : null;
    } catch (e) {
      return null;
    }
  }
  function s100For(T) {
    return Preflight.s100For(T, feedCalibration());
  }
  /* the travel of Y, Z and A from Program's profile (preflight-core.js): jogs and programs stay inside it */
  const travel = () =>
    Preflight.travelLimits(window.WBProgram && WBProgram.profile && WBProgram.profile());
  /* the loaded program as the start rules see it: its plan when it is the one simulated in Program, whether the
     app wrote it as a test, and what in it leaves the travel */
  function programFacts() {
    const j = G.job;
    return {
      plan: planOK() ? WBProgram.plan() : null,
      /* the springback wizard and the rod test write their own programs (meta.calibration); appWritten marks
         any other program the app itself writes */
      calibration: !!(j && j.meta && (j.meta.calibration || j.meta.appWritten)),
      travel: j ? Preflight.travelProblems(j.cmds, travel()) : [],
      resumeMoved: resumeMoved(),
      resumeLost: !!(j && j.meta && j.meta.resumeAt && !j.stop),
    };
  }
  /* the pre-flight list (preflight-core.js decides); the one fix offered writes $100 */
  function pfItems() {
    const items = Preflight.checkItems({
      ...programFacts(),
      connected: !!G.connected,
      state: G.st,
      interlock: interlock(),
      homed: !!G.homed,
      settings: G.settings || {},
      feedCalibration: feedCalibration(),
      workZero: Preflight.cleanWorkZero(LS.get('wirecam.g54')),
      wco: G.wcoSeen ? G.wco : null,
      simulator: onSimulator(),
      feedMonitor: feedMonitorOn(),
    });
    return items.map((item) => ({
      st: item.status,
      t: item.text,
      fix: item.fix ? { l: item.fix.label, fn: writeS100(item.fix.s100, item.fix.set) } : null,
    }));
  }
  function writeS100(want, set) {
    return (done) =>
      send(`$100=${want}`, {
        nocal: true,
        cb: (okk) => {
          if (okk) {
            G.settings[100] = String(want);
            G.set100 = set;
            toast(`$100 set to ${want} for set ${set}`);
          } else toast('$100 was refused: the machine must be Idle');
          done();
        },
      });
  }
  function preflight(go, o = {}) {
    const j = G.job;
    if (!j) return toast('Open a G-code file first');
    let ov = $('#pfOv');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'pfOv';
      ov.className = 'srchov';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');
      ov.setAttribute('aria-labelledby', 'pfT');
      document.body.appendChild(ov);
    }
    const conf = Preflight.confirmations(planOK() ? WBProgram.plan() : null, !!j.meta.resume);
    const draw = () => {
      const it = pfItems(),
        blocked = it.some((x) => x.st === Preflight.STATUS.BAD);
      ov.innerHTML = `<div class="srchbox" style="width:min(520px,calc(100vw - 32px))"><h3 id="pfT">Before starting</h3><ul class="pfl">${it.map((x, i) => `<li class="${x.st}"><span class="ic">${x.st === 'ok' ? '✓' : x.st === 'bad' ? '✕' : '!'}</span><span>${esc(x.t)}${x.fix ? ` <button class="btn sm pri" data-pffix="${i}">${esc(x.fix.l)}</button>` : ''}</span></li>`).join('')}</ul>
      <ul class="pfl">${conf.map((t, i) => `<li><input type="checkbox" id="pfc${i}" aria-label="${esc(t)}"><label for="pfc${i}">${esc(t)}</label></li>`).join('')}</ul>
      ${blocked ? '<p class="hint" style="color:var(--err);margin:0">Fix the items marked ✕ first.</p>' : ''}
      <div class="srchbtn" style="gap:8px"><button class="btn" id="pfRe">Check again</button><button class="btn" id="pfNo">Cancel</button><button class="btn pri" id="pfGo" disabled>Start</button></div></div>`;
      const upd = () => {
        $('#pfGo').disabled = blocked || conf.some((_, i) => !$('#pfc' + i).checked);
      };
      ov.querySelectorAll('[data-pffix]').forEach(
        (b) =>
          (b.onclick = () => {
            b.disabled = true;
            it[+b.dataset.pffix].fix.fn(() => setTimeout(draw, 150));
          }),
      );
      ov.querySelectorAll('input').forEach((i) => (i.onchange = upd));
      $('#pfNo').onclick = () => {
        ov.hidden = true;
      };
      $('#pfRe').onclick = () => {
        if (G.connected && !Object.keys(G.settings).length) send('$$', { quiet: true });
        setTimeout(draw, 400);
      };
      $('#pfGo').onclick = () => {
        /* the list above is from when the dialog was drawn: check again at the moment of starting */
        if (G.job !== j) {
          ov.hidden = true;
          return toast('Another program was loaded. Press Start again.');
        }
        if (pfItems().some((x) => x.st === Preflight.STATUS.BAD)) {
          draw();
          return toast('Something changed since the check. Fix the items marked ✕ first.');
        }
        ov.hidden = true;
        go();
      };
      upd();
    };
    if (G.connected && !Object.keys(G.settings).length) send('$$', { quiet: true });
    draw();
    ov.hidden = false;
    setTimeout(() => {
      const c = $('#pfc0');
      if (c) c.focus();
    }, 0);
  }
  /* ---------- recovery after a power loss or a closed tab: the active run is kept in this browser until it finishes ---------- */
  let actT = 0;
  function saveActive(now) {
    const j = G.job;
    if (!j || j.check) return;
    if (!now && Date.now() - actT < 1000) return;
    actT = Date.now();
    const a = LS.get('wirecam.active');
    if (!a) return;
    const b = planOK() ? WBProgram.bendOf(j.k || 0) : null;
    a.k = j.k || 0;
    if (b && b.dn) a.dn = b.dn;
    if (j.lastX != null) a.x = +j.lastX.toFixed(3);
    a.t = Date.now();
    LS.set('wirecam.active', a);
  }
  function renderRecov() {
    const el = $('#cRecov');
    if (!el) return;
    const a = LS.get('wirecam.active'),
      j = G.job;
    if (!a || (j && (j.state === JOB.RUN || j.state === JOB.PAUSED))) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    /* after a power loss or a closed app the axes have lost their position, and homing moves the pins, disc and
       head around the half-made part: it is taken out first, and the part is made again from the start */
    el.innerHTML = `<h3>An unfinished run</h3><p style="margin:0 0 6px">“${esc(a.part || a.name)}” stopped at bend ${a.dn || '?'}${a.x != null ? ` (wire at X ${a.x} mm)` : ''}, ${new Date(a.t || a.t0).toLocaleString()}. After a power loss or a closed app the machine no longer knows where it is, so that part can't be finished.</p>
    <ol class="hint" style="margin:0 0 6px 18px;padding:0"><li>Take the half-made part out: cut it off at the nozzle.</li><li>Connect and home ($H). GRBL starts in alarm after a power loss.</li><li>Trim the wire at the nozzle, then start the part again from the beginning.</li></ol>
    <div class="row"><button class="btn" id="rcNo">Done: the part is out</button></div>`;
    const no = $('#rcNo');
    if (no)
      no.onclick = () => {
        LS.set('wirecam.active', null);
        renderRecov();
      };
  }
  setTimeout(renderRecov, 1500);
  window.addEventListener('wb:plan', () => setTimeout(renderRecov, 50));
  /* ---------- shop-floor mode ---------- */
  let wakeL = null;
  async function shopSet(on) {
    $('#run').classList.toggle('shop', on);
    LS.set('wirecam.shop', on);
    $('#rShop').setAttribute('aria-pressed', on);
    try {
      if (on && navigator.wakeLock && !wakeL) {
        wakeL = await navigator.wakeLock.request('screen');
        wakeL.addEventListener('release', () => {
          wakeL = null;
        });
      } else if (!on && wakeL) {
        await wakeL.release();
        wakeL = null;
      }
    } catch (e) {
      /* the screen may still dim: shop mode works without the wake lock */
      console.warn('Wake lock:', e && e.message);
    }
    try {
      if (on && !document.fullscreenElement && document.documentElement.requestFullscreen)
        await document.documentElement.requestFullscreen();
      else if (!on && document.fullscreenElement) await document.exitFullscreen();
    } catch (e) {
      /* shop mode works in the window too */
      console.warn('Full screen:', e && e.message);
    }
    setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
  }
  $('#rShop').onclick = () => shopSet(!$('#run').classList.contains('shop'));
  if (LS.get('wirecam.shop')) $('#run').classList.add('shop');
  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'visible' &&
      $('#run').classList.contains('shop') &&
      !wakeL &&
      navigator.wakeLock
    )
      navigator.wakeLock
        .request('screen')
        .then((w) => {
          wakeL = w;
        })
        .catch(() => {
          /* the screen may still dim: see shopSet */
        });
  });
  $('#jCheck').onclick = () => startJob(true);
  $('#jPause').onclick = pauseJob;
  $('#jStop').onclick = () => batchCancel() || stopJob();
  $('#fsRead').onclick = () => {
    G.settings = {};
    renderSettings();
    send('$$');
  };
  $('#fsTab').addEventListener('change', (e) => {
    const k = e.target.dataset.set;
    if (k == null) return;
    const v = e.target.value.trim();
    if (!/^[-+]?\d*\.?\d+$/.test(v)) {
      toast('Enter a number');
      renderSettings();
      return;
    }
    send(`$${k}=${v}`, {
      cb: (ok) => {
        if (ok) {
          G.settings[k] = v;
          toast(`$${k} set to ${v}`);
        } else renderSettings();
      },
    });
  });
  $$('[data-ctab]').forEach(
    (b) =>
      (b.onclick = () => {
        $$('[data-ctab]').forEach((x) => x.setAttribute('aria-selected', x === b));
        $$('.cpane').forEach((p) => (p.hidden = p.id !== 'cp-' + b.dataset.ctab));
      }),
  );
  document.addEventListener('click', (e) => {
    const r = e.target.closest('[data-mrun]');
    if (r && !r.disabled) {
      const m = cfg.macros[+r.dataset.mrun];
      if (m)
        m.g
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((l) => (/^\$H$/i.test(l) ? smartHome() : send(l)));
    }
    const d = e.target.closest('[data-mdel]');
    if (d) {
      cfg.macros.splice(+d.dataset.mdel, 1);
      saveCfg();
      renderMacros();
    }
  });
  $('#mAdd').onclick = () => {
    cfg.macros.push({ n: 'New macro', g: '' });
    saveCfg();
    renderMacros();
  };
  $('#mList').addEventListener('change', (e) => {
    const i = e.target.dataset.mi,
      f = e.target.dataset.mf;
    if (i == null) return;
    cfg.macros[+i][f] = f === 'n' ? e.target.value.slice(0, 30) : e.target.value;
    saveCfg();
    renderMacros();
  });
  $('#sAxes').addEventListener('change', (e) => {
    const i = e.target.dataset.ax,
      f = e.target.dataset.f;
    if (i == null) return;
    const a = cfg.axes[+i];
    if (f === 'on') a.on = e.target.checked;
    else if (f === 'label') a.label = e.target.value.slice(0, 20);
    else a.unit = e.target.value;
    saveCfg();
    renderJog();
    renderDRO();
  });
  $('#sRx').onchange = (e) => {
    const v = +e.target.value;
    if (v >= 16 && v <= 4096) {
      cfg.rx = v | 0;
      saveCfg();
    } else {
      toast('Use 16 to 4096 bytes');
      renderSetup();
    }
  };
  $('#sProto').onchange = (e) => {
    cfg.proto = e.target.value;
    saveCfg();
  };
  $('#sStrip').onchange = (e) => {
    cfg.strip = e.target.checked;
    saveCfg();
  };
  $('#sVerb').onchange = (e) => {
    cfg.verbose = e.target.checked;
    G.showStatus = false;
    saveCfg();
  };
  $('#sSteps').onchange = (e) => {
    const v = e.target.value
      .split(/[,\s]+/)
      .map(Number)
      .filter((x) => x > 0)
      .slice(0, 6);
    if (v.length) {
      cfg.steps = v;
      cfg.stepI = Math.min(cfg.stepI, v.length - 1);
      saveCfg();
      renderJog();
    } else renderSetup();
  };

  /* ---------- run screen: big controls, the 3D plan driven by the machine's own position, readable prompts ---------- */
  const RS = {
    open: false,
    mounted: false,
    lastPrompt: -1,
    beepT: 0,
    info: null,
    step: false,
    batch: { n: 1, i: 1, rod: 0, used: 0, times: [], t0: 0, fp: false, hold: false },
    auto: null,
    fpOn: LS.get('wirecam.fpcheck') !== false,
  };
  const isM0 = (l) => /^(N\d+)?M0*[01](?!\d)/.test(l || '');
  const promptText = (ln) => {
    const j = G.job,
      r = (j && j.raw[ln]) || '',
      m = /\(([^)]*)\)/.exec(r) || /;\s*(.*)$/.exec(r);
    /* G-code comments are ASCII, so the wire size is written "D2 mm"; show it as the rest of the app does, "Ø2 mm" */
    return m && m[1].trim()
      ? m[1].trim().replace(/\bD(\d+(?:\.\d+)?) mm\b/g, 'Ø$1 mm')
      : 'The program paused (M0). Press Resume to carry on.';
  };
  /* the loaded program is the plan Program simulated: the plan it was loaded from (job.plan, kept at load) is still
     Program's plan. Program keeps that plan while a part runs (partRunning), so editing Design or Program then
     doesn't turn off the off-plan hold, the live view or the resume program */
  const planOK = () => {
    const j = G.job;
    return !!(
      j &&
      j.meta &&
      j.meta.plan &&
      j.plan &&
      window.WBProgram &&
      WBProgram.plan() === j.plan
    );
  };
  /* the plan a program is loaded from: Program's plan when the program's G-code is that plan's, else null */
  const planAtLoad = (meta, text) =>
    meta &&
    meta.plan &&
    window.WBProgram &&
    WBProgram.plan() &&
    WBProgram.gcode() === (meta.sig || text)
      ? WBProgram.plan()
      : null;
  /* where the machine stands: X is the wire fed for this part (G92, which Stop ends), machineX the feed itself */
  const standsAt = () => {
    const [X, Y, Z, A] = wpos();
    return { X, Y, Z, A, machineX: G.mpos[0], state: G.st, sub: G.sub };
  };
  /* what was moved since the loaded resume program was made ('' = nothing, or another program) */
  const resumeMoved = () => Preflight.resumeMoved((G.job?.meta || {}).resumeAt, standsAt());
  /* the running program has come to the plan's moves (run-screen-core.js) */
  const onPlan = (j) => planOK() && RunScreen.onPlan(j, (j.meta.resume ? j.meta : j.plan).planLine);
  /* tell Program when a part starts or stops running (it holds its plan meanwhile) */
  let jobWasBusy = false;
  function jobBusyChanged() {
    const busy = jobActive();
    if (busy === jobWasBusy) return;
    jobWasBusy = busy;
    window.dispatchEvent(new CustomEvent('wb:job', { detail: { busy } }));
  }
  /* the line the machine is waiting on: real GRBL answers M0 only after Resume, so it is the oldest line still in flight */
  function promptLine() {
    const j = G.job;
    if (!j || j.state !== JOB.RUN || G.st !== 'Hold') return -1;
    const f = G.inflight.find((x) => x.src === 'job');
    return f && isM0(f.line) ? f.ln : -1;
  }
  function runLoaded() {
    RS.lastPrompt = -1;
    if (RS.open) {
      runMount();
      runRender();
    }
  }
  function runMount() {
    const want = RS.open && planOK();
    if (want && !RS.mounted) {
      WBProgram.mount($('#r3d'));
      RS.mounted = true;
    } else if (!want && RS.mounted) {
      WBProgram.unmount();
      RS.mounted = false;
    }
    $('#rNo').hidden = want;
    if (!want)
      $('#rNo').textContent =
        G.job && G.job.meta && G.job.meta.plan
          ? 'The part changed in Design or Program after this program was sent. Send it again from Program to see it here.'
          : G.job && G.job.meta && G.job.meta.calibration
            ? 'Springback test pieces: follow the prompts.'
            : 'No simulation for this file. Programs sent from the Program step show the machine here, following its real position.';
  }
  function runOpen() {
    RS.open = true;
    $('#run').hidden = false;
    document.body.classList.add('running');
    runMount();
    runRender();
    setTimeout(() => window.dispatchEvent(new Event('resize')), 30);
  }
  function runClose() {
    RS.open = false;
    $('#run').hidden = true;
    document.body.classList.remove('running');
    if (RS.mounted) {
      WBProgram.unmount();
      RS.mounted = false;
    }
  }
  window.WBRun = {
    close: runClose,
    onShow(info) {
      RS.info = info;
      runNow();
    },
  };
  function beep() {
    try {
      const a = new (window.AudioContext || window.webkitAudioContext)(),
        t = a.currentTime;
      [
        [880, 0],
        [1175, 0.16],
      ].forEach(([f, d]) => {
        const o = a.createOscillator(),
          g = a.createGain();
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(0.2, t + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.14);
        o.connect(g).connect(a.destination);
        o.start(t + d);
        o.stop(t + d + 0.16);
      });
      setTimeout(() => a.close(), 600);
    } catch (e) {
      /* no sound device: the prompt is still on screen */
      console.warn('Prompt sound:', e && e.message);
    }
  }
  /* follow the plan from status reports; hold the machine if it is somewhere the plan never goes */
  function runStatus() {
    const j = G.job;
    if (!j) return;
    /* the place where a part stopped is only worth something while the machine knows its position: the wire has no home */
    if (j.stop && Preflight.notHomedReason(G.settings || {}, !!G.homed)) j.stop = null;
    if (
      (j.state === JOB.RUN || j.state === JOB.PAUSED) &&
      !j.check &&
      G.mpos.length >= 4 &&
      onPlan(j)
    ) {
      const pos = standsAt(),
        r = WBProgram.locate(pos, j.k || 0);
      if (r && r.ok) {
        j.k = r.k;
        j.lt = r.lt;
        j.locOk = true;
        j.devN = 0;
        j.lastX = pos.X;
        if (RS.mounted) WBProgram.live(r.k, r.lt);
        saveActive();
      } else if (j.locOk && G.st === 'Run' && j.state === JOB.RUN && cfg.devHold !== false) {
        if (++j.devN >= 3) {
          const R = WBProgram.plan(),
            m = R.moves[j.k],
            P = R.P,
            tol = { X: P.devX, Y: 0.6, Z: P.devAng, A: P.devAng },
            u = { X: ' mm', Y: ' mm', Z: '°', A: '°' },
            bad = [];
          const rg = WBSim.moveRange(m);
          for (const ax of ['X', 'Y', 'Z', 'A']) {
            const [s, e] = rg[ax],
              lo = Math.min(s, e) - tol[ax],
              hi = Math.max(s, e) + tol[ax];
            if (pos[ax] < lo || pos[ax] > hi)
              bad.push(
                `${ax} is ${pos[ax].toFixed(2)}${u[ax]}, the plan expects ${Math.abs(e - s) > 1e-6 ? `${s.toFixed(2)} to ${e.toFixed(2)}` : s.toFixed(2)}${u[ax]} (±${tol[ax]}${u[ax]})`,
              );
          }
          realtime(RT.FEED_HOLD);
          sender.jobEvent(j, 'hold');
          j.dev = { move: WBProgram.moveName(j.k), bad };
          log('Feed hold: the machine left the planned path. ' + bad.join('; '), 'err');
          if (!RS.open) runOpen();
          beep();
        }
      }
    }
    const pl = promptLine();
    if (pl >= 0 && pl !== RS.lastPrompt) {
      RS.lastPrompt = pl;
      beep();
      if (!RS.open && j.meta && (j.meta.plan || j.meta.calibration)) runOpen();
    }
    if (pl < 0 && G.st !== 'Hold') RS.lastPrompt = -1;
    runRender();
  }
  let runRAF = 0;
  function runRender() {
    if (!RS.open || runRAF) return;
    runRAF = requestAnimationFrame(() => {
      runRAF = 0;
      runNow();
    });
  }
  /* Start only while no program runs, Hold only while one does, Stop always in its place (operator-core.js) */
  function renderRunButtons(promptAt) {
    const j = G.job,
      btn = OP.runButtons({
        connected: G.connected,
        state: G.st,
        hasJob: !!j,
        jobState: j ? j.state : undefined,
        atPrompt: promptAt >= 0,
        interlock: interlock(),
        nextPartDue: !!RS.auto,
      });
    const start = $('#rStart'),
      hold = $('#rHold'),
      stop = $('#rStop');
    start.hidden = !btn.start.shown;
    start.disabled = !btn.start.enabled;
    start.textContent = btn.start.label;
    hold.hidden = !btn.hold.shown;
    hold.disabled = !btn.hold.enabled;
    hold.textContent = btn.hold.label;
    hold.classList.toggle('res', btn.hold.resume);
    stop.hidden = !btn.stop.shown;
    stop.disabled = !btn.stop.enabled;
    const bar = safetyBarState();
    const why = $('#rWhy');
    why.textContent = bar.interlock;
    why.hidden = !bar.interlock;
    $('#rPos').innerHTML = bar.axes
      .map(
        (a) =>
          `<span title="${esc(a.label)}"><b>${esc(a.k)}</b> ${esc(a.text)}<small>${esc(a.unit)}</small></span>`,
      )
      .join('');
  }
  /* true when the text is new. Compared with what was set, not with the text on screen: the German interface
     rewrites that text, and a mismatch on every render kept pulling the focus back to Resume */
  function setText(el, text) {
    if (el.dataset.src === text) return false;
    el.dataset.src = text;
    el.textContent = text;
    return true;
  }
  function runNow() {
    if (!RS.open) return;
    const j = G.job,
      R = planOK() ? WBProgram.plan() : null,
      st = G.connected ? G.st : 'Disconnected';
    $('#rName').textContent = j ? j.name : 'No program loaded';
    const pl = promptLine(),
      act = j && jobBusy(j.state);
    const state = RunScreen.stateOf({
        connected: G.connected,
        machineState: st,
        hasJob: !!j,
        jobState: j ? j.state : undefined,
        check: !!(j && j.check),
        offPlan: !!(j && j.dev),
        atPrompt: pl >= 0,
      }),
      lbl = state.label,
      cls = state.level;
    const p = $('#rState');
    p.textContent = lbl;
    p.className = 'pill ' + cls;
    /* bend counter and progress */
    const planFacts = R ? { moves: R.moves.length, nDesign: R.nDesign, time: R.time } : null,
      jobFacts = j
        ? { state: j.state, k: j.k, lt: j.lt, acked: j.acked, lines: j.cmds.length }
        : null,
      shown = RunScreen.progress(planFacts, jobFacts, !!act, (k) => WBProgram.bendOf(k)),
      frac = shown.fraction;
    $('#rBend').innerHTML = shown.bend;
    $('#rBar').style.transform = `scaleX(${frac.toFixed(4)})`;
    $('#rBar').className = cls === 'err' ? 'err' : cls === 'warn' ? 'warn' : '';
    $('#rTime').textContent = RunScreen.timeText(j, Date.now(), !!act, planFacts, frac);
    if (R && $('#rTicks').dataset.k !== j.text.length + '|' + R.moves.length) {
      $('#rTicks').dataset.k = j.text.length + '|' + R.moves.length;
      $('#rTicks').innerHTML = RunScreen.bendTicks(R)
        .map((t) => `<i style="left:${t.left}%" title="Bend ${t.dn}"></i>`)
        .join('');
    } else if (!R) $('#rTicks').innerHTML = '';
    /* prompt, deviation, current move */
    const prompt =
      G.connected && G.st === 'Door'
        ? 'The lid is open. The machine is holding. Close the lid, then press Resume.'
        : pl >= 0
          ? promptText(pl)
          : null;
    $('#rPrompt').hidden = prompt == null;
    if (prompt != null && setText($('#rPText'), prompt)) $('#rResume').focus();
    const dv = $('#rDev');
    dv.hidden = !(j && j.dev);
    if (j && j.dev)
      $('#rDevT').innerHTML = `During “${esc(j.dev.move)}”: ` + j.dev.bad.map(esc).join('; ') + '.';
    const i = RS.info,
      near = R && i && act ? RunScreen.clearanceOf(i, WBSim.partName) : null;
    $('#rNow').innerHTML =
      R && i && act
        ? `<div class="rk">Now</div><b>${esc(WBProgram.moveName(j.k))}</b><div class="rcl ${i.lvl}">${near ? near.lead + esc(near.part) : 'Nothing nearby'}</div>`
        : '';
    /* bends list */
    if (R) {
      const cur = j && act ? WBProgram.bendOf(j.k || 0) : null;
      $('#rList').innerHTML = RunScreen.bendRows(R.bends, cur, !!(j && j.state === JOB.DONE))
        .map(
          (g) =>
            `<li class="${g.mark}"><span class="n">${g.dn}</span><span>${g.text}<small>plane ${g.plane}°</small></span></li>`,
        )
        .join('');
      const c = $('#rList .cur');
      if (c) c.scrollIntoView({ block: 'nearest' });
    } else $('#rList').innerHTML = '';
    if (renderReady(j, act) && state.key === RunScreen.STATE.READY) {
      p.textContent = RunScreen.LABELS[RunScreen.STATE.NOT_READY];
      p.className = 'pill warn';
    }
    renderRunButtons(pl);
    $('#rOv').textContent = G.ov[0] + '%';
    /* step mode */
    const nx = $('#rNext'),
      sm = !!(j && j.stepMode && j.state === JOB.RUN);
    nx.hidden = !sm;
    if (sm) {
      const nm = nextMoveName();
      nx.disabled =
        !!(j.gate > 0) ||
        G.st !== 'Idle' ||
        pl >= 0 ||
        G.inflight.some((x) => x.src === 'job' && isMotion(x.line));
      $('#rNextT').textContent = nm || 'next line';
    }
    $('#rStepMode').checked = j && act ? !!j.stepMode : RS.step;
    /* batch */
    const B = RS.batch,
      U = (j && j.meta && j.meta.U) || 0;
    $('#rQty').value = B.n;
    $('#rRod').value = B.rod || '';
    $('#rBatchT').innerHTML =
      (B.n > 1 ? prodLine(B, U) : U ? `${fx0(U)} mm of wire per part` : '') +
      (B.fpSkip ? ' · <span class="fpskip">first-part check skipped: springback known</span>' : '');
    $('#rFp').checked = RS.fpOn;
    /* a part that was stopped: where, and whether it can be finished */
    const stopped = resumeCard();
    $('#rResumeC').hidden = !stopped;
    if (stopped) {
      setText($('#rResAt'), stopped.where);
      setText($('#rResNote'), stopped.why || stopped.note);
      $('#rResNote').className = stopped.why ? 'hint bad' : 'hint';
      $('#rResGo').disabled = !!stopped.why;
    }
    /* measure a finished part */
    const mc = $('#rMeasC'),
      canMeas = !!(j && j.state === JOB.DONE && !j.check && R);
    mc.hidden = !canMeas;
    const fpq = canMeas && RS.batch.hold;
    mc.classList.toggle('fp', !!fpq);
    $('#rMeasK').textContent = fpq
      ? `Check part ${RS.batch.i - 1} before making the rest`
      : 'Measure this part';
    $('#rFpBtns').hidden = !fpq;
    $('#rMeasSave').hidden = !!fpq;
    if (canMeas && mc.dataset.id !== String(j.logId)) {
      mc.dataset.id = String(j.logId);
      $('#rMeas').innerHTML = WBProgram.groups()
        .map(
          (g) =>
            `<label class="f">Bend ${g.dn} · ${g.theta.toFixed(1)}°${g.step ? ' curve' : ''}<input class="ti" type="number" step="0.1" inputmode="decimal" data-rm="${g.dn}" placeholder="measured"></label>`,
        )
        .join('');
      $('#rMeasMsg').textContent = '';
    }
    if (window.WBStatus) {
      const line = RunScreen.statusLine(state, frac, !!(R && act));
      WBStatus.set('control', line.text, line.level);
    }
  }
  /* readiness card: before a run, what still blocks Start (the pre-flight's blocking items) and the next step as a button */
  const readyH = { l: '', b: '' };
  function renderReady(j, act) {
    const box = $('#rReady');
    let bad = [];
    if (!act && j) {
      try {
        bad = pfItems().filter((x) => x.st === 'bad');
      } catch (e) {
        bad = [];
      }
    }
    box.hidden = !bad.length;
    $('#rStart').classList.toggle('wait', !!bad.length);
    if (!bad.length) return 0;
    const html = bad.map((x) => `<li>${esc(x.t)}</li>`).join('');
    if (readyH.l !== html) $('#rReadyL').innerHTML = readyH.l = html;
    const needHome =
      G.connected &&
      G.st !== 'Door' &&
      (G.st === 'Alarm' || ((G.settings || {})[22] === '1' && !G.homed));
    const btns = !G.connected
      ? bridgeOK()
        ? '<button class="btn pri" data-rr="conn">Connect to the bender</button><button class="btn" data-rr="sim">Try the simulator</button>'
        : '<button class="btn pri" data-rr="sim">Try the simulator</button>'
      : needHome && !HM.busy
        ? '<button class="btn pri" data-rr="home">Home</button>'
        : '';
    if (readyH.b !== btns) $('#rReadyB').innerHTML = readyH.b = btns;
    return bad.length;
  }
  $('#rReadyB').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rr]');
    if (!b) return;
    const k = b.dataset.rr;
    if (k === 'home') smartHome();
    else if (k === 'conn' || k === 'sim') {
      cfg.transport = k === 'sim' ? 'sim' : cfg.transport === 'sim' ? 'bridge' : cfg.transport;
      saveCfg();
      renderConn();
      connect();
    }
    runRender();
  });
  $('#rStart').onclick = () => {
    if (G.job) startBatch();
  };
  const fx0 = (v) => Math.round(v).toLocaleString();
  function nextMoveName() {
    const j = G.job;
    if (!j) return '';
    let i = j.idx;
    while (i < j.cmds.length && !isMotion(j.cmds[i].t)) i++;
    const c = j.cmds[i];
    if (!c) return '';
    const lm =
      j.meta && j.meta.lineOf
        ? (() => {
            const m = [];
            j.meta.lineOf.forEach((l, k) => {
              if (l >= 0) m[l] = k;
            });
            return m;
          })()
        : planOK()
          ? WBProgram.lineMoves()
          : [];
    const k = lm[c.ln];
    if (k != null && window.WBProgram) return WBProgram.moveName(k);
    const cm = /;\s*(.*)$/.exec(j.raw[c.ln] || '');
    return (cm ? cm[1] + ' · ' : '') + c.t;
  }
  $('#rNext').onclick = () => {
    const j = G.job;
    if (!j || !j.stepMode) return;
    j.gate = 1;
    pump();
    runRender();
  };
  $('#rStepMode').onchange = (e) => {
    RS.step = e.target.checked;
    const j = G.job;
    if (j && (j.state === JOB.RUN || j.state === JOB.PAUSED)) {
      j.stepMode = RS.step;
      j.gate = 0;
      pump();
    }
    runRender();
  };
  $('#rFp').onchange = (e) => {
    RS.fpOn = e.target.checked;
    LS.set('wirecam.fpcheck', RS.fpOn);
    if (!RS.fpOn && RS.batch.fp) {
      RS.batch.fp = false;
      if (RS.batch.hold && G.job) batchNext(G.job);
    }
    runRender();
  };
  /* the angles typed on the run screen, by bend number; null with a message when one is a typo (9 for 90): it would
     go into the corrections and the springback calibration, and the next part would be bent wrong */
  function measuredAngles() {
    const md = {};
    $$('[data-rm]').forEach((i) => {
      const v = parseFloat(i.value);
      if (v > 0) md[i.dataset.rm] = v;
    });
    const off = planOK() ? WBProgram.measureTypos(md) : [];
    if (!off.length) return md;
    $('#rMeasMsg').textContent =
      `Bend ${off.join(', ')}: the measured angle is far from the drawing. Check for a typo; nothing was saved.`;
    return null;
  }
  $('#rFpOk').onclick = () => {
    const B = RS.batch,
      md = measuredAngles();
    if (!md) return;
    if (Object.keys(md).length) {
      $('#rMeasCal').checked = false;
      $('#rMeasSave').click();
    }
    B.fp = false;
    if (G.job) batchNext(G.job);
    runRender();
  };
  $('#rFpFix').onclick = async () => {
    const B = RS.batch,
      md = measuredAngles();
    if (!md) return;
    if (!Object.keys(md).length) {
      $('#rMeasMsg').textContent = 'Enter the measured angles first (at least one).';
      return;
    }
    $('#rMeasCal').checked = false;
    $('#rMeasSave').click();
    $('#rFpFix').disabled = true;
    try {
      if (await fpCorrect(md)) {
        B.hold = false;
        RS.batch.newRod = RS.batch.newRod || false;
        runRender();
        if (G.job) batchNext(G.job);
      }
    } finally {
      $('#rFpFix').disabled = false;
    }
  };
  $('#rQty').onchange = (e) => {
    RS.batch.n = Math.max(1, Math.min(999, Math.round(+e.target.value) || 1));
    runRender();
  };
  $('#rRod').onchange = (e) => {
    RS.batch.rod = Math.max(0, +e.target.value || 0);
    runRender();
  };
  /* the card of a stopped part, null without one (run-screen-core.js decides) */
  function resumeCard() {
    const j = G.job;
    if (!j || jobBusy(j.state) || (j.state === JOB.DONE && !j.check) || !planOK()) return null;
    const loaded = j.state === JOB.READY && !!j.stop && !resumeMoved();
    return RunScreen.resumeCard(WBProgram.plan(), { stop: j.stop, now: standsAt(), loaded });
  }
  $('#rResGo').onclick = () => {
    const card = resumeCard(),
      { stop, name, meta } = G.job || {};
    if (!card || card.why) return;
    if (!G.connected || G.st !== 'Idle') return toast('The machine must be connected and idle');
    const { text, way, notes } = WBSim.resumeProgram(WBProgram.plan(), stop, standsAt());
    if (way.hit) return toast(RunScreen.wayHits(way));
    loadProgram(`${name.replace(/ \(from bend \d+\)$/, '')} (from bend ${notes.resume})`, text, {
      ...meta,
      ...notes,
      resumeAt: standsAt(),
      /* finishes the queue's item only when this was its last part */
      queued: RS.batch.i >= RS.batch.n ? meta.queued : undefined,
    });
    G.job.stop = stop;
    RS.batch.n = 1;
    toast('Resume program loaded: it goes on where the part stopped');
    runRender();
  };
  $('#rMeasSave').onclick = () => {
    const j = G.job,
      md = measuredAngles();
    if (!md) return;
    if (!Object.keys(md).length) {
      $('#rMeasMsg').textContent = 'Enter at least one angle.';
      return;
    }
    const e = RUNLOG.find((x) => x.id === (j && j.logId));
    if (e) {
      e.meas = md;
      try {
        if (planOK()) {
          const ex = {};
          WBProgram.groups().forEach((g) => {
            if (md[g.dn] != null) ex[g.dn] = +(+g.theta).toFixed(2);
          });
          e.exp = ex;
        }
      } catch (er) {
        /* the measured angles are kept without the planned ones to compare */
        console.warn('Planned angles for the run log:', er && er.message);
      }
      saveLog();
    }
    let msg = 'Saved in the run log.';
    if ($('#rMeasCal').checked && window.WBProgram) {
      const r = WBProgram.addMeasured(md);
      msg += r
        ? ` Calibration updated: ${r.k.toFixed(2)} % + ${r.c.toFixed(2)}° from ${r.total} bends.`
        : ' Nothing added to the calibration (only single bends count).';
    }
    $('#rMeasMsg').textContent = msg;
    renderLog();
  };
  /* ---------- run log ---------- */
  let RUNLOG = (() => {
    try {
      return RunLog.cleanRunLog(JSON.parse(localStorage.getItem('wirecam.runlog') || '[]'));
    } catch (e) {
      return [];
    }
  })();
  function saveLog() {
    try {
      localStorage.setItem('wirecam.runlog', JSON.stringify(RUNLOG.slice(-RunLog.MAX_ENTRIES)));
    } catch (e) {
      log(
        `Run log not saved (storage full or blocked): ${e && e.message}. Export it as CSV to keep it.`,
        'err',
      );
    }
  }
  function runStarted() {
    {
      const B = RS.batch;
      if (B.i === 1) {
        B.times = [];
        B.t0 = Date.now();
        B.fp = B.n > 1 && RS.fpOn;
        B.fpSkip = false;
        /* springback learned well enough for this wire: no first-part check (the run screen says so) */
        if (B.fp) {
          try {
            const j = G.job,
              cf =
                j &&
                j.meta &&
                j.meta.plan &&
                window.WBProgram &&
                WBProgram.sbConfident &&
                WBProgram.sbConfident()
                  ? WBProgram.sbConf()
                  : null;
            if (cf) {
              B.fp = false;
              B.fpSkip = true;
              toast(
                `First-part check skipped: springback for this wire is known to ±${cf.ci.toFixed(1)}° from ${cf.parts} parts`,
              );
            }
          } catch (e) {
            /* no springback confidence: the first-part check stays on */
            console.warn('First-part check:', e && e.message);
          }
        }
      }
    }
    try {
      const j = G.job,
        m = j.meta || {};
      if (
        !LS.set(
          'wirecam.active',
          RunLog.activeRecord(j, m.plan && window.WBProgram ? planHash() : null, Date.now()),
        )
      )
        unsaved('wirecam.active');
    } catch (e) {
      log(
        `Recovery record not saved: ${e && e.message}. After a crash, resume needs the bend number.`,
        'err',
      );
    }
    renderRecov();
    const j = G.job,
      e = RunLog.newEntry(j, RS.batch, Date.now());
    j.logId = e.id;
    RUNLOG.push(e);
    saveLog();
    renderLog();
  }
  /* where a part was stopped, for the resume program (null = nobody knows). Before the plan's moves nothing was made,
     and a resume program that was stopped on its way back keeps the place it was made for */
  function noteStop(j) {
    if (onPlan(j)) j.stop = RunScreen.stoppedAt(WBProgram.plan(), standsAt(), j.k || 0);
    else if (!j.meta.resume) j.stop = undefined;
    if (!j.stop) return;
    Object.assign(j, { k: j.stop.k, lt: j.stop.t, lastX: j.stop.X });
    if (RS.mounted) WBProgram.live(j.k, j.lt);
  }
  function runEnded(state) {
    const j = G.job;
    if (!j) return;
    if (state !== JOB.DONE) noteStop(j);
    if (
      state === JOB.DONE &&
      !j.errors &&
      !j.check &&
      j.meta &&
      j.meta.plan &&
      !j.meta.resume &&
      !j.meta.calibration &&
      planOK() &&
      window.WBProgram &&
      WBProgram.markProven
    )
      try {
        WBProgram.markProven();
      } catch (e) {
        /* the sequence is not remembered as proven: the next plan searches again */
        console.warn('Proven sequence not stored:', e && e.message);
      }
    const lastOfBatch = RS.batch.n <= 1 || RS.batch.i >= RS.batch.n;
    if (state === JOB.DONE) {
      LS.set('wirecam.active', null);
      renderRecov();
    } else saveActive(true);
    const e = RUNLOG.find((x) => x.id === j.logId);
    if (e) {
      RunLog.endEntry(
        e,
        state,
        j.errors,
        j.meta && j.meta.plan && planOK() && state !== JOB.DONE
          ? (WBProgram.bendOf(j.k || 0) || {}).dn || null
          : null,
        Date.now(),
      );
      saveLog();
      renderLog();
    }
    /* batch: next part */
    const B = RS.batch;
    if (state === JOB.DONE && !j.check && j.t0) B.times.push((j.end - j.t0) / 1000);
    if (state === JOB.DONE && B.n > 1 && B.i < B.n) {
      const U = (j.meta && j.meta.U) || 0;
      B.used += U;
      B.i++;
      const newRod = B.rod && U && B.rod - B.used < U;
      if (newRod) B.used = 0;
      B.newRod = newRod;
      if (B.fp) {
        B.hold = true;
        log(`Batch: check part ${B.i - 1} before making the rest (run screen).`, 'info');
        if (window.WBNotify)
          WBNotify('Check the first part', `${j.name}: measure it, then make the rest`);
        if (!RS.open) runOpen();
      } else batchNext(j);
    }
    const queued = Queue.afterRun(QUEUE, QS, {
      item: j.meta && j.meta.queued,
      finished: state === JOB.DONE,
      lastPart: lastOfBatch,
      check: j.check,
    });
    if (queued) {
      QS.done.add(QUEUE[QS.k].id);
      if (queued === 'finished') {
        QS.on = false;
        log('Queue finished.', 'info');
        const made = QUEUE.reduce((a, q) => a + q.qty, 0);
        if (window.WBNotify)
          WBNotify('Queue finished', `${made} part${made === 1 ? '' : 's'} made`);
      } else {
        QS.next = QS.k + 1;
        log(
          `Queue: next is ${QUEUE[QS.next].part || QUEUE[QS.next].name} × ${QUEUE[QS.next].qty}.`,
          'info',
        );
        if (window.WBNotify)
          WBNotify('Queue item done', 'Next: ' + (QUEUE[QS.next].part || QUEUE[QS.next].name));
      }
      renderQueue();
    }
    runRender();
  }
  function prodLine(B, U) {
    return RunLog.productionLine(
      B,
      U,
      Date.now(),
      window.WBFeed && WBFeed.connected ? WBFeed.FM : null,
    );
  }
  function batchNext(j) {
    const B = RS.batch;
    B.hold = false;
    log(
      `Batch: part ${B.i} of ${B.n} starts in 2 s${B.newRod ? ' (load a new rod at the prompt)' : ''}.`,
      'info',
    );
    clearTimeout(RS.auto);
    RS.auto = setTimeout(() => {
      RS.auto = null;
      /* only the program the batch was counting: one loaded in these 2 s (dropped file, Send to Control)
         must not be started here, with its first prompt skipped and no pre-flight */
      if (G.job !== j)
        log('Batch paused: another program was loaded. Press Start to run it.', 'err');
      else if ((j.state === JOB.DONE || j.state === JOB.READY) && G.st === 'Idle')
        startJob(false, { skipLoad: !B.newRod });
      else log('Batch paused: the machine is not idle.', 'err');
      runRender();
    }, 2000);
    renderDRO();
  }
  /* first-part loop: correct the bends from the measured angles, re-plan, load the corrected program and make the next part */
  async function fpCorrect(md) {
    const j = G.job;
    if (!j || !window.WBProgram || !WBProgram.applyMeasured) return false;
    const R0 = WBProgram.plan();
    const n = WBProgram.applyMeasured(md);
    if (!n) return false;
    $('#rMeasMsg').textContent = 'Correcting the bends and simulating again…';
    for (let k = 0; k < 300; k++) {
      await sleep(100);
      const R = WBProgram.plan();
      if (R && R !== R0) break;
    }
    const R = WBProgram.plan();
    if (!R || R === R0) {
      $('#rMeasMsg').textContent = 'The new plan did not finish. Open Program to check it.';
      return false;
    }
    if (R.coll || (R.errors && R.errors.length)) {
      $('#rMeasMsg').textContent =
        'The corrected plan has a collision or an error. Check it in Program before going on.';
      return false;
    }
    const name = j.name,
      gc = WBProgram.gcode(),
      meta = { ...j.meta, U: R.U ? R.U + (+R.P.cutAllow || 0) : j.meta.U, sig: gc };
    loadProgram(name, gc, meta);
    log(
      `First-part check: ${n} bend${n > 1 ? 's' : ''} corrected; the next part uses the new program.`,
      'info',
    );
    return true;
  }
  function renderLog() {
    const t = $('#logTab');
    if (!t) return;
    const L = RunLog.shown(RUNLOG);
    t.innerHTML = L.length
      ? '<thead><tr><th>When</th><th style="text-align:left">Part</th><th>Result</th><th>Time</th><th>Measured</th></tr></thead><tbody>' +
        L.map((e) => {
          const res = RunLog.resultOf(e),
            meas = RunLog.measuredText(e);
          return `<tr><td>${esc(RunLog.whenText(e.t0))}</td><td style="text-align:left">${esc(e.part || e.file)}<small> ${e.wireD ? 'Ø' + esc(e.wireD) + ' ' : ''}${esc(e.material || '')}${e.batch ? ' · part ' + esc(e.batch) : ''}${e.resume ? ' · from bend ' + esc(e.resume) : ''}${e.cal ? ' · calibration' : ''}</small></td><td class="c ${esc(res.level)}">${esc(res.text)}</td><td class="mono">${e.t1 ? dur((e.t1 - e.t0) / 1000) : '—'}</td><td class="mono">${meas != null ? esc(meas) : '—'}</td></tr>`;
        }).join('') +
        '</tbody>'
      : '<tbody><tr><td class="hint" style="text-align:left">Runs show here once a program has been started.</td></tr></tbody>';
  }
  $('#logCsv').onclick = () => {
    saveFile('wire_bender_run_log.csv', RunLog.toCsv(RUNLOG));
  };
  let logClearT = 0;
  $('#logClear').onclick = (e) => {
    const btn = e.currentTarget,
      set = (arm, txt) => {
        btn.dataset.arm = arm;
        btn.textContent = txt;
      };
    clearTimeout(logClearT);
    if (btn.dataset.arm !== '1') {
      set('1', 'Click again to clear');
      logClearT = setTimeout(() => set('', 'Clear log'), 4000);
      return;
    }
    RUNLOG = [];
    saveLog();
    renderLog();
    set('', 'Clear log');
  };
  async function saveFile(name, text) {
    if (window.WBSaveFile) {
      await window.WBSaveFile(name, text);
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  renderLog();
  async function resumeAfterDev(j) {
    const prevDev = j.dev;
    j.dev = null;
    j.locOk = false;
    j.devN = 0;
    if (!(await pauseJob()) && G.job === j) j.dev = prevDev;
  }
  $('#rHold').onclick = async () => {
    const j = G.job;
    if (batchCancel() || !j) return;
    if (j.state === JOB.PAUSED && j.dev) await resumeAfterDev(j);
    else await pauseJob();
    runRender();
  };
  $('#rStop').onclick = () => {
    if (!batchCancel()) stopJob();
    runRender();
  };
  $('#rResume').onclick = () => {
    if (realtime(RT.CYCLE_START) !== false) log('Resumed after the prompt.', 'info');
    runRender();
  };
  $('#rDevGo').onclick = async () => {
    const j = G.job;
    if (!j) return;
    if (j.state === JOB.PAUSED) await resumeAfterDev(j);
    else {
      j.dev = null;
      j.locOk = false;
      j.devN = 0;
    }
    runRender();
  };
  $('#rDevStop').onclick = () => {
    const j = G.job;
    if (j) j.dev = null;
    stopJob();
    runRender();
  };
  $('#rClose').onclick = runClose;
  $('#jRunScr').onclick = runOpen;
  $('#rOvM').onclick = () => realtime(RT.FEED_MINUS_10);
  $('#rOvP').onclick = () => realtime(RT.FEED_PLUS_10);
  $('#rOv0').onclick = () => realtime(RT.FEED_100);
  setInterval(() => {
    if (RS.open && G.job && G.job.state === JOB.RUN) runRender();
    if (window.WBStatus && !RS.open) {
      const j = G.job,
        st = G.connected ? G.st : '';
      WBStatus.set(
        'control',
        !G.connected
          ? ''
          : j && j.state === JOB.RUN
            ? `Running · ${Math.round((j.acked / Math.max(1, j.cmds.length)) * 100)}%`
            : st,
        !G.connected ? '' : st === 'Alarm' ? 'err' : st === 'Hold' ? 'warn' : 'ok',
      );
    }
  }, 500);

  /* ---------- machine setup wizard: board check, settings against this machine, axis directions, homing ---------- */
  const CW = { step: 0, dir: {}, busy: false };
  var cwSetT = 0;
  const AXT = [
    {
      k: 'X',
      i: 0,
      bit: 1,
      d: 10,
      u: 'mm',
      name: 'Feed',
      want: 'The feed rolls push wire out of the nozzle, toward you. Take the wire out first, or 10 mm will be fed.',
    },
    {
      k: 'Y',
      i: 1,
      bit: 2,
      d: 1,
      u: 'mm',
      name: 'Pin lift',
      want: 'The pins (the whole bend unit) move up.',
    },
    {
      k: 'Z',
      i: 2,
      bit: 4,
      d: 10,
      u: '°',
      name: 'Bend disc',
      want: 'The bend disc turns counter-clockwise, seen from above.',
    },
    {
      k: 'A',
      i: 3,
      bit: 8,
      d: 10,
      u: '°',
      name: 'Head rotation',
      want: 'The bend head turns counter-clockwise, seen from the front (looking at the nozzle).',
    },
  ];
  /* the $ settings this machine expects (machine-settings.js, protected) */
  function expected() {
    const profile = window.WBProgram && WBProgram.profile ? WBProgram.profile() : null,
      T = curTool();
    return Settings.expected(profile, T, s100For(T));
  }
  function cwOpen() {
    $('#cw').hidden = false;
    CW.step = G.connected ? CW.step || 0 : 0;
    if (G.connected) {
      send('$I', { quiet: true });
      G.settings = {};
      send('$$', { quiet: true });
    }
    cwRender();
  }
  function cwClose() {
    $('#cw').hidden = true;
  }
  function cwRender() {
    if ($('#cw').hidden) return;
    const S = ['Board', 'Settings', 'Directions', 'Homing'];
    $('#cwSteps').innerHTML = S.map(
      (s, i) =>
        `<button class="${i === CW.step ? 'on' : i < CW.step ? 'done' : ''}" data-cws="${i}">${i + 1}. ${s}</button>`,
    ).join('');
    const b = $('#cwBody'),
      st = G.connected ? G.st : 'Disconnected';
    let h;
    if (!G.connected)
      h = `<p>Connect to the board first (Connection card), then come back here.</p>`;
    else if (CW.step === 0) {
      const o = (G.opt || '').split(',');
      h = `<div class="pkv"><div><span>Firmware</span><b>${esc(G.ver || 'asking…')}</b></div><div><span>Options</span><b>${esc(G.opt || '—')}</b></div><div><span>Planner blocks</span><b>${esc(o[1] || '—')}</b></div><div><span>Receive buffer</span><b>${o[2] ? esc(o[2]) + ' bytes' : '—'}${o[2] && +o[2] - 1 !== cfg.rx ? ` <button class="btn sm" id="cwRx">Use ${+o[2] - 1}</button>` : ''}</b></div><div><span>State</span><b>${esc(st)}</b></div></div>
    <p class="hint">${esc(cwFirmwareHint())} The board's G-code dwell (G4 P) counts milliseconds.</p>`;
    } else if (CW.step === 1) {
      const E = expected(),
        have = Object.keys(G.settings).length;
      h = have
        ? `<table class="cwt"><thead><tr><th></th><th style="text-align:left">Setting</th><th>Board</th><th>For this machine</th></tr></thead><tbody>${E.map(
            ([k, l, v, t, why]) => {
              const cur = G.settings[k],
                ok = Settings.fits(cur, v, t),
                sug = t === Settings.KIND.SUGGESTED;
              return `<tr class="${ok === false ? 'bad' : ''}"><td>${ok === false && !sug ? `<input type="checkbox" data-cwk="${k}" data-cwv="${v}" checked aria-label="Write $${k}">` : ''}</td><td style="text-align:left"><span class="mono">$${k}</span> ${esc(l)}<small> ${esc(why)}</small></td><td class="mono">${cur == null ? '—' : esc(cur)}</td><td class="mono ${ok === false ? (sug ? '' : 'c warn') : ok ? 'c ok' : ''}">${t === Settings.KIND.MIN ? '≥ ' : ''}${v}${sug ? ' (suggested)' : ''}</td></tr>`;
            },
          ).join('')}</tbody></table>
      <div class="row" style="margin-top:8px"><button class="btn pri" id="cwWrite"${CW.busy ? ' disabled' : ''}>Write the ticked settings</button><button class="btn" id="cwBackup">Save a backup of all settings</button><button class="btn" id="cwReread">Read again</button></div>
      <p class="hint">Writing only works while the machine is Idle or in Alarm. Steps per unit come from the CAD drive ratios: check them with a 100 mm feed and a 90° turn once the machine runs.</p>`
        : '<p>Reading settings ($$)…</p>';
    } else if (CW.step === 2) {
      const idle = st === 'Idle';
      h = `<p class="hint">Each test jogs one axis a small amount in the + direction, then asks what you saw, then jogs back. Wrong answers flip that axis in $3 (direction invert).</p>
    ${st === 'Alarm' ? `<p class="warnbox">GRBL is in alarm. Unlock ($X) only if nothing is in the way, or home first. <button class="btn sm" id="cwUnlock">Unlock</button></p>` : ''}
    <div class="cwax">${AXT.map((a) => {
      const r = CW.dir[a.k];
      return `<div class="cwa ${r || ''}"><b>${a.k} · ${a.name}</b><p>${esc(a.want)}</p><div class="row"><button class="btn sm pri" data-cwj="${a.k}"${idle && !CW.busy ? '' : ' disabled'}>Move ${a.k}+${a.d}${a.u === '°' ? '°' : ' mm'}</button>${CW.pending === a.k ? `<span class="hint" style="margin:0">Did it move as described?</span><button class="btn sm" data-cwa="ok">Yes</button><button class="btn sm" data-cwa="rev">Other way</button><button class="btn sm" data-cwa="none">Didn't move</button>` : r ? `<span class="c ${r === 'ok' ? 'ok' : 'warn'}">${r === 'ok' ? 'correct' : r === 'rev' ? 'reversed: will be flipped' : 'did not move: check wiring, enable and $' + (100 + a.i)}</span>` : ''}</div></div>`;
    }).join('')}</div>
    ${(() => {
      const cur = parseInt(G.settings[3] || '0', 10) || 0,
        m = Settings.directionMask(cur, CW.dir, AXT);
      return m !== cur
        ? `<div class="row"><button class="btn pri" id="cwDir" data-v="${m}">Write $3=${m} (was ${cur})</button><span class="hint" style="margin:0">If homing then runs the wrong way, flip the same bits in $23.</span></div>`
        : '';
    })()}`;
    } else {
      h = `<p>Homing order on this machine: <b>Y</b> (pins down, screw head on the nut block), then <b>Z</b> (bend disc: screw head in the rim, home at Z0), then <b>A</b> (head: the screw head that turns with it, home at A0). Each sensor sees its screw head at one spot only, so the Home button first finds each target with short jogs (Y down, then Z and A from their saved side), backs each just past it on the + side, then sends $H. When the app doesn't know where Z or A was left, it asks you to bring them within 30° of their screw by eye. X has no home: trim the wire at the nozzle and press Set wire zero (G92 X0).</p>
    <div class="pkv"><div><span>$22 homing</span><b>${esc(G.settings[22] || '—')}</b></div><div><span>$23 homing direction mask</span><b>${esc(G.settings[23] || '—')}</b></div><div><span>$50 / $51 / $52</span><b>${['50', '51', '52'].map((k) => esc(G.settings[k] || '—')).join(' / ')}</b></div><div><span>State</span><b>${esc(st)}</b></div></div>
    <div class="row" style="margin-top:8px"><button class="btn pri" id="cwHome"${st === 'Idle' || st === 'Alarm' ? '' : ' disabled'}>Home now</button><button class="btn" id="cwZero"${st === 'Idle' && G.homed ? '' : ' disabled'}>Store G54 zero here (Y0 Z0 A0)</button></div>
    <p class="hint">Keep a hand on the e-stop for the first homing. The app first finds each screw-head target with short jogs, then runs $H. Afterwards jog so the pins straddle the wire and the bend plane is horizontal, then store the G54 zero once (G10 L20 P1 Y0 Z0 A0). Sensors now: <b class="mono">${esc(G.pins || 'none')}</b> (P = wire at the sensor).</p>`;
    }
    b.innerHTML = h;
    $('#cwBack').disabled = CW.step === 0;
    $('#cwNext').textContent = CW.step === 3 ? 'Done' : 'Next';
  }
  $('#cSetup').onclick = cwOpen;
  $('#cwX').onclick = cwClose;
  $('#cwBack').onclick = () => {
    CW.step = Math.max(0, CW.step - 1);
    cwRender();
  };
  $('#cwNext').onclick = () => {
    if (CW.step === 3) return cwClose();
    CW.step++;
    cwRender();
  };
  $('#cwSteps').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cws]');
    if (b) {
      CW.step = +b.dataset.cws;
      cwRender();
    }
  });
  $('#cw').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      cwClose();
    }
  });
  function cwJog(axisKey) {
    const a = AXT.find((x) => x.k === axisKey);
    if (G.st !== 'Idle') return toast('The machine must be Idle');
    CW.busy = true;
    CW.pending = a.k;
    const sent = send(Settings.jogLine(a.k, a.d), {
      cb: (ok) => {
        CW.busy = false;
        if (!ok && CW.pending === a.k) CW.pending = null;
        cwRender();
      },
    });
    /* refused before it was sent (an interlock, a running program): nobody answers, and nothing moved */
    if (!sent) Object.assign(CW, { busy: false, pending: null });
    cwRender();
  }
  function cwAnswer(ans) {
    const a = AXT.find((x) => x.k === CW.pending);
    if (!a) return;
    CW.dir[a.k] = ans;
    CW.pending = null;
    if (ans !== 'none' && a.k !== 'X') send(Settings.jogLine(a.k, -a.d), { quiet: true });
    cwRender();
  }
  $('#cwBody').addEventListener('click', (e) => {
    const t = e.target;
    if (t.id === 'cwRx') {
      const o = (G.opt || '').split(',');
      cfg.rx = +o[2] - 1;
      saveCfg();
      toast(`Receive buffer set to ${cfg.rx}`);
      cwRender();
    } else if (t.id === 'cwReread') {
      G.settings = {};
      send('$$', { quiet: true });
      cwRender();
    } else if (t.id === 'cwBackup') {
      const ks = Object.keys(G.settings)
        .map(Number)
        .sort((a, b) => a - b);
      saveFile(
        'grbl_settings_backup.txt',
        `; GRBL settings backup ${new Date().toISOString()} ${G.ver}\n` +
          ks.map((k) => `$${k}=${G.settings[k]}`).join('\n') +
          '\n',
      );
    } else if (t.id === 'cwWrite') {
      if (!(G.st === 'Idle' || G.st === 'Alarm'))
        return toast('The machine must be Idle or in Alarm');
      const L = $$('[data-cwk]')
        .filter((i) => i.checked)
        .map((i) => [i.dataset.cwk, i.dataset.cwv]);
      if (!L.length) return toast('Nothing ticked');
      CW.busy = true;
      let n = 0,
        bad = 0;
      const answered = (k, v, ok) => {
        n++;
        if (ok) G.settings[k] = v;
        else bad++;
        if (n < L.length) return;
        CW.busy = false;
        toast(
          bad
            ? `${bad} setting${bad > 1 ? 's' : ''} refused`
            : `${n} setting${n > 1 ? 's' : ''} written`,
        );
        cwRender();
      };
      for (const [k, v] of L)
        if (!send(`$${k}=${v}`, { cb: (ok) => answered(k, v, ok) })) answered(k, v, false);
      cwRender();
    } else if (t.id === 'cwUnlock') send('$X');
    else if (t.id === 'cwHome') smartHome();
    else if (t.id === 'cwZero') {
      send('G10 L20 P1 Y0 Z0 A0', {
        cb: (ok) => {
          if (ok) recordZero();
          toast(ok ? 'G54 zero stored: Y0 Z0 A0 here' : 'Refused');
        },
      });
    } else if (t.id === 'cwDir') {
      const v = t.dataset.v;
      send(`$3=${v}`, {
        cb: (ok) => {
          if (ok) {
            G.settings[3] = v;
            for (const a of AXT) if (CW.dir[a.k] === 'rev') CW.dir[a.k] = 'ok';
            toast(`$3 set to ${v}`);
          }
          cwRender();
        },
      });
    } else if (t.dataset.cwj) cwJog(t.dataset.cwj);
    else if (t.dataset.cwa) cwAnswer(t.dataset.cwa);
  });
  setInterval(() => {
    if (!$('#cw').hidden && CW.step !== 1) WBU.redraw($('#cw'), cwRender);
  }, 700);

  renderAll();
  log('Control ready. Pick a connection and press Connect.', 'info');
  if (bridgeOK() && pickTransport() === 'bridge') refreshPorts();
  /* nothing watches the machine once the page is gone: stop whatever moves (operator-core.js decides how) */
  function stopForClose() {
    const { FEED_HOLD, RESET, JOG_CANCEL } = WBOperator.STOP_ACTIONS;
    const act = WBOperator.closingStop({
      connected: G.connected,
      state: G.st,
      jobActive: jobActive() && !G.job.check,
      lastMove: G.lastMove,
      lastStatus: G.lastStatus,
    });
    const byte = {
      [FEED_HOLD]: RT.FEED_HOLD,
      [RESET]: RT.SOFT_RESET,
      [JOG_CANCEL]: RT.JOG_CANCEL,
    }[act];
    if (byte) rawWrite(new Uint8Array([byte]));
  }
  /* closing or reloading with a program running: desktop/main.js asks first; if the page does go, hold the machine */
  addEventListener('beforeunload', (e) => {
    if (G.connected && jobActive() && !G.job.check) {
      e.preventDefault();
      e.returnValue = '';
      /* a jog or homing has no question: stop it here already, because on a reload the desktop shell closes the
         port before pagehide */
    } else stopForClose();
  });
  addEventListener('pagehide', () => {
    stopForClose();
    if (G.link) G.link.close();
  });

  /* ---------- 10. job queue: several parts with quantities; the run screen asks for a wire check between items ---------- */
  var QUEUE = Queue.cleanQueue(LS.get('wirecam.queue'));
  const QS = { on: false, k: 0, next: null, done: new Set() };
  const wireOf = Queue.wireOf;
  function qSave() {
    if (!LS.set('wirecam.queue', QUEUE)) toast('Storage is full: the queue was not saved');
    renderQueue();
  }
  const rodsText = (n) => `${n} rod${n === 1 ? '' : 's'}`;
  function renderQueue() {
    const el = $('#cQueue');
    if (el) {
      el.hidden = !QUEUE.length;
      if (QUEUE.length) {
        const { parts: tot, wire } = Queue.totals(QUEUE);
        el.innerHTML = `<h3>Job queue <small class="hint">${tot} part${tot > 1 ? 's' : ''}${wire ? ' · ' + fx0(wire) + ' mm of wire' : ''}</small></h3><ol class="qlist">${QUEUE.map(
          (q, i) => {
            const chg = i > 0 && Queue.wireChanges(QUEUE[i - 1], q),
              st = Queue.itemStatus(q, i, QS),
              name = esc(Queue.itemName(q));
            return `<li class="${st}"><span class="qn"><b>${name}</b><small>${esc(wireOf(q))}${q.meta.U ? ' · ' + fx0(q.meta.U) + ' mm each' : ''}${chg ? ' · <em class="c warn">wire change</em>' : ''}${st === 'done' ? ' · done' : st === 'now' ? ' · running' : ''}</small></span>
    <input class="ti" type="number" min="${Queue.MIN_QTY}" max="${Queue.MAX_QTY}" value="${q.qty}" data-qq="${i}" aria-label="Quantity of ${name}"><button class="btn sm" data-qu="${i}" aria-label="Move up" data-tip="Move up"${i ? '' : ' disabled'}><svg class="ic" aria-hidden="true"><use href="#i-up"/></svg></button><button class="btn sm" data-qx="${i}" aria-label="Remove “${name}”" data-tip="Remove"><svg class="ic" aria-hidden="true"><use href="#i-x"/></svg></button></li>`;
          },
        ).join('')}</ol>
  <div class="row"><button class="btn pri" id="qRun"${QS.on ? ' disabled' : ''}>${Queue.runLabel(QUEUE, QS)}</button>${QS.on ? '<button class="btn" data-qstop>Stop the queue</button>' : '<button class="btn" id="qClear">Clear</button>'}</div>
  <div class="row" style="margin-top:6px"><button class="btn sm" id="qNest"${QS.on ? ' disabled' : ''}>Plan rod use…</button><small class="hint" id="qRodNow">${(() => {
    const r = rodNow();
    return r ? `This order: ${rodsText(r.rods)}, ${Math.round(r.scrapPct)} % scrap` : '';
  })()}</small></div><div id="qNestR"></div>
  <p class="hint">Each item runs its parts as a batch. Between items the run screen stops and asks you to check the wire; it says when the size or material changes.</p>`;
      }
    }
    renderQueueRun();
  }
  function renderQueueRun() {
    const c = $('#rQueueC');
    if (!c) return;
    const n = QS.next != null ? QUEUE[QS.next] : null;
    c.hidden = !n;
    if (!n) return;
    const chg = Queue.wireChanges(QUEUE[QS.k], n);
    c.innerHTML = `<div class="rk">Queue: next item</div><p><b>${esc(Queue.itemName(n))}</b> × ${n.qty}</p><p class="${chg ? 'c warn' : 'hint'}">${chg ? `Change the wire to <b>${esc(wireOf(n) || 'the right wire')}</b> before loading.` : `Same wire (${esc(wireOf(n))}). Check that enough is left${n.meta.U ? `: ${fx0(n.meta.U * n.qty)} mm needed` : ''}.`}</p>
  <div class="row"><button class="btn pri" id="qNext">${chg ? 'Wire changed — load it' : 'Load it'}</button><button class="btn" data-qstop>Stop the queue</button></div>`;
  }
  /* ---------- nesting the queue on rods (queue-core.js, sim.js nestRods): same wire grouped, parts ordered so each rod is used up ---------- */
  const rodCfg = () => Queue.rodConfig(window.WBFeed && WBFeed.FC);
  const rodNow = () => Queue.rodUse(QUEUE, rodCfg());
  let NEST = null;
  function qNest() {
    const rc = rodCfg(),
      el = $('#qNestR');
    if (!el) return;
    const nested = Queue.nest(QUEUE, rc);
    if ('error' in nested) {
      el.innerHTML = nested.noLength
        ? `<p class="hint">${esc(nested.error)}</p>`
        : `<p class="c err">${esc(nested.error)}</p>`;
      return;
    }
    const now = rodNow(),
      byId = Object.fromEntries(QUEUE.map((q) => [q.id, q]));
    NEST = nested;
    el.innerHTML = `<div class="nest"><p><b>${rodsText(nested.rods)}</b>, ${Math.round(nested.scrapPct)} % scrap${now ? ` (this order: ${rodsText(now.rods)}, ${Math.round(now.scrapPct)} %)` : ''}. Rod ${fx0(rc.rodLen)} mm${rc.loose && !rc.tail3D ? `; 3D parts start before the last ${fx0(rc.loose)} mm, where the old rod is only pushed` : ''}.</p>
    <ol class="rods">${nested.groups
      .map((o) =>
        o.rods
          .map(
            (r, i) =>
              `<li><small>${esc(o.wire)} rod ${i + 1}:</small> ${Queue.partRuns(r.parts)
                .map(
                  (x) => `${esc(Queue.itemName(byId[x.id]))}${x.count > 1 ? ' ×' + x.count : ''}`,
                )
                .join(' → ')} <small>· ${fx0(r.scrap)} mm left</small></li>`,
          )
          .join(''),
      )
      .join('')}</ol>
    <div class="row">${Queue.alreadyAsGood(now, nested) ? '<span class="hint">The current order is already as good.</span>' : '<button class="btn sm pri" id="qNestUse">Use this order</button>'}<button class="btn sm" id="qNestX">Close</button></div></div>`;
  }
  function qNestUse() {
    if (!NEST || QS.on) return;
    const stamp = Date.now().toString(36);
    QUEUE = Queue.nestedQueue(QUEUE, NEST, (k) => 'q' + stamp + k);
    QS.done.clear();
    NEST = null;
    qSave();
    toast(`Queue reordered for rod use: ${QUEUE.length} item${QUEUE.length === 1 ? '' : 's'}`);
  }
  /* the items made keep their mark, so "Run the rest" goes on from here; a part that runs is not touched */
  function queueStop() {
    QS.on = false;
    QS.next = null;
    renderQueue();
    log('Queue stopped.', 'info');
  }
  function qStart(k) {
    const q = QUEUE[k];
    if (!q) return;
    if (!window.WBControl.load(q.name, q.gcode, { ...q.meta, queued: q.id })) return;
    QS.on = true;
    QS.k = k;
    QS.next = null;
    RS.batch.n = q.qty;
    newBatch();
    const e = $('#rQty');
    if (e) e.value = q.qty;
    if (!(q.meta.plan && planOK()))
      log(
        `Queue: "${Queue.itemName(q)}" can't start: it is not the plan open in Program, so nothing simulated it with the current settings. Open the part in Design and send it from Program.`,
        'err',
      );
    runOpen();
    renderQueue();
    runRender();
  }
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t.closest) return;
    if (t.closest('#qRun')) {
      const first = Queue.firstToRun(QUEUE, QS.done);
      if (first.restart) QS.done.clear();
      qStart(first.index);
      return;
    }
    if (t.closest('#qNest')) {
      qNest();
      return;
    }
    if (t.closest('#qNestUse')) {
      qNestUse();
      return;
    }
    if (t.closest('#qNestX')) {
      NEST = null;
      const el = $('#qNestR');
      if (el) el.innerHTML = '';
      return;
    }
    if (t.closest('#qClear')) {
      QUEUE = [];
      QS.done.clear();
      qSave();
      return;
    }
    if (t.closest('#qNext')) {
      const k = QS.next;
      QS.next = null;
      qStart(k);
      return;
    }
    if (t.closest('[data-qstop]')) return queueStop();
    const u = t.closest('[data-qu]');
    if (u) {
      const i = +u.dataset.qu;
      if (i > 0 && !QS.on) {
        [QUEUE[i - 1], QUEUE[i]] = [QUEUE[i], QUEUE[i - 1]];
        qSave();
      }
      return;
    }
    const x = t.closest('[data-qx]');
    if (x) {
      if (QS.on) return toast('Stop the queue first');
      QUEUE.splice(+x.dataset.qx, 1);
      qSave();
    }
  });
  document.addEventListener('change', (e) => {
    const q = e.target.closest && e.target.closest('[data-qq]');
    if (q) {
      const it = QUEUE[+q.dataset.qq];
      if (it) {
        it.qty = Queue.cleanQty(q.value);
        qSave();
      }
    }
  });
  window.WBControl.queue = (it) => {
    QUEUE.push({ id: Date.now() + '-' + Math.random().toString(36).slice(2, 6), qty: 1, ...it });
    qSave();
    toast(`Added to the queue (${QUEUE.length} item${QUEUE.length > 1 ? 's' : ''})`, {
      label: 'Open the queue',
      fn: () => {
        location.hash = 'control';
        setTimeout(() => {
          const c = $('#cQueue');
          if (c) c.scrollIntoView({ block: 'nearest' });
        }, 100);
      },
    });
  };
  renderQueue();
  /* once more with the rods it takes: the planner (sim.js) loads after this file */
  window.addEventListener('load', renderQueue);

  /* ---------- 11. not connected: one big way in, the simulator, and USB help ---------- */
  function renderHero() {
    const h = $('#cHero');
    if (!h) return;
    document.body.classList.toggle('ctl-off', !(G.connected || G.connecting));
    h.hidden = !!(G.connected || G.connecting);
    if (h.hidden) return;
    $('#hConnect').textContent = 'Connect to the bender';
    if (!bridgeOK()) {
      /* the browser version: no USB serial, so the simulator is the one way in */
      $('#hConnect').hidden = true;
      $('#hHelp').hidden = true;
      $('#hSim').classList.add('pri');
      $('#hHint').textContent =
        'This is the browser version: try everything on the built-in simulator, which behaves like GRBL with 4 axes. Use the desktop app to connect the bender.';
    }
  }
  document.addEventListener('click', (e) => {
    if (!e.target.closest) return;
    if (e.target.closest('#hConnect')) {
      if (cfg.transport === 'sim') {
        cfg.transport = 'bridge';
        saveCfg();
        renderConn();
      }
      connect();
    }
    if (e.target.closest('#hSim')) {
      cfg.transport = 'sim';
      saveCfg();
      renderConn();
      connect();
    }
    if (e.target.closest('#hConnSet')) {
      const c = $('#cConn');
      c.classList.toggle('show');
      e.target.closest('#hConnSet').textContent = c.classList.contains('show')
        ? 'Hide connection settings'
        : 'Connection settings';
      if (c.classList.contains('show')) c.scrollIntoView({ block: 'nearest' });
    }
    if (e.target.closest('#hHist')) {
      moreTools(true);
      const t = document.querySelector('[data-ctab="log"]');
      if (t) t.click();
      setTimeout(() => $('#cTools').scrollIntoView({ block: 'nearest' }), 50);
    }
    if (e.target.closest('#cMore')) moreTools(!document.body.classList.contains('ctl-more'));
  });
  function moreTools(on) {
    document.body.classList.toggle('ctl-more', on);
    const b = $('#cMore');
    if (b) {
      b.textContent = on ? 'Fewer tools' : 'More tools';
      b.setAttribute('aria-expanded', on);
    }
  }

  const renderCharts = window.WBControlCharts({ $, esc, getRunLog: () => RUNLOG });
  const _renderLog = renderLog;
  // eslint-disable-next-line no-func-assign -- deliberate: wrap renderLog so the run-log charts redraw with it
  renderLog = function () {
    _renderLog();
    try {
      renderCharts();
    } catch (e) {
      console.warn(e);
    }
  };
  renderCharts();
})();
