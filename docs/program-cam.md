# Program workspace: CAM and full bending simulation

Built 2026-12-05 in the Wire Bender app (`app/` in this repo). Files: `index.html` (Design + markup), `control.js` (Control), **`sim.js`** (planner + simulator, no DOM, runs in Node for tests), **`program.js`** (Program UI).

Updated 2026-12-06 for machine CAD v2.1/v2.2 (cone nose + round bend tower; v2.2 simplified the sawn plates and lowered the front deck to Z −22). The app code itself has not been changed yet: the items marked **To do (v2.1)** below are what the CAM needs to match the new head.

## What it does
- Takes the part from Design (bend points, wire Ø, material), plans the bend sequence for machine v2, simulates **every move** (feed, head turn, pins up/down, pin shift, bend, release, disc return, tail feed) against a simplified machine model, and writes the G-code.
- **Continuous collision check:** conservative advancement per wire-segment/machine-part pair. The step size comes from each pair's clearance and its own speed bound, so clearance can never drop below 75 % of a sampled value, or below the margin, between samples (0.1 mm floor). Validated in Node against 1,500-step dense sampling on 568 moves: no missed contacts.
- **Shape self-check:** after the simulated run, the simulated wire is compared with the drawing placed where it should hang (tail end at the nozzle). The difference is about 0.01 mm (arc sampling), which proves the head angles, feeds and setbacks, but not the disc angles: the simulation bends the wire as far as the plan means to. `tests/gcode-shape.test.js` checks those: it bends a wire from the G-code alone.
- Playback in 3D with scrubber, step by move/bend, collision ticks on the timeline, live clearance readout, the touched part lit red/amber (contact point yellow). Look: light grey void with fog, the table top as a dark grey dashed grid (50/250 mm), dark grey machine parts with light edges, red wire. The target shape ("Target") is a translucent red tube with a pulse running from the wire tip to the tail end. Camera orbits the bend zone; zoom limited to 80 mm … 1.8× the fit distance, and panning stays within 250 mm of the machine and part.
- Send to Control (loads into the sender; asks twice if the plan has errors or collisions), download, copy.
- **Design limits sync** (on by default): Design's Machine tab gets max bend, min straight, min lead-in, radius, rotation limit and two-sided bending from the tooling for the current wire.

## Kinematics used
- Fixed wire, rotating head. Parallel transport along the part gives the material frame (the wire never twists), so the head angle per bend comes straight from the geometry; the free roll is chosen so bend 1 is at A0. Where that leaves a bend outside the head's travel (Settings › Head rotation limit below ±90°, or below ±180° with two-sided bending off), it is the nearest roll that leaves the fewest bends outside.
- Wire bends around the nozzle exit edge: arc centre at (−rn, ±Rc) in the head frame, **Rc = exit radius + wire/2** (the only radius the machine makes; Design radii are overridden, bend points kept). Tangent point at X = −rn, so feed X for bend i = (material to the end of arc i) − rn.
- Wire follows the pushing pin after the lost motion; springback = k % × bend + c, per material (presets are guesses; calibration table + test-bend G-code in Tooling). The disc turns about its own axis and the leg about the arc centre, so the disc command comes from the exact geometry: one-stroke bends with `discFor`, the steps of a curve with `pusherHold` (where the pin holds the curve made so far at the step's angle), both in `sim-kinematics.js`. With a leg hardly longer than the pins reach out, these come near the bend made before: the fork then starts a little to one side, the pin may meet that wire before the leg, or the other pin may run into it. `sim-beside.js` works out where the disc starts, how far it turns and where the release ends.
- **Per-bend sequence (pins are only up while bending):** feed (pins down) → turn head → [pin shift: disc ∓37.32° with pins down] → pins up (Y10) → bend → release to the middle of the free window (disc = drawn angle) → pins down (Y0), with the wire fed along → disc to 0. Reason: with a fork, the leading pin would push the fresh leg back if the disc returned with the pins up. The v5 arm tilts the pins down, which moves them on along the feed by up to 2.4 mm (`liftDrift`); the wire goes with them (`mvLift`, 2026-12-26), or the pushing pin would open the bend.
- Planner per bend tries: bend side ±, head angle wraps within ±180°, rotate with pins down or pins up first, pin shift when the disc angle is within 5° of the direct limit; keeps the first plan that clears the margin, otherwise the least bad. When the plan still hits and nothing but the pins or their disc is in the way of a bend, the part is planned once more with the pin shift for such bends (thick wire has no room between the pins from about 125° on), and the better plan counts. Tries the whole part from the other end if the first direction collides. Tries other part rolls (180°, ±90°, each fitted to the head's travel) only when a fixed part (table, cabinet) is involved, or when the travel decided the first roll and that plan has a problem. The roll with the fewest errors wins, then the fewest collisions.
- Exempt designed contacts: wire on the axis (inside the bore/fork), the arc against the bushing face, the straddled leg vs the pins while they are up. Only the bushing is exempt near the bend, not the nose and the covers round it (`aroundDie` in `sim-model.js`).

## Head-flip rule (v2.1)
Every bend can be made in two head orientations that give the same bend in space:
1. head at A, bending with one pin (drive side below the bend plane in the head frame), or
2. head at **A + 180°**, bending with the **other pin** and the opposite disc direction (drive side on the other side of the bend plane).

The planner must try both for every bend (within the ±180° A range) and **prefer the orientation that keeps the already-formed legs on the pin side** (away from the bend tower), then run the collision check. The CAD ray study shows why: for a 300 mm leg starting 50 mm ahead of the nozzle, the v2.1 head blocks 20 % of directions in one orientation but **0 %** when both orientations are allowed (v2.0 head: 27 % → 8 %). Near the bend point (20 mm ahead) about 38 % is blocked in one orientation, 2 % with the flip.
- The existing "bend side ±" loop already contains the flip when it pairs the side with A + 180°. Make this explicit, and score orientations by leg clearance first (pin side preferred) instead of taking the first plan that clears.
- When choosing which way to turn A between bends (+ or −, within ±180°), check the head's sweep against the formed legs; the round tower does not help during A moves, only during bends.

## Limits for machine CAD v2.1/v2.2
- **Pin limits** (CAD `limits21.py`, cone nose, 0.5° steps):

| Set | Wire | Direct | With pin shift |
|---|---|---|---|
| P5 | 4.25–5.00 mm | 127.5° | 165.0° |
| P4 | 3.25–4.00 mm | 126.5° | 163.5° |
| P3 | 2.25–3.00 mm | 125.0° | 162.5° |
| P2 | 1.25–2.00 mm | 123.5° | 161.0° |
| P1 | 0.50–1.00 mm | 122.0° | 159.5° |

- **Wire vs nose** (v5, 2026-12-25; the 168° that stood here was for an older nose and too much): a leg bent back over the nose touches it at the angle `180° − φ + asin(rn / ρ)`, where ρ and φ are the distance and the direction from the centre of the bend (`−rn, Rc`) to the nose's front edge (`−bushOut, noseR`): `noseAngle` in `sim.js`. With springback included that is 136.7° for 0.5 mm wire, 140.4° for 2 mm, 151.4° for 4 mm and 155.3° for 5 mm. Largest bend = the smaller of this and what the pins reach, less the springback. With the nose flush with the exit, as in CAD version 16, it is 90°. A 45° chamfer on the nose's front edge would leave more room: 7° for 2 mm wire with a chamfer of 2 mm, 10° with 3 mm.
- **To do (v2.1):** the closed-form direct limit `180° − asin((noseR + headR)/25) − 18.66°` used a constant noseR = 9. The v2.1 nose is R8 at x = −7 growing to R9 at x = −36, so use the table above (or noseR ≈ 8.6, which reproduces P5 127.5°). Pin shift still adds 37.32°.
- Lost motion and pin reach are unchanged (pins, pin radius 25 and pin offset 18.66° are the same).
- **A axis:** *(v5, 2026-12-19: 10:1 rotary stage, `$103 = 44.444`; the rest of this line is the older machine.)* 40:1 now (EG23-G10 + 4:1 belt). GRBL `$103 = 177.78` steps/°, `$113 = 9000` °/min, `$123 = 720` °/s². Head turns are slower (about 150°/s max), so the planner's time estimate should use these.
- **A axis (v5, 2026-12-19):** 3.0 N·m motor on an HRP130 10:1 hollow rotary stage, no belt. `$103 = 44.444` steps/°; `$113` and `$123` unchanged (9000 °/min, 720 °/s²).

## Machine model (Program › Machine model, editable JSON)
- Groups: `head` (turns with A), `lift` (also moves with Y), `fixed`; disc, pins, nozzle bushing and table are generated from the settings.
- **To do (v2.1): replace the default sizes** with the v2.2 numbers (head frame, nozzle exit at X 0, bend axis Z):
    - Bushing Ø10, protrudes **7 mm** (X −7..0).
    - Cone nose: R8 at X −7 → R9 at X −36 → R26.7 at X −102; flange Ø58 X −112..−102.
    - Head plate X −127..−112, Y ±51, Z −366..+50, top corners cut off at 45° (30 mm legs).
    - Tower cover (head group): front half round R51 around the bend axis, straight sides Y ±51 back to X −112, Z −366 up to the decks: Z −22 for X ≥ −48 (front deck, Ø76 hole for the disc; the disc top is at Z −10 with the pins up), Z −31 for X −112..−48.
    - Inside the cover nothing needs modelling for the part (the cover encloses the bend unit, rails and Y drive).
    - Cabinet (fixed) X −616..−246.5, Y −265..+140, Z top +120 (lid), table 495 mm below the wire.
- Machine-vs-machine collisions are not checked here (the CAD sweeps cover that).

## Findings from the first runs (v2.0 model)
- The v2.0 head plate (210 wide, about 43 mm behind the nozzle exit) was the main limit: any leg that folded back past the nozzle face within about 105 mm of the axis hit it (a 150° bend with a 70 mm return leg, closed rectangles, the old sample bracket from its first point). CAD v2.1/v2.2 addresses this: the head plate is 112 mm behind the exit and only 102 mm wide, and legs after a 120° bend are unlimited. Re-run these examples once the machine model is updated.
- Pins down clear a Ø5 wire by 1.5 mm (pin tops 4 mm below the centre), so the default margin is 1 mm.

## G-code conventions
`G21 G90 G94`, `G92 X0` with the wire tip at the nozzle, initial `Y0 Z0 A0`, one block per bend with comments (angle, disc command, springback, lost motion, plane), `G4 P` in ms if a dwell is set, `G92.1`, `M30`. All moves G1 with per-axis F from Tooling › Speeds.
