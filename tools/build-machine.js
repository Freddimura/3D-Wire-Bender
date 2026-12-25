/* Builds the app's built-in machine (app/machine/<name>.json and <name>.mesh.txt) from a STEP file of the machine's
   visible parts, in the machine frame (mm, nozzle exit at 0,0,0, wire along +X, Z up at A0, pins up).
   Each part's group comes from its name ("head / …", "lift / …", "disc / …", "fixed / …"), else from machproc's guess.
   The disc and pins are only drawn (the planner makes them from the profile and the tooling set), and so is the
   nozzle bushing (the die). Everything else becomes collision boxes through machproc's voxel fill, and the nose, a
   turned part round the wire, cylinders.

   node tools/build-machine.js <machine.step> <out-base> [--name "…"] [--version 5.0] [--note "…"] [--defl 0.1] [--ang 0.35]
   e.g. node tools/build-machine.js sim-lite.step app/machine/wb5 --name "Wire Bender v5" */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const APP = path.join(__dirname, '..', 'app');
const WBMach = require(path.join(APP, 'machproc.js'));

/**
 * The group a part is drawn and checked in, and whether it is only drawn.
 * @param {{name: string, group: string}} p part from machproc.convert
 * @returns {{group: string, hide: boolean, drawOnly: boolean}}
 */
function partRole(p) {
  const named = WBMach.groupFromName(p.name),
    group = named || p.group,
    lower = p.name.toLowerCase();
  /* the pins and bushing change with the tooling set: the app draws the ones in use */
  const tooling = (group === 'disc' && /\bpins?\b/.test(lower)) || /bushing|buchse/.test(lower);
  return { group, hide: tooling, drawOnly: group === 'disc' || tooling };
}

/**
 * The mesh of every part packed into one buffer (positions as Int16 in steps of q mm, indices as Uint16 or Uint32),
 * with each part's offsets in it, as program.js reads them.
 * @param {{pos: Float32Array, idx: Uint32Array}[]} parts
 * @param {number} q
 * @returns {{buf: Buffer, at: {pos: number[], idx: number[]}[]}}
 */
function packMeshes(parts, q) {
  const chunks = [],
    at = [];
  let off = 0;
  const push = (/** @type {Uint8Array} */ u, /** @type {number} */ align) => {
    const pad = (align - (off % align)) % align;
    if (pad) {
      chunks.push(new Uint8Array(pad));
      off += pad;
    }
    const start = off;
    chunks.push(u);
    off += u.byteLength;
    return start;
  };
  for (const p of parts) {
    const pos = new Int16Array(p.pos.length);
    for (let i = 0; i < pos.length; i++) pos[i] = Math.round(p.pos[i] / q);
    const posAt = push(new Uint8Array(pos.buffer), 2);
    const nv = p.pos.length / 3,
      bits = nv < 65536 ? 16 : 32,
      idx = bits === 16 ? Uint16Array.from(p.idx) : Uint32Array.from(p.idx);
    const idxAt = push(new Uint8Array(idx.buffer), bits / 8);
    at.push({ pos: [posAt, pos.length], idx: [idxAt, idx.length, bits] });
  }
  return { buf: Buffer.concat(chunks), at };
}

/**
 * Converts a read STEP (occt-import-js result) into the built-in machine's JSON and mesh text.
 * @param {any} res occt-import-js ReadStepFile result
 * @param {{name: string, version?: string, note?: string, maxBoxes?: number}} meta
 * @returns {{json: any, mesh: string}}
 */
function buildMachine(res, meta) {
  const c = WBMach.convert(res, { maxBoxes: meta.maxBoxes || 60 });
  if (!c.ok || !c.parts) throw new Error(c.reason || 'The STEP file could not be read.');
  WBMach.markWireParts(c.parts);
  const parts = c.parts.filter((p) => !p.wire);
  const roles = parts.map(partRole);
  let ext = 0;
  for (const p of parts) for (const v of p.pos) ext = Math.max(ext, Math.abs(v));
  /* positions as Int16: the smallest step in 0.01 mm that reaches the farthest point */
  const q = Math.max(0.01, Math.ceil((ext / 32000) * 100) / 100);
  const { buf, at } = packMeshes(parts, q);
  const r2 = (/** @type {number} */ v) => Math.round(v * 100) / 100;
  const jsonParts = parts.map((p, i) => ({
    id: i,
    name: p.name,
    group: roles[i].group,
    detail: 'fine',
    tris: p.tris,
    ...(roles[i].hide ? { hide: true } : {}),
    pos: at[i].pos,
    idx: at[i].idx,
    bb: { min: p.bb.min.map(r2), max: p.bb.max.map(r2) },
  }));
  const checked = parts.map((p, i) => ({
    ...p,
    id: i,
    group: roles[i].drawOnly ? 'ignore' : roles[i].group,
  }));
  const model = WBMach.toModel(checked).map((shape) =>
    shape.t === 'cyl'
      ? { ...shape, r: r2(shape.r), lo: r2(shape.lo), hi: r2(shape.hi) }
      : { ...shape, min: shape.min.map(r2), max: shape.max.map(r2) },
  );
  return {
    json: {
      name: meta.name,
      version: meta.version || '',
      note: meta.note || '',
      q,
      liftOffset: 0,
      parts: jsonParts,
      model,
      proxies: [],
    },
    mesh: buf.toString('base64'),
  };
}

/** @param {string[]} argv */
async function main(argv) {
  const [inFile, outBase] = argv.filter(
    (a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'),
  );
  if (!inFile || !outBase) {
    console.error(
      'usage: node tools/build-machine.js <machine.step> <out-base> [--name …] [--version …] [--note …] [--defl 0.1]',
    );
    process.exit(2);
  }
  const opt = (/** @type {string} */ k, /** @type {string} */ d) => {
    const i = argv.indexOf('--' + k);
    return i >= 0 ? argv[i + 1] : d;
  };
  const occt = await require(path.join(APP, 'occt-import-js.js'))({
    locateFile: (/** @type {string} */ p) => path.join(APP, p),
  });
  const res = occt.ReadStepFile(new Uint8Array(fs.readFileSync(inFile)), {
    linearUnit: 'millimeter',
    linearDeflectionType: 'absolute_value',
    linearDeflection: +opt('defl', '0.1'),
    angularDeflection: +opt('ang', '0.35'),
  });
  const { json, mesh } = buildMachine(res, {
    name: opt('name', path.basename(outBase)),
    version: opt('version', ''),
    note: opt('note', ''),
  });
  fs.writeFileSync(outBase + '.json', JSON.stringify(json));
  fs.writeFileSync(outBase + '.mesh.txt', mesh + '\n');
  const groups = /** @type {Record<string, number>} */ ({});
  for (const p of json.parts) groups[p.group] = (groups[p.group] || 0) + 1;
  console.log(
    `${json.parts.length} parts (${Object.entries(groups)
      .map(([g, n]) => `${g} ${n}`)
      .join(
        ', ',
      )}), ${json.parts.reduce((a, p) => a + p.tris, 0)} triangles, ${json.model.length} collision boxes, q ${json.q} mm, mesh ${Math.round(mesh.length / 1024)} KB`,
  );
}

if (require.main === module)
  main(process.argv.slice(2)).catch((e) => {
    console.error(e);
    process.exit(1);
  });

module.exports = { buildMachine, packMeshes, partRole };
