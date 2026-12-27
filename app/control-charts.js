'use strict';

/* Run log charts: time per part, where runs stop, and springback drift. */
window.WBControlCharts = function ({ $, esc, getRunLog }) {
  function svgBars(vals, labs, o = {}) {
    const W = 300,
      H = 110,
      pad = 30,
      mx = Math.max(1e-9, ...vals),
      bw = Math.min(48, (W - pad) / Math.max(1, vals.length));
    return `<svg viewBox="0 0 ${W} ${H}" class="lchart" role="img" aria-label="${esc(o.title || '')}"><line x1="${pad}" y1="${H - 16}" x2="${W}" y2="${H - 16}" class="ax"/>${vals
      .map((v, i) => {
        const h = ((H - 30) * v) / mx,
          x = pad + i * bw + bw * 0.15;
        return `<rect x="${x.toFixed(1)}" y="${(H - 16 - h).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${h.toFixed(1)}" class="${o.cls ? o.cls(i) : 'b'}"><title>${esc(labs[i])}: ${esc(o.fmt ? o.fmt(v) : String(v))}</title></rect>`;
      })
      .join('')}
  <text x="${pad - 4}" y="12" text-anchor="end" class="tx">${esc(o.fmt ? o.fmt(mx) : String(mx))}</text>${vals.length <= 14 ? labs.map((l, i) => `<text x="${(pad + i * bw + bw / 2).toFixed(1)}" y="${H - 4}" text-anchor="middle" class="tx">${esc(l)}</text>`).join('') : ''}</svg>`;
  }
  function svgLine(pts, o = {}) {
    const W = 300,
      H = 110,
      pad = 40;
    if (pts.length < 2) return '<p class="hint">Not enough points yet.</p>';
    const ys = pts.map((p) => p[1]),
      lo = Math.min(...ys, o.lo ?? Infinity),
      hi = Math.max(...ys, o.hi ?? -Infinity),
      sp = Math.max(1e-6, hi - lo);
    const X = (i) => pad + (i * (W - pad - 6)) / (pts.length - 1),
      Y = (v) => H - 16 - ((H - 30) * (v - lo)) / sp;
    return `<svg viewBox="0 0 ${W} ${H}" class="lchart" role="img" aria-label="${esc(o.title || '')}"><line x1="${pad}" y1="${H - 16}" x2="${W}" y2="${H - 16}" class="ax"/>${o.zero != null && o.zero >= lo && o.zero <= hi ? `<line x1="${pad}" x2="${W}" y1="${Y(o.zero)}" y2="${Y(o.zero)}" class="ax z"/>` : ''}
  <polyline points="${pts.map((p, i) => X(i).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join(' ')}" class="ln"/>${pts.map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="2.5" class="pt"><title>${esc(p[0])}: ${o.fmt ? o.fmt(p[1]) : p[1]}</title></circle>`).join('')}
  <text x="${pad - 4}" y="12" text-anchor="end" class="tx">${o.fmt ? o.fmt(hi) : hi}</text><text x="${pad - 4}" y="${H - 18}" text-anchor="end" class="tx">${o.fmt ? o.fmt(lo) : lo}</text></svg>`;
  }
  function renderCharts() {
    const box = $('#logCharts');
    if (!box) return;
    const L = getRunLog().filter((e) => !e.cal);
    if (L.length < 2) {
      box.innerHTML = '<p class="hint">Charts appear after a few runs.</p>';
      return;
    }
    const parts = [...new Set(L.map((e) => e.part || e.file))];
    const sel =
      box.dataset.part && parts.includes(box.dataset.part)
        ? box.dataset.part
        : parts[parts.length - 1] || '';
    const P = L.filter((e) => (e.part || e.file) === sel),
      done = P.filter((e) => e.state === 'done' && e.t1).slice(-24);
    const times = done.map((e) => (e.t1 - e.t0) / 1000),
      tl = done.map((e) =>
        new Date(e.t0).toLocaleDateString([], { month: 'numeric', day: 'numeric' }),
      );
    const stops = {};
    P.filter((e) => e.state !== 'done' && e.state !== 'running').forEach((e) => {
      const k = e.atBend ? 'bend ' + e.atBend : 'other';
      stops[k] = (stops[k] || 0) + 1;
    });
    const sk = Object.keys(stops).sort(
      (a, b) => (parseInt(a.slice(5), 10) || 999) - (parseInt(b.slice(5), 10) || 999),
    );
    const stopped = sk.reduce((sum, k) => sum + stops[k], 0);
    const meas = P.filter((e) => e.meas && e.exp).slice(-24),
      dev = meas.map((e) => {
        const d = Object.keys(e.meas).map(
          (k) => e.meas[k] - (e.exp[k] != null ? e.exp[k] : e.meas[k]),
        );
        return [
          new Date(e.t0).toLocaleDateString(),
          d.length ? d.reduce((a, b) => a + b, 0) / d.length : 0,
        ];
      });
    const fs = (v) => {
      const s = Math.round(v);
      return s >= 60 ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : s + ' s';
    };
    box.innerHTML = `<label class="f" style="max-width:320px">Part<select class="ti" id="logPart">${parts.map((p) => `<option value="${esc(p)}"${p === sel ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
  <div class="lcharts"><figure><figcaption>Time per finished part <small>${done.length} run${done.length === 1 ? '' : 's'}</small></figcaption>${times.length ? svgBars(times, tl, { fmt: fs, title: 'Time per part' }) : '<p class="hint">No finished runs yet.</p>'}</figure>
  <figure><figcaption>Where runs stopped <small>${stopped} stop${stopped === 1 ? '' : 's'}</small></figcaption>${
    sk.length
      ? svgBars(
          sk.map((k) => stops[k]),
          sk.map((k) => k.replace('bend ', 'B')),
          { fmt: (v) => v + '×', title: 'Stops per bend', cls: () => 'b w' },
        )
      : '<p class="hint">No stopped runs. Good.</p>'
  }</figure>
  <figure><figcaption>Springback drift <small>measured − wanted, mean per part</small></figcaption>${meas.length > 1 ? svgLine(dev, { fmt: (v) => (v >= 0 ? '+' : '') + v.toFixed(2) + '°', zero: 0, lo: -0.5, hi: 0.5, title: 'Springback drift' }) : '<p class="hint">Measure a few finished parts on the run screen to see drift.</p>'}</figure></div>`;
  }
  document.addEventListener('change', (e) => {
    if (e.target.id === 'logPart') {
      $('#logCharts').dataset.part = e.target.value;
      renderCharts();
    }
  });

  return renderCharts;
};
