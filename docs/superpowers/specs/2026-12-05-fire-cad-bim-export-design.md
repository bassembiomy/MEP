# Sub-project 6: layered DXF / DWG export of the levels and IFC for Revit

Date: 2026-12-05. Depends on sub-projects 1–5.

## Goal

Hand the design to the architect and the other MEP trades:

- **Per-level model DXF.** Each level's fire layers sit in the architect's own coordinates and units, so the file overlays the architectural plan 1:1. It is used as an AutoCAD XREF, or with Revit "Link CAD" origin-to-origin.
- **IFC4 model.** Imported or linked into Revit, ArchiCAD or Navisworks as 3D elements: storeys, pipes, sprinklers, standpipes, hose valves, agent nozzles and cylinders, and the pump room equipment and tank. Revit cannot be written natively: a DWG links as a drawing, an IFC as elements.
- **One export package** (.zip): the sheet set DXF (existing), one model DXF per level, the IFC model and a README.

The existing sheet DXF and the DWG conversion (`writeDxf`, `exportDwgFromApp`) stay as they are. DWG for a level reuses the same converter.

## Per-level model DXF (`export/levelModelDxf.ts`)

`levelModelDrawing(p, levelId, opts: { background: boolean; fireResult?: FireDesignResult | null }): Drawing`

- **Coordinates:** the level's drawing units, unchanged (no scaling, no shift). A covered (typical) level uses its owner's drawing and content. The title says `<level> (typical of <owner>)`.
- **Background** (when `opts.background`): every architectural entity of the level drawing, on layer `A-BKGD-<original layer>` (cleaned to the R12 name rules, colour 8 grey). The user can freeze it, or export without it to XREF onto their own file.
- **Fire content** (always), on the overlay layer names already fixed in sub-projects 2–5:
  - `FP-ROOM`: rooms and stair areas as closed polylines, plus a name / type / protection text at the room's label point (the room polygon centroid);
  - `floorPipingOverlay`, `riserPlanOverlay` and `agentOverlay` of the level;
  - `pumpRoomOverlay(p, fireResult)` filtered to the level, when a result is given.
- **Primitive mapping:**
  - `line` / `polyline` → polyline (open);
  - `polygon` → closed polyline;
  - `circle` → circle;
  - `text` → text, with height = `height`, or 0.25 m in drawing units when absent;
  - `dashed` → linetype DASHED.
- **Layers:** a `LayerDef` for every layer used. ACI colours:

  | Layer | Colour |
  |---|---|
  | FP-SPKR | 1 |
  | FP-PIPE-MAIN | 1 |
  | FP-PIPE-BRANCH | 1 |
  | FP-STANDPIPE | 5 |
  | FP-AGENT | 6 |
  | FP-ROOM | 3 |
  | FP-PIPE-DRAIN | 4 |
  | FP-EQUIP | 2 |
  | other FP-* | 7 |
  | A-BKGD-* | 8 |

- **Sheets:** `sheets: []` (model space only).
- **Linetype scale:** `writeDxf(drawing, { ltScale })`, with `ltScale = 0.001 / metresPerUnit`. The linetype patterns are in mm, so a metre drawing gets 0.001. Without the option, the output is unchanged.

## IFC4 (`export/ifcWriter.ts`)

`writeIfc(p, fireResult | null, opts?: { timestamp?: string }): string`

The output is an ISO-10303-21 file with `FILE_SCHEMA(('IFC4'))` and the view definition `ReferenceView_V1.2`.

- **Identity:**
  - Every rooted entity's GlobalId is a deterministic 22-character IFC base64 string, built from a hash of a stable key (project id + element id). Re-exports keep the ids, so a Revit link updates in place.
  - Two calls with the same project and timestamp give identical text.
- **Spatial structure:**
  - IfcProject (name, number), SI units (metre, m², m³, radian), one 3D 'Model' context with a 'Body' subcontext;
  - IfcSite → IfcBuilding → one IfcBuildingStorey per level (Elevation = elevationM; ObjectPlacement z = elevationM);
  - IfcRelAggregates for the hierarchy.
- **Coordinates:** x, y in metres = drawing units × the owner level's metresPerUnit. They are relative to the drawing origin, which levels are assumed to share, as in architectural practice. z is relative to the storey.
- **Elements**, each with a placement and a 'Body' IfcShapeRepresentation:
  - **Floor piping** (fresh `generated.floorPiping` of the owner, repeated on each covered level): each `PipeSegment` becomes an IfcPipeSegment (`.RIGIDSEGMENT.`).
    - The placement is at the `from` node (x, y, elevM).
    - The body is an IfcExtrudedAreaSolid of an IfcCircleProfileDef, with radius = outside diameter / 2, extruded along the 3D direction to the `to` node, depth = 3D length.
    - Each head node becomes an IfcFireSuppressionTerminal (`.SPRINKLER.`): a cylinder r 0.03 m, h 0.06 m.
  - **Standpipes** (fresh riser): for each `StandpipeStack`, one vertical IfcPipeSegment per pair of consecutive outlet levels, at the stair's riser point.
    - The riser point is the level's `riser` point when its stair has that tag; otherwise the centroid of the owner's stair area with that tag.
    - The size is the stack size.
    - Each outlet becomes an IfcFireSuppressionTerminal `.USERDEFINED.`, ObjectType `HoseValve`, at storey z + 1.2 m (NFPA 14 §7.3.1.1: 0.9–1.5 m).
  - **Agents** (fresh `generated.agents`):
    - nozzles → IfcFireSuppressionTerminal `.USERDEFINED.` (`CleanAgentNozzle` or `CO2Nozzle`) at elevM;
    - cylinders → IfcTank `.PRESSUREVESSEL.`, boxes 0.4 × 0.4 × 1.5 m per cylinder in a row;
    - pipes → IfcPipeSegment at the top tier's elevation.
  - **Pump room** (when the result is given and the pump room is placed): equipment rectangles are mapped from room millimetres to level coordinates with the same transform as `pumpRoomOverlay`:
    - fire, jockey and booster pumps → IfcPump (`.ENDSUCTION.` for end suction, `.SPLITCASE.` for split case, otherwise `.USERDEFINED.`), as boxes 1.0 m high;
    - controllers → IfcUnitaryControlElement `.CONTROLPANEL.`, 1.8 m high;
    - the tank → IfcTank `.STORAGE.`, from the tank rectangle, with height = the tank's height.
- **Properties:**
  - Pset `MEP_FireProtection` on every element: Tag, NominalDiameterIn (pipes), Schedule, SystemName, Level, plus pump / tank ratings where present.
  - Pset `Pset_PipeSegmentTypeCommon` on pipes, with NominalDiameter in metres.
- **System:**
  - one IfcDistributionSystem 'Fire protection' (`.FIREPROTECTION.`), with IfcRelAssignsToGroup over every distribution element;
  - IfcRelContainedInSpatialStructure per storey.
- **Outside diameters:** the ASME B36.10 OD table already used by the pump room (`outsideDiameterMm`).

## Export package (`export/zipWriter.ts`, `export/exportPackage.ts`)

- `makeZip(files: { name: string; data: string | Uint8Array }[]): Uint8Array`: a stored (uncompressed) ZIP with CRC-32, UTF-8 names and a central directory. No dependency: it runs in the renderer and in the browser.
- `buildExportPackage(p, fireResult, extras): { name: string; data: string }[]`:
  - `sheets/<number>_FIRE_SHEETS.dxf`: the existing `generateFireDrawings` set;
  - `levels/<NN>_<level name>.dxf`: one per level, with background, NN = index in ascending elevation;
  - `model/<project number>.ifc`;
  - `README.txt`: files, units, the shared-origin note, and how to XREF in AutoCAD and to Link CAD (origin to origin) or Link IFC in Revit.
  - Names are cleaned to `[A-Za-z0-9_.-]`.

## UI

- **Drawings tab:** a button **Export package (.zip)** (`export-package`).
- **Level toolbar:**
  - **Export level DXF** (`export-level-dxf`), with a "with background" checkbox (`export-level-bg`, default on);
  - **Export level DWG** through the existing converter.
- **Project tab:** **Export IFC** (`export-ifc`).

## Out of scope

- IFC fittings (elbows and tees as separate objects).
- Hangers.
- Revit families.
- DWG inside the zip: the DWG converter runs one file at a time in the desktop app.
