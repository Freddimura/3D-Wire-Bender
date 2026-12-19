# Electronics and wiring (v2.8)

Written 2026-12-07. The full overview page (three schematics: power + E-stop, signals, 3-wire sensor hookup; terminal lists, cables, power-up checks) is not in this repo yet.

## Power
- 230 V → IEC C14 inlet (switch + fuse T6.3 A slow, up to T10 A if K1 pull-in blows it) → EMI filter 10 A → mains bus.
- Always on: F1 T1 A → **Mean Well HDR-60-12** (12 V 4.5 A, DIN) → Rabbit board, 4 NPN sensors, fan, status LED. *Replaces the 36→12 V buck*, so board + USB stay alive on E-stop.
- Control circuit: F2 T1 A → E-stop NC1 (**Eaton M22-PV/K02**, 2 NC) → Power ON button (NO) with K1 pole 2 as self-hold → K1 coil → N.
- Motor power: **K1 = Hager ESC225** (25 A, 2 NO, 230 V coil), pole 1 switches L to the four 36 V / 200 W PSUs, one per CL57T. N direct.
- PE star stud on the chassis (inlet, filter case, all PSU PE, DIN rail, tray/deck/driver wall, lid via braid strap, cable shields at cabinet end). 0 V star on one DIN terminal (all PSU V−, board GND, sensor BU, Pico GND); optional single 0 V–PE bond.

## Rabbit board terminals
- LIM X: E-stop NC2 (new) → app sees Pn:X, sends Ctrl-X, asks to rehome. Hard limits stay off.
- LIM Y / Z / A: home sensors (LJ8A3-1-Z/AX, P+F NBB0,8-5GM25-E1 = NPN NC confirmed, LJ8A3-1-Z/AX).
- Prb: inlet wire sensor (Pn:P).
- X/Y/Z/A STP·DIR → CL57T PUL+/DIR+, PUL−/DIR− → board GND. ENA open. Step Enbl unused.
- PWM/DIR, Mist, Flood, Lock/Blow/Door free (cutter valve later; check whether Door is an input in Rabbit GRBL).
- −/+ on each LIM pair are the two ends of one input. **Measure which terminal sits at ~12 V** before wiring: BK there, other side to 0 V, BN +12 V, BU 0 V.

## Drivers and motors (v5 motor swap, 2026-12-19)
| Axis | Motor | Rated | CL57T S1 (current) | Pulses/rev |
|---|---|---|---|---|
| X feed | 23HE22-4004D-E1000, 1.2 N·m | 4.0 A | 4 A RMS / 5.6 A peak (S1 = 4) | 1600 |
| Y pin lift | 23HE22-4004D-E1000, 1.2 N·m | 4.0 A | 4 A RMS / 5.6 A peak (S1 = 4) | 1600 |
| Z bend disc | 23HS45-4204D-E1000, 3.0 N·m | 4.2 A | 4 A RMS / 5.6 A peak (S1 = 4) | 1600 |
| A head | 23HS45-4204D-E1000, 3.0 N·m | 4.2 A | 4 A RMS / 5.6 A peak (S1 = 4) | 1600 |

- S1 positions 4–9 all give 4 A RMS and differ only in loop gains; 4 is the factory gain. The next band (A–F, 5 A RMS) is above both motors' rating. SW6 off = closed loop.
- The swap changes no driver current: only the motor cables move between drivers.

## Pico (feed monitor), suggested pins
GP2/GP3 encoder A/B (4.7 kΩ pull-ups to 3V3, encoder powered from VBUS), GP6 feed hold, GP7 cycle start (buttons to GND; the app sends `!` / `~`), GP10–13 driver ALM X/Y/Z/A, GP14 lid switch (optional), GP16 status LED MOSFET. Second panel USB jack for the Pico.

## Why feed hold / start moved to the Pico
The Rabbit 4-axis manual shows no hold/start inputs (Lock/Blow/Door are listed as tool-change outputs). The earlier note in app-plan.md ("buttons go to the Rabbit board's control inputs") is superseded.

## Open
- Bulkhead needs one more 22 mm hole (Power ON).
- Y and Z motor/encoder cables + sensors through the quill/drum must be torsion-rated.
- App: watch Pn:X → reset; read Pico button/ALM lines (protocol extension of `E <counts>`).
