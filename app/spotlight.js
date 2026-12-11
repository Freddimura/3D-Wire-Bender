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
      chipText: 'The status chip shows simulation progress and results. In compact view, scroll below the preview to Plan → More actions to rerun. Check Bends for the bend order and Closest approach for small gaps or contact.',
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

  function place() {
    if (!dialog.open) return;
    const step = steps[index];
    let rect;
    let copy = step.text;
    for (const selector of step.targets) {
      const element = $(selector);
      if (!element?.checkVisibility({ visibilityProperty: true })) continue;
      const area = element.getBoundingClientRect();
      if (!area.width || !area.height ||
        area.left < 0 || area.top < 0 || area.right > innerWidth || area.bottom > innerHeight) continue;
      rect = area;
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
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const left = rect ? rect.left : (innerWidth - width) / 2;
    const top = rect
      ? (rect.bottom + height + 24 <= innerHeight ? rect.bottom + 12 : rect.top - height - 12)
      : (innerHeight - height) / 2;
    card.style.left = Math.max(12, Math.min(left, innerWidth - width - 12)) + 'px';
    card.style.top = Math.max(12, Math.min(top, innerHeight - height - 12)) + 'px';
  }

  const observer = new ResizeObserver(place);

  function showStep() {
    const step = steps[index];
    preview(step.workspace);
    heading.textContent = t(step.title);
    back.disabled = index === 0;
    next.textContent = t(index === steps.length - 1 ? 'Finish' : 'Next');
    observer.disconnect();
    document.querySelectorAll(step.targets.join(',')).forEach((element) => observer.observe(element));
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
        window.WBMsg(t('Disconnect in Control, then choose Help → Replay getting started tour.'), { pop: true });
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
    localStorage.setItem(preference, 'dismissed');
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
  window.addEventListener('keydown', (event) => {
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
      const destination = current < 0 && event.shiftKey ? buttons.length - 1
        : (current + offset + buttons.length) % buttons.length;
      buttons[destination].focus();
    }
  }, true);
  window.addEventListener('wb:first-run-tour', () => start($('#bHelp')));
  document.addEventListener('DOMContentLoaded', () => {
    // At this point all workspace scripts have initialized. A missing control
    // uses the centered card, so onboarding is still available.
    requestAnimationFrame(() => {
      if (!localStorage.getItem(preference) && !dialog.open) start();
    });
  });
})();
