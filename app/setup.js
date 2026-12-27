/* Wire Bender: automatic first setup. One run sets up a freshly built machine:
     1. board: firmware, receive buffer, a backup of the old settings;
     2. settings: every GRBL setting the bender needs is written and read back (steps/mm, speeds, accelerations,
        homing, hard limits off, ...), settings the firmware doesn't have are listed;
     3. inputs: input polarity ($5 limits, $6 probe) worked out from the E-stop and the wire sensor, then each home
        sensor is checked by holding steel in front of it;
     4. directions: each axis jogs a little and you say which way it went ($3 is set from the answers; the feed is
        checked by the feed wheel when it is connected);
     5. homing: the CAD v3 homing procedure (point targets, homing.js) runs once;
     6. zero: jog until the pins straddle the wire and the bend plane is level, then the G54 zero is stored.
   The finished setup (date, firmware, every setting) is kept in wirecam.setup. When a board later reports different
   settings (reflashed, reset to defaults, a new board), the app offers to put the whole setup back in one go. */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  /* shared helpers live in ui.js */
  const { esc, LS, sleep } = window.WBU;
  const fx = (v, d = 3) => window.WBU.fx(v, d);
  const I = () => window.WBControl && WBControl.machine;
  /* the states of the loaded program (grbl-sender.js) */
  const { JOB } = WBGrblSender;
  const msg = (t, o) => (window.WBMsg ? WBMsg(t, o) : console.log(t));

  /* the $ settings this machine expects, their match rule and the jog lines (machine-settings.js, protected) */
  const Settings = window.WBMachineSettings;
  const AX = [
    {
      k: 'X',
      i: 0,
      bit: 1,
      d: 5,
      u: 'mm',
      name: 'Feed',
      want: 'The feed rolls push wire out of the nozzle (toward you).',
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
      want: 'The head turns counter-clockwise, seen from the front (looking at the nozzle).',
    },
  ];
  const STEPS = ['Board', 'Settings', 'Inputs', 'Directions', 'Homing', 'Zero', 'Done'];
  const ST = {
    step: 0,
    log: [],
    busy: false,
    ask: null,
    res: {},
    dir: {},
    sens: {},
    wrote: [],
    skipped: [],
    bad: [],
  };
  const feedCfg = () => window.WBFeed && WBFeed.FC;
  const settings = () => I().state.settings || {};
  const pins = () => String(I().state.pins || '');

  /* ---------- talking to the board ---------- */
  /* after Stop only questions to the board go out: no setting is written and nothing moves */
  const READ_LINES = ['$$', '$I'];
  const STOPPED = 'Stopped.';
  function sendP(l, o = {}) {
    return new Promise((r) => {
      if (ST.cancel && !READ_LINES.includes(l)) throw new Error(STOPPED);
      if (!I().send(l, { quiet: o.quiet !== false, cb: (ok) => r(!!ok) })) r(false);
    });
  }
  async function idle(t = 60000) {
    const G = I().state,
      t0 = Date.now();
    await sleep(250);
    for (;;) {
      if (!G.connected) throw new Error('The board was disconnected.');
      if (
        (G.st === 'Idle' || G.st === 'Alarm') &&
        !G.inflight.length &&
        !G.queue.length &&
        Date.now() - G.lastStatus < 500
      )
        return G.st;
      if (Date.now() - t0 > t) throw new Error('The machine did not finish in time.');
      await sleep(120);
    }
  }
  async function fresh() {
    const G = I().state,
      t = Date.now();
    while (Date.now() - t < 1500) {
      if (G.lastStatus > t + 50) break;
      await sleep(60);
    }
    return pins();
  }
  async function readAll() {
    const G = I().state;
    I().forgetSettings();
    await sendP('$$');
    let n = -1;
    for (let k = 0; k < 30; k++) {
      await sleep(150);
      const m = Object.keys(G.settings).length;
      if (m && m === n) break;
      n = m;
    }
    return G.settings;
  }
  async function readInfo() {
    const G = I().state;
    G.ver = G.ver || '';
    await sendP('$I');
    for (let k = 0; k < 15 && !G.ver; k++) await sleep(100);
    return { ver: G.ver, opt: G.opt };
  }
  const same = Settings.same;
  function log(t, k) {
    ST.log.push({ t, k: k || '', at: Date.now() });
    if (ST.log.length > 200) ST.log.shift();
    render();
  }

  /* ---------- the full list of settings to write ---------- */
  function targets(first) {
    /* BASE, then Control's list, then the status report's position bit; only what the board lacks */
    return Settings.toWrite(I().expected ? I().expected() : [], settings(), first);
  }

  async function writeList(list) {
    const G = I().state,
      S = settings();
    ST.wrote = [];
    ST.skipped = [];
    ST.bad = [];
    if (G.st === 'Alarm') {
      log('Unlock ($X) so settings can be written.');
      await sendP('$X');
      await idle(5000).catch(() => {
        /* still in alarm: the board refuses the next command, which is reported */
      });
    }
    for (const o of list) {
      if (ST.cancel) break;
      if (S[o.k] == null && Object.keys(S).length > 10) {
        ST.skipped.push(o);
        log(`$${o.k} ${o.l}: not in this firmware, skipped.`, 'warn');
        continue;
      }
      const ok = await sendP(`$${o.k}=${fx(o.v, 4)}`);
      if (ok) {
        ST.wrote.push(o);
        log(`$${o.k}=${fx(o.v, 4)}  ${o.l}${S[o.k] != null ? ` (was ${S[o.k]})` : ''}`);
      } else {
        ST.bad.push(o);
        log(`$${o.k}=${fx(o.v, 4)} was refused.`, 'err');
      }
    }
    await readAll();
    if (ST.cancel) throw new Error(STOPPED);
    const S2 = settings();
    for (const o of ST.wrote) {
      const v = S2[o.k];
      if (Settings.readBackWrong(v, o)) {
        ST.bad.push(o);
        log(`$${o.k} reads back as ${v ?? '—'}, not ${fx(o.v, 4)}.`, 'err');
      }
    }
    return !ST.bad.length;
  }

  /* ---------- questions in the dialog (no browser pop-ups in an artifact) ---------- */
  function ask(text, opts) {
    return new Promise((r) => {
      /* the window is closed: nobody could answer, and the setup would stay busy for ever */
      if (ST.cancel) throw new Error(STOPPED);
      ST.ask = { text, opts, r };
      render();
    });
  }
  function answer(v) {
    const a = ST.ask;
    ST.ask = null;
    render();
    if (a) a.r(v);
  }
  /* wait until a pin letter appears (or disappears) in the status report; the user does something meanwhile */
  async function waitPin(letter, want, ms = 60000, label) {
    const t0 = Date.now();
    ST.wait = { letter, want, label, t0, ms };
    render();
    try {
      while (Date.now() - t0 < ms) {
        if (ST.cancel) return null;
        const p = await fresh();
        if (p.includes(letter) === want) return true;
        await sleep(150);
      }
      return false;
    } finally {
      ST.wait = null;
      render();
    }
  }

  /* ---------- the steps ---------- */
  async function stepBoard() {
    log('Reading the board ($I, $$)…');
    const inf = await readInfo();
    await readAll();
    ST.res.ver = inf.ver;
    /* the settings just read say whether this is Rabbit GRBL: its version line names no firmware */
    const order = Settings.hasHomingOrder({
      settings: settings(),
      ver: inf.ver,
      welcome: I().state.welcome,
    });
    log(
      `Firmware: ${inf.ver || '(no version line)'}${inf.opt ? ` · options ${inf.opt}` : ''}.`,
      order ? '' : 'warn',
    );
    if (order === false)
      log(
        "This doesn't look like Rabbit GRBL: the board lists no homing order settings ($50–$55).",
        'warn',
      );
    else if (order == null)
      log("This doesn't look like Rabbit GRBL: the homing order ($50–$55) may be missing.", 'warn');
    const o = String(inf.opt || '').split(','),
      rx = +o[2];
    const cfg = I().cfg && I().cfg();
    if (rx > 0 && cfg && cfg.rx !== rx - 1) {
      cfg.rx = rx - 1;
      I().saveCfg && I().saveCfg();
      log(`Receive buffer set to ${rx - 1} bytes (the board reports ${rx}).`);
    }
    const S = settings(),
      ks = Object.keys(S);
    if (ks.length) {
      const b = LS.get('wirecam.setup.backups') || [];
      b.unshift({ date: Date.now(), ver: inf.ver, settings: S });
      LS.set('wirecam.setup.backups', b.slice(0, 5));
      ST.res.backup = S;
      log(`Backup of the ${ks.length} current settings kept (Download below).`);
    } else log('The board sent no settings ($$).', 'err');
    return ks.length > 0;
  }
  async function stepSettings(first) {
    const list = targets(first);
    if (!list.length) {
      log('Every setting already matches the bender.', 'ok');
      return true;
    }
    log(`Writing ${list.length} setting${list.length > 1 ? 's' : ''}…`);
    const ok = await writeList(list);
    log(
      ok
        ? `${ST.wrote.length} written and read back${ST.skipped.length ? `, ${ST.skipped.length} not in this firmware` : ''}.`
        : `${ST.bad.length} setting${ST.bad.length > 1 ? 's' : ''} did not stick.`,
      ok ? 'ok' : 'err',
    );
    return ok;
  }
  async function flip(n, label) {
    const S = settings(),
      cur = parseInt(S[n] || '0', 10) || 0,
      v = cur ? 0 : 1;
    const ok = await sendP(`$${n}=${v}`);
    await readAll();
    log(`${label}: $${n} ${cur} → ${v}${ok ? '' : ' (refused)'}.`, ok ? 'warn' : 'err');
    return ok;
  }
  async function stepInputs() {
    /* 1. limit input polarity from the E-stop's second contact on LIM X (or a steel object at the Y sensor) */
    const ex = await ask(
      "Is the E-stop's second contact wired to the board's LIM X input (see the wiring page)?",
      [
        ['yes', 'Yes'],
        ['no', 'No'],
      ],
    );
    if (ex == null) return false;
    const F = feedCfg();
    if (ex === 'yes') {
      if (
        (await ask(
          'Release the E-stop (pull it out), then press Continue. Motor power may stay off until you press Power ON; that is fine.',
          [['go', 'Continue']],
        )) == null
      )
        return false;
      let p = await fresh();
      if (p.includes('X')) {
        log(
          'X limit reads active with the E-stop released: the limit inputs are inverted.',
          'warn',
        );
        await flip(5, 'Limit input polarity');
        p = await fresh();
      }
      if (p.includes('X')) {
        log(
          "X still reads active after flipping $5. Some builds only apply input inversion after a restart: press the board's Reset button (or switch it off and on), reconnect, then Try again. If it stays, check the E-stop wiring (NC2 to LIM X).",
          'err',
        );
        return false;
      }
      log('Now press the E-stop.');
      const pr = await waitPin('X', true, 60000, 'Press the E-stop');
      if (pr == null) return false;
      if (pr) {
        log('E-stop seen on LIM X.', 'ok');
        ST.sens.X = true;
        const rl = await waitPin('X', false, 60000, 'Release the E-stop');
        if (rl == null) return false;
        if (!rl) {
          log('The E-stop still reads pressed.', 'warn');
          return false;
        }
        if (F) {
          F.estopX = true;
          LS.set('wirecam.feed', F);
        }
      } else {
        log('The E-stop press was not seen on LIM X: check the wiring.', 'err');
        return false;
      }
    } else {
      if (F) {
        F.estopX = false;
        LS.set('wirecam.feed', F);
      }
      /* no E-stop on the board: work the polarity out from the Y sensor with steel in front of it */
      if (
        (await ask(
          'Make sure nothing is in front of the Y (pin lift) sensor: its LED is off. If the flag sits on it, hold the bend unit up or skip this check.',
          [
            ['go', 'LED is off'],
            ['skip', 'Skip'],
          ],
        )) === 'skip'
      )
        log('Limit polarity not checked.', 'warn');
      else {
        let p = await fresh();
        if (p.includes('Y')) {
          log('Y reads active with nothing at the sensor: the limit inputs are inverted.', 'warn');
          await flip(5, 'Limit input polarity');
          p = await fresh();
          if (p.includes('Y')) {
            log(
              'Y still reads active after flipping $5: check the sensor wiring or restart the board.',
              'err',
            );
            return false;
          }
        }
      }
    }
    /* 2. each home sensor: hold steel in front of it, the app watches Pn */
    for (const k of ['Y', 'Z', 'A']) {
      const name = {
        Y: 'Y (pin lift, M8 under the nut plate)',
        Z: 'Z (bend disc, M5 in the bend plate)',
        A: 'A (head, M8 at the screw head that turns with it)',
      }[k];
      const now = (await fresh()).includes(k);
      const a = await ask(
        `Sensor ${name}: ${now ? 'it reads active now (its target is in front of it). Move the axis by hand or with the jog buttons until its LED goes off, then' : 'hold a steel screwdriver or spanner in front of it (its LED comes on), then take it away. Or'} press Watch.`,
        [
          ['go', 'Watch'],
          ['skip', 'Skip'],
        ],
      );
      if (a == null) return false;
      if (a === 'skip') {
        log(`Sensor ${k}: skipped.`, 'warn');
        continue;
      }
      const on = now ? true : await waitPin(k, true, 45000, `Steel in front of the ${k} sensor`);
      if (on == null) return false;
      const off = on
        ? await waitPin(k, false, 45000, `Take the steel away from the ${k} sensor`)
        : false;
      if (off == null) return false;
      ST.sens[k] = !!(on && off);
      log(
        on && off
          ? `Sensor ${k} works.`
          : `Sensor ${k} did not switch: check its wiring (BK to the input, BN +12 V, BU 0 V) and the gap.`,
        on && off ? 'ok' : 'err',
      );
    }
    /* 3. probe input polarity from the wire sensor */
    const w = await ask(
      'Wire sensor (probe input): take any wire out of the inlet sensor, then press Continue.',
      [
        ['go', 'Continue'],
        ['skip', 'Skip'],
      ],
    );
    if (w == null) return false;
    if (w === 'go') {
      let p = await fresh();
      if (p.includes('P')) {
        log('The probe reads "wire present" with no wire: the probe input is inverted.', 'warn');
        await flip(6, 'Probe input polarity');
        p = await fresh();
      }
      if (p.includes('P'))
        log("The probe still reads wire present: check the wire sensor's wiring.", 'err');
      else {
        const ins = await waitPin('P', true, 60000, 'Push a piece of wire into the inlet sensor');
        if (ins == null) return false;
        ST.sens.P = !!ins;
        log(
          ins ? 'Wire sensor works.' : 'Wire was not seen: check the sensor gap and wiring.',
          ins ? 'ok' : 'err',
        );
      }
    }
    return !['Y', 'Z', 'A'].some((k) => ST.sens[k] === false);
  }
  async function testAxisDir(a) {
    if (a.k === 'X' && window.WBFeed && WBFeed.connected) {
      const wq = await ask(
        'Feed direction: is there wire between the rolls (it will move 5 mm)? The feed wheel tells the direction.',
        [
          ['go', 'Yes, feed 5 mm'],
          ['ask', "No wire: I'll watch instead"],
        ],
      );
      if (wq == null) return null;
      if (wq === 'go') {
        const f0 = WBFeed.fed();
        if (!(await sendP(Settings.jogLine('X', 5)))) return null;
        await idle();
        await sleep(300);
        const df = WBFeed.fed() - f0;
        log(`Feed wheel: ${fx(df, 1)} mm.`);
        return df > 2 ? 'ok' : df < -2 ? 'rev' : 'none';
      }
    }
    const go = await ask(
      `${a.k} · ${a.name}: the app moves it ${a.k}+${a.d}${a.u === '°' ? '°' : ' mm'}. ${a.k === 'X' ? 'Take the wire out first, or 5 mm is fed. ' : ''}Watch it, then say what you saw.`,
      [['go', 'Move it']],
    );
    if (go == null || !(await sendP(Settings.jogLine(a.k, a.d)))) return null;
    await idle();
    const r = await ask(`${a.k} · ${a.name}: did it move like this? ${a.want}`, [
      ['ok', 'Yes'],
      ['rev', 'The other way'],
      ['none', "It didn't move"],
    ]);
    if (r == null) return null;
    if (r !== 'none' && a.k !== 'X' && (await sendP(Settings.jogLine(a.k, -a.d)))) await idle();
    return r;
  }
  async function stepDirections() {
    const G = I().state;
    if (G.st === 'Alarm') {
      await sendP('$X');
      await idle(5000).catch(() => {
        /* still in alarm: the board refuses the next command, which is reported */
      });
    }
    let mask = parseInt(settings()[3] || '0', 10) || 0;
    const start = mask;
    for (const a of AX) {
      const r = await testAxisDir(a);
      if (r == null) return false;
      ST.dir[a.k] = r;
      if (r === 'rev') mask ^= a.bit;
      log(
        `${a.k} ${a.name}: ${r === 'ok' ? 'right way' : r === 'rev' ? 'reversed, will be flipped' : 'did not move: check the driver, its power and $' + (100 + a.i)}.`,
        r === 'ok' ? 'ok' : r === 'rev' ? 'warn' : 'err',
      );
    }
    if (mask !== start) {
      const ok = await sendP(`$3=${mask}`);
      await readAll();
      const got = parseInt(settings()[3] || '', 10);
      const saved = ok && got === mask;
      log(
        `$3 (direction invert) ${start} → ${mask}${saved ? '' : ' refused or not kept'}.`,
        saved ? 'ok' : 'err',
      );
      if (!saved) return false;
    }
    return !AX.some((a) => ST.dir[a.k] === 'none');
  }
  async function stepHoming() {
    const S = settings();
    if (S[22] === '0') {
      log('Homing is off ($22=0): the settings step should have turned it on.', 'err');
      return false;
    }
    const go = await ask(
      'Homing: the app lowers the pins onto the Y target, finds the Z and A screw heads with short jogs, then runs $H (Y, then Z, then A). Keep a hand on the E-stop.',
      [
        ['go', 'Home now'],
        ['skip', 'Skip'],
      ],
    );
    if (go == null) return false;
    if (go === 'skip') {
      log('Homing skipped.', 'warn');
      return true;
    }
    const G = I().state;
    /* directions, homing and steps settings may just have been rewritten: an earlier homing no longer
       counts, and a homing that is refused now (lid, alarm, busy) must not pass as "Homed" */
    I().forgetHome();
    await (I().home ? I().home() : window.WBHome && WBHome());
    /* homing has finished or was refused by now; allow a few status reports to settle */
    const t0 = Date.now();
    while (Date.now() - t0 < 3000 && !(G.homed && G.st === 'Idle') && G.st !== 'Alarm')
      await sleep(200);
    if (G.homed && G.st === 'Idle') {
      log('Homed.', 'ok');
      ST.res.homed = true;
      return true;
    }
    log('Homing did not finish: see the status line and the console.', 'err');
    return false;
  }
  async function stepZero() {
    const a = await ask(
      'Zero: jog until the two pins straddle the wire (disc at 0) and the bend plane is level (head at 0), with the pins down. Use the buttons below, then store the zero.',
      [
        ['store', 'Store the zero here'],
        ['skip', 'Keep the current zero'],
      ],
    );
    if (a == null) return false;
    if (a === 'skip') {
      log('G54 zero kept.');
      return true;
    }
    const ok = await sendP('G10 L20 P1 Y0 Z0 A0');
    if (ok) I().recordZero();
    log(
      ok ? 'G54 zero stored: Y0 Z0 A0 at this position.' : 'The zero was refused.',
      ok ? 'ok' : 'err',
    );
    return ok;
  }
  async function stepDone() {
    await readAll();
    const S = settings(),
      snap = {
        date: Date.now(),
        ver: ST.res.ver || I().state.ver,
        settings: S,
        sens: ST.sens,
        dir: ST.dir,
      };
    LS.set('wirecam.setup', snap);
    log(
      `Setup saved (${Object.keys(S).length} settings). If the board ever loses them, the app offers to put them back.`,
      'ok',
    );
    return true;
  }

  const RUN = [
    stepBoard,
    () => stepSettings(true),
    stepInputs,
    stepDirections,
    stepHoming,
    stepZero,
    stepDone,
  ];
  async function run(from = 0) {
    if (ST.busy) return;
    const G = I() && I().state;
    if (!G || !G.connected) {
      msg('Connect the bender first (Control › Connection).', { pop: 1 });
      return;
    }
    if (G.job && (G.job.state === JOB.RUN || G.job.state === JOB.PAUSED)) {
      msg('A program is running.', { pop: 1 });
      return;
    }
    ST.busy = true;
    ST.cancel = false;
    try {
      for (let s = from; s < RUN.length; s++) {
        ST.step = s;
        render();
        let ok = false;
        try {
          ok = await RUN[s]();
        } catch (e) {
          if (!ST.cancel) log(String(e.message || e), 'err');
        }
        if (ST.cancel) {
          log(STOPPED, 'warn');
          break;
        }
        if (!ok) {
          const n = await ask(
            `${STEPS[s]} has a problem (see the log). Fix it, then try this step again, or go on.`,
            [
              ['again', 'Try again'],
              ['next', 'Go on'],
              ['stop', 'Stop'],
            ],
          );
          if (n === 'again') {
            s--;
            continue;
          }
          if (n !== 'next') break;
        }
      }
    } finally {
      ST.busy = false;
      ST.ask = null;
      render();
    }
  }

  /* ---------- dialog ---------- */
  function open() {
    let ov = $('#suOv');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'suOv';
      ov.className = 'srchov';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');
      ov.setAttribute('aria-labelledby', 'suT');
      document.body.appendChild(ov);
      ov.addEventListener('click', click);
    }
    ov.hidden = false;
    render();
  }
  function close() {
    if (ST.busy) {
      ST.cancel = true;
      if (ST.ask) answer(null);
      const C = I(),
        G = C && C.state;
      if (G && G.connected) {
        const { RT } = WBGrblSender;
        if (G.st === 'Home') C.realtime(RT.SOFT_RESET);
        else if (G.st === 'Jog') C.realtime(RT.JOG_CANCEL);
        else if (G.st === 'Run') C.realtime(RT.FEED_HOLD);
      }
    }
    const ov = $('#suOv');
    if (ov) ov.hidden = true;
  }
  function render() {
    const ov = $('#suOv');
    if (!ov || ov.hidden) return;
    const G = I() && I().state,
      snap = LS.get('wirecam.setup');
    const jog =
      ST.step === 5 && ST.ask
        ? `<div class="sujog">${[
            ['Z', -1],
            ['Z', -0.1],
            ['Z', 0.1],
            ['Z', 1],
            ['A', -1],
            ['A', -0.1],
            ['A', 0.1],
            ['A', 1],
          ]
            .map(
              ([k, d]) =>
                `<button class="btn sm" data-sj="${k}${d}">${k} ${d > 0 ? '+' : ''}${d}°</button>`,
            )
            .join('')}</div>`
        : '';
    ov.innerHTML = `<div class="srchbox subox"><div class="mhead"><h3 id="suT">Automatic first setup</h3><button class="btn" id="suX">${ST.busy ? 'Stop' : 'Close'}</button></div>
    <div class="cwsteps">${STEPS.map((s, i) => `<span class="${i === ST.step && ST.busy ? 'on' : i < ST.step || (!ST.busy && ST.step === STEPS.length - 1 && i <= ST.step) ? 'done' : ''}">${i + 1}. ${s}</span>`).join('')}</div>
    ${
      !ST.busy && !ST.log.length
        ? `<p>This sets up the freshly built bender in one go: it reads the board, writes every GRBL setting the machine needs and checks them, works out the input polarity from the E-stop and the wire sensor, checks each home sensor, tests the axis directions, homes once and stores the zero. It only asks where it needs your eyes or hands.</p>
      <p class="hint">${G && G.connected ? `Connected: ${esc(G.ver || 'board')}.` : 'Connect the bender first (Connection card).'} Keep a hand on the E-stop. ${snap ? `Last setup: ${new Date(snap.date).toLocaleString()}.` : ''}</p>
      <div class="row"><button class="btn pri" id="suGo"${G && G.connected ? '' : ' disabled'}>Start</button>${snap ? '<button class="btn" id="suRestore">Put the saved setup back</button>' : ''}<button class="btn" id="suManual">Manual setup…</button></div>`
        : ''
    }
    ${ST.ask ? `<div class="suask"><p>${esc(ST.ask.text)}</p>${jog}<div class="row">${ST.ask.opts.map(([v, l], i) => `<button class="btn${i ? '' : ' pri'}" data-sa="${esc(v)}">${esc(l)}</button>`).join('')}</div></div>` : ''}
    ${ST.wait ? `<div class="suask"><p><b>${esc(ST.wait.label)}</b>…</p><p class="hint">Watching the board's inputs (now: <span class="mono">${esc(pins() || 'none')}</span>). ${Math.max(0, Math.round((ST.wait.ms - (Date.now() - ST.wait.t0)) / 1000))} s left.</p></div>` : ''}
    ${ST.log.length ? `<ol class="sulog">${ST.log.map((l) => `<li class="${l.k}">${esc(l.t)}</li>`).join('')}</ol>` : ''}
    ${!ST.busy && ST.log.length ? `<div class="row"><button class="btn" id="suAgain">Run again</button>${ST.res.backup ? '<button class="btn" id="suDl">Download the old settings</button>' : ''}<button class="btn" id="suTests">Machine tests (steps/mm)…</button></div>` : ''}</div>`;
    const lg = ov.querySelector('.sulog');
    if (lg) lg.scrollTop = lg.scrollHeight;
  }
  setInterval(() => {
    if (ST.wait) render();
  }, 1000);
  async function click(e) {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.id === 'suX') return close();
    if (t.id === 'suGo' || t.id === 'suAgain') {
      ST.log = [];
      ST.res = {};
      ST.dir = {};
      ST.sens = {};
      run(0);
      return;
    }
    if (t.id === 'suManual') {
      close();
      I().openSetup && I().openSetup();
      return;
    }
    if (t.id === 'suRestore') {
      restore();
      return;
    }
    if (t.id === 'suTests') {
      close();
      window.WBTests && WBTests.open();
      return;
    }
    if (t.id === 'suDl') {
      const S = ST.res.backup || {},
        ks = Object.keys(S)
          .map(Number)
          .sort((a, b) => a - b),
        txt =
          `; GRBL settings before the automatic setup, ${new Date().toISOString()}\n` +
          ks.map((k) => `$${k}=${S[k]}`).join('\n') +
          '\n';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain' }));
      a.download = 'grbl_settings_before_setup.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      return;
    }
    if (t.dataset.sa != null) {
      answer(t.dataset.sa);
      return;
    }
    if (t.dataset.sj) {
      const k = t.dataset.sj[0],
        d = +t.dataset.sj.slice(1);
      await sendP(`$J=G91G21${k}${d}F600`);
      return;
    }
  }

  /* ---------- putting a saved setup back (board reflashed, reset or replaced) ---------- */
  async function restore() {
    const snap = LS.get('wirecam.setup');
    if (!snap || !snap.settings) return msg('No saved setup.', { pop: 1 });
    const G = I() && I().state;
    if (!G || !G.connected) return msg('Connect the bender first.', { pop: 1 });
    if (G.job && (G.job.state === WBGrblSender.JOB.RUN || G.job.state === WBGrblSender.JOB.PAUSED))
      return msg('Stop the running program first.', { pop: 1 });
    open();
    if (ST.busy) return;
    ST.busy = true;
    ST.cancel = false;
    ST.log = [];
    ST.step = 1;
    try {
      await readAll();
      const S = settings(),
        list = Object.entries(snap.settings)
          .filter(([k, v]) => S[k] == null || !same(S[k], v))
          .map(([k, v]) => ({ k: +k, l: 'saved value', v: +v, t: Settings.KIND.EQUAL }));
      if (!list.length) {
        log('The board already has the saved setup.', 'ok');
      } else {
        log(
          `Putting ${list.length} setting${list.length > 1 ? 's' : ''} back from the setup of ${new Date(snap.date).toLocaleDateString()}…`,
        );
        const ok = await writeList(list);
        log(
          ok
            ? 'Setup restored. Home the machine before bending.'
            : 'Some settings did not stick (see above).',
          ok ? 'ok' : 'err',
        );
      }
    } catch (e) {
      log(String(e.message || e), 'err');
    } finally {
      ST.busy = false;
      ST.step = STEPS.length - 1;
      render();
    }
  }
  /* on connect: board settings that don't match the saved setup (several of them) → offer to put it back */
  let lastConn = false,
    checked = false;
  /* a board with no saved setup: offer the first setup in the Connection card (a toast would cover dialogs) */
  function newMachineNote(G) {
    let n = $('#cNewMachine');
    const show = !!G.connected && !LS.get('wirecam.setup') && !LS.get('wirecam.setup.offered');
    if (!n) {
      const anchor = $('#cNote');
      if (!anchor || !show) return;
      n = document.createElement('div');
      n.id = 'cNewMachine';
      n.className = 'warnbox';
      n.setAttribute('role', 'status');
      n.innerHTML =
        '<p>New machine? The automatic first setup writes the GRBL settings and checks the inputs, directions and homing.</p><span class="row"><button class="btn sm pri" data-nm="start">Start setup</button><button class="btn sm" data-nm="later">Not now</button></span>';
      n.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.nm === 'later') {
          LS.set('wirecam.setup.offered', 1);
          n.hidden = true;
        } else open();
      };
      anchor.parentNode.insertBefore(n, anchor.nextSibling);
    }
    n.hidden = !show;
  }
  setInterval(() => {
    const G = I() && I().state;
    if (!G) return;
    newMachineNote(G);
    if (G.connected && !lastConn) {
      checked = false;
    }
    lastConn = G.connected;
    if (!G.connected || checked || ST.busy) return;
    const S = G.settings || {};
    if (Object.keys(S).length < 20) return;
    checked = true;
    const snap = LS.get('wirecam.setup');
    if (!snap) return;
    const diff = Object.entries(snap.settings).filter(([k, v]) => S[k] != null && !same(S[k], v));
    if (diff.length >= 3)
      msg(
        `The board's settings differ from your saved machine setup in ${diff.length} places (reflashed or reset?).`,
        { label: 'Put the setup back', fn: restore },
      );
  }, 1000);

  /* when the first setup last finished (ms), 0 = never */
  const savedAt = () => {
    const snap = LS.get('wirecam.setup');
    return snap && +snap.date > 0 ? +snap.date : 0;
  };
  window.WBSetup = { open, run, restore, savedAt, ST };
  /* a button beside "Machine setup…" in Control */
  const boot = () => {
    const b0 = $('#cSetup');
    if (!b0 || !I()) {
      setTimeout(boot, 300);
      return;
    }
    if ($('#cAuto')) return;
    const b = document.createElement('button');
    b.className = 'btn pri';
    b.id = 'cAuto';
    b.textContent = 'Automatic first setup…';
    b.title = 'Writes every GRBL setting, checks inputs, directions and homing';
    b0.parentNode.insertBefore(b, b0);
    b.onclick = open;
  };
  boot();
})();
