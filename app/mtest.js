/* Wire Bender: machine tests. Guided moves with measurements you take by hand (or with the feed wheel), which
   fit steps/mm, show backlash, check homing repeatability and find a safe top speed per axis, then write the
   GRBL settings ($100-$103, $110-$113) after you confirm. Results are kept in wirecam.mtest. */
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
  const AX = [
    {
      k: 'X',
      i: 0,
      u: 'mm',
      name: 'Feed',
      dist: 200,
      what: 'wire out of the nozzle (free wire you can measure; it is cut off afterwards)',
    },
    {
      k: 'Y',
      i: 1,
      u: 'mm',
      name: 'Pin lift',
      dist: 10,
      what: 'how far the pins rose (calipers at a pin: the arm tilts, so other places on it move less)',
    },
    {
      k: 'Z',
      i: 2,
      u: '°',
      name: 'Bend disc',
      dist: 90,
      what: 'how far the disc really turned (mark the disc and the head; 90 is a quarter turn)',
    },
    {
      k: 'A',
      i: 3,
      u: '°',
      name: 'Head rotation',
      /* half a turn: from A0 it stays inside the ±180° cable sweep (rotLimit) */
      dist: 180,
      what: 'how far the head really turned (mark the quill and the housing; 180 is half a turn)',
    },
  ];
  const fin = (v) => typeof v === 'number' && Number.isFinite(v);
  function cleanEntry(o, fields) {
    if (!o || typeof o !== 'object') return null;
    const clean = { t: fin(o.t) ? o.t : 0 };
    for (const f of fields) if (fin(o[f])) clean[f] = o[f];
    return clean;
  }
  function cleanMtest(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    for (const k of ['Z', 'A']) {
      const o = raw['lash' + k];
      if (o && typeof o === 'object' && fin(o.v) && o.v >= 0)
        out['lash' + k] = cleanEntry(o, ['v']);
    }
    const h = raw.home;
    if (h && typeof h === 'object' && fin(h.spread) && fin(h.n))
      out.home = { spread: h.spread, n: Math.max(0, Math.round(h.n)), t: fin(h.t) ? h.t : 0 };
    const fields = ['pass', 'rec', 'd', 'm', 'v', 'old'];
    for (const a of AX)
      for (const p of ['steps', 'speed']) {
        const c = cleanEntry(raw[p + a.k], fields);
        if (c) out[p + a.k] = c;
      }
    return out;
  }
  const RES = cleanMtest(LS.get('wirecam.mtest'));
  const keep = () => LS.set('wirecam.mtest', RES);

  /* wait for the machine to finish everything sent so far */
  async function idle(t = 120000) {
    try {
      await idle0(t);
    } finally {
      BUSY = false;
    }
  }
  async function idle0(t) {
    const G = I().state,
      t0 = Date.now();
    await sleep(250);
    for (;;) {
      if (!G.connected) throw new Error('Disconnected.');
      if (G.st === 'Alarm') throw new Error('The machine went into alarm.');
      if (
        G.st === 'Idle' &&
        !G.inflight.length &&
        !G.queue.length &&
        G.lastStatus > t0 + 150 &&
        Date.now() - G.lastStatus < 400
      )
        return;
      if (Date.now() - t0 > t) throw new Error('The machine did not finish in time.');
      await sleep(120);
    }
  }
  /* one test move at a time: set when moves are sent, cleared when idle() has seen them finish */
  let BUSY = false;
  function sendAll(lines) {
    const C = I();
    BUSY = true;
    for (const l of lines) C.send(l, { quiet: true });
  }
  /* send one line and wait for GRBL's answer: false when it was refused, dropped or not sent */
  const sendLine = (line, opt = {}) =>
    new Promise((resolve) => {
      if (!I().send(line, { ...opt, cb: (ok) => resolve(!!ok) })) resolve(false);
    });
  function ready() {
    const G = I() && I().state;
    if (BUSY || SP) {
      msg('A test move is still running.', { pop: 1 });
      return false;
    }
    if (!G || !G.connected) {
      msg('Connect the bender first.', { pop: 1 });
      return false;
    }
    if (G.job && (G.job.state === JOB.RUN || G.job.state === JOB.PAUSED)) {
      msg('A program is running.', { pop: 1 });
      return false;
    }
    if (G.st !== 'Idle') {
      msg(`The machine is ${G.st}. It must be idle (home or unlock first).`, { pop: 1 });
      return false;
    }
    return true;
  }
  const setv = (n) => {
    const G = I().state;
    return G.settings && G.settings[n] != null ? +G.settings[n] : null;
  };
  async function write(pairs) {
    const G = I().state;
    const txt = pairs.map(([n, v]) => `$${n}=${fx(v, 3)} (was ${G.settings[n] ?? '?'})`).join('\n');
    if (
      !(await WBAsk({
        title: 'Write GRBL settings',
        text: 'Write these settings to the board?\n\n' + txt,
        ok: 'Write',
      }))
    )
      return false;
    try {
      await idle();
    } catch (e) {
      msg(e.message, { pop: 1 });
      return false;
    }
    const written = [];
    for (const [k, value] of pairs) {
      const v = fx(value, 3);
      const ok = await sendLine(`$${k}=${v}`);
      written.push({ k, v, ok });
      if (ok) {
        const note = LS.get('wirecam.mtest.rate');
        if (note && note.n === k) LS.set('wirecam.mtest.rate', null);
      }
    }
    /* what counts is what the board holds now, so read it back: GRBL answers $$ after the last setting */
    I().forgetSettings();
    await sendLine('$$', { quiet: true });
    const wrong = WBMachineSettings.writeProblems(written, I().state.settings);
    if (wrong.length) {
      msg('Settings not written. ' + wrong.join(' '), { pop: 1 });
      return false;
    }
    msg('Settings written and read back.');
    return true;
  }

  /* ---------- 1. steps per mm / per degree ---------- */
  const lastStep = {};
  async function runSteps(a) {
    if (!ready()) return;
    const dist = +$('#mtD' + a.k).value || a.dist;
    if (a.k === 'X' && !(dist > 0)) return msg('Feed test distance must be positive.', { pop: 1 });
    if (
      a.k === 'X' &&
      !(await WBAsk({
        title: 'Feed test',
        text: `The feed moves ${dist} mm forward. Is there free wire in the machine, and is the bending area clear?`,
        ok: 'Go',
      }))
    )
      return;
    if (!fits(a.k, dist)) return;
    lastStep[a.k] = dist;
    const f0 = window.WBFeed && WBFeed.connected ? WBFeed.fed() : null;
    sendAll(['G91', `G1${a.k}${dist}F${a.k === 'Y' ? 300 : a.k === 'X' ? 1500 : 1800}`, 'G90']);
    try {
      await idle();
    } catch (e) {
      return msg(e.message, { pop: 1 });
    }
    const inp = $('#mtM' + a.k);
    if (f0 != null && a.k === 'X') {
      await sleep(300);
      inp.value = fx(WBFeed.fed() - f0, 2);
      $('#mtN' + a.k).textContent = 'Measured by the feed wheel (check its counts per mm first).';
    } else {
      inp.focus();
      $('#mtN' + a.k).textContent = `Now measure ${a.what} and type it in.`;
    }
    if (a.k !== 'X') {
      $('#mtB' + a.k).hidden = false;
    }
    renderSteps();
  }
  /* soft and hard limits are off: a test move must stay inside the pin lift (0 = down), the disc's ±155° and the
     head's cable sweep (rotLimit), in work coordinates like the jog bounds, and Y, Z and A need a homed machine
     for that (WBOperator.testMoveRefusal decides) */
  function fits(k, d) {
    const G = I().state,
      i = { X: 0, Y: 1, Z: 2, A: 3 }[k],
      pos = (G.mpos[i] ?? NaN) - (G.wco[i] || 0),
      P = (window.WBProgram && WBProgram.profile && WBProgram.profile()) || {},
      limits = {
        lift: +P.lift,
        zTravel: Math.min(Math.abs(+P.zMin || 155), Math.abs(+P.zMax || 155)),
        rotLimit: +P.rotLimit,
      },
      why = WBOperator.testMoveRefusal({ axis: k, pos, delta: d, homed: !!G.homed, limits });
    if (why) msg(why, { pop: 1 });
    return !why;
  }
  function renderSteps() {
    for (const a of AX) {
      const m = +String($('#mtM' + a.k).value).replace(',', '.'),
        d = +$('#mtD' + a.k).value || a.dist,
        old = setv(100 + a.i),
        o = $('#mtO' + a.k);
      if (!(m > 0) || !old) {
        o.textContent = '';
        $('#mtW' + a.k).disabled = true;
        continue;
      }
      const nv = (old * d) / m,
        err = (m / d - 1) * 100;
      o.innerHTML = `${fx(err, 2)} % ${err >= 0 ? 'too far' : 'too short'} → $${100 + a.i} ${fx(old, 3)} → <b>${fx(nv, 3)}</b>`;
      $('#mtW' + a.k).disabled = Math.abs(err) < 0.05;
      $('#mtW' + a.k).dataset.v = nv;
    }
  }
  async function backSteps(a) {
    if (!ready()) return;
    const d = lastStep[a.k] != null ? lastStep[a.k] : +$('#mtD' + a.k).value || a.dist;
    if (!fits(a.k, -d)) return;
    sendAll(['G91', `G1${a.k}${-d}F${a.k === 'Y' ? 300 : 1800}`, 'G90']);
    try {
      await idle();
    } catch (e) {
      msg(e.message, { pop: 1 });
    }
    $('#mtB' + a.k).hidden = true;
  }

  /* ---------- 2. backlash: come to the same angle from both sides ---------- */
  async function runLash(k) {
    if (!ready()) return;
    const step = 10,
      F = 1200;
    if (!fits(k, step) || !fits(k, -step)) return;
    const G = I().state,
      p = (G.mpos[k === 'Z' ? 2 : 3] || 0) - (G.wco[k === 'Z' ? 2 : 3] || 0);
    sendAll(['G90', `G1${k}${fx(p + step)}F${F}`, `G1${k}${fx(p)}F${F}`]);
    try {
      await idle();
    } catch (e) {
      return msg(e.message, { pop: 1 });
    }
    await WBAsk({
      title: 'Backlash, step 1 of 2',
      text: `The ${k === 'Z' ? 'disc' : 'head'} came to its position from the + side. Zero your dial indicator (or note the angle gauge), then press OK.`,
      cancel: '',
    });
    sendAll([`G1${k}${fx(p - step)}F${F}`, `G1${k}${fx(p)}F${F}`]);
    try {
      await idle();
    } catch (e) {
      return msg(e.message, { pop: 1 });
    }
    $('#mtL' + k).focus();
    $('#mtLN' + k).textContent =
      'Step 2 of 2: it came back from the − side. Type the difference you read (degrees; at the pin circle 1 mm ≈ ' +
      fx(180 / Math.PI / 25, 2) +
      '°).';
  }
  function renderLash() {
    for (const k of ['Z', 'A']) {
      const v = +String($('#mtL' + k).value).replace(',', '.'),
        o = $('#mtLO' + k);
      if (!(v >= 0) || $('#mtL' + k).value === '') {
        o.textContent = '';
        continue;
      }
      RES['lash' + k] = { v, t: Date.now() };
      keep();
      o.innerHTML =
        v <= 0.1
          ? '<span class="c ok">Fine.</span>'
          : v <= 0.3
            ? '<span class="c warn">Noticeable.</span> ' +
              (k === 'Z'
                ? 'The springback calibration absorbs it for bends made in one direction.'
                : 'Head angles can be off by this much; check the rotary stage mounting and the motor coupling.')
            : '<span class="c err">Large.</span> ' +
              (k === 'Z'
                ? 'Check the disc shaft key, the gearbox output and the coupling.'
                : 'Check the rotary stage bolts, the motor coupling and the backlash of the stage itself.');
    }
  }

  /* ---------- 3. homing repeatability ---------- */
  function parseHomeRef(ref) {
    const targets = {};
    for (const w of ref.toUpperCase().split(/\s+/)) {
      const m = /^([YZA])(-?\d+(?:\.\d+)?)$/.exec(w);
      if (!m || targets[m[1]] != null) return null;
      targets[m[1]] = +m[2];
    }
    return targets;
  }
  function checkHomeRef(refTargets, G) {
    const P = (window.WBProgram && WBProgram.profile && WBProgram.profile()) || {};
    const limits = {
      lift: +P.lift,
      zTravel: Math.min(Math.abs(+P.zMin || 155), Math.abs(+P.zMax || 155)),
      rotLimit: +P.rotLimit,
    };
    for (const [k, target] of Object.entries(refTargets)) {
      const idx = { Y: 1, Z: 2, A: 3 }[k];
      const pos = (G.mpos[idx] ?? 0) - (G.wco[idx] || 0);
      const why = WBOperator.testMoveRefusal({
        axis: k,
        pos,
        delta: target - pos,
        homed: !!G.homed,
        limits,
      });
      if (why) return why;
    }
    return '';
  }
  async function runHome() {
    if (!ready()) return;
    const G = I().state;
    if (G.settings[22] !== '1') return msg('Homing is off on the board ($22=0).', { pop: 1 });
    const n = +$('#mtHN').value || 5,
      ref = $('#mtHRef').value.trim() || 'Y5 Z0 A0';
    const refTargets = parseHomeRef(ref);
    if (!refTargets)
      return msg('Reference position may only contain Y, Z and A numbers (e.g. Y5 Z0 A0).', {
        pop: 1,
      });
    const cleanRef = Object.entries(refTargets)
      .map(([k, v]) => `${k}${v}`)
      .join(' ');
    const list = $('#mtHL'),
      vals = []; /* kept as numbers: the list text is rewritten by the German interface */
    list.innerHTML = '';
    for (let i = 0; i < n; i++) {
      /* the full homing (target search, then $H): a bare $H only finds a point target from just past it */
      I().forgetHome();
      await window.WBHome();
      if (!(G.homed && G.st === 'Idle')) return msg('Homing did not finish.', { pop: 1 });
      const why = checkHomeRef(refTargets, G);
      if (why) return msg(why, { pop: 1 });
      sendAll(['G90', 'G1 ' + cleanRef + ' F1500']);
      try {
        await idle();
      } catch (e) {
        return msg(e.message, { pop: 1 });
      }
      const v = await WBAsk({
        title: `Homing ${i + 1} of ${n}`,
        text: 'Read your dial indicator (or the mark) at the reference position and type the reading.',
        input: '',
        ok: i + 1 < n ? 'Next homing' : 'Done',
        cancel: 'Stop',
      });
      if (v === null) break;
      const x = +String(v).replace(',', '.');
      if (String(v).trim() && isFinite(x)) {
        vals.push(x);
        list.insertAdjacentHTML('beforeend', `<li>${fx(x, 3)}</li>`);
      }
    }
    if (vals.length < 2) return;
    const spread = Math.max(...vals) - Math.min(...vals);
    RES.home = { spread, n: vals.length, t: Date.now() };
    keep();
    $('#mtHO').innerHTML =
      `Spread ${fx(spread, 3)} over ${vals.length} homings: ` +
      (spread <= 0.02
        ? '<span class="c ok">very good.</span>'
        : spread <= 0.05
          ? '<span class="c ok">good.</span>'
          : spread <= 0.15
            ? '<span class="c warn">usable; check the switch mounting and lower $24 (homing feed).</span>'
            : '<span class="c err">poor; check the switches, their wiring and $24/$25.</span>');
  }

  /* ---------- 4. top speed per axis ---------- */
  let SP = null;
  /* how far each speed test moves (Y, Z and A swing forward and back, inside their travel) */
  const SPEED_SWING = { X: 50, Y: 8, Z: 120, A: 180 };
  async function runSpeed() {
    if (!ready()) return;
    const k = $('#mtSA').value;
    if (k !== 'X' && !fits(k, SPEED_SWING[k])) return;
    const a = AX.find((x) => x.k === k),
      n = 110 + a.i,
      /* a test that was left a moment ago: the board may still hold its raised rate, the note has the real one */
      note = LS.get('wirecam.mtest.rate'),
      old = note && note.n === n ? +note.old : setv(n);
    if (!old) return msg('Read the board settings first ($$).', { pop: 1 });
    if (
      a.k === 'X' &&
      !(await WBAsk({
        title: 'Top speed: feed',
        text: 'The X test feeds wire forward (about 300 mm in all). Is there free wire in the machine?',
        ok: 'Go',
      }))
    )
      return;
    SP = {
      a,
      n,
      old,
      steps: [0.6, 0.8, 1, 1.2, 1.4, 1.6].map((f) => Math.round((old * f) / 50) * 50),
      k: 0,
      pass: 0,
    };
    /* the test raises the max rate on the board; this note survives a closed window or a lost link,
       so the old value is put back the next time the bender is connected and idle */
    LS.set('wirecam.mtest.rate', { n, old });
    $('#mtSO').textContent = '';
    await speedStep();
  }
  async function speedStep() {
    const s = SP;
    if (!s) return;
    const rate = s.steps[s.k],
      a = s.a,
      d = SPEED_SWING[a.k];
    /* without the new rate the axis would run at the old one and the step would pass for nothing */
    const took = await sendLine(`$${s.n}=${rate}`, { quiet: true });
    if (SP !== s) return; /* closed meanwhile: the timer below puts the old rate back */
    if (!took) {
      SP = null;
      msg(`The board refused $${s.n}=${rate}. The speed test stopped.`, { pop: 1 });
      return;
    }
    sendAll([
      'G91',
      ...(a.k === 'X'
        ? [`G1X${d}F${rate}`]
        : [
            `G1${a.k}${d}F${rate}`,
            `G1${a.k}${-d}F${rate}`,
            `G1${a.k}${d}F${rate}`,
            `G1${a.k}${-d}F${rate}`,
          ]),
      'G90',
    ]);
    const f0 = window.WBFeed && WBFeed.connected ? WBFeed.fed() : null;
    try {
      await idle();
    } catch (e) {
      /* alarm or no answer: the test is over, the timer below puts the old rate back once the machine is idle */
      SP = null;
      return msg(e.message, { pop: 1 });
    }
    if (SP !== s) return; /* closed while the axis moved */
    let auto = '';
    if (a.k === 'X' && f0 != null) {
      await sleep(300);
      const m = WBFeed.fed() - f0,
        e = d - m;
      auto =
        ` The wheel measured ${fx(m, 2)} of ${d} mm` +
        (Math.abs(e) > Math.max(0.3, d * 0.01) ? ' — it slipped.' : '.');
    }
    $('#mtSQ').innerHTML =
      `<p>${a.name} at <b>${rate} ${a.u}/min</b> (${Math.round((rate / s.old) * 100)} % of now).${esc(auto)} Did it run smoothly, without a stall, a skipped step, a driver alarm (closed-loop motors flash) or a bang?</p><div class="row"><button class="btn pri" id="mtSY">Yes, smooth</button><button class="btn" id="mtSN">No</button></div>`;
    $('#mtSQ').hidden = false;
  }
  async function speedAnswer(ok) {
    const s = SP;
    if (!s || s.answering) return;
    s.answering = true;
    $('#mtSQ').hidden = true;
    if (ok) {
      s.pass = s.steps[s.k];
      s.k++;
      if (s.k < s.steps.length) {
        s.answering = false;
        return speedStep();
      }
    }
    await restore();
    const rec = Math.round(((s.pass || s.steps[0] * 0.8) * 0.8) / 50) * 50;
    RES['speed' + s.a.k] = { pass: s.pass, rec, t: Date.now() };
    keep();
    $('#mtSO').innerHTML = s.pass
      ? `Fastest smooth run: ${s.pass} ${s.a.u}/min. With a 20 % margin: <b>$${s.n}=${rec}</b> (now ${s.old}). <button class="btn sm" id="mtSW">Write it</button>`
      : 'It did not run smoothly even at 60 %. Check the motor current, the mechanics and the acceleration ($120-$123) before raising speeds.';
    const w = $('#mtSW');
    if (w) w.onclick = () => write([[s.n, rec]]);
    SP = null;
  }
  async function restore() {
    const s = SP;
    if (!s) return;
    try {
      await idle();
    } catch (e) {
      /* the machine did not report Idle (disconnected or alarm): the settings are put back anyway */
      console.warn('Machine test restore:', e && e.message);
    }
    await putBack();
  }
  /* write the max rate from before the speed test back, and forget the note only when GRBL accepted it */
  function putBack() {
    const r = LS.get('wirecam.mtest.rate'),
      C = I(),
      G = C && C.state;
    if (!r || !G || !G.connected || G.st !== 'Idle') return Promise.resolve(false);
    if (G.job && (G.job.state === JOB.RUN || G.job.state === JOB.PAUSED))
      return Promise.resolve(false);
    return new Promise((resolve) => {
      const sent = C.send(`$${r.n}=${r.old}`, {
        quiet: true,
        cb: (ok) => {
          if (!ok) return resolve(false);
          LS.set('wirecam.mtest.rate', null);
          C.log(`Speed test: $${r.n} is back at ${r.old}.`, 'info');
          C.send('$$', { quiet: true });
          resolve(true);
        },
      });
      if (!sent) resolve(false);
    });
  }
  /* leaving the test half-way (window closed, timeout, link lost) must not leave the raised rate behind */
  setInterval(() => {
    if (!SP && !BUSY && LS.get('wirecam.mtest.rate')) putBack();
  }, 2000);

  /* ---------- window ---------- */
  function open() {
    let ov = $('#mtOv');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'mtOv';
      ov.className = 'srchov';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');
      ov.setAttribute('aria-labelledby', 'mtT');
      document.body.appendChild(ov);
      build(ov);
    }
    ov.hidden = false;
    renderSteps();
    renderLash();
  }
  function build(ov) {
    ov.innerHTML = `<div class="srchbox mtbox"><div class="mhead"><h3 id="mtT">Machine tests</h3><button class="btn" id="mtX">Close</button></div>
  <p class="hint">Home the machine first. Each test moves one axis while you watch, then asks for a measurement. Settings are only written after you confirm.</p>
  <details open><summary><b>1. Steps per mm and per degree</b></summary><p class="hint">Move an axis a known amount, measure how far it really went, and the right $100-$103 follows.</p>
    ${AX.map(
      (
        a,
      ) => `<div class="mtrow"><b>${a.k} ${a.name}</b><label class="f">Move (${a.u})<input class="ti" id="mtD${a.k}" type="number" value="${a.dist}"></label><button class="btn" data-mts="${a.k}">Move</button><button class="btn" id="mtB${a.k}" data-mtb="${a.k}" hidden>Move back</button>
      <label class="f">Measured (${a.u})<input class="ti" id="mtM${a.k}" inputmode="decimal"></label><button class="btn" id="mtW${a.k}" data-mtw="${a.k}" disabled>Write</button><span class="hint" id="mtO${a.k}"></span><span class="hint mtn" id="mtN${a.k}"></span></div>`,
    ).join('')}</details>
  <details><summary><b>2. Backlash of the disc (Z) and the head (A)</b></summary><p class="hint">The axis comes to the same angle from both sides; the difference you read is the play in the drive. Put a dial indicator against a pin (Z) or the head plate (A).</p>
    ${['Z', 'A'].map((k) => `<div class="mtrow"><b>${k} ${k === 'Z' ? 'Bend disc' : 'Head'}</b><button class="btn" data-mtl="${k}">Run</button><label class="f">Difference (°)<input class="ti" id="mtL${k}" inputmode="decimal" value="${RES['lash' + k] ? esc(RES['lash' + k].v) : ''}"></label><span class="hint" id="mtLO${k}"></span><span class="hint mtn" id="mtLN${k}"></span></div>`).join('')}</details>
  <details><summary><b>3. Homing repeatability</b></summary><p class="hint">Homes several times and goes to the same reference position each time; you read a dial indicator there. A small spread means the switches are reliable.</p>
    <div class="mtrow"><label class="f">Homings<input class="ti" id="mtHN" type="number" min="2" max="20" value="5"></label><label class="f">Reference position<input class="ti" id="mtHRef" value="Y5 Z0 A0"></label><button class="btn" id="mtH">Run</button></div><ol class="mtl" id="mtHL"></ol><p class="hint" id="mtHO">${RES.home ? `Last time: spread ${esc(fx(RES.home.spread, 3))} over ${esc(RES.home.n)} homings.` : ''}</p></details>
  <details><summary><b>4. Top speed per axis</b></summary><p class="hint">Runs the axis at rising speeds (60 % to 160 % of its $110-$113). Stop at the first rough run; the app suggests 80 % of the fastest smooth one. The old value is put back after the test.</p>
    <div class="mtrow"><label class="f">Axis<select class="ti" id="mtSA">${AX.map((a) => `<option value="${a.k}">${a.k} ${a.name}</option>`).join('')}</select></label><button class="btn" id="mtS">Run</button></div><div id="mtSQ" class="mtq" hidden></div><p class="hint" id="mtSO"></p></details></div>`;
    const shut = () => {
      ov.hidden = true;
      /* closed in the middle of a speed test: end the test, the timer above puts the old rate back (once the axis
         has stopped, if it is still moving) */
      if (SP) {
        SP = null;
        $('#mtSQ').hidden = true;
      }
    };
    $('#mtX').onclick = shut;
    ov.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') shut();
    });
    ov.addEventListener('click', (e) => {
      const t = e.target;
      let b;
      if ((b = t.closest('[data-mts]'))) runSteps(AX.find((a) => a.k === b.dataset.mts));
      else if ((b = t.closest('[data-mtb]'))) backSteps(AX.find((a) => a.k === b.dataset.mtb));
      else if ((b = t.closest('[data-mtw]'))) {
        const a = AX.find((x) => x.k === b.dataset.mtw);
        write([[100 + a.i, +b.dataset.v]]).then((ok) => {
          if (ok) {
            RES['steps' + a.k] = { v: +b.dataset.v, t: Date.now() };
            keep();
            /* the measurement belongs to the old setting: left in place, Write would correct twice */
            $('#mtM' + a.k).value = '';
            renderSteps();
          }
        });
      } else if ((b = t.closest('[data-mtl]'))) runLash(b.dataset.mtl);
      else if (t.id === 'mtH') runHome();
      else if (t.id === 'mtS') runSpeed();
      else if (t.id === 'mtSY') speedAnswer(true);
      else if (t.id === 'mtSN') speedAnswer(false);
    });
    ov.addEventListener('input', (e) => {
      if (/^mtM/.test(e.target.id)) renderSteps();
      if (/^mtL[ZA]$/.test(e.target.id)) renderLash();
    });
  }
  window.WBTests = { open, RES };
  /* a button in Control's Actions card */
  const boot = () => {
    const c = $('#cAct');
    if (!c || !I()) {
      setTimeout(boot, 300);
      return;
    }
    if ($('#aTests')) return;
    const b = document.createElement('button');
    b.className = 'btn';
    b.id = 'aTests';
    b.textContent = 'Machine tests…';
    b.title = 'Steps/mm, backlash, homing repeatability, top speed';
    const row = c.querySelector('.grid2,.row,.acts') || c;
    row.appendChild(b);
    b.onclick = open;
  };
  boot();
})();
