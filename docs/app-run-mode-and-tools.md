# Wire Bender app: run mode, calibration, step bending, machine import (2026-12-07)

Change log of the app in `app/` (rounds, newest first). Files: `index.html`, `control.js`, `program.js`, `sim.js`, `planworker.js` (plans off the page), `i18n.js` (German interface), `stepwire.js` (STEP wire: solids and curve paths), `ui.js` (step bar status, status line, `WBAsk`, tooltips), `feel.js` (two-way pills, switches, `WBBusy` progress bar), `importers.js` (DXF/SVG/LRA, `fromPrims`), `drawing.js` (2D drawing as SVG/PDF), `feed.js` (feed monitor, rod changes), `mtest.js` (machine tests), `setup.js` (automatic first setup), `machproc.js` + `machworker.js` + `occt-import-js.js/.wasm` (machine STEP import, LGPL occt-import-js 0.0.23, licences included), `machine/wb5.json` + `machine/wb5.mesh.txt` (built-in machine, built by `tools/build-machine.js`). Claude capabilities used when it runs as a Claude artifact: db (rules: `machine` and `machines` writable by editors/owner only; `live/bender` default rules), assets, desktop (full-access, for USB serial, the folder dialog and the folder watch), downloads. Outside Claude these are absent and the app falls back to localStorage, Web Serial and browser downloads.

- Design keeps clearance colours and the Bends bar and removes the separate bend thumbnails and machine overlay. The bend-radius editor has more space between controls and a bordered details block. The footer stays reachable when a dragged editor is resized.

Note: the browser tests named below (`t129.py` … `t139.py`, `*node.js`, `runall.py`, `mockclaude.js`) were run in the development workspace and are not in this repo yet.

## Codebase audit fixes (2026-12-27)

- **Safety, homing, streaming and firmware (C1–C4, H1–H8, M10–M18, L1–L7):** Safety bar Stop, `Escape`, `Space` and physical Feed Hold now cancel `smartHome()` and send soft reset (`0x18`) during `$H`. `homing.js` re-reads pins after the by-eye prompt, clamps saved angles to axis travel and honours cancellation between jogs. `control.js` starts the `$H` fresh-status wait after `$H` returns, clears saved `Z`/`A` positions on `forgetHome()`, routes the built-in Home macro through `smartHome()`, routes DRO X zero through `setWireZero()`, escapes run-log fields, restores `j.dev` if resuming is refused and caches readiness card HTML in German. `grbl-sender.js` blocks `CYCLE_START` while `j.dev` is set, strips comments in `movesAxis()`/`goesToStored()`, applies `WCO` before `WPos`, sends an EOF gate call to the feed monitor and tracks/clears stop, flush and reset timers. `feed.js` thaws the stale watchdog once per freeze, locks `#fmZero` during runs, clears probe state across rod splits, restores modal `F`, validates numeric settings (allowing `rodLen = 0`) and closes the serial link on `pagehide`. `setup.js` delays `estopX` until the press/release test passes, re-checks Y after flipping `$5`, verifies `$3` readback, skips reverse jog on `'none'`/`X` and refuses `restore()` during active jobs. `bringup-core.js` lets Rabbit GRBL `[OPT:MPH]` pass Step 2 without a buffer field; `firmware/pico/main.py` bounds USB stdin draining to 16 reads per loop pass. `mtest.js` validates positive X steps, bounds home reference moves, checks `fits()` on back-steps, guards speed-answer re-entry and escapes stored results.
- **CAM planner and collision detection (C5–C6, H9–H11, M19–M22, L10):** `retoolTree()` recomputes `Tree.free` when table height/edge changes. `CURVE_DISC` uses the bent wire radius for non-round disc obstacles. `pinBeside` bounds step size above `CAP`. `PREFIX` keys on `!!opt.verdict` and `MOVES` (`coreOf`) keys on `bend.pins`. Fixed `sim-resume.js` tilting-arm X drift check, `FlatWire` buffer sizing for overlapping bends, `bendKeeps` negative `t` / stale `ASK.to`, `wireD > 0` validation, `part.corr` clamping, `sb.k = -100` division by zero, `f3()` non-finite guard, `multiLine` resume feedrate scaling, `rodSim([])`/`nestRods([])` and `sim-accuracy` `sa: 0`.
- **Desktop, security, updater, UI, importers and i18n (H12–H17, M1–M9, M23–M29, L13–L21):** Serial cleanup on window destroy/quit, early-open error listener and IPC data buffering in `desktop/serial.js`/`preload.js`/`main.js`. Updater re-checks connection after `prepare()`, prevents ready-tick IPC flooding and re-verifies macOS `sha512`. Serialized `_flushWindowState()`, flushed pending part deletes in `flushSync()`, hashed Windows reserved names and skipped JSON arrays in `desktop/store.js`. Added `realpath` containment and security headers (`X-Frame-Options`, `Referrer-Policy`, `CSP frame-ancestors`), CSP hardening in `app/index.html`, `stripUnsafeKeys` depth-32 fix, `crashlog.js` JSON/truncation fixes, `diag.js`/`updates.js` error handling, `webhost.js` IDB close handling and 60 s Blob revoke delays, and pinned GitHub Actions SHAs with release version matching. Fixed Design Enter-key event bubbling, `WB1:` share code point IDs, family table key migration on parameter rename, STL null guard, 40 MB import cap, `fmtTime` rounding, dead `renderTree` HTML, `cmdDrop()` suppression, `translate="no"` / `data-nodecimal` gaps, Program stale worker cancellation, `mountEl` `ResizeObserver`, GPU/WASM worker disposal, `stepwire.js` recursion/empty guards, `stepexport.js` fitted-radius check, `drawing.js` long-note height cap, `program-testpiece.js` empty-move guard, `spotlight.js` blocked-storage guard, `i18n.js` stale `dataset.en`, `control-charts.js` zero angle/rounding and `design-sketches.js` `aria-label` escaping.

## The run time counts speeding up and slowing down (2026-12-26)

- **A run takes 22 to 34 % longer than the app said.** Program's _Run time_, Design's machine check and the time in Control counted every move at full speed from start to end. The board has to speed up and slow down in every move. They count that now, with the accelerations the first setup gives the board ($120 to $123: 200 and 300 mm/s², 1000 and 720 °/s²). The L bracket in 2 mm steel takes 3.8 s, not 2.9 s. Answering prompts, cutting the wire and the stops of the feed monitor are still not in it.
- The plan search uses the same time when it weighs plans against each other. One of the 48 example plans is a different one for it (the wire guide in 2 mm steel starts from its other end, with 2.27 mm of clearance instead of 2.30 mm).
- Tests: `tests/run-time.test.js` adds up the time from the G-code of every example, line by line, and holds it against the plan's.

## The springback of a first part is estimated right (2026-12-26)

- **A first part was bent too far.** Without measured bends, Program takes the springback from the material data. The free piece of wire between the nozzle and the pin is bent like a leaf spring while the pin pushes, and straightens when it lets go. The estimate took the angle at the end of that piece. What counts for the disc is how far its end is off the straight line, two thirds of that. A 90° bend in 2 mm mild steel was planned with 2.8° of springback instead of 2.1°, in 2 mm stainless with 5.8° instead of 4.4°, in 1 mm music wire with 27° instead of 20°.
- Springback that was calibrated or learned from measured bends does not change. With one or two measured bends the estimate still helps, and now pulls to the right value.
- It stays an estimate: friction and the real strength of the wire are not in it. Calibrate before you bend parts that matter.
- Test: `tests/springback-physics.test.js` works out the bent wire piece by piece (elastic and plastic, round the edge, pushed by the pin, let go) for five wires and three angles. The estimate is within 12 % of it; it was 36 to 41 % over.

## The wire moves along while the pins go down (2026-12-26)

- **Pins that went down opened the bend again.** The v5 lift tilts the arm, so the pins move up to 2.4 mm along the feed on their way from up to down. After a bend the wire stood still meanwhile, and the pushing pin went 0.5 to 1.1 mm into the leg it had just bent. That was so in every example plan. The check did not see it, because it left the pins out while they were in the fork round the wire.
- After a bend the wire is fed along with the pins now, by just as much as they move: one line, such as `G1 X62.252 Y0 F1232 ; pins down + feed`. The pin stays 0.3 to 0.5 mm beside the leg. The feed after it is that much shorter, so the part stays as it is and takes no longer. When the next bend needs the wire closer than that, the pins go down as far as the feed goes and stay there, or stay up.
- The pins are checked on their way down now, and in the feed after a bend. The closest approach is larger in all 48 example plans: 2.30 mm instead of 1.86 mm for the L bracket in 2 mm steel, 1.60 mm instead of 0.91 mm in 4 mm stainless. Two of the 100 random parts work that were refused before. Planning takes about 7 % longer.
- **Feed monitor: a line that feeds while something else moves stays on its way.** When the rod's tail was due, the line went as a probe move with its wire alone, and the pins or the head followed after it. The same happened to the piece of a feed before a rod change. All axes of the line come along now, so the machine does the way the plan was checked for, also with the pause for the rod in the middle of it.
- Tests: `tests/pins-down.test.js` bends planned parts on the second machine of `tests/wire-machine.js`, which tilts the lift arm too and reports a pin that goes into the wire. `tests/feed-core.test.js` and `tests/web/rods.test.js` (the rod's tail and the rod change in the middle of such a line).

## Resume goes on where the part stopped (2026-12-26)

- **A bend that was stopped halfway was bent again.** After Stop, Control offered the bends of the part to start at, with the one it stopped in selected, and the resume program began that bend anew. The wire was bent there already, so the example parts came out 20 to 46 mm off. After a stop in the last feed it offered bend 1. There is no bend to choose any more: the resume program goes on with the very move the part stopped in.
- **Too much wire was fed.** The wire that was out came from the last report before Stop, but the machine only stands still a moment later. The part came out up to 17 mm too long. The place is read when the machine stands still now, before the reset at the end of Stop, which ends the count of the wire.
- The card says where the part stopped ("Stopped in “Bend 2, bending”, with 62.13 mm of wire fed, …"), or why it can't be finished. In the middle of a bend, the pins, the disc and the head have to stay where they are: once the pins let go of the wire, they can't take the bend up again. Wire that was moved has to go back, and the card says by how much. After an alarm, the E-stop or a lost connection nobody knows the place: there is no resume program, and one that was loaded before is refused at Start.
- When the pins, the disc or the head were jogged after Stop, the program takes them back first, as before: each move is simulated against the part made so far, and a way that touches the machine is refused. Pins that were jogged through the wire while they were up have bent it: that way back is refused too.
- The resume program can be made again when something moved after it was made (the wire counts too now), and when it was stopped itself. "Before starting" asks for the part made so far instead of a wire with its tip flush with the nozzle, and the program always waits before it goes on, also with the prompts switched off.
- On the built-in simulator, a reset in a hold that is complete keeps the position and gives no alarm, as GRBL's documentation says.
- Tests: `tests/sim-resume.test.js` stops parts anywhere, bends the two programs one after the other on the second machine of `tests/wire-machine.js` and lays the wire on the drawing. `tests/web/resume.test.js` does the same in the app: Stop, resume, Stop, jog, resume, and a wire bent by what the simulated board really did. `tests/run-screen-core.test.js`, `tests/preflight-core.test.js`, `tests/grblsim.test.js`.

## The collision check takes a corrected bend as far as the pins push it (2026-12-26)

- **With a correction the wire swings farther than the check thought.** A correction makes the disc go on, because the real wire springs back more than expected. The pins then push the leg farther before it springs back, but the collision check held it where it would be without the correction. With 5° of correction the end of a 200 mm leg swings about 20 mm farther, so it could hit a part of the machine that the plan called clear. The 3D view shows the bend as far as it goes now, too.
- Past about 30° the leg turns faster than the disc (up to a third faster with the standard nozzle, more with a larger nose radius). The simulation counts with that speed now, so the wire can't go farther between two looks than it allows for. No collision was missed because of it in 40,000 random bends, and planning takes the same time.
- Tests: `tests/sim.fixes.test.js`, `tests/sim-moves.test.js`, `tests/sim-kinematics.test.js`.

## Bends beside a short leg come out as drawn (2026-12-26)

- **A bend right beside a short leg could come out up to half a millimetre off, and nothing said so.** With about 25 to 32 mm from one bend to the next, the bend made before lies where the pins work. The pushing pin met that curve before the straight leg, so the wire followed it differently than the planner thought. `sim-beside.js` now works out where the pins really meet the wire: where the fork starts, how far the disc turns, how the leg follows, and where the fork lets go of it.
- **Many parts with such legs were refused, and can be made.** The fork starts a little to one side when the bend made before is in its way in the middle.
- **A pin that would run into the bend made before is found.** The pins touch the wire they bend, so the collision check does not count them during a bend. Beside a short leg it does, as soon as one may run into the wire.
- Springback learned from a measured bend beside a short leg counts the extra travel of the disc.
- In 4 mm stainless steel, the last bend of the U clip, the open hook, the stirrup, the handle, the shelf support and the long frame no longer turns the head round first: 0.6 to 0.8 s less.
- Tests: `tests/wire-machine.js` is a second machine that knows nothing of the planner. It reads the G-code, bends a wire with two pins and lays it on the drawing (`tests/gcode-shape.test.js`). `tests/sim-beside.test.js` checks each bend against a slow, plain calculation of its own, and `sim-track`, `sim-clear`, `sim-result` and `sim-moves` have random bends beside short legs (`tests/any-bend.js`).

## Limits are told, and nothing is cut off or lost without a word (2026-12-25)

- **The data of your own material could never be saved.** Program › Tooling stored them only once both the stiffness and the strength were there, and cleared the first while the second was typed. What the other fields show counts now.
- **A number far outside of the usual is refused, in words.** A coordinate with a few zeros too many froze Design (its grid got a line every 10 mm), a rod of a negative length sent Design and Program round and round for ever, and a clearance margin of 500 mm took minutes. A point can be up to 100 m from the origin now, a wire can have 2000 points, a spring 160 turns, a zigzag 500 peaks, and the clearance margin is at most 20 mm. The settings say from where to where a value may be, and the one before stays. A setting outside of that in a saved file or a setup backup counts as not set.
- **Nothing is cut off any more:** a library or a setup backup of more than 1000 parts, a part of more than 2000 points (the rest of it vanished), a macro of more than 2000 characters (half a line is another command), more than 40 macros or dimensions, a long formula, and the names of two own materials that start with the same 40 characters, which became one.
- **A change that can't be stored is told,** once: "The last change could not be saved: the storage of the app is full or blocked." It was only noted in the developer console.
- **An older version of a part comes back with all that belongs to it:** corrections, tolerances, family sizes, and that its outline is closed. Saving all sizes of a family marks a closed outline as closed too, and the part on screen is back before the first size is written.
- A JSON file with a point without a coordinate took it as 0. Such a point is left out, and the message counts them.
- **The drawing sheet fits:** scales down to 1:1000 (a part of more than 2 m ran over the edge), a long note in as many lines as it needs (it ran into the title block), long names and materials within their fields, and the numbers of the points beside the wire instead of on it. The widths of the letters are those of the font now, so centred text in the PDF is in the centre.
- Tests: `tests/design-core.test.js`, `tests/design-library.test.js`, `tests/setup-backup.test.js`, `tests/drawing.test.js`, `tests/sim.fixes.test.js`, `tests/web/limits.test.js`.

## Long springs, curves that don't fit, very large machines (2026-12-25)

- **A long spring could close the app.** A plan keeps the wire as it is after every move. For a spring of 50 turns, 15 mm wide, that came to more than 3.5 GB: the background worker died, the page then tried the same plan itself and no longer answered. Long wires are packed into plain numbers now, which takes less than half of the memory (20 turns, 40 mm wide: 1.1 GB before, 0.5 GB now), and the spring of 50 turns is planned in about two minutes with 1.7 GB. The results are the same to the last bit.
- **A part that would take more than that is refused in words:** "The part takes 1920 bends (a curve counts every step) and 15000 mm of wire: too much to check in one piece." Program shows "Not simulated" for it, and there is no program to send. If a worker does run out of memory, its plan ends with "The part is too large to check", and the page goes on.
- **A radius far too large for the legs beside it hung the planner.** A curve is made in small steps, and one that doesn't fit got thousands of them. It stays one bend now, and the message names by how much the bends overlap, in the same words from both ends of the wire.
- **An imported machine was cut off after 4000 shapes:** the wire was never checked against the rest, and nothing said so. All of them count now. In a machine with more than 12,000 shapes the small parts away from the wire get coarser ones, so that it stays quick and fits in the settings. A flat part, a surface without a thickness, was left out; it gets a box.
- _Apply_ in the list of machine parts counted the shapes instead of the parts. The yellow warning in Design covered the buttons of a shape dialog.
- Tests: `tests/curve-fit.test.js`, `tests/sim-kinematics.test.js`, `tests/machproc.test.js`, `tests/plan-workers.test.js`, `tests/sim.fixes.test.js`, `tests/web/limits.test.js`. In `tests/golden/` no example changes; in `random-parts.txt` 4 of 102 lines do, all of the two parts with a curve that doesn't fit.

## Design checks again after a change in Program (2026-12-25)

- **Design went on saying "Machine: clears" when a setting, the tooling, the springback or the machine was changed in Program.** Its check on the machine knew the part it was made for, but not the machine and settings: with the disc's travel set to 60° a part that can't be bent any more still "cleared", also in the hover tips, the safe ranges, "Where next" and the next step, until the part itself was changed. Program counts every change of its settings and of the machine now, and Design checks the open part again, at the latest when you go back to it. The plan in Program and the G-code were always made with the settings of the moment.
- **The changes the geometry helper offers belong to the machine they were tried on.** With another setting, wire or material the ones found before stayed on the list, and Apply put them on the drawing. They are worked out again, and until then nothing can be applied.
- A shape dialog could end in "Something went wrong in the app (… setting 'L')": the helper was still looking at the part before, and the preview had fewer points. Any change of the part ends its search now, also one that is only previewed.
- Tests: `tests/web/stale.test.js`.

## The German interface is German throughout (2026-12-25)

- **Many messages were half English in the German interface, safety messages among them:** „Referenzfahrt abgelehnt: the lid is open“, the reasons in the safety bar, Design's tips at the wire. A sentence looked up a name or a reason inside it only in its own word list. It asks all of them now, and the labels too. What had no German at all has it now: messages about collisions close to the machine, notes of the planner, import and setup dialogs, the states GRBL reports, the undo list, the rest of Control's log.
- **The setup sheet for the operator is printed in the language of the interface.** It was always English. And it needs a finished plan: while a new one was being worked out, the sheet showed the old one.
- **Locks, fixes and critical dimensions name the bend by its number.** "Lock bend 3" and "Fix: open bend 3" meant the point, which is another bend as soon as a point before it is straight.
- The readout above Program's 3D view named the bend twice, a helper ended in "……", and "1 parts made", "1 points" and "1 turns" are gone.
- A new text without German fails a test: `tests/text-de-code.test.js` reads the texts in the app's code (about 1,300 whole ones and 750 with values in them) and looks each one up, also for English words left in the German. More tests: `tests/setup-sheet.test.js`, every reason in every safety message and every state of the board in `tests/safety-de.test.js`, Design's tips and the planner's messages about broken parts in `tests/text-de.test.js`.

## Imports read what CAD programs really save (2026-12-25)

- **A STEP wire whose bends touch, or that ends in a bend, was refused or came in wrong.** The reader looked for straights and guessed the bends between them. Three arcs in a row (R 10, 50, 10) became one bend, 2.9 mm off, and the app could not read back its own STEP file of an S. It follows the round faces now, from one flat end of the wire to the other: arcs that touch, half circles, arcs at the ends, a ring with a gap, faces cut lengthwise or across. Of 56 wires made with a CAD kernel (Open CASCADE) 47 were refused or wrong before; now all are right within 0.0002 mm. Bends with free-form faces are still worked out from the straights beside them.
- **A tight hook of 120 to 155° from a STEP, DXF or SVG file can be made.** The import cut such an arc into two bends with nothing between them, and Program said that no straight sticks out for the second one. An arc up to 155° stays one bend, also when the drawing holds it in two pieces. Wider ones become parts of up to 120° as before.
- **A closed outline with round corners opens in the middle of its longest straight.** It opened at its first point, often at the end of a corner. Then both ends touched (corners up to R 6), or the wire ended inside the last corner and the part had an error. An outline that starts on a straight or at a sharp corner still opens there. STEP takes closed frames too: a path, and a solid without ends when nothing else is in the file.
- The import window sets only corners to the machine's radius: up to twice that radius, or three times the wire if that is more. Wider curves keep theirs; a curve of R 30 became a sharp corner before.
- A wire comes in with its exact diameter (12 AWG is 2.0523 mm; it was rounded to 2.05). A path without a solid takes the machine's radius at sharp corners and a gap that suits the wire, as DXF and SVG do.
- A STEP file with missing data said "Cannot read properties of null"; other faces were called "null faces". The import window speaks German throughout.
- Tests: `tests/stepwire-solids.test.js` with a file made by Open CASCADE, `tests/importers.test.js`, `tests/web/import.test.js`.

## The app calls the parts of the v5 machine by their names (2026-12-25)

- **Messages named a part of the v5 machine as its CAD does:** "the wire hits the head / hd-02 nose", also in the German interface. Design, Program, Control and the comments in the G-code now say "nose", in German „Düsennase“. A part of an imported machine keeps its own name, without group, drawing number and sizes. `partName` in `sim-model.js` is the one place that makes these names, the German is in `text-de.js`.
- **The self-test in the Help menu said "Some checks failed" since the v5 machine came.** Nothing was broken: it looked for parts of the v2 machine. It now checks that a machine is loaded and not the simple model that stands in for one.
- **"Try machine changes"** (Program › Machine) also tried a slimmer cone and lower tower decks, which the v5 machine doesn't have, and so planned every part four times for nothing. It only tries what changes something. A longer nose left a gap in parts made of many boxes, where a wire could pass through the arm; they get longer now. With the simple machine model chosen, the changes were tried on the v5 machine and compared with the simple one.
- A collision in Program says what usually helps for every part of the machine; the v5 names got no advice. For a bend past the limit it names the largest angle.
- "How this machine collides" was half English in the German interface and spoke of the cone and the tower of the older machine. The details of the self-test were English too.
- Tests: `tests/part-names.test.js` (every part of the machine has a plain name and a German one), `tests/web/machine-words.test.js`. In `tests/golden/` only the names change: in the summaries and in the comments of the G-code.

## The wire is checked against the nozzle's nose, and the nose is 7 mm shorter (2026-12-25)

- **A leg bent far back ran into the nose of the nozzle, and no plan said so.** The simulation took the whole nose and the two upper head covers for the bend die, which the wire may touch, so the straight leg after a bend was never checked against them. Only the nozzle bushing is the die now. Every other part counts.
- **The nose of the app's machine ends 7 mm behind the nozzle's exit, so the bushing sticks out** as _Bushing sticks out_ in the settings says. In the v5 CAD (version 16) both end at the exit, and then the wire of every right angle lies against the nose. The CAD is not changed yet, and the real nose (HD-02) has to be shortened before the first bend: see the list at the end of this file.
- **The largest bend is what the nose leaves,** not only what the pins reach. In mild steel it is 125° for 0.5 mm wire, 132° for 1 mm, 137° for 2 mm, 141° for 3 mm, 149° for 4 mm and 154° for 5 mm; the app allowed 153 to 178° before. Wire that springs back more is bent farther for the same angle: music wire of 2 mm ends at 126°. Design's limit, the test bends that the calibration suggests and _Program › Tooling_ use the new number, and Tooling has a new line, _Leg touches the nose at_.
- A curve that is made in small steps may turn farther than one bend: Design refused such a curve above the limit, although the machine can make it. Safe ranges stopped there too.
- Machine import: a nose turned on the lathe becomes cylinders of its own size. The boxes were up to half a millimetre too large, which would cost up to 4.5° of the largest bend. In a machine that was imported before, the parts at the exit count now as well. When its nose ends at the exit, every right angle shows a collision with it.
- In the German interface the line about the built-in machine was English since the machine model of 2026-12-24.
- Tests: `tests/nozzle-nose.test.js`. The separate calculation of the machine (`tests/wire-machine.js`) also notices wire that runs into the nose; with the old model it found up to 2.8 mm. In `tests/golden/` no example changes. In `random-parts.txt` 72 of 102 lines change: 60 of them only in the closest approach of single moves. 6 have new hits, all from bends past the new limit (170° in 0.75 mm mild steel, 104° and 133° in 0.75 and 2 mm music wire), and 6 come closer to the nose or are planned another way.

## The springback and rod tests bend as parts are bent (2026-12-25)

- **The test program of the springback wizard drove a pin into the nozzle** at disc angles above the direct limit (122 to 127°, by wire size). It turned the disc there without the pin shift, also at angles the app suggested itself for parts with bends of 120° and more. And four of five pieces were let go too early: the pins went down while one of them still pressed on the wire, in the rod test too. The test pieces are now planned and simulated like any part, so they get the pin shift, the speeds, the dwell and the release of real bends. The disc still turns by exactly the typed angle.
- **The wizard says what it leaves out, and why:** "Left out: 170°, 175°. The pins reach 160.3° at most." Angles past the disc's travel and pieces after the tenth used to vanish without a word. The same goes for a wire that is too strong for the bend motor, also in the rod test (_Program › Measure › New wire rod_).
- For a wire that isn't calibrated the wizard said "the app uses no correction" with the correction beside it. It names the source now, such as "a value calculated from material data".
- With _No switch: ask to close the lid before each run_ in Settings, the test programs ask for it too, before each piece.
- Tests: `tests/program-calibration.test.js` and `tests/program-measure.test.js` run the test programs of every wire size on the separate calculation of the machine (`tests/wire-machine.js`), which now also notices a pin that runs into the nozzle, a pin that stands in the wire and wire let go under load.

## The pin shift for bends that hit a pin without it (2026-12-25)

- **Thick wire bent far was reported as a collision although the machine can make the bend.** 5 mm wire has no room left between the two pins from about 125° on. With the pin shift both pins stand to one side of the wire and nothing is in the way, but the planner only tried it from 5° below the direct limit of the disc on (122° of 127°), and a bend of 130° needs 118°. Now a part that hits the machine is planned once more, with the pin shift for bends whose only obstacle is a pin or the bend disc, and the better plan counts. Of 700 random parts that could be bent otherwise, 74 were reported as a collision; 19 of them clear now, all with 5 mm wire.
- Plans without a collision are the same as before. Safe ranges and _Where next_ follow the same rule, so they no longer stop at such a bend; they take about a tenth longer where many of the trials hit the machine.
- Program › Settings: the switch says "Allow the pin shift, for bends past the direct limit and bends that hit a pin without it".
- Tests: `tests/pin-shift.test.js`; in `tests/golden/random-parts.txt` 12 of 102 lines change, all of them plans that hit the machine: 5 of these clear now, the others have fewer hits or close calls.

## Bugs found in the check before the next release (2026-12-25)

- **Control**
  - Batch: nothing pressed in the 2 s before the next part kept it from starting. _Stop_, _Hold_, Escape, Space, the hold button on the machine, the lid and a driver alarm do now. The parts that are left stay as the quantity, so _Start_ makes them.
  - First setup: _Stop_ at a question could still flip `$5`, or leave the setup busy until the app was restarted. After _Stop_ the app only reads from the board: it writes no setting and moves nothing.
  - A queue whose part was stopped had no way out: _Clear_ said "Stop the queue first", and that button showed only between two items. The queue card has _Stop the queue_ while it runs. The part that was stopped can be started again, and its end moves the queue on.
  - Only the program the queue loaded moves it on. A calibration program that ran in between counted as the queue's item.
  - The quantity belongs to its program: another program that was loaded after a batch was made as many times as the one before. _Run_ in the program card starts the batch from its first part, as _Start_ on the run screen does.
  - A typo in a measured angle on the run screen (9 for 90) went into the corrections and the springback calibration (49° of springback from one bend) and into the next part. It is refused now, as in Program › Measure.
  - A speed test that was closed while the axis moved, or that ended with an alarm, left the raised top speed on the board, and the next test took that speed for the old one.
  - Machine setup › Directions and Settings no longer stay blocked after a line that was refused before it was sent.
  - Machine tests: a head rotation limit of 0 means that the head may not turn, as in the planner. It counted as endless.
  - Bring-up checklist: a click on _Pass_ right after typing a note counts.
- **Program**
  - A speed or another value that must be above 0 is refused in the settings; 0 went into the G-code as `F0` until the next start.
  - _Undo_ of a settings change shows the old values in every field.
  - The plan of a part that was deleted or cleared while it was being made does not come back.
  - Calibration: one click on _Next_ is enough while the angles are still being typed, and Tab goes on to the next field, also in Measure.
  - Photo measurement leaves the switch for inside angles alone. It switched it off, so the angles typed before were read as bend angles.
- **Design**
  - The bend and shape dialogs end when the part under them changes (_Undo_, _Delete_, opening another part). _Cancel_ or _OK_ mixed the points of two parts before. _Undo_ while such a dialog is open takes back what the dialog shows. _Cancel_ in the bend dialog also gives a locked angle its old value back.
  - A new part starts without the folder, tags and notes of the part before; the fields still showed them and saved them into the new part.
  - _Duplicate_ keeps the dimension locks, the family table and the other details of the part.
  - The family table takes a value and the click on a button that follows it.
  - The LRA export and the table on the drawing add up the wire over points without a bend. A point on a straight made the feed before the next bend too short.
  - Points selected together are no longer selected after _Undo_ or a change of the number of points: _Delete_ could remove others.
- **Rod changes** (protected code, changed with the owner's go-ahead)
  - A part could get the joint between two rods inside it: the check before a part knew the joint only once the rod's end had passed the wire sensor. Now it also counts with the rod length. When the joint is expected inside the part, the app asks first (_The rod ends in this part_); _Continue_ feeds the rest of the rod out as scrap, and the part is made from the new rod.
  - When a rod ends sooner than expected while a part is made (a rod that was in the machine before the app started), the app stops and says how far before the part's end the joint will lie.
  - The scrap before a part went out in one move, also past the point where the next rod has to be pushed in. It now stops there for the rod change.
  - After a joint that left the nozzle without being cut off, the end of the next rod was not noticed, and the machine fed without wire. Every rod's end counts now.
  - After the probe move that finds the rod's end, the app took the whole feed for still to do: it asked for a rod too early, pushed up to 64 mm too much wire, and stopped with "The wire slipped or jammed".
  - The rod's end is taken from where the sensor switched in the probe move, not from the last count or status report before it.
- **Import**
  - DXF: blocks are read (moved, turned, mirrored, scaled, in rows and columns, blocks inside blocks). They were left out without a word. SVG: rounded rectangles keep their corners. Circles, ellipses and linked clones in an SVG, and blocks that can't be read, are named in the notes.
  - The notes of an import are in German where they were still English ("3 curves were read as …").
  - _Import a setup…_ checks the parts as _Import_ in the library does, and a part that was changed here since the export is no longer replaced: the file's version is added beside it.
- **Control, also:** the check before the start refuses programs in inches (`G20`), with another work offset (`G55` to `G59`) or a tool length offset (`G43.1`), whose travel can't be checked. A run that was going on when the app crashed reads as stopped in the run log. The extra feed after a part (_Extra feed after the part_) counts once, also in the queue's wire and rods. The queue shows its rods right after the start. The first setup says how far `$H` seeks on Rabbit GRBL (1.1 × the max travel: 13.2 mm and 22°); the values are the same.
- **Saving:** parts and the window's place are written in the background, as the settings are, so a slow disk does not hold up the machine's serial port. When the settings can't be written (a full disk), the app says so. A serial adapter that refuses DTR or RTS is noted in the diagnostics report.
- **Drawings and files:** the PDF writes letters its font lacks as the nearest ones (ř as r, ≤ as <=) and shows € and curly quotes; the date on a drawing and in the setup file's name is the local day; the setup sheet has its text sizes; the halves of a cut part keep the folder and tags.
- **Everywhere:** one Enter answers one question (a second question that followed was answered by the same key press); Settings opens with every section after a search; the German interface shows `$$` and not `$`.
- Tested in the browser tests (`tests/web/editing.test.js`, `control.test.js`, `rods.test.js`, `import.test.js`) and the engine tests; each new test fails on the code before. Control was tested on the simulator only. Homing, streaming, the `$` values and the firmware are unchanged; the batch pause, the first setup and the rod changes are in the protected code and were changed with the owner's go-ahead.

## Curves come out as drawn (2026-12-25)

- **A curve made in small steps came out up to 5° short.** The disc turns about its own axis and the wire about the nozzle edge, so the wire turns 0.93 to 1.11 times as far as the disc while a step pushes on the curve. Program took them as equal (one-stroke bends have had the exact geometry since 2026-12-20). A half circle of R 30 in 2 mm wire ended 3.4° short and 2.4 mm off, a quarter circle of R 100 in 1 mm wire 4.7° and 3.1 mm, two turns of a Ø60 coil 12° and 5.5 mm, while the shape check said 0 mm. Each step now turns the disc to where the pin holds the wire at the step's angle, and curves are within the _Arc tolerance_ (0.1 mm).
- Only the disc angles of curves changed. The sequence of moves is the same, and a part with curves takes up to 1 % longer. Parts without a curve have the same G-code as before.
- **Program reports a curve that does not fit on its straight,** as Design does ("the bends at each end overlap by … mm"). It bent such a curve when the steps still fitted, and another part came out.
- **Arcs that meet end to end are no mistake.** An S of two arcs, or an arc of 120° or more, which an import cuts in two, was refused in Design about half the time with "the bends at each end overlap by 0 mm", because points are rounded to 0.0001 mm. Bends that overlap by less than 0.01 mm count as touching, in Design, in Program and in the STEP export.
- The G-code comment of a step says "pin contact after …°", as that of a one-stroke bend. The numbers no longer add up to the disc angle.
- Tests: `tests/gcode-shape.test.js` bends a wire from the finished G-code alone, with its own pins and its own wire (`tests/wire-machine.js`), and lays it on the drawing: the examples are within 0.005 mm, curves, coils and random parts within the arc tolerance. The planner's shape check could not find this mistake, because it bends its wire as far as it means to. `tests/curve-fit.test.js` compares what Design, Program and the STEP export say about curves that touch or overlap.

## The queue's rods, and parts that lie flat on the bend disc (2026-12-25)

- **Control › Job queue, _Plan rod use…_ and "This order: … rods":** both follow the rule that the run itself uses at the joint between two rods. A part has to end 1 mm before the joint, and the joint is cut off with 3 mm of the next rod. Before, the plan filled a rod to its last millimetre, and the run then cut off a whole part's wire as scrap: 7 parts of 250 mm were shown as 2 rods of 1000 mm and need 3. Of 2,000 random orders 47 needed more rods than shown, up to 4 more; now none does.
- "The current order is already as good" was only ever shown when everything fitted on one rod: for every joint the count had 3 mm more scrap than the plan of the same order.
- 3D parts on rods that are not longer than their loose end (419 mm, where the old rod is only pushed): the count added an unused rod for every part, and the plan put one part on each rod, although the run never starts a 3D part there. The plan now says so and what helps: longer rods, or the setting that allows 3D parts from the loose end.
- A part that is too long for the rods: the message names the length that can be used of each rod. With rods that are not pushed through one another it said "longer than one rod" for a part of 430 mm on a rod of 1000 mm.
- **Collision check:** a cylinder that lies flat on the bend disc was taken for much shorter than it is, so its far end moved faster than the check thought. While the head turned, the check could step right over a contact. Only a machine model written by hand can have such a part. The built-in machine and every STEP import are made of boxes, and their plans are the same as before.
- Tests: `tests/sim-nest.test.js` compares the count and the plan with the run's own decision (`jointCheck` in `feed-core.js`), `tests/sim-moves.test.js` checks for every kind of move that no machine part moves faster than the collision check takes it.

## Plans for a head with little travel (2026-12-25)

- With a _Head rotation limit_ below ±90° (Program › Settings), or below ±180° with two-sided bending off, the planner reported "no head angle" for bends that the machine can make. It always put the wire in so that the first bend is made with the head at 0°, and when it tried other ways to put it in, it did not look at such errors.
- Now it turns the wire at the start by as little as leaves the fewest bends without a head angle, and a plan with fewer errors always wins. The start angles that _Find a better plan_ tries keep to the travel as well.
- A curve made in steps that the head can't reach is one error. Before, only its first step was left out, and the other steps were bent in the plane of the bend before.
- With the machine's full travel (±180°, two-sided bending on) plans stay as they are. Only parts that can't be made anyway can get another plan, one with fewer errors.
- Design warned "total rotation reaches …, past the ±… limit" for parts that the machine can make, also with its full travel, because it added up all rotations from bend to bend. It names a bend now only when the planner has no head angle for it, and says what helps.
- The rule is in `app/sim-travel.js`, for the planner and Design's live check. Tests: `tests/sim-head-travel.test.js`, `tests/design-core.test.js`.

## The calculations are 10 to 30 times faster (2026-12-25)

- Plans, the live check and its hover distances, the safe ranges and _Where next_ are worked out by a new collision check. Every plan, G-code, clearance, collision and cycle time is the same as before, to the last digit.
- Times of the calculation alone on a computer with four cores, before and now: planning the example parts with two wires each 1.4 s and 0.09 s, their live checks with the hover distances 7.6 s and 0.44 s, their whole-part search 7.0 s and 0.30 s, a coil of five turns 14.6 s and 0.49 s, the stirrup's safe ranges 1.6 s and 0.12 s, _Where next_ on the cable hook 0.72 s and 0.065 s, an order of 480 parts nested on 3 m rods 14 ms and 0.8 ms. The predicted accuracy is 5 times faster (it took 1.4 ms per part).
- In the app the live check of the stirrup is there 0.3 s after a change (1.4 s before) and its safe ranges after 0.4 s (2.4 s before). Most of that is a wait on purpose: Design starts a check 0.25 s after the last change (0.5 to 0.9 s before), Program 0.15 s after it (0.35 to 0.45 s before).
- The whole-part search still has its time limit, so on a large part it can now try more sequences than before and may find a better plan.
- Safe ranges and _Where next_ only ask whether a part clears, so their check stops at the first collision. The planning workers start and warm up right after the app has opened, while nothing else runs, and get several of these short questions at once.
- Not faster: importing a machine from STEP (the time goes into the STEP library), and the drawing of the 3D views.
- How it works: one check of a whole move (`sim-clear.js`) replaces most of the step by step simulations. Where it is not sure, a tracker (`sim-track.js`) follows only the few machine parts near the wire. The old walk over every part (`sim-distance.js`) stays as the reference. See "The collision check" in `CLAUDE.md`.
- Tested against version 0.2.0: 1,650 plans of random parts, 1,040 short answers as the safe ranges ask for them, the hover distances of 82 parts, and 1,700 plans on made-up machines with parts right beside the wire: no difference. 3.5 million single moments of such moves were compared with the reference walk, also without a difference. The tests in `tests/` compare the new check with the reference and with results recorded from 0.2.0 (`tests/golden/random-parts.txt`, `accuracy-and-nesting.txt`).

## Feed steps and machine model match the v5 machine after its audit (2026-12-24)

- The feed rolls have new V grooves (CAD version 16, rolls FD-02A and FD-02B), so `$100` is lower for every tooling set: 61.35–67.13 instead of 64.81–70.87 steps/mm. With the old values the new rolls would feed the wire 4 to 8 % too far. Control's pre-flight check and Machine setup show a board that still has an old value; write the settings again there. The values are calculated from the groove radii: measure a feed before the first part.
- A feed calibration stored for the old rolls (also one the app stored when it wrote the old CAD value) is no longer used; it would have won over the new value. A calibration of the new rolls is kept (`WBPreflight.cleanFeedCalibration`).
- The built-in machine (`machine/wb5.json`) has the parts that changed outside: the bend arm with its longer nut window, the A stage table turned by 30°, the feet 8.6 mm lower with their nuts on top of the beams, the cabinet's rear plate with the fan, and the front plate with the air inlet. The other parts are the same data as before.
- The plans of the example parts did not change: same moves, collisions, clearances and cycle times. Only the `$100` in the G-code's comment line is new.
- The simulator starts with the new `$100`.

## The app finds and downloads its new versions (2026-12-23)

- The installed app looks for a new version on GitHub 10 s after the start and every 6 hours, says when there is one, downloads it and says when it is ready. The Settings button then has a mark, and Settings › App has the button to install it. _Look for a New Version…_ is in the File menu (on the Mac in the Wire Bender menu), and a switch in Settings › App turns the automatic look off.
- **Windows:** the new version is installed when the app is closed, or at once with _Restart and install_.
- **Mac:** without an Apple certificate macOS does not let an app replace itself. The app downloads the `.dmg`, checks it and opens it; the user drags Wire Bender onto Applications.
- **The machine comes first:** nothing is downloaded or installed while a serial port is open. Connecting drops a running download, which starts again after disconnecting. _Restart and install_ is refused while connected, and on the simulator the question about a running program comes first; the installer starts only after the window has closed.
- A tick in the installer workflow on GitHub (_Run workflow_ › _Publish…_), or a `v*` tag, publishes the installers as a GitHub release (`docs/releases.md`). Apps up to 0.1.0 do not look for updates: install 0.2.0 by hand once.
- The Mac installers are built on an Intel machine at GitHub: twice no Apple chip machine was free, and 0.2.0 did not come out. The build starts the Intel app only; the Apple chip app is built and its signature checked.
- The deciding part is `desktop/updater.js`, tested in `tests/updater.test.js`; the words are in `app/update-core.js`; `tests/electron/updates.test.js` runs both in the app with a stand-in release.

## The run screen rests while the machine stands still (2026-12-23)

- Control's run screen drew its 3D view again for every status report, several times a second, also at a prompt where nothing moves. It draws only when the machine has moved now.
- It mattered on a computer without a graphics card, where one picture takes seconds: the screen fell behind and did not catch up while the program waited. The buttons were not affected: measured on the simulator in that state, Resume and Stop reacted within 3 ms.
- On such a computer Program's 3D view (also the one on the run screen) now rests after each picture as long as the picture took, at most 3 s, and draws moving pictures at the lowest sharpness (`restAfter` in `view-sharpness.js`). Only two pictures in a row that take over 0.25 s switch this on, so a computer with a graphics card sees no change.
- Found through the Windows smoke test, which waits for the screen before it clicks and once timed out on Resume.

## A frozen app no longer saves a moving disc or head as at rest (2026-12-24)

- Control saves the last disc and head position, so that Home knows on which side of its target each axis is. When the app froze for 1.5 s or more right after a move was sent (a slow 3D drawing, for example), it saved the old position as "at rest" while the axis was moving. After a Stop or a crash in that moment, Home trusted that position and did not ask to check the axes by eye.
- A position now counts as at rest only after new reports from the board, read after the move was sent, say Idle. A board that stopped answering, or an open lid, counts as moving too, so Home asks once more in those cases.
- Found by a browser test that failed now and then on GitHub. Tested on the GRBL simulator only.

## The Mac app is no longer called damaged (2026-12-24)

- The Mac installer from GitHub had an incomplete signature, which an Apple silicon Mac reports as a damaged app. Without an Apple certificate it now gets a complete ad-hoc signature, so macOS shows its normal question for an unknown developer (`docs/signing.md` has the steps). The build checks the signature and starts the app from the finished installer.

## Everything a German user sees is German (2026-12-23)

- The window menu (Datei, Bearbeiten, Ansicht, Fenster and their items), the file types in the save dialog and the two system message boxes (a program is running, the window stopped) are German when the interface is. The shell has its own table for them, `desktop/text.js`; the menu is built again when the language changes. English is unchanged.
- The 2D drawing sheet is German, with decimal commas: views, the point and bend tables, the title block. Preview, SVG and PDF are the same sheet. The part name and the notes are the user's words and stay as typed.
- Names the app gives are German: the examples (L-Winkel, U-Klammer, Bügel, …) on their cards and as the part they open, the sample part of a first start (Beispielwinkel), a copy (… Kopie) and a mirrored copy (… (gespiegelt)). A part that was saved under an English name keeps it.
- System notifications, and the app's own notes in the console, are German. What the board answers and what is sent stay as they are.
- Dates, times and large numbers are written the German way with the German interface, whatever language the system speaks: 23.12.2026, 20:37, and 200 000 with a narrow space. Before, a large number came out as "1,234", which reads as a decimal in German.
- On a first start with nothing stored, the interface takes the system's language (German, else English) and keeps it as if chosen; Settings › App › Language changes it. A profile that already has settings keeps its language.
- How: text that does not pass the page gets its German from code with `WBU.say(text)`, and `WBU.say(text, place)` asks only for the rows of that place (`drawing: Front`, `example: L bracket`), so a user's own words are never taken for the app's. The German tables and `i18n.js` now load before `design.js`, so the sample part can be named at start.
- Stays English, on purpose: the G-code with its comments (the same program in both languages, on screen, in the file and on the wire), the run log CSV (data columns), the bring-up report and the diagnostics (written for the developer), part names from an imported CAD model. The Windows installer already follows the system language (electron-builder's default).
- Tests: `tests/desktop-text.test.js` (the shell's German is complete and `main.js` uses it), `tests/drawing.test.js` (the German sheet; every word of the sheet has a row), `tests/i18n.test.js` (dates and numbers), `tests/text-de-tables.test.js` (every example has a German name), `tests/web/smoke.test.js` (a first start on a German system, and a profile with settings keeps its language). The German Electron run opens the L-Winkel. The Electron tests start with `--lang=en-US`, so they read English on any machine.
- Not seen on a real Windows or macOS desktop yet: the window menu and the message boxes (the Electron tests run on Linux and do not open them).

## The rest of the interface reads German (2026-12-23)

- With the German interface on, what the last round left in English is German now: the hover help and the "?" bubbles, the names screen readers say and the list options (`text-de-page.js`); Program's Settings dialog, Tooling, Machine, Measure, the springback calibration wizard, the photo measurement, the plan search and the hardware insights (`text-de-program.js`); Control's connection and status messages, the Expert panels, the feed monitor card, the queue and the run log (`text-de-control.js`); the automatic first setup, the machine tests, the bring-up checklist and the GRBL error, alarm and setting descriptions (`text-de-setup.js`); Design's menus and dialogs, sketch hints, locks and parameters, collision rules, the parts library, imports and exports, the shortcuts and the tour (`text-de-design.js`). About 2,000 rows in five engine modules; `i18n.js` asks them after its own labels, the safety text and the job text.
- The machine's state reads German on the state pills (Idle → Bereit, Run → Läuft, Hold → Halt, Home → Referenzfahrt, Door → Tür offen). A word that means something else in another place keeps both meanings: the element names its place (`data-de="state"`), and the table has the row for that place (`state: Run`), so "Run" on a button is still "Ausführen". The code goes on reading the state itself, never the word on the pill.
- The tables share one format (`text-de-table.js`): a row is the English with its German, with slots for what changes. New slots: a plural s, a comma list, text that may be missing, and a slot that only takes text which has German itself (for rows that are nearly all slots).
- Stays as it is, on purpose: the G-code listing and its comments, the console, part and example names (L bracket, U clip), part names from the CAD model, file formats and units. The 2D drawing sheet stays English too; its preview in the dialog is now exactly the sheet that is downloaded (before, the German interface rewrote the preview only).
- Fixed on the way: Settings headings are upper case by style, not in the text, so the German table finds them. A wire name with its unit ("Ø2 mm Spring steel") gets its German material.
- A safeguard from testing this round: a row that is nearly all slots can also fit German text. The button "$100=66 schreiben" in the "Before starting" dialog fitted the new row for a settings line of the first setup, which wrote it again with a colon, met its own text and wrote it again, without end; the German Electron run caught the frozen page. That row and the general alarm row now only take text that has German, and `i18n.js` no longer meets its own writing as a change of the page.
- Tests: `tests/text-de-tables.test.js` checks every row of every table: it is German, comes out as written through the whole lookup, its English is still what the app's code writes (so a sentence that changes without its German fails), and no row fits German text. `tests/i18n.test.js` runs `i18n.js` on a stand-in page. `tests/web/smoke.test.js` reads Control's state, board settings, bring-up checklist and first setup in German on the simulator. The German Electron run of the L bracket is unchanged and passes.
- Not changed: homing, streaming, the `$` settings and their expected values, alarms and interlocks. Their English text is only read, as the key of the German rows.

## Checks lists hits on the machine (2026-12-23)

- Design › Checks said "No issues found for this machine" while the machine chip showed a collision: Checks, its warning triangle, the footer ("No errors") and the Design tab ("ready") only counted the issues of the drawing. They now also count what the background simulation found: the first hit, or the bend that can't be made, with Focus and a button that opens the geometry helper.
- With an empty list, Checks says when the simulation is still running, did not run, or found close calls. "No issues found for this machine" now means that the part was simulated and clears.
- The machine chip, the tag at a dragged point and the example cards named a bend by its place in the bending order ("bend 3") where the next-step button named its point ("point 1"). All now use the same words with the point: "Bend at point 1 hits the …".
- After a change to the part, the next-step button no longer shows the result of the shape before it.

## The normal job reads German (2026-12-23)

- With the German interface on, the text that changes with the part and the machine stayed English: the next-step button's hint, Design's check and its recommendations, the machine chip, the geometry helper's changes, Program's tiles, notes, warnings, bend list and accuracy, Control's status lines, the homing dialog and the run screen. `i18n.js` translates fixed labels from a table, and these sentences carry numbers and names.
- New engine module `text-de.js` (`WBTextDE`): each of these sentences as a pattern with its numbers, bend points, wire and machine part names kept. `i18n.js` asks it after its own table and the safety text (`safety-de.js`). The built-in machine's part names are German (nozzle holder → Düsenhalter); names from an imported CAD model, part names and file names stay as they are.
- Also German now: the Shapes dialogs (fields, the size line, the coil's step bending and its check on the machine) and the Sketch controls help.
- The geometry helper's card showed its German buttons cut off ("bernehme" for "Übernehmen"): the buttons were squeezed by the sentence beside them, in English by a few pixels too. The buttons now keep their width and the sentence wraps; in German the card may be 420 px wide instead of 340 px.
- Still English: hover help and the "?" bubbles that were not in the table already, the Settings dialog, Program › Measure and the calibration wizard, the Expert panels (console, firmware settings, run log, macros, setup), the first setup, bring-up checklist and machine tests, GRBL's state words (Idle, Alarm) and the G-code listing with its comments.
- `tests/text-de.test.js` takes the sentences from the code that writes them (Design's check on crafted parts, the planner on all 12 examples at two wire sizes, the next step, the geometry helper, the run screen, the shape fields, the help list in `index.html`), so an English sentence that changes without its German fails there. Found by the app critique of 2026-12-22 (C3).

## The top bar no longer overlaps itself (2026-12-23)

- With a long hint in the next-step button ("Fix: Bend at point 1 hits the head / …") the Control tab slid under the button, the button's own label ("FIX", in German "KORRIGIEREN") was squeezed into its hint, and the "unsaved" badge ran out of the name field over Undo. It showed at 1280 px in English and still at 1440 px in German, where the tabs, the label and "nicht gespeichert" are wider.
- The bar now gives way in one place: the hint shortens to "…". The tabs and the label keep their width, the part name gives way to the badge down to its minimum, and the badge stays inside the name field.
- At laptop widths "unsaved" is the dot the styles always meant it to be (a later rule had brought the word back beside the dot). In German the dot comes below 1600 px, and the bar wraps onto two rows below 1180 px instead of 1120 px.
- Tested in the browser version at 1280 and 1440 px in both languages (`tests/web/smoke.test.js`), and by eye from 1024 to 1920 px. Found by the app critique of 2026-12-22 (C3, C19).

## Numbers typed in Settings are saved (2026-12-23)

- A number typed in the Settings dialog (speeds, clearances and surroundings, bend head geometry, drive and step bending values) changed nothing: the plan and the G-code kept the old value and nothing was stored, while the dialog went on showing what was typed. A feed of 1000 mm/min still gave `F4055` on the first wire feed of the L bracket. The same field worked in Program's own Tooling and Machine tabs, which only the Expert interface shows.
- Cause: Settings moves Program's blocks into its dialog, and Program listened for these fields on its side panel only. It now listens on the page (`program.js`), wherever the fields are shown. The switches and lists in Settings were not affected.
- A value typed there before this fix was never stored. After updating, Settings shows the value in use: set it again where needed.
- Tested in the browser version by typing a feed into the dialog (`tests/web/smoke.test.js`). Found by the app critique of 2026-12-22 (C1).

## A frozen app no longer pauses the part (2026-12-23)

- When the app itself froze for more than 4 s (a slow 3D drawing, for example), it took the missing status reports for a board that had stopped answering: a running part was paused with "GRBL stopped answering", and a start in that moment was refused. The board now gets 4 s to answer after the freeze before a part is paused.
- A board that really stops answering still pauses the part after 4 s, also when it goes silent during a freeze or the app keeps freezing.
- Found by a browser test that failed now and then on GitHub.

## Pin lift, head limit and head homing match the v5 machine (2026-12-22)

- `$101` (pin lift) is 230.006 steps/mm instead of 533.333. The old value was for the straight lift. The v5 screw pushes the tilting arm 90 mm from its pivot and the pins sit at 208.69 mm, so Y10 would have lifted the pins about 23 mm. Control › Machine setup shows a board that still has the old value; write the settings again there.
- The head turns at most ±180° (was ±200°): that is what the v5 cables allow. A saved larger limit is reduced when it is read, and Start refuses a G-code file that goes further.
- Homing looks for the head's screw in 1° steps (was 4°) once it is within 15° of where the target should be, and all the way when the position is unknown. On v5 the screw sits 111.8 mm from the head's axis, so the sensor sees it over fewer degrees than on the v4 pulley. Homing with an unknown head position takes longer.
- The simulator has the new `$101` and a head target 5° wide.
- Machine tests › Steps/mm says to measure the pin lift at a pin.

## Dimension formulas work again (2026-12-22)

- Design › Dimensions refused every formula with a parameter (`W/2`, `W*2 + 5`) with "Use a number or a parameter formula like W/2": they were run as code, which the page's security policy blocks. Design now reads the formula itself (`WBDesignCore.evalExpr`: `+ - * /`, brackets, numbers and parameter names).
- A formula that is refused no longer stays on the lock: the lock keeps its last value.
- Found by the audit of 2026-12-22. The unit tests missed it because Node has no such policy; `tests/web/smoke.test.js` now types a formula in the page.

## Machine tests on Y, Z and A need a homed machine (2026-12-23)

- Machine tests › Steps/mm, Backlash and Speed check each move against the travel, but they did so on a machine that was only unlocked too. Before homing the board counts from wherever each axis stood at power-on, so the check passed on a made-up position: with the disc standing at 150° and reported as 0°, the 90° steps test would have run it to 240°. Now a test move on Y, Z or A is refused until the machine is homed, with the reason. The feed (X) test is unchanged: the feed has no end and no home.
- The bring-up checklist already homes ("First setup") before "Machine tests". The homing repeatability test homes by itself, as before.
- The decision is `WBOperator.testMoveRefusal` (`operator-core.js`): a homed machine first, then the travel check (`testMoveRoom`, unchanged). Tested on the simulator, unlocked and not homed (`tests/electron/machine-tests.test.js`). Found by the audit of 2026-12-22 (M1).

## A resume program is refused once the machine moved (2026-12-21)

- A resume program plans its way to the bend (pins down, head, disc, pins up) from where the machine stands when "Load the resume program" is pressed. A jog after that left its targets right but the order of those moves decided for another position. Start, the "Before starting" list, a batch and the queue now refuse it when Y, Z or A moved more than 0.05 since it was made ("The machine moved since the resume program was made (Z 12.50° → 40.00)… Make the resume program again"). X (the wire) may move. The decision is `WBPreflight.resumeMoved` (`preflight-core.js`).
- Found by the review of 2026-12-21 (N7).

## A restart of the Rabbit GRBL board is seen (2026-12-23)

- The sender took a line starting with "Grbl" as the board's welcome line, and only then dropped the lines it still counted as in the board, failed their callers and read the board again. The Rabbit GRBL source (v1.6.2) prints "Rabbit GRBL v1.6.2 Build 20260322" instead. A restart the app did not ask for (the console's reset button, a brown-out, a USB glitch that restarts the ESP32) therefore went unseen: the app kept counting lines the board had forgotten and credited the next answers to them. Now both welcome lines count (`WBGrblSender.isWelcome`). After a welcome line the sender also asks for the settings (`$$`) when it has none yet: a board that was still starting when the app first asked lost that question. Stop and the E-stop path were not affected: they clear the lines themselves.
- The first setup and the setup wizard looked for "rabbit" or "esp" in the version line and warned otherwise. Rabbit GRBL answers `$I` with `[VER:1.1h.20260322]`, so they would have warned on the right board. Now the settings the board lists decide: with the homing order settings (`$50`–`$55`) it is Rabbit GRBL or a Grbl_Esp32 build, without them it is not (`WBMachineSettings.hasHomingOrder`). No setting value and nothing the setup writes changed.
- The simulator has a Rabbit mode (`grblsim.js`, option `rabbit`) with what the source says differs from stock GRBL 1.1: the welcome line, `$I` (`[VER:1.1h.20260322]`, `[OPT:MPH]`, no buffer sizes), a 256-byte receive buffer, `$H` seeking 1.1 × the max travel and leaving Y, Z and A at the pull-off (+2). Control › _Try the simulator_ still answers like stock GRBL; the tests switch the mode on. `G4 P` is not part of it: the source and the firmware's wiki disagree on seconds or milliseconds, and only the board can tell.
- The simulator also locked itself in alarm a second time when it said its welcome line, 250 ms after it started. An Unlock (`$X`) that arrived in those 250 ms was answered `ok` and then undone, so Control stayed in Alarm. A person hardly clicks that fast, but the tests do: the Electron test "closing the page stops a jog and homing" failed that way once on GitHub. The simulator now locks once, when it starts.
- Tested on the simulator in Rabbit mode: a restart mid-part stops the part and fails every waiting line (`tests/grbl-sender.test.js`), and Control sees the restart, homes and knows the firmware (`tests/electron/rabbit-board.test.js`). Found by the audit of 2026-12-22 (R1, R3, R4).

## Queue warning and page policy (2026-12-22)

- When the storage is full, Control now says "Storage is full: the queue was not saved". The message was there but could never show.
- The page's security policy no longer allows scripts written into the page itself (`'unsafe-inline'` for scripts is gone; the page never used one).
- G-code files and the printed setup sheet say "Wire Bender" instead of "Wire Bender v2". Only that comment line changed in the golden files.
- The installer workflow had never run and failed on its first try: electron-builder wanted to publish a release and found no token. It only builds now, and the installers are attached to the run.
- Found by the audit of 2026-12-22.

## Screen readers find the workspaces and the bend buttons (2026-12-21)

- The app's name is now the page's level-one heading, each workspace (Design, Program, Control) is the page's main landmark while it is shown, with a hidden level-two heading, and the progress bar sits in the page header. Program's bend buttons under the playback bar are named by the text they show ("Bend 3 · 90°"), so voice control can click them by what is on screen. axe-core finds no violations on the three workspaces at 1440×900 (it reported 7 before).
- Found by the review of 2026-12-21 (N10).

## Quick jog clicks stop at the end of the travel (2026-12-23)

- A homed Y, Z or A jog measured its room from the position GRBL last reported. GRBL queues jogs and that report lags, so quick clicks, or a held arrow key's presses, each got the full room: four clicks of 100° on the disc at 0° sent 400° on a ±155° axis. Soft limits are off on this machine, so nothing else stopped it. Now the jogs already sent count: the room is measured from every place the axis can come to rest (where it was reported, where each queued jog ends, and between them, because a cancel stops it on the way). Quick clicks still add up, to the end of the travel and no further.
- Not changed: the feed (X) and an axis that is not homed have no known travel, so each click there still moves the chosen step, 100 mm, 5 mm, 45° or 90° at most (X, Y, Z, A).
- The decisions are `WBOperator.jogRoom`, `jogSent`, `jogAnswered` and `jogSettled` (`operator-core.js`); `control.js` keeps the sent jogs per axis until a status report shows the machine at rest. Tested on the simulator with four quick clicks (`tests/electron/home-position.test.js`). Found by the audit of 2026-12-22 (J1).

## Streaming never overfills the board's buffer (2026-12-22)

- Setup › Receive buffer takes up to 4096 bytes, and the app streamed with that number whatever the board had. An overfilled buffer drops characters, and what is left of a line can still read as another move. Streaming now uses the smaller of Setup's number and what the board reports (`[OPT:]`), and 127 bytes until it has reported. The console says when Setup's number is not used.
- Tested on the GRBL simulator: 80 moves with 4096 set lose no byte (`tests/grbl-sender.test.js`). Found by the audit of 2026-12-21 (S8).

## A damaged saved queue no longer breaks Control (2026-12-21)

- The job queue (`wirecam.queue`) was read as stored. An entry without its details (from an older version or a hand-edited settings file) threw when it was drawn or started. It is now read through `WBQueue.cleanQueue`: entries without G-code are dropped, quantities are kept within 1 to 999, a missing id, name or details are filled in, and a bad wire size or length is left out.
- Found by the review of 2026-12-21 (N9).

## No silent failures when saving (2026-12-21)

- When the browser storage was full or blocked, the run log, the recovery record and the machine records the next start relies on (the home position, the last disc and head angle, the bend zero) were dropped without a word. Control's log now says so: "Could not save wirecam.g54 (storage full or blocked): the next start may use an older record", once per record, and "Run log not saved … Export it as CSV to keep it". `WBU.LS.set` returns false on a failed write and reports it in the developer console. The last empty `catch` blocks (Control, the feed monitor, machine tests, the language setting, the desktop shell) now say why they carry on, and the lint baseline has no `no-empty` entries left.
- Found by the review of 2026-12-21 (N8).

## Safety text in German (2026-12-21)

- In the German interface the text an operator reads at the machine stayed English: the "Before starting" items and the boxes ticked there, the reasons a start or resume is refused ("Start refused: …", "Interlock: …"), the program's prompts on the run screen (M0), the alarm explanations, and the dialogs before going on without a refused line or saving unsafe G-code. They are now German, whole sentence by whole sentence with their numbers and the wire material (new engine module `safety-de.js`, used by `i18n.js`). A sentence it does not know stays English. `tests/safety-de.test.js` builds every such sentence from the code that writes it, so a change to the English that the German no longer matches fails a test.
- Found by the review of 2026-12-21 (N6).

## G28 and G30 obey the interlock (2026-12-22)

- `G28` or `G30` typed in the console without axis letters moves every axis to a stored position, but the app did not count it as a move: it went out with the E-stop pressed, a driver alarm or the lid open. It is now refused like any other move, and the saved Z and A positions are marked as moving first. `G28.1` and `G30.1` only store a position and still pass.
- Tested against the GRBL simulator (`tests/grbl-sender.test.js`). Found by the audit of 2026-12-21 (S12).

## Bring-up checks for an ESP32 board (2026-12-21)

- Rabbit GRBL is built on Grbl_Esp32. The bring-up checklist now asks two more things: that connecting again does not restart the board ("Board talks"), and that the machine position of Y, Z and A right after homing repeats ("First setup"). Its help says what a larger receive buffer and a reset on connect mean. Both are on the "Not yet verified" list below.
- Found by the review of 2026-12-21 (N11).

## G-code from a plan with problems is marked and asks first (2026-12-21)

- Program's Download (the G-code tab and the ⋯ menu) saved the G-code of a plan with errors or collisions without a word, and the file's header listed collisions but not errors. Such a file now starts with "; NOT SAFE TO RUN: the simulation found …" and one "; ERROR:" line per error (up to 8), and Download first asks "Download G-code that is not safe to run?" (Download anyway / Cancel). Send to Control already asked, and Queue already refused such a plan. A clean plan's G-code is unchanged (golden files the same). `±` in G-code comments is now written `+/-` (was `?`).
- Found by the review of 2026-12-21 (N5).

## Machine tests check what they wrote, and their question can be clicked (2026-12-22)

- Control › Machine tests said "Settings written." without reading GRBL's answers. Each setting is now sent on its own, a refused one is named, and the board is read back (`$$`): "Settings not written. $101=538.72 was refused; the board has 533.333." The measurement stays in its field, so Write can be pressed again. The speed test stops when the board refuses the test speed; before, the axis ran at the old speed and the step passed. The decision is `WBMachineSettings.writeProblems`.
- The question "Write these settings to the board?" opened behind the Machine tests window, so its buttons could not be clicked. `WBAsk` now opens above every other dialog.
- Found by the audit of 2026-12-22 (S14). Tested on the GRBL simulator (`tests/electron/machine-tests.test.js`), not on the real board.

## A running part keeps its plan (2026-12-21)

- Changing the part in Design or a setting in Program while a part was running made Program plan again. Control then no longer recognised the running program as Program's plan, and silently turned off the off-plan hold (the check that the reported position matches the simulated move), the live view and the bend counter, and the resume program. Program now keeps the plan the part was sent from while it runs, is paused or is stopping, and says "A part is running: the change is simulated when it ends". The change is planned as soon as the part ends. Control follows the plan it loaded (`job.plan`), not the G-code text.
- Found by the review of 2026-12-21 (N2).

## The machine limits can only be tightened (2026-12-21)

- Program › Settings and a setup backup could set the disc travel, the head rotation limit and the pin lift travel to any number (a disc travel of ±400°, say), and the planner, the jogs and the machine tests then used it. Soft and hard limits are off on this machine, so these numbers are its only travel bounds. They are now capped at the hardware: disc ±155°, head ±200° (the cable sweep), pin lift 10 mm, and the clearance margin can't go below 0. Smaller values still work; a larger one is set to the cap with a note. A head with more travel is a code change (`HW_TRAVEL` in `sim.js`). Plans with the default profile are unchanged (golden files the same).
- Found by the review of 2026-12-21 (N4).

## After GRBL refuses a line, Resume asks first (2026-12-21)

- When GRBL refuses a line of a running part (an `error:`), the part is still held, but Resume no longer carries on silently without that line. The run screen, the safety bar and the Pause button first ask "Resume without the refused line?" and name it: a skipped line can be the one that lowers the pins before the head turns. "Resume without it" carries on and logs the confirmation; "Keep paused" leaves it held; Stop ends the part as before. A cycle start from the feed monitor's button or the console is refused until it is confirmed. Check mode (`$C`) is not affected. The decision is `WBGrblSender.refusedReason` (`grbl-sender.js`).
- Found by the review of 2026-12-21 (N3).

## Control starts only simulated programs, inside the travel (2026-12-21)

- A program starts only when Program simulated it: the plan open in Program, a resume program made from it, or a test the app writes itself (springback wizard, rod test). A G-code file opened or dropped in Control, a queued part that is not the plan open in Program, and a plan changed since its G-code was sent are shown but refused at Start, from the "Before starting" dialog, a batch and the queue alike ("this program was not simulated. Send it from Program"). Before, the dialog only warned.
- Every program is also read before Start: a Y, Z or A target outside the travel (pin lift 0 to the profile's lift, the disc's ±travel, the head's ± cable sweep) blocks it, and so do moves the text can't be checked for (G91 or G92 on Y, Z or A, arcs, G10, G28, G30, G53, `$` commands). Soft and hard limits are off on this machine, so this check and the planner are the only bounds. The decisions are `WBPreflight.travelProblems` and `programReason` (`preflight-core.js`).
- A queue of different parts now needs each part opened in Design and sent from Program before it runs: the queue keeps the G-code from when it was queued, and nothing simulated it with the current settings.
- Found by the review of 2026-12-21 (N1).

## Closing the app stops a jog and homing (2026-12-22)

- Closing the window or reloading sent a feed hold only while a program ran, so a jog or homing carried on with nothing watching it. Now a jog or any other move is held or cancelled, and homing is reset (GRBL can't hold a homing cycle), before the connection closes. A program still asks first and is held.
- The decision is `WBOperator.closingStop` (`operator-core.js`). Tested on the simulator by closing the page during a jog and during `$H` (`tests/electron/run-safety.test.js`). Found by the audit of 2026-12-21 (S15).

## Electron 45 (2026-12-21)

- The desktop app runs on Electron 45 (was 35, out of support since September 2025, so no more security fixes). Nothing changes on screen. Node.js 22.12 or later is needed to work on the app, and `npm install` no longer downloads the Electron binary: it is fetched the first time the app or the Electron tests start (`npx install-electron --no` fetches it ahead of time).

## Homing texts no longer name the old head pulley (2026-12-22)

- Machine setup, the automatic first setup and `homing.js` still said the head's home target is a screw head on the 72T pulley. The v5 head turns on a rotary stage and has no pulley. They now say "the screw head that turns with the head". Nothing about the homing moves changed. Where the v5 target sits and how wide its trigger zone is has to come from the machine (see "Not yet verified").
- Found by the audit of 2026-12-22 (S7).

## Machine tests and Go to zero stay inside the travel (2026-12-21)

- Machine tests › Steps/mm, Speed and Backlash check each move against the travel in work coordinates before they send it: pin lift 0 to the profile's lift, disc within its travel, head within the cable sweep (`rotLimit`). A move that would leave it is refused with the reason. The head (A) test turns 180° by default (was 360°, which went past the ±200° cable sweep from anywhere but 0).
- Go to zero needs a homed machine and asks first. It lowers the pins, then turns the head to A0 and the disc to Z0, one move at a time, and never moves the feed (X). It used to send all axes at once.

## After a power loss the part comes out; resume after Stop is checked (2026-12-21)

- After a power loss or a closed app, Control no longer offers a resume program for the unfinished part. The card says to cut the half-made part off, home, trim the wire and make the part again from the start. Homing turns the disc and the head, and with the part still in the machine it could hit it; the old card said to home first while the resume program said never to home with the part in.
- Resume after Stop (run screen › Resume, the machine still homed and the part in it) now takes a safe way to the chosen bend: pins down, then the head, then the disc, then the pins up at the start of that bend. Before, it raised the pins first and turned the disc and the head with the pins up, and none of these moves was simulated. The way is now simulated from where the machine stands against the part made so far (`WBSim.resumeMoves`); when it touches the machine there is no resume program. The G-code says what the check found ("; Way to bend 3 (pins down, head, disc, pins up): clears, closest 1.86 mm").
- Found by the audit of 2026-12-21 (S1).

## The feed monitor restarts itself when it hangs (2026-12-22)

- The Pico firmware (now 1.2) had no watchdog: when its script hung or stopped with an error, the driver alarms, the lid and the buttons stayed unwatched until somebody unplugged it. A watchdog now restarts the Pico after 5 s without a pass of its main loop. The restart drops the USB port, so the app sees the monitor disconnect and holds the run, as when it is unplugged. In service mode (hold button pressed at power-up) there is no watchdog, so an update is not cut off. Copy `firmware/pico/main.py` to the Pico again to get it.
- Found by the audit of 2026-12-22 (F1).

## The real machine needs the feed monitor for a program (2026-12-21)

- Only the feed monitor (Pico) watches the driver alarms, the lid and the hold and start buttons, so a program no longer starts or resumes on the real machine without it: Start, Resume, cycle start and the feed monitor's Continue are refused with "the feed monitor is not connected…", and the "Before starting" check shows it as a blocking item. Jogs, homing and the machine tests still work without it. On the built-in simulator it is a warning only. The decision is `WBFeedCore.monitorMissing` (`feed-core.js`), asked through `WBControl.machine.jobBlock`.
- When the monitor drops out on the real machine, the feed card's way on is now "Jog without it" (jogs and homing only); a program waits for the monitor. On the simulator it stays "Run without it".
- The "Before starting" check warns when the program was not simulated: a file opened in Control, or a plan changed since its G-code was sent.

## Settings are saved without holding up the machine's serial port (2026-12-22)

- The desktop app wrote `settings.json` with a synchronous write and disk flush, up to every 150 ms while a value kept changing (the saved Z and A positions during a move). The same process passes the serial bytes to the board, so a slow disk could hold up the G-code stream and a feed hold. The settings are now written in the background, one write at a time. Quitting still waits for the last write, and also saves what the page stores while it closes. A failed write is tried again with the next change.
- Found by the audit of 2026-12-22 (S10).

## No Start or Resume on a machine that lost its home (2026-12-21)

- A driver alarm forgets the home, but once the alarm cleared (driver power off and on), Resume carried on with that axis's position lost, and a batch then started its next part 2 s later. Now Start, Resume (run screen, safety bar, the cycle start button on the feed monitor) and the feed monitor's Continue are refused while homing is on and the machine is not homed: "the machine is not homed (since connecting, a driver alarm or the E-stop). Home ($H) first". Stop still works. The decision is `WBPreflight.notHomedReason` (`preflight-core.js`); the sender asks it through `env.jobBlock` before a cycle start on a loaded program.
- The pre-flight check now shows the homing item even when the board settings were not read yet (before, "Not homed" was only checked once `$22` had been read). Only `$22=0` turns it into a warning.
- Found by the audit of 2026-12-21 (S2, S9).

## The simulator can home the way stock GRBL does (2026-12-22)

- After `$H` the simulator put Y, Z and A at machine position 0. Stock GRBL 1.1 leaves them at the pull-off less the max travel (Y −10, Z −18, A −18 with this machine's settings), and which of the two the Rabbit board does is not known yet. The simulator has both now (`homeToTravel` in `grblsim.js`; the app's demo keeps 0). A new Electron test runs Control on the stock variant: homing twice, storing the bend zero, a program, the pre-flight check and a jog to the end of the travel. All of them already worked, because they go through the bend zero (G54).
- Found by the audit of 2026-12-22 (S11).

## The bend zero is protected (2026-12-21)

- Every program starts from the bend zero (G54 Y0 Z0 A0) that the first setup stores with the pins straddling the wire and the bend plane level. The Zero buttons on Y, Z and A in the position card, _Zero all axes_ and the default _Zero all_ macro overwrote it with one click, and nothing noticed: every bend after that landed at the wrong angle and plane. They are gone; only the feed (X) keeps its Zero button. Saved macro lists lose the old _Zero all_ (`G10 L20 P0 X0 Y0 Z0 A0`) when they load.
- When the setup stores the zero (Machine setup › _Store G54 zero here_, or the automatic first setup), the app keeps where it sits in machine coordinates (`wirecam.g54`, not in the setup backup: it belongs to that board). The pre-flight check compares it with the work offset the board reports (`WCO`) and blocks Start when Y, Z or A moved by more than 0.01 ("The bend zero (G54) moved since the setup stored it: Z 40.00 instead of −14.20 …"). Without a recorded zero, or before the first `WCO`, it is a warning. `WBPreflight.zeroItem`, `cleanWorkZero`.
- Found by the audit of 2026-12-21 (S3).

## Realtime characters never slip through in a line (2026-12-22)

- GRBL acts on `~` (cycle start), `!` (feed hold), `?` (status) and 0x18 (soft reset) wherever they stand, inside a comment too. A comment that was not closed kept its text in the program line, so a `~` there could resume a held machine past the interlock. A typed console line could carry them as well. These characters are now taken out of every line before it goes out, and Control's log counts the program lines it changed. Typing `~`, `!` or `?` alone in the console still works and still asks the interlock.
- Tested against the GRBL simulator (`tests/grbl-sender.test.js`). Found by the audit of 2026-12-21 (S13).

## Faster collision check and Where next, identical results (2026-12-20)

- The collision check skips whole groups of machine parts at once when none of them can come closer than what it has already found or shorten the next time step. It only skips what the part-by-part check would have skipped too, so every plan, G-code, collision, closest approach and cycle time is bit-for-bit the same as before (golden files untouched; checked at full precision over every example, both test wires, greedy, search, check and quick plans and 144 Where next candidates). Where next and checks run about 1.3 times faster.
- Finished checks (the plans behind Where next, safe ranges and the geometry helper) are remembered for the same part, settings and machine, so Where next shows at once when you come back to a drawing plane or undo. Loading another machine model clears them.
- Planning uses up to 8 workers on computers with more cores (was 6).

## Lint runs on ESLint 10 (2026-12-22)

- ESLint 9 is out of support, so the lint setup moved to ESLint 10. Its three new rules found eight assignments nobody read; they are gone, nothing changes in the app. Working on the app needs Node.js 22.13 now (was 22.12).
- Found by the audit of 2026-12-22.

## Collision check of the first move of a part (2026-12-20)

- The check of a move steps by how far the nearest machine part could come. With no wire out of the nozzle yet, nothing bounded that step and the check jumped straight to the end of the move. A coil's first move feeds the lead-in, turns the disc to the wire and lifts the pins at once, so the pin swept through the wire half way: the 3D view showed the collision while the plan said "Clears". Such a step now moves nothing more than 1 mm, so the planner sees the contact and lifts the pins in a move of their own. The examples' plans do not change.

## Program's 3D view is sharp again when it holds still (2026-12-20)

- Fixed: after a few slow frames (playback or turning the view on slow graphics) Program's 3D view dropped to 1× or 0.75× pixels and stayed blurry for the rest of the session. Now only moving frames are drawn at the lower ratio, and the view is drawn again at full sharpness 0.25 s after it stops, as Design's view already did. Both views share the rule in `view-sharpness.js`.
- The sharpness drops only when the frame rate is low (most frames slower than ~25 a second), and now also climbs back a step at a time while moving once nearly every frame is on time for about 1.5 s. A step up that turns out too slow waits twice as long before the next try, so the view does not flicker between sharp and soft.

## Plain bends follow the pin by the exact geometry (2026-12-20)

- The disc turns about its own axis and the leg turns about the die, so the leg angle is not the disc angle less a constant lost motion. With the constant, the simulation bent a 90° leg of 2 mm wire with the pushing pin ending 1.1 mm inside the wire, and the disc command was about 2.7° too large (5.5° for 4 mm wire; the error grows past 90°, and below about 60° it goes the other way). The planner now finds the disc angle where the pin, on its circle, touches the leg leaving the die tangentially (`legAngle` and `discFor` in `sim-kinematics.js`). Disc commands for the examples: 90° with 2 mm mild steel 94.01° to 91.29°, with 4 mm stainless 94.52° to 89.06°, 45° with 2 mm 48.64° to 49.35°.
- Release goes to the fork centred on the sprung-back leg (both pins equally clear), not to the bend angle. With the exact geometry the old release would have kept the pin pushing.
- Springback learning reads measured bends through the same geometry: the calibration wizard, the parts' measurements, the rod test and the next calibration angles. Stored measurements are disc commands and measured angles, so they need no migration; the fitted springback changes a little when it is fitted again.
- With 4 mm wire the fork is only 1 mm wider than the wire. Now that the pushing pin no longer sinks into the leg, the other pin passes 0.91 mm from the leg as the arm tilts the pins down after a 90° bend. That is under the 1 mm margin, so the 4 mm examples show it as a warning (it was 1.0–1.6 mm before).
- Step bends keep their own contact rule (the pusher on the curve made so far).

## Step bends: the pushing pin stays on the wire (2026-12-20)

- On a coil or a long step-bent curve, the simulation bent the wire with the pushing pin several millimetres away from it. The planner only looked for the curve made so far within 60° of the pin circle and within 3 mm of the bend plane; a coil passes both (it reaches the pin circle at 60–75° and climbs out of the plane with its pitch), so the contact angle fell back to 0 and the disc command missed the contact travel. The pusher now looks for the wire anywhere around the pin circle within the pins' height (disc top to pin top), and takes the first point it would touch. A two-turn Ø 30 coil now keeps the pin within 0.3 mm of the wire on every step (it was up to 7 mm off on 66 of 80). The search starts where the wire comes within the pin's reach, not at the pin centre circle, so a steep coil whose head roll lifts the curve to the top of the pins is still found. Checked over 780 plans (every example and shape, wire 1–5 mm, six bend radii, 270 coils): no plan without errors has a step where the pin misses the wire.
- A curve too small for the pins (a Ø 20 mm coil with the default pins 25 mm from the bend axis) is now an error: "the wire made so far doesn't reach the pins … or make the curve larger". Before, those steps were planned with the pin in the air.

## v5 machine model and tilting pin lift (2026-12-19)

- The built-in machine is now the v5 "SIM lite" model (`machine/wb5.json` + `wb5.mesh.txt`, replacing `wb2`): the 41 visible parts of the v5 CAD (cabinet, side panels, front plate, A stage, head cover, nose, head plate, nozzle block, arm and disc), with nothing hidden inside the cover or cabinet. Collision boxes come from the voxel fill (about 2,000 boxes); the disc, pins and nozzle bushing are still drawn and checked from the profile and the tooling set.
- `tools/build-machine.js` turns a STEP of the visible parts into those two files. Each part's group comes from its name (`head / …`, `lift / …`, `disc / …`, `fixed / …`); Program › Machine's STEP import reads the same names.
- The pin lift tilts the arm about an axis parallel to Y through x −185, z −45 (Program › Machine: _Lift arm pivot X/Z_; pivot X 0 = the old straight lift). Y stays millimetres of travel at the pin centre (x 23.69, 208.69 mm from the pivot). The collision check, the 3D view and Design's machine sketches follow the tilt. With the pins down, a pin behind the disc axis is nearer the pivot and drops less (about 8.5 mm instead of 10), so the closest approach of the examples is now 1–1.9 mm to a pin instead of 2–3 mm.
- Design › _How this machine collides_ reads the v5 nose and head cover deck instead of the v2 cone and bend tower.

## v5 motor swap: A on the 3.0 N·m motor and a 10:1 rotary stage (2026-12-19)

- The v5 head turns on an HRP130 10:1 hollow rotary stage driven by the 3.0 N·m motor, with no belt. The feed now has the 1.2 N·m motor on the same 5:1 gearbox.
- `$103` (A steps per degree) is now **44.444** (1600 × 10 / 360) instead of 177.778 (40:1). Control's setup wizard flags a board that still has the old value, and the first setup writes the new one. The GRBL simulator starts with it too.
- X and A speeds and accelerations stay as they were (`$110` 5000 mm/min, `$113` 9000 °/min, `$120` 200 mm/s², `$123` 720 °/s²): the A motor now runs at a quarter of its old speed for the same head turn, and the feed motor at 4000 mm/min turns about 175 rpm, where the 1.2 N·m motor still gives close to full torque. The planner's cycle times do not change.
- Driver current is unchanged: both motor sizes are rated about 4 A, so every CL57T stays on S1 at 4 A RMS (5.6 A peak). The bring-up checklist and `wiring.md` now say so.
- Machine tests: the A backlash hints name the rotary stage instead of the belt.

## Faster collision check and 3D views (2026-12-18)

- The collision check measures the wire against each machine box and cylinder exactly instead of searching along the segment, skips machine parts that do not move relative to the wire during a move, and reuses more earlier work. Planning with the whole-part search is about 3 times faster; the G-code, collisions, closest approach and cycle time of the example parts are unchanged (golden files untouched). Design's and Program's 3D wire tubes, labels and machine meshes are cheaper to redraw, and the machine's CAD mesh loads after its collision boxes.
- Fixed: the Machine tab read the built-in machine's parts before its mesh had loaded, so it said "Loading the built-in machine…" and logged "built-in machine not loaded".
- Known and harmless: when a part cannot be bent without a collision, the search may now pick a different, equally colliding sequence than before (the closest approach is equal to within 1e-8 mm).

## serialport 13 (2026-12-22)

- The desktop app's native serial port library moved from `serialport` 12 to 13. Its own change log lists no change besides the lowest Node.js version. Opening, 200 lines out and back, a single realtime byte, closing and a missing port behave the same in Electron 45 on Linux with a pseudo terminal in place of the board. It has not talked to the Rabbit board or the Pico yet (see "Not yet verified").
- Found by the audit of 2026-12-22.

## UI hierarchy and workspace polish (2026-12-17)

- Visual hierarchy (v1.4): editable fields use the pale `--field` surface with softer resting borders, read-only status pills use semantic tinted fills, top-bar utility icon buttons use quiet `--hair` borders at rest, and disabled buttons use dashed borders so interactive controls, inputs, and status badges read distinctly at a glance. The Points table keeps its flat borderless cell layout.
- Design: the part name and `unsaved` badge share one composite field; the five parametric shapes expand into the ribbon on wide screens (`>= 1180 px`) without duplicating `Shapes ▾` above `SHAPES ▾`; interior bend-point numbers offset outward from vertex dots with a subtle halo; the `X ━ Y ━ Z ━` HUD legend is color-coded and the viewport hint sits on one line; active View bar buttons use lighter bottom-accent toggles with explicit `aria-label`s.
- Program & Control: Program restores tinted warning cards, formats bend clearances as `3 mm` over `clear`, uses filled Play/Pause icons, caps the camera select width, and compacts the bottom bar; Control fills the full width in a 2-column layout while disconnected with an empty G-code dropzone prompt, demotes `Automatic first setup…` to a full-width secondary outline button, and places the live 4-axis Machine DRO at the top of column 1 when connected.

## New app logo (2026-12-13)

- The app logo is now a black-bordered, off-white square with a "W" in the ARK-ES typeface (Solid Bold, by Eddie Stuart / Stuedio). It is the window and taskbar icon (`build/icon.png`), the Windows installer and shortcut icon (`build/icon.ico`), the macOS app icon, the browser tab icon (`app/icon.svg`) and the mark in the header. The W is drawn as SVG paths; the font file is not in the repo. Source drawing: `build/icon.svg`.

## Faster planning (2026-12-12)

- Planning is faster. Program's plan of the 24 example parts (12 examples, two wires) takes 2.8 s instead of 4.5 s, Find a better plan right after it 2.3 s instead of 7.9 s, and planning the same part again 0.16 s instead of 4.3 s. Each choice the search tries now reuses the bends before the one it changes, and a move that has already been simulated with the same settings is not simulated again (the last 1,500 moves are kept per planning worker). Plans, collision results and G-code are unchanged (bit for bit on all Design examples, four wire setups and every planning mode).
- Fixed: a plan that reused the bends of an earlier, longer part starting the same way carried that part's bend count in its bend records.

## A part changes state only in the allowed order (2026-12-12)

- The loaded program's states (ready, run, paused, stopping, stopped, done) have names, and every change goes through one transition table in `grbl-sender.js`: Start only from ready, stopped or done; Resume only from paused; Stop only from run or paused; and so on. A change the table does not allow is refused and written to the console. One case this closes: pressing Continue on a feed-monitor pause (rod change, jam) after the board had been reset used to set the part back to running and stream the rest of the program; now the part stays stopped.

## Stop closes the part's run log entry (2026-12-12)

- When Stop ended the normal way (the board reports the hold, then the app resets it), the part was marked stopped before the buffers were flushed, so the run log entry stayed open and the console never said "Program stopped.". Only the 3 s fallback, a lost link or a board reset closed it. The part now ends as stopped once, on every path (`grbl-sender.js`, `endStopped`), which also keeps it for the restart after a power loss like the other stop paths do.

## Design's 3D view stays smooth on slow graphics (2026-12-12)

- When Design's 3D view draws fewer than about 25 frames a second while it moves, it draws at 1× pixels (then 0.75×) until the view holds still, as Program already did. A still view is always drawn at full sharpness. On a 2× display with software graphics, a 60-point part with step bends went from 12 to 34 frames a second while turning the view.

## Faster start-up: scripts load in parallel (2026-12-12)

- `index.html` loads its scripts with `defer`. They used to download one at a time, each waiting for the one before it to run and, once Design had started drawing, for a screen update; now they all download at once and still run in the same order before `DOMContentLoaded`. The page is ready about 40 % sooner in the browser version (median 1.09 s → 0.63 s, headless Chromium) and about 10 % sooner in the desktop app (1.08 s → 0.98 s, Electron under Xvfb). `feel.js` and `i18n.js` wait for `DOMContentLoaded` as before.

## Toasts keep clear of the closest-moment check (2026-12-12)

- A toast that was showing when Program's closest-moment check opened (for example "Opened … Undo" from Design) could sit over the check's "Looks right — send" button for up to 7 s. The toast now moves off the check when it opens, like it does for the playback bar.

## The safety bar names what blocks the machine (2026-12-12)

- While the E-stop, a driver alarm, the lid or a silent feed monitor blocks motion, the safety bar over Control and the run screen's header name it in red ("Driver alarm on Z bend"). Before, the bar only said Hold or Alarm, and the reason was in the feed card and a pop-up.
- Meanwhile the bar's Resume and the run screen's Resume are greyed. Resuming was already refused; now the buttons don't offer it. Hold and Stop still work.

## Interlocks stop a jog or homing that just started (2026-12-12)

- A driver alarm, the lid or the feed hold button right after a jog or `$H` was sent now stops it. Before, the app chose how to stop from its last status report (up to 200 ms old). If that still said Idle, it sent nothing, and the jog or homing ran on. The choice is now `WBOperator.interlockStop` in `operator-core.js`. A move sent since the last settled status report counts as started: `$H` gets a soft reset, a jog a jog cancel (0x85), any other move a feed hold.
- Homing that ends while a driver alarm or the E-stop is active is not accepted ("Homing not accepted: …"). The machine stays not homed.
- Commands dropped by a GRBL reset or a lost link now report a failure to whoever waits for them. Before, a reset during `$H` (E-stop, alarm, lid) left homing busy, and Home answered "Homing is already running" until the app restarted.
- Tested on the simulators with the full matrix in `tests/electron/interlocks.test.js`: E-stop, driver alarm and lid during a program, a jog, the homing search and `$H`, before and after the app's status shows the motion.

## Bring-up checklist as a side panel (2026-12-12)

- The bring-up checklist opens as a panel on the right, below the header (at most 480 px wide), instead of a window over the whole page. Control stays in view and usable beside it, including the safety bar with Stop and Hold.
- A list of the nine steps runs down the panel's left side with each step's state; click a step to open it. The current step is open and scrolled into view, and the panel moves on to the next step when one is done.

## Copy and header fixes (2026-12-12)

- The run screen says "The bend is made" for a one-bend part instead of "All 1 bends made".
- Operator prompts show the wire size as "Ø2 mm", like the rest of the app (the G-code comment keeps the ASCII "D2 mm").
- The Next button in the header says "Send the plan to Control" once Program has a current plan that clears, instead of "Check the plan in Program"; it grows to fit its text instead of cutting it off. `WBProgram.planCurrent()` tells whether the shown plan is for the part as it is now.

## Messages out of the way (2026-12-12)

- A toast moves up when it would cover Program's playback bar, Design's Bends bar or an open in-page dialog.
- A message shown as a toast no longer repeats in the status line at the same time; it is still in the status line's history.
- "New machine?" is no longer a toast: with a board that has no saved setup, the Connection card in Control offers _Start setup_ or _Not now_.

## Clearer Design status and tour (2026-12-12)

- The machine chip says "finding safe ranges 56 %" while the safe ranges are worked out, and its tooltip says what they are: how far each length and angle can change before the part hits the machine.
- Dimension labels stay hidden until they are placed next to their point, so an unplaced label no longer shows at the top-left corner of the 3D view.
- Fold-out sections (Sketch controls, Transform tools and the plain ones in Settings and Program) have a chevron that turns when they open.
- The first-run tour card sits below the whole toolbar it describes, not over it, with a pointer from the card to the highlighted button.

## Safer operator controls in Control (2026-12-12)

- A safety bar sits at the top of Control and stays in view while the columns scroll: Stop (filled red when there is something to stop), Hold/Resume, the machine state and the X, Y, Z and A positions. Stop and Hold are at the left end so a side panel on the right never covers them. The old Stop beside the main button moved into the bar.
- Keys: Space holds and Escape stops while the machine moves (a program, homing, MDI); Escape during a jog cancels the jog, as before. When nothing moves the keys keep their usual meaning, and Escape closes the run screen only then (it used to close it mid-run). Arrow keys and Page Up/Down jog only with the new _Keyboard jog_ switch on in the Jog card (off by default, `cfg.keyJog`); the bar shows "Keyboard jog on" while it is.
- Jog buttons are greyed, with the reason under them, in alarm, while a program runs or is paused, and while the app homes. Before homing they stay on: the homing check by eye needs them.
- The alarm box no longer repeats Home and Unlock: the main button does the next step, and Actions keeps both.
- While the app homes, the header pill and the bar say Homing, the main button shows "Homing…" with the current step under it (Y, then each target, backing off, `$H`).
- Run screen: Start shows only while no program runs, Hold/Resume only while one does, Stop is always in its place and filled red when it can stop. Greyed buttons now look greyed (a CSS rule had kept Start green while running). The side panel shows the axis positions.
- Bring-up checklist and the homing error messages: the home sensor gap is now given as 0.3–0.5 mm (the sensors switch within 1 mm), not 1.5 mm.
- The decisions are in `operator-core.js` (`WBOperator`) with Node tests; no protocol code changed: the bar and the keys call the existing feed hold, cycle start, job pause and job stop handlers.

## Bring-up checklist for the first power-on (2026-12-12)

- Control › _Bring-up checklist…_ walks a newly built machine from "nothing powered" to the first real part in nine steps: before power-on (wiring, earth, DIP switches, clear bend zone, E-stop pressed), board talks, safety inputs (E-stop, lid, the four driver alarms, Power ON, buttons), feed monitor (encoder counts, LED), slow mode, first setup, wire sensor (`Pn:P`, `G38.5` tail catch), machine tests, and first bends (calibration bends, an air run and the first L bracket).
- The app ticks what it can see by itself: the connection, firmware and receive buffer; the E-stop, lid and each driver alarm seen both ways; encoder counts; the first setup saved and homing; the wire sensor both ways; steps/mm and homing repeatability from the machine tests; three calibration bends. The rest you tick as Pass, Fail or Skip. Later steps stay locked until the earlier ones are done or skipped; a failed step shows what to check.
- Slow mode sets GRBL's feed override (default 25 %, 10–100 %) and rapid override (25, 50 or 100 %) for the first moves. GRBL does not slow jogs or homing with the overrides. A reset or an alarm puts them back to 100 %: the checklist shows a warning and a message.
- Progress is kept in `wirecam.bringup` (included in the setup backup). _Save report…_ writes a dated Markdown report with every check, the measured values and which "Not yet verified" items the bring-up answered.
- New read-only APIs for it: `WBControl.status()`, `WBFeed.inputs()`, `WBSetup.savedAt()`; `WBControl.applyOverrides()` sends override bytes 0x90–0x97 only. Nothing else in homing, streaming, the interlocks or the `$` settings changed.

## Undo past the first save (2026-12-11)

- Undo back past the first save of a part, then Save, now updates that part in the library. Before, the steps from before the first save had no library id, so saving from there added a second copy. Steps from before opening or starting another part stay separate.

## No note for step bending (2026-12-11)

- Design no longer lists a note (or counts a design issue) when a bend's radius is larger than the machine's, and Program no longer adds a "Step bending: …" line under notes. Program still makes those bends from small steps, the bend details still show "+ N steps", and the G-code is unchanged (including its step-bending comment).
- Tested: `tests/design-core.test.js` (a large radius gives no note; a smaller one still does).

## Simulator closer to Rabbit GRBL (2026-12-11)

- Control › _Try the simulator_ now behaves like the board (Rabbit GRBL follows GRBL 1.1) in eight places: with homing on it starts locked in Alarm until Home or Unlock; a reset during homing gives ALARM:6; G38.5 with no wire at the inlet sensor gives ALARM:4; homing leaves X (the wire fed) where it was; a reset puts the G-code modes back to G0, F0 and G90; `$H`, `$C`, `$$`, `$I` and `$#` are refused while the machine moves; lines wait in a 128-byte receive buffer while the board is busy, and bytes sent past it are lost; comments may contain letters and numbers. With homing on it already reports Alarm before its start-up banner (it said Idle for a moment, so a quick Home skipped the unlock), and a jog while locked is error:8 as on the board.
- So the Run screen now shows _Alarm_ right after connecting to the simulator, as it will on the board, until the machine is homed.

## Crash catcher and Save diagnostics (2026-12-11)

- An error the app does not handle (a script error or a failed promise) no longer goes unnoticed: a message says something went wrong, with a _Save report_ button. The last 30 errors are kept (`wirecam.errors`), so they survive a reload.
- File › _Save diagnostics…_ (the File button and the desktop File menu) saves one JSON file with the app version, the errors, crashes, the GRBL connection state, `$$` settings, the last 300 console lines and all settings. The parts library is not included.
- Desktop app: when the window's page process crashes, the crash is written to `data/logs/crash.log` (kept under 256 KB) and a dialog offers _Reload_ or _Close_. The feed hold and port closing on a crash are unchanged. Dead helper processes (GPU and others) and a window that stops responding are logged too.
- Tested: `tests/diag.test.js` and `tests/electron/diagnostics.test.js` (an uncaught error, Save report, then a forced page crash, reload and the crash in the report).

## German interface: tested end to end, English kept as the key (2026-12-11)

- German mode keeps the English text of everything it translates on the element (`data-en`), so code can find a section or a heading without reading the German. Settings and File › Export… use it; the snapshot Design took at load (which missed headings drawn later) is gone. Text marked `translate="no"` is never touched.
- New `tests/electron/german.test.js`: in German, opens the L bracket from Examples, checks File › Export… and that every Settings section has its panels, connects the simulator, homes, sends the plan and runs it to the end with no errors.
- Rule for new code (CLAUDE.md): never read on-screen text for logic.

## Design logic in its own files, with tests (2026-12-11)

- No change in behaviour. `app/design.js` (10,749 lines) is split: the part logic moved to `design-core.js` (part and machine records, the live check under the view, bend arcs, parameter expressions, dimension locks), the parametric shapes to `design-shapes.js`, and the setup backup checks to `setup-backup.js`. These run in Node, so they are tested without the page; `design.js` keeps the interface (9,705 lines).
- The moved code is unchanged apart from taking the part and machine as arguments instead of reading them from the page.
- Tested: new `tests/design-core.test.js` (12 tests: records, tangents and straights, every check message and its fix, bend arcs, expressions refusing code, locks, every shape), the existing suites, and every shape opened and applied in the desktop app.

## Installer signing, ready for certificates (2026-12-11)

- The installer build (`.github/workflows/build.yml`) signs the Mac app (and notarizes it) and the Windows installer as soon as the certificate secrets are added, and builds unsigned as before when they are not. Windows can use Azure Artifact Signing or a `.pfx` file. A new step writes each build's signature to the run summary. Which secrets, and where to get the certificates: `docs/signing.md`.
- Tested: workflow checked with actionlint, the signing choice dry-run for every case, and electron-builder accepts the Azure options. Not tried with a real certificate.

## STEP export of the wire part (2026-12-11)

- Design › Library › Export has a **STEP solid** button (and File › Export… lists it). It saves the wire as an exact solid for a CAD assembly: a cylinder per straight, a torus per bend and a flat cap at each end, in millimetres (AP214). STL stays for 3D printing and renders.
- Parts that cannot be a solid are refused with the reason: a bend radius of half the wire diameter or less (including sharp corners), bends that overlap on a short straight, or a point that turns the wire straight back.
- Tested: `tests/stepexport.test.js` exports every example and reads it back with the app's own STEP import (same points, radii and diameter) and with OpenCascade (one closed body, volume within 0.2 %).

## LRA import with decimal commas (2026-12-11)

- An LRA table with semicolons between the columns reads a comma as the decimal mark (`40,5;0;90`), the same rule as CSV import. Rows with commas between the columns read as before.

## Audit bug fixes, part 4 (2026-12-11)

- Machine import: plates thinner than the collision grid (about 1 mm) no longer drop out of an imported machine's collision boxes. The fill now looks along all three axes.
- Program: one plan that runs 20 s without progress replaces only its background worker. Before, it switched all background planning off until the app restarted; now that takes three stalls in a row.
- Library: two part IDs that clean to the same file name (`hook a` and `hook_a`, or long IDs that share their first 80 characters) keep two files instead of overwriting each other.
- Design, geometry helper: a value typed under "Or set your own" can be applied only after it has been simulated. Before, Apply could take it with the previous suggestion's result.
- Design: splitting a part saves each piece with its own length, bends and errors, not the whole part's.

## Planner fixes from the audit (2026-12-11)

- A plan set to start from the first point no longer comes back reversed when a proven sequence for the same shape started from the last point.
- Feed rates of 0 or below in a saved profile fall back to the defaults, so the G-code never contains `F0`.
- A move that needs more than 40,000 collision samples now gets a warning that its end was not checked. Before, the check stopped there without saying so.
- G-code writes `Z0` instead of `Z-0` (44 golden files change only in that). The "(pins are down)" comment is only written when the pins are down, a tail move that is not a feed is no longer called "Tail feed", and the note for a reversed plan no longer claims the other direction would collide.

## Faster collision check (2026-12-11)

- Simulating a part, and the background part checks in Design, run about 2 to 3 times faster on large parts. The collision check in `sim.js` no longer creates new objects at every time step; collisions, clearances, G-code and cycle times for a given bend sequence are unchanged. The whole-part search still has a fixed time budget, so within it, it can now try more sequences than before.

## Feed monitor firmware 1.1: Ctrl-C no longer stops it (2026-12-11)

- `firmware/pico/main.py`: a Ctrl-C byte (0x03) on the USB port used to end the script and leave the driver alarms, the lid and the buttons unwatched. It is now ignored while the monitor runs. To stop the script for an update (Thonny, mpremote), hold the feed hold button while plugging the Pico in. The serial protocol is unchanged.

## Browser version for design and simulation (2026-12-11)

- `npm run web` serves `app/` at `http://localhost:8137` (`web/serve.js`, no dependencies), so the app opens in a browser tab. Design, Program and the GRBL and Pico simulators work as in the desktop app.
- The browser version does not control the machine. `app/webhost.js` stands in for the Electron preload and has no serial, so in Control the "USB serial" choice is greyed out, "Connect to the bender" and the USB help are hidden, and the feed monitor uses the Pico simulator. A note says to use the desktop app at the bender. The saved connection choice is not changed.
- In the browser, settings stay in the browser's storage, the parts library is kept in IndexedDB, saving a file downloads it, Ctrl/Cmd+S saves the part (there is no native File menu), and "Open data folder" is hidden. _Export the whole setup_ / _Import a setup_ move everything between the browser and the desktop app.
- Desktop app: no change in behaviour. The `app://` handler now reads files through `desktop/static.js`, shared with the web server.
- Tested: `tests/web-server.test.js` (files, types, nothing outside `app/`), `tests/web/smoke.test.js` in Chromium (simulator-only Control, library survives a reload, download, and the full L bracket run on the simulator), and the Electron tests.

## Audit bug fixes, part 3 (2026-12-11)

- Saving: when a file cannot be written (full disk, read-only folder) the app says so. Before, nothing happened and no message appeared.
- Design: keyboard shortcuts (Delete, arrows, Ctrl+Z, tool keys) are ignored while a dialog or Settings is open, so they no longer edit the part behind it.
- CSV and XYZ import: a table with semicolons between the columns reads the comma as the decimal mark (`10,5;20,0;0`).
- Storage: settings and part files are flushed to disk before they replace the old file, so a power cut cannot leave an empty file.

## Audit bug fixes, part 2 (2026-12-11)

- Design: bend corrections follow their point. Inserting, deleting or reversing points used to leave the corrections on the old point numbers, so they landed on the wrong bends; a correction whose point is deleted is dropped. Undo restores them with the part.
- Program › Measure: typed angles are dropped when the points change or another part is opened. Calibrate followed by Apply no longer counts the same measurements twice. An angle 30° or more away from the drawing is refused as a typo (before, the resulting correction was silently discarded together with the existing one).
- German interface: Settings shows the Machine limits, Motion and Material sections again (they were found by their English headings), and the run-screen prompt no longer pulls the focus back to Resume on every refresh.

## Audit safety fixes (2026-12-11)

- Every move obeys the interlock. Go to zero, console G-code, the machine tests, the feed-wheel calibration and the setup jogs are refused while the E-stop is pressed, a driver alarm is active, the lid is open or the feed monitor is silent. Before, only Start, Home, Jog and Resume checked. Reports, settings and offsets (`G92`, `G10`) still go out.
- Feed monitor link lost (cable pulled, Pico reset): the machine is held and nothing may move until the monitor is reconnected or the operator presses "Run without it" in the feed card. Before, the run went on unwatched.
- Reloading the page during a run (language change, setup import) and choosing "Hold and close" now sends the feed hold: the Electron shell sends it before it closes the ports.
- A program without `M30`/`M2` stays a running job until a status report shows the machine idle, so Stop, Pause and the hold on closing keep working while the last moves run. Programs written by the app end in `M30` and already waited.
- Batch: the 2 s auto-start only starts the program the batch was counting. A file dropped or sent in that gap is left for the operator to start.
- Pre-flight: Start checks the list again at the moment it is pressed.
- A resume program skips the rod-joint check, which could feed scrap and ask to cut off the half-made part.
- First setup: the homing step clears the homed flag first, so a refused homing cannot pass as "Homed".
- Machine tests: one move at a time; the pin-lift test stays inside 0 to `$131`; the Z steps test (now 90° by default) and the Z speed test (now ±120°) stay inside the ±155° disc travel; after a `$100`–`$103` correction is written the measurement is cleared; a speed test that is left half-way puts the old `$110`–`$113` back as soon as the bender is connected and idle (the pending value is kept in `wirecam.mtest.rate`); homing readings are kept as numbers.
- Resume and cycle start no longer log success when the interlock refused them. The feed-wheel calibration stops when the connection is lost.
- Tested on the simulators: `tests/electron/run-safety.test.js` (third test) covers the interlock on moves, the lost feed monitor and the wait for idle.

## Audit bug fixes (2026-12-11)

- Dialogs: Enter on a focused Cancel button now cancels. It used to confirm the question (`WBAsk`).
- Program: Send to Control, Queue, Download and Copy refuse while a new simulation is due or running, so the previous part's G-code cannot leave Program as the current plan.
- Program: the springback and rod-test prompts no longer break on a material with brackets ("Annealed steel (tie wire)"), test angles past the disc travel are dropped, and the "Tower decks 10 mm lower" what-if is now simulated on the changed model.
- Design: opening an example starts a new part (Save no longer overwrites the library part that was open, and its bend corrections are not carried over). Alt turns the sketch guides off while drawing. STL export asks for a second point.
- German interface: the material lists keep their English values, so the springback presets are still found.
- Decimal comma: list and text fields (jog steps, test angles, tags, part name) are left alone.
- Imports: a cut-off STEP file and an SVG path with a number after `Z` fail cleanly (both used to hang). SVG arc flags without separators, DXF files with blank lines after `EOF`, and DXF polyline fillets on a mirrored plane now import.
- Drawing: the bend table says how many bends did not fit. Photo measuring starts over when the sheet size changes.
- Storage: a damaged `settings.json` is kept as `settings.json.bad-<time>` before it is replaced. Dropped `.ngc`, `.g` and `.cnc` files open as G-code.

## Visual Style Rules v1.3: shop-floor contrast, Geist, motion (2026-12-11)

- Palette: page `#F1ECE1`, darker panels `#E6DFCF` (top bar, ribbon, side panels), pale paper `#FCFAF5` for inputs, cards, menus and dialogs. Stronger muted text `#3F3A32` and rules `#6E6658`; soft hairlines `#BDB39E` (`--hair`) between rows, tables and sections. Status chips, the Design machine chip and warning rows get filled tints (`--ok-tint`, `--warn-tint`, `--err-tint`); primary buttons are filled black. Dark mode is warm charcoal (`#0D0C0A`, panels `#181613`, viewport `#1A1814`) instead of pure black and neutral grey.
- Fonts: Geist and Geist Mono (SIL OFL 1.1, `app/vendor/fonts/OFL-Geist.txt`) replace IBM Plex, with real 400–700 weights. Before this, the bundled Plex 500 and 600 pointed at the 400 file (synthesised bold), and Macs showed Helvetica Neue.
- Motion: tokens `--m-fast` 90 ms, `--m` 160 ms, `--m-slow` 240 ms with one easing. Workspaces fade in, the step underline glides, buttons sink 1 px when pressed, menus unroll, dialogs rise in, `<details>` sections open to their height, status colours crossfade, toasts rise in, and the Design wire traces itself once when a different part is opened. The Control progress bars (`#rBar`, `#jBar`) scale instead of changing width, so updates skip page layout.
- While a program runs (`body.running`), all of this is off; only progress bars and busy spinners move. Reduce motion (system or Settings) turns it all off.

## Faster Program and planner, part 2 (2026-12-11)

Measured like the entry below (software rendering, medians of 4 launches), main → this change:

- Program at rest: the target's glow sweeps twice after the target appears or you use the view (click, drag, wheel, key), then rests with the glow past the tip until the view is used again. A still Program view no longer redraws the whole machine 20 times a second: idle CPU about 97 → 2, and switching from Program to Control fell from about 0.9 s to 0.03 s (the switch used to wait for queued Program frames).
- First visit to Program: about 0.69 s → 0.38 s. The machine's shapes and edge lines are made once and reused by every later plan, and the shaders the machine, target and cues need are compiled while the app is idle after launch.
- Planner: the segment distance search is written out once for boxes and once for cylinders. 12 examples: greedy 0.47 → 0.34 s, quick 0.33 → 0.25 s, whole-part search 8.0 → 5.3 s. Results are bit-identical (golden tests, plus 350 random parts compared against the previous planner).
- Launch time is unchanged (about 2 s here); most of what is left is Electron itself and compiling Design's first shaders.

## Faster start, planner and workspace switches (2026-12-11)

Measured on the Linux test machine with software rendering (no GPU), medians of 4 to 5 launches, before → after:

- Start to first drawn frame: about 4.0 s → 1.8 s. Program's 3D view is created when it is first needed (pointing at Program or Next, or once the app has been idle a few seconds after launch) instead of at launch. Both 3D views bake their studio lighting from a 64 px source instead of 256 px (the wire and machine look the same; a pixel comparison found differences of at most 13/255 on edge highlights). The desktop app keeps V8's compiled scripts between launches.
- Planner: about 46 % less time for the same plans (the 12 examples: greedy 0.70 s → 0.37 s, whole-part search 12.6 s → 7.0 s). The collision check now works on flat number arrays and computes each sine, cosine and wire speed once per move instead of per sample; G-code, collisions, closest approach, cycle times and the per-move readouts are bit-identical (golden tests, plus 380 random parts compared against the old planner).
- Back to Design from Program or Control: about 0.4 s → under 0.1 s. Both 3D views keep their compiled shaders for the session; three.js used to throw a shader away whenever the last part using it was rebuilt and compile it again on the next draw. Idle CPU use with Design open also fell by about a third (software rendering).
- First Program visit: about 0.68 s → 0.55 s.
- The getting-started tour's ring follows its target once a workspace has finished sliding in, and the active-step underline jumps (instead of gliding) when the window or the step labels change size. Both used to be left a few pixels off when the app started quickly.

## Lighter 3D views, framing and File menu (2026-12-11)

- The Design 3D view draws every frame only while the view moves, something animates, or you are using the mouse or keyboard; a still view refreshes about four times a second. Idle GPU use with Design open fell from about 70 % to about 12 % of a core (software rendering, no GPU).
- Program's target pulse draws at most about 20 frames a second and stays still with reduced motion. Program's renderer no longer keeps its drawing buffer (the setup sheet picture is taken right after a draw).
- Fitting the Design view keeps the part above the Bends bar and the floating View toolbar, so the starter part no longer runs under them when the app opens.
- Program's standard views and the run screen frame the bend head and the finished part instead of the whole cabinet.
- The run screen gives the run time in the same m:ss form as Program (it used to round 11 s up to "about 1 min"), and the status line sits above the Start/Hold/Stop bar instead of on the feed buttons.
- At widths up to 1360 px the header shows only the brand mark and marks unsaved changes with a dot, so the part name and Undo no longer overlap.
- The desktop File menu has New Part (Ctrl/Cmd+N), Open from the Library (Ctrl/Cmd+O), Import a File (Ctrl/Cmd+I), Save Part (Ctrl/Cmd+S), Save as a Copy (Ctrl/Cmd+Shift+S), Export (Ctrl/Cmd+E), Export G-code (Ctrl/Cmd+G, opens Program's G-code tab) and the setup export and import. Installed builds leave Reload, Force Reload and DevTools out of the View menu.
- The run screen shows a **Before you start** card while something blocks Start (the pre-flight's blocking items: not connected, GRBL not idle, interlock, not homed, plan errors or collisions). It offers the next step as a button: _Connect to the bender_ or _Try the simulator_ when offline, _Home_ when homing is needed (through the usual head check). Start is dimmed and the state pill reads _Not ready_ until the card clears.

## Homing for the CAD v3 point targets (2026-12-11)

- Y, Z and A now home on one screw head each instead of a half-travel sensor strip: Y on an M6 head on the Igus nut block (M8 sensor), Z on an M3 head in the disc rim (radial M5 sensor), A on an M5 head on the 72T pulley at r45 (M8 sensor), all with a 1.5 mm gap.
- The Home button runs a bounded search before `$H` (`app/homing.js`, `WBHoming`). It lowers the pins in 0.25 mm steps until the Y sensor fires (up to 14 mm). The sensor switches about 0.5 mm above the hard stop at Y0, so a step can't reach the stop. Then it turns Z (2° steps) and A (4° steps) toward their target from the saved side, up to the saved distance + 15°. It backs each axis off its target on the + side and sends `$H`. A target that isn't found stops homing with a message, and nothing turns further.
- The last Z is now kept like the last A (`wirecam.lastZ`, marked as moving before any line with a `Z` word or `$H` goes out), and the machine position at the end of homing is kept in `wirecam.homeAt`. When Z or A is unknown, the app asks you to bring it within 30° of its screw by eye and then searches up to 45° each way. The old "head past ±160°" turn-back is gone: within the ±200° sweep the A target is unique.
- Expected GRBL settings: `$131=12`, `$132=20`, `$133=20` (were `$132`/`$133` ≥ 360). Soft limits are off, so these only bound GRBL's own homing seek (1.5 × max travel: 18 mm, 30°). A sensor that fails between the search and `$H` then ends in ALARM:9 instead of winding the head. `$21=0`, `$23=14`, `$27=2` and the homing order `$50`–`$52` are unchanged. Hard limits must stay off because Z and A pass their targets in normal moves.
- Machine tests › Homing repeatability now runs the full Home button procedure instead of a bare `$H`.
- The GRBL simulator models the point targets (Z 6° and A 10° wide by default, the narrow end of the design estimates; A repeats every turn). Its `$H` seeks toward − for at most 1.5 × `$13x` and raises ALARM:9 when it finds nothing. The Pico simulator is unchanged, because the Pico doesn't read the home sensors.
- New tests: `tests/homing.test.js` (search against the simulator: known and unknown positions, A at +190°, dead or stuck sensor, wrong by-eye guess, interlock between jogs, travel bounds), plus point-target and ALARM:9 tests in `tests/grblsim.test.js`.

## Run safety, part 2 (2026-12-11)

- The feed monitor counts as stopped when no `E` line has arrived for 1.5 s. The app then holds the machine and says so, and nothing may start, home, jog or resume until the monitor answers again or is disconnected. If the page itself was busy, the check waits for the queued lines first.
- Any line that can turn the head (an `A` word, or `$H`) records the head as moving in `wirecam.lastA` before it is sent. Before, the record came only from the status poll, up to 0.7 s later, so a crash in that window left a stale "stopped" angle for the next homing.
- The bend disc's travel default is ±155° (CAD v2.8 half-ring sensor), and the homed Z jog limit follows it. Saved profiles that still have the old ±160° default move to ±155° once (`z155`). The travel check now also covers the moves before each bend and coordinated moves.
- A failed serial write closes the port with "Write failed: …" instead of only logging to the developer console.
- When GRBL stops answering during a part, the part pauses and a feed hold is tried. A disconnect during a part closes its run log entry as stopped and keeps the part for recovery.
- New tests: `tests/sim.travel.test.js`, plus a second test in `tests/electron/run-safety.test.js` (silent feed monitor, head angle recorded before an A move).

## Run safety guards (2026-12-11)

- A start, homing and every jog are refused while the feed monitor reports the E-stop, a driver alarm or an open lid. The pre-flight check lists the interlock as a blocker; before, these were only checked on resume.
- Nothing typed, clicked or jogged reaches the machine while a program is running or paused (console, Zero, Zero all, Go to zero, jogs, `$100` from the feed card). Only the read-only reports `$$`, `$I`, `$G` and `$#` still go through. Before, they were queued ahead of the next program line.
- Jogs are bounded because soft and hard limits are off on the board. Once homed, Y, Z and A stop at the CAM travel (Y 0 to the pin lift, Z `zMin`…`zMax`, A ±`rotLimit`). Before homing, and always for the feed, one jog moves at most 100 mm X, 5 mm Y, 45° Z or 90° A. A continuous jog used to be a 100000-unit move that only a button release stopped.
- The pre-flight check blocks plans with errors (for example the disc past its travel) and, with `$22=1`, a machine that hasn't been homed since connecting. Both were warnings or not checked before.
- When GRBL rejects a program line (`error:N`) or a feed-monitor correction, the app pauses the part and sends a feed hold, so lines already in GRBL's buffer don't run on past the skipped one. A paused part is no longer marked done when its last line is acknowledged.
- Closing or reloading the window while a part runs asks first. If you close anyway, the app sends a feed hold and waits for it to be written before the port closes. If the page crashes, the desktop shell sends a feed hold on its ports. The serial ports now close after the windows, so a cancelled quit keeps the connection.
- New Electron test `tests/electron/run-safety.test.js` covers these guards on the GRBL and Pico simulators.

## Program Plan tab tidy-up (2026-12-11)

- The Plan tab shows the simulation status, closest approach, run time and _Send to Control_ first, then **Warnings**, then the bend list. At about 1350×740 the sample part's four bends fit without scrolling.
- Each warning, error and collision is one line that opens to the full text and its buttons. _Find a better plan_ and _Change the part…_ stay outside the fold (Expert, as before). Accuracy problems on critical dimensions keep their own line, which opens the accuracy table.
- Routine notes (including _Calibrate_) are under **Notes**, and wire, tooling set, radius, springback, bending force and accuracy are under **Details**, both closed below the bend list. Tile text wraps instead of being cut off.

## Design Where next loading (2026-12-10)

- Undo clears the canceled machine check's progress when it restores a previously checked shape from cache.
- Moving the Draw pointer leaves the queued part check in place. Switching planes or leaving Draw cancels the previous overlay's work.
- While Where next simulates the drawing plane, its inner sectors appear in neutral grey and enlarge in sequence around the drawing anchor. They stay still with reduced motion and take on their calculated colours when the full overlay is ready. The bend translation arrows keep their normal axis colours.

## Design 3D readout clearance (2026-12-10)

- Design dimensions and measurements use transparent labels placed beside the wire. Bend dots use safety yellow, dropdown triggers thicken inward on hover, and the rounded warning triangle grows to five times its previous size where the canvas has room.
- Kept length, bend-angle and measurement labels within the Design 3D canvas and clear of the floating View toolbar and Bends bar.

## Visual Style Rules v1.2 (Monochrome chrome, shared purple wire, and safety-yellow issues trigger) (2026-12-10)

- Removed Studio Plum from all UI chrome, step tabs, `NEXT` button, toolbar/panel toggles, inspector tab rules, selected `POINTS` rows and `BENDS` pills, the Control feed-correction switch, `:focus-visible` outlines, ViewCube hover, and Design 3D markers/labels — leaving strictly monochrome Warm Stone (`#EFE9DC`) & Black (`#000000`) chrome with proper `aria-current`, `aria-selected`, and `aria-pressed` semantics and Forced Colors hover+focus fallbacks.
- Unified Design 3D and Program simulation onto the shared purple wire (`#6B2FA0` Light / `#C28FF0` Dark) as the sole purple surface while preserving red collision priority (`#C92A2A` / `#FF5C5C`), updated Design bend dots to screen-pixel `8px` `--ink` dots and `16×16px` active square reticles with `1px` `--viewport-bg` outer keylines, and made 3D segment length and bend angle labels borderless with opaque `--viewport-bg` backing.
- Upgraded the Design 3D issues trigger to a `>= 64×64px` hit target with a centered `56×56px` `#FFCC00` safety-yellow warning triangle (`stroke-width` 4 at rest -> 6 on hover/pinned), a `>= 20×20px` decorative top-right count badge, keyboard-reachable Focus/Fix actions in the pinned popover, and `Escape` focus return to the trigger.

## Visual Style Rules v1.1 (Light & Dark modes) (2026-12-10)

- Applied the Warm Stone monochrome (`#EFE9DC` / `#000000`) and Studio Plum (`#642B8F` / `#B68AD9`) visual system across Design, Program, Control, overlays, and dialogs, with Light (Warm Stone) as the default for fresh profiles and a compact top-bar Light/Dark toggle (`#bTheme`) persisted in `wirecam.app`.
- Standardized all containers, controls, menus, modals, tooltips, and scrollbars to sharp square geometry (`border-radius: 0`), sparse `1px` hairline dividers, flat shadowless hierarchy, outlined buttons with `3px` inward hover borders (plus Forced Colors fallbacks), `1px` monoline wireframe SVG icons, and offline neo-grotesk + tabular monospace typography.
- Calibrated the Design and Program 3D viewports (`#FAF4E1` warm cream white in Light / `#222222` drafting grey in Dark) with distinct minor/major reference gridlines, dark charcoal grey (`#383633`) / warm off-white (`#F2EBDC`) Design wire with Studio Plum bend dots and square active reticle, and Studio Plum purple (`#6B2FA0` / `#C28FF0`) Program simulation wire with preserved red collision highlights (`#C92A2A` / `#FF5C5C`).
- Removed the redundant right-panel `Checks` tab from the Design Inspector so `Shape` and the `POINTS` table get the full panel height, and replaced it with a bottom-right mustard yellow warning triangle (`#D9A426` / `#E2B23B`, shown only when `>= 1` issue exists) that opens a flat square issues popover on hover and pins open on click.

## Drag-and-drop file opening and window safety (2026-12-10)

- Dragging a supported part file (`.step`, `.stp`, `.dxf`, `.svg`, `.lra`, `.json`, `.csv`, `.xyz`, `.txt`) onto the window imports it into Design; dragging a G-code file (`.nc`, `.gcode`, `.gc`, `.tap`) loads it into Control for preview without starting or streaming anything. Unsupported files show a non-destructive message.
- Added Electron `will-navigate` / `will-redirect` protection so dropped files or external URLs can never replace the app window or drop an active serial connection, and debounced window `move` / `resize` state writes with a synchronous flush on close and quit.

## Measure from a photo (2026-12-10)

- Picking collinear or overlapping sheet corners in Program › Measure › **Measure from a photo** now shows a clear message instead of failing, and lets you undo and pick valid corners.
- Closing the photo dialog (including with **Escape**) restores focus, frees loaded photo memory, ignores late image loads, and lets you re-pick the same photo file cleanly.

## Setup backups and library import (2026-12-10)

- **File → Export the whole setup…** and **Import a setup…** now include all durable calibration (`$100` per tooling set, feed monitor and trend history, machine tests), automatic board setup and backups, 2D drawing options, machine CAD groups, and workspace preferences, while leaving out ephemeral session and live-position keys. Importing validates backup payloads safely and stays backward-compatible with older v1 backups.
- Choosing **Choose another** after an unreadable library JSON file now reopens the library importer (`#libImp`) instead of the single-part importer.

## Getting started tour (2026-12-10)

- A three-step spotlight introduces Design, Program, and Control the first time this version opens, including for existing profiles. Finish, Skip, or Escape dismisses it. Replay it from **Help → Replay getting started tour**.
- The tour opens while Control is offline. If Control is connected to a machine or simulator, disconnect before replaying. In a compact window, the Program step highlights the simulation status and points to More actions below the preview.

## Design viewport (2026-12-10)

- Design reuses the wire shader when rebuilding the wire after edits, so changes appear sooner.

## Program bend navigation (2026-12-10)

- Numbered buttons in Program › Bends jump to the corresponding simulation step with a mouse or keyboard. The current bend is highlighted and exposed as the current step to assistive technology.

## Round 31: Electron smoke test and workspace files (2026-12-10)

- `.lra` import accepts semicolon-delimited bend tables with optional radii and explicit tails such as `tail;20`.
- PDF drawings preserve Western European accents in labels.

- Added a Playwright smoke test that homes the simulator, plans the L bracket, and runs it through the setup and cut prompts.
- Moved Design and its styles out of the HTML. Split the Control reference tables and run charts, and the Program worker pool and photo measurement, into their own scripts.
- Fixed a duplicate element ID so the run screen displays the bend count.

## Round 30: tests in the repo, CI, agent guide (2026-12-10)

- **GRBL simulator in its own file** (`grblsim.js`, `WBGrblSim.SimGrbl`), moved out of `control.js` unchanged except for an injectable clock, a `manual` mode without timers and an optional inlet-wire source, so it runs in Node. Control › _Try the simulator_ uses it as before.
- **Node test suite** in `tests/` (`npm test`, no browser): golden snapshots of every Design example through `sim.js` (`tests/golden/`, 2 wires × first plan / whole-part search, search bounded by count so it is repeatable), the GRBL simulator's protocol (status, errors, hold/resume, M0, homing and ALARM:8, soft reset, G92, G38.5, buffer), the examples' G-code in check mode, DXF/LRA/STEP importers, and static checks on `index.html`.
- **ESLint** (`npm run lint`, correctness rules only; `window.WB*` globals listed in `eslint.config.js`). It found duplicate keys in `i18n.js`: the earlier copies are removed (the later ones already won, so the German texts are unchanged).
- **CI** (`.github/workflows/ci.yml`): lint and tests on Ubuntu and Windows for every push to `main` and every pull request.
- `CLAUDE.md` / `AGENTS.md`: guide for AI coding agents (commands, safety rules, module map, conventions).

## Round 29: tours, consistent switches, quicker feel (2026-12-09)

- **Tours per workspace** (`TOURS` in index.html): Help › _Tour of this workspace_ starts the tour of the workspace you're in. Each has 4 steps (Design: drawing, click-to-edit dimensions, live check and fix suggestions, bend bar and History; Program: tiles, timeline and replay, Follow/Cabinet, Send; Control: connect and first setup, the big button, jog, queue). Steps whose element isn't on screen are skipped. Never automatic.
- **Consistent switches** (`feel.js`):
  - Every `<select>` with exactly two options becomes a sliding pill (the select stays hidden as the source of truth; setting `.value` in code moves the pill; rebuilt option lists redo or remove it). Short labels come from the option text before ":", "(" or ","; the full text is the tooltip. Not used in tables or the port picker.
  - Every checkbox in a `label.chk` is a sliding switch (CSS only).
  - On/off buttons Target (`#pGhost`) and _Show collision boxes_ (`#mBoxes`) get a small switch; the machine-chip menu's helper items show switches, updated in place.
- **Quicker feel:**
  - `WBBusy`: a 3 px bar at the top of the window while anything simulates. It shows a % (Program plan, safe ranges) or moves (Design check, fix search).
  - Program keeps the previous plan visible, faded (`body.pstale`), while re-simulating, instead of replacing the tiles; it clears when the new plan arrives or fails.
  - Buttons press in slightly on click; Connect shows a spinner while connecting (`.btn.busy`).
- Test `t139.py`. 25/25 passed.

## Round 28: Design usability (2026-12-09)

- **Labels make room** (`placeLabels`):
  - Each frame (only when something moved), labels are placed in priority order: issue badges, active labels, angles, lengths, point numbers.
  - Each tries its own spot, then rings of spots up to 84 px away, avoiding other labels and the point dots.
  - A label that moved more than 15 px gets a thin leader line (`.lablines` SVG) back to its anchor.
  - Point numbers with no room are left out. If nothing is free, the spot that covers least is used (badges and dots count most).
  - Fix: the pulsing ring around red issue badges no longer catches clicks meant for nearby labels.
- **Click to edit:** one click on a length or angle label opens the number box in place. Enter applies, Esc cancels, Tab goes to the next one; clicking away applies a changed value. Double-click still works.
- **Fix chip on the part:**
  - When the live check finds a hit or a bend that can't be made (and the drawing has no design errors), the geometry helper runs in the background (`fxAuto`, key `D:`+points).
  - A chip appears next to the point that hits: "Looking for the smallest change that clears…", then "✓ Lengthen straight 2–3 from 80 to 105.8 mm · clears the machine" with **Apply** and _n more…_ (opens the geometry helper).
  - If nothing small clears, it says so and offers the helper (and the split suggestion).
  - × hides it for this geometry. It goes away on any change; Apply can be undone.
- **History pictures:** each step in the History pop-up shows a 56 × 40 picture of the part, from the current view direction, with a green start dot. The current step is outlined in blue and forward steps are faded.
- **Collision replay plays through the hit** (Program, red timeline mark → `replayHit`): ¼ speed from 1.5 s before the hit, a 0.7 s hold at the moment of contact (red _Contact_ tag), then on to 1 s after; it ends held at the hit. Test `t138.py`.
- Tests: `t135.py` (no overlaps on a dense zigzag, click edit, click-away apply), `t136.py` (fix chip on the closed rectangle, Apply clears), `t137.py` (thumbnails, jump back). 23/23 passed.

## Round 27: faster simulation and safe ranges; bigger sketch planes; plain wire colours (2026-12-09)

- Design safe ranges show finite sampled bounds rounded inward, resume after a canceled search is re-enabled, and refresh the viewport at most once per frame as results arrive.
- **Step budget:** each simulation step may use half of the clearance instead of a fixed share.
  - Feeds bound the pins against the wire on the axis by their own speed (pAx).
  - Head turns bound the disc parts by their real distance from the axis (discRx).
  - Full plans: 12.4 s → 5.9 s over 8 test parts. Collisions, warnings and minimum clearances are identical.
- **Quick yes/no check (`opt.quick`):** used only by safe-range probes. Steps go up to 0.1 mm short of contact.
  - It agreed with the full check on 136 of 136 test cases (0 missed hits) and runs about 29 % faster.
  - Near contact it uses the same small steps as the full check.
- **Prefix cache (sim.js `PREFIX`):** the machine and wire at the start of bend _i_ depend only on bends before it.
  - After each bend the state is stored per worker (LRU, 600 entries).
  - The key covers the profile, wire, material, corrections, overrides, forced choices, head start angle, model and every earlier bend.
  - A later plan with a change further along starts from the longest stored prefix.
  - Off for recorded or replayed plans and with `opt.cache:false`. Cleared when the machine model changes.
  - 206 compared plans gave identical results with and without the cache.
- **Safe-range search:**
  - The selected point's bend and lengths are searched first.
  - Each side starts from the last found edge. If the edge still passes and the point just past it still fails, that is the answer (2 probes).
  - Probes run quick and at background priority, so drag checks go first.
  - No search starts while a point is being dragged; it starts when the drag ends.
  - Browser test t134: first search 50 probes / 5.5 s; after a small edit 22 probes / 3.1 s.
- **Loading spinner:** while the selected point's safe ranges are still being worked out, a blue arc spins around that point (`#rSpin`, `placeRngSpin` in index.html, placed every frame).
  - It also spins while the machine check for a changed drawing is still running, as long as the last result was clear.
  - It stops as soon as the selected point's ranges are known, or when the part collides; no spinner while dragging. Slower spin with reduced motion.
- **Where next shading:** each slice is a `THREE.Shape` with rounded corners (quadratic fillets, about 30 % of the ring width) and a small gap to the next ring (`reachDraw`).
- **Point dots:** 1.6× larger on screen (5.8 px radius, selected 1.4×, hovered 1.25×; zoomed in they stop at 1.2× the wire Ø). The point numbers moved out to 15 px; a click within 14 px picks a point. Bend dots are blue (accent); the start stays green and the end dark; red/amber still mark problems. The selected dot gets a white ring behind it.
- **Follow / Cabinet switch (Program):** one two-part switch (`#pFC`, `setFC` in program.js); exactly one side is on. Follow keeps the camera on the head and hides the cabinet; Cabinet shows the fixed parts with a fixed camera. The blue highlight slides between the sides (0.28 s, none with reduced motion); arrow keys switch. Picking a view in the View menu switches to Cabinet. Saved in `wirecam.program.fc`.
- **Sketch planes:** the click planes are 2× larger (240 px on screen), both drawn and clickable. Keys 1/2/3 pick a plane when none is picked; Shift+1–3 works any time, including in the length/angle boxes.
- **Simulation wire:** the glow is removed; the wire is plain green or red.

## Fix: pins rising into the straight wire (2026-12-08)

- **Bug:** `clearance()` in sim.js skipped every wire segment on the axis (outside the nozzle) for all machine parts. A pin that came up, or turned, onto the straight wire was never seen.
- **When it happens:** when the wire bends again just past the nozzle, the fork can't straddle both the axis wire and the next leg. `balanceFork` then sets the disc a few degrees off (e.g. −3.1°), and a pin rises into the axis wire (−0.8 mm).
- **Fix:**
  - Axis segments are now checked against the pins only (`skip` = 2). Only an overlap of more than 0.1 mm counts, because the designed straddle gap of a few tenths of a mm is not a close call.
  - The time step follows the pin-to-wire gap, with a step floor of half the wire radius, so a pin sweeping across the wire between samples isn't missed. The straddled-leg check (`pinOnly`) got the same time step.
- **Result:**
  - The test parts' collisions only change where pins really hit; for example, the 2D zigzag now shows 8 hits instead of 4.
  - The planner now avoids these sequences or reports them; plain parts are unchanged.

## Round 26: bend bar under the Design view (2026-12-08)

- **What it shows:** the bends and straights moved from the left Browser into a bar along the bottom of the Design view (`#fbb`, `renderBendBar` in index.html), like Fusion 360's timeline.
  - It is always visible (Simple too) and lists them in wire order: straight pills with their length, bend chips with the angle and bend number.
  - Icons mark step bending and locks; the tooltips give full values.
- **Using it:**
  - Click selects (same as the Browser did); the selected chip is highlighted and scrolled into view.
  - Double-click a bend opens its bend radius.
  - Chips turn amber or red from the live machine check (under 5 mm or hitting).
- **Browser panel:** keeps wire, origin, parameters, locks and measurements, plus a pointer to the bar.
- **Layout:** the view controls, hint text and insight bar sit above the bar; in Expert, the edit-history timeline sits above it too.

## Round 25: automatic first setup (2026-12-08)

- **Where:** `setup.js`, opened with Control › **Automatic first setup…** (beside _Machine setup…_). The first time a board with no saved setup connects, a pop-up offers it.
- **Steps.** It runs by itself and only asks where it needs eyes or hands.
  1. **Board:**
     - Reads `$I` and `$$`.
     - Sets the receive buffer from `[OPT:…]`.
     - Keeps a backup of the old settings (`wirecam.setup.backups`, last 5; a download button).
     - Warns if the firmware isn't Rabbit GRBL / ESP32.
  2. **Settings:**
     - Writes every setting that differs from Control's `expected()` list: steps/mm for the planned tooling set, rates, accelerations, homing `$22–$27`, `$50–$55`, `$21=0`, `$132`/`$133`.
     - Also writes `$0=5`, `$2=0`, `$4=0`, `$11=0.01`, `$12=0.002`, `$32=0`, and makes sure `$10` reports the machine position.
     - Unlocks first and reads everything back. Settings this firmware doesn't have are listed and skipped.
  3. **Inputs:**
     - Is the E-stop's second contact on LIM X? (Sets the feed monitor's `estopX`.)
     - With the E-stop released, an active `X` means the limit inputs are inverted, so `$5` is flipped. If that doesn't take effect, it asks for a board reset. Then it watches for the E-stop press and release.
     - Without the E-stop on LIM X, polarity is worked out from the Y sensor with nothing in front of it.
     - Each home sensor (Y, Z, A): hold steel in front of it; the app watches `Pn` for on and off (45 s each).
     - Wire sensor: no wire, so an active `P` means `$6` gets flipped; then it waits for wire to be pushed in.
  4. **Directions:**
     - Each axis jogs a little (X 5 mm, Y 1 mm, Z/A 10°), you say what you saw, and it jogs back. `$3` is rewritten from the answers.
     - The feed direction is measured by the feed wheel when the Pico is connected.
  5. **Homing:** the v2.8 smart Home (jog active sensors clear, then `$H`).
  6. **Zero:** jog buttons (Z/A ±0.1°/±1°) until the pins straddle the wire and the bend plane is level, then `G10 L20 P1 Y0 Z0 A0`.
  7. **Done:** the full setup (date, firmware, every setting, sensor and direction results) is saved in `wirecam.setup`.
- A failed step offers _Try again_, _Go on_ or _Stop_.
- **Restore:** when a connected board's settings differ from the saved setup in 3 or more places (reflashed, reset, new board), a pop-up offers _Put the setup back_. It writes the saved values and reads them back. The same is available in the dialog.
- **Simulator:** `$5` inverts the limit letters in `Pn`, `$6` the probe, and `_sim.estop` puts `X` in `Pn`.
- `control.js` `_int` gained `expected`, `saveCfg`, `home` and `cwOpen`.
- **Tests:** `t133.py` simulates a fresh board (wrong steps/mm, homing off, inverted inputs). Result: 21 settings written, `$5` flipped, E-stop and the 3 sensors seen, `$3` 0 → 2 after a reversed Y, homed, zero stored, setup saved, restore after a "reflash". 19/19 passed.
- **To check on the real board:**
  - whether Rabbit GRBL applies `$5`/`$6` without a restart;
  - that its `Pn` letters are X/Y/Z/A/P;
  - whether `$54`/`$55` exist.

## Round 24: predicted accuracy, tolerance-aware start, calibration planner, rod nesting (2026-12-08)

- **Predicted accuracy** (`tolPredict` in sim.js; _Accuracy_ panel under Program's tiles):
  - Monte Carlo, 400 rebuilds with a fixed seed. Each rebuild uses the part's corner legs, bend angles and bend-plane angles, transported in frames from the first leg and first bend plane as datum.
  - Random errors:
    - bend angle ±`sa`: the learned springback scatter once ≥ 4 bends are measured, otherwise 0.8°;
    - bend plane ±`rollSd` (0.3°);
    - feed `feedSd0` + `feedSdPct`·L (0.1 mm + 0.2 %) per leg;
    - the leg cut off the rod ±`cutSd` (0.5 mm);
    - the lead-in leg after the trim cut ±`leadSd` (0.2 mm).
  - It shows the 95 % half-width for:
    - every length and bend angle;
    - end to end (_closing gap_ for closed shapes);
    - the far end and the worst corner.
  - Each dimension is checked against `tolLen` (±1 mm, new setting) and `devAng` (±2°).
  - Critical dimensions (★, marked in Design) are listed first.
  - Rows marked _cut off the rod_ and _after the trim cut_ show where each length comes from.
  - Each error source is run alone to show its share ("Mostly from: bend angle scatter 77 %, feed length 23 %"), with tips for what to improve.
  - Note: `part.tol` in Design is what the geometry helper may change, not a manufacturing tolerance, so the check uses the profile tolerances.
- **Tolerance-aware start end:**
  - Program passes critical lengths as `opt.critLegs`.
  - If the leg cut off the rod (the last leg in bending order) is critical and starting from the other end avoids that with an equally clean plan, the planner switches and adds a note.
  - Whole-part scoring also adds 200 points for a critical cut leg.
  - Physical reasoning: shape errors don't depend on bend order. Only the cut leg (shear position) and the lead-in leg (trim + G92) differ, so this is what sequencing can do for tolerances.
- **Calibration planner** (`calPlan` in sim.js):
  - The angles your parts use come from the open part and the library parts of the same wire Ø and material (`WB.libParts`).
  - Model: springback = c + k·θ/100, with a weak prior (±3° offset, ±2 % slope). Measured bends are added with batch/recency weights.
  - Candidate test angles lie within 10° of a used angle and at least 15° apart. They are picked one at a time to shrink the fit uncertainty at the used angles, until it is within a third of the run tolerance (at most 4).
  - Plus one bend in an angle range whose measurements are off by more than a third of the tolerance.
  - Shown:
    - in the springback wizard (_Suggested: …_, with the disc angles prefilled and _Use these_);
    - in Tooling › _Learned springback_ (_Next calibration bends … Bend them…_).
  - The wizard now **adds** its pieces to the measured bends (current batch, recency weights) instead of replacing the calibration. The Measure tab's _Add to calibration_ uses the same learning path.
- **Rod nesting** (`nestRods`, `rodSim` in sim.js; Control › Job queue › _Plan rod use…_):
  - Rod R = feed monitor `rodLen` (minus `sensorToExit` if pushing is off).
  - A part may not cross a joint (the rest of the rod plus 3 mm becomes scrap).
  - 3D parts (any non-zero A in the G-code) may not start in the last `sensorToExit − toX1` = 419 mm of a rod, unless `tail3D` is on.
  - Per wire group, each rod is filled like this:
    1. 3D parts, longest first, while they may still start.
    2. The rest with 2D parts, by a bounded knapsack on whole mm.
  - Shown: rods, scrap % and the order per rod, compared with the current order (also shown under the queue).
  - _Use this order_ rewrites the queue into runs (e.g. Bracket ×2 → Clip, repeated).
  - Example: 6 × 330 mm 3D + 7 × 180 mm 2D on 1000 mm rods: 5 rods / 35 % scrap in queue order → 4 rods / 19 %.
- Tests: `t132.py`. 18/18 passed.

## Round 23: faster bends, learned springback, shape recognition (2026-12-07)

- **Bend speed per leg** (`swingF` in sim.js):
  - Each bend and release gets its own F from the leg that swings.
  - Model: the formed wire is treated as a cantilever of length L (its reach from the nozzle, plus 2 Rc + rn).
    - First natural frequency: ωn = 1.875² · (d/4) · √(E/ρ) / L².
    - When the disc stops, the tip overshoots by about ω·L/ωn.
    - Keeping that under `whip` mm (default 2) gives the speed limit.
  - Clamped between `bendMin` (600°/min) and `bendMax` (7200°/min).
  - Bends that need more than 60 % of the drive's torque keep `bendF`.
  - `whip = 0` turns it off.
  - Settings › speeds has the three new fields.
  - Program › Issues notes the range and the time saved.
  - Ø2 mild steel results:
    - Small parts are about 22 % faster (L bracket 3.8 → 3.0 s, stirrup 13.9 → 10.7 s).
    - A 300 × 200 mm frame gets slower bends for its long legs (21.7 → 26.3 s).
  - Moves were already overlapped where safe (feed + head turn + disc, pins down during the feed).
  - The head turn doesn't swing the part (fixed wire, rotating head), so it keeps `rotF`.
- **Learned springback** (`learnSb` in program.js; `sbWeights`, `sbConf` and a weighted `fitSpringback` in sim.js):
  - Every measured single bend becomes a calibration point `[disc command, measured, time, batch]` in `P.cal[material|Ø]`, kept to the last 120. Sources: Measure › Apply, the first-part check and the run screen's _Add to calibration_.
  - The fit weights the current wire batch fully, other batches 0.35, and fades points older than 60.
  - If all bends sit near one angle (spread < 20°), only the offset is fitted.
  - No double counting: the part's own correction gets the measured error minus what the springback change already fixes. The disc still moves by exactly the requested step; t127 now checks the disc change instead.
  - Confidence: the weighted RMS error of the model on the last 60 points, scaled by √(n/(n−2)). Shown as ±2σ:
    - in Program's details line (e.g. "springback 4.6 % + 9.2° ±0.6° (3 parts)");
    - in Program › Tooling › _Learned springback_, with the mean error per angle range (0–45, 45–90, 90–135, 135–180°).
  - _New wire batch_ (`P.batch` = start time) makes older batches count less.
  - Toggles: _Learn from measurements_ (`learnSb`), _Skip the first-part check when known_ (`fpAuto`).
  - Batches skip the first-part check (`runStarted` in control.js) when all of these hold:
    - at least 6 bends from at least 3 parts of this batch;
    - ±2σ within the run tolerance `devAng` (default 2°).
    - The run screen says it was skipped.
  - Tested with a simulated machine (true 5 % + 9°): ±0.6° after 3 parts, model 4.6 % + 9.2°, leftover part corrections 0.13°.
- **Shape recognition** (`shapeOf`, `shapeSeeds` in sim.js):
  - The drawing is classified as L, hook, U, Z, channel, rectangle/frame, zigzag, flat part, 3D part or coil, from bend angles, relative bend planes and leg proportions. It is shown in the details line, e.g. "(a U-bend)".
  - When the greedy plan has a problem, the search first tries:
    1. a **proven sequence** of the same shape signature;
    2. the shape's side patterns from both ends (all one side for U/channel/frame, alternating for Z/zigzag).
    - Then it does the per-bend search.
  - Proven sequences: when a planned job (not a resume or calibration) finishes without errors, `WBProgram.markProven()` stores its side pattern and start end under the shape signature in `P.proven` (up to 200; `n` counts repeats).
  - Signature: number of bends, angles to 5°, relative planes to 15°, leg proportions to 1/20, wire Ø.
  - Planner forcing gained `sides` (bend → side) beside `keys`.
- Tests: `t131.py` (shape label, speed note and F values, learning over 3 parts and confidence, proven), `speednode.js`, `learnnode.js`, `shapenode.js`. 17/17 passed (t95 and t127 are timing-sensitive under load and pass alone).

## Round 22: whole-part planning and automatic fixes (2026-12-07)

- **Whole-part planning** (`planGen` in sim.js):
  - The greedy pass is unchanged: bend by bend, it takes the first choice that clears.
  - When that plan has a problem, a search follows. Problems are collisions, close calls, errors or a clearance under 3× the margin.
  - For each bend the search tries the other choices:
    - Flip the head 180° and bend with the other pin.
    - Turn the head the other way round.
    - Pins up before the head turns.
    - Pin shift.
  - The bends before keep their choices; the rest is re-planned greedily.
  - Bends are tried in this order: the bend that hits and the two before it, then close calls, then the rest. The other start end is tried too.
  - Whole-part score, in tiers: errors, then colliding moves (a later first hit is better), then close calls, then clearance up to 3× the margin (4 s of cycle time per mm), then cycle time.
  - A change must gain at least 0.5 points (0.125 mm of clearance or 0.5 s of cycle time).
  - Budget: 4 s or 48 sequences, then up to 2 passes.
  - Clean plans with full clearance are not searched, so plain parts stay as fast as before.
  - The result:
    - A note in Issues (e.g. "Whole-part planning tried 3 sequences and changed 3 bends: 1 instead of 11 colliding moves").
    - A reason under each changed bend in the bends list.
  - The chosen sequence is `res.force = {rev, rho, keys:{bend: "side|A|shift|order"}}`. The worker re-runs it once to record a clean trace, and the page replays it with `force`. The search note and reasons travel in the summary (`optNotes`, `why`).
- **Find a better plan** also runs a deep whole-part search (15 s or 160 sequences). Picking that result keeps its sequence (`forceOpt`) while the part, settings, start end and sides stay the same.
- **Automatic geometry fixes:**
  - When the best plan still collides or has bend errors, the geometry helper runs in the background (`fxAuto` in index.html). It does the same search as the dialog, but draws and changes nothing.
  - Program › Issues then shows _Ways to make it bendable_ (up to 3, smallest change first) with **Apply**. Apply changes the drawing and can be undone.
  - If nothing small clears, it shows the split suggestion or how far the machine gets.
  - Fixed (critical) dimensions are never changed.
  - It is cancelled when the part changes. It can be turned off with `P.autoFix=false` (no setting in the interface yet).
- Measured in Node on the built-in machine (Ø2 mild steel):
  - Long frame: closest approach 1.4 → 3 mm (one bend flipped).
  - 3D zigzag: 11 → 1 colliding moves.
  - Closed rectangle: still collides, cycle 12.6 → 11.9 s; the helper offers "Lengthen straight 2–3 to 105.8 mm" or "Shorten the lead-in to 52.9 mm", which clear.
  - Replay matches the recorded plan for every test part.
- Tests: `t130.py` (search note, reasons, auto fixes, Apply), `optnode.js` / `optdeep.js` (Node). 16/16 passed (t95 is timing-sensitive under load and passes alone).

## Round 21: the CAD v2.8 items from the app plan (2026-12-07)

- **Tooling sets T1–T5 replace the pin sets P1–P5** (`PIN_SETS` in sim.js):
  - Ranges: T1 0.5–1.0, T2 1.25–2.0, T3 2.25–3.0, T4 3.25–4.0, T5 4.25–5.0 mm.
  - Pin heads: Ø14, 13, 12, 11, 10.
  - The set is picked by the wire's range; between ranges, the next set up is used.
  - `$100` per set comes from the d_min / d_max columns of `feed-control.md`, interpolated for the wire Ø (`WBSim.setS100`). Examples (v5 rolls, 2026-12-24): T2 Ø2.0 = 63.17, T5 Ø5.0 = 66.20.
  - Bend limits are now computed from the geometry, marked "(from geometry)", because there is no CAD check of the v2.8 heads yet. Example: T5 direct 127.3°, with pin shift 164.6°.
- **Tool table:**
  - Program › Tooling shows the tooling set, its range, the pin head and the feed steps (`$100`).
  - A new _Tool table, every gauge_ lists all 19 gauges: set, pin head, bushing, `$100`, R, direct limit and max drawn bend.
  - All texts, the setup sheet and the G-code prompts now say "tooling set".
- **`$100` per set before a run:**
  - _Before starting_ compares the board's `$100` with the set's value and offers a _Write $100=…_ button.
  - On the real board a mismatch blocks the start. On the simulator it is only a warning.
  - Any other `$100` write (feed-monitor trend, counts-per-mm calibration, machine tests) is remembered for the current set in `wirecam.s100cal`. That calibrated value then wins over the CAD value for that set.
- **Home button = the v2.8 procedure** (`smartHome()` in control.js; used by Home, the big button, the alarm box, alarm pop-ups and the setup wizard):
  1. `$X` if the machine is in alarm.
  2. Read `Pn:`.
  3. A side check:
     - If the last A is past ±160°, offer to jog A back to about 0 first.
     - If the last A is unknown, or the last move was cut off, ask for an eye check: is the head within 160° of horizontal?
  4. Jog off any active switch:
     - Y: +3 mm.
     - Z and A: +5° steps until clear, then 5° more (at most 200°).
  5. Send `$H` and wait until homing is done.
- **Last A memory:** the machine A is saved to `wirecam.lastA` every 0.5 s once homed, with a flag while moving.
- **Set wire zero** (Actions): asks for the trim cut at the nozzle, then sends `G92 X0`.
- **Setup wizard:**
  - The settings list now has `$21=0`, `$23=14`, `$24=60`, `$25=600`, `$26=250`, `$27=2`, `$54`/`$55=0`, and `$132`/`$133` ≥ 360.
  - `$100` follows the planned part's tooling set.
  - The homing page explains the sector switches and shows the current `Pn:`.
  - New button _Store G54 zero here_ (`G10 L20 P1 Y0 Z0 A0`).
- **Simulator:**
  - Reports the Y/Z/A sector switches in `Pn:` (Z active below the pull-off, A in (−180°, 0°)).
  - `$H` with a switch already active gives `ALARM:8` and a reset banner, like GRBL.
  - Default settings now match the v2.8 values.
  - It keeps real time when the page is slow (larger time step cap).
- The last two `confirm()` calls (Setup import, _Forget results_) now use `WBAsk`.
- **Tests:** new `t129.py` covers homing with all switches active, past-160° handling, wire zero, the tool table, the `$100` fix and calibration memory, and the wizard. `mockclaude.js` seeds a known last A so the other tests skip the eye check. 15/15 passed.

## Round 20: making parts right, production, machine tests (2026-12-07)

- **Feed monitor** (`feed.js`, Control › _Feed monitor_ card; see `feed-control.md`):
  - The Pico (encoder, `E <counts>[ <wire>]` at 115200) connects on its own port. It uses the same transports as GRBL (desktop-app bridge, Web Serial) or a simulator.
  - The wire sensor is read from GRBL's `Pn:P` (v2.8, probe input) or from the Pico (v2.7), as set in the card's settings.
  - Closed loop:
    - Before each forward X feed the stream waits for Idle and a settled wheel (the same count for 120 ms).
    - After the feed it compares the wheel with the command.
    - Slips of 0.1–2 mm get `G91 G1 X<e>`, `G90`, `G92 X<target>`.
    - Over-feeds are logged and flagged.
    - More than 2 mm pauses the job with a _Feed stopped_ dialog.
    - Program X is tracked from `G92 X…` lines and our own feeds, because a status report's WCO can lag behind a G92.
  - Rod-to-rod pushing:
    - When the rod should end within the probe window (rod length − 40 mm), the feed is sent as `G38.5 X… F…` and the `[PRB:…:1]` gives the exact tail position.
    - The _Change the rod_ pause comes once the joint is past the rear rolls. A feed that would carry it further is split, so the pause lands at 62.5 mm. _Continue_ waits until the sensor sees wire.
    - Before a part that would cross the joint, or a 3D part (A moves) from the loose old rod, the app feeds the scrap out (joint + 3 mm) and asks you to cut it.
  - The trend of the last 30 feeds suggests a new `$100` (button). _Calibrate counts per mm…_ feeds a length you measure by hand.
  - Without the Pico, rod tracking still works from the sensor and the machine's X; only the length correction needs the wheel.
  - Hooks in control.js:
    - `WBFeedGate(job, cmd)` runs before each job line and returns `{hold}` or `{lines}` (injected first).
    - `WBFeedAck`, `WBFeedStatus` and `WBFeedPrb` receive acks, status reports and probe results.
    - `WBControl._int` holds the internals.
  - The simulator reports `Pn:P` and supports G38.5.
- **First-part check** (run screen, _Check the first part before making the rest_, on by default):
  - In a batch, the app holds after the first part and asks for the measured angle of each bend.
  - _Looks right — make the rest_ continues the batch.
  - _Correct and make the next_:
    - It writes the differences into the part's per-bend corrections (`WBProgram.applyMeasured`, the same rule as Measure › Apply: full step the first time, then 60 %).
    - It re-plans at once and loads the corrected G-code.
    - It makes the next part, which is checked again until it looks right.
  - Measurements go to the run log, but not into the springback calibration, so they aren't counted twice.
- **Production numbers** (run screen batch line): parts made of total, time per part, parts per hour, finish time, wire used, rod use, feed top-ups and stops.
- **Live status**:
  - The computer at the machine writes db `live/bender` every 5 s while a job runs: `{state, name, i, n, made, bend, eta, st, t}`.
  - Other devices (not connected) show it in Control as _On the machine_, with a note when there has been no update for over a minute.
- **Machine tests** (`mtest.js`, Control › Actions › _Machine tests…_):
  - Steps/mm or steps/° per axis: move, measure (X uses the feed wheel when connected), then write `$100`–`$103`.
  - Backlash of Z and A: come to the same angle from both sides and read the difference. Advice only, no compensation.
  - Homing repeatability: home N times, go to a reference position, read a dial each time; the spread is shown.
  - Top speed per axis: 60–160 % of `$110`–`$113`, answered smooth or rough; the app suggests 80 % of the fastest smooth run and puts the old value back. X feeds wire forward only.
  - Settings are written after a confirmation, once the machine is idle.
- **STEP wire import from curves**: `stepwire.js` also reads a wire drawn as a path (3D sketch or centreline):
  - Edges (`EDGE_CURVE`) on `LINE`, `CIRCLE`, `TRIMMED_CURVE`, `POLYLINE` and degree-1 B-splines become legs and bends with their radius.
  - It goes through `WBImp.fromPrims`.
  - Curved splines are skipped with a note.
  - Solid sweeps (cylinders + tori) work as before.
- `WBAsk` (ui.js) is an in-page question box, because `alert`/`confirm`/`prompt` don't open in an artifact. Since Round 21 no `confirm` calls remain.
- **Regression suite**: `runall.py` runs every browser test, 3 at a time, and checks the expected lines. (Not in this repo yet.)

## Round 19: the rest of the clarity list (2026-12-07)

- **Type scale**: `--t-s` 12 px, `--t-m` 13 px, `--t-l` 15 px (body), `--t-h` 20 px (headings); every font size from 11 to 21 px was mapped onto them. Sizes under 11 px (3D labels) and display numbers from 22 px up stay as they were. Readout status text and tile captions are sans; mono stays for numbers and code.
- **One line-icon set**: an SVG sprite at the top of `<body>` (`#i-x`, `chl`, `first`, `prev`, `next`, `last`, `more`, `up`, `folder`, `file`, `minus`, `plus`, `info`, `search`, `redo`), used as `<svg class="ic"><use href="#i-…"/></svg>`. It replaces ×, ✕, ⟨, ⏮◀▶⏭, …, ↑, −/+ and the 📁📄 emoji; every icon-only button has an `aria-label` and a tooltip.
- **Control: one big button** (`#cBig`, `bigNext()` in control.js) does the next thing for the machine's state: Connect → Home (if `$22=1` and not homed since connecting) → Run… (opens the pre-flight check) → Pause → Resume; in alarm it offers Home (homing on) or Unlock. A red **Stop** sits beside it (controlled stop of the job, otherwise a feed hold). A one-line reason sits under it. It is hidden while disconnected (the Connect card handles that). The old Send/Pause/Stop buttons are Expert only. The readout is larger (32 px). Axis defaults: X Feed mm, Y Pin lift mm, **Z Bend °, A Rotate °**; saved settings from before (`axV` ≠ 2) are migrated (they showed Z/A in mm).
- **Status line** (`WBMsg` in ui.js): routine messages go to a small line at the bottom right, which fades to an ⓘ dot after 6 s; clicking it lists the last 15 with times. A pop-up still appears when a message has an action button or looks like a problem (could not / failed / error / blocked / lost / stopped…). Every `toast()` in index.html, program.js and control.js goes through it.
- **Flat side panels**: Program tiles, issues and the bends list, and Settings blocks are sections with thin dividers instead of boxed cards; the current bend has an accent bar and tint.
- **Find a setting**: every word must match a setting's label, help text, options or section; only the matches show (sections and blocks without one are hidden), with "No setting matches …" when nothing does.
- **Shop mode** (Settings › App): forces the dark theme with high-contrast colours, text one step larger, buttons ≥ 48 px with 2 px borders, a 72 px big button and thick focus rings. (The Run screen's own Shop-floor button is unchanged.)
- **Phones (≤ 760 px)**: the Design / Program / Control steps become a fixed tab bar at the bottom with the status-filled numbers; the status line and pop-ups sit above it.

## Round 18: visual clarity (2026-12-07)

- **Colour means status.** One accent for anything you can press or select: blue `--acc` light `#2f63d8`, dark `#3d76ea` (was orange in Design, blue in Program, green in Control). Green, amber and red are kept for clear, close and collision. Drawing guides and snaps use the accent; clean-angle labels and right-angle marks are neutral; "unsaved" is grey. The bend thumbnails draw the wire in blue and the pins in grey. The desktop app icon dot is blue.
- **Calmer 3D.** A new `--wire` colour (light `#1c2327`, dark `#eef2f3`) makes the wire the strongest thing in both Design and Program; the Design grid is fainter. Program follows the light/dark theme (its view was forced light before). `LOOKS` in program.js holds a muted machine palette, solid faint floor lines (no dashes), fainter edges and a lighter cabinet. Collision marks are red and close calls amber (were yellow/orange). The target ghost is grey and the pin trail uses the accent. _(Since the wire-colour change: the simulated wire is green when the plan is fine and red when it has errors or a collision, with a halo.)_
- **Step bar shows progress.** The number circle of Design / Program / Control is filled green, amber or red from that step's status (`WBStatus` sets `data-l` on the step), and grey with no status. The current step has the accent underline.
- **Program timeline.** The bar under the 3D view has one block per bend: neutral when clear, amber when close, red on collision. The block you're in is outlined. Bend names under the bar ("1 · 90°") jump to that bend. Triangles above the bar mark close calls and collisions; a click goes to that exact moment. Drag anywhere on the bar to scrub. The range input stays for the keyboard, visually hidden. Previous/next _move_ buttons are Expert only; previous/next _bend_ and the speed menu stay. The Bends list in the side panel stays for the per-bend direction choices.

## Round 17: back to the built-in (simplified) machine for now

- The shared pointer `machine/latest` was deleted (2026-12-06), so every device set to _Always the latest_ falls back to the built-in machine (_Wire Bender v2 (CAD v2.1 head)_). The app now does this by itself: when no shared machine exists, a machine that came from the shared one is dropped (collision boxes and cached shapes) and the built-in one is used.
- **Next**: a simplified final machine model will be added later. Publishing it (folder watch or _Load machine STEP…_) makes it the latest again on every device.
- **Findings for that import** (from converting the v2.4 STEP with the app's own reader):
  - occt-import-js gives multi-body parts (MGN rails/blocks, joint screws, bearings, pins, gearbox model, standoffs, idler bearings) as meshes **without names**. The app named them all after their sub-assembly ("Wire_Bender_v2_4_lite / bend_head"), so one group setting covered 47 different solids. They need their own names (e.g. "bend_head / solid k").
  - The old group guess assumes a small head. On v2.4 the head hangs 366 mm below the wire, so the head plate, Y motor and covers were guessed _fixed_, and rotating quill parts (spacer, locknut, 72T pulley, cable drum, rear plug, home flag) were _fixed_ too. Groups should come from the sub-assembly: _bend_head_ = head, except the Y-lift parts (carriage, blocks, bend plate, joint screws, bearing housing + bearings, disc shaft, gearbox + adapter, bend motor, nut plate, Y nut) = lift, and pins/bushing = ignore. _rotation_ = head for parts on the quill (flag in `rotation.py` = True), the rest fixed. _feed_ and _frame_ = fixed. _enclosure_ = fixed and the only parts drawn see-through.
  - Group names saved in the db and in localStorage from the old guess win over new guesses, so a regroup needs a version bump.

## Round 16: choosing the CAD folder; the wire is never part of the machine

- **Choose folder…** (Settings › Machine and tooling › Which machine): opens the system's own folder dialog (macOS `osascript choose folder`, Windows FolderBrowserDialog through PowerShell, Linux zenity/kdialog) through the desktop app's `childProcess.exec`. If that can't run, a folder browser inside the app opens instead: Home, Desktop, Documents, Downloads, Volumes/drives, ↑, a path box, and how many STEP files each folder holds. Picking a folder starts watching it at once. Typing a path is still possible under _Type the path instead_.
- macOS privacy blocks (EPERM on Downloads/Desktop/Documents) now say what to allow (System Settings › Privacy & Security › Files and Folders) instead of a raw error.
- **The wire is left out of every machine model** (`WBMach.isWire`): found by name (`REF_wire_5mm`, `REF_wire_feed`, `wire`, `Draht`, `wire_2mm`, names with ref/dummy/sample + wire; not _wire guide_, _Wire_Bender_…) or by shape (a straight rod ≤ 6.5 mm thick, ≥ 20 mm long and ≥ 4× its thickness, centred on the wire axis). It overrides any stored part group and is applied to new STEP imports, the shared machine, the shapes cached in the browser, the built-in machine and the saved collision boxes (`WBMach.dropWire`, run at start). The parts review shows it as "The wire — always left out".

## Round 15: decluttered Program workspace

- **Three tiles**: simulation status (full width), closest approach and run time. Wire, bends, tooling set, radius, force % and springback sit in one _Details_ line that opens to the old tiles; the bending-force tile moves up beside the others only when the force is high (amber/red).
- **One View menu** (3D, Top, Front, Side, Operator) instead of five buttons, plus _Follow_ and _Cabinet_. _Target_ (the finished-part ghost) is Expert only.
- **One main action**: _Send to Control_; the "…" menu holds _Add to the job queue_, _Download the G-code_, _Setup sheet_ and _Simulate again_ (keyboard: arrows, Esc).
- **Tabs Plan, G-code, Measure**: the Tooling and Machine tabs show only in Expert; their settings (incl. _Which machine the simulation uses_) are in Settings › Machine and tooling. Reviewing the parts of a new machine STEP opens Settings at that section in Simple. _Calibrate_ stays on the springback note in Issues.

## Round 14: decluttered interface

- **Simple / Expert** (Settings › App › Interface, or _More tools_ / _Fewer tools_ at the right of the Design ribbon; default Simple, stored in `wirecam.app.expert`). Simple hides (class `adv`): the Constrain group, Measure, Drawing, Scale, To origin, the Import and Export ribbon groups (both stay in the File menu), the Design timeline (History stays in the header), the Dimensions/locks block, Program's Hardware insights and the JSON parts list. Control's extra tools show in Expert without pressing More.
- **Slim ribbon** (Simple): Select, Line, Shapes ▾, Bend radius, Delete, Checks, Fix geometry, plus More tools / Browser / Inspector — 10 of 29 buttons. Secondary tools (class `sec`: Segment, Insert, Reverse, the five shapes and Examples) are in their group's ▾ menu; _Shapes ▾_ opens the shapes menu.
- **One side panel**: the left browser tree is hidden by default (Browser button brings it back); the workspace grid places columns explicitly so the 3D view takes the space. Library is opened from File › _Open from the library…_ (its tab shows only while it is open). _Add a segment_ shows only in Line mode, for an empty part, or in Expert.
- **One place for each thing**: Design's Machine tab is gone; its limits sit in Settings › Machine and tooling.
- **One machine chip** (status ▾) with a menu: result (closest approach to the machine, tooling excluded), _Fix the geometry…_, _Open the plan in Program_, the four helpers as check items, _How this machine collides_.
- **Helpers only when useful**: clear pieces stay steel, only amber (< 5 mm) and red (hits) are coloured; the bend strip appears only when a bend comes within 5 mm or hits; safe ranges show on the hovered label or the selected point's labels.
- **Control follows the machine state**: not connected → Connect / Try the simulator card (with _Connection settings_ and _Run history_), queue, recovery, job; connected → connection, machine state, job, jog, actions; console, firmware settings, run log, macros and overrides behind _More tools_.

## Round 13: the simulation always uses the latest machine

- **Settings › Machine and tooling › Which machine the simulation uses** (Program › Machine in Expert): _Always the latest_ (default), _Built-in_, or _This device only_.
- **One shared machine** (Claude only): a STEP stored as an artifact asset, pointed to by db `machine/latest`; each device checks it at start and on focus, converts a new one, applies the stored part groups, caches it and switches.
- **Publishing**: (1) desktop-app folder watch (newest `*.step/*.stp` in the CAD export folder); (2) _Load machine STEP…_ by hand; (3) upload the STEP as a `text/plain` asset `WB-STEP-GZ1` + newline + base64(gzip(STEP)), then write `machines/<assetId>` and `machine/latest` = `{name, date (ms), stepId, bytes, groups: {<part name>: "head"|"lift"|"fixed"|"ignore"}, liftDown, source, mtime}`; or save the export into the watched folder.
- Part groups kept by name between versions; _Earlier versions_ lists the last 12 with _Make it the latest_.

## Rounds 10–12

- Built-in CAD v2.1 head outline from the design doc (`head21.py`), pin-set limits from the CAD v2.1 table (replaced by the v2.8 tooling sets in Round 21), A axis 40:1 ($103 = 177.778), Y kept at 533.333 steps/mm. Doc inconsistencies: wire height above the table (375 vs 495 mm; app uses 495); head plate "102 × 400".
- Understanding collisions: whole-part live check (`WBSim.insight`, `segClear`), clearance colours with hover sentences, the machine at a bend (`WBSim.m2d`/`snapshot`), safe ranges, bend strip, live check while dragging, Where next, How this machine collides (4 rules), Examples (12 starter parts).

## Round 9 and earlier

- Next step button, File menu, one Settings window, notifications, inline dimension editing, drawing guides, multi-select, closest-moment preview, job queue, Control help when not connected (CP210x), run log charts, phone layouts, accessibility, German interface; workers with replay, geometry helper, photo measurement, learning corrections, rod test, pre-flight, lid and cutter, power-loss recovery, shop-floor mode, family table, self-test; faster cycles and hardware what-ifs; springback model, force check, Find a better plan, setup wizard (Rabbit GRBL masks X=1 Y=2 Z=4 A=8), resume, batch, run log; Fusion 360-style Design workspace; SHAPES ribbon and step-bent coil.

## Not yet verified on the real machine

- **Protected safety audit fixes (2026-12-27)** were verified on the simulators only: homing Stop/`Escape`/`Space`/Hold cancellation and soft reset during `$H`, fresh-status wait after fast `$H`, off-plan deviation hold blocking all resume buttons, Pico stale watchdog under throttled timers and bounded USB stdin draining (16 reads per loop pass), first-setup `$3` readback and Y polarity re-check, and Rabbit GRBL `[OPT:MPH]` bring-up Step 2. Verify each on the real Rabbit board and Pico before unattended runs.

- **The nose of the nozzle (HD-02) has to be 7 mm shorter than in CAD version 16** (2026-12-25), so that the bushing sticks out 7 mm. The app counts on it; with the nose of the CAD the wire runs into it from a right angle on. Measure it on the machine: from the front of the bushing to the front of the nose. If it differs, _Bushing sticks out_ in Program › Settings and the nose in the app's machine model have to follow.
- For bends over 90° thin wire also leans on the outer edge of the bushing, not only on its rounded inner edge (up to 0.45 mm off its path for 0.5 mm wire). That is about 1° of bend, which the springback calibration takes up. Calibrate thin wire with test bends over 90° too.
- Feed steps of the v5 rolls (2026-12-24) are calculated from the CAD. On the machine, feed 500 mm with each roll pair and groove, measure it by hand and store the calibration (Machine tests › Steps/mm).
- Rabbit GRBL is built on Grbl_Esp32 (2026-12-21, review N11). Check on the first connection: the receive buffer that `[OPT:…]` reports (the app streams 127 bytes until a long program has run cleanly), whether connecting the USB port restarts the ESP32 (DTR/RTS; then a USB glitch mid-part restarts it and loses the position), and where `$H` leaves machine zero for Y, Z and A (the switch or the pull-off point; it must repeat). The bring-up checklist asks for each.
- Closing the app during a jog or homing (2026-12-22) was tested on the simulator only. On the Rabbit board, check that the jog stops and that `$H` ends in alarm when the window closes.
- Rabbit GRBL's answers (2026-12-23) come from its source at v1.6.2, not from a board: the welcome line "Rabbit GRBL v1.6.2 Build 20260322", `[VER:1.1h.20260322]`, `[OPT:MPH]` without buffer sizes, and Y, Z and A at +2 after `$H`. On the first connection, press the console's reset button and check that the console says "GRBL reset", and that the setup wizard says "Rabbit GRBL found". A board with another firmware version may print another welcome line; `WBGrblSender.isWelcome` then needs it.
- Electron 45 (2026-12-21): the native serial port (`serialport` 12) and the feed monitor's port were tested on the simulators only. Before a release, connect the Rabbit board and the Pico on Windows and macOS with an installed build.
- Bends beside a short leg (2026-12-26) are calculated, and tested on simulated machines only. Bend a part with about 28 mm from one bend to the next and measure both angles. Calibrate the springback first: a wire that springs back differently than expected lies elsewhere when the pins meet it again.
- Plain-bend pin geometry (2026-12-20): the disc angle assumes the leg leaves the die tangentially and the pin touches the straight leg. Check on the machine with a few test bends (30°, 90°, 135°) before trusting springback learned before this change.
- Rod changes (2026-12-25) were tested on the simulators only. On the machine, let one rod run out: the pause for the next rod must come while the front rolls still hold the old one, and the joint must lie just outside the nozzle when the app asks to cut the scrap off. Check the rod length in the feed card first.
- The 2 s pause between the parts of a batch (2026-12-25) was tested on the simulators only. On the machine, press the hold button in that pause once: the next part must not start.
- Operator keys and the safety bar (2026-12-12) were tested on the simulators only. On the Rabbit board, check that Space (feed hold) and Escape (Stop) reach the board quickly while it streams, and that Escape during a jog still cancels it.
- v5 pin lift, head limit and head homing (2026-12-22) were worked out from the v5 model and tested on the simulator only. On the machine, check that Y10 lifts the pins 10 mm (`$101` = 230.006; start with a small move), that the cables are free at A ±180°, and over how many degrees the A sensor stays on: jog A past the screw in small steps and note where `A` appears and disappears under Inputs in Control. The estimate is 5–8°; the 1° search steps need at least 2°.
- CAD v3 homing (2026-12-11) was tested on the simulator only. Check on the machine: the real trigger window of each screw head (design estimate ±3–5° on Z; the search steps need at least 4° in total; A: see above), that each trigger is centred on the axis zero, that the Y sensor switches about 0.5 mm above the hard stop at Y0 (the Y search can overrun the trigger by up to 0.25 mm), that Rabbit GRBL bounds the homing seek by `$131`–`$133`, and that `$H` locates the + edge of each target repeatably (Machine tests › Homing repeatability).
- Run safety guards (2026-12-11) were tested on the simulators only. On the Rabbit board, check two things: the feed hold sent on close reaches the board before the port closes, and the homed jog bounds match the real travel.
- Quick jog clicks (2026-12-23) were tested on the simulator only. The app forgets the jogs it sent once every `$J` line is answered and a status report shows a state other than Jog, Hold or Door. On the Rabbit board, check that a status report never shows Idle between the `ok` of a jog and its move, and that several quick clicks on a homed disc end at the travel.
- `serialport` 13 (2026-12-22) ran on a pseudo terminal only. Before a release, connect the Rabbit board and the Pico over USB on Windows and macOS with an installed build.
- Deviation tolerances, prompt timing and WCO latency on the Rabbit board.
- Springback and force estimates until calibrated.
- Resume after Stop (2026-12-26) was tested on the simulators only. It counts on the board keeping its position when it is reset in a hold that is complete (`Hold:0`), without an alarm: GRBL 1.1 documents that, the Rabbit board has not shown it yet. If the board gives an alarm there, the app offers no resume program. On the machine, stop a part in a bend and in a feed, resume it both times and lay it on the drawing. After a power loss the part is taken out (2026-12-21).
- Pins down with the feed (2026-12-26): the wire follows the pins by the lift geometry of the CAD (pivot at x −185, z −45). On the machine, bend an L in thick wire, watch the pin while it goes down beside the leg, and measure the angle before and after.
- The run time (2026-12-26) counts with the accelerations of the first setup. Hold a stopwatch against it once those are tuned.
- Coils: whether the coil holds its Ø when the pins push far back along a small coil.
- Coordinated moves and pins kept up between steps: GRBL acceleration on the slowest axis; the wire sliding between raised pins without catching.
- Hardware what-ifs are a geometric approximation; the v2.1 head outline is rebuilt from the doc's numbers until a real STEP is published.
- v5 pin lift (2026-12-19): the planner treats Y as arc length at the pin centre (linear in the arm angle). Check the real ratio of the TR12x3 drive (the nut at x −95 moves 90/208.69 of the pin travel) and that `$101` gives 10 mm at the pin centre. Between bends the pins drop only until their tops clear the wire at the pin centre; at other disc angles the collision check decides.
- Collision boxes from an imported STEP come from a voxel fill (coarser than the hand-tuned built-in shapes near the nozzle).
- Folder watch, sharing and the folder dialog tested with mocks only (the macOS/Windows dialog commands have not run on a real computer yet). Assets are capped at 20 MB (packed).
- Safe ranges and Where-next shading are sampled; narrow gaps can be missed.
- Phone layouts (incl. the bottom tab bar and the Program timeline) tested in a phone-sized browser, not on a real phone.
- The big Control button was tested on the built-in simulator only (Connect → Home → Run… → pre-flight); on the Rabbit board check that `$22` reports homing on, so it offers Home first.
- Feed monitor, rod changes, G38.5 tail capture, the first-part check, live status and the machine tests were tested only on the simulators (GRBL + Pico). Not yet tried: a real Pico, the Rabbit board's probe pin behaviour with the sensor, G38.5 on the real machine, and whether the 120 ms settle time is enough for the real wheel.
- Audit safety fixes (2026-12-11) were tested on the simulators only. On the Rabbit board, check three things: a feed hold sent on page reload reaches the board before the port closes; an idle status follows the last move of a program without `M30`; a `$110`–`$113` write is answered with `ok` so the speed-test value is put back.
- v5 motor swap (2026-12-19): `$103 = 44.444` assumes the HRP130 is exactly 10:1 and the drivers are at 1600 pulses/rev; measure it with Machine tests › Steps. Check that the 1.2 N·m feed motor pushes the wire through the guide tube at 4000 mm/min without the driver alarming, and that the head holds at A ±90° with the 3.0 N·m motor at 4 A.
- The crash dialog and crash log were tested on Linux only (Electron test); not yet on Windows or macOS.

- STEP export was checked with OpenCascade only, not yet opened in Fusion, SolidWorks or FreeCAD.
- The feed monitor's watchdog (firmware 1.2, 2026-12-22) was tested with stand-ins for MicroPython only. Check on a Pico: it runs for an hour with the app connected and with the port open but unread without restarting, and in service mode Thonny can copy a new file without a restart.
- Feed monitor firmware 1.1 has not run on a Pico. Check there: a 0x03 byte no longer stops it, and holding the feed hold button at power-up lets Thonny stop it.
- App updates (2026-12-23): on GitHub's Windows machine an installed 0.2.0 replaced itself with a 0.2.1 from a local server, by _Restart and install_ and by closing the app; on an Intel Mac there, 0.2.0 downloaded the 0.2.1 disk image, opened it and closed. The app in it has no quarantine mark, so macOS should not ask for _Open Anyway_ again. Not tried yet: a real GitHub release, a Mac with an Apple chip, dragging the new version onto Applications by hand, and a machine connected over USB.
- Mac installer (2026-12-24): the signature check and the start of the app ran on GitHub's Mac only, on a file that was never downloaded. That macOS offers _Open Anyway_ for the downloaded app is not tried on a real Mac yet.
- Bring-up checklist (2026-12-12) tested on the GRBL simulator only (without the Pico simulator): that the Rabbit board reports `Ov:` and honours the override bytes, and that the checklist sees the real E-stop, lid and driver alarm inputs.
- Round 21 homing assumes:
  - Rabbit GRBL reports limit pins as letters `Y`, `Z`, `A` in `Pn:`.
  - `$J` jogs are accepted after `$X` before homing.
  - Check both on the board.
- The v2.8 tooling-set bend limits are computed, not CAD-checked. Re-run the pin-set check with the Ø10–14 heads.
