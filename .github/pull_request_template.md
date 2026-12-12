## What and why

<!-- One topic. What changes for the user or the code, and why. -->

## How it was tested

<!-- Commands you ran and what you saw. For safety code (homing, streaming, feed hold, E-stop, interlocks,
     `$` settings, firmware): say how you tested on the simulator, and that the owner gave the go-ahead. -->

## Checklist

- [ ] `npm run check` passes (lint, format check, type check, tests)
- [ ] UI or Control change: `npm run test:e2e` passes (and `npm run test:web` if the browser version shares the code)
- [ ] New logic is in an engine module with tests, and a bug fix has a test that fails without it
- [ ] `eslint-suppressions.json` did not grow; `tests/golden/` changed only for an intended planner change (explained above)
- [ ] Behaviour and clean-up are separate commits; no reformatting of untouched code
- [ ] Docs in step: module map, change log in `docs/app-run-mode-and-tools.md`, `docs/code-quality-plan.md` step ticked off

See [docs/coding-standards.md](../docs/coding-standards.md).
