# Sub-project 7: NFPA routing around obstacles, zone control valve hookups and the feed main

Date: 2026-12-05. Requested by the user: the sprinkler and standpipe feeds, and every other route, follow NFPA and the most common distribution, avoid obstacles, and add the zone control valves and every hookup a professional drawing needs.

**User's choices:**
- Obstacles: automatic, plus DXF layers the user picks, plus hand-drawn no-go areas.
- Layout: a tree, with the mains in the corridors.
- The full feed: pump room → risers, with the FDC and its hookups.

## 1. Obstacles (`routing/obstacles.ts`)

`levelObstacles(p, levelId): Obstacle[]` returns polygons in the owner level's drawing units:

```ts
interface Obstacle { id: string; kind: ObstacleKind; polygon: number[]; hard: boolean; reason: string }
type ObstacleKind = 'stair' | 'shaft' | 'lift' | 'electrical' | 'agent-room' | 'layer' | 'no-go';
```

| Source | Kind | Hard | Reason (shown in checks) |
|---|---|---|---|
| Stair areas (the floor valve's own stair is passable for the first leg only) | stair | yes | Exit stair kept clear; only standpipe / FCVA piping inside (NFPA 14 §7.3.2, IBC 1023.5) |
| Rooms of type `shaft` | shaft | yes | Shaft / void |
| Rooms of the new type `lift` (aliases LIFT, ELEVATOR, ELEV, HOISTWAY; protection none) | lift | yes | No piping in the hoistway unless it serves the elevator (ASME A17.1 §2.8.1) |
| Rooms of type `electrical` or `transformer` | electrical | yes | Dedicated electrical space above equipment (NFPA 70 §110.26(E)) |
| Rooms protected by fm200 or co2, and rooms of type `data-center` or `telecom` | agent-room | no (cost × 4) | Water piping kept out of gas-protected and IT rooms where possible |
| Entities of the drawing on `p.routing.obstacleLayers`: polyline with ≥ 4 points whose last point equals the first (±1 unit) → polygon; circle → a 16-gon; line or open polyline → a 0.2 m wide strip | layer | yes | `Obstacle on layer <name>` (columns, cores, structural walls) |
| `level.noGoAreas` | no-go | yes | `No-go area <label>` |

- Every polygon is grown by `p.routing.clearanceM` (default 0.15 m) for the pipe and its hangers.
- **Project model:**
  - new `FireProject.routing: { obstacleLayers: string[]; clearanceM: number }`;
  - new `Level.noGoAreas: { id: Id; polygon: number[]; label: string }[]` (default `[]`; owner levels);
  - `setRoutingSettings(p, patch)`, `addNoGoArea(p, levelId, polygon, label?) → { project, id }` and `removeNoGoArea(p, levelId, id)`. Each of these marks the level's `generated` as stale, the same as a geometry edit.
  - The project file round-trips all of this. Older files open with the defaults.

## 2. Orthogonal router (`routing/orthoRouter.ts`)

- **Grid:** A* on a grid in the level's routing frame. The u axis follows the longest edge of the largest sprinklered room (`roomFrame`), so routes stay parallel to the walls.
  - Cell size is 0.25 m, or 0.5 m when the grid would exceed 120 000 cells.
- **Passable cells:** inside a sprinklered room or a corridor of the level, or inside an unsprinklered room that is not a hard obstacle (cost × 3). Never outside the building, and never in a hard obstacle.
- **Costs per metre:**
  - corridor: 1.0;
  - other sprinklered room: 1.6;
  - soft obstacle: × 4;
  - within 0.3 m of a room edge: + 0.5, so routes keep off the walls and run near the corridor centreline.
- **Penalties:**
  - each crossing of a room boundary (a wall sleeve): + 2.0;
  - each bend: + 1.5 (an elbow).
- **Search:** multi-target (any cell of the existing tree is a goal).
- **Result:** an orthogonal polyline simplified to its corners, in drawing units.

## 3. Floor tree (rewrite of the cross main in `floor/floorNetwork.ts`)

The heads, rooms and rows of heads stay as today. Each row is one branch line.

1. Start the tree at the floor valve FV (the riser point in the stair).
2. Connect the rows in order of distance from FV. Each row's tee point is the head end of the row nearest the existing tree.
   - When the row would put more than 8 heads on one side (NFPA 13 §28.5, light and ordinary), the tee point is the gap between the middle heads instead (centre feed).
   - Route from the tee point to the tree with the router. The path is added to the tree, with a junction node at every bend (fitting `elbow-90`) and at the tie-in (fitting `tee-branch`).
3. **Roles:**
   - `feed`: FV to the first junction;
   - `cross-main`: a segment carrying more than one branch line;
   - `branch`: a segment carrying one row;
   - `drop`: as today.
   - Pipe schedule sizing, hydraulic upsizing and the remote area run unchanged on the new tree (`calculateFloor`, `governingArea`, `autoSize`).
4. A row the router cannot reach stays unconnected. Its heads are listed in the check `floor-route` (fail).
5. `FloorNetwork.spine` is replaced by `mainRoute: number[][]`: the routed polylines of the feed and cross mains, in drawing units, for the drawing.

**New checks on each `FloorSystemPiping`:**
- `floor-route`: pass when every head is connected, with the route length and the share of the cross main inside corridors. Fail lists the unreachable rooms, with "open a path or remove the no-go area".
- `floor-obstacles`: pass. No pipe crosses a hard obstacle. It lists the obstacle kinds avoided and cites NFPA 70 §110.26(E) and ASME A17.1 §2.8.1 when those kinds are present.

## 4. Zone control valve assembly trim (`floor/valveTrim.ts`)

`FloorSystemPiping.trim: TrimComponent[]`. The components sit along the feed leg from the riser point to the stair edge, in this order (NFPA 13-2019 floor control valve assembly):

| # | Kind | Tag | Size | Notes |
|---|---|---|---|---|
| 1 | control-valve | `ZCV-<level>` | feed size | indicating, supervised butterfly or OS&Y (NFPA 13 §16.9.3, §16.9.3.3) |
| 2 | tamper-switch | `TS-<level>` | — | supervisory switch on the ZCV |
| 3 | flow-switch | `FS-<level>` | feed size | vane-type waterflow alarm switch (NFPA 13 §16.11; NFPA 72) |
| 4 | pressure-gauge | `PG-<level>` | ¼" | system-side gauge (NFPA 13 §16.13) |
| 5 | test-drain | `TD-<level>` | Table 16.10.4.2 | combined inspector's test and drain with sight glass and orifice = smallest K on the floor (NFPA 13 §16.14.1.3) |

- Each `TrimComponent` holds `{ tag, kind, sizeIn, x, y, reference }`.
- `<level>` is built word by word from the level name: a word of digits stays whole; any other word gives its first letter in upper case plus its digits. So "Level 1" → `L1`, "Ground Floor" → `GF`, "B1" → `B1`, "Roof" → `R`.
- When the system riser is fresh and the assembly has a PRV, the riser overlay adds `PRV-<level>` (set psi), a ½" relief valve `RV-<level>` and gauges on both sides (already modelled in `FloorValveAssembly.prv`).

## 5. Standpipe offsets

When a standpipe stack's anchor (`standpipeAnchor`) moves more than 0.3 m between two consecutive levels of the stack, the offset is routed on the lower level's ceiling with that level's router, starting and ending inside the stair. It is stored in `StandpipeStack.offsets: { levelId: Id; points: number[] }[]` and drawn on FP-STANDPIPE (NFPA 14 §7.3).

## 6. Feed main and FDC (`routing/feedMain.ts`, part of `generateSystemRiser`)

`SystemRiser.feedMain: FeedMain | null`. It is routed on the pump room level when the pump room is placed. Otherwise it is null, and the riser check `feed-route` is warn: "Place the pump room to route the feed main".

```ts
interface FeedMain {
  levelId: Id;
  sizeIn: number;
  segments: { id: string; role: 'main' | 'zone-main' | 'fdc'; sizeIn: number; points: number[] }[];
  valves: { tag: string; kind: 'riser-isolation' | 'zone-isolation' | 'check' | 'ball-drip' | 'fdc'; sizeIn: number; x: number; y: number }[];
  fdc: { x: number; y: number; inlets: number; sizeIn: number; manual: boolean };
  lengthToFarthestRiserM: number;
  checks: DesignCheck[];
}
```

- **Router:** the level router, with the placed pump room rectangle as passable cells (cost 1.0) and the tank as a hard obstacle.
- **Start:** the pump room system outlet (`result.room.systemOutlet`, mapped with `pumpRoomFrame`).
  - The zone-1 tree reaches the base anchor of every standpipe stack on that level.
  - Each booster zone outlet (`room.zoneOutlets`) gets its own `zone-main` to its express riser position: the stack anchor + 0.35 m × zone index along u, as drawn by the riser overlay.
- **Size:** `main` = the largest standpipe riser size, and at least 4" (NFPA 14 §7.6, combined systems 6"). `zone-main` = that booster's `zoneMainSizeIn`. `fdc` = the FDC pipe size (`fdcFor`).
- **Valves:**
  - one `riser-isolation` valve at the base of each standpipe riser: listed indicating, supervised (NFPA 14 §6.3.5.1);
  - one `zone-isolation` valve on each zone main.
- **FDC:**
  - `p.fdc: { levelId; x; y; manual } | null`, set with `setFdc(p, levelId, pt)`. The default is automatic: the point on the outline of the level's rooms and the pump room nearest the pump room outlet.
  - The FDC line is routed from the FDC point to the zone-1 tree.
  - On it, from the FDC: an automatic drip (`ball-drip`), then a `check` valve. There is no shutoff valve between the FDC and the system (NFPA 14 §6.4, NFPA 13 §16.12.5).
- **Checks (`feed-*` and `fdc-*`):**
  - `feed-route`: pass, or fail with the unreachable risers;
  - `feed-riser-valves`: pass;
  - `fdc-hookup`: pass. It lists the check valve, the drip, no shutoff, 18–48 in above grade, signage "STANDPIPE AND AUTOSPKR" and the hydrant within 100 ft (NFPA 14 §6.4, IFC 912);
  - `feed-friction`: Hazen-Williams friction from the pump outlet to the farthest riser base at the system demand flow (C 120), against the pressure margin (rated net + suction at 100 % − demand). Pass when friction ≤ margin, otherwise warn: "upsize the feed main".

## 7. Drawing

- **Level plans and overlays** (`feedMainOverlay(p, levelId)` in `routing/feedMainOverlay.ts` draws the feed main, the FDC and their valves, while the riser is fresh; `floorPipingOverlay` draws the trim; the canvas, the plan sheets and the model DXF include both):
  - floor routes as today, plus trim symbols and tags on `FP-VALVE`;
  - the feed main on the new layer `FP-FEED` (colour 1, continuous) with size tags;
  - FDC symbol and text `FDC 2 x 2½" (4")`;
  - riser isolation valves and the drip / check on `FP-VALVE`;
  - obstacles (hatched outline) on the new layer `FP-OBST`, colour 8, off by default in the level canvas and drawn on the model DXF.
- **New sheet FP-202 "ZONE CONTROL VALVE ASSEMBLY & FDC - TYPICAL DETAILS"** (NTS, drawn when the riser is fresh):
  - a typical floor control valve assembly elevation with the trim in order: ZCV with tamper switch, flow switch, gauge, test and drain with sight glass and orifice, PRV / relief variant;
  - the FDC hookup: FDC, ball drip, check valve, the main, the riser isolation valve;
  - a trim schedule per level, with tags and sizes.

## 8. UI

- **Project tab:** an "Obstacle layers" checklist of every layer found in the level drawings (`routing-layer-<name>`) and a clearance input (`routing-clearance`).
- **Level toolbar:** "No-go area" polygon tool (`tool-nogo`), drawn like a room. Delete it from its properties.
- **Ground or pump-room level:** an "FDC" point tool (`tool-fdc`).
- **Layer toggles:** FP-OBST and FP-FEED.
- **System Check tab:** shows the feed main checks.

## Out of scope

- Beams and ceiling soffits in 3D (routing is 2D below the ceiling).
- Hanger layout.
- Gridded and looped systems.
- Seismic bracing.
