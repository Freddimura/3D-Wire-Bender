# Wire Bending CAM & Controller: Resource Pack

Gathered 2026-11-30. Organized by what each resource is for in the build.

---

## 1. Controller firmware: SourceRabbit / Rabbit GRBL

SourceRabbit boards run **Rabbit GRBL**, an ESP32 fork of Grbl_Esp32 that claims full GRBL v1.1 compatibility.

- Repo: https://github.com/SourceRabbit/RabbitGRBL
- Wiki: https://github.com/SourceRabbit/RabbitGRBL/wiki
- Key wiki pages: Settings, G-Code Commands, `$` Commands, Real Time Commands, User I/O (M62–M68), Backlash Compensation, Communication Protocol, For GCode Sender Developers

**Features that matter for a wire bender**
- Up to 6 axes (X Y Z A B C). Classic GRBL only has 3.
- Per-axis backlash compensation (`$180–$185`). For rotary axes the value is in degrees. Useful for gear/belt slop on the bend and rotate heads.
- User-defined homing order (`$50–$55` masks). For example, home bend first, then rotation.
- Digital outputs **M62/M63** (synchronized) and **M64/M65** (immediate), plus analog M67/M68. Use these for the pin-retract servo/solenoid, the cutter and the wire clamp.
- **G4 P** dwell is in **milliseconds** in Rabbit GRBL (classic GRBL uses seconds). This matters for servo settle time.
- G93 inverse-time feed is supported. Useful for coordinated feed+bend arcs.
- Supported G-codes: G0–G4, G10 L2/L20, G17–G21, G28/G30, G38.x, G53, G54–G59, G73/G80/G81/G83, G90/G91, G92, G93/G94. M-codes: M0–M9, M30, M61–M68.

**Axis settings (Rabbit GRBL)**
| Setting | Meaning |
|---|---|
| $100–$105 | steps/mm (X…C) |
| $110–$115 | max rate mm/min |
| $120–$125 | acceleration mm/s² |
| $130–$135 | max travel (soft limits) |
| $180–$185 | backlash |
| $20 / $21 / $22 | soft limits / hard limits / homing |
| $23–$27 | homing dir mask, feed, seek, debounce, pull-off |

Rotary axes: the wiki labels these settings in mm. The usual practice is to treat **1 "mm" = 1 degree** and set steps/mm to steps per degree. Verify this on your firmware build.

**Board:** Rabbit Board 4-Axis (X Y Z A), buffered STEP/DIR to external drivers, opto-isolated limit/home/probe inputs.
https://www.sourcerabbit.com/Shop/pr-i-106-t-rabbit-board-4-axis.htm

**Still to verify on the machine:** firmware version (`$I`), baud rate, the exact RX buffer size on the ESP32 build, and which output pins M62–M65 map to.

---

## 2. GRBL communication protocol (for the controller/sender part)

- Official GRBL v1.1 interface doc (gnea): https://github.com/gnea/grbl/wiki/Grbl-v1.1-Interface
- Mirror of the markdown docs (interface.md, commands.md, settings): https://gitea.psi.ch/motion/ecmc_plugin_grbl/src/branch/master/doc/markdown
- Two streaming methods:
  - **Simple send-response:** send one line, wait for `ok`/`error`. Officially recommended and the easiest to get reliable. It's slow, but a wire bender doesn't need high line throughput, so **start here**.
  - **Character counting:** keeps the RX buffer full. Only worth it later if moves stutter between short blocks.
- Realtime commands (`?`, `!`, `~`, Ctrl-X, overrides) bypass the stream. Use them for status polling, feed hold and e-stop.
- Status reports `<Idle|MPos:...>`. Rabbit GRBL always reports MPos and periodically sends WCO, so WPos = MPos − WCO.
- Reference senders to study: gSender (https://github.com/dymk/gsender) and Universal G-code Sender.

---

## 3. Bending math: geometry → machine instructions

**Data formats (industry standard)**
- **XYZ:** centerline vertices (bend intersection points) plus a bend radius.
- **LRA / YBC:** per bend, a Length (feed), a Rotation (plane twist) and an Angle (bend). LRA maps directly to YBC (Y = length, B = rotation, C = angle). Your G-code generator essentially emits LRA with machine compensation applied.
- Note: some Italian/Portuguese benders label LRA as "XYZ", so watch for that when importing.
- Autodesk Inventor writes `.xyz` and `.lra` bending-machine files. Fusion add-in "Tube Bending Data Exchanger" exports XYZ and LRA: https://marketplace.autodesk.com/apps/687bbeaf-63aa-4444-ad29-d3da94b04784

**Core algorithm (from WireBend-kit, arXiv 2509.24083)**: https://arxiv.org/abs/2509.24083
- Feed = distance between consecutive vertices.
- Bend = angle between incoming and outgoing segment vectors.
- Rotate = signed angle between consecutive bend-plane normals (0 if collinear/undefined).
- For wireframes (graphs, not single polylines): check that the graph is Eulerian, then use Hierholzer's algorithm to find the single path.
- **Setback correction:** the bend point shifts with angle because the pin sweeps an arc. The paper gives a closed-form correction using pin radius, nozzle radius and pin offset.
- **Springback:** modeled as a constant offset added in the bend direction, calibrated by bending a series of angles. Their aluminum wire measured about 10°.
- Fabricability checks to copy: max bend angle (±155° on their machine), min segment length ≥ pin offset (20.4 mm on theirs), plus an animated preview for collisions. They did not automate collision checking.
- Stack: Blender plugin UI, NetworkX, Python/PySerial sender.

**Other papers**
- Hamid & Ito (2018), *Integration of CAD/CAM in developing the CNC dental wire bending machine*. Converts XYZ to (L, β, θ) "B-code": https://www.jstage.jst.go.jp/article/jamdsm/12/3/12_2018jamdsm0079/_article/-char/en (PDF: https://core.ac.uk/download/235659912.pdf)
- *Metal Wire Manipulation Planning for 3D Curving* (arXiv 2203.04024). Plans bend sequences under machine constraints and collisions. Good for the "consider machine limitations" part: https://arxiv.org/abs/2203.04024
- Y-AR: Mixed-reality CAD for 3D wire bending (arXiv 2410.23540): https://arxiv.org/abs/2410.23540

**Springback compensation**
- Two-parameter (angle and diameter) springback model for steel wire, accurate to about 1°: https://core.ac.uk/download/41441644.pdf
- TUM: Springback compensation for spring steels: https://mediatum.ub.tum.de/doc/1836384/jvrv1xrzz41zd47kkntsfz1od.pdf
- MDPI: SUS304 stainless wire bending behaviour: https://mdpi.com/2504-4494/9/7/205
- Rule of thumb: music/spring wire needs several degrees of overbend, and more for harder or thicker wire. Plan for a **per-material calibration table** (commanded vs measured angle) rather than a formula.
- Disney patent on kinetic wire mechanisms: compliant wire tolerates minor wire-wire contact, and parts need a minimum feed between bends: https://patents.justia.com/patent/10809697 and USPTO 11029664

---

## 4. Reference machines (DIY & commercial)

- **UdK Berlin, Frederic Nishimura 3D wire bender.** GRBL on ESP32, 4 closed-loop steppers, a Fusion 360 add-in that exports LRA, and a compiler from LRA to G-code. https://design.udk-berlin.de/2025/04/3d-wire-bending-mashine-frederic-nishimura
- **How To Mechatronics, Arduino 3D Wire Bender.** Steppers for feed, Z-rotation and bend, plus a servo-retracted pin. Arduino code included. https://howtomechatronics.com/projects/arduino-3d-wire-bending-machine/
- **Precise Wire Bending Machine (2D, ≤1 mm wire).** https://hackaday.io/project/166369, Instructable: https://www.instructables.com/id/Spring-Making-Wire-Bending-Machine/
- **Pensa DIWire (open-source original, GPL firmware).** Its UI flow is a good template: material profiles, length check, warnings before bending. https://makezine.com/article/maker-news/the-inside-angle-on-diwire/
- Fab Academy wire bender on a GRBL CNC shield: https://fabacademy.org/2021/labs/dilijan/students/narek-mkrtumyan/assignments/week17/

---

## 5. Software stack building blocks

- **Web Serial API** lets a browser app talk directly to the GRBL board over USB, with no install. Chrome/Edge since v89, Firefox desktop since v151 (May 2026). Requires HTTPS or localhost.
  - Guide: https://developer.chrome.com/docs/capabilities/serial
  - MDN: https://developer.mozilla.org/en-US/docs/Web/API/Web_Serial_API
- **three.js** for 3D wire drawing and preview (TubeGeometry along a CatmullRom/polyline path, TransformControls for editing points, raycasting for picking).
- Python alternative: PySerial + a Qt/Blender UI, as WireBend-kit does.

---

## 6. Proposed axis mapping (early proposal; the final map is in `app-plan.md`)

| Function | GRBL axis | Unit |
|---|---|---|
| Wire feed | X | mm |
| Bend-plane rotation | A (or Y) | degrees as "mm" |
| Bend pin | Z (or B) | degrees as "mm" |
| Pin retract / direction swap | M62/M63 or servo via spindle PWM (M3 S…) | n/a |
| Cutter | M64/M65 | n/a |

Example of one bend:
```
G91                ; relative
G1 X42.5 F1200     ; feed L
G1 A35.0 F3000     ; rotate R
G1 Z97.0 F2000     ; bend to A + springback + setback
G1 Z-97.0          ; return pin
```

---

## 7. CAD models of bought parts (checked 2026-12-05)

Preference: **Ganter Norm standard parts where possible**, and always check that a part is available online and has manufacturer CAD.

| Source | Login needed? | Used for |
|---|---|---|
| **Ganter Norm** (ganternorm.com, product page → Build & Price → "Download STEP-File") | **No**, direct browser download | GN 565-20-160-SW handle, GN 136-NI-60-40-B hinges (3x), GN 831-100-A-NI-1 toggle latch, ISO 7379-10-M8-16 shoulder screws |
| SKF (skf.com product page → CAD) | Yes | 6205-2RSH, 6010-2RS1, KM 10 + MB 10 (still stand-ins) |
| norelem (gas springs 26200, CADENAS) | Yes | gas springs: 06/15 series, 40 N available on request (still a stand-in). Ganter has no gas springs. |
| StepperOnline | Yes | RYG23-G20-D8, EG23-G5-D8, RYG23-G5-D8 gearboxes (still envelopes) |
| KTR (ROTEX GS 19), Mädler (HTD 5M pulleys) | not tried yet | GS19 coupling, HTD pulleys |
| McMaster-Carr | not usable in practice | the pages are slow to work through, and it doesn't stock most of these sizes |
| FreeCAD-library (GitHub) | No | has a 608ZZ, a generic 22 mm e-stop, an M12 inductive sensor, LM2596, DIN rail. Not used: wrong size or rating for this machine. |

Note: some Ganter files arrive with broken names (the GN 136 STEP was saved as `+`); check the STEP header `FILE_NAME`.

**Ganter parts considered but not used:** GN 6336.4 star knob for the feed-spring screws (no room under the lid window), GN 2291/2294 profile hinges (meant for aluminium profiles, not sheet).
