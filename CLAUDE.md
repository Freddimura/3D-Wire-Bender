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
npm install                 # Node 22+
npm start                   # run the desktop app (Electron)
npm run web                 # serve the app for a browser tab at http://localhost:8137 (design + simulators only)
npm run check               # lint + headless tests: run this before you call a change done
npm test                    # node --test "tests/*.test.js" (~25 s, no browser, no Electron)
npm run test:e2e             # launch Electron and run an example on the built-in simulator
npm run test:web             # the same run in Chromium against the browser version
npm run lint                # ESLint, correctness rules only
npm run test:golden:update  # regenerate tests/golden/ after an INTENDED planner change
npm run dist:win            # build the installer (dist:mac on a Mac)
```

CI (`.github/workflows/ci.yml`) runs `lint` and `test` on Ubuntu and Windows for every push to `main`
and every pull request. The Electron smoke test runs in a separate Ubuntu job using Xvfb, and the
browser smoke test in another.
`build.yml` builds installers on `v*` tags only, and signs each platform when its secrets exist (`docs/signing.md`).

If `npm install` leaves Electron without its binary (npm 11 can skip install scripts:
"Electron failed to install correctly"), run `node node_modules/electron/install.js`.

## Hard rules

- **Safety first.** This software moves a machine that bends steel. Do **not** change any of the following
  without the user's explicit go-ahead, and say how you tested it (simulator first):
  - homing (`control.js`, section "homing for CAD v3", and `homing.js`),
  - streaming and the character-counting protocol, feed hold, cycle start, soft reset and E-stop handling,
  - GRBL `$` settings written by the first setup (`setup.js`) or their expected values,
  - alarms and interlocks (`feed.js`: driver alarm, lid, E-stop gate, `WBFeedGate` / `WBFeedBlock`),
  - `firmware/pico/main.py` and its serial protocol (documented at the top of the file and in `docs/feed-control.md`).
- **The app stays offline and build-free.** `app/` runs as-is: classic `<script>` tags, no bundler, no
  npm packages in `app/`, no CDN or network loads (CSP in `index.html` enforces `'self'`). Vendored
  libraries live in `app/vendor/`. Do not add a build step.
- **Planner changes are behaviour changes.** If you touch `sim.js`, `npm test` will fail on the golden
  files when the G-code, collisions, closest approach or cycle time move. If the change is intended, run
  `npm run test:golden:update` and summarise the `tests/golden/` diff for the user; never update the
  golden files just to make a failing test pass.
- **Match the existing code style.** Keep formatting changes outside behaviour diffs.
  Use `git blame --ignore-revs-file .git-blame-ignore-revs` to skip the one-time JavaScript formatting commit.
- Commit or push only when asked. One topic per pull request.

## Layout

| Path | What |
|---|---|
| `desktop/` | Electron shell: `main.js` (window, `app://` protocol, menus, IPC), `preload.js` (exposes `window.WBHost`), `serial.js` (native serialport), `store.js` (atomic disk storage), `static.js` (reads the files in `app/`, shared with `web/`). CommonJS. |
| `web/` | `serve.js`: local static server for the browser version (`npm run web`). No serial, so no machine control. CommonJS. |
| `app/` | The whole UI and engine, loaded by `app/index.html`. |
| `tests/` | Node tests and planner snapshots in `tests/golden/`. The Playwright Electron smoke test lives in `tests/electron/`, the browser one in `tests/web/`. |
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
| `ui.js` | `WBMsg`, `WBAsk`, `WBStatus`, `WBU` | Messages, dialogs, status line, shared helpers (`esc`, `LS`) | no |
| `feel.js` | `WBBusy` | Switches, busy indicators | no |
| `vendor/three/*` | `THREE` | 3D rendering | no |
| `stepwire.js` | `WBStep` | STEP → bend points, radii, wire diameter | **yes** |
| `stepexport.js` | `WBStepOut` | Wire part → exact STEP solid (cylinders, torus bends, end caps) | **yes** |
| `importers.js` | `WBImp` | DXF, SVG (browser only), LRA import | **yes** (not SVG) |
| `drawing.js` | `WBDraw` | 2D drawings (SVG/PDF) | no |
| `index.html`, `styles.css` | – | Page markup and styles | n/a |
| `decimal-input.js` | – | Accepts a decimal comma in number fields | no |
| `design-examples.js` | `WBExamples` | Starter parts shared with the planner tests | **yes** |
| `setup-backup.js` | `WBSetupBackup` | Setup backup: which settings go in, how each is checked on import | **yes** |
| `design-core.js` | `WBDesignCore` | Design's part logic: part/machine records, live check (`compute`), bend arcs, parameter expressions, dimension locks | **yes** |
| `design-shapes.js` | `WBShapes` | Design › Shapes: the parametric shapes and their bend points | **yes** |
| `design.js` | `WB`, `WBNotify`, `WBToast` | **Design** workspace (UI) | no |
| `i18n.js` | `WBI18N` | German interface: rewrites the shown text from a table, keeps the English in `data-en` | no |
| `grblsim.js` | `WBGrblSim` | Virtual GRBL 1.1, 4 axes (Control › *Try the simulator*) | **yes** |
| `homing.js` | `WBHoming` | Bounded search for the screw-head home targets before `$H` | **yes** |
| `control-reference.js` | `WBControlReference` | GRBL error, alarm and settings descriptions | no |
| `control-charts.js` | `WBControlCharts` | Run history charts | no |
| `control.js` | `WBControl`, `WBHome`, `WBRun` | **Control** workspace: GRBL sender, homing, run screen, queue, run log | no |
| `feed.js` | `WBFeed*` | Pico feed monitor, Pico simulator (`SimFeed`), rod changes, closed-loop length, interlocks | no |
| `mtest.js` | `WBTests` | Machine tests (steps/mm, backlash, homing repeatability, speed) | no |
| `setup.js` | `WBSetup` | Automatic first setup of a new board (`$` settings) | no |
| `sim.js` | `WBSim` | **Planner and simulator**: bend sequence, collision check, springback, G-code | **yes** |
| `machproc.js` | `WBMach` | Machine STEP import (uses `occt-import-js` in `machworker.js`) | partly |
| `program-workers.js` | `WBProgramWorkers` | Planning worker pool and local fallback | no |
| `program-photo.js` | `WBProgramPhoto` | Bend-angle measurement from a photo | no |
| `program.js` | `WBProgram`, `WBTool` | **Program** workspace: CAM UI, 3D playback, G-code export | no |
| `spotlight.js` | – | First-run tour of the three workspaces | no |
| `filedrop.js` | – | Window-wide drag-and-drop file opener (part imports and G-code preview) | no |
| `planworker.js` | – | Web worker that runs `sim.js` plans off the page | worker |
| `machine/wb2.json`, `wb2.mesh.txt` | – | Built-in machine model for the collision check | data |

Pure engine code (`sim.js`, `grblsim.js`, `homing.js`, `importers.js`, `stepwire.js`, `stepexport.js`, `design-core.js`,
`design-shapes.js`, `setup-backup.js`) uses a UMD footer
(`module.exports` in Node, `window.WB*` in the page) and must not touch the DOM: that is what makes it
testable. Keep new engine logic there, not in the workspace files.

### `sim.js` in one paragraph

`S.cleanProfile(saved)` → machine/CAM profile `P` (defaults in `PDEF`). A part is
`{name, material, wireD, pts:[{x,y,z,r}]}` (bend points with bend radius; materials in `S.MATERIALS`).
`S.setBuiltinModel(machine.model)` loads the collision model. `S.plan(part, P, opt)` (or the generator
`S.planGen` for progress) returns the plan `R`; `S.summarize(R)` gives collisions (`coll`), warnings,
closest approach (`minC`), cycle time; `S.gcode(R)` writes Rabbit GRBL G-code. The whole-part search
is time-bounded by default; pass `opt.optimize = {ms, max}` (or `false`) for repeatable results.
See `tests/sim.golden.test.js` for a working example.

## Machine conventions (do not guess these)

- Axes: **X** wire feed (mm, running total of wire fed, zeroed with `G92 X0` at the trim cut; no switch),
  **Y** pin lift (mm, 0 = down, 10 = up), **Z** bend disc (°, ±155), **A** head rotation (°).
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

## Persistence

Settings live in `localStorage` under `wirecam.*` keys; `host.js` mirrors them to
`<app data>/data/settings.json` through `desktop/store.js`. The parts library is stored as
`data/parts/*.json` through `WBHost.parts`. In the browser version (`webhost.js`) the settings stay in
`localStorage` and the parts go to IndexedDB (`wire-bender` / `parts`). Changing a stored shape needs a migration in the `clean*`
function that reads it (`cleanProfile`, `cleanC`, …), because users' existing files must keep loading.

## Testing a change

1. `npm run check` (lint + tests).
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
