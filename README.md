# 3D Wire Bender

A DIY CNC 3D wire bending machine and the software to drive it: draw a wire part in 3D, let the CAM plan and simulate every bend against the machine, and stream the G-code to a GRBL controller.

- **Machine:** 4 closed-loop NEMA23 axes (feed X, pin lift Y, bend disc Z, head rotation A) on a [SourceRabbit Rabbit Board 4-Axis](https://www.sourcerabbit.com/Shop/pr-i-106-t-rabbit-board-4-axis.htm) running [Rabbit GRBL](https://github.com/SourceRabbit/RabbitGRBL) (ESP32). Fixed wire, rotating bend head, two-pin fork that bends both ways. Wire 0.5–5 mm in 0.25 mm steps, five tooling sets (T1–T5).
- **Software:** one browser app with three workspaces:
  - **Design**: draw wire parts in 3D (bend points + radius), import STEP / DXF / SVG / LRA, export a STEP or STL solid, DXF and 2D drawings, live machine-collision check with fix suggestions.
  - **Program**: CAM. Plans the bend sequence, simulates every move (feed, head turn, pin lift, bend, release) with a continuous collision check, compensates springback and lost motion, predicts accuracy, writes Rabbit GRBL G-code.
  - **Control**: a G-code sender modelled on Universal G-code Sender, with homing for the machine's sector switches, a guided first setup, machine tests, job queue, rod nesting and a closed-loop feed monitor.
- **Feed monitor:** a Raspberry Pi Pico counts a measuring-wheel encoder so the app can correct feed slip, and reads the operator buttons, driver alarms and lid switch.

> Status: the software is tested against its built-in GRBL and Pico simulators. It has **not run on the real machine yet**. See [docs/app-run-mode-and-tools.md](docs/app-run-mode-and-tools.md#not-yet-verified-on-the-real-machine) for what still needs checking.

## Repository layout

| Folder | What's in it | License |
|---|---|---|
| [`desktop/`](desktop) | Standalone Electron desktop shell (native USB serial, disk storage, file dialogs) | GPL-3.0-or-later |
| [`web/`](web) | Local server that opens the same app in a browser tab (design and simulation only) | GPL-3.0-or-later |
| [`app/`](app) | The Wire Bender UI, 3D CAD, CAM simulator, and GRBL controller (runs offline, vendored Three.js & fonts) | GPL-3.0-or-later |
| [`firmware/pico/`](firmware/pico) | MicroPython feed-monitor firmware for the Raspberry Pi Pico | GPL-3.0-or-later |
| [`docs/`](docs) | Design notes: machine, CAM, feed control, wiring, straightener, references | CERN-OHL-S-2.0 |
| [`cad/`](cad) | Machine CAD (CadQuery scripts, STEP). *Coming later.* | CERN-OHL-S-2.0 |

## Run the desktop app

Wire Bender is a standalone desktop application for **Windows** and **macOS** that works offline: Three.js, OpenCascade WASM, and the Geist fonts are bundled locally. The installed app uses the internet for one thing, looking for a new version of itself on GitHub, which can be switched off in **Settings › App**.

### From source (development)

Requires Node.js 22.13+:

```sh
npm install
npm start
npm run check   # lint + format check + type check + tests
```

### In a browser (design and simulation)

The same app also runs in a browser tab, for designing parts and simulating them without installing anything:

```sh
npm install
npm run web     # then open http://localhost:8137
```

- Design, Program and the built-in GRBL and Pico simulators work as in the desktop app.
- It does **not** control the real machine: there is no USB serial in the browser version, so Control offers the simulator only. Use the desktop app at the bender.
- Settings and the parts library are kept in that browser, for that address. *File › Export the whole setup* makes a backup that the desktop app (or another browser) can import. Saved files arrive in the browser's download folder.
- Nothing is sent anywhere: the server only hands out the files in `app/` to this computer. `npm run web -- --port 9000` picks another port (the browser then starts with empty settings, because they belong to the address).

### Build installers

```sh
# Windows installer (.exe)
npm run dist:win

# macOS disk image (.dmg, Apple Silicon + Intel)
npm run dist:mac
```

GitHub Actions (`.github/workflows/build.yml`) also builds both the Windows `.exe` and macOS `.dmg` automatically on `v*` release tags or manual workflow runs. They are unsigned until certificate secrets are added; see [docs/signing.md](docs/signing.md). A release tag also publishes them as a GitHub release, which installed apps find and download by themselves; see [docs/releases.md](docs/releases.md).

- **Try it without hardware:** Control › *Try the simulator* runs the built-in 4-axis GRBL simulator and Pico feed-monitor simulator.
- **Connect the real machine:** Control › *Connect* uses native USB serial (115200 baud, with DTR/RTS control so the ESP32 Rabbit Board does not reset and the Pico USB CDC streams cleanly).
- **Local storage:** Your parts library (`data/parts/*.json`), settings, calibration, and GRBL backups (`data/settings.json`) are saved directly to disk in your OS app-data folder (accessible via **File › Open Data Folder** or **Settings › App › Open data folder**).

## Feed-monitor firmware

1. Flash [MicroPython](https://micropython.org/download/RPI_PICO/) onto a Raspberry Pi Pico.
2. Copy [`firmware/pico/main.py`](firmware/pico/main.py) to the Pico as `main.py` (Thonny or `mpremote cp main.py :main.py`).
3. Wire it as in [docs/wiring.md](docs/wiring.md): encoder A/B on GP2/GP3, feed hold GP6, cycle start GP7, driver alarms GP10–13, status LED GP16.

The serial protocol is documented at the top of the file and in [docs/feed-control.md](docs/feed-control.md).

## GRBL settings (machine v5)

| Axis | Function | Steps per unit |
|---|---|---|
| X | Wire feed (mm) | 61.35–67.13 per tooling set (`$100`) |
| Y | Pin lift (mm, 0 = down, 10 = up) | 230.006 |
| Z | Bend disc (°) | 88.89 |
| A | Head rotation (°) | 44.444 |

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
