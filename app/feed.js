/* Wire Bender: feed monitor (CAD v2.7/v2.8 feed). A Raspberry Pi Pico on its own USB port reads the measuring-wheel
   encoder and streams "E <counts>" at 50 Hz ("?" asks once, "Z" zeroes; an optional third field is the wire sensor).
   v2.8: the wire-present sensor sits on the Rabbit board's probe input (Pn:P = wire present), and the feed that
   should meet the rod's tail is sent as G38.5 so GRBL stops exactly there.
   The app (not GRBL) closes the loop on feed length, stops on slips and jams, pauses for rod changes when rods
   are pushed through one another, and makes sure no part spans the joint between two rods. See feed-control.md.
   Pico firmware 1.0 also reports the feed hold / cycle start buttons ("B HOLD", "B START"), the four driver alarm
   outputs ("A <mask>"), the lid switch ("D <0|1>") and its full input state ("S …" on "I"); the app drives the
   status LED with "L0".."L3". An optional second E-stop contact on GRBL's X limit input (Pn:X) stops the job. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  /* shared helpers live in ui.js */
  const { esc, LS, fx } = window.WBU;
  const msg = (t, o) => (window.WBMsg ? WBMsg(t, o) : console.log(t));
  const I = () => window.WBControl && WBControl.machine;
  /* the states of the loaded program (grbl-sender.js) */
  const { JOB } = WBGrblSender;
  /* GRBL realtime bytes (feed.js's own RT is the rod tracking) */
  const BYTE = WBGrblSender.RT;
  /* the feed loop and interlock decisions (feed-core.js) */
  const core = WBFeedCore;
  const { FEED, PAUSE } = core;

  /* ---------- settings ---------- */
  const FDEF = {
    on: true,
    transport: 'auto',
    port: '',
    baud: 115200,
    cpm: 25.0,
    invert: false,
    tol: 0.1,
    maxFix: 2,
    fixF: 600,
    sensorToExit: 574,
    toX2: 62.5,
    toX1: 155,
    push: true,
    tail3D: false,
    simSlip: 0.01,
    simRod: 1000,
    sensor: 'probe',
    rodLen: 1000,
    probeWin: 40,
    estopX: false,
  };
  const FC = Object.assign({}, FDEF, LS.get('wirecam.feed') || {});
  const save = () => LS.set('wirecam.feed', FC);

  /* ---------- the monitor link ---------- */
  const FM = {
    link: null,
    connected: false,
    connecting: false,
    kind: '',
    counts: 0,
    wire: 1,
    t: 0,
    rx: '',
    ver: '',
    hist: LS.get('wirecam.feed.hist') || [],
    fixes: 0,
    over: 0,
    stops: 0,
    sim: null,
  };
  const RT = {
    Fs: null,
    joint: null,
    newRod: false,
    pauseNext: false,
    rodStart: 0,
    lastWire: null,
    nextTail: null,
    probeX: null,
  }; /* rod tracking, in mm of wire fed */
  /* wire fed: the wheel when the Pico is connected, otherwise the machine's own X (forward moves only) */
  const MX = { sum: 0, last: null };
  const fed = () => (FM.connected ? (FM.counts / FC.cpm) * (FC.invert ? -1 : 1) : MX.sum);
  const G0 = () => I() && I().state;
  /* is there wire at the sensor? v2.8: the probe input (Pn:P); otherwise the Pico's third field */
  function wireNow() {
    const G = G0();
    if (FC.sensor === 'probe' && G && G.connected) return /P/.test(G.pins || '') ? 1 : 0;
    return FM.connected ? FM.wire : null;
  }
  const sensorOK = () => wireNow() != null;

  /* a simulated Pico: counts follow the simulator's X with a little slip; the rod runs out after simRod mm */
  class SimFeed {
    constructor() {
      this.name = 'Feed monitor simulator';
      this.c = 0;
      this.lastX = null;
      this.rodLeft = FC.simRod;
      this.wire = 1;
      this.alarm = 0;
      this.lid = 0;
      this.led = 2;
      this.pl = false;
    }
    async open() {
      this.timer = setInterval(() => this.tick(), 20);
    }
    tick() {
      this.follow();
      this.emit();
    }
    /* the wire goes as far as the simulated machine has moved */
    follow() {
      const sim = window.WBControl && WBControl._sim,
        G = I() && I().state;
      const x = sim ? sim.pos[0] : G && G.mpos && G.mpos.length ? G.mpos[0] : null;
      if (x == null) return;
      if (this.lastX == null) this.lastX = x;
      const d = x - this.lastX;
      this.lastX = x;
      if (d > 0) {
        const real = d * (1 - FC.simSlip);
        this.c += real * FC.cpm;
        this.rodLeft -= real;
        if (this.rodLeft <= 0 && this.wire) {
          this.wire = 0;
        }
      }
    }
    emit() {
      this.onData && this.onData(`E ${Math.round(this.c)} ${this.wire}\n`);
    }
    insert() {
      this.wire = 1;
      this.rodLeft = FC.simRod + Math.max(0, this.rodLeft);
    }
    line(l) {
      this.onData && this.onData(l + '\n');
    }
    press(b) {
      this.line('B ' + b);
    }
    setAlarm(m) {
      if (m !== this.alarm) {
        this.alarm = m;
        this.line('A ' + m);
      }
    }
    setLid(v) {
      if (v !== this.lid) {
        this.lid = v;
        this.line('D ' + v);
      }
    }
    write(b) {
      for (const ch of new TextDecoder().decode(b)) {
        if (this.pl) {
          this.pl = false;
          if ('0123'.includes(ch)) {
            this.led = +ch;
            continue;
          }
        }
        if (ch === 'Z') this.c = 0;
        else if (ch === '?') this.tick();
        else if (ch === 'I') this.line(`S 0 0 ${this.alarm} ${this.lid} ${this.led}`);
        else if (ch === 'H') this.line('FEEDMON 1.0 simulator');
        else if (ch === 'L') this.pl = true;
      }
    }
    async close() {
      clearInterval(this.timer);
    }
  }

  function onData(chunk) {
    FM.rx += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
    let i, m2;
    while ((i = FM.rx.indexOf('\n')) >= 0) {
      const l = FM.rx.slice(0, i).trim();
      FM.rx = FM.rx.slice(i + 1);
      const m = /^E\s+(-?\d+)(?:\s+([01]))?/.exec(l);
      if (m) {
        const c = +m[1];
        FM.counts = c;
        FM.t = Date.now();
        if (m[2] != null) {
          FM.wire = +m[2];
        }
        if (FC.sensor !== 'probe') checkWire();
        renderSoon();
        kick();
      } else if ((m2 = /^B\s+(HOLD|START)\b/.exec(l))) button(m2[1]);
      else if ((m2 = /^A\s+(\d+)/.exec(l))) alarmChange(+m2[1] & 15);
      else if ((m2 = /^D\s+([01])/.exec(l))) lidChange(+m2[1]);
      else if ((m2 = /^S\s+([01])\s+([01])\s+(\d+)\s+(-1|0|1)\s+(\d)/.exec(l))) {
        PI.led = +m2[5];
        alarmChange(+m2[3] & 15);
        lidChange(+m2[4]);
        ledSync();
      } else if (/^(V|VER|FEEDMON)/i.test(l)) FM.ver = l;
    }
    if (FM.rx.length > 2000) FM.rx = '';
  }
  /* a fresh reading may be what a held feed is waiting for */
  let kT = 0;
  function kick() {
    const C = I();
    if (!C || kT) return;
    const j = C.state.job;
    if (!j || j.state !== JOB.RUN || C.state.inflight.length) return;
    kT = setTimeout(() => {
      kT = 0;
      C.pump();
    }, 30);
  }
  function write(s) {
    if (FM.link) FM.link.write(new TextEncoder().encode(s));
  }
  async function connect() {
    if (FM.connected || FM.connecting) return;
    const C = I();
    if (!C) return;
    /* the browser version has no USB serial (C.bridgeOK() is false there): the Pico simulator stands in */
    const kind =
      FC.transport === 'sim' ||
      (FC.transport === 'auto' && C.cfg().transport === 'sim') ||
      !C.bridgeOK()
        ? 'sim'
        : 'bridge';
    if (kind === 'bridge' && !FC.port) {
      msg('Pick the feed monitor’s port first (Refresh lists them).', { pop: 1 });
      return;
    }
    const link = kind === 'sim' ? new SimFeed() : new C.Bridge(FC.port, { dtr: true });
    FM.connecting = true;
    render();
    link.onData = onData;
    link.onClose = () => {
      if (FM.link === link) lost();
    };
    try {
      await link.open(FC.baud);
    } catch (e) {
      FM.connecting = false;
      try {
        await link.close();
      } catch (x) {
        /* it never opened, so there is nothing to close */
      }
      msg('Could not connect the feed monitor: ' + (e.message || e), { pop: 1 });
      render();
      return;
    }
    FM.link = link;
    FM.kind = kind;
    FM.connected = true;
    FM.connecting = false;
    FM.sim = kind === 'sim' ? link : null;
    FM.t = Date.now();
    PI.lost = false;
    PI.led = -1;
    write('?');
    write('I');
    C.log(
      `Feed monitor connected (${link.name}${kind === 'bridge' ? ' ' + FC.port : ''}).`,
      'info',
    );
    render();
  }
  async function disconnect() {
    const l = FM.link;
    FM.link = null;
    if (l)
      try {
        await l.close();
      } catch (e) {
        /* the port is gone already: nothing is left to close */
        console.warn('Feed monitor close:', e && e.message);
      }
    gone('Feed monitor disconnected.');
  }
  /* the link dropped by itself (cable pulled, Pico reset): nothing watches the driver alarms, the lid or
     the buttons any more, so stop what is moving and keep it stopped until the operator decides */
  function lost() {
    holdNow('the feed monitor disconnected');
    gone('The feed monitor disconnected.');
    PI.lost = true;
    const t =
      'The feed monitor disconnected: driver alarms, the lid and the buttons are not watched. Reconnect it in the feed card before you resume.';
    const C = I();
    if (C) C.log(t, 'err');
    msg(t, {
      pop: 1,
      label: withoutLabel(),
      fn: runWithout,
    });
  }
  /* the real machine needs the monitor for a program (WBFeedCore.monitorMissing): without it the operator may
     only jog and home; the simulator may also run */
  const realBoard = () => {
    const C = I();
    return !!(C && C.state.connected && !C.simulator());
  };
  const withoutLabel = () => (realBoard() ? 'Jog without it' : 'Run without it');
  function runWithout() {
    if (!PI.lost) return;
    PI.lost = false;
    const C = I();
    if (C)
      C.log(
        realBoard()
          ? 'Jogging and homing without the feed monitor (chosen by the operator). A program needs it: reconnect it before you resume.'
          : 'Running without the feed monitor (chosen by the operator).',
        'info',
      );
    render();
  }
  function gone(t) {
    FM.connected = false;
    FM.connecting = false;
    FM.link = null;
    FM.sim = null;
    FM.rx = '';
    PI.alarm = 0;
    PI.lid = -1;
    PI.led = -1;
    PI.stale = false;
    PI.lost = false;
    const C = I();
    if (C) C.log(t, 'info');
    render();
  }

  /* ---------- rod tracking ---------- */
  /* the joint has left the nozzle: the next rod is the one in the machine, and its end is watched for. An end that
     passed the sensor meanwhile (a rod shorter than the way to the nozzle) counts from where it passed */
  function jointOut() {
    if (RT.Fs == null || !RT.newRod || fed() < RT.joint) return;
    clearJoint();
    renderSoon();
  }
  /* the counter lags behind the probe message, and the axis runs on a little after the sensor has switched. Once
     the machine stands and the wheel has settled, the tail is where the sensor switched (machine X) */
  function exactTail() {
    if (RT.probeX == null) return;
    const past = (I().state.mpos[0] || 0) - RT.probeX;
    /* further than an axis runs on: the position was lost meanwhile, and the first reading stays */
    if (RT.Fs != null && past >= 0 && past < 20) {
      RT.Fs = fed() - past;
      RT.joint = RT.Fs + FC.sensorToExit;
    }
    RT.probeX = null;
  }
  function clearJoint() {
    const next = RT.lastWire === 0 ? RT.nextTail : null;
    RT.Fs = next;
    RT.joint = next == null ? null : next + FC.sensorToExit;
    RT.newRod = false;
    RT.nextTail = null;
  }
  function checkWire() {
    const w = wireNow();
    if (w == null) return;
    jointOut();
    if (RT.lastWire == null) {
      RT.lastWire = w;
      return;
    }
    if (w !== RT.lastWire) {
      RT.lastWire = w;
      wireChange(w);
    }
  }
  function wireChange(w, exact) {
    const F = fed();
    if (w === 0 && RT.Fs != null && !exact) {
      if (RT.newRod) RT.nextTail = F;
      return;
    }
    if (w === 1 && RT.Fs == null) {
      RT.rodStart = F;
    }
    if (w === 0) {
      RT.Fs = F;
      RT.joint = F + FC.sensorToExit;
      RT.newRod = false;
      I() &&
        I().log(
          `Wire sensor: the rod’s end passed the inlet. The joint reaches the nozzle after ${fx(FC.sensorToExit, 0)} mm more feed.`,
          'info',
        );
    } else if (RT.Fs != null && !RT.newRod) {
      RT.newRod = true;
      RT.rodStart = F;
    }
    renderSoon();
  }
  const rodState = () =>
    core.rodPosition({ tailAt: RT.Fs, joint: RT.joint, newRod: RT.newRod }, fed(), FC);

  /* ---------- scrap before a part that would hold the rod joint ---------- */
  /* before the first line of a part. True when the part has to wait for the operator */
  function checkJoint(j, st) {
    /* a resume program finishes a half-made part that is still in the machine: feeding scrap
       and cutting would cut that part off, so the joint check is for whole parts only */
    const resume = !!(j.meta && j.meta.resume),
      length = partLength(j),
      joint = core.jointCheck({
        resume,
        rod: rodState(),
        partLength: length,
        turnsHead: core.turnsHead(j.cmds),
        tail3D: FC.tail3D,
      });
    st.pre = { done: true };
    if (joint) {
      st.pre = { why: joint.why, left: joint.scrap, seek: 0, from: fed(), t: 0 };
      I().log(`Feed: ${fx(joint.scrap, 1)} mm of scrap first, because ${joint.why}.`, 'info');
      return false;
    }
    const expected = core.expectedJoint({
      wire: wireNow(),
      tailSeen: RT.Fs != null,
      rodLen: FC.rodLen,
      used: fed() - RT.rodStart,
      sensorToExit: FC.sensorToExit,
      probeWin: FC.probeWin,
    });
    if (!core.crossesExpected({ expected, partLength: length, push: FC.push, resume }))
      return false;
    /* the rod's length is a setting, so the operator decides before that much wire goes to waste */
    st.pre = {
      why: 'the part would cross the joint between two rods',
      left: null,
      seek: expected.tailIn + FC.probeWin,
      from: fed(),
      t: 0,
    };
    pauseFor(
      PAUSE.JOINT,
      j,
      `This part needs ${fx(length, 0)} mm, but the joint to the next rod is expected at the nozzle after ${fx(expected.toExit, 0)} mm. Continue feeds the rest of this rod out as scrap, with the rod change on the way, and then makes the part from the new rod. If the rod is longer than the ${fx(FC.rodLen, 0)} mm set in the feed card, stop and correct the setting.`,
    );
    return true;
  }
  /* one step per call: wait for the last move, feed the next piece (feed-core.js scrapStep), then the cut */
  function feedScrap(j, scrap, idle) {
    if (!idle(scrap.t)) {
      if (!scrap.t) scrap.t = Date.now();
      ask();
      return HOLD;
    }
    if (loopOn() && (FM.t < I().state.lastStatus || !settled())) {
      write('?');
      return HOLD;
    }
    scrap.t = 0;
    exactTail();
    const step = core.scrapStep(scrap, rodState(), FC),
      feed = `F${FC.fixF * 4}`;
    if (step && 'pause' in step) {
      pauseFor(step.pause, j);
      return HOLD;
    }
    if (step && 'seek' in step) {
      scrap.seek -= step.seek;
      const move = FC.sensor === 'probe' ? 'G38.5' : 'G1';
      return { lines: [`G91${move}X${fx(step.seek, 3)}${feed}`, 'G90'] };
    }
    if (step) {
      scrap.left = step.left;
      return { lines: [`G91G1X${fx(step.feed, 3)}${feed}`, 'G90'] };
    }
    scrap.cut = true;
    pauseFor(
      PAUSE.SCRAP,
      j,
      scrap.left == null
        ? `Cut the wire off at the nozzle (${fx(fed() - scrap.from, 0)} mm), then continue. The rod’s end did not come: the rod is longer than set in the feed card.`
        : `Cut off the ${fx(fed() - scrap.from, 0)} mm scrap piece with the rod joint at the nozzle, then continue. (${scrap.why}.)`,
    );
    clearJoint();
    return HOLD;
  }
  /* the rod ended while this part is made: say it once when its joint will lie in the part */
  function askInside(j, st, left) {
    const rod = rodState();
    if (st.inside || !core.jointInside({ rod, left, push: FC.push })) return false;
    st.inside = true;
    pauseFor(
      PAUSE.INSIDE,
      j,
      `The rod ended while this part is made. Its joint to the next rod will lie in the part, ${fx(left - rod.toExit, 0)} mm before the part’s end. Stop the part and take it out, or continue if the joint may stay in it.`,
    );
    return true;
  }

  /* ---------- closed loop on feed length ---------- */
  const loopOn = () => FC.on && FM.connected,
    active = (j) => j && !j.check && (loopOn() || sensorOK());
  const feedTarget = core.feedTarget;
  const HOLD = { hold: true };
  /* the wheel has settled: the same count for 120 ms */
  let SC = { c: null, t: 0 };
  function settled() {
    if (FM.counts !== SC.c) {
      SC = { c: FM.counts, t: Date.now() };
      return false;
    }
    return Date.now() - SC.t >= 120;
  }
  function ask() {
    const C = I();
    if (C) C.realtime(BYTE.STATUS);
    write('?');
  }
  function checkPendingFeed(j, st, C, G, idle, g90) {
    const p = st.pend;
    if (!p.ackT || !idle(p.ackT)) {
      ask();
      return HOLD;
    }
    if (FM.t < G.lastStatus || !settled()) {
      write('?');
      return HOLD;
    }
    st.pend = null;
    const meas = fed() - p.f0,
      check = core.feedCheck(p.len, meas, FC),
      e = check.error;
    record(e, p, j);
    if (window.WBFeedDebug)
      C.log(
        `feed dbg f0=${p.f0.toFixed(2)} f1=${fed().toFixed(2)} len=${p.len.toFixed(2)} st=${G.st} ls=${G.lastStatus - p.ackT} fmt=${FM.t - G.lastStatus}`,
        'info',
      );
    if (check.kind === FEED.OK) return null;
    if (check.kind === FEED.TOP_UP) {
      st.fix++;
      FM.fixes++;
      C.log(
        `Feed: ${fx(meas, 2)} of ${fx(p.len, 2)} mm measured, topping up ${fx(e, 2)} mm.`,
        'info',
      );
      return { lines: [`G91G1X${fx(e, 3)}F${FC.fixF}`, g90(), `G92X${fx(p.x1, 3)}`] };
    }
    if (check.kind === FEED.TOO_LONG) {
      st.over++;
      FM.over++;
      C.log(
        `Feed: ${fx(-e, 2)} mm too long on line ${p.ln + 1} (the wire can't go back). The part is flagged.`,
        'err',
      );
      if (st.over === 1)
        msg(
          `This part got ${fx(-e, 2)} mm too much wire on one feed. Check the part; recalibrate $100 if it keeps happening.`,
        );
      return null;
    }
    FM.stops++;
    C.log(
      `Feed: ${fx(meas, 2)} mm measured for a ${fx(p.len, 2)} mm feed (off by ${fx(e, 2)} mm). Stopped: the wire slipped or jammed.`,
      'err',
    );
    pauseFor(
      PAUSE.JAM,
      j,
      `The wheel measured ${fx(meas, 1)} mm for a ${fx(p.len, 1)} mm feed. The wire slipped or jammed. Check the rolls, the clamps and the wire path, then continue (or stop the part).`,
    );
    return HOLD;
  }
  function gate(j, c) {
    if (!active(j)) return null;
    const C = I(),
      G = C.state;
    if (!j.fb || j.fb.t0 !== j.t0)
      j.fb = { t0: j.t0, pend: null, pre: null, over: 0, fix: 0, x: null, lastF: null };
    const st = j.fb;
    const idle = (after) => G.st === 'Idle' && !G.inflight.length && G.lastStatus > after + 60;
    const g90 = () => (st.lastF ? `G90F${st.lastF}` : 'G90');
    jointOut();
    /* the part must not span the rod joint, and 3D parts are not made from a loose tail */
    if (c && !c.end && j.idx === 0 && !st.pre && checkJoint(j, st)) return HOLD;
    if (st.pre && st.pre.why && !st.pre.cut) return feedScrap(j, st.pre, idle);
    /* a feed was sent: wait until it has run, then compare the wheel with the command */
    if (st.pend && !loopOn()) st.pend = null;
    if (st.pend) {
      const res = checkPendingFeed(j, st, C, G, idle, g90);
      if (res) return res;
    }
    /* rod change: pause while the joint is between the two roll pairs, before it reaches the front pair */
    if (RT.pauseNext) {
      if (!idle(RT.pauseT || 0)) {
        if (!RT.pauseT) RT.pauseT = Date.now();
        ask();
        return HOLD;
      }
      RT.pauseNext = false;
      RT.pauseT = 0;
      pauseFor(PAUSE.ROD, j);
      return HOLD;
    }
    if (!c || c.end) return null;
    const fm = /F(\d+(?:\.\d+)?)/i.exec(c.t);
    if (fm && +fm[1] > 0) st.lastF = fm[1];
    /* program X: from G92 X… lines and our own feeds (the WCO in a status report can lag behind a G92) */
    const g92 = /^(N\d+)?G92(?!\.)X(-?\d*\.?\d+)/.exec(c.t);
    if (g92) {
      st.x = +g92[2];
      return null;
    }
    const xt = feedTarget(c.t);
    if (xt == null) return null;
    let wx = st.x != null ? st.x : (G.mpos[0] || 0) - (G.wco[0] || 0),
      len = xt - wx;
    if (!(len > 0.005)) {
      st.x = xt;
      return null;
    }
    if (!idle(j.lastAckT || 0)) {
      ask();
      return HOLD;
    }
    if (loopOn() && (FM.t < G.lastStatus || !settled())) {
      write('?');
      return HOLD;
    }
    exactTail();
    /* the probe move of this line stopped at the rod's tail: only the rest of the line is still to be fed */
    if (st.prb && st.prb.ln === c.ln) {
      wx = Math.min(xt, st.prb.x0 + (G.mpos[0] || 0) - st.prb.m0);
      len = xt - wx;
    }
    if (askInside(j, st, partLength(j) - wx)) return HOLD;
    const change = len > 0.005 ? core.rodChange(rodState(), len, FC) : null;
    if (change && 'pause' in change) {
      if (st.prb && st.prb.ln === c.ln) st.prb = null;
      pauseFor(change.pause, j);
      return HOLD;
    }
    if (change) {
      if (st.prb && st.prb.ln === c.ln) st.prb = null;
      const at = G.mpos.map((v, i) => (i ? v - (G.wco[i] || 0) : wx));
      RT.pauseNext = true;
      RT.pauseT = 0;
      st.x = wx + change.split;
      return { lines: [`G91G1${core.lineStart(c.t, change.split, at)}F${FC.fixF * 4}`, g90()] };
    }
    /* v2.8: the feed that should meet the rod's tail goes as G38.5, so GRBL stops exactly at the tail */
    if (st.prb && st.prb.ln === c.ln) {
      const pb = st.prb;
      st.prb = null;
      if (loopOn()) st.pend = { len: pb.len, x1: xt, f0: pb.f0, ln: c.ln, ackT: 0 };
      st.x = xt;
      return null;
    }
    const want = core.probeDue({
      wire: wireNow(),
      tailSeen: RT.Fs != null,
      sensor: FC.sensor,
      rodLen: FC.rodLen,
      used: fed() - RT.rodStart,
      len,
      probeWin: FC.probeWin,
    });
    if (want) {
      st.prb = { ln: c.ln, f0: fed(), len, x0: wx, m0: G.mpos[0] || 0 };
      C.log(
        `Feed: the rod's tail is due; this feed goes as a probe move (G38.5) so the machine stops at the tail.`,
        'info',
      );
      return { lines: [core.probeLine(c.t)] };
    }
    if (loopOn()) st.pend = { len, x1: xt, f0: fed(), ln: c.ln, ackT: 0 };
    st.x = xt;
    return null;
  }
  /* the probe move stopped at the tail ([PRB:…:1]): that is exactly where the rod's end passed the sensor */
  function prb(v, ok) {
    if (!ok) return;
    const C = I();
    RT.lastWire = 0;
    wireChange(0, true);
    RT.probeX = v[0];
    C.log(
      `Feed: rod tail at the sensor (X ${fx(v[0], 2)}). The joint reaches the nozzle after ${fx(FC.sensorToExit, 0)} mm more feed.`,
      'info',
    );
    renderSoon();
  }
  function ack(it, ok) {
    const j = I().state.job;
    if (!j) return;
    if (it.src === 'job') {
      j.lastAckT = Date.now();
      if (j.fb && j.fb.pend && j.fb.pend.ln === it.ln) {
        j.fb.pend.ackT = Date.now();
        ask();
      }
    } else if (it.src === 'feed') j.lastAckT = Date.now();
  }
  /* the program feeds the extra wire after the part itself */
  const partLength = (j) => core.partLength(j.cmds);
  function record(e, p, j) {
    FM.hist.push({ t: Date.now(), e: +e.toFixed(3), L: +p.len.toFixed(2), part: j.name });
    if (FM.hist.length > 300) FM.hist.splice(0, FM.hist.length - 300);
    LS.set('wirecam.feed.hist', FM.hist);
    renderSoon();
  }
  function trend() {
    const h = FM.hist.filter((x) => x.L >= 5).slice(-30);
    if (h.length < 8) return null;
    const cmd = h.reduce((a, x) => a + x.L, 0),
      meas = h.reduce((a, x) => a + x.L - x.e, 0);
    return { n: h.length, ratio: meas / cmd, pct: (meas / cmd - 1) * 100 };
  }

  /* ---------- Pico inputs (buttons, driver alarms, lid), the status LED, and the E-stop on GRBL's X limit input ---------- */
  const PI = { alarm: 0, lid: -1, led: -1, estop: false, stale: false, lost: false };
  /* the Pico sends an E line 50 times a second: silence means its buttons, alarms and lid are no longer watched */
  const STALE_MS = 1500;
  const stale = () => FM.connected && Date.now() - FM.t > STALE_MS;
  let staleTick = Date.now(),
    staleThawed = 0;
  setInterval(() => {
    /* after the page itself was busy, let the queued E lines arrive once before judging the Pico */
    const now = Date.now();
    if (now - staleTick > 1000 && staleThawed <= FM.t) staleThawed = now;
    staleTick = now;
    const s = FM.connected && now - Math.max(FM.t, staleThawed) > STALE_MS;
    if (s === PI.stale) return;
    PI.stale = s;
    const C = I();
    renderSoon();
    if (!C) return;
    if (s) {
      holdNow('the feed monitor stopped answering');
      const t =
        'The feed monitor stopped answering: driver alarms, the lid and the buttons are not watched. Check its USB cable, or disconnect it in the feed card.';
      C.log(t, 'err');
      msg(t, { pop: 1 });
    } else C.log('The feed monitor is answering again.', 'info');
  }, 250);
  const axList = core.axisList;
  /* why the machine must not resume now ('' = fine); control.js asks before every resume */
  const blockWhy = () =>
    core.blockReason({
      estop: PI.estop,
      stale: stale(),
      lost: PI.lost,
      connected: FM.connected,
      alarm: PI.alarm,
      lid: PI.lid,
    });
  const moving = (G) => /^(Run|Jog|Home)/.test(G.st || '');
  /* stop motion the right way for what is running (WBOperator.interlockStop decides): a job pauses, homing can
     only be reset, a jog is cancelled, any other move is held. A move sent since the last status report counts. */
  function holdNow(why) {
    const C = I();
    if (!C || !C.state.connected) return false;
    /* the lid or a driver alarm in the seconds before the next part of a batch: it does not start */
    C.cancelNextPart();
    if (C.cancelHome && C.cancelHome(why)) return true;
    const G = C.state,
      j = G.job,
      STOP = WBOperator.STOP_ACTIONS;
    const act = WBOperator.interlockStop({
      connected: true,
      state: G.st,
      jobState: j && j.state,
      lastMove: G.lastMove,
      lastStatus: G.lastStatus,
    });
    if (act === STOP.PAUSE_JOB) {
      C.pauseJob();
      C.log(`Feed hold: ${why}.`, 'err');
    } else if (act === STOP.RESET) {
      C.realtime(BYTE.SOFT_RESET);
      C.log(`Reset: ${why} (homing can't be held).`, 'err');
    } else if (act === STOP.JOG_CANCEL) {
      C.realtime(BYTE.JOG_CANCEL);
      C.log(`Jog cancelled: ${why}.`, 'err');
    } else if (act === STOP.FEED_HOLD) {
      C.realtime(BYTE.FEED_HOLD);
      C.log(`Feed hold: ${why}.`, 'err');
    }
    return !!act;
  }
  function button(b) {
    const C = I();
    if (!C) return;
    const G = C.state,
      j = G.job;
    if (!G.connected) {
      C.log(
        `Feed monitor: ${b === 'HOLD' ? 'feed hold' : 'cycle start'} pressed, but the bender isn't connected.`,
        'info',
      );
      return;
    }
    if (b === 'HOLD') {
      if (!C.cancelNextPart() && !holdNow('the feed hold button was pressed'))
        C.log('Feed hold button: nothing is moving.', 'info');
      ledSync();
      return;
    }
    const w = blockWhy();
    if (w) {
      C.log(`Cycle start refused: ${w}.`, 'err');
      msg(`Cycle start refused: ${w}.`, { pop: 1 });
      return;
    }
    if (PZ) {
      const g = $('#fmGo');
      if (g && !g.disabled) {
        C.log('Cycle start button: continuing.', 'info');
        g.click();
      } else C.log('Cycle start button: finish the step on the screen first.', 'info');
      return;
    }
    if (j && j.dev) {
      msg('The machine left the planned path. Decide on the screen whether to continue.', {
        pop: 1,
      });
      return;
    }
    if (j && j.state === JOB.PAUSED) {
      Promise.resolve(C.pauseJob()).then((ok) => {
        if (ok) C.log('Cycle start button: resumed.', 'info');
        ledSync();
      });
      return;
    }
    if (/^Hold/.test(G.st || '') || G.st === 'Door') {
      C.realtime(BYTE.CYCLE_START);
      C.log('> ~  (cycle start button)', 'tx');
      return;
    }
    C.log('Cycle start button: nothing is paused. Start a part from the screen.', 'info');
  }
  function alarmChange(m) {
    const was = PI.alarm;
    PI.alarm = m;
    const C = I();
    renderSoon();
    ledSync();
    if (!C) return;
    const nu = m & ~was;
    if (nu) {
      const n = axList(nu);
      holdNow(`driver alarm on ${n}`);
      if (C.state.connected) C.forgetHome();
      const t = `Driver alarm on ${n}. That motor stopped following, so the axis has lost its position. Stop the part, clear the alarm (motor power off and on), then home.`;
      C.log(t, 'err');
      msg(t, { pop: 1 });
      if (window.WBNotify) WBNotify('Driver alarm', t.slice(0, 140), { bad: true });
    } else if (was && !m) C.log('Driver alarms cleared. Home before the next part.', 'info');
  }
  function lidChange(v) {
    const was = PI.lid;
    PI.lid = v;
    renderSoon();
    ledSync();
    const C = I();
    if (!C || v === was) return;
    if (v === 1) {
      const j = C.state.job,
        act = j && (j.state === JOB.RUN || j.state === JOB.PAUSED);
      if (holdNow('the lid was opened') || act)
        msg('The lid is open: the machine is held. Close it, then press cycle start.', { pop: 1 });
      else C.log('Lid opened.', 'info');
    } else if (v === 0 && was === 1) C.log('Lid closed.', 'info');
  }
  function estopCheck() {
    const G = G0();
    if (!FC.estopX || !G || !G.connected) {
      if (PI.estop) {
        PI.estop = false;
        renderSoon();
      }
      return;
    }
    const on = /X/.test(G.pins || '');
    if (on === PI.estop) return;
    PI.estop = on;
    const C = I();
    renderSoon();
    if (on) {
      /* send a single soft reset; onReset() flushes buffers and ends any active job without a duplicate 0x18 */
      C.realtime(BYTE.SOFT_RESET);
      if (C.cancelHome) C.cancelHome('E-stop pressed');
      C.forgetHome();
      if (PZ) {
        const ov = $('#fmOv');
        if (ov) ov.hidden = true;
        PZ = null;
      }
      C.log('E-stop pressed: motor power is off. Soft reset sent; the program is stopped.', 'err');
      msg(
        'E-stop pressed. Motor power is off and the program was stopped. Pull the E-stop out, press Power ON, then home.',
        { pop: 1 },
      );
      if (window.WBNotify)
        WBNotify('E-stop', 'Motor power is off. Release it, press Power ON, then home.', {
          bad: true,
        });
    } else C.log('E-stop released. Press Power ON on the machine, then home.', 'info');
  }
  /* status LED: on = ready, slow blink = moving, fast blink = needs you (hold, pause, alarm, lid, E-stop) */
  function ledMode() {
    const C = I(),
      G = C && C.state;
    if (!G || !G.connected) return 2;
    const st = G.st || '',
      j = G.job;
    if (
      PI.estop ||
      PI.alarm ||
      PI.lid === 1 ||
      st === 'Alarm' ||
      /^Hold/.test(st) ||
      st === 'Door' ||
      PZ ||
      (j && j.state === JOB.PAUSED)
    )
      return 3;
    if (moving(G) || (j && j.state === JOB.RUN)) return 2;
    return 1;
  }
  function ledSync() {
    if (!FM.connected) return;
    const m = ledMode();
    if (m !== PI.led) {
      PI.led = m;
      write('L' + m);
    }
  }

  /* ---------- pauses that need the operator ---------- */
  let PZ = null;
  function pauseFor(kind, j, text) {
    const C = I();
    I().jobEvent(j, 'hold');
    C.renderJob();
    C.renderBig && C.renderBig();
    PZ = { kind, j };
    const T = {
      [PAUSE.ROD]: [
        'Change the rod',
        'Open the rear clamp, push a new rod in until it touches the old one, close the clamp. The app continues when the sensor sees wire.',
      ],
      [PAUSE.ROD_END]: [
        'The rod is used up',
        'Take out the old rod’s end, load a new rod with its tip flush at the nozzle, then stop this part and start it again.',
      ],
      [PAUSE.JOINT]: ['The rod ends in this part', text],
      [PAUSE.INSIDE]: ['Rod joint in this part', text],
      [PAUSE.SCRAP]: ['Cut off the scrap', text],
      [PAUSE.JAM]: ['Feed stopped', text],
    }[kind];
    let ov = $('#fmOv');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'fmOv';
      ov.className = 'srchov';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');
      ov.setAttribute('aria-labelledby', 'fmT');
      document.body.appendChild(ov);
    }
    ov.hidden = false;
    ov.innerHTML = `<div class="srchbox" style="width:min(480px,calc(100vw - 32px))"><h3 id="fmT">${esc(T[0])}</h3><p>${esc(T[1])}</p><p class="hint" id="fmW"></p>
    <div class="srchbtn" style="gap:8px">${FM.sim && kind === PAUSE.ROD ? '<button class="btn" id="fmSimIns">Insert a rod (simulator)</button>' : ''}<button class="btn" id="fmStop">Stop the part</button><button class="btn pri" id="fmGo">Continue</button></div></div>`;
    const upd = () => {
      const need = kind === PAUSE.ROD;
      const ok = !need || wireNow() === 1;
      $('#fmGo').disabled = !ok || kind === PAUSE.ROD_END;
      $('#fmW').textContent = need
        ? ok
          ? 'The sensor sees the new rod.'
          : 'Waiting for the sensor to see wire…'
        : '';
    };
    upd();
    PZ.upd = upd;
    $('#fmGo').onclick = () => {
      /* a driver alarm or the E-stop during the pause took the home with it */
      const w = blockWhy() || C.jobBlock();
      if (w) {
        msg(`Can't continue: ${w}.`, { pop: 1 });
        return;
      }
      if (kind === PAUSE.ROD) RT.newRod = true;
      ov.hidden = true;
      PZ = null;
      /* refused (and logged) if the part ended meanwhile, so a reset part never streams on */
      if (!I().jobEvent(j, 'resume')) return;
      C.log('Feed: continuing.', 'info');
      C.pump();
      C.renderJob();
    };
    $('#fmStop').onclick = () => {
      ov.hidden = true;
      PZ = null;
      const b = $('#jStop');
      /* Stop takes a paused part as it is; a part that already ended stays ended */
      if (b) {
        b.disabled = false;
        b.click();
      }
    };
    const si = $('#fmSimIns');
    if (si)
      si.onclick = () => {
        if (FM.sim) {
          FM.sim.insert();
          FM.sim.emit();
        }
      };
    if (window.WBNotify) WBNotify(T[0], T[1].slice(0, 140), { bad: kind === PAUSE.JAM });
    msg(T[0] + ': ' + T[1], { pop: 1 });
    ledSync();
  }

  /* ---------- Control card ---------- */
  let rT = 0;
  function renderSoon() {
    if (!rT)
      rT = setTimeout(() => {
        rT = 0;
        render();
        if (PZ && PZ.upd) PZ.upd();
      }, 120);
  }
  function render() {
    const el = $('#cFeed');
    if (!el) return;
    const rs = rodState(),
      tr = trend(),
      G = I() && I().state;
    el.querySelector('.fmst').innerHTML =
      `<span class="pill ${FM.connected ? 'ok' : 'off'}">${FM.connected ? 'Connected' : FM.connecting ? 'Connecting…' : 'Not connected'}</span>${FM.connected ? `<span class="hint">${esc((FM.link && FM.link.name) || '')}</span>` : ''}`;
    $('#fmConn').textContent = FM.connected ? 'Disconnect' : 'Connect';
    $('#fmConn').disabled = FM.connecting;
    const w = wireNow();
    $('#fmRead').innerHTML =
      FM.connected || w != null
        ? `<div><span>Wire fed${FM.connected ? '' : ' (X)'}</span><b class="mono">${fx(fed(), 1)} mm</b></div><div><span>Sensor</span><b class="${w == null ? '' : w ? 'c ok' : 'c warn'}">${w == null ? '—' : w ? 'wire' : 'no wire'}</b></div><div><span>Top-ups</span><b class="mono">${FM.connected ? FM.fixes : '—'}</b></div><div><span>Stops</span><b class="mono ${FM.stops ? 'c err' : ''}">${FM.stops}</b></div>`
        : '';
    $('#fmNote').textContent = FM.connected
      ? ''
      : w != null
        ? 'Rod changes are tracked with the wire sensor. Connect the feed monitor (Pico) for length correction.'
        : 'Connect the bender (the wire sensor is on its probe input) and the feed monitor (Pico) for length correction.';
    if (PI.lost) {
      /* stays until the operator reconnects or decides to go on without the monitor */
      $('#fmNote').textContent =
        'The feed monitor dropped out, so nothing may move. Reconnect it, or ';
      const b = document.createElement('button');
      b.className = 'btn sm';
      b.textContent = withoutLabel();
      b.onclick = runWithout;
      $('#fmNote').appendChild(b);
    }
    $('#fmRod').textContent =
      w == null
        ? ''
        : rs
          ? rs.toExit > 0
            ? `Rod joint ${fx(rs.toExit, 0)} mm behind the nozzle${rs.newRod ? ' · new rod pushing' : rs.pastX2 ? ' · change the rod now' : ''}${rs.loose && rs.toExit > 0 ? ' · old rod loose (no 3D parts from it)' : ''}`
            : 'Joint has passed the nozzle'
          : 'One rod in the machine';
    $('#fmTrend').innerHTML = tr
      ? `Last ${tr.n} feeds: the wheel measured ${fx(tr.pct, 2)} % ${tr.pct >= 0 ? 'more' : 'less'} than commanded.${Math.abs(tr.pct) > 0.3 && G && G.settings && G.settings[100] ? ` <button class="btn sm" id="fmCal100">Set $100 to ${fx(+G.settings[100] / tr.ratio, 3)}</button>` : ''}`
      : '';
    const inp = [];
    if (FM.connected) {
      inp.push(
        PI.alarm ? `<b class="c err">Driver alarm: ${esc(axList(PI.alarm))}</b>` : 'Drivers OK',
      );
      if (PI.lid >= 0) inp.push(PI.lid ? '<b class="c warn">Lid open</b>' : 'Lid closed');
    }
    if (FC.estopX && G && G.connected)
      inp.push(PI.estop ? '<b class="c err">E-stop pressed</b>' : 'E-stop released');
    $('#fmIn').innerHTML = inp.join(' · ');
    const s = $('#fmSim');
    if (s) s.hidden = !FM.sim;
    const sa = $('#fmSimAlm'),
      sl = $('#fmSimLid');
    if (FM.sim && sa) {
      sa.textContent = FM.sim.alarm ? 'Clear Z alarm' : 'Z driver alarm';
      sl.textContent = FM.sim.lid ? 'Close lid' : 'Open lid';
      $('#fmSimLed').textContent = 'LED ' + ['off', 'on', 'slow', 'fast'][FM.sim.led];
    }
  }
  function cardHTML() {
    return `<h3>Feed monitor <span class="tip" tabindex="0" role="button" aria-label="Help" data-tip="A Raspberry Pi Pico reads the measuring wheel between the roll pairs and the wire sensor at the inlet. The app measures every feed, tops up slips, stops on jams, and pauses for rod changes when rods are pushed through one another.">?</span></h3>
  <div class="row fmst"></div>
  <div class="grid2 adv" style="margin-top:6px"><label class="f">Connect through<select id="fmTr" class="ti"><option value="auto">Same as the bender</option><option value="bridge">USB serial</option><option value="sim">Simulator</option></select></label>
    <label class="f">Port<span class="row" style="flex-wrap:nowrap"><select id="fmPort" class="ti" style="flex:1"></select><button class="btn sm" id="fmRef">Refresh</button></span></label></div>
  <div class="row" style="margin-top:8px"><button class="btn" id="fmConn">Connect</button><label class="chk" style="margin:0"><input type="checkbox" id="fmOn"> Correct the feed length</label></div>
  <div class="fmread" id="fmRead"></div><p class="hint" id="fmIn"></p><p class="hint" id="fmNote"></p><p class="hint" id="fmRod"></p><p class="hint" id="fmTrend"></p>
  <div class="row" id="fmSim" hidden><button class="btn sm" id="fmSimIns2">Insert a new rod (simulator)</button><button class="btn sm" id="fmSimHold">Hold button</button><button class="btn sm" id="fmSimStart">Start button</button><button class="btn sm" id="fmSimAlm">Z driver alarm</button><button class="btn sm" id="fmSimLid">Open lid</button><span class="hint" id="fmSimLed"></span><label class="f" style="flex:1">Slip in the simulator (%)<input id="fmSlip" class="ti" type="number" step="0.5" min="0" max="20"></label></div>
  <details class="adv"><summary>Feed monitor settings</summary><div class="grid2" style="margin-top:6px">
    <label class="f">Counts per mm<input id="fmCpm" class="ti" type="number" step="0.001"></label><label class="f">Tolerance (mm)<input id="fmTol" class="ti" type="number" step="0.01"></label>
    <label class="f">Largest top-up (mm)<input id="fmMax" class="ti" type="number" step="0.1"></label><label class="f">Top-up feed (mm/min)<input id="fmFixF" class="ti" type="number" step="50"></label>
    <label class="f">Sensor to nozzle exit (mm)<input id="fmS2E" class="ti" type="number" step="0.5"></label><label class="f">Sensor to rear rolls + margin (mm)<input id="fmX2" class="ti" type="number" step="0.5"></label>
    <label class="f">Sensor to front rolls (mm)<input id="fmX1" class="ti" type="number" step="0.5"></label><label class="f">Encoder direction<select id="fmInv" class="ti"><option value="">Normal</option><option value="1">Reversed</option></select></label><div class="grid2" style="grid-column:1/-1">
    <label class="f">Wire sensor<select id="fmSen" class="ti"><option value="probe">On the board's probe input (v2.8)</option><option value="pico">On the feed monitor (v2.7)</option></select></label><label class="f">Rod length (mm)<input id="fmRodL" class="ti" type="number" step="10"></label></div>
    <label class="chk"><input type="checkbox" id="fmPush"> Push each rod with the next one (rod change prompts)</label><label class="chk"><input type="checkbox" id="fmEst"> E-stop's second contact is on the X limit input (X in Pn: = pressed)</label><label class="chk"><input type="checkbox" id="fmTail"> Allow 3D parts from the loose end of the old rod (may twist)</label>
    <div class="row"><button class="btn sm" id="fmCalB">Calibrate counts per mm…</button><button class="btn sm" id="fmZero">Zero the count</button></div></details>`;
  }
  function mount() {
    const after = $('#cConn');
    if (!after || $('#cFeed')) return;
    const c = document.createElement('div');
    c.className = 'card';
    c.id = 'cFeed';
    c.innerHTML = cardHTML();
    after.after(c);
    const b = (id, k, num) => {
      const e = $(id);
      if (!e) return;
      if (e.type === 'checkbox') e.checked = !!FC[k];
      else e.value = k === 'invert' ? (FC.invert ? '1' : '') : FC[k];
      e.onchange = () => {
        if (e.type === 'checkbox') FC[k] = e.checked;
        else if (k === 'invert') FC[k] = !!e.value;
        else if (num) {
          const v = +e.value;
          const ok = Number.isFinite(v) && (k === 'rodLen' ? v >= 0 : v > 0);
          FC[k] = ok ? v : FDEF[k];
          e.value = FC[k];
        } else FC[k] = e.value;
        save();
        render();
      };
    };
    b('#fmTr', 'transport');
    b('#fmOn', 'on');
    b('#fmCpm', 'cpm', 1);
    b('#fmTol', 'tol', 1);
    b('#fmMax', 'maxFix', 1);
    b('#fmFixF', 'fixF', 1);
    b('#fmS2E', 'sensorToExit', 1);
    b('#fmX2', 'toX2', 1);
    b('#fmX1', 'toX1', 1);
    b('#fmInv', 'invert');
    b('#fmPush', 'push');
    b('#fmSen', 'sensor');
    b('#fmRodL', 'rodLen', 1);
    b('#fmTail', 'tail3D');
    b('#fmEst', 'estopX');
    $('#fmSlip').value = fx(FC.simSlip * 100, 2);
    $('#fmSlip').onchange = (e) => {
      FC.simSlip = Math.max(0, Math.min(0.2, (+e.target.value || 0) / 100));
      save();
    };
    $('#fmPort').onchange = (e) => {
      FC.port = e.target.value;
      save();
    };
    const refPorts = async () => {
      try {
        const ps = await I().listPorts();
        $('#fmPort').innerHTML =
          ps
            .map(
              (p) =>
                `<option value="${esc(p.p)}"${p.p === FC.port ? ' selected' : ''}>${esc(p.n)}</option>`,
            )
            .join('') || '<option value="">No ports</option>';
        if (!FC.port && ps[1]) {
          FC.port = ps[1].p;
          save();
        }
      } catch (e) {
        msg('Could not list ports: ' + (e.message || e));
      }
    };
    $('#fmRef').onclick = refPorts;
    if (I().bridgeOK()) refPorts();
    $('#fmConn').onclick = () => (FM.connected ? disconnect() : connect());
    $('#fmZero').onclick = () => {
      const C = I();
      if (C && C.partRunning()) return msg('Stop the running program before zeroing.', { pop: 1 });
      write('Z');
      if (FM.sim) FM.sim.c = 0;
      RT.Fs = null;
      RT.joint = null;
      RT.rodStart = 0;
      RT.newRod = false;
      RT.nextTail = null;
    };
    $('#fmSimIns2').onclick = () => {
      if (FM.sim) {
        FM.sim.insert();
        FM.sim.emit();
      }
    };
    $('#fmSimHold').onclick = () => {
      if (FM.sim) FM.sim.press('HOLD');
    };
    $('#fmSimStart').onclick = () => {
      if (FM.sim) FM.sim.press('START');
    };
    $('#fmSimAlm').onclick = () => {
      if (FM.sim) {
        FM.sim.setAlarm(FM.sim.alarm ? 0 : 4);
        render();
      }
    };
    $('#fmSimLid').onclick = () => {
      if (FM.sim) {
        FM.sim.setLid(FM.sim.lid ? 0 : 1);
        render();
      }
    };
    $('#fmCalB').onclick = calibrate;
    c.addEventListener('click', (e) => {
      if (e.target.id === 'fmCal100') {
        const tr = trend(),
          G = I().state;
        if (!tr || !G.settings[100]) return;
        const v = +G.settings[100] / tr.ratio;
        if (!I().send(`$100=${v.toFixed(3)}`)) return;
        FM.hist = [];
        LS.set('wirecam.feed.hist', FM.hist);
        msg(`$100 set to ${v.toFixed(3)} steps/mm`);
        render();
      }
    });
    render();
  }
  /* counts per mm: feed a known length of free wire and measure it by hand */
  async function calibrate() {
    const C = I(),
      G = C.state;
    if (!FM.connected || !G.connected)
      return msg('Connect the bender and the feed monitor first.', { pop: 1 });
    if (G.st !== 'Idle') return msg('The machine must be idle.', { pop: 1 });
    const L = +String(
      (await WBAsk({
        title: 'Calibrate the feed wheel',
        text: 'Feed how many mm of wire? Use free wire you can measure; it is cut off afterwards.',
        input: '300',
        ok: 'Feed it',
      })) || '',
    ).replace(',', '.');
    if (!(L >= 50)) return;
    const c0 = FM.counts;
    if (!C.send(`G91G1X${L}F${FC.fixF * 4}`)) return;
    C.send('G90');
    /* true once the feed has finished; false if the link dropped, alarmed, or the move never ended */
    const wait = () =>
      new Promise((r) => {
        const t0 = Date.now(),
          t = setInterval(() => {
            const lostIt =
              !G.connected || !FM.connected || G.st === 'Alarm' || Date.now() - t0 > 180000;
            if (lostIt) {
              clearInterval(t);
              r(false);
            } else if (
              G.st === 'Idle' &&
              G.lastStatus > t0 + 150 &&
              !G.inflight.length &&
              !G.queue.length
            ) {
              clearInterval(t);
              setTimeout(() => r(true), 300);
            }
          }, 200);
      });
    if (!(await wait()))
      return msg(
        'The calibration feed did not finish (connection lost or alarm). Nothing was changed.',
        {
          pop: 1,
        },
      );
    write('?');
    await new Promise((r) => setTimeout(r, 200));
    const m = +String(
      (await WBAsk({
        title: 'Calibrate the feed wheel',
        text: `Measure how much wire came out of the nozzle (mm). The machine was told ${L} mm.`,
        input: '',
        ok: 'Use it',
      })) || '',
    ).replace(',', '.');
    if (!(m > 0)) return;
    const dc = Math.abs(FM.counts - c0);
    if (dc < 10) return msg('The wheel hardly moved. Check the encoder wiring.', { pop: 1 });
    FC.cpm = +(dc / m).toFixed(4);
    save();
    $('#fmCpm').value = FC.cpm;
    const g100 = G.settings[100] ? (+G.settings[100] * L) / m : null;
    msg(
      `Counts per mm: ${FC.cpm}.` +
        (g100 && Math.abs(m / L - 1) > 0.002
          ? ` The feed itself was ${fx((m / L - 1) * 100, 2)} % off; $100 should be ${g100.toFixed(3)}.`
          : ''),
      { pop: 1 },
    );
    if (
      g100 &&
      Math.abs(m / L - 1) > 0.002 &&
      (await WBAsk({
        title: 'Feed steps per mm',
        text: `Write $100=${g100.toFixed(3)} (was ${G.settings[100]})?`,
        ok: 'Write',
      }))
    )
      C.send(`$100=${g100.toFixed(3)}`);
  }

  /* status hook: keep the pause dialog's "Continue" in step with the sensor */
  window.WBFeedGate = gate;
  window.WBFeedAck = ack;
  window.WBFeedPrb = prb;
  window.WBFeedStatus = () => {
    const G = G0();
    if (G && G.mpos && G.mpos.length) {
      const x = G.mpos[0];
      if (MX.last != null && x > MX.last) MX.sum += x - MX.last;
      MX.last = x;
    }
    if (FC.sensor === 'probe') checkWire();
    estopCheck();
    ledSync();
    if (PZ && PZ.upd) PZ.upd();
    renderSoon();
  };
  window.WBFeedBlock = blockWhy;
  window.WBFeed = {
    simWire() {
      if (FM.sim) FM.sim.follow();
      return FM.sim ? FM.sim.wire === 1 : true;
    },
    wireNow,
    get connected() {
      return FM.connected;
    },
    get counts() {
      return FM.counts;
    },
    get wire() {
      return FM.wire;
    },
    fed,
    rod: rodState,
    connect,
    disconnect,
    FC,
    RT,
    FM,
    PI,
    trend,
    blockWhy,
    /* a read-only copy of the monitor's inputs (the bring-up wizard watches it) */
    inputs() {
      return {
        connected: !!FM.connected,
        stale: stale(),
        ver: FM.ver || '',
        counts: FM.counts,
        estop: !!PI.estop,
        lid: PI.lid,
        alarm: PI.alarm,
      };
    },
    simInsert() {
      if (FM.sim) {
        FM.sim.insert();
        FM.sim.emit();
      }
    },
  };
  const boot = () => {
    if (window.WBControl && WBControl.machine) mount();
    else setTimeout(boot, 200);
  };
  window.addEventListener('pagehide', () => {
    if (FM.link) FM.link.close();
  });
  boot();
})();
