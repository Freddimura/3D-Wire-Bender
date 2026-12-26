# Feed control: measuring wheel, wire sensor and rod-to-rod pushing

Written 2026-12-07 for machine CAD v2.7, updated for v2.8 (wire sensor moved to the Rabbit probe input, tooling sets). This is the app side of the feed; it belongs with `program-cam.md` (CAM) and the Control page.

The feed has V-groove rolls (90°), a toggle-clamp quick release on each pressure arm, a measuring wheel with an encoder between the roll pairs, and an inductive wire-present sensor in the inlet block. New rods push the previous rod's tail through, so the last ~575 mm of every rod can still be used.

## In the app (since app version `1796634688-6a88`)
`feed.js` implements this page. Status:
- Done:
  - Pico connection (bridge, Web Serial or simulator).
  - Wire sensor from `Pn:P` (or from the Pico).
  - Closed-loop top-ups, over-feed flags and the jam stop.
  - `G38.5` tail capture when the rod's end is due (rod length setting, 40 mm window).
  - Rod-change pause between the roll pairs, with the feed split so the pause lands at 62.5 mm.
  - Scrap before a part that would cross the joint (also when the joint is only expected), with the rod change on the way, and before 3D parts from the loose tail (setting allows them).
  - `$100` trend suggestion and counts-per-mm calibration.
  - Rod tracking without the Pico (from the machine's X).
  - Pico firmware (2026-12-07, see below).
  - Pico buttons, driver alarms, lid switch, status LED and the E-stop on LIM X (app version `1796681645-6b84`, see below).
- Not done yet:
  - Per-tooling-set `$100` switching when the gauge changes.
  - Jogging off active switches before `$H` (homing notes below).
- Tested on the simulators only (see `app-run-mode-and-tools.md`, Round 20).

## Numbers (distances along the wire)
- **Feed steps (T5 set, 5 mm wire):** `$100 ≈ 66.20` steps/mm in theory (1600 steps/rev × 5:1, contact radius ra + 0.354·d). Each tooling set has its own value (table below); calibrate it with the encoder.
- **Encoder:** LPD3806-600BM, 2400 counts/rev, about **25.0 counts/mm** with the T5 wheel (calibrate once with a 500 mm feed measured by hand, per tooling set).

| Station | Distance to the nozzle exit |
|---|---|
| Inlet sensor | 574 mm |
| Rear roll pair (X2) nip | 516.5 mm |
| Measuring wheel | 467.75 mm |
| Front roll pair (X1) nip | 419 mm |

## Tooling sets (v5, CAD version 16)
| Set | Wire Ø | `$100` (at d_max) | `$100` (at d_min) | Feed rolls | Groove apex radius ra |
|---|---|---|---|---|---|
| T5 | 4.25–5.0 | 66.20 | 67.13 | FD-02A | 17.465 |
| T4 | 3.25–4.0 | 64.14 | 65.01 | FD-02A, flipped | 18.437 |
| T3 | 2.25–3.0 | 62.08 | 62.89 | FD-02B | 19.45 |
| T2 | 1.25–2.0 | 63.17 | 64.01 | FD-02B | 19.45 |
| T1 | 0.5–1.0 | 61.35 | 61.88 | FD-02B, flipped | 20.40 |

Two pairs of rolls cover all five sets: each roll has a groove at both ends and is turned over for the other one. `tests/sim-feed-steps.test.js` checks the app's values against these radii. The rolls up to version 15 needed 64.81–70.87.

The app's tool table stores the set per gauge and writes `$100` when the gauge changes. Steps/mm depend on the actual wire Ø inside a set (the wire sits deeper in the V when thinner), so interpolate between the two columns or calibrate.

## Wire sensor (EL-12) on the Rabbit probe input
- NPN NC sensor: no wire = closed = probe not triggered; **wire present = open = probe triggered**, shown as `Pn:P` in the status report.
- The app reads the wire state from `Pn:` (no extra hardware).
- **Exact tail position:** when the planner expects the rod tail at the sensor during the next feed, it sends that feed as `G38.5 X<target> F<feed>` (stop when contact is lost). GRBL stops at the tail and reports `[PRB:x,…:1]`. The app stores the joint position from x, then finishes the feed with `G1 X<target>`. If the tail doesn't come (`[PRB:…:0]` or error), the rod is longer than expected; nothing goes wrong, the app just keeps watching.
- **Wire zero (first rod):** feed until the tip shows, cut it flush at the nozzle with the shear, `G92 X0`.

## Feed monitor board (Raspberry Pi Pico on USB, own serial port)
- **Firmware: done 2026-12-07.** Source: `firmware/pico/main.py` in this repo (MicroPython; copy it to the Pico as `main.py`). Pins as on the wiring page (`wiring.md`): encoder A/B on GP2/GP3, feed hold GP6, cycle start GP7, driver ALM X/Y/Z/A on GP10–13, lid switch GP14 (off by default), LED MOSFET GP16, wire sensor on the Pico only for v2.7 (off).
- The encoder is counted in PIO 0: x4 quadrature with the jump-table program from pico-examples, padded to 32 instructions so it can only load at address 0. Tested by assembling it with MicroPython's own `rp2.asm_pio` and running it in a PIO emulator (counts ±40 / ±16 correctly, bounce cancels out); the protocol was tested with mocked hardware; the file compiles with `mpy-cross`. **Not yet run on a real Pico.**
- With the default table, channel A leading B counts **down**. If the count falls while feeding, set "Encoder direction: Reversed" in the app.
- Protocol (USB serial; text lines end with `\n`):
  - Pico → app:
    - `E <counts>` at 50 Hz and on `?`. A third field `<wire 0|1>` only when WIRE_PIN is set.
    - `FEEDMON <ver> …` hello at start-up and on `H`.
    - `B HOLD` / `B START` (button pressed), `A <mask>` (driver alarm change; bit 0 X … bit 3 A), `D <0|1>` (lid opened/closed), `S <hold> <start> <alarm mask> <lid> <led mode>` on `I`.
  - App → Pico (single characters): `?` E now, `Z` zero, `I` state, `H` hello, `L0`–`L3` status LED off / on / slow / fast blink. A driver alarm forces fast blink; the Pico's own LED blinks at 1 Hz as a heartbeat.
  - `ALM_ACTIVE_LOW = True` by default. If `I` shows alarms on healthy drivers, set it to False.
- **Serial bridge (since app version `1796678699-fed2`):** the Windows bridge opens the Pico's port with DTR on (`new Bridge(port,{dtr:true})`). The GRBL port keeps DTR off so the ESP32 doesn't reset. MicroPython treats DTR off as "port closed" and clears its send buffer.
- The Control page opens it next to the GRBL port. The real machine needs it to start or resume a program (2026-12-21): Start, Resume and the pre-flight check refuse without it. Jogs, homing and the machine tests still work without it. The built-in simulator runs without it (a warning only).

## Buttons, alarms, lid, LED and E-stop in the app (since `1796681645-6b84`)
`feed.js` (section "Pico inputs") plus three small hooks in `control.js`.
- **Feed hold button (`B HOLD`):** a running job pauses (same as the screen's Pause); a jog or other move gets `!`; homing gets a soft reset (GRBL can't hold a homing cycle).
- **Cycle start button (`B START`):** in this order: refused while something blocks (below); presses *Continue* in an open feed dialog (rod change, jam, scrap) if it is enabled; refuses when the job left the planned path (decide on screen); resumes a paused job; sends `~` for a plain GRBL hold. It never starts a new part.
- **Driver alarm (`A <mask>` with a new bit):** holds as above, marks the machine not homed, pops a message naming the axis ("lost its position: stop the part, clear the alarm, home"), notifies. Clearing logs "home before the next part".
- **Lid (`D 1`):** holds, message "close it, then press cycle start".
- **Resume guard:** `window.WBFeedBlock()` returns why the machine must not resume (E-stop pressed, driver alarm, lid open). `control.js` `realtime()` refuses `~` while it is set, and `pauseJob()` doesn't leave the paused state; this covers the screen's Resume, the big button, the run screen and the physical button.
- **E-stop on LIM X:** setting *E-stop's second contact is on the X limit input* (feed monitor settings, **off by default**, because an unwired NC input reads as active). When `X` appears in `Pn:`: the job is stopped (`stopJob`), a soft reset is sent at once, the machine is marked not homed, any feed dialog closes, message + notification. Release logs "press Power ON, then home".
- **Status LED:** steady = idle and ready; slow blink = running, jogging or homing (and while the bender isn't connected); fast blink = needs you (hold, paused job, feed dialog, GRBL alarm, driver alarm, lid open, E-stop). Sent as `L<n>` only when it changes.
- The card shows a line "Drivers OK · Lid closed · E-stop released" (or what is wrong). The Pico simulator has buttons for Hold, Start, a Z driver alarm and the lid, and shows the LED mode.
- `control.js` `_int` now also has `pauseJob()` and `stopJob()`.
- **Tested** in the app page with the GRBL and Pico simulators (headless browser, files served from disk): hold/start during a job, Z alarm (start and screen Resume both refused, resumes after clearing), lid open/close, E-stop via a simulated `Pn:X`, LED modes at each step. Not yet with the real Pico or board.
- **Automated tests (2026-12-12):** `tests/electron/interlocks.test.js` (and a subset in `tests/web/smoke.test.js`) trips the E-stop, a Z driver alarm and the lid on the simulators during a running program, a jog and the homing search, and checks that motion stops, the feed card and a message show it, and resume, moves, jogs and `$H` are refused until it clears; also that a monitor without a lid switch (`S … -1 …`) shows and blocks nothing. `tests/firmware.test.js` runs `firmware/pico/main.py` under CPython (`tests/firmware/pico_test.py`) for the `A`, `D`, `S` and `B` lines, with `LID_PIN = None` and with a lid fitted.

## Closed-loop length (done by the app, not GRBL)
1. Before each X feed, read the counts.
2. After GRBL reports Idle, read them again. Measured = Δcounts ÷ counts/mm. Error e = commanded − measured.
3. Act on the error:
   - **|e| ≤ 0.1 mm:** nothing.
   - **0.1 mm < e ≤ 2 mm (under-feed, i.e. slip):** send `G91 G1 X<e>` then `G90`. Then send `G92 X<expected X>`, so the rest of the program's absolute X stays valid.
   - **e < −0.1 mm (over-feed):** the wire can't go back (forward-only rule). Log it and flag the part.
   - **|e| > 2 mm:** feed hold and alarm (slip or a jam).
4. Log e per feed. A steady trend means `$100` needs re-calibrating.

The decisions in this section and the next ones (feed check, rod joint, rod change, probe move at the tail, and the resume guard's reason) are pure functions in `app/feed-core.js`, tested in `tests/feed-core.test.js`; `feed.js` keeps the state and the dialogs (2026-12-12).

## Forward-only rule
- X never moves backwards.
- A pushed tail can't be pulled back: the joint would open.
- Gearbox backlash then never enters the length.

## Rod change (rod-to-rod pushing)
1. **Wire sensor goes 0 (`P` disappears from `Pn:`):** the old rod's end is at the inlet. With `G38.5` the app has its exact position: 574 mm behind the nozzle exit, plus whatever is already sticking out.
2. **Old rod passes X2:** once the joint is ≥ 62.5 mm past the sensor, it has passed the X2 nip. At the next safe point (pins down, no bend running) and **before the joint reaches the X1 nip (155 mm after the sensor)**, the app pauses. A line that also moves the pins, the disc or the head stops on its own way: every axis goes its share (`lineStart`, 2026-12-26), and so does the probe move at the tail (`probeLine`). Message: "Open the rear clamp, push in a new rod until it touches, close the clamp, continue." `Pn:P` must show again before continue is allowed.
3. **Continue:** the joint is tracked by feed length (the encoder measures whichever rod is under the wheel; both move together).
4. **Parts never span the joint.** The planner fills the remaining old-rod length with whole parts. The piece between the last part's end and the joint is scrap and is pushed out by the next feeds.
   - Before a part (2026-12-25): with the tail past the sensor the joint is known (`jointCheck`). Before that it is expected from the rod length and the wire fed since the rod's front passed the sensor (`expectedJoint`); the app then asks before it feeds the rest of the rod out. That scrap goes in steps (`scrapStep`): to the tail with `G38.5`, to the rod change, then to 3 mm past the joint.
   - While a part is made: a tail that comes sooner than expected stops the part when the joint will lie in it (`jointInside`).
   - A joint that has left the nozzle is forgotten, so the next rod's end counts. With rods shorter than the 574 mm from the sensor to the nozzle, two joints can be in the machine at once: only the first is followed, and the next end counts once that one is out.
5. **Loose tail:** once the joint has passed the X1 nip, the old rod is no longer gripped and can turn in the guides.
   - Default: parts that need A moves are not made from the loose tail.
   - Setting "3D parts from the tail (may twist)": allows them, with a warning.
   - Bends without A moves are fine.
6. **Settings:** rod length (`maxStock`), "Push with next rod" on/off. When off, the app stops at the end of each rod as before.

## Homing (v2.8, summary; full procedure in the CAD README)
- `$H` homes Y (bottom, M6 screw head flag), then Z and A (half-ring sectors: the sensor state says which side of zero the axis is on). X has no switch; it uses the wire zero above.
- `$21=0` (hard limits off), `$22=1`, `$23=14`, homing order `$50=2`, `$51=4`, `$52=8`.
- Before `$H`, the app jogs any axis whose switch is already active off its switch (Y up 3 mm, Z/A positive until clear + 5°). For A it trusts the sensor only when the saved last A is within ±160°; otherwise it asks the user to set the head roughly upright by eye.
- Once: `G10 L20 P1 Y0 Z0 A0` at the true zero after homing; G54 then stays valid.
