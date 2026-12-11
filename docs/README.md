# Documentation

These are the working design notes of the project, written while the machine and the app were being designed. They are dated, and later notes win where they disagree with earlier ones.

| Note | About |
|---|---|
| [app-plan.md](app-plan.md) | The big picture: machine v2 (CAD v2.8), axis map, GRBL settings, enclosure, the app's three workspaces, next steps |
| [program-cam.md](program-cam.md) | CAM: bend kinematics, planner, collision check, head-flip rule, G-code conventions |
| [designer-notes.md](designer-notes.md) | Design workspace: part data model, geometry conventions, STEP import, checks |
| [app-run-mode-and-tools.md](app-run-mode-and-tools.md) | App change log (rounds 9–29) and what is not yet verified on the real machine |
| [feed-control.md](feed-control.md) | Feed: measuring wheel, wire sensor, rod-to-rod pushing, Pico protocol, closed-loop length |
| [wiring.md](wiring.md) | Electronics: power, E-stop, Rabbit board terminals, Pico pins |
| [straightener.md](straightener.md) | Wire straightener add-on |
| [signing.md](signing.md) | Signing the Windows and macOS installers: which certificates and which GitHub secrets |
| [resources.md](resources.md) | Rabbit GRBL, GRBL protocol, bending math, papers, reference machines, CAD sources |
| [coding-standards.md](coding-standards.md) | Rules for new and changed code, what CI checks, the lint baseline |
| [code-quality-plan.md](code-quality-plan.md) | Code quality audit of 2026-12-11 and the clean-up plan, in priority order |

Some notes mention files that are not in the repo yet: the CadQuery scripts and check scripts (`bend_head.py`, `check3.py`, …), the browser tests (`t1xx.py`) and the full mechanical design doc and parts list. The CAD will be added under [`../cad/`](../cad).

The Rabbit Board 4-Axis user manual is available from [SourceRabbit](https://www.sourcerabbit.com/Shop/pr-i-106-t-rabbit-board-4-axis.htm).
