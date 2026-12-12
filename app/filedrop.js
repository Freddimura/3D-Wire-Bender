/* Wire Bender: window-wide drag-and-drop file opening with navigation prevention.
   Routes part files through Design's existing #imp pipeline and G-code files through
   WBControl.load() (preview only — never starts or streams to hardware). */
(() => {
  'use strict';

  const PART_EXTS = new Set(['step', 'stp', 'dxf', 'svg', 'lra', 'json', 'csv', 'xyz', 'txt']);
  // The same G-code types as Control's Open dialog (#jOpen), except .txt, which is a part table here
  const GCODE_EXTS = new Set(['nc', 'gcode', 'ngc', 'gc', 'g', 'cnc', 'tap']);
  const MAX_GCODE_BYTES = 20e6;

  const t = (key) =>
    window.WBI18N && typeof window.WBI18N.t === 'function' ? window.WBI18N.t(key) : key;

  function notify(message, opts) {
    if (typeof window.WBMsg === 'function') window.WBMsg(message, opts);
    else if (typeof window.WBToast === 'function') window.WBToast(message, opts);
  }

  function extensionOf(filename) {
    const match = String(filename || '').match(/\.([a-z0-9]+)$/i);
    return match ? match[1].toLowerCase() : '';
  }

  function activeWorkspace() {
    const active = document.querySelector('.steps .on');
    return active && active.dataset ? active.dataset.wsbtn : '';
  }

  function switchWorkspace(target) {
    if (activeWorkspace() === target) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        window.removeEventListener('hashchange', onHash);
        resolve();
      };
      const onHash = () => {
        if (activeWorkspace() === target) done();
      };
      window.addEventListener('hashchange', onHash);
      location.hash = target;
      setTimeout(done, 60);
    });
  }

  function hasFiles(ev) {
    const dt = ev && ev.dataTransfer;
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    if (!dt.types) return false;
    return Array.from(dt.types).includes('Files');
  }

  /* ---------- drop overlay ---------- */
  const overlay = document.createElement('div');
  overlay.id = 'fileDropOverlay';
  overlay.className = 'fdrop';
  overlay.hidden = true;
  overlay.setAttribute('aria-hidden', 'true');

  const card = document.createElement('div');
  card.className = 'fdrop-card';

  const iconWrap = document.createElement('div');
  iconWrap.className = 'fdrop-icon';
  iconWrap.setAttribute('aria-hidden', 'true');
  iconWrap.innerHTML = '<svg class="ic"><use href="#i-imp" /></svg>';

  const title = document.createElement('div');
  title.className = 'fdrop-title';
  title.textContent = t('Drop file to open');

  const subtitle = document.createElement('div');
  subtitle.className = 'fdrop-sub';
  subtitle.textContent = t(
    'Part: STEP, DXF, SVG, LRA, JSON, CSV, XYZ, TXT · G-code: NC, GCODE, GC, TAP',
  );

  card.append(iconWrap, title, subtitle);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  let dragDepth = 0;

  function showOverlay() {
    overlay.hidden = false;
  }

  function hideOverlay() {
    dragDepth = 0;
    overlay.hidden = true;
  }

  /* ---------- routing ---------- */
  async function openPartFile(file) {
    const input = document.getElementById('imp');
    if (!input) {
      notify(t('Import input is not available.'), { pop: true });
      return;
    }
    await switchWorkspace('design');
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function openGcodeFile(file) {
    if (file.size > MAX_GCODE_BYTES) {
      notify(t('That file is over 20 MB'), { pop: true });
      return;
    }
    if (!window.WBControl || typeof window.WBControl.load !== 'function') {
      notify(t('Control workspace is not ready yet.'), { pop: true });
      return;
    }
    let text;
    try {
      text = await file.text();
    } catch (_) {
      notify(t('That file could not be read'), { pop: true });
      return;
    }
    // Preview/load only: omit meta so Control never auto-opens run mode or streams to hardware
    const loaded = window.WBControl.load(file.name, text);
    if (loaded) {
      await switchWorkspace('control');
      notify(`${t('Loaded G-code in Control')}: ${file.name}`);
    }
  }

  async function handleDroppedFile(file) {
    if (!file) return;
    const ext = extensionOf(file.name);
    if (PART_EXTS.has(ext)) {
      await openPartFile(file);
      return;
    }
    if (GCODE_EXTS.has(ext)) {
      await openGcodeFile(file);
      return;
    }
    const detail = t(
      'Drop a part file (STEP, DXF, SVG, LRA, JSON, CSV, XYZ, TXT) or G-code (.nc, .gcode, .gc, .tap).',
    );
    const prefix = ext
      ? `${t('Unsupported file type')} (.${ext}).`
      : `${t('Unsupported file type')}.`;
    notify(`${prefix} ${detail}`, { pop: true });
  }

  /* ---------- window drag-and-drop listeners ---------- */
  window.addEventListener('dragenter', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth += 1;
    showOverlay();
  });

  window.addEventListener('dragover', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    try {
      ev.dataTransfer.dropEffect = 'copy';
    } catch (_) {
      /* some browsers lock dropEffect during the drag: the drop still works */
    }
    showOverlay();
  });

  window.addEventListener('dragleave', (ev) => {
    if (overlay.hidden && dragDepth === 0) return;
    dragDepth = Math.max(0, dragDepth - 1);
    const leftWindow =
      ev.relatedTarget === null ||
      ev.clientX <= 0 ||
      ev.clientY <= 0 ||
      ev.clientX >= window.innerWidth ||
      ev.clientY >= window.innerHeight;
    if (dragDepth === 0 || leftWindow) {
      hideOverlay();
    }
  });

  window.addEventListener('drop', (ev) => {
    const isFileDrop = hasFiles(ev);
    hideOverlay();
    if (!isFileDrop) return;
    ev.preventDefault();
    ev.stopPropagation();
    const files = ev.dataTransfer && ev.dataTransfer.files;
    if (!files || !files.length) return;
    handleDroppedFile(files[0]).catch(() => {
      notify(t('That file could not be read'), { pop: true });
    });
  });

  window.addEventListener('dragend', hideOverlay);
  window.addEventListener('blur', hideOverlay);
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !overlay.hidden) hideOverlay();
  });
})();
