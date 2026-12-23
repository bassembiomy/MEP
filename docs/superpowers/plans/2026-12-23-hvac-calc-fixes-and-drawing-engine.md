# HVAC calculation fixes and shared drawing engine (plan)

Spec: `docs/superpowers/specs/2026-12-23-hvac-calc-fixes-and-drawing-engine-design.md`

## Phase 1: calculations and bugs
- [x] `units.ts`: one conversion boundary; toggling units converts the project and every zone
- [x] Load calculation: envelope, solar, humidity, exhaust, listed assumptions
- [x] Duct friction, static pressure along the real path, balancing
- [x] Unit scoring, air distribution units, validation results, DXF reader
- [x] Agent sheet symbols at sheet scale; the builder rejects a zero scale
- [x] Panels: new inputs, unit labels, IP values to the catalog
- [x] Canvas labels: constant screen size, no overlap

## Phase 2: drawing engine
- [x] `dimension` and `hatch` entities, DIMENSION / HATCH in the DXF, one dimension style per sheet scale
- [x] `MEP-MONO.ctb`, named by every layout and added to the export package
- [x] Real text widths; dimension and tag texts move off other texts; long schedules continue on FP-105A
- [x] Test: no text on text and nothing outside a sheet, for the default design and a complete project

## Checks
All `engine/__tests__/*.test.ts` scripts and `main/__tests__/dwgExport.test.ts`, both type checks, the electron-vite build, and an ezdxf audit of
the export package. Not checked: opening the files in AutoCAD itself.
