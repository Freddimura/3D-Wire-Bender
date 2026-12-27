'use strict';

const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  nativeTheme,
  protocol,
  screen,
  session,
  shell,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { DiskStore } = require('./store');
const { SerialManager } = require('./serial');
const { readAppFile } = require('./static');
const crashlog = require('./crashlog');
const { languageOf, looksForUpdates, shellText } = require('./text');
const { Updater } = require('./updater');
const updateSources = require('./update-source');

const ICON_PATH = path.resolve(__dirname, '..', 'build', 'icon.png');
const ALLOWED_ENCODINGS = new Set(['utf8', 'utf-8', 'ascii', 'latin1', 'base64', 'hex']);
let quittingAfterClose = false;

// Must be called before app 'ready'
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      // keep V8's compiled code for the app's scripts between launches
      codeCache: true,
    },
  },
]);

let mainWindow = null;
let store = null;
const serial = new SerialManager({
  onProblem: (reason) => {
    console.warn(`[serial] ${reason}`);
    crashlog.appendCrash(store.dataDir, { kind: 'serial', reason, version: app.getVersion() });
  },
});
/** @type {InstanceType<typeof Updater> | null} */
let updater = null;
let lastSaveDir = '';
/* the language the window menu was built in: it is built again when the interface language changes */
let menuLanguage = null;

/* the shell's own text (menu, file types, message boxes) in the interface language of the stored settings */
function language() {
  return languageOf(store ? store.getAllKV()['wirecam.app'] : null);
}

function registerAppProtocol() {
  protocol.handle('app', async (req) => {
    const parsed = new URL(req.url);
    if (parsed.hostname !== 'wire-bender') {
      return new Response('Not Found', {
        status: 404,
        headers: { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff' },
      });
    }
    const file = await readAppFile(parsed.pathname);
    return new Response(file.data, {
      status: file.status,
      headers: { 'content-type': file.type, 'x-content-type-options': 'nosniff' },
    });
  });
}

function filtersForFile(filename) {
  const ext = path
    .extname(filename || '')
    .toLowerCase()
    .replace(/^\./, '');
  const names = shellText(language()).fileTypes;
  /** @type {Record<string, string[]>} */
  const extensions = {
    nc: ['nc', 'gcode', 'gc', 'tap'],
    gcode: ['gcode', 'nc', 'gc'],
    pdf: ['pdf'],
    svg: ['svg'],
    json: ['json'],
    csv: ['csv'],
    dxf: ['dxf'],
    stl: ['stl'],
    txt: ['txt'],
    step: ['step', 'stp'],
  };
  const own = Object.prototype.hasOwnProperty.call(extensions, ext)
    ? [{ name: names[ext], extensions: extensions[ext] }]
    : [];
  return own.concat([{ name: names.all, extensions: ['*'] }]);
}

function registerIPC() {
  ipcMain.on('store:loadSync', (ev) => {
    ev.returnValue = store.getAllKV();
  });

  ipcMain.on('app:infoSync', (ev) => {
    ev.returnValue = {
      platform: process.platform,
      version: app.getVersion(),
      dataDir: store.dataDir,
    };
  });

  ipcMain.on('store:setKV', (_ev, key, val) => {
    store.setKV(key, val);
    if (key === 'wirecam.app' && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(windowBgFromAppValue(val));
    }
    if (key === 'wirecam.app' && languageOf(val) !== menuLanguage) buildMenu();
  });
  ipcMain.on('store:delKV', (_ev, key) => store.deleteKV(key));

  ipcMain.handle('store:listParts', () => store.listParts());
  ipcMain.handle('store:savePart', (_ev, id, rec) => store.savePart(id, rec));
  ipcMain.handle('store:deletePart', (_ev, id) => store.deletePart(id));

  ipcMain.handle('serial:list', () => serial.list());
  ipcMain.handle('serial:open', async (ev, opts) => {
    updater.machineConnecting();
    const port = await serial.open(ev.sender, opts);
    // once more: a download may have started while the port was opening
    updater.machineConnecting();
    return port;
  });
  ipcMain.on('serial:write', (_ev, id, bytes) => serial.write(id, bytes));
  ipcMain.handle('serial:close', (_ev, id) => serial.close(id));

  ipcMain.handle('dialog:saveFile', async (ev, opts) => {
    const win = BrowserWindow.fromWebContents(ev.sender) || mainWindow;
    const filename = path.basename(String((opts && opts.filename) || 'export.txt')) || 'export.txt';
    const defaultDir = lastSaveDir || app.getPath('documents');
    const result = await dialog.showSaveDialog(win, {
      defaultPath: path.join(defaultDir, filename),
      filters: filtersForFile(filename),
    });
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }
    lastSaveDir = path.dirname(result.filePath);
    const data = opts && opts.data != null ? opts.data : '';
    const rawEnc = opts && typeof opts.encoding === 'string' ? opts.encoding.toLowerCase() : '';
    const encoding = /** @type {BufferEncoding} */ (
      ALLOWED_ENCODINGS.has(rawEnc) ? rawEnc : 'utf8'
    );
    await fs.promises.writeFile(result.filePath, data, encoding);
    return { canceled: false, filePath: result.filePath, basename: path.basename(result.filePath) };
  });

  ipcMain.handle('update:state', () => updater.state);
  ipcMain.handle('update:check', () => updater.look(true));
  ipcMain.handle('update:install', () => updater.install());

  ipcMain.handle('app:crashLog', () => crashlog.readCrashes(store.dataDir));

  ipcMain.handle('app:openDataDir', async () => {
    await shell.openPath(store.dataDir);
    return store.dataDir;
  });
}

// The app's own updates: never while the machine is connected (desktop/updater.js)
function createUpdater() {
  return new Updater({
    source: updateSources.updateSource(),
    isConnected: () => serial.hasOpenPort(),
    isEnabled: () => looksForUpdates(store.getAllKV()['wirecam.app']),
    onState: (state) => {
      if (mainWindow && !mainWindow.isDestroyed())
        mainWindow.webContents.send('update:state', state);
    },
    quit: () => app.quit(),
  });
}

function menuCmd(cmd) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('menu:cmd', cmd);
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  menuLanguage = language();
  const { menu: label, roles } = shellText(menuLanguage);
  /* a built-in item: Electron's own label in English, ours in German (Electron has English ones only) */
  const role = (/** @type {string} */ name) =>
    /** @type {import('electron').MenuItemConstructorOptions} */ ({
      role: name,
      ...(roles[name] ? { label: roles[name] } : {}),
    });
  const update = { label: label.update, click: () => menuCmd('update') };
  const template = /** @type {import('electron').MenuItemConstructorOptions[]} */ ([
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              role('about'),
              update,
              { type: 'separator' },
              role('services'),
              { type: 'separator' },
              role('hide'),
              role('hideOthers'),
              role('unhide'),
              { type: 'separator' },
              role('quit'),
            ],
          },
        ]
      : []),
    {
      label: label.file,
      submenu: [
        { label: label.new, accelerator: 'CmdOrCtrl+N', click: () => menuCmd('new') },
        {
          label: label.lib,
          accelerator: 'CmdOrCtrl+O',
          click: () => menuCmd('lib'),
        },
        { label: label.imp, accelerator: 'CmdOrCtrl+I', click: () => menuCmd('imp') },
        { type: 'separator' },
        { label: label.save, accelerator: 'CmdOrCtrl+S', click: () => menuCmd('save') },
        { label: label.copy, accelerator: 'CmdOrCtrl+Shift+S', click: () => menuCmd('copy') },
        { label: label.exp, accelerator: 'CmdOrCtrl+E', click: () => menuCmd('exp') },
        { label: label.gcode, accelerator: 'CmdOrCtrl+G', click: () => menuCmd('gcode') },
        { type: 'separator' },
        { label: label.setx, click: () => menuCmd('setx') },
        { label: label.seti, click: () => menuCmd('seti') },
        { type: 'separator' },
        {
          label: label.dataDir,
          click: () => shell.openPath(store.dataDir),
        },
        { label: label.diag, click: () => menuCmd('diag') },
        ...(isMac ? [] : [update]),
        { type: 'separator' },
        isMac ? role('close') : role('quit'),
      ],
    },
    {
      label: label.edit,
      submenu: [
        role('undo'),
        role('redo'),
        { type: 'separator' },
        role('cut'),
        role('copy'),
        role('paste'),
        role('selectAll'),
      ],
    },
    {
      label: label.view,
      submenu: [
        // Reload drops the serial connection, so installed builds leave it (and DevTools) out; npm start keeps them
        ...(app.isPackaged
          ? []
          : [role('reload'), role('forceReload'), role('toggleDevTools'), { type: 'separator' }]),
        role('resetZoom'),
        role('zoomIn'),
        role('zoomOut'),
        { type: 'separator' },
        role('togglefullscreen'),
      ],
    },
    {
      label: label.window,
      submenu: [
        role('minimize'),
        role('zoom'),
        ...(isMac ? [{ type: 'separator' }, role('front')] : [role('close')]),
      ],
    },
  ]);
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function isAllowedAppNavigation(targetUrl) {
  try {
    const parsed = new URL(String(targetUrl || ''));
    return (
      parsed.protocol === 'app:' &&
      parsed.hostname === 'wire-bender' &&
      (parsed.pathname === '/' || parsed.pathname === '/index.html')
    );
  } catch (_) {
    return false;
  }
}

function captureWindowBounds(win) {
  if (!win || win.isDestroyed()) return null;
  const maximized = win.isMaximized();
  const bounds = maximized ? win.getNormalBounds() : win.getBounds();
  return { ...bounds, maximized };
}

function windowBgFromAppValue(raw) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (
      parsed &&
      (parsed.shop ||
        parsed.theme === 'dark' ||
        (parsed.theme === 'system' && nativeTheme.shouldUseDarkColors))
    ) {
      return '#000000';
    }
  } catch (_) {
    /* no settings yet, or damaged ones: the window opens in the light colour */
  }
  return '#EFE9DC';
}

function createWindow() {
  const ws = store.getWindowState();
  const initialBg = windowBgFromAppValue(store.getAllKV()['wirecam.app']);
  const width = Math.max(960, Number(ws.width) || 1440);
  const height = Math.max(640, Number(ws.height) || 900);
  let x = Number.isFinite(ws.x) ? ws.x : undefined;
  let y = Number.isFinite(ws.y) ? ws.y : undefined;
  // Ensure saved window position is still on a connected display
  if (x !== undefined && y !== undefined) {
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return x + 100 > a.x && x < a.x + a.width - 100 && y + 60 > a.y && y < a.y + a.height - 60;
    });
    if (!visible) {
      x = undefined;
      y = undefined;
    }
  }
  mainWindow = new BrowserWindow({
    width,
    height,
    x,
    y,
    minWidth: 900,
    minHeight: 600,
    title: 'Wire Bender',
    backgroundColor: initialBg,
    ...(fs.existsSync(ICON_PATH) ? { icon: ICON_PATH } : {}),
    show: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (ws.maximized) mainWindow.maximize();

  const saveBoundsDebounced = () => {
    const state = captureWindowBounds(mainWindow);
    if (state) store.saveWindowState(state);
  };
  const flushBounds = () => {
    const state = captureWindowBounds(mainWindow);
    if (state) store.saveWindowState(state, { immediate: true });
    else store.flushWindowStateSync();
  };
  mainWindow.on('resize', saveBoundsDebounced);
  mainWindow.on('move', saveBoundsDebounced);
  mainWindow.on('maximize', saveBoundsDebounced);
  mainWindow.on('unmaximize', saveBoundsDebounced);
  mainWindow.on('close', flushBounds);

  const wc = mainWindow.webContents;
  // Prevent dropped files or external URLs from navigating away from the app or dropping serial
  const guardNavigation = (ev, url) => {
    if (!isAllowedAppNavigation(url)) {
      ev.preventDefault();
    }
  };
  // The page refuses to unload while a program runs on the bender (control.js); ask before quitting
  wc.on('will-prevent-unload', (ev) => {
    const text = shellText(language()).running;
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      buttons: [text.keep, text.close],
      defaultId: 0,
      cancelId: 0,
      title: text.title,
      message: text.message,
      detail: text.detail,
    });
    if (choice === 1) ev.preventDefault();
    else updater.stayOpen();
  });
  wc.on('will-navigate', guardNavigation);
  wc.on('will-redirect', guardNavigation);

  // Release any open serial ports if the renderer reloads or closes (including macOS window close)
  wc.on('did-start-navigation', (_ev, _url, isInPlace) => {
    if (!isInPlace)
      serial.closeForWebContents(wc, { hold: true }).catch(() => {
        /* port is already gone or closing */
      });
  });
  wc.on('destroyed', () => {
    serial.closeForWebContents(wc).catch(() => {
      /* port is already gone or closing */
    });
  });
  // Single async crash handler: finish closing serial ports before showing the reload dialog
  wc.on('render-process-gone', async (_ev, details) => {
    const reason = (details && details.reason) || 'unknown';
    if (reason !== 'clean-exit')
      crashlog.appendCrash(store.dataDir, {
        kind: 'page',
        reason,
        exitCode: details && details.exitCode,
        version: app.getVersion(),
      });
    await serial.closeForWebContents(wc, { hold: true }).catch(() => {
      /* port is already gone or closing */
    });
    if (reason === 'clean-exit') return;
    const win = mainWindow;
    if (!win || win.isDestroyed()) return;
    const text = shellText(language()).stopped;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'error',
      buttons: [text.reload, text.close],
      defaultId: 0,
      cancelId: 1,
      title: text.title,
      message: text.message.replace('{}', reason),
      detail: text.detail,
    });
    if (win.isDestroyed()) return;
    if (choice === 0) win.webContents.reload();
    else win.close();
  });
  mainWindow.on('unresponsive', () => {
    crashlog.appendCrash(store.dataDir, { kind: 'unresponsive', version: app.getVersion() });
  });

  // Open external links in the OS browser instead of spawning Electron windows
  wc.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:')
        shell.openExternal(parsed.toString());
    } catch (_) {
      /* invalid external URL: ignored */
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL('app://wire-bender/index.html');
}

// Single instance lock so two instances don't fight over the same USB serial port
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    store = new DiskStore(app.getPath('userData'), {
      onSaveFailed: (reason) => {
        if (mainWindow && !mainWindow.isDestroyed())
          mainWindow.webContents.send('store:saveFailed', reason);
      },
    });
    session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => {
      cb(perm === 'notifications' || perm === 'clipboard-sanitized-write');
    });
    updater = createUpdater();
    registerAppProtocol();
    registerIPC();
    buildMenu();
    createWindow();
    updater.start();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

// A helper process (GPU, utility, network) that dies is noted for the diagnostics report
app.on('child-process-gone', (_ev, details) => {
  if (!store || !details || details.reason === 'clean-exit') return;
  crashlog.appendCrash(store.dataDir, {
    kind: details.type || 'child',
    reason: details.reason,
    exitCode: details.exitCode,
    name: details.name || details.serviceName || '',
    version: app.getVersion(),
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (store) {
    const state = captureWindowBounds(mainWindow);
    if (state) store.saveWindowState(state, { immediate: true });
    store.flushSync();
  }
});

// After the windows have closed (a window with a running program can cancel the quit), not before
app.on('will-quit', (e) => {
  // The page saves its last settings while it closes, after before-quit
  if (store) store.flushSync();
  if (!quittingAfterClose && serial.hasOpenPort()) {
    e.preventDefault();
    quittingAfterClose = true;
    serial
      .closeAll()
      .catch(() => {
        /* the app is gone in a moment, and the system closes its ports */
      })
      .finally(() => {
        if (updater) updater.closed();
        app.quit();
      });
    return;
  }
  if (updater) updater.closed();
});
