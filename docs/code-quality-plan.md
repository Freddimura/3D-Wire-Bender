# Code quality audit and plan

Dated 2026-12-11, against `main` at `c7d4215` (after the bug audit and pull requests 25 to 43).
This is about how the code is built, not about bugs: the bug audit is a separate report. The rules for new
code are in [coding-standards.md](coding-standards.md).

## Summary

The engine is in good shape: it has no DOM, it runs in Node, it is tested, and planner output is pinned by
golden files. The desktop shell is small and clean. Copy-paste is low (1.4 % of the JavaScript).

The weak point is the three workspace files and the planner's main function. Most of the safety-critical
logic (streaming, the job state, the feed-length loop, the interlock decision) sits inside DOM code where
no Node test can reach it. That is the most valuable thing to fix, and it needs the owner's go-ahead
because it is protected code.

## Numbers

| What | Now |
|---|---|
| First-party code | 31,700 lines of JavaScript in `app/`, 965 in `desktop/`, 5,100 in `tests/`, 7,466 lines of CSS, 2,084 of HTML, 288 of firmware |
| Largest files | `design.js` 9,726, `program.js` 4,857, `sim.js` 4,050, `control.js` 3,762, `feed.js` 1,233 |
| Functions over the complexity limit (20) | 89. Worst: `planGen` 168, `runNow` 142, `runPlan` 128, `clearance` 91, `SimGrbl.exec` 82 |
| Functions over 150 lines | 21. Worst: `planGen` 1,034 lines, `runPlan` 560 |
| Node tests | 168, all passing, 10 s |
| Engine line coverage | 80 % (`stepexport.js` 99, `homing.js` 98, `store.js` 93, `stepwire.js` 91, `grblsim.js` 89, `importers.js` 77, `sim.js` 74) |
| Workspace files with Node tests | none (`control.js`, `program.js`, `feed.js`, `mtest.js`, `setup.js`; `design.js` 6 %) |
| Electron and browser tests | 18, on Ubuntu only. The app ships on Windows and macOS |
| Findings under the new lint rules | 379, recorded in the baseline. 148 in `design.js`, 62 in `sim.js` |
| Type errors with a JSDoc type check | 0 in the 12 files now checked, 26 in `sim.js`, the DOM files not tried |
| Files off the Prettier format | 30 of 59 (most of the lines are in the tests) |
| Dependencies | Electron 35 (current is 45), `electron-builder` 25 (26), `serialport` 12 (13). `npm audit`: 0 findings in the runtime dependency (`serialport`), 24 in development and build tools, Electron 35 among them |

## What is good

- Pure engine files with a UMD footer and Node tests. `homing.js` shows the pattern works for safety code.
- Golden files for 10 example parts, two wires and two planner modes: planner refactors are safe to try.
- Every stored value goes through a `clean*` function. The desktop shell has context isolation, a sandbox,
  a path-checked file server and atomic writes.
- File headers explain what each file is for. No `TODO` debt, one `eslint-disable` in the whole code base.
- CI already runs lint and tests on Ubuntu and Windows, and two smoke tests.

## What needs work

| # | Finding | Evidence |
|---|---|---|
| F1 | Safety logic is inside DOM code and has no unit tests | The GRBL sender (queue, character counting, `ok`/`error` handling, feed hold on error) is `control.js` 182 to 587, mixed with `toast` and `log`. The feed-length loop is `gate()` in `feed.js` (176 lines, complexity 69). Both are covered only by three Electron tests. |
| F2 | The job state machine is implicit | `job.state` is compared with a string in 74 places across 5 files. Nothing lists the allowed transitions. |
| F3 | Very large functions | `planGen` is 1,034 lines. `runNow` builds the whole run screen in 223 lines, with a ternary chain more than ten levels deep for one label. |
| F4 | Very large files | Four files over 3,700 lines, each one closure, so everything inside can reach everything else. `styles.css` is one 7,466-line file. |
| F5 | Modules reach into each other | `feed.js`, `mtest.js` and `setup.js` use `WBControl._int`, which hands out 18 internals including the live GRBL state object. `control.js` also owns workspace switching for the whole app. |
| F6 | Helpers are copied | `$` in 7 files, `fx` in 5, `DEG` in 4, `clamp` in 3, `toast` and `GAUGES` in 2. Vector maths in `sim.js`, `importers.js`, `stepwire.js` and `stepexport.js`. `launch()` in 5 Electron tests. |
| F7 | Short names | `G`, `M`, `P`, `R`, `S`, `T`, `j`, `c`, `st`, `pl`. `M` means two different things in `sim.js` and `design.js`. |
| F8 | No types | No JSDoc types anywhere. The core shapes (part, profile, plan, job) are documented in prose only. `sim.js` hangs extra properties on arrays (`pts.idx`, `pts.rad`). |
| F9 | Errors swallowed | 86 empty blocks, mostly `catch (e) {}` with no reason given. |
| F10 | HTML is built from strings | 183 `innerHTML =` assignments, 81 inline `style="…"` in JavaScript and 67 in `index.html`. Each one relies on a hand-placed `esc()`. |
| F11 | Storage keys are string literals | 31 `wirecam.*` keys as string literals in 7 files. The list of what is stored does exist: `SETUP_BACKUP_KEYS` in `setup-backup.js` names every key that goes into a setup backup, with its check, and a test in `tests/setup-backup.test.js` fails when a key in `app/` is in neither that list nor the test's list of keys that stay out. (The first version of this audit missed that test.) |
| F12 | Strict mode is missing in 9 files | Including `design.js` and `importers.js`. |
| F13 | Test gaps | `tolPredict`, `calPlan`, `nestRods`, `rodSim` and `insight` in `sim.js` have no test. `drawing.js` 25 %, `machproc.js` 54 %. The Pico firmware has none. One Electron test is 740 lines long. 8 `waitForTimeout` calls. |
| F14 | Tooling drift | The formatting commit in `.git-blame-ignore-revs` was squashed, so the hash is not in `main`. No Prettier config existed. CSP allows `'unsafe-inline'` scripts although the page has none. |
| F15 | Old Electron | Ten major versions behind. Electron only patches the latest three. |

## Plan

In priority order. Each step is its own pull request. "Protected" means the step changes code under the
safety rule in `CLAUDE.md` and starts only with the owner's go-ahead, simulator-tested.

### Step 0: guard rails (this pull request)

Stricter lint with a baseline that may only shrink, a JSDoc type check on the clean files, a coverage floor
for the engine, Prettier and editor config, a pull request template, Dependabot, and the coding standards.
No behaviour change. From here on, new code cannot add to F3, F4, F9 or F12.

### Step 1 to 5: mechanical clean-up (low risk, small diffs)

| Step | Work | Fixes | Notes |
|---|---|---|---|
| 1 | ~~One formatting commit with Prettier, add its hash to `.git-blame-ignore-revs`, turn on `format:check` in CI~~ | F14 | **Done** for 36 files (commit `b8ef34c`, merged without squashing): the syntax tree of every file is the same before and after. `format:check` runs in CI and in `npm run check`. `app/control.js` and `app/homing.js` followed in their own formatting commit once the owner agreed, so no file is left out. |
| 2 | Burn down the easy part of the lint baseline: `prefer-const` (39), `no-var` (14), unused variables (5), `radix`, a reason or a real handler in each empty `catch` (86), shadowed names (58) | F9 | Leaves about 170 findings, all size and complexity. **Part 1 done** (379 to 312): every file that no open pull request touched and that is not protected. **Part 2 done** for `design.js` (147 findings to 79, of which 32 are size and complexity): `const`, unused names and a reason in each empty `catch`. Its 35 shadowed names and 6 functions made in loops sit in the long functions of step 12 and are renamed there, and 6 `var` stay because turning them into `let` could change when the name exists. Left: `control.js` (20), and a few in `i18n.js`, `grblsim.js`, `mtest.js`, `feed.js`, `homing.js`, `setup.js`, `main.js`, `serial.js`. The last five are protected or beside protected code and wait for a go-ahead. Six shadowed names deep inside `planGen` and `program.js` wait for steps 11 and 13. |
| 3 | ~~`'use strict'` in the 9 files that lack it~~ | F12 | **Done in pull request 54.** `decimal-input.js`, `drawing.js`, `feel.js`, `importers.js`, `design.js` and `i18n.js` have it at the top of their wrapper function, the two workers at the top of the file. `control-charts.js` and `program-workers.js` were strict already (file-level directive, which lint now accepts for them). The Electron tests, the German run included, pass. |
| 4 | One copy of each helper: DOM helpers in `WBU`, vector maths in one engine file, one `launch()` and page helpers for the Electron tests | F6 | **App side, part 1 done (PR 60):** `fx`, `clamp`, `sleep`, `GAUGES` and `esc` have one copy in `WBU` for feed, setup, mtest, control, design and program, and `machproc.js` has one `bbox`. Still to do: `$`, `DEG`, `toast`, and the vector maths in one engine file. **Test side done:** `tests/electron/helpers.js` has the one `launch()` and `seedSettings()`, used by all eight Electron test files. Shared page helpers (connect to the simulator, home, plan) are not done yet. |
| 5 | Named constants for the `wirecam.*` keys instead of string literals | F11 | The list of keys is there already (see F11), so only the literals are left. Low value on its own: do it file by file together with steps 10 to 13, not as a pull request of its own. |

### Step 6 to 9: make the safety code testable (highest value, protected)

| Step | Work | Fixes | Notes |
|---|---|---|---|
| 6 | Move the GRBL sender out of `control.js` into a DOM-free engine file (`grbl-sender.js`): queue, character counting, acknowledgements, realtime bytes, alarm handling. First a pure move with callbacks for `log` and `toast`, checked by the Electron run-safety tests. Then Node tests against `grblsim.js`: buffer never overfilled, `error:` holds the machine, Stop flushes, alarm pauses, nothing slips between program lines | F1 | **Done in pull request 77** (with the owner's go-ahead): `app/grbl-sender.js` holds the sender as a class that reaches the app only through callbacks; `control.js` keeps connection, homing, the run screen and `startJob`. `tests/grbl-sender.test.js` streams to the simulator on a fake clock (17 tests). Found on the way: when Stop ends normally (the board reports the hold), the run log entry of the part is never closed. Fixed in its own pull request. |
| 7 | An explicit job state machine in that file: named states, one transition function, illegal transitions refused and logged | F2 | **Done in pull request 79**: `JOB` names the states, `JOB_EVENTS` is the table, `jobEvent` the one transition (also `WBControl.jobEvent` for `feed.js`). The comparisons in `control.js`, `feed.js`, `mtest.js` and `setup.js` use the names; three read-only ones in `design.js` are left. |
| 8 | The same for `feed.js`: the feed-length loop (`gate`) and the interlock decision (`WBFeedBlock`) as pure functions of (job, GRBL state, monitor state), with Node tests for slip, jam, rod joint, lost monitor, E-stop, lid and driver alarm | F1 | **Done in pull request 80**: `app/feed-core.js` holds the decisions as pure functions (`feedCheck`, `jointCheck`, `rodChange`, `probeDue`, `blockReason`, …); `feed.js` keeps the state, the waits and the dialogs. `tests/feed-core.test.js` (14 tests). Checked against the old inline code on 1.2 million random inputs: same answers. |
| 9 | Replace `WBControl._int` with a small named API (send, realtime, state reads, job control) | F5 | **Done in pull request 81**: `WBControl.machine` (frozen, each call commented) replaces `_int`. The three writes into the live state from other files go through `forgetHome()` and `forgetSettings()`; `WBControl.jobEvent` moved into it. The realtime bytes in `control.js` and `feed.js` use `WBGrblSender.RT` (`JOG_CANCEL` and the feed override bytes were added). |

### Step 10 to 13: break up the large files

| Step | Work | Fixes | Notes |
|---|---|---|---|
| 10 | `design.js` split | F4 | Started in pull request 43 (`design-core.js`, `design-shapes.js`, `setup-backup.js`): 9,726 lines are left. Continue section by section. Pull request 82: the geometry helper's decisions (`design-fix.js`, 9 Node tests). Pull request 83: the small SVG drawings (`design-sketches.js`, 5 Node tests). Pull request 84: the collision explanations in words (`design-explain.js`, 5 Node tests). Pull request 85: the next-step button's decision (`next-step.js`, 6 Node tests); Design now reads the machine through `WBControl.machine`. Pull request 86: the parts library's decisions (`design-library.js`, 9 Node tests). |
| 11 | `sim.js`: split `planGen` and `runPlan` into named phases (prepare, order search, per-bend move building, checks), then split the file along its existing sections (tooling and materials, accuracy and calibration, nesting, collision model and distance, kinematics, planner, G-code) | F3, F4 | The golden files must not change. `planworker.js` and the Node tests load the parts in order. Pull request 95: the file split along six sections (`sim-vector.js`, `sim-nest.js`, `sim-accuracy.js`, `sim-distance.js`, `sim-kinematics.js`, `sim-part.js`), code unchanged, golden files unchanged. Pull request 97: `planGen`'s notes and warnings in words move to `sim-notes.js` (4 Node tests), the first named phase out of `planGen`. Pull request 98: `planGen` becomes a short list of named phases (`planEachDirection`, `preferCutEnd`, `wholePartSearch` with `trySeeds` and `tryAlternatives`, `recordChosen`, `finishResult`), and `planDir`, `runPlan` and the scores move out of it to the file's top level, sharing one plan job instead of the closure; every plan, trace and G-code is identical. Pull request 99: `runPlan` (573 lines, complexity 128) becomes named phases on one pass state (`startRun`, `restorePrefix` / `savePrefix`, `planBend` with `bendFacts`, `feedToBend`, `keepPins`, `reachErrors`, `candidates`, `forceChoice`, `choose` / `buildBend`, `pinsDownRetry`, `combineMoves` / `bestGroup`, `takePick`, then `planTail`, `moveWarnings`, `shapeCheck`), and `planDir`'s numbering and geometry errors get their own functions; no planner function is over the limits now, and every plan, trace and G-code is identical. **Done** for `planGen` and `runPlan`. Pull request 101: the planner (`planGen`, `runPlan` and their phases, the prefix cache) moves to `sim-plan.js` (`WBSimPlan`, 1,300 lines), code unchanged; `sim.js` hands it tooling, the model, the move builders and their simulation once with `connect`, and is 1,718 lines (from 2,924). `sim.js` is still over the 1,500-line file limit: G-code and the summaries are the next candidates. Pull request 145: `clearance()` (complexity 150, 269 lines) and `segClear()` (54) in `sim-distance.js` become small steps on one run state; no function in that file is over the limits now, and every distance is identical. Pull request 170 (faster collision check): the collision model, the move builders, the move results and the design insight leave `sim.js` for their own files (`sim-model.js`, `sim-moves.js`, `sim-result.js`, `sim-insight.js`), and the plan scores leave `sim-plan.js` for `sim-score.js`. `sim.js` is 1,128 lines, so every planner file is under the 1,500-line limit now. |
| 12 | `control.js`: after step 6, move out the run screen, the pre-flight check, the queue and nesting, the run log and the setup wizard. Split `runNow` into "work out what to show" (pure, tested) and "write it to the page" | F3, F4 | **Done** for the listed parts in pull requests 91 to 94 and 96: each one's decisions are an engine module with Node tests, and `control.js` keeps the drawing, the connection and homing (3,095 lines, from 3,513). Homing stays where it is unless the owner asks. Pull request 91: the pre-flight check's decisions (`preflight-core.js`, 8 Node tests). Pull request 92: the run log's entries, CSV and batch line (`run-log-core.js`, 6 Node tests). Pull request 93: the job queue's decisions and rod nesting (`queue-core.js`, 7 Node tests). Pull request 94: what the run screen shows, worked out apart from writing it to the page (`run-screen-core.js`, 7 Node tests). Pull request 96: the setup wizard's expected `$` settings, match rule, direction mask and test jogs, one copy for Control and `setup.js` (`machine-settings.js`, every value pinned by a test; the owner approved the move with values unchanged). |
| 13 | `program.js`: move out tooling and the calibration wizard, the hardware insights, the machine import, the 3D view | F4 | Same recipe as the `design.js` split. Pull request 87: the hardware insights' decisions (`program-insights.js`, 8 Node tests). Pull request 88: the calibration wizard's angles, test program and bends (`program-calibration.js`, 6 Node tests). Pull request 89: Measure's corrections and the rod test (`program-measure.js`, 6 Node tests). Pull request 90: the machine import's wire filter and records join `machproc.js` (2 Node tests). |

### Step 14 to 17: types and tests

| Step | Work | Fixes | Notes |
|---|---|---|---|
| 14 | JSDoc `@typedef` for part, profile, tooling, plan, move, job and GRBL state. Add `sim.js` (26 errors today) and `grblsim.js` (1) to the type check, then `desktop/main.js` and `serial.js` (4) | F8 | The one `grblsim.js` error is real: `this.estop` is read and never set, so the simulated E-stop input can never be active. |
| 15 | Node tests for the untested planner functions (`tolPredict`, `calPlan`, `nestRods`, `rodSim`, `insight`) and for `drawing.js` and `machproc.js`. Raise the coverage floor to 85 % | F13 | |
| 16 | Firmware: a test that runs `main.py`'s protocol handling under desktop Python with stand-in `machine` and `rp2` modules, and `ruff` in CI | F13 | Tests only. The firmware file is protected. |
| 17 | Run the Electron smoke test on Windows in CI. Split the 740-line test, replace the 8 `waitForTimeout` calls | F13 | macOS runners cost more: on tags only. |

### Step 18 to 21: interface layer

| Step | Work | Fixes | Notes |
|---|---|---|---|
| 18 | A small element helper (`h('button', {class, text, onclick})`) and tagged template that escapes by default. Use it for new markup, convert a file when it is split | F10 | No library, no build. |
| 19 | **Script half done (2026-12-22):** the script CSP no longer has `'unsafe-inline'`. Left: move inline styles to classes, then remove `'unsafe-inline'` for styles | F10, F14 | The page has no inline script today, so the script half should be a one-line change with a test. |
| 20 | Split `styles.css` per workspace (plain `<link>` tags) and check every colour comes from a custom property (48 distinct hex colours today) | F4 | |
| 21 | Rename the short module-level names when a file is split (`G` to `grbl`, `j` to `job`, `R` to `plan`) | F7 | Never mixed into a behaviour change. |

### Step 22: dependencies

Electron 35 to the current supported version, `electron-builder` 26, `serialport` 13, one at a time, each
with the Electron tests and a manual serial check on Windows and macOS before a release. Dependabot keeps
them current within a major version (weekly minor and patch updates); a new major version is done by hand
as in this step. Fixes F15.

Progress: Electron 35 to 45 done (2026-12-21, #118); `electron-builder` 26 done (2026-12-21, #119); `serialport` 13 done (2026-12-22, #148).

## Order and effort

Steps 1 to 5 are a day of small pull requests and remove about half of the baseline. Steps 6 to 9 are the
ones that change how safe the software is to work on. Steps 10 to 13 are the largest and can run in
parallel with everything else once the baseline is in, because the lint limits stop the new files from
growing back.

## Work already covered elsewhere

| Thread | Covers |
|---|---|
| Audit code for bugs and clean up | Stricter GRBL simulator, undo past the first save, merging repeated helpers (step 4) |
| Add diagnostics, STEP export and cleanups | `design.js` split (step 10), German translation, signed installers, STEP export, crash catcher |
