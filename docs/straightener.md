# Wire straightener add-on (SR-xx), designed 2026-12-08

CAD: CadQuery script `straightener.py` (parametric), STEP assembly in machine coordinates, 15 STLs. Not in this repo yet (CAD files will be added later).

## Concept
- Two identical 7-roller modules: module H first (rollers on vertical axes, knobs to -Y), then module V (horizontal axes, knobs up). Pitch 32 mm, 4 fixed + 3 adjustable rollers.
- Rollers: LV20/8-2RS V-groove (8x30x14, 120 deg). One roller set covers 0.5-5 mm. Groove-bottom diameter assumed 23 mm (`APEX_D`): measure a real roller.
- Axles: Ganter ISO 7379-8-M6-45 (fixed) / -30 (slides). Adjusters: Ganter GN 5337.2-40-M8-70 star knobs pushing printed slides (DIN 934 M8 + DIN 9021 in the body bridge, DIN 985 M8 on the stud tip retracts the slide). Printed lock wheels with DIN 439 M8.
- Scale window in each cheek: reading = slide axle height relative to the machine wire axis, travel -1..+23 mm. Setup table per gauge and material is in the design doc.
- Guide inserts SR-14 per tooling set T1-T5 (bore = d_max + 1, offset for the wire height in the V).
- Wire centre = machine axis at 2.75 mm, +-1.3 mm at 0.5 / 5 mm.

## Mounting
- SR-01 plate on the outside of EN-05, 4x M8x30 into the tapped rail ends (Y +-71, Z -285/-325). Post = spare 4040 cut to 258 (X -671..-631), beam = uncut spare 4040 x 600 (X -1217..-617, top Z -50). SR-02 corner cap, SR-03 gusset, SR-04/05 saddles with Ganter GN 505-10-M8 T-nuts, SR-06 entry funnel.
- Module V X -934..-690, module H X -1194..-950. Total length 601 mm behind the cabinet.

## Checks
- 142 parts: no internal overlaps. Slides at both travel ends: no overlaps. No contact with the machine. Lid sweep 0-85 deg: >= 55 mm clear.

## Limits and app impact
- Rated for mild steel to 5 mm (roller load ~590 N, drag ~66 N) and stainless/spring wire to ~3.5 mm. Hard 5 mm wire: ~1170 N and ~260 N drag, so use pre-straightened rods.
- App: for coil feeding, set maxStock to the coil length or turn rod pushing off. The encoder loop handles slip from the drag.

## Open
- Measure the LV20/8 groove bottom. Check the rail-end thread depth. A coil pay-off is not designed. Ganter STEP files can replace the stand-ins.
