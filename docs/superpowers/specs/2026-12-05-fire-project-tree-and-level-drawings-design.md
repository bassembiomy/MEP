# Fire Fighting — Project Tree, Per-Level Drawings & Finish Checkpoints (Sub-project 1 of 6)

**Status:** Design approved in conversation · **Date:** 2026-12-05
**Plan:** `docs/superpowers/plans/2026-12-05-fire-project-tree-and-level-drawings.md` (next step)

## 0. Programme context

The drawing-driven fire design programme is split into six sub-projects, each with its own
spec → plan → build cycle, built in this order:

| # | Sub-project | Depends on |
|---|---|---|
| **1** | **Project tree, per-level DXF/DWG drawings, rooms & stair areas, finish checkpoints, project file** | — |
| 2 | Pump room & tank laid out on the user's drawn pump-room / tank areas; tank type from footprint + building type (NFPA 22); all hookups (test header, drains, sensing lines, relief/circulation) | 1 |
| 3 | NFPA 13 sprinkler layout per room; on *Floor finished* route & size branch lines + cross main | 1 |
| 4 | Standpipes from stair areas; on *Project finished* main riser, floor control valve assemblies (flow switch, tamper, test & drain), whole-system Elite-style hydraulic check; PRVs only when pump selection / pressure zoning cannot avoid them | 1, 2, 3 |
| 5 | Clean agent (FM-200, NFPA 2001) and CO2 (NFPA 12) per-room design | 1 |
| 6 | Layered DXF/DWG export of every level, riser and pump room; optional IFC for Revit (Revit cannot be written natively — DWG links as drawings, IFC imports as elements) | 1–5 |

Open item carried to sub-project 2: the user asked that the pump room "always has a deluge
system". NFPA 13/20 normally require wet sprinklers in the pump room; the intended meaning
(pump-room protection vs. a deluge valve set served from the pump room) is confirmed there.

Execution model (user instruction): **Opus plans, writes contracts and acceptance tests, reviews
and verifies; Sonnet subagents implement.**

## 1. Goal (this sub-project)

Replace the form-driven entry point of the Fire Fighting workspace with a **project tree**.
The user imports a DXF/DWG per level, sets its scale, draws rooms and stair areas (as the HVAC
side draws zones), assigns room types, adds fire systems under each level, and moves levels
and the project through **Floor finished** / **Project finished** checkpoints that later
sub-projects hook into. The existing NFPA engines and result tabs keep working, fed from the
tree through an adapter. Projects save and open as a single file.

Out of scope here: sprinkler placement, pipe routing, riser design, pump-room layout on the
drawing, clean-agent design, new export formats. The checkpoint hooks exist but are no-ops.

## 2. Decisions taken

| Question | Decision |
|---|---|
| Relationship to current workspace | Tree drives it; the input form shrinks to project info, codes and global settings (water supply, pump/tank preferences); result tabs stay and read from the tree |
| Typical floors | A level can be made typical for a range of levels: they share drawing, rooms, systems and (later) piping; each keeps its own elevation; covered levels are read-only |
| Room hazard | User picks a room type from a table → hazard class, default protection, ceiling height; every field overridable; type pre-picked from a DXF text label inside the polygon |
| Editing a finished floor | Finished level is locked. Unticking reopens it and marks its generated piping — and the project-level riser, if finished — stale. Re-ticking regenerates; manual pipe edits are discarded after a warning |
| Architecture | New `fireProjectStore` + new `FireLevelCanvas`; HVAC canvas untouched; engines untouched behind `treeToFireInput()` |
| Persistence | Save / Open one `.mepfire` JSON file with drawings stored inline |

## 3. Data model — `engine/fireProtection/project/fireProjectTypes.ts`

```ts
type Id = string;
type Units = 'SI' | 'IP';
type LevelStatus = 'draft' | 'finished' | 'stale';
type ProjectStatus = 'open' | 'finished' | 'stale';
type SprinklerSystemKind = 'wet' | 'dry' | 'preaction' | 'deluge';
type ProtectionKind = 'sprinkler' | 'clean-agent-fm200' | 'co2' | 'none';

type FireSystem =
  | { id: Id; kind: 'sprinkler'; systemType: SprinklerSystemKind; name: string }
  | { id: Id; kind: 'standpipe'; name: string; standpipeClass: 'I' | 'II' | 'III';
      systemType: StandpipeSystemType }
  | { id: Id; kind: 'extinguishers'; name: string }
  | { id: Id; kind: 'fm200'; name: string }
  | { id: Id; kind: 'co2'; name: string };

interface LevelDrawing {
  fileName: string;
  sourceFormat: 'dxf' | 'dwg';
  entities: DxfEntity[];          // re-use the HVAC parser output type
  layers: DxfLayerInfo[];
  insUnits: number | null;        // $INSUNITS read from the file
  metresPerUnit: number;          // from insUnits or two-point calibration
  calibrated: boolean;            // true when set by calibration
}

interface Room {
  id: Id; name: string;
  polygon: number[];              // drawing units, flat x,y list (closed implicitly)
  roomTypeId: string;
  hazard: HazardClass; hazardOverridden: boolean;
  protection: ProtectionKind; protectionOverridden: boolean;
  ceilingHeightM: number; ceilingOverridden: boolean;
  systemId: Id | null;            // which sprinkler/agent system on this level protects it
}

interface StairArea { id: Id; tag: string; polygon: number[]; servesRoof: boolean }

interface Level {
  id: Id; name: string;
  elevationM: number; floorToFloorM: number; isRoof: boolean;
  typicalOf: Id | null;           // set on covered levels → owner level id
  drawing: LevelDrawing | null;   // owner levels only
  rooms: Room[]; stairAreas: StairArea[]; systems: FireSystem[];
  status: LevelStatus;
  generated: { floorPiping: unknown | null; stale: boolean };  // filled by sub-project 3
}

interface PumpRoomNode {
  levelId: Id | null;             // level whose drawing holds the pump room (sub-project 2)
  systems: FireSystem[];
}

interface FireProject {
  schemaVersion: 1;
  info: { name: string; number: string; designer: string; units: Units };
  building: { occupancy: string; heightM: number; highRise: boolean; sprinklered: boolean };
  settings: Partial<FireDesignInput>;   // global settings kept from the form
  pumpRoom: PumpRoomNode;
  levels: Level[];                      // always sorted by elevationM ascending
  status: ProjectStatus;
  generated: { riser: unknown | null; stale: boolean };  // filled by sub-project 4
}
```

Typical rule: a covered level (`typicalOf !== null`) has empty `rooms/stairAreas/systems` and
`drawing === null`; every read goes through `resolveLevel(project, id)` which returns the owner's
content with the covered level's own name/elevation. Covered levels share the owner's status.

## 4. Room-type table — `project/roomTypes.ts`

Each entry: `id, label, aliases[] (for label matching), hazard, protection, ceilingHeightM`.
Minimum set (hazard per NFPA 13 Annex A examples):

| Room type | Hazard | Protection |
|---|---|---|
| Office, Residential/apartment, Hotel room, Classroom, Corridor/Lobby, Hospital ward, Restaurant seating, Toilet | Light | sprinkler |
| Parking garage, Mechanical/plant room, Laundry, Kitchen (commercial), Electrical room (sprinklered), Bakery, Retail | Ordinary 1 / Ordinary 2 (garage, mechanical, laundry, bakery: OH1; retail, kitchen: OH2) | sprinkler |
| Storage (≤ 3.7 m) | Ordinary 2 | sprinkler |
| Data center / server, Telecom, Control room | Light | clean-agent-fm200 |
| Generator room, Transformer room, Archive vault | Ordinary 2 (gen/transformer), Ordinary 2 (archive) | co2 for generator/transformer, clean-agent-fm200 for archive |
| Stair | — | none (stairs are drawn as stair areas, not rooms) |
| Shaft / void | — | none |
| Custom | Light | sprinkler |

Label auto-pick: the first DXF `TEXT`/`MTEXT` whose insertion point is inside the polygon,
matched case-insensitively against aliases (e.g. "PARKING", "CAR PARK", "GARAGE"). No match → Custom.

## 5. Geometry — `project/levelGeometry.ts`

- `$INSUNITS → metres`: 1 in, 2 ft, 4 mm, 5 cm, 6 m; 0/missing → assume mm and flag
  "scale not confirmed" (blocks *Floor finished* until the user confirms or calibrates).
- `calibrate(p1, p2, realLengthM) → metresPerUnit`.
- `polygonAreaM2`, `pointInPolygon`, `polygonsOverlap` (interior overlap; shared edges allowed),
  `labelInside(polygon, entities)`.
- The DXF parser must expose `$INSUNITS`; the DWG path reports the same header value when available.

## 6. Store and workflow — `store/fireProjectStore.ts`

Actions: `newProject`, `addLevel`, `removeLevel`, `updateLevel`, `makeTypical(ownerId, coveredIds)`, `removeFromTypical(levelId)` (level returns to an empty draft),

`importDrawing(levelId, file)`, `calibrate`, `addRoom`, `updateRoom`, `removeRoom`,
`addStairArea`, `updateStairArea`, `removeStairArea`, `addSystem(levelId|'pumpRoom', system)`,
`removeSystem`, `setFloorFinished(levelId, boolean)`, `setProjectFinished(boolean)`,
`saveProject`, `openProject`.

**`validateLevelForFinish(level)`** returns messages; finish is refused while any exist:
drawing loaded; scale confirmed; ≥ 1 room; no overlapping rooms; every room has a type; every
room whose protection is not `none` is assigned to a system of a matching kind on the level.

**Finish transitions**

| From | Action | To | Side effects |
|---|---|---|---|
| draft / stale | tick *Floor finished*, valid | finished | lock edits; call `onFloorFinished(level)` hook once (no-op now) |
| finished | untick (after confirm) | stale | `generated.stale = true`; if project finished → project `stale` |
| any | edit action on finished level | — | rejected (store returns an error; UI disables tools) |
| open / stale | tick *Project finished* | finished | allowed only if every owner level finished and ≥ 1 stair area in project; call `onProjectFinished` hook once |
| finished | untick | stale | `generated.stale = true` |

Hooks are registered functions (`registerFloorFinishedHook`, `registerProjectFinishedHook`) so
sub-projects 3 and 4 plug in without changing the store.

## 7. Adapter — `project/treeToFireInput.ts`

`treeToFireInput(project): FireDesignInput` merges `project.settings` over `DEFAULT_FIRE_INPUT` and derives:

- `building.floors` — one `FloorLevel` per level (covered levels included), `sprinklered` if any
  room on the resolved level has sprinkler protection, `hoseConnection` if the project has a
  standpipe system, usage = most frequent room-type label.
- `hazard` — the most demanding hazard among sprinkler-protected rooms.
- `standpipe.locations` — one per distinct stair tag across levels (`servesRoof` if any).
- `standpipeClass`, `standpipeCount` from the standpipe systems / stair tags.
- `extinguishers.zones` — one zone per room on levels that carry an extinguisher system
  (bounding-box length/width, hazard mapped light/ordinary/extra).
- `buildingSprinklered` from `building.sprinklered`.

The existing form-driven path remains reachable for the Learning tab's worked example.

## 8. UI

- **Left — project tree** (`fire/project/ProjectTree.tsx`): Project, Pump Room, Levels (sorted),
  systems under each. "+" / context menu: Add level, Make typical for levels…, Add system ▸
  (Sprinkler wet/dry/preaction/deluge, Standpipe, Extinguishers, FM-200, CO2), Rename, Delete.
  Status glyphs: draft ○, finished ✓, stale ⚠. Covered levels show "Typical of <owner>".
- **Centre**: Project node → settings form (info, building, codes, water supply, pump/tank
  preferences); Level node → `FireLevelCanvas` with toolbar Import DXF/DWG · Calibrate · Draw
  room · Draw stair area · Select/edit vertices · Pan/zoom · Layers, and the *Floor finished*
  checkbox with validation messages; Pump Room node → placeholder (sub-project 2).
  Existing result tabs sit above the centre pane and compute from `treeToFireInput()`.
- **Right — properties** for the selected room / stair area / level / system, with override toggles.
- **Header**: Save / Open (Ctrl+S / Ctrl+O) through the existing Electron dialog IPC.
- `FireLevelCanvas` uses react-konva, the existing `dxfParser`/`dwgParser`, and `geometry.ts`;
  rooms filled by hazard colour, stair areas hatched, labels show name · type · m².

## 9. Project file

`.mepfire` = UTF-8 JSON of `FireProject` (`schemaVersion: 1`). Open rejects: non-JSON, missing
`schemaVersion`, newer schema, missing `levels` — with a plain message. Covered levels and
statuses round-trip exactly.

## 10. Testing

Assert-script tests run with `npx tsx`, in `src/renderer/src/engine/__tests__/`:

1. `fireProjectModel.test.ts` — level ordering, typical sharing/read-only, systems of every kind,
   room-type defaults/overrides, label auto-pick.
2. `fireLevelGeometry.test.ts` — INSUNITS mapping, calibration, area, overlap, label-inside.
3. `fireFinishWorkflow.test.ts` — validation messages, lock, untick → stale, project cascade,
   hooks fire once, project-finished gating.
4. `fireTreeAdapter.test.ts` — 3-level fixture with a typical range → floors, elevations, standpipe
   locations, hazard, extinguisher zones; `designFireProtectionSystem` runs with no failing checks.
5. `fireProjectFile.test.ts` — round-trip, schema/corruption rejection.

Existing tests and `npm run typecheck` stay green. The app is launched and screenshotted through
the workflow (import → calibrate → rooms → stairs → finish floor → finish project → save/open).

## 11. Risks

- Large DWG files inline in the project file → store parsed entities only (not the raw file).
- `$INSUNITS` missing in many architect DXFs → explicit "scale not confirmed" gate.
- The HVAC `DxfEntity` type is defined in `projectStore.ts`; import the type only, do not couple
  the fire store to HVAC state.
