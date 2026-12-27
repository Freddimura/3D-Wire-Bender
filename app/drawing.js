/* 2D manufacturing drawing of a wire part: front, top and side views (first-angle projection, ISO E),
   an isometric view, overall dimensions, point and bend tables and a title block on an A4 landscape sheet.
   One list of drawing primitives is written out both as SVG (preview, download) and as a vector PDF. */
(function () {
  'use strict';
  const W = 297,
    H = 210,
    MG = 10;
  const r2 = (v) => Math.round(v * 100) / 100;
  const f = (v, d = 2) => {
    let s = (+v).toFixed(d);
    if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
    return s === '-0' ? '0' : s;
  };
  /* the notes on the sheet: height of the letters and from line to line (mm) */
  const NOTE = { size: 2.4, step: 3.3 };
  const SCALES = [
    [10, 1],
    [5, 1],
    [2, 1],
    [1, 1],
    [1, 2],
    [1, 5],
    [1, 10],
    [1, 20],
    [1, 50],
    [1, 100],
    [1, 200],
    [1, 500],
    [1, 1000],
  ];

  /* the German of a piece of the sheet when the interface is German (WBU.say, rows "drawing: …" of the tables) */
  const pageSay = (text) =>
    typeof window !== 'undefined' && window.WBU && window.WBU.say
      ? window.WBU.say(text, 'drawing')
      : text;
  /* marks the user's own words while the sheet is built (the part name, the notes): they stay as typed */
  const OWN = '\u0001';
  /* the finished sheet: its own words in the interface language, numbers with it (d.say, or the page's).
     Preview, SVG and PDF are this one sheet */
  function finish(P, sc, d) {
    const say = d.say || pageSay;
    for (const p of P)
      if (p.t === 'tx') {
        p.txt = p.txt.startsWith(OWN) ? p.txt.slice(OWN.length) : say(p.txt);
        if (p.max) fitText(p);
      }
    return { prims: P, scale: sc, svg: toSVG(P), pdf: () => toPDF(P) };
  }

  /* the width of a text on the sheet (mm) */
  const wide = (txt, size, bold = false) => textWidth(pdfText(txt), size, bold);
  /* a text wider than its place (p.max, mm) gets smaller, and one that would become too small to read is cut with … */
  const SMALLEST = 1.8;
  function fitText(p) {
    const w = wide(p.txt, p.s, p.b);
    if (w <= p.max) return;
    p.s = Math.max(SMALLEST, Math.floor((100 * p.s * p.max) / w) / 100);
    const chars = [...p.txt];
    while (chars.length > 1 && wide(p.txt, p.s, p.b) > p.max) {
      chars.pop();
      p.txt = chars.join('').trimEnd() + '…';
    }
  }
  /* a text in lines of at most this width, broken between words (a longer word is broken too) */
  function inLines(txt, size, max) {
    const lines = [''];
    for (const word of txt.split(/\s+/).filter(Boolean)) {
      const last = lines[lines.length - 1],
        longer = last ? `${last} ${word}` : word;
      if (wide(longer, size) <= max) lines[lines.length - 1] = longer;
      else {
        if (last) lines.push('');
        for (const ch of word)
          if (wide(lines[lines.length - 1] + ch, size) <= max) lines[lines.length - 1] += ch;
          else lines.push(ch);
      }
    }
    return lines.filter(Boolean);
  }

  /* a place for the number of a point: this far from it, away from the wire that goes to the points before and after */
  function beside(at, before, after, far) {
    let away = [0, 0];
    const to = [before, after].filter(Boolean).map((q) => {
      const v = [q[0] - at[0], q[1] - at[1]],
        l = Math.hypot(v[0], v[1]);
      return l > 0.01 ? [v[0] / l, v[1] / l] : [0, 0];
    });
    for (const v of to) away = [away[0] - v[0], away[1] - v[1]];
    /* a straight wire: to one side of it */
    if (Math.hypot(...away) < 0.3) away = to.length ? [to[0][1], -to[0][0]] : [0, -1];
    const l = Math.hypot(...away) || 1;
    return [at[0] + (far * away[0]) / l, at[1] + (far * away[1]) / l];
  }

  function build(d) {
    const P =
      []; /* primitives: {t:'l',pts,w,dash}, {t:'tx',x,y,s,a,txt,b}, {t:'rect',x,y,w,h,lw}, {t:'tri',pts} */
    const L = (pts, w = 0.25, dash) => P.push({ t: 'l', pts, w, dash }),
      /* T(…).max = the width (mm) the text has to fit into */
      T = (x, y, txt, s = 3, a = 'l', b) =>
        P[P.push({ t: 'tx', x, y, s, a, txt: String(txt), b, max: 0 }) - 1],
      R = (x, y, w, h, lw = 0.35) => P.push({ t: 'rect', x, y, w, h, lw });
    /* sheet frame and title block */
    R(MG, MG, W - 2 * MG, H - 2 * MG, 0.5);
    const tbW = 120,
      tbH = 34,
      tbX = W - MG - tbW,
      tbY = H - MG - tbH;
    R(tbX, tbY, tbW, tbH, 0.5);
    /* the notes stand at the bottom left, beside the title block */
    const notes = inLines(d.notes || '', NOTE.size, tbX - MG - 6);
    const maxNoteH = 63;
    const noteStep =
      notes.length && NOTE.step * notes.length > maxNoteH ? maxNoteH / notes.length : NOTE.step;
    const noteSize = Math.max(1.2, (NOTE.size * noteStep) / NOTE.step);
    /* views: projections of the centreline (mm) */
    const path = d.path,
      pts = d.points;
    const VIEWS = {
      front: (p) => [p[0], p[2]],
      top: (p) => [p[0], p[1]],
      side: (p) => [-p[1], p[2]],
      iso: (p) => {
        const c = Math.cos(Math.PI / 6);
        return [(p[0] - p[1]) * c, p[2] + (p[0] + p[1]) * 0.5];
      },
    };
    const bb = (fn) => {
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity;
      for (const p of path) {
        const [x, y] = fn(p);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      const r = d.wireD / 2;
      return {
        x0: x0 - r,
        x1: x1 + r,
        y0: y0 - r,
        y1: y1 + r,
        w: x1 - x0 + 2 * r,
        h: y1 - y0 + 2 * r,
      };
    };
    const B = {
      front: bb(VIEWS.front),
      top: bb(VIEWS.top),
      side: bb(VIEWS.side),
      iso: bb(VIEWS.iso),
    };
    /* layout cells (sheet mm, y down): front top-left, top below it, side right of front, iso top-right. Under the top
       view there is room for its dimension and the notes. */
    const cell = {
      front: { x: MG + 14, y: MG + 12, w: 96, h: 74 },
      top: { x: MG + 14, y: MG + 98, w: 96, h: Math.max(20, 83 - noteStep * notes.length) },
      side: { x: MG + 122, y: MG + 12, w: 82, h: 74 },
      iso: { x: MG + 212, y: MG + 12, w: 62, h: 62 },
    };
    /* one scale for the three orthographic views: front and top share the width, front and side the height */
    const need = Math.min(
      cell.front.w / Math.max(B.front.w, B.top.w, 1),
      cell.front.h / Math.max(B.front.h, B.side.h, 1),
      cell.top.h / Math.max(B.top.h, 1),
      cell.side.w / Math.max(B.side.w, 1),
    );
    let sc = SCALES[SCALES.length - 1];
    for (const s of SCALES)
      if (s[0] / s[1] <= need) {
        sc = s;
        break;
      }
    const k = sc[0] / sc[1];
    const isoK =
      Math.min(cell.iso.w / Math.max(B.iso.w, 1), cell.iso.h / Math.max(B.iso.h, 1)) * 0.9;
    /* front: centred in its cell; top shares the front's x; side shares the front's y */
    const fx0 = cell.front.x + (cell.front.w - B.front.w * k) / 2 - B.front.x0 * k,
      fyBase = cell.front.y + (cell.front.h + B.front.h * k) / 2 + B.front.y0 * k;
    const place = {
      front: (p) => [fx0 + p[0] * k, fyBase - p[1] * k],
      top: (() => {
        const yB = cell.top.y + (cell.top.h + B.top.h * k) / 2 + B.top.y0 * k;
        return (p) => [fx0 + p[0] * k, yB - p[1] * k];
      })(),
      side: (() => {
        const x0 = cell.side.x + (cell.side.w - B.side.w * k) / 2 - B.side.x0 * k;
        return (p) => [x0 + p[0] * k, fyBase - p[1] * k];
      })(),
      iso: (() => {
        const x0 = cell.iso.x + (cell.iso.w - B.iso.w * isoK) / 2 - B.iso.x0 * isoK,
          yB = cell.iso.y + (cell.iso.h + B.iso.h * isoK) / 2 + B.iso.y0 * isoK;
        return (p) => [x0 + p[0] * isoK, yB - p[1] * isoK];
      })(),
    };
    const lw = Math.max(0.35, Math.min(2.5, d.wireD * k)),
      lwIso = Math.max(0.35, Math.min(2, d.wireD * isoK));
    for (const v of ['front', 'top', 'side', 'iso']) {
      const pr = place[v],
        pj = VIEWS[v];
      L(
        path.map((p) => pr(pj(p)).map(r2)),
        v === 'iso' ? lwIso : lw,
      );
    }
    /* view names */
    const vt = (v, txt) => T(cell[v].x, cell[v].y - 3, txt, 3, 'l', true);
    vt('front', 'Front');
    vt('top', 'Top');
    vt('side', 'Left side');
    vt('iso', 'Isometric (not to scale)');
    /* overall dimensions in the orthographic views */
    const arrow = (x, y, dx, dy) => {
      const a = 1.8,
        b = 0.6;
      P.push({
        t: 'tri',
        pts: [
          [x, y],
          [x + dx * a - dy * b, y + dy * a + dx * b],
          [x + dx * a + dy * b, y + dy * a - dx * b],
        ].map((q) => q.map(r2)),
      });
    };
    const hdim = (xa, xb, y, yRef, val) => {
      L(
        [
          [xa, yRef],
          [xa, y + 1.5],
        ],
        0.18,
      );
      L(
        [
          [xb, yRef],
          [xb, y + 1.5],
        ],
        0.18,
      );
      L(
        [
          [xa, y],
          [xb, y],
        ],
        0.18,
      );
      arrow(xa, y, 1, 0);
      arrow(xb, y, -1, 0);
      T((xa + xb) / 2, y - 1, f(val, 1), 2.8, 'c');
    };
    const vdim = (ya, yb, x, xRef, val) => {
      L(
        [
          [xRef, ya],
          [x - 1.5, ya],
        ],
        0.18,
      );
      L(
        [
          [xRef, yb],
          [x - 1.5, yb],
        ],
        0.18,
      );
      L(
        [
          [x, ya],
          [x, yb],
        ],
        0.18,
      );
      arrow(x, ya, 0, 1);
      arrow(x, yb, 0, -1);
      P.push({ t: 'tx', x: x - 1.2, y: (ya + yb) / 2, s: 2.8, a: 'c', txt: f(val, 1), rot: -90 });
    };
    const dims = (v, horiz, vert) => {
      const b = B[v],
        pr = place[v],
        a = pr([b.x0 + d.wireD / 2, b.y0 + d.wireD / 2]),
        c = pr([b.x1 - d.wireD / 2, b.y1 - d.wireD / 2]);
      const w = b.w - d.wireD,
        h = b.h - d.wireD;
      if (horiz && w > 0.05)
        hdim(a[0], c[0], Math.max(a[1], c[1]) + 6, Math.max(a[1], c[1]) + 1, w);
      if (vert && h > 0.05) vdim(c[1], a[1], Math.min(a[0], c[0]) - 6, Math.min(a[0], c[0]) - 1, h);
    };
    dims('front', false, true);
    dims('top', true, true);
    dims('side', true, false);
    /* point numbers in the isometric view, each on the outside of its bend */
    const isoPts = pts.map((q) => place.iso(VIEWS.iso([q.x, q.y, q.z])));
    isoPts.forEach((at, i) => {
      const [x, y] = beside(at, isoPts[i - 1], isoPts[i + 1], lwIso / 2 + 1.9);
      T(x, y + 0.85, i, 2.4, 'c');
    });
    /* projection symbol (first angle) and scale */
    /* tables: points and bends */
    const tx = MG + 128,
      ty = MG + 96;
    let y = ty;
    T(tx, y, 'Bend points (centreline, mm)', 3, 'l', true);
    y += 4.5;
    const cols = [0, 8, 26, 44, 62],
      hdr = ['#', 'X', 'Y', 'Z', 'R'];
    hdr.forEach((h, i) => T(tx + cols[i], y, h, 2.6, 'l', true));
    y += 3.8;
    const maxRows = Math.floor((H - MG - tbH - 4 - y) / 3.4);
    const rows = pts.slice(0, maxRows);
    rows.forEach((q, i) => {
      [i, f(q.x), f(q.y), f(q.z), i === 0 || i === pts.length - 1 ? '' : f(q.r)].forEach((v, j) =>
        T(tx + cols[j], y, v, 2.5, 'l'),
      );
      y += 3.4;
    });
    if (pts.length > rows.length)
      T(tx, y, `… ${pts.length - rows.length} more points in the part file`, 2.4, 'l');
    const bx = tx + 78;
    y = ty;
    T(bx, y, 'Bend table', 3, 'l', true);
    y += 4.5;
    const bc = [0, 8, 24, 40];
    ['#', 'Feed', 'Rotate', 'Bend'].forEach((h, i) => T(bx + bc[i], y, h, 2.6, 'l', true));
    y += 3.8;
    const lra = d.lra.slice(0, maxRows);
    lra.forEach((r) => {
      [r.n, f(r.L, 2), f(r.R, 1) + '°', f(r.A, 1) + '°'].forEach((v, j) =>
        T(bx + bc[j], y, v, 2.5, 'l'),
      );
      y += 3.4;
    });
    if (d.lra.length > lra.length) {
      T(bx, y, `… ${d.lra.length - lra.length} more bends in the part file`, 2.4, 'l');
      y += 3.4;
    }
    if (d.tail != null) {
      T(bx, y, `Tail ${f(d.tail, 2)} mm`, 2.5, 'l');
      y += 3.4;
    }
    /* title block */
    const rowY = [tbY + 7, tbY + 15, tbY + 23, tbY + 31];
    L(
      [
        [tbX, tbY + 10],
        [tbX + tbW, tbY + 10],
      ],
      0.25,
    );
    L(
      [
        [tbX, tbY + 18],
        [tbX + tbW, tbY + 18],
      ],
      0.25,
    );
    L(
      [
        [tbX, tbY + 26],
        [tbX + tbW, tbY + 26],
      ],
      0.25,
    );
    L(
      [
        [tbX + 70, tbY + 10],
        [tbX + 70, tbY + tbH],
      ],
      0.25,
    );
    T(tbX + 2, rowY[0], d.name ? OWN + d.name : 'Wire part', 4.2, 'l', true).max = 92;
    T(tbX + 2, rowY[1], `Wire Ø${f(d.wireD)} mm  ${d.material || ''}`, 2.8, 'l').max = 67;
    T(tbX + 72, rowY[1], `Scale ${sc[0]}:${sc[1]}`, 2.8, 'l');
    T(
      tbX + 2,
      rowY[2],
      `Developed length ${f(d.length, 1)} mm · ${d.bends} bend${d.bends === 1 ? '' : 's'}`,
      2.8,
      'l',
    ).max = 67;
    T(tbX + 72, rowY[2], `Sheet A4 · ${d.date}`, 2.8, 'l');
    T(
      tbX + 2,
      rowY[3],
      `General tolerances: lengths ±${f(d.tolL)} mm, angles ±${f(d.tolA)}°`,
      2.6,
      'l',
    ).max = 67;
    T(tbX + 72, rowY[3], d.by ? `Drawn: ${d.by}` : 'Wire Bender CAM', 2.6, 'l').max = 46;
    /* first-angle symbol */
    const sx = tbX + 96,
      sy = tbY + 2.5;
    L(
      [
        [sx, sy],
        [sx + 8, sy + 1.5],
        [sx + 8, sy + 4.5],
        [sx, sy + 6],
        [sx, sy],
      ],
      0.25,
    );
    P.push({ t: 'circ', x: sx + 13.5, y: sy + 3, r: 2.6, lw: 0.25 });
    P.push({ t: 'circ', x: sx + 13.5, y: sy + 3, r: 1.2, lw: 0.25 });
    notes.forEach((line, i) =>
      T(MG + 3, H - MG - 3 - noteStep * (notes.length - 1 - i), OWN + line, noteSize, 'l'),
    );
    return finish(P, sc, d);
  }

  /* ---------- SVG ---------- */
  const xe = (s) =>
    s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  function toSVG(P) {
    const o = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif"><rect width="${W}" height="${H}" fill="#fff"/>`,
    ];
    for (const p of P) {
      if (p.t === 'l')
        o.push(
          `<polyline points="${p.pts.map((q) => q.join(',')).join(' ')}" fill="none" stroke="#000" stroke-width="${p.w}" stroke-linecap="round" stroke-linejoin="round"${p.dash ? ' stroke-dasharray="2 1"' : ''}/>`,
        );
      else if (p.t === 'rect')
        o.push(
          `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="none" stroke="#000" stroke-width="${p.lw}"/>`,
        );
      else if (p.t === 'tri')
        o.push(`<polygon points="${p.pts.map((q) => q.join(',')).join(' ')}" fill="#000"/>`);
      else if (p.t === 'circ')
        o.push(
          `<circle cx="${p.x}" cy="${p.y}" r="${p.r}" fill="none" stroke="#000" stroke-width="${p.lw}"/>`,
        );
      else if (p.t === 'tx') {
        const an = p.a === 'c' ? 'middle' : p.a === 'r' ? 'end' : 'start';
        o.push(
          `<text x="${r2(p.x)}" y="${r2(p.y)}" font-size="${p.s}" text-anchor="${an}"${p.b ? ' font-weight="bold"' : ''}${p.rot ? ` transform="rotate(${p.rot} ${r2(p.x)} ${r2(p.y)})"` : ''}>${xe(p.txt)}</text>`,
        );
      }
    }
    o.push('</svg>');
    return o.join('\n');
  }

  /* ---------- PDF (vector, Helvetica, WinAnsi text) ---------- */
  const PT = 72 / 25.4;
  /* codes 128 to 159 of WinAnsi, in their order ('' is not used) */
  const WIN_ANSI = '€,,‚,ƒ,„,…,†,‡,ˆ,‰,Š,‹,Œ,,Ž,,,‘,’,“,”,•,–,—,˜,™,š,›,œ,,ž,Ÿ'
    .split(',')
    .map((ch, i) => [ch, 128 + i])
    .filter(([ch]) => ch);
  const WIN_ANSI_PUNCTUATION = Object.fromEntries(WIN_ANSI);
  /* the nearest text the PDF's own fonts can show; other letters lose their accent (ř is r) */
  const NEAREST = {
    ...{ '−': '-', '‐': '-', '‑': '-', '≤': '<=', '≥': '>=', '≈': '~', '⌀': 'Ø', '∅': 'Ø' },
    ...{ '→': '->', '←': '<-', μ: 'µ', Ω: 'Ohm', '″': '"', '′': "'", '\u202f': ' ', '\u2009': ' ' },
    ...{ ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ı: 'i', ħ: 'h', Ħ: 'H', ẞ: 'ß' },
  };
  const fits = (ch) => {
    const c = ch.codePointAt(0);
    return (c >= 32 && c < 127) || (c >= 0xa0 && c <= 0xff) || ch in WIN_ANSI_PUNCTUATION;
  };
  const near = (ch) => {
    if (fits(ch)) return ch;
    const plain = ch.normalize('NFD')[0];
    return NEAREST[ch] || (plain !== ch && fits(plain) ? plain : '?');
  };
  /* text as the PDF shows it: also what is measured to centre it */
  const pdfText = (s) => [...String(s).normalize('NFC')].map(near).join('');
  function pdfStr(s) {
    let o = '';
    for (const ch of s) {
      const c = ch.codePointAt(0);
      if (ch === '(' || ch === ')' || ch === '\\') o += '\\' + ch;
      else if (c >= 32 && c < 127) o += ch;
      // Octal escapes keep the PDF ASCII so string lengths are byte offsets.
      else if (c >= 0xa0 && c <= 0xff) o += '\\' + c.toString(8);
      else o += '\\' + WIN_ANSI_PUNCTUATION[ch].toString(8);
    }
    return o;
  }
  /* How wide the letters of the two fonts are, in thousandths of their size, from the tables of Helvetica and Helvetica
     Bold. A letter that is not listed takes 556, and one with an accent as much as without. */
  const REGULAR = {
    ...{
      191: "'",
      222: 'ijl‚‘’',
      260: '|¦',
      278: ' !,./:;I[\\]ftìíîï·\u00a0',
      334: '{}',
      355: '"',
    },
    ...{
      333: '()-`r¡¨\u00ad²³´¸¹„ˆ‹“”˜›¯',
      350: '•',
      365: 'º',
      370: 'ª',
      389: '*',
      400: '°',
      469: '^',
    },
    ...{
      500: 'Jcksvxyz',
      537: '¶',
      584: '+<=>~¬×±÷',
      611: 'FTZ¿ßø',
      667: '&ABEKPSVXYÞ',
      737: '©®',
    },
    ...{ 722: 'CDHNRUwÐ', 778: 'GOQØ', 833: 'Mm', 834: '¼½¾', 889: '%æ', 944: 'Wœ' },
    ...{ 1000: 'Æ…‰Œ—™', 1015: '@' },
  };
  const BOLD = {
    ...{ 238: "'", 278: ' ,./I\\ijl‚‘’·\u00a0', 280: '|¦', 333: '!()-:;[]`ft¡¨\u00ad²³´¸¹ˆ‹˜›¯' },
    ...{
      350: '•',
      365: 'º',
      370: 'ª',
      389: '*r{}',
      400: '°',
      474: '"',
      500: 'z„“”',
      584: '+<=>^~¬×±÷',
    },
    ...{ 611: '?FLTZbdghnopqu¿ßðøþµ', 667: 'EPSVXYÞ', 722: '&ABCDHKNRUÐ', 737: '©®', 778: 'GOQwØ' },
    ...{ 833: 'M', 834: '¼½¾', 889: '%mæ', 944: 'Wœ', 975: '@', 1000: 'Æ…‰Œ—™' },
  };
  const byLetter = (widths) =>
      new Map(Object.entries(widths).flatMap(([w, letters]) => [...letters].map((ch) => [ch, +w]))),
    LETTERS = [byLetter(REGULAR), byLetter(BOLD)];
  /** the width of a text as the PDF shows it (mm) */
  function textWidth(txt, size, bold) {
    const letters = LETTERS[bold ? 1 : 0];
    let sum = 0;
    for (const ch of txt) sum += letters.get(ch) || letters.get(ch.normalize('NFD')[0]) || 556;
    return (sum * size) / 1000;
  }
  function toPDF(P) {
    const n = (v) => (+v).toFixed(2),
      X = (x) => n(x * PT),
      Y = (y) => n((H - y) * PT);
    const c = ['1 J 1 j 0 G 0 g'];
    for (const p of P) {
      if (p.t === 'l') {
        c.push(`${n(p.w * PT)} w ${p.dash ? '[5.67 2.83] 0 d' : '[] 0 d'}`);
        c.push(p.pts.map((q, i) => `${X(q[0])} ${Y(q[1])} ${i ? 'l' : 'm'}`).join(' ') + ' S');
      } else if (p.t === 'rect') {
        c.push(
          `${n(p.lw * PT)} w [] 0 d ${X(p.x)} ${Y(p.y + p.h)} ${n(p.w * PT)} ${n(p.h * PT)} re S`,
        );
      } else if (p.t === 'tri') {
        c.push(p.pts.map((q, i) => `${X(q[0])} ${Y(q[1])} ${i ? 'l' : 'm'}`).join(' ') + ' h f');
      } else if (p.t === 'circ') {
        const k = 0.5523 * p.r,
          x = p.x,
          y = p.y,
          r = p.r;
        c.push(
          `${n(p.lw * PT)} w [] 0 d ${X(x + r)} ${Y(y)} m ${X(x + r)} ${Y(y - k)} ${X(x + k)} ${Y(y - r)} ${X(x)} ${Y(y - r)} c ${X(x - k)} ${Y(y - r)} ${X(x - r)} ${Y(y - k)} ${X(x - r)} ${Y(y)} c ${X(x - r)} ${Y(y + k)} ${X(x - k)} ${Y(y + r)} ${X(x)} ${Y(y + r)} c ${X(x + k)} ${Y(y + r)} ${X(x + r)} ${Y(y + k)} ${X(x + r)} ${Y(y)} c S`,
        );
      } else if (p.t === 'tx') {
        const s = p.s * PT,
          txt = pdfText(p.txt),
          w = textWidth(txt, p.s, p.b),
          off = p.a === 'c' ? -w / 2 : p.a === 'r' ? -w : 0,
          font = p.b ? '/F2' : '/F1';
        if (p.rot === -90)
          c.push(
            `BT ${font} ${n(s)} Tf 0 1 -1 0 ${X(p.x)} ${Y(p.y - off)} Tm (${pdfStr(txt)}) Tj ET`,
          );
        else c.push(`BT ${font} ${n(s)} Tf ${X(p.x + off)} ${Y(p.y)} Td (${pdfStr(txt)}) Tj ET`);
      }
    }
    const stream = c.join('\n'),
      objs = [];
    objs.push('<< /Type /Catalog /Pages 2 0 R >>');
    objs.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    objs.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(W * PT)} ${n(H * PT)}] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>`,
    );
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    objs.push(
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    );
    /* plain ASCII throughout (text outside ASCII is written as octal escapes), so the file can be saved as text */
    let out = '%PDF-1.4\n';
    const offs = [];
    objs.forEach((o, i) => {
      offs.push(out.length);
      out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const xref = out.length;
    out +=
      `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
      offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return out;
  }

  const API = { build, toSVG, toPDF };
  if (typeof module !== 'undefined') module.exports = API;
  else window.WBDraw = API;
})();
