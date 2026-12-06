# Plan — SP10: FM-200 / CO2 and extinguishers on the drawing

- Spec: `docs/superpowers/specs/2026-12-06-fire-agents-extinguishers-on-drawing-design.md`
- Red test: `src/renderer/src/engine/__tests__/fireAgentsExtinguishersOnDrawing.test.ts`, 10 sections. It must pass without changes, apart from fixing a genuine test bug, which must be reported.
- Execution: Sonnet tasks, run one after another because they share `fireProjectModel.ts` and `fireProjectTypes.ts`. Opus reviews each one, then runs the end-to-end check.
- Gates after each task:
  - the engine tests: `for f in __tests__/fire*.test.ts __tests__/cadImport.test.ts; do npx tsx $f >/dev/null 2>&1 || echo FAIL $f; done` (`deploymentAcceptance` was already failing; ignore it);
  - `npm run typecheck`;
  - `npx electron-vite build`.

## Task A — live agents + agent editing (engine), test sections 1–5

1. `agentTypes.ts`: add `AgentOverrides.cylinderAt?` and `nozzleMoves?: Record<string,{x,y}>`, keyed by the grid point index (a string).
2. `agentDesign.ts`, in `designAgentRoom`:
   - apply `cylinderAt` and `nozzleMoves` (point *i* moves on every tier);
   - route the pipes from the moved positions;
   - add the checks `agent-nozzle-inside`, `agent-nozzle-coverage` (0.25 m sample, radius = half the cell diagonal, `location` = the worst point) and `agent-cylinder-location`. The cylinder check fails when the bank is outside every room on the level, and warns when the run to the farthest nozzle is over 30 m. References: "NFPA 2001-2018 Ch. 4 …" or "NFPA 12-2018 Ch. 4 …", by agent. Every new check carries `location`.
   - Room protection may be `co2` or `clean-agent-fm200` with no system assigned; design anyway.
3. `liveAgentDesigns(p, levelId)`:
   - covers every agent room of the owner level, whatever the level status;
   - `freshOwnerAgents` returns it; `projectAgentDesigns` uses it;
   - `generated.agents` is still written by the finish hook but is not read.
   - Update the existing `fireAgents.test.ts` lines that assert the Finish gate (e.g. line ~180, "reopened: stale, not drawn") to the new live behaviour, and say so in the report.
4. `fireProjectModel.ts`:
   - `assignAgentToRoom(p, levelId, roomId, 'clean-agent-fm200'|'co2')`: sets protection with `protectionOverridden: true`, reuses the level's first system of the matching kind or adds one, and sets `systemId`;
   - `addAgentEnclosure(p, levelId, polygon, kind)` → `{project, id}`: the room is named `FM-200 enclosure n` / `CO2 enclosure n`, typed `data-center` / `generator`, then assigned;
   - `setAgentCylinder(p, levelId, roomId, pt | null)`;
   - `moveAgentNozzle(p, levelId, roomId, index, pt)`;
   - `resetAgentLayout(p, levelId, roomId)`.
   All of these go through `guardEdit`.
5. `projectFile.ts`: the new fields round-trip; older files open unchanged.
6. `agentOverlay.ts`: add symbol primitives (`kind:'symbol'`, `block`, `sizeM`, `attrs`):
   - `FP-EQ-AGENT-CYL` with `TAG` (e.g. `AC-<room>`) and `AGENT`;
   - `FP-EQ-AGENT-NOZ` with `TAG`, `TIER` and `ELEV`.
   Keep the existing primitives.
7. New sheet FP-302, "GASEOUS SUPPRESSION PLANS" (`drawing/sheetAgentPlans.ts`, wired in `sheets.ts` after FP-301 when `agentSchedule` is non-empty): one framed plan per design, showing the enclosure polygon, nozzles as `FP-EQ-AGENT-NOZ` inserts, the cylinder as an `FP-EQ-AGENT-CYL` insert, pipes with size text, and a check status line. `AgentRoomDesign` needs the room polygon: add `polygon: number[]` and `metresPerUnit` to the design if it is missing.

## Task B — extinguisher layout (engine) + outputs, test sections 6–10

1. Types (`fireProjectTypes.ts`):
   - `LevelExtinguisher`;
   - `Level.extinguisherLayout?: {units} | null`;
   - migration in `projectFile.ts`.
2. New `floor/extinguisherLayout.ts`, with:
   - `autoPlaceExtinguishers(p, levelId)`;
   - `levelExtinguishers(p, levelId)`: the stored layout when it exists, otherwise auto. `roomId` is recomputed from the polygons;
   - `extinguisherCoverage(p, levelId)` → `{gaps:{x,y,w,h}[], checks, worstFt}`;
   - `extinguisherOverlay(p, levelId)`.
   The algorithm is spec §4.2:
   - 0.5 m walking grid over room and stair polygons, with rooms that share an edge connected;
   - octile Dijkstra;
   - wall candidates inset 0.15 m, every 1 m, with an exit bonus and a corridor bonus;
   - greedy cover, then the per-room area rule;
   - the per-room requirement comes from the existing `designExtinguisherZone`;
   - deterministic results;
   - tags `FE-<level name>-nn`.
   The checks are `fe-walk-travel`, `fe-area-per-unit`, `fe-outside-room` and `fe-mounting`. Every failing check carries `location`, and every check text states the touching-rooms-are-connected assumption. Gaps go on layer `FP-EXT-GAP` and symbols on `FP-EXT`. Performance: a 100 × 80 m level must run in under 300 ms; precompute the Dijkstra per candidate only on the coarse grid, or use a multi-source approach.
3. `fireProjectModel.ts`:
   - `addExtinguisher(p, levelId, pt)` → `{project, id}`: snaps to the nearest wall within 0.6 m, inset 0.15 m; with no wall in reach, the point is kept as given;
   - `moveExtinguisher`;
   - `deleteExtinguisher`;
   - `setExtinguisherUnit`;
   - `resetExtinguishers`.
   The first edit materialises the auto layout. The edit functions need no `extinguishers` system, but the UI tool creates one.
4. `treeToFireInput`:
   - `ExtinguisherZoneInput` gains `polygonM?: number[]` (the room polygon in m, relative to the zone origin = bounding-box min) and `placed?: {tag,unitId,xM,yM}[]` from `levelExtinguishers`;
   - the engine (`extinguisherDesigner`) uses `placed` when present: the `extinguishers` list and `count` come from it; ratings and the schedule come from the selection as today.
5. FP-108 (`sheetExtinguishers.ts`): draw the zones with `polygonM` as closed polylines (fall back to rectangles) and the units at their positions. Show gaps from `ExtinguisherSystemDesign` when present. The FP-109 schedule tags follow automatically.
6. The level DXF (`levelModelDxf.ts`) adds `extinguisherOverlay`. IFC (`ifcWriter.ts`): one `IfcFireSuppressionTerminal` per unit, with PredefinedType USERDEFINED, ObjectType `'PortableFireExtinguisher'` and a Pset (tag, unit, rating, mounting top, `NFPA 10-2022`), on its storey, at the elevation + the mounting top. Covered levels repeat their owner's units, as for the agents.

## Task C — UI (after A and B)

1. `LevelToolbar.tsx`: tools `fm200`, `co2` and `extinguisher` (testids `tool-fm200`, `tool-co2`, `tool-extinguisher`). They are disabled on covered or finished levels, with a hint.
2. `fireProjectStore.ts`: actions that wrap the model functions, with history, plus the CO2-occupied toast.
3. `FireLevelCanvas.tsx`:
   - **agent tools:** click a room to assign it; click empty floor to draw a polygon (Enter, double-click or the first point closes it; Esc cancels);
   - **extinguisher tool:** click to add, drag to move, Delete to remove;
   - **select tool:** drag the cylinder, nozzles and FE units;
   - draw `extinguisherOverlay` and the gaps (toggle `toggle-fe-coverage`).
4. `PropertiesPanel.tsx`: `prop-agent-reset`; the FE unit panel (`prop-fe-unit`, delete); the level `prop-fe-reset` and the summary.
5. `FireResultsPanels.tsx`: an extinguisher level section with the `fe-*` checks and `check-show`; the agent checks with `check-show`.

## Opus review + E2E

Playwright on `out/renderer`:

1. import the DXF;
2. FM-200 click a room → nozzles drawn;
3. drag the cylinder → the stored override;
4. the extinguisher tool → FE symbols;
5. delete one → a red gap and a failing row;
6. export the level DXF → FE INSERTs.

Then commit, push and update the PR body.
