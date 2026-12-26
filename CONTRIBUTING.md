# Contributing

Thanks for helping. This is a DIY machine, so the most valuable contributions are often **test reports from real hardware**: what worked, what didn't, with the `$I` / `$$` output and the G-code involved.

## Ways to help

- **Report a bug or a machine result:** open an issue with the template. Include your OS, desktop app or browser version, the part (File › Export library) and, for machine problems, the console log from Control.
- **Test on hardware:** the items under "Not yet verified on the real machine" in [docs/app-run-mode-and-tools.md](docs/app-run-mode-and-tools.md#not-yet-verified-on-the-real-machine) are the open list.
- **Code:** fixes and features in `app/` or `firmware/`.
- **Docs:** corrections, photos, build notes.

## Working on the app

The app (`app/`) is plain HTML and JavaScript with no build step. It runs inside the Electron shell in `desktop/`. You need Node.js 22.13+.

```sh
npm install
npm start          # run the app
npm run check      # lint + format check + type check + tests (run before every pull request)
npm run format     # Prettier: fixes what the format check reports
npm run test:e2e   # Electron smoke test (requires a display or Xvfb on Linux)
npm run web        # the same app in a browser tab (design and simulators only), http://localhost:8137
npm run test:web   # browser smoke test (headless Chromium)
```

AI coding agents: read [CLAUDE.md](CLAUDE.md) first.

The rules for new code are in [docs/coding-standards.md](docs/coding-standards.md): where code goes, size
limits, naming, error handling, types and tests. The clean-up plan for the older code is
[docs/code-quality-plan.md](docs/code-quality-plan.md).

Where things live (in `app/` unless noted):

| File | Purpose |
|---|---|
| `../desktop/` | Electron shell: window, native serial, disk storage, file dialogs, the app's own updates |
| `../web/` | Local server for the browser version (`npm run web`): design and simulators only, no machine control |
| `webhost.js` | Stands in for the desktop shell in a browser tab (parts in IndexedDB, downloads, no serial) |
| `host.js` | Mirrors settings to disk through the desktop shell |
| `index.html`, `styles.css` | Page markup and styles |
| `design.js`, `design-examples.js` | **Design** workspace and starter parts |
| `design-core.js` | Design's part logic: part records, live check, parameter formulas, dimension locks (no DOM, also runs in Node) |
| `design-shapes.js` | Design › Shapes: the parametric shapes (no DOM, also runs in Node) |
| `design-sketches.js` | Design's small SVG drawings: machine silhouettes, collision rule facts, example thumbnails (no DOM, also runs in Node) |
| `design-explain.js` | What Design's background simulation found, in words (no DOM, also runs in Node) |
| `design-library.js` | The parts library's decisions: search, sort, records, versions, import (no DOM, also runs in Node) |
| `next-step.js` | The next-step button's decision and words (no DOM, also runs in Node) |
| `view-sharpness.js` | How sharp Design's and Program's 3D views draw while moving and when still (no DOM, also runs in Node) |
| `update-core.js`, `updates.js` | The app's own updates on the page: the words (no DOM, also runs in Node), the messages and the lines in Settings › App |
| `design-fix.js` | Design's geometry helper decisions: what may change to clear a collision, in words (no DOM, also runs in Node) |
| `sim.js` | Bend planner and simulator (no DOM, also runs in Node). Its sections load before it: `sim-vector.js`, `sim-travel.js` (which bends the head can turn to, also for Design's live check), `sim-nest.js`, `sim-accuracy.js`, `sim-kinematics.js`, `sim-part.js`, `sim-notes.js`, `sim-score.js`, `sim-plan.js`, `sim-resume.js` (a stopped part goes on), and the collision check in the next row |
| `sim-model.js`, `sim-shapes.js`, `sim-distance.js`, `sim-beside.js` (the pins beside a short leg), `sim-pose.js`, `sim-notice.js`, `sim-clear.js`, `sim-wire.js`, `sim-track.js`, `sim-moves.js`, `sim-result.js`, `sim-insight.js` | The planner's collision check: the machine model, the moves, the distance from the wire to the machine, and the quicker checks that must give the same results (no DOM, also runs in Node; "The collision check" in [CLAUDE.md](CLAUDE.md)) |
| `program.js` | **Program** workspace (CAM UI, 3D playback, G-code) |
| `program-workers.js`, `planworker.js` | Worker pool and off-page planning |
| `program-photo.js` | Bend-angle measurement from photos |
| `program-insights.js` | Program's hardware insights: hits across parts, machine changes and what they fix (no DOM, also runs in Node) |
| `program-testpiece.js` | The test pieces of the springback calibration and of a new wire rod, planned like real parts, and their program (no DOM, also runs in Node) |
| `program-calibration.js` | The springback calibration wizard's angles, test program and bends (no DOM, also runs in Node) |
| `program-measure.js` | Program › Measure: corrections, learned bends, the rod test (no DOM, also runs in Node) |
| `setup-sheet.js` | The setup sheet to print for the operator, in the interface language (no DOM, also runs in Node) |
| `grblsim.js` | Built-in GRBL simulator (no DOM, also runs in Node) |
| `homing.js` | Search for the screw-head home targets before `$H` (no DOM, also runs in Node) |
| `grbl-sender.js` | GRBL sender: streaming, ok/error matching, realtime bytes, alarms, Pause and Stop (no DOM, also runs in Node; protected) |
| `preflight-core.js` | Control's pre-flight check: what blocks Start and what the operator confirms (no DOM, also runs in Node) |
| `run-log-core.js` | Control's run log entries, CSV and batch figures (no DOM, also runs in Node) |
| `queue-core.js` | Control's job queue: wire changes, totals, run button words, rod use and nesting (no DOM, also runs in Node) |
| `safety-de.js` | The safety text in German: "Before starting" items, refusals, program prompts and alarms (no DOM, also runs in Node) |
| `text-de.js` | The changing text of a normal job in German: Design's checks, the next step, the geometry helper, Program's notes and bend list, Control's status and run screen (no DOM, also runs in Node) |
| `text-de-table.js` | The table format of the `text-de-*.js` modules: rows of English and German with slots for what changes (no DOM, also runs in Node) |
| `text-de-page.js` | The page's own text in German: hover help, names for screen readers, list options and explanations in `index.html` (no DOM, also runs in Node) |
| `text-de-design.js` | Design's text in German beyond the checks and fixes: menus, dialogs, sketch hints, locks, collision rules, geometry helper, library, imports, drawing dialog, shortcuts, tour (no DOM, also runs in Node) |
| `text-de-setup.js` | The text of Control's machine setup in German: first setup, machine tests, bring-up checklist, GRBL error, alarm and setting descriptions (no DOM, also runs in Node) |
| `text-de-control.js` | Control's text in German beyond the run of a job: status messages, the Expert panels, the feed monitor, the queue and run log (no DOM, also runs in Node) |
| `text-de-program.js` | Program's text in German beyond the plan: the Settings dialog's fields, Tooling, Machine, Measure, the calibration wizard, the photo measurement, the plan search (no DOM, also runs in Node) |
| `run-screen-core.js` | What Control's run screen shows: state pill, progress, bends list, status line (no DOM, also runs in Node) |
| `machine-settings.js` | The GRBL `$` settings this machine expects, their match rule, the direction mask and test jogs (protected; no DOM, also runs in Node) |
| `control.js` | **Control** workspace (connection, jog, homing, run screen; streams through `grbl-sender.js`) |
| `control-reference.js`, `control-charts.js` | GRBL descriptions and run history charts |
| `feed-core.js` | Feed monitor decisions: feed-length check, rod joint and rod change, interlock reason (no DOM, also runs in Node; protected) |
| `feed.js` | Feed monitor (Pico), rod changes, closed-loop length (decides through `feed-core.js`) |
| `setup.js` | Automatic first setup of a new board |
| `mtest.js` | Machine tests (steps/mm, backlash, homing repeatability, top speed) |
| `operator-core.js` | Operator controls: which key presses hold, stop or jog, the safety bar and the run screen buttons per state (no DOM) |
| `bringup-core.js`, `bringup.js` | Bring-up checklist for the first power-on (steps, automatic checks and report in the core file, no DOM) |
| `stepwire.js`, `importers.js` | STEP / DXF / SVG / LRA import |
| `stepexport.js` | Wire part to a STEP solid (no DOM, also runs in Node) |
| `drawing.js` | 2D drawings (SVG/PDF) |
| `machproc.js`, `machworker.js` | Machine STEP import (uses occt-import-js) |
| `machine/` | Built-in machine model for the collision check |
| `ui.js`, `feel.js`, `i18n.js` | Messages, switches, German translation |
| `decimal-input.js` | Decimal comma in number fields |
| `filedrop.js` | Dropping a file anywhere on the window |
| `spotlight.js` | First-run tour |
| `diag.js` | Crash catcher and the diagnostics report (the report also runs in Node) |
| `setup-backup.js` | What a setup backup holds and how each setting is checked on import (no DOM, also runs in Node) |

Before you open a pull request:

1. Run `npm run check` (ESLint, the type check and the Node test suite in `tests/`). CI runs the same on every
   pull request. Lint is stricter than the older code: the older findings are listed in
   `eslint-suppressions.json`, and that list may only shrink.
2. Run `npm run test:e2e` for UI or Control changes. This opens a temporary Electron profile, homes the simulator, and plans and runs the L bracket.
3. Try any UI changes outside that workflow in the app (`npm start`) and check the DevTools console for errors.
4. If you touch `sim.js` or one of its `sim-*.js` parts, the golden tests compare every example part (Design › Shapes › Examples) with `tests/golden/`: collisions, closest approach, cycle time and G-code. If the change is intended, run `npm run test:golden:update` and explain the `tests/golden/` diff in the pull request.
5. Keep `app/` offline and runnable straight from the folder without a bundler.

The headless tests cover the planner (`sim.js`), the GRBL simulator (`grblsim.js`), the importers and static checks on `index.html`. CI runs the Electron smoke test in a separate job.

## Safety

This software moves a machine that bends steel. Changes to homing, limits, streaming, feed hold or the E-stop handling need extra care: describe how you tested them, and test on the simulator first.

## Pull requests

- One topic per pull request, with a short description of what and why.
- Follow [docs/coding-standards.md](docs/coding-standards.md). Keep formatting and clean-up out of behaviour changes.
- By contributing you agree that your code is licensed under GPL-3.0-or-later and your hardware/documentation changes under CERN-OHL-S-2.0, like the rest of the project.
