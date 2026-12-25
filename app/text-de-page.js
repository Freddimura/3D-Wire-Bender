/* Wire Bender: the page's own text in German (no DOM; also runs in Node for the tests): what index.html itself
   holds and i18n.js's table of labels does not, above all the hover help (title, the "?" bubbles), the names a
   screen reader says (aria-label), the grey examples in empty fields (placeholder), list options and the longer
   explanations. One row per piece of text, as i18n.js meets it on the page: a sentence that the markup cuts with
   a key name or a code word is several rows. tests/text-de-page.test.js reads index.html and fails when a piece
   of it has no German here, in i18n.js or in SAME. Numbers keep the decimal point; i18n.js writes the comma. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const table = /** @type {any} */ (root).WBTextTable || (load ? load('./text-de-table.js') : null);

  /** @type {Array<[string, string]>} */
  const ROWS = [
    /* the top bar */
    ['Undo (Ctrl+Z)', 'Rückgängig (Strg+Z)'],
    ['Redo (Ctrl+Shift+Z)', 'Wiederholen (Strg+Umschalt+Z)'],
    [
      'History: every change, click one to go back to it',
      'Verlauf: jede Änderung; ein Klick geht zu ihr zurück',
    ],
    [
      'Settings: machine, tooling, motion, safety, board and app',
      'Einstellungen: Maschine, Werkzeug, Bewegung, Sicherheit, Steuerplatine und App',
    ],
    ['Help: tour, keyboard shortcuts, self-test', 'Hilfe: Tour, Tastenkürzel, Selbsttest'],
    /* Design: the ribbon */
    ['WIRE DESIGN', 'DRAHTENTWURF'],
    [
      'Select, move and edit points (S). Double-click a bend for its radius.',
      'Punkte auswählen, verschieben und bearbeiten (S). Doppelklick auf eine Biegung ändert ihren Radius.',
    ],
    [
      'Draw the wire point by point on a plane (D)',
      'Den Draht Punkt für Punkt auf einer Ebene zeichnen (D)',
    ],
    [
      'Add a bend and a straight at the end of the wire',
      'Eine Biegung und eine Gerade am Drahtende anfügen',
    ],
    [
      'Coil, rectangle, polygon, zigzag, bracket and the examples',
      'Spirale, Rechteck, Vieleck, Zickzack, Halter und die Beispiele',
    ],
    [
      'Helical coil made of step-bent arcs: diameter, pitch, turns, legs',
      'Schraubenförmige Spirale aus schrittgebogenen Bögen: Durchmesser, Teilung, Windungen, Schenkel',
    ],
    ['Rectangular frame, open at the ends', 'Rechteckiger Rahmen, an den Enden offen'],
    ['Regular polygon with N sides', 'Regelmäßiges Vieleck mit N Seiten'],
    ['Flat wave of straight legs', 'Flache Welle aus geraden Schenkeln'],
    ['3D bracket with four bends in three planes', '3D-Halter mit vier Biegungen in drei Ebenen'],
    [
      'Starter parts that bend well on this machine, with notes on why',
      'Einstiegsteile, die sich auf dieser Maschine gut biegen lassen, mit Hinweisen, warum',
    ],
    [
      'Machine radius or a larger radius made by step bending (R). Or double-click a bend.',
      'Maschinenradius oder ein größerer Radius durch Schrittbiegen (R). Oder Doppelklick auf eine Biegung.',
    ],
    ['Insert a point after the selected one', 'Einen Punkt nach dem ausgewählten einfügen'],
    ['Delete the selected point', 'Den ausgewählten Punkt löschen'],
    ['Scale the part', 'Das Teil skalieren'],
    ['Move the start point to the origin', 'Den Startpunkt in den Ursprung verschieben'],
    [
      'Lock the length of the straight ending at the selected point',
      'Die Länge der Geraden sperren, die am ausgewählten Punkt endet',
    ],
    ['Lock the bend angle at the selected point', 'Den Biegewinkel am ausgewählten Punkt sperren'],
    [
      'Keep the straight ending at the selected point along X, Y or Z',
      'Die Gerade, die am ausgewählten Punkt endet, entlang X, Y oder Z halten',
    ],
    ['Named sizes like W that locks can use', 'Benannte Maße wie W, die Sperren verwenden können'],
    ['CONSTRAIN', 'BEDINGUNGEN'],
    [
      'Distance or angle between points on the wire (M)',
      'Abstand oder Winkel zwischen Punkten auf dem Draht (M)',
    ],
    [
      'Geometry helper: simulates the part and finds the smallest change to the drawing that lets the machine bend it',
      'Geometriehelfer: simuliert das Teil und findet die kleinste Änderung an der Zeichnung, mit der die Maschine es biegen kann',
    ],
    ['2D drawing with dimensions, as PDF or SVG', '2D-Zeichnung mit Maßen, als PDF oder SVG'],
    ['STEP, DXF, SVG, LRA, JSON or CSV', 'STEP, DXF, SVG, LRA, JSON oder CSV'],
    ['Saved parts, folders and versions', 'Gespeicherte Teile, Ordner und Versionen'],
    ['INSERT', 'EINFÜGEN'],
    [
      'JSON, CSV, LRA table, DXF 3D, STL or a 2D drawing',
      'JSON, CSV, LRA-Tabelle, DXF 3D, STL oder eine 2D-Zeichnung',
    ],
    [
      'Show or hide the advanced tools (constraints, measure, drawing, import/export buttons, the timeline…)',
      'Die erweiterten Werkzeuge ein- oder ausblenden (Bedingungen, Messen, Zeichnung, Import und Export, der Verlauf …)',
    ],
    ['Show or hide the browser tree', 'Den Browserbaum ein- oder ausblenden'],
    [
      'Show or hide the panel with points, checks, machine and library',
      'Den Bereich mit Punkten, Prüfungen, Maschine und Bibliothek ein- oder ausblenden',
    ],
    /* Design: the 3D view and the bends bar */
    ['Issue', 'Problem'],
    ['YZ plane (3, or Shift+3)', 'YZ-Ebene (3 oder Umschalt+3)'],
    ['XZ plane (2, or Shift+2)', 'XZ-Ebene (2 oder Umschalt+2)'],
    ['XY plane (1, or Shift+1)', 'XY-Ebene (1 oder Umschalt+1)'],
    ['Loading the 3D engine…', 'Die 3D-Darstellung wird geladen…'],
    ['SKETCH', 'SKIZZE'],
    [
      'Plane for the next line. Press P to pick again.',
      'Ebene für die nächste Linie. P wählt neu.',
    ],
    ['Home view', 'Ausgangsansicht'],
    ['Home view (H)', 'Ausgangsansicht (H)'],
    ['Fit to the part', 'Auf das Teil einpassen'],
    ['Fit to the part (F)', 'Auf das Teil einpassen (F)'],
    ['Dimensions in the view', 'Maße in der Ansicht'],
    ['Grid and axes', 'Raster und Achsen'],
    ['Snap step', 'Rasterschritt'],
    ['Snap 0.5', 'Raster 0.5'],
    ['Snap 1', 'Raster 1'],
    ['Snap 5', 'Raster 5'],
    ['Snap 10', 'Raster 10'],
    ['Fix all', 'Alle korrigieren'],
    ['Bends, in wire order', 'Biegungen in Drahtreihenfolge'],
    ['Go to the start', 'Zum Anfang'],
    ['Step back', 'Schritt zurück'],
    ['Step back (Ctrl+Z)', 'Schritt zurück (Strg+Z)'],
    ['Step forward', 'Schritt vor'],
    ['Go to the end', 'Zum Ende'],
    /* Design: the side panel (wire, points, dimensions, library, import and export) */
    ['Annealed steel (tie wire)', 'Geglühter Stahl (Bindedraht)'],
    ['Stainless steel 316', 'Edelstahl 316'],
    ['Material name', 'Werkstoffname'],
    ['e.g. Inconel 625', 'z. B. Inconel 625'],
    [
      'Add bends the wire at its current end, then feeds the length. The axis buttons extend straight to a new point. You can also press D and click in the 3D view.',
      '„Hinzufügen“ biegt den Draht an seinem jetzigen Ende und schiebt dann die Länge vor. Die Achsentasten verlängern gerade zu einem neuen Punkt. Sie können auch D drücken und in die 3D-Ansicht klicken.',
    ],
    [
      "Lock a straight's length, a bend's angle, or make a straight run along X, Y or Z. Select a point first: the lock applies to the segment ending at that point, or to its bend. Locked values can be numbers or formulas of the parameters below (W, W/2 + 5). When you drag or type, the point you edit stays put and the rest of the part moves to keep the locks.",
      'Sperren Sie die Länge einer Geraden, den Winkel einer Biegung, oder lassen Sie eine Gerade entlang X, Y oder Z laufen. Wählen Sie zuerst einen Punkt: die Sperre gilt für den Schenkel, der an diesem Punkt endet, oder für seine Biegung. Gesperrte Werte können Zahlen oder Formeln aus den Parametern unten sein (W, W/2 + 5). Beim Ziehen oder Eintippen bleibt der bearbeitete Punkt stehen, und der Rest des Teils bewegt sich so, dass die Sperren gelten.',
    ],
    ['Along an axis', 'Entlang einer Achse'],
    [
      'Named sizes for a family of parts. Change W here and every lock that uses W follows.',
      'Benannte Maße für eine Teilefamilie. Ändern Sie hier W, und jede Sperre, die W verwendet, folgt.',
    ],
    [
      'One design, a table of sizes: each row sets the parameters; save every row as its own part',
      'Ein Entwurf, eine Tabelle mit Größen: jede Zeile setzt die Parameter; jede Zeile lässt sich als eigenes Teil speichern',
    ],
    [
      'A new part that is the mirror image of this one (left/right hand pair)',
      'Ein neues Teil als Spiegelbild von diesem (linkes und rechtes Teil eines Paars)',
    ],
    [
      'Bring the last point back to the first, so the ends meet (ring, frame). The ends may touch.',
      'Den letzten Punkt zum ersten zurückführen, sodass sich die Enden treffen (Ring, Rahmen). Die Enden dürfen sich berühren.',
    ],
    ['Bend pin can bend both ways', 'Der Biegestift kann in beide Richtungen biegen'],
    [
      "These limits drive the checks on this page. They're saved with this page.",
      'Diese Grenzen bestimmen die Prüfungen auf dieser Seite. Sie werden mit dieser Seite gespeichert.',
    ],
    ['This part', 'Dieses Teil'],
    [
      'Folder, tags and notes are saved with the part and searchable in the library. Saving again keeps the previous geometry as a version (the last 10).',
      'Ordner, Schlagworte und Notizen werden mit dem Teil gespeichert und lassen sich in der Bibliothek suchen. Erneutes Speichern behält die vorige Geometrie als Version (die letzten 10).',
    ],
    ['e.g. Customer A', 'z. B. Kunde A'],
    ['hook, prototype', 'Haken, Prototyp'],
    ['Search name, material, tag, note', 'Name, Werkstoff, Schlagwort oder Notiz suchen'],
    ['Export library', 'Bibliothek exportieren'],
    ['Import library', 'Bibliothek importieren'],
    [
      "STEP (.step/.stp): a bent round wire as a solid; the page finds the wire and reads its bend points, radii and diameter. DXF and SVG: a 2D outline of lines, arcs and polylines (arcs and rounded corners become bends with their radius). LRA (.lra or a table with feed, rotation and bend columns). This page's JSON, or CSV/XYZ text with one point per line (x, y, z, optional radius).",
      'STEP (.step/.stp): ein gebogener Runddraht als Volumenkörper; die Seite findet den Draht und liest seine Biegepunkte, Radien und den Durchmesser. DXF und SVG: ein 2D-Umriss aus Linien, Bögen und Polylinien (Bögen und gerundete Ecken werden zu Biegungen mit ihrem Radius). LRA (.lra oder eine Tabelle mit Spalten für Vorschub, Drehung und Biegung). Das JSON dieser Seite oder CSV/XYZ-Text mit einem Punkt je Zeile (x, y, z, Radius wahlweise).',
    ],
    ['Import file', 'Datei importieren'],
    [
      '2D drawing: front, top and side views with dimensions, the bend tables and a title block, as PDF or SVG. JSON keeps everything, including bend corrections, locks and parameters. CSV is the bend points. LRA is the bend table (feed, rotation, bend, radius). DXF is the centreline as a 3D polyline with the bend arcs, for CAD. STEP is the wire as an exact solid (cylinders, bends and end caps) to place in a CAD assembly. STL is the wire as a mesh, for 3D printing a gauge or for renders.',
      '2D-Zeichnung: Vorder-, Drauf- und Seitenansicht mit Maßen, den Biegetabellen und einem Schriftfeld, als PDF oder SVG. JSON behält alles, auch Biegekorrekturen, Sperren und Parameter. CSV enthält die Biegepunkte. LRA ist die Biegetabelle (Vorschub, Drehung, Biegung, Radius). DXF ist die Mittellinie als 3D-Polylinie mit den Biegebögen, für CAD. STEP ist der Draht als exakter Volumenkörper (Zylinder, Biegungen und Endkappen) zum Einsetzen in eine CAD-Baugruppe. STL ist der Draht als Netz, für eine 3D-gedruckte Lehre oder für Bilder.',
    ],
    ['LRA table', 'LRA-Tabelle'],
    ['STEP solid', 'STEP-Volumenkörper'],
    ['STL solid', 'STL-Volumenkörper'],
    ['2D drawing (PDF)', '2D-Zeichnung (PDF)'],
    /* Control: the run screen and the safety bar */
    [
      'Shop-floor mode: big buttons and text, screen kept awake',
      'Werkstattmodus: große Tasten und Schrift, der Bildschirm bleibt an',
    ],
    [
      'Back to Control (Esc). The program keeps running.',
      'Zurück zur Steuerung (Esc). Das Programm läuft weiter.',
    ],
    ['Axis positions', 'Achspositionen'],
    ['Before you start', 'Vor dem Start'],
    ['Held: the machine is off the plan', 'Angehalten: die Maschine weicht vom Plan ab'],
    [
      'Check the wire and the axes. Resume carries on; Stop ends the program.',
      'Prüfen Sie den Draht und die Achsen. „Fortsetzen“ macht weiter, „Stopp“ beendet das Programm.',
    ],
    ['Resume anyway', 'Trotzdem fortsetzen'],
    [
      'The machine kept its position (stopped with Stop; no alarm, no power loss)',
      'Die Maschine hat ihre Position behalten (mit Stopp angehalten; kein Alarm, kein Stromausfall)',
    ],
    [
      'The part stays in the machine. The resume program sets X to where the wire is, lowers the pins, turns the head and the disc to the start of that bend (checked against the part made so far), raises the pins and carries on.',
      'Das Teil bleibt in der Maschine. Das Fortsetzungsprogramm setzt X auf die Stelle, an der der Draht steht, senkt die Stifte, dreht Kopf und Biegescheibe an den Anfang dieser Biegung (gegen das bisher gefertigte Teil geprüft), hebt die Stifte und macht weiter.',
    ],
    [
      'Measure each bend (a protractor or the photo measurement in Program). Correct sends the differences into this part’s bends and makes the next one; it is checked again until you say it looks right.',
      'Messen Sie jede Biegung (mit einem Winkelmesser oder der Fotomessung in Programm). „Korrigieren“ überträgt die Abweichungen in die Biegungen dieses Teils und fertigt das nächste; es wird wieder geprüft, bis Sie sagen, dass es passt.',
    ],
    ['optional', 'wahlweise'],
    ['Feed override minus 10%', 'Vorschub-Override minus 10 %'],
    ['Feed override plus 10%', 'Vorschub-Override plus 10 %'],
    ['Machine control', 'Maschinensteuerung'],
    ['Machine state and stop', 'Maschinenzustand und Stopp'],
    [
      'Stops the running program (or holds any other motion). Key: Esc while moving',
      'Stoppt das laufende Programm (oder hält jede andere Bewegung an). Taste: Esc während der Bewegung',
    ],
    [
      'Holds the motion (feed hold), or resumes it. Key: Space while moving',
      'Hält die Bewegung an (Vorschubhalt) oder setzt sie fort. Taste: Leertaste während der Bewegung',
    ],
    ['Keyboard jog on', 'Tippen mit der Tastatur ist an'],
    /* Control: connection, program, the Expert panels, jog and actions */
    [
      'Connect to the bender over USB, or try everything on the built-in simulator first — it behaves like GRBL with 4 axes.',
      'Verbinden Sie die Biegemaschine über USB, oder probieren Sie alles zuerst am eingebauten Simulator aus: er verhält sich wie GRBL mit 4 Achsen.',
    ],
    [
      'Use a short shielded USB cable (under 1.8 m, ideally with ferrites) and plug it straight into the computer, not a hub.',
      'Verwenden Sie ein kurzes, geschirmtes USB-Kabel (unter 1.8 m, am besten mit Ferriten) und stecken Sie es direkt in den Computer, nicht in einen Hub.',
    ],
    ['The Rabbit Board talks through a Silicon Labs', 'Das Rabbit Board spricht über einen'],
    [
      'USB-serial chip. Windows and older Macs need the CP210x VCP driver from Silicon Labs (silabs.com → USB to UART bridge VCP drivers).',
      'USB-Seriell-Chip von Silicon Labs. Windows und ältere Macs brauchen den CP210x-VCP-Treiber von Silicon Labs (silabs.com → USB to UART bridge VCP drivers).',
    ],
    [
      'recent macOS versions include a driver for this chip. If you installed the Silicon Labs driver, allow it in System Settings → Privacy & Security, then unplug and replug. The port is listed as',
      'Neuere macOS-Versionen bringen einen Treiber für diesen Chip mit. Wenn Sie den Treiber von Silicon Labs installiert haben, erlauben Sie ihn unter Systemeinstellungen → Datenschutz & Sicherheit, dann aus- und wieder einstecken. Der Anschluss heißt',
    ],
    ['; pick the', '; wählen Sie den mit'],
    ['one.', 'am Anfang.'],
    [
      "Close other programs that may hold the port (UGS, CNCjs, Rabbit's own sender, the Arduino serial monitor).",
      'Schließen Sie andere Programme, die den Anschluss belegen können (UGS, CNCjs, Rabbits eigener Sender, der serielle Monitor von Arduino).',
    ],
    [
      'Baud rate 115200 is the GRBL default. If you see garbage in the console, check that setting.',
      'Die Baudrate 115200 ist der GRBL-Standard. Wenn in der Konsole Zeichensalat steht, prüfen Sie diese Einstellung.',
    ],
    ['USB serial', 'USB seriell'],
    ['Port', 'Anschluss'],
    [
      'Check the board, its settings, the axis directions and homing',
      'Die Steuerplatine, ihre Einstellungen, die Achsrichtungen und die Referenzfahrt prüfen',
    ],
    [
      "Run through GRBL's check mode, with no motion",
      'Im Prüfmodus von GRBL durchlaufen lassen, ohne Bewegung',
    ],
    [
      'Big controls, the machine in 3D and readable prompts',
      'Große Bedienelemente, die Maschine in 3D und gut lesbare Aufforderungen',
    ],
    ['Command, e.g. $$ or G0 X10', 'Befehl, z. B. $$ oder G0 X10'],
    ['Command history and realtime keys', 'Befehlsverlauf und Echtzeittasten'],
    [
      'Up and down arrows recall earlier commands. ? ! and ~ are sent as realtime commands.',
      'Die Pfeile nach oben und unten holen frühere Befehle zurück. ? ! und ~ werden als Echtzeitbefehle gesendet.',
    ],
    ['Read settings ($$)', 'Einstellungen lesen ($$)'],
    [
      'Edit a value and press Enter to write it to the board.',
      'Einen Wert ändern und Enter drücken schreibt ihn auf die Steuerplatine.',
    ],
    [
      'Every run: when, which part, how it ended and the angles you measured afterwards. Measured angles can also update the springback calibration (run screen, after a part is done).',
      'Jeder Lauf: wann, welches Teil, wie er endete und die Winkel, die Sie danach gemessen haben. Gemessene Winkel können auch die Kalibrierung der Rückfederung verbessern (Laufbildschirm, nachdem ein Teil fertig ist).',
    ],
    [
      'One command per line. Macros also show as buttons in the Jog panel.',
      'Ein Befehl je Zeile. Makros erscheinen auch als Tasten im Bereich Tippbetrieb.',
    ],
    [
      'Name each axis after what it does on the bender (feed, rotate, bend). The names show in the position readout and the jog panel.',
      'Benennen Sie jede Achse nach dem, was sie an der Biegemaschine tut (Vorschub, Drehen, Biegen). Die Namen erscheinen in der Positionsanzeige und im Bereich Tippbetrieb.',
    ],
    [
      'Classic GRBL has a 128-byte buffer, so 127 is the safe value. The board reports its own size when you connect.',
      'Das klassische GRBL hat einen Puffer von 128 Byte, 127 ist also der sichere Wert. Die Steuerplatine meldet ihre eigene Größe beim Verbinden.',
    ],
    ['Receive buffer (bytes)', 'Empfangspuffer (Byte)'],
    ['Protocol', 'Protokoll'],
    ['Character counting (fast)', 'Zeichen zählen (schnell)'],
    ['Send and wait for ok (simple)', 'Senden und auf ok warten (einfach)'],
    ['Remove spaces from program lines', 'Leerzeichen aus Programmzeilen entfernen'],
    [
      'Show every program line and ok in the console',
      'Jede Programmzeile und jedes ok in der Konsole zeigen',
    ],
    ['Jog step sizes', 'Schrittweiten für das Tippen'],
    [
      'Keyboard: left and right arrows move the first axis, up and down the second, Page Up and Page Down the third. Esc cancels a jog.',
      'Tastatur: Pfeil links und rechts bewegen die erste Achse, Pfeil hoch und runter die zweite, Bild auf und Bild ab die dritte. Esc bricht eine Tippbewegung ab.',
    ],
    [
      'Arrow keys jog X and Y, Page Up and Page Down jog Z',
      'Die Pfeiltasten verfahren X und Y, Bild auf und Bild ab verfahren Z',
    ],
    ['Soft reset (Ctrl-X)', 'Soft-Reset (Strg-X)'],
    ['Feed hold (!)', 'Vorschubhalt (!)'],
    ['Cycle start (~)', 'Zyklusstart (~)'],
    [
      'Trim the wire at the nozzle, then set X0 (G92 X0)',
      'Den Draht an der Düse abschneiden, dann X0 setzen (G92 X0)',
    ],
    /* Program: the 3D view and the plan */
    ['Program and bending simulation', 'Programm und Biegesimulation'],
    ['Camera view', 'Kameraansicht'],
    ['Camera or cabinet', 'Kamera oder Gehäuse'],
    [
      'Keep the camera on the bend head while it plays (hides the cabinet)',
      'Die Kamera beim Abspielen auf dem Biegekopf halten (blendet das Gehäuse aus)',
    ],
    [
      'Show the cabinet and other fixed parts (fixed camera)',
      'Das Gehäuse und andere feste Teile zeigen (feste Kamera)',
    ],
    [
      'Where the finished part should end up (hidden while playing)',
      'Wo das fertige Teil am Ende liegen soll (beim Abspielen ausgeblendet)',
    ],
    ['Previous bend (Page Up)', 'Vorige Biegung (Bild auf)'],
    ['Previous move (←)', 'Vorige Bewegung (←)'],
    ['Play or pause (Space)', 'Abspielen oder anhalten (Leertaste)'],
    ['Next move (→)', 'Nächste Bewegung (→)'],
    ['Next bend (Page Down)', 'Nächste Biegung (Bild ab)'],
    ['Simulation time', 'Simulationszeit'],
    [
      'Queue, download, setup sheet, simulate again',
      'Auftragsliste, Herunterladen, Rüstblatt, neu simulieren',
    ],
    [
      'Select a bend number to jump to it in the simulation. Side picks which pin bends; on Auto the planner tries both sides, both ways round for the head, pins down or up while turning, and a pin shift for big bends, and keeps the first plan that clears everything by the margin. The number on the right is the closest the wire gets to the machine during that bend.',
      'Wählen Sie eine Biegungsnummer, um in der Simulation dorthin zu springen. „Seite“ bestimmt, welcher Stift biegt; bei Auto probiert der Planer beide Seiten, beide Drehrichtungen des Kopfs, Stifte unten oder oben beim Drehen und einen Stiftwechsel für große Biegungen, und behält den ersten Plan, der überall den Sicherheitsabstand einhält. Die Zahl rechts ist der kleinste Abstand des Drahts zur Maschine während dieser Biegung.',
    ],
    [
      'Add this part to the Control job queue',
      'Dieses Teil in die Auftragsliste der Steuerung aufnehmen',
    ],
    /* Program: G-code, Tooling, Measure and Machine */
    [
      'A printable page with the bend table, tooling and pictures, for the operator',
      'Eine druckbare Seite mit der Biegetabelle, dem Werkzeug und Bildern, für den Bediener',
    ],
    [
      'Absolute moves (G90). X is the running total of wire fed, zeroed with G92 at the start. Y lifts the pins (0 = down, 10 = up), Z turns the bend disc, A turns the head. M0 lines pause for the operator; their text shows on the run screen. G4 P is in milliseconds on Rabbit GRBL. The file is plain ASCII on purpose: GRBL treats bytes above 127 as real-time commands.',
      'Absolute Bewegungen (G90). X ist die laufende Summe des vorgeschobenen Drahts, am Anfang mit G92 genullt. Y hebt die Stifte (0 = unten, 10 = oben), Z dreht die Biegescheibe, A dreht den Kopf. M0-Zeilen halten für den Bediener an; ihr Text erscheint auf dem Laufbildschirm. G4 P ist bei Rabbit GRBL in Millisekunden. Die Datei ist absichtlich reines ASCII: GRBL behandelt Bytes über 127 als Echtzeitbefehle.',
    ],
    [
      'Springback = k % of the bend + c degrees, added at the disc. The model behind it has two physical parts: the bent zone opens a little (grows with bend radius ÷ wire diameter and strength ÷ stiffness), and the free wire between the nozzle and the pin straightens after being bent elastically (a fixed angle per stroke, so it matters most for step bends). Calibration fits both factors per material from measured bends of any gauge.',
      'Rückfederung = k % der Biegung + c Grad, an der Biegescheibe zugegeben. Das Modell dahinter hat zwei physikalische Teile: die gebogene Zone öffnet sich etwas (wächst mit Biegeradius ÷ Drahtdurchmesser und Festigkeit ÷ Steifigkeit), und der freie Draht zwischen Düse und Stift streckt sich wieder, nachdem er elastisch gebogen wurde (ein fester Winkel je Hub, deshalb zählt er bei Schrittbiegungen am meisten). Die Kalibrierung passt beide Faktoren je Werkstoff aus gemessenen Biegungen beliebiger Drahtstärken an.',
    ],
    [
      'Elastic modulus and strength drive the springback model and the force check. Spring wires get stronger as they get thinner, so their strength follows a size law. Values are typical catalogue numbers.',
      'Elastizitätsmodul und Festigkeit bestimmen das Rückfederungsmodell und die Kraftprüfung. Federdrähte werden fester, je dünner sie sind, ihre Festigkeit folgt also einem Größengesetz. Die Werte sind typische Katalogwerte.',
    ],
    [
      'The bar runs up to the gearbox peak rating. The thin mark is the gearbox nominal rating, the thick one what the bend motor can deliver through it at bending speed.',
      'Der Balken reicht bis zum Spitzenmoment des Getriebes. Die dünne Marke ist das Nennmoment des Getriebes, die dicke das, was der Biegemotor bei Biegegeschwindigkeit darüber abgeben kann.',
    ],
    ['Bend drive', 'Biegeantrieb'],
    [
      'Defaults: 3.0 N·m closed-loop NEMA 23 on the RYG23-G20 right-angle gearbox (20:1, 30 N·m nominal output). The peak value is an estimate; check the gearbox datasheet.',
      'Vorgaben: NEMA 23 mit 3.0 N·m im geschlossenen Regelkreis am Winkelgetriebe RYG23-G20 (20:1, 30 N·m Nennmoment am Abtrieb). Der Spitzenwert ist eine Schätzung; prüfen Sie das Datenblatt des Getriebes.',
    ],
    ['Tooling for this wire', 'Werkzeug für diesen Draht'],
    ['Exit radius from the bushing size', 'Austrittsradius aus der Buchsengröße'],
    ['Nozzle exit radius (mm)', 'Austrittsradius der Düse (mm)'],
    [
      "A bend drawn with a larger radius than the machine's is made as many small bends with short feeds between them. The small bends sit on a polygon whose sides touch the drawn arc, so the wire meets the arc at every step and joins the straights exactly where drawn. The pins stay shifted for these steps, so only the pushing pin is next to the curve.",
      'Eine Biegung, die mit einem größeren Radius gezeichnet ist als dem der Maschine, wird aus vielen kleinen Biegungen mit kurzen Vorschüben dazwischen gefertigt. Die kleinen Biegungen liegen auf einem Vieleck, dessen Seiten den gezeichneten Bogen berühren; der Draht trifft den Bogen also bei jedem Schritt und schließt genau dort an die Geraden an, wo sie gezeichnet sind. Die Stifte bleiben für diese Schritte versetzt, sodass nur der drückende Stift an der Kurve steht.',
    ],
    [
      'Each change is only used where the simulation shows it clears as well as the plain way; otherwise that bend falls back to it.',
      'Jede Änderung wird nur dort verwendet, wo die Simulation zeigt, dass sie ebenso frei bleibt wie der einfache Weg; sonst fällt diese Biegung darauf zurück.',
    ],
    [
      'Move axes together between bends (feed, head turn, disc and pins as one G1)',
      'Achsen zwischen Biegungen gemeinsam bewegen (Vorschub, Kopfdrehung, Biegescheibe und Stifte als ein G1)',
    ],
    [
      'Keep the pins up between the steps of a step-bent curve',
      'Die Stifte zwischen den Schritten einer schrittgebogenen Kurve oben lassen',
    ],
    [
      'Between steps, lower the pins only until they clear the wire',
      'Zwischen den Schritten die Stifte nur so weit senken, bis sie den Draht freigeben',
    ],
    ['Bend with either pin (two-sided)', 'Mit beiden Stiften biegen (zweiseitig)'],
    [
      'Allow the pin shift, for bends past the direct limit and bends that hit a pin without it',
      'Den Stiftwechsel erlauben, für Biegungen über der direkten Grenze und solche, die sonst einen Stift treffen',
    ],
    [
      'Pause for tooling at the start and for the cut at the end',
      'Am Anfang für das Werkzeug und am Ende für den Schnitt anhalten',
    ],
    [
      "Wired to GRBL's door input (holds the machine when opened)",
      'An den Türeingang von GRBL angeschlossen (hält die Maschine beim Öffnen an)',
    ],
    [
      'No switch: ask to close the lid before each run',
      'Kein Schalter: vor jedem Lauf zum Schließen des Deckels auffordern',
    ],
    ['By hand (prompt)', 'Von Hand (Aufforderung)'],
    ['On an output, switched by M-codes', 'An einem Ausgang, mit M-Befehlen geschaltet'],
    ['Cutter on', 'Schneider ein'],
    ['M8 (coolant flood pin)', 'M8 (Ausgang Kühlmittel Schwall)'],
    ['M7 (coolant mist pin)', 'M7 (Ausgang Kühlmittel Nebel)'],
    ['M3 (spindle enable)', 'M3 (Spindelfreigabe)'],
    ['Cut time (ms)', 'Schnittzeit (ms)'],
    [
      'Use these limits for the checks in Design',
      'Diese Grenzen für die Prüfungen im Entwurf verwenden',
    ],
    [
      "Bend the part, measure each bend angle, and enter it here. The difference to the drawing becomes a correction for this part's bends (stored with the part). You can also add the measurements to the springback calibration for this wire and material, so every part benefits.",
      'Biegen Sie das Teil, messen Sie jeden Biegewinkel und tragen Sie ihn hier ein. Die Abweichung von der Zeichnung wird zur Korrektur für die Biegungen dieses Teils (mit dem Teil gespeichert). Sie können die Messungen auch in die Kalibrierung der Rückfederung für diesen Draht und Werkstoff aufnehmen, dann haben alle Teile etwas davon.',
    ],
    ['I measured inside angles (180° − bend)', 'Ich habe Innenwinkel gemessen (180° − Biegung)'],
    [
      'Photograph the part lying flat on a sheet of known size; click the sheet corners, then three points per bend',
      'Fotografieren Sie das Teil flach auf einem Blatt bekannter Größe; klicken Sie die Blattecken an, dann drei Punkte je Biegung',
    ],
    [
      'Adds these bends as data points to the calibration for this wire size and material',
      'Nimmt diese Biegungen als Messpunkte in die Kalibrierung für diese Drahtstärke und diesen Werkstoff auf',
    ],
    ['Add to calibration', 'In die Kalibrierung aufnehmen'],
    ['New wire rod', 'Neue Drahtstange'],
    [
      'Rods of the same wire differ. One 90° test bend at the start of a rod shows how much more or less this rod springs back than the calibration; the factor then scales springback for this wire and material until the next rod.',
      'Stangen desselben Drahts unterscheiden sich. Eine 90°-Probebiegung am Anfang einer Stange zeigt, wie viel mehr oder weniger diese Stange zurückfedert als die Kalibrierung; der Faktor skaliert dann die Rückfederung für diesen Draht und Werkstoff bis zur nächsten Stange.',
    ],
    ['Load a 90° test bend into Control', 'Eine 90°-Probebiegung in die Steuerung laden'],
    ['Measured angle of the test bend (°)', 'Gemessener Winkel der Probebiegung (°)'],
    ['Use for this rod', 'Für diese Stange verwenden'],
    ['Back to the calibration', 'Zurück zur Kalibrierung'],
    ['Machine from CAD', 'Maschine aus CAD'],
    [
      "Load the machine's STEP assembly (the LITE export is fine). Each solid becomes a part: the simulation draws the real shapes and checks the wire against collision boxes filled from them (fine boxes near the bend zone). Check the group of each part: Head turns with A, Bend unit also moves with the pin lift, Fixed never moves. The disc, pins and nozzle bushing are drawn for the current wire size, so the ones in the file are ignored.",
      'Laden Sie die STEP-Baugruppe der Maschine (der LITE-Export genügt). Jeder Volumenkörper wird ein Teil: die Simulation zeichnet die echten Formen und prüft den Draht gegen Kollisionsboxen, die daraus gefüllt werden (feine Boxen nahe der Biegezone). Prüfen Sie die Gruppe jedes Teils: „Kopf“ dreht mit A, „Biegeeinheit“ bewegt sich zusätzlich mit dem Stifthub, „Fest“ bewegt sich nie. Biegescheibe, Stifte und Düsenbuchse werden für die aktuelle Drahtstärke gezeichnet, die aus der Datei werden also ignoriert.',
    ],
    ['Load machine STEP…', 'Maschinen-STEP laden…'],
    ['Show collision boxes', 'Kollisionsboxen zeigen'],
    ['Remove the loaded machine', 'Die geladene Maschine entfernen'],
    [
      'Use the simple model instead (faster, less exact)',
      'Stattdessen das einfache Modell verwenden (schneller, weniger genau)',
    ],
    [
      'The pins were down in the file (bend unit 10 mm lower)',
      'Die Stifte waren in der Datei unten (Biegeeinheit 10 mm tiefer)',
    ],
    ['Use this machine', 'Diese Maschine verwenden'],
    [
      'Every part you plan is remembered here with what the wire hit. Simulate machine changes on those parts to see which change would let the most of them bend, before you make anything.',
      'Jedes Teil, das Sie planen, wird hier gemerkt, mit dem, was der Draht getroffen hat. Simulieren Sie Maschinenänderungen an diesen Teilen, um zu sehen, welche Änderung die meisten davon biegbar macht, bevor Sie etwas bauen.',
    ],
    ['Clearances and surroundings', 'Abstände und Umgebung'],
    [
      'The table sits below the wire; past the table edge (measured from the nozzle along the feed) parts can hang lower. A move closer than the margin is flagged as a tight spot.',
      'Der Tisch liegt unter dem Draht; hinter der Tischkante (von der Düse entlang des Vorschubs gemessen) können Teile tiefer hängen. Eine Bewegung, die näher kommt als der Sicherheitsabstand, wird als Engstelle markiert.',
    ],
    ['Bend head geometry', 'Geometrie des Biegekopfs'],
    ['Simple parts list (JSON)', 'Einfache Teileliste (JSON)'],
    [
      'Boxes and cylinders in their own frames (head turns with A, lift also moves with Y, fixed never moves), mm at A0 with the pins up. Box: min/max corners. Cylinder: axis (0 = X, 1 = Y, 2 = Z), centre of the other two coordinates, radius, axial range.',
      'Boxen und Zylinder in ihren eigenen Bezugssystemen (Kopf dreht mit A, Hub bewegt sich zusätzlich mit Y, Fest bewegt sich nie), in mm bei A0 mit den Stiften oben. Box: kleinste und größte Ecke. Zylinder: Achse (0 = X, 1 = Y, 2 = Z), Mitte der beiden anderen Koordinaten, Radius, axialer Bereich.',
    ],
  ];

  /* the same word in German: names, key names, file formats and units */
  const SAME = [
    'Wire Bender',
    'Offline',
    'Segment',
    'EXPORT',
    'Browser',
    'BROWSER',
    'YZ',
    'XZ',
    'XY',
    'OK',
    'Aluminium',
    'Tab',
    'Enter',
    'Esc',
    'Radius mm',
    'Name',
    'STEP · DXF · SVG · LRA · JSON · CSV',
    'JSON',
    'XYZ CSV',
    'DXF 3D',
    'Start',
    'CP210x',
    'Mac:',
    'Simulator',
    'Pause',
    'Streaming',
    'Plan',
    'Details',
  ];

  const { translate } = table.make(ROWS, table.known);
  const API = { ROWS, SAME, translate };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else /** @type {any} */ (root).WBTextDEPage = API;
})(typeof window !== 'undefined' ? window : globalThis);
