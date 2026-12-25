/* Wire Bender: shared interface pieces. Step bar (Design -> Program -> Control) with a live status per step,
   and tooltips: any element with data-tip shows its text in a floating box on hover, focus or tap. */
(() => {
  'use strict';
  /* first start (nothing stored yet): the interface takes the system's language, German or else English, and
     keeps it as if chosen. Settings › App › Language changes it; a profile with settings keeps what it has. */
  try {
    const fresh = !Object.keys(localStorage).some((key) => key.startsWith('wirecam.'));
    if (fresh && /^de\b/i.test(navigator.language || ''))
      localStorage.setItem('wirecam.app', JSON.stringify({ lang: 'de' }));
  } catch (e) {
    console.warn(`Language not taken from the system: ${e && e.message ? e.message : e}`);
  }
  let pointerDown = false;
  /* what waits for the mouse button (WBU.redraw); it runs after the click that belongs to the button */
  const afterPress = [];
  document.addEventListener('pointerdown', () => (pointerDown = true), true);
  function pressOver() {
    pointerDown = false;
    for (const run of afterPress.splice(0)) setTimeout(run, 0);
  }
  for (const end of ['pointerup', 'pointercancel']) document.addEventListener(end, pressOver, true);
  /* the keys whose last value could not be stored (WBU.LS.set) */
  const notSaved = new Set();
  const FIELDS = 'input,select,textarea,button';
  function redrawNow(box, draw) {
    const at = [...box.querySelectorAll(FIELDS)].indexOf(document.activeElement);
    draw();
    if (at < 0 || box.contains(document.activeElement)) return;
    const field = box.querySelectorAll(FIELDS)[at];
    if (!field) return;
    field.focus();
    if (field.select) field.select();
  }
  /* ---------- helpers shared by the workspace files (design, program, control, feed, mtest, setup) ---------- */
  window.WBU = {
    /* text that does not pass the page (a file, a notification, a name the app gives, the drawing sheet), in the
       interface language: the German of the tables with decimal commas, or the text as it is. With a place,
       only that place's rows count ("drawing: Front"), so a user's own words are never taken for the app's */
    say: (text, where) => (window.WBI18N ? window.WBI18N.say(text, where) : text),
    /* the day here as 2026-12-25 (toISOString gives the day in London) */
    day: (d = new Date()) =>
      [d.getFullYear(), d.getMonth() + 1, d.getDate()]
        .map((n) => String(n).padStart(2, '0'))
        .join('-'),
    /* text into HTML */
    esc: (s) =>
      String(s).replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
      ),
    /* JSON in localStorage; a missing or damaged value reads as null. A failed write returns false: the value is kept
       for this session only, and the user is told once for each key until that key can be saved again */
    LS: {
      get(k) {
        try {
          return JSON.parse(localStorage.getItem(k));
        } catch (e) {
          return null;
        }
      },
      set(k, v) {
        try {
          localStorage.setItem(k, JSON.stringify(v));
          notSaved.delete(k);
          return true;
        } catch (e) {
          console.warn(`Not saved: ${k} (${e && e.message ? e.message : e})`);
          if (!notSaved.has(k) && window.WBMsg)
            window.WBMsg(
              'The last change could not be saved: the storage of the app is full or blocked. It is lost when the app closes.',
              { pop: 1 },
            );
          notSaved.add(k);
          return false;
        }
      },
    },
    /* a number with trailing zeros dropped: fx(2.50) is "2.5", fx(-0.0001) is "0" */
    fx: (v, d = 2) => {
      let s = (+v).toFixed(d);
      if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
      return s === '-0' ? '0' : s;
    },
    clamp: (v, a, b) => Math.min(b, Math.max(a, v)),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    /* redraws a box after one of its own fields changed. A field reports its change while the user is already on
       the way to the next thing: the mouse button is down on it, or Tab moves the focus there. Redrawing at that
       moment takes it away, so the click or the focus is lost. So this waits until the button is up and the focus
       has moved, and gives the focus back to the same field afterwards */
    redraw(box, draw) {
      const now = () => redrawNow(box, draw);
      if (pointerDown) afterPress.push(now);
      else setTimeout(now, 0);
    },
    /* wire gauges the tooling covers: 0.5 to 5 mm in 0.25 mm steps */
    GAUGES: Array.from({ length: 19 }, (_, i) => +(0.5 + i * 0.25).toFixed(2)),
  };
  /* ---------- step bar status ---------- */
  const st = { design: { t: '', l: '' }, program: { t: '', l: '' }, control: { t: '', l: '' } };
  function render() {
    for (const k in st) {
      const e = document.querySelector(`[data-wsbtn="${k}"] .sst`);
      if (!e) continue;
      e.textContent = st[k].t;
      e.className = 'sst ' + (st[k].l || '');
      const b = e.closest('.step');
      if (b) {
        if (st[k].l) b.dataset.l = st[k].l;
        else delete b.dataset.l;
        b.title = st[k].t || '';
      }
    }
  }
  window.WBStatus = {
    set(ws, text, lvl) {
      if (!st[ws]) return;
      if (st[ws].t === text && st[ws].l === lvl) return;
      st[ws] = { t: text, l: lvl || '' };
      render();
    },
  };
  /* Expose current workspace step via aria-current="page" without altering control.js */
  function syncStepAria() {
    document.querySelectorAll('nav.steps [data-wsbtn]').forEach((b) => {
      if (b.classList.contains('on')) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
  }
  const stepsNav = document.querySelector('nav.steps');
  if (stepsNav) {
    new MutationObserver(syncStepAria).observe(stepsNav, {
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    syncStepAria();
  }
  /* ---------- one status line for routine messages; pop-ups only when there's something to do ---------- */
  const NEEDS =
    /could not|couldn.t|can.t |cannot|failed|error|not allowed|blocked|denied|refus|too large|lost|stopped/i;
  const sl = document.createElement('div');
  sl.id = 'sline';
  sl.innerHTML =
    '<button class="slb" type="button" aria-label="Recent messages" aria-expanded="false"><svg class="ic" aria-hidden="true"><use href="#i-info"/></svg><span class="slt" role="status" aria-live="polite"></span></button><div class="slh" hidden><div class="slhh">Recent messages</div><ol></ol></div>';
  (document.getElementById('sbar') || document.body).appendChild(sl);
  const hist = [];
  let slT = 0,
    popT = 0;
  /* bars and boxes a toast must not cover: Program's playback bar and closest-moment check, Design's Bends bar,
     an open in-page dialog */
  const TOAST_CLEAR = '.ptrans, .riskbar, #fbb, .srchov:not([hidden]) > .srchbox';
  const TOAST_BOTTOM = 44;
  const TOAST_TOP = 56;
  /**
   * The lowest spot (distance from the window's bottom) where a toast of this size, centred across the window, covers
   * none of the obstacles; the usual spot when there is none.
   * @param {{width: number, height: number}} size
   * @param {{width: number, height: number}} view
   * @param {{left: number, top: number, right: number, bottom: number}[]} obstacles
   */
  function toastSpot(size, view, obstacles) {
    const left = (view.width - size.width) / 2,
      right = left + size.width;
    const covers = (bottom) =>
      obstacles.some(
        (r) =>
          r.left < right &&
          r.right > left &&
          r.top < view.height - bottom &&
          r.bottom > view.height - bottom - size.height,
      );
    const spots = [TOAST_BOTTOM, ...obstacles.map((r) => view.height - r.top + 8)]
      .filter((b) => b >= TOAST_BOTTOM && view.height - b - size.height >= TOAST_TOP)
      .sort((a, b) => a - b);
    return spots.find((b) => !covers(b)) ?? TOAST_BOTTOM;
  }
  function placeToast(e) {
    const obstacles = [...document.querySelectorAll(TOAST_CLEAR)]
      .filter((el) => el.checkVisibility())
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width && r.height);
    const size = { width: e.offsetWidth, height: e.offsetHeight };
    const bottom = toastSpot(size, { width: innerWidth, height: innerHeight }, obstacles);
    e.style.bottom = bottom === TOAST_BOTTOM ? '' : bottom + 'px';
  }
  /* a bar or dialog that opens while a toast shows: move the toast off it */
  window.WBU.placeToast = () => {
    const e = document.getElementById('toast');
    if (e && !e.hidden) placeToast(e);
  };
  function pop(t, o) {
    const e = document.getElementById('toast');
    if (!e) return;
    e.textContent = t;
    if (o && o.label) {
      const b = document.createElement('button');
      b.className = 'ta';
      b.textContent = o.label;
      b.onclick = () => {
        e.hidden = true;
        o.fn();
      };
      e.appendChild(b);
    }
    e.hidden = false;
    placeToast(e);
    clearTimeout(popT);
    popT = setTimeout(() => (e.hidden = true), o && o.label ? 7000 : 4200);
  }
  /* quiet: the message also shows as a toast, so it only goes into the history (no second copy on screen or read aloud) */
  function line(t, quiet) {
    hist.unshift({ t, at: new Date() });
    if (hist.length > 15) hist.length = 15;
    if (!quiet) {
      sl.querySelector('.slt').textContent = t;
      sl.classList.add('on');
      clearTimeout(slT);
      slT = setTimeout(() => sl.classList.remove('on'), 6000);
    }
    sl.querySelector('ol').innerHTML = hist
      .map(
        (h) =>
          `<li><time>${h.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time> ${h.t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])}</li>`,
      )
      .join('');
  }
  window.WBMsg = (t, o) => {
    t = String(t || '');
    if (!t) return;
    if ((o && (o.label || o.pop)) || NEEDS.test(t)) {
      line(t, Boolean(document.getElementById('toast')));
      pop(t, o);
    } else line(t);
  };
  sl.querySelector('.slb').onclick = () => {
    const h = sl.querySelector('.slh'),
      b = sl.querySelector('.slb');
    if (!hist.length) return;
    h.hidden = !h.hidden;
    b.setAttribute('aria-expanded', String(!h.hidden));
  };
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!sl.contains(e.target)) {
        sl.querySelector('.slh').hidden = true;
        sl.querySelector('.slb').setAttribute('aria-expanded', 'false');
      }
    },
    true,
  );
  /* ---------- in-page questions (artifacts can't use alert/confirm/prompt) ---------- */
  window.WBAsk = (o) =>
    new Promise((res) => {
      o = Object.assign({ title: '', text: '', input: null, ok: 'OK', cancel: 'Cancel' }, o);
      let ov = document.getElementById('askOv');
      if (!ov) {
        ov = document.createElement('div');
        ov.id = 'askOv';
        ov.className = 'srchov';
        ov.setAttribute('role', 'dialog');
        ov.setAttribute('aria-modal', 'true');
        ov.setAttribute('aria-labelledby', 'askT');
        document.body.appendChild(ov);
      }
      const e = (s) =>
        String(s).replace(
          /[&<>"]/g,
          (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
        );
      ov.innerHTML = `<div class="srchbox" style="width:min(460px,calc(100vw - 32px))"><h3 id="askT">${e(o.title)}</h3><p style="white-space:pre-line">${e(o.text)}</p>${o.input != null ? `<input class="ti" id="askIn" inputmode="decimal" value="${e(o.input)}" style="width:100%">` : ''}
    <div class="srchbtn" style="gap:8px">${o.cancel ? `<button class="btn" id="askNo">${e(o.cancel)}</button>` : ''}<button class="btn pri" id="askOk">${e(o.ok)}</button></div></div>`;
      ov.hidden = false;
      const done = (v) => {
          ov.hidden = true;
          res(v);
        },
        inp = document.getElementById('askIn');
      (inp || document.getElementById('askOk')).focus();
      if (inp) inp.select();
      document.getElementById('askOk').onclick = () => done(o.input != null ? inp.value : true);
      const no = document.getElementById('askNo');
      if (no) no.onclick = () => done(o.input != null ? null : false);
      ov.onkeydown = (ev) => {
        /* Enter on the focused Cancel button presses Cancel (the button does that itself), not OK */
        if (ev.key === 'Enter' && ev.target !== no) {
          /* the key press ends here: a question that follows this one gets the focus at once, and the same press
             would answer it too, unread */
          ev.preventDefault();
          if (!ev.repeat) document.getElementById('askOk').click();
        }
        if (ev.key === 'Escape' && no) no.click();
      };
    });
  /* ---------- tooltips ---------- */
  const box = document.createElement('div');
  box.id = 'tipbox';
  box.setAttribute('role', 'tooltip');
  box.hidden = true;
  document.body.appendChild(box);
  let cur = null,
    hideT;
  function place(el) {
    const r = el.getBoundingClientRect(),
      w = Math.min(300, innerWidth - 16);
    box.style.maxWidth = w + 'px';
    box.hidden = false;
    const bw = box.offsetWidth,
      bh = box.offsetHeight;
    let x = r.left + r.width / 2 - bw / 2,
      y = r.bottom + 8;
    x = Math.max(8, Math.min(innerWidth - bw - 8, x));
    if (y + bh > innerHeight - 8) y = r.top - bh - 8;
    box.style.transform = `translate(${Math.round(x)}px,${Math.round(Math.max(8, y))}px)`;
  }
  function show(el) {
    clearTimeout(hideT);
    cur = el;
    box.textContent = el.dataset.tip;
    place(el);
  }
  function hide() {
    cur = null;
    box.hidden = true;
  }
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (t && t !== cur) show(t);
    else if (!t && cur && !(e.target.closest && e.target.closest('#tipbox'))) {
      clearTimeout(hideT);
      hideT = setTimeout(hide, 120);
    }
  });
  document.addEventListener('focusin', (e) => {
    const t = e.target.closest && e.target.closest('[data-tip]');
    if (t) show(t);
  });
  document.addEventListener('focusout', (e) => {
    if (cur && e.target === cur) hide();
  });
  document.addEventListener(
    'click',
    (e) => {
      const t = e.target.closest && e.target.closest('.tip[data-tip]');
      if (t) {
        e.preventDefault();
        if (cur === t) hide();
        else show(t);
      } else if (cur && !(e.target.closest && e.target.closest('[data-tip]'))) hide();
    },
    true,
  );
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && cur) hide();
  });
  addEventListener(
    'scroll',
    () => {
      if (cur) hide();
    },
    true,
  );
})();
