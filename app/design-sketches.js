/* Wire Bender: the small drawings of the Design workspace, as SVG text (no DOM; also runs in Node for the
   tests): the machine's silhouette in the bend head's frame with wire legs over it (Design › How this machine
   collides, and the collision explanations), the facts those rules quote from the machine model, and the
   isometric thumbnails of the starter parts. The machine model and its frames come from sim.js (WBSim), read
   when a drawing is made. */
(function (root) {
  'use strict';
  const DEG = Math.PI / 180;
  const sim = () => root.WBSim;

  /* the two model axes each view draws (x right, y up on paper) and the axis it looks along */
  const VIEW_AXES = Object.freeze({
    top: { ax: [0, 1], along: 2 },
    end: { ax: [1, 2], along: 0 },
    side: { ax: [0, 2], along: 1 },
  });
  const viewAxes = (view) => VIEW_AXES[view] || VIEW_AXES.side;

  /**
   * One machine primitive seen in a view: a circle for a cylinder seen end-on, otherwise the bounding rectangle.
   * @param {any} q primitive of the model (sim.js buildModel): box or cylinder, with its group g
   * @param {{Y: number, Z: number}} S machine state (pin lift Y, bend disc Z in °)
   * @param {{lift: number}} P machine profile
   * @param {string} view 'top', 'end' or 'side'
   */
  function primitiveOutline(q, S, P, view) {
    const { ax, along } = viewAxes(view);
    const cz = Math.cos(S.Z * DEG),
      sz = Math.sin(S.Z * DEG),
      lp = sim().liftPose(S.Y, P),
      tf = (pt) => {
        if (q.g === 'fixed') return sim().toGroup(pt, 'head', S, P);
        if (q.g === 'head') return pt;
        if (q.g === 'lift') return sim().liftToHead(pt, lp);
        return sim().liftToHead([pt[0] * cz - pt[1] * sz, pt[0] * sz + pt[1] * cz, pt[2]], lp);
      };
    if (q.t === 'cyl' && +q.ax === along && q.g !== 'fixed') {
      const c = [0, 0, 0];
      c[q.ax] = (q.lo + q.hi) / 2;
      c[q.i1] = q.c[0];
      c[q.i2] = q.c[1];
      const w = tf(c);
      return { circ: true, cx: w[ax[0]], cy: w[ax[1]], r: q.r };
    }
    const lo = q.bmin,
      hi = q.bmax,
      pts = [];
    for (let k = 0; k < 8; k++)
      pts.push(tf([k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]]));
    const xs = pts.map((p) => p[ax[0]]),
      ys = pts.map((p) => p[ax[1]]);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  }

  /**
   * The machine around the nozzle in one view, with wire legs drawn over it.
   * @param {string} view 'top', 'end' or 'side'
   * @param {{prims: any[]}} model the machine model (sim.js buildModel)
   * @param {{Y: number, Z: number}} S machine state
   * @param {{lift: number}} P machine profile
   * @param {{pts: number[][], cls?: string}[]} wires legs in the head's frame (mm); cls 'mwire h' = a leg that hits
   * @param {{w: number, h: number, win: number[], label: string}} opt size (px), window [x0, x1, y0, y1] (mm), label
   */
  function machineSVG(view, model, S, P, wires, opt) {
    const { ax } = viewAxes(view),
      {
        w: W,
        h: H,
        win: [x0, x1, y0, y1],
        label,
      } = opt,
      sx = W / (x1 - x0),
      X = (v) => ((v - x0) * sx).toFixed(1),
      Y = (v) => ((y1 - v) * sx).toFixed(1),
      out = [];
    for (const q of model.prims) {
      if (q.table || /cabinet/i.test(q.n)) continue;
      const r = primitiveOutline(q, S, P, view),
        cls = q.pin ? 'mp' : q.die ? 'md' : q.g === 'fixed' ? 'mf' : 'mm';
      if (r.circ) {
        if (r.cx + r.r < x0 || r.cx - r.r > x1 || r.cy + r.r < y0 || r.cy - r.r > y1) continue;
        out.push(
          `<circle class="${cls}" cx="${X(r.cx)}" cy="${Y(r.cy)}" r="${(r.r * sx).toFixed(1)}"/>`,
        );
      } else {
        if (r.x1 < x0 || r.x0 > x1 || r.y1 < y0 || r.y0 > y1) continue;
        out.push(
          `<rect class="${cls}" x="${X(Math.max(r.x0, x0 - 5))}" y="${Y(Math.min(r.y1, y1 + 5))}" width="${((Math.min(r.x1, x1 + 5) - Math.max(r.x0, x0 - 5)) * sx).toFixed(1)}" height="${((Math.min(r.y1, y1 + 5) - Math.max(r.y0, y0 - 5)) * sx).toFixed(1)}"/>`,
        );
      }
    }
    for (const w of wires)
      out.push(
        `<polyline class="${w.cls || 'mwire'}" points="${w.pts.map((p) => X(p[ax[0]]) + ',' + Y(p[ax[1]])).join(' ')}"/>`,
      );
    out.push(`<circle class="mnoz" cx="${X(0)}" cy="${Y(0)}" r="1.6"/>`);
    const escAttr = (s) =>
      String(s == null ? '' : s).replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
      );
    return `<svg class="msil" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${escAttr(label)}">${out.join('')}</svg>`;
  }

  /**
   * The facts Design › How this machine collides quotes, from the machine model built for this wire: where the
   * pins rise, the bend tower's decks (v5: the head cover's deck), the nozzle holder's cone (v5: the nose) and the head plate.
   * @param {any} profile machine profile (Program's)
   * @param {number} wireD wire diameter (mm)
   * @param {string} material
   */
  function collisionRules(profile, wireD, material) {
    const T = sim().tooling(profile, wireD, material),
      model = sim().buildModel(profile, T);
    const by = (re) => model.prims.filter((q) => re.test(q.n)),
      /* the nozzle holder as rings: a cylinder as it is, a box (the v5 nose from CAD) by its widest point off the wire */
      ring = (q) =>
        q.t === 'cyl'
          ? q
          : {
              r: Math.max(...[1, 2].flatMap((k) => [Math.abs(q.bmin[k]), Math.abs(q.bmax[k])])),
              lo: q.bmin[0],
              hi: q.bmax[0],
            },
      nozzle = by(/nozzle holder|\bnose\b/i)
        .filter((q) => q.t === 'cyl' || q.t === 'box')
        .map(ring),
      plate = by(/head plate/i);
    /* the bend tower (v2) or the head cover's deck (v5): the head under the wire in front of the nozzle */
    const under = model.prims.filter(
      (q) =>
        q.g === 'head' &&
        !q.gen &&
        q.bmax[2] < 0 &&
        q.bmin[0] < 60 &&
        q.bmax[0] > 0 &&
        q.bmin[1] < 60 &&
        q.bmax[1] > -60 &&
        !/nozzle holder|\bnose\b|head plate/i.test(q.n),
    );
    const tower = by(/tower/i).length ? by(/tower/i) : under;
    const decks = by(/tower/i).length
        ? [...new Set(tower.map((q) => (q.t === 'box' ? q.max[2] : q.hi)))].sort((a, b) => b - a)
        : tower.length
          ? [Math.max(...tower.map((q) => q.bmax[2]))]
          : [],
      twR = Math.max(0, ...tower.filter((q) => q.t === 'cyl').map((q) => q.r));
    const noseF = nozzle.length ? nozzle.reduce((a, q) => (q.hi > a.hi ? q : a)) : null,
      noseM = nozzle.length ? nozzle.reduce((a, q) => (q.r > a.r ? q : a)) : null,
      plX = plate.length ? Math.max(...plate.map((q) => (q.t === 'box' ? q.max[0] : q.hi))) : null,
      boss = plate.find((q) => q.t === 'cyl');
    return {
      prof: profile,
      T,
      M: model,
      pinClear: Math.ceil(T.pinX + T.hr + T.wr + 0.5),
      decks,
      twR,
      noseF,
      noseM,
      plX,
      boss,
    };
  }

  /**
   * A part as a small isometric thumbnail; the dot marks the first point.
   * @param {number[][]} pts bend points [x, y, z]
   * @param {number} [w]
   * @param {number} [h]
   */
  function isoSketch(pts, w = 150, h = 96) {
    const P2 = pts.map(([x, y, z]) => [x * 0.866 - y * 0.866, -(x * 0.5 + y * 0.5) - z]);
    const xs = P2.map((p) => p[0]),
      ys = P2.map((p) => p[1]),
      x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      y0 = Math.min(...ys),
      y1 = Math.max(...ys),
      k = Math.min((w - 16) / Math.max(1, x1 - x0), (h - 16) / Math.max(1, y1 - y0));
    const pp = P2.map((p) => [
      (8 + (p[0] - x0) * k + (w - 16 - (x1 - x0) * k) / 2).toFixed(1),
      (8 + (p[1] - y0) * k + (h - 16 - (y1 - y0) * k) / 2).toFixed(1),
    ]);
    return `<svg viewBox="0 0 ${w} ${h}" class="exsvg" aria-hidden="true"><polyline points="${pp.map((p) => p.join(',')).join(' ')}"/><circle cx="${pp[0][0]}" cy="${pp[0][1]}" r="2.6"/></svg>`;
  }

  const API = { primitiveOutline, machineSVG, collisionRules, isoSketch };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.WBDesignSketches = API;
})(typeof window !== 'undefined' ? window : globalThis);
