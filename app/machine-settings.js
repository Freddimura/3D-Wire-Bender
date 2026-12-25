/* Wire Bender: the GRBL `$` settings this machine expects (no DOM; also runs in Node for the tests).
   Protected: these values come from the CAD drive ratios and the homing design (CLAUDE.md, "Machine
   conventions"), and tests/machine-settings.test.js pins every one. Change one only with the owner's
   go-ahead, test it on the simulator first, and update that test in the same pull request.
   Control's setup wizard (control.js) shows the list against the board; the automatic first setup
   (setup.js) writes it. Both read the list, the match rule, the direction mask and the jog lines here. */
(function (root) {
  'use strict';

  /* how a board value is compared with the expected one */
  const KIND = { EQUAL: 'eq', MIN: 'min', SUGGESTED: 'sug' };
  /* the program's speeds when Program has no profile yet (Program's defaults) */
  const DEFAULT_RATES = { feedF: 4000, liftF: 1200, discF: 7200, rotF: 7200 };
  /* feed steps/mm without a tooling set (T5 at 5 mm) */
  const DEFAULT_S100 = 66.2;
  /* jog feed per axis for the direction test (mm/min or °/min) */
  const JOG_FEED = { X: 600, Y: 300, Z: 1800, A: 1800 };

  /**
   * One expected setting: [number, label, value, kind (KIND), why].
   * @typedef {[number, string, number, string, string]} Expected
   */

  /* settings that are the same on every build of this bender, written by the first setup on top of the list below */
  /** @type {Expected[]} */
  const BASE = [
    [0, 'Step pulse (µs)', 5, KIND.EQUAL, 'CL57T drivers need at least 2.5 µs'],
    [2, 'Step pulse invert', 0, KIND.EQUAL, ''],
    [4, 'Step enable invert', 0, KIND.EQUAL, 'enable is not wired (drivers always on)'],
    [11, 'Junction deviation (mm)', 0.01, KIND.EQUAL, 'GRBL default'],
    [12, 'Arc tolerance (mm)', 0.002, KIND.EQUAL, 'GRBL default'],
    [32, 'Laser mode', 0, KIND.EQUAL, 'must be off'],
  ];

  /**
   * A max rate with a quarter of headroom over the program's speed, rounded up to 100.
   * @param {number} speed
   * @returns {number}
   */
  function maxRate(speed) {
    return Math.ceil((speed * 1.25) / 100) * 100;
  }

  /**
   * The settings this machine expects, for Control's setup wizard and the first setup.
   * @param {{feedF: number, liftF: number, discF: number, rotF: number} | null | undefined} profile
   *   Program's profile (its speeds), or null for the defaults
   * @param {{set?: string, wireD?: number} | null | undefined} tooling the current tooling set
   * @param {number | null | undefined} s100 feed steps/mm of that set and wire, or null
   * @returns {Expected[]}
   */
  function expected(profile, tooling, s100) {
    const P = profile || DEFAULT_RATES;
    return [
      [
        100,
        'X steps per mm (feed)',
        s100 || DEFAULT_S100,
        KIND.EQUAL,
        tooling && tooling.set
          ? `tooling set ${tooling.set} for Ø${tooling.wireD} wire (5:1 gearbox, V-groove rolls)`
          : 'T5 set, 5:1 gearbox',
      ],
      /* Y is mm at the pin centre: the nut sits 90 mm from the arm's pivot, the pins 208.69 mm (CAD v5) */
      [
        101,
        'Y steps per mm (pin lift)',
        230.006,
        KIND.EQUAL,
        'TR12×3 screw, 1600 pulses/rev, on the tilting arm: 3 mm of screw lift the pins 6.96 mm (CAD v5)',
      ],
      [102, 'Z steps per degree (bend disc)', 88.889, KIND.EQUAL, '20:1 gearbox'],
      [
        103,
        'A steps per degree (head)',
        44.444,
        KIND.EQUAL,
        'HRP130 10:1 hollow rotary stage, 3.0 N·m motor, no belt (CAD v5)',
      ],
      [110, 'X max rate (mm/min)', maxRate(P.feedF), KIND.MIN, `program feed ${P.feedF}`],
      [111, 'Y max rate (mm/min)', maxRate(P.liftF), KIND.MIN, `pin lift ${P.liftF}`],
      [112, 'Z max rate (°/min)', maxRate(P.discF), KIND.MIN, `disc return ${P.discF}`],
      [113, 'A max rate (°/min)', maxRate(P.rotF), KIND.MIN, `head turn ${P.rotF}`],
      [120, 'X acceleration', 200, KIND.SUGGESTED, 'design doc start value'],
      [121, 'Y acceleration', 300, KIND.SUGGESTED, 'design doc start value'],
      [122, 'Z acceleration', 1000, KIND.SUGGESTED, 'design doc start value'],
      [
        123,
        'A acceleration',
        720,
        KIND.SUGGESTED,
        '13.2 kg head: 720°/s² needs ~4 N·m on top of 11–17 N·m gravity; the 3.0 N·m motor gives ~30 N·m through 10:1',
      ],
      [
        1,
        'Step idle delay (ms)',
        255,
        KIND.EQUAL,
        'keeps the motors powered so the wire and the pins hold still',
      ],
      [13, 'Report in inches', 0, KIND.EQUAL, 'the app works in mm'],
      [20, 'Soft limits', 0, KIND.EQUAL, 'the CAM checks the limits'],
      [
        21,
        'Hard limits',
        0,
        KIND.EQUAL,
        'must stay off: Z and A pass their home targets in normal moves',
      ],
      [22, 'Homing cycle', 1, KIND.EQUAL, ''],
      [
        23,
        'Homing direction invert mask',
        14,
        KIND.EQUAL,
        'Y, Z and A home toward − onto the + edge of their target',
      ],
      [24, 'Homing locate feed', 60, KIND.EQUAL, 'slow approach onto the target edge'],
      [25, 'Homing seek rate', 600, KIND.EQUAL, ''],
      [26, 'Homing debounce (ms)', 250, KIND.EQUAL, ''],
      [27, 'Homing pull-off', 2, KIND.EQUAL, 'mm on Y, degrees on Z and A'],
      [50, 'Homing step 1 (axis mask)', 2, KIND.EQUAL, 'Y: pins first'],
      [51, 'Homing step 2', 4, KIND.EQUAL, 'then Z: bend disc'],
      [52, 'Homing step 3', 8, KIND.EQUAL, 'then A: head'],
      [53, 'Homing step 4', 0, KIND.EQUAL, 'X (feed) is not homed'],
      [54, 'Homing step 5', 0, KIND.EQUAL, ''],
      [55, 'Homing step 6', 0, KIND.EQUAL, ''],
      /* soft limits are off, so these only bound GRBL's own homing seek (1.1 × max travel on Rabbit GRBL): the app has already
         put each axis a few degrees past its target, and a failed sensor then stops in ALARM:9 instead of winding on */
      [131, 'Y max travel (mm)', 12, KIND.EQUAL, 'bounds the $H seek to 13.2 mm'],
      [132, 'Z max travel (°)', 20, KIND.EQUAL, 'bounds the $H seek to 22°'],
      [133, 'A max travel (°)', 20, KIND.EQUAL, 'bounds the $H seek to 22° (cables)'],
    ];
  }

  /**
   * True when a board value matches an expected one: within 0.2 %, and never closer than 0.001.
   * @param {unknown} board
   * @param {unknown} want
   * @returns {boolean}
   */
  function same(board, want) {
    return Math.abs(+board - +want) <= Math.max(1e-3, Math.abs(+want) * 0.002);
  }

  /**
   * How a board value stands against an expected one in the wizard's table: null when the board has
   * not reported it, true when it fits, false when it does not (a suggestion always fits).
   * @param {string | null | undefined} board
   * @param {number} want
   * @param {string} kind KIND
   * @returns {boolean | null}
   */
  function fits(board, want, kind) {
    if (board == null) return null;
    const n = parseFloat(board);
    if (kind === KIND.EQUAL) return same(n, want);
    if (kind === KIND.MIN) return n >= want;
    return true;
  }

  /**
   * @typedef {object} Target
   * @property {number} k setting number
   * @property {string} l label
   * @property {number} v value to write
   * @property {string} t KIND
   * @property {string} why
   */
  /**
   * The settings the first setup writes: BASE, then the expected list (BASE wins on the same number),
   * then status report option bit 0 (the machine position) when the board lacks it; only those the
   * board does not have yet. Suggestions only on a first setup.
   * @param {Expected[]} list expected(...)
   * @param {Record<string, string>} board the board's settings
   * @param {boolean} first a first setup
   * @returns {Target[]}
   */
  function toWrite(list, board, first) {
    /** @type {Target[]} */
    const out = [];
    for (const [k, l, v, t, why] of BASE) out.push({ k, l, v, t, why });
    for (const [k, l, v, t, why] of list)
      if (!out.some((o) => o.k === +k)) out.push({ k: +k, l, v: +v, t, why });
    const reports = parseInt(board[10] || '1', 10) || 0;
    if (!(reports & 1))
      out.push({
        k: 10,
        l: 'Status report options',
        v: reports | 1,
        t: KIND.EQUAL,
        why: 'the app needs the machine position',
      });
    return out.filter((o) => {
      const cur = board[o.k];
      if (cur == null) return true;
      if (o.t === KIND.MIN) return +cur < o.v;
      if (o.t === KIND.SUGGESTED) return first && !same(cur, o.v);
      return !same(cur, o.v);
    });
  }

  /**
   * True when a value read back after writing does not hold what was written.
   * @param {string | null | undefined} board
   * @param {Target} target
   * @returns {boolean}
   */
  function readBackWrong(board, target) {
    return board == null || (target.t === KIND.MIN ? +board < target.v : !same(board, target.v));
  }

  /**
   * What a machine test's write left wrong on the board: one sentence each, none when it took them all.
   * The board reports three decimals, so a small correction that did not arrive is seen too.
   * @param {{k: number, v: string, ok: boolean}[]} written setting, value as sent, whether GRBL accepted it
   * @param {Record<string, string | null | undefined>} board the settings read back afterwards
   * @returns {string[]}
   */
  function writeProblems(written, board) {
    const out = [];
    for (const { k, v, ok } of written) {
      const now = board[k];
      const holds = now != null && Math.abs(+now - +v) <= Math.max(1.5e-3, Math.abs(+v) * 1e-6);
      if (!ok) out.push(`$${k}=${v} was refused; the board has ${now ?? 'not reported a value'}.`);
      else if (now == null)
        out.push(`$${k}=${v} was accepted, but the board did not report it back.`);
      else if (!holds) out.push(`$${k} reads back as ${now}, not ${v}.`);
    }
    return out;
  }

  /**
   * The direction invert mask ($3) after the direction test: each axis answered 'rev' flips its bit.
   * @param {number} start the board's $3
   * @param {Record<string, string>} answers per axis letter: 'ok', 'rev' or 'none'
   * @param {{k: string, bit: number}[]} axes
   * @returns {number}
   */
  function directionMask(start, answers, axes) {
    let mask = start;
    for (const a of axes) if (answers[a.k] === 'rev') mask ^= a.bit;
    return mask;
  }

  /**
   * The jog line of the direction test: a relative move of one axis at its test feed.
   * @param {string} axis X, Y, Z or A
   * @param {number} distance mm or degrees, + or −
   * @returns {string}
   */
  function jogLine(axis, distance) {
    return `$J=G91G21${axis}${distance}F${JOG_FEED[axis] || JOG_FEED.Z}`;
  }

  /**
   * Does the board have the homing order settings ($50–$55) this machine's homing needs? Only Rabbit GRBL and the
   * Grbl_Esp32 builds it comes from have them. The settings the board lists decide. Its names decide only before
   * they are read: Rabbit GRBL 1.6.2 answers $I with [VER:1.1h.20260322], which names no firmware, and says
   * "Rabbit GRBL" in its welcome line alone, which the app sees only when the board starts while connected.
   * @param {{settings?: Record<string, unknown>, ver?: string, welcome?: string}} board
   *   settings: the $ settings read from the board; ver: its [VER:] text; welcome: its welcome line
   * @returns {boolean | null} null: not known yet (no settings read, no firmware name seen)
   */
  function hasHomingOrder(board) {
    const listed = Object.keys(board.settings || {});
    if (listed.length) return listed.includes('50');
    return /rabbit|esp/i.test(`${board.welcome || ''} ${board.ver || ''}`) ? true : null;
  }

  const API = {
    KIND,
    DEFAULT_RATES,
    DEFAULT_S100,
    JOG_FEED,
    BASE,
    maxRate,
    expected,
    same,
    fits,
    toWrite,
    readBackWrong,
    writeProblems,
    directionMask,
    jogLine,
    hasHomingOrder,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBMachineSettings = API;
})(typeof window !== 'undefined' ? window : globalThis);
