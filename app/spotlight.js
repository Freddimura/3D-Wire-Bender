/* A read-only preview of the three workspaces, hosted in a native modal dialog. */
(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const preference = 'wirecam.firstRunTour';
  const steps = [
    {
      workspace: 'design',
      targets: ['#bEx', '[data-frm="shapes"]'],
      title: '1 / 3 · Design',
      text: 'Use File to create, open or import a part. For a quick start, open Shapes → Examples and choose L bracket.',
    },
    {
      workspace: 'program',
      targets: ['#pMore', '#pChip'],
      title: '2 / 3 · Program',
      text: 'Program simulates your part. In Plan, choose More actions → Simulate again to rerun it. Review Bends for the bend order and Closest approach for small gaps or contact.',
      chipText:
        'The status chip shows simulation progress and results. In compact view, scroll below the preview to Plan → More actions to rerun. Check Bends for the bend order and Closest approach for small gaps or contact.',
    },
    {
      workspace: 'control',
      targets: ['#hSim'],
      title: '3 / 3 · Control',
      text: 'Control takes your reviewed plan from simulation to running a job. Choose Try the simulator to practise the workflow without a machine.',
    },
  ];
  const dialog = $('#firstRunTour');
  const card = $('#firstRunTourCard');
  const ring = $('#firstRunTourRing');
  const heading = $('#firstRunTourTitle');
  const description = $('#firstRunTourText');
  const skip = $('#firstRunSkip');
  const back = $('#firstRunBack');
  const next = $('#firstRunNext');
  const t = (label) => window.WBI18N?.t(label) || label;
  let index = 0;
  let returnWorkspace;
  let returnFocus;

  function preview(workspace) {
    window.dispatchEvent(new CustomEvent('wb:preview-workspace', { detail: workspace }));
  }

  const pointer = $('#firstRunTourArrow');
  const gap = 12;

  /** Where the card goes: below or above the target and the whole toolbar it sits in, so it never covers the tools it
   * describes. The pointer runs from the card's edge to the target.
   * @param {DOMRect | undefined} target
   * @param {DOMRect | undefined} toolbar
   * @param {{width: number, height: number}} size
   * @param {{width: number, height: number}} view
   */
  function cardSpot(target, toolbar, size, view) {
    const fit = (left, top) => ({
      left: Math.max(gap, Math.min(left, view.width - size.width - gap)),
      top: Math.max(gap, Math.min(top, view.height - size.height - gap)),
    });
    if (!target)
      return { ...fit((view.width - size.width) / 2, (view.height - size.height) / 2), side: '' };
    const top = Math.min(target.top, toolbar ? toolbar.top : Infinity);
    const bottom = Math.max(target.bottom, toolbar ? toolbar.bottom : -Infinity);
    const below = bottom + gap + size.height + gap <= view.height;
    const above = !below && top - gap - size.height >= gap;
    const spot = fit(
      target.left,
      below ? bottom + gap : above ? top - gap - size.height : target.bottom + gap,
    );
    return { ...spot, side: below ? 'below' : above ? 'above' : '' };
  }

  function point(target, spot, size) {
    pointer.hidden = !target || !spot.side;
    if (pointer.hidden) return;
    const x = Math.max(
      spot.left + 16,
      Math.min(target.left + target.width / 2, spot.left + size.width - 16),
    );
    const from = spot.side === 'below' ? target.bottom + 4 : spot.top + size.height;
    const to = spot.side === 'below' ? spot.top : target.top - 4;
    pointer.classList.toggle('up', spot.side === 'below');
    Object.assign(pointer.style, {
      left: x + 'px',
      top: from + 'px',
      height: Math.max(0, to - from) + 'px',
    });
  }

  function place() {
    if (!dialog.open) return;
    const step = steps[index];
    let rect;
    let toolbar;
    let copy = step.text;
    for (const selector of step.targets) {
      const element = $(selector);
      if (!element?.checkVisibility({ visibilityProperty: true })) continue;
      const area = element.getBoundingClientRect();
      if (
        !area.width ||
        !area.height ||
        area.left < 0 ||
        area.top < 0 ||
        area.right > innerWidth ||
        area.bottom > innerHeight
      )
        continue;
      rect = area;
      toolbar = element.closest('[role="toolbar"]')?.getBoundingClientRect();
      if (selector === '#pChip') copy = step.chipText;
      break;
    }
    const localized = t(copy);
    if (description.textContent !== localized) description.textContent = localized;
    ring.hidden = !rect;
    if (rect) {
      Object.assign(ring.style, {
        left: Math.max(0, rect.left - 4) + 'px',
        top: Math.max(0, rect.top - 4) + 'px',
        right: Math.max(0, innerWidth - rect.right - 4) + 'px',
        bottom: Math.max(0, innerHeight - rect.bottom - 4) + 'px',
      });
    }
    const size = { width: card.offsetWidth, height: card.offsetHeight };
    const spot = cardSpot(rect, toolbar, size, { width: innerWidth, height: innerHeight });
    card.style.left = spot.left + 'px';
    card.style.top = spot.top + 'px';
    point(rect, spot, size);
  }

  const observer = new ResizeObserver(place);

  function showStep() {
    const step = steps[index];
    preview(step.workspace);
    heading.textContent = t(step.title);
    back.disabled = index === 0;
    next.textContent = t(index === steps.length - 1 ? 'Finish' : 'Next');
    observer.disconnect();
    document
      .querySelectorAll(step.targets.join(','))
      .forEach((element) => observer.observe(element));
    place();
    // Read the new heading and instructions before the navigation buttons.
    heading.focus();
  }

  function start(focus) {
    if (dialog.open) return;
    const control = window.WBControl;
    if (control.connected || control.connecting) {
      if (focus) {
        focus.focus();
        window.WBMsg(t('Disconnect in Control, then choose Help → Replay getting started tour.'), {
          pop: true,
        });
      }
      return;
    }
    returnWorkspace = $('.steps .on').dataset.wsbtn;
    returnFocus = focus || document.activeElement;
    index = 0;
    dialog.showModal();
    showStep();
  }

  function dismiss() {
    try {
      localStorage.setItem(preference, 'dismissed');
    } catch (e) {
      /* storage blocked: still close the dialog */
    }
    observer.disconnect();
    preview(returnWorkspace);
    dialog.close();
    if (returnFocus !== document.body && returnFocus?.checkVisibility()) returnFocus.focus();
    else $(`[data-wsbtn="${returnWorkspace}"]`).focus();
  }

  skip.onclick = dismiss;
  back.onclick = () => {
    index--;
    showStep();
  };
  next.onclick = () => {
    if (index === steps.length - 1) dismiss();
    else {
      index++;
      showStep();
    }
  };
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dismiss();
  });
  window.addEventListener('resize', place);
  // A workspace slides in when it is shown: place the ring again once the target has settled.
  document.addEventListener('animationend', place, true);
  document.addEventListener('transitionend', place, true);
  window.addEventListener(
    'keydown',
    (event) => {
      if (!dialog.open) return;
      // Keep application shortcuts from acting behind the modal.
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        dismiss();
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        const buttons = [skip, back, next].filter((button) => !button.disabled);
        const current = buttons.indexOf(document.activeElement);
        const offset = event.shiftKey ? -1 : 1;
        const destination =
          current < 0 && event.shiftKey
            ? buttons.length - 1
            : (current + offset + buttons.length) % buttons.length;
        buttons[destination].focus();
      }
    },
    true,
  );
  window.addEventListener('wb:first-run-tour', () => start($('#bHelp')));
  document.addEventListener('DOMContentLoaded', () => {
    // At this point all workspace scripts have initialized. A missing control
    // uses the centered card, so onboarding is still available.
    requestAnimationFrame(() => {
      let seen = false;
      try {
        seen = !!localStorage.getItem(preference);
      } catch (e) {
        /* storage blocked */
      }
      if (!seen && !dialog.open) start();
    });
  });
})();
