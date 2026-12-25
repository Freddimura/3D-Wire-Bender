/* Wire Bender: the changing text of a normal job in German (no DOM; also runs in Node for the tests). i18n.js
   translates the fixed labels from its own table and safety-de.js the safety text. This module covers the
   sentences that are built with numbers and names in them while a part is designed, planned and run: Design's
   checks and their fixes, the machine chip, the next step, the geometry helper, Program's tiles, notes, bend
   list and accuracy, and Control's status and run screen. Whole piece by whole piece; text it does not know
   stays English (null). Machine part names from the CAD model stay as they are, in quotes. */
(function (root) {
  'use strict';
  const load = typeof require !== 'undefined' ? require : null;
  const safetyDE = () => root.WBSafetyDE || (load ? load('./safety-de.js') : null);

  /* a number as the app writes it, and a time as m:ss */
  const N = String.raw`-?\d+(?:\.\d+)?`;
  const T = String.raw`\d+:\d\d(?::\d\d)?`;

  /** @param {string} name */
  const material = (name) => {
    const table = safetyDE();
    return (table && table.MATERIAL[name.trim()]) || name.trim();
  };
  /** @param {string|number} n @param {string} one @param {string} many */
  const count = (n, one, many) => `${n} ${String(n) === '1' ? one : many}`;
  /** @param {string|number} n */
  const bends = (n) => count(n, 'Biegung', 'Biegungen');
  /** @param {string|number} n */
  const collisions = (n) => count(n, 'Kollision', 'Kollisionen');
  /** @param {string|number} n */
  const closeCalls = (n) => count(n, 'Engstelle', 'Engstellen');
  /** @param {string|number} n */
  const turns = (n) => count(n, 'Windung', 'Windungen');

  /* the parts of the machine as messages name them (partName in sim-model.js), in lower case; # stands for a number */
  /** @type {Record<string, string>} */
  const PRIM = {
    machine: 'Maschine',
    'pin +y': 'Stift +Y',
    'pin −y': 'Stift −Y',
    'bend disc': 'Biegescheibe',
    'nozzle holder': 'Düsenhalter',
    'nozzle holder cone': 'Düsenhalterkegel',
    'nozzle bushing (die)': 'Düsenbuchse (Matrize)',
    'head plate': 'Kopfplatte',
    'head plate boss': 'Nabe der Kopfplatte',
    'tower cover': 'Turmabdeckung',
    quill: 'Pinole',
    'quill housing': 'Pinolengehäuse',
    'quill flange': 'Pinolenflansch',
    table: 'Tisch',
    cabinet: 'Gehäuse',
    /* the v5 machine */
    nose: 'Düsennase',
    'nozzle block': 'Düsenblock',
    arm: 'Arm der Biegeeinheit',
    'head cover upper -y': 'Kopfabdeckung oben, −Y',
    'head cover upper +y': 'Kopfabdeckung oben, +Y',
    'head cover lower -y': 'Kopfabdeckung unten, −Y',
    'head cover lower +y': 'Kopfabdeckung unten, +Y',
    'head cover front panel': 'Kopfabdeckung vorn',
    'front plate': 'Frontplatte',
    'stage table': 'A-Drehtisch',
    'stage housing #': 'Gehäuse # des A-Drehtischs',
    'a homing sensor inductive': 'Referenzsensor der A-Achse',
    'cabinet side +y': 'Schrankseite +Y',
    'cabinet side -y': 'Schrankseite −Y',
    'cabinet cover': 'Schrankhaube',
    'cabinet back': 'Schrankrückwand',
    'cabinet front': 'Schrankfront',
    'cabinet fan': 'Schranklüfter',
    'floor beam front': 'Bodenprofil vorn',
    'floor beam rear': 'Bodenprofil hinten',
    'foot # pad': 'Stellfuß #',
    'foot # stud': 'Gewindestange von Stellfuß #',
    'foot # nut': 'Mutter von Stellfuß #',
  };
  /** The German of a machine part's name, or null for a part the machine doesn't have. @param {string} name */
  function partGerman(name) {
    const key = name.trim().toLowerCase();
    if (Object.hasOwn(PRIM, key)) return PRIM[key];
    const number = /\b\d+\b/.exec(key),
      row = number ? key.replace(number[0], '#') : '';
    return Object.hasOwn(PRIM, row) ? PRIM[row].replace('#', number[0]) : null;
  }
  /** a machine part in a sentence, in quotes: a part of an imported machine as its CAD names it. @param {string} name */
  const prim = (name) =>
    `„${partGerman(name) || name.trim().replace(/^./, (first) => first.toUpperCase())}“`;

  /* the homed axes as the homing dialog names them (control.js) */
  /** @type {Record<string, string>} */
  const AXIS = {
    'bend disc (Z)': 'die Biegescheibe (Z)',
    'head (A)': 'der Kopf (A)',
  };

  /* what one machine move does (sim.js moveName) */
  /** @type {Record<string, string>} */
  const MOVE = {
    feed: 'Vorschub',
    'head rotation': 'Kopfdrehung',
    'pins up': 'Stifte hoch',
    'pins down': 'Stifte runter',
    'disc to the wire': 'Scheibe an den Draht',
    'disc back to 0': 'Scheibe zurück auf 0',
    'pin shift': 'Stiftwechsel',
    bending: 'Biegen',
    release: 'Entlasten',
  };
  /** @param {string} list "feed + pins up" @returns {string | null} */
  function moveParts(list) {
    const out = list.split(' + ').map((part) => MOVE[part]);
    return out.every(Boolean) ? out.join(' + ') : null;
  }
  /** "Bend 2, feed + pins up", "Tail feed + disc back to 0", "End, pins down" @param {string} text @returns {string | null} */
  function move(text) {
    let m = /^Bend (\d+), (.+)$/.exec(text);
    if (m) {
      const parts = moveParts(m[2]);
      return parts ? `Biegung ${m[1]}, ${parts}` : null;
    }
    m = /^Tail feed(?: \+ (.+))?$/.exec(text);
    if (m) {
      const parts = m[1] ? moveParts(m[1]) : '';
      return parts === null ? null : `Vorschub am Ende${parts ? ' + ' + parts : ''}`;
    }
    m = /^End, (.+)$/.exec(text);
    if (m) {
      const parts = moveParts(m[1]);
      return parts ? `Ende, ${parts}` : null;
    }
    return null;
  }

  /** a run in the run log: "Ø2 Spring steel · part 1/3 · from bend 2 · calibration" (control.js). A file opened
      from disk has no wire and material @param {string} text @returns {string | null} */
  function runLine(text) {
    const [wire, ...rest] = ` ${text}`.split(' · ').map((bit) => bit.trim());
    const what = /^(Ø\S+)(?: (.+))?$/.exec(wire);
    const out = rest.map((bit) => {
      const made = /^(part|from bend) (\d+(?:\/\d+)?)$/.exec(bit);
      if (made) return `${made[1] === 'part' ? 'Teil' : 'ab Biegung'} ${made[2]}`;
      return bit === 'calibration' ? 'Kalibrierung' : null;
    });
    if ((wire && !what) || !out.every(Boolean)) return null;
    const first = what ? what[1] + (what[2] ? ` ${material(what[2])}` : '') : '';
    return [first, ...out].join(' · ').trim();
  }
  /** what the run screen says about a batch after its count, piece by piece: "made · 0:13 each · 286/h · done about
      18:55 · 1.4 m of wire · 10 per rod · 2 440 mm left · feed top-ups 2 · stops 1" (run-log-core.js)
      @param {string} bits @param {string} dot @returns {string | null} */
  function batchLine(bits, dot) {
    /** @type {Array<[RegExp, string]>} */
    const PIECES = [
      [new RegExp(`^(${T}) each$`), 'je $1'],
      [/^(\d+\/h)$/, '$1'],
      [/^done about (.+)$/, 'fertig gegen $1'],
      [new RegExp(`^(${N}) m of wire$`), '$1 m Draht'],
      [/^(\d+) per rod$/, '$1 pro Stange'],
      [/^([\d ,.]+) mm left$/, '$1 mm übrig'],
      [/^feed top-ups (\d+)$/, 'Nachförderungen $1'],
      [/^stops (\d+)$/, 'Stopps $1'],
    ];
    const out = bits
      .split(' · ')
      .slice(1)
      .map((bit) => {
        const piece = PIECES.find(([re]) => re.test(bit));
        return piece ? bit.replace(piece[0], piece[1]) : null;
      });
    return out.every(Boolean) ? ['fertig', ...out].join(' · ') + dot : null;
  }
  /** the axes off the plan at a feed hold, "X is 12.30 mm, the plan expects 0.00 to 10.00 mm (±3 mm); A is …"
      (control.js) @param {string} list @returns {string | null} */
  function offPlan(list) {
    const axis = new RegExp(
      `^([XYZA]) is (${N})( mm|°), the plan expects (?:(${N}) to )?(${N})(?: mm|°) \\(±(${N})(?: mm|°)\\)$`,
    );
    const out = list.split('; ').map((one) => {
      const m = axis.exec(one);
      if (!m) return null;
      const [, name, at, unit, from, to, tolerance] = m;
      return `${name} steht auf ${at}${unit}, der Plan erwartet ${from ? `${from} bis ` : ''}${to}${unit} (±${tolerance}${unit})`;
    });
    return out.every(Boolean) ? out.join('; ') : null;
  }

  /* what the board made of a setting written to it (machine-settings.js writeProblems, setup.js) */
  /** @type {[RegExp, (...m: string[]) => string][]} */
  const SETTING = [
    [
      /^\$(\d+)=(\S+) was refused; the board has (not reported a value|\S+)\.$/,
      (_, k, v, now) =>
        `$${k}=${v} wurde abgelehnt; die Platine hat ${now === 'not reported a value' ? 'keinen Wert gemeldet' : now}.`,
    ],
    [
      /^\$(\d+)=(\S+) was accepted, but the board did not report it back\.$/,
      (_, k, v) => `$${k}=${v} wurde angenommen, aber die Platine hat es nicht zurückgemeldet.`,
    ],
    [
      /^\$(\d+) reads back as (\S+), not (\S+)\.$/,
      (_, k, now, v) => `$${k} wird als ${now} zurückgelesen, nicht ${v}.`,
    ],
  ];
  /** one such sentence or several @param {string} text @returns {string | null} */
  function settingProblems(text) {
    const out = text.split(/(?<=\.) (?=\$)/).map((one) => {
      for (const [re, de] of SETTING) {
        const m = re.exec(one);
        if (m) return de(...m);
      }
      return null;
    });
    return out.every(Boolean) ? out.join(' ') : null;
  }

  /* a bend as the planner's errors name it (sim-plan.js bendName) */
  const BEND_NAME = String.raw`Bend (\d+) \(point (\d+)\)(?:, step (\d+) of (\d+))?`;
  /** @param {string} n @param {string} pt @param {string} [k] @param {string} [of] */
  const bendName = (n, pt, k, of) =>
    `Biegung ${n} (Punkt ${pt})${k ? `, Schritt ${k} von ${of}` : ''}`;

  /** a straight (design-fix.js segmentName) @param {string} name @param {boolean} [start] it begins the sentence */
  function segment(name, start) {
    let m = /^the lead-in \((\d+–\d+)\)$/.exec(name);
    if (m) return `${start ? 'Der' : 'den'} Anfang (${m[1]})`;
    m = /^the tail \((\d+–\d+)\)$/.exec(name);
    if (m) return `${start ? 'Das' : 'das'} Ende (${m[1]})`;
    m = /^straight (\d+–\d+)$/.exec(name);
    if (m) return `${start ? 'Die' : 'die'} Gerade ${m[1]}`;
    return null;
  }
  /** where a part is cut in two @param {string} name @returns {string} */
  function atSegment(name) {
    const text = segment(name) || name;
    return /^die Gerade /.test(text)
      ? text.replace(/^die Gerade /, 'an der Geraden ')
      : text.replace(/^(?:den|das) /, 'am ');
  }
  const SEGMENT = String.raw`the lead-in \(\d+–\d+\)|the tail \(\d+–\d+\)|straight \d+–\d+`;

  /** what is wrong with a part on the machine (design-explain.js problemText) @param {string} text @returns {string | null} */
  function problem(text) {
    if (text === "The part can't be bent") return 'Das Teil ist nicht biegbar';
    let m = /^Bend at point (\d+) can't be made$/.exec(text);
    if (m) return `Biegung an Punkt ${m[1]} ist nicht machbar`;
    m = /^(?:Bend at point (\d+)|The wire) hits the (.+)$/.exec(text);
    if (!m) return null;
    return `${m[1] ? `Biegung an Punkt ${m[1]}` : 'Der Draht'} kollidiert mit ${prim(m[2])}`;
  }

  /* when a piece of the part comes closest to the machine, and where it is at that moment (design-explain.js
     whenText and WHERE), with # for the bend's number */
  /** @type {Record<string, string>} */
  const NEAR_WHEN = {
    'while the wire feeds out for bend #': 'der Draht für Biegung # gefördert wird',
    'while the head turns for bend #': 'der Kopf für Biegung # dreht',
    'while the pins move for bend #': 'die Stifte für Biegung # fahren',
    'while the disc moves for bend #': 'die Scheibe für Biegung # dreht',
    'while bend # is made': 'Biegung # gebogen wird',
    'while bend # springs back': 'Biegung # zurückfedert',
    'while the machine moves to bend #': 'die Maschine zu Biegung # fährt',
    'while the tail feeds out': 'das Ende gefördert wird',
  };
  /** @type {Record<string, string>} */
  const NEAR_WHERE = {
    'At that moment it hangs below the wire, over the bend head':
      'hängt sie unter dem Draht, über dem Biegekopf',
    'At that moment it swings back towards the head': 'schwenkt sie zurück zum Kopf',
    'At that moment it passes beside the head': 'läuft sie neben dem Kopf vorbei',
  };
  /** what a straight or a bend does near the machine (design-explain.js clearanceText)
      @param {string} text @returns {string | null} */
  function nearMachine(text) {
    const m = /^(?:This straight \((\d+–\d+)\)|The bend at point (\d+)) (.+)$/.exec(text);
    if (!m) return null;
    const what = m[1] ? `Diese Gerade (${m[1]})` : `Die Biegung an Punkt ${m[2]}`;
    if (m[3] === 'stays more than 30 mm from the machine all the way.')
      return `${what} bleibt durchgehend mehr als 30 mm von der Maschine entfernt.`;
    const near = new RegExp(
      `^(?:hits the (.+?)|comes within (${N}) mm of the (.+?)|clears the machine\\. Closest (${N}) mm, to the (.+?),) (while .+?)(?: \\((${N}) mm into it\\))?\\.(?: (At that moment .+)\\.)?$`,
    ).exec(m[3]);
    if (!near) return null;
    const [, hit, within, nearPart, closest, clearPart, moment, deep, place] = near;
    const bend = /\d+/.exec(moment),
      when = NEAR_WHEN[bend ? moment.replace(bend[0], '#') : moment];
    if (!when || (place && !NEAR_WHERE[place])) return null;
    const during = `während ${bend ? when.replace('#', bend[0]) : when}`,
      then = place ? ` In diesem Moment ${NEAR_WHERE[place]}.` : '';
    if (hit) return `${what} trifft ${prim(hit)}, ${during} (${deep} mm tief).${then}`;
    if (within)
      return `${what} kommt bis auf ${within} mm an ${prim(nearPart)} heran, ${during}.${then}`;
    return `${what} läuft frei von der Maschine. Kleinster Abstand ${closest} mm, zu ${prim(clearPart)}, ${during}.`;
  }

  /** one change of the geometry helper (design-fix.js changeText) @param {string} text @returns {string | null} */
  function change(text) {
    let m = new RegExp(`^(Shorten|Lengthen) (${SEGMENT}) from (${N}) to (${N}) mm$`).exec(text);
    if (m) {
      const name = segment(m[2], true);
      return `${name} von ${m[3]} auf ${m[4]} mm ${m[1] === 'Shorten' ? 'kürzen' : 'verlängern'}`;
    }
    m = new RegExp(`^Bend at point (\\d+): (${N})° → (${N})°$`).exec(text);
    if (m) return `Biegung an Punkt ${m[1]}: ${m[2]}° → ${m[3]}°`;
    m = new RegExp(`^Roll the bend plane at point (\\d+) by ([+-]?${N})°$`).exec(text);
    if (m) return `Die Biegeebene an Punkt ${m[1]} um ${m[2]}° drehen`;
    m = new RegExp(`^Bend at point (\\d+): radius R (${N}) → R (${N})( \\(step bent\\))?$`).exec(
      text,
    );
    if (m)
      return `Biegung an Punkt ${m[1]}: Radius R ${m[2]} → R ${m[3]}${m[4] ? ' (schrittgebogen)' : ''}`;
    return null;
  }
  /** a suggested fix: its changes joined with "and", or a split @param {string} text @returns {string | null} */
  function fix(text) {
    const m = new RegExp(`^Split at (${SEGMENT}) into two parts$`).exec(text);
    if (m) return `Teil ${atSegment(m[1])} in zwei Teile trennen`;
    const out = text.split(' and ').map(change);
    return out.every(Boolean) ? out.join(' und ') : null;
  }

  /* how the springback of a wire is known (sim-notes.js) */
  /** @type {Record<string, string>} */
  const SPRINGBACK = {
    'is calculated from catalogue material data, not measured':
      'ist aus Katalog-Werkstoffdaten berechnet, nicht gemessen',
    'is a starting guess': 'ist ein Startwert',
    'is set for the material, not this wire size':
      'gilt für den Werkstoff, nicht für diesen Drahtdurchmesser',
  };
  /* what the whole-part search gained (sim-notes.js gains) */
  /** @param {string} text @returns {string | null} */
  function gain(text) {
    let m = /^no collisions instead of (\d+)$/.exec(text);
    if (m) return `keine Kollisionen statt ${m[1]}`;
    m = /^(\d+) instead of (\d+) colliding moves$/.exec(text);
    if (m) return `${m[1]} statt ${m[2]} kollidierende Bewegungen`;
    m = /^(\d+|no) close calls? instead of (\d+)$/.exec(text);
    if (m) return `${m[1] === 'no' ? 'keine Engstellen' : closeCalls(m[1])} statt ${m[2]}`;
    m = new RegExp(`^closest approach (${N}) → (${N}) mm$`).exec(text);
    if (m) return `kleinster Abstand ${m[1]} → ${m[2]} mm`;
    m = new RegExp(`^cycle (${N}) → (${N}) s$`).exec(text);
    if (m) return `Zyklus ${m[1]} → ${m[2]} s`;
    if (text === 'started from the other end') return 'vom anderen Ende begonnen';
    if (text === 'a better overall score') return 'eine bessere Gesamtwertung';
    return null;
  }
  /** a recognised shape (sim-part.js shapeOf) @param {string} text @returns {string | null} */
  function shapeName(text) {
    const hooked = /^(.+) with a hook at the end$/.exec(text);
    if (!hooked) return EXACT[text] || null;
    return EXACT[hooked[1]] ? `${EXACT[hooked[1]]} mit einem Haken am Ende` : null;
  }
  /* the shape the whole-part search knew, and what it started from for it (sim-notes.js searchNote) */
  const SEARCH_START = String.raw`(?:Recognised (.+?): started from (?:its usual side pattern|the sequence that worked on this shape before \((\d+)×\))\. )?`;
  /** @param {string} [shape] @param {string} [times] how often the sequence worked before */
  const searchStart = (shape, times) =>
    shape
      ? `Erkannt: ${shapeName(shape) || shape}. Begonnen mit ${times ? `der Reihenfolge, die bei dieser Form schon funktioniert hat (${times}×)` : 'dem Seitenmuster, das dafür üblich ist'}. `
      : '';
  /* what the accuracy mostly comes from (program.js) */
  /** @type {Record<string, string>} */
  const SOURCE = {
    'feed length': 'Vorschublänge',
    'bend angle scatter': 'Streuung der Biegewinkel',
    'bend plane (head)': 'Biegeebene (Kopf)',
    'the cut': 'Schnitt',
    'lead-in': 'Anfang',
  };
  /** "feed length 55 %, bend angle scatter 45 %" @param {string} list */
  const sources = (list) =>
    list
      .split(', ')
      .map((item) => {
        const m = /^(.*) (\d+ %)$/.exec(item);
        return m && SOURCE[m[1]] ? `${SOURCE[m[1]]} ${m[2]}` : item;
      })
      .join(', ');

  /* whole pieces without numbers */
  /** @type {Record<string, string>} */
  const EXACT = {
    /* the ribbon and the bends bar */
    CREATE: 'ERSTELLEN',
    MODIFY: 'ÄNDERN',
    INSPECT: 'PRÜFEN',
    PANELS: 'BEREICHE',
    BENDS: 'BIEGUNGEN',
    'L · Rot · Bend': 'L · Drehung · Biegung',
    'X Y Z are the bend points (where the straight lines would meet), in mm. Radius is the bend radius at that point.':
      'X Y Z sind die Biegepunkte (wo sich die Geraden treffen würden), in mm. Radius ist der Biegeradius an diesem Punkt.',
    'Length runs between bend points. Changing a value here re-bends everything after it, and the start stays put.':
      'Die Länge läuft zwischen den Biegepunkten. Ein geänderter Wert biegt alles dahinter neu, der Anfang bleibt, wo er ist.',
    /* Design's sketch help, piece by piece between its key names */
    'starts the line tool. Click to place the first point on the ground grid.':
      'startet das Linienwerkzeug. Der erste Klick setzt den ersten Punkt auf das Bodenraster.',
    'After every point, three planes (XY, XZ, YZ) appear on it, with the last plane you used already selected, so you can keep clicking to place points. To switch, hover another plane to preview the line on it and click it, or click its tag or a plane button.':
      'Nach jedem Punkt erscheinen daran drei Ebenen (XY, XZ, YZ). Die zuletzt benutzte ist schon gewählt, sodass Sie einfach weiterklicken können. Zum Wechseln den Mauszeiger auf eine andere Ebene halten (die Linie wird darauf angezeigt) und klicken, oder ihr Schild oder eine Ebenenschaltfläche anklicken.',
    'clears the choice.': 'hebt die Wahl auf.',
    'Type a number to set the length,': 'Eine Zahl legt die Länge fest,',
    'to switch to the angle,': 'wechselt zum Winkel,',
    'to place the point.': 'setzt den Punkt.',
    'Lines snap to 45° steps from the previous segment and to the X, Y and Z axes, and green markers show clean angles. Dashed guides line up with other points.':
      'Linien rasten in 45°-Schritten zum vorigen Schenkel und an den Achsen X, Y und Z ein, grüne Marken zeigen glatte Winkel. Gestrichelte Hilfslinien fluchten mit anderen Punkten.',
    'locks to an axis.': 'hält die Linie auf einer Achse.',
    'Click the start point before placing anything to draw from that end. Right-click, double-click or':
      'Um vom Anfang aus zu zeichnen, zuerst den Startpunkt anklicken. Rechtsklick, Doppelklick oder',
    'finishes.': 'beendet die Linie.',
    'Drag a point to move it with the same snapping, or use the arrows for one axis. Click a length or angle label to type a new value.':
      'Einen Punkt ziehen verschiebt ihn mit demselben Einrasten, die Pfeile bewegen ihn entlang einer Achse. Ein Klick auf eine Längen- oder Winkelangabe lässt einen neuen Wert eintippen.',
    "Click the ViewCube's faces, edges or corners to change the view.":
      'Ein Klick auf Flächen, Kanten oder Ecken des Ansichtswürfels ändert die Ansicht.',
    /* Design › Shapes: the shape dialogs (design-shapes.js, design.js) */
    Bracket: 'Halter',
    'Rectangle frame': 'Rechteckrahmen',
    'Replaces the current wire. Ctrl+Z brings it back.':
      'Ersetzt den aktuellen Draht. Strg+Z holt ihn zurück.',
    Width: 'Breite',
    Height: 'Höhe',
    'End gap': 'Spalt am Ende',
    Sides: 'Seiten',
    Pitch: 'Teilung',
    Peaks: 'Spitzen',
    'End legs': 'Endschenkel',
    'First leg': 'Erster Schenkel',
    Return: 'Rücksprung',
    'Last leg': 'Letzter Schenkel',
    'Coil Ø': 'Spiralen-Ø',
    Outside: 'Außen',
    Mean: 'Mitte',
    Inside: 'Innen',
    Turns: 'Windungen',
    'Right hand': 'Rechtsgängig',
    'Left hand': 'Linksgängig',
    'Arcs per turn': 'Bögen je Windung',
    'Lead-in leg': 'Anfangsschenkel',
    'Tail leg': 'Endschenkel',
    'STEP BENDING': 'SCHRITTBIEGEN',
    'ON THE MACHINE': 'AN DER MASCHINE',
    'Step plan not available: open the Program workspace once.':
      'Kein Schrittplan verfügbar: den Arbeitsbereich Programm einmal öffnen.',
    'Open the Program workspace once to check the coil against the machine.':
      'Den Arbeitsbereich Programm einmal öffnen, um die Spirale gegen die Maschine zu prüfen.',
    'Clears the machine': 'Frei von der Maschine',
    'On the tail feed': 'Beim Endvorschub',
    Early: 'Früh',
    'A pin rises into the wire made so far, usually the lead-in leg swinging round. A shorter lead-in or another Ø usually clears it.':
      'Ein Stift hebt sich in den schon gebogenen Draht, meist in den herumschwenkenden Anfangsschenkel. Ein kürzerer Anfangsschenkel oder ein anderer Ø löst das meist.',
    'As the coil winds, the lead-in leg and the finished turns swing round behind the nozzle. A shorter lead-in, more pitch, another Ø or fewer turns can clear it.':
      'Beim Wickeln schwenken der Anfangsschenkel und die fertigen Windungen hinter die Düse. Ein kürzerer Anfangsschenkel, mehr Teilung, ein anderer Ø oder weniger Windungen können das lösen.',
    'Find settings that clear': 'Freie Einstellungen suchen',
    'Another Ø often helps.': 'Ein anderer Ø hilft oft.',
    /* the next step (next-step.js) */
    Running: 'Läuft',
    Wait: 'Warten',
    'Send the plan to Control': 'Plan an Steuerung senden',
    'Check the plan in Program': 'Plan im Programm prüfen',
    'Simulating…': 'Simulation läuft…',
    'Find a better plan or change the part': 'Besseren Plan suchen oder das Teil ändern',
    'Paused: open the run screen': 'Pausiert: Laufansicht öffnen',
    'Open the run screen': 'Laufansicht öffnen',
    'Draw the part (or pick a shape)': 'Teil zeichnen (oder eine Form wählen)',
    'Checking on the machine…': 'Prüfung an der Maschine…',
    'Connect the machine': 'Maschine verbinden',
    'Part finished: measure it or run another': 'Teil fertig: messen oder ein weiteres fertigen',
    'Start the part (check list first)': 'Teil starten (zuerst die Prüfliste)',
    /* Design's checks (design-core.js) */
    'Add at least two points to make a wire.':
      'Mindestens zwei Punkte hinzufügen, damit ein Draht entsteht.',
    'Switch on two-sided bending in Program › Settings: then ±90° is enough for every part.':
      'Unter Programm › Einstellungen das zweiseitige Biegen einschalten: Dann reichen ±90° für jedes Teil.',
    'Turn this bend closer to the plane of the others, or raise the head rotation limit in Program › Settings if the machine allows it. ±90° is enough for every part.':
      'Diese Biegung näher an die Ebene der anderen drehen, oder unter Programm › Einstellungen die Drehgrenze des Kopfs erhöhen, wenn die Maschine es zulässt. ±90° reichen für jedes Teil.',
    'Problems against this machine': 'Probleme mit dieser Maschine',
    /* the machine chip and the geometry helper (design.js) */
    'Machine: checking…': 'Maschine: Prüfung läuft…',
    'Geometry helper': 'Geometriehilfe',
    'This part already bends without collisions':
      'Dieses Teil lässt sich bereits ohne Kollisionen biegen',
    'The part now bends without collisions': 'Das Teil lässt sich jetzt ohne Kollisionen biegen',
    'Collision-free': 'Kollisionsfrei',
    'Program uses the same plan.': 'Das Programm verwendet denselben Plan.',
    'First, the drawing itself': 'Zuerst die Zeichnung selbst',
    'Fix the drawing': 'Zeichnung korrigieren',
    'Show checks': 'Prüfungen zeigen',
    'The bend tooling needs more straight wire here.':
      'Das Biegewerkzeug braucht hier mehr geraden Draht.',
    'Shown in red.': 'Rot dargestellt.',
    'CHANGES THAT CLEAR': 'ÄNDERUNGEN OHNE KOLLISION',
    'CHANGES THAT GET FURTHER': 'ÄNDERUNGEN, DIE WEITER KOMMEN',
    'Or set your own length': 'Oder eine eigene Länge eingeben',
    'What may change': 'Was sich ändern darf',
    Lengths: 'Längen',
    'Bend angles ±': 'Biegewinkel ±',
    'Bend plane roll ±': 'Drehung der Biegeebene ±',
    'Bend radii may change (larger radii are step bent)':
      'Biegeradien dürfen sich ändern (größere Radien werden schrittgebogen)',
    'Locked dimensions may change too': 'Gesperrte Maße dürfen sich auch ändern',
    'Mark single dimensions as critical from the right-click menu on a point.':
      'Einzelne Maße über das Rechtsklick-Menü eines Punkts als kritisch markieren.',
    'Search again with these': 'Damit erneut suchen',
    'Everything after a change moves along; other dimensions stay. Apply keeps it and checks the rest of the part.':
      'Alles hinter einer Änderung verschiebt sich mit; andere Maße bleiben. Übernehmen behält sie und prüft den Rest des Teils.',
    /* Program: tiles, readout, bend list, notes, details, accuracy */
    'Nothing nearby': 'Nichts in der Nähe',
    'Try:': 'Versuchen:',
    'Allow two-sided bending': 'Beidseitiges Biegen erlauben',
    clear: 'frei',
    hit: 'Treffer',
    error: 'Fehler',
    'The part needs at least two points.': 'Das Teil braucht mindestens zwei Punkte.',
    'Bending starts from the last point of the drawing: that direction planned better than starting from the first point.':
      'Das Biegen beginnt am letzten Punkt der Zeichnung: Diese Richtung ließ sich besser planen als der Beginn am ersten Punkt.',
    /* the bring-up checklist's tick (bringup-core.js), not a driver alarm */
    'Driver alarm: each of the four drivers reported an alarm once':
      'Treiberalarm: Jeder der vier Treiber hat einmal einen Alarm gemeldet',
    'a straight piece': 'ein gerades Stück',
    'a coil or curve (step bent)': 'eine Spirale oder Kurve (schrittgebogen)',
    'a hook': 'ein Haken',
    'an L bend': 'eine L-Biegung',
    'a closed frame': 'ein geschlossener Rahmen',
    'a rectangle / frame': 'ein Rechteck / Rahmen',
    'a U-bend': 'eine U-Biegung',
    'a channel (bends all one way)': 'ein Profil (alle Biegungen in eine Richtung)',
    'a Z-bend': 'eine Z-Biegung',
    'a zigzag': 'ein Zickzack',
    'a flat part': 'ein flaches Teil',
    'a 3D part': 'ein 3D-Teil',
    'from material data': 'aus Werkstoffdaten',
    Accuracy: 'Genauigkeit',
    Dimension: 'Maß',
    Drawing: 'Zeichnung',
    Tolerance: 'Toleranz',
    '(after the trim cut)': '(nach dem Besäumschnitt)',
    '(cut off the rod)': '(von der Stange abgeschnitten)',
    'End to end': 'Ende zu Ende',
    'Closing gap': 'Schließspalt',
    'The closing gap collects every angle and length error of the part. Put the joint where the gap matters least, or make the gap critical and loosen the others.':
      'Der Schließspalt sammelt jeden Winkel- und Längenfehler des Teils. Die Stoßstelle dorthin legen, wo der Spalt am wenigsten stört, oder den Spalt als kritisch markieren und die anderen lockern.',
    'The simulation found problems. Click again within 4 s to send anyway.':
      'Die Simulation hat Probleme gefunden. Innerhalb von 4 s erneut klicken, um trotzdem zu senden.',
    'Send anyway?': 'Trotzdem senden?',
    'feed out, then cut': 'ausschieben, dann abschneiden',
    /* Control: connection, feed card, status */
    'Connect the bender (the wire sensor is on its probe input) and the feed monitor (Pico) for length correction.':
      'Die Biegemaschine (der Drahtsensor liegt an ihrem Tastereingang) und die Vorschubmessung (Pico) für die Längenkorrektur verbinden.',
    'Open a .nc or .gcode file, or press Send to Control in the Program step.':
      'Eine .nc- oder .gcode-Datei öffnen oder im Schritt Programm „An Steuerung senden“ drücken.',
    'Automatic first setup…': 'Automatische Ersteinrichtung…',
    'Bring-up checklist…': 'Inbetriebnahme-Checkliste…',
    'New machine? The automatic first setup writes the GRBL settings and checks the inputs, directions and homing.':
      'Neue Maschine? Die automatische Ersteinrichtung schreibt die GRBL-Einstellungen und prüft Eingänge, Drehrichtungen und Referenzfahrt.',
    'Wire fed (X)': 'Draht gefördert (X)',
    'Wire fed': 'Draht gefördert',
    wire: 'Draht',
    'no wire': 'kein Draht',
    'Top-ups': 'Nachförderungen',
    Stops: 'Stopps',
    'Rod changes are tracked with the wire sensor. Connect the feed monitor (Pico) for length correction.':
      'Stangenwechsel werden mit dem Drahtsensor verfolgt. Für die Längenkorrektur die Vorschubmessung (Pico) verbinden.',
    'One rod in the machine': 'Eine Stange in der Maschine',
    'GRBL is in alarm. Use the main button to home the machine, or Unlock in Actions if you are sure where it is.':
      'GRBL ist im Alarm. Mit der Haupttaste die Referenzfahrt starten oder unter Aktionen entsperren, wenn sicher ist, wo die Maschine steht.',
    'Console, firmware settings, run log, macros, overrides':
      'Konsole, Firmware-Einstellungen, Laufprotokoll, Makros, Overrides',
    'Keyboard jog (arrows, Page Up/Down)': 'Tippen mit der Tastatur (Pfeile, Bild auf/ab)',
    'Jog is off while the app homes.': 'Tippen ist aus, während die App die Referenzfahrt macht.',
    'Jog is off in alarm: home or unlock first.':
      'Tippen ist im Alarm aus: zuerst Referenzfahrt oder entsperren.',
    'Jog is off while a program runs or is paused.':
      'Tippen ist aus, solange ein Programm läuft oder pausiert ist.',
    'Set wire zero': 'Draht-Nullpunkt setzen',
    'Check by eye': 'Sichtprüfung',
    'Homing: lowering the pins onto the Y target…':
      'Referenzfahrt: Stifte auf das Y-Ziel absenken…',
    'Homing: backing off the targets…': 'Referenzfahrt: von den Zielen zurückfahren…',
    'Homed. Y, Z and A are at their zero.': 'Referenzfahrt fertig. Y, Z und A stehen auf null.',
    /* Control: the run screen (run-screen-core.js) */
    'Not connected': 'Nicht verbunden',
    'No program': 'Kein Programm',
    'Waiting for you': 'Wartet auf Sie',
    'Held: off the plan': 'Angehalten: außerhalb des Plans',
    'Not ready': 'Nicht bereit',
    'The bend is made': 'Die Biegung ist fertig',
    'Tail: feed out': 'Ende: ausfördern',
    Now: 'Jetzt',
    'Check the first part before making the rest':
      'Das erste Teil prüfen, bevor der Rest gefertigt wird',
    'Step through: one move per click': 'Schrittweise: eine Bewegung pro Klick',
    'Program loaded in Control': 'Programm in die Steuerung geladen',
    'Use the angles for the springback calibration':
      'Die Winkel für die Kalibrierung der Rückfederung verwenden',
  };

  /* pieces with numbers and names in them: [pattern, German] */
  /** @type {[RegExp, (...m: string[]) => string | null][]} */
  const PATTERNS = [
    /* counts: tab status, footer, bends bar, tiles */
    [/^(\d+) bends?$/, (_, n) => bends(n)],
    [/^(\d+) bends? · ready$/, (_, n) => `${bends(n)} · bereit`],
    [/^(\d+) errors?$/, (_, n) => `${n} Fehler`],
    [/^(\d+) warnings?$/, (_, n) => count(n, 'Warnung', 'Warnungen')],
    [/^(\d+) collisions?$/, (_, n) => collisions(n)],
    [/^(\d+) close calls?$/, (_, n) => closeCalls(n)],
    [/^No errors( ·)?$/, (_, dot) => `Keine Fehler${dot || ''}`],
    [/^Fix all \((\d+)\)$/, (_, n) => `Alle korrigieren (${n})`],
    [/^(\d+) more…$/, (_, n) => `${n} weitere…`],
    [/^and (\d+) more$/, (_, n) => `und ${n} weitere`],
    [/^Opened “(.*)”$/, (_, name) => `„${name}“ geöffnet`],
    [
      /^Opened “(.*)”\. Save it to keep it\.$/,
      (_, name) => `„${name}“ geöffnet. Speichern, um es zu behalten.`,
    ],
    /* Design › Shapes: a shape's size, the coil's step bending and its check on the machine */
    [
      new RegExp(`^(\\d+) bends? · (${N}) mm of wire$`),
      (_, n, mm) => `${bends(n)} · ${mm} mm Draht`,
    ],
    [/^an? .+ with a hook at the end$/, (text) => shapeName(text)],
    [/^(\d+) arcs?$/, (_, n) => count(n, 'Bogen', 'Bögen')],
    [new RegExp(`^of (${N})° at R (${N}) ·$`), (_, angle, r) => `von ${angle}° mit R ${r} ·`],
    [/^(\d+) steps?$/, (_, n) => count(n, 'Schritt', 'Schritte')],
    [new RegExp(`^each of (${N})°$`), (_, angle) => `von je ${angle}°`],
    [
      new RegExp(
        `^(\\d+) steps in all · (${N}) mm feed between steps · within (${N}) mm of the arc$`,
      ),
      (_, n, feed, dev) =>
        `${n} Schritte insgesamt · ${feed} mm Vorschub zwischen den Schritten · bis auf ${dev} mm am Bogen`,
    ],
    [
      new RegExp(`^Head rolls (${N})° between arcs to lay in the pitch$`),
      (_, angle) => `Der Kopf dreht zwischen den Bögen um ${angle}° und legt so die Teilung ein`,
    ],
    [
      new RegExp(
        `^The pins push (${N})° back along the coil \\(they sit (${N}) mm from the bend axis\\), so the finished part of the coil carries the force\\. Expect the Ø to open a little; measure and correct after the first part\\.$`,
      ),
      (_, angle, mm) =>
        `Die Stifte drücken ${angle}° weiter hinten an der Spirale (sie sitzen ${mm} mm von der Biegeachse), der fertige Teil der Spirale trägt also die Kraft. Der Ø wird sich etwas öffnen: nach dem ersten Teil messen und korrigieren.`,
    ],
    [
      new RegExp(`^The pins push (${N})° back along the coil\\.$`),
      (_, angle) => `Die Stifte drücken ${angle}° weiter hinten an der Spirale.`,
    ],
    [
      new RegExp(
        `^The pins sit (${N}) mm from the bend axis and a coil this small never reaches them: mean Ø must be over (${N}) mm\\.$`,
      ),
      (_, mm, min) =>
        `Die Stifte sitzen ${mm} mm von der Biegeachse, eine so kleine Spirale erreicht sie nie: der mittlere Ø muss über ${min} mm liegen.`,
    ],
    [
      new RegExp(
        `^Too tight to step-bend: with Ø(${N}) wire the machine radius is R (${N}), so the smallest coil is Ø(${N}) \\((outside|inside|mean)\\)\\. Below that every arc comes out at R (${N})\\.$`,
      ),
      (_, d, r, min, where, r2) =>
        `Zu eng zum Schrittbiegen: mit Draht Ø${d} ist der Maschinenradius R ${r}, die kleinste Spirale hat also Ø${min} (${{ outside: 'außen', inside: 'innen', mean: 'Mitte' }[where]}). Darunter kommt jeder Bogen mit R ${r2} heraus.`,
    ],
    [
      new RegExp(`^(${N}) turns? · mean Ø (${N}) · (${N}) mm of wire$`),
      (_, n, d, mm) => `${turns(n)} · mittlerer Ø ${d} · ${mm} mm Draht`,
    ],
    [
      new RegExp(`^Pitch below (${N}) mm: the turns touch each other\\.$`),
      (_, mm) => `Teilung unter ${mm} mm: die Windungen berühren sich.`,
    ],
    [
      /^Turns round to whole arcs \(1\/(\d+) turn\)\.$/,
      (_, k) => `Die Windungen werden auf ganze Bögen gerundet (1/${k} Windung).`,
    ],
    [/^Simulating… (\d+) %$/, (_, pct) => `Simulation läuft… ${pct} %`],
    [/^Check failed: (.*)$/, (_, why) => `Prüfung fehlgeschlagen: ${why}`],
    [
      new RegExp(`^· (\\d+) tight spots? \\(under (${N}) mm\\)$`),
      (_, n, mm) => `· ${closeCalls(n)} (unter ${mm} mm)`,
    ],
    [
      new RegExp(`^Closest (${N}) mm(?: to the (.+?))? · run time (\\d+:\\d\\d)$`),
      (_, mm, part, time) =>
        `Engste Stelle ${mm} mm${part ? ` an ${prim(part)}` : ''} · Laufzeit ${time}`,
    ],
    [new RegExp(`^At (${N}) turns?$`), (_, n) => `Bei ${turns(n)}`],
    [/^, the wire hits the (.+)\.$/, (_, part) => ` trifft der Draht ${prim(part)}.`],
    [new RegExp(`^Use (${N}) turns?$`), (_, n) => `${turns(n)} verwenden`],
    [new RegExp(`^Lead-in (${N}) mm$`), (_, mm) => `Anfangsschenkel ${mm} mm`],
    [
      new RegExp(`^Try (\\d+) of (\\d+): pitch (${N}) mm, lead-in (${N}) mm… (\\d+) %$`),
      (_, n, of, pitch, lead, pct) =>
        `Versuch ${n} von ${of}: Teilung ${pitch} mm, Anfangsschenkel ${lead} mm… ${pct} %`,
    ],
    [
      new RegExp(`^Clears with pitch (${N}) mm and a (${N}) mm lead-in$`),
      (_, pitch, lead) => `Frei mit Teilung ${pitch} mm und ${lead} mm Anfangsschenkel`,
    ],
    [
      new RegExp(
        `^Nothing near these settings clears (${N}) turns?\\.(?: The most that clears is (${N}) turns?(?: \\(pitch (${N}) mm, lead-in (${N}) mm\\))?\\.)? Another Ø often helps\\.$`,
      ),
      (_, n, most, pitch, lead) =>
        `In der Nähe dieser Einstellungen ${n === '1' ? 'bleibt' : 'bleiben'} ${turns(n)} nicht frei.${most ? ` Frei ${most === '1' ? 'bleibt' : 'bleiben'} höchstens ${turns(most)}${pitch ? ` (Teilung ${pitch} mm, Anfangsschenkel ${lead} mm)` : ''}.` : ''} Ein anderer Ø hilft oft.`,
    ],
    [
      new RegExp(`^Split at (${SEGMENT}): both halves bend without collisions$`),
      (_, where) => `Teil ${atSegment(where)} trennen: Beide Hälften biegen ohne Kollision`,
    ],
    /* the next step */
    [
      /^(\d+) problems? in the drawing$/,
      (_, n) => `${count(n, 'Problem', 'Probleme')} in der Zeichnung`,
    ],
    /* a part that hits or can't be bent: the next step, the machine chip, a dragged point, the example cards */
    [
      /^(Machine: |✕ )?((?:Bend at point|The wire|The part) .+)$/,
      (_, start, text) => {
        const de = problem(text);
        return de && `${start === 'Machine: ' ? 'Maschine: ' : start || ''}${de}`;
      },
    ],
    /* the machine chip when it clears, with or without the search for safe ranges */
    [
      new RegExp(
        `^Machine: (clears, (\\d+) close calls?|clears · (${T}))( · finding safe ranges (\\d+) %)?$`,
      ),
      (...m) => {
        const [, , warn, time, ranges, percent] = m;
        return (
          'Maschine: ' +
          (warn ? `frei, ${closeCalls(warn)}` : `frei · ${time}`) +
          (ranges ? ` · sichere Bereiche werden gesucht ${percent} %` : '')
        );
      },
    ],
    /* Design's checks: what is wrong */
    [
      /^(Segment \d+–\d+) has zero length \(duplicate point\)\.$/,
      (_, s) => `${s} hat die Länge null (doppelter Punkt).`,
    ],
    [
      new RegExp(`^(Segment \\d+–\\d+): the bends at each end overlap by (${N}) mm\\.$`),
      (_, s, mm) => `${s}: Die Biegungen an beiden Enden überlappen um ${mm} mm.`,
    ],
    [
      new RegExp(
        `^(Segment \\d+–\\d+): the two step-bent curves leave only (${N}) mm of feed between them, below the (${N}) mm step minimum\\.$`,
      ),
      (_, s, mm, min) =>
        `${s}: Zwischen den beiden schrittgebogenen Kurven bleiben nur ${mm} mm Vorschub, weniger als das Schrittminimum von ${min} mm.`,
    ],
    [
      new RegExp(
        `^(Segment \\d+–\\d+): straight is (${N}) mm, below the (${N}) mm minimum between bends\\.$`,
      ),
      (_, s, mm, min) =>
        `${s}: Die Gerade ist ${mm} mm lang, weniger als das Minimum von ${min} mm zwischen Biegungen.`,
    ],
    [
      new RegExp(
        `^(Segment \\d+–\\d+): (lead-in|tail) straight is (${N}) mm, below the (${N}) mm minimum\\.$`,
      ),
      (_, s, end, mm, min) =>
        `${s}: Die Gerade am ${end === 'tail' ? 'Ende' : 'Anfang'} ist ${mm} mm lang, weniger als das Minimum von ${min} mm.`,
    ],
    [/^Point (\d+) has no bend\.$/, (_, i) => `Punkt ${i} hat keine Biegung.`],
    [
      new RegExp(`^Point (\\d+): the wire folds back on itself \\((${N})°\\)\\.$`),
      (_, i, a) => `Punkt ${i}: Der Draht faltet sich auf sich selbst zurück (${a}°).`,
    ],
    [
      new RegExp(`^Point (\\d+): bend of (${N})° exceeds the (${N})° limit\\.$`),
      (_, i, a, lim) => `Punkt ${i}: Die Biegung von ${a}° überschreitet die Grenze von ${lim}°.`,
    ],
    [
      new RegExp(`^Point (\\d+): radius (${N}) mm is below the machine minimum of (${N}) mm\\.$`),
      (_, i, r, min) =>
        `Punkt ${i}: Der Radius ${r} mm liegt unter dem Maschinenminimum von ${min} mm.`,
    ],
    [
      new RegExp(
        `^Point (\\d+): radius (${N}) mm is smaller than the wire diameter, so it may crack\\.$`,
      ),
      (_, i, r) =>
        `Punkt ${i}: Der Radius ${r} mm ist kleiner als der Drahtdurchmesser, der Draht kann reißen.`,
    ],
    [
      new RegExp(
        `^Point (\\d+): the head can't turn far enough for this bend, its limit is ±(${N})°\\.$`,
      ),
      (_, i, lim) =>
        `Punkt ${i}: Der Kopf kann sich für diese Biegung nicht weit genug drehen, seine Grenze ist ±${lim}°.`,
    ],
    [
      new RegExp(
        `^(\\d+) bends? uses? another radius than the machine's R (${N}) \\(points? (.+)\\)\\.$`,
      ),
      (_, n, r, points) =>
        `${bends(n)} ${n === '1' ? 'verwendet' : 'verwenden'} einen anderen Radius als das R ${r} der Maschine (${n === '1' ? 'Punkt' : 'Punkte'} ${points}).`,
    ],
    [
      new RegExp(`^Developed length (${N}) mm is longer than the (${N}) mm maximum\\.$`),
      (_, mm, max) => `Die gestreckte Länge ${mm} mm ist länger als das Maximum von ${max} mm.`,
    ],
    [
      new RegExp(
        `^Segments (\\d+–\\d+) and (\\d+–\\d+) come within (${N}) mm of each other\\. The wire touches itself\\.$`,
      ),
      (_, a, b, mm) =>
        `Die Segmente ${a} und ${b} kommen sich auf ${mm} mm nahe. Der Draht berührt sich selbst.`,
    ],
    [
      /^(\d+) dimension locks? (?:was|were) removed: the points (?:it belongs|they belong) to changed$/,
      (_, n) =>
        `${count(n, 'Maßsperre wurde', 'Maßsperren wurden')} entfernt: Die zugehörigen Punkte haben sich geändert`,
    ],
    /* Design's checks: what to do */
    [
      new RegExp(
        `^Extend the lead-in: move point 0 out to (${N}) mm from point 1\\. Nothing else moves\\.$`,
      ),
      (_, mm) =>
        `Anfang verlängern: Punkt 0 auf ${mm} mm Abstand von Punkt 1 hinausschieben. Sonst bewegt sich nichts.`,
    ],
    [
      new RegExp(`^Extend the tail: move the end point out to (${N}) mm\\. Nothing else moves\\.$`),
      (_, mm) =>
        `Ende verlängern: den Endpunkt auf ${mm} mm hinausschieben. Sonst bewegt sich nichts.`,
    ],
    [
      new RegExp(
        `^Lengthen it to (${N}) mm \\((${N}) mm straight\\)\\. Everything after it moves along\\.$`,
      ),
      (_, mm, straight) =>
        `Auf ${mm} mm verlängern (${straight} mm Gerade). Alles dahinter verschiebt sich mit.`,
    ],
    [/^Remove the duplicate point (\d+)\.$/, (_, i) => `Den doppelten Punkt ${i} entfernen.`],
    [
      /^Remove point (\d+); the wire stays the same\.$/,
      (_, i) => `Punkt ${i} entfernen; der Draht bleibt gleich.`,
    ],
    [
      new RegExp(`^Open the bend to (${N})°\\. The part after point (\\d+) turns with it\\.$`),
      (_, a, i) => `Die Biegung auf ${a}° öffnen. Der Teil nach Punkt ${i} dreht sich mit.`,
    ],
    [new RegExp(`^Set it to R (${N})\\.$`), (_, r) => `Auf R ${r} setzen.`],
    [
      new RegExp(
        `^Set every bend to R (${N}) so the drawing matches what the machine bends\\. Bend points stay where they are\\.$`,
      ),
      (_, r) =>
        `Jede Biegung auf R ${r} setzen, damit die Zeichnung dem entspricht, was die Maschine biegt. Die Biegepunkte bleiben, wo sie sind.`,
    ],
    [
      new RegExp(
        `^Shorten the part by (${N}) mm or split it into pieces; the rod is (${N}) mm\\.$`,
      ),
      (_, mm, rod) =>
        `Das Teil um ${mm} mm kürzen oder in Stücke teilen; die Stange ist ${rod} mm lang.`,
    ],
    [
      new RegExp(
        `^Move one of them at least (${N}) mm further away, or change the bend between them\\.$`,
      ),
      (_, mm) =>
        `Eines davon mindestens ${mm} mm weiter wegschieben oder die Biegung dazwischen ändern.`,
    ],
    /* Checks: what the simulation on the machine adds (design-explain.js) */
    [/^No collisions, (\d+) close calls?\.$/, (_, n) => `Keine Kollision, ${closeCalls(n)}.`],
    /* the geometry helper */
    [/^✓ (.+)$/, (_, text) => (fix(text) ? `✓ ${fix(text)}` : null)],
    [
      /^clears the machine(?: · (\d+) close calls?)?$/,
      (_, warn) => `kollidiert nicht mit der Maschine${warn ? ` · ${closeCalls(warn)}` : ''}`,
    ],
    [
      new RegExp(`^· closest (${N}) mm · (${T})( · from the last point)?$`),
      (_, mm, time, rev) =>
        `· kleinster Abstand ${mm} mm · ${time}${rev ? ' · vom letzten Punkt aus' : ''}`,
    ],
    [/^(?:This straight \(|The bend at point )\d.+\.$/, (text) => nearMachine(text)],
    [
      /^The bend at point (\d+)(?: \((\d+)(?:st|nd|rd|th) in the bending order\))?(: the wire hits the (.+)| can't be made)$/,
      (_, pt, order, what, part) =>
        `Die Biegung an Punkt ${pt}${order ? ` (Nr. ${order} in der Biegereihenfolge)` : ''}${part ? `: Der Draht kollidiert mit ${prim(part)}` : ' ist nicht machbar'}`,
    ],
    [
      new RegExp(
        `^It's (${SEGMENT}) \\(shown in red\\) that (swings into it while bending|touches it)\\.$`,
      ),
      (_, name, how) =>
        `${segment(name, true)} (rot dargestellt) ${how === 'touches it' ? 'berührt es' : 'schwenkt beim Biegen hinein'}.`,
    ],
    [
      new RegExp(
        `^· lengths (any|kept|±${N} mm) · angles (kept|±${N}°) · plane (kept|±${N}°) · radii (may change|kept)(?: · (\\d+) critical)?$`,
      ),
      (_, len, ang, roll, rad, crit) => {
        const kept = (/** @type {string} */ v) => (v === 'kept' ? 'fest' : v);
        return `· Längen ${len === 'any' ? 'beliebig' : kept(len)} · Winkel ${kept(ang)} · Ebene ${kept(roll)} · Radien ${rad === 'kept' ? 'fest' : 'dürfen sich ändern'}${crit ? ` · ${crit} kritisch` : ''}`;
      },
    ],
    /* Program: the tiles and the readout */
    [
      new RegExp(`^shape within (${N}) mm of the drawing$`),
      (_, mm) => `Form innerhalb von ${mm} mm der Zeichnung`,
    ],
    [
      new RegExp(`^(${N}) mm of wire · from the (first|last) point$`),
      (_, mm, end) => `${mm} mm Draht · vom ${end === 'last' ? 'letzten' : 'ersten'} Punkt aus`,
    ],
    [
      new RegExp(`^Clearance (${N}) mm to the (.+)$`),
      (_, mm, part) => `Abstand ${mm} mm zu ${prim(part)}`,
    ],
    [/^Touching the (.+)$/, (_, part) => `Berührt ${prim(part)}`],
    [
      new RegExp(
        `^— (.+): the wire (touches|(${N}) mm from) the (.+)\\. (Shown paused\\.|Playing slowly in a loop\\.)$`,
      ),
      (_, name, gap, mm, part, how) => {
        const de = move(name);
        return (
          de &&
          `— ${de}: Der Draht ${gap === 'touches' ? `berührt ${prim(part)}` : `ist ${mm} mm von ${prim(part)} entfernt`}. ${how === 'Shown paused.' ? 'Angehalten gezeigt.' : 'Läuft langsam in einer Schleife.'}`
        );
      },
    ],
    [
      /^(.+): the wire hits the (.+)\.$/,
      (_, name, part) => {
        const de = move(name);
        return de && `${de}: Der Draht kollidiert mit ${prim(part)}.`;
      },
    ],
    [
      new RegExp(`^(.+): only (${N}) mm between the wire and the (.+)\\.$`),
      (_, name, mm, part) => {
        const de = move(name);
        return de && `${de}: nur ${mm} mm zwischen dem Draht und ${prim(part)}.`;
      },
    ],
    [
      /^(.+): the collision check stopped after (\d+) samples and did not check the end of this move\. Watch it on the first part\.$/,
      (_, name, n) => {
        const de = move(name);
        return (
          de &&
          `${de}: Die Kollisionsprüfung hat nach ${n} Proben aufgehört und das Ende dieser Bewegung nicht geprüft. Beim ersten Teil beobachten.`
        );
      },
    ],
    [
      new RegExp(
        `^Bending starts from the (first|last) point so the leg cut off the rod \\(the least accurate, ±(${N}) mm\\) isn't one of your critical lengths\\.$`,
      ),
      (_, end, mm) =>
        `Das Biegen beginnt am ${end === 'last' ? 'letzten' : 'ersten'} Punkt, damit der von der Stange abgeschnittene Schenkel (der ungenaueste, ±${mm} mm) keine der kritischen Längen ist.`,
    ],
    [
      new RegExp(`^No tooling set fits Ø(${N}) mm wire \\(sets T1–T5 cover 0\\.5 to 5 mm\\)\\.$`),
      (_, d) =>
        `Kein Werkzeugsatz passt zu Draht Ø${d} mm (die Sätze T1–T5 decken 0.5 bis 5 mm ab).`,
    ],
    [
      new RegExp(`^${BEND_NAME}: no head angle within ±(${N})°\\.$`),
      (_, n, pt, k, of, lim) =>
        `${bendName(n, pt, k, of)}: kein Kopfwinkel innerhalb von ±${lim}°.`,
    ],
    [
      new RegExp(`^${BEND_NAME} folds the wire back on itself\\.$`),
      (_, n, pt, k, of) => `${bendName(n, pt, k, of)} faltet den Draht auf sich selbst zurück.`,
    ],
    [
      new RegExp(
        `^${BEND_NAME}: (${N})° needs (${N})° at the disc \\(springback and lost motion included\\), more than the (${N})° the pins can reach\\.$`,
      ),
      (_, ...[n, pt, k, of, angle, disc, reach]) =>
        `${bendName(n, pt, k, of)}: ${angle}° brauchen ${disc}° an der Scheibe (mit Rückfederung und Totgang), mehr als die ${reach}°, die die Stifte erreichen.`,
    ],
    [
      new RegExp(`^${BEND_NAME}: the disc would go to (${N})°, past its travel\\.$`),
      (_, n, pt, k, of, disc) =>
        `${bendName(n, pt, k, of)}: Die Scheibe müsste bis ${disc}° drehen, weiter als sie kann.`,
    ],
    [
      new RegExp(
        `^${BEND_NAME}: only (${N}) mm of straight wire sticks out of the nozzle; the pin needs (${N}) mm to push on\\. Lengthen the straight before this bend\\.$`,
      ),
      (_, ...[n, pt, k, of, out, need]) =>
        `${bendName(n, pt, k, of)}: Aus der Düse ragen nur ${out} mm gerader Draht; der Stift braucht ${need} mm zum Drücken. Die Gerade vor dieser Biegung verlängern.`,
    ],
    [
      new RegExp(
        `^${BEND_NAME}: the wire made so far doesn't reach the pins\\. Lengthen the straight before this curve, or make the curve larger: the pins are (${N}) mm from the bend axis\\.$`,
      ),
      (_, n, pt, k, of, mm) =>
        `${bendName(n, pt, k, of)}: Der bisher gebogene Draht reicht nicht bis zu den Stiften. Die Gerade vor dieser Kurve verlängern oder die Kurve größer machen: Die Stifte sind ${mm} mm von der Biegeachse entfernt.`,
    ],
    [
      new RegExp(
        `^Segment (\\d+–\\d+): (?:with the machine's bend radius \\(R (${N})\\) )?the bends at each end overlap by (${N}) mm\\.$`,
      ),
      (_, name, r, mm) =>
        `Segment ${name}: ${r ? `Mit dem Biegeradius der Maschine (R ${r}) überlappen die Biegungen` : 'Die Biegungen'} an beiden Enden ${r ? '' : 'überlappen '}um ${mm} mm.`,
    ],
    [
      new RegExp(`^The part needs (${N}) mm of wire, more than the (${N}) mm rod length\\.$`),
      (_, mm, rod) => `Das Teil braucht ${mm} mm Draht, mehr als eine Stange lang ist (${rod} mm).`,
    ],
    [/^[Bb]end (\d+) from the ([+−-]) side$/, (_, n, side) => `Biegung ${n} von der ${side}-Seite`],
    /* Program: the step shown over the 3D view */
    [/^(\d+) of (\d+)$/, (_, n, of) => `${n} von ${of}`],
    [new RegExp(`^(${N})° · plane (${N})°$`), (_, angle, plane) => `${angle}° · Ebene ${plane}°`],
    [new RegExp(`^R (${N}) · step (\\d+)/(\\d+)$`), (_, r, k, of) => `R ${r} · Schritt ${k}/${of}`],
    /* Program: the bend list */
    [
      new RegExp(`^disc (${N})°( · shift)?$`),
      (_, z, shift) => `Scheibe ${z}°${shift ? ' · Stiftwechsel' : ''}`,
    ],
    [
      new RegExp(`^plane (${N})° · X (${N})(?: · corr ([+-]?${N})°)?$`),
      (_, a, x, corr) => `Ebene ${a}° · X ${x}${corr ? ` · Korr. ${corr}°` : ''}`,
    ],
    [new RegExp(`^plane (${N})°$`), (_, a) => `Ebene ${a}°`],
    /* Program: the notes (sim-notes.js) */
    [
      new RegExp(
        `^The inside bend radius is (${N}) mm \\(the nozzle exit radius\\)\\. (.+) of Ø(${N}) usually needs at least (${N}) mm inside radius; tight bends may crack\\. Check the first parts\\.$`,
      ),
      (_, r, mat, d, need) =>
        `Der innere Biegeradius ist ${r} mm (der Austrittsradius der Düse). ${material(mat)} mit Ø${d} braucht meist mindestens ${need} mm Innenradius; enge Biegungen können reißen. Die ersten Teile prüfen.`,
    ],
    [
      new RegExp(`^Springback for Ø(${N}) (.+?) (is .+)\\. Calibrate it for accurate angles\\.$`),
      (_, d, mat, how) =>
        SPRINGBACK[how]
          ? `Die Rückfederung für Ø${d} ${material(mat)} ${SPRINGBACK[how]}. Für genaue Winkel kalibrieren.`
          : null,
    ],
    [
      new RegExp(
        `^Springback for Ø(${N}) (.+?) comes from the material model fitted on (Ø.+) \\((\\d+) bends\\)\\. Calibrate it for accurate angles\\.$`,
      ),
      (_, d, mat, gauges, n) =>
        `Die Rückfederung für Ø${d} ${material(mat)} kommt aus dem Werkstoffmodell, angepasst an ${gauges} (${n} Biegungen). Für genaue Winkel kalibrieren.`,
    ],
    [
      /^No springback values for “(.*)”\. Bends will come out short until you calibrate it in Tooling\.$/,
      (_, mat) =>
        `Keine Rückfederungswerte für „${mat === 'this material' ? 'diesen Werkstoff' : material(mat)}“. Biegungen fallen zu klein aus, bis der Werkstoff unter Werkzeug kalibriert ist.`,
    ],
    [new RegExp(`^Calibrate Ø(${N}) (.+)$`), (_, d, mat) => `Ø${d} ${material(mat)} kalibrieren`],
    [
      new RegExp(`^Ø(${N})( mm| ·)? (.+)$`),
      (_, d, unit, mat) =>
        material(mat) === mat.trim() ? null : `Ø${d}${unit || ''} ${material(mat)}`,
    ],
    [
      new RegExp(
        `^Bend speed follows each leg: (${N}(?:–${N})?)°/min \\((short legs bend faster|long legs bend slower so they don't whip)\\)\\. Bending takes (${N}) s instead of (${N}) s at one speed\\.$`,
      ),
      (_, speed, why, took, flat) =>
        `Die Biegegeschwindigkeit richtet sich nach jedem Schenkel: ${speed}°/min (${why.startsWith('short') ? 'kurze Schenkel biegen schneller' : 'lange Schenkel biegen langsamer, damit sie nicht schlagen'}). Das Biegen dauert ${took} s statt ${flat} s bei einer einzigen Geschwindigkeit.`,
    ],
    [
      new RegExp(
        `^(\\d+) bends? (?:is|are) drawn tighter than the machine can bend; (?:it comes|they come) out at R (${N}) \\(nozzle exit R (${N}) plus half the wire\\)\\. The bend points stay where you drew them\\.$`,
      ),
      (_, n, rc, rn) =>
        `${bends(n)} ${n === '1' ? 'ist' : 'sind'} enger gezeichnet, als die Maschine biegen kann; ${n === '1' ? 'sie entsteht' : 'sie entstehen'} mit R ${rc} (Austrittsradius der Düse R ${rn} plus halber Draht). Die Biegepunkte bleiben, wo sie gezeichnet sind.`,
    ],
    [
      new RegExp(
        `^Bending Ø(${N}) (.+) needs about (${N}) N·m at the disc, more than the (${N}) N·m available \\(bend motor through the gearbox\\)\\. The bend would likely stall\\.$`,
      ),
      (_, d, mat, need, avail) =>
        `Das Biegen von Ø${d} ${material(mat)} braucht etwa ${need} N·m an der Biegescheibe, mehr als die verfügbaren ${avail} N·m (Biegemotor über das Getriebe). Die Biegung würde wahrscheinlich blockieren.`,
    ],
    [
      new RegExp(
        `^Bending Ø(${N}) (.+) needs about (${N}) N·m at the disc \\((${N}) % of what's available\\)\\. That is over the gearbox's nominal (${N}) N·m: fine for a few parts, but it wears the gearbox\\.$`,
      ),
      (_, d, mat, need, pct, nom) =>
        `Das Biegen von Ø${d} ${material(mat)} braucht etwa ${need} N·m an der Biegescheibe (${pct} % des Verfügbaren). Das liegt über dem Nennmoment des Getriebes von ${nom} N·m: für wenige Teile in Ordnung, aber es verschleißt das Getriebe.`,
    ],
    [
      /^Whole-part planning tried (\d+) other sequences; the first plan was already the best\.$/,
      (_, n) =>
        `Die Gesamtplanung hat ${n} weitere Reihenfolgen probiert; der erste Plan war bereits der beste.`,
    ],
    [
      new RegExp(
        `^${SEARCH_START}Whole-part planning tried (\\d+) sequences(?: and changed (\\d+) bends?)?: (.+?)\\.( The bends list says what changed\\.)?$`,
      ),
      (_, ...[shape, times, n, changed, list, says]) => {
        const out = list.split(', ').map(gain);
        if (!out.every(Boolean)) return null;
        return `${searchStart(shape, times)}Die Gesamtplanung hat ${n} Reihenfolgen probiert${changed ? ` und ${bends(changed)} geändert` : ''}: ${out.join(', ')}.${says ? ' Die Biegeliste zeigt, was sich geändert hat.' : ''}`;
      },
    ],
    /* Program: details and accuracy */
    [
      new RegExp(`^(${N}) % of (${N}) N·m · gearbox nominal (${N})$`),
      (_, pct, avail, nom) => `${pct} % von ${avail} N·m · Getriebe-Nennmoment ${nom}`,
    ],
    [
      new RegExp(
        `^· 95 % of parts: far end ±(${N}) mm(?: · (closing gap|end to end) ±(${N}) mm)?(?: · (\\d+) critical)?( ·)?$`,
      ),
      (_, far, which, ends, crit, dot) =>
        `· 95 % der Teile: fernes Ende ±${far} mm${which ? ` · ${which === 'closing gap' ? 'Schließspalt' : 'Ende zu Ende'} ±${ends} mm` : ''}${crit ? ` · ${crit} kritisch` : ''}${dot || ''}`,
    ],
    [/^Length (\d+–\d+)$/, (_, s) => `Länge ${s}`],
    [/^Bend (\d+) angle$/, (_, n) => `Winkel Biegung ${n}`],
    [
      new RegExp(
        `^Mostly from: (.+?)\\. Worst corner ±(${N}) mm, measured from the first leg\\. Assumes bend angles ±(${N})° \\((learned|typical)\\), bend planes ±(${N})°, feed ±(${N}) mm \\+ (${N}) %, the cut ±(${N}) mm \\(1σ each\\)\\. Tolerances: lengths ±(${N}) mm, angles ±(${N})° \\(Settings › speeds\\)\\. ★ = critical in Design \\(right-click a length or bend\\)\\.$`,
      ),
      (...m) => {
        const [, list, worst, sa, how, sr, sf0, sfp, scut, tolLen, tolAng] = m;
        return `Hauptsächlich aus: ${sources(list)}. Schlechteste Ecke ±${worst} mm, vom ersten Schenkel aus gemessen. Annahmen: Biegewinkel ±${sa}° (${how === 'learned' ? 'gelernt' : 'typisch'}), Biegeebenen ±${sr}°, Vorschub ±${sf0} mm + ${sfp} %, Schnitt ±${scut} mm (je 1σ). Toleranzen: Längen ±${tolLen} mm, Winkel ±${tolAng}° (Einstellungen › Geschwindigkeiten). ★ = kritisch im Entwurf (Rechtsklick auf eine Länge oder Biegung).`;
      },
    ],
    /* Control: the machine left the plan, a setting the board did not take */
    [
      /^During “(.+)”: (.+)\.$/,
      (_, name, list) => {
        const off = offPlan(list);
        return off && `Während „${move(name) || name}“: ${off}.`;
      },
    ],
    [
      /^Feed hold: the machine left the planned path\. (.+)$/,
      (_, list) => {
        const off = offPlan(list);
        return off && `Vorschubhalt: Die Maschine hat die geplante Bahn verlassen. ${off}`;
      },
    ],
    [
      /^(Settings not written\. )?(\$\d+(?:=| reads back as ).+)$/,
      (_, head, list) => {
        const problems = settingProblems(list);
        return problems && `${head ? 'Einstellungen nicht geschrieben. ' : ''}${problems}`;
      },
    ],
    /* Control: status */
    [/^Feed (\d+) \/min$/, (_, f) => `Vorschub ${f} /min`],
    [/^Feed (\d+)% · Rapid (\d+)%$/, (_, f, r) => `Vorschub ${f}% · Eilgang ${r}%`],
    [/^Inputs: (\S*)$/, (_, pins) => `Eingänge: ${pins}`],
    [
      /^The app doesn't know where the (.+?) (was|were) left \(first homing, or the last move was cut off\)\. Jog (?:each|it) until its screw head is within about (\d+)° of its sensor \(Jog card\), with the pins down\. The app then searches up to (\d+)° each way\.$/,
      (_, names, verb, near, reach) => {
        const axes = names.split(' and the ').map((name) => AXIS[name]);
        if (!axes.every(Boolean)) return null;
        const two = verb === 'were';
        return `Die App weiß nicht, wo ${axes.join(' und ')} zuletzt ${two ? 'standen' : 'stand'} (erste Referenzfahrt, oder die letzte Bewegung wurde abgebrochen). ${two ? 'Beide' : 'Die Achse'} tippen, bis der Schraubenkopf etwa innerhalb von ${near}° vor seinem Sensor steht (Karte Tippen), mit den Stiften unten. Die App sucht dann bis zu ${reach}° in jede Richtung.`;
      },
    ],
    [/^Within (\d+)°: home$/, (_, a) => `Innerhalb von ${a}°: Referenzfahrt`],
    [
      /^Homing: looking for the ([YZA]) target…$/,
      (_, axis) => `Referenzfahrt: Suche nach dem ${axis}-Ziel…`,
    ],
    /* Control: the run log and the run screen */
    [/^(.*· (?:part \d|from bend \d|calibration).*)$/, (_, text) => runLine(text)],
    [new RegExp(`^(\\d+) bends? · about (${T})$`), (_, n, time) => `${bends(n)} · etwa ${time}`],
    [/^All (\d+) bends made$/, (_, n) => `Alle ${n} Biegungen fertig`],
    [/^of (\d+)$/, (_, n) => `von ${n}`],
    [/^Line (\d+) of (\d+)$/, (_, k, n) => `Zeile ${k} von ${n}`],
    [/^made( · .+?)?( ·)?$/, (_, bits, dot) => batchLine(bits || '', dot || '')],
    [
      new RegExp(`^(${N}) mm of wire per part( ·)?$`),
      (_, mm, dot) => `${mm} mm Draht pro Teil${dot || ''}`,
    ],
    [
      new RegExp(
        `^· (\\d+) / (\\d+) lines · (\\d+)%(?: · elapsed (${T}))?(?: · about (${T}) left)?( ·)?$`,
      ),
      (_, ...[k, n, pct, elapsed, left, dot]) =>
        `· ${k} / ${n} Zeilen · ${pct}%${elapsed ? ` · vergangen ${elapsed}` : ''}${left ? ` · noch etwa ${left}` : ''}${dot || ''}`,
    ],
    [
      new RegExp(`^(${T}) · about (${T}) left$`),
      (_, elapsed, left) => `${elapsed} · noch etwa ${left}`,
    ],
    [new RegExp(`^Bend (\\d+) · (${N})°$`), (_, n, a) => `Biegung ${n} · ${a}°`],
    [
      /^Bend (\d+)( \(where it stopped\))?$/,
      (_, n, stopped) => `Biegung ${n}${stopped ? ' (wo es angehalten hat)' : ''}`,
    ],
    [
      new RegExp(`^R (${N}) curve, (${N})° in (\\d+) steps$`),
      (_, r, a, n) => `Kurve R ${r}, ${a}° in ${n} Schritten`,
    ],
    /* the preview over the timeline: "0:12 · Bend 3, pins down", with the time in an element of its own */
    [
      /^· (.+)$/,
      (_, name) => {
        const de = move(name);
        return de && `· ${de}`;
      },
    ],
    /* a move's name on its own, and with the machine part it comes closest to */
    [
      /^(.+) · (.+)$/,
      (_, name, part) => {
        const de = move(name);
        return de && `${de} · ${prim(part)}`;
      },
    ],
    [/^(.+)$/, (_, name) => move(name) || fix(name)],
  ];

  /**
   * The German of one whole piece of text, or null when this module does not know it (it then stays English).
   * @param {string} text
   * @returns {string | null}
   */
  function translate(text) {
    /* the page's markup wraps long sentences over several lines */
    const key = String(text == null ? '' : text)
      .trim()
      .replace(/\s+/g, ' ');
    if (!key) return null;
    if (Object.hasOwn(EXACT, key)) return EXACT[key];
    for (const [re, de] of PATTERNS) {
      const m = re.exec(key);
      if (m) {
        const out = de(...m);
        if (out && out !== key) return out;
      }
    }
    return null;
  }

  const API = { EXACT, PRIM, MOVE, partGerman, translate };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else /** @type {any} */ (root).WBTextDE = API;
})(typeof window !== 'undefined' ? window : globalThis);
