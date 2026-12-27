/* Wire Bender: bring-up checklist for the first power-on of a newly built machine (no DOM; also runs in Node).
   One guided path from "nothing is powered" to "the first real part": the steps, which checks the app can tick
   by itself from what it sees (board status, the Pico feed monitor), what to look at when a check fails, the
   slow-mode overrides for the first moves, and the dated report at the end.
   The wizard (bringup.js) collects a snapshot of the machine several times a second, passes it to observe() and
   autoPasses(), and draws what stepView() says. Nothing here sends anything to the machine: slowOverrides() only
   works out which GRBL override bytes would bring feed and rapid moves down to the chosen percentage. */
(function (root) {
  'use strict';

  const VERSION = 1;
  /* slow mode: feed and rapid overrides for the first moves, in % of the programmed speed */
  const SLOW_DEFAULT_PCT = 25;
  const SLOW_MIN_PCT = 10; /* GRBL's lowest feed override */
  const SLOW_MAX_PCT = 100;
  /* GRBL 1.1 realtime override bytes */
  const OVERRIDE = {
    FEED_RESET: 0x90 /* feed override back to 100 % */,
    FEED_MINUS_10: 0x92,
    FEED_MINUS_1: 0x94,
    RAPID_100: 0x95,
    RAPID_50: 0x96,
    RAPID_25: 0x97,
  };
  /* the encoder must change by at least this many counts while you turn the feed wheel by hand */
  const ENCODER_MIN_COUNTS = 200;
  /* springback calibration bends wanted before the first real part */
  const CAL_MIN_BENDS = 3;
  /* the four driver alarm outputs, one bit per axis (X feed, Y lift, Z bend, A rotate) */
  const ALL_DRIVERS = 0b1111;
  const CHECK_STATES = Object.freeze({ PASS: 'pass', FAIL: 'fail', SKIP: 'skip' });
  const STEP_STATES = Object.freeze({
    OPEN: 'open',
    DONE: 'done',
    FAILED: 'failed',
    SKIPPED: 'skipped',
  });

  /* auto: the key in AUTO that ticks the check by itself. verifies: the "Not yet verified on the real machine"
     item (docs/app-run-mode-and-tools.md) the check answers. */
  const STEPS = [
    {
      id: 'power',
      title: 'Before power-on',
      intro:
        'Power off, E-stop pressed. Go through the wiring once with docs/wiring.md before anything gets power. Later steps stay locked until these are ticked or skipped.',
      checks: [
        {
          id: 'wiring',
          text: 'Mains, 36 V and 12 V wiring checked against docs/wiring.md; fuses F1 and F2 fitted',
        },
        { id: 'pe', text: 'Protective earth to the frame, the motors and the power supplies' },
        {
          id: 'dip',
          text: 'Driver switches: 1600 pulses/rev and closed loop on all four, current switch S1 at 4 A RMS (5.6 A peak) for both motor sizes (docs/wiring.md)',
        },
        {
          id: 'clear',
          text: 'Bend zone clear: no wire loaded, no tools or loose parts near the pins, disc and head',
        },
        { id: 'estopIn', text: 'E-stop pressed before the first power-on' },
      ],
      fixes: [
        'Do not power up until every item is right. A wiring fault can destroy the board or a driver.',
      ],
    },
    {
      id: 'board',
      title: 'Board talks',
      intro:
        'Switch on the 12 V supply only (E-stop still pressed), plug in USB and connect in Control.',
      checks: [
        { id: 'connected', text: 'Connected to the board', auto: 'connected' },
        { id: 'firmware', text: 'Firmware reported ($I)', auto: 'firmware' },
        { id: 'buffer', text: 'Receive buffer size reported ([OPT:…])', auto: 'buffer' },
        {
          id: 'noReset',
          text: 'Connecting again does not restart the board (no new "Grbl" welcome line, still homed after the first setup)',
          verifies: 'ESP32 reset on connect',
        },
      ],
      fixes: [
        'No port listed: another USB cable (some carry power only), another USB socket, the board driver on Windows.',
        'Connects but no firmware: check the baud rate (115200) and that the board is not still booting.',
        'No [OPT:…] line: the firmware is built without it; the app then assumes 128 bytes.',
        'Rabbit GRBL is built on Grbl_Esp32, which can report a larger receive buffer than 128 bytes. Keep streaming at 127 bytes (Setup) until a long program has run without an error.',
        'The board restarts each time it is connected (a "Grbl" welcome line and an alarm on every connect): the ESP32 resets on the USB control lines. Then a USB glitch during a part also restarts it and loses the position; report it before running parts.',
      ],
    },
    {
      id: 'safety',
      title: 'Safety inputs',
      intro:
        'Connect the feed monitor (Pico) in Control › Feed monitor. Then work each input once and watch the app see it. For the E-stop, turn on "E-stop\'s second contact is on the X limit input" in the feed monitor settings first.',
      checks: [
        {
          id: 'estop',
          text: 'E-stop: pressed and released, seen by the app both ways',
          auto: 'estop',
          verifies: 'E-stop second contact on LIM X',
        },
        { id: 'estopPower', text: 'E-stop cuts the motor power (drivers go dark, K1 drops out)' },
        { id: 'powerOn', text: 'Power ON button pulls in K1 only while the E-stop is released' },
        {
          id: 'lid',
          text: 'Lid: opened and closed, seen by the app both ways',
          auto: 'lid',
          verifies: 'Lid switch',
        },
        {
          id: 'drivers',
          text: 'Driver alarm: each of the four drivers reported an alarm once',
          auto: 'drivers',
          verifies: 'Driver alarm outputs',
        },
        { id: 'buttons', text: 'Feed hold and cycle start buttons show up in the Control console' },
      ],
      fixes: [
        'E-stop not seen: the setting for the X limit input is off, or NC2 is not wired to LIM X. Watch Pn: in the status line.',
        'Lid or driver alarm not seen: the feed monitor is not connected, or the input is wired to the wrong Pico pin (docs/feed-control.md).',
        'A driver alarm that never clears: the driver has no motor or wrong current; check its LED code.',
        'Motor power stays on with the E-stop pressed: stop here and fix the control circuit before anything moves.',
      ],
    },
    {
      id: 'pico',
      title: 'Feed monitor',
      intro: 'With the feed monitor connected, turn the measuring wheel by hand a few turns.',
      checks: [
        {
          id: 'picoUp',
          text: 'Feed monitor connected and answering',
          auto: 'picoUp',
          verifies: 'Feed monitor firmware on a Pico',
        },
        {
          id: 'encoder',
          text: `Encoder counts change when you turn the wheel (at least ${ENCODER_MIN_COUNTS})`,
          auto: 'encoder',
        },
        {
          id: 'led',
          text: 'Status LED follows the machine (steady idle, fast blink with the lid open)',
        },
      ],
      fixes: [
        'Not answering: flash firmware/pico/main.py with Thonny and check the USB cable.',
        'No counts: swap the encoder A/B wires or check its supply; counts going backwards are fixed in the settings.',
      ],
    },
    {
      id: 'slow',
      title: 'Slow mode',
      intro:
        "Release the E-stop and press Power ON. Slow mode turns GRBL's feed and rapid overrides down for the first moves. GRBL does not slow jogs or homing with the overrides; those use their own, already slow speeds. A reset or an alarm puts the overrides back to 100 %: the wizard tells you when that happens.",
      checks: [
        {
          id: 'slowOn',
          text: 'Slow mode on (feed and rapid overrides at or below the chosen speed)',
          auto: 'slow',
        },
      ],
      fixes: [
        'The overrides only stay set while connected. Apply slow mode again after a reset or an alarm.',
      ],
    },
    {
      id: 'setup',
      title: 'First setup',
      intro:
        'Run the automatic first setup: it writes the GRBL settings, checks the input polarity and each home sensor, asks which way each axis moved, homes once and stores the zero. Keep a hand on the E-stop.',
      tool: 'setup',
      checks: [
        { id: 'setupSaved', text: 'First setup finished and saved', auto: 'setupSaved' },
        { id: 'homed', text: 'Machine homed', auto: 'homed', verifies: 'CAD v3 homing' },
        { id: 'directions', text: 'Every axis moved the way the setup asked' },
        {
          id: 'homeZero',
          text: 'Machine position (MPos) of Y, Z and A right after homing noted in the notes, and the same after a second home',
          verifies: 'Machine zero after homing',
        },
      ],
      fixes: [
        'An axis moves the wrong way: answer the direction question again; the setup sets $3 from your answers.',
        'A home sensor is not seen: set its gap to the screw head to 0.3–0.5 mm (these sensors only switch within 1 mm) and check its LED.',
        'Homing stops with an alarm: the search bounds ($131–$133) are too short for where the axis started; jog it nearer by eye and home again.',
        'Rabbit GRBL is built on Grbl_Esp32, which can leave machine zero at the switch or at the pull-off point. Note the MPos values after $H in this step: the bend zero (G54) is stored relative to them, so they must repeat.',
      ],
    },
    {
      id: 'wire',
      title: 'Wire sensor',
      intro: 'Push a piece of wire through the inlet sensor and pull it out again.',
      checks: [
        {
          id: 'wireSeen',
          text: 'Wire sensor seen both ways (Pn:P)',
          auto: 'wire',
          verifies: 'Probe pin with the inlet wire sensor',
        },
        {
          id: 'tail',
          text: 'Tail catch: a G38.5 feed stops at the end of a short piece of wire',
          verifies: 'G38.5 tail capture',
        },
      ],
      fixes: [
        'No P in Pn:: the sensor is on the wrong input or $6 (probe invert) is wrong. The first setup works $6 out again.',
        'G38.5 runs past the tail: the sensor reacts too late; move it closer to the nozzle.',
      ],
    },
    {
      id: 'tests',
      title: 'Machine tests',
      intro:
        'Run the machine tests: steps per mm on all four axes, backlash, and homing repeatability (5 homings).',
      tool: 'tests',
      checks: [
        { id: 'steps', text: 'Steps per mm measured on X, Y, Z and A', auto: 'steps' },
        {
          id: 'repeat',
          text: 'Homing repeatability measured',
          auto: 'repeat',
          verifies: 'Homing repeatability',
        },
        { id: 'lash', text: 'Backlash measured on Z and A' },
      ],
      fixes: [
        'Steps per mm far from the expected value: check the microstep DIP switches against $100–$103.',
        'Homing spread over 0.1 mm or 0.2°: check the sensor gap and that the screw head is tight.',
      ],
    },
    {
      id: 'bends',
      title: 'First bends',
      intro:
        'Load wire. In Program › Tooling, use Calibrate… to make single 90° bends and type in what you measure. Then load the L bracket, run it once without wire (air run), and once with wire.',
      tool: 'calibrate',
      checks: [
        {
          id: 'cal',
          text: `At least ${CAL_MIN_BENDS} calibration bends measured`,
          auto: 'cal',
          verifies: 'Springback calibration',
        },
        { id: 'air', text: 'L bracket air run (no wire) finished without collision or alarm' },
        { id: 'part', text: 'First real L bracket bent and measured' },
      ],
      fixes: [
        'Bends come out short: that is springback; more calibration bends fix it.',
        'The wire slips in the feed: check the feed roll pressure, then the steps per mm on X.',
        'A collision in the air run: stop, note the bend number, and check the machine model in Program › Machine.',
      ],
    },
  ];

  const ALL_CHECKS = STEPS.flatMap((s) => s.checks.map((c) => ({ ...c, step: s.id })));

  /** @param {any} v @returns {number} */
  function clampPct(v) {
    const n = Math.round(+v);
    if (!isFinite(n)) return SLOW_DEFAULT_PCT;
    return Math.min(SLOW_MAX_PCT, Math.max(SLOW_MIN_PCT, n));
  }
  /** GRBL's rapid override only has 25, 50 and 100 %: the highest one that is not faster than pct.
   * @param {number} pct @returns {number} */
  function rapidPct(pct) {
    const p = clampPct(pct);
    if (p >= 100) return 100;
    return p >= 50 ? 50 : 25;
  }
  /** Override bytes that set the feed override to pct and the rapid override to rapidPct(pct), from any start:
   * a feed reset to 100 % first, then −10 % and −1 % steps.
   * @param {number} pct @returns {number[]} */
  function slowOverrides(pct) {
    const p = clampPct(pct);
    const down = SLOW_MAX_PCT - p;
    const bytes = [OVERRIDE.FEED_RESET];
    for (let i = 0; i < Math.floor(down / 10); i++) bytes.push(OVERRIDE.FEED_MINUS_10);
    for (let i = 0; i < down % 10; i++) bytes.push(OVERRIDE.FEED_MINUS_1);
    const rapid = rapidPct(p);
    bytes.push({ 100: OVERRIDE.RAPID_100, 50: OVERRIDE.RAPID_50, 25: OVERRIDE.RAPID_25 }[rapid]);
    return bytes;
  }
  /** Is the board in slow mode? ov is GRBL's Ov: field [feed, rapid, spindle] in %.
   * @param {number[]} ov @param {number} pct @returns {boolean} */
  function isSlow(ov, pct) {
    if (!Array.isArray(ov) || ov.length < 2) return false;
    return +ov[0] <= clampPct(pct) && +ov[1] <= rapidPct(pct);
  }

  /** An empty bring-up record. @param {number} [now] */
  function fresh(now = 0) {
    return {
      v: VERSION,
      started: now,
      pct: SLOW_DEFAULT_PCT,
      checks: {},
      seen: freshSeen(),
      notes: {},
    };
  }
  function freshSeen() {
    return {
      estopOn: false,
      estopOff: false,
      lidOpen: false,
      lidClosed: false,
      alarmMask: 0,
      wireOn: false,
      wireOff: false,
      countsMin: null,
      countsMax: null,
    };
  }
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const isObj = (v) => !!v && typeof v === 'object';
  function cleanChecks(checks) {
    const out = {};
    if (!isObj(checks)) return out;
    const ids = new Set(ALL_CHECKS.map((c) => c.id));
    const states = Object.values(CHECK_STATES);
    for (const id of Object.keys(checks)) {
      const c = checks[id];
      if (!ids.has(id) || !isObj(c) || !states.includes(c.s)) continue;
      out[id] = { s: c.s, t: isNum(c.t) ? c.t : 0, ...(c.auto ? { auto: true } : {}) };
    }
    return out;
  }
  function cleanNotes(notes) {
    const out = {};
    if (!isObj(notes)) return out;
    for (const id of Object.keys(notes))
      if (STEPS.some((s) => s.id === id) && typeof notes[id] === 'string')
        out[id] = notes[id].slice(0, 500);
    return out;
  }
  function cleanSeen(s) {
    const out = freshSeen();
    if (!isObj(s)) return out;
    for (const k of ['estopOn', 'estopOff', 'lidOpen', 'lidClosed', 'wireOn', 'wireOff'])
      out[k] = s[k] === true;
    if (isNum(s.alarmMask)) out.alarmMask = s.alarmMask & ALL_DRIVERS;
    if (isNum(s.countsMin) && isNum(s.countsMax) && s.countsMin <= s.countsMax) {
      out.countsMin = s.countsMin;
      out.countsMax = s.countsMax;
    }
    return out;
  }
  /** The one reader of the stored record (wirecam.bringup): anything damaged or unknown is dropped.
   * @param {any} saved */
  function cleanBringup(saved) {
    const out = fresh();
    if (!isObj(saved)) return out;
    if (isNum(saved.started)) out.started = saved.started;
    if (saved.pct != null) out.pct = clampPct(saved.pct);
    out.checks = cleanChecks(saved.checks);
    out.notes = cleanNotes(saved.notes);
    out.seen = cleanSeen(saved.seen);
    return out;
  }

  /** Remember what the machine has shown so far (inputs that changed). Pure: returns a new seen object.
   * snap: { connected, pins, feed: { connected, stale, estop, lid, alarm, counts } }
   * @param {ReturnType<typeof freshSeen>} seen @param {any} snap */
  function observe(seen, snap) {
    const out = { ...seen };
    const feed = (snap && snap.feed) || {};
    if (feed.estop) out.estopOn = true;
    else if (out.estopOn && snap.connected) out.estopOff = true;
    if (feed.connected && !feed.stale) {
      if (feed.lid === 1) out.lidOpen = true;
      else if (out.lidOpen && feed.lid === 0) out.lidClosed = true;
      if (isNum(feed.alarm)) out.alarmMask = (out.alarmMask | feed.alarm) & ALL_DRIVERS;
      if (isNum(feed.counts)) {
        out.countsMin = out.countsMin == null ? feed.counts : Math.min(out.countsMin, feed.counts);
        out.countsMax = out.countsMax == null ? feed.counts : Math.max(out.countsMax, feed.counts);
      }
    }
    if (snap && snap.connected && typeof snap.pins === 'string') {
      if (snap.pins.includes('P')) out.wireOn = true;
      else if (out.wireOn) out.wireOff = true;
    }
    return out;
  }
  /** Receive buffer size in bytes from GRBL's [OPT:…] field ("VL,15,128"), or null. @param {any} opt */
  function rxBuffer(opt) {
    const n = +String(opt || '').split(',')[2];
    return n > 0 ? n : null;
  }
  const encoderSpan = (seen) => (seen.countsMax == null ? 0 : seen.countsMax - seen.countsMin);

  /* What makes each automatic check pass: (seen, snap, record) → boolean */
  const AUTO = {
    connected: (seen, snap) => !!snap.connected,
    firmware: (seen, snap) => !!snap.connected && !!snap.ver,
    buffer: (seen, snap) =>
      !!snap.connected && (isNum(rxBuffer(snap.opt)) || (!!snap.opt && !!snap.rabbit)),
    estop: (seen) => seen.estopOn && seen.estopOff,
    lid: (seen) => seen.lidOpen && seen.lidClosed,
    drivers: (seen) => seen.alarmMask === ALL_DRIVERS,
    picoUp: (seen, snap) => !!(snap.feed && snap.feed.connected && !snap.feed.stale),
    encoder: (seen) => encoderSpan(seen) >= ENCODER_MIN_COUNTS,
    slow: (seen, snap, rec) => !!snap.connected && isSlow(snap.ov, rec.pct),
    setupSaved: (seen, snap, rec) =>
      isNum(snap.setupDate) && snap.setupDate > 0 && snap.setupDate >= (rec.started || 0),
    homed: (seen, snap) => !!snap.connected && !!snap.homed,
    wire: (seen) => seen.wireOn && seen.wireOff,
    steps: (seen, snap) =>
      !!snap.tests && ['X', 'Y', 'Z', 'A'].every((k) => !!snap.tests['steps' + k]),
    repeat: (seen, snap) => !!snap.tests && !!snap.tests.home,
    cal: (seen, snap) => isNum(snap.calBends) && snap.calBends >= CAL_MIN_BENDS,
  };

  /** Automatic checks that pass now and are not ticked yet. Once ticked they stay ticked (a check that the
   * machine passed once is not undone by unplugging the Pico later). @returns {string[]} check ids */
  function autoPasses(rec, snap) {
    const out = [];
    for (const c of ALL_CHECKS) {
      if (!c.auto || rec.checks[c.id]) continue;
      if (AUTO[c.auto](rec.seen, snap || {}, rec)) out.push(c.id);
    }
    return out;
  }
  /** Set one check: state is a CHECK_STATES value, or null to clear it. Pure: returns a new record. */
  function setCheck(rec, id, state, now = 0, auto = false) {
    if (!ALL_CHECKS.some((c) => c.id === id)) return rec;
    const checks = { ...rec.checks };
    if (state == null) delete checks[id];
    else if (Object.values(CHECK_STATES).includes(state))
      checks[id] = { s: state, t: now, ...(auto ? { auto: true } : {}) };
    return { ...rec, checks };
  }
  /** Clear a whole step to do it again (its remembered inputs too). */
  function redoStep(rec, stepId) {
    const step = STEPS.find((s) => s.id === stepId);
    if (!step) return rec;
    const checks = { ...rec.checks };
    for (const c of step.checks) delete checks[c.id];
    const seen = { ...rec.seen };
    const keys = {
      safety: ['estopOn', 'estopOff', 'lidOpen', 'lidClosed', 'alarmMask'],
      pico: ['countsMin', 'countsMax'],
      wire: ['wireOn', 'wireOff'],
    }[stepId];
    const blank = freshSeen();
    for (const k of keys || []) seen[k] = blank[k];
    return { ...rec, checks, seen };
  }
  /** Skip every open check of a step. */
  function skipStep(rec, stepId, now = 0) {
    const step = STEPS.find((s) => s.id === stepId);
    if (!step) return rec;
    let out = rec;
    for (const c of step.checks)
      if (!rec.checks[c.id]) out = setCheck(out, c.id, CHECK_STATES.SKIP, now);
    return out;
  }

  /** @returns {string} a STEP_STATES value */
  function stepState(rec, step) {
    const st = step.checks.map((c) => (rec.checks[c.id] ? rec.checks[c.id].s : ''));
    if (st.includes(CHECK_STATES.FAIL)) return STEP_STATES.FAILED;
    if (st.includes('')) return STEP_STATES.OPEN;
    return st.includes(CHECK_STATES.SKIP) ? STEP_STATES.SKIPPED : STEP_STATES.DONE;
  }
  /** Everything the wizard shows: each step with its state, whether it is unlocked (every earlier step is done
   * or skipped), and the step to work on now. */
  function stepView(rec) {
    let locked = false;
    let current = null;
    const steps = STEPS.map((step) => {
      const state = stepState(rec, step);
      const view = {
        id: step.id,
        title: step.title,
        state,
        locked,
        checks: step.checks.map((c) => ({
          id: c.id,
          text: c.text,
          auto: !!c.auto,
          state: rec.checks[c.id] ? rec.checks[c.id].s : '',
        })),
      };
      if (!locked && current == null && state !== STEP_STATES.DONE && state !== STEP_STATES.SKIPPED)
        current = step.id;
      if (state !== STEP_STATES.DONE && state !== STEP_STATES.SKIPPED) locked = true;
      return view;
    });
    const count = (s) => steps.filter((v) => v.state === s).length;
    return {
      steps,
      current,
      finished: current == null,
      done: count(STEP_STATES.DONE),
      failed: count(STEP_STATES.FAILED),
      skipped: count(STEP_STATES.SKIPPED),
      total: steps.length,
    };
  }

  const two = (n) => String(n).padStart(2, '0');
  const isoDay = (t) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  };
  const fixed = (v, d) => (isNum(v) ? (+v).toFixed(d).replace(/\.?0+$/, '') : '–');
  const MARK = { pass: 'PASS', fail: 'FAIL', skip: 'SKIPPED (not verified)', '': 'open' };
  const STEP_MARK = {
    done: 'PASS',
    failed: 'FAIL',
    skipped: 'SKIPPED (not verified)',
    open: 'open',
  };
  /** Measured values worth keeping in the report. @returns {string[]} */
  function measured(rec, snap) {
    const s = snap || {};
    const lines = [];
    if (s.ver) lines.push(`Firmware: ${s.ver}`);
    if (rxBuffer(s.opt)) lines.push(`Receive buffer: ${rxBuffer(s.opt)} bytes`);
    if (s.feedVer) lines.push(`Feed monitor firmware: ${s.feedVer}`);
    if (rec.seen.countsMax != null)
      lines.push(`Encoder span seen: ${encoderSpan(rec.seen)} counts`);
    lines.push(`Slow mode: ${rec.pct} % feed, ${rapidPct(rec.pct)} % rapid`);
    const t = s.tests || {};
    for (const k of ['X', 'Y', 'Z', 'A'])
      if (t['steps' + k])
        lines.push(`$10${'XYZA'.indexOf(k)} (${k}) measured: ${fixed(t['steps' + k].v, 3)}`);
    for (const k of ['Z', 'A'])
      if (t['lash' + k]) lines.push(`Backlash ${k}: ${fixed(t['lash' + k].v, 3)}°`);
    if (t.home) lines.push(`Homing spread: ${fixed(t.home.spread, 3)} over ${t.home.n} homings`);
    if (isNum(s.calBends)) lines.push(`Calibration bends: ${s.calBends}`);
    return lines;
  }
  /** The dated bring-up report (Markdown), for the machine's records and the "Not yet verified" list.
   * @param {any} rec @param {any} snap @param {number} now @returns {string} */
  function buildReport(rec, snap, now) {
    const view = stepView(rec);
    const out = [
      `# Bring-up report, ${isoDay(now)}`,
      '',
      `Started ${rec.started ? isoDay(rec.started) : '–'}. ${view.done} of ${view.total} steps done, ${view.failed} failed, ${view.skipped} skipped.`,
      '',
      '## Measured',
      '',
      ...measured(rec, snap).map((l) => `- ${l}`),
    ];
    for (const step of STEPS) {
      const v = view.steps.find((x) => x.id === step.id);
      out.push('', `## ${step.title}: ${STEP_MARK[v.state]}`, '');
      for (const c of step.checks) {
        const st = rec.checks[c.id];
        const when = st && st.t ? ` (${isoDay(st.t)}${st.auto ? ', seen by the app' : ''})` : '';
        out.push(`- ${MARK[st ? st.s : '']}: ${c.text}${when}`);
      }
      if (rec.notes[step.id]) out.push('', `Note: ${rec.notes[step.id]}`);
    }
    const verified = ALL_CHECKS.filter(
      (c) => c.verifies && rec.checks[c.id] && rec.checks[c.id].s === CHECK_STATES.PASS,
    );
    const open = ALL_CHECKS.filter(
      (c) => c.verifies && !(rec.checks[c.id] && rec.checks[c.id].s === CHECK_STATES.PASS),
    );
    out.push('', '## For the "Not yet verified on the real machine" list', '');
    for (const c of verified) out.push(`- Verified: ${c.verifies}`);
    for (const c of open) out.push(`- Still open: ${c.verifies}`);
    return out.join('\n') + '\n';
  }

  const API = {
    VERSION,
    SLOW_DEFAULT_PCT,
    SLOW_MIN_PCT,
    SLOW_MAX_PCT,
    OVERRIDE,
    ENCODER_MIN_COUNTS,
    CAL_MIN_BENDS,
    CHECK_STATES,
    STEP_STATES,
    STEPS,
    clampPct,
    rapidPct,
    slowOverrides,
    isSlow,
    rxBuffer,
    fresh,
    cleanBringup,
    observe,
    autoPasses,
    setCheck,
    redoStep,
    skipStep,
    stepView,
    buildReport,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBBringup = API;
})(typeof window !== 'undefined' ? window : globalThis);
