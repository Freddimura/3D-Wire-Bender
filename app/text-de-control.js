/* Wire Bender: Control's text in German beyond the run of a job (text-de.js and safety-de.js have that; no DOM,
   also runs in Node for the tests): connection and status messages, the Expert panels (settings, console
   reference, macros, run log, queue), the feed monitor card, the automatic first setup, the machine tests and
   the bring-up checklist. Rows in the table format of text-de-table.js, one per piece of text as i18n.js meets
   it on the page. A row "state: word" is the word on the state pill (data-de="state" in index.html).
   Numbers keep the decimal point; i18n.js writes the comma. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const table = /** @type {any} */ (root).WBTextTable || (load ? load('./text-de-table.js') : null);

  /** @type {Array<[string, string]>} */
  const ROWS = [
    /* control.js */
    ['Parser state', 'Parser-Zustand'],
    ['Macro', 'Makro'],
    [
      'Native serial service is not available.',
      'Der Dienst für die serielle Schnittstelle ist nicht verfügbar.',
    ],
    ['Pick a serial port first.', 'Zuerst einen seriellen Port wählen.'],
    ['Part finished', 'Teil fertig'],
    ['No response', 'Keine Antwort'],
    [
      'GRBL stopped answering during a part. It is paused.',
      'GRBL hat während eines Teils nicht mehr geantwortet. Es ist pausiert.',
    ],
    [
      'Alarm {}: homing did not find a switch. Check the switch wiring and $23, then home again.',
      'Alarm {1}: Die Referenzfahrt hat keinen Schalter gefunden. Verdrahtung der Schalter und $23 prüfen, dann erneut Referenzfahrt.',
    ],
    ['Home again', 'Erneut Referenzfahrt'],
    ['Unlock ($X)', 'Entsperren ($X)'],
    ['Machine alarm', 'Maschinenalarm'],
    [
      'Rabbit GRBL found: the board lists the homing order settings ($50–$55).',
      'Rabbit GRBL gefunden: Die Platine führt die Einstellungen für die Reihenfolge der Referenzfahrt ($50–$55).',
    ],
    [
      'The board lists no homing order settings ($50–$55). They only exist on Rabbit GRBL and Grbl_Esp32 builds.',
      'Die Platine führt keine Einstellungen für die Reihenfolge der Referenzfahrt ($50–$55). Es gibt sie nur bei Rabbit GRBL und Grbl_Esp32.',
    ],
    [
      'Reading the board’s settings to see whether it is Rabbit GRBL…',
      'Die Einstellungen der Platine werden gelesen, um zu sehen, ob es Rabbit GRBL ist…',
    ],
    ['Looking for ports…', 'Ports werden gesucht…'],
    [
      'No serial ports found. Check the USB cable, then press Refresh.',
      'Keine seriellen Ports gefunden. Das USB-Kabel prüfen, dann Aktualisieren drücken.',
    ],
    ['Could not list ports:{?}', 'Ports konnten nicht aufgelistet werden:{1}'],
    [
      'No serial port selected. Plug in the Rabbit Board and press Refresh.',
      'Kein serieller Port gewählt. Das Rabbit Board anstecken und Aktualisieren drücken.',
    ],
    ['Connecting: {}{} at {} baud…', 'Verbinden: {1}{2} mit {3} Baud…'],
    ['That file is too long (over 200,000 lines)', 'Diese Datei ist zu lang (über 200 000 Zeilen)'],
    ['Loaded {}: {} commands from {} lines.', '{1} geladen: {2} Befehle aus {3} Zeilen.'],
    [
      'This program was not simulated, so Control shows it but will not start it. Plan the part in Program and send it from there.',
      'Dieses Programm wurde nicht simuliert. Steuerung zeigt es deshalb an, startet es aber nicht. Das Teil in Programm planen und von dort senden.',
    ],
    [
      'A program is running. Stop it before loading another.',
      'Ein Programm läuft. Vor dem Laden eines anderen stoppen.',
    ],
    ['Send a part from Program first', 'Zuerst ein Teil aus Programm senden'],
    ['Open a G-code file first', 'Zuerst eine G-Code-Datei öffnen'],
    ['Connect first', 'Zuerst verbinden'],
    ['Check', 'Prüfen'],
    [
      'GRBL is {}. It must be Idle to start.',
      'GRBL ist {1}. Zum Starten muss es bereit (Idle) sein.',
    ],
    ['Start refused:{?}', 'Start abgelehnt:{1}'],
    [
      'A program is running or paused. Stop it first.',
      'Ein Programm läuft oder ist pausiert. Zuerst stoppen.',
    ],
    ['Checking {} (no motion)…', '{1} wird geprüft (ohne Bewegung)…'],
    ['Running {}…', '{1} läuft…'],
    [
      'The simulator acts like GRBL with 4 axes, so you can try everything without the machine.',
      'Der Simulator verhält sich wie GRBL mit 4 Achsen. So lässt sich alles ohne die Maschine ausprobieren.',
    ],
    ['Inputs:', 'Eingänge:'],
    ['Not connected.', 'Nicht verbunden.'],
    [
      'GRBL is in alarm. Homing finds the zero of every axis and clears it.',
      'GRBL ist im Alarm. Die Referenzfahrt findet den Nullpunkt jeder Achse und hebt ihn auf.',
    ],
    [
      'GRBL is in alarm. Unlock only if you are sure where the machine is.',
      'GRBL ist im Alarm. Nur entsperren, wenn sicher ist, wo die Maschine steht.',
    ],
    ['Homing. Stop is in the bar at the top.', 'Referenzfahrt. Stopp ist in der Leiste oben.'],
    ['Door', 'Tür'],
    ['Paused. Resume carries on from here.', 'Pausiert. Fortsetzen macht von hier aus weiter.'],
    ['Held.', 'Angehalten.'],
    ['Done. Run it again?', 'Fertig. Noch einmal laufen lassen?'],
    ['Ready:', 'Bereit:'],
    ['A short check comes first.', 'Zuerst kommt eine kurze Prüfung.'],
    ['Busy', 'Beschäftigt'],
    ['Checking', 'Prüfung'],
    ['Paused', 'Pausiert'],
    ['Stopping', 'Stoppt'],
    [
      'No axes are switched on. Turn some on in Setup.',
      'Keine Achse ist eingeschaltet. In Einrichtung welche einschalten.',
    ],
    ['Run', 'Ausführen'],
    ['Setting', 'Einstellung'],
    ['Value', 'Wert'],
    [
      'Connect and press Read settings to load them from the board.',
      'Verbinden und „Einstellungen lesen“ drücken, um sie von der Platine zu laden.',
    ],
    ['Homing is already running', 'Die Referenzfahrt läuft schon'],
    [
      'Homing is off on the board ($22=0). Turn it on in Machine setup › Settings.',
      'Die Referenzfahrt ist auf der Platine aus ($22=0). In Maschine einrichten › Einstellungen einschalten.',
    ],
    [
      'The machine is {}: wait until it is idle',
      'Die Maschine ist {1}: warten, bis sie bereit ist',
    ],
    ['Homing refused:{?}', 'Referenzfahrt abgelehnt:{1}'],
    [
      'Homing is not available (homing.js did not load)',
      'Die Referenzfahrt ist nicht verfügbar (homing.js wurde nicht geladen)',
    ],
    ['Unlock ($X) was refused', 'Entsperren ($X) wurde abgelehnt'],
    [
      'Homing not accepted: {}. Clear it, then home again.',
      'Referenzfahrt nicht angenommen: {1}. Beheben, dann erneut Referenzfahrt.',
    ],
    ['The machine must be Idle', 'Die Maschine muss bereit (Idle) sein'],
    [
      'Cut the wire flush with the nozzle exit first (trim cut). Then X is set to 0 here (G92 X0).',
      'Zuerst den Draht bündig am Düsenaustritt abschneiden (Trennschnitt). Dann wird X hier auf 0 gesetzt (G92 X0).',
    ],
    ['Set X0', 'X0 setzen'],
    ['Wire zero set: X0 is the nozzle exit', 'Draht-Nullpunkt gesetzt: X0 ist der Düsenaustritt'],
    ['G92 X0 was refused', 'G92 X0 wurde abgelehnt'],
    ['Go to zero refused:{?}', 'Nullpunkt anfahren abgelehnt:{1}'],
    [
      'The pins go down, then the head turns to A0 and the disc to Z0. The wire does not move. Is the bending area clear, with no part sticking out of the nozzle?',
      'Die Stifte fahren nach unten, dann dreht der Kopf auf A0 und die Scheibe auf Z0. Der Draht bewegt sich nicht. Ist der Biegebereich frei, und ragt kein Teil aus der Düse?',
    ],
    [
      'GRBL is in alarm: home or unlock first',
      'GRBL ist im Alarm: zuerst Referenzfahrt oder entsperren',
    ],
    ['Jog refused:{?}', 'Verfahren abgelehnt:{1}'],
    [
      '{}: the jogs already sent reach the end of its travel',
      '{1}: Die schon gesendeten Fahrbefehle reichen bis ans Ende des Verfahrwegs',
    ],
    ['{} is at the end of its travel', '{1} ist am Ende des Verfahrwegs'],
    [
      'Another program was loaded. Press Start again.',
      'Ein anderes Programm wurde geladen. Noch einmal Start drücken.',
    ],
    [
      'Something changed since the check. Fix the items marked ✕ first.',
      'Seit der Prüfung hat sich etwas geändert. Zuerst die mit ✕ markierten Punkte beheben.',
    ],
    ['(wire at X {} mm)', '(Draht bei X {1} mm)'],
    ['An unfinished run', 'Ein unfertiger Lauf'],
    [
      "“{}” stopped at bend {}{}, {}. After a power loss or a closed app the machine no longer knows where it is, so that part can't be finished.",
      '„{1}“ hat bei Biegung {2}{3} angehalten, {4}. Nach einem Stromausfall oder einer geschlossenen App weiß die Maschine nicht mehr, wo sie steht. Dieses Teil kann deshalb nicht fertig gebogen werden.',
    ],
    [
      'Take the half-made part out: cut it off at the nozzle.',
      'Das halbfertige Teil herausnehmen: an der Düse abschneiden.',
    ],
    [
      'Connect and home ($H). GRBL starts in alarm after a power loss.',
      'Verbinden und Referenzfahrt ($H). GRBL startet nach einem Stromausfall im Alarm.',
    ],
    [
      'Trim the wire at the nozzle, then start the part again from the beginning.',
      'Den Draht an der Düse abschneiden, dann das Teil von vorn beginnen.',
    ],
    ['Done: the part is out', 'Erledigt: Das Teil ist draußen'],
    ['Wake lock:{?}', 'Bildschirmsperre verhindern:{1}'],
    ['Full screen:{?}', 'Vollbild:{1}'],
    ['Enter a number', 'Eine Zahl eingeben'],
    ['New macro', 'Neues Makro'],
    ['Use 16 to 4096 bytes', '16 bis 4096 Bytes verwenden'],
    [
      'The part changed in Design or Program after this program was sent. Send it again from Program to see it here.',
      'Das Teil wurde in Entwurf oder Programm geändert, nachdem dieses Programm gesendet wurde. Aus Programm neu senden, um es hier zu sehen.',
    ],
    [
      'Springback test pieces: follow the prompts.',
      'Probestücke für die Rückfederung: den Anweisungen folgen.',
    ],
    [
      'No simulation for this file. Programs sent from the Program step show the machine here, following its real position.',
      'Keine Simulation für diese Datei. Programme aus dem Schritt Programm zeigen hier die Maschine an ihrer echten Position.',
    ],
    ['Prompt sound:{?}', 'Hinweiston:{1}'],
    [
      '{} is {}{}, the plan expects {}{} (±{}{})',
      '{1} ist bei {2}{3}, der Plan erwartet {4}{5} (±{6}{7})',
    ],
    [
      'Feed hold: the machine left the planned path.',
      'Vorschubhalt: Die Maschine hat die geplante Bahn verlassen.',
    ],
    ['During “{}”:', 'Während „{1}“:'],
    ['next line', 'nächste Zeile'],
    [
      'first-part check skipped: springback known',
      'Prüfung des ersten Teils übersprungen: Rückfederung bekannt',
    ],
    [
      'The machine last reported X {} mm (wire fed).',
      'Die Maschine meldete zuletzt X {1} mm (geförderter Draht).',
    ],
    ['No position was reported during this run.', 'In diesem Lauf wurde keine Position gemeldet.'],
    ['Check part {} before making the rest', 'Teil {1} prüfen, bevor der Rest gebogen wird'],
    ['Bend {} · {}°{}', 'Biegung {1} · {2}°{3}'],
    [
      'Enter the measured angles first (at least one).',
      'Zuerst die gemessenen Winkel eingeben (mindestens einen).',
    ],
    ['The machine must be connected and idle', 'Die Maschine muss verbunden und bereit sein'],
    ['{} (from bend {})', '{1} (ab Biegung {2})'],
    [
      'Resume program loaded: starts at bend {}',
      'Programm zum Fortsetzen geladen: beginnt bei Biegung {1}',
    ],
    ['Enter at least one angle.', 'Mindestens einen Winkel eingeben.'],
    ['Planned angles for the run log:{?}', 'Geplante Winkel für das Laufprotokoll:{1}'],
    ['Saved in the run log.', 'Im Laufprotokoll gespeichert.'],
    [
      'Calibration updated: {} % + {}° from {} bends.',
      'Kalibrierung aktualisiert: {1} % + {2}° aus {3} Biegungen.',
    ],
    [
      'Nothing added to the calibration (only single bends count).',
      'Nichts zur Kalibrierung hinzugefügt (nur einfache Biegungen zählen).',
    ],
    [
      'Run log not saved (storage full or blocked): {}. Export it as CSV to keep it.',
      'Laufprotokoll nicht gespeichert (Speicher voll oder gesperrt): {1}. Als CSV exportieren, um es zu behalten.',
    ],
    [
      'First-part check skipped: springback for this wire is known to ±{}° from {} parts',
      'Prüfung des ersten Teils übersprungen: Die Rückfederung für diesen Draht ist aus {2} Teilen auf ±{1}° bekannt',
    ],
    ['First-part check:{?}', 'Prüfung des ersten Teils:{1}'],
    [
      'Recovery record not saved: {}. After a crash, resume needs the bend number.',
      'Wiederherstellung nicht gespeichert: {1}. Nach einem Absturz braucht das Fortsetzen die Nummer der Biegung.',
    ],
    ['Proven sequence not stored:{?}', 'Bewährte Folge nicht gespeichert:{1}'],
    [
      'Batch: check part {} before making the rest (run screen).',
      'Serie: Teil {1} prüfen, bevor der Rest gebogen wird (Laufanzeige).',
    ],
    ['Check the first part', 'Das erste Teil prüfen'],
    ['{}: measure it, then make the rest', '{1}: messen, dann den Rest biegen'],
    ['Queue finished.', 'Auftragsliste fertig.'],
    ['Queue finished', 'Auftragsliste fertig'],
    ['{} parts made', '{1} Teile gebogen'],
    ['Queue: next is {} × {}.', 'Auftragsliste: Als Nächstes {1} × {2}.'],
    ['Queue item done', 'Eintrag der Auftragsliste fertig'],
    ['Next:', 'Als Nächstes:'],
    [
      'Batch paused: another program was loaded. Press Start to run it.',
      'Serie pausiert: Ein anderes Programm wurde geladen. Start drücken, um es laufen zu lassen.',
    ],
    ['Batch paused: the machine is not idle.', 'Serie pausiert: Die Maschine ist nicht bereit.'],
    [
      'Correcting the bends and simulating again…',
      'Die Biegungen werden korrigiert und neu simuliert…',
    ],
    [
      'The new plan did not finish. Open Program to check it.',
      'Der neue Plan wurde nicht fertig. Programm öffnen und prüfen.',
    ],
    [
      'The corrected plan has a collision or an error. Check it in Program before going on.',
      'Der korrigierte Plan hat eine Kollision oder einen Fehler. Vor dem Weitermachen in Programm prüfen.',
    ],
    ['When', 'Wann'],
    ['Time', 'Zeit'],
    [
      'Runs show here once a program has been started.',
      'Läufe erscheinen hier, sobald ein Programm gestartet wurde.',
    ],
    ['Click again to clear', 'Zum Löschen noch einmal klicken'],
    ['Resumed after the prompt.', 'Nach der Meldung fortgesetzt.'],
    ['Running · {}%', 'Läuft · {1}%'],
    [
      'The feed rolls push wire out of the nozzle, toward you. Take the wire out first, or 10 mm will be fed.',
      'Die Vorschubrollen schieben Draht aus der Düse, auf Sie zu. Zuerst den Draht herausnehmen, sonst werden 10 mm gefördert.',
    ],
    [
      'The pins (the whole bend unit) move up.',
      'Die Stifte (die ganze Biegeeinheit) fahren nach oben.',
    ],
    [
      'The bend disc turns counter-clockwise, seen from above.',
      'Die Biegescheibe dreht gegen den Uhrzeigersinn, von oben gesehen.',
    ],
    ['Head rotation', 'Kopfdrehung'],
    [
      'The bend head turns counter-clockwise, seen from the front (looking at the nozzle).',
      'Der Biegekopf dreht gegen den Uhrzeigersinn, von vorn gesehen (Blick auf die Düse).',
    ],
    ['Board', 'Platine'],
    ['Directions', 'Richtungen'],
    ['Homing', 'Referenzfahrt'],
    [
      'Connect to the board first (Connection card), then come back here.',
      'Zuerst die Platine verbinden (Karte Verbindung), dann hierher zurückkommen.',
    ],
    ['Planner blocks', 'Planer-Blöcke'],
    ['Receive buffer', 'Empfangspuffer'],
    ['State', 'Zustand'],
    [
      "{} The board's G-code dwell (G4 P) counts milliseconds.",
      '{1} Die Verweilzeit der Platine im G-Code (G4 P) zählt Millisekunden.',
    ],
    ['For this machine', 'Für diese Maschine'],
    ['Write the ticked settings', 'Die angehakten Einstellungen schreiben'],
    ['Save a backup of all settings', 'Eine Sicherung aller Einstellungen speichern'],
    ['Read again', 'Neu lesen'],
    [
      'Writing only works while the machine is Idle or in Alarm. Steps per unit come from the CAD drive ratios: check them with a 100 mm feed and a 90° turn once the machine runs.',
      'Schreiben geht nur, wenn die Maschine bereit (Idle) oder im Alarm ist. Die Schritte pro Einheit kommen aus den Übersetzungen im CAD: mit 100 mm Vorschub und einer 90°-Drehung prüfen, sobald die Maschine läuft.',
    ],
    ['Reading settings ($$)…', 'Einstellungen werden gelesen ($$)…'],
    [
      'GRBL is in alarm. Unlock ($X) only if nothing is in the way, or home first.',
      'GRBL ist im Alarm. Nur entsperren ($X), wenn nichts im Weg ist, oder zuerst Referenzfahrt.',
    ],
    ['Did it move as described?', 'Hat es sich wie beschrieben bewegt?'],
    ['Yes', 'Ja'],
    ['Other way', 'Andersherum'],
    ["Didn't move", 'Keine Bewegung'],
    ['Move {}+{}{}', '{1}+{2}{3} verfahren'],
    ['Write $3={} (was {})', '$3={1} schreiben (war {2})'],
    [
      'If homing then runs the wrong way, flip the same bits in $23.',
      'Läuft die Referenzfahrt danach falsch herum, dieselben Bits in $23 umdrehen.',
    ],
    [
      'Each test jogs one axis a small amount in the + direction, then asks what you saw, then jogs back. Wrong answers flip that axis in $3 (direction invert).',
      'Jeder Test verfährt eine Achse ein kleines Stück in +-Richtung, fragt dann, was zu sehen war, und fährt zurück. Falsche Antworten drehen diese Achse in $3 um (Richtung umkehren).',
    ],
    ['Homing order on this machine:', 'Reihenfolge der Referenzfahrt an dieser Maschine:'],
    [
      '(pins down, screw head on the nut block), then',
      '(Stifte unten, Schraubenkopf am Mutternblock), dann',
    ],
    [
      '(bend disc: screw head in the rim, home at Z0), then',
      '(Biegescheibe: Schraubenkopf im Rand, Referenz bei Z0), dann',
    ],
    [
      "(head: the screw head that turns with it, home at A0). Each sensor sees its screw head at one spot only, so the Home button first finds each target with short jogs (Y down, then Z and A from their saved side), backs each just past it on the + side, then sends $H. When the app doesn't know where Z or A was left, it asks you to bring them within 30° of their screw by eye. X has no home: trim the wire at the nozzle and press Set wire zero (G92 X0).",
      '(Kopf: der Schraubenkopf, der sich mitdreht, Referenz bei A0). Jeder Sensor sieht seinen Schraubenkopf nur an einer Stelle. Die Taste Referenzfahrt findet deshalb zuerst jedes Ziel mit kurzen Fahrten (Y nach unten, dann Z und A von der gespeicherten Seite), stellt jede Achse knapp dahinter auf die +-Seite und sendet dann $H. Weiß die App nicht, wo Z oder A zuletzt standen, bittet sie darum, sie nach Augenmaß auf höchstens 30° an ihre Schraube zu bringen. X hat keine Referenz: den Draht an der Düse abschneiden und „Draht-Nullpunkt setzen“ drücken (G92 X0).',
    ],
    ['Home now', 'Jetzt Referenzfahrt'],
    ['Store G54 zero here (Y0 Z0 A0)', 'G54-Nullpunkt hier speichern (Y0 Z0 A0)'],
    [
      'Keep a hand on the e-stop for the first homing. The app first finds each screw-head target with short jogs, then runs $H. Afterwards jog so the pins straddle the wire and the bend plane is horizontal, then store the G54 zero once (G10 L20 P1 Y0 Z0 A0). Sensors now:',
      'Bei der ersten Referenzfahrt eine Hand am Not-Halt lassen. Die App findet zuerst jedes Schraubenkopf-Ziel mit kurzen Fahrten und führt dann $H aus. Danach so verfahren, dass die Stifte den Draht zwischen sich haben und die Biegeebene waagerecht ist, dann den G54-Nullpunkt einmal speichern (G10 L20 P1 Y0 Z0 A0). Sensoren jetzt:',
    ],
    ['(P = wire at the sensor).', '(P = Draht am Sensor).'],
    ['Receive buffer set to {}', 'Empfangspuffer auf {1} gesetzt'],
    ['The machine must be Idle or in Alarm', 'Die Maschine muss bereit (Idle) oder im Alarm sein'],
    ['Nothing ticked', 'Nichts angehakt'],
    ['G54 zero stored: Y0 Z0 A0 here', 'G54-Nullpunkt gespeichert: Y0 Z0 A0 hier'],
    ['Refused', 'Abgelehnt'],
    [
      'Control ready. Pick a connection and press Connect.',
      'Steuerung bereit. Eine Verbindung wählen und Verbinden drücken.',
    ],
    [
      'Storage is full: the queue was not saved',
      'Der Speicher ist voll: Die Auftragsliste wurde nicht gespeichert',
    ],
    ['This order: {}, {} % scrap', 'Diese Reihenfolge: {1}, {2} % Verschnitt'],
    ['Plan rod use…', 'Stangen planen…'],
    ['Change the wire to', 'Den Draht wechseln auf'],
    ['before loading.', 'vor dem Laden.'],
    [': {} mm needed', ': {1} mm nötig'],
    ['Queue: next item', 'Auftragsliste: nächster Eintrag'],
    ['(this order: {}, {} %)', '(diese Reihenfolge: {1}, {2} %)'],
    ['· {} mm left', '· {1} mm übrig'],
    [
      'Queue reordered for rod use: {n} item{s}',
      'Auftragsliste für die Stangen neu geordnet: {1} {1:Eintrag|Einträge}',
    ],
    [
      'Queue: "{}" can\'t start: it is not the plan open in Program, so nothing simulated it with the current settings. Open the part in Design and send it from Program.',
      'Auftragsliste: „{1}“ kann nicht starten: Es ist nicht der in Programm geöffnete Plan, also hat nichts es mit den aktuellen Einstellungen simuliert. Das Teil in Entwurf öffnen und aus Programm senden.',
    ],
    ['Stop the queue first', 'Zuerst die Auftragsliste stoppen'],
    ['Queue stopped.', 'Auftragsliste gestoppt.'],
    [
      'Added to the queue ({n} item{s})',
      'Zur Auftragsliste hinzugefügt ({1} {1:Eintrag|Einträge})',
    ],
    ['Open the queue', 'Auftragsliste öffnen'],
    [
      'Alarm {}: a limit switch was hit. Check the axis is free, then home.',
      'Alarm {1}: Ein Endschalter wurde angefahren. Prüfen, ob die Achse frei ist, dann Referenzfahrt.',
    ],
    [
      'Alarm {}: a move would pass the soft limits. Check the axis is free, then home.',
      'Alarm {1}: Eine Bewegung würde die Software-Endlagen überschreiten. Prüfen, ob die Achse frei ist, dann Referenzfahrt.',
    ],
    ['Alarm {}: see the console.', 'Alarm {1}: siehe Konsole.'],
    ['Alarm {}: {T}.', 'Alarm {1}: {2}.'],
    [
      '{n} line is longer than the receive buffer and will fail.',
      '{1} Zeile ist länger als der Empfangspuffer und wird scheitern.',
    ],
    [
      '{n} lines are longer than the receive buffer and will fail.',
      '{1} Zeilen sind länger als der Empfangspuffer und werden scheitern.',
    ],
    ['Set {} work position to 0', 'Arbeitsposition von {1} auf 0 setzen'],
    ['head (A)', 'Kopf (A)'],
    [
      "The app doesn't know where the bend disc (Z) was left (first homing, or the last move was cut off). Jog it until its screw head is within about {}° of its sensor (Jog card), with the pins down. The app then searches up to {}° each way.",
      'Die App weiß nicht, wo die Biegescheibe (Z) zuletzt stand (erste Referenzfahrt, oder die letzte Bewegung wurde abgebrochen). Sie im Tippbetrieb verfahren, bis ihr Schraubenkopf höchstens etwa {1}° von seinem Sensor entfernt ist (Karte Tippbetrieb), mit den Stiften unten. Die App sucht dann bis zu {2}° in jede Richtung.',
    ],
    [
      "The app doesn't know where the head (A) was left (first homing, or the last move was cut off). Jog it until its screw head is within about {}° of its sensor (Jog card), with the pins down. The app then searches up to {}° each way.",
      'Die App weiß nicht, wo der Kopf (A) zuletzt stand (erste Referenzfahrt, oder die letzte Bewegung wurde abgebrochen). Ihn im Tippbetrieb verfahren, bis sein Schraubenkopf höchstens etwa {1}° von seinem Sensor entfernt ist (Karte Tippbetrieb), mit den Stiften unten. Die App sucht dann bis zu {2}° in jede Richtung.',
    ],
    [
      "The app doesn't know where the bend disc (Z) and the head (A) were left (first homing, or the last move was cut off). Jog each until its screw head is within about {}° of its sensor (Jog card), with the pins down. The app then searches up to {}° each way.",
      'Die App weiß nicht, wo die Biegescheibe (Z) und der Kopf (A) zuletzt standen (erste Referenzfahrt, oder die letzte Bewegung wurde abgebrochen). Jede Achse im Tippbetrieb verfahren, bis ihr Schraubenkopf höchstens etwa {1}° von seinem Sensor entfernt ist (Karte Tippbetrieb), mit den Stiften unten. Die App sucht dann bis zu {2}° in jede Richtung.',
    ],
    [
      'No resume program: the way from here to bend {} hits {t}. Stop, take the part out and start a new one.',
      'Kein Programm zum Fortsetzen: Der Weg von hier zu Biegung {1} trifft {2}. Stoppen, das Teil herausnehmen und ein neues beginnen.',
    ],
    [
      'No resume program: the way from here to bend {} hits the machine. Stop, take the part out and start a new one.',
      'Kein Programm zum Fortsetzen: Der Weg von hier zu Biegung {1} trifft die Maschine. Stoppen, das Teil herausnehmen und ein neues beginnen.',
    ],
    ['Batch: part {} of {} starts in 2 s.', 'Serie: Teil {1} von {2} beginnt in 2 s.'],
    [
      'Batch stopped: {n} part{s} left. Press Start to go on.',
      'Serie gestoppt: noch {1} {1:Teil|Teile}. Zum Fortsetzen Start drücken.',
    ],
    [
      'Batch: part {} of {} starts in 2 s (load a new rod at the prompt).',
      'Serie: Teil {1} von {2} beginnt in 2 s (bei der Meldung eine neue Stange einlegen).',
    ],
    ['Ø{} {t} · part {}', 'Ø{1} {2} · Teil {3}'],
    ['Ø{} {t} · from bend {}', 'Ø{1} {2} · ab Biegung {3}'],
    ['Ø{} {t} · part {} · from bend {}', 'Ø{1} {2} · Teil {3} · ab Biegung {4}'],
    ['Ø{} {t} · calibration', 'Ø{1} {2} · Kalibrierung'],
    ['correct', 'richtig'],
    ['reversed: will be flipped', 'andersherum: wird umgedreht'],
    [
      'did not move: check wiring, enable and ${}',
      'keine Bewegung: Verdrahtung, Freigabe und ${1} prüfen',
    ],
    ['{n} part{s} · {} mm of wire', '{1} {1:Teil|Teile} · {3} mm Draht'],
    ['Ø{} {t} · {} mm each', 'Ø{1} {2} · je {3} mm'],
    ['Ø{} {t} · {} mm each · done', 'Ø{1} {2} · je {3} mm · fertig'],
    ['Ø{} {t} · {} mm each · running', 'Ø{1} {2} · je {3} mm · läuft'],
    ['Ø{} {t} · {} mm each ·', 'Ø{1} {2} · je {3} mm ·'],
    ['Ø{} {t} · done', 'Ø{1} {2} · fertig'],
    ['Ø{} {t} · running', 'Ø{1} {2} · läuft'],
    ['· done', '· fertig'],
    ['· running', '· läuft'],
    ['wire change', 'Drahtwechsel'],
    ['the right wire', 'den richtigen Draht'],
    [
      'Same wire ({t}). Check that enough is left.',
      'Derselbe Draht ({1}). Prüfen, ob genug übrig ist.',
    ],
    [
      'Same wire ({t}). Check that enough is left: {} mm needed.',
      'Derselbe Draht ({1}). Prüfen, ob genug übrig ist: {2} mm nötig.',
    ],
    ['Wire changed — load it', 'Draht gewechselt — laden'],
    ['Load it', 'Laden'],
    ['{n} rod{s}', '{1} {1:Stange|Stangen}'],
    [
      'This order: {n} rod{s}, {} % scrap',
      'Diese Reihenfolge: {1} {1:Stange|Stangen}, {3} % Verschnitt',
    ],
    [', {} % scrap. Rod {} mm.', ', {1} % Verschnitt. Stange {2} mm.'],
    [
      ', {} % scrap (this order: {n} rod{s}, {} %). Rod {} mm.',
      ', {1} % Verschnitt (diese Reihenfolge: {2} {2:Stange|Stangen}, {4} %). Stange {5} mm.',
    ],
    [
      ', {} % scrap. Rod {} mm; 3D parts start before the last {} mm, where the old rod is only pushed.',
      ', {1} % Verschnitt. Stange {2} mm; 3D-Teile beginnen vor den letzten {3} mm, wo die alte Stange nur noch geschoben wird.',
    ],
    [
      ', {} % scrap (this order: {n} rod{s}, {} %). Rod {} mm; 3D parts start before the last {} mm, where the old rod is only pushed.',
      ', {1} % Verschnitt (diese Reihenfolge: {2} {2:Stange|Stangen}, {4} %). Stange {5} mm; 3D-Teile beginnen vor den letzten {6} mm, wo die alte Stange nur noch geschoben wird.',
    ],
    ['The current order is already as good.', 'Die jetzige Reihenfolge ist schon genauso gut.'],
    ['Use this order', 'Diese Reihenfolge übernehmen'],
    ['$100 set to {} for set {}', '$100 auf {1} gesetzt für Satz {2}'],
    [
      '$100 was refused: the machine must be Idle',
      '$100 wurde abgelehnt: Die Maschine muss bereit (Idle) sein',
    ],
    ['$3 set to {}', '$3 auf {1} gesetzt'],
    ['$22 homing', '$22 Referenzfahrt'],
    ['$23 homing direction mask', '$23 Richtungsmaske der Referenzfahrt'],
    ['Next: {}', 'Als Nächstes: {1}'],
    [
      '{n} line{s} had characters GRBL would read as realtime commands; they were removed.',
      '{1} {1:Zeile enthielt|Zeilen enthielten} Zeichen, die GRBL als Echtzeitbefehle lesen würde; sie wurden entfernt.',
    ],
    [
      'Feed hold: the machine left the planned path. {}',
      'Vorschubhalt: Die Maschine hat die geplante Bahn verlassen. {1}',
    ],
    /* feed.js */
    ['Feed monitor simulator', 'Simulator der Vorschubmessung'],
    [
      'Pick the feed monitor’s port first (Refresh lists them).',
      'Zuerst den Port der Vorschubmessung wählen (Aktualisieren listet sie auf).',
    ],
    [
      'Could not connect the feed monitor:{?}',
      'Die Vorschubmessung konnte nicht verbunden werden:{1}',
    ],
    ['Feed monitor connected ({}{}).', 'Vorschubmessung verbunden ({1}{2}).'],
    ['Feed monitor close:{?}', 'Vorschubmessung schließen:{1}'],
    ['Feed monitor disconnected.', 'Vorschubmessung getrennt.'],
    ['the feed monitor disconnected', 'die Vorschubmessung wurde getrennt'],
    ['The feed monitor disconnected.', 'Die Vorschubmessung wurde getrennt.'],
    [
      'The feed monitor disconnected: driver alarms, the lid and the buttons are not watched. Reconnect it in the feed card before you resume.',
      'Die Vorschubmessung wurde getrennt: Treiberalarme, Deckel und Taster werden nicht überwacht. Vor dem Fortsetzen in der Karte Vorschub wieder verbinden.',
    ],
    ['Jog without it', 'Ohne sie verfahren'],
    ['Run without it', 'Ohne sie laufen lassen'],
    [
      'Jogging and homing without the feed monitor (chosen by the operator). A program needs it: reconnect it before you resume.',
      'Tippbetrieb und Referenzfahrt ohne die Vorschubmessung (vom Bediener gewählt). Ein Programm braucht sie: vor dem Fortsetzen wieder verbinden.',
    ],
    [
      'Running without the feed monitor (chosen by the operator).',
      'Lauf ohne die Vorschubmessung (vom Bediener gewählt).',
    ],
    [
      'Wire sensor: the rod’s end passed the inlet. The joint reaches the nozzle after {} mm more feed.',
      'Drahtsensor: Das Stangenende hat den Einlauf passiert. Der Stoß erreicht die Düse nach weiteren {1} mm Vorschub.',
    ],
    ['Feed: {} mm of scrap first, because {t}.', 'Vorschub: zuerst {1} mm Verschnitt, denn {2}.'],
    [
      'Cut off the {} mm scrap piece with the rod joint at the nozzle, then continue. ({t}.)',
      'Das {1} mm lange Verschnittstück mit dem Stangenstoß an der Düse abschneiden, dann fortsetzen. ({2}.)',
    ],
    [
      'Feed: {} of {} mm measured, topping up {} mm.',
      'Vorschub: {1} von {2} mm gemessen, {3} mm werden nachgefördert.',
    ],
    [
      "Feed: {} mm too long on line {} (the wire can't go back). The part is flagged.",
      'Vorschub: {1} mm zu lang in Zeile {2} (der Draht kann nicht zurück). Das Teil ist markiert.',
    ],
    [
      'Feed: {} mm measured for a {} mm feed (off by {} mm). Stopped: the wire slipped or jammed.',
      'Vorschub: {1} mm gemessen bei {2} mm Vorschub (Abweichung {3} mm). Gestoppt: Der Draht ist gerutscht oder klemmt.',
    ],
    [
      'The wheel measured {} mm for a {} mm feed. The wire slipped or jammed. Check the rolls, the clamps and the wire path, then continue (or stop the part).',
      'Das Messrad hat {1} mm bei {2} mm Vorschub gemessen. Der Draht ist gerutscht oder klemmt. Rollen, Klemmen und Drahtweg prüfen, dann fortsetzen (oder das Teil stoppen).',
    ],
    [
      'Feed: rod tail at the sensor (X {}). The joint reaches the nozzle after {} mm more feed.',
      'Vorschub: Stangenende am Sensor (X {1}). Der Stoß erreicht die Düse nach weiteren {2} mm Vorschub.',
    ],
    ['the feed monitor stopped answering', 'die Vorschubmessung antwortet nicht mehr'],
    [
      'The feed monitor stopped answering: driver alarms, the lid and the buttons are not watched. Check its USB cable, or disconnect it in the feed card.',
      'Die Vorschubmessung antwortet nicht mehr: Treiberalarme, Deckel und Taster werden nicht überwacht. Ihr USB-Kabel prüfen oder sie in der Karte Vorschub trennen.',
    ],
    ['The feed monitor is answering again.', 'Die Vorschubmessung antwortet wieder.'],
    ['Feed hold: {t}.', 'Vorschubhalt: {1}.'],
    [
      "Reset: {t} (homing can't be held).",
      'Reset: {1} (eine Referenzfahrt lässt sich nicht anhalten).',
    ],
    ['Jog cancelled: {t}.', 'Verfahren abgebrochen: {1}.'],
    ['the feed hold button was pressed', 'der Taster Vorschubhalt wurde gedrückt'],
    ['Feed hold button: nothing is moving.', 'Taster Vorschubhalt: Nichts bewegt sich.'],
    ['Cycle start refused: {t}.', 'Zyklusstart abgelehnt: {1}.'],
    ['Cycle start button: continuing.', 'Taster Zyklusstart: weiter.'],
    [
      'Cycle start button: finish the step on the screen first.',
      'Taster Zyklusstart: zuerst den Schritt auf dem Bildschirm abschließen.',
    ],
    [
      'The machine left the planned path. Decide on the screen whether to continue.',
      'Die Maschine hat die geplante Bahn verlassen. Auf dem Bildschirm entscheiden, ob es weitergeht.',
    ],
    ['Cycle start button: resumed.', 'Taster Zyklusstart: fortgesetzt.'],
    [
      'Cycle start button: nothing is paused. Start a part from the screen.',
      'Taster Zyklusstart: Nichts ist pausiert. Ein Teil am Bildschirm starten.',
    ],
    ['driver alarm on {}', 'Treiberalarm an {1}'],
    [
      'Driver alarm on {}. That motor stopped following, so the axis has lost its position. Stop the part, clear the alarm (motor power off and on), then home.',
      'Treiberalarm an {1}. Dieser Motor ist nicht mehr gefolgt, die Achse hat also ihre Position verloren. Das Teil stoppen, den Alarm löschen (Motorstrom aus und ein), dann Referenzfahrt.',
    ],
    ['Driver alarm', 'Treiberalarm'],
    [
      'Driver alarms cleared. Home before the next part.',
      'Treiberalarme gelöscht. Vor dem nächsten Teil Referenzfahrt.',
    ],
    ['the lid was opened', 'der Deckel wurde geöffnet'],
    [
      'The lid is open: the machine is held. Close it, then press cycle start.',
      'Der Deckel ist offen: Die Maschine ist angehalten. Schließen, dann Zyklusstart drücken.',
    ],
    ['Lid opened.', 'Deckel geöffnet.'],
    ['Lid closed.', 'Deckel geschlossen.'],
    [
      'E-stop pressed. Motor power is off and the program was stopped. Pull the E-stop out, press Power ON, then home.',
      'Not-Halt gedrückt. Der Motorstrom ist aus und das Programm wurde gestoppt. Den Not-Halt herausziehen, Power ON drücken, dann Referenzfahrt.',
    ],
    [
      'Motor power is off. Release it, press Power ON, then home.',
      'Der Motorstrom ist aus. Entriegeln, Power ON drücken, dann Referenzfahrt.',
    ],
    [
      'E-stop released. Press Power ON on the machine, then home.',
      'Not-Halt entriegelt. An der Maschine Power ON drücken, dann Referenzfahrt.',
    ],
    [
      'Open the rear clamp, push a new rod in until it touches the old one, close the clamp. The app continues when the sensor sees wire.',
      'Die hintere Klemme öffnen, eine neue Stange einschieben, bis sie die alte berührt, die Klemme schließen. Die App macht weiter, sobald der Sensor Draht sieht.',
    ],
    ['The rod is used up', 'Die Stange ist aufgebraucht'],
    [
      'Take out the old rod’s end, load a new rod with its tip flush at the nozzle, then stop this part and start it again.',
      'Das Ende der alten Stange herausnehmen, eine neue Stange mit der Spitze bündig an der Düse einlegen, dann dieses Teil stoppen und neu starten.',
    ],
    ['The sensor sees the new rod.', 'Der Sensor sieht die neue Stange.'],
    ['Waiting for the sensor to see wire…', 'Warten, bis der Sensor Draht sieht…'],
    ["Can't continue: {t}.", 'Es geht nicht weiter: {1}.'],
    ['Feed: continuing.', 'Vorschub: weiter.'],
    [
      'The feed monitor dropped out, so nothing may move. Reconnect it, or',
      'Die Vorschubmessung ist ausgefallen, deshalb darf sich nichts bewegen. Wieder verbinden, oder',
    ],
    ['Joint has passed the nozzle', 'Der Stoß hat die Düse passiert'],
    ['Set $100 to {}', '$100 auf {1} setzen'],
    [
      'Last {} feeds: the wheel measured {} % more than commanded.',
      'Letzte {1} Vorschübe: Das Messrad hat {2} % mehr gemessen als befohlen.',
    ],
    [
      'Last {} feeds: the wheel measured {} % less than commanded.',
      'Letzte {1} Vorschübe: Das Messrad hat {2} % weniger gemessen als befohlen.',
    ],
    ['Driver alarm: {}', 'Treiberalarm: {1}'],
    ['Drivers OK', 'Treiber OK'],
    ['Lid open', 'Deckel offen'],
    ['Lid closed', 'Deckel geschlossen'],
    ['E-stop pressed', 'Not-Halt gedrückt'],
    ['E-stop released', 'Not-Halt entriegelt'],
    ['Clear Z alarm', 'Z-Alarm löschen'],
    ['Z driver alarm', 'Z-Treiberalarm'],
    ['Close lid', 'Deckel schließen'],
    ['Open lid', 'Deckel öffnen'],
    ['Same as the bender', 'Wie die Biegemaschine'],
    ['Insert a new rod (simulator)', 'Eine neue Stange einlegen (Simulator)'],
    ['Hold button', 'Halt-Taster'],
    ['Start button', 'Start-Taster'],
    ['Slip in the simulator (%)', 'Schlupf im Simulator (%)'],
    ['Feed monitor settings', 'Einstellungen der Vorschubmessung'],
    ['Counts per mm', 'Impulse pro mm'],
    ['Tolerance (mm)', 'Toleranz (mm)'],
    ['Largest top-up (mm)', 'Größte Nachförderung (mm)'],
    ['Top-up feed (mm/min)', 'Vorschub beim Nachfördern (mm/min)'],
    ['Sensor to nozzle exit (mm)', 'Sensor bis Düsenaustritt (mm)'],
    ['Sensor to rear rolls + margin (mm)', 'Sensor bis hintere Rollen + Reserve (mm)'],
    ['Sensor to front rolls (mm)', 'Sensor bis vordere Rollen (mm)'],
    ['Encoder direction', 'Drehrichtung des Encoders'],
    ['Reversed', 'Umgekehrt'],
    ['Wire sensor', 'Drahtsensor'],
    ["On the board's probe input (v2.8)", 'Am Tastereingang der Platine (v2.8)'],
    ['On the feed monitor (v2.7)', 'An der Vorschubmessung (v2.7)'],
    [
      'Push each rod with the next one (rod change prompts)',
      'Jede Stange mit der nächsten schieben (Meldungen zum Stangenwechsel)',
    ],
    [
      "E-stop's second contact is on the X limit input (X in Pn: = pressed)",
      'Der zweite Kontakt des Not-Halts liegt am X-Endschaltereingang (X in Pn: = gedrückt)',
    ],
    [
      'Allow 3D parts from the loose end of the old rod (may twist)',
      '3D-Teile aus dem losen Ende der alten Stange erlauben (kann sich verdrehen)',
    ],
    ['Calibrate counts per mm…', 'Impulse pro mm kalibrieren…'],
    ['Zero the count', 'Zähler nullen'],
    ['No ports', 'Keine Ports'],
    [
      'Connect the bender and the feed monitor first.',
      'Zuerst die Biegemaschine und die Vorschubmessung verbinden.',
    ],
    ['The machine must be idle.', 'Die Maschine muss bereit sein.'],
    ['Calibrate the feed wheel', 'Das Messrad kalibrieren'],
    ['Feed it', 'Fördern'],
    [
      'The calibration feed did not finish (connection lost). Nothing was changed.',
      'Der Kalibriervorschub wurde nicht fertig (Verbindung verloren). Nichts wurde geändert.',
    ],
    [
      'Measure how much wire came out of the nozzle (mm). The machine was told {} mm.',
      'Messen, wie viel Draht aus der Düse gekommen ist (mm). Der Maschine wurden {1} mm befohlen.',
    ],
    ['Use it', 'Übernehmen'],
    [
      'The wheel hardly moved. Check the encoder wiring.',
      'Das Messrad hat sich kaum bewegt. Die Verdrahtung des Encoders prüfen.',
    ],
    ['Counts per mm: {}.', 'Impulse pro mm: {1}.'],
    ['Feed steps per mm', 'Vorschubschritte pro mm'],
    ['Write', 'Schreiben'],
    ['Insert a rod (simulator)', 'Eine Stange einlegen (Simulator)'],
    [
      "Feed monitor: {t} pressed, but the bender isn't connected.",
      'Vorschubmessung: {1} gedrückt, aber die Biegemaschine ist nicht verbunden.',
    ],
    ['feed hold', 'Vorschubhalt'],
    ['cycle start', 'Zyklusstart'],
    ['Rod joint {} mm behind the nozzle', 'Stangenstoß {1} mm hinter der Düse'],
    [
      'Rod joint {} mm behind the nozzle · new rod pushing',
      'Stangenstoß {1} mm hinter der Düse · neue Stange schiebt',
    ],
    [
      'Rod joint {} mm behind the nozzle · change the rod now',
      'Stangenstoß {1} mm hinter der Düse · jetzt die Stange wechseln',
    ],
    [
      'Rod joint {} mm behind the nozzle · old rod loose (no 3D parts from it)',
      'Stangenstoß {1} mm hinter der Düse · alte Stange lose (keine 3D-Teile daraus)',
    ],
    [
      'Rod joint {} mm behind the nozzle · new rod pushing · old rod loose (no 3D parts from it)',
      'Stangenstoß {1} mm hinter der Düse · neue Stange schiebt · alte Stange lose (keine 3D-Teile daraus)',
    ],
    [
      'Rod joint {} mm behind the nozzle · change the rod now · old rod loose (no 3D parts from it)',
      'Stangenstoß {1} mm hinter der Düse · jetzt die Stange wechseln · alte Stange lose (keine 3D-Teile daraus)',
    ],
    [
      'This part got {} mm too much wire on one feed. Check the part; recalibrate $100 if it keeps happening.',
      'Dieses Teil hat bei einem Vorschub {1} mm zu viel Draht bekommen. Das Teil prüfen; $100 neu kalibrieren, wenn es öfter passiert.',
    ],
    [
      'Counts per mm: {}. The feed itself was {} % off; $100 should be {}.',
      'Impulse pro mm: {1}. Der Vorschub selbst lag {2} % daneben; $100 sollte {3} sein.',
    ],
    ['E-stop', 'Not-Halt'],
    [
      "Feed: the rod's tail is due; this feed goes as a probe move (G38.5) so the machine stops at the tail.",
      'Vorschub: Das Ende der Stange ist fällig; dieser Vorschub läuft als Antastbewegung (G38.5), damit die Maschine am Ende anhält.',
    ],
    [
      'E-stop pressed: motor power is off. Soft reset sent; the program is stopped.',
      'Not-Halt gedrückt: Der Motorstrom ist aus. Soft-Reset gesendet; das Programm ist gestoppt.',
    ],
    /* feed-core.js */
    [
      'the part would cross the joint between two rods',
      'das Teil würde über den Stoß zwischen zwei Stangen gehen',
    ],
    [
      '3D parts are not made from the loose end of the old rod',
      '3D-Teile werden nicht aus dem losen Ende der alten Stange gebogen',
    ],
    ['the E-stop is pressed', 'der Not-Halt ist gedrückt'],
    ['the lid is open', 'der Deckel ist offen'],
    [
      'the feed monitor is not connected (it watches the driver alarms, the lid and the buttons). Connect it in the feed card',
      'die Vorschubmessung ist nicht verbunden (sie überwacht die Treiberalarme, den Deckel und die Taster). In der Karte Vorschub verbinden',
    ],
    /* operator-core.js */
    ['Spacebar', 'Leertaste'],
    ['state: Idle', 'Bereit'],
    ['state: Run', 'Läuft'],
    ['state: Hold', 'Halt'],
    ['state: Jog', 'Tippbetrieb'],
    ['state: Door', 'Tür offen'],
    ['state: Check', 'Prüfmodus'],
    ['state: Sleep', 'Ruhezustand'],
    ['state: Home', 'Referenzfahrt'],
    ['state: Homing', 'Referenzfahrt'],
    ['state: Connecting', 'Verbindet'],
    ['state: Connected', 'Verbunden'],
    ['state: No response', 'Keine Antwort'],
    ['the pin lift', 'der Stifthub'],
    ['the bend disc', 'die Biegescheibe'],
    ['the head', 'der Kopf'],
    ['Unknown axis', 'Unbekannte Achse'],
    [
      'The position of {t} is not known yet. Connect and home first.',
      'Die Position von {1} ist noch nicht bekannt. Zuerst verbinden und Referenzfahrt.',
    ],
    [
      'That move would take {t} from {} to {}, outside {} to {}. Move it towards 0 first or use a shorter move.',
      'Diese Bewegung würde {1} von {2} nach {3} bringen, außerhalb von {4} bis {5}. Zuerst in Richtung 0 verfahren oder eine kürzere Bewegung wählen.',
    ],
    [
      "The machine is not homed, so the app does not know where {t} stands and can't keep this move inside its travel. Home first.",
      'Die Maschine ist nicht referenziert. Die App weiß deshalb nicht, wo {1} steht, und kann diese Bewegung nicht im Verfahrweg halten. Zuerst Referenzfahrt.',
    ],
    /* preflight-core.js */
    [
      'the machine is not homed (since connecting, a driver alarm or the E-stop). Home ($H) first',
      'die Maschine ist nicht referenziert (seit dem Verbinden, einem Treiberalarm oder dem Not-Halt). Zuerst Referenzfahrt ($H)',
    ],
    ['{} {} instead of {}', '{1} {2} statt {3}'],
    ['an arc move (G2)', 'eine Bogenbewegung (G2)'],
    ['an arc move (G3)', 'eine Bogenbewegung (G3)'],
    ['a work offset change (G10)', 'eine Änderung der Nullpunktverschiebung (G10)'],
    ['a move to a stored position (G28)', 'eine Fahrt zu einer gespeicherten Position (G28)'],
    ['a move to a stored position (G30)', 'eine Fahrt zu einer gespeicherten Position (G30)'],
    ['a move in machine coordinates (G53)', 'eine Bewegung in Maschinenkoordinaten (G53)'],
    ['a system command ({})', 'ein Systembefehl ({1})'],
    ['a relative move (G91) on {}', 'eine relative Bewegung (G91) auf {1}'],
    ['{}{} is outside {} {} to {}{}', '{1}{2} liegt außerhalb von {3} {4} bis {5}{6}'],
    [
      'this program was not simulated. Send it from Program',
      'dieses Programm wurde nicht simuliert. Aus Programm senden',
    ],
    ['the program leaves the travel ({})', 'das Programm verlässt den Verfahrweg ({1})'],
    [
      'the machine moved since the resume program was made ({}). Make it again',
      'die Maschine hat sich bewegt, seit das Programm zum Fortsetzen erstellt wurde ({1}). Neu erstellen',
    ],
    [
      'the plan has errors or collisions. Fix it in Program first',
      'der Plan hat Fehler oder Kollisionen. Zuerst in Programm beheben',
    ],
    /* queue-core.js */
    [
      "Some items have no wire length (not from Program), so they can't be nested.",
      'Einige Einträge haben keine Drahtlänge (nicht aus Programm), sie lassen sich deshalb nicht verschachteln.',
    ],
    ['Running item {} of {}', 'Eintrag {1} von {2} läuft'],
    ['The planner has not loaded yet.', 'Der Planer ist noch nicht geladen.'],
    /* run-log-core.js */
    ['at bend', 'bei Biegung'],
    ['done about {}', 'fertig gegen {1}'],
    ['{} m of wire', '{1} m Draht'],
    ['{} per rod · {} mm left', '{1} pro Stange · {2} mm übrig'],
    ['feed top-ups {n}', 'Nachförderungen {1}'],
    ['feed top-ups {n} · stops {n}', 'Nachförderungen {1} · Stopps {2}'],
    /* run-screen-core.js */
    ['Held', 'Angehalten'],
    ['Starting', 'Startet'],
    ['Touching the', 'Berührt'],
    ['Clearance', 'Abstand'],
    ['mm to the', 'mm bis'],
    /* homing.js */
    ['Homing stopped:{?}', 'Referenzfahrt gestoppt:{1}'],
    [
      'The {} jog was refused or did not finish',
      'Die Fahrt von {1} wurde abgelehnt oder nicht fertig',
    ],
    [
      '{} sensor stays on after {} {}: check that nothing but the screw head is in front of it',
      'Der Sensor {1} bleibt nach {2} {3} an: prüfen, dass nichts außer dem Schraubenkopf davor ist',
    ],
    [
      'Y target not found within {} mm down: check the Y sensor, its gap (0.3–0.5 mm) and its wiring',
      'Y-Ziel nicht innerhalb von {1} mm nach unten gefunden: den Y-Sensor, seinen Abstand (0.3–0.5 mm) und seine Verdrahtung prüfen',
    ],
    [
      '{} target not found within {}{} of the saved position ({}{}). Check the sensor and its gap (0.3–0.5 mm), then home again with the axis brought near its screw by eye.',
      'Ziel {1} nicht innerhalb von {2}{3} um die gespeicherte Position ({4}{5}) gefunden. Den Sensor und seinen Abstand (0.3–0.5 mm) prüfen, dann erneut Referenzfahrt, mit der Achse nach Augenmaß nahe an ihrer Schraube.',
    ],
    [
      '{} target not found within ±{}{}. Check the sensor and its gap (0.3–0.5 mm), and that the axis really was near its screw.',
      'Ziel {1} nicht innerhalb von ±{2}{3} gefunden. Den Sensor und seinen Abstand (0.3–0.5 mm) prüfen und ob die Achse wirklich nahe an ihrer Schraube war.',
    ],
    ['Homing: Y, then Z, then A…', 'Referenzfahrt: Y, dann Z, dann A…'],
    [
      'Homing did not finish (see the console)',
      'Die Referenzfahrt wurde nicht fertig (siehe Konsole)',
    ],
    /* grbl-sender.js */
    [
      'GRBL refused line {} ({}) and skipped it. Confirm on the run screen that the part may go on without it, or Stop',
      'GRBL hat Zeile {1} ({2}) abgelehnt und übersprungen. In der Laufanzeige bestätigen, dass das Teil ohne sie weitergehen darf, oder Stopp',
    ],
    ['Resume refused:{?}', 'Fortsetzen abgelehnt:{1}'],
    [
      'Not sent while a program is running or paused: {}',
      'Nicht gesendet, solange ein Programm läuft oder pausiert ist: {1}',
    ],
    ['Not moving:{?}', 'Keine Bewegung:{1}'],
    ['Not sent ({}): {}', 'Nicht gesendet ({1}): {2}'],
    ['Unknown error', 'Unbekannter Fehler'],
    [
      'Program paused at line {} because of the error.',
      'Programm wegen des Fehlers in Zeile {1} pausiert.',
    ],
    [
      'Program paused (feed hold): GRBL refused a feed-monitor line. Resume or Stop.',
      'Programm pausiert (Vorschubhalt): GRBL hat eine Zeile der Vorschubmessung abgelehnt. Fortsetzen oder Stopp.',
    ],
    ['Program stopped.', 'Programm gestoppt.'],
    [
      'GRBL reset: buffered commands were dropped.',
      'GRBL-Reset: Gepufferte Befehle wurden verworfen.',
    ],
    [
      'Firmware reports a {}-byte receive buffer.',
      'Die Firmware meldet einen Empfangspuffer von {1} Bytes.',
    ],
    [
      'Streaming uses {} bytes, not the {} in Setup.',
      'Gesendet wird mit {1} Bytes, nicht mit den {2} aus der Einrichtung.',
    ],
    ['Streaming uses {} bytes (Setup).', 'Gesendet wird mit {1} Bytes (Einrichtung).'],
    ['Connection closed.', 'Verbindung geschlossen.'],
    ['Could not connect:{?}', 'Verbinden fehlgeschlagen:{1}'],
    ['Connecting', 'Verbindet'],
    ['Connected. Waiting for GRBL…', 'Verbunden. Warten auf GRBL…'],
    [
      'GRBL stopped answering: the part is paused and a feed hold was sent. Check the machine and the USB cable.',
      'GRBL antwortet nicht mehr: Das Teil ist pausiert und ein Vorschubhalt wurde gesendet. Die Maschine und das USB-Kabel prüfen.',
    ],
    ['Disconnected.', 'Getrennt.'],
    ['Paused (feed hold).', 'Pausiert (Vorschubhalt).'],
    ['Resumed.', 'Fortgesetzt.'],
    ['Stopping: feed hold, then reset…', 'Stoppt: Vorschubhalt, dann Reset…'],
    ["On the board's probe input", 'Am Tastereingang der Platine'],
    ['On the feed monitor', 'An der Vorschubmessung'],
    [
      'A Raspberry Pi Pico reads the measuring wheel between the roll pairs and the wire sensor at the inlet. The app measures every feed, tops up slips, stops on jams, and pauses for rod changes when rods are pushed through one another.',
      'Ein Raspberry Pi Pico liest das Messrad zwischen den Rollenpaaren und den Drahtsensor am Einlauf. Die App misst jeden Vorschub, fördert bei Schlupf nach, stoppt bei Klemmern und pausiert für Stangenwechsel, wenn Stangen einander durchschieben.',
    ],
    ['Macro name', 'Name des Makros'],
    ['X name', 'Name von X'],
    ['Y name', 'Name von Y'],
    ['Z name', 'Name von Z'],
    ['A name', 'Name von A'],
    ['B name', 'Name von B'],
    ['C name', 'Name von C'],
    ['X unit', 'Einheit von X'],
    ['Y unit', 'Einheit von Y'],
    ['Z unit', 'Einheit von Z'],
    ['A unit', 'Einheit von A'],
    ['B unit', 'Einheit von B'],
    ['C unit', 'Einheit von C'],
    ['e.g. Feed', 'z. B. Vorschub'],
    ['Jog {} minus', '{1} in Minus-Richtung verfahren'],
    ['Jog {} plus', '{1} in Plus-Richtung verfahren'],
    ['Character counting', 'Zeichen zählen'],
    ['Send and wait for ok', 'Senden und auf ok warten'],
    ['Program finished: {} lines in {}.', 'Programm fertig: {1} Zeilen in {2}.'],
    [
      'Program finished: {} lines in {}, {n} error{s}.',
      'Programm fertig: {1} Zeilen in {2}, {3} Fehler.',
    ],
    [
      'Carrying on without {l}: confirmed by the operator.',
      'Weiter ohne {1}: vom Bediener bestätigt.',
    ],
    ['line {} ({})', 'Zeile {1} ({2})'],
    [
      'Bend {}: the measured angle is far from the drawing. Check for a typo; nothing was saved.',
      'Biegung {1}: Der gemessene Winkel liegt weit neben der Zeichnung. Auf Tippfehler prüfen; nichts wurde gespeichert.',
    ],
  ];

  /* the same in German */
  const SAME = ['Alarm', 'Firmware', 'Sensor', 'Normal'];

  /* rows whose English the code joins from pieces ('Collision' + ' in bend ' + n): a search for the sentence
     cannot find them in the code, so the test looks for their words */
  const JOINED = [
    '{n} line is longer than the receive buffer and will fail.',
    '{n} lines are longer than the receive buffer and will fail.',
    "The app doesn't know where the bend disc (Z) was left (first homing, or the last move was cut off). Jog it until its screw head is within about {}° of its sensor (Jog card), with the pins down. The app then searches up to {}° each way.",
    "The app doesn't know where the head (A) was left (first homing, or the last move was cut off). Jog it until its screw head is within about {}° of its sensor (Jog card), with the pins down. The app then searches up to {}° each way.",
    "The app doesn't know where the bend disc (Z) and the head (A) were left (first homing, or the last move was cut off). Jog each until its screw head is within about {}° of its sensor (Jog card), with the pins down. The app then searches up to {}° each way.",
    'Batch: part {} of {} starts in 2 s (load a new rod at the prompt).',
    ', {} % scrap (this order: {n} rod{s}, {} %). Rod {} mm.',
    ', {} % scrap (this order: {n} rod{s}, {} %). Rod {} mm; 3D parts start before the last {} mm, where the old rod is only pushed.',
    'Last {} feeds: the wheel measured {} % more than commanded.',
    'Last {} feeds: the wheel measured {} % less than commanded.',
  ];

  const { translate } = table.make(ROWS, table.known);
  const API = { ROWS, SAME, JOINED, translate };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else /** @type {any} */ (root).WBTextDEControl = API;
})(typeof window !== 'undefined' ? window : globalThis);
