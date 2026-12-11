# AGENTS.md

Instructions for AI coding agents live in [CLAUDE.md](CLAUDE.md). Read it before making changes.

Short version: run `npm run check` before calling a change done; never change homing, streaming,
feed hold, E-stop, alarms, GRBL `$` settings or the Pico firmware without the user's explicit go-ahead;
keep `app/` offline and build-free; treat a `tests/golden/` diff as a behaviour change to review;
follow [docs/coding-standards.md](docs/coding-standards.md), and fix new lint findings in the code instead
of adding them to `eslint-suppressions.json`.
