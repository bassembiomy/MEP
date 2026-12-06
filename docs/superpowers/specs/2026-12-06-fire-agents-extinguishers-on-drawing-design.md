# Sub-project 10 — FM-200 / CO2 and portable extinguishers on the drawing

Date: 2026-12-06. Status: draft for review.

## 1. Problem

The user reported: "systems like the CO2 and extinguishers and FM-200 are not able to add it on the drawing".

The root cause in the current app:

- **No tools.** The level toolbar has no agent or extinguisher tool. The only way in is through the properties panel:
  - set a room's Protection override to FM-200 or CO2;
  - add a system from the tree;
  - finish the floor.
- **Agent design hidden until the floor is finished.** The design only appears after **Finish floor** (`freshOwnerAgents` gates it on `status === 'finished'`), and nothing in it can be moved.
- **Extinguishers are never drawn on the level.** They exist only as a rectangle grid per room on FP-108. The grid uses the room's bounding box, not its polygon, and checks the straight-line distance, not walking distance.

## 2. Decisions (user answers, 2026-12-06)

| Question | Answer |
|---|---|
| How agents are added | **Click rooms + live design.** FM-200 and CO2 tools: click a room, or draw an enclosure polygon. The app sets the room's protection and creates or assigns the system. The design appears at once (no Finish gate). The cylinder bank and nozzles can be dragged. |
| How extinguishers are added | **Auto + edit.** Auto-place to NFPA 10 on the real room polygons (walking distance, wall-mounted, near exits and paths of travel). The user can add, move and delete. Live travel-distance check, with gaps marked red. |
| Outputs | **All.** Blocks with attributes on the level DXF/DWG, FP-108/FP-109, the agent sheets (FP-301 and a new FP-302 plan), IFC, schedules. |

Standing rule: **NFPA governs.** NFPA 10-2022 applies to portable extinguishers, NFPA 2001-2018 to FM-200 (HFC-227ea), and NFPA 12-2018 to CO2. Where the user's wording and NFPA disagree, NFPA wins and the app explains why in the check text. A clause number is cited only where the code text is certain. Otherwise the check names the standard and chapter, and the commit lists it under "clause strings to verify".

## 3. Data model (project file schema stays at 1; new fields are optional and migrated)

### 3.1 Agent layout overrides — per room

```ts
// agentTypes.ts
export interface AgentOverrides {
  …existing…
  /** Cylinder bank position, drawing units; absent = automatic (stair-side corner). */
  cylinderAt?: { x: number; y: number };
  /** Moved nozzles keyed by grid point index (tier-independent: every tier of that point moves with it). */
  nozzleMoves?: Record<string, { x: number; y: number }>;
}
```

- The nozzle **count** stays computed: grid cells × tiers, from the listing cell size. The user moves nozzles but does not add or delete them, because the count is a coverage requirement.
- Pipes are re-routed from the moved positions on every design run.

### 3.2 Extinguisher layout — per owner level

```ts
// fireProjectTypes.ts
export interface LevelExtinguisher {
  id: Id;
  /** FE-<level>-nn, renumbered on change (reading order: room, then y, then x). */
  tag: string;
  x: number; y: number;            // drawing units, on the wall line inset 0.15 m into the room
  roomId: Id | null;               // room that contains the point (null = outside every room; flagged)
  unitId: string;                  // ExtinguisherUnitType id (selected per room hazard, user may change)
  manual: boolean;                 // user added or moved
}
export interface Level {
  …existing…
  /** null = automatic (computed live, not stored); set once the user edits. Owner levels only. */
  extinguisherLayout?: { units: LevelExtinguisher[] } | null;
}
```

- **Automatic (`null`).** Positions come from the auto-placer on every read, so they follow room edits.
- **Edited.** The first add, move or delete materialises the automatic set and stores it.
- **Reset.** "Reset to automatic" sets the layout back to `null`.
- **Room changes.** After the user edits, rooms can still change. A unit whose point is no longer inside its room gets `roomId: null` and is flagged. It is not moved silently (the same rule as sprinkler `headsStale`).
- **Covered (typical) levels** show their owner's layout.

## 4. Engine

### 4.1 Live agent design

`liveAgentDesigns(p, levelId): AgentRoomDesign[]` designs every agent room of the owner level with `designAgentRoom`, whatever the level status.

- `freshOwnerAgents` becomes a thin alias of it, so the overlay, IFC, sheets and DXF all show the live design.
- `generated.agents` is still written on Finish (file compatibility) but is no longer read.

`designAgentRoom` applies the overrides:

- **Cylinder bank:** `cylinderAt` replaces the automatic stair-side corner.
- **Nozzles:** `nozzleMoves[i]` replaces grid point *i* on all tiers.
- **Pipes:** re-routed from the cylinder to the moved points (the existing `routePipes`, frame coordinates).

New checks, each with a `location` in level drawing units so "Show" can focus them:

| id | Rule | Status |
|---|---|---|
| `agent-nozzle-inside` | Every nozzle lies inside the enclosure polygon. | fail |
| `agent-nozzle-coverage` | Every point of the enclosure, sampled on a 0.25 m grid, is within the listed coverage radius of a nozzle. The radius is half the diagonal of the listing cell (FM-200 `FM_CELL_M`, CO2 `CO2_CELL_M`), and the nozzle must be in the same tier band. The check text says that the listed nozzle coverage of the chosen manufacturer governs (NFPA 2001-2018 Ch. 4 / NFPA 12-2018 Ch. 4: nozzles installed per their listing). | fail |
| `agent-cylinder-location` | The cylinder bank sits inside the protected enclosure or in a room on the same level. Agent storage containers go as near the hazard as practical and must not be exposed to the fire in a way likely to impair performance (NFPA 2001 / NFPA 12, Ch. 4 storage containers). It fails when outside every room, and warns when the pipe run from the bank to the farthest nozzle exceeds 30 m (an estimate limit: the listed flow calculation governs). | fail / warn |

All existing checks remain: concentration, NOAEL/LOAEL, CO2 occupancy and the flow-calculation note.

### 4.2 Extinguisher auto-placement on polygons — `floor/extinguisherLayout.ts`

Inputs: the owner level's rooms, stair areas and drawing `metresPerUnit`, plus the per-room requirement from the existing `designExtinguisherZone`:

- unit type and rating;
- max travel distance `maxTravelFt`: 75 ft for Class A (NFPA 10-2022 §6.2.1.1); 30 or 50 ft for Class B per Table 6.3.1.1;
- max floor area per unit (`maxAreaPerUnitFt2`).

The zone input is still built per room, so the hazard logic is not duplicated.

**Walking grid.**

- Cell size 0.5 m over the union of the level's room polygons and stair areas (the walkable floor). Cells outside every polygon are walls or voids.
- Walking distance uses an 8-connected Dijkstra (octile metric). Rooms that share an edge (within 0.2 m) are connected along it, because doors are not drawn. The check text states this assumption, so the designer must confirm walking paths on the architectural plan.
- This replaces the old "direct distance — verify walking travel" note with a real walking distance, under the door assumption above.

**Candidates.** Points along every room's walls, inset 0.15 m into the room, every 1.0 m. Score bonuses:

- within 1.5 m of a stair area (exit);
- in a room whose type is a corridor or lobby (path of travel, NFPA 10-2022 §6.1.3.1 / §6.1.3.3: conspicuous, readily accessible, along normal paths of travel, including exits).

**Greedy set cover.**

1. Repeat: pick the candidate that covers the most uncovered walkable cells, where a cell is covered when its walking distance to the candidate is at most the travel distance of the cell's room. Ties go to the higher bonus, then reading order, so results are deterministic. Stop when every reachable cell is covered.
2. Then enforce the area rule per room: `count(room) ≥ ceil(roomAreaFt2 / maxAreaPerUnitFt2)`. Add the best remaining wall candidates in that room, spread by farthest-point sampling.
3. Class K and Class D units stay as in the zone design. They are placed at the room's wall candidate nearest the room centroid. They are only produced when the zone input asks for them, which the tree mapping never does today.

**Output.** `LevelExtinguisher[]` with `manual: false`, tagged `FE-<level name>-nn`.

**Check — `extinguisherCoverage(p, levelId)`.** Computes the walking distance from every walkable cell to the nearest unit.

- Coverage regions: cells beyond their room's travel limit, merged into rectangles.
- Checks:
  - `fe-walk-travel`: fails with the count and the worst distance in ft and m. `location` is the centroid of the worst gap.
  - `fe-area-per-unit`: per room.
  - `fe-outside-room`: a unit whose `roomId` is null.
  - `fe-mounting`: the existing mounting height text (§6.1.3.8).

### 4.3 Feeding the design result

`treeToFireInput` keeps one zone per room. The selection matrix, ratings and FP-109 schedule are unchanged. Next, `fireProtectionEngine` replaces each zone's `extinguishers` (the old grid points) with the level layout's units for that room:

- `xM`/`yM` are taken relative to the room bounding box's lower-left, so existing consumers still read them;
- `count` is the number of layout units.

The level-level checks above join the extinguisher system design checks.

### 4.4 Overlays

- `agentOverlay`: draws the live design (already used by the canvas and the DXF). It adds symbol primitives:
  - `FP-EQ-AGENT-CYL` with attrs `TAG` and `AGENT`;
  - `FP-EQ-AGENT-NOZ` with attrs `TAG`, `TIER` and `ELEV`;
  - the pipe sizes as text.
- New `extinguisherOverlay(p, levelId)`:
  - an `FP-EQ-EXT` symbol per unit, with attrs `TAG`, `UNIT` and `RATING`;
  - a dashed coverage boundary as the walking-distance contour approximation: the travel radius circle clipped to the room is **not** drawn. Instead, the red gap rectangles from §4.2 go on layer `FP-EXT-GAP`.
- Both overlays feed `FireLevelCanvas` and `levelModelDxf`, so the level DXF/DWG gets the blocks with attributes.

## 5. UI

### 5.1 Level toolbar

Three tools, added after `sprinkler`. They are available on owner levels only; a covered level shows a hint.

| Tool | testid | Behaviour |
|---|---|---|
| FM-200 | `tool-fm200` | **Click inside a room:** `setRoomProtection(room, 'clean-agent-fm200', overridden)`. Then `ensureAgentSystem(level, 'clean-agent-fm200')`, which creates the level's FM-200 system when there is none and assigns `room.systemId`. **Click outside every room:** start an enclosure polygon (click points; Enter, double-click or a click on the first point closes it; Esc cancels). It becomes a new room named `FM-200 enclosure n`, type `data-center`, protection FM-200 (overridden). |
| CO2 | `tool-co2` | The same, with CO2 and type `generator`. When the room is normally occupied, the CO2 occupancy check fails at once (NFPA 12-2018 §4.3) and the tool shows a toast: "CO2 not permitted in a normally occupied space — use FM-200". The protection is still set, so the violation is visible and not silently swapped. |
| Extinguisher | `tool-extinguisher` | When the level has no `extinguishers` system, the first use creates it. Then the layout shows. **Click empty floor:** add a unit, snapped to the nearest wall within 0.6 m (inset 0.15 m). **Drag a unit:** move it, with the same snap. **Select a unit + Delete / Backspace:** remove it. Each edit materialises the layout (§3.2). |

In the **select tool**:

- **Agent cylinder:** draggable. It stores `agentOverrides.cylinderAt`.
- **Agent nozzle:** draggable. It stores `nozzleMoves`.
- **Extinguisher unit:** draggable.

Undo works through the existing project history.

### 5.2 Properties

- **Agent room:** the existing agent fields, plus a **Reset agent layout** button (`prop-agent-reset`) that clears `cylinderAt` and `nozzleMoves`.
- **Extinguisher unit selected:**
  - tag (read-only);
  - unit type select (`prop-fe-unit`): the units that meet the room's rating, with the selected one first;
  - **Delete** button.
- **Level:**
  - a **Reset extinguishers to automatic** button (`prop-fe-reset`);
  - the summary "n units, k gaps".

### 5.3 Results panel

- **Agents:** the agent check rows already appear; the new rows show with "Show" (`check-show`), which focuses `location`.
- **Extinguishers:** a new level section with `fe-*` rows, also with Show.
- A canvas toggle **Coverage** (`toggle-fe-coverage`, on by default while the extinguisher tool is active) shows the red gap rectangles.

## 6. Outputs

| Output | Change |
|---|---|
| Level DXF/DWG (`levelModelDxf`) | It gets the agent and extinguisher symbols as INSERT + ATTRIB through the overlays (§4.4). Layers: `FP-AGENT`, `FP-EXT`, `FP-EXT-GAP`. |
| FP-108 | Each floor mini-plan draws the **real room polygons**, with the units at their layout positions (no rectangles). Coverage circles are dropped and the gap rectangles are drawn hatched red. Tags match the level. |
| FP-109 | The schedule lists the layout units: tag, level, room, unit, rating, mounting. |
| FP-301 | Unchanged rows, now from the live designs. |
| FP-302 (new) | **Gaseous suppression plans**: one framed plan per agent room (scale chosen to fit): enclosure, nozzles with tags and tier, cylinder bank, pipes with sizes, and the check status. |
| IFC | **Agents:** already exported. They now come from the live designs. **Extinguishers:** `IfcFireSuppressionTerminal` PredefinedType `USERDEFINED`, ObjectType `PortableFireExtinguisher`, with a Pset holding the tag, unit, rating, mounting top and `NFPA 10-2022`. Placed at the level elevation + the mounting top. |
| Schedules / BOM | Extinguisher quantities by unit type come from the layout. Agent cylinders and nozzles come from the live designs. |

## 7. Tests (red first, then the plan)

`__tests__/fireAgentsExtinguishersOnDrawing.test.ts`:

1. **Live agent:** a level not finished, one room set to FM-200 → `freshOwnerAgents` returns its design, with the nozzles inside the polygon.
2. **Tool API:** `assignAgentToRoom(p, level, room, 'co2')` creates the CO2 system once and assigns the room. A second room reuses it.
3. **Enclosure:** `addAgentEnclosure(p, level, polygon, 'clean-agent-fm200')` → a new room with FM-200 protection and a design.
4. **Cylinder drag:** `cylinderAt` moves the bank. The pipes start at it. `agent-cylinder-location` fails when it is outside every room.
5. **Nozzle drag:** a nozzle moved to a far corner → `agent-nozzle-coverage` fails with a location. Reset restores pass.
6. **Auto extinguishers:**
   - on an L-shaped 40 m corridor, the walking distance check passes;
   - every unit is within 0.2 m of a wall and inside its room;
   - a straight-line-only placement on the same plan would leave a walking gap. Regression: the L arm beyond 22.9 m of walking distance is covered.
7. **Area rule:** a large open 60 × 60 m room → count ≥ ceil(area / 11 250 ft²) and travel passes.
8. **Edit:**
   - deleting a unit materialises the layout and creates a gap: `fe-walk-travel` fails, located in the gap;
   - adding a unit back restores pass;
   - reset → `null`.
9. **Outputs:**
   - the level DXF holds `FP-EQ-EXT` INSERTs with `TAG` attribs, and the agent nozzle and cylinder blocks;
   - the FP-108 entities include the room polygons;
   - the IFC holds `PortableFireExtinguisher`;
   - the FP-109 schedule tags equal the layout tags;
   - FP-302 exists when an agent room exists.

The E2E check (Opus, Playwright):

- import a DXF, click a room with the FM-200 tool → the nozzles show;
- drag the cylinder;
- the extinguisher tool auto-places the units;
- delete one → a red gap shows;
- export the level DXF.

## 8. Out of scope

- Door detection from the drawing. Rooms that touch are assumed connected; this is stated in the check text.
- Manufacturer-specific nozzle listings: the cell-size proxy is used, with a check note.
- Fabrication data (cut lengths, hangers, BOM per spool) stays deferred.
