/* Wire Bender: Program workspace. Plans the bend sequence, simulates every move against the machine model
   (sim.js), plays it back in 3D with motion cues, writes the G-code, calibrates springback, applies measured
   corrections, imports the real machine from CAD, and lends its 3D view to the run screen in Control. */
(() => {
  'use strict';
  const S = window.WBSim;
  /* hardware insights: what the wire hits, machine changes to try (program-insights.js) */
  const Insights = window.WBProgramInsights;
  /* the springback calibration wizard's angles, test program and bends (program-calibration.js) */
  const Cal = window.WBProgramCalibration;
  /* Measure: corrections from measured parts, the rod test (program-measure.js) */
  const Measure = window.WBProgramMeasure;
  const $ = (s) => document.querySelector(s),
    $$ = (s) => [...document.querySelectorAll(s)];
  /* shared helpers live in ui.js */
  const { esc, LS, clamp, GAUGES } = window.WBU;
  let toastT;
  const toast = (t, o) => {
    if (window.WBMsg) return window.WBMsg(t, o);
    const e = $('#toast');
    e.textContent = t;
    e.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => (e.hidden = true), 2800);
  };
  const DEG = Math.PI / 180;
  if (!S || !window.THREE) {
    const m = $('#pmsg');
    if (m) {
      m.hidden = false;
      m.textContent = 'The simulator could not load. Reload the page.';
    }
    return;
  }
  const fx = S.fx;
  const mmss = (s) => {
    s = Math.max(0, Math.round(s));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  const visible = () => document.body.classList.contains('ws-program');
  const status = (t, l) => window.WBStatus && window.WBStatus.set('program', t, l);
  const MATS = Object.keys(S.MATERIALS);

  /* ---------- settings ---------- */
  const WM = window.WBMach;
  const P = S.cleanProfile(LS.get('wirecam.program'));
  const PUNDO = [];
  let pLast = JSON.stringify(P),
    pUT = 0;
  function saveP() {
    const now = JSON.stringify(P);
    if (now !== pLast) {
      if (Date.now() - pUT > 800) {
        PUNDO.push(pLast);
        if (PUNDO.length > 50) PUNDO.shift();
      }
      pUT = Date.now();
      pLast = now;
    }
    LS.set('wirecam.program', P);
  }

  /* ---------- machine meshes (kept in this browser; the collision boxes travel with the profile) ---------- */
  const IDB = {
    open() {
      return new Promise((res, rej) => {
        try {
          const r = indexedDB.open('wirecam', 1);
          r.onupgradeneeded = () => r.result.createObjectStore('kv');
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        } catch (e) {
          rej(e);
        }
      });
    },
    async get(k) {
      const d = await this.open();
      return new Promise((res, rej) => {
        const q = d.transaction('kv').objectStore('kv').get(k);
        q.onsuccess = () => res(q.result);
        q.onerror = () => rej(q.error);
      });
    },
    async set(k, v) {
      const d = await this.open();
      return new Promise((res, rej) => {
        const t = d.transaction('kv', 'readwrite');
        t.objectStore('kv').put(v, k);
        t.oncomplete = () => res();
        t.onerror = () => rej(t.error);
      });
    },
    async del(k) {
      const d = await this.open();
      return new Promise((res) => {
        const t = d.transaction('kv', 'readwrite');
        t.objectStore('kv').delete(k);
        t.oncomplete = () => res();
        t.onerror = () => res();
      });
    },
  };
  /* plans in workers wait until the built-in machine is loaded, so they never run against the stand-in model */
  let modelReadyRes;
  const modelReadyP = new Promise((r) => {
    modelReadyRes = r;
    setTimeout(r, 8000);
  });
  let machMesh = null,
    builtin = null,
    builtinJson = null,
    builtinMeshP = null;
  /* Decode the built-in CAD mesh (about 1 MB) lazily (when idle or when Program first renders), so startup and
     planning workers only wait on the wb5.json collision model. */
  function ensureBuiltinMesh() {
    if (builtinMeshP || !builtinJson) return builtinMeshP;
    const j = builtinJson;
    builtinMeshP = fetch('machine/wb5.mesh.txt')
      .then((r) => {
        if (!r.ok) throw 0;
        return r.text();
      })
      .then((t) => {
        const s = atob(t.trim()),
          u = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
        const b = u.buffer;
        const parts = j.parts
          .filter((q) => !q.hide)
          .map((q) => {
            const qi = new Int16Array(b, q.pos[0], q.pos[1]),
              pos = new Float32Array(q.pos[1]);
            for (let i = 0; i < pos.length; i++) pos[i] = qi[i] * j.q;
            const idx =
              q.idx[2] === 16
                ? new Uint16Array(b, q.idx[0], q.idx[1])
                : new Uint32Array(b, q.idx[0], q.idx[1]);
            return {
              id: q.id,
              name: q.name,
              group: q.group,
              pos,
              idx,
              tris: q.tris,
              detail: q.detail,
            };
          });
        noWireParts(parts);
        builtin.parts = parts;
        if (!P.machine && !(P.model && P.model.length) && R) buildMachine(R.M);
        else prebuildPartGeos(parts);
      })
      .catch((e) => {
        console.warn('built-in machine mesh not loaded', e);
      });
    return builtinMeshP;
  }
  /* the machine from CAD that ships with the app: load collision boxes first so planning starts immediately */
  (async () => {
    try {
      const j = await fetch('machine/wb5.json').then((r) => {
        if (!r.ok) throw 0;
        return r.json();
      });
      builtinJson = j;
      builtin = {
        name: j.name,
        note: j.note || '',
        proxies: j.proxies || [],
        parts: null,
        partCount: j.parts.filter((q) => !q.hide).length,
        liftOffset: j.liftOffset || 0,
        boxes: j.model.length,
      };
      S.setBuiltinModel(j.model);
      planningWorkers.setModel(j.model);
      if (!P.machine && !(P.model && P.model.length)) {
        invalidate();
        if (R) buildMachine(R.M);
      }
      renderMachineTab();
      if (visible()) ensureBuiltinMesh();
      else if (window.requestIdleCallback)
        requestIdleCallback(() => ensureBuiltinMesh(), { timeout: 1500 });
      else setTimeout(ensureBuiltinMesh, 600);
    } catch (e) {
      console.warn('built-in machine not loaded', e);
    }
    modelReadyRes();
  })();
  const meshSrc = () =>
    P.machine && machMesh
      ? machMesh
      : !P.machine && !(P.model && P.model.length) && !P.simpleModel && builtin && builtin.parts
        ? builtin
        : null;
  try {
    noWireModel();
  } catch (e) {
    console.warn(e);
  }
  IDB.get('machine')
    .then((v) => {
      if (v && v.parts) {
        if (noWireParts(v.parts))
          IDB.set('machine', v).catch((e) => console.warn('Machine not saved:', e && e.message));
        machMesh = v;
        if (R) buildMachine(R.M);
        renderMachineTab();
      }
    })
    .catch((e) => console.warn('Machine not read:', e && e.message));

  /* ---------- state ---------- */
  let R = null,
    G = '',
    running = null,
    stale = true,
    lastSig = '',
    dir = 'auto',
    over = { fwd: {}, rev: {} },
    rhoOpt = null,
    runT = null,
    search = null;
  /* a sequence picked from Find a better plan (deep whole-part search), kept while the part, settings, start and sides stay the same */
  let forceOpt = null;
  const forceKey = (part) => JSON.stringify([part, P, dir, over]);
  const curPart = () => (window.WB ? window.WB.part() : { pts: [], wireD: 2, material: '' });

  /* ---------- 3D (look unchanged: light grey void, dark grey machine, red wire) ---------- */
  const vp = $('#pvp'),
    host = $('#pgl'),
    blabs = $('#pBlabs');
  /* the canvas (and everything attached to it) exists from the start; its WebGL context is only made when Program first
     draws (GL()), so opening the app doesn't pay for a second 3D view before it is used */
  /* baked from a 64 px source, as in Design (see envSize there) */
  const envSize = (pm) => {
    const f = pm._setSize;
    pm._setSize = () => f.call(pm, 64);
  };
  const canvas = document.createElement('canvas');
  canvas.style.display = 'block';
  host.appendChild(canvas);
  let glr = null;
  /* keeps each compiled shader for the life of the view, as in Design (see keepPrograms there) */
  const keptPrograms = new WeakSet();
  let keptProgCount = 0;
  const keepPrograms = () => {
    const ps = glr.info.programs;
    if (ps.length === keptProgCount) return;
    keptProgCount = ps.length;
    for (const p of ps)
      if (!keptPrograms.has(p)) {
        keptPrograms.add(p);
        p.usedTimes++;
      }
  };
  const SHARP = WBViewSharpness.create(devicePixelRatio);
  function GL() {
    if (glr) return glr;
    glr = new THREE.WebGLRenderer({ canvas, antialias: true });
    glr.setPixelRatio(SHARP.full);
    glr.outputEncoding = THREE.sRGBEncoding;
    glr.toneMapping = THREE.ACESFilmicToneMapping;
    if (THREE.RoomEnvironment) {
      try {
        const pm = new THREE.PMREMGenerator(glr);
        envSize(pm);
        scene.environment = pm.fromScene(new THREE.RoomEnvironment(), 0.04).texture;
      } catch (e) {
        /* no environment map: the machine is drawn with the plain lights */
      }
    }
    resize();
    return glr;
  }
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(32, 1, 1, 30000);
  camera.up.set(0, 0, 1);
  camera.position.set(700, -800, 450);
  const orbit = new THREE.OrbitControls(camera, canvas);
  orbit.enableDamping = true;
  orbit.dampingFactor = 0.14;
  orbit.minDistance = 80;
  orbit.maxDistance = 2500;
  orbit.target.set(20, 0, -60);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x555555, 0.55));
  const sun = new THREE.DirectionalLight(0xffffff, 0.75);
  sun.position.set(1, -1.5, 2.2);
  scene.add(sun);
  const gFixed = new THREE.Group(),
    gHead = new THREE.Group(),
    gLift = new THREE.Group(),
    gDisc = new THREE.Group(),
    gWire = new THREE.Group(),
    gMark = new THREE.Group(),
    gGhost = new THREE.Group(),
    gFloor = new THREE.Group(),
    gCue = new THREE.Group(),
    gTrail = new THREE.Group();
  gHead.add(gLift);
  gLift.add(gDisc);
  /* the lift group at pin lift Y: straight along z, or tilted about the v5 arm pivot (S.liftPose) */
  function poseLift(Y, prof) {
    const L = S.liftPose(Y, prof),
      o = S.liftToHead([0, 0, 0], L);
    gLift.rotation.y = Math.atan2(L.s, L.c);
    gLift.position.set(o[0], o[1], o[2]);
  }
  gLift.add(gTrail);
  scene.add(gFixed, gHead, gWire, gMark, gGhost, gFloor, gCue);
  const VOID = 0xfaf4e1;
  scene.background = new THREE.Color(VOID);
  scene.fog = new THREE.Fog(VOID, 2600, 6500);
  function buildFloor(Pr) {
    disposeG(gFloor);
    const z = Pr.tableZ + 0.5,
      x0 = -1500,
      x1 = Math.min(Pr.tableEdge, 1500),
      y0 = -1500,
      y1 = 1500,
      step = 50,
      minor = [],
      major = [];
    const xs = Math.ceil(x0 / step) * step,
      ys = Math.ceil(y0 / step) * step;
    for (let x = xs; x <= x1 + 1e-6; x += step)
      (x % 250 === 0 ? major : minor).push(x, y0, z, x, y1, z);
    for (let y = ys; y <= y1 + 1e-6; y += step)
      (y % 250 === 0 ? major : minor).push(x0, y, z, x1, y, z);
    if (x1 < 1500) major.push(x1, y0, z, x1, y1, z);
    const cMinor = TH.gridMinor || lin(LOOK.floor),
      cMajor = TH.gridMajor || lin(LOOK.floor);
    for (const [arr, col] of [
      [minor, cMinor],
      [major, cMajor],
    ]) {
      if (!arr.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const l = new THREE.LineSegments(
        g,
        new THREE.LineBasicMaterial({
          color: col,
          toneMapped: false,
          depthWrite: false,
        }),
      );
      gFloor.add(l);
    }
  }
  const probe = document.createElement('i');
  probe.style.display = 'none';
  document.body.appendChild(probe);
  const css = (v, raw) => {
    probe.style.color = `var(${v})`;
    const c = new THREE.Color(getComputedStyle(probe).color);
    return raw ? c : c.convertSRGBToLinear();
  };
  let TH = {};
  /* calibrated drafting look for the Program 3D view (v1.1): subtle machine, calibrated floor grid, purple wire */
  const LOOKS = {
    light: {
      fixed: 0xd9d2c3,
      head: 0xc5bdb0,
      lift: 0xb1a89a,
      disc: 0x948b7c,
      tool: 0x585248,
      die: 0x3e3932,
      edge: 0x524c42,
      edgeOp: 0.42,
      floor: 0xcfc5ac,
    },
    dark: {
      fixed: 0x383632,
      head: 0x48453f,
      lift: 0x58544c,
      disc: 0x6b655c,
      tool: 0xa8a091,
      die: 0x32302c,
      edge: 0xa8a091,
      edgeOp: 0.32,
      floor: 0x424242,
    },
  };
  let LOOK = LOOKS.light;
  function theme() {
    TH = {
      err: css('--collision'),
      warn: css('--warn-bg'),
      ok: css('--ok'),
      acc: css('--ink'),
      vp: css('--viewport-bg', 1),
      gridMinor: css('--viewport-grid-minor'),
      gridMajor: css('--viewport-grid-major'),
      wire: css('--wire-program'),
      mute: css('--mute'),
      ink: css('--ink'),
    };
    const dark = TH.vp.r + TH.vp.g + TH.vp.b < 1.2;
    LOOK = dark ? LOOKS.dark : LOOKS.light;
    Object.assign(GCOL, { fixed: LOOK.fixed, head: LOOK.head, lift: LOOK.lift, disc: LOOK.disc });
    scene.background = TH.vp.clone();
    scene.fog.color.copy(TH.vp);
    wireTint();
    curMat.color.copy(TH.ink);
    ARROW.copy(TH.ink);
    GH_BASE.copy(TH.mute);
    GH_HOT.copy(TH.ink);
    if (R) buildMachine(R.M);
    else buildFloor(P);
    dirty = true;
  }
  const disposeG = (g) => {
    for (const o of [...g.children]) {
      g.remove(o);
      o.traverse((x) => {
        if (x.geometry && !x.geometry.userData.keep) x.geometry.dispose();
        if (x.material)
          (Array.isArray(x.material) ? x.material : [x.material]).forEach((m) => {
            if (!m.userData || !m.userData.keep) m.dispose();
          });
      });
    }
  };
  /* Shared materials for the ~70 static CAD meshes and edge lines: cuts GPU material state switches and avoids
     re-allocating materials on every plan. Disposed and rebuilt whenever the light/dark theme changes. */
  const machMats = new Map();
  let machMatLook = null;
  function getMachMat(key, make) {
    if (machMatLook !== LOOK) {
      for (const m of machMats.values()) m.dispose();
      machMats.clear();
      machMatLook = LOOK;
    }
    let m = machMats.get(key);
    if (!m) {
      m = make();
      m.userData = m.userData || {};
      m.userData.keep = true;
      machMats.set(key, m);
    }
    return m;
  }
  const builtMach = { M: null, src: null, showBoxes: false, look: null, tableZ: null };
  const GCOL = { fixed: 0xd9d1c2, head: 0xc2b9a8, lift: 0xaca392, disc: 0x8a8172 };
  const lin = (c) => new THREE.Color(c).convertSRGBToLinear();
  const meshById = new Map(),
    meshByPart = new Map();
  let showCab = LS.get('wirecam.program.cab');
  if (showCab == null) showCab = true;
  let showGhost = true,
    showBoxes = false,
    follow = LS.get('wirecam.program.fc') === 'follow';
  showCab = !follow;
  /* the machine's shapes and their edge lines are the same from one plan to the next: make each once and keep it (marked
     keep, so the rebuild below doesn't dispose it) */
  const geoKeep = new Map(),
    partGeo = new WeakMap();
  function kept(g) {
    g.userData.keep = true;
    return g;
  }
  function primGeo(q) {
    const k =
      q.t === 'box'
        ? 'b' + [q.max[0] - q.min[0], q.max[1] - q.min[1], q.max[2] - q.min[2]]
        : 'c' + [q.r, q.hi - q.lo, q.ax];
    let e = geoKeep.get(k);
    if (!e) {
      let geo;
      if (q.t === 'box')
        geo = new THREE.BoxGeometry(q.max[0] - q.min[0], q.max[1] - q.min[1], q.max[2] - q.min[2]);
      else {
        geo = new THREE.CylinderGeometry(q.r, q.r, q.hi - q.lo, 40);
        if (q.ax === 0) geo.rotateZ(-Math.PI / 2);
        else if (q.ax === 2) geo.rotateX(Math.PI / 2);
      }
      e = { geo: kept(geo), edges: null };
      geoKeep.set(k, e);
    }
    return e;
  }
  function getPartGeo(p) {
    let pg = partGeo.get(p);
    if (!pg) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p.pos, 3));
      g.setIndex(new THREE.BufferAttribute(p.idx, 1));
      g.computeVertexNormals();
      pg = { geo: kept(g), edges: p.tris < 6000 ? kept(new THREE.EdgesGeometry(g, 35)) : null };
      partGeo.set(p, pg);
    }
    return pg;
  }
  /* Build CAD BufferGeometry & EdgesGeometry in short idle slices before the user clicks Program. */
  function prebuildPartGeos(parts) {
    let i = 0;
    const step = (deadline) => {
      const t0 = performance.now();
      while (i < parts.length) {
        const p = parts[i++];
        if (p.group !== 'ignore' && !partGeo.has(p)) getPartGeo(p);
        if (deadline ? deadline.timeRemaining() < 4 : performance.now() - t0 > 8) break;
      }
      if (i < parts.length) {
        if (window.requestIdleCallback) requestIdleCallback(step, { timeout: 1000 });
        else setTimeout(() => step(null), 16);
      }
    };
    if (window.requestIdleCallback) requestIdleCallback(step, { timeout: 1000 });
    else setTimeout(() => step(null), 16);
  }
  function clearHiMesh() {
    if (!hiMesh) return;
    if (hiOrigMat) {
      hiMesh.material.dispose();
      hiMesh.material = hiOrigMat;
      hiOrigMat = null;
    } else if (hiMesh.material.emissive) {
      hiMesh.material.emissive.setHex(0);
    }
    hiMesh = null;
  }
  function partMeshMat(group, isF) {
    return getMachMat(
      'mesh|' + group,
      () =>
        new THREE.MeshStandardMaterial({
          color: lin(GCOL[group]),
          metalness: 0.15,
          roughness: 0.75,
          envMapIntensity: 0.6,
          transparent: isF,
          opacity: isF ? 0.22 : 1,
          depthWrite: !isF,
          side: THREE.DoubleSide,
        }),
    );
  }
  function primMeshMat(wire, col, isFixed, op) {
    if (wire)
      return getMachMat(
        'prim|wire',
        () =>
          new THREE.MeshBasicMaterial({
            color: 0xffb000,
            wireframe: true,
            transparent: true,
            opacity: 0.5,
          }),
      );
    return getMachMat(
      `prim|${col}|${isFixed ? 1 : 0}|${op}`,
      () =>
        new THREE.MeshStandardMaterial({
          color: lin(col),
          metalness: 0.15,
          roughness: 0.75,
          envMapIntensity: 0.6,
          transparent: isFixed,
          opacity: op,
          depthWrite: !isFixed,
        }),
    );
  }
  function machEdgeMat(key, scale) {
    const edgeCol = LOOK.edge,
      edgeOp = LOOK.edgeOp * scale;
    return getMachMat(
      key,
      () =>
        new THREE.LineBasicMaterial({
          color: lin(edgeCol),
          transparent: true,
          opacity: edgeOp,
        }),
    );
  }
  function buildMachine(M) {
    const src = meshSrc(),
      Pr = R ? R.P : P;
    if (
      builtMach.M === M &&
      builtMach.src === src &&
      builtMach.showBoxes === showBoxes &&
      builtMach.look === LOOK &&
      builtMach.tableZ === Pr.tableZ
    ) {
      gFixed.visible = showCab;
      dirty = true;
      return;
    }
    clearHiMesh();
    builtMach.M = M;
    builtMach.src = src;
    builtMach.showBoxes = showBoxes;
    builtMach.look = LOOK;
    builtMach.tableZ = Pr.tableZ;
    for (const g of [gFixed, gDisc]) disposeG(g);
    for (const o of [...gHead.children])
      if (o !== gLift) {
        gHead.remove(o);
        o.traverse((x) => {
          if (x.geometry && !x.geometry.userData.keep) x.geometry.dispose();
          if (x.material && (!x.material.userData || !x.material.userData.keep))
            x.material.dispose();
        });
      }
    for (const o of [...gLift.children])
      if (o !== gDisc && o !== gTrail) {
        gLift.remove(o);
        o.traverse((x) => {
          if (x.geometry && !x.geometry.userData.keep) x.geometry.dispose();
          if (x.material && (!x.material.userData || !x.material.userData.keep))
            x.material.dispose();
        });
      }
    meshById.clear();
    meshByPart.clear();
    buildFloor(Pr);
    const real = !!src;
    const grp = { fixed: gFixed, head: gHead, lift: gLift, disc: gDisc };
    if (real) {
      for (const p of src.parts) {
        if (p.group === 'ignore') continue;
        const pg = getPartGeo(p),
          isF = p.group === 'fixed',
          m = new THREE.Mesh(pg.geo, partMeshMat(p.group, isF));
        if (p.group === 'lift') m.position.z = src.liftOffset || 0;
        if (pg.edges)
          m.add(
            new THREE.LineSegments(
              pg.edges,
              machEdgeMat('edge|m|' + (isF ? 'f' : 's'), isF ? 0.5 : 1),
            ),
          );
        meshByPart.set(p.id, m);
        grp[p.group].add(m);
      }
    }
    for (const q of M.prims) {
      if (q.table) continue;
      if (real && q.part != null && !showBoxes) continue;
      if (real && src === builtin && q.gen && q.n === 'Bend disc') continue;
      const pe = primGeo(q),
        geo = pe.geo;
      let pos;
      if (q.t === 'box') pos = [0, 1, 2].map((k) => (q.min[k] + q.max[k]) / 2);
      else {
        pos = [0, 0, 0];
        pos[q.ax] = (q.lo + q.hi) / 2;
        pos[q.i1] = q.c[0];
        pos[q.i2] = q.c[1];
      }
      const isFixed = q.g === 'fixed',
        col = q.pin ? LOOK.tool : q.die ? LOOK.die : GCOL[q.g],
        wire = real && q.part != null,
        op = isFixed ? (q.n === 'Cabinet' ? 0.14 : 0.4) : 1;
      const m = new THREE.Mesh(geo, primMeshMat(wire, col, isFixed, op));
      m.position.set(...pos);
      m.userData.prim = q;
      if (!wire) {
        m.add(
          new THREE.LineSegments(
            pe.edges || (pe.edges = kept(new THREE.EdgesGeometry(geo, 25))),
            machEdgeMat('edge|p|' + (isFixed ? 'f' : 's'), isFixed ? 0.6 : 1.2),
          ),
        );
      }
      meshById.set(q.id, m);
      grp[q.g].add(m);
    }
    gFixed.visible = showCab;
    dirty = true;
  }
  /* Precomputed unit-circle ring trig tables by radial segment count (avoids cos/sin inside every vertex loop). */
  const RING_TRIG = new Map();
  function ringTrig(radial) {
    let r = RING_TRIG.get(radial);
    if (!r) {
      const cs = new Float64Array(radial + 1),
        sn = new Float64Array(radial + 1);
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * Math.PI * 2;
        cs[j] = Math.cos(a);
        sn[j] = Math.sin(a);
      }
      r = { cs, sn };
      RING_TRIG.set(radial, r);
    }
    return r;
  }
  /* Deduplicate consecutive identical points into a reusable scratch array; returns filtered point count. */
  const tubePts = [];
  function filterTubePts(pts) {
    tubePts.length = 0;
    if (!pts || !pts.length) return 0;
    tubePts.push(pts[0]);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i],
        b = tubePts[tubePts.length - 1],
        dx = a[0] - b[0],
        dy = a[1] - b[1],
        dz = a[2] - b[2];
      if (dx * dx + dy * dy + dz * dz > 1e-8) tubePts.push(a);
    }
    return tubePts.length;
  }
  /* Fill position & normal typed arrays for a parallel-transport wire tube with zero THREE.Vector3 allocations. */
  function fillTubeData(q, n, rad, radial, pos, nor) {
    const { cs, sn } = ringTrig(radial),
      ring = radial + 1;
    let ptx = 0,
      pty = 0,
      ptz = 0,
      nx = 0,
      ny = 0,
      nz = 0;
    for (let i = 0; i < n; i++) {
      const a = q[i > 0 ? i - 1 : 0],
        b = q[i + 1 < n ? i + 1 : n - 1];
      let tx = b[0] - a[0],
        ty = b[1] - a[1],
        tz = b[2] - a[2];
      const tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      if (i === 0) {
        if (Math.abs(tz) < 0.9) {
          nx = 0;
          ny = 0;
          nz = 1;
        } else {
          nx = 1;
          ny = 0;
          nz = 0;
        }
        const d0 = nx * tx + ny * ty + nz * tz;
        nx -= tx * d0;
        ny -= ty * d0;
        nz -= tz * d0;
        const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
      } else {
        const ax = pty * tz - ptz * ty,
          ay = ptz * tx - ptx * tz,
          az = ptx * ty - pty * tx,
          s = Math.sqrt(ax * ax + ay * ay + az * az);
        if (s > 1e-9) {
          const kx = ax / s,
            ky = ay / s,
            kz = az / s,
            ang = Math.acos(clamp(ptx * tx + pty * ty + ptz * tz, -1, 1)),
            ca = Math.cos(ang),
            sa = Math.sin(ang),
            kd = (kx * nx + ky * ny + kz * nz) * (1 - ca),
            cx = ky * nz - kz * ny,
            cy = kz * nx - kx * nz,
            cz = kx * ny - ky * nx;
          nx = nx * ca + cx * sa + kx * kd;
          ny = ny * ca + cy * sa + ky * kd;
          nz = nz * ca + cz * sa + kz * kd;
        }
        const d1 = nx * tx + ny * ty + nz * tz;
        nx -= tx * d1;
        ny -= ty * d1;
        nz -= tz * d1;
        const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
      }
      ptx = tx;
      pty = ty;
      ptz = tz;
      const bx = ty * nz - tz * ny,
        by = tz * nx - tx * nz,
        bz = tx * ny - ty * nx,
        qx = q[i][0],
        qy = q[i][1],
        qz = q[i][2];
      let o = i * ring * 3;
      for (let j = 0; j <= radial; j++) {
        const c = cs[j],
          s = sn[j],
          dx = nx * c + bx * s,
          dy = ny * c + by * s,
          dz = nz * c + bz * s;
        pos[o] = qx + dx * rad;
        pos[o + 1] = qy + dy * rad;
        pos[o + 2] = qz + dz * rad;
        nor[o] = dx;
        nor[o + 1] = dy;
        nor[o + 2] = dz;
        o += 3;
      }
    }
  }
  function tube(pts, rad, radial = 12) {
    const n = filterTubePts(pts);
    if (n < 2) return null;
    const verts = n * (radial + 1),
      pos = new Float32Array(verts * 3),
      nor = new Float32Array(verts * 3),
      idx = new (verts > 65535 ? Uint32Array : Uint16Array)((n - 1) * radial * 6);
    fillTubeData(tubePts, n, rad, radial, pos, nor);
    let p = 0;
    for (let i = 0; i < n - 1; i++)
      for (let j = 0; j < radial; j++) {
        const a = i * (radial + 1) + j,
          b = a + radial + 1;
        idx[p++] = a;
        idx[p++] = b;
        idx[p++] = a + 1;
        idx[p++] = b;
        idx[p++] = b + 1;
        idx[p++] = a + 1;
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    return g;
  }
  const wireMat = new THREE.MeshStandardMaterial({
    color: lin(0x6b2fa0),
    metalness: 0.1,
    roughness: 0.42,
    envMapIntensity: 0.3,
  });
  /* Program simulation wire: Studio Plum purple (--wire-program) when clear; red (--collision) on collisions/errors */
  const WIRE_OK = lin(0x6b2fa0),
    WIRE_BAD = lin(0xc92a2a),
    WC_BASE = new THREE.Color().copy(WIRE_OK),
    WE_BASE = new THREE.Color(),
    WE_HIT = lin(0xc92a2a);
  const haloMat = new THREE.MeshBasicMaterial({
    color: lin(0x6b2fa0),
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    toneMapped: false,
  });
  /* the halo shares the wire's tube and pushes it out along the normals in the shader, so no second tube is built per frame */
  const haloU = { hw: { value: 1 } };
  haloMat.onBeforeCompile = (sh) => {
    sh.uniforms.hw = haloU.hw;
    sh.vertexShader =
      'uniform float hw;\n' +
      sh.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n\ttransformed+=normal*hw;',
      );
  };
  function wireTint() {
    const bad = !!(R && (R.errors.length || R.coll)),
      dark = !!(TH.vp && TH.vp.r + TH.vp.g + TH.vp.b < 1.2),
      okCol = TH.wire || WIRE_OK,
      errCol = TH.err || WIRE_BAD,
      c = bad ? errCol : okCol;
    WC_BASE.copy(c);
    WE_HIT.copy(errCol);
    wireMat.color.copy(c);
    WE_BASE.copy(c).multiplyScalar(bad ? 0.25 : dark ? 0.18 : 0.12);
    wireMat.emissive.copy(WE_BASE);
    haloMat.color.copy(c);
    dirty = true;
  }
  const wireMesh = new THREE.Mesh(new THREE.BufferGeometry(), wireMat);
  gWire.add(wireMesh);
  /* no glow around the wire (user's choice): the halo mesh is kept but never shown */ const haloMesh =
    new THREE.Mesh(new THREE.BufferGeometry(), haloMat);
  haloMesh.visible = false;
  const markMat = new THREE.MeshBasicMaterial({
    color: 0xffd21f,
    depthTest: false,
    transparent: true,
    opacity: 0.9,
    toneMapped: false,
  });
  const mark = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), markMat);
  mark.renderOrder = 10;
  mark.visible = false;
  gMark.add(mark);
  const curMat = new THREE.MeshBasicMaterial({
    color: lin(0x000000),
    depthTest: false,
    transparent: true,
    opacity: 0.9,
    toneMapped: false,
  });
  const curMark = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), curMat);
  curMark.renderOrder = 11;
  curMark.visible = false;
  gMark.add(curMark);
  /* target preview: pulses from the machine end out to the tip; hidden while playing */
  let ghost = null;
  function buildGhost() {
    disposeG(gGhost);
    ghost = null;
    if (!R || !R.map || !R.Pts) return;
    const P0 = R.Pts.map((q) => R.map(q));
    const pts = [],
      sArr = [];
    let s = 0;
    const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    for (let i = 0; i < P0.length; i++) {
      if (!i) {
        pts.push(P0[0]);
        sArr.push(0);
        continue;
      }
      const a = P0[i - 1],
        b = P0[i],
        L = d3(a, b),
        n = Math.max(1, Math.ceil(L / 2));
      for (let k = 1; k <= n; k++) {
        const f = k / n;
        pts.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
        sArr.push(s + L * f);
      }
      s += L;
    }
    const RAD = 10,
      g = tube(pts, Math.max(R.T.wr * 0.8, 0.6), RAD);
    if (!g) return;
    const rings = g.attributes.position.count / (RAD + 1),
      col = new Float32Array(g.attributes.position.count * 4);
    g.setAttribute('color', new THREE.BufferAttribute(col, 4));
    const m = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 1,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    m.renderOrder = 9;
    gGhost.add(m);
    ghost = {
      col,
      s: sArr.slice(0, rings),
      per: RAD + 1,
      L: Math.max(1, s),
      attr: g.attributes.color,
    };
    pulseGhost(performance.now());
    ghostAwake();
    gGhost.visible = showGhost && !playing;
  }
  const GHOST_PER = 4800;
  let ghostUntil = 0;
  function ghostAwake() {
    ghostUntil = performance.now() + 2 * GHOST_PER;
  }
  const GH_BASE = lin(0x524c42),
    GH_HOT = lin(0x000000);
  function pulseGhost(now) {
    if (!ghost) return;
    const per = GHOST_PER / 1000,
      ph = ((now / 1000) % per) / per,
      head = ph * ghost.L * 1.25,
      w = Math.max(12, ghost.L * 0.07),
      c = ghost.col;
    for (let i = 0; i < ghost.s.length; i++) {
      const d = head - (ghost.L - ghost.s[i]),
        k = d >= 0 ? Math.exp(-((d / w) ** 2)) : Math.exp(-((d / (w * 0.25)) ** 2)),
        r = GH_BASE.r + (GH_HOT.r - GH_BASE.r) * k,
        gg = GH_BASE.g + (GH_HOT.g - GH_BASE.g) * k,
        b = GH_BASE.b + (GH_HOT.b - GH_BASE.b) * k;
      const al = 0.16 + 0.79 * k;
      for (let j = 0; j < ghost.per; j++) {
        const o = (i * ghost.per + j) * 4;
        c[o] = r;
        c[o + 1] = gg;
        c[o + 2] = b;
        c[o + 3] = al;
      }
    }
    ghost.attr.needsUpdate = true;
  }

  /* ---------- motion cues: bend numbers, head-turn arrow, pin trail ---------- */
  let bendGroups = [],
    releaseIdx = new Map();
  function prepCues() {
    bendGroups = [];
    releaseIdx = new Map();
    if (!R) return;
    const by = new Map();
    for (const b of R.bends) {
      let g = by.get(b.dn);
      if (!g) {
        g = { dn: b.dn, pt: b.pt, bends: [], step: b.step };
        by.set(b.dn, g);
        bendGroups.push(g);
      }
      g.bends.push(b);
    }
    for (const g of bendGroups) {
      const mid = g.bends[Math.floor(g.bends.length / 2)];
      g.u = (R.G.b[mid.i] + R.G.e[mid.i]) / 2;
      g.i0 = g.bends[0].i;
      g.i1 = g.bends[g.bends.length - 1].i;
      g.theta = g.bends.reduce((a, b) => a + b.theta, 0);
      g.min = Math.min(...g.bends.map((b) => b.min));
      g.errors = g.bends.flatMap((b) => b.errors);
      g.first = g.bends[0];
    }
    R.moves.forEach((m, k) => {
      if (m.kind === 'release') releaseIdx.set(m.bend, k);
    });
  }
  const ARROW = lin(0x000000);
  function headArrow(A0, A1) {
    disposeG(gCue);
    if (Math.abs(A1 - A0) < 0.5) return;
    const r = 150,
      x = -28,
      pts = [],
      n = 48;
    for (let k = 0; k <= n; k++) {
      const a = (A0 + ((A1 - A0) * k) / n) * DEG;
      pts.push(new THREE.Vector3(x, r * Math.cos(a + Math.PI / 2), r * Math.sin(a + Math.PI / 2)));
    }
    const curve = new THREE.CatmullRomCurve3(pts),
      geo = new THREE.TubeGeometry(curve, 64, 2.2, 8, false),
      mat = new THREE.MeshBasicMaterial({
        color: ARROW,
        transparent: true,
        opacity: 0.85,
        depthTest: false,
        toneMapped: false,
      });
    const m = new THREE.Mesh(geo, mat);
    m.renderOrder = 12;
    gCue.add(m);
    const end = pts[n],
      pre = pts[n - 2],
      dirv = end.clone().sub(pre).normalize();
    const cone = new THREE.Mesh(new THREE.ConeGeometry(7, 18, 16), mat.clone());
    cone.position.copy(end);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirv);
    cone.renderOrder = 12;
    gCue.add(cone);
  }
  function pinTrail(m, b) {
    disposeG(gTrail);
    if (!m || !b) return;
    const s = b.s,
      sh = b.shift,
      off = (sh ? s : -s) * R.P.pinAng,
      z = (R.P.pinTop + R.P.discTop) / 2,
      r = R.P.pinR,
      pts = [];
    const a0 = m.from + off,
      a1 = m.to + off,
      n = 40;
    for (let k = 0; k <= n; k++) {
      const a = (a0 + ((a1 - a0) * k) / n) * DEG;
      pts.push(new THREE.Vector3(r * Math.cos(a), r * Math.sin(a), z));
    }
    const geo = new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(pts),
        48,
        R.T.hr * 0.9,
        10,
        false,
      ),
      mat = new THREE.MeshBasicMaterial({
        color: TH.ink || lin(0x000000),
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        toneMapped: false,
      });
    const t = new THREE.Mesh(geo, mat);
    t.renderOrder = 8;
    gTrail.add(t);
  }

  /* ---------- timeline and state display ---------- */
  let TL = { starts: [], durs: [], total: 0 },
    tau = 0,
    playing = false,
    speed = 1,
    dirty = true,
    hiMesh = null,
    hiOrigMat = null,
    lastCurDn = undefined,
    needShow = true,
    live = null,
    mountEl = null,
    lastA = null,
    cueKey = '';
  function buildTimeline() {
    TL = { starts: [], durs: [], total: 0 };
    if (!R) return;
    for (const m of R.moves) {
      const d = Math.max(0.15, S.moveDur(m));
      TL.starts.push(TL.total);
      TL.durs.push(d);
      TL.total += d;
    }
    /* marks: the worst moment of each move that comes close or collides (one per spot) */
    const marks = [];
    let lastX = -9;
    R.moves.forEach((m, k) => {
      const r = m.res;
      if (!(r.min < P.margin)) return;
      const t = TL.starts[k] + r.t * TL.durs[k],
        x = (t / TL.total) * 100,
        lvl = r.min < 0 ? 'err' : 'warn';
      const prev = marks[marks.length - 1];
      if (prev && x - lastX < 1.2) {
        if (lvl === 'err') prev.lvl = 'err';
        return;
      }
      lastX = x;
      marks.push({ t, x, lvl, min: r.min, bend: m.bend });
    });
    $('#pTicks').innerHTML = marks
      .map((q, i) => {
        const b = R.bends.find((z) => z.i === q.bend);
        return `<button class="${q.lvl}" data-tlt="${q.t}" style="left:${q.x}%" data-tip="${q.lvl === 'err' ? 'Collision' : 'Within ' + fx(q.min, 1) + ' mm'}${b ? ' · bend ' + b.dn : ''} — ${q.lvl === 'err' ? 'replay in slow motion' : 'go there'}" aria-label="${q.lvl === 'err' ? 'Collision' : 'Close call'}${b ? ' in bend ' + b.dn : ''}"></button>`;
      })
      .join('');
    /* one block per bend group */
    TL.segs = [];
    bendGroups.forEach((g, j) => {
      const k0 = R.moves.findIndex((m) => g.bends.some((b) => b.i === m.bend));
      if (k0 < 0) return;
      TL.segs.push({ g, t0: j === 0 ? 0 : TL.starts[k0] });
    });
    TL.segs.forEach((q, j) => {
      q.t1 = j + 1 < TL.segs.length ? TL.segs[j + 1].t0 : TL.total;
      let mn = Infinity;
      R.moves.forEach((m, k) => {
        if (TL.starts[k] + 1e-9 >= q.t0 && TL.starts[k] < q.t1 - 1e-9) mn = Math.min(mn, m.res.min);
      });
      q.lvl = mn < 0 ? 'err' : mn < P.margin ? 'warn' : '';
    });
    const W = $('#pSegs').clientWidth || 600;
    $('#pSegs').innerHTML = TL.segs
      .map(
        (q) =>
          `<i class="${q.lvl}" style="width:calc(${((q.t1 - q.t0) / TL.total) * 100}% - 2px)"></i>`,
      )
      .join('');
    $('#pLabs').innerHTML = TL.segs
      .map((q, j) => {
        const w = ((q.t1 - q.t0) / TL.total) * W,
          c = ((q.t0 + q.t1) / 2 / TL.total) * 100,
          g = q.g;
        const txt =
          w > 70
            ? `${g.dn} · ${g.step ? 'R ' + fx(g.step.R, 0) : fx(g.theta, 0) + '°'}`
            : w > 16
              ? String(g.dn)
              : '';
        return txt
          ? `<button class="${q.lvl}" data-seg="${j}" style="left:${c}%" aria-label="Bend ${txt}">${txt}</button>`
          : '';
      })
      .join('');
    TL.cur = -1;
  }
  /* timeline input: drag on the bar to scrub, click a bend name or a mark to jump */
  (() => {
    const tl = $('#pTL');
    let drag = false;
    const at = (e) => {
      const r = tl.getBoundingClientRect();
      return clamp((e.clientX - r.left) / r.width, 0, 1) * TL.total;
    };
    tl.addEventListener('pointerdown', (e) => {
      if (!R || e.target.closest('[data-tlt]')) return;
      drag = true;
      tl.setPointerCapture(e.pointerId);
      seek(at(e), true);
      $('#pScrub').focus({ preventScroll: true });
    });
    tl.addEventListener('pointermove', (e) => {
      if (drag) seek(at(e), true);
    });
    tl.addEventListener('pointerup', () => (drag = false));
    tl.addEventListener('pointercancel', () => (drag = false));
    $('#pTicks').addEventListener('click', (e) => {
      const b = e.target.closest('[data-tlt]');
      if (b) {
        e.stopPropagation();
        if (b.classList.contains('err')) replayHit(+b.dataset.tlt);
        else seek(+b.dataset.tlt, true);
      }
    });
    $('#pLabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-seg]');
      if (b && TL.segs[+b.dataset.seg]) seek(TL.segs[+b.dataset.seg].t0 + 1e-6, true);
    });
    let rt = 0;
    addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        if (R) buildTimeline();
      }, 200);
    });
  })();
  /* ---------- hover preview: a close-up of the bend head at the moment under the pointer ---------- */
  const PV = {
    el: null,
    cv: null,
    cam: new THREE.PerspectiveCamera(34, 220 / 140, 1, 30000),
    t: null,
    want: null,
    last: 0,
    raf: 0,
  };
  function pvEl() {
    if (PV.el) return PV.el;
    const e = document.createElement('div');
    e.className = 'ptlpv';
    e.hidden = true;
    e.setAttribute('aria-hidden', 'true');
    e.innerHTML = '<canvas width="220" height="140"></canvas><div class="pvt"></div>';
    $('#pTL').appendChild(e);
    PV.el = e;
    PV.cv = e.querySelector('canvas');
    return e;
  }
  /* poses the machine at time t, draws a small close-up into the corner of the main canvas, copies it, and puts the main view back at once */
  function pvDraw(t) {
    if (!R || !TL.total) return;
    const st = stateAt(t);
    if (!st) return;
    const renderer = GL(),
      e = pvEl(),
      W = 220,
      H = 140,
      pr = renderer.getPixelRatio(),
      dpr = Math.min(2, pr);
    if (PV.cv.width !== Math.round(W * dpr)) {
      PV.cv.width = Math.round(W * dpr);
      PV.cv.height = Math.round(H * dpr);
    }
    const s0 = st.S;
    gHead.rotation.x = s0.A * DEG;
    poseLift(s0.Y, R.P);
    gDisc.rotation.z = s0.Z * DEG;
    const g = tube(s0.W.p, Math.max(R.T.wr, 0.35)),
      oldG = wireMesh.geometry;
    wireMesh.geometry = g || new THREE.BufferGeometry();
    wireMesh.visible = !!g;
    const c = S.clearance(s0, { P: R.P, T: R.T, M: R.M }),
      lvl = c.c < 0 ? 'err' : c.c < R.P.margin ? 'warn' : 'ok',
      oldC = wireMat.color.clone(),
      oldE = wireMat.emissive.clone(),
      vis = [mark.visible, curMark.visible, gCue.visible, gTrail.visible];
    wireMat.color.copy(lvl === 'err' ? TH.err || WIRE_BAD : WC_BASE);
    wireMat.emissive.copy(lvl === 'err' ? WE_HIT : WE_BASE);
    curMark.visible = false;
    gCue.visible = false;
    gTrail.visible = false;
    if (lvl !== 'ok' && c.p) {
      mark.visible = true;
      mark.position.set(...c.p);
      mark.scale.setScalar(Math.max(2, R.T.wireD * 1.2));
      markMat.color.copy(lvl === 'err' ? TH.err : TH.warn);
    } else mark.visible = false;
    /* close-up: the camera's direction, aimed at the nozzle and pins */
    const tgt = new THREE.Vector3(5, 0, -12),
      dir = camera.position.clone().sub(orbit.target).normalize();
    PV.cam.up.copy(camera.up);
    PV.cam.position.copy(tgt).addScaledVector(dir, 260);
    PV.cam.lookAt(tgt);
    PV.cam.aspect = W / H;
    PV.cam.updateProjectionMatrix();
    const cw = renderer.domElement.width,
      ch = renderer.domElement.height;
    renderer.setScissorTest(true);
    renderer.setScissor(0, 0, W, H);
    renderer.setViewport(0, 0, W, H);
    renderer.render(scene, PV.cam);
    try {
      const x = PV.cv.getContext('2d');
      x.drawImage(
        renderer.domElement,
        0,
        ch - Math.round(H * pr),
        Math.round(W * pr),
        Math.round(H * pr),
        0,
        0,
        PV.cv.width,
        PV.cv.height,
      );
    } catch (err) {
      /* the close-up is an extra: a frame that fails to draw is skipped */
    }
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, cw / pr, ch / pr);
    if (g) g.dispose();
    wireMesh.geometry = oldG;
    wireMat.color.copy(oldC);
    wireMat.emissive.copy(oldE);
    [mark.visible, curMark.visible, gCue.visible, gTrail.visible] = vis;
    show();
    renderer.render(scene, camera);
    const m = R.moves[st.k],
      b = R.bends.find((z) => z.i === m.bend);
    e.querySelector('.pvt').innerHTML =
      `<b>${mmss(t)}</b>${b ? ` · bend ${b.dn}` : m.tail ? ' · tail' : ''} · ${esc(S.moveName(m, R))}<span class="${lvl}">${c.prim ? (lvl === 'err' ? 'hits the ' + esc(S.lc(c.prim.n)) : lvl === 'warn' ? fx(c.c, 1) + ' mm to the ' + esc(S.lc(c.prim.n)) : '') : ''}</span>`;
  }
  function pvSoon(t) {
    PV.want = t;
    if (PV.raf) return;
    PV.raf = requestAnimationFrame(() => {
      PV.raf = 0;
      if (PV.want == null) return;
      const now = performance.now();
      if (now - PV.last < 70) {
        pvSoon(PV.want);
        return;
      }
      PV.last = now;
      try {
        pvDraw(PV.want);
      } catch (err) {
        /* the close-up is an extra: a frame that fails to draw is skipped */
      }
    });
  }
  (() => {
    const tl = $('#pTL');
    tl.addEventListener('pointermove', (e) => {
      if (!R || !TL.total || e.pointerType === 'touch' || e.buttons) {
        if (PV.el) PV.el.hidden = true;
        return;
      }
      const r = tl.getBoundingClientRect(),
        f = clamp((e.clientX - r.left) / r.width, 0, 1),
        el = pvEl();
      el.hidden = false;
      el.style.left = clamp(f * r.width, 112, r.width - 112) + 'px';
      pvSoon(f * TL.total);
    });
    tl.addEventListener('pointerleave', () => {
      PV.want = null;
      if (PV.el) PV.el.hidden = true;
    });
    tl.addEventListener('pointerdown', () => {
      if (PV.el) PV.el.hidden = true;
    });
  })();

  /* ---------- collision replay: a red mark plays 1.5 s before the hit up to it at ¼ speed, from a camera that sees the contact side-on ---------- */
  let RP = null;
  function replayHit(tHit) {
    if (!R) return;
    const st = stateAt(tHit);
    if (!st) return;
    const c = S.clearance(st.S, { P: R.P, T: R.T, M: R.M });
    const P0 = c.p ? new THREE.Vector3(...c.p) : new THREE.Vector3(5, 0, -12);
    /* the wire's direction at the contact */
    let tan = new THREE.Vector3(1, 0, 0),
      bd = Infinity;
    const W = st.S.W.p;
    for (let i = 0; i < W.length - 1; i++) {
      const a = new THREE.Vector3(...W[i]),
        b = new THREE.Vector3(...W[i + 1]),
        ab = b.clone().sub(a),
        L2 = ab.lengthSq();
      if (L2 < 1e-9) continue;
      const f = clamp(P0.clone().sub(a).dot(ab) / L2, 0, 1),
        d = a.clone().addScaledVector(ab, f).distanceTo(P0);
      if (d < bd) {
        bd = d;
        tan = ab.normalize();
      }
    }
    /* candidate directions from above and around; the best sees the wire side-on and is near the current view */
    const cur = camera.position.clone().sub(orbit.target).normalize();
    let best = null,
      bs = -Infinity;
    for (let el = 15; el <= 60; el += 15)
      for (let az = 0; az < 360; az += 30) {
        const e2 = el * DEG,
          a = az * DEG,
          d = new THREE.Vector3(
            Math.cos(e2) * Math.cos(a),
            Math.cos(e2) * Math.sin(a),
            Math.sin(e2),
          ),
          sc = d.clone().cross(tan).length() * 1.0 + d.dot(cur) * 0.6;
        if (sc > bs) {
          bs = sc;
          best = d;
        }
      }
    const dist = Math.max(140, R.T.wireD * 60),
      to = { p: P0.clone().addScaledVector(best, dist), t: P0.clone() };
    if (RP && RP.speed0 != null) speed = RP.speed0;
    RP = {
      hit: tHit,
      end: Math.min(TL.total, tHit + 1),
      held: false,
      holdT: 0,
      speed0: speed,
      cam: {
        t0: performance.now(),
        dur: 650,
        fp: camera.position.clone(),
        ft: orbit.target.clone(),
        fu: camera.up.clone(),
        tp: to.p,
        tt: to.t,
      },
    };
    lastA = null;
    camera.up.set(0, 0, 1);
    tau = clamp(tHit - 1.5, 0, TL.total);
    speed = 0.25;
    setPlay(true);
    rpTag(true);
  }
  function rpEnd(keep) {
    if (!RP) return;
    const r = RP;
    RP = null;
    speed = r.speed0;
    $('#pSpeed').value = String(speed);
    rpTag(false);
    if (keep) {
      tau = r.hit;
      setPlay(false);
      needShow = dirty = true;
    }
  }
  function rpTag(on, ph) {
    let e = $('#pRpTag');
    if (!e) {
      e = document.createElement('div');
      e.id = 'pRpTag';
      e.className = 'prptag';
      e.setAttribute('role', 'status');
      vp.appendChild(e);
    }
    e.hidden = !on;
    e.classList.toggle('hit', ph === 'hit');
    if (on)
      e.innerHTML =
        ph === 'hit'
          ? '<span class="dot"></span>Contact'
          : ph === 'after'
            ? '<span class="dot"></span>Slow-motion replay · after the contact'
            : '<span class="dot"></span>Slow-motion replay · ¼ speed';
  }
  function rpTick() {
    if (!RP) return;
    const c = RP.cam;
    if (c) {
      const k = Math.min(1, (performance.now() - c.t0) / c.dur),
        f = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      camera.position.lerpVectors(c.fp, c.tp, f);
      orbit.target.lerpVectors(c.ft, c.tt, f);
      camera.up.set(0, 0, 1);
      camera.lookAt(orbit.target);
      dirty = true;
      if (k >= 1) RP.cam = null;
    }
    if (tau >= RP.end - 1e-6) rpEnd(true);
  }
  function tlShow() {
    if (!TL.total) return;
    $('#pFill').style.width = (tau / TL.total) * 100 + '%';
    const j = TL.segs ? TL.segs.findIndex((q) => tau >= q.t0 - 1e-9 && tau < q.t1) : -1,
      jj = j < 0 && TL.segs && TL.segs.length && tau >= TL.total - 1e-9 ? TL.segs.length - 1 : j;
    if (jj !== TL.cur) {
      TL.cur = jj;
      $$('#pSegs i').forEach((x, i) => x.classList.toggle('on', i === jj));
      $$('#pLabs button').forEach((x) => x.classList.toggle('on', +x.dataset.seg === jj));
    }
  }
  function moveAt(t) {
    let lo = 0,
      hi = TL.starts.length - 1;
    if (hi < 0) return -1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (TL.starts[m] <= t) lo = m;
      else hi = m - 1;
    }
    return lo;
  }
  function stateAt(t) {
    if (!R || !R.moves.length) return null;
    if (live) return { S: R.moves[live.k].at(live.lt), k: live.k, lt: live.lt };
    const k = moveAt(t),
      m = R.moves[k],
      lt = clamp((t - TL.starts[k]) / TL.durs[k], 0, 1);
    return { S: m.at(lt), k, lt };
  }
  function seek(t, stop) {
    if (RP) rpEnd(false);
    tau = clamp(t, 0, TL.total);
    if (stop) setPlay(false);
    needShow = dirty = true;
  }
  const PLAY =
      '<svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z" fill="currentColor" stroke="none"/></svg>',
    PAUSE =
      '<svg viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" fill="currentColor" stroke="none"/><rect x="14" y="5" width="4" height="14" fill="currentColor" stroke="none"/></svg>';
  function setPlay(on) {
    playing = !!on && !!R && R.moves.length > 0;
    if (playing && tau >= TL.total - 1e-6) tau = 0;
    $('#pPlay').innerHTML = playing ? PAUSE : PLAY;
    $('#pPlay').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    gGhost.visible = showGhost && !playing && !live;
    dirty = true;
  }
  const tmp = new THREE.Vector3(),
    AXIS_X = new THREE.Vector3(1, 0, 0);
  function show() {
    const st = stateAt(tau);
    const scrub = $('#pScrub');
    if (document.activeElement !== scrub || playing)
      scrub.value = TL.total ? Math.round((tau / TL.total) * 10000) : 0;
    tlShow();
    if (!st) {
      wireMesh.visible = false;
      haloMesh.visible = false;
      $('#pRead').hidden = true;
      $('#pNow').hidden = true;
      setHtml($('#pMove'), '');
      blabs.textContent = '';
      return;
    }
    const s = st.S;
    gHead.rotation.x = s.A * DEG;
    poseLift(s.Y, R.P);
    gDisc.rotation.z = s.Z * DEG;
    if (follow && !RP) {
      if (lastA != null && Math.abs(s.A - lastA) > 1e-6) {
        const d = (s.A - lastA) * DEG;
        camera.position.sub(orbit.target).applyAxisAngle(AXIS_X, d).add(orbit.target);
        camera.up.applyAxisAngle(AXIS_X, d);
        camera.lookAt(orbit.target);
      }
      lastA = s.A;
    }
    const g = tubeInto(wireMesh.geometry, s.W.p, Math.max(R.T.wr, 0.35));
    wireMesh.geometry = g || new THREE.BufferGeometry();
    wireMesh.visible = !!g;
    haloU.hw.value = Math.max(R.T.wr * 2.4, 1.4) - Math.max(R.T.wr, 0.35);
    haloMesh.geometry = wireMesh.geometry;
    haloMesh.visible = false;
    const c = S.clearance(s, { P: R.P, T: R.T, M: R.M });
    clearHiMesh();
    const lvl = c.c < 0 ? 'err' : c.c < R.P.margin ? 'warn' : 'ok';
    if (lvl !== 'ok' && c.prim) {
      const m = (c.prim.part != null && meshByPart.get(c.prim.part)) || meshById.get(c.prim.id);
      if (m && m.material.emissive) {
        if (m.material.userData && m.material.userData.keep) {
          hiOrigMat = m.material;
          m.material = m.material.clone();
          m.material.userData = {};
        }
        m.material.emissive.copy(lvl === 'err' ? TH.err : TH.warn).multiplyScalar(0.55);
        hiMesh = m;
      }
      mark.visible = true;
      mark.position.set(...c.p);
      mark.scale.setScalar(Math.max(2, R.T.wireD * 1.2));
      markMat.color.copy(lvl === 'err' ? TH.err : TH.warn);
    } else mark.visible = false;
    wireMat.color.copy(lvl === 'err' ? TH.err || WIRE_BAD : WC_BASE);
    wireMat.emissive.copy(lvl === 'err' ? WE_HIT : WE_BASE);
    const m = R.moves[st.k],
      b = R.bends.find((x) => x.i === m.bend),
      grp = b ? bendGroups.find((q) => q.dn === b.dn) : null;
    /* cues: head arrow for the coming turn, pin trail while bending */
    const nx = R.moves[st.k + 1],
      mA = m.multi && m.also.A[0] !== m.also.A[1],
      ck =
        st.k +
        '|' +
        (m.kind === 'rot' || mA ? 'r' : '') +
        (nx && nx.kind === 'rot' && m.kind === 'feed' ? 'n' : '');
    if (ck !== cueKey) {
      cueKey = ck;
      if (m.kind === 'rot') headArrow(m.from, m.to);
      else if (mA) headArrow(m.also.A[0], m.also.A[1]);
      else if (nx && nx.kind === 'rot' && m.kind === 'feed') headArrow(nx.from, nx.to);
      else disposeG(gCue);
      if (m.kind === 'bend' || m.kind === 'release')
        pinTrail(m.kind === 'bend' ? m : R.moves[st.k - 1], b);
      else disposeG(gTrail);
    }
    /* bend numbers at the corners already made */
    const L = [];
    for (const q of bendGroups) {
      const done =
        st.k >= (releaseIdx.get(q.i1) || 1e9) ||
        (b && b.dn === q.dn && st.k >= (releaseIdx.get(q.i0) || 1e9) - 1);
      if (!done && !(b && b.dn === q.dn)) continue;
      const lam = s.X + R.T.rn - q.u;
      if (lam < R.T.rn) continue;
      const p = pointAt(s.W, lam);
      if (p) L.push({ p, t: String(q.dn), cur: b && b.dn === q.dn });
    }
    blabData = L;
    buildBlabs();
    /* current bend on the target preview */
    curMark.visible = false;
    if (grp && R.designPts && gGhost.visible) {
      const q = R.designPts[R.designPts.idx.indexOf(grp.pt)];
      if (q) {
        curMark.position.set(...R.map(q));
        curMark.scale.setScalar(Math.max(4, R.T.wireD * 3));
        curMark.visible = true;
      }
    }
    setHtml(
      $('#pMove'),
      `<b>${esc(S.moveName(m, R))}</b> <small>· ${
        m.multi
          ? Object.entries(S.moveRange(m))
              .filter(([a, v]) => Math.abs(v[1] - v[0]) > 1e-6)
              .map(([a, v]) => `${a} ${fx(v[0], 2)} → ${fx(v[1], 2)}`)
              .join(', ')
          : `${m.ax} ${fx(m.from, 2)} → ${fx(m.to, 2)}`
      } · ${mmss(live ? TL.starts[st.k] : tau)} / ${mmss(TL.total)}</small>`,
    );
    const now = $('#pNow');
    if (grp) {
      now.hidden = false;
      setHtml(
        now,
        `Bend <b>${grp.dn} of ${R.nDesign}</b>${grp.step ? `R ${fx(grp.step.R, 1)} · step ${b.step.k}/${b.step.N}` : `${fx(grp.theta, 1)}° · plane ${fx(grp.first.A, 1)}°`}`,
      );
    } else {
      now.hidden = !m.tail;
      setHtml(now, m.tail ? '<b>Tail</b>feed out, then cut' : '');
    }
    const r = $('#pRead');
    r.hidden = false;
    setHtml(
      r,
      `<div><b>X</b>${fx(s.X, 2)} mm</div><div><b>Y</b>${fx(s.Y, 2)} mm</div><div><b>Z</b>${fx(s.Z, 2)}°</div><div><b>A</b>${fx(s.A, 2)}°</div><div class="cl ${lvl}">${c.prim ? `${lvl === 'err' ? 'Touching' : 'Clearance ' + fx(c.c, 1) + ' mm to'} the ${esc(S.lc(c.prim.n))}` : 'Nothing nearby'}</div>`,
    );
    const curDn = grp ? grp.dn : null;
    if (curDn !== lastCurDn) {
      lastCurDn = curDn;
      $$('#pTab .brow').forEach((el) => {
        const current = !!(curDn != null && +el.dataset.dn === curDn);
        if (el.classList.contains('cur') === current) return;
        el.classList.toggle('cur', current);
        const button = el.querySelector('.bend-jump');
        if (current) button.setAttribute('aria-current', 'step');
        else button.removeAttribute('aria-current');
      });
    }
    if (window.WBRun && live)
      window.WBRun.onShow && window.WBRun.onShow({ k: st.k, grp, move: m, lvl, c });
  }
  /* playback draws the wire again every frame: when the tube keeps its vertex count, fill its position and normal
     buffers directly in place (zero geometry/Vector3 allocations and zero GPU buffer churn) */
  function tubeInto(old, pts, rad, radial = 12) {
    const n = filterTubePts(pts);
    if (n < 2) {
      old.dispose();
      return null;
    }
    const pos = old.getAttribute('position'),
      nor = old.getAttribute('normal'),
      verts = n * (radial + 1);
    if (!pos || !nor || !old.index || pos.count !== verts) {
      old.dispose();
      return tube(pts, rad, radial);
    }
    fillTubeData(tubePts, n, rad, radial, pos.array, nor.array);
    pos.needsUpdate = true;
    nor.needsUpdate = true;
    old.boundingSphere = null;
    old.boundingBox = null;
    return old;
  }
  /* the readouts change only some frames: rewriting the same markup still costs a style pass */
  function setHtml(el, html) {
    if (el._html === html) return;
    el._html = html;
    el.innerHTML = html;
  }
  function pointAt(W, l) {
    const L = W.lam;
    for (let i = 0; i < L.length - 1; i++)
      if (l <= L[i + 1] + 1e-9 && l >= L[i] - 1e-9) {
        const f = (l - L[i]) / Math.max(1e-12, L[i + 1] - L[i]),
          a = W.p[i],
          b = W.p[i + 1];
        return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
      }
    return null;
  }
  let blabData = [],
    blabDivs = [];
  function buildBlabs() {
    const key = blabData.map((d) => d.t + (d.cur ? '*' : '')).join(',');
    if (buildBlabs.key !== key) {
      buildBlabs.key = key;
      blabs.textContent = '';
      blabDivs = blabData.map((d) => {
        const e = document.createElement('div');
        e.className = 'blab' + (d.cur ? ' cur' : '');
        e.textContent = d.t;
        blabs.appendChild(e);
        return e;
      });
    }
    placeBlabs();
  }
  let vpW = 0,
    vpH = 0;
  function placeBlabs() {
    if (!blabData.length) return;
    const w = vpW || canvas.clientWidth,
      h = vpH || canvas.clientHeight;
    blabData.forEach((d, i) => {
      const e = blabDivs[i];
      if (!e) return;
      tmp.set(...d.p).project(camera);
      if (tmp.z > 1 || tmp.z < -1) {
        e.style.display = 'none';
        return;
      }
      e.style.display = '';
      e.style.transform = `translate(${((tmp.x + 1) / 2) * w + 8}px,${((1 - tmp.y) / 2) * h - 10}px) translate(-50%,-50%)`;
    });
  }

  /* ---------- camera ---------- */
  function resize() {
    const el = mountEl || vp,
      w = el.clientWidth,
      h = el.clientHeight;
    if (!w || !h) return;
    vpW = w;
    vpH = h;
    if (glr) glr.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  }
  new ResizeObserver(resize).observe(vp);
  function bounds() {
    const b = new THREE.Box3(new THREE.Vector3(-120, -130, -260), new THREE.Vector3(90, 130, 70));
    if (R && R.final) {
      for (const p of R.final.W.p) b.expandByPoint(new THREE.Vector3(...p));
    }
    return b;
  }
  /* what the standard views frame: the bend head and the finished part, so the wire isn't lost in the whole cabinet
     (panning is still limited by bounds()) */
  function viewBounds() {
    const b = new THREE.Box3(new THREE.Vector3(-50, -60, -70), new THREE.Vector3(60, 60, 40));
    if (R && R.final) {
      for (const p of R.final.W.p) b.expandByPoint(new THREE.Vector3(...p));
    }
    return b;
  }
  function view(k) {
    if (k !== 'keep') {
      camera.up.set(0, 0, 1);
      lastA = null;
    }
    const b = viewBounds(),
      bc = b.getCenter(new THREE.Vector3()),
      c = new THREE.Vector3(15, 0, -15),
      r = Math.max(120, b.getSize(new THREE.Vector3()).length() / 2 + bc.distanceTo(c) * 0.6),
      d = {
        iso: [1, -1.15, 0.75],
        top: [0, -0.001, 1],
        front: [1, 0, 0.001],
        side: [0, -1, 0.001],
        op: [1, -0.28, 0.38],
      }[k] || [1, -1.15, 0.75];
    const dir = new THREE.Vector3(...d).normalize(),
      dist =
        ((r / Math.sin((camera.fov * DEG) / 2)) * (k === 'op' ? 0.8 : 1.02)) /
        Math.min(1, camera.aspect);
    orbit.maxDistance = Math.max(1200, dist * 1.8);
    orbit.target.copy(c);
    camera.position.copy(c).addScaledVector(dir, dist);
    camera.near = Math.max(1, orbit.minDistance / 20);
    camera.far = orbit.maxDistance * 8;
    camera.updateProjectionMatrix();
    orbit.update();
    dirty = true;
    needShow = true;
  }
  const panBox = new THREE.Box3(),
    tmpV = new THREE.Vector3();
  let panBoxFor = null;
  orbit.addEventListener('change', () => {
    if (panBoxFor !== R) {
      panBox.copy(bounds()).expandByScalar(250);
      panBoxFor = R;
    }
    if (!panBox.containsPoint(orbit.target)) {
      panBox.clampPoint(orbit.target, tmpV);
      tmpV.sub(orbit.target);
      camera.position.add(tmpV);
      orbit.target.add(tmpV);
    }
    dirty = true;
  });
  let lastT = performance.now(),
    ghostT = 0;
  const ghostStill = matchMedia('(prefers-reduced-motion: reduce)');
  /* the pulse runs for two sweeps after the target is made or the view is used, then rests with the glow past the tip, so a
     still Program view stops drawing (each frame is a full redraw of the machine) */
  ['pointerdown', 'wheel', 'keydown'].forEach((t) =>
    host.addEventListener(t, ghostAwake, { passive: true }),
  );
  orbit.addEventListener('change', ghostAwake);
  /* the 3D view holds still while the search window is up: the frozen scene sits under the window, and the CPU goes to the search */
  let srchDrawn = false,
    drewLast = false,
    restUntil = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    if (drewLast) restUntil = now + WBViewSharpness.restAfter(SHARP, now - lastT);
    drewLast = false;
    const dt = Math.min(0.1, (now - lastT) / 1000);
    lastT = now;
    if (!visible() && !mountEl) return;
    if (document.body.classList.contains('searching')) {
      if (srchDrawn) return;
      srchDrawn = true;
    } else srchDrawn = false;
    if (playing && !live) {
      if (!(RP && RP.holdT && performance.now() < RP.holdT)) tau += dt * speed;
      /* replay: a short hold at the moment of contact, then on through it */
      if (RP && !RP.held && tau >= RP.hit) {
        tau = RP.hit;
        RP.held = true;
        RP.holdT = performance.now() + 700;
        rpTag(true, 'hit');
      } else if (RP && RP.held && RP.holdT && performance.now() >= RP.holdT) {
        RP.holdT = 0;
        rpTag(true, 'after');
      }
      if (RP && tau > RP.end) tau = RP.end;
      if (riskWin && tau > riskWin.b) tau = riskWin.a;
      if (tau >= TL.total) {
        tau = TL.total;
        setPlay(false);
      }
      dirty = true;
    }
    rpTick();
    orbit.update();
    if (playing || needShow) {
      show();
      needShow = false;
    }
    /* the target's slow pulse needs no more than ~20 frames a second, and none with reduced motion */
    if (ghost && gGhost.visible && !ghostStill.matches && ghostUntil && now - ghostT >= 50) {
      ghostT = now;
      if (now < ghostUntil) pulseGhost(now);
      else {
        ghostUntil = 0;
        pulseGhost(Math.floor(now / GHOST_PER) * GHOST_PER + GHOST_PER - 1);
      }
      dirty = true;
    }
    if (!dirty && glr && WBViewSharpness.needsSharpFrame(SHARP, now, glr.getPixelRatio()))
      dirty = true;
    if (dirty && now >= restUntil) {
      drawFrame(now);
      keepPrograms();
      placeBlabs();
      dirty = false;
      drewLast = true;
    }
  }
  /* adaptive sharpness (view-sharpness.js): moving frames may drop to 1× or 0.75× pixels when they come slowly; a view
     that holds still is drawn again at full sharpness */
  function drawFrame(now) {
    const moving = playing || WBViewSharpness.recentlyDrawn(SHARP, now),
      ratio = WBViewSharpness.frameRatio(SHARP, now, moving),
      gl = GL();
    if (gl.getPixelRatio() !== ratio) {
      gl.setPixelRatio(ratio);
      resize();
    }
    gl.render(scene, camera);
  }
  requestAnimationFrame(loop);
  /* make the 3D context (and compile the shaders of what is already in the scene) while the pointer is on its way to
     Program, or once the app has been idle for a moment after launch, so the first visit doesn't wait for it */
  {
    /* the machine, the target and the cues only exist once a plan is shown: compile their kinds of material now (the
       same settings as buildMachine() and buildGhost()) so the first plan doesn't wait for them */
    const warmShaders = () => {
      const box = new THREE.BoxGeometry(1, 1, 1),
        col4 = box.clone(),
        mats = [],
        g = new THREE.Group();
      col4.setAttribute(
        'color',
        new THREE.BufferAttribute(new Float32Array(col4.attributes.position.count * 4), 4),
      );
      const std = (o) => ({ metalness: 0.15, roughness: 0.75, envMapIntensity: 0.6, ...o });
      for (const side of [THREE.FrontSide, THREE.DoubleSide])
        for (const t of [false, true])
          mats.push([
            box,
            new THREE.MeshStandardMaterial(
              std({ side, transparent: t, depthWrite: !t, opacity: t ? 0.2 : 1 }),
            ),
          ]);
      mats.push([box, new THREE.LineBasicMaterial({ transparent: true, opacity: 0.5 })]);
      mats.push([
        col4,
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
        }),
      ]);
      mats.push([
        box,
        new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0.5,
          depthWrite: false,
          toneMapped: false,
        }),
      ]);
      mats.push([
        box,
        new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0.5,
          depthTest: false,
          toneMapped: false,
        }),
      ]);
      for (const [geo, m] of mats)
        g.add(m.isLineBasicMaterial ? new THREE.LineSegments(geo, m) : new THREE.Mesh(geo, m));
      scene.add(g);
      try {
        GL().compile(scene, camera);
        keepPrograms();
      } finally {
        scene.remove(g);
        for (const [, m] of mats) m.dispose();
        box.dispose();
        col4.dispose();
      }
    };
    let lastUserAct = performance.now();
    ['pointerdown', 'keydown', 'input'].forEach((t) =>
      window.addEventListener(
        t,
        () => {
          lastUserAct = performance.now();
        },
        { capture: true, passive: true },
      ),
    );
    const warm = (force) => {
      ensureBuiltinMesh();
      if (glr) return;
      if (!force && performance.now() - lastUserAct < 1200) {
        setTimeout(() => warm(false), 1200);
        return;
      }
      setTimeout(() => {
        if (glr) return;
        try {
          GL().compile(scene, camera);
          warmShaders();
          keepPrograms();
        } catch (e) {
          /* warming the shaders only saves time later: they compile on first use anyway */
        }
      }, 0);
    };
    document.querySelectorAll('[data-wsbtn="program"], #bNext').forEach((b) => {
      b.addEventListener('pointerenter', () => warm(true), { passive: true });
      b.addEventListener('focus', () => warm(true));
    });
    setTimeout(
      () =>
        window.requestIdleCallback
          ? requestIdleCallback(() => warm(false), { timeout: 4000 })
          : warm(false),
      2500,
    );
  }

  /* ---------- planning ---------- */
  const SETTLED = 150; // ms without another change, then the part is planned again
  function invalidate() {
    syncDesign();
    stale = true;
    clearTimeout(runT);
    if (visible()) runT = setTimeout(run, SETTLED);
  }
  function chip(cls, text) {
    const c = $('#pChip');
    c.className = 'pchip ' + cls;
    c.querySelector('span').textContent = text;
  }
  /* while a part runs, the plan it was sent from stays: Control follows it for the off-plan hold, the live view and
     the resume program. A change made meanwhile is planned when the part ends (wb:job) */
  let heldForRun = false;
  const partRunning = () =>
    !!(window.WBControl && WBControl.machine && WBControl.machine.partRunning());
  function holdForRun() {
    heldForRun = true;
    stale = true;
    chip('run', 'A part is running: the change is simulated when it ends');
  }
  window.addEventListener('wb:job', (e) => {
    if (e.detail && e.detail.busy) return;
    if (!heldForRun) return;
    heldForRun = false;
    stale = true;
    if (visible()) run();
  });
  function run() {
    clearTimeout(runT);
    if (!window.WB) return;
    if (R && partRunning()) {
      holdForRun();
      return;
    }
    const part = curPart();
    if (JSON.stringify(part) !== lastSig && WB.fixCancel) WB.fixCancel();
    lastSig = JSON.stringify(part);
    stale = false;
    if (running && running.job) running.job.cancel();
    running = null;
    if (!part.pts || part.pts.length < 2) {
      planIdle();
      R = null;
      G = '';
      chip('run', 'Draw a part in Design first');
      status('No part', '');
      renderAll();
      return;
    }
    chip('run', 'Simulating… 0 %');
    status('Simulating…', '');
    try {
      WBBusy.set('plan', 0);
    } catch (e) {
      /* the busy bar is an extra: planning goes on without it */
    }
    /* a plan is already shown: keep it, faded, until the new one is ready */
    if (R) document.body.classList.add('pstale');
    else
      $('#pTiles').innerHTML =
        '<div class="tile st" style="grid-column:1/-1"><span>Simulating every move…</span><div class="pbarw"><div id="pProg"></div></div></div>';
    const opt = {
        dir,
        overrides: over,
        rho: rhoOpt,
        ...critOpt(part),
        ...(forceOpt && forceOpt.key === forceKey(part) ? { force: forceOpt.force } : {}),
      },
      prog = (f) => {
        const p = Math.round((f || 0) * 100);
        chip('run', `Simulating… ${p} %`);
        try {
          WBBusy.set('plan', f || 0);
        } catch (e) {
          /* the busy bar is an extra: planning goes on without it */
        }
        const b = $('#pProg');
        if (b) b.style.width = p + '%';
      };
    /* the collision maths runs in a worker; the page replays the recorded results to get the full plan in milliseconds */
    if (planningWorkers.available) {
      const me = {};
      running = me;
      const job = planJob(part, P, { ...opt, record: true }, prog);
      me.job = job;
      job.then(
        (sum) => {
          if (running !== me || !sum) return;
          let res = null;
          if (sum.trace)
            try {
              res = withSearch(
                S.plan(part, P, { ...opt, force: sum.force, replay: sum.trace }),
                sum,
              );
            } catch (e) {
              console.warn('replay', e);
            }
          if (running !== me) return;
          if (res) {
            running = null;
            finish(res);
          } else runLocal(part, opt);
        },
        (err) => {
          if (running === me) runLocal(part, opt);
        },
      );
      return;
    }
    runLocal(part, opt);
  }
  /* critical lengths (marked in Design) as leg indices, for the planner's start-end choice */
  function critLegsOf(part) {
    const c = (part.tol && part.tol.crit) || {},
      P0 = part.pts || [],
      out = [];
    for (let i = 0; i < P0.length - 1; i++) if (c[`len:${P0[i].k}-${P0[i + 1].k}`]) out.push(i);
    return out;
  }
  function critOpt(part) {
    const cl = critLegsOf(part);
    return cl.length ? { critLegs: cl, cutSd: P.cutSd } : {};
  }
  /* a replayed plan gets back what the worker's whole-part search found: its note and the reason per bend */
  function withSearch(res, sum) {
    if (!res || !sum) return res;
    res.force = sum.force;
    res.search = sum.search;
    if (sum.optNotes && sum.optNotes.length) res.notes.unshift(...sum.optNotes);
    if (sum.why) for (const b of res.bends) if (sum.why[b.i]) b.why = sum.why[b.i];
    return res;
  }
  function runLocal(part, opt) {
    const g = S.planGen(part, P, opt),
      me = { g };
    running = me;
    const step = () => {
      if (running !== me) return;
      const t0 = performance.now();
      let r;
      try {
        do {
          r = g.next();
        } while (!r.done && performance.now() - t0 < 28);
      } catch (err) {
        console.error(err);
        running = null;
        chip('err', 'Simulation failed');
        status('Failed', 'err');
        planIdle();
        $('#pTiles').innerHTML =
          '<div class="tile err" style="grid-column:1/-1"><b>The simulation failed</b><small>' +
          esc(err.message) +
          '</small></div>';
        return;
      }
      if (!r.done) {
        const p = Math.round(((r.value && r.value.progress) || 0) * 100);
        chip('run', `Simulating… ${p} %`);
        try {
          WBBusy.set('plan', p / 100);
        } catch (e) {
          /* the busy bar is an extra: planning goes on without it */
        }
        const b = $('#pProg');
        if (b) b.style.width = p + '%';
        setTimeout(step, 0);
        return;
      }
      running = null;
      finish(r.value);
    };
    setTimeout(step, 20);
  }
  /* the best plan still fails: let the geometry helper look for the smallest drawing change in the background */
  function autoFix() {
    const W = window.WB;
    if (!W || !W.fixAuto || !R) return;
    const bad = R.coll || R.errors.some((x) => x.bend != null);
    if (!bad) {
      W.fixCancel();
      return;
    }
    if (P.autoFix === false) return;
    setTimeout(() => {
      if (R && lastSig === JSON.stringify(curPart())) W.fixAuto(lastSig);
    }, 300);
  }
  function fixBlock() {
    const W = window.WB;
    if (!W || !W.fixState || !R || !(R.coll || R.errors.some((x) => x.bend != null))) return '';
    const st = W.fixState();
    if (st.key !== lastSig) return '';
    if (st.st === 'busy')
      return `<li class="adv fixa">${fold('fixbusy', '<b>Looking for the smallest change to the part that makes it bendable…</b>', '<small>The geometry helper is trying lengths, angles and bend planes in the background.</small>')}</li>`;
    if (st.st !== 'done') return '';
    if (!st.cands.length)
      return `<li class="adv fixa">${fold('fixnone', '<b>No small change to the part clears it.</b>', `${st.split ? `It can be made in two pieces: ${esc(st.split.desc)}.` : st.second ? `The machine gets as far as bend ${st.second.upTo}.` : ''}<span class="advs"><button class="btn sm" data-adv="fixgeo">Open the geometry helper</button></span>`)}</li>`;
    return `<li class="adv fixa ok">${fold('fixways', `<b>Ways to make it bendable</b> (${st.cands.length}, smallest change first)`, `${st.cands.map((c, k) => `<div class="fixc"><span>${esc(c.desc)}${c.warn ? ` <small>· ${c.warn} close call${c.warn > 1 ? 's' : ''}</small>` : ''}</span><button class="btn sm${k === 0 ? ' pri' : ''}" data-fixa="${k}">Apply</button></div>`).join('')}<small>Apply changes the drawing (Undo in Design puts it back). Lengths and angles you marked as fixed are not touched.</small>`)}</li>`;
  }
  function planIdle() {
    document.body.classList.remove('pstale');
    try {
      WBBusy.clear('plan');
    } catch (e) {
      /* the busy bar is an extra: planning goes on without it */
    }
  }
  function finish(res) {
    planIdle();
    /* a plan started before the part did: the running part keeps its plan, this change is planned when it ends */
    if (R && partRunning()) {
      holdForRun();
      return;
    }
    needShow = true;
    R = res;
    setTimeout(autoFix, 0);
    try {
      hwRecord(curPart(), R);
    } catch (e) {
      console.warn(e);
    }
    try {
      G = S.gcode(R);
    } catch (e) {
      G = '; ' + e.message;
    }
    prepCues();
    buildMachine(R.M);
    buildGhost();
    buildTimeline();
    wireTint();
    tau = 0;
    setPlay(false);
    renderAll();
    syncDesign();
    if (!view.done) {
      view('iso');
      view.done = true;
    }
    dirty = true;
    window.dispatchEvent(new Event('wb:plan'));
  }
  function planStatus() {
    if (!R) return { cls: 'run', t: 'Not simulated yet', s: 'Not simulated' };
    if (R.errors.length)
      return {
        cls: 'err',
        t: `Can't be bent as drawn`,
        s: `${R.errors.length} error${R.errors.length > 1 ? 's' : ''}`,
      };
    if (R.coll)
      return {
        cls: 'err',
        t: `${R.coll} collision${R.coll > 1 ? 's' : ''}`,
        s: `${R.coll} collision${R.coll > 1 ? 's' : ''}`,
      };
    if (R.warn)
      return {
        cls: 'warn',
        t: `Clears, ${R.warn} tight spot${R.warn > 1 ? 's' : ''}`,
        s: `${R.warn} tight`,
      };
    return { cls: 'ok', t: 'Collision-free', s: 'Collision-free' };
  }

  /* ---------- panels ---------- */
  function renderAll() {
    renderTiles();
    renderIssues();
    renderTable();
    renderTool();
    renderMeasure();
    $('#pG').value = G;
    const st = planStatus();
    chip(st.cls, st.t);
    status(st.s, st.cls === 'run' ? '' : st.cls);
  }
  let accOpen = false;
  /* ---------- predicted accuracy (sim.js tolPredict) for the current plan, cached on the plan ---------- */
  function accOf() {
    if (!R) return null;
    if (R.acc) return R.acc;
    const p = curPart();
    if ((p.pts || []).length < 2) return null;
    const T = R.T,
      cf = S.sbConf(P, p.material || '', T.wireD, T),
      learned = cf.sd != null && cf.n >= 4;
    const tl = p.tol || {},
      c0 = tl.crit || {},
      crit = {},
      pts = p.pts;
    for (let i = 0; i < pts.length - 1; i++)
      if (c0[`len:${pts[i].k}-${pts[i + 1].k}`]) crit['len:' + i] = true;
    for (let i = 1; i < pts.length - 1; i++) if (c0[`ang:${pts[i].k}`]) crit['ang:' + i] = true;
    const a = S.tolPredict(p, {
      sa: learned ? cf.sd : 0.8,
      sr: P.rollSd,
      sf0: P.feedSd0,
      sfp: P.feedSdPct,
      scut: P.cutSd,
      slead: P.leadSd,
      rev: R.rev,
      crit,
      tolLen: +P.tolLen > 0 ? +P.tolLen : null,
      tolAng: +P.devAng > 0 ? +P.devAng : null,
      wireD: T.wireD,
    });
    if (a) {
      a.learned = learned;
      a.saConf = cf;
    }
    R.acc = a;
    return a;
  }
  function accBlock() {
    const a = accOf();
    if (!a) return '';
    const cr = a.dims.filter((d) => d.crit),
      bad = a.dims.filter((d) => d.ok === false && (d.crit || d.kind !== 'len')),
      crBad = cr.filter((d) => d.ok === false);
    const u = (d) => (d.kind === 'ang' ? '°' : ' mm'),
      row = (d) =>
        `<tr class="${d.ok === false ? 'bad' : d.ok ? 'ok' : ''}"><td>${d.crit ? '★ ' : ''}${esc(d.label)}${d.cut ? ' <small>(cut off the rod)</small>' : d.lead ? ' <small>(after the trim cut)</small>' : ''}</td><td>${fx(d.design, 1)}${u(d)}</td><td>±${fx(d.hw, d.kind === 'ang' ? 1 : 2)}${u(d)}</td><td>${d.tol != null ? '±' + fx(d.tol, 1) + u(d) : '—'}</td><td>${d.ok === false ? '✕' : d.ok ? '✓' : ''}</td></tr>`;
    const sh = Object.entries(a.share)
      .filter(([, v]) => v > 0.05)
      .sort((x, y) => y[1] - x[1])
      .map(
        ([k, v]) =>
          `${{ springback: 'bend angle scatter', plane: 'bend plane (head)', feed: 'feed length' }[k]} ${Math.round(v * 100)} %`,
      )
      .join(', ');
    const ends = a.dims.find((d) => d.kind === 'ends');
    const sum = `<b>Accuracy</b> · 95 % of parts: far end ±${fx(a.far, 1)} mm${ends ? ` · ${a.closed ? 'closing gap' : 'end to end'} ±${fx(ends.hw, 1)} mm` : ''}${cr.length ? ` · ${crBad.length ? `<span class="c err">${crBad.length} of ${cr.length} critical out of tolerance</span>` : cr.every((d) => d.ok) ? `<span class="c ok">${cr.length} critical within tolerance</span>` : `${cr.length} critical`}` : ''}`;
    const tips = [];
    if (crBad.some((d) => d.kind === 'ang') || bad.some((d) => d.kind === 'ang'))
      tips.push(
        a.learned
          ? `Bend angles scatter ±${fx(a.saConf.ci, 1)}° (learned). Check the pins and bushing for play; a matching tooling set and steady wire reduce it.`
          : 'Bend angles use a typical ±0.8° scatter. Measure a few parts (or bend the suggested calibration bends) so the app learns the real value.',
      );
    if (crBad.some((d) => d.kind === 'len' && d.cut))
      tips.push(
        'A critical length is the one cut off the rod. Starting from the other end moves the cut: set Start to “first/last point” in the plan options, or mark a different length critical.',
      );
    if (crBad.some((d) => d.kind === 'len' && !d.cut))
      tips.push(
        'Feed length scatter limits this length: calibrate $100 with the feed wheel (Control › Feed monitor).',
      );
    if (ends && ends.ok === false && a.closed)
      tips.push(
        'The closing gap collects every angle and length error of the part. Put the joint where the gap matters least, or make the gap critical and loosen the others.',
      );
    return `<details class="tdet acc" id="pAcc"${accOpen ? ' open' : ''}><summary>${sum}</summary>
    <table class="acct"><thead><tr><th>Dimension</th><th>Drawing</th><th>95 %</th><th>Tolerance</th><th></th></tr></thead><tbody>${[...cr, ...a.dims.filter((d) => !d.crit)].map(row).join('')}</tbody></table>
    <p class="hint">Mostly from: ${sh || '—'}. Worst corner ±${fx(a.worst, 1)} mm, measured from the first leg. Assumes bend angles ±${fx(a.inputs.sa, 1)}° (${a.learned ? 'learned' : 'typical'}), bend planes ±${fx(a.inputs.sr, 1)}°, feed ±${fx(a.inputs.sf0, 2)} mm + ${fx(a.inputs.sfp, 1)} %, the cut ±${fx(a.inputs.scut, 1)} mm (1σ each). Tolerances: lengths ±${fx(+P.tolLen || 1, 1)} mm, angles ±${fx(+P.devAng || 2, 1)}° (Settings › speeds). ★ = critical in Design (right-click a length or bend).</p>
    ${tips.length ? `<ul class="acctips">${tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</details>`;
  }
  const forceTile = (T) =>
    `<div class="tile ${T.force.lvl === 'ok' ? '' : T.force.lvl}"><span>Bending force <i class="tip" tabindex="0" data-tip="Torque the bend disc needs for this wire: the fully plastic moment at tensile strength (an upper estimate), times pin radius over the free span. Available: bend motor × gearbox × efficiency × speed derating, capped by the gearbox's peak rating.">?</i></span><b class="c ${T.force.lvl}">${fx(T.force.T, 1)} N·m</b><small>${fx(T.force.pct, 0)} % of ${fx(T.force.avail, 0)} N·m · gearbox nominal ${fx(T.force.nom, 0)}</small></div>`;
  function renderTiles() {
    const e = $('#pTiles');
    if (!R) {
      e.innerHTML =
        '<div class="tile st" style="grid-column:1/-1"><b>No simulation yet</b><small>Draw a part in Design, then come back here.</small></div>';
      $('#pTdet').hidden = true;
      return;
    }
    const st = planStatus(),
      mi = R.minAt != null ? R.moves[R.minAt] : null,
      T = R.T;
    const clr = mi ? (mi.res.min < 0 ? 'contact' : fx(mi.res.min, 1)) : '—',
      ccls = mi ? (mi.res.min < 0 ? 'err' : mi.res.min < P.margin ? 'warn' : 'ok') : '';
    const acc = accOf(),
      crit = acc ? acc.dims.filter((d) => d.crit) : [],
      critBad = crit.filter((d) => d.ok === false).length;
    e.innerHTML = `<div class="tile st ${st.cls}"><span>Simulation</span><b>${esc(st.t)}</b><small>shape within ${R.shapeDev < 0.01 ? '0.01' : fx(R.shapeDev, 3)} mm of the drawing</small></div>
  <div class="tile ${ccls}"><span>Closest approach <i class="tip" tabindex="0" data-tip="The smallest gap between the wire and any machine part over the whole run, found by checking every move continuously (${R.moves.reduce((a, m) => a + m.res.samples.length, 0).toLocaleString()} samples spaced so no contact can fall between them). Margin ${fx(P.margin)} mm.">?</i></span><b class="c ${ccls}">${clr}${mi && mi.res.min >= 0 ? ' mm' : ''}</b><small>${mi ? esc(S.moveName(mi, R) + ' · ' + (mi.res.prim ? S.lc(mi.res.prim.n) : '')) : ''}</small></div>
  <div class="tile"><span>Run time</span><b>${mmss(R.time)}</b><small>${fx(R.U, 1)} mm of wire · from the ${R.rev ? 'last' : 'first'} point</small></div>
  ${T.force && T.force.lvl !== 'ok' ? forceTile(T) : ''}
  ${critBad ? `<button type="button" class="paccbad" id="pAccBad">Accuracy: ${critBad} of ${crit.length} critical out of tolerance</button>` : ''}`;
    const ab = $('#pAccBad');
    if (ab)
      ab.onclick = () => {
        $('#pTdet').open = true;
        accOpen = true;
        $('#pAcc').open = true;
        $('#pAcc').scrollIntoView({ block: 'nearest' });
      };
    renderDetails();
    const bad = R.errors.length || R.coll;
    $('#pSend').textContent = bad ? 'Send to Control…' : 'Send to Control';
    $('#pSend2').textContent = $('#pSend').textContent;
  }
  /* the technical numbers, collapsed below the bend list */
  function renderDetails() {
    const T = R.T,
      steps = R.stepNote,
      c = S.sbConf(P, R.part.material || '', T.wireD, T);
    const item = (k, v, sub) =>
      `<div><span>${k}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
    $('#pDet').innerHTML =
      `<div class="pkv">${item('Wire', `Ø${fx(T.wireD)} ${esc(R.part.material || '')}`)}
  ${item('Bends', `${R.nDesign}${steps ? ` + ${steps.steps} steps` : ''}`, R.shape && R.shape.kind !== 'straight' ? esc(R.shape.label) : '')}
  ${item('Tooling set', T.set ? esc(T.set) : 'no tooling set')}
  ${item('Bend radius', `R ${fx(T.Rc)}`)}
  ${item('Springback', `${fx(T.sb.k, 1)} % + ${fx(T.sb.c, 1)}°${c.sd != null ? ` ±${fx(c.ci, 1)}°` : ''}`, `${esc(SBSRC[T.sb.src] || T.sb.src)}${c.sd != null ? ` · ${c.parts} part${c.parts === 1 ? '' : 's'} measured` : ''}`)}</div>
  ${T.force && T.force.lvl === 'ok' ? `<div class="tiles">${forceTile(T)}</div>` : ''}${accBlock()}`;
    $('#pTdet').hidden = false;
    const ac = $('#pAcc');
    if (ac)
      ac.ontoggle = () => {
        accOpen = ac.open;
      };
  }
  /* one-line version of a planner message; messages that are already one line stay as they are */
  function shortMsg(x) {
    if (x.crack) return 'Tight bend radius: may crack';
    if (x.force)
      return x.lvl === 'err'
        ? 'Too much bending force: the bend would likely stall'
        : 'Bending force is over the gearbox rating';
    const forms = [
      [/^(Bend [^:]+): only .* of straight wire sticks out/, 'straight too short for the pins'],
      [/^(Bend [^:]+): the wire made so far doesn't reach/, "the wire doesn't reach the pins"],
      [/^(Bend [^:]+): .* the pins can reach\.$/, 'angle too large for the pins'],
      [/^(Segment [^:]+): .* overlap by/, 'the bends at each end overlap'],
    ];
    for (const [re, t] of forms) {
      const m = x.msg.match(re);
      if (m) return `${m[1]}: ${t}`;
    }
    return x.msg;
  }
  /* which warning lines are expanded, kept across re-renders */
  const openIss = new Set();
  const fold = (key, head, body) =>
    `<details data-k="${esc(key)}"${openIss.has(key) ? ' open' : ''}><summary><span>${head}</span></summary><div class="issb">${body}</div></details>`;
  function renderIssues() {
    const L = [],
      N = [];
    let count = 0;
    if (R) {
      R.errors.forEach((x) => {
        const t = shortMsg(x);
        count++;
        L.push(
          `<li class="err" data-b="${x.bend == null ? '' : x.bend}">${t === x.msg ? esc(x.msg) : fold(x.msg, esc(t), esc(x.msg))}</li>`,
        );
      });
      if (R.coll || R.errors.some((x) => x.bend != null))
        L.push(
          `<li class="adv">${fold('plan', `<b>${R.coll ? `${R.coll} collision${R.coll > 1 ? 's' : ''}` : "Bends that can't be made"}.</b>`, 'Whole-part planning already tried the other choices for each bend. Find a better plan searches longer, including every start end and head roll. If the part itself must change, the geometry helper finds the smallest change that clears.')}<span class="advs"><button class="btn sm pri" data-adv="search"${search && !search.done ? ' disabled' : ''}>${search && !search.done ? 'Searching…' : 'Find a better plan'}</button><button class="btn sm" data-adv="fixgeo">Change the part…</button></span></li>`,
        );
      {
        const fb = fixBlock();
        if (fb) L.push(fb);
      }
      R.warnings.forEach((x) => {
        const b = R.bends.find((q) => q.i === x.bend),
          hit = x.lvl === 'err' && b && !R.moves[x.move].tail,
          t = shortMsg(x),
          see = x.move != null ? ' <small>· click to see it</small>' : '';
        const extra =
          (t === x.msg ? '' : esc(x.msg)) +
          (hit
            ? `<div class="advs">Try: ${P.bidir ? `<button class="btn sm" data-adv="side" data-pt="${b.pt}" data-s="${b.s < 0 ? '+' : '-'}">Bend ${b.dn} from the ${b.s < 0 ? '+' : '−'} side</button>` : '<button class="btn sm" data-adv="bidir">Allow two-sided bending</button>'}<button class="btn sm" data-adv="end">Start from the ${R.rev ? 'first' : 'last'} point</button>${advText(x, b)}</div>`
            : '');
        /* a line with more behind it keeps its "click to see it" hint inside */
        const body = extra && (see && '<small>Click to see it.</small>') + extra,
          head = esc(t) + (extra ? '' : see);
        count++;
        L.push(
          `<li class="${x.lvl === 'err' ? 'err' : ''}" data-m="${x.move == null ? '' : x.move}">${body ? fold(`${x.move} ${x.msg}`, head, body) : head}</li>`,
        );
      });
      R.notes
        .filter((x) => !x.quiet)
        .forEach((x) =>
          N.push(
            `<li class="info">${esc(x.msg)}${x.fix === 'radius' ? `<br><button class="btn sm" data-fix="radius" style="margin-top:6px">Set every bend in the drawing to R ${fx(R.T.Rc)}</button>` : ''}${x.cal ? `<br><button class="btn sm" data-fix="cal" style="margin-top:6px">Calibrate Ø${fx(R.T.wireD)} ${esc(R.part.material || '')}</button>` : ''}</li>`,
          ),
        );
    }
    if (!L.length && !N.length)
      L.push('<li class="info" style="border-left-color:var(--ok)">No problems found.</li>');
    $('#pIss').innerHTML = L.join('');
    $('#pWarnH').hidden = !count;
    $('#pNotes').innerHTML = N.join('');
    $('#pNotesN').textContent = N.length;
    $('#pNotesSec').hidden = !N.length;
    renderSearch();
    $('#pWarnBlk').hidden = !L.length && $('#pSearch').hidden;
  }
  /* what usually helps when the wire hits a given machine part */
  function advText(x, b) {
    const m = R.moves[x.move],
      n = m && m.res.prim ? S.lc(m.res.prim.n) : '';
    if (/head plate|quill|cabinet|housing|rail|motor|leg|bracket/.test(n))
      return `<small class="hint" style="display:block;margin-top:4px">The leg made so far swings into the ${esc(n)}. A shorter leg before bend ${b.dn}, or a different bend order (other start end), usually clears it.</small>`;
    if (/pin|disc/.test(n))
      return `<small class="hint" style="display:block;margin-top:4px">The wire meets the bend tooling. A longer straight before bend ${b.dn} gives the pins room.</small>`;
    return '';
  }
  const SBSRC = {
    calibrated: 'calibrated for this wire',
    model: 'material model, fitted',
    physics: 'from material data',
    material: 'typed for the material',
    preset: 'starting guess',
    none: 'no values',
  };
  const planningWorkers = window.WBProgramWorkers({ S, modelReadyP, planAsync });
  const { planJob } = planningWorkers;

  /* ---------- hardware insights: what the wire hits across parts, and machine changes tried on those parts ---------- */
  const HW_KEY = 'wirecam.hwstats';
  function hwLoad() {
    try {
      return Insights.cleanStats(JSON.parse(localStorage.getItem(HW_KEY)));
    } catch (e) {
      /* damaged statistics: start empty */
      return Insights.emptyStats();
    }
  }
  function hwSave(d) {
    try {
      localStorage.setItem(HW_KEY, JSON.stringify(d));
    } catch (e) {
      /* storage full or blocked: the statistics are kept for this session only */
    }
  }
  function hwRecord(part, Q) {
    const stats = Insights.recordPart(hwLoad(), part, Q, P.margin, Date.now());
    if (!stats) return;
    hwSave(stats);
    if (visible()) renderHW();
  }
  /* the collision model the machine changes start from */
  const hwBase = () => (P.model && P.model.length ? P.model : planningWorkers.model);
  function hwModel(v) {
    const base = hwBase();
    return base ? Insights.variantModel(base, v) : null;
  }
  let hwRun = null;
  function hwCancel() {
    if (!hwRun) return;
    hwRun.cancelled = true;
    hwRun.jobs.forEach((j) => j.cancel());
    hwRun = null;
    searchUIClose();
    renderHW();
    toast('Stopped');
  }
  async function hwSimulate() {
    if (hwRun || (search && !search.done)) return;
    const d = hwLoad(),
      parts = Insights.recentParts(d, Insights.MAX_PARTS_TRIED);
    if (!parts.length) return;
    const vars = Insights.variantsToTry(P.pinR, !!hwBase());
    const me = {
      n: 0,
      cur: 0,
      est: vars.length * parts.length,
      run: new Map(),
      jobs: new Set(),
      best: null,
      now: 'Starting…',
      title: 'Trying machine changes',
    };
    me.alive = () => hwRun === me;
    hwRun = me;
    searchUI(me);
    $('#srchT').textContent = me.title;
    $('#srchCancel').onclick = hwCancel;
    const upd = () => {
      if (hwRun !== me) return;
      let f = 0;
      me.run.forEach((v) => (f += v));
      me.cur = f;
      searchUIUpdate(me);
      $('#srchSub').textContent = `${me.n} of ${me.est} simulations`;
    };
    upd();
    const res = {};
    vars.forEach((v) => (res[v.id] = { v, clean: 0, parts: {} }));
    const one = async (v, q) => {
      const PP = {
        ...P,
        model: Insights.changesModel(v) ? hwModel(v) : P.model,
        ...(v.pinR ? { pinR: v.pinR } : {}),
      };
      me.now = `${v.label}: ${q.name}`;
      const job = planJob(q.part, PP, { stopAtHit: true }, (f) => {
        me.run.set(job, f);
        upd();
      });
      me.jobs.add(job);
      me.run.set(job, 0);
      let r = null;
      try {
        r = await job;
      } catch (e) {
        /* a cancelled or failed plan counts as no result (r stays null) */
      }
      me.jobs.delete(job);
      me.run.delete(job);
      if (hwRun !== me) return;
      me.n++;
      const result = Insights.partResult(r);
      res[v.id].parts[q.sig] = result;
      if (result.ok) res[v.id].clean++;
      upd();
    };
    const tasks = [];
    for (const v of vars) for (const q of parts) tasks.push(() => one(v, q));
    let ti = 0;
    const lane = async () => {
      while (ti < tasks.length && hwRun === me) {
        const t = tasks[ti++];
        await t();
      }
    };
    await Promise.all([...Array(planningWorkers.parallelism)].map(lane));
    if (hwRun !== me) return;
    d.last = {
      t: Date.now(),
      n: parts.length,
      names: Object.fromEntries(parts.map((q) => [q.sig, q.name])),
      res: Object.values(res).map((x) => ({
        id: x.v.id,
        label: x.v.label,
        clean: x.clean,
        parts: x.parts,
      })),
    };
    hwSave(d);
    const change = Insights.bestChange(d.last.res, parts.length);
    me.shown = 1;
    if (window.WBNotify) WBNotify('Machine changes simulated', change.notice);
    await searchUIFinish(me, change.summary).catch((e) =>
      /* only the closing picture is missing: the result is in the list */
      console.warn('Search result:', e && e.message),
    );
    hwRun = null;
    searchUIClose();
    renderHW();
  }
  function renderHW() {
    const el = $('#hwBody');
    if (!el) return;
    const d = hwLoad(),
      parts = Insights.recentParts(d);
    if (!parts.length) {
      el.innerHTML =
        '<p class="hint" style="margin:0">Plan a few parts. The app keeps track of what the wire hits on each one, so you can see which machine part gets in the way most and try changes to it here.</p>';
      return;
    }
    const { n, clean, rows } = Insights.hitSummary(parts);
    let h = `<p class="hwsum">${n} part${n > 1 ? 's' : ''} planned recently · <b>${clean}</b> bend without collisions</p>`;
    if (rows.length)
      h +=
        `<div class="shsec" style="margin:8px 0 2px">WHAT THE WIRE HITS</div>` +
        rows
          .map(
            ([k, a]) =>
              `<div class="hwbar"><span>${esc(S.lc(k))}${a.gen ? ' <small class="hint">(tooling)</small>' : ''}</span><span class="tr"><i style="width:${Math.round((a.c / n) * 100)}%"></i></span><span>${a.c} part${a.c === 1 ? '' : 's'}${a.w ? ` <small class="hint">+${a.w} close</small>` : ''}</span></div>`,
          )
          .join('');
    h += `<div class="row" style="margin-top:10px"><button class="btn sm pri" id="hwGo">Try machine changes on ${Math.min(Insights.MAX_PARTS_TRIED, n)} recent part${n > 1 ? 's' : ''}</button><button class="btn sm" id="hwClear">Forget these parts</button></div>`;
    const L = d.last;
    if (L && L.res) {
      h +=
        `<table class="hwt"><thead><tr><th>Change</th><th>Parts that bend clean</th><th>Parts it fixes</th></tr></thead><tbody>` +
        Insights.changeRows(L)
          .map((x) => {
            const delta =
                !x.current && x.delta
                  ? ` <span class="${x.delta > 0 ? 'up' : 'dn'}">(${x.delta > 0 ? '+' : ''}${x.delta})</span>`
                  : '',
              fixed = x.current
                ? ''
                : x.fixed.length
                  ? esc(x.fixed.slice(0, 4).join(', ')) +
                    (x.fixed.length > 4 ? ` +${x.fixed.length - 4}` : '')
                  : '<span class="hint">none</span>';
            return `<tr class="${x.best ? 'best' : ''}"><td>${esc(x.label)}</td><td><b>${x.clean}</b> of ${L.n}${delta}</td><td>${fixed}${x.broke ? ` <span class="dn">· breaks ${x.broke}</span>` : ''}</td></tr>`;
          })
          .join('') +
        `</tbody></table><p class="hint" style="margin:6px 0 0">Simulated ${new Date(L.t).toLocaleString()} on ${L.n} parts. "Nozzle nose longer" moves everything behind 20 mm from the nozzle face back (the nose and the carriage get longer); the bend unit stays at the nozzle.</p>`;
    }
    el.innerHTML = h;
    $('#hwGo').onclick = hwSimulate;
    $('#hwClear').onclick = () => {
      WBAsk({
        title: 'Forget results',
        text: 'Forget the recorded parts and results?',
        ok: 'Forget',
      }).then((y) => {
        if (y) {
          hwSave(Insights.emptyStats());
          renderHW();
        }
      });
    };
  }
  /* plan without blocking the page: runs the generator in ~20 ms slices. Returns a promise with .cancel(). */
  function planAsync(part, PP, opt, onp) {
    let stop = false;
    const pr = new Promise((res, rej) => {
      let g;
      try {
        g = S.planGen(part, PP, opt);
      } catch (e) {
        return rej(e);
      }
      const step = () => {
        if (stop) return res(null);
        const t0 = performance.now();
        let r;
        try {
          do {
            r = g.next();
          } while (!r.done && performance.now() - t0 < 20);
        } catch (e) {
          return rej(e);
        }
        if (!r.done) {
          if (onp) onp((r.value && r.value.progress) || 0);
          return setTimeout(step, 0);
        }
        res(r.value);
      };
      setTimeout(step, 0);
    });
    pr.cancel = () => {
      stop = true;
    };
    return pr;
  }
  /* how far a plan got before its first collision (search plans stop there) */
  const hitDn = (r) => {
    if (r.hitDn !== undefined) return r.hitDn;
    const h = r.moves.find((m) => m.res.hit),
      hb = h ? r.bends.find((b) => b.i === h.bend) : null;
    return (r.hitDn = hb ? hb.dn : null);
  };
  const planScore = (r) => {
    const nb = r.nBends || Math.max(1, ...r.bends.map((b) => b.dn || 0)),
      hd = r.coll ? hitDn(r) : null;
    return (
      r.errors.length * 1e9 +
      (r.coll ? 1e6 + (1 - (hd != null ? (hd - 1) / nb : 1)) * 5e5 : 0) +
      r.warn * 1e3 +
      r.time
    );
  };
  function planDesc(o, r) {
    if (o.deep)
      return `whole-part search${r && r.search ? ` (${r.search.n} sequences)` : ''}, start at the ${r && r.rev ? 'last' : 'first'} point`;
    const t = [o.dir === 'rev' ? 'start at the last point' : 'start at the first point'];
    for (const pt in o.ov) {
      const b = r.bends.find((q) => q.pt === +pt);
      t.push(`bend ${b ? b.dn : '?'} from the ${o.ov[pt] === '-' ? '−' : '+'} side`);
    }
    if (o.rho) t.push(`part rolled ${o.rho > 0 ? '+' : ''}${o.rho}° in the head`);
    if (o.shift) t.push('pin shift on');
    if (o.bidir) t.push('two-sided bending on');
    return t.join(', ');
  }
  /* the search runs behind a window that blocks the page; the only way out is Cancel (or Esc) */
  function searchUI(me) {
    let ov = $('#srchOv');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'srchOv';
      ov.className = 'srchov';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'true');
      ov.setAttribute('aria-labelledby', 'srchT');
      ov.innerHTML =
        '<div class="srchbox"><h3 id="srchT">Finding a better plan</h3><p class="srchnow" id="srchNow">Starting…</p><div class="pbarw srchbar"><div id="srchBar"></div></div><p class="srchsub" id="srchSub"></p><div class="srchbtn"><button class="btn" id="srchCancel">Cancel</button></div></div>';
      document.body.appendChild(ov);
      $('#srchCancel').onclick = () => cancelSearch();
    }
    $('#srchT').textContent = 'Finding a better plan';
    $('#srchCancel').onclick = () => cancelSearch();
    $('#srchBar').style.width = '0%';
    $('#srchBar').classList.remove('done');
    $('#srchNow').textContent = 'Starting…';
    $('#srchSub').textContent = '';
    $('#srchCancel').hidden = false;
    ov.hidden = false;
    document.body.classList.add('searching');
    const app = document.querySelector('.app');
    if (app) app.inert = true;
    me.t0 = performance.now();
    setTimeout(() => $('#srchCancel').focus(), 0);
  }
  function searchUIUpdate(me) {
    if (!$('#srchOv')) return;
    const f = Math.min(0.99, (me.n + me.cur) / Math.max(me.est, me.n + 1));
    me.shown = Math.max(me.shown || 0, f);
    $('#srchBar').style.width = (me.shown * 100).toFixed(1) + '%';
    $('#srchNow').textContent = me.now || '';
    const b = me.best;
    $('#srchSub').textContent =
      `${me.n} plan${me.n === 1 ? '' : 's'} simulated` +
      (b
        ? ` · best so far: ${b.r.errors.length ? b.r.errors.length + ' error' + (b.r.errors.length > 1 ? 's' : '') : b.r.coll ? 'collides at bend ' + (b.r.hitDn || '?') : b.r.warn ? 'collision-free, ' + b.r.warn + ' close call' + (b.r.warn > 1 ? 's' : '') : 'collision-free'}`
        : '');
  }
  function searchUIClose() {
    const ov = $('#srchOv');
    if (ov) ov.hidden = true;
    document.body.classList.remove('searching');
    const app = document.querySelector('.app');
    if (app) app.inert = false;
  }
  /* the window stays up at least 1.2 s and ends on a full bar with the outcome, so a quick search is still seen */
  function searchUIFinish(me, msg) {
    const alive = () => (me.alive ? me.alive() : search === me);
    return new Promise((res) => {
      const wait = Math.max(0, 1200 - (performance.now() - (me.t0 || 0)));
      setTimeout(() => {
        if (!alive()) return res(false);
        $('#srchT').textContent = 'Search finished';
        $('#srchBar').style.width = '100%';
        $('#srchBar').classList.add('done');
        $('#srchNow').textContent = msg;
        $('#srchCancel').hidden = true;
        setTimeout(() => {
          if (!alive()) return res(false);
          searchUIClose();
          res(true);
        }, 900);
      }, wait);
    });
  }
  function cancelSearch() {
    if (!search || search.done) return;
    const me = search;
    me.cancelled = true;
    if (me.jobs) me.jobs.forEach((j) => j.cancel());
    search = null;
    searchUIClose();
    renderIssues();
    toast('Search cancelled');
  }
  /* keyboard is held while searching: Esc cancels, Tab stays on Cancel, nothing else reaches the page */
  window.addEventListener(
    'keydown',
    (e) => {
      if (!document.body.classList.contains('searching')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (hwRun) hwCancel();
        else cancelSearch();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        $('#srchCancel').focus();
      } else if (!(
        e.target &&
        e.target.id === 'srchCancel' &&
        (e.key === 'Enter' || e.key === ' ')
      ))
        e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
  async function findPlan() {
    if (!R || (search && !search.done)) return;
    try {
      await findPlan0();
    } catch (e) {
      console.error(e);
      if (search && !search.done) {
        search = null;
        searchUIClose();
        renderIssues();
      }
      toast('The search stopped: ' + ((e && e.message) || e));
    }
  }
  async function findPlan0() {
    const part = curPart(),
      nb = Math.max(1, part.pts.length - 2),
      me = { n: 0, est: 9, run: new Map(), jobs: new Set(), tried: [], done: false, best: null };
    me.cur = 0;
    search = me;
    searchUI(me);
    searchUIUpdate(me);
    const seen = new Set();
    const prog = () => {
      if (search !== me) return;
      let f = 0;
      me.run.forEach((v) => (f += v));
      me.cur = f;
      searchUIUpdate(me);
    };
    const ev = async (o) => {
      const key = JSON.stringify(o);
      if (seen.has(key)) return null;
      seen.add(key);
      if (search !== me) return null;
      const PP =
        o.shift || o.bidir
          ? { ...P, allowShift: P.allowShift || !!o.shift, bidir: P.bidir || !!o.bidir }
          : P;
      me.now = 'Trying: ' + planDesc(o, { bends: R.bends });
      const job = planJob(
        part,
        PP,
        o.deep
          ? { dir: 'auto', optimize: { ms: 15000, max: 160 } }
          : {
              dir: o.dir,
              overrides: { fwd: o.dir === 'fwd' ? o.ov : {}, rev: o.dir === 'rev' ? o.ov : {} },
              rho: o.rho,
              stopAtHit: true,
            },
        (f) => {
          me.run.set(job, f);
          prog();
        },
      );
      me.jobs.add(job);
      me.run.set(job, 0);
      prog();
      let r;
      try {
        r = await job;
      } catch (e) {
        r = null;
      }
      me.jobs.delete(job);
      me.run.delete(job);
      if (search !== me || !r) return null;
      r.nBends = nb;
      me.n++;
      const c = { o, r, score: planScore(r) };
      me.tried.push(c);
      if (!me.best || c.score < me.best.score) me.best = c;
      prog();
      return c;
    };
    const all = (os) => Promise.all(os.map(ev)),
      B = () => me.best;
    me.est = 12;
    await all([
      { dir: 'fwd', ov: {}, rho: null },
      { dir: 'rev', ov: {}, rho: null },
      { dir: 'auto', ov: {}, rho: null, deep: true },
    ]);
    if (search !== me) return;
    const more = [];
    if (B() && B().score >= 1e3 && !P.allowShift) more.push({ ...B().o, shift: true });
    if (B() && B().score >= 1e3 && !P.bidir) more.push({ ...B().o, bidir: true });
    if (more.length) {
      await all(more);
      if (search !== me) return;
    }
    /* flip the side of the bend that collides first, one at a time, keeping each flip that gets further */
    for (let pass = 0; pass < Math.min(6, nb) && B() && B().score >= 1e6; pass++) {
      const b0 = B(),
        hd = b0.r.hitDn,
        b = hd != null ? b0.r.bends.find((q) => q.dn === hd) : null;
      if (!b || !(P.bidir || b0.o.bidir)) break;
      me.est = Math.max(me.est, me.n + 4);
      const c = await ev({ ...b0.o, ov: { ...b0.o.ov, [b.pt]: b.s < 0 ? '+' : '-' } });
      if (search !== me) return;
      if (!c || c.score >= b0.score) break;
    }
    if (B() && B().score >= 1e6) {
      me.est = me.n + 3;
      await all([180, 90, -90].map((rho) => ({ ...B().o, rho })));
      if (search !== me) return;
    }
    me.tried.sort((a, b) => a.score - b.score);
    R.nBends = nb;
    const b = me.best,
      cur = planScore(R),
      clean = b && !b.r.coll && !b.r.errors.length;
    const msg = !b
      ? 'No plan could be simulated.'
      : clean
        ? b.score < cur - 1e-6
          ? 'Found a collision-free plan. Pick it from the list.'
          : 'The current plan is already the best one.'
        : b.score < cur - 1e-6
          ? `Fewer problems found, but every plan still collides (best: bend ${b.r.hitDn || '?'}).`
          : 'No better plan found. The part itself may have to change.';
    me.now = msg;
    if (window.WBNotify) WBNotify('Plan search finished', msg, { bad: !clean });
    if (!(await searchUIFinish(me, msg))) return;
    me.done = true;
    renderIssues();
  }
  function renderSearch() {
    const e = $('#pSearch');
    if (!e) return;
    if (!search) {
      e.hidden = true;
      return;
    }
    e.hidden = false;
    if (!search.done) {
      e.hidden = true;
      return;
    }
    const cur = R ? planScore(R) : Infinity,
      top = [];
    for (const c of search.tried) {
      if (top.length >= 3) break;
      if (!top.some((t) => t.score === c.score && planDesc(t.o, t.r) === planDesc(c.o, c.r)))
        top.push(c);
    }
    const out = (c) =>
      c.r.errors.length
        ? `${c.r.errors.length} error${c.r.errors.length > 1 ? 's' : ''}`
        : c.r.coll
          ? `collides at bend ${c.r.hitDn || '?'}`
          : c.r.warn
            ? `no collisions, ${c.r.warn} close call${c.r.warn > 1 ? 's' : ''}`
            : 'no collisions';
    const b0 = top[0],
      clean = b0 && !b0.r.coll && !b0.r.errors.length;
    e.innerHTML =
      `<div class="sh"><b>${clean ? (b0.r.warn ? 'Collision-free plan found (with close calls)' : 'Collision-free plan found') : b0 && b0.score < cur - 1e-6 ? 'Fewer problems, but no collision-free plan' : 'No better plan found'}</b><span>${search.tried.length} plans simulated</span><button class="btn sm" data-adv="close" aria-label="Close">Close</button></div>` +
      top
        .map(
          (c, i) =>
            `<div class="sres ${c.r.coll || c.r.errors.length ? 'err' : c.r.warn ? 'warn' : 'ok'}"><div><b>${esc(out(c))}</b> · ${mmss(c.r.time)}<small>${esc(planDesc(c.o, c.r))}</small></div><button class="btn sm${i === 0 ? ' pri' : ''}" data-apply="${search.tried.indexOf(c)}">Use this</button></div>`,
        )
        .join('') +
      (top.length && top[0].r.coll
        ? '<p class="hint">Every combination still collides, so the part itself has to change. The geometry helper finds the smallest change that clears and shows it in Design.</p><button class="btn sm pri" data-adv="fixgeo">Open the geometry helper</button>'
        : '');
  }
  $('#pSearch').addEventListener('click', (e) => {
    const a = e.target.closest('[data-apply]');
    if (a && search) {
      const c = search.tried[+a.dataset.apply];
      if (!c) return;
      const o = c.o;
      if (o.deep) {
        dir = 'auto';
        $('#pDir').value = 'auto';
        over = { fwd: {}, rev: {} };
        rhoOpt = null;
        forceOpt = c.r.force ? { force: c.r.force, key: forceKey(curPart()) } : null;
        search = null;
        run();
        toast('Plan applied');
        return;
      }
      forceOpt = null;
      dir = o.dir;
      $('#pDir').value = o.dir;
      over = { fwd: {}, rev: {} };
      over[o.dir] = { ...o.ov };
      rhoOpt = o.rho;
      if (o.shift) P.allowShift = true;
      if (o.bidir) P.bidir = true;
      if (o.shift || o.bidir) {
        saveP();
        renderSettings();
      }
      search = null;
      run();
      toast('Plan applied');
      return;
    }
    if (e.target.closest('[data-adv="close"]')) {
      search = null;
      renderSearch();
    }
    if (e.target.closest('[data-adv="fixgeo"]') && window.WB && WB.fixHelper) {
      search = null;
      renderSearch();
      WB.fixHelper();
    }
  });
  function issueClick(e) {
    const fa = e.target.closest('[data-fixa]');
    if (fa) {
      e.stopPropagation();
      if (!(window.WB && WB.fixApply && WB.fixApply(+fa.dataset.fixa)))
        toast('The part changed meanwhile: simulate again');
      return;
    }
    const ad = e.target.closest('[data-adv]');
    if (ad && R) {
      e.stopPropagation();
      const k = ad.dataset.adv,
        d = R.rev ? 'rev' : 'fwd';
      if (k === 'search') findPlan();
      else if (k === 'fixgeo') {
        if (window.WB && WB.fixHelper) WB.fixHelper();
      } else if (k === 'side') {
        over[d][ad.dataset.pt] = ad.dataset.s;
        dir = d;
        $('#pDir').value = d;
        run();
      } else if (k === 'end') {
        dir = R.rev ? 'fwd' : 'rev';
        $('#pDir').value = dir;
        run();
      } else if (k === 'bidir') {
        P.bidir = true;
        saveP();
        renderSettings();
        invalidate();
      }
      return;
    }
    const f = e.target.closest('[data-fix]');
    if (f) {
      if (f.dataset.fix === 'cal') return openWizard();
      if (window.WB) window.WB.setRadii(+R.T.Rc.toFixed(3));
      toast('Bend radii set in the drawing');
      return;
    }
    const li = e.target.closest('li');
    if (!li || !R) return;
    if (li.dataset.m != null && li.dataset.m !== '') {
      const k = +li.dataset.m,
        m = R.moves[k];
      seek(TL.starts[k] + m.res.t * TL.durs[k], true);
    } else if (li.dataset.b) {
      const k = R.moves.findIndex((m) => m.bend === +li.dataset.b);
      if (k >= 0) seek(TL.starts[k], true);
    }
  }
  for (const el of [$('#pIss'), $('#pNotes')]) el.addEventListener('click', issueClick);
  /* toggle does not bubble, so listen while it travels down */
  $('#pIss').addEventListener(
    'toggle',
    (e) => {
      const k = e.target.dataset.k;
      if (k == null) return;
      if (e.target.open) openIss.add(k);
      else openIss.delete(k);
    },
    true,
  );
  function renderTable() {
    lastCurDn = undefined;
    const t = $('#pTab');
    if (!R || !bendGroups.length) {
      t.innerHTML = '<p class="hint">No bends.</p>';
      return;
    }
    const ov = over[R.rev ? 'rev' : 'fwd'];
    t.innerHTML = bendGroups
      .map((g) => {
        const b = g.first,
          c = g.min,
          cl = g.errors.length || c < 0 ? 'err' : c < P.margin ? 'warn' : 'ok',
          o = ov[g.pt] || '';
        const what = g.step
          ? `<b>${fx(g.theta, 1)}°</b> R ${fx(g.step.R, 1)} · ${g.bends.length} steps`
          : `<b>${fx(b.theta, 1)}°</b> disc ${fx(b.s * b.zcmd, 1)}°${b.shift ? ' · shift' : ''}`;
        return `<div class="brow" data-dn="${g.dn}">
    <button type="button" class="bend-jump" aria-label="Jump to bend ${g.dn}" title="Jump to bend">${g.dn}</button>
    <span class="d">${what}<br>plane ${fx(b.A, 1)}° · X ${fx(b.X, 1)}${b.corr ? ` · corr ${b.corr > 0 ? '+' : ''}${fx(b.corr * (g.step ? g.bends.length : 1), 2)}°` : ''}${b.why ? `<small class="why" title="${esc(b.why)}">Changed by whole-part planning: ${esc(b.why.replace(/: gives the whole part a better result$/, ''))}</small>` : ''}</span>
    <select data-ov="${g.pt}" aria-label="Side for bend ${g.dn}"><option value=""${o ? '' : ' selected'}>Auto ${b.s < 0 ? '−' : '+'}</option><option value="+"${o === '+' ? ' selected' : ''}>+ side</option><option value="-"${o === '-' ? ' selected' : ''}>− side</option></select>
    <span class="c ${cl}">${g.errors.length ? '!' : c < 0 ? 'hit' : fx(c, 1) + ' mm'}<small>${g.errors.length ? 'error' : c < 0 ? 'collision' : 'clear'}</small></span></div>`;
      })
      .join('');
  }
  $('#pTab').addEventListener('change', (e) => {
    const s = e.target.closest('[data-ov]');
    if (!s || !R) return;
    const d = R.rev ? 'rev' : 'fwd';
    if (s.value) over[d][s.dataset.ov] = s.value;
    else delete over[d][s.dataset.ov];
    dir = d;
    $('#pDir').value = d;
    run();
  });
  $('#pTab').addEventListener('click', (e) => {
    if (e.target.closest('select')) return;
    const row = e.target.closest('.brow');
    if (!row || !R) return;
    const g = bendGroups.find((q) => q.dn === +row.dataset.dn);
    const k = g ? R.moves.findIndex((m) => m.bend === g.i0) : -1;
    if (k >= 0) seek(TL.starts[k], true);
  });
  $('#pDir').onchange = (e) => {
    dir = e.target.value;
    run();
  };

  /* ---------- tooling ---------- */
  function curTool() {
    const p = R && R.part ? R.part : curPart();
    return S.tooling(P, +p.wireD || 2, p.material || '');
  }
  function renderTool() {
    const p = curPart(),
      T = S.tooling(P, +p.wireD || 2, p.material || '');
    const kv = [
      [
        'Tooling set',
        T.set
          ? `${T.set} (Ø${fx(T.setRange[0])}–${fx(T.setRange[1])}), pin head Ø${fx(T.head, 1)}`
          : 'none fits',
      ],
      ['Feed steps ($100)', T.s100 ? fx(T.s100, 2) + ' steps/mm' : '—'],
      ['Gap per side', fx(T.gap, 2) + ' mm'],
      ['Nozzle bushing', `${fx(T.bore)} × ${T.bushOD} mm`],
      ['Bend radius', fx(T.Rc, 2) + ' mm'],
      ['Lost motion', fx(T.lost, 2) + '°'],
      ['Direct limit', fx(T.direct, 1) + '° (from geometry)'],
      ['With pin shift', fx(T.shift, 1) + '°'],
      ['Leg touches the nose at', fx(T.nose, 1) + '°'],
      ['Largest drawn bend', fx(T.maxDesign, 1) + '°'],
      ['Min straight', T.minFeed + ' mm'],
      ['Min lead-in', T.minEnd + ' mm'],
    ];
    $('#pTool').innerHTML = kv
      .map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`)
      .join('');
    /* the whole tool table: one row per machine gauge, with the set to fit and the $100 Control writes */
    /* learned springback: how well it is known for this wire, per angle range, and the wire batch */
    {
      let le = $('#pLearn');
      if (!le) {
        le = document.createElement('div');
        le.id = 'pLearn';
        le.className = 'learn';
        $('#pTool').after(le);
      }
      const cf = S.sbConf(P, p.material || '', T.wireD, T),
        bd = +P.batch ? new Date(+P.batch).toLocaleDateString() : null;
      le.innerHTML = `<div class="lh"><b>Learned springback</b>${cf.sd != null ? `<span class="${cf.ok ? 'ok' : 'warn'}">±${fx(cf.ci, 1)}° · ${cf.nb} bend${cf.nb === 1 ? '' : 's'} from ${cf.parts} part${cf.parts === 1 ? '' : 's'}${bd ? ' this batch' : ''}</span>` : '<span>no measured parts yet</span>'}</div>
    ${cf.bands.length ? `<div class="lb">${cf.bands.map((b) => `<span>${b.r[0]}–${Math.min(180, b.r[1])}°: ${b.mean >= 0 ? '+' : ''}${fx(b.mean, 1)}° <small>(${b.n})</small></span>`).join('')}</div>` : ''}
    <p class="hint">${cf.ok ? `Known to ±${fx(cf.ci, 1)}°, within the ${fx(cf.tol, 1)}° run tolerance: batches skip the first-part check.` : `Every measured part (Measure › Apply, the first-part check, the run screen) refines it. Batches skip the first-part check once it is known within ±${fx(cf.tol || 2, 1)}° from at least 3 parts of this batch.`} Wire batch: ${bd ? 'started ' + bd : 'not set'}.</p>
    ${(() => {
      const cp = calSuggest(T.wireD, p.material || '');
      return cp.angles.length
        ? `<p class="hint"><b>Next calibration bends:</b> ${cp.angles.map((x) => fx(x.angle, 0) + '°').join(', ')} would take your angles from ±${fx(cp.before, 1)}° to about ±${fx(cp.after, 1)}°. <button class="btn sm" data-learn="cal">Bend them…</button></p>`
        : '';
    })()}
    <div class="advs"><button class="btn sm" data-learn="batch">New wire batch</button><label class="chk"><input type="checkbox" data-learn="on"${P.learnSb !== false ? ' checked' : ''}> Learn from measurements</label><label class="chk"><input type="checkbox" data-learn="fp"${P.fpAuto !== false ? ' checked' : ''}> Skip the first-part check when known</label></div>`;
      le.onclick = (e) => {
        if (e.target.closest('[data-learn="cal"]')) {
          openWizard();
          return;
        }
        const b = e.target.closest('[data-learn="batch"]');
        if (b) {
          P.batch = Date.now();
          saveP();
          renderTool();
          invalidate();
          toast(
            'New wire batch: older parts now count less until this batch has its own measurements',
          );
        }
      };
      le.onchange = (e) => {
        const k = e.target.dataset.learn;
        if (k === 'on') P.learnSb = e.target.checked;
        if (k === 'fp') P.fpAuto = e.target.checked;
        saveP();
      };
    }
    let tt = $('#pToolAll');
    if (!tt) {
      tt = document.createElement('details');
      tt.id = 'pToolAll';
      tt.className = 'tooltab';
      $('#pTool').after(tt);
    }
    const op = tt.open;
    tt.innerHTML = `<summary>Tool table, every gauge</summary><div class="ttw"><table><thead><tr><th>Ø</th><th>Set</th><th>Pin head</th><th>Bushing</th><th>$100</th><th>R</th><th>Direct</th><th>Max drawn</th></tr></thead><tbody>${Array.from(
      { length: 19 },
      (_, i) => 0.5 + i * 0.25,
    )
      .map((d) => {
        const t = S.tooling(P, d, p.material || '');
        return `<tr class="${Math.abs(d - (+p.wireD || 2)) < 1e-6 ? 'on' : ''}"><td>${fx(d)}</td><td>${t.set || '—'}</td><td>Ø${fx(t.head, 1)}</td><td>${fx(t.bore)}×${t.bushOD}</td><td>${t.s100 ? fx(t.s100, 2) : '—'}</td><td>${fx(t.Rc, 2)}</td><td>${fx(t.direct, 1)}°</td><td>${fx(t.maxDesign, 1)}°</td></tr>`;
      })
      .join('')}</tbody></table></div>
    <p class="hint">Control writes $100 for the set before a run (Before starting). Feed calibrations are kept per set.</p>`;
    tt.open = op;
    $('#pRnAuto').checked = P.rnAuto;
    const rn = $('#pRn');
    rn.value = fx(T.rn, 2);
    rn.disabled = P.rnAuto;
    $('#pRadHint').dataset.tip =
      `Wire Ø${fx(p.wireD)} mm from the part in Design. The machine bends at the exit radius plus half the wire; larger drawn radii are step-bent.`;
    const sb = T.sb,
      src = {
        calibrated: [
          'ok',
          sb.fit
            ? `material model, calibrated on this wire · ${sb.n} bends`
            : `calibrated ${sb.date ? new Date(sb.date).toLocaleDateString() : ''} · ${sb.n} pieces`,
        ],
        model: [
          'ok',
          `material model fitted on Ø${sb.fit ? sb.fit.gauges.map((x) => fx(x)).join(', Ø') : ''} · ${sb.n} bends`,
        ],
        physics: ['warn', 'calculated from material data, not measured'],
        material: ['warn', 'typed for the material, not this size'],
        preset: ['warn', 'starting guess'],
        none: ['warn', 'no values'],
      }[sb.src];
    const at = (a) => a + (a * sb.k) / 100 + sb.c;
    $('#pSbCard').innerHTML =
      `<div><small>Ø${fx(T.wireD)} mm ${esc(p.material || '(no material)')}</small><b>${fx(sb.k, 2)} % + ${fx(sb.c, 2)}°</b><span class="src ${src[0]}">${esc(src[1])}</span></div><button class="btn pri" id="pCalOpen">Calibrate…</button>
    <div class="sbpred" style="grid-column:1/-1">${[30, 60, 90, 120].map((a) => `<span><small>${a}° bend</small>${fx(at(a), 1)}° disc</span>`).join('')}</div>
    ${sb.fit ? `<small style="grid-column:1/-1">Fit error ±${fx(sb.fit.rms, 2)}° (worst ${fx(sb.fit.max, 2)}°). One fit covers every gauge of ${esc(p.material)}: the plastic part scales with radius ÷ diameter, the elastic span part with span ÷ diameter.</small>` : sb.ph ? `<small style="grid-column:1/-1">Calibrating any one gauge of ${esc(p.material)} also corrects the other gauges.</small>` : ''}`;
    $('#pCalOpen').onclick = openWizard;
    renderMat(p, T);
    renderForce(T);
    syncMsg();
  }
  function renderMat(p, T) {
    const e = $('#pMat'),
      m = p.material || '',
      mp = T.mp,
      cat = S.MATPROP[m],
      custom = !!(P.matp && P.matp[m]);
    if (!mp) {
      e.innerHTML = `<p class="hint">No material data for “${esc(m || '(none)')}”. Enter it to get springback and force estimates.</p><div class="pform">${matInputs({ E: '', sut: '', syR: 0.75, minIR: 0 })}</div>`;
      return;
    }
    const st = S.strength(mp, T.wireD);
    e.innerHTML = `<div class="pkv"><div><span>Elastic modulus</span><b>${fx(mp.E, 0)} GPa</b></div><div><span>Tensile strength at Ø${fx(T.wireD)}</span><b>${fx(st.sut, 0)} MPa</b></div><div><span>Yield</span><b>${fx(st.sy, 0)} MPa</b></div><div><span>Outer fibre strain</span><b>${fx((T.wireD / 2 / T.Rc) * 100, 0)} %</b></div><div><span>Smallest safe inside radius</span><b>${mp.minIR ? fx(mp.minIR * T.wireD, 1) + ' mm' : 'any'}${T.crack ? ' (machine: ' + fx(T.rn, 1) + ')' : ''}</b></div></div>
    <details style="margin-top:8px"><summary>${custom ? 'Your values (edit)' : 'Catalogue values (edit)'}</summary><div class="pform" style="margin-top:8px">${matInputs(mp)}</div>${custom && cat ? '<button class="btn sm" id="pMatReset" style="margin-top:6px">Back to catalogue values</button>' : ''}
    <p class="hint">${mp.A ? `Strength follows the spring-wire size law ${fx(mp.A, 0)} ÷ d^${fx(mp.m, 3)} MPa; typing a strength fixes it for every size.` : 'Typical catalogue values. Use the supplier certificate if you have it.'}</p></details>`;
    const r = $('#pMatReset');
    if (r)
      r.onclick = () => {
        delete P.matp[m];
        saveP();
        renderTool();
        invalidate();
      };
  }
  const matInputs = (mp) =>
    [
      ['E', 'Elastic modulus (GPa)', mp.E],
      [
        'sut',
        'Tensile strength (MPa)',
        mp.sut != null
          ? mp.sut
          : mp.A
            ? Math.round(mp.A / Math.pow(+curPart().wireD || 2, mp.m))
            : '',
      ],
      ['syR', 'Yield ÷ tensile', mp.syR],
      ['minIR', 'Min inside radius ÷ d', mp.minIR],
    ]
      .map(
        ([k, l, v]) =>
          `<label class="f">${l}<input class="ti" data-matp="${k}" type="number" step="any" value="${v === '' || v == null ? '' : fx(+v, 3)}"></label>`,
      )
      .join('');
  $('#pMat').addEventListener('change', (e) => {
    const k = e.target.dataset.matp;
    if (!k) return;
    const m = curPart().material || '';
    if (!m) return toast('Pick a material in Design first');
    const T = curTool(),
      base = T.mp || { E: 0, sut: 0, syR: 0.75, minIR: 0 };
    const cur = P.matp[m] || {
        E: base.E,
        sut: base.sut != null ? base.sut : Math.round(S.strength(base, T.wireD).sut),
        syR: base.syR,
        minIR: base.minIR,
      },
      v = parseFloat(e.target.value);
    if (!isFinite(v)) return;
    cur[k] = v;
    if (cur.E > 1 && cur.sut > 1) {
      P.matp[m] = cur;
      saveP();
      renderTool();
      invalidate();
    }
  });
  function renderForce(T) {
    const e = $('#pForce'),
      f = T.force;
    if (!f) {
      e.innerHTML = '<p class="hint">Needs material data.</p>';
      return;
    }
    const w = Math.min(100, (f.T / f.peak) * 100);
    e.innerHTML = `<div class="fbar"><div class="${f.lvl}" style="width:${w}%"></div><i style="left:${(f.nom / f.peak) * 100}%" title="Gearbox nominal"></i><i class="av" style="left:${Math.min(100, (f.avail / f.peak) * 100)}%" title="Available"></i></div>
   <div class="pkv"><div><span>Needed at the disc</span><b class="c ${f.lvl}">${fx(f.T, 1)} N·m</b></div><div><span>Available</span><b>${fx(f.avail, 1)} N·m</b></div><div><span>Gearbox nominal / peak</span><b>${fx(f.nom, 0)} / ${fx(f.peak, 0)} N·m</b></div><div><span>Force on the pin</span><b>${fx(f.F, 0)} N</b></div><div><span>Pin bending stress</span><b>${fx(f.pinStress, 0)} MPa</b></div></div>
   <p class="hint">${f.lvl === 'err' ? 'Over what the bend drive can give: expect stalls or a driver alarm. Use a thinner wire or a softer material.' : f.lvl === 'warn' ? 'Over the gearbox nominal rating or close to the motor limit. Fine for a few parts; slow the bend down for series.' : 'Comfortably within the bend drive.'} Pins: hardened 1.2210 takes well over 1000 MPa.</p>`;
  }
  function syncMsg() {
    $('#pSyncMsg').dataset.tip = P.syncDesign
      ? 'Design checks max bend, min straight, lead-in, radius, rotation limit, two-sided bending and rod length against this machine for the current wire.'
      : 'Design uses the limits typed into its Machine tab.';
  }
  const FEEDS = [
    ['tolLen', 'Length tolerance for the accuracy check (±mm)'],
    ['cutSd', 'Cut position scatter (mm, 1σ)'],
    ['feedSd0', 'Feed scatter (mm, 1σ)'],
    ['feedSdPct', 'Feed scatter (% of length)'],
    ['rollSd', 'Bend plane scatter (°, 1σ)'],
    ['feedF', 'Feed (mm/min)'],
    ['bendF', 'Bending (°/min)'],
    ['bendMax', 'Fastest bend, short legs (°/min)'],
    ['bendMin', 'Slowest bend, long legs (°/min)'],
    ['whip', 'Leg whip allowed (mm, 0 = one speed)'],
    ['discF', 'Disc return (°/min)'],
    ['rotF', 'Head turn (°/min)'],
    ['liftF', 'Pin lift (mm/min)'],
    ['dwell', 'Dwell after bend (ms)'],
  ];
  const DRIVE = [
    ['zMotorNm', 'Bend motor (N·m)'],
    ['zRatio', 'Gearbox ratio'],
    ['zEff', 'Gearbox efficiency (0–1)'],
    ['zDerate', 'Torque at bend speed (0–1)'],
    ['zGearNom', 'Gearbox nominal (N·m)'],
    ['zGearMax', 'Gearbox peak (N·m)'],
  ];
  const STEP = [
    ['stepTol', 'Arc tolerance (mm)'],
    ['stepMax', 'Largest step (°)'],
    ['stepMinFeed', 'Smallest feed between steps (mm)'],
  ];
  const ENV = [
    ['maxStock', 'Max wire length / rod (mm)'],
    ['margin', 'Clearance margin (mm)'],
    ['tableZD', 'Table below the wire (mm)'],
    ['tableEdge', 'Table edge from nozzle (mm)'],
    ['rotLimit', 'Head rotation limit ± (°)'],
    ['zMax', 'Disc travel ± (°)'],
    ['cutAllow', 'Extra feed after the part (mm)'],
    ['devX', 'Run check: feed tolerance (mm)'],
    ['devAng', 'Run check: angle tolerance (°)'],
  ];
  const GEO = [
    ['pinR', 'Pin circle radius (mm)'],
    ['pinAng', 'Pin angle from the wire (°)'],
    ['pinTop', 'Pin top above the wire (mm)'],
    ['lift', 'Pin lift travel (mm)'],
    ['liftPivotX', 'Lift arm pivot X (mm, 0 = straight lift)'],
    ['liftPivotZ', 'Lift arm pivot Z (mm)'],
    ['discR', 'Disc radius (mm)'],
    ['discTop', 'Disc top below the wire (mm)'],
    ['discThk', 'Disc thickness (mm)'],
    ['bushOut', 'Bushing sticks out (mm)'],
    ['noseR', 'Nozzle holder nose radius (mm)'],
  ];
  const fld = (k, l, v) =>
    `<label class="f">${l}<input type="number" step="any" data-pk="${k}" value="${fx(v, 3)}"></label>`;
  function renderSettings() {
    $('#pFeeds').innerHTML = FEEDS.map(([k, l]) => fld(k, l, P[k])).join('');
    $('#pDrive').innerHTML = DRIVE.map(([k, l]) => fld(k, l, P[k])).join('');
    $('#pStep').innerHTML = STEP.map(([k, l]) => fld(k, l, P[k])).join('');
    $('#pEnv').innerHTML = ENV.map(([k, l]) => fld(k, l, k === 'tableZD' ? -P.tableZ : P[k])).join(
      '',
    );
    $('#pGeo').innerHTML = GEO.map(([k, l]) => fld(k, l, P[k])).join('');
    $('#pBidir').checked = P.bidir;
    $('#pLid').value = String(P.lidMode || 0);
    $('#pCut').value = String(P.cutMode || 0);
    $('#pCutOn').value = String(P.cutOn || 8);
    $('#pCutDw').value = P.cutDwell;
    $('#pCutOnF').hidden = $('#pCutDwF').hidden = P.cutMode !== 1;
    $('#pCombine').checked = P.combine !== false;
    $('#pKeepUp').checked = P.stepKeepUp !== false;
    $('#pLiftLow').checked = P.liftLow !== false;
    $('#pShift').checked = P.allowShift;
    $('#pSync').checked = P.syncDesign;
    $('#pPrompts').checked = P.prompts && P.cutPause;
    $('#pModel').value =
      '[\n' +
      (P.machine || (builtin && !P.simpleModel && !(P.model && P.model.length))
        ? []
        : P.model || S.DEFAULT_MODEL
      )
        .map((q) => '  ' + JSON.stringify(q))
        .join(',\n') +
      '\n]';
    $('#pModelMsg').textContent = P.machine
      ? 'The machine from CAD is in use; this list is not used.'
      : P.model
        ? 'Using your edited parts list.'
        : 'Using the default parts list (estimates from the CAD notes).';
    $('#pLegend').innerHTML = [
      ['Fixed', GCOL.fixed],
      ['Head (A)', GCOL.head],
      ['Lift (Y)', GCOL.lift],
      ['Disc (Z)', GCOL.disc],
      ['Pins', LOOK.tool],
      ['Floor grid (table top)', LOOK.floor],
    ]
      .map(
        ([n, c]) =>
          `<span><i style="background:#${c.toString(16).padStart(6, '0')}"></i>${n}</span>`,
      )
      .join('');
    $('#pGhost').classList.toggle('on', showGhost);
    fcRender();
    renderTool();
    renderMachineTab();
  }
  /* on the document, not on Program's side panel: Settings moves these fields into its own dialog */
  document.addEventListener('change', (e) => {
    const k = e.target instanceof HTMLElement ? e.target.dataset.pk : '';
    if (!k) return;
    const v = parseFloat(e.target.value),
      before = P[k],
      redraw = () => WBU.redraw(document.body, renderSettings);
    if (!isFinite(v)) {
      redraw();
      return;
    }
    if (k === 'tableZD') P.tableZ = -Math.abs(v);
    else if (k === 'zMax') {
      P.zMax = Math.abs(v);
      P.zMin = -Math.abs(v);
    } else if (k === 'discTop') P.discTop = -Math.abs(v);
    else P[k] = v;
    /* the travel and the margin stay inside the machine's (sim.js clampTravel): show the value it keeps */
    const clamped = S.clampTravel(P);
    if (clamped.length) {
      toast(clamped.join('. '));
      redraw();
    } else if (S.cleanProfile(P)[k] !== P[k]) {
      /* a speed of 0 or below: the next start would replace it, and until then it would be in the G-code */
      P[k] = before;
      toast('This value must be above 0. The one before is kept.');
      redraw();
      return;
    }
    saveP();
    invalidate();
  });
  $('#pRnAuto').onchange = (e) => {
    P.rnAuto = e.target.checked;
    if (!P.rnAuto) P.rn = curTool().rn;
    saveP();
    renderTool();
    invalidate();
  };
  $('#pRn').onchange = (e) => {
    const v = parseFloat(e.target.value);
    if (v >= 0) {
      P.rn = v;
      saveP();
      invalidate();
    }
    renderTool();
  };
  $('#pBidir').onchange = (e) => {
    P.bidir = e.target.checked;
    saveP();
    invalidate();
  };
  $('#pShift').onchange = (e) => {
    P.allowShift = e.target.checked;
    saveP();
    invalidate();
  };
  [
    ['#pCombine', 'combine'],
    ['#pKeepUp', 'stepKeepUp'],
    ['#pLiftLow', 'liftLow'],
  ].forEach(([id, k]) => {
    const e = $(id);
    if (e)
      e.onchange = () => {
        P[k] = e.checked;
        saveP();
        invalidate();
        run();
      };
  });
  $('#pLid').onchange = (e) => {
    P.lidMode = +e.target.value;
    saveP();
    if (R) {
      G = S.gcode(R);
      $('#pG').value = G;
    }
  };
  $('#pCut').onchange = (e) => {
    P.cutMode = +e.target.value;
    $('#pCutOnF').hidden = $('#pCutDwF').hidden = P.cutMode !== 1;
    saveP();
    if (R) {
      G = S.gcode(R);
      $('#pG').value = G;
    }
  };
  $('#pCutOn').onchange = (e) => {
    P.cutOn = +e.target.value;
    P.cutOff = P.cutOn === 3 ? 5 : 9;
    saveP();
    if (R) {
      G = S.gcode(R);
      $('#pG').value = G;
    }
  };
  $('#pCutDw').onchange = (e) => {
    const v = parseFloat(e.target.value);
    if (v >= 0) {
      P.cutDwell = v;
      saveP();
      if (R) {
        G = S.gcode(R);
        $('#pG').value = G;
      }
    }
  };
  $('#pPrompts').onchange = (e) => {
    P.prompts = P.cutPause = e.target.checked;
    saveP();
    if (R) {
      G = S.gcode(R);
      $('#pG').value = G;
    }
  };
  $('#pSync').onchange = (e) => {
    P.syncDesign = e.target.checked;
    saveP();
    syncDesign();
    syncMsg();
  };
  $('#pModelApply').onclick = () => {
    let a;
    try {
      a = JSON.parse($('#pModel').value);
    } catch (err) {
      $('#pModelMsg').textContent = 'That is not valid JSON: ' + err.message;
      return;
    }
    if (!Array.isArray(a)) return ($('#pModelMsg').textContent = 'The list must be a JSON array.');
    const c = S.cleanModel(a);
    if (!c.length) return ($('#pModelMsg').textContent = 'No valid parts found in the list.');
    P.model = c;
    P.machine = null;
    saveP();
    renderSettings();
    $('#pModelMsg').textContent =
      `Applied ${c.length} parts${c.length < a.length ? ` (${a.length - c.length} skipped as invalid)` : ''}.`;
    invalidate();
  };
  $('#pModelReset').onclick = () => {
    P.model = null;
    P.machine = null;
    saveP();
    renderSettings();
    invalidate();
  };

  /* Design asks this for the tooling of any gauge (wire bar, radius on gauge change) */
  window.WBTool = (d, mat) => S.tooling(P, +d || 2, mat || '');
  function syncDesign() {
    if (!window.WB) return;
    window.WBTool.key = JSON.stringify([
      P.rnAuto,
      P.rn,
      P.pinR,
      P.pinAng,
      P.noseR,
      P.bushOut,
      P.sb,
      P.cal,
      P.allowShift,
    ]);
    if (!P.syncDesign) {
      window.WB.setLimits({}, '');
      return;
    }
    const p = curPart(),
      T = S.tooling(P, +p.wireD || 2, p.material || '');
    window.WB.setLimits(
      {
        maxBend: Math.floor(T.maxDesign * 10) / 10,
        minFeed: T.minFeed,
        minEnd: T.minEnd,
        minR: Math.floor(T.Rc * 100 + 1e-6) / 100,
        defR: +T.Rc.toFixed(3),
        rotLimit: P.rotLimit,
        bidir: P.bidir,
        maxStock: P.maxStock,
      },
      `These follow the wire Ø at the top (Ø${fx(T.wireD)} mm: tooling set ${T.set || '?'}, bend R ${fx(T.Rc)}, ${p.material || 'no material'} springback) and the machine settings in Program. Radii above R ${fx(T.Rc)} are step-bent.`,
    );
  }

  /* ---------- calibration wizard ---------- */
  let wz = null;
  const WSTEPS = Cal.WIZARD_STEPS;
  /* the bend angles this wire is used for: the open part plus library parts of the same wire and material */
  function usedAngles(d, mat) {
    let library = [];
    try {
      library = window.WB && WB.libParts ? WB.libParts() : [];
    } catch (e) {
      /* a library that cannot be read adds no angles */
    }
    return Cal.usedAngles(d, mat, curPart(), library);
  }
  const calSuggest = (d, mat) => S.calPlan(P, mat, d, usedAngles(d, mat));
  function openWizard() {
    const p = curPart(),
      d = GAUGES.includes(+p.wireD) ? +p.wireD : 2,
      mat = p.material || 'Mild steel',
      cp = calSuggest(d, mat);
    wz = {
      step: 0,
      d,
      mat,
      small: false,
      angles: cp.disc.length ? cp.disc.join(', ') : Cal.DEFAULT_ANGLES,
      sugg: cp,
      meas: {},
      inside: false,
      keep: true,
    };
    $('#wiz').hidden = false;
    renderWizard();
  }
  const wzAngles = () => Cal.testPlan(P, wz).angles;
  const wzProgram = () => Cal.testProgram(P, wz.d, wz.mat, Cal.testPlan(P, wz).pieces);
  /* the wire for the test pieces, and the angles that are left out */
  function wzNeeds() {
    const { wire, leftOut } = Cal.testPlan(P, wz),
      deg = (angles) => angles.map((a) => fx(a, 1) + '°').join(', ');
    return `You need about ${fx(wire, 0)} mm of wire.</p>${leftOut.map((o) => `<p class="hint"><b>Left out: ${deg(o.angles)}.</b> <span>${esc(o.problem)}</span></p>`).join('')}`;
  }
  const LFIG = (
    inside,
  ) => `<svg viewBox="0 0 240 150" aria-label="How to measure an L-shaped test piece"><path d="M20 120 H130 A14 14 0 0 0 144 106 L190 30" fill="none" stroke="var(--rule)" stroke-width="8" stroke-linecap="square"/><path d="M20 120 H130 A14 14 0 0 0 144 106 L190 30" fill="none" stroke="var(--ink)" stroke-width="1.5" stroke-linecap="square"/>
  ${inside ? `<path d="M118 120 A30 30 0 0 0 150 92" fill="none" stroke="var(--ink)" stroke-width="1.5"/><text x="96" y="104" font-size="13" fill="var(--ink)" font-family="var(--font-sans)">inside</text>` : `<path d="M175 120 H210" stroke="var(--muted)" stroke-dasharray="4 3"/><path d="M200 120 A60 60 0 0 0 172 72" fill="none" stroke="var(--ink)" stroke-width="1.5" transform="translate(-28 0)"/><text x="176" y="102" font-size="13" fill="var(--ink)" font-family="var(--font-sans)">bend</text>`}
  <text x="20" y="144" font-size="12" fill="var(--muted)" font-family="var(--font-sans)">${inside ? 'Inside angle between the legs (180° − bend)' : 'Bend angle: how far the leg turned from straight'}</text></svg>`;
  function wzChart(fit) {
    const W = 260,
      H = 160,
      pad = 26,
      xs = fit.pts.map((p) => p[0]),
      ys = fit.pts.map((p) => p[1]),
      xm = Math.max(10, ...xs) * 1.1,
      ym = Math.max(1, ...ys.map(Math.abs), (fit.k / 100) * xm + fit.c) * 1.2,
      X = (v) => pad + (v / xm) * (W - pad - 8),
      Y = (v) => H - pad - (v / ym) * (H - pad - 8);
    return `<svg viewBox="0 0 ${W} ${H}" aria-label="Springback against bend angle"><line x1="${pad}" y1="${H - pad}" x2="${W - 6}" y2="${H - pad}" stroke="var(--rule)"/><line x1="${pad}" y1="6" x2="${pad}" y2="${H - pad}" stroke="var(--rule)"/>
    <line x1="${X(0)}" y1="${Y(fit.c)}" x2="${X(xm)}" y2="${Y((fit.k / 100) * xm + fit.c)}" stroke="var(--ink)" stroke-width="1.5"/>${fit.pts.map((p) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3.5" fill="var(--ink)"/>`).join('')}
    <text x="${W - 6}" y="${H - 8}" font-size="11" text-anchor="end" fill="var(--muted)" font-family="var(--font-mono)">bend °</text><text x="4" y="14" font-size="11" fill="var(--muted)" font-family="var(--font-mono)">springback °</text></svg>`;
  }
  function renderWizard() {
    if (!wz) return;
    $('#wizSteps').innerHTML = WSTEPS.map(
      (s, i) =>
        `<span class="${i === wz.step ? 'on' : i < wz.step ? 'done' : ''}">${i + 1}. ${s}</span>`,
    ).join('');
    const T = S.tooling(P, wz.d, wz.mat),
      b = $('#wizBody'),
      key = S.calKey(wz.mat, wz.d),
      have = P.cal[key];
    if (wz.step === 0)
      b.innerHTML = `<p>Springback is measured once for each wire size and material. You bend a few L-shaped test pieces at known disc angles, measure them, and the app works out how far to overbend.</p>
    <div class="pform"><label class="f">Wire Ø<select id="wzD" class="ti">${GAUGES.map((g) => `<option value="${g}"${g === wz.d ? ' selected' : ''}>Ø${g.toFixed(2)}</option>`).join('')}</select></label>
    <label class="f">Material<select id="wzM" class="ti">${[...new Set([...MATS, wz.mat])].map((m) => `<option value="${esc(m)}"${m === wz.mat ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select></label></div>
    ${(() => {
      const cp = wz.sugg && wz.sugg.used ? wz.sugg : calSuggest(wz.d, wz.mat);
      wz.sugg = cp;
      return cp.angles.length
        ? `<div class="calsug"><b>Suggested: ${cp.angles.map((x) => fx(x.angle, 0) + '°').join(', ')}</b> (disc ${cp.disc.map((x) => fx(x, 1)).join(', ')}°)<br><small>Chosen for the angles your parts use (${cp.used
            .slice(0, 8)
            .map((a) => a + '°')
            .join(
              ', ',
            )}${cp.used.length > 8 ? '…' : ''})${cp.known.n ? ` and the ${cp.known.n} bends already measured` : ''}. Springback at those angles: known to ±${fx(cp.before, 1)}° now, about ±${fx(cp.after, 1)}° after these pieces.${
            cp.angles.some((x) => /off by/.test(x.why))
              ? ' ' +
                cp.angles
                  .filter((x) => /off by/.test(x.why))
                  .map((x) => fx(x.angle, 0) + '°: ' + x.why)
                  .join('; ') +
                '.'
              : ''
          }</small> <button class="btn sm" id="wzUseS">Use these</button></div>`
        : `<p class="hint">Springback for these angles is already known to ±${fx(cp.before, 1)}°: no test pieces needed. You can still bend some below.</p>`;
    })()}
    <label class="f" style="margin-top:8px">Disc angles for the test pieces (°)<input id="wzA" class="ti" data-nodecimal value="${esc(wz.angles)}"></label>
    <label class="chk"><input type="checkbox" id="wzS"${wz.small ? ' checked' : ''}> Also 5° and 10° (recommended if you use step bending)</label>
    <p class="hint">${have ? `Ø${fx(wz.d)} ${esc(wz.mat)}: ${fx(have.k, 2)} % + ${fx(have.c, 2)}° from ${(have.pts || []).length} measured bends (last ${new Date(have.date).toLocaleDateString()}). New pieces are added to them${+P.batch ? '; this wire batch counts most' : ''}.` : `Not calibrated yet; the app uses ${Cal.UNCALIBRATED[T.sb.src]} (${fx(T.sb.k, 2)} % + ${fx(T.sb.c, 2)}°).`} ${wzNeeds()}
    <div class="wnav"><span></span><button class="btn pri" data-wz="1">Next: bend the pieces</button></div>`;
    else if (wz.step === 1)
      b.innerHTML = `<div class="wgrid"><div><p>The test program bends one L-shaped piece per angle (${wzAngles()
        .map((a) => fx(a, 1) + '°')
        .join(
          ', ',
        )}) with Ø${fx(wz.d)} ${esc(wz.mat)} wire, tooling set <b>${T.set || '?'}</b> and the <b>${fx(T.bore)} × ${T.bushOD}</b> nozzle bushing.</p>
    <p>It pauses after each piece: cut it off at the nozzle, write its number on it, and press Resume. The run screen in Control shows each instruction in large text.</p>
    <div class="row" style="margin-top:10px"><button class="btn pri" id="wzSend">Send to Control</button><button class="btn" id="wzDl">Download G-code</button></div></div>
    <div class="wfig">${LFIG(false)}</div></div>
    <div class="wnav"><button class="btn" data-wz="0">Back</button><button class="btn pri" data-wz="2">I have the pieces: measure</button></div>`;
    else if (wz.step === 2)
      b.innerHTML = `<div class="wgrid"><div><p>Measure each piece with a protractor or angle gauge and type the angle.</p>
    <label class="chk"><input type="checkbox" id="wzIn"${wz.inside ? ' checked' : ''}> I measured the inside angle between the legs</label>
    <table class="wtab"><thead><tr><th style="text-align:left">Piece</th><th>Disc</th><th>Measured</th></tr></thead><tbody>${wzAngles()
      .map(
        (z, n) =>
          `<tr><td style="text-align:left">${n + 1}</td><td>${fx(z, 1)}°</td><td><input type="number" step="0.1" data-wm="${z}" value="${wz.meas[z] != null ? wz.meas[z] : ''}" inputmode="decimal" aria-label="Measured angle of piece ${n + 1}"></td></tr>`,
      )
      .join('')}</tbody></table></div>
    <div class="wfig">${LFIG(wz.inside)}</div></div>
    <div class="wnav"><button class="btn" data-wz="1">Back</button><button class="btn pri" data-wz="3">Work it out</button></div>`;
    else {
      const pairs = Cal.measuredPairs(wzAngles(), wz.meas, wz.inside),
        fit = S.fitSpringback(pairs, (d) => S.legAngle(d, T, P));
      wz.fit = fit;
      b.innerHTML = fit
        ? `<div class="wgrid"><div><p>For Ø${fx(wz.d)} ${esc(wz.mat)} the wire springs back</p><p style="font:500 30px 'IBM Plex Mono',monospace;margin:4px 0">${fx(fit.k, 2)} % + ${fx(fit.c, 2)}°</p>
      <p class="hint">of each bend. Largest difference between a piece and the fit: ${fx(fit.maxErr, 2)}°${fit.maxErr > 1.5 ? '. That is large: measure again, or check that the pins and bushing match the wire.' : '.'} ${pairs.length < 3 ? 'More pieces give a better fit.' : ''}</p>
      <table class="wtab"><thead><tr><th>Disc</th><th>Bent</th><th>Springback</th></tr></thead><tbody>${pairs.map((p) => `<tr><td>${fx(p[0], 1)}°</td><td>${fx(p[1], 1)}°</td><td>${fx(S.legAngle(p[0], T, P) - p[1], 2)}°</td></tr>`).join('')}</tbody></table></div>
      <div class="wfig">${wzChart(fit)}</div></div>
      <div class="wnav"><button class="btn" data-wz="2">Back</button><button class="btn pri" id="wzSave">Save for Ø${fx(wz.d)} ${esc(wz.mat)}</button></div>`
        : `<p>Enter at least one measured angle.</p><div class="wnav"><button class="btn" data-wz="2">Back</button></div>`;
    }
  }
  $('#wiz').addEventListener('click', (e) => {
    const n = e.target.closest('[data-wz]');
    if (n && !wz.step && !wzAngles().length)
      return toast('Type at least one disc angle that the machine can bend');
    if (n) {
      wz.step = +n.dataset.wz;
      renderWizard();
      return;
    }
    if (e.target.id === 'wizX' || e.target.id === 'wiz') {
      $('#wiz').hidden = true;
      return;
    }
    if (e.target.id === 'wzSend') {
      const name = Cal.programName(wz.d, wz.mat);
      if (window.WBControl && window.WBControl.load(name, wzProgram(), { calibration: true }))
        toast('Test program loaded in Control');
    }
    if (e.target.id === 'wzDl') saveText(Cal.programName(wz.d, wz.mat), wzProgram());
    if (e.target.id === 'wzUseS' && wz.sugg) {
      wz.angles = wz.sugg.disc.join(', ');
      wz.small = false;
      renderWizard();
      return;
    }
    if (e.target.id === 'wzSave' && wz.fit) {
      const key = S.calKey(wz.mat, wz.d),
        t = Date.now(),
        T = S.tooling(P, wz.d, wz.mat),
        all = Cal.keptBends(
          P.cal[key],
          Cal.measuredPairs(wzAngles(), wz.meas, wz.inside),
          t,
          +P.batch || 0,
        ),
        fit = S.fitSpringback(all, (d) => S.legAngle(d, T, P), P.batch) || wz.fit;
      P.cal[key] = { k: fit.k, c: fit.c, date: t, pts: all };
      saveP();
      $('#wiz').hidden = true;
      const cf = S.sbConf(P, wz.mat, wz.d);
      toast(
        `Saved: Ø${fx(wz.d)} ${wz.mat} springback from ${all.length} bends${cf.sd != null ? `, ±${fx(cf.ci, 1)}°` : ''}`,
      );
      renderTool();
      invalidate();
    }
  });
  $('#wiz').addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'wzD' || t.id === 'wzM') {
      if (t.id === 'wzD') wz.d = +t.value;
      else wz.mat = t.value;
      wz.sugg = calSuggest(wz.d, wz.mat);
      if (wz.sugg.disc.length) wz.angles = wz.sugg.disc.join(', ');
      renderWizard();
    } else if (t.id === 'wzA') {
      wz.angles = t.value;
      WBU.redraw($('#wizBody'), renderWizard);
    } else if (t.id === 'wzS') {
      wz.small = t.checked;
      renderWizard();
    } else if (t.id === 'wzIn') {
      wz.inside = t.checked;
      renderWizard();
    } else if (t.dataset.wm) {
      const v = parseFloat(t.value);
      if (isFinite(v)) wz.meas[t.dataset.wm] = v;
      else delete wz.meas[t.dataset.wm];
    }
  });

  /* ---------- measure and correct ---------- */
  let meas = {},
    /* measurements already used for the springback calibration (point -> value), so Calibrate
       followed by Apply does not count the same bends twice */
    measLearned = {},
    measPts = '';
  const MEAS_MAX_OFF = Measure.MAX_OFF;
  const measOff = (g, v) => Measure.isTypo(g.theta, v);
  function renderMeasure() {
    const t = $('#mTab');
    if (!R || !bendGroups.length) {
      t.innerHTML = '<tbody><tr><td class="na">Simulate a part first.</td></tr></tbody>';
      return;
    }
    const corr = curPart().corr || {};
    const log = window.WB && WB.corrLog ? WB.corrLog() : {};
    renderRod();
    t.innerHTML =
      '<thead><tr><th>#</th><th>Drawn</th><th>Measured</th><th>Diff</th><th>Correction</th><th>Runs</th></tr></thead><tbody>' +
      bendGroups
        .map((g) => {
          const m = meas[g.pt],
            L = log[g.pt] || [],
            row = Measure.bendRow(g, m, $('#mInside').checked, corr, L),
            d = row.diff,
            c = row.correction,
            sp = row.spread;
          return `<tr><td class="ix">${g.dn}<span class="hint"> pt ${g.pt}</span></td><td>${fx(g.theta, 1)}°</td><td><input type="number" step="0.1" data-mp="${g.pt}" value="${m == null ? '' : m}" inputmode="decimal" aria-label="Measured angle of bend ${g.dn}"></td><td class="${d == null ? '' : Math.abs(d) > 0.5 ? 'c warn' : 'c ok'}">${d == null ? '—' : (d > 0 ? '+' : '') + fx(d, 2) + '°'}</td><td>${c ? (c > 0 ? '+' : '') + fx(c, 2) + '°' : '—'}</td><td title="${
            L.length
              ? 'Last errors: ' +
                L.slice(-5)
                  .map((x) => (x.d > 0 ? '+' : '') + fx(x.d, 2) + '°')
                  .join(', ')
              : ''
          }">${L.length || '—'}${sp != null ? `<span class="hint"> ±${fx(sp / 2, 1)}°</span>` : ''}</td></tr>`;
        })
        .join('') +
      '</tbody>';
  }
  $('#mTab').addEventListener('change', (e) => {
    const p = e.target.dataset.mp;
    if (p == null) return;
    const v = parseFloat(e.target.value);
    if (isFinite(v)) meas[p] = v;
    else delete meas[p];
    WBU.redraw($('#mTab'), renderMeasure);
  });
  $('#mInside').onchange = renderMeasure;
  /* ---------- new wire rod: one 90° test bend gives a springback factor for this rod ---------- */
  function rodCtx() {
    const part = curPart(),
      mat = (R && R.part.material) || part.material || '',
      d = (R && R.part.wireD) || part.wireD || 2,
      T = S.tooling({ ...P, rod: null }, d, mat);
    return { mat, d, T, key: S.calKey(mat, d) };
  }
  function renderRod() {
    const e = $('#rodNow');
    if (!e) return;
    const c = rodCtx(),
      r = P.rod && P.rod.key === c.key ? P.rod : null;
    e.innerHTML = r
      ? `This rod: springback ×${fx(r.f, 3)} (${r.f > 1 ? `${fx((r.f - 1) * 100, 1)} % more` : `${fx((1 - r.f) * 100, 1)} % less`} than the calibration for Ø${fx(c.d)} ${esc(c.mat)}), from a test bend on ${new Date(r.date).toLocaleDateString()}.`
      : `No rod factor for Ø${fx(c.d)} ${esc(c.mat)}: the calibration is used as it is.`;
  }
  function rodProgram() {
    const c = rodCtx(),
      test = Measure.rodTest(P, c);
    return { g: test.gcode, sbv: test.springback, problem: test.problem, c };
  }
  $('#rodSend').onclick = () => {
    const { g, c, problem } = rodProgram();
    if (problem)
      return ($('#rodMsg').textContent = `The machine can't make the test bend. ${problem}`);
    /* refused only while a program runs: Control says so itself */
    if (window.WBControl.load(Measure.rodProgramName(c.d, c.mat), g, { calibration: true }))
      toast('Test bend loaded in Control');
  };
  $('#rodUse').onclick = () => {
    const m = parseFloat($('#rodMeas').value);
    const { sbv, c } = rodProgram();
    const rod = Measure.rodFactor(m, sbv);
    if ('error' in rod)
      return ($('#rodMsg').textContent =
        rod.error === 'measure'
          ? 'Enter the measured angle of the test bend (about 90°).'
          : 'The calibration expects almost no springback for this wire, so a factor would mean nothing.');
    const { actual, factor: f } = rod;
    P.rod = { key: c.key, f: +f.toFixed(4), date: Date.now(), n: 1 };
    saveP();
    invalidate();
    renderRod();
    $('#rodMeas').value = '';
    $('#rodMsg').textContent =
      `Springback for this rod is ${fx(actual, 2)}° at 90° instead of ${fx(sbv, 2)}°. Plans for Ø${fx(c.d)} ${c.mat} now use ×${fx(f, 3)} until you test the next rod.`;
  };
  $('#rodClear').onclick = () => {
    P.rod = null;
    saveP();
    invalidate();
    renderRod();
    $('#rodMsg').textContent = 'Using the calibration as it is.';
  };
  $('#mPhoto').onclick = window.WBProgramPhoto({
    $,
    esc,
    fx,
    toast,
    getBendGroups: () => (R ? bendGroups : []),
    saveAngle: (point, angle) => {
      meas[point] = Measure.bendAngle(angle, $('#mInside').checked);
    },
    renderMeasure,
  });
  /* learning per bend: the first measurement corrects fully; later ones move the correction 60 % of the way, so one
   odd part doesn't throw it off and repeated runs settle on the right value */
  /* Learning springback from every measured part: each single bend becomes a point [disc command, measured, time, batch]
   of this material and wire Ø, and the springback is fitted again (sim.js weights the current batch and recent parts).
   The part's own corrections then only carry what the new springback doesn't already fix, so nothing is counted twice. */
  function learnSb(byDn) {
    if (!R || P.learnSb === false) return null;
    const T = R.T,
      mat = R.part.material || '',
      key = S.calKey(mat, T.wireD),
      t = Date.now(),
      pts = Measure.learnedPairs(bendGroups, byDn);
    if (!pts.length) return null;
    const all = Cal.keptBends(P.cal[key], pts, t, +P.batch || 0),
      fit = S.fitSpringback(all, (d) => S.legAngle(d, T, P), P.batch);
    if (!fit) return null;
    const sb0 = T.sb;
    P.cal[key] = { k: fit.k, c: fit.c, date: t, pts: all };
    saveP();
    const T1 = S.tooling(P, T.wireD, mat);
    const dSb = (th) => (th * T1.sb.k) / 100 + T1.sb.c - ((th * sb0.k) / 100 + sb0.c);
    const conf = S.sbConf(P, mat, T.wireD, T1);
    return { n: pts.length, total: all.length, k: T1.sb.k, c: T1.sb.c, dSb, conf };
  }
  $('#mApply').onclick = () => {
    if (!R || !window.WB || !window.WB.setCorr) return;
    const corr = { ...(curPart().corr || {}) },
      log = JSON.parse(JSON.stringify(WB.corrLog ? WB.corrLog() : {}));
    const byDn = {},
      off = [];
    for (const g of bendGroups) {
      const m = meas[g.pt];
      if (m == null) continue;
      const v = Measure.bendAngle(m, $('#mInside').checked);
      if (measOff(g, v)) off.push(g.dn);
      else if (measLearned[g.pt] !== m) byDn[g.dn] = v;
    }
    if (off.length)
      return ($('#mMsg').textContent =
        `Bend ${off.join(', ')}: the measured angle is ${MEAS_MAX_OFF}° or more away from the drawing. Check for a typo (or the inside/bend angle switch); nothing was applied.`);
    const L = learnSb(byDn);
    const applied = Measure.applyMeasurements(bendGroups, meas, $('#mInside').checked, {
      corrections: corr,
      log,
      springbackChange: L ? L.dSb : null,
      now: Date.now(),
    });
    const n = applied.count;
    if (!n) return ($('#mMsg').textContent = 'Enter at least one measured angle.');
    window.WB.setCorr(applied.corrections, applied.log);
    meas = {};
    measLearned = {};
    $('#mMsg').textContent =
      `Corrections updated for ${n} bend${n > 1 ? 's' : ''}. Each bend keeps its last 12 measurements; from the second run on, a correction moves 60 % of the way. Save the part in Design to keep them.${L ? ` Springback learned from ${L.total} bends: ${fx(L.k, 2)} % + ${fx(L.c, 2)}°${L.conf.sd != null ? `, ±${fx(L.conf.ci, 1)}°` : ''}.` : ''}`;
    toast('Corrections applied');
    renderTool();
  };
  $('#mClear').onclick = () => {
    if (window.WB && window.WB.setCorr) {
      window.WB.setCorr({}, {});
      meas = {};
      measLearned = {};
      $('#mMsg').textContent = 'Corrections cleared.';
    }
  };
  $('#mCal').onclick = () => {
    if (!R) return;
    const T = R.T,
      byDn = {};
    const used = [];
    for (const g of bendGroups) {
      const m = meas[g.pt];
      if (m == null || g.step || measLearned[g.pt] === m) continue;
      const v = Measure.bendAngle(m, $('#mInside').checked);
      if (measOff(g, v))
        return ($('#mMsg').textContent =
          `Bend ${g.dn}: the measured angle is ${MEAS_MAX_OFF}° or more away from the drawing. Check for a typo; nothing was learned.`);
      byDn[g.dn] = v;
      used.push([g.pt, m]);
    }
    if (!Object.keys(byDn).length)
      return ($('#mMsg').textContent =
        'Enter new measured angles for normal (not step-bent) bends first.');
    const L = learnSb(byDn);
    if (!L) return;
    for (const [pt, m] of used) measLearned[pt] = m;
    renderTool();
    invalidate();
    $('#mMsg').textContent =
      `Calibration for Ø${fx(T.wireD)} ${R.part.material}: now ${fx(L.k, 2)} % + ${fx(L.c, 2)}° (${L.total} measured bends${L.conf.sd != null ? `, ±${fx(L.conf.ci, 1)}°` : ''}).`;
  };

  /* ---------- machine from CAD ---------- */
  let mImport = null,
    mWorker = null;
  function renderMachineTab() {
    try {
      renderHW();
    } catch (e) {
      console.warn(e);
    }
    const st = $('#mStat');
    if (!st) return;
    $('#mRemove').hidden = !P.machine;
    $('#mBoxes').classList.toggle('on', showBoxes);
    if (mImport && mImport.busy) {
      st.innerHTML = `<b>${esc(mImport.name)}</b><br>${esc(mImport.msg)}`;
      return;
    }
    if (P.machine)
      st.innerHTML = `<b>Using the machine from CAD</b>: ${esc(P.machine.name)}<br>${P.machine.parts} parts · ${P.machine.boxes} collision boxes · loaded ${new Date(P.machine.date).toLocaleDateString()}`;
    else if (builtin && !P.simpleModel && !(P.model && P.model.length))
      st.innerHTML = `<b>Using the built-in machine</b>: ${esc(builtin.name)}<br>${builtin.partCount} parts · ${builtin.boxes} collision boxes. ${esc(builtin.note || '')} The disc, pins and nozzle bushing follow the wire size; the pin lift tilts the arm about its pivot.${builtin.proxies.length ? `<br><small>Envelope stand-ins until the vendor model is added: ${esc(builtin.proxies.map((n) => n.replace(/_/g, ' ')).join(', '))}</small>` : ''}`;
    else
      st.innerHTML = P.simpleModel
        ? 'Using the simple model (boxes and cylinders estimated from the CAD notes).'
        : 'Loading the built-in machine…';
    $('#mSimple').checked = !!P.simpleModel;
    $('#mSimpleRow').hidden = !!P.machine || !builtin;
  }
  function renderPartsReview() {
    if (!mImport || !mImport.parts) return;
    const G = WM.GROUPS;
    $('#mParts').innerHTML =
      '<thead><tr><th>Part</th><th>Group</th><th>Boxes</th></tr></thead><tbody>' +
      mImport.parts
        .map(
          (p, i) =>
            `<tr><td title="${esc(p.name)}">${esc(p.name)}</td><td>${
              p.wire
                ? '<span class="hint">The wire — always left out</span>'
                : `<select data-mg="${i}">${Object.keys(G)
                    .map(
                      (k) =>
                        `<option value="${k}"${p.group === k ? ' selected' : ''}>${G[k]}</option>`,
                    )
                    .join('')}</select>`
            }</td><td>${p.group === 'ignore' ? '—' : p.boxes.length}</td></tr>`,
        )
        .join('') +
      '</tbody>';
  }
  $('#mParts').addEventListener('change', (e) => {
    const i = e.target.dataset.mg;
    if (i == null) return;
    mImport.parts[+i].group = e.target.value;
    renderPartsReview();
  });
  $('#mFile').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 400e6) return toast('That file is over 400 MB');
    mImport = { name: f.name, busy: true, msg: 'Loading the file…' };
    renderMachineTab();
    let buf;
    try {
      buf = await f.arrayBuffer();
    } catch (err) {
      mImport = null;
      renderMachineTab();
      return toast('The file could not be read');
    }
    try {
      if (mWorker) mWorker.terminate();
      mWorker = new Worker('machworker.js');
    } catch (err) {
      mImport = null;
      renderMachineTab();
      return toast('This browser blocked the STEP reader');
    }
    mWorker.onerror = (ev) => {
      mImport = {
        name: f.name,
        busy: true,
        msg: 'The STEP reader could not start here: ' + (ev.message || 'blocked by the browser'),
      };
      renderMachineTab();
    };
    mWorker.onmessage = (ev) => {
      const d = ev.data;
      if (d.type === 'progress') {
        mImport.msg = d.msg;
        renderMachineTab();
      } else if (d.type === 'error') {
        mImport.msg = d.msg;
        renderMachineTab();
      } else if (d.type === 'done') {
        mImport = {
          name: f.name,
          busy: false,
          parts: d.parts,
          tris: d.tris,
          source: 'Loaded by hand',
        };
        $('#mReview').hidden = false;
        $('#mDown').checked = false;
        $('#mStat').innerHTML =
          `<b>${esc(f.name)}</b>: ${d.parts.length} parts, ${d.tris.toLocaleString()} triangles. Check the groups below, then press “Use this machine”.`;
        renderPartsReview();
        mWorker.terminate();
        mWorker = null;
      }
    };
    mWorker.postMessage({ buffer: buf }, [buf]);
  };
  $('#mUse').onclick = async () => {
    if (!mImport || !mImport.parts || !window.WBMach) return;
    const lift = $('#mDown').checked ? P.lift : 0,
      model = window.WBMach.toModel(mImport.parts, { liftOffset: lift });
    if (!model.length) return toast('No parts left to use');
    const imp = mImport;
    await useParts(imp.parts, {
      name: imp.name,
      date: Date.now(),
      tris: imp.tris,
      liftDown: !!lift,
      source: 'Loaded from STEP',
    });
    mImport = null;
    $('#mReview').hidden = true;
    toast('Machine from CAD in use');
  };
  $('#mCancel').onclick = () => {
    mImport = null;
    $('#mReview').hidden = true;
    renderMachineTab();
  };
  $('#mRemove').onclick = async () => {
    P.model = null;
    P.machine = null;
    machMesh = null;
    try {
      await IDB.del('machine');
    } catch (e) {
      /* nothing stored, or storage blocked: the built-in machine is used either way */
    }
    saveP();
    renderSettings();
    invalidate();
    renderMachineTab();
    toast(builtin ? 'Back to the built-in machine' : 'Back to the simple model');
  };

  /* leave the wire out of every machine: shapes kept locally, the built-in one and the saved collision boxes */
  function noWireParts(parts) {
    return WM.markWireParts(parts);
  }
  function noWireModel() {
    if (!P.model || !P.model.length) return false;
    const m = WM.dropWire(P.model);
    if (m.length === P.model.length) return false;
    P.model = m;
    if (P.machine) P.machine.boxes = m.length;
    saveP();
    return true;
  }
  async function useParts(parts, m) {
    noWireParts(parts);
    const lift = m.liftDown ? P.lift : 0,
      model = window.WBMach.toModel(parts, { liftOffset: lift });
    if (!model.length) throw new Error('no parts left to use');
    P.model = S.cleanModel(model);
    P.machine = WM.machineRecord(parts, m, P.model.length, Date.now());
    machMesh = WM.meshCache(parts, lift);
    LS.set(
      'wirecam.machgroups',
      Object.assign(
        LS.get('wirecam.machgroups') || {},
        Object.fromEntries(parts.map((p) => [p.name, p.group])),
      ),
    );
    try {
      await IDB.set('machine', machMesh);
    } catch (err) {
      toast('The shapes could not be cached; the collision boxes are saved');
    }
    saveP();
    renderSettings();
    invalidate();
    if (R) buildMachine(S.buildModel(P, R.T));
    renderMachineTab();
  }
  $('#mSimple').onchange = (e) => {
    P.simpleModel = e.target.checked;
    saveP();
    invalidate();
    renderMachineTab();
  };
  $('#mBoxes').onclick = () => {
    showBoxes = !showBoxes;
    renderMachineTab();
    if (R) buildMachine(R.M);
  };

  /* ---------- output ---------- */
  const fname = () => ((R && R.part.name) || 'wire-part').replace(/[^\w-]+/g, '_') + '.nc';
  async function saveText(name, text, type) {
    if (window.WBSaveFile) {
      await window.WBSaveFile(name, text);
      return;
    }
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(a.href);
        a.remove();
      }, 500);
    } catch (e) {
      toast('Could not save file. Use Copy instead.');
    }
  }
  let sendArm = 0;
  /* 9. before Send: replay the riskiest moment slowly in a loop and ask for a look */
  let riskWin = null,
    riskSeen = '';
  function riskClose() {
    const b = $('#pRisk');
    if (b) b.remove();
    if (riskWin) {
      riskWin = null;
      speed = +($('#pSpeed') || { value: 1 }).value || 1;
      setPlay(false);
    }
  }
  function riskPreview(go) {
    let skip = false;
    try {
      skip = localStorage.getItem('wirecam.noRisk') === '1';
    } catch (e) {
      /* storage blocked: show the preview */
    }
    const k = R.minAt,
      m = k != null ? R.moves[k] : null;
    if (skip || riskSeen === G || !m || !TL.durs[k] || !$('#pvp') || !$('#pvp').offsetParent)
      return go();
    let tm = 0.5,
      b = Infinity;
    (m.res.samples || []).forEach(([t, c]) => {
      if (c < b) {
        b = c;
        tm = t;
      }
    });
    const at = TL.starts[k] + tm * TL.durs[k];
    riskClose();
    const reduce = document.body.classList.contains('reduce');
    if (reduce) seek(at, true);
    else {
      riskWin = { a: Math.max(0, at - 1.2), b: Math.min(TL.total, at + 0.8) };
      tau = riskWin.a;
      speed = 0.35;
      setPlay(true);
    }
    const gap = m.res.min < 0 ? 'touches' : fx(m.res.min, 1) + ' mm from';
    const bar = document.createElement('div');
    bar.id = 'pRisk';
    bar.className = 'riskbar';
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-label', 'Check the closest moment');
    bar.innerHTML = `<div><b>Closest moment</b> — ${esc(S.moveName(m, R))}: the wire ${gap} the ${esc(m.res.prim ? S.lc(m.res.prim.n) : 'machine')}. ${reduce ? 'Shown paused.' : 'Playing slowly in a loop.'}</div>
  <label class="chk"><input type="checkbox" id="pRiskSkip"> Don't show this again</label><div class="row"><button class="btn" id="pRiskNo">Back</button><button class="btn pri" id="pRiskGo">Looks right — send</button></div>`;
    $('#pvp').appendChild(bar);
    WBU.placeToast();
    $('#pRiskGo').focus();
    $('#pRiskNo').onclick = () => riskClose();
    $('#pRiskGo').onclick = () => {
      try {
        if ($('#pRiskSkip').checked) localStorage.setItem('wirecam.noRisk', '1');
      } catch (e) {
        /* storage blocked: the preview is shown again next time */
      }
      riskSeen = G;
      riskClose();
      go();
    };
    bar.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        riskClose();
      }
    });
  }
  /* while a new simulation is due or running, R and G still describe the previous part or settings:
     that program must not leave Program as if it were the current plan */
  const planPending = () => {
    if (!stale && !running) return false;
    toast('Still simulating: wait for the new plan');
    return true;
  };
  function send(btn) {
    if (!R || !G) return toast('Nothing to send yet');
    if (planPending()) return;
    const bad = R.errors.length || R.coll;
    if (bad && Date.now() - sendArm > 4000) {
      sendArm = Date.now();
      btn.textContent = 'Send anyway?';
      toast('The simulation found problems. Click again within 4 s to send anyway.');
      setTimeout(() => {
        if (Date.now() - sendArm >= 4000) renderTiles();
      }, 4100);
      return;
    }
    sendArm = 0;
    if (!window.WBControl) return toast('The Control workspace is not available');
    riskPreview(() => send2());
  }
  /* what Control needs to know about the plan: how much wire a part takes (with the extra feed after it), … */
  const planMeta = () => ({
    plan: true,
    sig: G,
    part: R.part.name,
    material: R.part.material,
    wireD: R.part.wireD,
    U: R.U + (+R.P.cutAllow || 0),
    bends: R.nDesign,
  });
  function send2() {
    if (!R || !G || planPending()) return;
    if (window.WBControl.load(fname(), G, planMeta())) {
      location.hash = 'control';
      toast('Program loaded in Control');
    }
  }
  $('#pSend').onclick = (e) => send(e.currentTarget);
  const pMoreM = $('#pMoreM');
  $('#pMore').onclick = (e) => {
    e.stopPropagation();
    pMoreM.hidden = !pMoreM.hidden;
    $('#pMore').setAttribute('aria-expanded', !pMoreM.hidden);
    if (!pMoreM.hidden) pMoreM.querySelector('button').focus();
  };
  pMoreM.onclick = (e) => {
    const b = e.target.closest('[data-pm]');
    if (!b) return;
    pMoreM.hidden = true;
    $('#pMore').setAttribute('aria-expanded', 'false');
    const t = $('#' + b.dataset.pm);
    if (t) t.click();
  };
  pMoreM.onkeydown = (e) => {
    const L = [...pMoreM.querySelectorAll('button')],
      i = L.indexOf(document.activeElement);
    if (e.key === 'Escape') {
      pMoreM.hidden = true;
      $('#pMore').focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      L[(i + (e.key === 'ArrowDown' ? 1 : -1) + L.length) % L.length].focus();
    }
  };
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!pMoreM.hidden && !e.target.closest('#pMoreM,#pMore')) {
        pMoreM.hidden = true;
        $('#pMore').setAttribute('aria-expanded', 'false');
      }
    },
    true,
  );
  function addQueue() {
    if (!R || !G) return toast('Nothing to queue yet');
    if (planPending()) return;
    if (R.errors.length || R.coll)
      return toast('The simulation found problems. Fix them before queueing this part.');
    if (!window.WBControl || !WBControl.queue)
      return toast('The Control workspace is not available');
    WBControl.queue({ name: fname(), gcode: G, part: R.part.name, meta: planMeta() });
  }
  $('#pQueue').onclick = addQueue;
  $('#pQueue2').onclick = addQueue;
  $('#pSend2').onclick = (e) => send(e.currentTarget);
  /* G-code from a plan with problems downloads only after a confirmation (it is marked NOT SAFE TO RUN inside) */
  async function download() {
    if (!R || planPending()) return;
    const plan = R;
    if (plan.errors.length || plan.coll) {
      const ok = await WBAsk({
        title: 'Download G-code that is not safe to run?',
        text: `The simulation found ${plan.coll ? 'collisions' : 'errors'} in this plan, so the machine can hit the part or the tooling. The file is marked NOT SAFE TO RUN at the top. Fix the part or the setup and download it again before running it on any machine.`,
        ok: 'Download anyway',
        cancel: 'Cancel',
      });
      if (!ok || R !== plan) return;
    }
    saveText(fname(), G);
  }
  $('#pDl').onclick = download;
  $('#pDl2').onclick = download;
  $('#pCopy').onclick = () => {
    if (planPending()) return;
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(G))
      .then(() => toast('Copied'))
      .catch(() => {
        $('#pG').select();
        toast('Select all and copy');
      });
  };
  $('#pRe').onclick = run;
  /* setup sheet: a printable page for the operator */
  $('#pSheet').onclick = () => {
    if (!R) return toast('Simulate a part first');
    const keep = tau;
    seek(TL.total, false);
    show();
    GL().render(scene, camera);
    const img = canvas.toDataURL('image/png');
    seek(keep, false);
    const T = R.T,
      rows = bendGroups
        .map((g) => {
          const b = g.first;
          return `<tr><td>${g.dn}</td><td>${g.pt}</td><td>${fx(g.theta, 1)}°</td><td>${g.step ? `R ${fx(g.step.R, 1)}, ${g.bends.length} steps` : `${fx(b.s * b.zcmd, 2)}°`}</td><td>${fx(b.A, 1)}°</td><td>${fx(b.X, 2)}</td><td>${b.s < 0 ? '−' : '+'}${b.shift && !g.step ? ' shift' : ''}</td><td>${g.min < 0 ? 'HIT' : fx(g.min, 1)}</td></tr>`;
        })
        .join('');
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Setup sheet: ${esc(R.part.name || 'part')}</title><style>body{font:13px/1.45 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:22px;margin:0}table{border-collapse:collapse;width:100%;margin-top:10px}td,th{border:1px solid #bbb;padding:4px 6px;text-align:right}th{background:#eee}td:first-child,th:first-child{text-align:center}.g{display:grid;grid-template-columns:1fr 1fr;gap:6px 18px;margin:12px 0}.g b{display:block;font-size:18px}img{width:100%;border:1px solid #ccc;border-radius:6px}@media print{body{margin:10mm}}</style></head><body>
    <h1>${esc(R.part.name || 'Wire part')}</h1><div>Wire Bender · ${new Date().toLocaleString()}</div>
    <div class="g"><div>Wire<b>Ø${fx(T.wireD)} mm ${esc(R.part.material || '')}</b></div><div>Tooling set<b>${T.set || '?'} (pin head Ø${fx(T.head, 1)}, $100 ${T.s100 ? fx(T.s100, 2) : '?'})</b></div><div>Nozzle bushing<b>${fx(T.bore)} × ${T.bushOD} mm, exit R ${fx(T.rn)}</b></div><div>Springback<b>${fx(T.sb.k, 2)} % + ${fx(T.sb.c, 2)}° (${T.sb.src})</b></div><div>Wire length<b>${fx(R.U, 1)} mm</b></div><div>Run time<b>${mmss(R.time)}</b></div><div>Simulation<b>${esc(planStatus().t)}, closest ${fx(R.minC, 1)} mm</b></div><div>Start from<b>${R.rev ? 'last' : 'first'} point of the drawing</b></div></div>
    <img src="${img}" alt="Finished part in the machine"><table><thead><tr><th>Bend</th><th>Point</th><th>Angle</th><th>Disc</th><th>Head A</th><th>Feed X</th><th>Side</th><th>Clear mm</th></tr></thead><tbody>${rows}</tbody></table>
    <p>Before running: home the machine, check G54 (Z0 = pins straddle the wire, A0 = bend plane horizontal), fit the tooling above, tip flush with the nozzle.</p></body></html>`;
    saveText(fname().replace(/\.nc$/, '_setup.html'), html, 'text/html');
  };

  /* ---------- transport ---------- */
  $('#pPlay').onclick = () => {
    if (RP) rpEnd(false);
    setPlay(!playing);
  };
  $('#pSpeed').onchange = (e) => {
    if (RP) rpEnd(false);
    speed = +e.target.value;
  };
  $('#pScrub').addEventListener('input', (e) => {
    seek((+e.target.value / 10000) * TL.total, true);
  });
  const stepMove = (d) => {
    if (!R) return;
    const k = moveAt(tau);
    if (d < 0) seek(tau - TL.starts[k] > 0.05 ? TL.starts[k] : TL.starts[Math.max(0, k - 1)], true);
    else seek(k + 1 < R.moves.length ? TL.starts[k + 1] : TL.total, true);
  };
  const stepBend = (d) => {
    if (!R || !bendGroups.length) return;
    const k = moveAt(tau),
      b = R.bends.find((x) => x.i === R.moves[k].bend),
      dn = b ? b.dn : R.nDesign + 1;
    let target;
    if (d > 0) {
      const g = bendGroups.find((q) => q.dn > dn);
      target = g ? R.moves.findIndex((m) => m.bend === g.i0) : -1;
      if (target < 0) return seek(TL.total, true);
    } else {
      const g0 = bendGroups.find((q) => q.dn === dn),
        first = g0 ? R.moves.findIndex((m) => m.bend === g0.i0) : R.moves.length - 1;
      if (g0 && tau - TL.starts[first] > 0.05) target = first;
      else {
        const g = [...bendGroups].reverse().find((q) => q.dn < dn);
        target = g ? R.moves.findIndex((m) => m.bend === g.i0) : 0;
      }
    }
    seek(TL.starts[Math.max(0, target)], true);
  };
  $('#pPrevM').onclick = () => stepMove(-1);
  $('#pNextM').onclick = () => stepMove(1);
  $('#pPrevB').onclick = () => stepBend(-1);
  $('#pNextB').onclick = () => stepBend(1);
  $('#pViewSel').onchange = (e) => {
    setFC('cab', true);
    view(e.target.value);
  };
  /* Follow and Cabinet: one switch, exactly one on (following the head hides the cabinet) */
  function fcRender() {
    const f = $('#pFollow'),
      c = $('#pCab');
    if (!f || !c) return;
    f.classList.toggle('on', follow);
    c.classList.toggle('on', !follow);
    f.setAttribute('aria-checked', follow);
    c.setAttribute('aria-checked', !follow);
    $('#pFC').classList.toggle('r', !follow);
  }
  function setFC(m, keepView) {
    const wasF = follow;
    follow = m === 'follow';
    showCab = !follow;
    gFixed.visible = showCab;
    LS.set('wirecam.program.fc', m);
    LS.set('wirecam.program.cab', showCab);
    fcRender();
    if (follow) {
      lastA = null;
      needShow = true;
    } else if (wasF && !keepView) {
      view('iso');
      $('#pViewSel').value = 'iso';
    }
    dirty = true;
  }
  $('#pFollow').onclick = () => setFC('follow');
  $('#pCab').onclick = () => setFC('cab');
  $('#pFC').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      setFC(follow ? 'cab' : 'follow');
      (follow ? $('#pFollow') : $('#pCab')).focus();
    }
  });
  $('#pGhost').onclick = () => {
    showGhost = !showGhost;
    gGhost.visible = showGhost && !playing && !live;
    $('#pGhost').classList.toggle('on', showGhost);
    needShow = dirty = true;
  };

  $$('[data-ptab]').forEach(
    (b) =>
      (b.onclick = () => {
        $$('[data-ptab]').forEach((x) => x.setAttribute('aria-selected', x === b));
        $$('.pside .pane').forEach((p) =>
          p.classList.toggle('act', p.id === 'pp-' + b.dataset.ptab),
        );
      }),
  );
  document.addEventListener('keydown', (e) => {
    if (!visible() || !$('#wiz').hidden) return;
    const tg = e.target.tagName;
    if (
      tg === 'INPUT' ||
      tg === 'TEXTAREA' ||
      tg === 'SELECT' ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey
    )
      return;
    if (e.key === ' ') {
      /* Space on these opens or jumps, as the browser does it, instead of playing */
      if (e.target.closest('.bend-jump, summary')) return;
      e.preventDefault();
      setPlay(!playing);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepMove(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepMove(-1);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      stepBend(1);
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      stepBend(-1);
    } else if (e.key === 'Home') {
      seek(0, true);
    } else if (e.key === 'End') {
      seek(TL.total, true);
    }
  });

  /* ---------- run screen support (Control borrows this 3D view and drives it from the machine position) ---------- */
  window.WBProgram = {
    plan: () => R,
    /* the shown plan is for the part as it is now (not stale, no newer plan running) */
    planCurrent: () => Boolean(R) && !stale && !running,
    gcode: () => G,
    profile: () => P,
    rpDbg: () => ({
      tau,
      playing,
      rp: RP ? { hit: RP.hit, end: RP.end, held: RP.held } : null,
      tag: (document.getElementById('pRpTag') || {}).textContent || '',
      tagHidden: !!(document.getElementById('pRpTag') || { hidden: true }).hidden,
    }),
    /* plan a part with this machine without showing it (Design's coil check). Returns a promise with .cancel(). */
    refreshUI() {
      try {
        renderTool();
      } catch (e) {
        /* one panel that fails to draw must not stop the others */
      }
      try {
        renderMachineTab();
      } catch (e) {
        /* one panel that fails to draw must not stop the others */
      }
      try {
        renderMeasure();
      } catch (e) {
        /* one panel that fails to draw must not stop the others */
      }
    },
    undoSettings() {
      if (!PUNDO.length) return null;
      const prev = JSON.parse(PUNDO.pop());
      for (const k of Object.keys(P)) delete P[k];
      Object.assign(P, S.cleanProfile(prev));
      pLast = JSON.stringify(P);
      LS.set('wirecam.program', P);
      try {
        renderSettings();
      } catch (e) {
        /* the settings are already restored and saved: the panels redraw on the next change */
      }
      invalidate();
      return 'Settings change undone';
    },
    fixUpdate() {
      try {
        renderIssues();
      } catch (e) {
        /* the issue list redraws on the next plan */
      }
    },
    check(part, onp, o = {}) {
      return planJob(
        part,
        P,
        {
          dir: o.dir === 'auto' ? undefined : o.dir || dir,
          stopAtHit: true,
          bg: !!o.bg,
          ...(o.quick ? { quick: true } : {}),
          /* only whether it bends without a hit or an error (sim-plan.js) */
          ...(o.verdict ? { verdict: true } : {}),
        },
        onp,
      );
    },
    /* Design's live check runs a whole-part plan for per-piece clearances, reusing cached bend prefixes across edits. */
    inspect(part, onp) {
      return planJob(part, P, { insight: true }, onp);
    },
    machineName() {
      if (P.machine && P.machine.name) return P.machine.name;
      if (P.model && P.model.length) return 'imported collision model';
      if (P.simpleModel) return 'simple model';
      return builtin ? builtin.name : 'built-in model';
    },
    /* how many plans can run at once (workers), and how many short questions (verdict) */
    par: () => planningWorkers.parallelism,
    questions: () => planningWorkers.questions,
    /* resume at design bend dn; x = where the machine last reported X (if known). Returns the text and the first move index. */
    /* the program that finishes a stopped part from design bend dn; at = where Y, Z and A stand now (work
       coordinates). check.hit = the way from there to the bend touches the machine (sim.js resumeMoves) */
    resume(dn, x, at) {
      if (!R) return null;
      const r2 = { ...R },
        text = S.gcode(r2, { from: dn, x, at });
      const k0 = r2.lineOf.findIndex((l) => l >= 0);
      return { text, k0: Math.max(0, k0), lineOf: r2.lineOf, check: r2.resume };
    },
    lineMoves() {
      if (!R || !R.lineOf) return [];
      const m = [];
      R.lineOf.forEach((l, k) => {
        if (l >= 0) m[l] = k;
      });
      return m;
    },
    groups() {
      return bendGroups.map((g) => ({ dn: g.dn, pt: g.pt, theta: g.theta, step: !!g.step }));
    },
    /* measured angles by bend number that are far from the drawing: typos (the numbers of those bends) */
    measureTypos: (md) => Measure.typos(bendGroups, md),
    /* measured angles from a finished part (design bend number → angle) go into this gauge's calibration */
    /* first-part loop: measured angles (design bend number → angle) become this part's per-bend corrections, as Measure › Apply does */
    applyMeasured(md) {
      if (!R || !window.WB || !window.WB.setCorr) return 0;
      const corr = { ...(curPart().corr || {}) },
        log = JSON.parse(JSON.stringify(WB.corrLog ? WB.corrLog() : {}));
      let n = 0;
      const L = learnSb(md);
      for (const g of bendGroups) {
        const v = +md[g.dn];
        if (!(v > 0) || g.step) continue;
        const d = g.theta - v,
          prev = log[g.pt] || [],
          gain = prev.length ? 0.6 : 1;
        corr[g.pt] = +((+corr[g.pt] || 0) + gain * d - (L ? L.dSb(g.theta) : 0)).toFixed(2);
        log[g.pt] = [...prev, { m: +v.toFixed(2), d: +d.toFixed(3), t: Date.now() }].slice(-12);
        n++;
      }
      if (n) {
        window.WB.setCorr(corr, log);
        setTimeout(() => run(), 60);
      }
      return n;
    },
    addMeasured(md) {
      if (!R) return null;
      const L = learnSb(md);
      if (!L) return null;
      renderTool();
      invalidate();
      return { n: L.n, total: L.total, k: L.k, c: L.c, ci: L.conf.ci };
    },
    /* how well springback is known for the planned wire; ok = the first-part check can be skipped */
    /* the plan ran to the end on the machine without an error: remember its side pattern for this shape */
    markProven() {
      if (!R || !R.shape || !R.sides || R.coll || R.errors.length) return false;
      const k = R.shape.sig,
        o = P.proven && P.proven[k];
      P.proven = P.proven || {};
      P.proven[k] = {
        sides: R.sides,
        rev: !!R.rev,
        n:
          o && JSON.stringify(o.sides) === JSON.stringify(R.sides) && o.rev === !!R.rev
            ? (o.n || 1) + 1
            : 1,
        t: Date.now(),
      };
      const ks = Object.keys(P.proven);
      if (ks.length > 200) delete P.proven[ks[0]];
      saveP();
      return true;
    },
    sbConf() {
      if (!R) return null;
      return S.sbConf(P, R.part.material || '', R.T.wireD, R.T);
    },
    sbConfident() {
      const c = this.sbConf();
      return !!(c && c.ok && P.fpAuto !== false);
    },
    mount(el) {
      if (mountEl === el) return;
      mountEl = el;
      el.appendChild(canvas);
      el.appendChild(blabs);
      live = live || { k: 0, lt: 0 };
      setPlay(false);
      resize();
      view('op');
      needShow = dirty = true;
    },
    unmount() {
      if (!mountEl) return;
      mountEl = null;
      host.appendChild(canvas);
      vp.insertBefore(blabs, host.nextSibling);
      live = null;
      gGhost.visible = showGhost && !playing;
      resize();
      needShow = dirty = true;
    },
    live(k, lt) {
      if (!R) return;
      const at = { k: clamp(k, 0, R.moves.length - 1), lt: clamp(lt, 0, 1) };
      /* a machine that stands still reports the same place several times a second: nothing new to draw */
      if (live && live.k === at.k && live.lt === at.lt) return;
      live = at;
      needShow = dirty = true;
    },
    /* where along the plan is the machine? pos in work coordinates {X,Y,Z,A}; searches from move k0 a few moves ahead */
    locate(pos, k0) {
      if (!R || !R.moves.length) return null;
      const tolX = P.devX,
        tolA = P.devAng,
        tol = { X: tolX, Y: 0.6, Z: tolA, A: tolA };
      for (let k = Math.max(0, k0 || 0); k < Math.min(R.moves.length, (k0 || 0) + 6); k++) {
        const m = R.moves[k],
          rg = S.moveRange(m);
        let ok = true;
        for (const ax of ['X', 'Y', 'Z', 'A']) {
          const [a, b] = rg[ax];
          if (pos[ax] < Math.min(a, b) - tol[ax] || pos[ax] > Math.max(a, b) + tol[ax]) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        /* progress along the axis that travels furthest for its tolerance (coordinated moves change several) */
        let ax0 = m.ax,
          bestT = -1;
        for (const ax of ['X', 'Y', 'Z', 'A']) {
          const t = Math.abs(rg[ax][1] - rg[ax][0]) / tol[ax];
          if (t > bestT) {
            bestT = t;
            ax0 = ax;
          }
        }
        const [fa, ta] = rg[ax0],
          lt = Math.abs(ta - fa) < 1e-9 ? 1 : clamp((pos[ax0] - fa) / (ta - fa), 0, 1);
        if (lt >= 0.999 && k + 1 < R.moves.length && k + 1 < (k0 || 0) + 6) {
          const n = R.moves[k + 1],
            ng = S.moveRange(n);
          if (
            ['X', 'Y', 'Z', 'A'].every((ax) => Math.abs(pos[ax] - ng[ax][0]) < tol[ax] * 0.5) &&
            Math.abs(ng[n.ax][1] - ng[n.ax][0]) > 1e-9
          )
            return { k, lt: 1, ok: true };
        }
        return { k, lt, ok: true };
      }
      return { k: k0 || 0, lt: 0, ok: false };
    },
    bendOf(k) {
      if (!R || !R.moves[k]) return null;
      const b = R.bends.find((x) => x.i === R.moves[k].bend);
      if (!b) return { tail: !!R.moves[k].tail };
      const g = bendGroups.find((q) => q.dn === b.dn);
      return {
        dn: b.dn,
        of: R.nDesign,
        theta: g ? g.theta : b.theta,
        step: b.step,
        A: b.A,
        pt: b.pt,
      };
    },
    moveName(k) {
      return R && R.moves[k] ? S.moveName(R.moves[k], R) : '';
    },
    sceneColors() {
      const hex = (c) => '#' + c.getHexString().toUpperCase();
      const srgb = (c) => {
        const k = c.clone().convertLinearToSRGB();
        const h = (v) =>
          Math.min(255, Math.max(0, Math.round(v * 255)))
            .toString(16)
            .padStart(2, '0');
        return ('#' + h(k.r) + h(k.g) + h(k.b)).toUpperCase();
      };
      return {
        bg: scene.background ? hex(scene.background) : '',
        gridMinor: TH.gridMinor ? srgb(TH.gridMinor) : '',
        gridMajor: TH.gridMajor ? srgb(TH.gridMajor) : '',
        wire: srgb(wireMat.color),
        collision: TH.err ? srgb(TH.err) : '',
      };
    },
  };

  /* ---------- wiring to the other workspaces ---------- */
  window.addEventListener('wb:part', () => {
    syncDesign();
    const s = JSON.stringify(curPart());
    if (s === lastSig) return;
    /* typed measurements belong to the bends they were typed for: another part or changed points drop them */
    {
      const ps = JSON.stringify(curPart().pts || []);
      if (ps !== measPts) {
        measPts = ps;
        meas = {};
        measLearned = {};
      }
    }
    over = { fwd: {}, rev: {} };
    rhoOpt = null;
    search = null;
    stale = true;
    status('Not simulated', '');
    renderTool();
    if (visible()) {
      clearTimeout(runT);
      runT = setTimeout(run, SETTLED);
    }
  });
  function onWS(w) {
    if (w === 'program') {
      ensureBuiltinMesh();
      if (mountEl && window.WBRun) window.WBRun.close && window.WBRun.close();
      resize();
      needShow = dirty = true;
      renderTool();
      if (stale || JSON.stringify(curPart()) !== lastSig) run();
    }
  }
  window.addEventListener('wb:ws', (e) => onWS(e.detail));
  new MutationObserver(theme).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
  theme();
  renderSettings();
  renderAll();
  syncDesign();
  status('Not simulated', '');
  if (visible()) onWS('program');
})();
