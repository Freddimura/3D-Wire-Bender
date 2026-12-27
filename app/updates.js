/* Wire Bender: the app's own updates on the page: messages, the mark on the Settings button and the lines in
   Settings › App. The desktop shell does the work (desktop/updater.js), update-core.js has the words. In the
   browser version there is nothing to update, and all of this stays hidden. */
(() => {
  'use strict';
  const Core = window.WBUpdateCore;
  const host = window.WBHost && window.WBHost.updates;
  const current = (window.WBHost && window.WBHost.version) || '';
  let state = null;

  async function install() {
    try {
      const problem = Core.refusal(await host.install());
      if (problem) window.WBMsg(problem, { pop: true });
    } catch (e) {
      console.warn('Update install failed:', e);
      window.WBMsg('Could not start the update.', { pop: true });
    }
  }

  function checkNow() {
    return (
      host && Promise.resolve(host.check()).catch((e) => console.warn('Update check failed:', e))
    );
  }

  /* the system's own notification, for a window in the background */
  function notifySystem(text) {
    if (document.hidden && window.WBNotify) window.WBNotify('New version of Wire Bender', text);
  }

  function show(next) {
    const message = Core.announce(next, state, current);
    state = next;
    const settings = document.getElementById('bSet');
    if (settings) settings.classList.toggle('hasupdate', Core.isReady(state));
    draw();
    if (!message) return;
    if (message.install) window.WBMsg(message.text, { label: message.install, fn: install });
    else window.WBMsg(message.text, { pop: message.pop });
    if (!state.byHand) notifySystem(message.text);
  }

  /* the block in Settings › App, while Settings is open */
  function draw() {
    const block = document.getElementById('appUpdate');
    if (!block) return;
    block.hidden = !host;
    if (!host || !state) return;
    const view = Core.describe(state, current);
    const button = document.getElementById('appUpdateDo');
    document.getElementById('appUpdateText').textContent = view.text;
    button.textContent = view.button;
    button.disabled = !view.does;
    button.onclick = view.does === 'install' ? install : checkNow;
  }

  window.WBUpdates = {
    /* a version is downloaded: the Settings button opens at its section */
    isReady: () => Boolean(state && Core.isReady(state)),
    draw,
    check: checkNow,
  };
  if (!host) return;
  host.onState(show);
  /* after a reload the shell may be further on: show it without telling it again */
  host
    .state()
    .then((now) => {
      if (state) return;
      state = { ...now, byHand: false };
      show(state);
    })
    .catch((e) => console.warn('Update state failed:', e));
})();
