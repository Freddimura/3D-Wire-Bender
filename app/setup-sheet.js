/* Wire Bender: the setup sheet (Program › Setup sheet): a page to print for the operator, with the wire and the
   tooling to fit, where to start, every bend, and a picture of the finished part. It is a file of its own, which
   i18n.js never sees, so each piece of text goes through `say` here (rows "sheet: …" in text-de-program.js).
   No DOM; also runs in Node for the tests. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const { fx } = /** @type {any} */ (root).WBSimNotes || (load ? load('./sim-notes.js') : {});

  const STYLE =
    'body{font:13px/1.45 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:22px;margin:0}table{border-collapse:collapse;width:100%;margin-top:10px}td,th{border:1px solid #bbb;padding:4px 6px;text-align:right}th{background:#eee}td:first-child,th:first-child{text-align:center}.g{display:grid;grid-template-columns:1fr 1fr;gap:6px 18px;margin:12px 0}.g b{display:block;font-size:18px}img{width:100%;border:1px solid #ccc;border-radius:6px}@media print{body{margin:10mm}}';
  const HEADS = ['Bend', 'Point', 'Angle', 'Disc', 'Head A', 'Feed X', 'Side', 'Clear mm'];

  /**
   * @typedef {object} Sheet
   * @property {any} plan the plan (sim.js)
   * @property {any[]} bends the bends of the drawing in bending order, a curve made in steps as one (program.js prepCues)
   * @property {string} status what the simulation found, in words
   * @property {string} springback where the springback values come from, in words
   * @property {string} time the run time, such as 0:12
   * @property {string} made when the sheet was made
   * @property {string} image the picture of the finished part, as a data URL
   */
  /**
   * @typedef {object} Words the page's helpers (WBU in ui.js) and its language
   * @property {(text: string, place?: string) => string} say
   * @property {(text: string) => string} esc
   * @property {string} lang
   */

  /** What the operator fits and checks first: a label and its value each. @param {Sheet} sheet @param {Words} words */
  function facts({ plan, status, springback, time }, { say }) {
    const { T, part } = plan,
      here = (/** @type {string} */ text) => say(text, 'sheet'),
      closest = plan.minC >= 0 && isFinite(plan.minC) ? `closest ${fx(plan.minC, 1)} mm` : '';
    return [
      ['Wire', here(`Ø${fx(T.wireD)} mm ${part.material || ''}`.trim())],
      [
        'Tooling set',
        here(`${T.set || '?'} (pin head Ø${fx(T.head, 1)}, $100 ${T.s100 ? fx(T.s100, 2) : '?'})`),
      ],
      ['Nozzle bushing', here(`${fx(T.bore)} × ${T.bushOD} mm, exit R ${fx(T.rn)}`)],
      ['Springback', `${here(`${fx(T.sb.k, 2)} % + ${fx(T.sb.c, 2)}°`)} (${say(springback)})`],
      ['Wire length', here(`${fx(plan.U, 1)} mm`)],
      ['Run time', time],
      ['Simulation', closest ? `${say(status)}, ${here(closest)}` : say(status)],
      ['Start from', here(plan.rev ? 'last point of the drawing' : 'first point of the drawing')],
    ].map(([label, value]) => [here(label), value]);
  }

  /** The cells of one bend, in the order of HEADS. @param {any} bend @param {Words} words @returns {string[]} */
  function cells({ dn, pt, theta, step, bends, first, min }, { say }) {
    const side = first.s < 0 ? '−' : '+';
    return [
      String(dn),
      String(pt),
      `${fx(theta, 1)}°`,
      step ? `R ${fx(step.R, 1)}, ${bends.length} steps` : `${fx(first.s * first.zcmd, 2)}°`,
      `${fx(first.A, 1)}°`,
      fx(first.X, 2),
      first.shift && !step ? `${side} shift` : side,
      min < 0 ? 'HIT' : fx(min, 1),
    ].map((text) => say(text, 'sheet'));
  }

  /**
   * The setup sheet as an HTML page.
   * @param {Sheet} sheet
   * @param {Words} words
   * @returns {string}
   */
  function html(sheet, words) {
    const { esc, say, lang } = words,
      here = (/** @type {string} */ text) => esc(say(text, 'sheet')),
      name = sheet.plan.part.name || '';
    const row = (/** @type {string} */ tag, /** @type {string[]} */ texts) =>
      `<tr>${texts.map((text) => `<${tag}>${esc(text)}</${tag}>`).join('')}</tr>`;
    return `<!DOCTYPE html><html lang="${esc(lang)}"><head><meta charset="utf-8"><title>${here(`Setup sheet: ${name || 'part'}`)}</title><style>${STYLE}</style></head><body>
    <h1>${name ? esc(name) : here('Wire part')}</h1><div>Wire Bender · ${esc(sheet.made)}</div>
    <div class="g">${facts(sheet, words)
      .map(([label, value]) => `<div>${esc(label)}<b>${esc(value)}</b></div>`)
      .join('')}</div>
    <img src="${esc(sheet.image)}" alt="${here('Finished part in the machine')}"><table><thead>${row(
      'th',
      HEADS.map((head) => say(head, 'sheet')),
    )}</thead><tbody>${sheet.bends.map((bend) => row('td', cells(bend, words))).join('')}</tbody></table>
    <p>${here('Before running: home the machine, check G54 (Z0 = pins straddle the wire, A0 = bend plane horizontal), fit the tooling above, tip flush with the nozzle.')}</p></body></html>`;
  }

  const API = { html };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else /** @type {any} */ (root).WBSetupSheet = API;
})(typeof window !== 'undefined' ? window : globalThis);
