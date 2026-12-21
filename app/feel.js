/* Wire Bender: consistent switches and a quicker feel.
   - two-way <select>s become sliding pills (the select stays as the source of truth, hidden)
   - on/off buttons marked .tgl get a small sliding switch
   - WBBusy: a thin progress bar at the top while anything simulates
   - the active-step underline glides between workspaces */
(function () {
  'use strict';
  /* ---------- two-way choices: <select> with exactly two options -> sliding pill ---------- */
  const short = (t) => {
    const s = String(t)
      .split(/:|\(| — |, /)[0]
      .trim();
    return s || t;
  };
  function sync(sel) {
    const g = sel._seg2;
    if (!g) return;
    const i = sel.selectedIndex;
    g.classList.toggle('r', i === 1);
    g.querySelectorAll('.seg2b').forEach((b, k) => {
      b.classList.toggle('on', k === i);
      b.setAttribute('aria-checked', k === i);
    });
    g.classList.toggle('dis', !!sel.disabled);
    g.querySelectorAll('.seg2b').forEach((b) => (b.disabled = !!sel.disabled));
  }
  function seg2ify(sel) {
    if (
      sel._seg2 ||
      sel.multiple ||
      sel.options.length !== 2 ||
      sel.closest('table,.noseg2,#cConn') ||
      sel.classList.contains('noseg2')
    )
      return;
    const g = document.createElement('div');
    g.className = 'seg2 sel2';
    g.setAttribute('role', 'radiogroup');
    const lab = sel.closest('label');
    if (lab)
      g.setAttribute('aria-label', ((lab.firstChild && lab.firstChild.textContent) || '').trim());
    g.innerHTML =
      '<span class="seg2k" aria-hidden="true"></span>' +
      [...sel.options]
        .map(
          (o, k) =>
            `<button type="button" class="seg2b" role="radio" data-k="${k}" title="${o.textContent.replace(/"/g, '&quot;')}">${short(o.textContent).replace(/</g, '&lt;')}</button>`,
        )
        .join('');
    sel.after(g);
    sel.classList.add('sel2src');
    sel._seg2 = g;
    g.addEventListener('click', (e) => {
      const b = e.target.closest('.seg2b');
      if (!b || sel.disabled) return;
      e.preventDefault();
      const k = +b.dataset.k;
      if (sel.selectedIndex !== k) {
        sel.selectedIndex = k;
        sel.dispatchEvent(new Event('input', { bubbles: true }));
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      sync(sel);
    });
    g.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const k = e.key === 'ArrowRight' ? 1 : 0;
        g.querySelectorAll('.seg2b')[k].click();
        g.querySelectorAll('.seg2b')[k].focus();
      }
    });
    /* code that sets .value / .selectedIndex keeps the pill in step */
    for (const pn of ['value', 'selectedIndex']) {
      const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, pn);
      Object.defineProperty(sel, pn, {
        configurable: true,
        get() {
          return d.get.call(this);
        },
        set(v) {
          d.set.call(this, v);
          sync(this);
        },
      });
    }
    if (!sel._obs) {
      sel._obs = 1;
      sel.addEventListener('change', () => sync(sel));
      new MutationObserver(() => sync(sel)).observe(sel, {
        attributes: true,
        attributeFilter: ['disabled'],
      });
      /* options rebuilt by code: redo the pill, or give the select back if it no longer has two */
      new MutationObserver(() => {
        unseg(sel);
        seg2ify(sel);
      }).observe(sel, { childList: true });
    }
    sync(sel);
  }
  function unseg(sel) {
    const g = sel._seg2;
    if (!g) return;
    g.remove();
    sel._seg2 = null;
    sel.classList.remove('sel2src');
    delete sel.value;
    delete sel.selectedIndex;
  }
  /* ---------- on/off buttons (.tgl) get a sliding switch ---------- */
  function tglify(b) {
    if (b._tgl) return;
    b._tgl = 1;
    const s = document.createElement('span');
    s.className = 'swi';
    s.setAttribute('aria-hidden', 'true');
    b.appendChild(s);
    const up = () => b.setAttribute('aria-pressed', b.classList.contains('on'));
    up();
    new MutationObserver(up).observe(b, { attributes: true, attributeFilter: ['class'] });
  }
  const TGL = ['#pGhost', '#mBoxes'];
  function scan(root) {
    (root.querySelectorAll ? root : document).querySelectorAll('select').forEach(seg2ify);
    TGL.forEach((q) => {
      const b = document.querySelector(q);
      if (b) {
        b.classList.add('tgl');
        tglify(b);
      }
    });
  }
  let t = null;
  new MutationObserver(() => {
    clearTimeout(t);
    t = setTimeout(() => scan(document), 60);
  }).observe(document.documentElement, { childList: true, subtree: true });
  // index.html loads every script with defer, so this runs before DOMContentLoaded (readyState is already
  // 'interactive' then, so it cannot tell us that)
  document.addEventListener('DOMContentLoaded', () => scan(document));
  setTimeout(() => scan(document), 800);

  /* ---------- WBBusy: thin bar at the top while anything simulates (a % where known, otherwise moving) ---------- */
  const bar = document.createElement('div');
  bar.className = 'wbbusy';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', 'Working');
  bar.hidden = true;
  bar.innerHTML = '<i></i>';
  /* inside the page header, so the bar sits in a landmark like everything else */
  const add = () => {
    const host = document.querySelector('header.top') || document.body;
    if (host) host.appendChild(bar);
  };
  if (document.body) add();
  else document.addEventListener('DOMContentLoaded', add);
  const K = new Map();
  let hideT = null;
  function draw() {
    if (!K.size) {
      bar.classList.add('done');
      clearTimeout(hideT);
      hideT = setTimeout(() => {
        if (!K.size) {
          bar.hidden = true;
          bar.classList.remove('done', 'ind');
        }
      }, 350);
      return;
    }
    clearTimeout(hideT);
    bar.hidden = false;
    bar.classList.remove('done');
    const v = [...K.values()],
      known = v.filter((x) => x != null);
    if (known.length === v.length) {
      const f = Math.min(...known);
      bar.classList.remove('ind');
      bar.firstChild.style.width = Math.max(3, Math.round(f * 100)) + '%';
      bar.setAttribute('aria-valuenow', Math.round(f * 100));
    } else {
      bar.classList.add('ind');
      bar.firstChild.style.width = '';
      bar.removeAttribute('aria-valuenow');
    }
  }
  window.WBBusy = {
    set(k, f) {
      K.set(k, f == null || !isFinite(f) ? null : Math.max(0, Math.min(1, f)));
      draw();
    },
    clear(k) {
      if (K.delete(k)) draw();
    },
    keys: () => [...K.keys()],
  };
})();

/* the active-step underline glides between Design, Program and Control (styles: nav.steps .stepmark) */
(function () {
  'use strict';
  const nav = document.querySelector('nav.steps');
  if (!nav || !window.ResizeObserver) return;
  const m = document.createElement('i');
  m.className = 'stepmark';
  m.setAttribute('aria-hidden', 'true');
  nav.appendChild(m);
  const phone = matchMedia('(max-width: 760px)');
  function place() {
    const on = nav.querySelector('.step.on');
    if (!on || !on.offsetWidth) {
      m.hidden = true;
      return;
    }
    m.hidden = false;
    m.style.width = on.offsetWidth + 'px';
    m.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop + (phone.matches ? 0 : on.offsetHeight - 3)}px)`;
  }
  new MutationObserver(place).observe(nav, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class'],
  });
  // the marker glides when the step changes, and jumps when the window is resized or the steps change size (the web
  // font arriving after the first frame, a translated label)
  const jump = () => {
    m.style.transition = 'none';
    place();
    requestAnimationFrame(() => requestAnimationFrame(() => (m.style.transition = '')));
  };
  const sizes = new ResizeObserver(jump);
  sizes.observe(nav);
  nav.querySelectorAll('.step').forEach((s) => sizes.observe(s));
  if (document.fonts) document.fonts.addEventListener('loadingdone', jump);
  m.style.transition = 'none';
  place();
  nav.classList.add('glide');
  requestAnimationFrame(() => requestAnimationFrame(() => (m.style.transition = '')));
})();
