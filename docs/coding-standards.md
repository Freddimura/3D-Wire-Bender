# Coding standards

Dated 2026-12-11. Rules for new and changed code in this repository, for people and for AI coding agents.

The code that existed on this date does not meet all of them yet. [code-quality-plan.md](code-quality-plan.md)
is how it gets there. Until then: new code follows these rules, and a file you touch should be no worse
when you leave it. Clean-up goes in its own commit, apart from behaviour changes.

The safety rules in [CLAUDE.md](../CLAUDE.md) ("Hard rules") come first. Nothing here is a reason to change
homing, streaming, feed hold, E-stop, interlock, `$` settings or firmware code without the owner's go-ahead.

## What the tools check

`npm run check` runs the first three. CI runs all of them on every pull request.

| Check | Command | What it stops |
|---|---|---|
| Lint | `npm run lint` | Mistakes (undefined globals, unused variables, shadowing, `var`, silent empty blocks) and functions or files that are too big (limits below). |
| Type check | `npm run typecheck` | Wrong property names, wrong argument counts and `undefined` slips in the files listed in `tsconfig.json`. Types are JSDoc comments. Nothing is compiled. |
| Tests | `npm test` | Behaviour changes in the engine, the importers and storage. Planner output is compared with `tests/golden/`. |
| Engine coverage | `npm run test:coverage` | Engine code that no Node test runs. The floor is in `package.json`. |
| Lint baseline | `npm run lint:baseline` | New lint findings written into the baseline instead of fixed. |
| Format | `npm run format:check` | JavaScript that is not laid out the way Prettier writes it. `npm run format` fixes it. |

## 1. Where code goes

1. **Logic without the DOM goes in an engine module.** An engine module has a UMD footer, runs in Node and
   has Node tests (`sim.js`, `grblsim.js`, `homing.js`, `importers.js`, `stepwire.js`, `stepexport.js` are the
   pattern). If a result can be worked out from plain data (a state label, a validation, a parsed line, a
   G-code line), it is a pure function in an engine module. The workspace files (`design*.js`, `program*.js`,
   `control*.js`,
   `feed.js`, `mtest.js`, `setup.js`) call it and show the result.
2. **A new feature gets a new file** when the file it would go in is over 1,500 lines. Lint enforces this
   for new files. Add the `<script>` tag in load order in `app/index.html`, the global in `APP_GLOBALS`
   (`eslint.config.js`), and a row in the module map in `CLAUDE.md` and the table in `CONTRIBUTING.md`.
3. **One global per module, with a small named API.** Do not read or change another module's internals.
   `feed.js`, `mtest.js` and `setup.js` reach the machine through `WBControl.machine`: named calls, and a
   `state` that they read but change only through those calls. Add a named method there (or to the owning
   module) instead of reaching into another file.
4. **Shared helpers exist once.** DOM-side helpers are in `WBU` (`ui.js`). Do not paste `$`, `esc`, `LS`,
   `clamp`, `fx`, `sleep`, `toast`, `GAUGES` or `DEG` into a new file.
5. **Stored data has one reader.** Every `wirecam.*` key is read through one `clean*` function and written
   in one place. Changing a stored shape needs a migration in that function and a test that loads the old
   shape. Data from files, `localStorage`, serial ports and IPC is untrusted until it has been through its
   `clean*` function. Code after that point can trust it.

## 2. Functions

Lint limits for first-party code (not the tests). They are ceilings, not targets.

| Limit | Value |
|---|---|
| Cyclomatic complexity | 20 |
| Lines in a function | 150 |
| Nesting depth | 5 |
| Parameters | 6 (use an options object above that) |
| Lines in a file | 1,500 |

- **Decide first, draw second.** Work out a plain object (what to show), then write it to the page. The
  deciding half is then testable without a browser.
- **No ternary chains deeper than two.** Use a lookup table or a small function with early returns.
- **State machines are explicit.** The states are named in one constant and one function changes the
  state. Do not compare state strings (`'run'`, `'paused'`, …) in new places.
- **Name the magic values.** Protocol bytes (`0x21` feed hold, `0x7e` cycle start, `0x18` reset), timeouts
  and limits get a named constant. Give the unit in the name or the comment (mm, °, ms, mm/min).

## 3. Names

- A new name says what the thing is: `job`, `plan`, `profile`, `tooling`. Single letters are for loop
  counters, coordinates and vector maths only.
- Functions are verb plus noun (`parseStatus`, `buildModel`). Booleans start with `is`, `has` or `can`.
- The older code uses short names. Keep them where they are, do not add new ones:

  | Name | Meaning |
  |---|---|
  | `S` | the planner API (`WBSim`) |
  | `P` | machine and CAM profile (`cleanProfile`) |
  | `T` | tooling for one wire (`tooling(P, wireD, material)`) |
  | `M` | collision model in `sim.js`; machine limits in `design.js` |
  | `R` | a plan result (`S.plan`) |
  | `G` | GRBL link state in `control.js` |
  | `j`, `c` | the running job and one of its commands |
  | `cfg`, `FC` | Control settings, feed monitor settings |
  | `$`, `$$`, `LS` | `querySelector`, `querySelectorAll`, JSON in `localStorage` |

## 4. Errors and user text

- **No silent catch.** An empty `catch` needs a comment that says why ignoring the error is safe. Otherwise
  log it or tell the user with `WBMsg`. Lint fails on an empty block without a comment.
- **Text that goes into HTML is escaped** with `WBU.esc`, always. Prefer `textContent` and DOM calls for
  simple updates.
- **No inline `style="…"` in new markup.** Add a class to `styles.css` and use the existing custom
  properties for colours and spacing.
- Messages are plain sentences that say what happened and what to do next. Interface text is English in
  the code. German comes from `i18n.js`.

## 5. Types and comments

- New engine, `desktop/`, `web/` and `tools/` files go in `tsconfig.json` and pass `npm run typecheck`.
  A file moves in when it is clean. Never take a file out.
- The public functions of a module have a JSDoc block with `@param` and `@returns`. A shape that crosses
  modules (part, profile, plan, job) is a `@typedef` in one place.
- A file starts with a comment that says what it is for. Comments explain why, not what the line does.
- No `TODO` without a link to an issue.
- Every script is in strict mode (`'use strict'` at the top of its wrapper function).

## 6. Tests

- **A bug fix comes with a test that fails without the fix.**
- New engine logic has Node tests in `tests/`. A new engine file is added to the coverage list in
  `package.json` (`test:coverage`).
- A user-visible flow in Design, Program or Control has an Electron test in `tests/electron/`. Wait for a
  state (a locator, a value), never for a time: no new `waitForTimeout`. Start the app with `launch` and
  write its starting settings with `seedSettings` from `tests/electron/helpers.js`.
- A test name states the behaviour ("a lost feed monitor holds the run"), not the function.
- Never update `tests/golden/` to make a failing test pass. See `CLAUDE.md`.
- Never skip or weaken a test to get CI green.

## 7. Formatting

Prettier with `.prettierrc.json` (single quotes, 100 columns) decides the layout of every `.js` file, and CI
checks it. Run `npm run format` before you commit. A commit that only reformats existing code is merged
without squashing and gets its hash in `.git-blame-ignore-revs`.

## 8. The lint baseline

The lint rules are stricter than the older code. The findings that were already there are counted per
file and rule in `eslint-suppressions.json`. So:

- `npm run lint` passes on the old findings and **fails on any new one**.
- When you fix old findings, lint asks you to drop the unused entries: run `npm run lint:prune` and commit
  the smaller file.
- When you move code between files (a file split), run `npm run lint:rebaseline` and say so in the pull
  request. CI checks that no rule's total went up (`tools/lint-baseline.js`).
- **Code that is already over a size limit may not grow.** The baseline only counts findings, so CI also
  compares their sizes with the base branch (`npm run lint:size`, `tools/size-check.js`). One pull request may
  add 3 to a function's complexity, 15 lines to a function and 40 to a file that is over the limit. That is
  room for a fix. Anything larger goes into a function or module of its own.
- **Never use `lint:rebaseline` to get new code through.** Fix the finding.
- When a rule is wrong for one line, switch it off there and say why:
  `// eslint-disable-next-line complexity -- one switch over all GRBL error codes`.

## 9. Before you open a pull request

- [ ] `npm run check` passes (lint, type check, tests).
- [ ] UI or Control change: `npm run test:e2e` passes. Shared with the browser version: `npm run test:web` too.
- [ ] New logic is in an engine module with tests, or the pull request says why it cannot be.
- [ ] No new copy of an existing helper, no new `wirecam.*` key without a `clean*` reader.
- [ ] The lint baseline did not grow. A golden file changed only because the planner change is intended.
- [ ] One topic. Behaviour and clean-up are separate commits.
- [ ] Docs in step: module map, change log in `docs/app-run-mode-and-tools.md`, "Not yet verified on the
      real machine" list.
- [ ] Protected safety code untouched, or changed with the owner's go-ahead and a note on how it was tested.
