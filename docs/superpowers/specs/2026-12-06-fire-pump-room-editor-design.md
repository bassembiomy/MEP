# Sub-project 9: pump room editor (own drawing, polygon areas, auto layout, drag and re-pipe) and zone control valve assembly checks

Date: 2026-12-06. Requested by the user: "make the pump room that I can add a drawing for it and select the area of the tank and pump room and then you set the pumps and hookups and piping system like for a customization purpose".

**User's choices:**
- **Drawing:** the Pump Room node gets its own drawing: the architect's enlarged pump room plan, as DXF or DWG.
- **Areas:** the pump room and the tank are any polygon, drawn by clicking corners.
- **Customization:** the user drags or rotates equipment, and the app re-routes the piping and re-checks NFPA live.
- **Room too small:** the outline is never grown. Every violation is listed with its location.
- **Approach 1:** today's engine (`designPumpRoom`) stays the automatic first pass. A fitter places that layout in the polygon, user overrides move equipment together with its own trim, and a re-pipe step routes the connecting pipes.

NFPA governs every rule here. The editor may never produce a layout that silently breaks NFPA 20: each breach is a check with status `fail`.

The fabrication data in the old "sub-project 9" offer (cut lengths, hangers, bill of materials) moves to sub-project 10.

## 1. Data model (`project/fireProjectTypes.ts`)

```ts
interface PumpRoomNode {
  levelId: Id | null;
  rect: RectPlacement | null;          // DERIVED when roomPolygon is set (see §1.2); kept for legacy consumers
  clearHeightM: number | null;
  tankWall: 'auto' | RectEdge;         // legacy (rect mode)
  mirror: boolean;                     // legacy (rect mode)
  systems: FireSystem[];
  // ── new ──
  drawing: LevelDrawing | null;        // own enlarged plan; null = use the pump room level's drawing
  alignment: DrawingAlignment | null;  // pump-room drawing → level drawing; null = identity (same coordinates)
  roomPolygon: number[] | null;        // flat [x0,y0,…], pump-room drawing units, CCW, ≥ 3 points
  tankWallEdge: 'auto' | number;       // index i of edge (pi → pi+1) shared with the tank
  layoutPose: LayoutPose | null;       // chosen by the fitter; null = refit on next design
  overrides: Record<string, EquipmentOverride>; // key = equipment tag (FP-1, JP-1, FPC-1, FT-1, TH, DOOR-1, …)
}
interface TankNode { …existing; polygon?: number[] | null; onPumpRoomDrawing?: boolean }

interface DrawingAlignment {           // similarity transform (rotation + translation; scale from the units)
  from: [{x,y},{x,y}];                 // two points picked on the pump room drawing
  to:   [{x,y},{x,y}];                 // the same two points picked on the level drawing
}
interface LayoutPose { edge: number; mirror: boolean; offsetMm: number } // tank wall edge, mirror, slide along it
interface EquipmentOverride { dxMm: number; dyMm: number; rotDeg: 0 | 90 | 180 | 270 }
```

1. **Migration.** `parseFireProjectFile` turns an old `rect` into a 4-point `roomPolygon` with `tankWallEdge` equal to the old tank wall. It turns `tank.rect` into `tank.polygon` and sets `drawing: null`, `alignment: null`, `overrides: {}` and `layoutPose: null`. The file version is bumped. An old project opens with the same layout as before (test).
2. **Derived rect.** Whenever `roomPolygon` is set, `rect` is recomputed. It is the polygon's bounding rectangle with u along the tank wall edge, mapped to level coordinates through `alignment`. So the level overlays, the feed main start, the suction route and IFC keep working. The tank rect is derived the same way. The tank's usable plan area is the **polygon area**, not the rectangle's: `givenTank` gets a new `footprintAreaM2`, which `tankDesigner` uses when present.
3. **Coordinates.** A point p on the pump room drawing maps to the level as `alignment(p)`. With `drawing: null`, the polygons are drawn on the level drawing and the alignment is the identity.

## 2. UI: the pump room workspace

1. **Opening it.** Clicking **Pump Room** in the project tree opens `PumpRoomCanvas` (new) in the main area, beside a properties panel (`PumpRoomProps`, which extends `PumpRoomTankProps`).
2. **Toolbar:**
   - Import drawing (DXF/DWG), using the shared CAD import from the last fix.
   - Align to level: pick 2 points here, then 2 on the level.
   - Draw room polygon.
   - Draw tank polygon.
   - Pick tank wall (click an edge).
   - Select or move.
   - Rotate 90° (key **R**).
   - Reset item.
   - Reset all.
   - Re-fit.
3. **Drawing polygons.** It works like the room tool on the level canvas: click points, double-click or Enter to close, Esc to cancel. A dashed preview line and points show while drawing. Clicks snap to CAD endpoints and intersections within 8 px. The room and tank can each be redrawn, which clears `layoutPose` and the overrides after a confirm.
4. **What the canvas shows:**
   - the drawing, then the room and tank polygons;
   - each item's working-clearance zone as a light hatch;
   - the layout, using the sub-project 8 symbols and equipment outlines: pumps with pads, jockey pump, controllers, fuel tank and bund, ATS, trench, sump, doors, louvers, sleeves and puddle flanges;
   - every pipe by service and colour, with its valves and fittings;
   - a violation marker (red ring and number) at each failed check location, listed in the properties panel. Clicking a list row zooms to it.
5. **Editing.**
   - **Draggable:** a fire pump (with its pad, nozzles and own trim), the jockey pump, a controller, the fuel tank, the ATS, the test header, the system outlet, a door, a louver and a wall sleeve. Doors, louvers and sleeves slide along the polygon edges and snap to the nearest edge.
   - **Snapping:** a drag snaps to a 50 mm grid.
   - **Live re-pipe:** the drag shows a live preview, throttled to one re-pipe per animation frame. The full design (checks and hydraulics) runs on release.
   - **Undo:** Ctrl+Z undoes overrides, using the store's history.
6. **Status.** The pump room node shows **auto** or **customized (n items)** and **NFPA: OK** or **n violations**.

## 3. Engine

New folder `engine/fireProtection/pumpRoom/`:

1. **`pumpRoomFrame.ts`.** Converts between the pump room frame and the drawing:
   - **Frame:** the engine's room coordinates, in mm. The origin is where the tank wall edge starts, x points into the room (perpendicular to that edge) and y runs along it.
   - **Pose:** `LayoutPose` sets the tank wall edge, the mirror (y flipped), and `offsetMm` (a shift along the tank wall).
   - **Conversions:** to and from pump room drawing units, using `metresPerUnit`.
2. **`fitPumpRoom(input, polygon, tankWallEdge) → { pose, layout, score }`.**
   - Runs `designPumpRoom` with `givenPumpRoom` set to the bounding size of the polygon along the edge, then tries:
     - every candidate tank wall edge: the chosen one, or, on `'auto'`, the edges that touch the tank polygon, else every edge longer than 2 m;
     - both mirror settings;
     - offsets along the edge in 250 mm steps.
   - **Score:**
     - 1000 × each equipment footprint or pad outside the polygon;
     - 100 × each failed clearance;
     - plus the total pipe length in metres.
   - The lowest score wins. Pipe length is not part of the score.
   - **Ties** keep the earlier candidate.
   - **Candidate order:** the chosen or auto tank wall edges in edge order; the mirror setting as set before its opposite; offset 0, then +250, −250, +500 and so on. The first candidate is therefore the old rectangle behaviour, so a fitting old project keeps its layout exactly (test section 1). The result is stored in `layoutPose` the first time, and re-fit only on the **Re-fit** command or when a polygon changes.
3. **`applyOverrides(layout, overrides) → layout'`.**
   - Moves or rotates each overridden item together with its **attached trim**: the parts that are fixed to the item in NFPA 20 and are never routed.
   - **Fire pump trim:**
     - suction: the eccentric reducer (flat on top, §4.14.6.4), then a straight run of ≥ 10 × the suction pipe diameter (§4.14.6.3.1), then the suction OS&Y;
     - discharge: the concentric increaser, then the check valve, then the discharge OS&Y (§4.15.6);
     - the casing relief valve (§4.13.1.1), the pressure gauges on suction and discharge (§4.11), the circulation relief and the main relief valve with its outlet (§4.20);
     - the sensing line tap point (§10.5.2.1).
   - **Jockey pump trim:** its suction and discharge isolation valves and check valve.
   - **Controller:** its own trim, a sensing line connection.
   - Every overridden item then sits at its new position, and the pipes are cut back to the end ports of the trim.
4. **`repipe(layout', polygon, tankPolygon) → layout''`.**
   - **Router:** right-angle A* on a 50 mm grid inside the polygon, shrunk by half the pipe OD plus 50 mm wall clearance.
   - **Hard obstacles:** equipment footprints, pads grown by 100 mm, the controllers' NFPA 70 §110.26 working spaces (in front of the panel: 1.0 m deep by panel width or 762 mm, whichever is larger), the door swing, and the trench (pipes may cross it).
   - **Costs:** 1 per metre, 1.5 per bend, and 3 per crossing of a pipe already placed (pipes run at 2 elevations, as in the engine's high/low levels).
   - **Routing order:**
     1. **Suction main:** from the tank wall penetration (puddle flange on the tank wall edge, nearest the tank's outlet sump), along the shortest path to each pump's suction trim end. The router never ends with a bend inside the 10-diameter straight run.
     2. **Discharge header:** connects every discharge trim end. The header is a straight run where possible, with the system outlet (sleeve) on the edge the user chose, otherwise the edge nearest the feed main start on the level.
     3. **Test header:** from the discharge header to the test header (outside wall), keeping the flow meter loop in a straight run of the size and length the meter needs (§4.21.2).
     4. **Jockey lines:** suction from the suction main, discharge to the discharge header downstream of the main pumps' check valves.
     5. **Relief and drain lines:** routed to the trench, or to the sump when there is no trench.
     6. **Sensing lines:** from each controller to its pump's discharge between the check valve and the discharge OS&Y (§10.5.2.1). Routed at 1/2 in, with 2 check valves with 3/32 in orifices for water (§4.32).
     7. **Diesel only:** fuel line, fuel tank to engine; exhaust, from the engine to the nearest outside wall.
   - **No route found:** the pipe is drawn as a straight dashed line and a check `PR-ROUTE` fails at its midpoint.
   - **Penetrations:** they move to where the routes cross the polygon edges. Wall sleeves and puddle flanges are recomputed: sizes as today, with the wall named by the edge index.
   - **Valves:** the engine's `PlacedValve`s that are not part of the attached trim are moved along their route at the same distance from the route's start (flow order kept).
5. **`checkPumpRoom(layout'', polygon) → DesignCheck[]`.** Every check carries a `location` (frame mm, new optional field on `DesignCheck`):

   | id | rule | reference |
   |---|---|---|
   | PR-INSIDE | every footprint, pad and pipe inside the polygon | NFPA 20 §4.12.1 (equipment in the pump room) |
   | PR-CLEAR-PUMP | ≥ 0.9 m clear between pumps and between pump and wall, on the maintenance sides; | NFPA 20 §4.14.1.1 and manufacturer clearances (the engine's existing values) |
   | PR-CLEAR-CTRL | controller working space 1.0 m deep (≥ 0.762 m wide, 2.0 m high) free of pipes and equipment | NFPA 70 §110.26(A) |
   | PR-CTRL-SPRAY | controller not under a pipe joint or relief discharge | NFPA 20 §10.2.1 (controllers located or protected against water damage) |
   | PR-SUCT-STRAIGHT | ≥ 10 × the suction pipe diameter of straight pipe before the reducer; no elbow in the plane of the impeller nearer than that | NFPA 20 §4.14.6.3.1 |
   | PR-SUCT-REDUCER | eccentric reducer, flat on top | NFPA 20 §4.14.6.4 |
   | PR-OVERLAP | no 2 footprints, pads or working spaces overlap | NFPA 20 §4.12.3 (accessibility) |
   | PR-DOOR | a door on the polygon; swing clear of equipment; the exit path ≥ 0.9 m wide to every pump and controller | NFPA 20 §4.12.2.1.2 / NFPA 101 §7.3 |
   | PR-ROUTE | every pipe routed | — |
   | PR-TANK-WALL | the tank wall edge touches or faces the tank polygon (≤ 0.6 m, ≥ 1 m overlap), else the suction route from the tank is added as today | NFPA 20 §4.14.3 / NFPA 22 |

   **Clause numbers.**
   - They follow NFPA 20-2019 and NFPA 70-2020, the editions the engine already cites.
   - Where an existing engine check covers the same rule, the PR-* check reuses that check's reference string.
   - The plan task that adds the checks lists each new reference. Opus verifies them in review, and no reference is invented.

   The existing room checks keep running. Their size check now says "outline kept, not grown" and points to the PR-* checks.

6. **Pipeline.** `treeToFireInput` passes `roomPolygon` (frame mm) and `layoutPose`. `designFireProtection` then runs: `designPumpRoom`, then `fitPumpRoom` (only when no pose is stored), then `applyOverrides`, then `repipe`, then `checkPumpRoom`. The final layout is `result.room`. `PumpRoomLayout` gets new optional fields:
   - `outline?: [number, number][]` (the polygon in frame mm);
   - `pose?: LayoutPose`;
   - `customized: string[]`, the overridden tags.

   Consumers that need the true outline use `outline`, and the others keep `lengthMm` and `widthMm`, which become the bounding box:
   - the pump room plan sheet (FP-101): its walls are drawn from `outline`;
   - the IFC walls;
   - the level overlay.

## 4. Outputs

- **FP-101 pump room plan** (FP-104 is the schematic; corrected from the first draft):
  - plan and sections from the edited layout;
  - polygon walls;
  - each customized item tagged with a small "C" in the equipment schedule's remarks.
- **Level overlay:** the polygon, not the rectangle, with the equipment mapped through `alignment`.
- **Pump room drawing:** the overlay is also drawn on it. The DXF export of the pump room drawing (`levelModelDxf` pattern) is added as `PumpRoom-model.dxf` to the package.
- **IFC:** walls from the polygon.
- **Checks tab:** the PR-* checks with a "Show" button that opens the pump room workspace at the location.

## 5. Out of scope

- Hand-editing single pipe runs or fittings. The user picked drag and re-pipe, not full manual editing.
- A 3D view.
- Several pump rooms per project.

## 6. Tests

**Red test, written first by Opus:** `engine/__tests__/firePumpRoomEditor.test.ts`.

1. **Migration:** an old `.mepfire` file with a rect becomes a 4-point polygon, and the layout keeps its equipment and pipe coordinates within 1 mm.
2. **L-shaped room** (8 × 6 m with a 3 × 2 m corner cut away), with the tank touching the west edge and 2 electric fire pumps plus a jockey pump:
   - the fitter chooses the tank wall edge;
   - every footprint is inside the polygon;
   - no PR check fails.
3. **Drag:** FP-2 is moved 1.2 m along y and rotated 180°.
   - Its trim moves with it.
   - The suction route ends in a straight run of at least 10 × the suction diameter.
   - The discharge header still connects every pump.
   - All pipes are orthogonal and inside the polygon.
   - No pipe crosses a footprint.
4. **Controller blocked:** a pump dragged into the controller's working space fails PR-CLEAR-CTRL, at a location inside that space.
5. **Room too small** (4 × 3 m):
   - the outline is kept, with no growing;
   - the outline in the layout equals the polygon;
   - PR-INSIDE and/or PR-CLEAR fail with locations.
6. **Alignment:** the 2-point transform maps the pump room drawing onto the level, and the derived `rect` and the tank's polygon area reach `treeToFireInput`.
7. **Reset:** clearing the overrides gives the same result as the auto layout.
8. **Outputs:**
   - FP-104 draws polygon walls;
   - the package contains `PumpRoom-model.dxf`, which reads in ezdxf with 0 audit errors.

**E2E (Playwright):**
1. Import a pump room DXF.
2. Align it to the level.
3. Draw an L-shaped room and a tank.
4. Check that the layout appears.
5. Drag a pump, then check that the piping changes and the violation list updates.
6. Undo.
7. Save, then reopen, then check that the overrides were kept.
8. Check that the Drawings tab FP-104 shows the polygon.

## 7. Zone control valve assembly: arrangement, positions and spacing (added by the user 2026-12-06)

The user asked: "check that the hookups for the zone control are in the right arrangement, each in its right position, and with the distance between each other that the standards say".

**Today (`floor/valveTrim.ts` `buildTrim`):**
- The assembly is ZCV, TS, FS, PG, TD, in a row at 0.4 m.
- The spacing shrinks to `depth × 0.9 / 5` in a shallow stair, which can bring items about 0.15 m apart.
- TS is placed as its own item, although it is mounted on the valve.
- **No check valve.** NFPA 13 requires one where a sprinkler system is fed from a standpipe (combined system) and in each floor control assembly of a multistory building. This project's floors are fed from the combined risers, so it is a design gap.
- The level overlay (`layoutTrim`) and FP-201 place the items independently of the model. This is an open point from sub-project 8.

### 7.1 Arrangement (flow order, riser → floor)

| # | item | tag | position rule |
|---|---|---|---|
| 1 | Riser tee / branch outlet | — | on the riser |
| 2 | Indicating control valve, OS&Y with supervisory (tamper) switch | ZCV-xx (+ TS-xx on the valve body, same point) | first item off the riser, accessible from the stair floor, between 0.6 m and 2.1 m above the floor (the drawing note gives the height) |
| 3 | PRV, **only** when the riser strategy chose PRV (step 3), with a gauge upstream and a gauge downstream | PRV-xx, PG-xx-1 / PG-xx-2 | downstream of the ZCV |
| 4 | Check valve (swing, listed) | CV-xx | downstream of the ZCV (and of the PRV) |
| 5 | Vane-type waterflow switch | FS-xx | downstream of the check valve, in a straight run (see §7.2) |
| 6 | System-side pressure gauge with gauge cock | PG-xx | downstream of the check valve |
| 7 | Combined inspector's test and drain (sight glass, orifice equal to the smallest K on the floor), with its drain to the drain riser | ITD-xx | **downstream of the flow switch**, so that opening it proves the alarm |
| 8 | Relief valve to drain, only with a PRV | RV-xx | downstream of the PRV, before the floor branch |

### 7.2 Spacing

- **Source of each value.** NFPA 13 fixes the order and the devices, not the millimetres between them. The spacing comes from the listing and installation instructions of each device, which NFPA 13 requires to be followed. The rules are kept as **data** in a new `standards/trimSpacing.ts`; each value carries its source and is editable in Project settings ("Trim spacing").
- **Defaults** (the most common vane-switch listing; marked "verify against the selected product's installation sheet"):
  - flow switch at least 6 × the pipe size, and at least 150 mm, from any fitting that changes direction;
  - flow switch at least 610 mm from any valve or drain outlet;
  - at least 1 × the flange OD, plus 50 mm, between any 2 other in-line bodies, for wrench and maintenance access;
  - gauge at least 150 mm from any valve body, on its own branch;
  - ITD outlet at least 300 mm downstream of the flow switch.
- **Where the room is too shallow** the assembly bends 90° (a vertical or side run) instead of squeezing the items. A rule that still cannot be met is a failed check; it is never silently reduced.

### 7.3 One model, three views

- **Model:** `buildTrim` returns the assembly with exact positions along a polyline, taking the bend into account, plus each item's port points.
- **Every view reads that model:**
  - the level overlay (`floorPipingOverlay`);
  - the riser plan;
  - FP-201 in elevation.
- **Nothing in a view moves an item independently**, which closes the open point from sub-project 8.
- **Version bump:** `FLOOR_PIPING_VERSION` goes up, so old projects regenerate on open through `upgradeGeneratedData`.

### 7.4 Checks, per floor, each with a location

| id | rule |
|---|---|
| ZCV-ORDER | items in the §7.1 order along the flow; TS on the ZCV; ITD downstream of FS; PRV and RV only where the riser chose PRV |
| ZCV-CHECK | a check valve is present in every floor assembly fed from a combined riser |
| ZCV-SPACING | every §7.2 distance met (the value, the required value and the source in the detail) |
| ZCV-ACCESS | the ZCV is inside the stair, or within 0.3 m of a wall of it, at an accessible height |
| ZCV-DRAIN | the ITD drain reaches the drain riser; drain size from NFPA 13 Table 16.10.4.2 |
| ZCV-VIEWS | the overlay and FP-201 items are at the model positions (within 1 mm) and in the same order |

The checks appear in the Checks tab and as markers on the level canvas.

### 7.5 Tests (added to the red test)

- **Order:** a floor in tower7 has the ZCV, CV, FS, PG and ITD order, with TS at the ZCV point.
- **Spacing:** every distance meets §7.2.
- **Shallow stair:** a 0.9 m deep stair gives a bent assembly with the spacing kept, not squeezed.
- **PRV floor:** the PRV, both gauges and the RV are present and in order.
- **Non-PRV floor:** no PRV and no RV.
- **Views:** the overlay and FP-201 positions equal the model's.
- **Bad order:** moving FS behind the ITD in a hand-built assembly fails ZCV-ORDER.

### 7.6 Decisions made while writing the red test (2026-12-06)

- **PRV order.** NFPA 13 requires an indicating control valve on the **inlet** side of each PRV, unless the PRV is itself listed as an indicating control valve. The order is therefore ZCV, then PRV. Sub-project 8 drew gauge, PRV, gauge, then the ZCV from the riser; FP-201, the floor overlay and the sub-project 8 test assertion are corrected to the §7.1 order.
- **Model API (`floor/zoneAssembly.ts`).** It is built per level and system **after** the riser, because the PRV is the riser's decision.

  ```ts
  zoneValveAssembly(p, levelId, systemId): ZoneAssembly
  interface ZoneAssembly {
    levelId; systemId;
    metresPerUnit: number;
    path: [number, number][];  // drawing units; path[0] at the riser (fcva node, ≤ 0.3 m); bends allowed
    items: AssemblyItem[];
    checks: DesignCheck[];      // ZCV-*
  }
  interface AssemblyItem {
    tag; kind; sizeIn; x; y;
    sMm: number;        // distance from path[0] along the path
    lengthMm: number;   // in-line body length (0 for branch items)
    branch: boolean;    // gauges, ITD and RV sit on a side branch at sMm
    reference: string;
  }
  ```

  - `kind` is one of: `'control-valve' | 'tamper-switch' | 'prv' | 'pressure-gauge' | 'check-valve' | 'flow-switch' | 'test-drain' | 'relief-valve'`.
  - `zoneAssemblyChecks(a, { prvRequired, combinedRiser })` is pure.
  - `allZoneAssemblyChecks(p)` collects the checks for the whole project, and the Checks tab shows them.
- **Hydraulics.** The assembly friction loss is added to the floor demand at the riser: the ZCV, CV and PRV at their NFPA 13 equivalent lengths, plus the path pipe. It is reported as `FloorCalcResult.assemblyLossPsi`. Adding the check valve makes this real friction that the floor calculation must carry.
- **Spacing values (`standards/trimSpacing.ts`).** Each value has the form `{ value, source }`:
  - `fsFromFittingDiameters` 6;
  - `fsFromFittingMinMm` 150;
  - `fsFromValveMm` 610;
  - `bodyGapMm` 50, the clear gap between in-line bodies beyond 1 × the pipe OD;
  - `gaugeFromValveMm` 150;
  - `itdAfterFsMm` 300.
- **Pump room API names.**
  - Model functions: `setPumpRoomDrawing`, `setPumpRoomAlignment`, `setPumpRoomPolygon(p, levelId, polygon)`, `setTankPolygon(p, polygon)`, `setEquipmentOverride(p, tag, o | null)` and `resetEquipmentOverrides(p)`.
  - `setPumpRoom(rect)` still works and fills `roomPolygon`.
  - `TankNode.onPumpRoomDrawing`.
  - `givenTank.footprintAreaM2`.
  - `PumpRoomLayout`: `outline`, `pose` and `customized`.
  - `DesignCheck.location` (frame mm for PR-*, drawing units for ZCV-*).
  - Package file: `pumproom/PumpRoom-model.dxf`, written when the pump room has its own drawing.
