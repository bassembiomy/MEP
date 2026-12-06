# Fire Project Tree, Per-Level Drawings & Finish Checkpoints — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Fire Fighting workspace is driven by a project tree. Users import a DXF/DWG for each level, draw rooms and stair areas, add systems, and tick Floor finished / Project finished. The existing NFPA engines get their input from the tree, and projects save and open as `.mepfire` files.

**Architecture:** Pure, immutable model functions (`engine/fireProtection/project/*`) over the contract in `fireProjectTypes.ts`. A zustand store (`store/fireProjectStore.ts`) wraps them for the UI. `treeToFireInput()` turns the tree into the existing `FireDesignInput`, which `fireProtectionStore` already computes from. A new react-konva `FireLevelCanvas` handles drawing; the HVAC canvas and the NFPA engines stay untouched.

**Tech Stack:** TypeScript, React 19, zustand 5, react-konva, Electron IPC, `npx tsx` assert-script tests.

**Spec:** `docs/superpowers/specs/2026-12-05-fire-project-tree-and-level-drawings-design.md`

## Global Constraints

- Paths are relative to `src/renderer/src/` unless they start with `src/`.
- **Do not change** `engine/fireProtection/project/fireProjectTypes.ts` (the contract) or the tests `engine/__tests__/fireProject*.test.ts`, `fireLevelGeometry.test.ts`, `fireFinishWorkflow.test.ts`, `fireTreeAdapter.test.ts` and `fireProjectFixture.ts`. If one looks wrong, stop and report it instead.
- Do not modify the NFPA engines (`engine/fireProtection/*.ts` other than the new `project/` folder) or the HVAC canvas and store, except for the documented `dxfParser.ts` / `dwgParser.ts` header addition.
- Model functions are **pure and immutable**: they never mutate their input and always return a new `FireProject` (or `{ project, id }`).
- Every refused operation throws `FireProjectError` (`class FireProjectError extends Error { name = 'FireProjectError' }`, exported from `fireProjectModel.ts`). The message must be readable and contain the keyword the tests match (e.g. "finished", "typical", "roof", "empty", "room type", "system", "level").
- Ids are made with `crypto.randomUUID()` when available, otherwise a counter plus a random suffix; they must be unique across the project.
- Run a test: `npx tsx src/renderer/src/engine/__tests__/<name>.test.ts`. Typecheck: `npm run typecheck`. All existing fire tests must still pass.
- Commit after each task with a `feat(fire): …` message. End every commit message with the two attribution lines used in this repository's recent commits.

---

### Task 1 (Sonnet): Geometry, DXF `$INSUNITS`, room-type table

**Files:**
- Create: `engine/fireProtection/project/levelGeometry.ts`, `engine/fireProtection/project/roomTypes.ts`
- Modify: `engine/dxfParser.ts` (add `insUnits` to `ParsedDxf`, read the HEADER section), `engine/dwgParser.ts` (return `insUnits` from the DWG header when libredwg exposes it, else `null`)
- Test: `engine/__tests__/fireLevelGeometry.test.ts` (all), `fireProjectModel.test.ts` §4 only

**Interfaces produced:**
```ts
// levelGeometry.ts
export function insUnitsToMetres(code: number | null): { metresPerUnit: number; scaleSource: 'insunits' | 'assumed' };
// 1→0.0254, 2→0.3048, 4→0.001, 5→0.01, 6→1; anything else (0, null, unknown) → 0.001 'assumed'
export function calibrationMetresPerUnit(a: {x:number;y:number}, b: {x:number;y:number}, realLengthM: number): number; // throws Error on zero length / realLengthM ≤ 0
export function polygonArea(poly: number[]): number;            // |shoelace|, drawing units²
export function polygonAreaM2(poly: number[], metresPerUnit: number): number;
export function polygonBounds(poly: number[]): { minX: number; minY: number; maxX: number; maxY: number };
export function pointInPolygon(x: number, y: number, poly: number[]): boolean;   // ray casting
export function polygonsOverlap(a: number[], b: number[]): boolean;  // interior overlap only
export function cleanDxfText(s: string): string;                 // strip MTEXT codes: \P→space, \A1; \fArial|b1; {} etc, collapse spaces, trim
export function findLabelInside(poly: number[], entities: DxfEntity[]): string | null; // first TEXT/MTEXT with x,y inside, cleaned
// roomTypes.ts
export const ROOM_TYPES: RoomTypeDef[];
export const CUSTOM_ROOM_TYPE_ID = 'custom';
export function findRoomType(id: string): RoomTypeDef | undefined;
export function matchRoomTypeByLabel(label: string): RoomTypeDef | null;
export const HAZARD_ORDER: HazardClass[]; // ['light','ordinary-1','ordinary-2','extra-1','extra-2']
export function mostDemandingHazard(h: HazardClass[]): HazardClass | null;
```

**`polygonsOverlap` algorithm:** return true when (a) any edge of A properly crosses an edge of B (the intersection is strictly inside both segments and the segments are not collinear), or (b) any vertex of either polygon is strictly inside the other (not on its boundary), or (c) the midpoint of any edge of A is strictly inside B, or vice versa, or (d) the polygons are identical as vertex sets. Use an epsilon of 1e-9 × the bbox size for the "on boundary" tests. The test cases are a shared edge, a corner touch, disjoint, crossing, containment both ways, identical polygons, and a bar passing straight through.

**DXF header:** in `parseDxfText`, track the current section from `0 SECTION / 2 <name>`. In `HEADER`, when the group pair `9 $INSUNITS` is followed by a `70 <int>` pair, set `insUnits`. Return `insUnits: null` when absent. The ENTITIES behaviour must not change.

**Room types (`ROOM_TYPES`, ceiling heights in m):**

| id | label | aliases | hazard | protection | ceiling | classC | sensitive |
|---|---|---|---|---|---|---|---|
| office | Office | OFFICE, OFFICES, MEETING, CONFERENCE, WORKSTATION | light | sprinkler | 3.0 | | |
| residential | Residential / apartment | APARTMENT, FLAT, BEDROOM, LIVING, RESIDENTIAL | light | sprinkler | 2.8 | | |
| hotel-room | Hotel room | GUEST ROOM, HOTEL ROOM, SUITE | light | sprinkler | 2.8 | | |
| classroom | Classroom | CLASSROOM, CLASS, LECTURE | light | sprinkler | 3.2 | | |
| corridor | Corridor / lobby | CORRIDOR, LOBBY, FOYER, RECEPTION, HALL | light | sprinkler | 3.0 | | |
| hospital-ward | Hospital ward | WARD, PATIENT | light | sprinkler | 3.0 | | |
| restaurant | Restaurant seating | RESTAURANT, DINING, CAFE, CAFETERIA | light | sprinkler | 3.2 | | |
| toilet | Toilet | TOILET, WC, W.C., RESTROOM, BATHROOM | light | sprinkler | 2.7 | | |
| parking | Parking garage | PARKING, CAR PARK, GARAGE | ordinary-1 | sprinkler | 3.0 | | |
| mechanical | Mechanical / plant room | MECHANICAL, MECH, PLANT, AHU, CHILLER, BOILER | ordinary-1 | sprinkler | 4.0 | | |
| laundry | Laundry | LAUNDRY | ordinary-1 | sprinkler | 3.0 | | |
| kitchen | Kitchen (commercial) | KITCHEN | ordinary-2 | sprinkler | 3.0 | | |
| electrical | Electrical room | ELECTRICAL, ELEC, LV ROOM, SWITCHGEAR, PANEL ROOM | ordinary-1 | sprinkler | 3.5 | ✓ | |
| bakery | Bakery | BAKERY | ordinary-1 | sprinkler | 3.0 | | |
| retail | Retail / shop | RETAIL, SHOP, STORE FRONT, SHOWROOM | ordinary-2 | sprinkler | 3.5 | | |
| storage | Storage (≤ 3.7 m) | STORAGE, STORE, STOREROOM, WAREHOUSE | ordinary-2 | sprinkler | 3.7 | | |
| data-center | Data center / server room | SERVER, DATA CENTER, DATA CENTRE, IT ROOM | light | clean-agent-fm200 | 3.0 | ✓ | ✓ |
| telecom | Telecom room | TELECOM, COMMS, IDF, MDF | light | clean-agent-fm200 | 3.0 | ✓ | ✓ |
| control-room | Control room | CONTROL ROOM, BMS, SECURITY ROOM | light | clean-agent-fm200 | 3.0 | ✓ | ✓ |
| generator | Generator room | GENERATOR, GEN ROOM, GENSET | ordinary-2 | co2 | 4.0 | ✓ | |
| transformer | Transformer room | TRANSFORMER, XFMR, SUBSTATION | ordinary-2 | co2 | 4.0 | ✓ | |
| archive | Archive vault | ARCHIVE, RECORDS, VAULT | ordinary-2 | clean-agent-fm200 | 3.0 | | ✓ |
| shaft | Shaft / void | SHAFT, VOID, DUCT, RISER | light | none | 3.0 | | |
| custom | Custom | (none) | light | sprinkler | 3.0 | | |

`matchRoomTypeByLabel`: upper-case the cleaned label and replace every non-alphanumeric character except `.` with a space. Test the aliases of all types longest-first. An alias matches when it occurs as whole words: the characters before and after it are the string boundary or a space. Return the first type matched; return `null` for an empty label or no match. Expected results: "ELEC. ROOM"→electrical, "STORE"→storage, "SERVER ROOM"→data-center, "LOBBY"→corridor, "Generator Room"→generator.

- [ ] Step 1: Run `fireLevelGeometry.test.ts` and confirm it fails (module missing).
- [ ] Step 2: Implement `levelGeometry.ts` and the parser header changes.
- [ ] Step 3: Implement `roomTypes.ts`.
- [ ] Step 4: Run `fireLevelGeometry.test.ts` → PASS. Check that model test §4 logic holds by importing the module in a scratch script (the full model test needs Task 2).
- [ ] Step 5: `npm run typecheck`; commit `feat(fire): level drawing geometry, DXF $INSUNITS and room-type table`.

---

### Task 2 (Sonnet): Project model and finish workflow

**Files:**
- Create: `engine/fireProtection/project/fireProjectModel.ts`
- Test: `engine/__tests__/fireProjectModel.test.ts`, `engine/__tests__/fireFinishWorkflow.test.ts`

**Interfaces consumed:** Task 1 functions; `SIMPLE_FIRE_INPUT` from `engine/fireProtection/defaults.ts`.

**Interfaces produced** (exact signatures; `P = FireProject`):
```ts
export class FireProjectError extends Error {}
export function createFireProject(info?: Partial<P['info']>): P;
export function addLevel(p: P, spec: { name: string; elevationM: number; floorToFloorM?: number; isRoof?: boolean }): { project: P; id: Id };
export function updateLevel(p: P, levelId: Id, patch: Partial<Pick<Level, 'name' | 'elevationM' | 'floorToFloorM' | 'isRoof'>>): P;
export function removeLevel(p: P, levelId: Id): P;
export function makeTypical(p: P, ownerId: Id, coveredIds: Id[]): P;
export function removeFromTypical(p: P, levelId: Id): P;
export function resolveLevel(p: P, levelId: Id): ResolvedLevel;
export function setDrawing(p: P, levelId: Id, d: Omit<LevelDrawing, 'metresPerUnit' | 'scaleSource'>): P;
export function calibrateLevel(p: P, levelId: Id, a: {x:number;y:number}, b: {x:number;y:number}, realLengthM: number): P;
export function confirmScale(p: P, levelId: Id): P;
export function addRoom(p: P, levelId: Id, spec: { polygon: number[]; name?: string; roomTypeId?: string }): { project: P; id: Id };
export type RoomPatch = { name?: string; polygon?: number[]; roomTypeId?: string; hazard?: HazardClass; protection?: ProtectionKind;
  ceilingHeightM?: number; systemId?: Id | null; resetOverrides?: ('hazard' | 'protection' | 'ceiling')[] };
export function updateRoom(p: P, levelId: Id, roomId: Id, patch: RoomPatch): P;
export function removeRoom(p: P, levelId: Id, roomId: Id): P;
export function addStairArea(p: P, levelId: Id, spec: { polygon: number[]; tag?: string; servesRoof?: boolean }): { project: P; id: Id };
export function updateStairArea(p: P, levelId: Id, stairId: Id, patch: Partial<Pick<StairArea, 'tag' | 'polygon' | 'servesRoof'>>): P;
export function removeStairArea(p: P, levelId: Id, stairId: Id): P;
export function addSystem(p: P, target: Id | 'pumpRoom', spec: NewFireSystem): { project: P; id: Id };
export function removeSystem(p: P, target: Id | 'pumpRoom', systemId: Id): P;
export function validateLevelForFinish(p: P, levelId: Id): FinishIssue[];
export function setFloorFinished(p: P, levelId: Id, finished: boolean): P;
export function validateProjectForFinish(p: P): ProjectFinishIssue[];
export function setProjectFinished(p: P, finished: boolean): P;
export function registerFloorFinishedHook(fn: FloorFinishedHook): () => void;   // returns unregister
export function registerProjectFinishedHook(fn: ProjectFinishedHook): () => void;
export function systemKindForProtection(p: ProtectionKind): FireSystemKind | null; // sprinkler→'sprinkler', clean-agent-fm200→'fm200', co2→'co2', none→null
```

**Rules:**
1. `createFireProject`:
   - `schemaVersion: 1`
   - info defaults `{ name: 'New fire project', number: '', designer: '', units: 'SI' }`, merged with the argument
   - building `{ occupancy: 'Business', heightM: 0, highRise: false, sprinklered: true, roofSlopeLessThan4in12: true, fireDeptAccessElevationM: 0 }`
   - `settings: structuredClone(SIMPLE_FIRE_INPUT)`
   - `pumpRoom: { levelId: null, systems: [] }`, `levels: []`, `status: 'open'`, `generated: { riser: null, stale: false }`
2. Levels:
   - `levels` are always sorted by elevation.
   - The default `floorToFloorM` is 3.5 (0 for a roof).
   - Refuse with /roof/ a second roof, or any level whose elevation is ≥ the roof's elevation when a roof exists. This applies to both add and update.
3. **Edit guards**, checked in this order for every level-content change (drawing, calibrate, confirm, room, stair and system operations, `makeTypical` on the owner, `updateLevel` of anything other than `name`, `removeLevel`):
   - unknown level → /level/
   - covered level (`typicalOf !== null`) → message containing "typical"
   - finished level → message containing "finished"
   - `updateLevel({ name })` alone is always allowed.
4. Typical floors:
   - `makeTypical(owner, covered)` checks in this order:
     - the owner is covered → /typical/
     - the owner is finished → /finished/
     - each covered level is the owner itself or a roof → refuse
     - each covered level has a drawing, rooms, stairs or systems → /empty/
     - each covered level is already covered by another owner → /typical/
   - Then it sets `typicalOf = ownerId` and `status = owner.status`.
   - `resolveLevel` returns the owner's arrays and drawing **by reference**, plus the owner's status and `readOnly: true` for covered levels.
   - `removeFromTypical` → `typicalOf: null`, `status: 'draft'`, empty content.
   - `removeLevel(owner)` → its covered levels become empty independent drafts.
5. Drawing and scale:
   - `setDrawing` sets the scale from `insUnitsToMetres(d.insUnits)`.
   - `calibrateLevel` sets `'calibrated'`; `confirmScale` sets `'confirmed'`.
   - Calibrate and confirm without a drawing → /drawing/.
6. Rooms:
   - The room type comes from `spec.roomTypeId` (unknown → /room type/). Otherwise it is `matchRoomTypeByLabel(findLabelInside(polygon, drawing.entities))`, or else `custom`.
   - The name comes from `spec.name`, else the cleaned label, else `Room ${n}`, where n is the number of rooms after adding.
   - Hazard, protection and ceiling come from the type, with all overridden flags false.
   - `systemId` is the first system on the level whose kind equals `systemKindForProtection(protection)`, else null.
7. `updateRoom`, applied in this order:
   - name and polygon
   - `roomTypeId`: unknown → /room type/. Each field whose overridden flag is false takes the new type's default.
   - Explicit `hazard`, `protection`, `ceilingHeightM`: set the value and its overridden flag true.
   - `resetOverrides`: set the flag false and restore the type default.
   - If the protection changed, re-pick `systemId` as in rule 6.
   - An explicit `systemId` must name a system on the level whose kind matches `systemKindForProtection(protection)`, else /system/. `null` is allowed.
8. Stair areas: the default tag is `ST-${n}` with the smallest n ≥ 1 not used on that level.
9. Systems:
   - Default names: sprinkler → `Sprinkler (${systemType})`, standpipe → `Standpipe`, extinguishers → `Extinguishers`, fm200 → `FM-200`, co2 → `CO2`.
   - Standpipe defaults: `standpipeClass: 'I'`, `systemType: 'automatic-wet'`.
   - Systems are appended in call order.
   - Adding a system assigns every room on that level with `systemId === null` whose protection maps to the system's kind.
   - Removing a system sets `systemId = null` on the rooms that referenced it.
   - `target === 'pumpRoom'` edits `p.pumpRoom.systems` and has no guards.
10. `validateLevelForFinish` issues (each with a readable message ≥ 10 chars):
   - `level-covered` — the level is covered; return only this issue.
   - `no-drawing` — return only this issue.
   - `scale-unconfirmed` — `scaleSource === 'assumed'`.
   - `no-rooms`.
   - `rooms-overlap` — one issue per overlapping pair, refs = both ids.
   - `room-unknown-type` — refs = room ids.
   - `room-unprotected` — protection is not `none` and `systemId` is null or not a system on the level of the matching kind. One issue, refs = all such room ids.
11. `setFloorFinished(true)`:
    - Covered level → /typical/.
    - Already finished → return `p` unchanged (no hook).
    - Issues → throw, with a message listing the issue messages; the first must contain the keyword of the first issue, e.g. "drawing".
    - Otherwise `status = 'finished'` (covered levels follow through `resolveLevel`), `generated.stale = false`, then run every registered floor hook in registration order, using the returned project when one is returned.
12. `setFloorFinished(false)`:
    - Only acts on a finished level: `status = 'stale'`, `generated.stale = true`.
    - If `p.status === 'finished'`, also set `p.status = 'stale'` and `p.generated.stale = true`.
    - Draft or stale → unchanged.
13. `validateProjectForFinish`:
    - `no-levels` (return only this issue).
    - `level-not-finished` — refs = owner levels (not covered) whose status ≠ 'finished'.
    - `no-stairs` — no stair area on any owner level.
14. `setProjectFinished(true)`:
    - Issues → throw (message contains "finish").
    - Already finished → unchanged.
    - Otherwise `status = 'finished'`, `generated.stale = false`, then run the project hooks.
15. `setProjectFinished(false)`: a finished project → `'stale'`, `generated.stale = true`. Otherwise unchanged.
16. Hooks are module-level arrays; the unregister function removes that one hook.

- [ ] Step 1: Run both tests and confirm they fail.
- [ ] Step 2: Implement the levels, typical floors, drawing and scale. Run `fireProjectModel.test.ts` until §§1–3 and §8 pass.
- [ ] Step 3: Implement the rooms, stairs and systems. `fireProjectModel.test.ts` → PASS.
- [ ] Step 4: Implement validation, finishing and hooks. `fireFinishWorkflow.test.ts` → PASS.
- [ ] Step 5: Typecheck and commit `feat(fire): project tree model and finish checkpoints`.

---

### Task 3 (Sonnet): Engine adapter and project file

**Files:**
- Create: `engine/fireProtection/project/treeToFireInput.ts`, `engine/fireProtection/project/projectFile.ts`
- Test: `engine/__tests__/fireTreeAdapter.test.ts`, `engine/__tests__/fireProjectFile.test.ts`

**Interfaces:**
```ts
export function treeToFireInput(p: FireProject): FireDesignInput;
export const FIRE_PROJECT_FILE_EXTENSION = 'mepfire';
export function serializeFireProject(p: FireProject): string;     // JSON.stringify(p, null, 2)
export function parseFireProjectFile(text: string): FireProject;  // throws FireProjectError
```

**`treeToFireInput` rules** (`p.levels.length === 0` → return `p.settings` unchanged, the same object content):
- Base: `{ ...structuredClone(p.settings), projectName: info.name, projectNumber: info.number, designer: info.designer, buildingSprinklered: building.sprinklered }`.
- For each level `L` in `p.levels` order, `R = resolveLevel(p, L.id)`, `mpu = R.drawing?.metresPerUnit ?? 0.001`:
  - `FloorLevel { id: L.id, name: L.name, elevationM, floorToFloorM, isRoof }`
  - `areaM2` = Σ `polygonAreaM2(room.polygon, mpu)` over the rooms
  - `usage` = the label of the most frequent room type (ties go to the first seen; no rooms → 'Unoccupied')
  - `sprinklered` = some room has protection 'sprinkler'
  - `hoseConnection` = the project has a standpipe system on any level AND `R.stairAreas.length > 0`
- `building: { floors, pumpRoomFloorElevationM: building.pumpRoomFloorElevationM ?? lowest elevation, roofSlopeLessThan4in12, fireDeptAccessElevationM }`.
- `hazard` = `mostDemandingHazard` of the rooms with protection 'sprinkler' across all resolved levels, falling back to `settings.hazard`.
- Standpipe:
  - Standpipe systems are collected over all resolved levels.
  - None → `standpipeClass: 'none'`, `standpipeCount: 0`, delete `standpipeDesign`.
  - Otherwise:
    - class and system type come from the first standpipe system in level order
    - `locations` = distinct stair tags in order of first appearance, each with `servesRoof` = any stair with that tag serves the roof
    - `horizontalRunToPumpM` is taken from `(settings.standpipeDesign ?? DEFAULT_FIRE_INPUT.standpipeDesign).locations` with the same tag, else 30
    - `location: 'Stair ' + tag-number`, e.g. `Stair 1`
    - `standpipeDesign = { ...(settings.standpipeDesign ?? DEFAULT_FIRE_INPUT.standpipeDesign!), systemType, combinedWithSprinklers: any sprinkler system exists, locations }`
    - `standpipeCount = locations.length`
- Extinguishers:
  - For each resolved level that has an `extinguishers` system, one zone per room:
    - `id: 'Z' + running number from 1`, `name: room.name`, `floorId: L.id`
    - `hazard`: light→light, ordinary-*→ordinary, extra-*→extra
    - `lengthM`/`widthM` = the larger and smaller bounding-box dimensions × mpu, rounded to 0.01 m
    - `classA: true`, `classB: 'none'`, `deepLayerSurfaceM2: 0`, `classC` and `sensitiveElectronics` from the room type (unknown type → false)
    - `classD: false`, `dMetal: ''`, `fryers: 0`, `maxFryerOilLb: 0`, `mounting: 'bracket'`
  - No extinguisher system anywhere → delete `extinguishers`.
- Do not touch any other settings field.
- If `designFireProtectionSystem(input)` reports a failing check on the fixture, find the real reason first (sizing, pump rating and so on). Report it rather than weakening the adapter rules or the test.

**`parseFireProjectFile`:**
- Invalid JSON, a non-object, or a missing or non-numeric `schemaVersion` → "Not a fire project file (…)".
- `schemaVersion > 1` → "This project file was saved by a newer version of the app…".
- `levels` missing or not an array → "Project file is damaged: levels are missing".
- Otherwise return the parsed object, cast to `FireProject`.

- [ ] Step 1: Confirm both tests fail.
- [ ] Step 2: Implement `projectFile.ts` → `fireProjectFile.test.ts` PASS.
- [ ] Step 3: Implement `treeToFireInput.ts` → `fireTreeAdapter.test.ts` PASS.
- [ ] Step 4: Run every existing `fire*.test.ts`, typecheck, and commit `feat(fire): tree → engine adapter and .mepfire project file`.

---

### Task 4 (Sonnet): Store, IPC and UI

**Files:**
- Create:
  - `store/fireProjectStore.ts`
  - `fire/project/ProjectTree.tsx`
  - `fire/project/FireLevelCanvas.tsx`
  - `fire/project/LevelToolbar.tsx`
  - `fire/project/PropertiesPanel.tsx`
  - `fire/project/ProjectNodeView.tsx`
  - `fire/project/projectFileIO.ts`
- Modify:
  - `store/fireProtectionStore.ts`: add a `FireView` `'project'` (the default `activeView`), and `setInputResolver(fn: ((input: FireDesignInput) => FireDesignInput) | null)` used by `compute()`
  - `fire/FireWorkspace.tsx`: new layout
  - `fire/FireInputPanel.tsx`: tree-derived sections become read-only when the project has levels
  - `src/main/index.ts`: IPC `fire:save-project` and `fire:open-project`
  - `src/preload/index.ts`, `src/preload/index.d.ts`

**Store (`useFireProjectStore`):**
- State:
  - `project: FireProject`
  - `selection: { kind: 'project' | 'pumpRoom' | 'level' | 'room' | 'stair' | 'system'; levelId?: Id; id?: Id }`
  - `tool: 'select' | 'pan' | 'room' | 'stair' | 'calibrate'`
  - `filePath: string | null`
  - `dirty: boolean`
  - `lastError: string | null`
- Every model function is wrapped as an action that catches `FireProjectError` into `lastError`, so the UI never crashes.
- On every project change:
  - `fireProtectionStore.setInputResolver((input) => treeToFireInput({ ...project, settings: input }))` when `project.levels.length > 0`, else `null`, then trigger a recompute (`setInput({})`).
  - The form's `input` is the settings source of truth: on save, `project.settings = useFireProtectionStore.getState().input`. On open, call `useFireProtectionStore.getState().replaceProjectSettings(project.settings)`, a new action that replaces the input without the learning example.
- `loadLearningExample` stays as it is. If the project has levels, the Learning tab shows a confirm and then starts a new empty project before loading the example.

**IPC:**
- `fire:save-project` `{ json: string; suggestedName: string; path?: string }` → `{ ok: boolean; path?: string; error?: string }`. With no `path`, it shows a save dialog filtered to `*.mepfire`.
- `fire:open-project` → `{ ok: boolean; path?: string; json?: string; error?: string }`, using an open dialog filtered to `*.mepfire`.
- Preload exposes `saveFireProject(payload)` and `openFireProject()`.
- `projectFileIO.ts` falls back to a browser download / `<input type=file>` when `window.api` is missing (dev in a browser).

**Layout (`FireWorkspace`):** `grid-cols-[280px_minmax(0,1fr)_300px]` on xl screens; the columns stack on smaller ones.
- **Left column:** `ProjectTree`.
  - Nodes: Project, Pump Room (its systems listed), each level by descending elevation as in a section view (its rooms count, its systems, and "Typical of X" for covered levels), plus status glyphs: draft ○, finished ✓ green, stale ⚠ amber.
  - "+" buttons and a right-click menu: Add level (dialog: name, elevation, floor-to-floor, roof), Make typical for levels… (checkbox list of empty levels), Remove from typical, Add system ▸ (Sprinkler wet / dry / preaction / deluge, Standpipe, Extinguishers, FM-200, CO2), Rename, Delete (with a confirm).
- **Centre:** the existing stat header and tab bar, with a new first tab **Project**. The Project tab shows:
  - **Project selected:** `ProjectNodeView`, which shows building info fields, the existing `FireInputPanel`, and the **☐ Project finished** checkbox with the `validateProjectForFinish` messages.
  - **Level selected:** `LevelToolbar` + `FireLevelCanvas` + the **☐ Floor finished** checkbox with the `validateLevelForFinish` messages. Unticking asks for confirmation: "Reopening this floor marks its generated piping (and the project riser) as out of date. Continue?"
  - **Pump Room selected:** placeholder text: "Pump room layout on the drawing is designed in the next stage."
- **Right column:** `PropertiesPanel` for the selection:
  - Level: name, elevation, floor-to-floor, roof, drawing file and scale source, a Confirm scale button.
  - Room: name, room-type select, hazard / protection / ceiling with "override" toggles, protecting system, area m².
  - Stair: tag, serves roof.
  - System: kind and type, class for standpipes.
  - All fields are disabled when the level is read-only or finished.

**`FireLevelCanvas` (react-konva):**
- Renders the visible-layer DXF entities using the same entity drawing approach as `canvas/FloorPlanCanvas.tsx` (LINE, LWPOLYLINE/POLYLINE, CIRCLE, ARC, TEXT/MTEXT), with the y-axis flipped.
- Zoom-to-fit on load, wheel zoom around the cursor, middle-mouse / space / pan-tool panning.
- Rooms are filled by hazard: light `#22c55e33`, OH1 `#eab30833`, OH2 `#f9731633`, EH `#ef444433`; FM-200 and CO2 rooms get a dashed purple outline. The label reads name · type · m².
- Stair areas are hatched grey with their tag.
- Tools:
  - **Room / Stair:** click vertices, double-click or Enter to close (≥ 3 points), Esc to cancel. Snap to DXF endpoints within 8 px.
  - **Select:** click a room or stair to select it, drag its vertices to edit, Delete key removes it.
  - **Calibrate:** click two points, then a prompt for the real length in m.
- Import button: accepts `.dxf` and `.dwg`. DXF → `parseDxfText`; DWG → `parseDwgBuffer`. Layers are built from the entities and then `setDrawing` is called.
- All editing tools are disabled (and the toolbar says why) when the level is finished or covered.

**Header:** Save and Open buttons next to the discipline switch when Fire is active, plus Ctrl+S / Ctrl+O. The title shows the project name and a "•" when dirty.

- [ ] Step 1: Store and resolver hook; typecheck.
- [ ] Step 2: IPC and preload; typecheck.
- [ ] Step 3: Tree, properties and project node views; typecheck.
- [ ] Step 4: Canvas and toolbar; typecheck.
- [ ] Step 5: Workspace layout and header buttons; `npm run typecheck && npm run build` (build without packaging: `npx electron-vite build`).
- [ ] Step 6: Commit `feat(fire): project tree workspace, level canvas, save/open`.

---

### Task 5 (Opus): Verification

- [ ] Run all `engine/__tests__/fire*.test.ts`, `src/main/__tests__/*.test.ts` and `npm run typecheck`.
- [ ] Launch the built renderer under Playwright and walk the whole flow:
  - create levels B1 / GF / L1 + typical L2 / Roof
  - import the fixture DXFs (written to a scratch directory)
  - draw rooms and stairs
  - add systems
  - tick Floor finished on each level, then Project finished
  - Save, reload, Open
  
  Take screenshots at each stage and check the result tabs update (floors, standpipes, extinguisher zones).
- [ ] Review the diff against the spec; fix any gaps (via Sonnet), then push and update the PR.
