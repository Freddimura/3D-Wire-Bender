/* Wire Bender: reads a machine STEP file off the main thread (OpenCascade via occt-import-js, LGPL; see license.occt*.txt)
   and turns it into parts with collision boxes (machproc.js). */
'use strict';
importScripts('occt-import-js.js', 'machproc.js');
let occtP = null;
onmessage = async (ev) => {
  const { buffer, defl } = ev.data;
  try {
    postMessage({ type: 'progress', msg: 'Starting the STEP reader…' });
    occtP = occtP || occtimportjs({ locateFile: (p) => p });
    const occt = await occtP;
    postMessage({ type: 'progress', msg: 'Reading the file (large assemblies take a minute)…' });
    const res = occt.ReadStepFile(new Uint8Array(buffer), {
      linearUnit: 'millimeter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection: defl || 0.0015,
      angularDeflection: 0.5,
    });
    if (!res || !res.success) {
      postMessage({ type: 'error', msg: 'The STEP file could not be read.' });
      return;
    }
    postMessage({
      type: 'progress',
      msg: `Making collision boxes for ${res.meshes.length} parts…`,
    });
    const c = WBMach.convert(res);
    if (!c.ok) {
      postMessage({ type: 'error', msg: c.reason });
      return;
    }
    const tr = [];
    for (const p of c.parts) {
      tr.push(p.pos.buffer, p.idx.buffer);
    }
    postMessage({ type: 'done', parts: c.parts, tris: c.tris }, tr);
  } catch (e) {
    postMessage({ type: 'error', msg: String((e && e.message) || e) });
  }
};
