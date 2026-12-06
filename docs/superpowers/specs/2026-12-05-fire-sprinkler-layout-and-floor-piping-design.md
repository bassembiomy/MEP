# Fire sub-project 3 — Sprinkler layout per room and floor piping

Date: 2026-12-05 · Status: approved in brainstorming (Sections 1–4) · Follows sub-projects 1 (project tree, level drawings) and 2 (pump room and tank on the drawing).

## Goal

The user draws rooms on a level (sub-project 1) and links each sprinkler-protected room to a sprinkler system on that level. The app then:

1. Places sprinkler heads in every such room on an NFPA 13 grid. The user can move, add or delete heads, and the app re-checks the NFPA 13 rules live.
2. When the floor is marked *Floor finished*:
   - places the riser / floor control valve point in a stair;
   - builds a tree pipe network (a spine cross main with perpendicular branch lines);
   - sizes it from the NFPA 13 pipe schedule;
   - finds the hydraulically most remote design area and runs an Elite-style node-by-node calculation;
   - upsizes the critical path until the demand at the floor valve is at or below a target pressure.
3. Feeds the real floor demand into the pump selection, in place of the synthetic remote-area calculation.

Standards: NFPA 13-2019 (Ch. 9–10 sprinkler location, §16.9 floor control valve assemblies, §19.3.3 density/area, Ch. 27–28 plans and calculations, §28.5 pipe schedules). NFPA overrides informal wording ("FOLLOW NFPA ALWAYS").

## Out of scope (later sub-projects)

- Stair sprinklers, the riser itself, zone valves, standpipes, the whole-system check and PRV avoidance → sub-project 4. The floor valve target pressure defined here is the lever that sub-project 4 uses.
- Gridded (looped) networks, beams and obstructions, the room design method, special sprinklers (ESFR, CMSA, extended coverage) → later options.
- Native layered DXF/DWG export → sub-project 6. The layer names are fixed here.

## Section 1 — Head layout per room

**Which rooms.** A room gets heads when `protection === 'sprinkler'` and `systemId` points to a sprinkler system on the same level. FM-200, CO2 and `none` rooms get none. Covered (typical) levels share the owner level's rooms and heads.

**Rules** (standard spray; per hazard from `HAZARD_DESIGN`). Each rule is cited per NFPA 13-2019 Ch. 10:

| Rule | Light | Ordinary 1/2 | Extra 1/2 |
|---|---|---|---|
| Max coverage per head | 225 ft² (20.9 m²) | 130 ft² (12.1 m²) | 100 ft² (9.3 m²) |
| Max spacing S | 15 ft (4.57 m) | 15 ft (4.57 m) | 12 ft (3.66 m) |
| Max distance to a wall | S/2 | S/2 | S/2 |
| Min distance to a wall | 4 in (0.102 m) | same | same |
| Min distance between heads | 6 ft (1.83 m) | same | same |

- Coverage of a head is S × L (§9.5.2.1). It is computed as the head's Voronoi cell clipped to the room polygon (exact polygon clipping). On a regular centred grid this equals S × L. It also stays correct for gap-fill heads and moved heads, where a row-based S × L is ambiguous.
- **Reach.** A point of the room is *reached* when some head lies within S_max/2 of it along both room axes. The spacing, wall and uncovered checks are evaluated on sample points at the centres of a 0.5 m grid in the room frame.
- The room's coverage and spacing can be overridden, but only downward (never above the NFPA maximum).

**Auto grid** (`layoutRoomHeads`):
1. **Axis.** Work in metres in a local frame aligned to the room's longest polygon edge.
2. **Bounding box.** Take the bounding box Lx × Ly in that frame.
3. **Grid count.** Choose the pair nx, ny with the smallest total nx·ny that meets:
   - Sx = Lx/nx ≤ Smax and Sy = Ly/ny ≤ Smax;
   - Sx · Sy ≤ the maximum coverage.
   - When several (nx, ny) pairs have the same total, pick the one whose Sx and Sy are closer together.
4. **Placement.** Heads go at the cell centres, so the wall distance is S/2.
5. **Clip.** Drop heads that fall outside the polygon.
6. **Gap fill** (irregular, L-shaped rooms):
   - Find the sample points that are not reached, and cluster them by 8-neighbour adjacency.
   - Add a head at each cluster's centroid. If that is within 1.83 m of an existing head, or outside the room, use instead the cluster point farthest from all existing heads.
   - Repeat until every point is covered or 3 passes have run. If points are still uncovered, report a violation.
7. **Output.** Heads in drawing units (like the room polygons), each `{id, x, y, manual: false}`.

**Head properties** (per room, each can be overridden):
- **K-factor.** The system default from `settings.sprinklerK`, 5.6 by default. Extra hazard defaults to 8.0.
- **Temperature rating.** Ordinary 135–170 °F by default. Intermediate (175–225 °F) for the `mechanical`, `kitchen`, `laundry` and `bakery` room types.
- **Orientation.** Wet: pendent. Dry or preaction: upright, or dry-pendent when the room has a ceiling. Deluge: open upright.

**Live checks** (`checkRoomHeads`, run after every edit). They return `HeadViolation {code, roomId, headIds, detail, reference}`, at most one per code per room:
- `HEAD_OUTSIDE_ROOM`: a head is not inside the polygon.
- `WALL_MIN`: a head is less than 0.102 m from a polygon edge.
- `HEAD_MIN_SEPARATION`: two heads are less than 1.83 m apart.
- `COVERAGE_MAX`: a head's Voronoi cell is larger than the maximum coverage.
- An unreached sample point is classified by distance:
  - `UNCOVERED_AREA`: no head within S_max on both axes (a missing head);
  - `WALL_MAX`: the point is within 0.5 m of the polygon boundary;
  - `SPACING_MAX`: any other unreached point.

Violations show red on the canvas and appear in the Checks tab. Any violation blocks *Floor finished*.

**Editing.**
- The *Sprinklers* tool works on the selected room: click to add, drag to move, Delete to remove.
- A head edited by hand becomes `manual: true`.
- *Regenerate heads* asks for confirmation when the room has manual heads.
- Changing the room's polygon, hazard or protection regenerates its heads when none are manual. Otherwise the change marks the room `headsStale` and shows a prompt.

## Section 2 — Floor piping network (tree on a spine)

**Riser point** (`autoRiserPoint`). The riser point is stored per level as `riser: {stairId, x, y, manual}`.
1. **Stair choice.**
   - If any other level already has a riser, the app uses the stair with the same `tag`.
   - Otherwise it uses the stair nearest the area-weighted centroid of the level's sprinklered rooms.
2. **Point.** It sits inside the stair polygon, 0.3 m in from the stair edge that is closest to that centroid, at the edge's closest point.
3. **User drag.** The user can drag it anywhere inside a stair, which sets `manual: true`.
4. **Errors.**
   - A level with sprinklered rooms and no stair cannot finish, with `NO_STAIR_FOR_RISER`.
   - A manual riser outside every stair fails with `RISER_NOT_IN_STAIR`.

**Floor control valve assembly (FCVA)** at the riser, one per sprinkler system on the level (NFPA 13 §16.9):
- **Wet systems:** a supervised indicating control valve, a waterflow switch and a pressure gauge.
- **Test and drain:** a test-and-drain valve with sight glass and a restricting orifice equal to the smallest K on the floor. It is piped to a drain point in the stair.
- **Dry and preaction systems:** a dry-pipe or preaction valve replaces the waterflow switch, and the trim is noted.
- **Calc reference:** the FCVA outlet is the calculation reference node `FV`.

**Spine.**
- **Corridor case.** When the level has rooms of type `corridor` that are sprinklered on the system, the spine is the centreline of the largest one, on its long axis, trimmed to the extent of the sprinklered rooms.
- **No corridor.** The spine is the principal axis (the PCA of the head positions) through the centroid of the system's heads, trimmed to the projection of all heads plus 0.3 m.
- **Feed main.** It runs from `FV` to the nearest point on the spine, as straight runs with at most 2 elbows.

**Branch lines.**
- For each room, the app chooses between the rows and the columns of its head grid, taking the direction closer to perpendicular to the spine. Each line of heads becomes a branch line.
- A branch line is extended along its own direction to a tee on the spine.
- If that extension misses the spine, or would leave the area of the system's rooms, an arm runs from the row end perpendicular to the spine, with 2 elbows.
- **Rows.** Rows are found per room. The room axis closest to perpendicular to the spine is the row direction. Heads are grouped by their coordinate on the other axis, within 0.3 m, and every head belongs to exactly one row, so no armovers are needed. Within a row the pipe runs through the heads in order.
- **Spine crossings.** A row line that crosses the spine gets its tee at the crossing. Heads on the two sides form two branch lines from that tee.
- **Fittings:**
  - each head connects through a `drop` segment (1″, one `tee-branch`) to a junction on the branch pipe at pipe elevation;
  - the branch segment entering the spine tee carries one `tee-branch`;
  - an `arm` carries one `elbow-90` plus one `tee-branch`;
  - the feed carries one `elbow-90` per bend.
- More than 8 heads on one side of the cross main on one branch line gives the warning `BRANCH_OVER_8` (NFPA 13 §28.5 is a pipe-schedule limit, and the calc governs).

**Elevations.**
- Pipe centreline is at the room ceiling minus 0.3 m. The spine and the feed main use the lowest ceiling they pass under, minus 0.3 m.
- Pendent drops run from the pipe down to the ceiling.
- Upright heads sit 0.1 m above the pipe.
- All elevations are relative to the level's finished floor level, and every change is carried into the calc.

**Routing.**
- Straight segments run above the ceiling and may cross room walls. The drawing gets a note: "Sleeve all wall penetrations; fire-stop rated walls (IBC §714)".
- Beams and obstructions are not modelled.

**Multiple systems.** Each sprinkler system on the level gets its own riser connection, its own FCVA and its own network. All of them sit at the same stair, offset 0.4 m from each other.

**Data** (stored in `level.generated.floorPiping`, replacing `unknown`):

```ts
interface FloorPiping {
  version: 1;
  riser: { stairId: Id; x: number; y: number; manual: boolean };
  systems: FloorSystemPiping[];
}
interface FloorSystemPiping {
  systemId: Id;
  nodes: PipeNode[];            // id, x, y (drawing units), elevM, kind: 'head'|'tee'|'elbow'|'fcva'|'spine-end'|'drop'
  segments: PipeSegment[];      // id, from, to, role: 'feed'|'cross-main'|'branch'|'arm'|'drop', lengthM, nominalIn, schedule, c, fittings
  remoteArea: { hazard: HazardClass; headIds: Id[]; polygon: number[]; areaFt2: number; densityGpmFt2: number };
  calc: FloorCalcResult;        // see Section 3
  checks: FireCheck[];          // floor checks (head violations, network, hydraulic)
}
```

**Lifecycle.**
- The *Floor finished* hook generates the floor piping.
- Reopening the floor marks it stale (sub-project 1 behaviour).
- *Regenerate* rebuilds it and keeps a manual riser point.
- Removing a room, stair or system that the piping references marks the piping stale.

## Section 3 — Sizing and hydraulic calculation

**1. Starting sizes from the pipe schedule** (`pipeSchedule.ts`, NFPA 13-2019 §28.5). Each size takes up to the number of heads shown; the size is chosen from the heads downstream of the segment.

| Size | 1″ | 1¼″ | 1½″ | 2″ | 2½″ | 3″ | 3½″ | 4″ | 5″ | 6″ |
|---|---|---|---|---|---|---|---|---|---|---|
| Light (steel, Table 28.5.2.2.1) | 2 | 3 | 5 | 10 | 30 | 60 | 100 | ∞ | — | — |
| Ordinary (steel, Table 28.5.3.4) | 2 | 3 | 5 | 10 | 20 | 40 | 65 | 100 | 160 | 275 |

- Extra hazard uses the ordinary table as its starting point, and the calc upsizes from there.
- The minimum size is 1″. A segment that feeds several hazards uses the stricter table.
- Pipe material and C-factor:
  - wet systems: Sch 40 black steel, C = 120;
  - dry and preaction systems: C = 100 (NFPA 13 Table 28.2.4.8.1);
  - the settings' branch-line and cross-main schedules apply.

**2. Remote design area** (`remoteArea.ts`):
- **Per-hazard inputs.** For each hazard group present among the system's rooms:
  - density D and area A come from `HAZARD_DESIGN`, unless the room overrides them;
  - number of heads N = ⌈A / coverage⌉, where coverage is the hazard's maximum unless the room overrides it;
  - heads per branch line nb = ⌈1.2√A / S⌉, where S is the spacing along the branch (§19.3.3.2 rectangular area).
- **Candidates.** One candidate per branch-line far end, restricted to the 30 % of branch-line far ends with the longest path length to `FV`. Each candidate collects N heads of that hazard:
  1. Take nb heads, starting at the branch far end and moving toward the main.
  2. Move to the next branch line along the spine, away from `FV` first, then toward it.
  3. Repeat until N heads are collected. The last branch line takes only the remaining heads.
- **Governing area.** Every candidate is calculated (step 3), and the one with the highest pressure required at `FV` governs.
- **Mixed hazards.** Each hazard group is evaluated separately, and the highest required pressure at `FV` governs. Its flow is reported with it.
- **Report.** The governing area's polygon (convex hull of its heads, plus half the spacing) is stored, then drawn hatched.

**3. Node-by-node calc** (`floorHydraulics.ts`):
- **Flowing heads.** Only heads in the design area flow. Each flowing head needs:
  - P ≥ 7 psi;
  - q ≥ D × that head's actual coverage area, where S × L is from Section 1 and capped at the hazard's maximum coverage;
  - so the starting P = max(7, (D·A_head / K)²) and q = K√P.
- **Order.** The calc starts at the hydraulically most remote flowing head (the far end of the farthest branch line) and walks the tree toward `FV`.
- **Segment loss.**
  - Hazen-Williams: Pf = 4.52 Q^1.85 / (C^1.85 d^4.87) × (L + Le), using the existing `calculatePipeSegment` and `equivalentLengthFt` (fittings by size and C).
  - Elevation term: Pe = 0.433 × Δh in ft.
- **Junctions.** Where two flows meet at a tee with different pressures, the lower-pressure side's flow is scaled by √(P_high / P_low) and its pressure set to P_high (standard Elite/HASS balancing). The equivalent K of the side, Q/√P, is also recorded.
- **Non-flowing heads.** They add no flow. Their pipe carries no flow and gets no calc rows.
- **Report rows** (`HydraulicNodeRow`, the existing type): node, K, flow added, total flow, nominal size and ID, length, fittings and Le, Pf per ft, Pe, Pf, Pt and velocity. Velocity is reported only, because NFPA 13 sets no limit.
- **Result.**

  ```ts
  interface FloorCalcResult {
    hazard: HazardClass;
    densityGpmFt2: number;
    designAreaFt2: number;
    flowingHeads: number;
    flowAtFvGpm: number;
    pressureAtFvPsi: number;
    targetPsi: number;
    passes: boolean;
    upsized: { segmentId: Id; fromIn: number; toIn: number }[];
    rows: HydraulicNodeRow[];
  }
  ```

**4. Upsizing until it passes** (`autoSize`):
- **Pass criterion.** The floor passes when `pressureAtFvPsi ≤ settings.floorValveTargetPsi`, a new setting that defaults to **60 psi**.
- **Loop.** While the floor does not pass:
  1. Find the critical path, from the remote head to `FV`.
  2. Take the segment on it with the largest friction loss per foot.
  3. Upsize it one size (skipping 3½″). Upsizing a segment also upsizes every segment downstream of it toward `FV` that is now smaller than it, so sizes never decrease toward `FV`.
  4. Rerun the area search and the calc.
- **Stop.** The loop stops when the floor passes, or when the whole critical path is at 6″. In that case the floor fails with check `FLOOR_PRESSURE_OVER_TARGET` and states the shortfall.
- **Check.** It is `floor-hydraulics` (NFPA 13-2019 §28.2): pass or fail, with demand, target and upsize count in its detail.

**5. Feeding the pump** (`treeToFireInput`):
- **Floor demand at the pump.** For each owner level with generated, non-stale piping, and for each covered level using the owner's numbers, the demand is computed per sprinkler system:
  - `P_pump = pressureAtFvPsi + 0.433 × (level elevation + pipe elevation − pump discharge elevation) × 3.281 + riser friction estimate`;
  - the riser friction estimate uses `settings.riser` at that flow, and sub-project 4 replaces it.
- **Governing floor.** The floor with the highest `P_pump` sets the sprinkler demand: flow, pressure and design-area data. It replaces `calculateSprinklerDemand`'s synthetic result through a new optional input `floorDemandOverride`.
- **Report.** The governing level and system are named in the report and on the result tab.
- **Fallback.** Levels without piping keep today's synthetic calculation as a fallback, and the larger of the two governs. That way a half-finished project never under-sizes the pump.

**6. Unchanged.** The hose allowance and the duration stay as they are (NFPA 13 Table 19.3.3.1.2).

## Section 4 — Code structure, UI, drawings and testing

**Engine** (`src/renderer/src/engine/fireProtection/floor/`; pure, immutable, no React):

| Module | Exports |
|---|---|
| `floorTypes.ts` | `SprinklerHead`, `HeadViolation`, `FloorPiping`, `FloorSystemPiping`, `PipeNode`, `PipeSegment`, `FloorCalcResult`, `HeadRules` (contract written first, by Opus) |
| `sprinklerLayout.ts` | `headRulesFor(room, settings)`, `layoutRoomHeads(room, level, settings)`, `checkRoomHeads(room, heads, level, settings)`, `headCoverage(...)` |
| `riserPlacement.ts` | `autoRiserPoint(project, levelId)`, `riserInStair(level, point)` |
| `floorNetwork.ts` | `buildFloorNetwork(project, levelId, systemId, riser)` → nodes, segments (sizes unset) |
| `pipeSchedule.ts` | `scheduleSize(headsDownstream, hazard)`, `applyPipeSchedule(network, ...)` |
| `remoteArea.ts` | `remoteAreaCandidates(network, heads, hazardData)` |
| `floorHydraulics.ts` | `calculateFloor(network, area, settings)`, `autoSize(network, settings)` |
| `floorPiping.ts` | `generateFloorPiping(project, levelId)`, `floorFinishedHook` (registered by the store) |
| `floorPipingOverlay.ts` | `floorPipingOverlay(project, levelId)` → `OverlayPrimitive[]` on layers `FP-SPKR`, `FP-PIPE-MAIN`, `FP-PIPE-BRANCH`, `FP-VALVE`, `FP-REMOTE` (hatched), `FP-SIZE`, `FP-CHECK` |

**Model changes** (`fireProjectTypes.ts` and `fireProjectModel.ts`):
- `Room` gets the following fields:
  - `sprinklers: SprinklerHead[]` (default `[]`);
  - `headOverrides?: {k?, tempRating?, orientation?, coverageFt2?, spacingFt?}`;
  - `headsStale?: boolean`.
- Level `generated.floorPiping` is typed as `FloorPiping | null`.
- `FireDesignInput` gets `floorValveTargetPsi` (default 60).
- Model functions: `setRoomHeads`, `addHead`, `moveHead`, `removeHead`, `regenerateRoomHeads`, `setRiserPoint`.
- `finishLevel` validation adds `NO_STAIR_FOR_RISER`, any head violations and `RISER_NOT_IN_STAIR`.
- `projectFile` parse fills defaults: `sprinklers: []`, so older `.mepfire` files open.
- `schemaVersion` stays 1, because the new fields are additive and filled with defaults.

**UI:**
- **Level toolbar.** A *Sprinklers* tool to add, move and delete heads in the selected room, and a *Riser* handle to drag (shown once the level has a stair).
- **Room properties.** Head count, K-factor, temperature, orientation, coverage and spacing overrides (only down to below the NFPA maximum), and *Regenerate heads*.
- **Violations.** Red head markers, with a list in the properties panel.
- **New result tab *Floor Piping*.**
  - A level and system picker.
  - A summary: demand gpm @ psi at the floor valve against the target, pass or fail, the number of upsized segments and the governing hazard.
  - The Elite-style node table and the remote-area head list.
  - It is empty with a hint when no floor is finished.
- **Checks tab.** It includes all floor checks, grouped by level.
- **Drawings tab.** A *Sprinkler plan* sheet per finished owner level. It shows the drawing underlay, heads, pipes with size tags, the FCVA, the hatched remote area and a legend, using the existing sheet kit and SVG renderer.
- **Level canvas overlay.** It shows heads, pipes, sizes, the FCVA, the remote area and violations, each toggled by layer.

**Testing.** Opus writes the contract and red tests, and Sonnet implements. All tests are assert-script tests run with `npx tsx`:
- **`fireSprinklerLayout.test.ts`.**
  - A 10 × 8 m light-hazard rectangle gives 3 × 2 = 6 heads: Sx = 3.33 and Sy = 4.0, coverage 13.3 m² ≤ 20.9 m², wall distance S/2.
  - The same room at ordinary hazard gives 4 × 2 = 8 heads (Sx 2.5, Sy 4.0, coverage 10 m² ≤ 12.1 m²; 3 × 2 fails on coverage).
  - An L-shaped room gets gap fill with no uncovered sample point.
  - Each violation code is triggered by a crafted edit.
  - A rotated room's heads follow its axis.
- **`fireRiserPlacement.test.ts`.**
  - The nearest stair is chosen.
  - The same stair tag is used on the next level.
  - A manual point is kept.
  - `NO_STAIR_FOR_RISER` is raised.
- **`fireFloorNetwork.test.ts`.**
  - The corridor spine and the no-corridor PCA spine.
  - Branch lines perpendicular to the spine.
  - A rotated room's arm.
  - Two systems give two networks.
- **`firePipeSchedule.test.ts`.** The light and ordinary table boundaries: 2/3, 5/6, 10/11, 30/31 (light) and 20/21 (ordinary) heads.
- **`fireFloorHydraulics.test.ts`.**
  - A hand-calculated two-head, 1″ branch with pinned Pt and Q.
  - Junction balancing on a two-branch tee.
  - The remote area picks the far branch.
  - Mixed hazards: the ordinary-hazard room governs.
  - `autoSize` reaches the target and sizes never decrease toward `FV`.
  - An impossible target fails with the shortfall.
- **`fireTreeFloorPiping.test.ts`.**
  - Fixture building → finish a level → generated piping is present.
  - The pump demand changes and names the governing level.
  - Reopening marks it stale.
  - A `.mepfire` round trip keeps the heads and piping.
- **Playwright e2e** on the built renderer:
  - import a level, draw rooms and a stair;
  - see heads, edit one and see a violation, then undo it;
  - finish the floor and see the pipes and the Floor Piping tab;
  - check that the Drawings sheet renders with no console errors;
  - save and open.
- **Existing suites.** All existing fire tests stay green. Today's synthetic sprinkler calc is unchanged when no floor piping exists.

## Acceptance

- Every sprinkler-protected room on a finished floor has heads that pass all Section 1 checks.
- Every sprinkler system on a finished floor has a connected tree network from `FV` to every head, with sizes, a governing remote area and a calc that passes the target, or fails with a stated shortfall.
- The pump is selected from the governing real floor demand when one exists.
- The UI shows heads, pipes and the remote area on the level canvas, plus the Floor Piping tab and the Sprinkler plan sheet. Save and open keep everything.
