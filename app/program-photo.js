(function (root) {
  'use strict';

  function homography(src, dst) {
    if (!Array.isArray(src) || !Array.isArray(dst) || src.length !== 4 || dst.length !== 4)
      return null;
    const A = [],
      b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i],
        [u, v] = dst[i];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(u) || !Number.isFinite(v))
        return null;
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      b.push(v);
    }
    for (let c = 0; c < 8; c++) {
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]];
      [b[c], b[p]] = [b[p], b[c]];
      if (Math.abs(A[c][c]) < 1e-12) return null;
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    const h = b.map((v, i) => v / A[i][i]);
    if (!h.every(Number.isFinite)) return null;
    const H = [
      [h[0], h[1], h[2]],
      [h[3], h[4], h[5]],
      [h[6], h[7], 1],
    ];
    const det =
      H[0][0] * (H[1][1] * H[2][2] - H[1][2] * H[2][1]) -
      H[0][1] * (H[1][0] * H[2][2] - H[1][2] * H[2][0]) +
      H[0][2] * (H[1][0] * H[2][1] - H[1][1] * H[2][0]);
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
    return H;
  }

  function hApply(H, point) {
    if (!H || !point) return null;
    const [x, y] = point;
    const w = H[2][0] * x + H[2][1] * y + H[2][2];
    if (!Number.isFinite(w) || Math.abs(w) < 1e-12) return null;
    const u = (H[0][0] * x + H[0][1] * y + H[0][2]) / w;
    const v = (H[1][0] * x + H[1][1] * y + H[1][2]) / w;
    return Number.isFinite(u) && Number.isFinite(v) ? [u, v] : null;
  }

  function sheetHomography(corners, width, height) {
    const W = Number.isFinite(width) && width > 0 ? width : 297;
    const Hh = Number.isFinite(height) && height > 0 ? height : 210;
    return homography(corners, [
      [0, 0],
      [W, 0],
      [W, Hh],
      [0, Hh],
    ]);
  }

  function measureAngle(H, clicks) {
    if (!H || !Array.isArray(clicks) || clicks.length !== 3) return null;
    const mapped = clicks.map((p) => hApply(H, p));
    if (mapped.some((p) => !p)) return null;
    const [a, c, b] = mapped,
      u = [a[0] - c[0], a[1] - c[1]],
      v = [b[0] - c[0], b[1] - c[1]];
    const lu = Math.hypot(u[0], u[1]),
      lv = Math.hypot(v[0], v[1]);
    if (lu < 1e-9 || lv < 1e-9) return null;
    const cos = Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv)));
    const inner = (Math.acos(cos) * 180) / Math.PI;
    return Number.isFinite(inner) ? 180 - inner : null;
  }

  const DEGENERATE_CORNERS_MSG =
    'Could not correct perspective from those corners — they lie in a line or overlap. Undo a corner and pick the four outer corners of the sheet.';

  /* Photo measurement: correct perspective using the sheet corners, then measure each bend. */
  function WBProgramPhoto({ $, esc, fx, toast, getBendGroups, saveAngle, renderMeasure }) {
    let PH = null;
    let objUrl = null;
    let openTimer = null;
    let prevFocus = null;
    let loadSeq = 0;

    function revokeUrl() {
      if (objUrl) {
        URL.revokeObjectURL(objUrl);
        objUrl = null;
      }
    }

    function phClose() {
      if (openTimer) {
        clearTimeout(openTimer);
        openTimer = null;
      }
      loadSeq++;
      revokeUrl();
      const inp = $('#phFile');
      if (inp) inp.value = '';
      const ov = $('#phOv');
      if (ov) ov.hidden = true;
      PH = null;
      const target = prevFocus;
      prevFocus = null;
      if (
        target &&
        target !== document.body &&
        typeof target.focus === 'function' &&
        target.isConnected !== false
      ) {
        target.focus();
      }
    }

    function phOpen() {
      const bendGroups = getBendGroups();
      if (!bendGroups.length) return toast('Simulate a part first');
      let ov = $('#phOv');
      if (!ov) {
        ov = document.createElement('div');
        ov.id = 'phOv';
        ov.className = 'phov';
        ov.setAttribute('role', 'dialog');
        ov.setAttribute('aria-modal', 'true');
        ov.setAttribute('aria-labelledby', 'phT');
        ov.innerHTML = `<div class="phbox"><div class="phhd"><h3 id="phT">Measure from a photo</h3><label class="btn sm" for="phFile">Choose photo…</label><input type="file" id="phFile" accept="image/*" capture="environment" hidden><button class="btn sm" id="phClose">Close</button></div>
      <div class="phstep" id="phStep" aria-live="polite"></div><div class="phcv" id="phCv"><canvas id="phC"></canvas></div>
      <div class="phft"><label>Sheet <select class="ti" id="phSheet"><option value="297x210">A4 landscape 297 × 210</option><option value="210x297">A4 portrait 210 × 297</option><option value="420x297">A3 landscape 420 × 297</option><option value="custom">Other…</option></select></label>
        <input class="ti" id="phW" type="number" value="297" aria-label="Sheet width mm"> × <input class="ti" id="phH" type="number" value="210" aria-label="Sheet height mm"> mm<span class="sp"></span>
        <button class="btn sm" id="phUndo">Undo click</button><button class="btn sm" id="phSkip">Skip this bend</button><button class="btn sm pri" id="phDone" disabled>Use the angles</button></div></div>`;
        document.body.appendChild(ov);
        $('#phClose').onclick = phClose;
        document.addEventListener(
          'keydown',
          (e) => {
            if (!PH || ov.hidden) return;
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              phClose();
            }
          },
          true,
        );
        $('#phFile').onchange = (e) => {
          const f = e.target.files && e.target.files[0];
          e.target.value = '';
          if (!f || !PH) return;
          const session = PH;
          const seq = ++loadSeq;
          revokeUrl();
          const url = URL.createObjectURL(f);
          objUrl = url;
          const img = new Image();
          img.onload = () => {
            if (PH !== session || loadSeq !== seq) {
              if (objUrl === url) revokeUrl();
              return;
            }
            PH.img = img;
            PH.corners = [];
            PH.clicks = [];
            PH.k = 0;
            PH.res = {};
            PH.H = null;
            PH.err = '';
            phDraw();
            phStepText();
          };
          img.onerror = () => {
            if (objUrl === url) revokeUrl();
            if (PH !== session || loadSeq !== seq) return;
            PH.err = 'Could not load that photo. Choose another image file.';
            toast(PH.err);
            phStepText();
          };
          img.src = url;
        };
        const updateSheet = () => {
          if (!PH || PH.corners.length < 4) return;
          /* angles measured with the old sheet size are wrong for the new one: measure them again */
          if (Object.keys(PH.res).length) {
            PH.res = {};
            PH.k = 0;
            PH.clicks = [];
            toast('The sheet size changed. Measure the bends again.');
          }
          if (phH()) PH.err = '';
          else {
            PH.err = DEGENERATE_CORNERS_MSG;
            toast(PH.err);
          }
          phDraw();
          phStepText();
        };
        $('#phSheet').onchange = (e) => {
          const v = e.target.value;
          if (v !== 'custom') {
            const [w, hh] = v.split('x');
            $('#phW').value = w;
            $('#phH').value = hh;
          }
          updateSheet();
        };
        $('#phW').onchange = updateSheet;
        $('#phH').onchange = updateSheet;
        $('#phUndo').onclick = () => {
          if (!PH) return;
          PH.err = '';
          if (PH.clicks.length) PH.clicks.pop();
          else if (PH.k > 0 && PH.corners.length === 4) {
            PH.k--;
            delete PH.res[PH.list[PH.k].pt];
          } else if (PH.corners.length) {
            PH.corners.pop();
            PH.H = null;
          }
          phDraw();
          phStepText();
        };
        $('#phSkip').onclick = () => {
          if (!PH || PH.corners.length < 4 || !PH.H) return;
          PH.err = '';
          PH.clicks = [];
          if (PH.k < PH.list.length) PH.k++;
          phDraw();
          phStepText();
        };
        $('#phDone').onclick = () => {
          if (!PH) return;
          let n = 0;
          for (const pt in PH.res) {
            saveAngle(pt, +PH.res[pt].toFixed(1));
            n++;
          }
          $('#mInside').checked = false;
          phClose();
          renderMeasure();
          $('#mMsg').textContent =
            `${n} angle${n > 1 ? 's' : ''} from the photo. Check them, then Apply corrections.`;
        };
        const cv = $('#phCv');
        cv.addEventListener('pointerdown', (e) => {
          if (!PH || !PH.img) return;
          const r = cv.getBoundingClientRect(),
            x = (e.clientX - r.left - PH.ox) / PH.sc,
            y = (e.clientY - r.top - PH.oy) / PH.sc;
          if (PH.corners.length < 4) {
            PH.corners.push([x, y]);
            PH.err = '';
            if (PH.corners.length === 4 && !phH()) {
              PH.err = DEGENERATE_CORNERS_MSG;
              toast(PH.err);
            }
          } else if (!PH.H) {
            if (!phH()) {
              PH.err = DEGENERATE_CORNERS_MSG;
              toast(PH.err);
            }
          } else if (PH.k < PH.list.length) {
            PH.clicks.push([x, y]);
            PH.err = '';
            if (PH.clicks.length === 3) {
              if (phAngle()) PH.k++;
              PH.clicks = [];
            }
          }
          phDraw();
          phStepText();
        });
        if (typeof ResizeObserver !== 'undefined') {
          new ResizeObserver(() => {
            if (PH) phDraw();
          }).observe(cv);
        }
      }
      if (openTimer) {
        clearTimeout(openTimer);
        openTimer = null;
      }
      loadSeq++;
      revokeUrl();
      const inp = $('#phFile');
      if (inp) inp.value = '';
      if (!PH) prevFocus = document.activeElement;
      const session = {
        img: null,
        corners: [],
        clicks: [],
        k: 0,
        res: {},
        list: bendGroups.slice(),
        H: null,
        err: '',
      };
      PH = session;
      ov.hidden = false;
      const closeBtn = $('#phClose');
      if (closeBtn && typeof closeBtn.focus === 'function') closeBtn.focus();
      phDraw();
      phStepText();
      openTimer = setTimeout(() => {
        openTimer = null;
        if (PH === session && !ov.hidden) {
          const fileInput = $('#phFile');
          if (fileInput) fileInput.click();
        }
      }, 50);
    }

    function phH() {
      if (!PH || PH.corners.length < 4) {
        if (PH) PH.H = null;
        return false;
      }
      const W = +$('#phW').value,
        Hh = +$('#phH').value;
      PH.H = sheetHomography(PH.corners, W, Hh);
      return !!PH.H;
    }

    function phAngle() {
      if (!PH) return false;
      if (!PH.H && !phH()) {
        PH.err = DEGENERATE_CORNERS_MSG;
        toast(PH.err);
        return false;
      }
      const ang = measureAngle(PH.H, PH.clicks);
      if (ang === null) {
        PH.err =
          'Could not measure that bend — click three separate points on the leg before, the corner, and the leg after.';
        toast(PH.err);
        return false;
      }
      PH.err = '';
      PH.res[PH.list[PH.k].pt] = ang;
      return true;
    }

    function phStepText() {
      const e = $('#phStep');
      if (!e || !PH) return;
      const done = Object.keys(PH.res).length;
      $('#phDone').disabled = !done;
      if (PH.err) {
        e.textContent = PH.err;
        return;
      }
      if (!PH.img) {
        e.textContent =
          'Lay the part flat on a sheet of paper, photograph it from above with the whole sheet in view, and choose the photo.';
        return;
      }
      if (PH.corners.length < 4) {
        e.textContent = `Click the sheet's corners: ${['top left', 'top right', 'bottom right', 'bottom left'][PH.corners.length]} (${PH.corners.length + 1} of 4). Corners in this order give the perspective correction.`;
        return;
      }
      if (!PH.H) {
        e.textContent = DEGENERATE_CORNERS_MSG;
        return;
      }
      if (PH.k >= PH.list.length) {
        e.textContent = `Done: ${done} of ${PH.list.length} bends measured. Use the angles, or Undo to redo one.`;
        return;
      }
      const g = PH.list[PH.k];
      e.textContent =
        `Bend ${g.dn} (point ${g.pt}, drawn ${fx(g.theta, 1)}°): click a point on the leg before it, then the corner, then a point on the leg after it (${PH.clicks.length + 1} of 3). Skip bends that don't lie flat on the sheet.` +
        (done ? ` · ${done} measured` : '');
    }

    function phDraw() {
      const cv = $('#phC'),
        box = $('#phCv');
      if (!cv || !PH) return;
      const r = box.getBoundingClientRect(),
        dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
      cv.width = r.width * dpr;
      cv.height = r.height * dpr;
      const x = cv.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.clearRect(0, 0, r.width, r.height);
      if (!PH.img || !PH.img.width || !PH.img.height) return;
      const sc = Math.min(r.width / PH.img.width, r.height / PH.img.height);
      PH.sc = sc;
      PH.ox = (r.width - PH.img.width * sc) / 2;
      PH.oy = (r.height - PH.img.height * sc) / 2;
      x.drawImage(PH.img, PH.ox, PH.oy, PH.img.width * sc, PH.img.height * sc);
      const T = (p) => [PH.ox + p[0] * sc, PH.oy + p[1] * sc],
        dot = (p, c, rr = 5) => {
          const [a, b] = T(p);
          x.beginPath();
          x.arc(a, b, rr, 0, 7);
          x.fillStyle = c;
          x.fill();
          x.lineWidth = 2;
          x.strokeStyle = '#fff';
          x.stroke();
        };
      if (PH.corners.length) {
        const col = PH.corners.length === 4 && !PH.H ? '#d64545' : '#2f6fe0';
        x.beginPath();
        PH.corners.forEach((p, i) => {
          const [a, b] = T(p);
          i ? x.lineTo(a, b) : x.moveTo(a, b);
        });
        if (PH.corners.length === 4) x.closePath();
        x.strokeStyle = col;
        x.lineWidth = 2;
        x.stroke();
        PH.corners.forEach((p) => dot(p, col));
      }
      if (PH.clicks.length) {
        x.beginPath();
        PH.clicks.forEach((p, i) => {
          const [a, b] = T(p);
          i ? x.lineTo(a, b) : x.moveTo(a, b);
        });
        x.strokeStyle = '#2f63d8';
        x.lineWidth = 2;
        x.stroke();
        PH.clicks.forEach((p) => dot(p, '#2f63d8'));
      }
    }

    return phOpen;
  }

  WBProgramPhoto.homography = homography;
  WBProgramPhoto.hApply = hApply;
  WBProgramPhoto.sheetHomography = sheetHomography;
  WBProgramPhoto.measureAngle = measureAngle;

  if (typeof module !== 'undefined' && module.exports) module.exports = WBProgramPhoto;
  else root.WBProgramPhoto = WBProgramPhoto;
})(typeof window !== 'undefined' ? window : globalThis);
