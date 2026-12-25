/* Wire Bender: bring-up wizard (Control › Bring-up checklist…). One guided path for the first power-on of a newly
   built machine: wiring checks, the safety inputs, the feed monitor, slow mode, the first setup, the wire sensor,
   the machine tests and the first bends. The steps, the automatic checks and the report are in bringup-core.js
   (WBBringup); this file watches the machine, draws the window and opens the existing tools.
   It moves nothing by itself: the only bytes it sends are the feed and rapid override bytes of slow mode, through
   WBControl.applyOverrides. Progress is kept in wirecam.bringup, so the bring-up can go on another day. */
(() => {
  'use strict';
  const { esc, LS } = window.WBU;
  const B = window.WBBringup;
  const KEY = 'wirecam.bringup';
  const POLL_MS = 300;
  const msg = (t, o) => (window.WBMsg ? WBMsg(t, o) : console.log(t));
  const $ = (s) => document.querySelector(s);

  let rec = B.cleanBringup(LS.get(KEY));
  let lastDrawn = '';
  let wasSlow = false;
  /* the step shown open: the one picked in the step list, else the current one (a new current step clears the pick) */
  let picked = null;
  let lastCurrent = null;
  let lastFocus = null;
  const save = () => LS.set(KEY, rec);

  /* ---------- what the machine shows now ---------- */
  function calBends() {
    const P = window.WBProgram && WBProgram.profile ? WBProgram.profile() : null;
    if (!P || !P.cal) return 0;
    return Object.values(P.cal).reduce(
      (n, c) => n + (c && Array.isArray(c.pts) ? c.pts.length : 0),
      0,
    );
  }
  function snapshot() {
    const ctl = window.WBControl && WBControl.status ? WBControl.status() : { connected: false };
    const feed = window.WBFeed && WBFeed.inputs ? WBFeed.inputs() : { connected: false };
    return {
      ...ctl,
      feed,
      feedVer: feed.ver,
      setupDate: window.WBSetup && WBSetup.savedAt ? WBSetup.savedAt() : 0,
      tests: window.WBTests ? WBTests.RES : null,
      calBends: calBends(),
    };
  }

  /* ---------- watching ---------- */
  function tick() {
    if (!rec.started) return;
    const snap = snapshot();
    const seen = B.observe(rec.seen, snap);
    let next = { ...rec, seen };
    for (const id of B.autoPasses(next, snap))
      next = B.setCheck(next, id, B.CHECK_STATES.PASS, Date.now(), true);
    if (JSON.stringify(next) !== JSON.stringify(rec)) {
      rec = next;
      save();
    }
    slowWatch(snap);
    render(snap);
  }
  /* slow mode was on and a reset or an alarm put the overrides back to 100 %: say so once */
  function slowWatch(snap) {
    const slow = !!snap.connected && B.isSlow(snap.ov, rec.pct);
    const wanted =
      rec.checks.slowOn && rec.checks.slowOn.s === B.CHECK_STATES.PASS && !B.stepView(rec).finished;
    if (wasSlow && !slow && wanted && snap.connected)
      msg(
        'Bring-up: slow mode is off (a reset or an alarm puts the overrides back to 100 %). Apply it again in the bring-up checklist.',
        { pop: 1 },
      );
    wasSlow = slow;
  }

  /* ---------- drawing ---------- */
  const PILL = {
    done: ['ok', 'Done'],
    failed: ['err', 'Failed'],
    skipped: ['warn', 'Skipped'],
    open: ['mute', 'Open'],
  };
  const CHECK_PILL = { pass: ['ok', 'Pass'], fail: ['err', 'Fail'], skip: ['warn', 'Skipped'] };
  function checkRow(c, locked) {
    const dis = locked ? ' disabled' : '';
    const pill = CHECK_PILL[c.state];
    const status = pill
      ? `<span class="pill ${pill[0]}">${pill[1]}</span>`
      : `<span class="pill mute">${c.auto ? 'Watching…' : 'To do'}</span>`;
    const buttons = c.state
      ? `<button class="btn sm" data-bu-clear="${c.id}"${dis}>Undo</button>`
      : `${c.auto ? '' : `<button class="btn sm" data-bu-pass="${c.id}"${dis}>Pass</button>`}<button class="btn sm" data-bu-fail="${c.id}"${dis}>Fail</button><button class="btn sm" data-bu-skip="${c.id}"${dis}>Skip</button>`;
    return `<div class="mtrow burow">${status}<span class="butext">${esc(c.text)}${c.auto ? ' <small class="hint">(the app ticks this when it sees it)</small>' : ''}</span><span class="row">${buttons}</span></div>`;
  }
  const TOOL_LABEL = {
    setup: 'Open the first setup…',
    tests: 'Open the machine tests…',
    calibrate: 'Open the calibration…',
  };
  function stepBlock(view, step, isCurrent) {
    const def = B.STEPS.find((s) => s.id === step.id);
    const pill = PILL[step.state];
    const dis = step.locked ? ' disabled' : '';
    const tool = def.tool
      ? `<button class="btn pri" data-bu-tool="${def.tool}"${dis}>${TOOL_LABEL[def.tool]}</button>`
      : '';
    const slow = step.id === 'slow' ? slowControls() : '';
    return `<details class="bustep" data-bu-step="${step.id}"${isCurrent || step.state === 'failed' ? ' open' : ''}><summary><span class="pill ${pill[0]}">${pill[1]}</span> <b>${esc(def.title)}</b></summary>
      ${step.locked ? '<p class="hint">Finish or skip the steps above first.</p>' : ''}
      <p class="hint">${esc(def.intro)}</p>${slow}
      ${step.checks.map((c) => checkRow(c, step.locked)).join('')}
      <details class="bufix"${step.state === 'failed' ? ' open' : ''}><summary>If something is wrong</summary><ul>${def.fixes.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></details>
      <label class="f">Note for the report<input class="ti" data-bu-note="${step.id}" value="${esc(rec.notes[step.id] || '')}"${dis}></label>
      <div class="row">${tool}<button class="btn" data-bu-skipstep="${step.id}"${dis}>Skip this step</button><button class="btn" data-bu-redo="${step.id}"${dis}>Do this step again</button></div></details>`;
  }
  function slowControls() {
    return `<div class="mtrow"><label class="f">Speed for the first moves (%)<input class="ti" id="buPct" type="number" min="${B.SLOW_MIN_PCT}" max="${B.SLOW_MAX_PCT}" step="5" value="${rec.pct}"></label><button class="btn pri" id="buSlow">Apply slow mode</button><button class="btn" id="buFull">Back to full speed</button><span class="hint" id="buOv"></span></div>`;
  }
  function overrideText(snap) {
    if (!snap.connected) return 'Not connected.';
    const ov = snap.ov || [];
    const slow = B.isSlow(ov, rec.pct);
    return `Feed ${ov[0]} % · Rapid ${ov[1]} %${slow ? ' (slow mode on)' : ''}`;
  }
  function railItem(step, n, focus) {
    const def = B.STEPS.find((s) => s.id === step.id);
    const on = step.id === focus;
    return `<button class="burl ${step.state}${on ? ' on' : ''}" data-bu-go="${step.id}"${on ? ' aria-current="step"' : ''}><span class="bun">${n}</span><span class="but">${esc(def.title)}</span><span class="vh">, ${PILL[step.state][1]}</span></button>`;
  }
  function render(snap) {
    const ov = $('#buOv0');
    if (!ov || ov.hidden) return;
    const view = B.stepView(rec);
    if (view.current !== lastCurrent) {
      lastCurrent = view.current;
      picked = null;
    }
    const focus = picked || view.current;
    const key = JSON.stringify([rec, snap.connected, focus]);
    /* don't redraw under a field being typed in; the tick after it loses focus does it */
    const typing = document.activeElement && document.activeElement.matches('#buOv0 input');
    if (key !== lastDrawn && !typing) {
      lastDrawn = key;
      $('#buRail').innerHTML = view.steps.map((s, i) => railItem(s, i + 1, focus)).join('');
      $('#buSteps').innerHTML = view.steps.map((s) => stepBlock(view, s, s.id === focus)).join('');
      if (focus !== lastFocus) {
        lastFocus = focus;
        const shown = $(`#buSteps [data-bu-step="${focus}"]`);
        if (shown) shown.scrollIntoView({ block: 'start' });
      }
      $('#buSum').textContent = view.finished
        ? `All ${view.total} steps finished (${view.skipped} skipped, so not verified). Save the report.`
        : `${view.done} of ${view.total} steps done${view.failed ? `, ${view.failed} failed` : ''}${view.skipped ? `, ${view.skipped} skipped` : ''}.`;
    }
    const o = $('#buOv');
    if (o) o.textContent = overrideText(snap);
    const slowOff =
      rec.checks.slowOn &&
      rec.checks.slowOn.s === B.CHECK_STATES.PASS &&
      snap.connected &&
      !B.isSlow(snap.ov, rec.pct);
    $('#buWarn').hidden = !(slowOff && !view.finished);
  }

  /* ---------- actions ---------- */
  function applySlow(pct) {
    if (!(
      window.WBControl &&
      WBControl.applyOverrides &&
      WBControl.applyOverrides(B.slowOverrides(pct))
    ))
      msg('Connect to the board first, then apply slow mode.', { pop: 1 });
  }
  function openTool(tool) {
    if (tool === 'setup' && window.WBSetup) return WBSetup.open();
    if (tool === 'tests' && window.WBTests) return WBTests.open();
    if (tool === 'calibrate') {
      close();
      const tab = document.querySelector('[data-wsbtn="program"]');
      if (tab) tab.click();
      const b = document.getElementById('pCalOpen');
      if (b) b.click();
      else
        msg(
          'Open Program › Tooling and press Calibrate… (load a part with the wire you bend first).',
          { pop: 1 },
        );
    }
  }
  const ACTIONS = {
    buPass: (id) => B.setCheck(rec, id, B.CHECK_STATES.PASS, Date.now()),
    buFail: (id) => B.setCheck(rec, id, B.CHECK_STATES.FAIL, Date.now()),
    buSkip: (id) => B.setCheck(rec, id, B.CHECK_STATES.SKIP, Date.now()),
    buClear: (id) => B.setCheck(rec, id, null),
    buSkipstep: (id) => B.skipStep(rec, id, Date.now()),
    buRedo: (id) => B.redoStep(rec, id),
  };
  function click(e) {
    const t = e.target.closest('button');
    if (!t || t.disabled) return;
    for (const k of Object.keys(ACTIONS))
      if (t.dataset[k]) {
        rec = ACTIONS[k](t.dataset[k]);
        save();
        return tick();
      }
    if (t.dataset.buGo) {
      picked = t.dataset.buGo;
      return tick();
    }
    if (t.dataset.buTool) return openTool(t.dataset.buTool);
    if (t.id === 'buX') return close();
    if (t.id === 'buSlow') return applySlow(rec.pct);
    if (t.id === 'buFull')
      return (
        window.WBControl && WBControl.applyOverrides([B.OVERRIDE.FEED_RESET, B.OVERRIDE.RAPID_100])
      );
    if (t.id === 'buSave') return saveReport();
    if (t.id === 'buNew') return startOver();
  }
  function change(e) {
    const t = e.target;
    if (t.id === 'buPct') {
      rec = { ...rec, pct: B.clampPct(t.value) };
      t.value = String(rec.pct);
    } else if (t.dataset && t.dataset.buNote)
      rec = { ...rec, notes: { ...rec.notes, [t.dataset.buNote]: String(t.value).slice(0, 500) } };
    else return;
    save();
    /* the step list is drawn again with the new value, but not under a click on its way to a button */
    WBU.redraw($('#buSteps'), tick);
  }
  async function saveReport() {
    const now = Date.now();
    const txt = B.buildReport(rec, snapshot(), now);
    const d = new Date(now);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (window.WBSaveFile) await WBSaveFile(`bring-up-report-${day}.md`, txt);
  }
  async function startOver() {
    const ok = window.WBAsk
      ? await WBAsk({
          title: 'Start the bring-up over?',
          text: 'Every tick and note of this bring-up is cleared. Save the report first if you want to keep it.',
          ok: 'Start over',
        })
      : true;
    if (!ok) return;
    rec = { ...B.fresh(Date.now()), pct: rec.pct };
    save();
    tick();
  }

  /* ---------- window: a panel on the right, below the header, so Control stays in view beside it ---------- */
  function fit() {
    const ov = $('#buOv0');
    if (!ov || ov.hidden) return;
    const head = $('header.top');
    const foot = $('#sbar');
    ov.style.top = (head ? head.getBoundingClientRect().bottom : 0) + 'px';
    ov.style.bottom =
      (foot ? Math.max(0, innerHeight - foot.getBoundingClientRect().top) : 0) + 'px';
  }
  function open() {
    let ov = $('#buOv0');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'buOv0';
      ov.className = 'budrawer';
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-modal', 'false');
      ov.setAttribute('aria-labelledby', 'buT');
      ov.innerHTML = `<div class="mhead"><h3 id="buT">Machine bring-up</h3><button class="btn" id="buX">Close</button></div>
        <p class="hint" id="buSum"></p>
        <div class="alarmbox" id="buWarn" hidden>Slow mode is off. A reset or an alarm puts the overrides back to 100 %. Apply slow mode again (step "Slow mode") before the next move.</div>
        <div class="bubody"><nav class="burail" id="buRail" aria-label="Bring-up steps"></nav>
        <div class="bumain" id="buMain"><p class="hint">For the first power-on of a new machine. Work through the steps in order, with a hand near the E-stop. The app ticks what it can see by itself; you tick the rest. A failed step stays open until you do it again or skip it; skipped checks go in the report as not verified.</p>
        <div id="buSteps"></div></div></div>
        <div class="row bufoot"><button class="btn pri" id="buSave">Save report…</button><button class="btn" id="buNew">Start over</button></div>`;
      document.body.appendChild(ov);
      ov.addEventListener('click', click);
      ov.addEventListener('change', change);
      window.addEventListener('resize', fit);
    }
    if (!rec.started) {
      rec = { ...rec, started: Date.now() };
      save();
    }
    ov.hidden = false;
    fit();
    lastDrawn = '';
    lastFocus = null;
    tick();
    $('#buT').setAttribute('tabindex', '-1');
    $('#buT').focus();
  }
  function close() {
    const ov = $('#buOv0');
    if (ov) ov.hidden = true;
  }
  setInterval(tick, POLL_MS);

  window.WBBringupUI = { open };
  /* a button beside the first setup in Control */
  const boot = () => {
    const anchor = $('#cSetup');
    if (!anchor) {
      setTimeout(boot, 300);
      return;
    }
    if ($('#cBringup')) return;
    const b = document.createElement('button');
    b.className = 'btn';
    b.id = 'cBringup';
    b.textContent = 'Bring-up checklist…';
    b.title =
      'First power-on of a new machine: wiring, safety inputs, slow first moves, setup, tests and the first bends';
    anchor.parentNode.insertBefore(b, anchor.nextSibling);
    b.onclick = open;
  };
  boot();
})();
