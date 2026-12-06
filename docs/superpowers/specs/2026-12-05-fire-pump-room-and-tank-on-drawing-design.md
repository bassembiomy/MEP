# Fire Fighting — Pump Room & Tank on the User's Drawing (Sub-project 2 of 6)

**Status:** Design approved in conversation · **Date:** 2026-12-05
**Depends on:** sub-project 1 (`2026-12-05-fire-project-tree-and-level-drawings-design.md`)
**Plan:** `docs/superpowers/plans/2026-12-05-fire-pump-room-and-tank-on-drawing.md`

## 1. Goal

The user marks the **pump room area** and the **tank area** on a level's imported drawing. The app:
- sizes the tank to that footprint (NFPA 22) and auto-picks its type;
- fits the NFPA 20 pump room layout inside the drawn room;
- routes the suction from the tank to the pumps;
- adds the NFPA-required pump-room protection;
- draws everything on the level and in the existing FP pump-room and tank sheets, at the user's dimensions.

When something does not fit, the app reports it as a failing check with the minimum size and draws that minimum outline dashed. The design is never silently enlarged.

## 2. Decisions taken

| Question | Decision |
|---|---|
| Standing rule | **Follow NFPA always.** Where NFPA decides, the app decides; the user is asked only where NFPA leaves a choice open. |
| Pump-room protection | Automatic **wet** sprinklers (NFPA 20 §4.14.x / NFPA 13; the room is heated ≥ 40 °F per NFPA 20 §4.14.2). Added automatically under the Pump Room node. Deluge only where NFPA requires it for a specific hazard, never by default. |
| Drawn room too small | Failing check naming the governing clearance, plus the minimum L × W; the minimum outline is drawn dashed. |
| Tank type | Auto-pick with a reason, overridable (rules in §5). |
| Architecture | "Fit into a given footprint" mode added to the existing designers. Without a footprint (form mode, learning example) the results are unchanged. |

## 3. User workflow

- New canvas tools on any owner level: **Pump room** and **Tank**.
  - Each draws a rectangle that may be rotated: click 1 = a corner, click 2 = along one wall (sets the angle and length), click 3 = the opposite side (sets the width).
  - Dimensions show on the drawing and can be edited in Properties (length, width, angle).
  - One pump room and one tank per project. Drawing again replaces the previous one, after a confirm.
- **Pump room** Properties:
  - clear height (default: level floor-to-floor − 0.5 m)
  - tank wall: auto = the room edge nearest the tank, else edge 4 (left); or edge 1–4
  - door side: auto / mirror
- **Tank** Properties:
  - available height (default: level floor-to-floor − 0.3 m)
  - placement: auto from the level (elevation < 0 → below grade; roof level → roof; else ground) or a manual choice
  - floor offset from the level FFL (m, default 0; negative for a sunken tank)
  - compartments 1 / 2 (default 2, NFPA 22 maintenance)
  - material override
- Placing, changing or removing the pump room or tank is refused while the project is finished, or on a covered (typical) level.

## 4. Engine — fit mode (additions to `fpTypes.ts`, all optional)

`FireDesignInput`:
- `givenPumpRoom?: { lengthMm; widthMm; clearHeightMm }`
  - `lengthMm` is perpendicular to the tank wall; `widthMm` is along it.
- `givenTank?: { footprintLengthM; footprintWidthM; availableHeightM; material: TankMaterial | 'auto' }`
  - The drawn space; `material: 'auto'` runs the auto-pick, otherwise it is the user's override. RC: the outer face of the walls. Sectional tanks: the room around them.
- `tankFloorAbovePumpRoomFloorM?: number`
  - When given, `tankFloorToPumpCLm` = this − `pumpCenterlineHeightM(rated)`, where rated is the NFPA 20 capacity selected from the demand flow.
- `suctionExtra?: { lengthFt; elbows90 }` — added to the suction friction length.

**Pump room fit:**
- The minimum layout is computed exactly as today, giving `Lmin`, `Wmin`, `Hmin`.
- With `givenPumpRoom`, the layout uses `L = max(given, Lmin)` and `W = max(given, Wmin)`. Controllers stay on the east wall at the new L, doors and louvers move with it, and the extra width is added north of the pump rows.
- `PumpRoomLayout.fit = { given: boolean; fits: boolean; minLengthMm; minWidthMm; minClearHeightMm; governing: string[] }`.
- A new check `room-fit` ("Pump room fits the drawn area", NFPA 20 §4.14.1 / NFPA 70 §110.26) fails when any given dimension is below its minimum.
  - Its detail lists each short dimension with its governing chain: length = suction run ≥ 10 D (NFPA 20 §4.14.6.3.1) + pump skid + discharge valves + 1.0 m controller working space (NFPA 70 §110.26); width = pump pads + 1.2 m aisles + jockey row (+ fuel row); height = clear height.

**Tank fit:**
- `selectTankMaterial(...)` (§5) runs when `givenTank.material === 'auto'`; it replaces `input.tankMaterial`.
- The usable internal plan:
  - RC: footprint − 2 × wall.
  - Sectional: footprint − 2 × 0.6 m bolting/inspection clearance, floored to the panel module (GRP 1.0 m, steel 1.22 m).
- The effective depth `H = requiredM3 / (internal plan area − (n − 1) × divider × width)`, rounded up to 0.05 m.
- The total internal height needed is `roofSoffit(H)`, plus the floor and roof thickness for RC. It must be ≤ the available height.
- `TankDesign.fit = { given: boolean; fits: boolean; requiredEffectiveDepthM; maxEffectiveDepthM; minFootprintM2; detail }`, plus `TankDesign.materialReason: string`.
- A new check `tank-fit` (NFPA 22 §4.1) fails when `H > maxEffectiveDepthM`. Its detail gives the minimum footprint at the maximum depth.
- The resolved tank depth and material feed the pump selection; the depth is used for the maximum static suction.

## 5. Tank material auto-pick — `selectTankMaterial(placement, footprintL, footprintW, availableH, requiredM3)`

1. `underground` → reinforced concrete. Reason: below grade; RC resists soil and groundwater loads (ACI 350 / NFPA 22 Ch. on concrete tanks).
2. `ground`:
   - Compute the capacity achievable at the maximum height for GRP (max panel height 4.0 m) and bolted steel (4.88 m).
   - Choose GRP if its capacity ≥ required (lighter, no internal coating renewal). Else steel if steel's capacity ≥ required. Else RC (in-situ, uses the full footprint).
   - The reason says which fit.
3. `elevated-roof`: GRP if it fits; else steel; else GRP with the fit failing. Reason: structural weight on the roof.

The reason string always ends "— NFPA 22 permits this tank type; verify with the AHJ".

## 6. Tree model (additions to `fireProjectTypes.ts`)

```ts
interface RectPlacement { origin: { x: number; y: number }; angleRad: number; lengthM: number; widthM: number } // origin in drawing units
PumpRoomNode += { rect: RectPlacement | null; clearHeightM: number | null; tankWall: 'auto' | 0 | 1 | 2 | 3; mirror: boolean }
FireProject  += { tank: TankNode | null }
interface TankNode { levelId: Id; rect: RectPlacement; availableHeightM: number | null; placement: 'auto' | TankPlacement;
                     floorOffsetM: number; compartments: 1 | 2; materialOverride: TankMaterial | null }
// sprinkler FireSystem variant += autoAdded?: boolean
```
- Rect edges: edge 0 runs from the origin along the angle (the length side), edge 1 continues anticlockwise, and so on.
- Files saved by sub-project 1 open unchanged: missing fields are filled with defaults.
- `setPumpRoom` adds a wet sprinkler system `"Pump room sprinklers"` with `autoAdded: true` to `pumpRoom.systems` when no sprinkler system exists there. `removePumpRoom` removes the `autoAdded` systems.

## 7. Adapter & geometry (`treeToFireInput`, new `project/pumpRoomPlacement.ts`)

- `resolveTankWall(project) → 0..3`: the room edge whose midpoint is nearest the tank-rect centre; with no tank, edge 3. `tankWall` overrides it.
- `pumpRoomFrame(project)` gives the room-local frame (origin at the tank-wall/door corner, x away from the tank wall, y along it, mirrored if requested) and its transform to drawing coordinates.
  - `givenPumpRoom.lengthMm` = the rect dimension perpendicular to the tank wall.
- `suctionRoute(project)`:
  - **Adjacent:** the tank edge is parallel to and within 0.6 m of the room's tank wall, with ≥ 1.0 m overlap along it, on the same level. The suction goes straight through the shared wall: `extra = 0`.
  - **Otherwise:** an L-shaped route in the room frame from the tank's nearest edge midpoint to the tank-wall midpoint. `extra` = the Manhattan length + |Δelevation|; elbows = 2, plus 2 when the levels differ.
  - Returns `{ adjacent, points (drawing units, room level), lengthM, elbows90 }`.
- The adapter sets:
  - `givenPumpRoom`, `givenTank`
  - `tankPlacement`, the material override, `twoCompartments`
  - `tankFloorAbovePumpRoomFloorM` = (tank level elevation + floor offset) − pump-room level elevation
  - `suctionExtra`
  - `building.pumpRoomFloorElevationM` = the pump-room level elevation (unless set explicitly in building info)

## 8. Drawing output

- `pumpRoomOverlay(project, result): OverlayPrimitive[]` (pure, in drawing units), drawn by `FireLevelCanvas` on the pump-room level and the tank level:
  - room outline and dimension strings
  - equipment and pads, pipes by service colour (suction, discharge, test, relief/circulation, drain, sensing), valves with tags
  - trench and sump
  - door and louvers
  - tank outline with compartments, sump pits, manholes, ladders, and the fill / overflow / vent / drain / test-return connections
  - the suction route
  - dashed minimum outlines when the room or tank does not fit
- `OverlayPrimitive` = `{ kind: 'line' | 'polyline' | 'polygon' | 'circle' | 'text'; points?; center?; radius?; text?; layer: 'FP-ROOM' | 'FP-EQUIP' | 'FP-PIPE-SUCTION' | 'FP-PIPE-DISCHARGE' | 'FP-PIPE-TEST' | 'FP-PIPE-DRAIN' | 'FP-PIPE-SENSING' | 'FP-VALVE' | 'FP-TANK' | 'FP-DIM' | 'FP-MIN'; dashed?: boolean }`.
- The existing FP sheets (pump room plan, sections, details, tank) use the given dimensions automatically, because the engine result carries them.

## 9. Testing

1. `firePumpRoomFit.test.ts`
   - The default demand in a room at least the minimum size → fits.
   - A 6 × 4 m room → `room-fit` fails, the minimum equals the no-footprint size, and `governing` names the length/width chains.
   - A larger given room → controllers sit at the given L.
   - All equipment stays inside L × W.
   - Without a footprint, the layout is identical to today's.
2. `fireTankFit.test.ts`
   - Auto-pick for each placement and override.
   - Depth = volume / usable area. Too shallow → `tank-fit` fails with the minimum footprint.
   - The derived depth feeds the pump maximum static suction.
   - Without a footprint, the result is identical to today's.
3. `fireSuctionRoute.test.ts`
   - Adjacent → extra 0. Remote → the L length is added to the suction friction and the suction check changes.
   - A tank floor below the pump centreline → the flooded-suction check fails and recommends a vertical turbine.
   - Levels that differ add the elevation to the route and 2 elbows.
4. `fireTreePumpRoom.test.ts`
   - Place, update and remove; the auto sprinkler system is added and removed.
   - Guards: finished project, covered level.
   - Adapter fields; tank-wall auto choice; rotated rect gives the same dimensions.
   - A sub-project-1 file opens with defaults; round-trip.
   - The overlay primitives lie inside the room rect (rotated 30°); a dashed minimum outline appears only when the room does not fit.
5. Every existing fire test still passes unchanged.

Followed by an end-to-end UI run on the reference building: a pump room and an adjacent tank on B1, the overlay visible, the Pump Room / Tank tabs and sheets at the drawn dimensions, then a too-small room.
