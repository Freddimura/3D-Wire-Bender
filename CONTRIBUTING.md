# Contributing

Thanks for helping. This is a DIY machine, so the most valuable contributions are often **test reports from real hardware**: what worked, what didn't, with the `$I` / `$$` output and the G-code involved.

## Ways to help

- **Report a bug or a machine result:** open an issue with the template. Include the browser, the part (File › Export library) and, for machine problems, the console log from Control.
- **Test on hardware:** the items under "Not yet verified on the real machine" in [docs/app-run-mode-and-tools.md](docs/app-run-mode-and-tools.md#not-yet-verified-on-the-real-machine) are the open list.
- **Code:** fixes and features in `app/` or `firmware/`.
- **Docs:** corrections, photos, build notes.

## Working on the app

The app is plain HTML and JavaScript with no build step and no dependencies to install.

```sh
cd app
python3 -m http.server 8000     # then open http://localhost:8000 in Chrome or Edge
```

Where things live:

| File | Purpose |
|---|---|
| `index.html` | Page markup, styles and the **Design** workspace |
| `sim.js` | Bend planner and simulator (no DOM, also runs in Node) |
| `program.js` | **Program** workspace (CAM UI, 3D playback, G-code) |
| `planworker.js` | Runs `sim.js` in a web worker |
| `control.js` | **Control** workspace (GRBL sender, simulator, jog, homing) |
| `feed.js` | Feed monitor (Pico), rod changes, closed-loop length |
| `setup.js` | Automatic first setup of a new board |
| `mtest.js` | Machine tests (steps/mm, backlash, homing repeatability, top speed) |
| `stepwire.js`, `importers.js` | STEP / DXF / SVG / LRA import |
| `drawing.js` | 2D drawings (SVG/PDF) |
| `machproc.js`, `machworker.js` | Machine STEP import (uses occt-import-js) |
| `machine/` | Built-in machine model for the collision check |
| `ui.js`, `feel.js`, `i18n.js` | Messages, switches, German translation |

Before you open a pull request:

1. Load the app and check the browser console for errors.
2. Try the change in the simulator (Control › *Try the simulator*): connect, home, run a part from Program.
3. If you touch `sim.js`, compare a few example parts (Design › Shapes › Examples) before and after: collisions, closest approach and cycle time should only change where you meant them to.
4. Keep `app/` runnable straight from the folder (no bundler, no new CDN hosts without a good reason).

The browser test suite used during development is not in the repo yet; adding it under `tests/` is a welcome contribution.

## Safety

This software moves a machine that bends steel. Changes to homing, limits, streaming, feed hold or the E-stop handling need extra care: describe how you tested them, and test on the simulator first.

## Pull requests

- One topic per pull request, with a short description of what and why.
- Match the existing code style.
- By contributing you agree that your code is licensed under GPL-3.0-or-later and your hardware/documentation changes under CERN-OHL-S-2.0, like the rest of the project.
