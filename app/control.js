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
  /* the app's own homing run (smartHome): busy, and its last progress line */
  const HM = { busy: false, say: '' };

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
      { n: 'Zero all', g: 'G10 L20 P0 X0 Y0 Z0 A0' },
      { n: 'Parser state', g: '$G' },
    ],
  };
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
      c.macros = o.macros.slice(0, 40).map((m) => ({
        n: String((m && m.n) || 'Macro').slice(0, 30),
        g: String((m && m.g) || '').slice(0, 2000),
      }));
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
  const enc = new TextEncoder();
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

  /* ---------- GRBL protocol engine ---------- */
  const G = {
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
  const wpos = () => G.mpos.map((v, i) => v - (G.wco[i] || 0));
  const jobActive = () =>
    !!(G.job && (G.job.state === 'run' || G.job.state === 'paused' || G.job.state === 'stopping'));
  function rawWrite(bytes) {
    if (G.link) G.link.write(bytes);
  }
  /* why nothing may move now: E-stop, driver alarm or open lid from the feed monitor ('' = fine) */
  const interlock = () => (window.WBFeedBlock && window.WBFeedBlock()) || '';
  /* GRBL 1.1 realtime override bytes: feed 0x90–0x94, rapid 0x95–0x97 */
  const OVERRIDE_FIRST = 0x90;
  const OVERRIDE_LAST = 0x97;
  function realtime(code) {
    if (!G.connected) return;
    if (code === 0x7e) {
      const w = interlock();
      if (w) {
        toast('Resume refused: ' + w);
        log('Resume refused: ' + w + '.', 'err');
        return false;
      }
    }
    rawWrite(new Uint8Array([code]));
    return true;
  }
  const asciiOnly = (s) =>
    String(s)
      .replace(/[−–—]/g, '-')
      .replace(/°/g, ' deg')
      .replace(/[^\x20-\x7e]/g, '');
  function send(line, o = {}) {
    if (!G.connected) {
      toast('Not connected');
      return false;
    }
    line = asciiOnly(line).trim();
    if (!line) return false;
    /* nothing typed, clicked or jogged may slip in between the lines of a running program: only read-only reports */
    if (jobActive() && !o.job && !/^\$[$IG#]$/i.test(line.replace(/\s+/g, ''))) {
      toast('A program is running or paused. Stop it first.');
      log(`Not sent while a program is running or paused: ${line}`, 'err');
      return false;
    }
    /* a move from any button, test, wizard or the console obeys the E-stop, driver alarms and the lid, like
       Start, Home and Jog do. Program lines are checked when the program starts and before every resume. */
    if (!o.job && movesAxis(line)) {
      const w = interlock();
      if (w) {
        toast('Not moving: ' + w);
        log(`Not sent (${w}): ${line}`, 'err');
        return false;
      }
    }
    {
      const m = /^\$100=([\d.]+)$/.exec(line.replace(/\s+/g, ''));
      if (m && !o.nocal) {
        const T = curTool(),
          id = (T && T.set) || G.set100,
          cb = o.cb;
        if (id)
          o = {
            ...o,
            cb: (ok, c) => {
              if (ok) {
                const cal = LS.get('wirecam.s100cal') || {};
                cal[id] = +m[1];
                LS.set('wirecam.s100cal', cal);
                G.set100 = id;
              }
              if (cb) cb(ok, c);
            },
          };
      }
    }
    G.queue.push({ line, src: o.src || 'user', cb: o.cb, quiet: o.quiet });
    pump();
    return true;
  }
  /* would this line move an axis? jogs, homing, and any line with an axis word that is not an offset (G92, G10) */
  const movesAxis = (t) => {
    t = String(t).replace(/\s+/g, '').toUpperCase();
    return /^\$(J=|H)/.test(t) || (/[XYZA][-+.\d]/.test(t) && !/^\$|G(92|10)(?!\d)/.test(t));
  };
  const isMotion = (t) =>
    /^(N\d+)?(G0?[01](?!\d)|[XYZABC][-+.\d])/i.test(t) && !/^(N\d+)?G(92|10|4|28|30|53)/i.test(t);
  function jobNext() {
    const j = G.job;
    if (!j || j.state !== 'run') return null;
    while (j.idx < j.cmds.length && j.skip && j.skip.has(j.idx)) {
      const c = j.cmds[j.idx++];
      j.acked++;
      j.sent++;
      j.done[c.ln] = 1;
    }
    if (j.idx >= j.cmds.length) {
      if (j.acked >= j.cmds.length && !G.inflight.some((x) => x.src === 'job')) jobDone();
      return null;
    }
    const c = j.cmds[j.idx];
    /* feed monitor: may hold the stream (waiting to measure a feed) or put correction lines first */
    if (window.WBFeedGate && !j.check) {
      const g = window.WBFeedGate(j, c);
      if (g) {
        if (g.hold) return null;
        if (g.lines && g.lines.length) {
          for (const l of g.lines) G.queue.push({ line: l, src: 'feed', quiet: !cfg.verbose });
          return G.queue[0];
        }
      }
    }
    if (j.stepMode && isMotion(c.t)) {
      if (!(j.gate > 0)) return null;
      j.gate--;
    }
    j.idx++;
    return { line: c.t, src: 'job', ln: c.ln };
  }
  function pump() {
    if (!G.connected) return;
    for (;;) {
      let it = G.queue[0];
      if (!it) {
        it = jobNext();
        if (!it) break;
        if (G.queue[0] !== it) G.queue.push(it);
      }
      const len = it.line.length + 1,
        used = G.inflight.reduce((a, b) => a + b.len, 0);
      if (
        cfg.proto === 'ping' ? G.inflight.length > 0 : used + len > cfg.rx && G.inflight.length > 0
      )
        break;
      G.queue.shift();
      G.inflight.push({ ...it, len });
      markAMove(it.line);
      rawWrite(enc.encode(it.line + '\n'));
      /* the status report lags: an interlock tripping before it shows this move still has to stop it */
      if (it.src !== 'job' && movesAxis(it.line)) G.lastMove = { line: it.line, t: Date.now() };
      if (!G.connected) break;
      if (it.src === 'job') {
        G.job.sent++;
        if (cfg.verbose) log('> ' + it.line, 'tx');
      } else if (!it.quiet) log('> ' + it.line, 'tx');
    }
    renderJob();
  }
  function ack(ok, code) {
    const it = G.inflight.shift();
    if (window.WBFeedAck && it)
      try {
        window.WBFeedAck(it, ok);
      } catch (e) {
        console.warn(e);
      }
    if (!ok)
      log(`error:${code}  ${ERR[code] || 'Unknown error'}${it ? '  ← ' + it.line : ''}`, 'err');
    else if (it && (cfg.verbose || (it.src !== 'job' && !it.quiet))) log('ok', 'rx');
    if (it && it.cb)
      try {
        it.cb(ok, code);
      } catch (e) {}
    if (it && it.src === 'job' && G.job) {
      const j = G.job;
      j.acked++;
      j.done[it.ln] = ok ? 1 : 2;
      if (!ok) {
        j.errors++;
        if (j.state === 'run') {
          j.state = 'paused';
          /* GRBL skipped that line but keeps running what is already in its buffer: hold the machine too */
          if (!j.check) realtime(0x21);
          log(
            `Program paused at line ${it.ln + 1} because of the error${j.check ? '' : ' (feed hold)'}. GRBL skipped that line: Resume runs on without it, Stop ends the part.`,
            'err',
          );
        }
      }
      /* a paused part is not finished (GRBL is held with moves still in its buffer; Resume completes it),
         and a stopping one ends as stopped */
      if (j.acked >= j.cmds.length && (j.state === 'run' || (j.state === 'paused' && j.check)))
        jobDone();
    } else if (it && it.src === 'feed' && !ok && G.job && G.job.state === 'run' && !G.job.check) {
      G.job.state = 'paused';
      G.job.errors++;
      realtime(0x21);
      log('Program paused (feed hold): GRBL refused a feed-monitor line. Resume or Stop.', 'err');
    }
    pump();
    renderJob();
  }
  function jobDone() {
    const j = G.job;
    if (!j || j.state === 'done') return;
    /* GRBL answers ok when a move is planned, not when it has been made. A program that does not end in
       M30 or M2 can still be moving here, so it stays a running job (Stop, Pause and the hold on closing
       keep working) until a status report shows the machine idle: see the status handler */
    if (!j.check && G.connected && !j.settled) {
      if (!j.finishing) j.finishing = Date.now();
      return;
    }
    j.state = 'done';
    j.end = Date.now();
    if (!j.check && window.WBNotify)
      WBNotify('Part finished', `${j.name} in ${dur((j.end - j.t0) / 1000)}`);
    log(
      `Program finished: ${j.cmds.length} lines in ${dur((j.end - j.t0) / 1000)}${j.errors ? `, ${j.errors} error${j.errors > 1 ? 's' : ''}` : ''}.`,
      'info',
    );
    if (j.check) {
      send('$C', { quiet: true });
      return;
    }
    runEnded('done');
  }
  /* a command dropped by a reset or a lost link never gets its ok or error: tell whoever waits for it (homing,
     a wizard step, a machine test) that it failed, so nothing stays busy forever */
  const DROPPED = 'dropped';
  function failDropped(items) {
    for (const it of items)
      if (it && it.cb)
        try {
          it.cb(false, DROPPED);
        } catch (e) {
          console.warn(e);
        }
  }
  function flushBuffers() {
    const dropped = G.inflight.concat(G.queue);
    G.inflight = [];
    G.queue = [];
    if (
      G.job &&
      (G.job.state === 'run' || G.job.state === 'paused' || G.job.state === 'stopping')
    ) {
      G.job.state = 'stopped';
      G.job.end = Date.now();
      log('Program stopped.', 'info');
      if (!G.job.check) runEnded('stopped');
    }
    renderJob();
    failDropped(dropped);
  }
  function onData(chunk) {
    G.rxbuf += chunk;
    let i;
    while ((i = G.rxbuf.indexOf('\n')) >= 0) {
      const line = G.rxbuf.slice(0, i).replace(/\r$/, '');
      G.rxbuf = G.rxbuf.slice(i + 1);
      if (line.trim()) onLine(line.trim());
    }
    if (G.rxbuf.length > 4096) G.rxbuf = '';
  }
  function onLine(l) {
    if (l[0] === '<') {
      parseStatus(l);
      if (cfg.verbose && G.showStatus) log(l, 'rx');
      return;
    }
    if (l === 'ok') return ack(true);
    let m = /^error:(\d+)/.exec(l);
    if (m) return ack(false, +m[1]);
    m = /^ALARM:(\d+)/.exec(l);
    if (m) {
      log(`ALARM:${m[1]}  ${ALM[m[1]] || ''}`, 'err');
      G.st = 'Alarm';
      G.homed = false;
      if (G.job && G.job.state === 'run') {
        G.job.state = 'paused';
      }
      renderDRO();
      const a = +m[1],
        W = window.WBToast;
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
      return;
    }
    if (/^Grbl\s/i.test(l)) {
      const had = G.inflight.length || G.queue.length;
      log(l, 'info');
      flushBuffers();
      if (had) log('GRBL reset: buffered commands were dropped.', 'info');
      G.ver = G.ver || l;
      setTimeout(() => {
        send('$I', { quiet: true });
        send('$G', { quiet: true });
      }, 200);
      renderConn();
      return;
    }
    m = /^\$(\d+)=(.*)$/.exec(l);
    if (m) {
      G.settings[+m[1]] = m[2].trim();
      renderSettingsSoon();
      clearTimeout(cwSetT);
      cwSetT = setTimeout(cwRender, 150);
      if (cfg.verbose) log(l, 'rx');
      return;
    }
    m = /^\[VER:(.*)\]$/.exec(l);
    if (m) {
      G.ver = m[1];
      renderConn();
    }
    m = /^\[OPT:(.*)\]$/.exec(l);
    if (m) {
      G.opt = m[1];
      const p = m[1].split(',');
      if (p[2] && +p[2] > 0 && !G.rxNoted) {
        G.rxNoted = true;
        log(
          `Firmware reports a ${p[2]}-byte receive buffer.` +
            (+p[2] - 1 !== cfg.rx ? ` Streaming uses ${cfg.rx} bytes (Setup).` : ''),
          'info',
        );
      }
      renderConn();
    }
    m = /^\[PRB:([-\d.,]+):([01])\]$/.exec(l);
    if (m && window.WBFeedPrb)
      try {
        window.WBFeedPrb(m[1].split(',').map(Number), m[2] === '1');
      } catch (e) {}
    m = /^\[GC:(.*)\]$/.exec(l);
    if (m) {
      G.gc = m[1];
      renderDRO();
    }
    log(l, /^\[MSG|^\[GC|^\[VER|^\[OPT|^\[HLP|^\[G5|^\[G9|^\[TLO|^\[PRB/.test(l) ? 'info' : 'rx');
  }
  function parseStatus(l) {
    const parts = l.slice(1, -1).split('|');
    const [st, sub] = parts[0].split(':');
    if (G.st === 'Home' && st === 'Idle') G.homed = true;
    if (st === 'Alarm') G.homed = false;
    G.st = st;
    G.sub = sub || '';
    G.lastStatus = Date.now();
    for (const p of parts.slice(1)) {
      const [k, v] = p.split(':');
      if (v == null) continue;
      const nums = v.split(',').map(Number);
      if (k === 'MPos') G.mpos = nums;
      else if (k === 'WPos') {
        G.mpos = nums.map((x, i) => x + (G.wco[i] || 0));
      } else if (k === 'WCO') G.wco = nums;
      else if (k === 'FS' || k === 'F') G.fs = nums;
      else if (k === 'Ov') G.ov = nums;
      else if (k === 'Bf') G.bf = nums;
      else if (k === 'Pn') G.pins = v;
    }
    if (!parts.some((p) => p.startsWith('Pn:'))) G.pins = '';
    if (
      G.job &&
      G.job.state === 'stopping' &&
      (G.st === 'Idle' || (G.st === 'Hold' && G.sub === '0'))
    ) {
      realtime(0x18);
      G.job.state = 'stopped';
      setTimeout(flushBuffers, 50);
    }
    if (
      G.job &&
      G.job.finishing &&
      G.job.state === 'run' &&
      G.st === 'Idle' &&
      !G.inflight.length &&
      G.lastStatus - G.job.finishing > 250
    ) {
      G.job.settled = true;
      jobDone();
    }
    renderDRO();
    runStatus();
    if (window.WBFeedStatus)
      try {
        window.WBFeedStatus();
      } catch (e) {}
    if (G.job && G.job.state === 'run' && !G.inflight.length) pump();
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
    G.connecting = true;
    renderConn();
    log(
      `Connecting: ${link.name}${kind === 'bridge' ? ' ' + portSel : ''} at ${cfg.baud} baud…`,
      'info',
    );
    link.onData = onData;
    link.onClose = (msg) => {
      if (G.link === link) disconnected(msg || 'Connection closed.');
    };
    try {
      await link.open(cfg.baud);
    } catch (e) {
      G.connecting = false;
      log('Could not connect: ' + String((e && e.message) || e), 'err');
      renderConn();
      try {
        await link.close();
      } catch (x) {}
      return;
    }
    G.link = link;
    G.connected = true;
    G.connecting = false;
    G.ver = '';
    G.opt = '';
    G.rxNoted = false;
    G.settings = {};
    G.rxbuf = '';
    G.inflight = [];
    G.queue = [];
    G.st = 'Connecting';
    G.homed = false;
    renderAll();
    if (!Object.keys(G.settings).length)
      setTimeout(() => {
        if (G.connected) send('$$', { quiet: true });
      }, 1500);
    log('Connected. Waiting for GRBL…', 'info');
    clearInterval(G.poll);
    G.poll = setInterval(() => {
      realtime(0x3f);
      if (
        G.connected &&
        G.lastStatus &&
        Date.now() - G.lastStatus > 4000 &&
        G.st !== 'No response'
      ) {
        G.st = 'No response';
        const j = G.job;
        if (j && j.state === 'run') {
          /* the board stopped answering mid-part: stop streaming, try a hold, and tell the operator */
          j.state = 'paused';
          rawWrite(new Uint8Array([0x21]));
          log(
            'GRBL stopped answering: the part is paused and a feed hold was sent. Check the machine and the USB cable.',
            'err',
          );
          if (window.WBNotify)
            WBNotify('No response', 'GRBL stopped answering during a part. It is paused.', {
              bad: true,
            });
          renderJob();
        }
        renderDRO();
      }
    }, 200);
    setTimeout(() => {
      if (G.connected && !G.ver) {
        send('$I', { quiet: true });
        send('$G', { quiet: true });
      }
    }, 1600);
  }
  async function disconnect() {
    const l = G.link;
    G.link = null;
    clearInterval(G.poll);
    if (l)
      try {
        await l.close();
      } catch (e) {}
    disconnected('Disconnected.');
  }
  function disconnected(msg) {
    clearInterval(G.poll);
    G.connected = false;
    G.connecting = false;
    G.link = null;
    G.st = 'Disconnected';
    G.sub = '';
    G.lastStatus = 0;
    if (G.job && G.job.state !== 'done') {
      const was = G.job.state;
      G.job.state = 'stopped';
      /* close the run log entry of a part that was cut off (not a loaded-but-idle or check run) */
      if (!G.job.check && (was === 'run' || was === 'paused' || was === 'stopping'))
        runEnded('stopped');
    }
    const dropped = G.inflight.concat(G.queue);
    G.inflight = [];
    G.queue = [];
    log(msg, 'info');
    renderAll();
    failDropped(dropped);
  }

  /* ---------- program (G-code file) ---------- */
  const dur = (s) => {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600),
      m = Math.floor((s % 3600) / 60),
      x = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
  };
  function loadProgram(name, text, meta) {
    const raw = text.replace(/\r/g, '').split('\n');
    if (raw.length > 200000) return toast('That file is too long (over 200,000 lines)');
    const cmds = [];
    let nonA = 0;
    raw.forEach((r, ln) => {
      let t = r
        .replace(/\(.*?\)/g, '')
        .replace(/;.*$/, '')
        .trim();
      if (/[^\x00-\x7f]/.test(t)) {
        nonA++;
        t = asciiOnly(t);
      }
      if (/^%/.test(t)) t = '';
      if (cfg.strip) t = t.replace(/\s+/g, '');
      t = t.toUpperCase();
      if (t) cmds.push({ t, ln });
    });
    if (nonA)
      log(
        `${nonA} line${nonA > 1 ? 's' : ''} had characters GRBL would read as realtime commands; they were removed.`,
        'err',
      );
    G.job = {
      name,
      raw,
      cmds,
      idx: 0,
      sent: 0,
      acked: 0,
      errors: 0,
      done: {},
      state: 'ready',
      t0: 0,
      end: 0,
      check: false,
      meta: meta || {},
      text,
    };
    runLoaded();
    const long = cmds.filter((c) => c.t.length >= cfg.rx).length;
    log(
      `Loaded ${name}: ${cmds.length} commands from ${raw.length} lines.` +
        (long
          ? ` ${long} line${long > 1 ? 's are' : ' is'} longer than the receive buffer and will fail.`
          : ''),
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
    _int: null,
    load(name, text, meta) {
      const j = G.job;
      if (j && (j.state === 'run' || j.state === 'paused' || j.state === 'stopping')) {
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
      };
    },
    /* send GRBL feed and rapid override bytes (0x90–0x97) only; anything else is refused */
    applyOverrides(codes) {
      if (!G.connected || !Array.isArray(codes)) return false;
      if (!codes.every((c) => Number.isInteger(c) && c >= OVERRIDE_FIRST && c <= OVERRIDE_LAST))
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
      const w = interlock();
      if (w) {
        toast('Start refused: ' + w);
        log('Start refused: ' + w + '.', 'err');
        return;
      }
    }
    /* in a batch, parts after the first skip the load prompt (the wire tip is already at the nozzle after the cut) */
    let skip = null;
    if (o.skipLoad) {
      const firstFeed = j.cmds.findIndex((q) => /^(N\d+)?G0?1(?!\d).*X/i.test(q.t));
      const pi = j.cmds.findIndex(
        (q, i) => (firstFeed < 0 || i < firstFeed) && /^(N\d+)?M0*[01](?!\d)/.test(q.t),
      );
      if (pi >= 0) skip = new Set([pi]);
    }
    Object.assign(j, {
      idx: 0,
      sent: 0,
      acked: 0,
      errors: 0,
      done: {},
      state: 'run',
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
    });
    if (!check) runStarted();
    if (check) {
      send('$C', {
        quiet: true,
        job: true,
        cb: (ok) => {
          if (!ok) {
            j.state = 'stopped';
            renderJob();
          }
        },
      });
    }
    log(check ? `Checking ${j.name} (no motion)…` : `Running ${j.name}…`, 'info');
    pump();
  }
  function pauseJob() {
    const j = G.job;
    if (!j) return;
    if (j.state === 'run') {
      realtime(0x21);
      j.state = 'paused';
      log('Paused (feed hold).', 'info');
    } else if (j.state === 'paused') {
      if (realtime(0x7e) === false) return;
      j.state = 'run';
      log('Resumed.', 'info');
      pump();
    }
    renderJob();
  }
  function stopJob() {
    const j = G.job;
    if (!j || !(j.state === 'run' || j.state === 'paused')) return;
    j.state = 'stopping';
    log('Stopping: feed hold, then reset…', 'info');
    realtime(0x21);
    G.queue = [];
    renderJob();
    setTimeout(() => {
      if (j.state === 'stopping') {
        realtime(0x18);
        flushBuffers();
      }
    }, 3000);
  }

  /* internals for the feed monitor and the machine tests (feed.js, mtest.js) */
  window.WBControl._int = {
    G,
    pump: () => pump(),
    send: (l, o) => send(l, o),
    realtime: (c) => realtime(c),
    log: (t, k) => log(t, k),
    listPorts: () => listPorts(),
    bridgeOK: () => bridgeOK(),
    Bridge: BridgeTransport,
    cfg: () => cfg,
    renderJob: () => renderJob(),
    renderBig: () => renderBig(),
    startJob: (c, o) => startJob(c, o),
    pauseJob: () => pauseJob(),
    stopJob: () => stopJob(),
    expected: () => expected(),
    saveCfg: () => saveCfg(),
    home: () => smartHome(),
    cwOpen: () => cwOpen(),
  };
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
      d.textContent = t;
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
      realtime(v.charCodeAt(0));
      log('> ' + v + '  (realtime)', 'tx');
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
          `<div class="ax"><div class="an"><b>${a.k}</b><span>${esc(a.label)}</span></div><div class="av mono">${G.mpos.length > a.i ? f3(wp[a.i]) : '—'}<small>${a.unit}</small></div><div class="am mono">M ${G.mpos.length > a.i ? f3(G.mpos[a.i]) : '—'}</div><button class="btn sm" data-zero="${a.k}" title="Set ${a.k} work position to 0">Zero</button></div>`,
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
    $('#jRun').disabled =
      !G.connected ||
      !j ||
      !(st === 'Idle') ||
      j.state === 'run' ||
      j.state === 'paused' ||
      j.state === 'stopping';
    renderJobBtns();
  }
  function renderJobBtns() {
    const j = G.job,
      act = j && (j.state === 'run' || j.state === 'paused');
    $('#jPause').disabled = !G.connected || !act;
    $('#jPause').textContent = j && j.state === 'paused' ? 'Resume' : 'Pause';
    $('#jStop').disabled = !G.connected || !act;
    $('#jCheck').disabled = !G.connected || !j || act || G.st !== 'Idle';
    renderBig();
  }
  /* one big button that does the next thing for the machine's state: Connect → Home → Run → Pause → Resume */
  let bigFn = null;
  function bigNext() {
    const st = G.st || '',
      j = G.job,
      run = j && j.state === 'run',
      paused = j && j.state === 'paused',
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
        fn: () => (paused ? $('#jPause').click() : realtime(0x7e)),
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
          (j.state === 'done' ? 'Done. Run it again? ' : 'Ready: ' + (j.name || 'program') + '. ') +
          'A short check comes first.',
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
      'bar ' + (j.state === 'paused' || j.state === 'stopping' ? 'warn' : j.errors ? 'err' : '');
    const el = j.t0 ? ((j.end || Date.now()) - j.t0) / 1000 : 0,
      eta = j.acked > 0 && j.state === 'run' ? (el / j.acked) * (n - j.acked) : null;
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
    if (j.state === 'run' && cur >= 0 && !G.userScroll) {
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
                : i === cur && j.state !== 'ready'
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
    if (G.job && G.job.state === 'run') renderJob();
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
          `<div class="mc"><input class="ti" data-mi="${i}" data-mf="n" value="${esc(m.n)}" aria-label="Macro name"><textarea class="ti" data-mi="${i}" data-mf="g" rows="2" aria-label="Macro G-code">${esc(m.g)}</textarea><div class="row"><button class="btn sm pri" data-need="1" data-mrun="${i}">Run</button><button class="btn sm danger" data-mdel="${i}">Delete</button></div></div>`,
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
    if (j && (j.state === 'run' || j.state === 'paused')) $('#jStop').click();
    else {
      realtime(0x21);
      log('> !  (feed hold)', 'tx');
    }
  };
  const HOLD_RUN = {
    [OP.HOLD_ACTIONS.PAUSE_JOB]: () => pauseJob(),
    [OP.HOLD_ACTIONS.RESUME_JOB]: () => pauseJob(),
    [OP.HOLD_ACTIONS.FEED_HOLD]: () => $('#aHold').click(),
    [OP.HOLD_ACTIONS.CYCLE_START]: () => $('#aStart').click(),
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
      if (!G.connected) return false;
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
  /* axes whose position is kept across power cycles: their home target sits mid-travel (Z) or repeats every turn (A) */
  const KEEP = { Z: { i: 2, key: 'wirecam.lastZ' }, A: { i: 3, key: 'wirecam.lastA' } };
  /* a line that can turn the disc or the head is about to go out: mark that axis as moving at once, so a crash
     before the next status report can't leave a stale "stopped" position behind (the status poll lags by up to 0.7 s) */
  function markAMove(line) {
    const home = /^\$H/i.test(line);
    for (const k in KEEP) {
      if (!home && !new RegExp(`^(?!\\$\\d)[^;(]*${k}[-+.\\d]`, 'i').test(line)) continue;
      const { i, key } = KEEP[k],
        o = LS.get(key),
        a =
          G.homed && Array.isArray(G.mpos) && isFinite(G.mpos[i])
            ? +G.mpos[i].toFixed(2)
            : o && isFinite(o.a)
              ? o.a
              : null;
      G.aMarkT = Date.now();
      if (a != null) LS.set(key, { a, moving: true, t: Date.now() });
    }
  }
  function saveLastA() {
    if (!G.connected || !G.homed || !Array.isArray(G.mpos)) return;
    const moving = /^(Run|Jog|Hold|Home)/.test(G.st || '') || Date.now() - (G.aMarkT || 0) < 1500;
    for (const k in KEEP) {
      const { i, key } = KEEP[k];
      if (!isFinite(G.mpos[i])) continue;
      const a = +G.mpos[i].toFixed(2),
        o = LS.get(key);
      if (o && o.a === a && o.moving === moving) continue;
      LS.set(key, { a, moving, t: Date.now() });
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
            const t0 = Date.now();
            while (
              Date.now() - t0 < 180000 &&
              G.connected &&
              !(G.st === 'Idle' && G.homed) &&
              G.st !== 'Alarm'
            )
              await sleep(150);
            return ok && G.st !== 'Alarm' && G.homed;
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
      if (Array.isArray(G.mpos))
        LS.set('wirecam.homeAt', { Z: +G.mpos[2].toFixed(2), A: +G.mpos[3].toFixed(2) });
      saveLastA();
      msg('Homed. Y, Z and A are at their zero.');
      renderAll();
    } catch (e) {
      if (e) msg(String(e.message || e), { pop: 1 });
    } finally {
      HM.busy = false;
      HM.say = '';
      renderDRO();
    }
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
    realtime(0x18);
    log('> Ctrl-X  (soft reset)', 'tx');
  };
  $('#aHold').onclick = () => {
    realtime(0x21);
    log('> !  (feed hold)', 'tx');
  };
  $('#aStart').onclick = () => {
    if (realtime(0x7e) === false) return;
    log('> ~  (cycle start)', 'tx');
  };
  $('#aZeroAll').onclick = () =>
    send(
      'G10 L20 P0 ' +
        axesOn()
          .map((a) => a.k + '0')
          .join(' '),
    );
  $('#aGoZero').onclick = () =>
    send(
      'G90 G0 ' +
        axesOn()
          .map((a) => a.k + '0')
          .join(' '),
    );
  $('#dro').addEventListener('click', (e) => {
    const b = e.target.closest('[data-zero]');
    if (b) send(`G10 L20 P0 ${b.dataset.zero}0`);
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
  /* soft and hard limits are off on this machine ($20=0, $21=0), so the app bounds every jog itself.
     Homed: Y, Z and A stay inside the CAM travel (work coordinates). Not homed, and always for the feed:
     one jog moves at most JOG_BLIND, so a lost button release can't run an axis into its end or wind the head. */
  const JOG_BLIND = { X: 100, Y: 5, Z: 45, A: 90 };
  function jogRoom(k, dir) {
    const blind = JOG_BLIND[k] || 10,
      i = { X: 0, Y: 1, Z: 2, A: 3 }[k];
    if (k === 'X' || !G.homed || i == null) return blind;
    const w = wpos()[i];
    if (!isFinite(w)) return blind;
    const P = (window.WBProgram && WBProgram.profile && WBProgram.profile()) || {},
      num = (v, d) => (isFinite(+v) ? +v : d),
      rot = num(P.rotLimit, 200),
      lim = {
        Y: [0, num(P.lift, 10)],
        Z: [num(P.zMin, -155), num(P.zMax, 155)],
        A: [-rot, rot],
      }[k];
    return Math.max(0, dir > 0 ? lim[1] - w : w - lim[0]);
  }
  function jog(k, dir, cont) {
    if (!G.connected) return toast('Connect first');
    if (G.st === 'Alarm') return toast('GRBL is in alarm: home or unlock first');
    {
      const w = interlock();
      if (w) return toast('Jog refused: ' + w);
    }
    const room = jogRoom(k, dir);
    let d = cont ? room : Math.min(cfg.steps[cfg.stepI], room);
    d = Math.floor(d * 1e4) / 1e4;
    if (!(d > 0.0005)) return toast(`${k} is at the end of its travel`);
    if (cont) {
      if (send(`$J=G91G21${k}${dir * d}F${cfg.jogFeed}`, { quiet: true })) contJog = k;
    } else send(`$J=G91G21${k}${dir * d}F${cfg.jogFeed}`);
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
      realtime(0x85);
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
  const JOG_CANCEL_BYTE = 0x85;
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
    [OP.KEY_ACTIONS.JOG_CANCEL]: () => realtime(JOG_CANCEL_BYTE),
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
  $('#jRun').onclick = () => preflight(() => startJob(false));
  /* ---------- pre-flight check: nothing starts until the board, the plan and the operator are ready ---------- */
  const planHash = () =>
    hashS(
      WBProgram.gcode()
        .split('\n')
        .filter((l) => !l.startsWith(';'))
        .join('\n'),
    );
  function hashS(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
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
    if (!T || !T.set) return null;
    const cal = LS.get('wirecam.s100cal') || {};
    return isFinite(cal[T.set]) && cal[T.set] > 0 ? +cal[T.set] : T.s100;
  }
  function pfItems() {
    const it = [],
      set = G.settings || {},
      plan = planOK() ? WBProgram.plan() : null,
      P = plan ? plan.P : null,
      haveSet = Object.keys(set).length > 0;
    it.push({
      st: G.connected ? 'ok' : 'bad',
      t: G.connected ? 'Machine connected' : 'The machine is not connected',
    });
    it.push({
      st: G.st === 'Idle' ? 'ok' : 'bad',
      t:
        G.st === 'Idle'
          ? 'GRBL is idle'
          : `GRBL is ${G.st}${G.st === 'Alarm' ? ': home ($H) or unlock ($X) first' : G.st === 'Door' ? ': close the lid' : ''}`,
    });
    {
      const w = interlock();
      if (w) it.push({ st: 'bad', t: `Interlock: ${w}` });
    }
    if (set[22] === '1')
      it.push({
        st: G.homed ? 'ok' : 'bad',
        t: G.homed
          ? 'Homed since connecting'
          : 'Not homed since connecting. Home ($H) first: with soft and hard limits off, nothing else keeps the pins, disc and head inside their travel.',
      });
    else if (set[22] === '0')
      it.push({
        st: 'warn',
        t: 'Homing is off ($22=0): the pins must be down, the disc at the fork (Z0) and the head at A0 before starting.',
      });
    if (!haveSet)
      it.push({ st: 'warn', t: 'Board settings not read yet, so soft limits are not checked.' });
    if (plan) {
      const perr = (plan.errors || []).length;
      if (perr)
        it.push({
          st: 'bad',
          t: `The plan has ${perr} error${perr > 1 ? 's' : ''} (${String(plan.errors[0].msg || plan.errors[0])}${perr > 1 ? ', …' : ''}). Fix it in Program first.`,
        });
      it.push({
        st: plan.coll ? 'bad' : plan.warn ? 'warn' : 'ok',
        t: plan.coll
          ? `The plan still has ${plan.coll} collision${plan.coll > 1 ? 's' : ''}. Fix it in Program first.`
          : plan.warn
            ? `Plan clears, with ${plan.warn} close call${plan.warn > 1 ? 's' : ''}.`
            : 'The plan clears the machine',
      });
      if (set[20] === '1') {
        const rg = { X: [0, 0], Y: [0, 0], Z: [0, 0], A: [0, 0] };
        for (const m of plan.moves) {
          const r = WBSim.moveRange(m);
          for (const a in rg) {
            rg[a][0] = Math.min(rg[a][0], ...r[a]);
            rg[a][1] = Math.max(rg[a][1], ...r[a]);
          }
        }
        const nm = { X: 130, Y: 131, Z: 132, A: 133 },
          bad = [];
        for (const a in nm) {
          const tr = parseFloat(set[nm[a]]),
            need = rg[a][1] - rg[a][0];
          if (isFinite(tr) && need > tr + 1e-6)
            bad.push(`${a} needs ${need.toFixed(1)} but $${nm[a]} is ${tr}`);
        }
        it.push({
          st: bad.length ? 'bad' : 'ok',
          t: bad.length
            ? `Soft limits ($20=1) would stop the run: ${bad.join('; ')}. Raise the max travel or turn soft limits off for the feed axis.`
            : 'The plan fits inside the soft limits',
        });
      }
      {
        const T = plan.T,
          want = s100For(T),
          cur = parseFloat(set[100]);
        if (want && haveSet && isFinite(cur)) {
          const ok = Math.abs(cur - want) <= 0.005,
            cal = (LS.get('wirecam.s100cal') || {})[T.set];
          const sim = G.link instanceof SimTransport;
          it.push({
            st: ok ? 'ok' : sim ? 'warn' : 'bad',
            t: ok
              ? `Feed steps match tooling set ${T.set} ($100=${cur})`
              : `$100 is ${cur}, but tooling set ${T.set} for Ø${T.wireD} wire needs ${want}${cal ? ' (your calibration)' : ' (CAD value)'}. Lengths would be ${((cur / want - 1) * 100).toFixed(1)} % off.`,
            fix: ok
              ? null
              : {
                  l: `Write $100=${want}`,
                  fn: (done) =>
                    send(`$100=${want}`, {
                      nocal: true,
                      cb: (okk) => {
                        if (okk) {
                          G.settings[100] = String(want);
                          G.set100 = T.set;
                          toast(`$100 set to ${want} for set ${T.set}`);
                        } else toast('$100 was refused: the machine must be Idle');
                        done();
                      },
                    }),
                },
          });
        }
      }
      if (P && P.lidMode === 1)
        it.push({
          st: G.st === 'Door' ? 'bad' : 'ok',
          t: G.st === 'Door' ? 'The lid is open (door input)' : 'Lid closed (door input)',
        });
    }
    return it;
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
    const plan = planOK() ? WBProgram.plan() : null,
      P = plan ? plan.P : {},
      T = plan ? plan.T : null;
    const conf = [
      T
        ? `Pin set ${T.set || '?'} and the ${T.bore}×${T.bushOD} mm nozzle bushing are fitted`
        : 'The tooling for this program is fitted',
      plan
        ? `Ø${plan.part.wireD} mm ${plan.part.material || ''} wire is loaded, tip flush with the nozzle`
        : 'The wire is loaded',
      'Nothing loose in the bending area; hands clear',
    ];
    if (P.lidMode === 2) conf.push('The lid is closed');
    const draw = () => {
      const it = pfItems(),
        blocked = it.some((x) => x.st === 'bad');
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
        if (pfItems().some((x) => x.st === 'bad')) {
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
    if (!a || (j && (j.state === 'run' || j.state === 'paused'))) {
      el.hidden = true;
      return;
    }
    const match = a.plan && window.WBProgram && WBProgram.plan() && planHash() === a.sig;
    el.hidden = false;
    el.innerHTML = `<h3>An unfinished run</h3><p style="margin:0 0 6px">“${esc(a.part || a.name)}” stopped at bend ${a.dn || '?'}${a.x != null ? ` (wire at X ${a.x} mm)` : ''}, ${new Date(a.t || a.t0).toLocaleString()}. If the power went off or the tab closed, you can carry on from that bend.</p>
    <ol class="hint" style="margin:0 0 6px 18px;padding:0"><li>Connect. GRBL starts in alarm after a power loss.</li><li>Check that the part can't be hit, then home ($H). Homing moves the pins, disc and head, not the wire.</li><li>Load the resume program and start it.</li></ol>
    ${match ? `<div class="row"><button class="btn pri" id="rcGo">Load the resume program from bend ${a.dn || 1}</button><button class="btn" id="rcNo">Forget it</button></div>` : `<p class="hint" style="margin:0 0 6px">${a.plan ? 'Open the same part in Design and let Program simulate it; the resume program is made from that plan.' : 'This run was a plain G-code file; resume it by hand.'}</p><div class="row"><button class="btn" id="rcNo">Forget it</button></div>`}`;
    const no = $('#rcNo');
    if (no)
      no.onclick = () => {
        LS.set('wirecam.active', null);
        renderRecov();
      };
    const go = $('#rcGo');
    if (go)
      go.onclick = () => {
        const r = WBProgram.resume(a.dn || 1, a.x != null ? a.x : undefined);
        if (!r) return;
        const meta = {
          plan: true,
          sig: WBProgram.gcode(),
          part: a.part,
          k0: r.k0,
          lineOf: r.lineOf,
          resume: a.dn || 1,
        };
        loadProgram(`${a.part || 'part'} (from bend ${a.dn || 1})`, r.text, meta);
        toast('Resume program loaded. Home first, then start it.');
        el.hidden = true;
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
    } catch (e) {}
    try {
      if (on && !document.fullscreenElement && document.documentElement.requestFullscreen)
        await document.documentElement.requestFullscreen();
      else if (!on && document.fullscreenElement) await document.exitFullscreen();
    } catch (e) {}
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
        .catch(() => {});
  });
  $('#jCheck').onclick = () => startJob(true);
  $('#jPause').onclick = pauseJob;
  $('#jStop').onclick = stopJob;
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
          .forEach((l) => send(l));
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
    cfg.macros[+i][f] = e.target.value.slice(0, f === 'n' ? 30 : 2000);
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
  const planOK = () => {
    const j = G.job;
    return !!(
      j &&
      j.meta &&
      j.meta.plan &&
      window.WBProgram &&
      WBProgram.plan() &&
      WBProgram.gcode() === (j.meta.sig || j.text)
    );
  };
  /* the line the machine is waiting on: real GRBL answers M0 only after Resume, so it is the oldest line still in flight */
  function promptLine() {
    const j = G.job;
    if (!j || j.state !== 'run' || G.st !== 'Hold') return -1;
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
    } catch (e) {}
  }
  /* follow the plan from status reports; hold the machine if it is somewhere the plan never goes */
  function runStatus() {
    const j = G.job;
    if (!j) return;
    if (planOK() && (j.state === 'run' || j.state === 'paused') && !j.check && G.mpos.length >= 4) {
      const w = wpos(),
        pos = { X: w[0], Y: w[1], Z: w[2], A: w[3] },
        r = WBProgram.locate(pos, j.k || 0);
      if (r && r.ok) {
        j.k = r.k;
        j.lt = r.lt;
        j.locOk = true;
        j.devN = 0;
        j.lastX = pos.X;
        if (RS.mounted) WBProgram.live(r.k, r.lt);
        saveActive();
      } else if (j.locOk && G.st === 'Run' && j.state === 'run' && cfg.devHold !== false) {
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
          realtime(0x21);
          j.state = 'paused';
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
  function runNow() {
    if (!RS.open) return;
    const j = G.job,
      R = planOK() ? WBProgram.plan() : null,
      st = G.connected ? G.st : 'Disconnected';
    $('#rName').textContent = j ? j.name : 'No program loaded';
    const pl = promptLine(),
      act = j && (j.state === 'run' || j.state === 'paused' || j.state === 'stopping');
    const lbl = !G.connected
      ? 'Not connected'
      : !j
        ? 'No program'
        : pl >= 0
          ? 'Waiting for you'
          : j.dev
            ? 'Held: off the plan'
            : j.state === 'paused'
              ? 'Held'
              : j.state === 'run'
                ? j.check
                  ? 'Checking'
                  : st === 'Hold'
                    ? 'Held'
                    : 'Running'
                : j.state === 'stopping'
                  ? 'Stopping'
                  : j.state === 'done'
                    ? 'Done'
                    : j.state === 'stopped'
                      ? 'Stopped'
                      : st === 'Alarm'
                        ? 'Alarm'
                        : 'Ready';
    const cls =
      pl >= 0
        ? 'warn'
        : (j && j.dev) || st === 'Alarm'
          ? 'err'
          : lbl === 'Running' || lbl === 'Checking'
            ? 'run'
            : lbl === 'Done' || lbl === 'Ready'
              ? 'ok'
              : lbl === 'Held' || lbl === 'Stopping'
                ? 'warn'
                : 'off';
    const p = $('#rState');
    p.textContent = lbl;
    p.className = 'pill ' + cls;
    /* bend counter and progress */
    let frac = j && j.cmds.length ? j.acked / j.cmds.length : 0,
      bend = '';
    if (R && j && (act || j.state === 'done')) {
      const k = j.state === 'done' ? R.moves.length : j.k || 0;
      frac = Math.min(1, (k + (j.lt || 0)) / R.moves.length);
      const b = j.state === 'done' ? null : WBProgram.bendOf(Math.min(k, R.moves.length - 1));
      bend =
        j.state === 'done'
          ? `${R.nDesign === 1 ? 'The bend is' : `All ${R.nDesign} bends`} made`
          : b && b.dn
            ? `Bend <b>${b.dn}</b> of ${b.of}`
            : b && b.tail
              ? 'Tail: feed out'
              : 'Starting';
    } else if (R) bend = `${R.nDesign} bend${R.nDesign === 1 ? '' : 's'} · about ${dur(R.time)}`;
    else if (j) bend = `Line ${Math.min(j.acked + 1, j.cmds.length)} of ${j.cmds.length}`;
    $('#rBend').innerHTML = bend;
    $('#rBar').style.transform = `scaleX(${frac.toFixed(4)})`;
    $('#rBar').className = cls === 'err' ? 'err' : cls === 'warn' ? 'warn' : '';
    const el = j && j.t0 ? ((j.end || Date.now()) - j.t0) / 1000 : 0;
    $('#rTime').textContent =
      j && j.t0
        ? `${dur(el)}${act && R && frac > 0.02 ? ` · about ${dur(Math.max(0, R.time * (1 - frac)))} left` : ''}`
        : '';
    if (R && $('#rTicks').dataset.k !== j.text.length + '|' + R.moves.length) {
      $('#rTicks').dataset.k = j.text.length + '|' + R.moves.length;
      const first = new Map();
      R.moves.forEach((m, k) => {
        const b = R.bends.find((x) => x.i === m.bend);
        if (b && !first.has(b.dn)) first.set(b.dn, k);
      });
      $('#rTicks').innerHTML = [...first]
        .map(
          ([dn, k]) =>
            `<i style="left:${((k / R.moves.length) * 100).toFixed(2)}%" title="Bend ${dn}"></i>`,
        )
        .join('');
    } else if (!R) $('#rTicks').innerHTML = '';
    /* prompt, deviation, current move */
    const door = G.connected && G.st === 'Door',
      pr = $('#rPrompt');
    pr.hidden = pl < 0 && !door;
    if (door) {
      const t = 'The lid is open. The machine is holding. Close the lid, then press Resume.';
      /* compared with what was set, not with the text on screen: the German interface rewrites that
         text, and a mismatch on every render kept pulling the focus back to Resume */
      if ($('#rPText').dataset.src !== t) {
        $('#rPText').dataset.src = t;
        $('#rPText').textContent = t;
        $('#rResume').focus();
      }
    } else if (pl >= 0) {
      const t = promptText(pl);
      /* compared with what was set, not with the text on screen: the German interface rewrites that
         text, and a mismatch on every render kept pulling the focus back to Resume */
      if ($('#rPText').dataset.src !== t) {
        $('#rPText').dataset.src = t;
        $('#rPText').textContent = t;
        $('#rResume').focus();
      }
    }
    const dv = $('#rDev');
    dv.hidden = !(j && j.dev);
    if (j && j.dev)
      $('#rDevT').innerHTML = `During “${esc(j.dev.move)}”: ` + j.dev.bad.map(esc).join('; ') + '.';
    const i = RS.info;
    $('#rNow').innerHTML =
      R && i && act
        ? `<div class="rk">Now</div><b>${esc(WBProgram.moveName(j.k))}</b><div class="rcl ${i.lvl}">${i.c && i.c.prim ? (i.lvl === 'err' ? 'Touching the ' : 'Clearance ' + i.c.c.toFixed(1) + ' mm to the ') + esc(i.c.prim.n.toLowerCase()) : 'Nothing nearby'}</div>`
        : '';
    /* bends list */
    if (R) {
      const cur = j && act ? WBProgram.bendOf(j.k || 0) : null,
        done = j && j.state === 'done',
        groups = new Map();
      R.bends.forEach((b) => {
        const g = groups.get(b.dn) || { dn: b.dn, theta: 0, step: b.step, A: b.A, n: 0 };
        g.theta += b.theta;
        g.n++;
        groups.set(b.dn, g);
      });
      $('#rList').innerHTML = [...groups.values()]
        .map((g) => {
          const s =
            done || (cur && (cur.dn > g.dn || cur.tail))
              ? 'done'
              : cur && cur.dn === g.dn
                ? 'cur'
                : '';
          return `<li class="${s}"><span class="n">${g.dn}</span><span>${g.step ? `R ${g.step.R.toFixed(1)} curve, ${g.theta.toFixed(1)}° in ${g.n} steps` : `${g.theta.toFixed(1)}°`}<small>plane ${g.A.toFixed(1)}°</small></span></li>`;
        })
        .join('');
      const c = $('#rList .cur');
      if (c) c.scrollIntoView({ block: 'nearest' });
    } else $('#rList').innerHTML = '';
    if (renderReady(j, act) && lbl === 'Ready') {
      p.textContent = 'Not ready';
      p.className = 'pill warn';
    }
    renderRunButtons(pl);
    $('#rOv').textContent = G.ov[0] + '%';
    /* step mode */
    const nx = $('#rNext'),
      sm = !!(j && j.stepMode && j.state === 'run');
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
      U =
        j && j.meta && j.meta.U
          ? j.meta.U + (window.WBProgram && WBProgram.plan() ? WBProgram.plan().P.cutAllow || 0 : 0)
          : 0;
    $('#rQty').value = B.n;
    $('#rRod').value = B.rod || '';
    $('#rBatchT').innerHTML =
      (B.n > 1 ? prodLine(B, U) : U ? `${fx0(U)} mm of wire per part` : '') +
      (B.fpSkip ? ' · <span class="fpskip">first-part check skipped: springback known</span>' : '');
    $('#rFp').checked = RS.fpOn;
    /* resume after a stop */
    const rc = $('#rResumeC'),
      canRes = !!(j && j.state === 'stopped' && j.meta && j.meta.plan && planOK());
    rc.hidden = !canRes;
    if (canRes && !rc.dataset.k) {
      rc.dataset.k = '1';
      const R = WBProgram.plan(),
        b = WBProgram.bendOf(Math.min(j.k || 0, R.moves.length - 1)),
        cur = b && b.dn ? b.dn : 1;
      $('#rResDn').innerHTML = Array.from(
        { length: R.nDesign },
        (_, i) =>
          `<option value="${i + 1}"${i + 1 === cur ? ' selected' : ''}>Bend ${i + 1}${i + 1 === cur ? ' (where it stopped)' : ''}</option>`,
      ).join('');
      $('#rResHint').textContent =
        j.lastX != null
          ? `The machine last reported X ${j.lastX.toFixed(2)} mm (wire fed).`
          : 'No position was reported during this run.';
    }
    if (!canRes) delete rc.dataset.k;
    /* measure a finished part */
    const mc = $('#rMeasC'),
      canMeas = !!(j && j.state === 'done' && !j.check && R);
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
    if (window.WBStatus)
      WBStatus.set(
        'control',
        lbl === 'Running' || lbl === 'Waiting for you' || lbl.startsWith('Held')
          ? `${lbl}${R && act ? ' · ' + Math.round(frac * 100) + '%' : ''}`
          : lbl,
        cls === 'off' ? '' : cls === 'run' ? 'ok' : cls,
      );
  }
  /* readiness card: before a run, what still blocks Start (the pre-flight's blocking items) and the next step as a button */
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
    if ($('#rReadyL').innerHTML !== html) $('#rReadyL').innerHTML = html;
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
    if ($('#rReadyB').innerHTML !== btns) $('#rReadyB').innerHTML = btns;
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
    const j = G.job;
    if (!j) return;
    preflight(() => {
      RS.batch.i = 1;
      RS.batch.used = 0;
      clearTimeout(RS.auto);
      startJob(false);
      runRender();
    });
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
    if (j && (j.state === 'run' || j.state === 'paused')) {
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
  $('#rFpOk').onclick = () => {
    const B = RS.batch,
      md = {};
    $$('[data-rm]').forEach((i) => {
      const v = parseFloat(i.value);
      if (v > 0) md[i.dataset.rm] = v;
    });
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
      md = {};
    $$('[data-rm]').forEach((i) => {
      const v = parseFloat(i.value);
      if (v > 0) md[i.dataset.rm] = v;
    });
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
  $('#rResGo').onclick = () => {
    const j = G.job;
    if (!j || !planOK()) return;
    const dn = +$('#rResDn').value,
      kept = $('#rResKept').checked,
      r = WBProgram.resume(dn, kept && j.lastX != null ? j.lastX : undefined);
    if (!r) return;
    loadProgram(`${j.name.replace(/ \(from bend \d+\)$/, '')} (from bend ${dn})`, r.text, {
      ...j.meta,
      k0: r.k0,
      lineOf: r.lineOf,
      resume: dn,
    });
    RS.batch.n = 1;
    toast(`Resume program loaded: starts at bend ${dn}`);
    runRender();
  };
  $('#rMeasSave').onclick = () => {
    const j = G.job,
      md = {};
    $$('[data-rm]').forEach((i) => {
      const v = parseFloat(i.value);
      if (v > 0) md[i.dataset.rm] = v;
    });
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
      } catch (er) {}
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
      return JSON.parse(localStorage.getItem('wirecam.runlog') || '[]')
        .filter((x) => x && x.id)
        .slice(-400);
    } catch (e) {
      return [];
    }
  })();
  function saveLog() {
    try {
      localStorage.setItem('wirecam.runlog', JSON.stringify(RUNLOG.slice(-400)));
    } catch (e) {}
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
          } catch (e) {}
        }
      }
    }
    try {
      const j = G.job,
        m = j.meta || {};
      LS.set('wirecam.active', {
        name: j.name,
        part: m.part || '',
        plan: !!m.plan,
        sig: m.plan && window.WBProgram ? planHash() : null,
        t0: Date.now(),
        k: m.k0 || 0,
        dn: m.resume || 1,
        x: null,
        resume: m.resume || null,
      });
    } catch (e) {}
    renderRecov();
    const j = G.job,
      m = j.meta || {},
      e = {
        id: Date.now(),
        t0: j.t0,
        t1: 0,
        file: j.name,
        part: m.part || '',
        material: m.material || '',
        wireD: m.wireD || null,
        bends: m.bends || null,
        state: 'running',
        lines: j.cmds.length,
        errors: 0,
        batch: RS.batch.n > 1 ? `${RS.batch.i}/${RS.batch.n}` : '',
        resume: m.resume || null,
        step: !!j.stepMode,
        cal: !!m.calibration,
      };
    j.logId = e.id;
    RUNLOG.push(e);
    saveLog();
    renderLog();
  }
  function runEnded(state) {
    const j = G.job;
    if (!j) return;
    if (
      state === 'done' &&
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
      } catch (e) {}
    const lastOfBatch = RS.batch.n <= 1 || RS.batch.i >= RS.batch.n;
    if (state === 'done') {
      LS.set('wirecam.active', null);
      renderRecov();
    } else saveActive(true);
    const e = RUNLOG.find((x) => x.id === j.logId);
    if (e) {
      e.state = state;
      e.t1 = Date.now();
      e.errors = j.errors;
      e.atBend =
        j.meta && j.meta.plan && planOK() && state !== 'done'
          ? (WBProgram.bendOf(j.k || 0) || {}).dn || null
          : null;
      saveLog();
      renderLog();
    }
    /* batch: next part */
    const B = RS.batch;
    if (state === 'done' && !j.check && j.t0) B.times.push((j.end - j.t0) / 1000);
    if (state === 'done' && B.n > 1 && B.i < B.n) {
      const U =
        ((j.meta && j.meta.U) || 0) +
        ((window.WBProgram && WBProgram.plan() && WBProgram.plan().P.cutAllow) || 0);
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
    if (state === 'done' && QS.on && lastOfBatch && !j.check) {
      QS.done.add(QUEUE[QS.k] && QUEUE[QS.k].id);
      if (QS.k + 1 >= QUEUE.length) {
        QS.on = false;
        log('Queue finished.', 'info');
        if (window.WBNotify)
          WBNotify('Queue finished', `${QUEUE.reduce((a, q) => a + q.qty, 0)} parts made`);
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
    const t = B.times,
      avg = t.length ? t.reduce((a, b) => a + b, 0) / t.length : null,
      made = Math.min(B.times.length, B.n),
      left = B.n - made;
    const bits = [`<b>${made} of ${B.n}</b> made`];
    if (avg) {
      bits.push(`${dur(avg)} each`, `${Math.round(3600 / avg)}/h`);
      if (left > 0)
        bits.push(
          `done about ${new Date(Date.now() + avg * left * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
        );
    }
    if (U) bits.push(`${fx0(((U * B.n) / 1000) * 10) / 10} m of wire`);
    if (B.rod && U)
      bits.push(`${Math.floor(B.rod / U)} per rod · ${fx0(Math.max(0, B.rod - B.used))} mm left`);
    if (window.WBFeed && WBFeed.connected)
      bits.push(
        `feed top-ups ${WBFeed.FM.fixes}${WBFeed.FM.stops ? ' · stops ' + WBFeed.FM.stops : ''}`,
      );
    return bits.join(' · ');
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
      /* only the program the batch was counting: one loaded in these 2 s (dropped file, Send to Control)
         must not be started here, with its first prompt skipped and no pre-flight */
      if (G.job !== j)
        log('Batch paused: another program was loaded. Press Start to run it.', 'err');
      else if ((j.state === 'done' || j.state === 'ready') && G.st === 'Idle')
        startJob(false, { skipLoad: !B.newRod });
      else log('Batch paused: the machine is not idle.', 'err');
      runRender();
    }, 2000);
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
      meta = { ...j.meta, U: R.U || j.meta.U, sig: gc };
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
    const L = RUNLOG.slice(-80).reverse();
    t.innerHTML = L.length
      ? '<thead><tr><th>When</th><th style="text-align:left">Part</th><th>Result</th><th>Time</th><th>Measured</th></tr></thead><tbody>' +
        L.map(
          (e) =>
            `<tr><td>${new Date(e.t0).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td><td style="text-align:left">${esc(e.part || e.file)}<small> ${e.wireD ? 'Ø' + e.wireD + ' ' : ''}${esc(e.material || '')}${e.batch ? ' · part ' + e.batch : ''}${e.resume ? ' · from bend ' + e.resume : ''}${e.cal ? ' · calibration' : ''}</small></td><td class="c ${e.state === 'done' ? 'ok' : e.state === 'running' ? '' : 'warn'}">${e.state === 'done' ? 'done' : e.state === 'running' ? 'running' : 'stopped' + (e.atBend ? ' at bend ' + e.atBend : '')}${e.errors ? ` · ${e.errors} err` : ''}</td><td class="mono">${e.t1 ? dur((e.t1 - e.t0) / 1000) : '—'}</td><td class="mono">${
              e.meas
                ? Object.entries(e.meas)
                    .map(([k, v]) => k + ': ' + v + '°')
                    .join(', ')
                : '—'
            }</td></tr>`,
        ).join('') +
        '</tbody>'
      : '<tbody><tr><td class="hint" style="text-align:left">Runs show here once a program has been started.</td></tr></tbody>';
  }
  $('#logCsv').onclick = () => {
    const rows = [
      [
        'start',
        'end',
        'file',
        'part',
        'material',
        'wireD',
        'result',
        'stopped_at_bend',
        'errors',
        'batch',
        'resume_from',
        'measured',
      ],
    ].concat(
      RUNLOG.map((e) => [
        new Date(e.t0).toISOString(),
        e.t1 ? new Date(e.t1).toISOString() : '',
        e.file,
        e.part,
        e.material,
        e.wireD || '',
        e.state,
        e.atBend || '',
        e.errors,
        e.batch,
        e.resume || '',
        e.meas
          ? Object.entries(e.meas)
              .map(([k, v]) => k + '=' + v)
              .join(' ')
          : '',
      ]),
    );
    const text =
      rows
        .map((r) =>
          r
            .map((v) => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v))
            .join(','),
        )
        .join('\n') + '\n';
    saveFile('wire_bender_run_log.csv', text);
  };
  $('#logClear').onclick = (e) => {
    if (e.currentTarget.dataset.arm !== '1') {
      e.currentTarget.dataset.arm = '1';
      e.currentTarget.textContent = 'Click again to clear';
      setTimeout(() => {
        e.target.dataset.arm = '';
        e.target.textContent = 'Clear log';
      }, 4000);
      return;
    }
    RUNLOG = [];
    saveLog();
    renderLog();
    e.currentTarget.dataset.arm = '';
    e.currentTarget.textContent = 'Clear log';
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
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  renderLog();
  $('#rHold').onclick = () => {
    const j = G.job;
    if (!j) return;
    if (j.state === 'paused' && j.dev) {
      j.dev = null;
      j.locOk = false;
      j.devN = 0;
    }
    pauseJob();
    runRender();
  };
  $('#rStop').onclick = () => {
    stopJob();
    runRender();
  };
  $('#rResume').onclick = () => {
    if (realtime(0x7e) !== false) log('Resumed after the prompt.', 'info');
    runRender();
  };
  $('#rDevGo').onclick = () => {
    const j = G.job;
    if (!j) return;
    j.dev = null;
    j.locOk = false;
    j.devN = 0;
    if (j.state === 'paused') pauseJob();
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
  $('#rOvM').onclick = () => realtime(0x92);
  $('#rOvP').onclick = () => realtime(0x91);
  $('#rOv0').onclick = () => realtime(0x90);
  setInterval(() => {
    if (RS.open && G.job && G.job.state === 'run') runRender();
    if (window.WBStatus && !RS.open) {
      const j = G.job,
        st = G.connected ? G.st : '';
      WBStatus.set(
        'control',
        !G.connected
          ? ''
          : j && j.state === 'run'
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
  function expected() {
    const P =
        window.WBProgram && WBProgram.profile
          ? WBProgram.profile()
          : { feedF: 4000, liftF: 1200, discF: 7200, rotF: 7200 },
      up = (v) => Math.ceil((v * 1.25) / 100) * 100;
    const T = curTool(),
      s100 = s100For(T);
    return [
      [
        100,
        'X steps per mm (feed)',
        s100 || 69.84,
        'eq',
        T && T.set
          ? `tooling set ${T.set} for Ø${T.wireD} wire (5:1 gearbox, V-groove rolls)`
          : 'T5 set, 5:1 gearbox',
      ],
      [101, 'Y steps per mm (pin lift)', 533.333, 'eq', 'TR12×3 screw, 1600 pulses/rev'],
      [102, 'Z steps per degree (bend disc)', 88.889, 'eq', '20:1 gearbox'],
      [
        103,
        'A steps per degree (head)',
        177.778,
        'eq',
        'EG23-G10 10:1 gearbox × 4:1 belt (40:1, CAD v2.1)',
      ],
      [110, 'X max rate (mm/min)', up(P.feedF), 'min', `program feed ${P.feedF}`],
      [111, 'Y max rate (mm/min)', up(P.liftF), 'min', `pin lift ${P.liftF}`],
      [112, 'Z max rate (°/min)', up(P.discF), 'min', `disc return ${P.discF}`],
      [113, 'A max rate (°/min)', up(P.rotF), 'min', `head turn ${P.rotF}`],
      [120, 'X acceleration', 200, 'sug', 'design doc start value'],
      [121, 'Y acceleration', 300, 'sug', 'design doc start value'],
      [122, 'Z acceleration', 1000, 'sug', 'design doc start value'],
      [
        123,
        'A acceleration',
        720,
        'sug',
        '11.7 kg head: 720°/s² needs ~5 N·m on top of 17.5 N·m gravity',
      ],
      [
        1,
        'Step idle delay (ms)',
        255,
        'eq',
        'keeps the motors powered so the wire and the pins hold still',
      ],
      [13, 'Report in inches', 0, 'eq', 'the app works in mm'],
      [20, 'Soft limits', 0, 'eq', 'the CAM checks the limits'],
      [
        21,
        'Hard limits',
        0,
        'eq',
        'must stay off: Z and A pass their home targets in normal moves',
      ],
      [22, 'Homing cycle', 1, 'eq', ''],
      [
        23,
        'Homing direction invert mask',
        14,
        'eq',
        'Y, Z and A home toward − onto the + edge of their target',
      ],
      [24, 'Homing locate feed', 60, 'eq', 'slow approach onto the target edge'],
      [25, 'Homing seek rate', 600, 'eq', ''],
      [26, 'Homing debounce (ms)', 250, 'eq', ''],
      [27, 'Homing pull-off', 2, 'eq', 'mm on Y, degrees on Z and A'],
      [50, 'Homing step 1 (axis mask)', 2, 'eq', 'Y: pins first'],
      [51, 'Homing step 2', 4, 'eq', 'then Z: bend disc'],
      [52, 'Homing step 3', 8, 'eq', 'then A: head'],
      [53, 'Homing step 4', 0, 'eq', 'X (feed) is not homed'],
      [54, 'Homing step 5', 0, 'eq', ''],
      [55, 'Homing step 6', 0, 'eq', ''],
      /* soft limits are off, so these only bound GRBL's own homing seek (1.5 × max travel): the app has already
         put each axis a few degrees past its target, and a failed sensor then stops in ALARM:9 instead of winding on */
      [131, 'Y max travel (mm)', 12, 'eq', 'bounds the $H seek to 18 mm'],
      [132, 'Z max travel (°)', 20, 'eq', 'bounds the $H seek to 30°'],
      [133, 'A max travel (°)', 20, 'eq', 'bounds the $H seek to 30° (cables)'],
    ];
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
    let h = '';
    if (!G.connected)
      h = `<p>Connect to the board first (Connection card), then come back here.</p>`;
    else if (CW.step === 0) {
      const o = (G.opt || '').split(',');
      h = `<div class="pkv"><div><span>Firmware</span><b>${esc(G.ver || 'asking…')}</b></div><div><span>Options</span><b>${esc(G.opt || '—')}</b></div><div><span>Planner blocks</span><b>${esc(o[1] || '—')}</b></div><div><span>Receive buffer</span><b>${o[2] ? esc(o[2]) + ' bytes' : '—'}${o[2] && +o[2] - 1 !== cfg.rx ? ` <button class="btn sm" id="cwRx">Use ${+o[2] - 1}</button>` : ''}</b></div><div><span>State</span><b>${esc(st)}</b></div></div>
    <p class="hint">${/rabbit|esp/i.test(G.ver) ? 'Rabbit GRBL found.' : "The version line doesn't say Rabbit GRBL. Settings $50–$55 (homing order) only exist on Rabbit GRBL and Grbl_Esp32 builds."} The board's G-code dwell (G4 P) counts milliseconds.</p>`;
    } else if (CW.step === 1) {
      const E = expected(),
        have = Object.keys(G.settings).length;
      h = have
        ? `<table class="cwt"><thead><tr><th></th><th style="text-align:left">Setting</th><th>Board</th><th>For this machine</th></tr></thead><tbody>${E.map(
            ([k, l, v, t, why]) => {
              const cur = G.settings[k],
                n = parseFloat(cur),
                ok =
                  cur == null
                    ? null
                    : t === 'eq'
                      ? Math.abs(n - v) <= Math.max(1e-3, Math.abs(v) * 0.002)
                      : t === 'min'
                        ? n >= v
                        : true;
              return `<tr class="${ok === false ? 'bad' : ''}"><td>${ok === false && t !== 'sug' ? `<input type="checkbox" data-cwk="${k}" data-cwv="${v}" checked aria-label="Write $${k}">` : ''}</td><td style="text-align:left"><span class="mono">$${k}</span> ${esc(l)}<small> ${esc(why)}</small></td><td class="mono">${cur == null ? '—' : esc(cur)}</td><td class="mono ${ok === false ? (t === 'sug' ? '' : 'c warn') : ok ? 'c ok' : ''}">${t === 'min' ? '≥ ' : ''}${v}${t === 'sug' ? ' (suggested)' : ''}</td></tr>`;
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
      const cur = parseInt(G.settings[3] || '0', 10) || 0;
      let m = cur;
      for (const a of AXT) if (CW.dir[a.k] === 'rev') m ^= a.bit;
      return m !== cur
        ? `<div class="row"><button class="btn pri" id="cwDir" data-v="${m}">Write $3=${m} (was ${cur})</button><span class="hint" style="margin:0">If homing then runs the wrong way, flip the same bits in $23.</span></div>`
        : '';
    })()}`;
    } else {
      h = `<p>Homing order on this machine: <b>Y</b> (pins down, screw head on the nut block), then <b>Z</b> (bend disc: screw head in the rim, home at Z0), then <b>A</b> (head: screw head on the 72T pulley, home at A0). Each sensor sees its screw head at one spot only, so the Home button first finds each target with short jogs (Y down, then Z and A from their saved side), backs each just past it on the + side, then sends $H. When the app doesn't know where Z or A was left, it asks you to bring them within 30° of their screw by eye. X has no home: trim the wire at the nozzle and press Set wire zero (G92 X0).</p>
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
      L.forEach(([k, v], i) =>
        send(`$${k}=${v}`, {
          cb: (ok) => {
            n++;
            if (ok) G.settings[k] = v;
            else bad++;
            if (n === L.length) {
              CW.busy = false;
              toast(
                bad
                  ? `${bad} setting${bad > 1 ? 's' : ''} refused`
                  : `${n} setting${n > 1 ? 's' : ''} written`,
              );
              cwRender();
            }
          },
        }),
      );
      cwRender();
    } else if (t.id === 'cwUnlock') send('$X');
    else if (t.id === 'cwHome') smartHome();
    else if (t.id === 'cwZero') {
      send('G10 L20 P1 Y0 Z0 A0', {
        cb: (ok) => toast(ok ? 'G54 zero stored: Y0 Z0 A0 here' : 'Refused'),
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
    } else if (t.dataset.cwj) {
      const a = AXT.find((x) => x.k === t.dataset.cwj);
      if (G.st !== 'Idle') return toast('The machine must be Idle');
      CW.busy = true;
      CW.pending = a.k;
      send(`$J=G91G21${a.k}${a.d}F${a.k === 'Y' ? 300 : a.k === 'X' ? 600 : 1800}`, {
        cb: () => {
          CW.busy = false;
          cwRender();
        },
      });
      cwRender();
    } else if (t.dataset.cwa) {
      const a = AXT.find((x) => x.k === CW.pending);
      if (!a) return;
      CW.dir[a.k] = t.dataset.cwa;
      CW.pending = null;
      send(`$J=G91G21${a.k}${-a.d}F${a.k === 'Y' ? 300 : a.k === 'X' ? 600 : 1800}`, {
        quiet: true,
      });
      cwRender();
    }
  });
  setInterval(() => {
    if (!$('#cw').hidden && CW.step !== 1) cwRender();
  }, 700);

  renderAll();
  log('Control ready. Pick a connection and press Connect.', 'info');
  if (bridgeOK() && pickTransport() === 'bridge') refreshPorts();
  /* closing or reloading with a program running: desktop/main.js asks first; if the page does go, hold the machine */
  addEventListener('beforeunload', (e) => {
    if (G.connected && jobActive() && !G.job.check) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  addEventListener('pagehide', () => {
    if (G.connected && jobActive() && !G.job.check) rawWrite(new Uint8Array([0x21]));
    if (G.link) G.link.close();
  });

  /* ---------- 10. job queue: several parts with quantities; the run screen asks for a wire check between items ---------- */
  var QUEUE = LS.get('wirecam.queue') || [];
  const QS = { on: false, k: 0, next: null, done: new Set() };
  const wireOf = (q) =>
    (q.meta && q.meta.wireD ? 'Ø' + q.meta.wireD + ' ' : '') + ((q.meta && q.meta.material) || '');
  function qSave() {
    try {
      LS.set('wirecam.queue', QUEUE);
    } catch (e) {
      toast('Storage is full: the queue was not saved');
    }
    renderQueue();
  }
  function renderQueue() {
    const el = $('#cQueue');
    if (el) {
      el.hidden = !QUEUE.length;
      if (QUEUE.length) {
        const tot = QUEUE.reduce((a, q) => a + q.qty, 0),
          wire = QUEUE.reduce((a, q) => a + (q.meta.U || 0) * q.qty, 0);
        el.innerHTML = `<h3>Job queue <small class="hint">${tot} part${tot > 1 ? 's' : ''}${wire ? ' · ' + fx0(wire) + ' mm of wire' : ''}</small></h3><ol class="qlist">${QUEUE.map(
          (q, i) => {
            const chg = i > 0 && wireOf(q) !== wireOf(QUEUE[i - 1]),
              st = QS.done.has(q.id) ? 'done' : QS.on && i === QS.k ? 'now' : '';
            return `<li class="${st}"><span class="qn"><b>${esc(q.part || q.name)}</b><small>${esc(wireOf(q))}${q.meta.U ? ' · ' + fx0(q.meta.U) + ' mm each' : ''}${chg ? ' · <em class="c warn">wire change</em>' : ''}${st === 'done' ? ' · done' : st === 'now' ? ' · running' : ''}</small></span>
    <input class="ti" type="number" min="1" max="999" value="${q.qty}" data-qq="${i}" aria-label="Quantity of ${esc(q.part || q.name)}"><button class="btn sm" data-qu="${i}" aria-label="Move up" data-tip="Move up"${i ? '' : ' disabled'}><svg class="ic" aria-hidden="true"><use href="#i-up"/></svg></button><button class="btn sm" data-qx="${i}" aria-label="Remove ${esc(q.part || q.name)}" data-tip="Remove"><svg class="ic" aria-hidden="true"><use href="#i-x"/></svg></button></li>`;
          },
        ).join('')}</ol>
  <div class="row"><button class="btn pri" id="qRun"${QS.on ? ' disabled' : ''}>${QS.on ? `Running item ${QS.k + 1} of ${QUEUE.length}` : QUEUE.every((q) => QS.done.has(q.id)) ? 'Run it again' : QS.done.size ? 'Run the rest' : 'Run the queue'}</button><button class="btn" id="qClear">Clear</button></div>
  <div class="row" style="margin-top:6px"><button class="btn sm" id="qNest"${QS.on ? ' disabled' : ''}>Plan rod use…</button><small class="hint" id="qRodNow">${(() => {
    const r = rodNow();
    return r
      ? `This order: ${r.rods} rod${r.rods === 1 ? '' : 's'}, ${Math.round(r.scrapPct)} % scrap`
      : '';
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
    const cur = QUEUE[QS.k],
      chg = !cur || wireOf(cur) !== wireOf(n);
    c.innerHTML = `<div class="rk">Queue: next item</div><p><b>${esc(n.part || n.name)}</b> × ${n.qty}</p><p class="${chg ? 'c warn' : 'hint'}">${chg ? `Change the wire to <b>${esc(wireOf(n) || 'the right wire')}</b> before loading.` : `Same wire (${esc(wireOf(n))}). Check that enough is left${n.meta.U ? `: ${fx0(n.meta.U * n.qty)} mm needed` : ''}.`}</p>
  <div class="row"><button class="btn pri" id="qNext">${chg ? 'Wire changed — load it' : 'Load it'}</button><button class="btn" id="qStop">Stop the queue</button></div>`;
  }
  /* ---------- nesting the queue on rods (sim.js nestRods): same wire grouped, parts ordered so each rod is used up ---------- */
  const is3D = (g) =>
    String(g || '')
      .split('\n')
      .some(
        (l) =>
          !/^\s*[;(]/.test(l) &&
          /A-?\d*\.?\d*[1-9]/.test(l.replace(/\(.*?\)/g, '').replace(/;.*/, '')),
      );
  function rodCfg() {
    const F = (window.WBFeed && WBFeed.FC) || {
      rodLen: 1000,
      sensorToExit: 574,
      toX1: 155,
      push: true,
      tail3D: false,
    };
    const R = +F.rodLen || 1000;
    return F.push === false
      ? { R: Math.max(1, R - (+F.sensorToExit || 574)), loose: 0, tail3D: true }
      : { R, loose: Math.max(0, (+F.sensorToExit || 574) - (+F.toX1 || 155)), tail3D: !!F.tail3D };
  }
  function qGroups() {
    const g = [];
    for (const q of QUEUE) {
      const w = wireOf(q);
      let e = g.find((x) => x.w === w);
      if (!e) g.push((e = { w, items: [] }));
      e.items.push(q);
    }
    return g;
  }
  function rodNow() {
    if (!QUEUE.length || !window.WBSim || QUEUE.some((q) => !(q.meta && q.meta.U > 0))) return null;
    const rc = rodCfg();
    let rods = 0,
      scrap = 0;
    for (const g of qGroups()) {
      const seq = [];
      for (const q of QUEUE.filter((x) => wireOf(x) === g.w)) {
        const t = is3D(q.gcode);
        for (let k = 0; k < q.qty; k++) seq.push({ U: q.meta.U, threeD: t });
      }
      const r = WBSim.rodSim(seq, rc.R, rc.loose, rc.tail3D);
      if (!isFinite(r.rods)) return null;
      rods += r.rods;
      scrap += r.scrap;
    }
    return { rods, scrap, scrapPct: (scrap / (rods * rc.R)) * 100 };
  }
  let NEST = null;
  function qNest() {
    const rc = rodCfg(),
      el = $('#qNestR');
    if (!el) return;
    if (QUEUE.some((q) => !(q.meta && q.meta.U > 0))) {
      el.innerHTML =
        '<p class="hint">Some items have no wire length (not from Program), so they can\'t be nested.</p>';
      return;
    }
    const out = [];
    let rods = 0,
      scrap = 0;
    for (const g of qGroups()) {
      const n = WBSim.nestRods(
        g.items.map((q) => ({ key: q.id, U: q.meta.U, threeD: is3D(q.gcode), qty: q.qty })),
        { rodLen: rc.R, loose: rc.loose, tail3D: rc.tail3D },
      );
      if (n.err) {
        el.innerHTML = `<p class="c err">${esc(n.err)}</p>`;
        return;
      }
      out.push({ w: g.w, n });
      rods += n.rods.length;
      scrap += n.scrap;
    }
    const now = rodNow(),
      pct = (scrap / (rods * rc.R)) * 100,
      byId = Object.fromEntries(QUEUE.map((q) => [q.id, q]));
    NEST = { out };
    el.innerHTML = `<div class="nest"><p><b>${rods} rod${rods === 1 ? '' : 's'}</b>, ${Math.round(pct)} % scrap${now ? ` (this order: ${now.rods} rod${now.rods === 1 ? '' : 's'}, ${Math.round(now.scrapPct)} %)` : ''}. Rod ${fx0(rc.R)} mm${rc.loose && !rc.tail3D ? `; 3D parts start before the last ${fx0(rc.loose)} mm, where the old rod is only pushed` : ''}.</p>
    <ol class="rods">${out
      .map((o) =>
        o.n.rods
          .map(
            (r, i) =>
              `<li><small>${esc(o.w)} rod ${i + 1}:</small> ${r.parts
                .reduce((a, k) => {
                  const l = a[a.length - 1];
                  if (l && l.k === k) l.n++;
                  else a.push({ k, n: 1 });
                  return a;
                }, [])
                .map((x) => `${esc(byId[x.k].part || byId[x.k].name)}${x.n > 1 ? ' ×' + x.n : ''}`)
                .join(' → ')} <small>· ${fx0(r.scrap)} mm left</small></li>`,
          )
          .join(''),
      )
      .join('')}</ol>
    <div class="row">${now && now.rods <= rods && now.scrap <= scrap + 1 ? '<span class="hint">The current order is already as good.</span>' : '<button class="btn sm pri" id="qNestUse">Use this order</button>'}<button class="btn sm" id="qNestX">Close</button></div></div>`;
  }
  function qNestUse() {
    if (!NEST || QS.on) return;
    const byId = Object.fromEntries(QUEUE.map((q) => [q.id, q])),
      nq = [];
    let k = 0;
    for (const o of NEST.out)
      for (const r of o.n.rods)
        for (const id of r.parts) {
          const l = nq[nq.length - 1];
          if (l && l.src === id) l.qty++;
          else
            nq.push({
              ...JSON.parse(JSON.stringify(byId[id])),
              id: 'q' + Date.now().toString(36) + k++,
              src: id,
              qty: 1,
            });
        }
    QUEUE = nq.map(({ src, ...q }) => q);
    QS.done.clear();
    NEST = null;
    qSave();
    toast(`Queue reordered for rod use: ${QUEUE.length} item${QUEUE.length === 1 ? '' : 's'}`);
  }
  function qStart(k) {
    const q = QUEUE[k];
    if (!q) return;
    if (!window.WBControl.load(q.name, q.gcode, { ...q.meta })) return;
    QS.on = true;
    QS.k = k;
    QS.next = null;
    RS.batch.n = q.qty;
    RS.batch.i = 1;
    RS.batch.used = 0;
    const e = $('#rQty');
    if (e) e.value = q.qty;
    if (!(q.meta.plan && planOK()))
      log(
        'Queue: this item is not the part open in Program, so the run screen shows the program without the 3D view and the off-plan check.',
        'info',
      );
    runOpen();
    renderQueue();
    runRender();
  }
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (!t.closest) return;
    if (t.closest('#qRun')) {
      const k = QUEUE.findIndex((q) => !QS.done.has(q.id));
      if (k < 0) {
        QS.done.clear();
        qStart(0);
      } else qStart(k);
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
      if (QS.on) return toast('Stop the queue first');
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
    if (t.closest('#qStop')) {
      QS.on = false;
      QS.next = null;
      renderQueue();
      log('Queue stopped.', 'info');
      return;
    }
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
        it.qty = Math.max(1, Math.min(999, Math.round(+q.value) || 1));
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
  window.WBControl._end = (st) => {
    const j = G.job;
    if (j) {
      j.state = st;
      runEnded(st);
    }
  };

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
