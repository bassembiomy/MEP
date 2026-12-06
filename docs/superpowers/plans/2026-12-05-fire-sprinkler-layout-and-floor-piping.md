# Sprinkler Layout per Room and Floor Piping — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Auto-lay NFPA 13 sprinkler heads in every sprinkler room, editable and live-checked.
- On *Floor finished*, generate a tree pipe network (feed → spine cross main → branch lines → drops), size it from the pipe schedule, find the governing remote area, run an Elite-style node calc, and upsize until the demand at the floor valve meets the target.
- Feed the governing real floor demand into the pump.

**Architecture:**
- New pure engine folder `engine/fireProtection/floor/`. Each module is tested on its own.
- The project model stores heads on rooms and the riser on the level. A Floor-finished hook writes `level.generated.floorPiping`.
- `treeToFireInput` maps the fresh floor results to `FireDesignInput.floorDemand`. `calculateSprinklerDemand` uses the governing case.
- The UI adds a head tool, a riser handle, the overlay, a *Floor Piping* result tab and a *Sprinkler plan* sheet.

**Tech Stack:** TypeScript, React 19, zustand, react-konva, `npx tsx` assert-script tests.

**Spec:** `docs/superpowers/specs/2026-12-05-fire-sprinkler-layout-and-floor-piping-design.md`

## Global Constraints

- **Paths.** Relative to `src/renderer/src/` unless they start with `src/` or `docs/`.
- **Standing user rule: follow NFPA always.** Cite the NFPA 13-2019 clause in every new check and violation.
- **Do not change the contract or the tests.**
  - Contract: `engine/fireProtection/floor/floorTypes.ts`, the sub-project 3 additions in `project/fireProjectTypes.ts` and the `floorDemand` / `floorValveTargetPsi` / `FloorDemandCase` / `SprinklerDemandResult.source|governingCase` additions in `fpTypes.ts`.
  - New tests: `fireSprinklerLayout`, `fireRiserPlacement`, `firePipeSchedule`, `fireFloorNetwork`, `fireFloorHydraulics`, `fireTreeFloorPiping`.
  - Existing tests: every other `fire*.test.ts`.
  - If one of these looks wrong, stop and report.
- **Unchanged synthetic path.** Without `floorDemand`, every engine result must be identical to today's.
- **Model conventions.** Model functions stay pure and immutable. Refusals throw `FireProjectError` with the keyword the tests match. Head edits use the existing `guardEdit` (covered and finished levels are refused).
- **Heads follow protection.** Heads exist whenever `room.protection === 'sprinkler'`, whatever its `systemId`; the fixture adds rooms before systems. The system link only decides which network a room joins, and its type (wet / dry / preaction / deluge) decides orientation and C.
- **Units.**
  - Heads, nodes and polygons are in drawing units. Convert with the level's `metresPerUnit`; a covered level uses its owner's drawing.
  - Lengths and elevations are in metres. Coverage is in ft² on nodes and m² in `HeadRules`.
  - 1 ft = 0.3048 m, 1 ft² = 0.09290304 m², 1 m water = 1.42197 psi, Pe = 0.433 psi/ft.
- **Commands.** Run a test with `npx tsx src/renderer/src/engine/__tests__/<name>.test.ts` and typecheck with `npm run typecheck`. Run every `fire*.test.ts` before each commit.
- **Commits.** End commit messages with the two attribution lines used in this branch's recent commits. Do not push.

---

### Task 1 (Sonnet): Head layout and pipe schedule (pure)

**Files:**
- Create: `engine/fireProtection/floor/sprinklerLayout.ts`, `engine/fireProtection/floor/pipeSchedule.ts`
- Test: `engine/__tests__/fireSprinklerLayout.test.ts`, `engine/__tests__/firePipeSchedule.test.ts`

**Interfaces produced:**
```ts
// sprinklerLayout.ts
export function roomFrame(polygon: number[], metresPerUnit: number): RoomFrame;
export function headRulesFor(room: Room, systemType: SprinklerSystemKind | null, settings: FireDesignInput): HeadRules;
export function layoutRoomHeads(room: Room, metresPerUnit: number, rules: HeadRules): SprinklerHead[];
export function checkRoomHeads(room: Room, heads: SprinklerHead[], metresPerUnit: number, rules: HeadRules): HeadViolation[];
export function headCoveragesM2(room: Room, heads: SprinklerHead[], metresPerUnit: number): Record<Id, number>;
// pipeSchedule.ts
export function scheduleSizeIn(headsDownstream: number, hazard: HazardClass): number;
```

**`roomFrame`:**
- u is the direction of the longest polygon edge; the first one wins on ties within 1e-9 m. `angleRad = atan2` of that edge, and v is u rotated +90°.
- `origin` is the drawing-unit point whose (u, v) coordinates are the bounding-box minimum in that frame. `lengthU` and `lengthV` are the extents in metres.

**`headRulesFor`:**
- **Per-hazard values.** These come from `HAZARD_DESIGN[room.hazard]`:
  - `maxCoverageM2 = min(override.coverageFt2 ?? max, max) × 0.09290304`;
  - `maxSpacingM = min(override.spacingFt ?? maxSpacingFt, maxSpacingFt) × 0.3048`;
  - `minWallM = 0.102`, `minSeparationM = 1.83`.
- **K-factor.** `override.k ?? (extra hazard ? 8.0 : settings.sprinklerK)`.
- **Temperature rating.** `override.tempRating`, else `'intermediate'` for room types `mechanical | kitchen | laundry | bakery`, else `'ordinary'`.
- **Orientation.** `override.orientation`, else by system type:
  - wet or null → `pendent`;
  - dry or preaction → `upright`;
  - deluge → `open-upright`.
- **Density and design area.** `override ?? HAZARD_DESIGN`.

**`layoutRoomHeads`:**
1. Work in the room frame in metres.
2. Pick (nx, ny) with the smallest nx·ny such that `lengthU/nx ≤ Smax + 1e-9`, `lengthV/ny ≤ Smax + 1e-9` and `Sx·Sy ≤ maxCov + 1e-9`. On ties, take the smaller |Sx − Sy|. Search nx, ny from 1 to 200.
3. Place heads at the cell centres `((i + ½)·Sx, (j + ½)·Sy)`, then drop those that are not inside the polygon (`pointInPolygon` from `project/levelGeometry.ts`, in drawing units).
4. Gap fill, at most 3 passes:
   - **Sample points.** Take cell centres of a 0.5 m grid over the bounding box, starting at 0.25 m, and keep those inside the polygon.
   - **Reached.** A point is reached when some head has `|du| ≤ Smax/2 + 1e-9` and `|dv| ≤ Smax/2 + 1e-9`.
   - **Clusters.** Cluster the unreached points by 8-neighbour adjacency on the sample grid.
   - **New head.** For each cluster, put a head at the cluster centroid. If that point is outside the polygon or within 1.83 m of a head, use the cluster point farthest from all heads instead.
5. Ids are `${room.id}-h${n}` (n from 1, unique within the room), with `manual: false`. Return the heads in drawing units.

**`headCoveragesM2`.** For each head, compute its Voronoi cell clipped to the room:
- Clip the room polygon (Sutherland–Hodgman, which works for a concave subject against a half-plane) by the half-plane `{p : |p − h| ≤ |p − g|}` for every other head g.
- The coverage is |shoelace area| in m².

**`checkRoomHeads`.** At most one violation per code, with `headIds` = the heads involved (or the nearest head to each offending point, deduplicated) and a `detail` giving a measured value. Codes and references:

| code | rule | reference |
|---|---|---|
| `HEAD_OUTSIDE_ROOM` | head not in polygon | NFPA 13-2019 §9.5.1 |
| `WALL_MIN` | distance to any polygon edge < 0.102 m | NFPA 13-2019 §10.2.5.2.3 |
| `HEAD_MIN_SEPARATION` | any pair < 1.83 m | NFPA 13-2019 §10.2.5.3 |
| `COVERAGE_MAX` | `headCoveragesM2` > maxCoverageM2 + 1e-6 | NFPA 13-2019 §9.5.2 / §10.2.4.2 |
| `UNCOVERED_AREA` | an unreached sample point whose Chebyshev (u, v) distance to the nearest head > Smax | NFPA 13-2019 §9.5.2 |
| `WALL_MAX` | other unreached points within 0.5 m of the polygon boundary | NFPA 13-2019 §10.2.5.2.1 |
| `SPACING_MAX` | remaining unreached points | NFPA 13-2019 §10.2.5.1 |

Only heads inside the polygon count for reach and coverage.

**`scheduleSizeIn`.** Pick the first size whose capacity is ≥ n; 0 heads gives 1″.
- **Light:** `[[1,2],[1.25,3],[1.5,5],[2,10],[2.5,30],[3,60],[3.5,100],[4,∞]]`.
- **Every other hazard:** `[[1,2],[1.25,3],[1.5,5],[2,10],[2.5,20],[3,40],[3.5,65],[4,100],[5,160],[6,275],[8,∞]]`.

- [ ] Implement both files.
- [ ] Run both tests until they pass, plus all `fire*.test.ts`. (The typecheck still shows two model errors; Task 2 fixes them.)
- [ ] Commit: `feat(fire): NFPA 13 head layout, live checks and pipe schedule`.

### Task 2 (Sonnet): Heads and riser in the project model

**Files:**
- Create: `engine/fireProtection/floor/riserPlacement.ts`
- Modify: `engine/fireProtection/project/fireProjectModel.ts`, `project/projectFile.ts`, `engine/fireProtection/defaults.ts` (add `floorValveTargetPsi: 60` only if `DEFAULT_FIRE_INPUT` is built there; otherwise read it with `?? 60`)
- Test: `engine/__tests__/fireRiserPlacement.test.ts`, plus all existing fire tests and `npm run typecheck` (must be 0 errors)

**Interfaces produced:**
```ts
// riserPlacement.ts
export function autoRiserPoint(p: FireProject, levelId: Id): RiserPoint | null; // owner content via resolveLevel
export function riserInStair(level: Pick<Level, 'stairAreas'>, pt: { x: number; y: number }): Id | null;
// fireProjectModel.ts
export function addHead(p, levelId, roomId, pt: {x,y}): { project: FireProject; id: Id };
export function moveHead(p, levelId, roomId, headId, pt: {x,y}): FireProject;
export function removeHead(p, levelId, roomId, headId): FireProject;
export function regenerateRoomHeads(p, levelId, roomId): FireProject;
export function setRiserPoint(p, levelId, pt: {x,y} | null): FireProject;
```

**Model changes:**
- **`addLevel`:** new levels have `riser: null`.
- **`addRoom`:** builds the room with `sprinklers: []`, then lays heads when it is a sprinkler room (helper `layHeads(p, level, room)`).
  - It uses `headRulesFor(room, systemType of room.systemId or null, p.settings)` and `layoutRoomHeads(room, mpu, rules)`.
  - mpu is `level.drawing?.metresPerUnit ?? 0.001`.
- **`updateRoom`:**
  - After the patch, if protection is no longer `'sprinkler'`: `sprinklers = []` and `headsStale` is cleared.
  - Else, if polygon, hazard, roomTypeId or protection changed: when no head is manual, re-lay the heads; otherwise keep the heads and set `headsStale = true`.
- **`addHead`:** appends `{ id: newId(), x, y, manual: true }`.
- **`moveHead`:** sets x and y, and `manual = true`.
- **`removeHead`:** removes the head.
- **`regenerateRoomHeads`:** re-lays all heads and clears `headsStale`.
- All head functions go through `guardEdit` and throw `FireProjectError` for an unknown room or head.
- **`setRiserPoint`:**
  - `null` → `riser: null`.
  - Otherwise `riserInStair` must return a stair id, else throw "The riser point must be inside a stair area."
  - Store `{ stairId, x, y, manual: true }` and mark `generated.stale = true` if piping exists.
- **`removeLevel`, `removeStairArea`:** unchanged. A riser left in a removed stair is caught by validation.

**`autoRiserPoint`:**
1. If `level.riser?.manual`, return it.
2. Sprinklered rooms are those with `protection === 'sprinkler'`. If there are none, or no stairs, return `null`.
3. Centroid = the area-weighted mean of the room polygon centroids (shoelace centroid).
4. Stair choice:
   - If another level has a non-null riser (`level.riser` or `generated.floorPiping.riser`) whose stair tag exists on this level, use that tag.
   - Otherwise use the stair with the minimum distance from the centroid to its polygon boundary. Ties within 1e-6 m go to the first in `stairAreas` order.
5. Point: P = the closest point on that stair's boundary, then move it 0.3 m (in drawing units) toward the stair polygon's vertex-mean centroid. Return `manual: false`.

**`validateLevelForFinish` additions** (after the existing checks, owner levels only):
- **`no-stair-for-riser`:** any sprinkler room and `stairAreas.length === 0`.
- **`riser-not-in-stair`:** `level.riser?.manual` and `riserInStair(level, level.riser)` is null, or its stairId no longer exists.
- **`head-violations`:** one issue listing every sprinkler room with violations.
  - It runs `checkRoomHeads` with that room's rules.
  - Message: `Room "Office": WALL_MIN — …; Room "…": …`.
  - `refs` are the room ids.

**`parseFireProjectFile`:** fills `level.riser ?? null` and `room.sprinklers ?? []` (no re-layout on open). `schemaVersion` stays 1.

- [ ] Implement.
- [ ] Run `fireRiserPlacement` until it passes, then all `fire*.test.ts` and `npm run typecheck` (0 errors).
- [ ] Commit: `feat(fire): sprinkler heads and riser point in the project model`.

### Task 3 (Sonnet): Floor network builder

**Files:**
- Create: `engine/fireProtection/floor/floorNetwork.ts`
- Test: `engine/__tests__/fireFloorNetwork.test.ts`

**Interface produced:**
```ts
export function buildFloorNetwork(p: FireProject, levelId: Id, systemId: Id, riser: RiserPoint): FloorNetwork;
```
The network comes back with pipe-schedule sizes applied. It is used on owner levels; for a covered level, call it on the owner.

**Algorithm** (metres internally; output in drawing units):

1. **Rooms.** `rooms = level.rooms.filter(r => r.systemId === systemId && r.protection === 'sprinkler' && r.sprinklers.length > 0)`. The system type comes from the system.
   - C-factor: wet = 120; dry, preaction and deluge = 100.
   - Schedule: `settings.branchLinePipe.schedule` for drop, branch and arm; `settings.crossMainPipe.schedule` for cross-main and feed.
2. **Heads.** A node per head, with `label` H1…, `k` and orientation from `headRulesFor`, `hazard` = room.hazard and `coverageFt2 = headCoveragesM2 / 0.09290304`.
   - Pipe elevation per room is `ceilingHeightM − 0.3`.
   - Head `elevM`: pendent and dry-pendent → `ceilingHeightM`; upright and open-upright → pipe + 0.1.
   - Each head gets a junction node J… at the same x, y at pipe elevation, and a `drop` segment head → junction: `lengthM = |Δz|`, 1″, fittings `{ 'tee-branch': 1 }`.
3. **Spine.**
   - **Corridor case.** If any linked room has `roomTypeId === 'corridor'`, take the largest one by area. The spine runs along its frame's long axis (u if `lengthU ≥ lengthV`, else v) through its bounding-box centre.
   - **No corridor.** Use the principal axis (eigenvector of the largest eigenvalue of the 2 × 2 covariance) of all head positions, through their centroid.
   - Spine elevation = `min(ceilingHeightM of linked rooms) − 0.3`.
4. **Rows per room.**
   - d_b is the unit vector perpendicular to the spine. The row axis a is whichever of the room frame's u and v has the smaller angle to ±d_b.
   - Group the heads by their coordinate on the other axis (sort, then a new group when the gap > 0.3 m). Order each group along a.
5. **Connect each row.**
   - **Parallel rows** (angle(a, d_b) ≤ 1°). Intersect the row line (through the row's first head, direction a) with the spine line to get the tee point T, and create or reuse the junction at T on the spine. Reuse means a spine junction within 1 mm, or a head junction lying on the spine within 1 mm.
     - Heads on each side of T form a branch line ordered far end first. A head whose junction coincides with T (within 1 mm) joins the side with the lower coordinate along a, as that line's last head. Its drop then connects straight into T. A side with no heads gives no branch line. Consecutive head junctions connect with `branch` segments, flowing toward T.
     - The segment entering T carries `{ 'tee-branch': 1 }`. Its `lengthM` includes the vertical change from room pipe elevation to spine elevation.
   - **Other rows.** The row pipe runs through the head junctions toward the row end nearest the spine. From that end, an `arm` runs along d_b to the spine foot T. Fittings are `{ 'elbow-90': 1, 'tee-branch': 1 }`, and `lengthM` includes the vertical change.
   - Each row side gives one `BranchLine { id, roomId, hazard, teeNodeId, headNodeIds (far end first), spineCoordM }`.
6. **Riser and FV.**
   - FV is the riser point (the caller offsets it per system). FV node: label `FV`, kind `fcva`, `elevM` = spine elevation.
   - F = the foot of the perpendicular from FV to the spine line.
   - Extend the spine to cover every tee and F, plus 0.3 m at each end. Set `spine` to those end points.
   - The `feed` segment runs F → FV with `{ 'elbow-90': 1 }` when FV is off the spine.
   - `spineCoordM` is measured from F, signed along the spine.
7. **Cross main.** Sort the spine junctions (tees and F) by spine coordinate. On each side of F, connect neighbours with `cross-main` segments flowing toward F.
8. **Sizes.** `nominalIn = scheduleSizeIn(heads in the remote subtree, stricter hazard)`.
   - The stricter hazard is the ordinary table if any head in the subtree is not light.
   - Drops are always 1″.
   - Then enforce monotone sizes toward FV: walk from the leaves and set each segment to at least the maximum size of its upstream segments.
9. **Ids.** Deterministic in creation order: `seg-1…`, `J1…`.

- [ ] Implement.
- [ ] Run `fireFloorNetwork` until it passes, plus all `fire*.test.ts` and typecheck.
- [ ] Commit: `feat(fire): floor tree network on a spine with pipe-schedule sizes`.

### Task 4 (Sonnet): Remote area, node calc, balancing, upsizing

**Files:**
- Create: `engine/fireProtection/floor/remoteArea.ts`, `engine/fireProtection/floor/floorHydraulics.ts`
- Test: `engine/__tests__/fireFloorHydraulics.test.ts`

**Interfaces produced:**
```ts
// remoteArea.ts
export function remoteAreaCandidates(net: FloorNetwork, design: HazardDesignMap): RemoteArea[];
// floorHydraulics.ts
export function calculateFloor(net: FloorNetwork, area: Pick<RemoteArea, 'hazard' | 'headIds' | 'densityGpmFt2' | 'areaFt2'>, targetPsi: number): FloorCalcResult;
export function governingArea(net: FloorNetwork, design: HazardDesignMap, targetPsi: number): { area: RemoteArea; calc: FloorCalcResult };
export function autoSize(net: FloorNetwork, design: HazardDesignMap, targetPsi: number): { network: FloorNetwork; area: RemoteArea; calc: FloorCalcResult };
```

**`calculateFloor`.** This is a post-order walk of the tree rooted at the `fcva` node. Segments point toward FV, so each node's children are the segments whose `to` is that node.

1. **Per node, return (Q, P).**
   - The node's own requirement:
     - a flowing head: `Pmin = max(7, (density × coverageFt2 / k)²)`;
     - any other node: 0.
   - For each child segment s with child result (Qc, Pc) where Qc > 0, compute `row = calculatePipeSegment(...)` (from `hydraulics.ts`) with:
     - `fromNode` = child label, `toNode` = node label;
     - `flowAddedGpm` = the head flow when the child is a head, else 0;
     - `kFactor`, `totalFlowGpm = Qc`, `startPressurePsi = Pc`;
     - `run = { pipe: {nominalIn, schedule, c}, lengthFt: lengthM × 3.28084, elevationRiseFt: (child.elevM − node.elevM) × 3.28084, fittings }`.
   - That gives the pressure at the node from this child, `Pi = row.ptEndPsi`.
2. **Balancing.**
   - `P = max(Pmin, max Pi)`.
   - Each child flow is scaled `Qi' = Qi × √(P / Pi)` when `Pi < P − 1e-12`.
   - A flowing head's own flow is `k√P`. Then `Q = Σ Qi' + own`.
3. **Non-flowing subtrees.** They return (0, 0) and produce no rows.
4. **Rows.** Rows are emitted in post-order (remote side first).
5. **Result.**
   - `remoteHeadPressurePsi` = the Pmin of the hydraulically most remote flowing head, i.e. the flowing head with the largest summed `lengthM` to FV.
   - `minHeadFlowGpm` = density × that head's coverage.
   - `passes = pressureAtFvPsi ≤ targetPsi + 1e-9`.
   - `upsized = []`.

**`remoteAreaCandidates`.** For each hazard h in `design` that has branch lines:
1. A_s = max `coverageFt2` of the h heads, and S = the median head spacing along the h branch lines in ft (distance between consecutive heads; if no line has 2 heads, √A_s).
2. N = ⌈A / A_s⌉ and nb = ⌈1.2√A / S⌉, each with 1e-9 tolerance.
3. Lines = the h branch lines. Path length of a line = its far-end head's summed `lengthM` to FV.
4. Candidates start from the ⌈30 %⌉ of lines with the longest path length, at least 1.
5. For a start line i, take up to nb heads from i, far end first. Then move to the other h lines, ordered by:
   - |spineCoordM − spineCoordM(i)| ascending;
   - on ties, the larger |spineCoordM| first;
   - then line id.

   Take up to nb heads from each line until N heads are collected. If the group has fewer than N heads, take all of them.
6. The polygon is the convex hull of the heads, each grown to its ± S/2 square. Use `areaFt2 = A`, density from `design`, and `coverageFt2 = A_s`.
7. Drop duplicate head sets.

**`governingArea`.** Run `calculateFloor` on every candidate, and take the maximum `pressureAtFvPsi`; ties go to the higher flow, then the first found.

**`autoSize`.** Deep-copy the network, then:
1. Loop:
   1. Find the governing area and its calc. If `passes`, stop.
   2. **Critical path.** From the remote head (as defined in `calculateFloor`) to FV.
   3. Pick the segment on that path, not a drop, with the largest `pfPerFt` in the rows that is still below 6″.
   4. Upsize it one step in `[1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6]` (no 3½″ as a target). Record `{segmentId, fromIn, toIn}`.
   5. Enforce monotone sizes toward FV.
2. Stop with `passes = false` when no candidate segment is left. Cap the loop at 500 iterations.
3. Return the final calc with the accumulated `upsized`.

- [ ] Implement.
- [ ] Run `fireFloorHydraulics` until it passes, plus all `fire*.test.ts` and typecheck.
- [ ] Commit: `feat(fire): floor remote area, node-by-node calc with balancing, auto-sizing`.

### Task 5 (Sonnet): Floor-finished generation and the pump demand

**Files:**
- Create: `engine/fireProtection/floor/floorPiping.ts`
- Modify: `engine/fireProtection/project/treeToFireInput.ts`, `engine/fireProtection/hydraulics.ts` (`calculateSprinklerDemand`), `engine/fireProtection/report.ts` (one line naming the governing floor when `source === 'floor-piping'`)
- Test: `engine/__tests__/fireTreeFloorPiping.test.ts`, plus all fire tests

**Interfaces produced:**
```ts
export function generateFloorPiping(p: FireProject, levelId: Id): FloorPiping; // owner level
export const floorFinishedHook: FloorFinishedHook; // writes level.generated.floorPiping
```

**`generateFloorPiping`:**
- `riser = autoRiserPoint(p, levelId)`. If it is null, throw `FireProjectError` ("no stair").
- For each sprinkler system i on the level with at least one linked sprinkler room:
  1. FV = the riser offset by i × 0.4 m (in drawing units) along the direction from the riser point to the stair centroid, or +x if they coincide.
  2. Build the network with `buildFloorNetwork(p, levelId, sys.id, {…riser, x, y})`.
  3. `design` = the hazards of the linked rooms, with `densityGpmFt2` and `designAreaFt2` from `headRulesFor`. If two rooms of one hazard differ, take the larger value.
  4. `targetPsi = p.settings.floorValveTargetPsi ?? 60`.
  5. Run `autoSize`.
  6. Checks:
     - `floor-hydraulics`: title "Floor sprinkler demand at the floor valve", reference "NFPA 13-2019 §28.2 (hydraulic calculation) / §19.3.3 (density/area)".
       - pass detail: `X gpm @ Y psi at the floor valve ≤ target Z psi; N segments upsized`;
       - fail detail: `… exceeds the target Z psi by S psi (shortfall) with the critical path at 6"`.
     - `branch-over-8`: status `warn`, reference "NFPA 13-2019 §28.5 (pipe schedule limit; hydraulic calculation governs)". Added when any branch line has more than 8 heads.
- Return `{ version: 1, riser, systems }`.

**`floorFinishedHook`.** Returns the project with `generated = { floorPiping: generateFloorPiping(p, id), stale: false }` on that level. Covered levels share the owner, so the hook runs only for owners (`setFloorFinished` already refuses covered levels).

**`treeToFireInput`:**
- **Cases.** For every level whose resolved owner has `generated.floorPiping` that is not stale and whose owner status is `finished`:
  - one `FloorDemandCase` per system;
  - `levelName` = the level's own name, `systemName` = the owner's system name;
  - `fvElevationM = level.elevationM + FV node elevM`;
  - the other fields come from `calc` and `remoteArea`.
- **`partial`.** True when any level with a sprinkler room (resolved) has no fresh case.
- **When to set it.** Set `floorDemand` only when there is at least one case.

**`calculateSprinklerDemand`** (when `input.floorDemand?.cases.length`):
1. **Per case.**
   - `rise = (c.fvElevationM − (input.building?.pumpRoomFloorElevationM ?? 0) − 0.6) × 3.28084` ft.
   - Riser row: `calculatePipeSegment` FV → RB, `run = { ...input.riser, lengthFt: max(|rise|, 1), elevationRiseFt: rise }`, start pressure `pressureAtFvPsi`, flow `flowGpm`.
   - Feed row: RB → PD with `input.feedMain`.
   - `P_pump = feedRow.ptEndPsi`.
2. **Governing case.** The highest `P_pump`.
3. **Floor-piping result.** `source: 'floor-piping'`, `governingCase: "<levelName> / <systemName>"`. Fields:
   - `densityGpmFt2`, `designAreaFt2`, `coverageFt2`;
   - `spacingFt = √coverage`;
   - `sprinklersInArea = flowingHeads`;
   - `headsPerBranch` = ⌈1.2√A / √coverage⌉;
   - `branchLines` = ⌈flowingHeads / headsPerBranch⌉;
   - `minHeadFlowGpm`, `remoteHeadPressurePsi`;
   - `sprinklerFlowGpm = flowGpm`;
   - `pressureAtPumpDischargePsi = P_pump`;
   - `rows = [...case.rows, riserRow, feedRow]`.
4. **Partial projects.** If `partial`, also compute today's synthetic result and return whichever has the higher `pressureAtPumpDischargePsi`; the synthetic one gets `source: 'synthetic'`.
5. **Without `floorDemand`.** The code path must stay byte-identical in its results.

- [ ] Implement.
- [ ] Run `fireTreeFloorPiping` until it passes, plus all `fire*.test.ts` and typecheck.
- [ ] Commit: `feat(fire): generate floor piping on Floor finished; real floor demand drives the pump`.

### Task 6 (Sonnet): UI — tools, overlay, Floor Piping tab, Sprinkler plan sheet

**Files:**
- Create: `engine/fireProtection/floor/floorPipingOverlay.ts`, `fire/project/FloorPipingPanel.tsx`, `engine/fireProtection/drawing/sheetSprinklerPlan.ts`
- Modify:
  - `store/fireProjectStore.ts`: register `floorFinishedHook` once at module load, and add actions `addHead`, `moveHead`, `removeHead`, `regenerateRoomHeads`, `setRiserPoint` that wrap the model functions, catch `FireProjectError` and set the store's existing error message;
  - `fire/project/FireLevelCanvas.tsx`, `fire/project/LevelToolbar.tsx`, `fire/project/levelEditState.ts`, `fire/project/PropertiesPanel.tsx`;
  - `fire/FireWorkspace.tsx` (or wherever the result tabs are listed);
  - `engine/fireProtection/drawing/sheets.ts` / `drawingBuilder.ts` (register the sheet);
  - the Checks panel (add floor checks grouped by level).

**Overlay.** `floorPipingOverlay(p: FireProject, levelId: Id): OverlayPrimitive[]`:
- Extend `OverlayLayer` in `fireProjectTypes.ts` with `'FP-SPKR' | 'FP-PIPE-MAIN' | 'FP-PIPE-BRANCH' | 'FP-REMOTE' | 'FP-SIZE' | 'FP-CHECK'`. This is a contract addition allowed for this task only.
- Heads of every sprinkler room are always drawn: a circle of radius 150 mm in drawing units on FP-SPKR.
- Violation heads also get a circle of radius 300 mm on FP-CHECK.
- When fresh piping exists:
  - feed and cross-main as lines on FP-PIPE-MAIN;
  - branch and arm on FP-PIPE-BRANCH;
  - drops are not drawn;
  - FV as a circle plus the text "FV" on FP-VALVE;
  - the remote-area polygon on FP-REMOTE (the canvas renders it with a hatch or a 25 % fill);
  - size tags `1½"` at segment midpoints on FP-SIZE, using `formatPipeSize`'s inch text.

**Canvas and tools:**
- **Sprinklers tool.** It works on the selected room: a click inside adds a head, dragging a head moves it, and Delete removes the selected head.
- **Riser handle.** Shown when the level has stairs. Its point is `level.riser ?? autoRiserPoint(...)`, and dragging it calls `setRiserPoint`.
- **Layers.** Overlay layers can be toggled through the existing Layers menu.

**Room properties** (sprinkler rooms only):
- head count; K select (5.6 / 8.0 / 11.2); temperature; orientation; coverage and spacing overrides (number fields, clamped by `headRulesFor`); *Regenerate heads* (confirm via the existing portal Dialog when manual heads exist);
- a list of `checkRoomHeads` violations (code + detail), and a `headsStale` banner.

**Floor Piping result tab.**
- A level and system picker over owners with piping.
- Summary tiles: flow @ pressure at FV, target, pass/fail, segments upsized, governing hazard, flowing heads.
- The node table, with the same columns as the existing hydraulic table component (reuse it).
- The remote-area head labels.
- When nothing is generated, show the hint "Tick Floor finished on a level to generate its sprinkler piping."
- A stale level shows "Stale — finish the floor again to regenerate."

**Sprinkler plan sheet.** One sheet per owner level with fresh piping, built with the existing sheet kit (`sheetKit.ts` / `sheetGeom.ts`) like `sheetPlan.ts`. It shows:
- the level drawing's wall entities as a thin underlay;
- the overlay primitives;
- a legend for the head, pipe, FV and remote-area symbols;
- a title block "SPRINKLER PLAN — <level>";
- the note "Sleeve all wall penetrations; fire-stop rated walls (IBC §714)".

**Verification.**
- [ ] Run `npm run typecheck` and `npx electron-vite build`, plus all `fire*.test.ts`.
- [ ] Commit: `feat(fire): sprinkler tool, riser handle, piping overlay, Floor Piping tab and plan sheet`.

### Task 7 (Opus): End-to-end verification and review

- [ ] Review each task's diff against the spec: NFPA clauses cited, no contract or test edits, synthetic path unchanged.
- [ ] Playwright on the built renderer, with `window.electron` stubbed and served on port 5199:
  1. Create a level and import a DXF, then draw an office, a corridor, a storage room and a stair.
  2. Heads appear. Move one head 50 mm from a wall: a red violation shows and *Floor finished* is refused. Move it back.
  3. Tick *Floor finished*: pipes, FV and the remote area appear.
  4. The Floor Piping tab shows a pass, and the Drawings tab has the Sprinkler plan sheet. No console errors.
  5. Save, reload and open: heads and piping are kept.
  6. Screenshot each step.
- [ ] Update PR #1's description with sub-project 3, then push.
