/* Wire Bender: the safety text in German (no DOM; also runs in Node for the tests). i18n.js translates the fixed
   labels from its own table; the text an operator reads at the machine is mostly built with numbers and names in
   it: the "Before starting" items and the boxes ticked there, the reasons a start or resume is refused, the prompts
   of a program (M0) and the alarm explanations. This module turns those into German, whole sentence by whole
   sentence; text it does not know stays English (null). i18n.js calls translate() only in the German interface. */
(function (root) {
  'use strict';

  /* materials (sim.js MATERIALS) as i18n.js names them */
  const MATERIAL = {
    'Mild steel': 'Baustahl',
    'Spring steel': 'Federstahl',
    'Stainless steel': 'Edelstahl',
    'Galvanised steel': 'Verzinkter Stahl',
    'Music wire': 'Klaviersaitendraht',
    'Phosphor bronze': 'Phosphorbronze',
    Brass: 'Messing',
  };
  /** @param {string} name */
  const material = (name) => MATERIAL[name.trim()] || name.trim();
  /** a wire, as "Ø2 mm Baustahl-Draht" without a material: "Ø2 mm Draht" @param {string} d @param {string} mat */
  const wire = (d, mat) => `Ø${d} mm ${mat.trim() ? material(mat) + '-Draht' : 'Draht'}`;

  /* whole sentences without numbers */
  /** @type {Record<string, string>} */
  const EXACT = {
    /* "Before starting" */
    'Machine connected': 'Maschine verbunden',
    'The machine is not connected': 'Die Maschine ist nicht verbunden',
    'GRBL is idle': 'GRBL ist bereit (Idle)',
    'Feed monitor connected': 'Vorschubmessung verbunden',
    'Feed monitor not connected (fine on the simulator; the real machine needs it)':
      'Vorschubmessung nicht verbunden (im Simulator in Ordnung; die echte Maschine braucht sie)',
    'The feed monitor is not connected. It watches the driver alarms, the lid and the buttons, so the real machine needs it. Connect it in the feed card.':
      'Die Vorschubmessung ist nicht verbunden. Sie überwacht die Treiberalarme, den Deckel und die Taster, deshalb braucht die echte Maschine sie. In der Vorschubkarte verbinden.',
    'Homed since connecting': 'Referenzfahrt seit dem Verbinden erfolgt',
    'Not homed since connecting (or since a driver alarm or the E-stop). Home ($H) first: with soft and hard limits off, nothing else keeps the pins, disc and head inside their travel.':
      'Keine Referenzfahrt seit dem Verbinden (oder seit einem Treiberalarm oder dem Not-Halt). Zuerst Referenzfahrt ($H): Software- und Hardware-Endlagen sind aus, nichts anderes hält Stifte, Biegescheibe und Kopf in ihrem Verfahrbereich.',
    'Homing is off ($22=0): the pins must be down, the disc at the fork (Z0) and the head at A0 before starting.':
      'Referenzfahrt ist aus ($22=0): Vor dem Start müssen die Stifte unten, die Biegescheibe an der Gabel (Z0) und der Kopf bei A0 stehen.',
    'Board settings not read yet, so soft limits are not checked.':
      'Die Einstellungen der Steuerplatine sind noch nicht gelesen, daher werden die Software-Endlagen nicht geprüft.',
    'The plan clears the machine': 'Der Plan kollidiert nicht mit der Maschine',
    'The plan fits inside the soft limits': 'Der Plan liegt innerhalb der Software-Endlagen',
    'The bend zero (G54) was not recorded by this app, so it is not checked. Store it again in Machine setup (pins straddling the wire, bend plane level).':
      'Der Biegenullpunkt (G54) wurde nicht von dieser App gespeichert und wird daher nicht geprüft. In der Maschineneinrichtung neu speichern (Stifte beidseits des Drahts, Biegeebene waagerecht).',
    'The board has not reported its work offset yet. Press Check again in a moment.':
      'Die Steuerplatine hat ihren Werkstück-Nullpunkt noch nicht gemeldet. Gleich noch einmal prüfen.',
    'Bend zero (G54) where the setup stored it':
      'Biegenullpunkt (G54) wie bei der Einrichtung gespeichert',
    'Test program written by the app (no part to simulate)':
      'Testprogramm der App (kein Teil zu simulieren)',
    'This program was not simulated: no plan in Program matches it, so its moves were not checked for collisions. Open the part in Design, let Program simulate it and send it from there.':
      'Dieses Programm wurde nicht simuliert: Kein Plan im Programm passt dazu, seine Bewegungen wurden also nicht auf Kollisionen geprüft. Das Teil im Entwurf öffnen, im Programm simulieren lassen und von dort senden.',
    'Every Y, Z and A target is inside the travel':
      'Jedes Ziel auf Y, Z und A liegt im Verfahrbereich',
    "The machine lost its position since the part stopped, so this part can't be finished. Cut it off at the nozzle and start again.":
      'Die Maschine hat seit dem Stopp ihre Position verloren, daher lässt sich dieses Teil nicht mehr fertig biegen. An der Düse abschneiden und neu beginnen.',
    'The lid is open (door input)': 'Der Deckel ist offen (Türeingang)',
    'Lid closed (door input)': 'Deckel geschlossen (Türeingang)',
    'Before starting': 'Vor dem Start',
    'Fix the items marked ✕ first.': 'Zuerst die mit ✕ markierten Punkte beheben.',
    'Check again': 'Erneut prüfen',
    /* what the operator ticks */
    'The tooling for this program is fitted': 'Das Werkzeug für dieses Programm ist eingesetzt',
    'The wire is loaded': 'Der Draht ist geladen',
    'The part made so far is still in the machine, untouched':
      'Das bisher gefertigte Teil ist noch in der Maschine, unberührt',
    'Nothing loose in the bending area; hands clear': 'Nichts Loses im Biegebereich; Hände weg',
    'The lid is closed': 'Der Deckel ist geschlossen',
    /* prompts (M0) and the run screen */
    'Close the lid of the machine. Then press Resume.':
      'Den Deckel der Maschine schließen. Dann Fortsetzen drücken.',
    'The part is cut. Take it out. Then press Resume to finish.':
      'Das Teil ist abgeschnitten. Herausnehmen. Dann zum Abschließen Fortsetzen drücken.',
    'Cut the part off at the nozzle and take it out. Then press Resume to finish.':
      'Das Teil an der Düse abschneiden und herausnehmen. Dann zum Abschließen Fortsetzen drücken.',
    'Cut the test piece off at the nozzle, measure the bend angle and enter it under Program > Measure > New wire rod. Then press Resume.':
      'Das Probestück an der Düse abschneiden, den Biegewinkel messen und unter Programm > Messen > Neue Drahtstange eintragen. Dann Fortsetzen drücken.',
    'The program paused (M0). Press Resume to carry on.':
      'Das Programm hält an (M0). Zum Weitermachen Fortsetzen drücken.',
    'The lid is open. The machine is holding. Close the lid, then press Resume.':
      'Der Deckel ist offen. Die Maschine hält an. Deckel schließen, dann Fortsetzen drücken.',
    /* the dialogs before going on after a refused line, and before saving unsafe G-code */
    'Resume without the refused line?': 'Ohne die abgelehnte Zeile fortsetzen?',
    'Resume without it': 'Ohne sie fortsetzen',
    'Keep paused': 'Angehalten lassen',
    'Download G-code that is not safe to run?': 'G-Code herunterladen, der nicht sicher läuft?',
    'Download anyway': 'Trotzdem herunterladen',
  };

  /* the reasons a start, a resume or a move is refused (feed-core.js, preflight-core.js, grbl-sender.js); they are
     shown after "Start refused: ", "Homing refused: ", "Interlock: "… and alone in the safety bar */
  /** @type {Record<string, string>} */
  const REASON = {
    'the E-stop is pressed': 'der Not-Halt ist gedrückt',
    'the feed monitor stopped answering': 'die Vorschubmessung antwortet nicht mehr',
    'the feed monitor disconnected': 'die Vorschubmessung wurde getrennt',
    'the lid is open': 'der Deckel ist offen',
    'the lid was opened': 'der Deckel wurde geöffnet',
    'the feed hold button was pressed': 'der Taster Vorschubhalt wurde gedrückt',
    'the feed monitor is not connected (it watches the driver alarms, the lid and the buttons). Connect it in the feed card':
      'die Vorschubmessung ist nicht verbunden (sie überwacht die Treiberalarme, den Deckel und die Taster). In der Vorschubkarte verbinden',
    'the machine is not homed (since connecting, a driver alarm or the E-stop). Home ($H) first':
      'die Maschine hat keine Referenzfahrt (seit dem Verbinden, einem Treiberalarm oder dem Not-Halt). Zuerst Referenzfahrt ($H)',
    'this program was not simulated. Send it from Program':
      'dieses Programm wurde nicht simuliert. Aus dem Programm senden',
    "the machine lost its position since the part stopped, so it can't be finished. Cut it off and start again":
      'die Maschine hat seit dem Stopp des Teils ihre Position verloren, daher lässt es sich nicht mehr fertig biegen. Abschneiden und neu beginnen',
    'the plan has errors or collisions. Fix it in Program first':
      'der Plan hat Fehler oder Kollisionen. Zuerst im Programm beheben',
    'path check paused the part. Confirm on the run screen or Stop':
      'die Bahnprüfung hat das Teil pausiert. Auf dem Laufbildschirm bestätigen oder Stopp',
  };
  /* the axes as a driver alarm names them (feed-core.js AXIS_NAMES) */
  /** @type {Record<string, string>} */
  const AXIS = {
    'X feed': 'X (Vorschub)',
    'Y lift': 'Y (Stifthub)',
    'Z bend': 'Z (Biegescheibe)',
    'A rotate': 'A (Kopfdrehung)',
  };
  /** @param {string} list "X feed, Z bend" */
  const axisNames = (list) =>
    list
      .split(', ')
      .map((name) => AXIS[name] || name)
      .join(', ');
  /* what the check before a start can't follow in a program, by its G-code (preflight-core.js UNCHECKED) */
  /** @type {Record<string, string>} */
  const UNCHECKED = {
    'an arc move': 'eine Bogenbewegung',
    'a work offset change': 'eine Änderung des Nullpunkts',
    'a move to a stored position': 'eine Fahrt zu einer gespeicherten Position',
    inches: 'Zoll',
    'a tool length offset': 'eine Werkzeuglängenkorrektur',
    'a move in machine coordinates': 'eine Bewegung in Maschinenkoordinaten',
    'another work offset': 'ein anderer Nullpunkt',
  };
  /* one reason why a program does not fit the travel (preflight-core.js travelProblems, softLimitProblems) */
  /** @type {[RegExp, (...m: string[]) => string][]} */
  const TRAVEL_RX = [
    [/^line (\d+): (.+)$/, (_, n, what) => `Zeile ${n}: ${travelProblem(what)}`],
    [
      /^([YZA])(\S+) is outside [YZA] (\S+) to (\S+?)( mm|°)$/,
      (_, axis, at, from, to, unit) =>
        `${axis}${at} liegt außerhalb von ${axis} ${from} bis ${to}${unit}`,
    ],
    [/^a relative move \(G91\) on (.+)$/, (_, axes) => `eine relative Bewegung (G91) auf ${axes}`],
    [/^G92 shifts (.+)$/, (_, axes) => `G92 verschiebt ${axes}`],
    [/^a system command \((.+)\)$/, (_, command) => `ein Systembefehl (${command})`],
    [
      /^(.+) \((G[\d.]+)\)$/,
      (whole, what, g) => (UNCHECKED[what] ? `${UNCHECKED[what]} (${g})` : whole),
    ],
    [
      /^([XYZA]) needs (\S+) but (\$\d+) is (\S+)$/,
      (_, axis, need, setting, travel) => `${axis} braucht ${need}, aber ${setting} ist ${travel}`,
    ],
  ];
  /** @param {string} text @returns {string} the German, or the text when it is not known */
  function travelProblem(text) {
    for (const [re, de] of TRAVEL_RX) {
      const m = re.exec(text);
      if (m) return de(...m);
    }
    return text;
  }
  /** @param {string} list */
  const travelProblems = (list) => list.split('; ').map(travelProblem).join('; ');

  /** @type {[RegExp, (...m: string[]) => string][]} */
  const REASON_RX = [
    [/^driver alarm on ([^.]+)$/, (_, axes) => `Treiberalarm an ${axisNames(axes)}`],
    [
      /^the program leaves the travel \((.+)\)$/,
      (_, what) => `das Programm verlässt den Verfahrbereich (${travelProblem(what)})`,
    ],
    [
      /^the machine moved since the resume program was made \((.+)\)\. Make it again$/,
      (_, moved) =>
        `die Maschine wurde bewegt, seit das Fortsetzungsprogramm erstellt wurde (${moved}). Neu erstellen`,
    ],
    [
      /^GRBL refused line (\d+) \((.*)\) and skipped it\. Confirm on the run screen that the part may go on without it, or Stop$/,
      (_, n, line) =>
        `GRBL hat Zeile ${n} (${line}) abgelehnt und übersprungen. Auf dem Laufbildschirm bestätigen, dass das Teil ohne sie weitergehen darf, oder Stopp`,
    ],
    [
      /^path check flagged (.+) \((.+)\)\. Confirm on the run screen or Stop$/,
      (_, move, bad) =>
        `die Bahnprüfung hat ${move} gemeldet (${bad}). Auf dem Laufbildschirm bestätigen oder Stopp`,
    ],
  ];
  /**
   * A refusal reason in German, or the English when it is not known.
   * @param {string} text
   * @returns {string}
   */
  function reason(text) {
    if (REASON[text]) return REASON[text];
    for (const [re, de] of REASON_RX) {
      const m = re.exec(text);
      if (m) return de(...m);
    }
    return text;
  }

  /**
   * A reason as the safety bar shows it, a line of its own with a capital letter (operator-core.js interlockText).
   * @param {string} text
   * @returns {string | null}
   */
  function barReason(text) {
    const why = text.charAt(0).toLowerCase() + text.slice(1),
      german = reason(why);
    return why === text || german === why ? null : german.charAt(0).toUpperCase() + german.slice(1);
  }

  /* GRBL's alarm explanations (control-reference.js ALM), without the final full stop */
  /** @type {Record<string, string>} */
  const ALARM = {
    'Hard limit triggered. Position is likely lost: re-home':
      'Hardware-Endlage ausgelöst. Position wahrscheinlich verloren: neu referenzieren',
    'Soft limit: the move would exceed machine travel':
      'Software-Endlage: Die Bewegung würde den Verfahrbereich überschreiten',
    'Reset while moving. Position is likely lost: re-home':
      'Zurückgesetzt während der Bewegung. Position wahrscheinlich verloren: neu referenzieren',
    'Probe was not in the expected state before probing':
      'Der Tasteingang war vor dem Antasten nicht im erwarteten Zustand',
    'Probe did not make contact': 'Der Tasteingang hat nicht ausgelöst',
    'Homing failed: reset during the homing cycle':
      'Referenzfahrt fehlgeschlagen: zurückgesetzt während der Referenzfahrt',
    'Homing failed: safety door opened': 'Referenzfahrt fehlgeschlagen: Schutztür geöffnet',
    'Homing failed: could not pull off the limit switch':
      'Referenzfahrt fehlgeschlagen: konnte nicht vom Endschalter freifahren',
    'Homing failed: limit switch not found':
      'Referenzfahrt fehlgeschlagen: Endschalter nicht gefunden',
    'Homing failed: second switch not found (dual axis)':
      'Referenzfahrt fehlgeschlagen: zweiter Schalter nicht gefunden (Doppelachse)',
    'see the console': 'siehe Konsole',
    'reset while moving, so positions may be lost. Home before running':
      'zurückgesetzt während der Bewegung, Positionen können verloren sein. Vor dem Lauf Referenzfahrt',
  };

  /* the state the board reports (grbl-sender.js), as the end of a sentence */
  /** @type {Record<string, string>} */
  const STATE_IS = {
    Run: 'fährt gerade',
    Hold: 'ist angehalten',
    Jog: 'ist im Tippbetrieb',
    Home: 'macht die Referenzfahrt',
    Alarm: 'ist im Alarm',
    Door: 'meldet „Tür offen“',
    Check: 'ist im Prüfmodus',
    Sleep: 'ist im Ruhezustand',
    Connecting: 'verbindet gerade',
    Disconnected: 'ist nicht verbunden',
    'No response': 'antwortet nicht',
  };
  /** @param {string} state */
  const stateIs = (state) => STATE_IS[state] || `ist im Zustand ${state}`;

  /* sentences with numbers or names in them */
  /** @type {[RegExp, (...m: string[]) => string][]} */
  const PATTERNS = [
    /* "Before starting" */
    [
      /^GRBL is (\w+|No response)(: home \(\$H\) or unlock \(\$X\) first|: close the lid)?$/,
      (_, state, more) =>
        `GRBL ${stateIs(state)}${more ? (/lid/.test(more) ? ': Deckel schließen' : ': zuerst Referenzfahrt ($H) oder entsperren ($X)') : ''}`,
    ],
    [
      /^GRBL is (\w+|No response)\. It must be Idle to start\.$/,
      (_, state) => `GRBL ${stateIs(state)}. Zum Starten muss es bereit (Idle) sein.`,
    ],
    [
      /^The machine is (\w+|No response)\. It must be idle \(home or unlock first\)\.$/,
      (_, state) =>
        `Die Maschine ${stateIs(state)}. Sie muss bereit (Idle) sein (zuerst Referenzfahrt oder entsperren).`,
    ],
    [
      /^The machine is (\w+|No response): wait until it is idle$/,
      (_, state) => `Die Maschine ${stateIs(state)}: warten, bis sie bereit (Idle) ist`,
    ],
    /* the machine tests, before they write a measured value (mtest.js); a line for each setting */
    [
      /^Write these settings to the board\?\n\n([\s\S]*)$/,
      (_, list) =>
        `Diese Einstellungen auf die Platine schreiben?\n\n${list.replace(/\(was /g, '(bisher ')}`,
    ],
    [/^Interlock: (.+)$/, (_, why) => `Verriegelung: ${reason(why)}`],
    [/^Start refused: (.+?)\.?$/, (_, why) => `Start abgelehnt: ${reason(why)}.`],
    [/^Resume refused: (.+?)\.?$/, (_, why) => `Fortsetzen abgelehnt: ${reason(why)}.`],
    [
      /^The plan has (\d+) errors? \((.*)\)\. Fix it in Program first\.$/,
      (_, n, first) => `Der Plan hat ${n} Fehler (${first}). Zuerst im Programm beheben.`,
    ],
    [
      /^The plan still has (\d+) collisions?\. Fix it in Program first\.$/,
      (_, n) =>
        `Der Plan hat noch ${n} Kollision${n === '1' ? '' : 'en'}. Zuerst im Programm beheben.`,
    ],
    [
      /^Plan clears, with (\d+) close calls?\.$/,
      (_, n) => `Der Plan ist frei, mit ${n} knapp${n === '1' ? 'en Stelle' : 'en Stellen'}.`,
    ],
    [
      /^Soft limits \(\$20=1\) would stop the run: (.+)\. Raise the max travel or turn soft limits off for the feed axis\.$/,
      (_, what) =>
        `Die Software-Endlagen ($20=1) würden den Lauf anhalten: ${travelProblems(what)}. Den maximalen Verfahrweg erhöhen oder die Software-Endlagen für die Vorschubachse ausschalten.`,
    ],
    [
      /^Feed steps match tooling set (\S+) \(\$100=(.+)\)$/,
      (_, set, v) => `Vorschubschritte passen zu Werkzeugsatz ${set} ($100=${v})`,
    ],
    [
      /^\$100 is (\S+), but tooling set (\S+) for Ø(\S+) wire needs (\S+) \((your calibration|CAD value)\)\. Lengths would be (\S+) % off\.$/,
      (...m) =>
        `$100 ist ${m[1]}, aber Werkzeugsatz ${m[2]} für Ø${m[3]}-Draht braucht ${m[4]} (${m[5] === 'CAD value' ? 'CAD-Wert' : 'Ihre Kalibrierung'}). Längen wären um ${m[6]} % falsch.`,
    ],
    [/^Write \$100=(.+)$/, (_, v) => `$100=${v} schreiben`],
    [
      /^The bend zero \(G54\) moved since the setup stored it: (.+)\. Every bend would land wrong\. Store the zero again in Machine setup, or put it back\.$/,
      (_, moved) =>
        `Der Biegenullpunkt (G54) hat sich seit der Einrichtung verschoben: ${moved.replace(/ instead of /g, ' statt ')}. Jede Biegung läge falsch. Den Nullpunkt in der Maschineneinrichtung neu speichern oder zurücksetzen.`,
    ],
    [
      /^The program leaves the travel of the pins, disc or head: (.+)\.$/,
      (_, what) =>
        `Das Programm verlässt den Verfahrbereich der Stifte, der Biegescheibe oder des Kopfs: ${travelProblems(what)}.`,
    ],
    [
      /^The machine moved since the resume program was made \((.+)\)\. Make the resume program again\.$/,
      (_, moved) =>
        `Die Maschine wurde bewegt, seit das Fortsetzungsprogramm erstellt wurde (${moved}). Das Fortsetzungsprogramm neu erstellen.`,
    ],
    /* what the operator ticks */
    [
      /^Pin set (\S+) and the (\S+)×(\S+) mm nozzle bushing are fitted$/,
      (_, set, bore, od) => `Stiftsatz ${set} und die Düsenbuchse ${bore}×${od} mm sind eingesetzt`,
    ],
    [
      /^Ø(\S+) mm (.*?) ?wire is loaded, tip flush with the nozzle$/,
      (_, d, mat) => `${wire(d, mat)} ist geladen, Spitze bündig mit der Düse`,
    ],
    /* prompts (M0): G-code comments drop the brackets, and control.js shows D2 mm as Ø2 mm */
    [
      /^Fit tooling set (\S+) \(?pins, rolls, guides\)? and the (\S+) x (\S+) nozzle bushing\. Load Ø(\S+) mm (.*?) ?wire with the tip flush with the nozzle\. Then press Resume\.$/,
      (...m) =>
        `Werkzeugsatz ${m[1]} (Stifte, Rollen, Führungen) und die Düsenbuchse ${m[2]} x ${m[3]} einsetzen. ${wire(m[4], m[5])} laden, Spitze bündig mit der Düse. Dann Fortsetzen drücken.`,
    ],
    [
      /^Fit tooling set (\S+) and the (\S+) x (\S+) nozzle bushing\. Load Ø(\S+) mm (.*?) ?wire, tip flush with the nozzle\. Then press Resume\.$/,
      (...m) =>
        `Werkzeugsatz ${m[1]} und die Düsenbuchse ${m[2]} x ${m[3]} einsetzen. ${wire(m[4], m[5])} laden, Spitze bündig mit der Düse. Dann Fortsetzen drücken.`,
    ],
    [
      /^Resuming (?:at bend (\d+)|after the last bend)\. The part made so far must still be in the machine, untouched, and Y, Z and A must still be homed \(?never home with a part in the machine\)?\. Then press Resume\.$/,
      (_, n) =>
        `Fortsetzen ${n ? `bei Biegung ${n}` : 'nach der letzten Biegung'}. Das bisher gefertigte Teil muss unberührt in der Maschine sein, und Y, Z und A müssen noch referenziert sein (nie mit einem Teil in der Maschine referenzieren). Dann Fortsetzen drücken.`,
    ],
    [
      /^Piece (\d+) of (\d+): disc (\S+) deg\. Cut it off at the nozzle, write (\d+) on it, then press Resume\.$/,
      (_, k, n, z, mark) =>
        `Stück ${k} von ${n}: Biegescheibe ${z}°. An der Düse abschneiden, ${mark} daraufschreiben, dann Fortsetzen drücken.`,
    ],
    [
      /^New rod: load Ø(\S+) mm (.*?) ?wire, tip flush with the nozzle\. Then press Resume\.$/,
      (_, d, mat) =>
        `Neue Stange: ${wire(d, mat)} laden, Spitze bündig mit der Düse. Dann Fortsetzen drücken.`,
    ],
    /* the dialogs' explanations */
    [
      /^GRBL refused and skipped:\n([\s\S]*)\n\nIf that line lowered the pins, moved the disc or turned the head, the next moves start from the wrong place\. Resume only if you are sure the part can go on without it; otherwise Stop and take the part out\.$/,
      (_, lines) =>
        `GRBL hat abgelehnt und übersprungen:\n${lines.replace(/^line (\d+):/gm, 'Zeile $1:')}\n\nFalls diese Zeile die Stifte gesenkt, die Biegescheibe bewegt oder den Kopf gedreht hat, beginnen die nächsten Bewegungen an der falschen Stelle. Nur fortsetzen, wenn das Teil sicher ohne sie weitergehen kann; sonst Stopp und das Teil herausnehmen.`,
    ],
    [
      /^The simulation found (collisions|errors) in this plan, so the machine can hit the part or the tooling\. The file is marked NOT SAFE TO RUN at the top\. Fix the part or the setup and download it again before running it on any machine\.$/,
      (_, what) =>
        `Die Simulation hat ${what === 'collisions' ? 'Kollisionen' : 'Fehler'} in diesem Plan gefunden, die Maschine kann also das Teil oder das Werkzeug treffen. Die Datei ist oben mit NOT SAFE TO RUN markiert. Teil oder Einrichtung korrigieren und erneut herunterladen, bevor sie auf irgendeiner Maschine läuft.`,
    ],
    /* alarms */
    [
      /^Alarm (\d+): (.+?)\.*$/,
      (whole, n, text) => (ALARM[text] ? `Alarm ${n}: ${ALARM[text]}.` : whole),
    ],
  ];

  /**
   * The German of one whole piece of safety text, or null when this module does not know it (it then stays
   * English, or i18n.js's own table translates it).
   * @param {string} text
   * @returns {string | null}
   */
  function translate(text) {
    const key = String(text == null ? '' : text).trim();
    if (!key) return null;
    if (EXACT[key]) return EXACT[key];
    for (const [re, de] of PATTERNS) {
      const m = re.exec(key);
      if (m) {
        const out = de(...m);
        return out === key ? null : out;
      }
    }
    return barReason(key);
  }

  const API = { MATERIAL, EXACT, REASON, ALARM, reason, translate };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else /** @type {any} */ (root).WBSafetyDE = API;
})(typeof window !== 'undefined' ? window : globalThis);
