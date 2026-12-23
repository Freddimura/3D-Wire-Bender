'use strict';

/* The text the Electron shell shows itself, outside the page: the window menu, the file types of the save dialog
   and the two message boxes (a program is running, the page stopped). English, and German when the interface is
   German (Settings › App › Language, stored under wirecam.app). The page's own text is in app/i18n.js and the
   app/text-de-*.js tables; the words here match theirs. */

/**
 * @typedef {object} ShellText
 * @property {Record<string, string>} menu the labels of the window menu, by item
 * @property {Record<string, string>} roles labels for Electron's built-in menu roles; a role without one keeps
 *   Electron's own label
 * @property {Record<string, string>} fileTypes names of the file types in the save dialog, by extension; `all`
 *   for every file
 * @property {{ title: string, message: string, detail: string, keep: string, close: string }} running the box
 *   that asks before closing while a program runs
 * @property {{ title: string, message: string, detail: string, reload: string, close: string }} stopped the box
 *   after the page crashed; `{}` in the message is the reason
 */

/** @type {ShellText} */
const EN = {
  menu: {
    file: 'File',
    edit: 'Edit',
    view: 'View',
    window: 'Window',
    new: 'New Part',
    lib: 'Open from the Library…',
    imp: 'Import a File…',
    save: 'Save Part',
    copy: 'Save as a Copy',
    exp: 'Export…',
    gcode: 'Export G-code…',
    setx: 'Export the Whole Setup…',
    seti: 'Import a Setup…',
    dataDir: 'Open Data Folder',
    diag: 'Save Diagnostics…',
    update: 'Look for a New Version…',
  },
  roles: {},
  fileTypes: {
    nc: 'G-code',
    gcode: 'G-code',
    pdf: 'PDF Drawing',
    svg: 'SVG Vector Drawing',
    json: 'JSON',
    csv: 'CSV Spreadsheet',
    dxf: 'DXF Drawing',
    stl: 'STL 3D Mesh',
    txt: 'Text File',
    step: 'STEP 3D Model',
    all: 'All Files',
  },
  running: {
    title: 'A program is running',
    message: 'A program is running on the bender.',
    detail:
      'Closing sends a feed hold to the machine and drops the connection. The part will not be finished, and the feed monitor and interlocks stop watching.',
    keep: 'Keep running',
    close: 'Hold and close',
  },
  stopped: {
    title: 'Wire Bender stopped',
    message: 'The Wire Bender window stopped working ({}).',
    detail:
      'A feed hold was sent and the machine connection was closed. Your settings and saved parts are kept. After reloading, File › Save Diagnostics… saves a report you can send with a description of what you were doing.',
    reload: 'Reload',
    close: 'Close',
  },
};

/** @type {ShellText} */
const DE = {
  menu: {
    file: 'Datei',
    edit: 'Bearbeiten',
    view: 'Ansicht',
    window: 'Fenster',
    new: 'Neues Teil',
    lib: 'Aus der Bibliothek öffnen…',
    imp: 'Eine Datei importieren…',
    save: 'Teil speichern',
    copy: 'Als Kopie speichern',
    exp: 'Exportieren…',
    gcode: 'G-Code exportieren…',
    setx: 'Die ganze Einrichtung exportieren…',
    seti: 'Eine Einrichtung importieren…',
    dataDir: 'Datenordner öffnen',
    diag: 'Diagnose speichern…',
    update: 'Nach neuer Version suchen…',
  },
  roles: {
    about: 'Über Wire Bender',
    services: 'Dienste',
    hide: 'Wire Bender ausblenden',
    hideOthers: 'Andere ausblenden',
    unhide: 'Alle einblenden',
    quit: 'Beenden',
    close: 'Fenster schließen',
    undo: 'Rückgängig',
    redo: 'Wiederholen',
    cut: 'Ausschneiden',
    copy: 'Kopieren',
    paste: 'Einfügen',
    selectAll: 'Alles auswählen',
    reload: 'Neu laden',
    forceReload: 'Neu laden erzwingen',
    toggleDevTools: 'Entwicklerwerkzeuge',
    resetZoom: 'Originalgröße',
    zoomIn: 'Vergrößern',
    zoomOut: 'Verkleinern',
    togglefullscreen: 'Vollbild',
    minimize: 'Minimieren',
    zoom: 'Zoomen',
    front: 'Alle nach vorne bringen',
  },
  fileTypes: {
    nc: 'G-Code',
    gcode: 'G-Code',
    pdf: 'PDF-Zeichnung',
    svg: 'SVG-Vektorzeichnung',
    json: 'JSON',
    csv: 'CSV-Tabelle',
    dxf: 'DXF-Zeichnung',
    stl: 'STL-3D-Netz',
    txt: 'Textdatei',
    step: 'STEP-3D-Modell',
    all: 'Alle Dateien',
  },
  running: {
    title: 'Ein Programm läuft',
    message: 'Auf der Biegemaschine läuft ein Programm.',
    detail:
      'Beim Schließen wird ein Vorschubhalt an die Maschine gesendet und die Verbindung getrennt. Das Teil wird nicht fertig, und Vorschubmessung und Verriegelungen überwachen nicht mehr.',
    keep: 'Weiterlaufen lassen',
    close: 'Anhalten und schließen',
  },
  stopped: {
    title: 'Wire Bender wurde angehalten',
    message: 'Das Fenster von Wire Bender reagiert nicht mehr ({}).',
    detail:
      'Ein Vorschubhalt wurde gesendet und die Verbindung zur Maschine geschlossen. Ihre Einstellungen und gespeicherten Teile bleiben erhalten. Nach dem Neuladen speichert Datei › Diagnose speichern… einen Bericht, den Sie mit einer Beschreibung dessen senden können, was Sie gerade getan haben.',
    reload: 'Neu laden',
    close: 'Schließen',
  },
};

/**
 * The stored app settings as an object.
 * @param {unknown} appValue the value of wirecam.app: its JSON text or the object
 * @returns {{ lang?: unknown, updates?: unknown }}
 */
function settingsOf(appValue) {
  let settings = appValue;
  if (typeof appValue === 'string') {
    try {
      settings = JSON.parse(appValue);
    } catch (_) {
      /* a damaged setting: the page starts with its defaults too (app/i18n.js, design.js) */
      return {};
    }
  }
  return settings && typeof settings === 'object' ? settings : {};
}

/**
 * The interface language from the stored app settings.
 * @param {unknown} appValue the value of wirecam.app: its JSON text or the object
 * @returns {'de' | 'en'} German only when the setting says so; anything unreadable is English
 */
function languageOf(appValue) {
  return settingsOf(appValue).lang === 'de' ? 'de' : 'en';
}

/**
 * Whether the app looks for new versions by itself (Settings › App), from the stored app settings.
 * @param {unknown} appValue the value of wirecam.app
 * @returns {boolean} on unless it was switched off
 */
function looksForUpdates(appValue) {
  return settingsOf(appValue).updates !== false;
}

/**
 * The shell's text in a language.
 * @param {'de' | 'en'} language
 * @returns {ShellText}
 */
function shellText(language) {
  return language === 'de' ? DE : EN;
}

module.exports = { EN, DE, languageOf, looksForUpdates, shellText };
