/* Wire Bender: a table of English text with its German, for the text-de-*.js modules (no DOM; also runs in Node
   for the tests). A row is [English, German]. The English may hold slots for what changes:
     {}   any text, kept as it is (a name, a file, a number with its unit)
     {n}  one number
     {t}  text that has German of its own, in this table or another (a state, a material, a reason)
     {T}  the same, but the row only applies when that text has German (for a row that is nearly all slots)
     {l}  a list with commas, each item looked up the same way
     {s}  the plural s, there or not
     {?}  text that may be missing
     {…}  the end of a text that was cut off (feed.js cuts a system notification after 140 characters): the
          German leaves it out
   The German names the slots by their place, {1}, {2}, …, and picks a word by a count with {1:one|many}: the
   first word when slot 1 is the number 1 (or a plural s that is not there), the second otherwise.
     ['Opened “{}”', '„{1}“ geöffnet']
     ['{n} of {n} simulations', '{1} von {2} Simulationen']
     ['{n} close call{s}', '{1} {1:Engstelle|Engstellen}']
   Whole piece by whole piece, as i18n.js meets the text on the page. Text the table does not know stays
   English (null). */
(function (root) {
  'use strict';
  const NUMBER = String.raw`[+−-]?\d+(?:\.\d+)?`;
  const SLOT = /\{(n|t|T|l|s|\?|…)?\}/g;
  const KINDS = {
    '': '(.+?)',
    n: `(${NUMBER})`,
    t: '(.+?)',
    T: '(.+?)',
    l: '(.+?)',
    s: '(s?)',
    '?': '(.*?)',
    '…': '(.*)',
  };
  /* {2} or {2:one|many} in the German */
  const PLACE = /\{(\d+)(?::([^|}]*)\|([^}]*))?\}/g;

  /** @param {unknown} text */
  const clean = (text) =>
    String(text == null ? '' : text)
      .trim()
      .replace(/\s+/g, ' ');
  /** @param {string} text */
  const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /**
   * One row with slots as a pattern.
   * @param {string} en
   * @param {string} de
   */
  function pattern(en, de) {
    /** @type {string[]} */
    const kinds = [];
    let source = '';
    let fixed = '';
    let last = 0;
    for (const slot of en.matchAll(SLOT)) {
      const before = en.slice(last, slot.index);
      source += literal(before) + KINDS[slot[1] || ''];
      fixed += before;
      kinds.push(slot[1] || '');
      last = slot.index + slot[0].length;
    }
    source += literal(en.slice(last));
    fixed += en.slice(last);
    return { en, de, kinds, fixed: fixed.length, re: new RegExp(`^${source}$`) };
  }

  /**
   * The German of a row with the slots' values in their places.
   * @param {string} german
   * @param {string[]} values
   * @param {string[]} kinds
   * @param {(text: string) => string | null} [inner] looks up a {t} slot and the items of a {l} slot
   */
  function fill(german, values, kinds, inner) {
    return german.replace(PLACE, (_, place, one, many) => {
      const value = values[+place - 1] == null ? '' : values[+place - 1];
      const kind = kinds[+place - 1];
      if (many != null) {
        const single = kind === 's' ? value === '' : value === '1';
        return single ? one : many;
      }
      if (!inner) return value;
      if (kind === 't' || kind === 'T') return inner(value) || value;
      if (kind === 'l')
        return value
          .split(', ')
          .map((item) => inner(item) || item)
          .join(', ');
      return value;
    });
  }

  /** @type {Array<(text: unknown) => string | null>} the tables of the app, for the slots of the other tables */
  const made = [];

  /**
   * @param {Array<[string, string]>} rows English and German
   * @param {(text: string) => string | null} [other] what a {t} or {l} slot may also be. A table of the app gives the
   *   function known below; a table without it stands alone
   * @returns {{ rows: Array<[string, string]>, translate: (text: unknown) => string | null }}
   */
  function make(rows, other) {
    /** @type {Map<string, string>} */
    const exact = new Map();
    const patterns = [];
    for (const [en, de] of rows) {
      if (en.search(SLOT) < 0) exact.set(clean(en), de);
      else patterns.push(pattern(clean(en), de));
    }
    /* the row with the most fixed text first, so a general row never takes a more exact one's text */
    patterns.sort((a, b) => b.fixed - a.fixed);

    /** @param {string} text */
    const inner = (text) => translate(text) || (other ? other(text) : null);

    /** @param {unknown} text @returns {string | null} */
    function translate(text) {
      const key = clean(text);
      if (!key) return null;
      const whole = exact.get(key);
      if (whole != null) return whole === key ? null : whole;
      for (const row of patterns) {
        const found = row.re.exec(key);
        if (!found) continue;
        const values = found.slice(1).map((value) => (value == null ? '' : value));
        /* a {T} slot holds text that has German itself: without it the row is not meant for this text */
        if (row.kinds.some((kind, index) => kind === 'T' && !inner(values[index]))) continue;
        const out = fill(row.de, values, row.kinds, inner);
        return out === key ? null : out;
      }
      return null;
    }
    if (other) made.push(translate);
    return { rows, translate };
  }

  /**
   * A row's English with its slots filled, and the German that must come out: what the tests check each row with.
   * @param {[string, string]} row
   * @param {{ text?: string, number?: string, plural?: boolean, known?: [string, string] }} [values] known: a
   *   piece of text with its German, for a {T} slot
   */
  function sample([en, de], values) {
    const text = (values && values.text) || 'Xq7';
    const looked = (values && values.known) || [text, text];
    const number = (values && values.number) || '12.5';
    const plural = !values || values.plural !== false;
    /** @type {string[]} */
    const filled = [];
    /** @type {string[]} */
    const kinds = [];
    const english = clean(en).replace(SLOT, (_, kind) => {
      kinds.push(kind || '');
      filled.push(
        kind === 'n'
          ? number
          : kind === 's'
            ? plural
              ? 's'
              : ''
            : kind === 'T'
              ? looked[1]
              : text,
      );
      return kind === 'T' ? looked[0] : filled[filled.length - 1];
    });
    return { english, german: fill(de, filled, kinds) };
  }

  /* what a {t} or {l} slot may hold that the table itself does not know: a material or the reason of a refusal
     (safety-de.js), a part of the built-in machine or a piece of the job's text (text-de.js), a label, or a text of
     another table. The labels are in i18n.js, which loads after the tables and hands them over */
  /** @type {Record<string, string>} */
  let labels = {};
  /** @param {Record<string, string>} table English label → German */
  function useLabels(table) {
    labels = table;
  }
  const load = typeof require !== 'undefined' ? require : null;
  const safetyText = /** @type {any} */ (root).WBSafetyDE || (load ? load('./safety-de.js') : null);
  const jobText = /** @type {any} */ (root).WBTextDE || (load ? load('./text-de.js') : null);
  /** @param {string} text @returns {string | null} */
  function fromTables(text) {
    for (const translate of made) {
      const german = translate(text);
      if (german) return german;
    }
    return null;
  }
  /** @param {string} text @returns {string | null} */
  function known(text) {
    const why = safetyText ? safetyText.reason(text) : text;
    if (why !== text) return why;
    return (
      (safetyText && safetyText.MATERIAL[text]) ||
      (jobText && (jobText.partGerman(text) || jobText.translate(text))) ||
      (Object.hasOwn(labels, text) ? labels[text] : null) ||
      fromTables(text)
    );
  }

  const API = { make, sample, clean, known, useLabels };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else /** @type {any} */ (root).WBTextTable = API;
})(typeof window !== 'undefined' ? window : globalThis);
