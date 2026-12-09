# 3D Wire Bender

A DIY CNC 3D wire bending machine and the software to drive it: draw a wire part in 3D, let the CAM plan and simulate every bend against the machine, and stream the G-code to a GRBL controller.

- **Machine:** 4 closed-loop NEMA23 axes (feed X, pin lift Y, bend disc Z, head rotation A) on a [SourceRabbit Rabbit Board 4-Axis](https://www.sourcerabbit.com/Shop/pr-i-106-t-rabbit-board-4-axis.htm) running [Rabbit GRBL](https://github.com/SourceRabbit/RabbitGRBL) (ESP32). Fixed wire, rotating bend head, two-pin fork that bends both ways. Wire 0.5–5 mm in 0.25 mm steps, five tooling sets (T1–T5).
- **Software:** one browser app with three workspaces:
  - **Design**: draw wire parts in 3D (bend points + radius), import STEP / DXF / SVG / LRA, live machine-collision check with fix suggestions.
  - **Program**: CAM. Plans the bend sequence, simulates every move (feed, head turn, pin lift, bend, release) with a continuous collision check, compensates springback and lost motion, predicts accuracy, writes Rabbit GRBL G-code.
  - **Control**: a G-code sender modelled on Universal G-code Sender, with homing for the machine's sector switches, a guided first setup, machine tests, job queue, rod nesting and a closed-loop feed monitor.
- **Feed monitor:** a Raspberry Pi Pico counts a measuring-wheel encoder so the app can correct feed slip, and reads the operator buttons, driver alarms and lid switch.

> Status: the software is tested against its built-in GRBL and Pico simulators. It has **not run on the real machine yet**. See [docs/app-run-mode-and-tools.md](docs/app-run-mode-and-tools.md#not-yet-verified-on-the-real-machine) for what still needs checking.

## Repository layout

| Folder | What's in it | License |
|---|---|---|
| [`app/`](app) | The Wire Bender app (plain HTML + JavaScript, no build step) | GPL-3.0-or-later |
| [`firmware/pico/`](firmware/pico) | MicroPython feed-monitor firmware for the Raspberry Pi Pico | GPL-3.0-or-later |
| [`docs/`](docs) | Design notes: machine, CAM, feed control, wiring, straightener, references | CERN-OHL-S-2.0 |
| [`cad/`](cad) | Machine CAD (CadQuery scripts, STEP). *Coming later.* | CERN-OHL-S-2.0 |

## Run the app

No install or build is needed. The app has to be served over `http://localhost` (not opened as a file), because it uses web workers and loads its machine model with `fetch`.

```sh
cd app
python3 -m http.server 8000
```

Then open <http://localhost:8000> in **Chrome or Edge**.

- Try it without hardware: Control › *Try the simulator* runs a built-in GRBL simulator (and a Pico simulator for the feed monitor).
- Connect the real machine: Control › Connect with **Web Serial** (Chrome/Edge, works on `localhost` or HTTPS). Baud rate 115200.
- Your parts, settings and calibration are stored in the browser (localStorage). Use File › *Export library* / *Import library* to move them between computers.
- three.js 0.147 and the IBM Plex fonts load from public CDNs, so the first load needs internet.

The app was developed as a Claude artifact. When it runs inside Claude it also uses Claude's shared database, file downloads and the desktop app's serial bridge and CAD-folder watch; outside Claude those features are simply absent and the app falls back to the browser.

## Feed-monitor firmware

1. Flash [MicroPython](https://micropython.org/download/RPI_PICO/) onto a Raspberry Pi Pico.
2. Copy [`firmware/pico/main.py`](firmware/pico/main.py) to the Pico as `main.py` (Thonny or `mpremote cp main.py :main.py`).
3. Wire it as in [docs/wiring.md](docs/wiring.md): encoder A/B on GP2/GP3, feed hold GP6, cycle start GP7, driver alarms GP10–13, status LED GP16.

The serial protocol is documented at the top of the file and in [docs/feed-control.md](docs/feed-control.md).

## GRBL settings (machine v2.8)

| Axis | Function | Steps per unit |
|---|---|---|
| X | Wire feed (mm) | 64.81–69.84 per tooling set (`$100`) |
| Y | Pin lift (mm, 0 = down, 10 = up) | 533.333 |
| Z | Bend disc (°) | 88.89 |
| A | Head rotation (°) | 177.78 |

Homing: `$22=1`, `$23=14`, `$50=2`, `$51=4`, `$52=8`; hard limits off (`$21=0`). Control › *Automatic first setup…* writes and checks all of these. Details: [docs/app-plan.md](docs/app-plan.md#axis-map-g90-absolute-x-is-a-running-total-of-fed-length).

## Documentation

Start with [docs/README.md](docs/README.md).

## Contributing

Contributions are welcome: bug reports, testing on real hardware, code and documentation. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

- Software (`app/`, `firmware/`): [GNU GPL v3.0 or later](LICENSE).
- Hardware design and documentation (`docs/`, `cad/`): [CERN Open Hardware Licence v2 – Strongly Reciprocal](LICENSE-HARDWARE).
- Third-party components keep their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Copyright © 2026 Freddimura and the 3D Wire Bender contributors.
