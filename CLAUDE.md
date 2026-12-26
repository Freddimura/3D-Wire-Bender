# CLAUDE.md

Guidance for AI coding agents (and humans) working in this repo. Read this first; the details live in
`README.md`, `CONTRIBUTING.md` and `docs/`.

## What this is

Desktop app (Electron, Windows + macOS) to design bent-wire parts, plan and simulate the bends (CAM),
and stream G-code to a 4-axis **Rabbit GRBL** board on a DIY CNC wire bender. Plus MicroPython firmware
for a Raspberry Pi Pico feed monitor. **The software has not run on the real machine yet**; it is
developed against built-in GRBL and Pico simulators.

## Commands

```sh
npm install                 # Node 22.13+
npm start                   # run the desktop app (Electron)
npm run web                 # serve the app for a browser tab at http://localhost:8137 (design + simulators only)
npm run check               # lint + format check + type check + headless tests: run this before you call a change done
npm test                    # node --test "tests/*.test.js" (under a minute, no browser, no Electron)
npm run test:coverage       # the same tests with the coverage floor for the engine files
npm run test:e2e             # launch Electron and run an example on the built-in simulator
npm run test:web             # the same run in Chromium against the browser version
npm run lint                # ESLint: mistakes plus size limits; old findings are in eslint-suppressions.json
npm run lint:size           # functions and files over the size limits may not grow (compares with origin/main)
npm run lint:prune          # after fixing old findings: drop their entries from the baseline
npm run typecheck           # tsc on the files in tsconfig.json (JSDoc types, nothing is compiled)
npm run format              # Prettier (.prettierrc.json); CI checks it, so run it before you commit
npm run test:golden:update  # regenerate tests/golden/ after an INTENDED planner change
npm run dist:win            # build the installer (dist:mac on a Mac)
```

CI (`.github/workflows/ci.yml`) runs `lint`, `typecheck` and `test` on Ubuntu and Windows for every push to
`main` and every pull request, plus the engine coverage floor and, on pull requests, the check that the lint
baseline did not grow. The Electron smoke test runs in a separate Ubuntu job using Xvfb (its
main run on Windows too), and the browser smoke test in another.
`build.yml` builds installers on `v*` tags only (or by hand), and signs each platform when its secrets exist (`docs/signing.md`).
A `v*` tag, or a run by hand with `publish` ticked, also **publishes a release that every installed app downloads** (`docs/releases.md`): do either only when the user asks.

Since Electron 42 the binary is not downloaded by `npm install`: it downloads on first use (`npm start`,
`npm run test:e2e`). To fetch it ahead of time (offline work, CI caches), run `npx install-electron --no`.

## Hard rules

- **Safety first.** This software moves a machine that bends steel. Do **not** change any of the following
  without the user's explicit go-ahead, and say how you tested it (simulator first):
  - homing (`control.js`, section "homing for CAD v3", and `homing.js`),
  - streaming and the character-counting protocol, feed hold, cycle start, soft reset and E-stop handling
    (`grbl-sender.js`, and the job and run code in `control.js` that calls it),
  - GRBL `$` settings written by the first setup (`setup.js`) or their expected values (`machine-settings.js`),
  - alarms and interlocks (`feed.js`: driver alarm, lid, E-stop gate, `WBFeedGate` / `WBFeedBlock`; their decisions
    in `feed-core.js`: feed-length check, rod joint and rod change, interlock reason),
  - `firmware/pico/main.py` and its serial protocol (documented at the top of the file and in `docs/feed-control.md`).
- **The app stays offline and build-free.** `app/` runs as-is: classic `<script>` tags, no bundler, no
  npm packages in `app/`, no CDN or network loads (CSP in `index.html` enforces `'self'`). Vendored
  libraries live in `app/vendor/`. Do not add a build step.
- **Planner changes are behaviour changes.** If you touch `sim.js` or a `sim-*.js` part, `npm test` will fail on the golden
  files when the G-code, collisions, closest approach or cycle time move. If the change is intended, run
  `npm run test:golden:update` and summarise the `tests/golden/` diff for the user; never update the
  golden files just to make a failing test pass.
- **Follow `docs/coding-standards.md`.** The short version is under "Code quality" below. Keep formatting
  and clean-up changes outside behaviour diffs.
- **The lint baseline only shrinks.** `eslint-suppressions.json` lists findings that were in the code before
  the rules were tightened. Fix a new finding in the code; never run `npm run lint:rebaseline` to get new
  code through, never skip or weaken a test, never take a file out of `tsconfig.json`.
- Commit or push only when asked. One topic per pull request.

## Code quality

New and changed code follows [docs/coding-standards.md](docs/coding-standards.md). The plan for the older
code is [docs/code-quality-plan.md](docs/code-quality-plan.md): check it before a refactor, and tick off a
step there when you finish one. The rules that matter most:

- Logic that needs no DOM goes in an engine module with Node tests, not in a workspace file. Decide in a
  pure function, draw in the workspace file.
- Limits for a function: complexity 20, 150 lines, nesting 5, 6 parameters. A file over 1,500 lines gets no
  new feature: start a new module.
- One copy of each helper (`WBU` in `ui.js` for the DOM side). One `clean*` reader per stored `wirecam.*` key.
- Other workspaces reach the machine only through `WBControl.machine` (named calls; its `state` is read-only).
  No comparison of job state strings, no bare protocol bytes: named states (`WBGrblSender.JOB`), named
  constants (`WBGrblSender.RT`).
- No silent `catch`. Escape every text that goes into HTML with `WBU.esc`.
- A bug fix comes with a test that fails without it. New engine, `desktop/`, `web/` and `tools/` files go in
  `tsconfig.json` and get JSDoc types on their public functions.
- Descriptive names in new code. The legacy short names (`S`, `P`, `T`, `R`, `G`, `j`) are listed in the
  standards: keep them where they are, add no new ones.

## Layout

| Path | What |
|---|---|
| `desktop/` | Electron shell: `main.js` (window, `app://` protocol, menus, IPC), `preload.js` (exposes `window.WBHost`), `serial.js` (native serialport), `store.js` (atomic disk storage), `text.js` (the shell's own text in English and German: window menu, file types, message boxes), `updater.js` (when the app looks for, downloads and installs a new version: never while a serial port is open), `update-source.js` (the GitHub release: electron-updater on Windows, the `.dmg` on the Mac), `static.js` (reads the files in `app/`, shared with `web/`), `crashlog.js` (page and helper-process crashes, `data/logs/crash.log`). CommonJS. |
| `web/` | `serve.js`: local static server for the browser version (`npm run web`). No serial, so no machine control. CommonJS. |
| `app/` | The whole UI and engine, loaded by `app/index.html`. |
| `tests/` | Node tests and planner snapshots in `tests/golden/`. The Playwright Electron smoke test lives in `tests/electron/`, the browser one in `tests/web/`. |
| `tools/` | Repository checks run by CI (`lint-baseline.js`, `size-check.js`) and `build-machine.js` (the built-in machine from a STEP of the visible parts). CommonJS. |
| `types/` | Type declarations for the type check only (`app-globals.d.ts`). Not loaded by the app. |
| `firmware/pico/main.py` | MicroPython feed monitor (encoder counts, buttons, driver alarms, lid). |
| `docs/` | Design notes, dated. **Later notes win where they disagree with earlier ones** (e.g. `app-plan.md` sections for CAD v1.5 are history; "CAD v2.8 status" wins). |
| `cad/` | Machine CAD, not added yet. |

## Module map (`app/`)

Scripts load in this order from `app/index.html` and talk through `window.WB*` globals. A new shared
global must be added to `APP_GLOBALS` in `eslint.config.js`.

| File | Defines | Role | Runs in Node? |
|---|---|---|---|
| `webhost.js` | `WBHost` (browser only) | Stands in for the preload when the page runs in a browser tab: parts in IndexedDB, saving downloads the file, **no `serial`** (so Control offers the simulator only). Does nothing in Electron. | no |
| `host.js` | `WBSaveFile` | Mirrors `localStorage` `wirecam.*` keys to disk via `WBHost` (preload; a no-op in the browser, where `localStorage` is the store). | no |
| `diag.js` | `WBDiag` | Crash catcher: records uncaught errors (`wirecam.errors`), builds the File › *Save diagnostics…* report. Report builder runs in Node. | **yes** (report only) |
| `ui.js` | `WBMsg`, `WBAsk`, `WBStatus`, `WBU` | Messages, dialogs, status line, shared helpers (`esc`, `LS`, `say`); on a first start it takes the interface language from the system | no |
| `feel.js` | `WBBusy` | Switches, busy indicators | no |
| `safety-de.js` | `WBSafetyDE` | The safety text in German, whole sentences with their numbers: "Before starting" items and ticks, start and resume refusals, program prompts (M0), alarm explanations | **yes** |
| `text-de.js` | `WBTextDE` | The changing text of a normal job in German, whole pieces with their numbers and names: Design's checks and fixes, the machine chip, the next step, the geometry helper, Program's tiles, notes, bend list and accuracy, Control's status and run screen | **yes** |
| `text-de-table.js` | `WBTextTable` | The table format of the `text-de-*.js` modules: rows of English and German, with slots (`{}`, `{n}`, `{t}`) for what changes | **yes** |
| `text-de-page.js` | `WBTextDEPage` | The page's own text in German: what `index.html` holds beyond the labels, above all hover help, names for screen readers, list options and explanations (a test reads `index.html` and fails on a piece without German) | **yes** |
| `text-de-program.js` | `WBTextDEProgram` | Program's text in German beyond the plan (`text-de.js` has that): the Settings dialog's fields, Tooling, Machine, Measure, the springback calibration wizard, the photo measurement, the plan search, the hardware insights | **yes** |
| `text-de-control.js` | `WBTextDEControl` | Control's text in German beyond the run of a job (`text-de.js` and `safety-de.js` have that): connection and status messages, the Expert panels, the feed monitor card, queue and run log; a row `state: word` is the word on the state pill (`data-de="state"`) | **yes** |
| `text-de-setup.js` | `WBTextDESetup` | The text of Control's machine setup in German: the automatic first setup, the machine tests, the bring-up checklist, the GRBL error, alarm and setting descriptions, what this machine expects of each setting | **yes** |
| `text-de-design.js` | `WBTextDEDesign` | Design's text in German beyond the checks and fixes (`text-de.js` has those): menus and dialogs, the sketch hints, locks and parameters, the collision rules, the geometry helper, the parts library, imports and exports, the drawing dialog, the shortcuts and the tour | **yes** |
| `i18n.js` | `WBI18N` | German interface: rewrites the shown text and the hover help from a table (and `safety-de.js`, `text-de.js`, the `text-de-*.js` tables in its list `TABLES`), keeps the English in `data-en`; `say` and `t` give code the German of text that does not pass the page; dates and large numbers the German way | no |
| `vendor/three/*` | `THREE` | 3D rendering | no |
| `stepwire.js` | `WBStep` | STEP → bend points, radii, wire diameter: follows the wire's round faces from one flat end to the other; from the straights alone when the bends have free-form faces; from the curves of a file without a solid | **yes** |
| `stepexport.js` | `WBStepOut` | Wire part → exact STEP solid (cylinders, torus bends, end caps) | **yes** |
| `importers.js` | `WBImp` | DXF, SVG (browser only), LRA import; joins lines and arcs to a path and turns it into bend points, for `stepwire.js` too | **yes** (not SVG) |
| `drawing.js` | `WBDraw` | 2D drawings (SVG/PDF), in the interface language | no |
| `index.html`, `styles.css` | – | Page markup and styles | n/a |
| `decimal-input.js` | – | Accepts a decimal comma in number fields | no |
| `design-examples.js` | `WBExamples` | Starter parts shared with the planner tests | **yes** |
| `setup-backup.js` | `WBSetupBackup` | Setup backup: which settings go in, how each is checked on import | **yes** |
| `sim-vector.js` | `WBSimVector` | Planner part: vector arithmetic and angle helpers | **yes** |
| `sim-travel.js` | `WBSimTravel` | Planner part: which bends a head reaches that can't turn all the way round, and how far to turn the wire at the start for that; Design's live check names the bends left out by the same rule | **yes** |
| `design-core.js` | `WBDesignCore` | Design's part logic: part/machine records, live check (`compute`), bend arcs, parameter expressions, dimension locks | **yes** |
| `design-shapes.js` | `WBShapes` | Design › Shapes: the parametric shapes and their bend points | **yes** |
| `design-fix.js` | `WBDesignFix` | Design's geometry helper decisions: which dimensions may change to clear a collision (within the part's tolerances), and the changes in words | **yes** |
| `design-sketches.js` | `WBDesignSketches` | Design's small SVG drawings: machine silhouettes in the head's frame, the facts the collision rules quote from the model, example thumbnails | **yes** |
| `design-explain.js` | `WBDesignExplain` | What Design's background simulation found, in words: clearance levels, the hover tip, safe ranges | **yes** |
| `design-library.js` | `WBDesignLibrary` | The parts library's decisions: search and sort, the saved record and its versions, part info, Copy and import records, thumbnails | **yes** |
| `next-step.js` | `WBNextStep` | The next-step button: which step comes next (draw, fix, plan, send, connect, start) and its words | **yes** |
| `view-sharpness.js` | `WBViewSharpness` | The 3D views' pixel ratio: lowered for moving frames only when the frame rate is low, raised again when it recovers or the view holds still (Design and Program); how long Program's view rests after a frame that took very long | **yes** |
| `update-core.js` | `WBUpdateCore` | The app's own updates in words: the line and button in Settings › App, which change of state is worth a message | **yes** |
| `updates.js` | `WBUpdates` | The app's own updates on the page: messages, the mark on the Settings button (`desktop/updater.js` does the work) | no |
| `design.js` | `WB`, `WBNotify`, `WBToast` | **Design** workspace (UI) | no |
| `grblsim.js` | `WBGrblSim` | Virtual GRBL 1.1, 4 axes (Control › *Try the simulator*); option `rabbit` answers the way the Rabbit GRBL 1.6.2 source does | **yes** |
| `homing.js` | `WBHoming` | Bounded search for the screw-head home targets before `$H` | **yes** |
| `grbl-sender.js` | `WBGrblSender` | GRBL sender: character-counting stream, ok/error matching, realtime bytes, status reports, alarms, resets, Pause and Stop of the job (protected) | **yes** |
| `control-reference.js` | `WBControlReference` | GRBL error, alarm and settings descriptions | no |
| `control-charts.js` | `WBControlCharts` | Run history charts | no |
| `preflight-core.js` | `WBPreflight` | Control's pre-flight check: the items the "Before starting" dialog shows (machine, plan, soft limits, `$100`, lid), which block Start, what the operator confirms | **yes** |
| `run-log-core.js` | `WBRunLog` | Control's run log: the entry of each run, the active-run record, the table's result text, the CSV, the batch production line | **yes** |
| `queue-core.js` | `WBQueue` | Control's job queue: the wire each item needs and where it changes, totals, the run button's words, rods and scrap, the nested order | **yes** |
| `run-screen-core.js` | `WBRunScreen` | What Control's run screen shows: the state pill, bend counter and progress, time left, bend ticks and list, the card of a stopped part, the status line | **yes** |
| `machine-settings.js` | `WBMachineSettings` | The GRBL `$` settings this machine expects (protected, every value pinned by a test), the match rule, what the first setup writes, the `$3` direction mask, the direction-test jogs; used by Control's setup wizard and `setup.js` | **yes** |
| `control.js` | `WBControl`, `WBHome`, `WBRun` | **Control** workspace: connection, homing, run screen, queue, run log (streams through `grbl-sender.js`); `WBControl.machine` is the API for `feed.js`, `mtest.js`, `setup.js` | no |
| `feed-core.js` | `WBFeedCore` | Feed monitor decisions: feed-length check (slip, jam, top-up), rod joint and rod change, probe move at the tail, interlock reason (protected) | **yes** |
| `feed.js` | `WBFeed*` | Pico feed monitor, Pico simulator (`SimFeed`), rod changes, closed-loop length, interlocks | no |
| `mtest.js` | `WBTests` | Machine tests (steps/mm, backlash, homing repeatability, speed) | no |
| `setup.js` | `WBSetup` | Automatic first setup of a new board (`$` settings) | no |
| `operator-core.js` | `WBOperator` | What Control's keys, safety bar and run screen buttons do in each machine and job state | **yes** |
| `bringup-core.js` | `WBBringup` | Bring-up checklist: steps, automatic checks from machine snapshots, slow-mode override bytes, report | **yes** |
| `bringup.js` | `WBBringupUI` | Control › *Bring-up checklist…*: watches the machine, draws the checklist, opens the first setup and machine tests | no |
| `sim-nest.js` | `WBSimNest` | Planner part: nesting parts on feed rods (`rodSim`, `nestRods`), by the rule the run uses at a rod joint (`jointCheck` in `feed-core.js`; a test compares them) | **yes** |
| `sim-accuracy.js` | `WBSimAccuracy` | Planner part: predicted accuracy of a part (`tolPredict`, Monte Carlo) | **yes** |
| `sim-kinematics.js` | `WBSimKinematics` | Planner part: feeding, fork and pins around the wire, the wire bent round the die, the pose of the tilting pin lift arm (`liftPose`) and how far its pins move along the feed (`liftDrift`) | **yes** |
| `sim-model.js` | `WBSimModel` | Planner part: the machine as the collision check sees it: boxes and cylinders of the built-in, imported or default machine, the five shapes that depend on the tooling, and what messages call a part (`partName`) | **yes** |
| `sim-shapes.js` | `WBSimShapes` | Planner part: that machine as flat arrays of numbers, with a tree of boxes over the shapes of each group (fixed, disc, pins, die, lift, head) | **yes** |
| `sim-distance.js` | `WBSimDistance` | Planner part: the distance from the wire to the machine at one moment and how far the move can go on. **The reference**: the quicker checks below must agree with it to the last bit | **yes** |
| `sim-beside.js` | `WBSimBeside` | Planner part: a bend beside a short leg, where the pins come near the wire past it: where the fork starts and ends, the disc's travel, how the wire follows the pushing pin, and whether a pin may run into the wire | **yes** |
| `sim-pose.js` | `WBSimPose` | Planner part: where the wire is, seen from each group of machine parts, at any moment of a move, and how much its way can curve | **yes** |
| `sim-notice.js` | `WBSimNotice` | Planner part: when the whole-move check finds the wire too close at some moment, whether the step by step simulation is sure to notice it | **yes** |
| `sim-clear.js` | `WBSimClear` | Planner part: the whole-move check: does the wire keep a distance from the machine during a whole move (`keeps`)? Answers yes, no, or "not sure" | **yes** |
| `sim-wire.js` | `WBSimWire` | Planner part: the wire at one step of a move, only the points that are asked for, with boxes round short runs of it | **yes** |
| `sim-track.js` | `WBSimTrack` | Planner part: the step by step simulation of a move from the few shapes that can matter next; same numbers as `sim-distance.js` | **yes** |
| `sim-moves.js` | `WBSimMoves` | Planner part: the move builders (feed, head turn, lift with the wire fed along, disc, several at once, bend and release) with the state at any moment and the speeds | **yes** |
| `sim-result.js` | `WBSimResult` | Planner part: what a move comes to (clear, closest approach, trace), worked out only as far as something asks for it, by the cheapest check that settles it, and kept (`forget` empties it) | **yes** |
| `sim-insight.js` | `WBSimInsight` | Planner part: where each piece of a part comes closest to the machine while it is made (Design's hover tips and colours) | **yes** |
| `sim-resume.js` | `WBSimResume` | Planner part: a part that was stopped goes on where it stopped: the place in the plan (`placeIn`), whether it can be finished (`canGoOn`), the way back when the machine was moved (`resumeWay`) | **yes** |
| `sim-part.js` | `WBSimPart` | Planner part: bend list from the bend points, stepped curves, CAM geometry, shape recognition | **yes** |
| `sim-notes.js` | `WBSimNotes` | Planner part: what `planGen` says in words: the part's notes and warnings, what the whole-part search changed, the bend speed note, what helps against a collision (`hitAdvice`), the number format `fx` | **yes** |
| `sim-score.js` | `WBSimScore` | Planner part: how good a plan is and which of two is better, asking for as few exact distances as settle it | **yes** |
| `sim-plan.js` | `WBSimPlan` | Planner part: the bend planner itself: `planGen` (greedy pass from each end, the whole-part search, the result) and `runPlan`'s phases, the prefix cache of part states. Builds and simulates moves through the functions `sim.js` hands it with `connect`; `opt.verdict` stops at the first collision (safe ranges, Where next) | **yes** |
| `sim.js` | `WBSim` | **Planner and simulator**: bend sequence, collision check, springback, G-code. Loads the `sim-*.js` parts above and re-exports what callers use | **yes** |
| `machproc.js` | `WBMach` | Machine STEP import (uses `occt-import-js` in `machworker.js`) | partly |
| `program-workers.js` | `WBProgramWorkers` | Planning worker pool and local fallback | no |
| `program-photo.js` | `WBProgramPhoto` | Bend-angle measurement from a photo | no |
| `program-insights.js` | `WBProgramInsights` | Program's hardware insights: what the wire hits across parts, the machine changes to try and what they fix | **yes** |
| `program-testpiece.js` | `WBProgramTestPiece` | The L-shaped test pieces of the springback calibration and of a new wire rod, planned like real parts, and their program (G-code) | **yes** |
| `program-calibration.js` | `WBProgramCalibration` | The springback calibration wizard: used angles, test angles, the test program (G-code), measured bends | **yes** |
| `program-measure.js` | `WBProgramMeasure` | Program › Measure: corrections from measured parts, the bends springback learns from, the rod test and its factor | **yes** |
| `setup-sheet.js` | `WBSetupSheet` | The setup sheet to print for the operator (an HTML file, so its German comes from code): wire, tooling, start, every bend, a picture | **yes** |
| `program.js` | `WBProgram`, `WBTool` | **Program** workspace: CAM UI, 3D playback, G-code export | no |
| `spotlight.js` | – | First-run tour of the three workspaces | no |
| `filedrop.js` | – | Window-wide drag-and-drop file opener (part imports and G-code preview) | no |
| `planworker.js` | – | Web worker that runs `sim.js` plans off the page | worker |
| `machine/wb5.json`, `wb5.mesh.txt` | – | Built-in machine (v5 visible parts) for the collision check and the 3D view; rebuild with `node tools/build-machine.js <step> app/machine/wb5`. Its nose is 7 mm shorter than in CAD version 16 (`tests/nozzle-nose.test.js` checks it) | data |

Pure engine code (`sim.js` and its `sim-*.js` parts, `grblsim.js`, `homing.js`, `grbl-sender.js`, `feed-core.js`, `importers.js`, `stepwire.js`, `stepexport.js`, `design-core.js`,
`design-shapes.js`, `design-fix.js`, `design-sketches.js`, `design-explain.js`, `design-library.js`, `next-step.js`, `view-sharpness.js`, `update-core.js`, `program-insights.js`, `program-testpiece.js`, `program-calibration.js`, `program-measure.js`, `setup-sheet.js`, `setup-backup.js`, `bringup-core.js`, `operator-core.js`, `preflight-core.js`, `run-log-core.js`, `queue-core.js`, `run-screen-core.js`, `machine-settings.js`, `safety-de.js`, `text-de.js`, `text-de-table.js`, `text-de-page.js`, `text-de-program.js`, `text-de-control.js`, `text-de-setup.js`, `text-de-design.js`) uses a UMD footer
(`module.exports` in Node, `window.WB*` in the page) and must not touch the DOM: that is what makes it
testable. Keep new engine logic there, not in the workspace files.

### `sim.js` in one paragraph

`S.cleanProfile(saved)` → machine/CAM profile `P` (defaults in `PDEF`). A part is
`{name, material, wireD, pts:[{x,y,z,r}]}` (bend points with bend radius; materials in `S.MATERIALS`).
`S.setBuiltinModel(machine.model)` loads the collision model. `S.plan(part, P, opt)` (or the generator
`S.planGen` for progress) returns the plan `R`; `S.summarize(R)` gives collisions (`coll`), warnings,
closest approach (`minC`), cycle time; `S.gcode(R)` writes Rabbit GRBL G-code. The whole-part search
is time-bounded by default; pass `opt.optimize = {ms, max}` (or `false`) for repeatable results.
See `tests/sim.golden.test.js` for a working example. `index.html` and `planworker.js` load the
`sim-*.js` parts before `sim.js`, in the same order (`tests/app.test.js` checks it); Node `require`s them.

### The collision check

A plan checks hundreds of moves, so `sim-result.js` asks the cheapest check that settles the question: the whole-move
check (`sim-clear.js`), then the distances at the two ends of the move, then the step by step simulation
(`sim-track.js`). The walk in `sim-distance.js` defines the right answer. **All of them give the same results to the
last bit**: verdicts, closest approach and its place, and the simulated moments. A change in one of these files must keep
that, or change the reference too and be treated as a planner change. The tests compare them on the example parts, on
random parts and on made-up machines with parts right beside the wire (`oddMachine` in `tests/helpers.js`), which finds
mistakes the real machine never shows: `sim-clear`, `sim-track`, `sim-result`, `sim-insight`, `sim-verdict` and
`sim.golden`. What is kept between plans (moves, distances, flat models) belongs to one machine: call `forget` when the
machine changes.

The pins that bend the wire touch it by design, so a bend and its release don't count them. Beside a short leg they do as
soon as `sim-beside.js` says that one may run into the wire (`pins`). What the G-code really makes is checked by a machine
of its own in the tests, `tests/wire-machine.js`: it knows nothing of the planner's geometry, keep it that way.

## Machine conventions (do not guess these)

- Axes: **X** wire feed (mm, running total of wire fed, zeroed with `G92 X0` at the trim cut; no switch),
  **Y** pin lift (mm at the pin centre, 0 = down, 10 = up; v5 tilts the arm about x −185, z −45), **Z** bend disc (°, ±155), **A** head rotation (°).
- Homing on Y, Z, A with one screw-head target each (inductive sensors, active only at the target): `$21=0`
  (hard limits off), `$22=1`, `$23=14`, `$131=12`, `$132=20`, `$133=20` (bound the `$H` seek). The app finds each
  target with short jogs before `$H`, so it saves the last Z and A after every move.
- Inlet wire sensor is on the GRBL probe input (`Pn:P`); the rod tail is found with `G38.5`.
- Tooling sets T1–T5 change `$100` per wire gauge. Wire 0.5–5 mm in 0.25 mm steps.
- Full details: `docs/app-plan.md` ("CAD v2.8 status"), `docs/program-cam.md`, `docs/feed-control.md`.

## German interface

`i18n.js` translates what the page shows after it is drawn, and writes decimal commas. So **code must never read
on-screen text for its logic**: use state or data attributes, or `el.dataset.en || el.textContent` (i18n.js keeps
the English there). Mark text that must stay as it is with `translate="no"`. `tests/electron/german.test.js` runs
the whole L bracket job in German to catch a slip.

Text that does not pass the page gets its German from code, with `WBU.say(text)` (German with decimal commas, or
the text as it is in English): a notification, a name the app gives (an example, a copy), the drawing sheet. With a
place, `WBU.say(text, 'drawing')`, only the rows of that place count (`drawing: Front` in a `text-de-*.js` table), so a
user's own words are never taken for the app's. The console's own notes use `WBI18N.t` (numbers keep their point).
The Electron shell has its own table, `desktop/text.js` (window menu, file types, message boxes). On a first start
with nothing stored, `ui.js` takes the language from the system. G-code with its comments, what the board says, the
run log CSV, the bring-up report and the diagnostics stay English.

**A new text needs its German**: `tests/text-de-code.test.js` reads the texts in the app's code and fails on one that has
none or keeps English words. In a row of a `text-de-*.js` table `{n}` is a number and `{t}` a name or a reason the app
writes (looked up in all tables and labels). `{}` stays as it is: only for what the user typed or the board says.

## Persistence

Settings live in `localStorage` under `wirecam.*` keys; `host.js` mirrors them to
`<app data>/data/settings.json` through `desktop/store.js`. The parts library is stored as
`data/parts/*.json` through `WBHost.parts`. In the browser version (`webhost.js`) the settings stay in
`localStorage` and the parts go to IndexedDB (`wire-bender` / `parts`). Changing a stored shape needs a migration in the `clean*`
function that reads it (`cleanProfile`, `cleanC`, …), because users' existing files must keep loading.

## Testing a change

1. `npm run check` (lint + format check + type check + tests). If lint reports unused baseline entries because you fixed
   old findings, run `npm run lint:prune` and commit the smaller `eslint-suppressions.json`.
2. For UI or Control changes run `npm run test:e2e`. It connects to the built-in simulator, homes it,
   plans the L bracket and runs it through the on-screen prompts. The test uses a temporary Electron profile
   with native serial disabled. On Linux without a display, use `xvfb-run --auto-servernum npm run test:e2e`.
   If you touched anything the browser version shares (`webhost.js`, `host.js`, `WBHost` call sites, `web/`),
   also run `npm run test:web` (headless Chromium; `WB_CHROMIUM=<path>` uses another Chromium binary).
3. Use `npm start` to exercise UI changes outside that workflow. Other coverage gaps include SVG import,
   the Pico simulator (`SimFeed` in `feed.js`), firmware, and real hardware.

## Docs to keep in step

- Code changes that affect behaviour the user sees: add a line to the change log in
  `docs/app-run-mode-and-tools.md`.
- Hardware-dependent assumptions go on the "Not yet verified on the real machine" list in the same file.
- A finished step of `docs/code-quality-plan.md`: mark it done there, with the pull request number.
- A new module: the module map above, the table in `CONTRIBUTING.md`, `APP_GLOBALS` in `eslint.config.js`,
  and `tsconfig.json` and the `test:coverage` list in `package.json` when it is an engine file.
