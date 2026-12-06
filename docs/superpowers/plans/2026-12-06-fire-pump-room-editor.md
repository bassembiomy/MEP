# Sub-project 9 Implementation Plan: pump room editor and zone control valve assembly

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- The pump room gets its own drawing, with polygon room and tank areas.
- The app fits the NFPA 20 layout into the room, and the user can drag or rotate equipment; the trim stays attached and the piping is re-routed.
- PR-* checks report each violation with its location.
- The zone control valve assembly follows the NFPA 13 order, includes a check valve and is correctly spaced. Every view is drawn from one model.

**Architecture:**
- **Pump room.** Today's `designPumpRoom` stays the automatic first pass. New modules in `engine/fireProtection/pumpRoom/` handle the fit, the overrides, the re-pipe and the checks, on a frame in mm.
- **Zone control valve assembly.** A new `floor/zoneAssembly.ts` is built after the riser, because the PRV is the riser's decision. The plan overlay, riser overlay and FP-201 all read it.

**Tech Stack:** TypeScript, React 19, zustand, react-konva, electron-vite. Tests run with `npx tsx`.

**Spec:** `docs/superpowers/specs/2026-12-06-fire-pump-room-editor-design.md` (sections 1–7, including §7.6, the decisions taken while writing the red test).

**Red test:** `src/renderer/src/engine/__tests__/firePumpRoomEditor.test.ts`, written by Opus, must pass at the end. Run it from `src/renderer/src/engine` with `npx tsx __tests__/firePumpRoomEditor.test.ts`.

## Global Constraints
- **NFPA always governs.** A layout that breaks NFPA 20, NFPA 13 or NFPA 70 §110.26 is a failed check, never silently allowed and never silently "fixed" by growing the room.
- **No invented clause numbers.** Reuse the reference strings of existing engine checks. List every new reference in the task report so Opus can verify it.
- **Every other test stays green:**
  - `for f in __tests__/fire*.test.ts __tests__/cadImport.test.ts; do npx tsx $f >/dev/null 2>&1 || echo FAIL $f; done` (from `src/renderer/src/engine`) prints nothing. `deploymentAcceptance` was failing before this work; ignore it.
  - `npm run typecheck` and `npx electron-vite build` (from `/home/user/MEP`) are clean.
- **Old tests:** where an existing test asserts the old behaviour, update it to the new behaviour with its intent kept, and say so in the report. The only expected ones are the PRV-before-ZCV order in `fireShopSymbols` and the 5-item trim order in `fireRouting`.
- **Repository rules:**
  - Do not commit or push; Opus commits.
  - No model names in code or comments.
  - Scratch files go in `/tmp/claude-0/s/552436654588/scratchpad`.
- **`DesignCheck.location?: {x, y}`** is already added in `fpTypes.ts`. Use it; don't redefine it.

## File ownership
- **Task A (zone control valve assembly, §7):**
  - `floor/zoneAssembly.ts` (new), `standards/trimSpacing.ts` (new);
  - `floor/valveTrim.ts`, `floor/floorTypes.ts`, `floor/floorPiping.ts`, the floor hydraulics file that builds `FloorCalcResult`, `floor/floorPipingOverlay.ts`;
  - `riser/riserPlanOverlay.ts`, `riser/systemRiser.ts`, `riser/riserTypes.ts`;
  - `drawing/sheetSystemRiser.ts`;
  - the tests `fireShopSymbols.test.ts` and `fireRouting.test.ts`, assertion updates only.
- **Task B (pump room model, engine and outputs, §1, §3, §4):**
  - `project/fireProjectTypes.ts`, `project/fireProjectModel.ts`, `project/projectFile.ts`, `project/pumpRoomPlacement.ts`, `project/treeToFireInput.ts`;
  - `fpTypes.ts` (except `DesignCheck`), `fireProtectionEngine.ts`, `tankDesigner.ts`;
  - `pumpRoom/*` (new);
  - `drawing/sheetPlan.ts`, the schedule sheet (the `C` remark);
  - `export/ifcWriter.ts`, `export/exportPackage.ts`, `export/levelModelDxf.ts` (pump room model DXF).
- **Task C (UI, §2 plus the ZCV markers):**
  - `store/fireProjectStore.ts`;
  - `fire/project/*`: a new `PumpRoomCanvas.tsx` and `PumpRoomProps.tsx`, plus `ProjectTree.tsx`, `ProjectNodeView.tsx`, `PropertiesPanel.tsx`, `FireLevelCanvas.tsx` (ZCV markers), and the Checks panel with its "Show" button.

**Order:** A and B run in parallel, since their files don't overlap. C starts after both, and D (Opus) comes last.

---

## Task A (Sonnet): zone control valve assembly
**Acceptance:** red test sections 9, 10 and 11 pass, together with all the global constraints.

- [ ] **A1. Spacing data.** Create `standards/trimSpacing.ts`, exporting `TRIM_SPACING` with the values from spec §7.6. Each value has the form `{ value: number; source: string }`.
  - The flow switch values cite "vane-type waterflow detector listing / installation instructions (NFPA 13 requires installation per listing); verify against the selected product".
  - `bodyGapMm` cites wrench and maintenance access.
- [ ] **A2. Assembly model.** Create `floor/zoneAssembly.ts` with the types and functions in spec §7.6.
  - **Path.** It starts at the fcva node (the riser connection) and runs inside the stair, away from the feed leg as `buildTrim` does today. Where the straight depth is short, it bends 90° along the longest free direction inside the stair. Move `depthInside` into this module and reuse it.
  - **Items.** Place them in the §7.1 order. On a PRV floor that is ZCV, PG-in, PRV, PG-out, RV (on a branch), CV, FS, PG, ITD; otherwise ZCV, CV, FS, PG, ITD. TS sits at the ZCV point.
  - **Spacing.** Advance a cursor along the path, so that each item gets the smallest `sMm` that meets every `TRIM_SPACING` rule. FS also keeps its distance from the path's interior bends.
  - **Body lengths.** `gateValveLengthMm` for the ZCV, `checkValveLengthMm` for the CV, the gate length for the PRV, and 150 mm for the FS saddle body.
  - **PRV floor.** The floor has a PRV when the riser's floor valve for that level (`p.generated.riser.floorValves`, `levelId` match, covered levels included) has `prv`.
  - **Tags.** Built from the level tag (`levelTag`): `ZCV-L1`, `TS-L1`, `CV-L1`, `FS-L1`, `PG-L1`, `PG-L1-IN`, `PG-L1-OUT`, `PRV-L1`, `RV-L1`, `TD-L1`. A covered level uses its own tag.
  - **References** (NFPA 13-2019; reuse the strings `valveTrim` already has):
    - the check valve cites the combined-system rule (NFPA 13-2019 §16.15.2.2 / Figure A.16.15.2.2) and the floor control requirement;
    - the PRV cites the indicating valve on the PRV inlet, the gauges on its inlet and outlet, and the relief valve on its outlet. Use the clause numbers in `sheetSystemRiser` (§16.11) and report them for review.
- [ ] **A3. Checks.** Add `zoneAssemblyChecks` and `allZoneAssemblyChecks`, giving ZCV-ORDER, ZCV-CHECK, ZCV-SPACING, ZCV-ACCESS, ZCV-DRAIN and ZCV-VIEWS, each with a `location`.
  - **ZCV-VIEWS** compares the overlay's symbol centres with the model positions (≤ 1 mm) and their order.
  - **ZCV-DRAIN** checks the TD size against NFPA 13 Table 16.10.4.2 (`drainSizeIn`) and the drain line to the drain riser.
- [ ] **A4. Hydraulics.** Add `assemblyLossPsi` to `FloorCalcResult`: the ZCV, CV and PRV at their NFPA 13 equivalent lengths (use the engine's existing equivalent-length table), plus the path pipe, by Hazen-Williams at the floor demand flow.
  - The riser's floor valve demand pressure includes it.
  - Bump `FLOOR_PIPING_VERSION`, so `upgradeGeneratedData` regenerates old projects.
  - The CV is computed at the floor stage. The PRV loss is added at the riser stage, where the PRV is known.
- [ ] **A5. Views from the model.**
  - **`floorPipingOverlay`:** replace `layoutTrim` with the model. Draw the path pipe, each item's symbol at its `(x, y)` rotated to its path segment, the branch stubs for PG, ITD and RV, and the ITD drain to `FP-RISER-DN`.
  - **`riserPlanOverlay`:** draw the PRV variant from the model; stop placing it independently.
  - **FP-201 (`sheetSystemRiser`):** draw the §7.1 order from the riser, with ZCV first and PRV after it, and add the CV (`FP-VLV-CHK`, TAG `CV-xx`). The `trimRows` schedule includes CV, plus PRV, RV and the gauges where present.
  - Update the general note to name the check valve.
- [ ] **A6. Old tests.** Update the `fireShopSymbols` PRV-floor assertion to ZCV, gauge, PRV, gauge from the riser, and the `fireRouting` trim order to the new kinds. Keep their intent.
- [ ] **A7. Run.** Red test sections 9–11, all fire tests, typecheck, build. Report the new clause strings.

## Task B (Sonnet): pump room model, engine and outputs
**Acceptance:** red test sections 1–8 pass, together with all the global constraints.

- [ ] **B1. Types** (spec §1, §7.6):
  - `PumpRoomNode` gets `drawing`, `alignment`, `roomPolygon`, `tankWallEdge`, `layoutPose` and `overrides`.
  - `TankNode` gets `polygon` and `onPumpRoomDrawing`.
  - Add `DrawingAlignment`, `LayoutPose` and `EquipmentOverride`.
  - `FireDesignInput` gets `pumpRoomOutline?: { polygonMm: [number, number][]; tankWallEdge: number | 'auto'; tankPolygonMm?: [number, number][]; pose?: LayoutPose; mirror: boolean; overrides: Record<string, EquipmentOverride> }` (polygons in drawing orientation, mm) and `givenTank.footprintAreaM2?`.
  - `PumpRoomLayout` gets `outline?`, `pose?` and `customized: string[]`, with `[]` when no polygon is given.
- [ ] **B2. Model functions** (`fireProjectModel.ts`):
  - **`setPumpRoomPolygon`.** Normalise the polygon to counter-clockwise, require ≥ 3 points, and keep the same guards and the auto-sprinkler rule as `setPumpRoom`. Set the derived `rect` and clear the pose and overrides.
  - **`setTankPolygon`.** Needs a pump room level. It sets `tank.levelId` to the pump room level and `onPumpRoomDrawing` to `drawing !== null`, and sets the derived `rect`.
  - **`setPumpRoomDrawing` and `setPumpRoomAlignment`.**
  - **`setEquipmentOverride` (`null` removes it) and `resetEquipmentOverrides`.**
  - **`updatePumpRoom`** accepts `tankWallEdge` and `layoutPose`.
  - **`setPumpRoom(rect)`** also fills `roomPolygon` (rect corners) and `tankWallEdge` (from `tankWall`).
  - **Derived rect:** the bounding rect with u along the tank wall edge (the auto edge when it is `'auto'`), mapped to level coordinates through the alignment.
  - Each function keeps the store's guards (project open).
- [ ] **B3. Migration** (`projectFile.ts`): an old rect becomes the polygon, the old tank wall becomes `tankWallEdge`, and the tank rect becomes the tank polygon. New fields get their defaults, and the file version is bumped.
- [ ] **B4. `treeToFireInput`:** pass `pumpRoomOutline`, with the polygons in mm (drawing units × mpu × 1000, aligned to the level). `givenPumpRoom` is the bounding size along the edge. `givenTank.footprintAreaM2` is the tank polygon's area.
- [ ] **B5. `pumpRoom/pumpRoomFrame.ts`:** the frame exactly as `pumpRoomPlacement.roomFrame` defines it. The origin is the end of the tank wall edge, x is its left normal, y is the reverse edge direction, and with `mirror` the origin is the start and y the edge direction. `offsetMm` moves the origin along y. Conversions go both ways.
- [ ] **B6. `pumpRoom/fitPumpRoom.ts`:** the candidates, order, score and ties as in spec §3.2 (updated). Store nothing in the engine; the result carries `pose`. When `pose` is given, use it and don't fit.
- [ ] **B7. `pumpRoom/applyOverrides.ts`:**
  - Move or rotate each overridden item about its footprint centre.
  - Each item carries its attached trim (spec §3.3): the valves of that pump on its suction and discharge (matched by tag or by position on its own `SUC-`, `DIS-` and `DRN-` pipes), its nozzles and pad, and the straight-suction segment.
  - Controllers, the jockey pump, the fuel tank, doors, louvers and sleeves move too. Doors and sleeves snap to the outline.
- [ ] **B8. `pumpRoom/repipe.ts`:**
  - A 50 mm grid A* router inside the outline, with the obstacles and costs of spec §3.4.
  - Re-route only pipes whose end equipment moved, keeping the ids (`SUC-FP-2`, `DIS-FP-2`, `HDR-*`, `TST-*`, `JKY-*`, `SNS-*`, `DRN-*`, `REL-*`, `FUEL-*`, `EXH-*`).
  - Suction ends in the attached straight run, and the route never bends inside it.
  - Discharge ends on the header.
  - Valves that are not attached trim keep their distance from the start of their pipe.
  - Penetrations move to where the route crosses the outline.
  - A pipe that can't be routed is drawn straight and dashed, and fails PR-ROUTE.
  - Must be deterministic.
- [ ] **B9. `pumpRoom/checkPumpRoom.ts`:** the PR-* checks of spec §3.5, each with a frame-mm `location`. The `room-fit` check detail says the outline is kept and not grown when the room is too small.
- [ ] **B10. Pipeline** (`fireProtectionEngine.ts`): `designPumpRoom` → fit (only without a pose) → `applyOverrides` → `repipe` → `checkPumpRoom`. Then:
  - `room.outline` is the polygon in frame mm;
  - `room.lengthMm` and `room.widthMm` are its bounding box, never grown;
  - the checks are merged.

  Without `pumpRoomOutline`, the output is today's.
- [ ] **B11. Outputs:**
  - **`pumpRoomOverlay`:** draw the outline polygon, with the equipment mapped through the frame and the alignment.
  - **`sheetPlan` (FP-101):** walls from `outline` as `FP-WALL` polylines (inner and outer), and doors, louvers and sleeves on their edges.
  - **Schedule:** a `C` remark on customized items.
  - **IFC:** walls from the polygon.
  - **`exportPackage`:** add `pumproom/PumpRoom-model.dxf` when `pumpRoom.drawing` exists. Use the `levelModelDrawing` pattern: background on `A-BKGD-*` plus the overlay as inserts. Add a README line.
- [ ] **B12. Run.** Red test sections 1–8, all fire tests, typecheck, build. Report the new clause strings.

## Task C (Sonnet, after A and B): UI
**Acceptance:** typecheck and build clean, plus the Opus e2e in Task D.

- [ ] **C1. Store** (`fireProjectStore.ts`):
  - **Actions:** import the pump room drawing (DXF or DWG through the existing parsers), set the alignment, set the room or tank polygon, set or clear an override, reset, re-fit (`layoutPose: null`), and choose the tank wall edge.
  - **Undo:** an override history stack for Ctrl+Z.
  - **Re-design:** recompute the result after each edit.
  - **Selection:** `'pumpRoom'` opens the new workspace.
- [ ] **C2. `PumpRoomCanvas.tsx`** (react-konva, the same patterns as `FireLevelCanvas`):
  - **Drawing:** the CAD entities, the polygons, the layout using the sub-project 8 symbols and the equipment outlines, the pipes by service colour, the clearance zones as a light hatch, and the violation markers as numbered red rings.
  - **Tools:** room, tank, tank wall pick, align, and select/move. Polygon drawing is the same as the room tool (preview line and points, Enter or double-click to close, Esc to cancel), and clicks snap to CAD endpoints within 8 px.
  - **Moving:** dragging snaps to 50 mm and previews a throttled re-pipe; R rotates 90°.
- [ ] **C3. `PumpRoomProps.tsx`:**
  - the drawing file, the alignment state and the tank wall edge;
  - the status line (auto or customized (n); NFPA OK or n violations);
  - the violation list (clicking an entry zooms to it);
  - the reset and re-fit buttons;
  - the existing pump room and tank props kept.
- [ ] **C4. Checks tab:** PR-* and ZCV-* rows get a "Show" button that opens the pump room workspace, or the level canvas at the location. `FireLevelCanvas` draws the ZCV violation markers.
- [ ] **C5. Run.** Typecheck and build; there must be no console errors in a quick Playwright smoke test (Opus runs the full e2e).

## Task D (Opus): review, e2e, commit
- [ ] **Review A, B and C** against the spec. Verify every new NFPA reference string, and fix or flag any that are wrong.
- [ ] **E2E with Playwright** (serve `out/renderer`):
  1. Import a pump room DXF and align it.
  2. Draw the L room and the tank, and check that the layout shows.
  3. Drag FP-2 and check that the piping changes and the violation list updates.
  4. Undo, then save, reopen and check the overrides.
  5. Check that FP-101 shows the polygon walls.
  6. On tower7, check that the zone assemblies on the level canvas are in order, with the CV.
- [ ] **Commit and push** to `claude/gallant-ritchie-y0g5o2`, then add a sub-project 9 section to the PR body.
