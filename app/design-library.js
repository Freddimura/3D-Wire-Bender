/* Wire Bender: the parts library's decisions (no DOM; also runs in Node for the tests): which parts a search
   and a folder show and in what order, the record saved for a part, the versions it keeps, the part info
   fields, and the records made by Copy and by a library import. design.js draws the list and saves the
   records through WBHost.parts. */
(function (root) {
  'use strict';
  /* design-core.js loads three.js, which the type check must not read: hence the require through a variable */
  const load = typeof require !== 'undefined' ? require : null;
  const core = root.WBDesignCore || load('./design-core.js');
  const { num } = core;

  /* a part keeps this many earlier versions */
  const MAX_VERSIONS = 10;
  /* the folder filter value for parts without a folder */
  const NO_FOLDER = '-';
  /* part info limits: folder name, tags, tag length, notes */
  const INFO_LIMITS = Object.freeze({ folder: 40, tags: 12, tag: 24, notes: 2000 });

  /**
   * @typedef {{id?: string, name?: string, material?: string, folder?: string | null, tags?: string[] | null,
   *   notes?: string | null, length?: unknown, bends?: unknown, updated?: unknown, wireD?: unknown,
   *   pts?: {x: number, y: number, z: number, r: number}[], versions?: object[]}} LibraryPart
   */

  /**
   * The folders in use, sorted.
   * @param {LibraryPart[]} all
   * @returns {string[]}
   */
  const folders = (all) =>
    /** @type {string[]} */ ([...new Set(all.map((d) => d.folder).filter(Boolean))].sort());

  /**
   * The parts in a folder ('' = all, NO_FOLDER = none) whose name, material, tags, folder or notes contain
   * the search text.
   * @param {LibraryPart[]} all
   * @param {string} query
   * @param {string} folder
   * @returns {LibraryPart[]}
   */
  function matchParts(all, query, folder) {
    const q = query.trim().toLowerCase();
    return all.filter(
      (d) =>
        (!folder || (folder === NO_FOLDER ? !d.folder : d.folder === folder)) &&
        (!q ||
          [d.name, d.material, (d.tags || []).join(' '), d.folder, d.notes]
            .join(' ')
            .toLowerCase()
            .includes(q)),
    );
  }

  /**
   * Sorts the list in place: 'name', 'length' or (anything else) the most recently saved first.
   * @param {LibraryPart[]} list
   * @param {string} by
   * @returns {LibraryPart[]}
   */
  const sortParts = (list, by) =>
    list.sort(
      by === 'name'
        ? (a, b) => String(a.name).localeCompare(String(b.name))
        : by === 'length'
          ? (a, b) => num(a.length) - num(b.length)
          : (a, b) => num(b.updated) - num(a.updated),
    );

  /**
   * The record saved for a part, with the figures from Design's check.
   * @param {any} part
   * @param {{dev: number, bends: number, V: any[], iss: {lvl: string}[]}} check
   * @param {number} now
   */
  function partRecord(part, check, now) {
    return {
      name: part.name,
      material: part.material,
      wireD: part.wireD,
      units: 'mm',
      pts: part.pts.map((/** @type {object} */ p) => ({ ...p })),
      corr: part.corr ? { ...part.corr } : null,
      params: part.params ? part.params.map((/** @type {object} */ q) => ({ ...q })) : null,
      cons: part.cons ? part.cons.map((/** @type {object} */ q) => ({ ...q })) : null,
      folder: part.folder || null,
      tags: part.tags ? part.tags.slice() : null,
      notes: part.notes || null,
      tol: part.tol || null,
      corrLog: part.corrLog || null,
      family: part.family || null,
      closed: part.closed || null,
      length: +check.dev.toFixed(3),
      bends: check.bends,
      lra: check.V.map((v, i) => ({
        i,
        L: v.L == null ? null : +v.L.toFixed(4),
        R: v.R == null ? null : +v.R.toFixed(3),
        A: v.A == null ? null : +v.A.toFixed(3),
        r: v.r,
      })),
      errors: check.iss.filter((x) => x.lvl === 'err').length,
      updated: now,
      v: 1,
    };
  }

  /** @param {{x: number, y: number, z: number, r: number}[]} pts */
  const shapeKey = (pts) => JSON.stringify(pts.map((q) => [q.x, q.y, q.z, q.r]));

  /**
   * The versions a part keeps when it is saved over its library record prev (none for a new part or a
   * copy): the saved one becomes a version when its shape changed.
   * @param {any} prev
   * @param {{x: number, y: number, z: number, r: number}[]} pts the shape being saved
   * @returns {object[]}
   */
  function versionsAfterSave(prev, pts) {
    if (!prev) return [];
    const kept = (prev.versions || []).slice(0, MAX_VERSIONS);
    if (!prev.pts || shapeKey(prev.pts) === shapeKey(pts)) return kept;
    const version = {
      t: num(prev.updated),
      name: prev.name,
      wireD: prev.wireD,
      material: prev.material,
      pts: prev.pts,
      corr: prev.corr || null,
      corrLog: prev.corrLog || null,
      params: prev.params || null,
      cons: prev.cons || null,
      tol: prev.tol || null,
      family: prev.family || null,
      closed: prev.closed || null,
    };
    return [version, ...kept].slice(0, MAX_VERSIONS);
  }

  /**
   * The part info fields as typed (folder, comma-separated tags, notes), within their limits; a field left
   * empty is undefined.
   * @param {string} folderText
   * @param {string} tagsText
   * @param {string} notesText
   * @returns {{folder?: string, tags?: string[], notes?: string}}
   */
  function partInfo(folderText, tagsText, notesText) {
    const folder = folderText.trim(),
      tags = tagsText
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
    return {
      folder: folder ? folder.slice(0, INFO_LIMITS.folder) : undefined,
      tags: tags.length
        ? tags.slice(0, INFO_LIMITS.tags).map((x) => x.slice(0, INFO_LIMITS.tag))
        : undefined,
      notes: notesText.trim() ? notesText.slice(0, INFO_LIMITS.notes) : undefined,
    };
  }

  /**
   * Copy: the same part under a new name, without its versions.
   * @param {LibraryPart} source
   * @param {number} now
   * @param {string} [word] the word after the name, in the interface language ("copy")
   */
  function copyRecord(source, now, word = 'copy') {
    const rec = { ...source, name: `${source.name} ${word}`, updated: now, versions: [] };
    delete rec.id;
    return rec;
  }

  /* an id from an imported file is kept when it is safe as a file name and not taken */
  const IMPORT_ID = /^[\w.~:@+-]{1,80}$/;

  /**
   * The parts of a library file to import, each with the id it is saved under. Parts with fewer than two
   * points are skipped.
   * @param {unknown} file the parsed file: a list of parts, or {parts: [...]}
   * @param {Set<string>} taken ids already in the library
   * @param {() => string} newId
   * @param {number} now
   * @returns {{id: string, rec: object}[] | null} null when the file holds no list of parts
   */
  function importRecords(file, taken, newId, now) {
    const list = Array.isArray(file) ? file : file && /** @type {any} */ (file).parts;
    if (!Array.isArray(list)) return null;
    const out = [];
    for (const src of list) {
      const p = core.cleanPart(src);
      if (p.pts.length < 2) continue;
      const id = src.id && !taken.has(src.id) && IMPORT_ID.test(src.id) ? src.id : newId();
      const rec = {
        ...p,
        id: undefined,
        units: 'mm',
        length: num(src.length),
        bends: num(src.bends),
        updated: num(src.updated) || now,
        versions: Array.isArray(src.versions) ? src.versions.slice(0, MAX_VERSIONS) : [],
        corr: p.corr || null,
        params: p.params || null,
        cons: p.cons || null,
        folder: p.folder || null,
        tags: p.tags || null,
        notes: p.notes || null,
      };
      delete rec.id;
      out.push({ id, rec });
    }
    return out;
  }

  /**
   * The ids an imported setup may not write over: parts of the library that are not the same save as the part
   * with that id in the file. The file's part then gets an id of its own, so neither is lost.
   * @param {{id: string, updated?: number}[]} stored
   * @param {{id?: string, updated?: number}[]} incoming
   * @returns {Set<string>}
   */
  function takenIds(stored, incoming) {
    const saves = new Map(incoming.map((x) => [x.id, x.updated]));
    return new Set(stored.filter((x) => saves.get(x.id) !== x.updated).map((x) => x.id));
  }

  /**
   * A small isometric outline of a part for its library row (SVG markup, '' under two points).
   * @param {{x: number, y: number, z: number}[] | undefined} pts
   * @returns {string}
   */
  function thumbnail(pts) {
    if (!pts || pts.length < 2) return '';
    const c = Math.cos(Math.PI / 6),
      pr = pts.map((p) => [(p.x - p.y) * c, -(p.z + (p.x + p.y) * 0.5)]);
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const [x, y] of pr) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const s = Math.max(x1 - x0, y1 - y0, 1),
      pad = s * 0.12;
    return `<svg viewBox="${x0 - pad} ${y0 - pad} ${s + 2 * pad} ${s + 2 * pad}" aria-hidden="true"><polyline points="${pr.map((q) => q.map((v) => v.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="currentColor" stroke-width="${(s / 22).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  const API = {
    MAX_VERSIONS,
    NO_FOLDER,
    INFO_LIMITS,
    folders,
    matchParts,
    sortParts,
    partRecord,
    versionsAfterSave,
    partInfo,
    copyRecord,
    importRecords,
    takenIds,
    thumbnail,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBDesignLibrary = API;
})(typeof window !== 'undefined' ? window : globalThis);
