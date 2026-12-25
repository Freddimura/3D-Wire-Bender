/* Wire Bender: turn a machine STEP (meshes from occt-import-js) into simulation parts.
   For each solid: name, triangle mesh, bounding box, a group guess, and collision boxes from a voxel fill
   (scan-line inside test along X, Y and Z, then greedy merging of voxels into boxes). The nozzle's nose, a turned part
   round the wire, becomes cylinders. Runs in a worker and in Node. */
(function (root) {
  'use strict';
  function flat(a, T) {
    return a instanceof T ? a : T.from(a);
  }
  /* walk the hierarchy for readable names: node path for each mesh */
  const junk = (s) =>
    !s ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) ||
    /^(open cascade|step translator|product|part|body|solid)\b/i.test(s);
  function meshNames(res) {
    const names = [];
    const walk = (n, path) => {
      const nm = (n.name || '').trim();
      const p = junk(nm) ? path : [...path, nm];
      for (const i of n.meshes || []) {
        const own = (res.meshes[i].name || '').trim();
        const parts = junk(own) || p.includes(own) ? p : [...p, own];
        /* a name that says its group ("lift / AR-01 arm") stands alone, so the group stays at its start */
        names[i] = groupFromName(own) ? own : parts.slice(-2).join(' / ') || 'Part ' + (i + 1);
      }
      for (const c of n.children || []) walk(c, p);
    };
    if (res.root) walk(res.root, []);
    return names;
  }
  function bbox(pos) {
    const mn = [Infinity, Infinity, Infinity],
      mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i += 3)
      for (let k = 0; k < 3; k++) {
        const v = pos[i + k];
        if (v < mn[k]) mn[k] = v;
        if (v > mx[k]) mx[k] = v;
      }
    return { min: mn, max: mx };
  }
  function volume(pos, idx) {
    let v = 0;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3,
        b = idx[t + 1] * 3,
        c = idx[t + 2] * 3;
      v +=
        pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) -
        pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) +
        pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
    }
    return Math.abs(v) / 6;
  }
  /* voxel fill: inside test by ray parity along X, Y and Z through the rows of voxel centres */
  function voxelBoxes(pos, idx, bb, vox) {
    const nx = Math.max(1, Math.ceil((bb.max[0] - bb.min[0]) / vox)),
      ny = Math.max(1, Math.ceil((bb.max[1] - bb.min[1]) / vox)),
      nz = Math.max(1, Math.ceil((bb.max[2] - bb.min[2]) / vox));
    if (nx * ny * nz > 4e6) return null;
    const occ = new Uint8Array(nx * ny * nz),
      ox = bb.min[0],
      oy = bb.min[1],
      oz = bb.min[2];
    /* inside test by ray parity along each axis in turn: a plate thinner than a voxel that the rays along one axis step
       over is crossed by the rays along another. A run that is thinner than a voxel still marks the voxel it lies in. */
    const n3 = [nx, ny, nz],
      o3 = [ox, oy, oz],
      at3 = (c) => (c[2] * ny + c[1]) * nx + c[0];
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3,
        c = (a + 2) % 3,
        na = n3[a],
        nb = n3[b],
        nc = n3[c],
        oa = o3[a],
        ob = o3[b],
        oc = o3[c];
      /* bin triangles by their extent across the ray so each row only tests nearby triangles */
      const rows = new Array(nb * nc);
      for (let t = 0; t < idx.length; t += 3) {
        const p = idx[t] * 3,
          q = idx[t + 1] * 3,
          r = idx[t + 2] * 3;
        const b0 = Math.min(pos[p + b], pos[q + b], pos[r + b]),
          b1 = Math.max(pos[p + b], pos[q + b], pos[r + b]),
          c0 = Math.min(pos[p + c], pos[q + c], pos[r + c]),
          c1 = Math.max(pos[p + c], pos[q + c], pos[r + c]);
        const j0 = Math.max(0, Math.floor((b0 - ob) / vox - 0.5)),
          j1 = Math.min(nb - 1, Math.ceil((b1 - ob) / vox - 0.5)),
          k0 = Math.max(0, Math.floor((c0 - oc) / vox - 0.5)),
          k1 = Math.min(nc - 1, Math.ceil((c1 - oc) / vox - 0.5));
        for (let k = k0; k <= k1; k++)
          for (let j = j0; j <= j1; j++) {
            const w = k * nb + j;
            (rows[w] || (rows[w] = [])).push(t);
          }
      }
      const cell = [0, 0, 0];
      for (let k = 0; k < nc; k++)
        for (let j = 0; j < nb; j++) {
          const list = rows[k * nb + j];
          if (!list) continue;
          const y = ob + (j + 0.5) * vox + 1.3e-4 * vox,
            z = oc + (k + 0.5) * vox + 0.7e-4 * vox,
            xs = [];
          for (const t of list) {
            const p = idx[t] * 3,
              q = idx[t + 1] * 3,
              r = idx[t + 2] * 3;
            const ay = pos[p + b],
              az = pos[p + c],
              by = pos[q + b],
              bz = pos[q + c],
              cy = pos[r + b],
              cz = pos[r + c];
            const d = (by - ay) * (cz - az) - (cy - ay) * (bz - az);
            if (Math.abs(d) < 1e-14) continue;
            const u = ((y - ay) * (cz - az) - (cy - ay) * (z - az)) / d,
              v = ((by - ay) * (z - az) - (y - ay) * (bz - az)) / d;
            if (u < 0 || v < 0 || u + v > 1) continue;
            xs.push(pos[p + a] + u * (pos[q + a] - pos[p + a]) + v * (pos[r + a] - pos[p + a]));
          }
          if (xs.length < 2) continue;
          xs.sort((e, f) => e - f);
          cell[b] = j;
          cell[c] = k;
          for (let m = 0; m + 1 < xs.length; m += 2) {
            let i0 = Math.max(0, Math.ceil((xs[m] - oa) / vox - 0.5)),
              i1 = Math.min(na - 1, Math.floor((xs[m + 1] - oa) / vox - 0.5));
            if (i0 > i1)
              i0 = i1 = Math.min(
                na - 1,
                Math.max(0, Math.floor(((xs[m] + xs[m + 1]) / 2 - oa) / vox)),
              );
            for (let i = i0; i <= i1; i++) {
              cell[a] = i;
              occ[at3(cell)] = 1;
            }
          }
        }
    }
    /* greedy merge: runs along x, grow along y, then along z */
    const used = new Uint8Array(occ.length),
      boxes = [],
      at = (i, j, k) => (k * ny + j) * nx + i;
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          if (!occ[at(i, j, k)] || used[at(i, j, k)]) continue;
          let i1 = i;
          while (i1 + 1 < nx && occ[at(i1 + 1, j, k)] && !used[at(i1 + 1, j, k)]) i1++;
          let j1 = j;
          grow: while (j1 + 1 < ny) {
            for (let q = i; q <= i1; q++)
              if (!occ[at(q, j1 + 1, k)] || used[at(q, j1 + 1, k)]) break grow;
            j1++;
          }
          let k1 = k;
          growz: while (k1 + 1 < nz) {
            for (let r = j; r <= j1; r++)
              for (let q = i; q <= i1; q++)
                if (!occ[at(q, r, k1 + 1)] || used[at(q, r, k1 + 1)]) break growz;
            k1++;
          }
          for (let kk = k; kk <= k1; kk++)
            for (let r = j; r <= j1; r++) for (let q = i; q <= i1; q++) used[at(q, r, kk)] = 1;
          /* grow by half a voxel (so the boxes cover the surface between voxel centres), clipped to the part's bounding box */
          const h = vox / 2,
            mn = [ox + i * vox - h, oy + j * vox - h, oz + k * vox - h],
            mx = [ox + (i1 + 1) * vox + h, oy + (j1 + 1) * vox + h, oz + (k1 + 1) * vox + h];
          boxes.push({
            min: mn.map((v, q) => Math.max(v, bb.min[q])),
            max: mx.map((v, q) => Math.min(v, bb.max[q])),
          });
        }
    return boxes;
  }
  /* parts this near to the exit (mm) get fine voxels: they are what the wire passes closest to */
  const NEAR = 120,
    fromExit = (bb) => Math.hypot(...[0, 1, 2].map((k) => Math.max(0, bb.min[k], -bb.max[k])));
  /* collision boxes for one solid: a single box when it fills its bounding box or is flat, else a voxel fill coarse enough to stay under maxBoxes */
  function partBoxes(pos, idx, bb, vol, maxBoxes, opt) {
    const sz = [0, 1, 2].map((k) => bb.max[k] - bb.min[k]),
      bv = sz[0] * sz[1] * sz[2];
    if (bv <= 0 || vol >= 0.97 * bv || Math.max(...sz) < 4)
      return [{ min: bb.min.slice(), max: bb.max.slice() }];
    const near = fromExit(bb) < (opt && opt.near != null ? opt.near : NEAR);
    const minD = Math.max(0.5, Math.min(...sz.filter((v) => v > 0)));
    let vox = near
      ? Math.max(0.6, Math.min(minD / 8, 1))
      : Math.max(1, Math.min(minD / 3, Math.max(...sz) / 10));
    if (near) maxBoxes = Math.max(maxBoxes, 400);
    for (let tries = 0; tries < 8; tries++) {
      const b = voxelBoxes(pos, idx, bb, vox);
      if (b && b.length && b.length <= maxBoxes) return b;
      if (b && !b.length) break;
      vox *= 1.45;
    }
    return [{ min: bb.min.slice(), max: bb.max.slice() }];
  }
  /* ---------------- turned parts round the wire ---------------- */
  /* where the nozzle bushing sticks out: up to this far behind the exit, and this far from the wire's axis (mm) */
  const EXIT = { back: 7, out: 6.5 };
  const RAYS = 48 /* directions in which an outline is measured */,
    FACETS = 0.035 /* a mesh of a round part is flatter than the part by this share, at most */,
    STEP = 0.25 /* mm: a cone's cylinders are longer or wider than the cone by this much … */,
    STEPS = 40; /* … unless it would take more of them */
  /**
   * A cut across the wire's axis (X): how far the part reaches from the axis, in each direction and at most, and how
   * near it comes to it.
   * @param {ArrayLike<number>} pos
   * @param {ArrayLike<number>} idx
   * @param {number} x
   */
  function cutAt(pos, idx, x) {
    const rays = new Float64Array(RAYS),
      cut = { rays, far: 0, near: Infinity };
    for (let t = 0; t < idx.length; t += 3) {
      const at = [];
      for (let e = 0; e < 3; e++) {
        const a = 3 * idx[t + e],
          b = 3 * idx[t + ((e + 1) % 3)];
        if (pos[a] < x === pos[b] < x) continue;
        const k = (x - pos[a]) / (pos[b] - pos[a]);
        at.push([1, 2].map((c) => pos[a + c] + k * (pos[b + c] - pos[a + c])));
      }
      if (at.length === 2) addEdge(cut, at[0], at[1]);
    }
    return cut;
  }
  /* the edge of a cut from p to q */
  function addEdge(cut, p, q) {
    const d = [q[0] - p[0], q[1] - p[1]],
      l2 = d[0] * d[0] + d[1] * d[1],
      k = l2 ? Math.max(0, Math.min(1, -(p[0] * d[0] + p[1] * d[1]) / l2)) : 0;
    cut.near = Math.min(cut.near, Math.hypot(p[0] + k * d[0], p[1] + k * d[1]));
    cut.far = Math.max(cut.far, Math.hypot(...p), Math.hypot(...q));
    const turn = (2 * Math.PI) / RAYS,
      from = Math.atan2(p[1], p[0]) / turn,
      by = Math.atan2(p[0] * q[1] - p[1] * q[0], p[0] * q[0] + p[1] * q[1]) / turn;
    for (let i = Math.ceil(Math.min(from, from + by)); i <= Math.max(from, from + by); i++) {
      const c = Math.cos(i * turn),
        s = Math.sin(i * turn),
        r = (p[0] * d[1] - p[1] * d[0]) / (c * d[1] - s * d[0]),
        n = (i + 2 * RAYS) % RAYS;
      if (r > cut.rays[n]) cut.rays[n] = r;
    }
  }
  /* round, but for holes and flats in up to a quarter of its outline */
  const isRound = ({ rays, far }) =>
    rays.filter((r) => r >= far * (1 - FACETS) - 0.05).length >= 0.75 * RAYS;
  /**
   * A turned part round the wire's axis as cylinders, from its back to its front. A cone becomes steps, never smaller than
   * the part. Null when it isn't one, or when its bore is so wide that wire outside the nozzle could be in it.
   * @param {ArrayLike<number>} pos
   * @param {ArrayLike<number>} idx
   * @returns {{r: number, lo: number, hi: number}[] | null}
   */
  function turnedShapes(pos, idx) {
    const levels = [];
    for (const x of [...new Set(Array.from(pos).filter((_v, i) => i % 3 === 0))].sort(
      (a, b) => a - b,
    ))
      if (!levels.length || x - levels[levels.length - 1] > 0.1) levels.push(x);
    const out = [];
    let front = Infinity;
    for (let k = 0; k + 1 < levels.length; k++) {
      const lo = levels[k],
        hi = levels[k + 1],
        at = (f) => cutAt(pos, idx, lo + f * (hi - lo)),
        middle = at(0.5);
      if (!isRound(middle)) return null;
      front = middle.near;
      const a = at(0.001).far,
        b = at(0.999).far,
        steps = Math.ceil(Math.min(Math.abs(b - a), hi - lo) / STEP - 1e-6),
        n = Math.max(1, Math.min(STEPS, steps));
      for (let i = 0; i < n; i++)
        addRound(out, {
          r: Math.max(a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n, n > 1 ? 0 : middle.far),
          lo: lo + ((hi - lo) * i) / n,
          hi: lo + ((hi - lo) * (i + 1)) / n,
        });
    }
    return out.length && front <= EXIT.out ? out : null;
  }
  /* cylinders of the same size become one */
  function addRound(list, c) {
    const last = list[list.length - 1];
    if (last && Math.abs(last.r - c.r) < 0.05) {
      last.hi = c.hi;
      last.r = Math.max(last.r, c.r);
    } else list.push(c);
  }
  /**
   * The collision shapes of a part at the exit. A turned part is cylinders up to where the bushing sticks out: a bent leg
   * comes closest there, and half a voxel more would cost degrees. In front of that it stays boxes, which leave the bore
   * open for the wire.
   * @param {ArrayLike<number>} pos
   * @param {ArrayLike<number>} idx
   * @param {{min: number[], max: number[]}[]} boxes the part's boxes
   */
  function exitShapes(pos, idx, boxes) {
    const rounds = turnedShapes(pos, idx),
      end = -EXIT.back;
    if (!rounds) return boxes;
    return [
      ...rounds.filter((c) => c.lo < end).map((c) => ({ ...c, hi: Math.min(c.hi, end) })),
      ...boxes
        .filter((b) => b.max[0] > end + 0.1)
        .map((b) => ({ min: [Math.max(b.min[0], end), b.min[1], b.min[2]], max: b.max })),
    ];
  }
  /* the wire itself (a reference wire drawn in the CAD) is never part of the machine:
   by name (REF_wire_5mm, wire, Draht, wire_2mm, dummy wire …) or by shape (a thin straight rod on the wire axis) */
  function isWire(name, bb) {
    const n = String(name || '').toLowerCase();
    const core = n
      .replace(
        /(^|[^a-z])(ref|reference|referenz|dummy|sample|demo|muster|feed|stock|straight|solid|body|mm|copy|part)(?=[^a-z]|$)/g,
        '$1',
      )
      .replace(/[^a-z]/g, '');
    if (core === 'wire' || core === 'draht') return true;
    if (
      /wire|draht/.test(n) &&
      /(^|[^a-z])(ref|reference|referenz|dummy|sample|demo|muster)([^a-z]|$)/.test(n) &&
      !/bender|biege|guide|roll|tube|spool|straighten|cutter|clamp/.test(n)
    )
      return true;
    if (!bb) return false;
    const sx = bb.max[0] - bb.min[0],
      sy = bb.max[1] - bb.min[1],
      sz = bb.max[2] - bb.min[2],
      t = Math.max(sy, sz),
      cy = (bb.min[1] + bb.max[1]) / 2,
      cz = (bb.min[2] + bb.max[2]) / 2;
    return (
      t > 0.3 &&
      t <= 6.5 &&
      Math.abs(sy - sz) < 0.6 &&
      sx >= 20 &&
      sx >= 4 * t &&
      Math.abs(cy) < 0.8 &&
      Math.abs(cz) < 0.8
    );
  }
  /* collision-model entries that belong to a wire, grouped by part */
  function wireEntries(model) {
    const by = new Map();
    for (const q of model || []) {
      if (q.t !== 'box' || q.gen) continue;
      const k = q.part != null ? 'p' + q.part : 'n' + q.n;
      const g = by.get(k);
      if (!g) by.set(k, { n: q.n, min: q.min.slice(), max: q.max.slice() });
      else
        for (let i = 0; i < 3; i++) {
          g.min[i] = Math.min(g.min[i], q.min[i]);
          g.max[i] = Math.max(g.max[i], q.max[i]);
        }
    }
    const bad = new Set();
    for (const [k, g] of by) if (isWire(g.n, g)) bad.add(k);
    return bad;
  }
  function dropWire(model) {
    const bad = wireEntries(model);
    if (!bad.size) return model;
    return model.filter(
      (q) => !(q.t === 'box' && !q.gen && bad.has(q.part != null ? 'p' + q.part : 'n' + q.n)),
    );
  }
  /* group guess in the machine frame (+X feed, nozzle exit at 0, wire on the X axis, Z up at A0) */
  function guessGroup(name, bb) {
    const n = name.toLowerCase(),
      c = [0, 1, 2].map((k) => (bb.min[k] + bb.max[k]) / 2);
    if (isWire(name, bb)) return 'ignore';
    const inDiscZ = bb.min[2] > -40 && bb.max[2] < 14,
      small = Math.max(bb.max[0] - bb.min[0], bb.max[1] - bb.min[1]) < 80;
    const nearDisc =
      inDiscZ &&
      small &&
      (Math.hypot(c[0], c[1]) < 8 ||
        (c[0] > 15 && c[0] < 35 && Math.abs(Math.abs(c[1]) - 8) < 5 && bb.max[0] - bb.min[0] < 20));
    if (/\bdisc|disk|\bpin\b|pin.?set|pins\b/.test(n) || nearDisc) return 'ignore';
    const bush =
      bb.max[0] <= 1.5 &&
      bb.min[0] > -25 &&
      Math.max(Math.abs(bb.min[1]), Math.abs(bb.max[1]), Math.abs(bb.min[2]), Math.abs(bb.max[2])) <
        6.5;
    if (/bushing|buchse/.test(n) || bush) return 'ignore';
    if (bb.max[0] < -185) return 'fixed';
    if (
      /quill.?hous|housing.?tube|bulkhead|cabinet|enclosure|frame|lid|tray|deck|support|table/.test(
        n,
      )
    )
      return 'fixed';
    if (bb.min[0] < -190 && !(Math.abs(c[1]) < 60 && Math.abs(c[2]) < 60)) return 'fixed';
    const rad = Math.max(
      Math.hypot(bb.max[1], bb.max[2]),
      Math.hypot(bb.min[1], bb.min[2]),
      Math.hypot(bb.max[1], bb.min[2]),
      Math.hypot(bb.min[1], bb.max[2]),
    );
    if (rad > 340) return 'fixed';
    if (
      /bend|gear|ryg23.?g20|carriage|lift.?block|w.?block|nut.?block|shaft|bearing/.test(n) &&
      !/quill/.test(n)
    )
      return 'lift';
    return 'head';
  }
  /**
   * The group a part's name asks for: a name that starts with head, lift, disc, fixed or ignore (then a space, / , _ or -),
   * as the v5 simulation model names its parts ("lift / AR-01 arm"). Null when the name names none.
   * @param {string} name
   * @returns {string | null}
   */
  function groupFromName(name) {
    const m = /^\s*(head|lift|disc|fixed|ignore)(?=$|[\s/_:-])/i.exec(String(name || ''));
    return m ? m[1].toLowerCase() : null;
  }
  /* a part's group on import: named by the CAD (the disc is drawn from the profile, so a disc part is left out), else guessed */
  function importGroup(name, bb) {
    const g = isWire(name, bb) ? 'ignore' : groupFromName(name);
    return g === 'disc' ? 'ignore' : g || guessGroup(name, bb);
  }
  /* full conversion */
  /* The planner is quick with this many shapes, and they fit in the settings of the app. */
  const MOST_SHAPES = 12000;
  /**
   * A machine of very many parts: its small parts away from the wire get coarser shapes, step by step, until there are no
   * more than `most` in all. No part is left out. A large part keeps its shapes, as one box around a frame would fill the
   * room the wire needs. Changes the parts.
   * @param {{boxes: any[], pos: ArrayLike<number>, idx: ArrayLike<number>, bb: {min: number[], max: number[]}, vol: number}[]} parts
   * @param {number} [most]
   */
  function thinOut(parts, most = MOST_SHAPES) {
    const small = parts.filter(
        ({ bb }) => fromExit(bb) >= NEAR && Math.max(...bb.max.map((v, k) => v - bb.min[k])) < 100,
      ),
      tooMany = () => parts.reduce((n, p) => n + p.boxes.length, 0) > most;
    for (let each = 30; each >= 1 && tooMany(); each = each >> 1)
      for (const p of small)
        if (p.boxes.length > each) p.boxes = partBoxes(p.pos, p.idx, p.bb, p.vol, each);
  }
  function convert(res, opt = {}) {
    if (!res || !res.success) return { ok: false, reason: 'The STEP file could not be read.' };
    const names = meshNames(res),
      maxBoxes = opt.maxBoxes || 60,
      parts = [];
    res.meshes.forEach((m, i) => {
      const pos = flat(m.attributes.position.array, Float32Array),
        idx = flat(m.index.array, Uint32Array);
      if (!idx.length) return;
      const bb = bbox(pos),
        vol = volume(pos, idx),
        nm = names[i] || m.name || 'Part ' + (i + 1);
      const near = Math.max(0, bb.min[0] - 1.5, -bb.max[0] - 25);
      const nearExit =
        bb.min[0] <= 1.5 &&
        Math.hypot(Math.max(0, bb.min[1], -bb.max[1]), Math.max(0, bb.min[2], -bb.max[2])) < 1 &&
        bb.max[0] > -30;
      const atExit = nearExit && near === 0,
        boxes = partBoxes(pos, idx, bb, vol, maxBoxes);
      parts.push({
        id: i,
        name: String(nm).slice(0, 60),
        bb,
        vol,
        tris: idx.length / 3,
        group: importGroup(nm, bb),
        wire: isWire(nm, bb),
        die: atExit,
        boxes: atExit && !isWire(nm, bb) ? exitShapes(pos, idx, boxes) : boxes,
        pos,
        idx,
        color: m.color || null,
      });
    });
    thinOut(parts);
    return { ok: true, parts, tris: parts.reduce((a, p) => a + p.tris, 0) };
  }
  /* Model entries for the simulator from the parts and their chosen groups (lift parts measured with the pins down move up
     by lift). Of a part at the exit (die) the planner leaves out what is in the bushing's place (sim-model.js). */
  function toModel(parts, opt = {}) {
    const out = [],
      lift = opt.liftOffset || 0;
    for (const p of parts) {
      /* the disc and pins are drawn from the profile and tooling (sim.js buildModel), so a disc part is only shown */
      if (p.group === 'ignore' || p.group === 'disc' || p.wire || isWire(p.name, p.bb)) continue;
      const dz = p.group === 'lift' ? lift : 0;
      for (const b of p.boxes)
        out.push({
          n: p.name,
          g: p.group,
          ...(b.min
            ? {
                t: 'box',
                min: [b.min[0], b.min[1], b.min[2] + dz],
                max: [b.max[0], b.max[1], b.max[2] + dz],
              }
            : { t: 'cyl', ax: 0, c: [0, dz], r: b.r, lo: b.lo, hi: b.hi }),
          part: p.id,
          ...(p.die && b.min ? { die: true } : {}),
        });
    }
    return out;
  }
  /* the groups a machine part can be in, with the names the parts review shows */
  const GROUPS = Object.freeze({
    head: 'Head (turns with A)',
    lift: 'Bend unit (moves with lift)',
    fixed: 'Fixed',
    ignore: 'Ignore',
  });
  /**
   * Leaves the wire out of a machine: marks each part that is the wire and moves it to 'ignore'.
   * Changes the parts; returns how many were marked.
   * @param {{name: string, group: string, wire?: boolean, bb?: unknown, pos?: ArrayLike<number>}[] | null} parts
   * @returns {number}
   */
  function markWireParts(parts) {
    let n = 0;
    for (const p of parts || []) {
      if (p.group === 'ignore') continue;
      if (p.wire || isWire(p.name, p.bb || (p.pos ? bbox(p.pos) : null))) {
        p.wire = true;
        p.group = 'ignore';
        n++;
      }
    }
    return n;
  }
  /**
   * What the profile remembers about a machine from CAD.
   * @param {{group: string}[]} parts
   * @param {{name: string, date?: number, tris?: number, liftDown?: boolean, source?: string}} meta
   * @param {number} boxes collision boxes in the model
   * @param {number} now
   */
  const machineRecord = (parts, meta, boxes, now) => ({
    name: meta.name,
    date: meta.date || now,
    parts: parts.filter((p) => p.group !== 'ignore').length,
    tris: meta.tris || 0,
    boxes,
    liftDown: !!meta.liftDown,
    source: meta.source || '',
  });
  /**
   * The shapes kept in the browser's storage to draw the machine.
   * @param {{id: unknown, name: string, group: string, pos: unknown, idx: unknown, tris: unknown}[]} parts
   * @param {number} liftOffset
   */
  const meshCache = (parts, liftOffset) => ({
    parts: parts.map((p) => ({
      id: p.id,
      name: p.name,
      group: p.group,
      pos: p.pos,
      idx: p.idx,
      tris: p.tris,
    })),
    liftOffset,
  });
  const API = {
    GROUPS,
    markWireParts,
    machineRecord,
    meshCache,
    convert,
    exitShapes,
    turnedShapes,
    thinOut,
    toModel,
    guessGroup,
    groupFromName,
    isWire,
    dropWire,
    voxelBoxes,
    partBoxes,
    bbox,
    volume,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBMach = API;
})(typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : globalThis);
