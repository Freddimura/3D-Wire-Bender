/* Wire Bender: Control's job queue (no DOM; also runs in Node for the tests). The queue holds several
   parts, each with a quantity; it is kept in this browser under wirecam.queue. This module decides the
   figures and words around it: which wire each item needs and where the wire changes, the totals, the
   run button's words, and how the parts fit on the feed rods (sim.js rodSim and nestRods): the rods and
   scrap of the current order, a nested order that uses the rods better, and the queue in that order.
   control.js keeps the queue, runs its items and draws it. */
(function (root) {
  'use strict';
  /* sim.js does the rod arithmetic. In the page it loads after control.js, so the first drawing of the
     queue runs without it: then there are no rod figures yet (null). */
  const load = typeof require !== 'undefined' ? require : null;
  const sim = () => root.WBSim || (load ? load('./sim.js') : null);

  /* quantity limits of one item */
  const MIN_QTY = 1;
  const MAX_QTY = 999;
  /* the feed settings used when the feed monitor has none (feed.js FC) */
  const FEED_DEFAULTS = { rodLen: 1000, sensorToExit: 574, toX1: 155, push: true, tail3D: false };
  /* a nested order no better than this many mm of scrap counts as "already as good" */
  const SCRAP_SLACK = 1;
  /* why a queue can't be nested */
  const NO_LENGTH = "Some items have no wire length (not from Program), so they can't be nested.";

  /**
   * @typedef {object} QueueItem
   * @property {string} id
   * @property {number} qty
   * @property {string} name the program's file name
   * @property {string} [part] the part's name
   * @property {string} gcode
   * @property {{wireD?: number, material?: string, U?: number, plan?: unknown}} meta U: wire per part (mm)
   */
  /**
   * @typedef {object} RodConfig
   * @property {number} rodLen usable length of one rod (mm)
   * @property {number} loose mm at a rod's end where the old rod is only pushed
   * @property {boolean} tail3D 3D parts may start in the loose end
   * @property {boolean} pushed each rod is pushed on by the next one, and the joint is cut off between two parts
   */
  /**
   * @typedef {object} RunState
   * @property {boolean} on the queue is running
   * @property {number} k the item running
   * @property {Set<string>} done ids of the finished items
   */

  /**
   * The wire an item needs, as shown: 'Ø2 Steel', 'Steel', or ''.
   * @param {QueueItem} item
   * @returns {string}
   */
  function wireOf(item) {
    const meta = item.meta;
    return (meta && meta.wireD ? 'Ø' + meta.wireD + ' ' : '') + ((meta && meta.material) || '');
  }

  /**
   * True when the next item needs another wire than the current one (or there is no current one).
   * @param {QueueItem | null | undefined} current
   * @param {QueueItem} next
   * @returns {boolean}
   */
  function wireChanges(current, next) {
    return !current || wireOf(current) !== wireOf(next);
  }

  /**
   * The name shown for an item.
   * @param {QueueItem} item
   * @returns {string}
   */
  function itemName(item) {
    return item.part || item.name;
  }

  /**
   * The quantity typed for an item, kept within MIN_QTY..MAX_QTY (1 when it is not a number).
   * @param {unknown} value
   * @returns {number}
   */
  function cleanQty(value) {
    return Math.max(MIN_QTY, Math.min(MAX_QTY, Math.round(Number(value)) || 1));
  }

  /**
   * An item's details as saved: a record, without a wire size, length or material that is not one.
   * @param {unknown} saved
   * @returns {QueueItem['meta']}
   */
  function cleanMeta(saved) {
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    const meta = /** @type {QueueItem['meta']} */ ({ ...saved });
    if (meta.wireD != null && !(Number(meta.wireD) > 0)) delete meta.wireD;
    if (meta.U != null && !(Number(meta.U) > 0)) delete meta.U;
    if (meta.material != null && typeof meta.material !== 'string') delete meta.material;
    return meta;
  }

  /**
   * The saved queue (wirecam.queue) as it may be used: a list of items, each with an id, a quantity in range,
   * text G-code and a meta record. An entry without G-code is dropped; a missing id, name or meta is filled in.
   * A damaged store reads as an empty queue.
   * @param {unknown} saved
   * @returns {QueueItem[]}
   */
  function cleanQueue(saved) {
    if (!Array.isArray(saved)) return [];
    /** @type {QueueItem[]} */
    const out = [];
    const ids = new Set();
    saved.forEach((raw, index) => {
      if (!raw || typeof raw !== 'object') return;
      const entry = /** @type {Record<string, unknown>} */ (raw);
      if (typeof entry.gcode !== 'string' || !entry.gcode.trim()) return;
      let id = typeof entry.id === 'string' && entry.id ? entry.id : `saved-${index}`;
      while (ids.has(id)) id += '-' + index;
      ids.add(id);
      const meta = cleanMeta(entry.meta);
      /** @type {QueueItem} */
      const item = {
        id,
        qty: cleanQty(entry.qty),
        name: typeof entry.name === 'string' && entry.name ? entry.name : 'queued.nc',
        gcode: entry.gcode,
        meta,
      };
      if (typeof entry.part === 'string' && entry.part) item.part = entry.part;
      out.push(item);
    });
    return out;
  }

  /**
   * True when a program turns the head (an A word that is not zero outside comments): a 3D part.
   * @param {string | null | undefined} gcode
   * @returns {boolean}
   */
  function is3D(gcode) {
    return String(gcode || '')
      .split('\n')
      .some(
        (line) =>
          !/^\s*[;(]/.test(line) &&
          /A-?\d*\.?\d*[1-9]/.test(line.replace(/\(.*?\)/g, '').replace(/;.*/, '')),
      );
  }

  /**
   * The rods as the feed settings describe them. Without rod-to-rod pushing the wire from the sensor to
   * the exit is lost on every rod, and 3D parts may start anywhere; with pushing the whole rod is used,
   * but its last `loose` mm (sensor to exit less the distance to the first bend) is only pushed.
   * @param {Partial<typeof FEED_DEFAULTS> | null | undefined} feed feed.js FC, or null without the feed monitor
   * @returns {RodConfig}
   */
  function rodConfig(feed) {
    const config = feed || FEED_DEFAULTS;
    const rodLen = Number(config.rodLen) || 1000;
    const sensorToExit = Number(config.sensorToExit) || 574;
    return config.push === false
      ? { rodLen: Math.max(1, rodLen - sensorToExit), loose: 0, tail3D: true, pushed: false }
      : {
          rodLen,
          loose: Math.max(0, sensorToExit - (Number(config.toX1) || 155)),
          tail3D: !!config.tail3D,
          pushed: true,
        };
  }

  /**
   * Parts and wire (mm) of the whole queue; wire counts only items with a known length.
   * @param {QueueItem[]} queue
   * @returns {{parts: number, wire: number}}
   */
  function totals(queue) {
    return {
      parts: queue.reduce((sum, item) => sum + item.qty, 0),
      wire: queue.reduce((sum, item) => sum + (item.meta.U || 0) * item.qty, 0),
    };
  }

  /**
   * How an item's row is marked: 'done', 'now' (running) or ''.
   * @param {QueueItem} item
   * @param {number} index
   * @param {RunState} state
   * @returns {'done' | 'now' | ''}
   */
  function itemStatus(item, index, state) {
    if (state.done.has(item.id)) return 'done';
    return state.on && index === state.k ? 'now' : '';
  }

  /**
   * What the end of a run means for a running queue: 'next' or 'finished' when it was the last part of the queue's
   * item, null when the queue stays where it is (the part was stopped, more parts of the item to make, a check run,
   * or a program that is not the queue's item).
   * @param {QueueItem[]} queue
   * @param {RunState} state
   * @param {{item?: string, finished: boolean, lastPart: boolean, check: boolean}} run item: the id of the queue
   *   item the program was loaded for
   * @returns {'next' | 'finished' | null}
   */
  function afterRun(queue, state, run) {
    const item = queue[state.k];
    if (!state.on || run.check || !item || run.item !== item.id) return null;
    if (!run.finished || !run.lastPart) return null;
    return state.k + 1 >= queue.length ? 'finished' : 'next';
  }

  /**
   * The run button's words.
   * @param {QueueItem[]} queue
   * @param {RunState} state
   * @returns {string}
   */
  function runLabel(queue, state) {
    if (state.on) return `Running item ${state.k + 1} of ${queue.length}`;
    if (queue.every((item) => state.done.has(item.id))) return 'Run it again';
    return state.done.size ? 'Run the rest' : 'Run the queue';
  }

  /**
   * The item the run button starts: the first not done, or the first after all are done (then the
   * finished marks are cleared: `restart`).
   * @param {QueueItem[]} queue
   * @param {Set<string>} done
   * @returns {{index: number, restart: boolean}}
   */
  function firstToRun(queue, done) {
    const index = queue.findIndex((item) => !done.has(item.id));
    return index < 0 ? { index: 0, restart: true } : { index, restart: false };
  }

  /**
   * The queue's items grouped by wire, in the order each wire first appears.
   * @param {QueueItem[]} queue
   * @returns {{wire: string, items: QueueItem[]}[]}
   */
  function wireGroups(queue) {
    /** @type {{wire: string, items: QueueItem[]}[]} */
    const groups = [];
    for (const item of queue) {
      const wire = wireOf(item);
      let group = groups.find((g) => g.wire === wire);
      if (!group) groups.push((group = { wire, items: [] }));
      group.items.push(item);
    }
    return groups;
  }

  /**
   * True when every item knows its wire length (it came from Program), which nesting needs.
   * @param {QueueItem[]} queue
   * @returns {boolean}
   */
  function canNest(queue) {
    return !queue.some((item) => !(item.meta && Number(item.meta.U) > 0));
  }

  /**
   * Rods and scrap of the queue in its current order (each wire on its own rods), or null when it
   * is empty, an item has no length, a part is longer than a rod, or sim.js has not loaded yet.
   * @param {QueueItem[]} queue
   * @param {RodConfig} rods
   * @returns {{rods: number, scrap: number, scrapPct: number} | null}
   */
  function rodUse(queue, rods) {
    const simulator = sim();
    if (!queue.length || !simulator || !canNest(queue)) return null;
    let count = 0,
      scrap = 0;
    for (const group of wireGroups(queue)) {
      const sequence = [];
      for (const item of group.items) {
        const threeD = is3D(item.gcode);
        for (let k = 0; k < item.qty; k++) sequence.push({ U: item.meta.U, threeD });
      }
      const result = simulator.rodSim(sequence, rods);
      if (!isFinite(result.rods)) return null;
      count += result.rods;
      scrap += result.scrap;
    }
    return { rods: count, scrap, scrapPct: (scrap / (count * rods.rodLen)) * 100 };
  }

  /**
   * @typedef {object} NestedRod
   * @property {string[]} parts item ids in cutting order
   * @property {number} used
   * @property {number} scrap
   */
  /**
   * @typedef {object} Nesting
   * @property {{wire: string, rods: NestedRod[]}[]} groups
   * @property {number} rods
   * @property {number} scrap
   * @property {number} scrapPct
   */
  /**
   * The queue nested on rods (sim.js nestRods per wire), or {error} in words (noLength: an item has no
   * wire length, which is a hint rather than an error).
   * @param {QueueItem[]} queue
   * @param {RodConfig} rods
   * @returns {Nesting | {error: string, noLength?: boolean}}
   */
  function nest(queue, rods) {
    if (!canNest(queue)) return { error: NO_LENGTH, noLength: true };
    const simulator = sim();
    if (!simulator) return { error: 'The planner has not loaded yet.' };
    const groups = [];
    let count = 0,
      scrap = 0;
    for (const group of wireGroups(queue)) {
      const result = simulator.nestRods(
        group.items.map((item) => ({
          key: item.id,
          U: item.meta.U,
          threeD: is3D(item.gcode),
          qty: item.qty,
        })),
        rods,
      );
      if (result.err) return { error: result.err };
      groups.push({ wire: group.wire, rods: result.rods });
      count += result.rods.length;
      scrap += result.scrap;
    }
    return { groups, rods: count, scrap, scrapPct: (scrap / (count * rods.rodLen)) * 100 };
  }

  /**
   * True when the current order already uses as few rods and no more scrap than the nesting.
   * @param {{rods: number, scrap: number} | null} current
   * @param {{rods: number, scrap: number}} nested
   * @returns {boolean}
   */
  function alreadyAsGood(current, nested) {
    return !!current && current.rods <= nested.rods && current.scrap <= nested.scrap + SCRAP_SLACK;
  }

  /**
   * A rod's parts as runs of the same item: ['a','a','b'] → [{id:'a', count:2}, {id:'b', count:1}].
   * @param {string[]} parts
   * @returns {{id: string, count: number}[]}
   */
  function partRuns(parts) {
    /** @type {{id: string, count: number}[]} */
    const runs = [];
    for (const id of parts) {
      const last = runs[runs.length - 1];
      if (last && last.id === id) last.count++;
      else runs.push({ id, count: 1 });
    }
    return runs;
  }

  /**
   * The queue in the nested order: one item per run of the same part, copied from the original with a
   * new id (newId(k) for the k-th new item) and the run's length as its quantity.
   * @param {QueueItem[]} queue
   * @param {Nesting} nesting
   * @param {(k: number) => string} newId
   * @returns {QueueItem[]}
   */
  function nestedQueue(queue, nesting, newId) {
    const byId = Object.fromEntries(queue.map((item) => [item.id, item]));
    /** @type {(QueueItem & {source: string})[]} */
    const items = [];
    let k = 0;
    for (const group of nesting.groups)
      for (const rod of group.rods)
        for (const id of rod.parts) {
          const last = items[items.length - 1];
          if (last && last.source === id) last.qty++;
          else
            items.push({
              ...JSON.parse(JSON.stringify(byId[id])),
              id: newId(k++),
              source: id,
              qty: 1,
            });
        }
    return items.map(({ source, ...item }) => item);
  }

  const API = {
    MIN_QTY,
    MAX_QTY,
    FEED_DEFAULTS,
    NO_LENGTH,
    wireOf,
    wireChanges,
    itemName,
    cleanQty,
    cleanQueue,
    is3D,
    rodConfig,
    totals,
    itemStatus,
    afterRun,
    runLabel,
    firstToRun,
    wireGroups,
    canNest,
    rodUse,
    nest,
    alreadyAsGood,
    partRuns,
    nestedQueue,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBQueue = API;
})(typeof window !== 'undefined' ? window : globalThis);
