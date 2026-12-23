/* Wire Bender: a table of English text with its German, for the text-de-*.js modules (no DOM; also runs in Node
   for the tests). A row is [English, German]. The English may hold slots for what changes: {} is any text and
   stays as it is (a name, a file, a number with its unit), {n} is one number, {t} is text that is itself looked
   up in the table (a state, a material). The German names the slots by their place: {1}, {2}, …
     ['Opened “{}”', '„{1}“ geöffnet']
     ['{n} of {n} simulations', '{1} von {2} Simulationen']
   Whole piece by whole piece, as i18n.js meets the text on the page. Text the table does not know stays
   English (null). */
(function (root) {
  'use strict';
  const NUMBER = String.raw`[+−-]?\d+(?:\.\d+)?`;
  const SLOT = /\{(n|t)?\}/g;
  const KINDS = { '': '(.+?)', n: `(${NUMBER})`, t: '(.+?)' };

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
   * @param {Array<[string, string]>} rows English and German
   * @returns {{ rows: Array<[string, string]>, translate: (text: unknown) => string | null }}
   */
  function make(rows) {
    /** @type {Map<string, string>} */
    const exact = new Map();
    const patterns = [];
    for (const [en, de] of rows) {
      if (en.search(SLOT) < 0) exact.set(clean(en), de);
      else patterns.push(pattern(clean(en), de));
    }
    /* the row with the most fixed text first, so a general row never takes a more exact one's text */
    patterns.sort((a, b) => b.fixed - a.fixed);

    /** @param {unknown} text @returns {string | null} */
    function translate(text) {
      const key = clean(text);
      if (!key) return null;
      const whole = exact.get(key);
      if (whole != null) return whole === key ? null : whole;
      for (const row of patterns) {
        const found = row.re.exec(key);
        if (!found) continue;
        const out = row.de.replace(/\{(\d+)\}/g, (_, place) => {
          const value = found[+place] == null ? '' : found[+place];
          return row.kinds[+place - 1] === 't' ? translate(value) || value : value;
        });
        return out === key ? null : out;
      }
      return null;
    }
    return { rows, translate };
  }

  /**
   * A row's English with its slots filled, and the German that must come out: what the tests check each row with.
   * @param {[string, string]} row
   * @param {{ text?: string, number?: string }} [fill]
   */
  function sample([en, de], fill) {
    const text = (fill && fill.text) || 'Xq7';
    const number = (fill && fill.number) || '12.5';
    /** @type {string[]} */
    const values = [];
    const english = clean(en).replace(SLOT, (_, kind) => {
      values.push(kind === 'n' ? number : text);
      return values[values.length - 1];
    });
    return { english, german: de.replace(/\{(\d+)\}/g, (_, place) => values[+place - 1]) };
  }

  const API = { make, sample, clean };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else /** @type {any} */ (root).WBTextTable = API;
})(typeof window !== 'undefined' ? window : globalThis);
