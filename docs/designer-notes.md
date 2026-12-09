# Wire Part Designer: notes for the CAM pipeline

Designer: the Design workspace of the app (`app/index.html`).

## Wire bar (top of the right panel, since 2026-12-05)
- **Wire Ø** is a dropdown of the machine's gauges, 0.5 to 5 mm in 0.25 steps; each option shows the bend radius it gives (e.g. "Ø5.00 · R 4.5"). A part saved with another diameter keeps it, marked "not a machine gauge".
- **Material** is a dropdown of common wires, each with a springback preset (k % of the bend + c°, starting guesses to calibrate): mild steel 3/0.5, galvanised steel 3/0.5, annealed steel (tie wire) 2/0.3, stainless steel (304) 6/1, stainless steel 316 6/1, spring steel 10/2, music wire 12/2.5, copper 2/0.3, brass 4/0.5, phosphor bronze 7/1, aluminium 4/0.5, titanium 12/2. "Other…" takes any name (no springback until set in Program › Tooling); a part with a custom name shows it as an extra option.
- Under them: bend radius (centreline = nozzle exit radius + wire/2), pin set, nozzle bushing, max drawable bend and min straight for that gauge and material.
- **Changing the gauge moves every bend in the part to the new machine radius** (the machine makes one radius per gauge); undo restores the old radii.
- The tooling numbers come from `window.WBTool(d, material)`, which the Program workspace provides from its saved profile (exit radius, pin geometry, springback).

## STEP import (Library › Import file, since 2026-12-05)
- `stepwire.js` (no DOM, Node-testable) reads the STEP text itself: entity parser, length units (mm, cm, m, inch), faces by surface type.
- **Wire test:** straight sections = cylindrical faces of the dominant radius (split faces merged per axis line); two straights join at a bend when their lines cross, the tangent lengths match and the angle is > 0.2°. Bend radius = tangent length / tan(θ/2), snapped to a matching torus face when there is one (so bends made as B-splines still work). The part only counts as a wire if **both chain ends have a flat round cap** of the wire radius; otherwise it reports that the round sections look like a hole or shaft (a drilled block is rejected).
- Multiple pieces: imports the longest and says so; other diameters and other face types are listed in notes.
- Dialog shows Ø, nearest machine gauge (snap within 0.03 mm), bends, developed length, file radius vs machine radius, notes; options "set every bend to the machine radius" (on when they differ) and "move the start to the origin". Imports as a new part (undoable).
- Tested on CadQuery files: sweep and cylinder+torus unions (Ø1–5, R2–6, 3D, up to 150°, straight rod): bend points recovered within 0.0001 mm. Limits: spline sweep paths can't be read; assembly transforms are ignored (part coordinates are used).

## Issue recommendations and fixes (Checks tab, since 2026-12-05)
- Every issue carries a recommendation; safe ones have a **Fix** button, and **Fix all (n)** works through them in order (duplicate/straight points → radii → bend angles → straights → lead-in/tail), recomputing after each, as one undo step.
- Fixes: remove duplicate or no-bend points; set a radius (or all radii) to the machine radius; open an over-limit bend to the limit (part after it turns); lengthen a middle segment so its straight reaches the minimum (the rest moves along, via the L·Rot·Bend rebuild); extend the lead-in or tail by moving only the end point.
- Recommendation only (needs a decision): wire touching itself, part longer than the rod, cumulative rotation past the limit.
- New info issue when synced: bends whose radius differs from the machine's, with "set every bend" fix.

## Data model
- A part is a polyline of **bend points**, the virtual sharps where the straight lines would meet: `pts: [{x,y,z,r}]` in mm. `r` is the bend radius at that point. The endpoints ignore `r`.
- Other part fields: `name`, `material`, `wireD` (mm).
- Saved parts live in the page database at `parts/<id>` (in Claude), or in the browser's localStorage under `wirecam.lib` when the app runs standalone. Each document holds `{name, material, wireD, units:'mm', pts, length, bends, lra:[{i,L,R,A,r}], errors, updated}`.
- The machine profile is stored at `config/machine` as `{minFeed, minEnd, maxBend, minR, defR, rotLimit, maxStock, bidir}`. With "Use these limits for the checks in Design" on (Program › Tooling, default), **all of them follow the wire gauge and material**: max bend after springback and lost motion, min straight / lead-in (pin reach ≈ 27 mm), min and default radius = machine radius, rotation limit ±200°, two-sided bending, and max wire length (Program › Machine model, default **2500 mm**). The Machine tab then shows them greyed out. The Program profile itself is `config/program`.
- Template radius fields and the "Set all bends" radius default to the machine radius.
- The page exposes `window.WB` (`part()`, `setLimits(o, note)` (locks the listed fields), `setRadii(r)`, `refresh()`, `goDesign(i)`) and fires `wb:part` after each change; Program re-syncs the limits on every `wb:part`, so a late load of `config/machine` can't bring back stale values.

## Geometry conventions
- Bend angle θ at point i is the deflection between the incoming and outgoing segment directions.
- Tangent setback: t = r·tan(θ/2).
- Straight (feed) length of a segment = segment length − t at its start point − t at its end point.
- Developed length = sum of straights + sum of r·θ.
- **L** is the distance between bend points.
- **Rotate** is the signed rotation of the wire about its incoming axis, from the previous bend plane to this one. The first bend is always 0, because it sets the reference plane.
- **Bend** is the signed bend angle. A negative value means the pin bends from the other side.
- With two-sided bending (`bidir`) on, each bend picks whichever side needs the smaller rotation. With it off, every bend is positive.
- Changing L, Rotate or Bend in the table rebuilds everything after that point. The start point, first direction and first bend plane stay fixed.
- The CAM keeps the drawn bend points and recomputes straights with the machine radius.

## Checks the designer runs
- Arcs overlapping on a segment.
- Inner straight shorter than `minFeed`.
- Lead-in or tail shorter than `minEnd`.
- Bend larger than `maxBend`, or a fold-back.
- Radius below `minR`, or below the wire diameter.
- Bends with another radius than the machine's (info, when synced).
- Cumulative rotation beyond `rotLimit`.
- Developed length longer than `maxStock` (2500 mm; also an error in Program).
- Wire touching itself: segments closer than the wire diameter.

Collisions between the part and the machine while it is being bent are checked in the Program workspace by full simulation (see `program-cam.md`). In the simulation the wire is drawn red; the contact point of a collision is marked yellow and the part it hits lights up. The target preview pulses from the machine end to the tip (4.8 s period) and hides during playback.
