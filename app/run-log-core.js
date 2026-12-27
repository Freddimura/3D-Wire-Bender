/* Wire Bender: Control's run log (no DOM; also runs in Node for the tests). One entry per started program:
   when, which part and wire, how it ended, where it stopped, the measurements taken. Kept in this browser
   under wirecam.runlog (the newest MAX_ENTRIES), shown in Control and exported as CSV. Also the line of
   production figures under a batch on the run screen. control.js records the entries as runs start and
   end, and draws the table. */
(function (root) {
  'use strict';
  /* grbl-sender.js has the job states and the duration format */
  const load = typeof require !== 'undefined' ? require : null;
  const sender = () => root.WBGrblSender || load('./grbl-sender.js');

  /* the log keeps this many runs; the table shows the newest SHOWN */
  const MAX_ENTRIES = 400;
  const SHOWN = 80;
  /* a run that has not ended yet */
  const RUNNING = 'running';

  /**
   * @typedef {object} RunEntry
   * @property {number} id
   * @property {number} t0 started
   * @property {number} t1 ended, 0 while running
   * @property {string} file
   * @property {string} part
   * @property {string} material
   * @property {number | null} wireD
   * @property {number | null} bends
   * @property {string} state RUNNING, or the job state it ended in
   * @property {number} lines
   * @property {number} errors
   * @property {string} batch 'i/n' within a batch, '' alone
   * @property {number | null} resume the bend it was resumed from
   * @property {boolean} step
   * @property {boolean} cal a calibration program
   * @property {number | null} [atBend] where a stopped run stopped
   * @property {Record<string, number>} [meas] measured angles
   */

  const cleanNumMap = (/** @type {unknown} */ obj) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
    /** @type {Record<string, number>} */
    const out = {};
    for (const [k, v] of Object.entries(obj))
      if (/^\d{1,4}$/.test(k) && isFinite(Number(v))) out[k] = Number(v);
    return out;
  };
  /**
   * The stored log when the app starts: entries with an id, the newest MAX_ENTRIES. No run survives a closed or
   * crashed app, so an entry that is still running was stopped with it (its end is not known).
   * @param {unknown} saved the parsed wirecam.runlog value
   * @returns {RunEntry[]}
   */
  const cleanRunLog = (saved) =>
    Array.isArray(saved)
      ? saved
          .filter((x) => x && typeof x === 'object' && x.id)
          .slice(-MAX_ENTRIES)
          .map((x) => ({
            ...x,
            wireD: isFinite(Number(x.wireD)) && Number(x.wireD) > 0 ? Number(x.wireD) : null,
            bends: isFinite(Number(x.bends)) && Number(x.bends) > 0 ? Number(x.bends) : null,
            batch: typeof x.batch === 'string' ? x.batch.slice(0, 20) : '',
            resume:
              x.resume != null && isFinite(Number(x.resume)) && Number(x.resume) > 0
                ? Number(x.resume)
                : null,
            atBend:
              x.atBend != null && isFinite(Number(x.atBend)) && Number(x.atBend) > 0
                ? Number(x.atBend)
                : null,
            ...(x.meas ? { meas: cleanNumMap(x.meas) } : {}),
            ...(x.exp ? { exp: cleanNumMap(x.exp) } : {}),
            state: x.state === RUNNING ? sender().JOB.STOPPED : x.state,
          }))
      : [];

  /**
   * The entry for a run that starts now.
   * @param {any} job the loaded job (name, t0, cmds, meta, stepMode)
   * @param {{i: number, n: number}} batch
   * @param {number} now
   * @returns {RunEntry}
   */
  function newEntry(job, batch, now) {
    const m = job.meta || {};
    return {
      id: now,
      t0: job.t0,
      t1: 0,
      file: job.name,
      part: m.part || '',
      material: m.material || '',
      wireD: m.wireD || null,
      bends: m.bends || null,
      state: RUNNING,
      lines: job.cmds.length,
      errors: 0,
      batch: batch.n > 1 ? `${batch.i}/${batch.n}` : '',
      resume: m.resume || null,
      step: !!job.stepMode,
      cal: !!m.calibration,
    };
  }

  /**
   * What is kept about the active run, so it can be resumed after a power loss or a closed tab.
   * @param {any} job
   * @param {string | null} planSignature the plan's hash when the job came from Program
   * @param {number} now
   */
  function activeRecord(job, planSignature, now) {
    const m = job.meta || {};
    return {
      name: job.name,
      part: m.part || '',
      plan: !!m.plan,
      sig: m.plan ? planSignature : null,
      t0: now,
      k: m.k0 || 0,
      dn: m.resume || 1,
      x: null,
      resume: m.resume || null,
    };
  }

  /**
   * Closes an entry when its run ends. Changes the entry.
   * @param {RunEntry} entry
   * @param {string} state the job state it ended in
   * @param {number} errors
   * @param {number | null} atBend where it stopped (null when it finished)
   * @param {number} now
   */
  function endEntry(entry, state, errors, atBend, now) {
    entry.state = state;
    entry.t1 = now;
    entry.errors = errors;
    entry.atBend = atBend;
    return entry;
  }

  /**
   * How a run ended, for the table: the words and the colour.
   * @param {RunEntry} entry
   * @returns {{text: string, level: string}}
   */
  function resultOf(entry) {
    const done = entry.state === sender().JOB.DONE,
      running = entry.state === RUNNING;
    return {
      text:
        (done
          ? 'done'
          : running
            ? 'running'
            : 'stopped' + (entry.atBend ? ' at bend ' + entry.atBend : '')) +
        (entry.errors ? ` · ${entry.errors} err` : ''),
      level: done ? 'ok' : running ? '' : 'warn',
    };
  }

  /**
   * The newest entries, newest first, for the table.
   * @param {RunEntry[]} log
   */
  const shown = (log) => log.slice(-SHOWN).reverse();

  /**
   * The measured angles of a run in words (null when none were taken).
   * @param {RunEntry} entry
   * @param {string} [join] between point and value
   * @param {string} [unit]
   * @param {string} [separator]
   */
  const measuredText = (entry, join = ': ', unit = '°', separator = ', ') =>
    entry.meas
      ? Object.entries(entry.meas)
          .map(([k, v]) => k + join + v + unit)
          .join(separator)
      : null;

  /** @param {unknown} v */
  const csvCell = (v) => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v);

  /**
   * The log as CSV, one row per run.
   * @param {RunEntry[]} log
   * @returns {string}
   */
  function toCsv(log) {
    const header = [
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
      /** @type {unknown[][]} */
      rows = [
        header,
        ...log.map((e) => [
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
          measuredText(e, '=', '', ' ') ?? '',
        ]),
      ];
    return rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
  }

  /**
   * The production figures under a batch: parts made, time each and per hour, when it will be done, wire
   * used, parts per rod and what is left on it, and the feed monitor's top-ups.
   * @param {{times: number[], n: number, rod?: number, used: number}} batch times in s
   * @param {number} wirePerPart mm (0 when unknown)
   * @param {number} now
   * @param {{fixes: number, stops: number} | null} feed the feed monitor's counts when it is connected
   * @returns {string} HTML (numbers only besides the fixed words)
   */
  function productionLine(batch, wirePerPart, now, feed) {
    const dur = sender().formatDuration,
      round = (/** @type {number} */ v) => Math.round(v).toLocaleString(),
      t = batch.times,
      avg = t.length ? t.reduce((a, b) => a + b, 0) / t.length : null,
      made = Math.min(batch.times.length, batch.n),
      left = batch.n - made,
      U = wirePerPart;
    const bits = [`<b>${made} of ${batch.n}</b> made`];
    if (avg) {
      bits.push(`${dur(avg)} each`, `${Math.round(3600 / avg)}/h`);
      if (left > 0)
        bits.push(
          `done about ${new Date(now + avg * left * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
        );
    }
    if (U) bits.push(`${Math.round(((U * batch.n) / 1000) * 10) / 10} m of wire`);
    if (batch.rod && U)
      bits.push(
        `${Math.floor(batch.rod / U)} per rod · ${round(Math.max(0, batch.rod - batch.used))} mm left`,
      );
    if (feed) bits.push(`feed top-ups ${feed.fixes}${feed.stops ? ' · stops ' + feed.stops : ''}`);
    return bits.join(' · ');
  }

  /** @param {number} t */
  const whenText = (t) =>
    new Date(t).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

  const API = {
    MAX_ENTRIES,
    SHOWN,
    RUNNING,
    cleanRunLog,
    newEntry,
    activeRecord,
    endEntry,
    resultOf,
    shown,
    measuredText,
    toCsv,
    productionLine,
    whenText,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBRunLog = API;
})(typeof window !== 'undefined' ? window : globalThis);
