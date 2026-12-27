/* Wire Bender: German interface (Settings › App › Language). Translates the fixed labels of the interface (buttons,
   tabs, headings, field names, tooltips) and shows decimal numbers with a comma. The safety text an operator reads
   at the machine is translated by safety-de.js, and the changing text of a normal job (checks, plan notes, bend
   list, run screen) by text-de.js; what neither knows stays in English. G-code, the console and files for other
   programs always keep the decimal point. */
(function () {
  'use strict';
  let A = {};
  try {
    A = JSON.parse(localStorage.getItem('wirecam.app')) || {};
  } catch (e) {
    /* a damaged setting: the interface stays in English */
    console.warn('Language setting:', e && e.message);
  }
  if (A.lang !== 'de') return;
  document.documentElement.lang = 'de';
  /* dates, times and large numbers the German way, whatever language the system speaks: code that asks for the
     system's format (no locale, or an empty list) gets the German one. A large number is grouped with a narrow
     space (1 234,5): the point of "1.234" would be taken for a decimal point and shown as a comma */
  const german = (locales) =>
    locales == null || (Array.isArray(locales) && !locales.length) ? 'de-DE' : locales;
  for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    const own = Date.prototype[name];
    Date.prototype[name] = function (locales, options) {
      return own.call(this, german(locales), options);
    };
  }
  const ownNumber = Number.prototype.toLocaleString;
  Number.prototype.toLocaleString = function (locales, options) {
    const text = ownNumber.call(this, german(locales), options);
    return german(locales) === locales ? text : text.replace(/\./g, '\u202f');
  };
  const D = {
    Design: 'Entwurf',
    Program: 'Programm',
    Control: 'Steuerung',
    Next: 'Weiter',
    'Start setup': 'Einrichtung starten',
    'Not now': 'Nicht jetzt',
    Back: 'Zurück',
    Done: 'Fertig',
    Close: 'Schließen',
    Apply: 'Übernehmen',
    Save: 'Speichern',
    Delete: 'Löschen',
    Copy: 'Kopieren',
    Clear: 'Leeren',
    Add: 'Hinzufügen',
    Insert: 'Einfügen',
    Reset: 'Zurücksetzen',
    Refresh: 'Aktualisieren',
    Options: 'Optionen',
    Help: 'Hilfe',
    Settings: 'Einstellungen',
    History: 'Verlauf',
    Undo: 'Rückgängig',
    Redo: 'Wiederholen',
    File: 'Datei',
    New: 'Neu',
    Import: 'Importieren',
    Export: 'Exportieren',
    Download: 'Herunterladen',
    'Search the library': 'Bibliothek durchsuchen',
    'Save part': 'Teil speichern',
    'Save as copy': 'Als Kopie speichern',
    'Part name': 'Teilname',
    unsaved: 'nicht gespeichert',
    Offline: 'Offline',
    'Change history': 'Änderungsverlauf',
    'Nothing to undo': 'Nichts rückgängig zu machen',
    'Nothing to redo': 'Nichts zu wiederholen',
    Select: 'Auswählen',
    Line: 'Linie',
    Segment: 'Segment',
    Coil: 'Spirale',
    Rectangle: 'Rechteck',
    Polygon: 'Vieleck',
    Zigzag: 'Zickzack',
    Shape: 'Form',
    Browser: 'Browser',
    'Hide the browser': 'Browser ausblenden',
    Inspector: 'Eigenschaften',
    'Design tools': 'Entwurfswerkzeuge',
    'Transform tools': 'Transformieren',
    'Sketch controls': 'Skizze',
    'Sketch plane': 'Skizzenebene',
    View: 'Ansicht',
    Workspace: 'Arbeitsbereich',
    Wire: 'Draht',
    'Wire Ø': 'Draht-Ø',
    'Wire diameter': 'Drahtdurchmesser',
    'Wire material': 'Drahtwerkstoff',
    Material: 'Werkstoff',
    Bends: 'Biegungen',
    'Bend radius': 'Biegeradius',
    Radius: 'Radius',
    Length: 'Länge',
    Angle: 'Winkel',
    Points: 'Punkte',
    'First point': 'Erster Punkt',
    'Last point': 'Letzter Punkt',
    Parameters: 'Parameter',
    'Add parameter': 'Parameter hinzufügen',
    Dimensions: 'Maße',
    Distance: 'Abstand',
    Drawing: 'Zeichnung',
    Library: 'Bibliothek',
    Checks: 'Prüfungen',
    Machine: 'Maschine',
    Notes: 'Notizen',
    Tags: 'Schlagworte',
    Name: 'Name',
    Sort: 'Sortieren',
    Newest: 'Neueste',
    Folder: 'Ordner',
    'Add a segment': 'Segment hinzufügen',
    'Segment length, mm': 'Segmentlänge, mm',
    'Bend angle, degrees': 'Biegewinkel, Grad',
    'Rotate °': 'Drehen °',
    'Bend °': 'Biegen °',
    'Lock length': 'Länge sperren',
    'Lock bend angle': 'Biegewinkel sperren',
    'Set all bends': 'Alle Biegungen setzen',
    'Delete selected': 'Auswahl löschen',
    'Insert after selected': 'Nach Auswahl einfügen',
    'Remove straight points': 'Gerade Punkte entfernen',
    'Remove points with no bend': 'Punkte ohne Biegung entfernen',
    'Reverse direction': 'Richtung umkehren',
    Reverse: 'Umkehren',
    'Close the shape': 'Form schließen',
    'Mirrored copy': 'Gespiegelte Kopie',
    Duplicate: 'Duplizieren',
    'Family table…': 'Teilefamilie…',
    'Fix geometry': 'Geometrie korrigieren',
    Fix: 'Korrigieren',
    'Mirror X': 'Spiegeln X',
    'Mirror Y': 'Spiegeln Y',
    'Mirror Z': 'Spiegeln Z',
    'Rotate 90° X': '90° drehen X',
    'Rotate 90° Y': '90° drehen Y',
    'Rotate 90° Z': '90° drehen Z',
    Scale: 'Skalieren',
    'Scale %': 'Skalieren %',
    'Start to origin': 'Start zum Ursprung',
    'To origin': 'Zum Ursprung',
    'Grid snap': 'Rasterfang',
    'Snap off': 'Fang aus',
    'Show grid': 'Raster zeigen',
    'Table mode': 'Tabellenmodus',
    'Units: mm, degrees': 'Einheiten: mm, Grad',
    'Edit dimension': 'Maß bearbeiten',
    Plan: 'Plan',
    'G-code': 'G-Code',
    Tooling: 'Werkzeug',
    Measure: 'Messen',
    Simulation: 'Simulation',
    'Closest approach': 'Kleinster Abstand',
    'Run time': 'Laufzeit',
    'Bending force': 'Biegekraft',
    Springback: 'Rückfederung',
    Issues: 'Probleme',
    'No problems found.': 'Keine Probleme gefunden.',
    'No problems found for this machine.': 'Keine Probleme für diese Maschine.',
    'Find a better plan': 'Besseren Plan suchen',
    'Change the part…': 'Teil ändern…',
    'Send to Control': 'An Steuerung senden',
    Queue: 'Warteschlange',
    'Bend sequence': 'Biegefolge',
    'Not simulated yet': 'Noch nicht simuliert',
    'Not simulated': 'Nicht simuliert',
    'No simulation yet': 'Noch keine Simulation',
    Follow: 'Folgen',
    Target: 'Ziel',
    Cabinet: 'Gehäuse',
    Top: 'Oben',
    Front: 'Vorne',
    Side: 'Seite',
    Operator: 'Bediener',
    Play: 'Abspielen',
    'Playback speed': 'Wiedergabetempo',
    Timeline: 'Zeitachse',
    'Next bend': 'Nächste Biegung',
    'Previous bend': 'Vorherige Biegung',
    'Next move': 'Nächste Bewegung',
    'Previous move': 'Vorherige Bewegung',
    'Best end': 'Bestes Ende',
    'Bend from the other end': 'Vom anderen Ende biegen',
    'Start from the first point': 'Vom ersten Punkt beginnen',
    'Hardware insights': 'Hardware-Einblicke',
    'Faster motion': 'Schnellere Bewegung',
    'Calibrate springback': 'Rückfederung kalibrieren',
    'Calibrate…': 'Kalibrieren…',
    'Measure and correct': 'Messen und korrigieren',
    'Measure from a photo…': 'Aus Foto messen…',
    'Apply corrections': 'Korrekturen übernehmen',
    'Clear corrections': 'Korrekturen löschen',
    Measured: 'Gemessen',
    Drawn: 'Gezeichnet',
    Diff: 'Abw.',
    Correction: 'Korrektur',
    Runs: 'Läufe',
    'Setup sheet': 'Rüstblatt',
    'Pin set': 'Stiftsatz',
    'Tooling set': 'Werkzeugsatz',
    'Tool table, every gauge': 'Werkzeugtabelle, alle Drahtstärken',
    Nozzle: 'Düse',
    'Nozzle bushing': 'Düsenbuchse',
    'Step bending': 'Schrittbiegen',
    'Developed length': 'Gestreckte Länge',
    Developed: 'Gestreckt',
    'Max bend': 'Max. Biegung',
    'Min straight': 'Min. Gerade',
    Connection: 'Verbindung',
    Disconnect: 'Trennen',
    'Connect through': 'Verbinden über',
    'Baud rate': 'Baudrate',
    Port: 'Port',
    Automatic: 'Automatisch',
    Simulator: 'Simulator',
    'USB serial (desktop app)': 'USB seriell (Desktop-App)',
    'USB serial (browser)': 'USB seriell (Browser)',
    'Machine setup…': 'Maschine einrichten…',
    'Machine setup': 'Maschine einrichten',
    'Install as desktop app': 'Als Desktop-App installieren',
    'No ports listed': 'Keine Ports gefunden',
    'Not connected': 'Nicht verbunden',
    'Connect to the simulator': 'Mit dem Simulator verbinden',
    'Connect to the bender': 'Mit der Biegemaschine verbinden',
    'Try the simulator': 'Simulator ausprobieren',
    "The bender doesn't show up?": 'Die Maschine wird nicht gefunden?',
    'This is the browser version: it runs the built-in simulator. Use the desktop app to connect the bender.':
      'Dies ist die Browser-Version: Sie nutzt den eingebauten Simulator. Verbinden Sie die Biegemaschine über die Desktop-App.',
    'This is the browser version: try everything on the built-in simulator, which behaves like GRBL with 4 axes. Use the desktop app to connect the bender.':
      'Dies ist die Browser-Version: Probieren Sie alles am eingebauten Simulator aus, der sich wie GRBL mit 4 Achsen verhält. Verbinden Sie die Biegemaschine über die Desktop-App.',
    Disconnected: 'Getrennt',
    Ready: 'Bereit',
    Jog: 'Tippbetrieb',
    'Jog feed (unit/min)': 'Tippvorschub (Einheit/min)',
    'Hold to jog': 'Halten zum Verfahren',
    Zero: 'Null',
    'Zero all': 'Alle nullen',
    'Go to zero': 'Nullpunkt anfahren',
    Actions: 'Aktionen',
    Hold: 'Halt',
    'Feed override': 'Vorschub-Override',
    'Rapid override': 'Eilgang-Override',
    Macros: 'Makros',
    'Add macro': 'Makro hinzufügen',
    Console: 'Konsole',
    'Firmware settings': 'Firmware-Einstellungen',
    'Run log': 'Laufprotokoll',
    Setup: 'Einrichtung',
    Send: 'Senden',
    Start: 'Start',
    'Check program': 'Programm prüfen',
    'Run screen': 'Laufansicht',
    'Open G-code': 'G-Code öffnen',
    'No program loaded': 'Kein Programm geladen',
    'Export CSV': 'CSV exportieren',
    'Clear log': 'Protokoll leeren',
    'Job queue': 'Auftragsliste',
    'Run the queue': 'Liste abarbeiten',
    'Run the rest': 'Rest abarbeiten',
    'Run it again': 'Erneut abarbeiten',
    'Stop the queue': 'Liste stoppen',
    'Run options': 'Laufoptionen',
    Parts: 'Teile',
    'Rod length (mm)': 'Stablänge (mm)',
    'Shop-floor': 'Werkstatt',
    'Measure this part': 'Dieses Teil messen',
    'Save measurements': 'Messwerte speichern',
    'Load the resume program': 'Fortsetzungsprogramm laden',
    'Run again': 'Nochmal',
    'Looks right — send': 'Passt — senden',
    'Closest moment': 'Engste Stelle',
    "Don't show this again": 'Nicht mehr anzeigen',
    'Charts appear after a few runs.': 'Diagramme erscheinen nach einigen Läufen.',
    'Time per finished part': 'Zeit pro fertigem Teil',
    'Where runs stopped': 'Wo Läufe gestoppt wurden',
    'Springback drift': 'Rückfederungs-Drift',
    Part: 'Teil',
    App: 'App',
    Theme: 'Design',
    Language: 'Sprache',
    Light: 'Hell',
    Dark: 'Dunkel',
    'Follow the system': 'Wie das System',
    'High contrast': 'Hoher Kontrast',
    'Reduce motion (no animations)': 'Weniger Bewegung (keine Animationen)',
    'Chime when a long task finishes': 'Signalton, wenn eine lange Aufgabe fertig ist',
    'Take the tour again': 'Rundgang erneut starten',
    'Undo the last settings change': 'Letzte Einstellungsänderung rückgängig',
    'Find a setting…': 'Einstellung suchen…',
    'Find a setting': 'Einstellung suchen',
    'Settings sections': 'Einstellungsbereiche',
    'Machine and tooling': 'Maschine und Werkzeug',
    Motion: 'Bewegung',
    'Safety and prompts': 'Sicherheit und Abfragen',
    'Board (GRBL)': 'Steuerplatine (GRBL)',
    Speeds: 'Geschwindigkeiten',
    'Material data': 'Werkstoffdaten',
    'Wire cutter': 'Drahtschneider',
    'Lid switch': 'Deckelschalter',
    'Feed (mm/min)': 'Vorschub (mm/min)',
    'Pin lift (mm/min)': 'Stifthub (mm/min)',
    'Bending (°/min)': 'Biegen (°/min)',
    'Head turn (°/min)': 'Kopfdrehung (°/min)',
    'Clearance margin (mm)': 'Sicherheitsabstand (mm)',
    'Reset to defaults': 'Auf Standard zurücksetzen',
    'Spring steel': 'Federstahl',
    'Stainless steel': 'Edelstahl',
    'Mild steel': 'Baustahl',
    Aluminium: 'Aluminium',
    Brass: 'Messing',
    Copper: 'Kupfer',
    Titanium: 'Titan',
    'Music wire': 'Klaviersaitendraht',
    'Galvanised steel': 'Verzinkter Stahl',
    'Phosphor bronze': 'Phosphorbronze',
    'Elastic modulus (GPa)': 'E-Modul (GPa)',
    'Tensile strength (MPa)': 'Zugfestigkeit (MPa)',
    Yield: 'Streckgrenze',
    Pins: 'Stifte',
    'Disc (Z)': 'Biegescheibe (Z)',
    'Lift (Y)': 'Hub (Y)',
    'Head (A)': 'Kopf (A)',
    Axes: 'Achsen',
    Axis: 'Achse',
    Command: 'Befehl',
    Status: 'Status',
    Shift: 'Umschalt',
    Esc: 'Esc',
    or: 'oder',
    end: 'Ende',
    start: 'Anfang',
    tail: 'Ende',
    collision: 'Kollision',
    contact: 'Kontakt',
    None: 'Keine',
    'Other…': 'Andere…',
    optional: 'optional',
    'saved in this browser only': 'nur in diesem Browser gespeichert',
    'Waiting for you': 'Wartet auf dich',
    Straights: 'Geraden',
    Locks: 'Sperren',
    Measurements: 'Messungen',
    'Lead-in': 'Anfang',
    Tail: 'Ende',
    Create: 'Erstellen',
    Shapes: 'Formen',
    SHAPES: 'FORMEN',
    Modify: 'Ändern',
    Constrain: 'Bedingungen',
    Inspect: 'Prüfen',
    'No errors': 'Keine Fehler',
    Origin: 'Ursprung',
    'Send to Control…': 'Senden…',
    Skip: 'Überspringen',
    Finish: 'Abschließen',
    'Replay getting started tour': 'Einführungsrundgang wiederholen',
    'Disconnect in Control, then choose Help → Replay getting started tour.':
      'Trennen Sie die Verbindung in der Steuerung und wählen Sie danach Hilfe → Einführungsrundgang wiederholen.',
    '1 / 3 · Design': '1 / 3 · Entwurf',
    '2 / 3 · Program': '2 / 3 · Programm',
    '3 / 3 · Control': '3 / 3 · Steuerung',
    'Use File to create, open or import a part. For a quick start, open Shapes → Examples and choose L bracket.':
      'Über Datei können Sie ein Teil erstellen, öffnen oder importieren. Für den Einstieg wählen Sie unter Formen → Beispiele den L-Winkel (L bracket).',
    'Program simulates your part. In Plan, choose More actions → Simulate again to rerun it. Review Bends for the bend order and Closest approach for small gaps or contact.':
      'Programm simuliert Ihr Teil. Wählen Sie unter Plan → Weitere Aktionen den Eintrag Erneut simulieren. Prüfen Sie unter Biegungen die Reihenfolge und unter Kleinster Abstand enge Stellen oder Berührungen.',
    'The status chip shows simulation progress and results. In compact view, scroll below the preview to Plan → More actions to rerun. Check Bends for the bend order and Closest approach for small gaps or contact.':
      'Die Statusanzeige zeigt Fortschritt und Ergebnis der Simulation. Scrollen Sie in der kompakten Ansicht unter die Vorschau zu Plan → Weitere Aktionen, um erneut zu simulieren. Prüfen Sie unter Biegungen die Reihenfolge und unter Kleinster Abstand enge Stellen oder Berührungen.',
    'Control takes your reviewed plan from simulation to running a job. Choose Try the simulator to practise the workflow without a machine.':
      'In der Steuerung können Sie aus dem geprüften Plan einen Auftrag ausführen. Wählen Sie Simulator ausprobieren, um den Ablauf ohne Maschine zu üben.',
    'Take the tour': 'Rundgang starten',
    'Tour of this workspace': 'Rundgang durch diesen Bereich',
    'Keyboard shortcuts': 'Tastenkürzel',
    'Self-test': 'Selbsttest',
    'Clearance colours': 'Abstandsfarben',
    'Safe ranges': 'Sichere Bereiche',
    any: 'beliebig',
    'Where next': 'Wohin weiter',
    'Why?': 'Warum?',
    Examples: 'Beispiele',
    'How this machine collides': 'Wie diese Maschine kollidiert',
    'Examples that bend well': 'Gut biegbare Beispiele',
    Open: 'Öffnen',
    'More tools': 'Mehr Werkzeuge',
    'Fewer tools': 'Weniger Werkzeuge',
    'Feed monitor': 'Vorschubmessung',
    'Correct the feed length': 'Vorschublänge korrigieren',
    'Change the rod': 'Stange wechseln',
    'Cut off the scrap': 'Reststück abschneiden',
    'Feed stopped': 'Vorschub gestoppt',
    'Stop the part': 'Teil abbrechen',
    Continue: 'Weiter',
    'Check the first part before making the rest':
      'Erstes Teil prüfen, bevor der Rest gefertigt wird',
    'Looks right — make the rest': 'Passt – Rest fertigen',
    'Correct and make the next': 'Korrigieren und nächstes fertigen',
    'Machine tests…': 'Maschinentests…',
    'Machine tests': 'Maschinentests',
    'On the machine': 'An der Maschine',
    'Recent messages': 'Letzte Meldungen',
    'No setting matches': 'Keine Einstellung passt',
    'Open a program': 'Programm öffnen',
    'Homing…': 'Referenzfahrt…',
    'Run…': 'Starten…',
    Resume: 'Fortsetzen',
    Pause: 'Pause',
    Home: 'Referenzfahrt',
    Unlock: 'Entsperren',
    Connect: 'Verbinden',
    'Connecting…': 'Verbinde…',
    Stop: 'Stopp',
    'Not homed since connecting.': 'Seit dem Verbinden keine Referenzfahrt.',
    'Open a G-code file, or press Send to Control in Program.':
      'G-Code-Datei öffnen oder in Programm „An Steuerung senden“ drücken.',
    'Shop mode: dark, high contrast, bigger text and buttons for use at the machine':
      'Werkstattmodus: dunkel, kontrastreich, größere Schrift und Tasten für die Arbeit an der Maschine',
    Feed: 'Vorschub',
    'Pin lift': 'Stifthub',
    Bend: 'Biegen',
    Rotate: 'Drehen',
    'Blue: the wire then; grey: the machine.':
      'Blau: der Draht zu diesem Zeitpunkt; grau: die Maschine.',
    'Choose folder…': 'Ordner wählen…',
    'Change…': 'Ändern…',
    'No folder chosen': 'Kein Ordner gewählt',
    'Type the path instead': 'Pfad stattdessen eingeben',
    Use: 'Übernehmen',
    'Choose the CAD export folder': 'CAD-Exportordner wählen',
    'Use this folder': 'Diesen Ordner verwenden',
    Cancel: 'Abbrechen',
    'The wire — always left out': 'Der Draht – wird immer weggelassen',
    '3D view': '3D-Ansicht',
    'Operator (where you stand)': 'Bediener (Ihr Standpunkt)',
    'Add to the job queue': 'Zur Auftragsliste hinzufügen',
    'Download the G-code': 'G-Code herunterladen',
    'Setup sheet for the operator': 'Rüstblatt für den Bediener',
    'Simulate again': 'Erneut simulieren',
    'More actions': 'Weitere Aktionen',
    'Calibrate it for accurate angles': 'Kalibrieren Sie sie für genaue Winkel',
    'Connection settings': 'Verbindungseinstellungen',
    'Hide connection settings': 'Verbindungseinstellungen ausblenden',
    'Run history': 'Laufverlauf',
    'Open the plan in Program': 'Plan im Programm öffnen',
    'Fix the geometry…': 'Geometrie korrigieren…',
    'Machine limits': 'Maschinengrenzen',
    'Shapes ▾': 'Formen ▾',
    'Drag point · Orbit · Right-drag pan · L to draw':
      'Punkt ziehen · Drehen · Rechtsklick schieben · L zum Zeichnen',
    'Open from the library…': 'Aus der Bibliothek öffnen…',
    'Drop file to open': 'Datei zum Öffnen hier ablegen',
    'Part: STEP, DXF, SVG, LRA, JSON, CSV, XYZ, TXT · G-code: NC, GCODE, GC, TAP':
      'Teil: STEP, DXF, SVG, LRA, JSON, CSV, XYZ, TXT · G-Code: NC, GCODE, GC, TAP',
    'Unsupported file type': 'Nicht unterstützter Dateityp',
    'Drop a part file (STEP, DXF, SVG, LRA, JSON, CSV, XYZ, TXT) or G-code (.nc, .gcode, .gc, .tap).':
      'Ziehen Sie eine Teildatei (STEP, DXF, SVG, LRA, JSON, CSV, XYZ, TXT) oder G-Code (.nc, .gcode, .gc, .tap) hierher.',
    'Loaded G-code in Control': 'G-Code in Steuerung geladen',
    'That file is over 20 MB': 'Diese Datei ist größer als 20 MB',
    'That file could not be read': 'Diese Datei konnte nicht gelesen werden',
    'Control workspace is not ready yet.': 'Der Steuerungsbereich ist noch nicht bereit.',
    'Import input is not available.': 'Das Importfeld ist nicht verfügbar.',
    'Switch to Dark mode': 'Zum Dunkelmodus wechseln',
    'Switch to Light mode': 'Zum Hellmodus wechseln',
    'Toggle Light and Dark mode': 'Zwischen Hell- und Dunkelmodus wechseln',
    'Design issues': 'Entwurfsprobleme',
    'Close issues': 'Probleme schließen',
    'No issues found for this machine.': 'Keine Probleme für diese Maschine gefunden.',
    'No issues in the drawing. The check on the machine is still running.':
      'Keine Probleme in der Zeichnung. Die Prüfung auf der Maschine läuft noch.',
    'No issues in the drawing. It was not checked on the machine.':
      'Keine Probleme in der Zeichnung. Auf der Maschine wurde sie nicht geprüft.',
    ISSUES: 'PROBLEME',
    Error: 'Fehler',
    Warning: 'Warnung',
    Note: 'Hinweis',
    Focus: 'Fokus',
    Warnings: 'Warnungen',
    Details: 'Details',
    'Tight bend radius: may crack': 'Enger Biegeradius: Rissgefahr',
    'Too much bending force: the bend would likely stall':
      'Zu viel Biegekraft: Die Biegung würde wahrscheinlich blockieren',
    'Bending force is over the gearbox rating': 'Biegekraft über der Nennlast des Getriebes',
    'Click to see it.': 'Zum Ansehen klicken.',
  };
  /* short lines in Program › Plan that carry numbers, so they can't be looked up whole */
  const bend = (n, p, k, of) => `Biegung ${n} (Punkt ${p})${k ? `, Schritt ${k} von ${of}` : ''}`;
  const BEND = String.raw`^Bend (\d+) \(point (\d+)\)(?:, step (\d+) of (\d+))?: `;
  const RX = [
    ...[
      ['straight too short for the pins', 'Gerade zu kurz für die Stifte'],
      ["the wire doesn't reach the pins", 'Der Draht erreicht die Stifte nicht'],
      ['angle too large for the pins', 'Winkel zu groß für die Stifte'],
    ].map(([en, de]) => [
      new RegExp(`${BEND}${en}$`),
      (_, n, p, k, of) => `${bend(n, p, k, of)}: ${de}`,
    ]),
    [
      /^(Segment \d+–\d+): the bends at each end overlap$/,
      '$1: Die Biegungen an beiden Enden überlappen',
    ],
    [
      /^Accuracy: (\d+) of (\d+) critical out of tolerance$/,
      'Genauigkeit: $1 von $2 kritischen Maßen außerhalb der Toleranz',
    ],
  ];
  /* a name in a longer text ("Undo: Duplicate") may be one of these labels */
  if (window.WBTextTable) window.WBTextTable.useLabels(D);
  /* the safety text with numbers and names in it (safety-de.js): the pre-flight items, refusals, prompts, alarms */
  const safety = (k) => (k && window.WBSafetyDE ? window.WBSafetyDE.translate(k) : null);
  /* the changing text of a normal job (text-de.js): checks, the next step, plan notes, bend list, run screen */
  const job = (k) => (k && window.WBTextDE ? window.WBTextDE.translate(k) : null);
  /* everything else, one table per part of the app (text-de-*.js): the page's own text and hover help, … */
  const TABLES = [
    'WBTextDEPage',
    'WBTextDEProgram',
    'WBTextDEControl',
    'WBTextDESetup',
    'WBTextDEDesign',
  ];
  const rest = (k) => {
    for (const name of TABLES) {
      const s = k && window[name] ? window[name].translate(k) : null;
      if (s) return s;
    }
    return null;
  };
  const others = (k) => safety(k) || job(k) || rest(k);
  /* never translated: code, G-code, the console, and anything marked with the standard translate="no" */
  const SKIP = 'script,style,textarea,code,pre,#clog,#pG,#cInfo,.gc,.raw,[translate="no"]';
  const dec = (s) => s.replace(/(?<![\d.\w])(\d+)\.(\d+)(?![.\d])/g, '$1,$2');
  function fixText(n) {
    const pe = n.parentElement;
    if (!pe || pe.closest(SKIP)) return;
    const o = n.nodeValue;
    let t = o;
    const k = t.trim();
    /* a word that means something else in this place (Run on the state pill is the machine's state, on a button
       it starts something): the element names the place in data-de, and a table has the row "place: word" */
    const placed = k && pe.dataset.de ? rest(`${pe.dataset.de}: ${k}`) : null;
    /* a function as the replacement: in a plain text "$$" (a GRBL command) would come out as one "$" */
    if (placed) t = t.replace(k, () => placed);
    else if (k && D[k]) t = t.replace(k, () => D[k]);
    else {
      const x = RX.find(([re]) => re.test(k));
      if (x) t = t.replace(k, () => k.replace(x[0], x[1]));
      else {
        const s = others(k);
        if (s) t = t.replace(k, () => s);
      }
    }
    t = dec(t);
    if (t === o) return;
    /* the English text stays on the element as its key (data-en), so code never has to read the German */
    if (!pe.dataset.en) {
      const en = pe.textContent.trim();
      if (en.length <= 200) pe.dataset.en = en;
    }
    n.nodeValue = t;
  }
  /* hover help and the names screen readers say */
  const HELP = ['title', 'aria-label', 'placeholder', 'data-tip'];
  function fixEl(e) {
    for (const a of HELP) {
      const v = e.getAttribute(a);
      if (v) {
        const k = v.trim();
        const s = D[k] || others(k);
        if (s) e.setAttribute(a, dec(s));
      }
    }
    if (e.tagName === 'OPTION') {
      const k = e.textContent.trim();
      /* an option without a value of its own is its text: only the table's short labels are safe there */
      const s = D[k] || (e.hasAttribute('value') ? others(k) : null);
      if (s) e.textContent = D[k] ? s : dec(s);
    }
  }
  function walk(r) {
    if (r.nodeType === 3) return fixText(r);
    if (r.nodeType !== 1 || (r.closest && r.closest(SKIP))) return;
    fixEl(r);
    r.querySelectorAll('[title],[aria-label],[placeholder],[data-tip],option').forEach(fixEl);
    const w = document.createTreeWalker(r, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) fixText(n);
  }
  let busy = false;
  function start() {
    walk(document.body);
    const observer = new MutationObserver((ms) => {
      if (busy) return;
      busy = true;
      try {
        for (const m of ms) {
          if (m.type === 'characterData') {
            const p = m.target.parentElement;
            if (p && p.dataset.en && p.childNodes.length === 1) delete p.dataset.en;
            fixText(m.target);
          } else if (m.type === 'attributes') fixEl(m.target);
          else {
            if (
              m.target.nodeType === 1 &&
              m.target.dataset &&
              m.target.dataset.en &&
              (m.addedNodes.length || m.removedNodes.length)
            )
              delete m.target.dataset.en;
            m.addedNodes.forEach(walk);
          }
        }
      } finally {
        busy = false;
        /* what was just written is German: it must not come back here as if the page had written it, or a row
           that happens to fit German text would be applied to its own result, again and again */
        observer.takeRecords();
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      /* hover help that the page changes later, such as a button's reason for being off */
      attributes: true,
      attributeFilter: HELP,
    });
  }
  // deferred script (index.html): DOMContentLoaded is still to come, though readyState already says 'interactive'
  document.addEventListener('DOMContentLoaded', start);
  window.WBI18N = {
    lang: 'de',
    /* the German of a piece of text, or the text itself: for code that writes where the observer does not look
       (the console's own notes, a canvas); numbers keep their point */
    t: (k) => D[k] || others(k) || k,
    /* the German of text that does not pass the page, where the page's observer cannot reach it: a file, a
       notification, a name the app gives (WBU.say). With a place only that place's rows count */
    say: (text, place) => {
      const k = String(text).trim();
      const s = k && (place ? rest(`${place}: ${k}`) : D[k] || others(k));
      return dec(s || String(text));
    },
    /* the English text of an element, whatever the page shows */
    en: (el) => (el ? el.dataset.en || el.textContent : ''),
  };
})();
