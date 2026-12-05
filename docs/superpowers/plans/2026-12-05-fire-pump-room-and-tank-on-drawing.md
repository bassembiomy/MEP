# Pump Room & Tank on the User's Drawing — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The user draws the pump room and tank areas on a level. The NFPA 20 / NFPA 22 designers fit into those areas, report a failure with the minimum size when they don't fit, auto-pick the tank type, route the suction, add the pump-room sprinklers, and draw the result as an overlay on the level.

**Architecture:** Optional "given footprint" inputs on `FireDesignInput`; without them the engine behaves exactly as today. Tree additions (`pumpRoom.rect`, `tank`) and the pure geometry module `project/pumpRoomPlacement.ts` (frames, suction route, overlay). The adapter maps the tree to the new inputs; the UI adds two canvas tools and renders the overlay.

**Tech Stack:** TypeScript, React 19, zustand, react-konva, `npx tsx` assert-script tests.

**Spec:** `docs/superpowers/specs/2026-12-05-fire-pump-room-and-tank-on-drawing-design.md`

## Global Constraints

- Paths are relative to `src/renderer/src/` unless they start with `src/`.
- **Standing user rule: follow NFPA always.** Cite the clause in every new check.
- **Do not change** the contracts (`engine/fireProtection/fpTypes.ts` additions, `project/fireProjectTypes.ts`) or the tests:
  - new: `firePumpRoomFit`, `fireTankFit`, `fireSuctionRoute`, `fireTreePumpRoom`
  - existing: every other `fire*.test.ts`
  
  If one looks wrong, stop and report.
- With no `givenPumpRoom` / `givenTank` / `tankFloorAbovePumpRoomFloorM` / `suctionExtra`, every engine result must be identical to today's. The existing tests prove this.
- Model functions stay pure and immutable; refusals throw `FireProjectError` with the keyword the tests match.
- Run tests with `npx tsx src/renderer/src/engine/__tests__/<name>.test.ts`; typecheck with `npm run typecheck`.
- End commit messages with the two attribution lines used in this branch's recent commits. Do not push.

---

### Task 1 (Sonnet): Engine fit mode

**Files:**
- Modify: `engine/fireProtection/pumpRoomDesigner.ts`, `tankDesigner.ts`, `pumpSelector.ts`, `fireProtectionEngine.ts`, `report.ts` (one line per new check / fit in the pump-room and tank sections)
- Test: `engine/__tests__/firePumpRoomFit.test.ts`, `fireTankFit.test.ts`, `fireSuctionRoute.test.ts`, plus all existing fire tests

**Interfaces produced:**
```ts
// tankDesigner.ts
export function tankCapacityM3(material: TankMaterial, footprintL: number, footprintW: number, availableH: number, compartments: number): number;
export function selectTankMaterial(placement: TankPlacement, footprintL: number, footprintW: number, availableH: number, requiredM3: number, compartments: number): { material: TankMaterial; reason: string };
```

**1. Tank usable plan and maximum height** (shared by capacity, auto-pick and the fit):

| material | usable Lu, Wu | divider (m) | max internal height Hi | max effective depth |
|---|---|---|---|---|
| GRP | `floor((F − 1.2)/1.0)·1.0` each side | 0.025 | `min(4.0, floor((availH − 0.3)/1.0)·1.0)` | `Hi − 0.5` |
| steel | `floor((F − 1.2)/1.22)·1.22` | 0.006 | `min(4.88, floor((availH − 0.3)/1.22)·1.22)` | `Hi − 0.5` |
| RC (capacity / auto-pick) | `F − 0.6` (2 × 0.3 m walls) | 0.3 | `availH − 0.6` (floor 0.35 + roof 0.25) | `Hi − 0.5` |

- `capacity = max(0, (Lu − (n − 1)·divider)) · Wu · max(0, Hmax)`, where Lu is the longer usable side. Any usable side ≤ 0 gives 0.
- Pinned values: 7.3 × 7.3 m space, 6 m height, n = 2 → GRP 125.475, steel 162.82, RC 210.1 m³.
- Round the floors with a 1e-9 tolerance.

**2. `selectTankMaterial`:**
- `underground` → RC, reason "Below grade: reinforced concrete resists soil and groundwater loads (ACI 350)".
- `ground` → GRP if its capacity ≥ required; else steel if its capacity ≥ required; else RC. Each reason says which sizes fitted.
- `elevated-roof` → GRP if it fits; else steel if it fits; else GRP. The reason mentions roof structural weight.
- Every reason ends with " — NFPA 22 permits this tank type; verify with the AHJ".

**3. Tank fit in `designTank`**, when `input.givenTank` is present:
- Material: `givenTank.material === 'auto'` → `selectTankMaterial(input.tankPlacement, …, requiredM3, n)`. Otherwise the override, with reason "Selected by the user — NFPA 22 permits this tank type; verify with the AHJ".
- Usable plan per material as in §1. For RC, use the actual wall from the existing soffit table and iterate twice: start from a 300 mm wall, compute H, then the soffit and wall, then Lu and H again.
- Required depth: `H = ceilTo(requiredM3 / ((Lu − (n − 1)·divider) · Wu), 0.05)`. The tank is designed at `effectiveDepthM = H`, with `internalLengthM = Lu`, `internalWidthM = Wu`, and the compartment length = `(Lu − (n − 1)·divider) / n`.
- `fit`:
  - `requiredEffectiveDepthM = H`, `maxEffectiveDepthM` from §1 for the resolved material, `fits = H ≤ max + 1e-9`.
  - `minFootprintM2` = the drawn footprint needed at the maximum depth: solve for a square usable area `A = required / Hmax`, side `s = √A`, and add back the clearances (sectional + 1.2 m, RC + 0.6 m), giving `(s + c)²`. Round up to 0.1.
  - `detail` mentions the m² values.
- Check `tank-fit`: title "Tank fits the drawn tank space", reference "NFPA 22-2018 §4.1 (effective capacity)". It passes when the tank fits; it fails with "needs ≥ X.X m² at Y.YY m effective depth" (X.X = `minFootprintM2.toFixed(1)`).
- Without `givenTank`: `materialReason = 'Project input'`, `fit = { given: false, fits: true, 0, 0, 0, detail: '' }`, and no `tank-fit` check (or a passing one).

**4. Engine wiring (`fireProtectionEngine.ts`):**
- After the demand and before `selectPumpSet`:
  - if `givenTank`, resolve the material and depth, and set `input = { ...input, tankMaterial, tankEffectiveDepthM: H }`;
  - if `tankFloorAbovePumpRoomFloorM !== undefined`, set `tankFloorToPumpCLm = tankFloorAbovePumpRoomFloorM − pumpCenterlineHeightM(selectRatedCapacity(demand.pumpDemandFlowGpm))`.
- Export the helpers so `designTank` reuses the same resolution. `result.input` must carry the resolved values; the tests read `r.input.tankFloorToPumpCLm`.

**5. Suction extra (`pumpSelector.ts`):**
- `eqFt += suctionExtra.lengthFt + suctionExtra.elbows90 · equivalentLengthFt('elbow-90', suctionIn, 120, 'sch40')`.
- `suctionPressureAtRatedPsi` already exists; keep it.

**6. Flooded-suction failure detail:** when the suction is not flooded, the detail must include "use a vertical turbine pump (NFPA 20 Ch. 7)".

**7. Pump room fit (`designPumpRoom`):**
- Compute `Lmin` (the existing L) and `Wmin` (the existing W); `Hmin` = the existing clear height.
- With `givenPumpRoom`: `L = max(given.lengthMm, Lmin)`, `W = max(given.widthMm, Wmin)`, `clearHeightMm = max(given.clearHeightMm, Hmin)`.
- Restructure so that L is final before the controllers, header, doors, louvers, trench, sensing lines and penetrations are placed. Controllers sit flush at x = L, as today. The pump and jockey positions do not change: they are anchored to the tank wall and south corridor.
- Exactly the minimum size must reproduce today's equipment JSON.
- `fit = { given, fits, minLengthMm: Lmin, minWidthMm: Wmin, minClearHeightMm: Hmin, governing }`. `governing` has one line per short dimension, in the order length, width, height:
  - `Length ${given} mm < ${Lmin} mm: suction straight run ≥ 10 D (NFPA 20 §4.14.6.3.1) + pump skid + discharge check/isolation valves + header + 1.0 m controller working space (NFPA 70 §110.26)`
  - `Width ${given} mm < ${Wmin} mm: 1.2 m access aisles between pump pads + jockey row${diesel ? ' + fuel tank row' : ''} + 1.0 m north clearance`
  - `Height ${given} mm < ${Hmin} mm: clear height for overhead discharge piping, lifting and ventilation`
- Check `room-fit`: title "Pump room fits the drawn area", reference "NFPA 20-2019 §4.14.1 / NFPA 70-2020 §110.26". It fails when not fitting, and the detail includes `${Lmin}` and `${Wmin}` and the governing lines. It passes when given and fitting. Without a given room the check may be omitted.

- [ ] Step 1: Run the three new tests and confirm they fail.
- [ ] Step 2: Suction extra and tank floor wiring → `fireSuctionRoute` PASS.
- [ ] Step 3: Tank capacity, auto-pick and fit → `fireTankFit` PASS.
- [ ] Step 4: Pump room fit → `firePumpRoomFit` PASS.
- [ ] Step 5: Every existing `fire*.test.ts` passes. `npm run typecheck` then only fails on the Task 2 symbols (`pumpRoomPlacement`, `setPumpRoom` …) and on `createFireProject` / projectFile defaults.
- [ ] Step 6: Commit `feat(fire): pump room and tank fit into drawn areas, tank auto-pick, remote suction`.

---

### Task 2 (Sonnet): Tree model, placement geometry, adapter, file

**Files:**
- Modify: `engine/fireProtection/project/fireProjectModel.ts`, `treeToFireInput.ts`, `projectFile.ts`
- Create: `engine/fireProtection/project/pumpRoomPlacement.ts`
- Test: `engine/__tests__/fireTreePumpRoom.test.ts`, plus all `fireProject*` / adapter / file / finish / geometry tests

**Model (`fireProjectModel.ts`):**
```ts
export function setPumpRoom(p: P, levelId: Id, rect: RectPlacement): P;
export function updatePumpRoom(p: P, patch: Partial<Pick<PumpRoomNode, 'rect' | 'clearHeightM' | 'tankWall' | 'mirror'>>): P;
export function removePumpRoom(p: P): P;
export function setTank(p: P, levelId: Id, rect: RectPlacement, opts?: Partial<Omit<TankNode, 'levelId' | 'rect'>>): P;
export function updateTank(p: P, patch: Partial<Omit<TankNode, 'levelId'>>): P;
export function removeTank(p: P): P;
```
- `createFireProject`: `pumpRoom = { levelId: null, rect: null, clearHeightM: null, tankWall: 'auto', mirror: false, systems: [] }`, `tank = null`.
- Guards, in this order:
  - project finished → /finished/ (all six functions, including update and remove)
  - unknown level → /level/
  - covered level → /typical/
  - level without a drawing → /drawing/
  
  The level's own finished status does **not** block these functions.
- `setPumpRoom`:
  - Replaces the level and rect, keeping the other fields.
  - If `pumpRoom.systems` has no sprinkler system, appends `{ kind: 'sprinkler', systemType: 'wet', name: 'Pump room sprinklers', autoAdded: true }`.
- `removePumpRoom`:
  - Sets `levelId` and `rect` to null.
  - Removes the systems with `autoAdded`.
- `setTank` defaults: `availableHeightM: null`, `placement: 'auto'`, `floorOffsetM: 0`, `compartments: 2`, `materialOverride: null`, then `opts`.
- `updateTank`: the patch may include `rect`. With no tank → /tank/.

**Geometry (`pumpRoomPlacement.ts`):** `mpu` = the metres-per-unit of the placement's level drawing.
```ts
export function rectCorners(r: RectPlacement, metresPerUnit: number): number[];   // c0..c3 as in the contract comment
export function resolveTankWall(p: FireProject): RectEdge;          // override, else nearest edge midpoint to tank centre, else 3
export function resolveTankPlacement(p: FireProject): TankPlacement; // override, else level elevation < 0 → underground, isRoof → elevated-roof, else ground
export function givenPumpRoomDims(p: FireProject): { lengthMm: number; widthMm: number; clearHeightMm: number } | null;
export function suctionRoute(p: FireProject): SuctionRoute | null;  // null when no pump room or no tank
export function pumpRoomOverlay(p: FireProject, result: FireDesignResult): OverlayPrimitive[];
```
- **Nearest edge:** the edge midpoints in drawing coordinates; the tank centre is the mean of its corners. Levels are ignored for this choice.
- **`givenPumpRoomDims`:**
  - Tank wall 1 or 3 → `lengthMm = round(lengthM·1000)`, `widthMm = round(widthM·1000)`. Tank wall 0 or 2 → swapped.
  - `clearHeightMm = round((clearHeightM ?? level.floorToFloorM − 0.5)·1000)`.
- **Room frame:**
  - x runs from the tank wall into the room, y runs along the tank wall.
  - The origin is the end of the tank wall such that the frame is right-handed (x cross y = +z), or left-handed when `mirror` is set.
  - Room mm → drawing: `P = O + (x/1000/mpu)·ex + (y/1000/mpu)·ey`.
- **`suctionRoute`:**
  - **Adjacent:** same level, and the tank has an edge parallel to the tank wall (|cos| ≥ 0.999), within 0.6 m measured perpendicular to the wall line, overlapping it by ≥ 1.0 m along the wall.
    - points = from the tank edge to the tank wall at the centre of the overlap.
    - `lengthM 0`, `elbows90 0`.
  - **Otherwise:**
    - from the midpoint of the tank edge nearest the tank-wall midpoint, to the tank-wall midpoint, as an L in the room frame (first along y, then along x).
    - `lengthM` = |Δx| + |Δy| in m + |(tank level elev + floorOffsetM) − pump-room level elev|, rounded to 0.001.
    - `elbows90` = 2, + 2 when the levels differ.
- **`pumpRoomOverlay`:** everything goes on the pump-room level, except tank primitives when the tank is on another level, which go on the tank level. It produces:
  - **FP-ROOM:** the drawn room polygon, and the text "FIRE PUMP ROOM — 2 h / 1 h rated (IBC §913.2.1)" using `result.room.fireRatingHours`.
  - **FP-EQUIP:** a polygon per `result.room.equipment` rect and pad, plus a text tag at each rect centre.
  - **FP-VALVE:** a small polygon or circle per `result.room.valves`, plus the tag.
  - **Pipes:** a polyline per `result.room.pipes` segment, layered by service. Map `PipeSegment2D.service` (points are `[x, y][]` room mm): suction → FP-PIPE-SUCTION; discharge and jockey → FP-PIPE-DISCHARGE; test and relief → FP-PIPE-TEST; drain → FP-PIPE-DRAIN; sensing → FP-PIPE-SENSING; fuel and exhaust → FP-ROOM. Also each `result.room.sensingLines` → FP-PIPE-SENSING.
  - **FP-PIPE-DRAIN:** the trench polygon and the drainage sump.
  - **Doors and louvers:** FP-ROOM lines on their walls.
  - **FP-TANK:**
    - the tank internal outline: centred in the drawn tank rect, Lu × Wu, with the long side along the rect's longer side
    - compartment divider lines
    - a sump-pit polygon per main pump
    - manhole circles
    - the text "FIRE WATER TANK n × … m³ (material)"
  - **FP-PIPE-SUCTION:** the suction route polyline.
  - **FP-DIM:** room length and width dimension text with lines offset 500 mm outside the room, and tank dimension text.
  - **FP-MIN** (`dashed: true`), only when `!result.room.fit.fits`: the minimum room rectangle in the room frame. Also, when `!result.tank.fit.fits`, a dashed square of `minFootprintM2` anchored at the tank origin.
  
  Every equipment, valve and tank point must lie inside its polygon (the tests allow 60 drawing units).

**Adapter (`treeToFireInput.ts`):** when the project has levels and these are set:
- `givenPumpRoom` from `givenPumpRoomDims`, and `building.pumpRoomFloorElevationM` = the pump-room level elevation, unless `project.building.pumpRoomFloorElevationM` is set.
- Tank:
  - `givenTank = { footprintLengthM: rect.lengthM, footprintWidthM: rect.widthM, availableHeightM: availableHeightM ?? level.floorToFloorM − 0.3, material: materialOverride ?? 'auto' }`. Use the round-trip order exactly: footprintLengthM, footprintWidthM, availableHeightM, material.
  - `tankPlacement = resolveTankPlacement`, `twoCompartments = compartments === 2`.
  - `tankFloorAbovePumpRoomFloorM` = (tank level elev + floorOffsetM) − pump-room level elev (when both exist).
- Route: not adjacent → `suctionExtra = { lengthFt: lengthM·3.28084, elbows90 }`; adjacent → leave `suctionExtra` undefined.

**`projectFile.ts`:** after validation, fill the defaults for files from sub-project 1:
- `tank ?? null`
- `pumpRoom.rect ?? null`, `clearHeightM ?? null`, `tankWall ?? 'auto'`, `mirror ?? false`, `systems ?? []`

The key order must equal `createFireProject`'s, so the round-trip JSON is identical.

- [ ] Step 1: Confirm `fireTreePumpRoom` fails.
- [ ] Step 2: Model and defaults; all sub-project-1 tests still pass.
- [ ] Step 3: Placement geometry and route.
- [ ] Step 4: Adapter and file.
- [ ] Step 5: Overlay. `fireTreePumpRoom` PASS, every fire test PASS, typecheck clean.
- [ ] Step 6: Commit `feat(fire): pump room and tank placement in the project tree, suction route, overlay`.

---

### Task 3 (Sonnet): UI

**Files:**
- Modify: `store/fireProjectStore.ts`, `fire/project/FireLevelCanvas.tsx`, `LevelToolbar.tsx`, `PropertiesPanel.tsx`, `ProjectTree.tsx`, `ProjectNodeView.tsx` (Pump Room view)

**Store:** wrap the six model functions. Add `selection.kind` `'pumpRoomRect'` and `'tank'`.

**Tools:** *Pump room* and *Tank* buttons (`data-testid` `tool-pumproom`, `tool-tank`), enabled on owner levels with a drawing while the project is not finished.
- Click 1 = c0, click 2 = c1 (sets the angle and length), click 3 = the width: the signed perpendicular distance from the c0–c1 line. A negative distance flips the origin, so the stored rect is always anticlockwise.
- Snap to DXF endpoints within 8 px. Esc cancels.
- If one already exists, a confirm dialog asks "Replace the existing pump room / tank?".

**Overlay rendering:**
- Run `pumpRoomOverlay(project, result)` from the fire result in `fireProtectionStore`. Draw only the primitives for the current level.
- Colours per layer: room white, equipment orange, suction blue, discharge red, test green, drain cyan, sensing yellow, valve magenta, tank sky, dimensions grey, min dashed red.
- Text heights stay legible: scale with 1/zoom but never below 150 mm × mpu.
- Add a toolbar toggle "Pump room overlay" (`data-testid="toggle-overlay"`).

**Properties:**
- Pump room rect: length, width, angle (°), clear height (placeholder: the auto value), tank wall (Auto / Edge 1–4), mirror, Remove.
  - Show the `room-fit` status and the minimum size when it fails.
- Tank: length, width, angle, available height, placement (Auto + three choices, showing the resolved value), floor offset, compartments, material (Auto + three choices).
  - Show `result.tank.materialReason`, the `tank-fit` status with the minimum footprint, the required and provided m³ and the effective depth.
  - Show the suction route: adjacent, or its length and elbows.
- `data-testid` on inputs: `prop-pr-length`, `prop-pr-width`, `prop-tank-length`, `prop-tank-width`, `prop-tank-material`, plus `pr-fit-status` and `tank-fit-status`.

**Tree:**
- The Pump Room node shows its level name and dimensions ("GF · 14.0 × 7.0 m"), or "not drawn".
- A child node "Fire water tank" (`data-testid="tree-tank"`) shows the level, dimensions and the resolved material.
- Selecting either one switches to its level canvas and selects the rect.
- The Pump Room view (when the level is not drawn) explains: "Select a level and use the Pump room tool to draw the pump room; the NFPA 20 layout is fitted inside it." It keeps the auto-added sprinkler system listed.

**Results:** the Pump Room and Tank result tabs and FP sheets already reflect the given dimensions. No change is needed beyond showing `fit` in `PumpRoomPanel` / `TankPanel` (one status line each).

- [ ] Step 1: Store and tree.
- [ ] Step 2: Canvas tools and overlay.
- [ ] Step 3: Properties and result panels.
- [ ] Step 4: `npm run typecheck`, `npx electron-vite build`, all fire tests, lint on the touched files.
- [ ] Step 5: Commit `feat(fire): draw pump room and tank on levels, overlay and properties`.

---

### Task 4 (Opus): Verification

- [ ] All tests, typecheck and build.
- [ ] Playwright run on the reference building:
  - a pump room 14 × 7 m and an adjacent tank on B1 → the overlay is visible, both fit checks pass, the Pump Room / Tank tabs and the FP-1xx sheets show 14.0 × 7.0 m, and the auto sprinkler system is in the tree
  - shrink the room to 6 × 4 m → `room-fit` fails, and the dashed minimum appears
  - move the tank to a remote spot → the suction route is drawn and the suction pressure check updates
- [ ] Review against the spec, push, and update the PR.
