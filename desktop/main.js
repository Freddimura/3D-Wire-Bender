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
  shell,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { DiskStore } = require('./store');
const { SerialManager } = require('./serial');
const { readAppFile } = require('./static');
const crashlog = require('./crashlog');

const ICON_PATH = path.resolve(__dirname, '..', 'build', 'icon.png');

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
const serial = new SerialManager();
let lastSaveDir = '';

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
}

function registerAppProtocol() {
  protocol.handle('app', async (req) => {
    const file = await readAppFile(new URL(req.url).pathname);
    return new Response(file.data, { status: file.status, headers: { 'content-type': file.type } });
  });
}

function filtersForFile(filename) {
  const ext = path
    .extname(filename || '')
    .toLowerCase()
    .replace(/^\./, '');
  const map = {
    nc: [{ name: 'G-code', extensions: ['nc', 'gcode', 'gc', 'tap'] }],
    gcode: [{ name: 'G-code', extensions: ['gcode', 'nc', 'gc'] }],
    pdf: [{ name: 'PDF Drawing', extensions: ['pdf'] }],
    svg: [{ name: 'SVG Vector Drawing', extensions: ['svg'] }],
    json: [{ name: 'JSON', extensions: ['json'] }],
    csv: [{ name: 'CSV Spreadsheet', extensions: ['csv'] }],
    dxf: [{ name: 'DXF Drawing', extensions: ['dxf'] }],
    stl: [{ name: 'STL 3D Mesh', extensions: ['stl'] }],
    txt: [{ name: 'Text File', extensions: ['txt'] }],
    step: [{ name: 'STEP 3D Model', extensions: ['step', 'stp'] }],
  };
  return (map[ext] || []).concat([{ name: 'All Files', extensions: ['*'] }]);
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
  });
  ipcMain.on('store:delKV', (_ev, key) => store.deleteKV(key));

  ipcMain.handle('store:listParts', () => store.listParts());
  ipcMain.handle('store:savePart', (_ev, id, rec) => store.savePart(id, rec));
  ipcMain.handle('store:deletePart', (_ev, id) => store.deletePart(id));

  ipcMain.handle('serial:list', () => serial.list());
  ipcMain.handle('serial:open', (ev, opts) => serial.open(ev.sender, opts));
  ipcMain.on('serial:write', (_ev, id, bytes) => serial.write(id, bytes));
  ipcMain.handle('serial:close', (_ev, id) => serial.close(id));

  ipcMain.handle('dialog:saveFile', async (ev, opts) => {
    const win = BrowserWindow.fromWebContents(ev.sender) || mainWindow;
    const filename = String((opts && opts.filename) || 'export.txt');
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
    const encoding = (opts && opts.encoding) || 'utf8';
    await fs.promises.writeFile(result.filePath, data, encoding);
    return { canceled: false, filePath: result.filePath, basename: path.basename(result.filePath) };
  });

  ipcMain.handle('app:crashLog', () => crashlog.readCrashes(store.dataDir));

  ipcMain.handle('app:openDataDir', async () => {
    await shell.openPath(store.dataDir);
    return store.dataDir;
  });
}

function menuCmd(cmd) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('menu:cmd', cmd);
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = /** @type {import('electron').MenuItemConstructorOptions[]} */ ([
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Part', accelerator: 'CmdOrCtrl+N', click: () => menuCmd('new') },
        {
          label: 'Open from the Library…',
          accelerator: 'CmdOrCtrl+O',
          click: () => menuCmd('lib'),
        },
        { label: 'Import a File…', accelerator: 'CmdOrCtrl+I', click: () => menuCmd('imp') },
        { type: 'separator' },
        { label: 'Save Part', accelerator: 'CmdOrCtrl+S', click: () => menuCmd('save') },
        { label: 'Save as a Copy', accelerator: 'CmdOrCtrl+Shift+S', click: () => menuCmd('copy') },
        { label: 'Export…', accelerator: 'CmdOrCtrl+E', click: () => menuCmd('exp') },
        { label: 'Export G-code…', accelerator: 'CmdOrCtrl+G', click: () => menuCmd('gcode') },
        { type: 'separator' },
        { label: 'Export the Whole Setup…', click: () => menuCmd('setx') },
        { label: 'Import a Setup…', click: () => menuCmd('seti') },
        { type: 'separator' },
        {
          label: 'Open Data Folder',
          click: () => shell.openPath(store.dataDir),
        },
        { label: 'Save Diagnostics…', click: () => menuCmd('diag') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        // Reload drops the serial connection, so installed builds leave it (and DevTools) out; npm start keeps them
        ...(app.isPackaged
          ? []
          : [
              { role: 'reload' },
              { role: 'forceReload' },
              { role: 'toggleDevTools' },
              { type: 'separator' },
            ]),
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [{ type: 'separator' }, { role: 'front' }] : [{ role: 'close' }]),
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

  // Prevent dropped files or external URLs from navigating away from the app or dropping serial
  const guardNavigation = (ev, url) => {
    if (!isAllowedAppNavigation(url)) {
      ev.preventDefault();
    }
  };
  // The page refuses to unload while a program runs on the bender (control.js); ask before quitting
  mainWindow.webContents.on('will-prevent-unload', (ev) => {
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      buttons: ['Keep running', 'Hold and close'],
      defaultId: 0,
      cancelId: 0,
      title: 'A program is running',
      message: 'A program is running on the bender.',
      detail:
        'Closing sends a feed hold to the machine and drops the connection. The part will not be finished, and the feed monitor and interlocks stop watching.',
    });
    if (choice === 1) ev.preventDefault();
  });
  mainWindow.webContents.on('will-navigate', guardNavigation);
  mainWindow.webContents.on('will-redirect', guardNavigation);

  // Release any open serial ports if the renderer reloads or closes
  mainWindow.webContents.on('did-start-navigation', (_ev, _url, isInPlace) => {
    // The ports go before the old page's pagehide can send its own feed hold, so hold here.
    // GRBL ignores '!' when it is idle and the Pico ignores the byte.
    if (!isInPlace) serial.closeForWebContents(mainWindow.webContents, { hold: true });
  });
  mainWindow.webContents.on('render-process-gone', () => {
    // The page crashed: nothing watches the machine any more, so hold it before dropping the ports
    serial.closeForWebContents(mainWindow.webContents, { hold: true });
  });
  // Crash catcher: note the crash for File › Save diagnostics…, then offer to reload the blank window
  mainWindow.webContents.on('render-process-gone', (_ev, details) => {
    const reason = (details && details.reason) || 'unknown';
    if (reason === 'clean-exit') return;
    crashlog.appendCrash(store.dataDir, {
      kind: 'page',
      reason,
      exitCode: details && details.exitCode,
      version: app.getVersion(),
    });
    const win = mainWindow;
    if (!win || win.isDestroyed()) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'error',
      buttons: ['Reload', 'Close'],
      defaultId: 0,
      cancelId: 1,
      title: 'Wire Bender stopped',
      message: 'The Wire Bender window stopped working (' + reason + ').',
      detail:
        'A feed hold was sent and the machine connection was closed. Your settings and saved parts are kept. After reloading, File › Save Diagnostics… saves a report you can send with a description of what you were doing.',
    });
    if (win.isDestroyed()) return;
    if (choice === 0) win.webContents.reload();
    else win.close();
  });
  mainWindow.on('unresponsive', () => {
    crashlog.appendCrash(store.dataDir, { kind: 'unresponsive', version: app.getVersion() });
  });

  // Open external links in the OS browser instead of spawning Electron windows
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL('app://wire-bender/index.html');
}

app.whenReady().then(() => {
  store = new DiskStore(app.getPath('userData'));
  registerAppProtocol();
  registerIPC();
  buildMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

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
app.on('will-quit', () => {
  // The page saves its last settings while it closes, after before-quit
  if (store) store.flushSync();
  serial.closeAll().catch(() => {});
});
