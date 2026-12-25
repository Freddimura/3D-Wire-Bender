# Wire Bender app: plan and status

App: `app/` in this repo (`index.html` + `control.js` + `sim.js` + `program.js` and helpers; see `app-run-mode-and-tools.md` for the file list).

**Decision (2026-12-04):** one combined app, not separate tools. **Design**, **Program (CAM + full bending simulation, built 2026-12-05)** and **Control** workspaces exist; see `program-cam.md` for Program. The machine v2 is fully modelled in CAD (now **v2.8**, housed); limits are not final until the bench test.

**Target platforms:** Windows and macOS (both will be used at the bender).

## CAD v2.8 status (2026-12-07): what the app has to follow

The sections further down were written for CAD v1.5 and are kept for history; where they disagree, this section wins. Full details: the v2.8 CAD README (CAD files will be added to `cad/` later), `feed-control.md` and the design doc.

- **Homing on Y, Z and A** (CAD v3, 2026-12-11; replaces the v2.8 sector sensors): all NPN NC inductive sensors (the Rabbit board takes NC inputs only), each reading one screw head with a 0.3–0.5 mm gap (the sensors switch within 1 mm).
  - All three sensors: LJ8A3-1-Z/AX (M8, NPN NC, Sn 1 mm).
  - Y: M6 screw head on the Igus nut block, pointing down at the sensor face (0.3 mm gap at Y0, adjustable, Loctite). Switches at about Y +0.5 and stays active below. Hard stop at Y0 (nut block on the BK10 block).
  - Z: M3 screw head radial in the aluminium disc rim, head 1 mm proud of the rim, sensor at 200° from +X on the bend carriage (works at any Y), 0.4 mm gap. Active about ±3–5° around Z0. No hard stop past ±155°: only software limits and the pins or wire.
  - A (v5): M12 NPN NC sensor (LJ12A3-4) in the front plate RO-01, facing a screw head in head plate HD-01 at r 111.8 mm (in the v5 model at Y 50, Z −100, a D5 hole, so an M6 thread). Gap set at assembly. Estimated active over 5–8° in total, 11° at the very most, so the search takes 1° steps near it. Once per turn; no hard stop. The head sweep is ±180° (the cables; the app's rotLimit), so the target is unique within it. Up to v4: M5 screw head on the 72T pulley at r45, ±5–8°. **The app saves the last Z and A after every move** and asks for an eye check when either is unknown.
  - GRBL: `$21=0` (hard limits off: Z and A pass their targets in normal moves), `$22=1`, `$23=14` (Y, Z, A home negative), `$24=60`, `$25=600`, `$26=250`, `$27=2`, `$50=2`, `$51=4`, `$52=8`, `$53–$55=0`, `$131=12`, `$132=20`, `$133=20` (soft limits are off, so these only bound the `$H` seek to 1.1 × max travel on Rabbit GRBL). Check the mask format against the Rabbit GRBL wiki.
  - **Home button procedure** (`app/homing.js`): `$X`; lower the pins in 0.25 mm steps until Y fires; turn Z, then A, in small steps toward the target from the saved side (saved distance + 15°, or ±45° after an eye check); back each off on the + side (Z, A, then Y); then `$H`. Zero stored once with `G10 L20 P1 Y0 Z0 A0`.
- **X has no switch.** Wire zero = trim cut at the nozzle + `G92 X0`. The inlet wire sensor is on the Rabbit **probe input** (`Pn:P` = wire present); the rod tail is caught exactly with `G38.5` (see `feed-control.md`). The Pico only reads the encoder.
- **Tooling sets T1–T5** (`tooling.py`): everything that touches the wire changes per set (pins, nozzle bushing, guide bushings, guide tube, V-groove feed rolls, measuring wheel and idler). They replace the P1–P5 pin sets below: pins now have a Ø10 h6 shank, a Ø13 × 2 collar and an O-ring (no set screw), heads Ø10 / 11 / 12 / 13 / 14 for T5 … T1. **The tool table should store the set and `$100` per gauge:** T5 66.20, T4 64.14, T3 62.08, T2 63.17, T1 61.35 steps/mm (at d_max of each set, with the v5 rolls FD-02A and FD-02B; see `feed-control.md`).
- **Rotation module:** 72T pulley 3D printed and clamped to the quill by a Ruland FHT-MCL-50-F collar; cable drum printed; quill has an M50×1.5 thread for an SKF KMFE 10 lock nut and Ø18 drilled cable holes. A drive is 40:1 (EG23-G10-D8 10:1 × 4:1 belt) since v2.1.
- **Feed (v2.7):** 90° V-groove rolls, toggle-clamp quick release on each pressure arm, measuring wheel + LPD3806 encoder, rod-to-rod pushing. See `feed-control.md`.
- **Parts to Buy sheet** updated for v2.7/v2.8 on 2026-12-07 (not in this repo yet).

## Machine v2 (CAD v1.5, 2026-12-05)

The full mechanical design doc ("Wire Bender v2: Mechanical Design") and the parts-to-buy sheet (bearings, drive parts, pin sets, nozzle bushings, sensors, with sources and approximate prices) are not in this repo yet.

- Sized for 5 mm steel; rotating bend head around a fixed wire axis; SourceRabbit 4-axis board. The machine mostly feeds **straight rods**; the straightener is a separate bolt-on add-on (see `straightener.md`).
- **Wire range: 0.5 to 5 mm, in 0.25 mm steps.** One bend radius (the nozzle exit radius) for all gauges; no interchangeable radii needed.
- Goal: the machine **compact, dense and cleanly housed, with the electronics part of the main machine**.
- **Overall:** cabinet 370 × 405 × 598 mm (+20 mm feet), with the bend head 185 mm in front of the bulkhead. The wire sits 495 mm above the table. About 58 kg, CG at X −291 (83 mm behind the front feet).
- Motors: StepperOnline TS-series closed-loop NEMA23 kits, CL57T V4.1 drivers (24–48 V, 1000-line encoders, 8 mm shafts). 2× 3.0 N·m (23HS45-4204D-E1000) on bend Z and feed X; 2× 1.2 N·m (23HE22-4004D-E1000) on rotation A and pin lift Y. All drivers at 1600 pulses/rev. _(v5 motor swap, 2026-12-19: the 3.0 N·m motor drives A through an HRP130 10:1 hollow rotary stage, `$103 = 44.444`; the 1.2 N·m motor drives the feed through the 5:1 gearbox, about 250–300 N push.)_ Power: four 36 V / 200 W supplies, one per driver, plus a 36→12 V buck for the board (needs 12 V ≥ 1.5 A) and the 12 V NC sensors. _(Since the v2.8 wiring: a Mean Well HDR-60-12 instead of the buck, see `wiring.md`.)_
- Gearboxes (all StepperOnline): **RYG23-G20-D8** right-angle 20:1 on the bend, **EG23-G5-D8** 5:1 on A, **RYG23-G5-D8** right-angle 5:1 on feed (motor hangs vertically). _(Since v2.1: inline EG23-G20-D8 on the bend, EG23-G10-D8 on A.)_
- Bend die = hardened nozzle exit edge (DIN 179 bushing (wire + 0.1) × 10 × 16, exit radius ~2 mm); two-pin fork on a steel disc bends both sides without retract.

## CAD workflow

- Each module is a parametric CadQuery script (`bend_head.py`, `rotation.py`, `feed.py`, `frame.py`, `enclosure.py`, and since v2.8 `tooling.py`) in one shared coordinate frame, plus `v1parts.py` (the v1 models extracted to BREP in `v1lib/`). These will be added to `cad/` later.
- **Exports:** the full-detail housed STEP is about 223 MB (detailed electronics); the LITE STEP (about 43 MB, drivers, PSUs and board as boxes) is the one to open in Fusion 360. v2.8 output: `export23.py parts|full|modules`, `export23_lite.py`, `export23_lite_open.py`, `plate_sheet23.py`, `print_stl/`.
- **Flat patterns:** `enclosure.export_flats()` writes the sheet-metal DXFs (layer 0 = cut contour, layer BEND = bend lines). Steel 1.5 mm, r = t, K = 0.44, BD 2.61; to be confirmed with the supplier. `LidSheet` / `LowerWallSheet` add the arc trims to both the 3D part and the flat.
- Frame: +X = feed, nozzle exit at X = 0, wire on the X axis, Z = bend axis at A = 0. Rail top at Z = −265, deck top at Z = −345.
- **Checks:**
  - `check3.py static`: all part pairs, motors and electronics as bounding boxes, plus the wire path.
  - `check3.py sweep`: head ±200° with the pins up and down vs the frame and enclosure.
  - `check_ylift.py`: the bend head at both lift positions, and the head sweep against the fixed rotation parts.
  - `check_head21.py`: bend head internal check at both lift positions (v2.1+).
  - `check_lid.py`: the lid, its hardware and the gas springs swept from 0° to 85° vs every fixed part.
  - `check_pinsets.py` (v1.5, no v1lib needed, ~20 s): each pin set's direct and pin-shift bend limit against the exact nozzle holder + bushing (0.1° resolution), and the pin-shift move with the pins down.
  - Known artefacts: bounding-box hits on motors (shaft inside the box), on the e-stop neck, and the gas-spring balls on their studs (ball joints). Confirm anything else with exact geometry.
  - Run the checks in parallel; each takes about 5–40 min.
- **Source files:** the v1 assemblies are the source of the motor, profile, feet, pulley, CL57T, LRS PSU and Rabbit board models. Separate STEPs of the Y-lift hardware (W-rail, W-block, TR12×3 screw, nut, nut block, igus coupler) exist too. **Motor cables and connectors are ignored for now.**

## Enclosure + electronics bay

- **EN-01 tray:** 1.5 mm steel, 127 mm high, with 15 mm inward lips. Rear wall: 80 mm exhaust fan, IEC C14 inlet with switch and fuse, USB-B jack, cable gland. Intake slots in the front and side walls.
- **EN-02 deck:** 6 mm aluminium on the lips. Rails and the feed plate stand on it (rail bolts from below). 3× Ø35 cable grommets.
- **Tool-chest lid (v1.4).** It replaces the lift-off U hood: a spring-assisted, latched lid that opens upward and stays open like a mechanic's tool chest, with a handle.
  - **EN-03 lid:** top + side skirts down to Z −120, a 20 mm rear lip and a 25 mm front lip. 4.1 kg. It carries the window (EN-06) and vents (moved forward to clear the strut brackets).
  - **EN-10L/R fixed lower walls:** from the deck edge to Z −121, with a 12 mm inward top flange and a front "ear" rising along an arc.
  - **Hinge:** piano hinge (EN-11) on the rear top edge, pin at X −557.5 / Z 100.
  - **Arc split line:** the skirts are trimmed to R 376.5 mm about the hinge pin below the front lip, and the walls follow at R 377.5. This keeps every lid point from swinging forward of the lid face, which with straight skirts would have reached about 60 mm toward the rotating head.
  - **EN-12 handle:** bar handle on top, 160 mm hole spacing, at X −205 on the cabinet centre line (Y −62.5).
  - **EN-13 latch:** sprung draw latch on the bulkhead (Z 30–95, sticks out to X −166.5) with a catch on the front lip. _(Since v2.0: printed magnet catches instead.)_
  - **EN-14 gas springs:** 2× 350 mm extended / 130 mm stroke, Ø15/Ø6, M8 balls, **40 N recommended**. They run from (X −505, Z −155) on the lower wall to (X −460, Z +60) on the skirt, 22 mm inboard of the walls (clears the wall flange; behind X −400 inside the box, clear of the feed gearbox and A motor). The springs reach full extension at 85°, which is the open position.
  - **Behaviour with 40 N:** about 8 N pop-up at the front edge once unlatched; holds open with a ratio of 1.8; closing takes 6–10 N (about 35 N for the first degrees from fully open). With 30 N the lid floats instead.
  - **Checked:** lid sweep 0–85° clear, closed position clear, head sweep clear with the latch and lid in place.
- **EN-04 front bulkhead:** the quill housing passes through Ø104; the head stays outside. E-stop 22 mm, feed hold and cycle start 16 mm, and an LED, 300 mm below the wire (outside the sweep).
- **EN-05 rear panel:** wire grommet Ø20, plus 4× Ø9 aligned with the rail ends for the straightener add-on. The hinge body leaf sits on its outer face (on a 1.5 mm shim strip).
- **Inside the bay:**
  - Drivers back to back on a driver wall (EN-08) in front of the fan.
  - PSUs in two layers on a shelf (EN-07).
  - Rabbit board, buck converter, and a DIN rail with the contactor, fuses and terminals.
- **Frame changes:** rails moved to X −550..−190. The front corner brackets became a 40×40×4 angle behind the support plate with the gussets on top. Cross members at X −240..−200 and −545..−505. The e-stop moved to the bulkhead and the feet to under the tray.

## v1 hardware reused in v2

- All 4 motors (cables cut off in the models).
- Frame rails: 4× 360 mm 4040 from v1, stacked in pairs (= 40 × 80).
- Cross members: v1 150 mm 4040, cut to 102 and 87 mm.
- Feet: 4× v1 "Fuß", now under the tray.
- Feed roll link: v1 2× 36T HTD-5M-15 pulleys (rebore Ø8 → Ø15) + 375-5M-15 belt → **roll pitch 97.5 mm** (X −355 / −452.5).
- Idler: v1 608-2RS spares.
- Electronics: v1 CL57T and LRS PSU models (as stand-ins for the 36 V 200 W units) and the Rabbit board.
- **Y lift (v1.3):** 2× igus W-Rail 10-30 cut to 162 mm, 2× igus W-Block 30-150 (one per rail), TR12×3 RH screw cut to 72.5 mm, TR12×3 flange nut + nut block, igus 12×5 coupler (motor side rebored 5 → 8 mm). _(Since v2.1: MGN15 rails.)_
- The v1 NEMA17 (17HS08-1004D-E1000, 0.13 N·m) was **not used for Y**: ≈ 50 N thrust at speed on TR12×3 vs ≈ 60 N load. Y keeps the 1.2 N·m NEMA23 (≈ 450 N, 7× margin).
- Not reused: 12T/60T (too few teeth in mesh at 3 N·m for the feed; too little torque for A), 20 mm pillow blocks and shaft, TPU wheels, v1 straightener, 2020s, and the v1 electronics box. 4× 600 mm 4040 are spare.

## Bend head

- Disc Ø72 × 15, top 10 mm below the wire. Nozzle nose Ø18. Pin holes at R25, 18.66° either side of the wire (pin centres 8.0 mm to each side).
- **Interchangeable pin sets (v1.5; superseded by the v2.8 tooling sets above):** one disc, removable stepped pins. 8 H7 slip-fit holes; pins have an 8 h6 shank, a shoulder on the disc face and a working head; an M5 × 6 ISO 4027 set screw in the rim per pin presses into a V-groove on the shank (9 mm below the disc face). Pins turned from Ø16 silver steel 1.2210, hardened ~58 HRC. In `bend_head.py`, `WIRE_D` picks the set (`PIN_SETS`, `pin_set()`), and the nozzle bore follows as `WIRE_D + 0.1`.

| Set | Wire      | Head Ø | Gap/side  | Direct | Pin shift |
| --- | --------- | ------ | --------- | ------ | --------- |
| P5  | 4.25–5.00 | 10.6   | 0.20–0.58 | 126.5° | 163.8°    |
| P4  | 3.25–4.00 | 11.6   | 0.20–0.58 | 125.1° | 162.4°    |
| P3  | 2.25–3.00 | 12.6   | 0.20–0.58 | 123.6° | 160.9°    |
| P2  | 1.25–2.00 | 13.6   | 0.20–0.58 | 122.2° | 159.5°    |
| P1  | 0.50–1.00 | 14.6   | 0.20–0.45 | 120.7° | 158.0°    |

- Limits from `check_pinsets.py` (exact geometry). Lost motion up to ~1.4° before the pin touches the wire; the CAM adds it from wire Ø and head Ø (done in Program). With the v2.8 heads (Ø10–14, 0.5 mm gap at d_max) the limits shift slightly; re-run the pin-set check before using them in the CAM.
- **Still open for the gauge range:** 19 nozzle bushings (bore 0.6–5.1) have different ODs (6/8/10 mm by bore), so the nozzle holder needs a keyed cartridge per OD (not modelled yet; the current holder takes OD 10 and is held by a set screw only, which can let the exit radii rotate). _(v2.8 added guide tubes per set and V-groove rolls per set; the bushing OD problem remains.)_
- **CAD vs parts list:** `bend_head.py` still models 2× 6205 on the bend shaft; the parts list recommends a preloaded 30205 pair (same bore/OD, 16.25 wide, needs a KM5 locknut thread on the shaft). Not yet changed in CAD.
- **Y lift moves the whole bend unit** 10 mm, driven by a TR12×3 screw (self-locking): 533.333 steps/mm up to v4. **v5: 230.006 steps/mm**, because the nut pushes the tilting arm 90 mm from its pivot and the pins sit at 208.69 mm. No thrust bearing for the screw is modelled; the parts list adds a BK10 fixed support (to check).
- Head plate v1.3: 210 × 222 (Y ±105, Z −177..45) with an 80 mm notch for the bend motor; Ø40 spigot recess and 6×M6 on PCD 66 for the quill flange. Carriage legs 64 × 150 × 12 at X −24..−12; bend plate X −24..45.
- Mass: bend head 9.8 kg (was 8.5); lift moving mass 6.1 kg (was 5.1).
- **Simulation finding (2026-12-05):** the head plate (210 wide, roughly 43 mm behind the nozzle in the simplified model) stops legs that fold back past the nozzle face: e.g. a 150° bend with a 70 mm return leg, closed rectangles. Worth checking against the real CAD; a longer nose or a narrower/chamfered plate would widen the part range.

## Rotation module

- **Quill:** hollow steel, 56/50 OD, 38 bore, Ø80 flange. Runs in 2× 6010 bearings. _(v2.6: printed housing with an aluminium insert. v2.8: M50×1.5 thread + SKF KMFE 10 lock nut, Ø18 drilled cable holes.)_
- **A drive:** 1.2 N·m → gearbox → HTD-5M 18T:72T, 25 mm wide (4:1). v1.5 used EG23-G5-D8 (20:1, 88.89 steps/°); since v2.1 EG23-G10-D8 (**40:1**). Belt 475-5M-25, C = 117 mm. _(v2.8: the 72T pulley is printed and clamped by a Ruland FHT-MCL-50-F.)_
- **Torque:** needed ≈ 11 N·m at v1.5 (≈ 22.5 N·m with the heavier v2.1 head, hence 40:1).
- **Cables** run through the quill bore onto a rear cable drum (Ø140 flanges, printed since v2.8), ±200° (v5: ±180°). Home: see the v2.8 section.

## Feed unit

- **Main plate:** 15 mm, bolted to the inner face of the −Y rail; stands on the deck.
- **Rolls:** at X −355 and −452.5. Bottom rolls are driven, each in 2× KFL002. Top rolls are idle (2× 6001 inside). _(v2.7: 90° V-groove rolls, Ø37.7 for T5; pressure arms with GN 820 toggle clamps and red die springs 16 × 8 × 25; measuring wheel + encoder between the pairs.)_
- **Drive:** 3.0 N·m (vertical) → RYG23-G5-D8 → GS19 coupling (64 Sh D spider) → roll 1; roll 2 by the 36T:36T pulleys and a 375-5M-15 belt with an idler. v1.5: 63.66 steps/mm with Ø40 rolls; **v2.7/v2.8: 69.84 steps/mm (T5), per tooling set; v5: 66.20 (T5)**. About 15 m/min, about 700 N.

## Axis map (G90 absolute; X is a running total of fed length)

| Function                                      | Axis | Unit | Start steps/unit                                      | Homing (CAD v2.8)                                                                                                                    |
| --------------------------------------------- | ---- | ---- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Wire feed                                     | X    | mm   | 66.20 (T5; per tooling set, see `feed-control.md`)    | none; wire zero = trim cut + `G92 X0`; rod tail caught with `G38.5` on the probe input                                               |
| Pin lift (Y0 = pins down, Y10 = up)           | Y    | mm   | 230.006 (TR12×3 on the tilting arm; 533.333 up to v4) | 1st, at the bottom (M8 NPN NC under an M6 screw-head flag)                                                                           |
| Bend disc (Z0 = pins straddle wire, ± = side) | Z    | deg  | 88.89 (20:1)                                          | 2nd, at Z0 (half-ring sector + M5 NPN NC; active ⇔ Z < 0)                                                                            |
| Head rotation (A0 = bend plane horizontal)    | A    | deg  | 177.78 (40:1 since v2.1)                              | 3rd, at A0 (180° band on the pulley + M8 NPN NC; active ⇔ A in (−180°, 0°); ambiguous for \|A\| > 160°, so the app keeps the last A) |

- Profile values: computed per gauge in Program › Tooling and written into Design (max drawn bend after springback and lost motion; min straight and lead-in ≈ 27 mm = pin reach, 25·cos 18.66° + exit radius + 1; bend radius = exit radius + wire/2; `rotLimit` ±200°; `bidir` on). `maxStock` = rod length.
- **Pin sequence (changed 2026-12-05):** pins are up only while bending. After each bend: release to the middle of the free window, pins down, disc to 0, then feed and turn the head with the pins down. With a fork, returning the disc with the pins up would let the leading pin push the fresh leg back.
- **Tool table per gauge: done** in Program › Tooling (pin set, head Ø, lost motion, bushing bore/OD, exit radius, bend radius, direct / shift limits, springback per material with calibration and test-bend G-code). Updated for v2.8 tooling sets in Round 21 (see `app-run-mode-and-tools.md`).
- Cutter not motorised in v2 (manual shear; pneumatic via M64 later). Soft limits off at first (`$20=0`), CAM enforces limits; hard limits must stay off (`$21=0`) with the v2.8 sector switches. Closed-loop driver ALM outputs wired to a stop input. Feed hold and cycle start buttons: on the Pico since the v2.8 wiring (see `wiring.md`).

## Program workspace (built 2026-12-05)

Full notes: `program-cam.md`. Plans the bend sequence, simulates every move against a simplified machine model with a continuous (no-tunnelling) collision check, checks the simulated wire against the drawing, plays it back in 3D, writes Rabbit GRBL G-code and hands it to Control. Saved profile: `config/program`.

## Control workspace (built 2026-12-04, modelled on Universal G-code Sender)

**Connection**

- Three ways to connect: desktop serial bridge, Web Serial, or the built-in GRBL simulator.
- "Automatic" uses the bridge inside the installed desktop app and the simulator anywhere else.

**Machine readout**

- State badge plus an alarm box offering Home and Unlock.
- Work and machine positions for up to 6 axes. Axis names and units are configurable.
- Zero for the feed (`G10 L20 P0 X0`) and Go to zero. _(2026-12-21: the Y, Z and A Zero buttons and Zero all were removed; the bend zero is stored in Machine setup only and checked before every Start.)_
- Feed, override, input-pin and `$G` parser state.

**Jog**

- Step jogs with selectable steps, or hold-to-jog using `$J` and the 0x85 jog-cancel command.
- Configurable jog feed. Keyboard: arrows and Page Up/Down.

**Program**

- Open a G-code file, with a virtualized line list that shows per-line ok/error. Programs from the Program workspace load through `window.WBControl.load()` (refused while a job runs).
- Send, Pause/Resume (`!` / `~`), Stop (feed hold, then soft reset), and a check-mode run (`$C`).
- Progress bar, elapsed time and estimated time left. The program pauses on any `error:`.

**Streaming**

- Character counting with a configurable receive buffer (default 127), or send-and-wait-for-ok.
- Optional whitespace stripping.

**Console**

- Command history (up/down arrows).
- GRBL error and alarm codes are translated to plain text. `? ! ~` are sent as realtime commands.

**Firmware settings**

- `$$` read into an editable table with descriptions, including Rabbit GRBL's axes A–C, `$180–185` backlash and `$50–55` homing order.

**Macros and actions**

- Macros: editable, with buttons shown under the Jog panel.
- Actions: Home, Unlock, Reset, Hold, Resume, and feed and rapid overrides. Home runs the v2.8 pre-jog procedure and saves the last A; "Set wire zero" (`G92 X0`) (both since Round 21).

**Saved settings:** `config/control` in the page database, mirrored in localStorage. It holds axes, baud, buffer, protocol, jog steps and feed, and macros.

## Serial bridge (desktop app)

Only available when the app runs as an installed Claude desktop app. In a normal browser, use Web Serial (Chrome/Edge on `localhost` or HTTPS).

- **Mechanism:** the installed desktop app runs a child process (this needs the **Full access** permission). The page sends bytes as `W<base64>\n` lines on the process's stdin; the bridge writes them to the port and copies serial output to stdout. This keeps binary realtime bytes (0x85, 0x90–0x97, 0x18) intact.
- **macOS (and Linux):**
  - `/bin/sh` with an explicit PATH. `stty` is applied to the already-open descriptor, because macOS forgets settings once the port is closed. Settings: raw, `-hupcl`, no flow control.
  - The bridge picks `base64 --decode` or `-D`, whichever the macOS version supports.
  - Ports are listed from `/dev/cu.*`, with USB ports first and Bluetooth/debug ports hidden.
  - Tested against a fake GRBL on a Linux pty: bytes pass through exactly. Not yet tested on a real Mac.
- **Windows:**
  - Windows PowerShell 5.1 with `System.IO.Ports.SerialPort`. DTR and RTS are off, so the ESP32 is not reset, and there is no handshake.
  - Stdin is read with a `StreamReader` on the raw input stream: `Console.In.ReadLineAsync` blocks in .NET Framework and would stall reading from the port.
  - COM ports are listed with their friendly names from `Win32_PnPEntity`.
  - **Not yet tested on Windows.**
- **Web Serial:** offered as an option; blocked inside Claude's sandboxed frame, but works when the app is served from `localhost` in Chrome or Edge.

## Next steps

1. Install the app at the bender (Windows and Mac), connect to the SourceRabbit board and check: port list, connect, `$I`, jogging.
2. Fix the bridge per operating system if needed.
3. Set the receive buffer to match the `[OPT:…]` value the board reports.
4. ~~App changes for CAD v2.7/v2.8~~ Done in Rounds 20–21 (homing with pre-jog and last-A memory; wire zero; `G38.5` tail catch and `Pn:P` wire state; tooling set + `$100` per gauge; Pico encoder port).
5. CAD follow-ups (optional): keyed nozzle cartridges per bushing OD; 30205 pair + KM5 on the bend shaft; Y-screw thrust support; motor cables and routing, a guard for the bend zone, 2D drawings for the lathe and plate parts (incl. the pin sets). Possibly a lid interlock switch (lid open → feed hold).
6. ~~Build Program (CAM)~~ **Done 2026-12-05.** Follow-ups: replace the estimated collision-model sizes with CAD numbers (best: a CadQuery script that exports per-part boxes/cylinders in the app's JSON format); calibrate springback per material on the real machine; review the head-plate finding above.

## Still needed

- Output of `$I` and `$$` once connected.
- Drawings/STEP (StepperOnline download, login needed) for the gearboxes, to confirm the flanges.
- KFL002 supplier drawing.
- The sheet-metal supplier's bend table (to confirm K / bend deduction).
- The specific latch, handle and gas springs bought (STEP models can replace the envelopes).
- Typical part size; whether spring steel is needed; compressed air available or not.
