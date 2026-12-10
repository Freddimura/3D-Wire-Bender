# AGENTS.md

Instructions for AI coding agents live in [CLAUDE.md](CLAUDE.md). Read it before making changes.

Short version: run `npm run check` before calling a change done; never change homing, streaming,
feed hold, E-stop, alarms, GRBL `$` settings or the Pico firmware without the user's explicit go-ahead;
keep `app/` offline and build-free; treat a `tests/golden/` diff as a behaviour change to review.
