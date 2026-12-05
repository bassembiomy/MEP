# Sub-project 8: shop-drawing symbols as AutoCAD blocks, AutoCAD 2000 DXF

Date: 2026-12-05. Requested by the user: every hookup drawn with its real engineering symbol, in its right place and connection, as on a professional shop drawing.

**User's choices:**
- Symbols: NFPA 170 plus the common US MEP piping legend.
- Detail level: full shop drawing. That is split in two: this sub-project covers the symbols, placement and the AutoCAD output; sub-project 9 covers the fabrication data (fittings at every joint, cut lengths, elevations, hangers, bill of materials).
- AutoCAD: blocks with attributes, true lineweights, paper-space layouts.
- Scope: every fire sheet and the level overlays.
- **Valves:** OS&Y gate valves instead of butterfly valves everywhere (zone control valves, riser isolation, pump room discharge and test header). The butterfly valve is removed from the design and from the symbol library.
- **PRVs are the last option:** a pressure-reducing valve appears only when the pressure strategy reaches step 3, after a single zone and series booster zones both fail (NFPA 14 §7.2.3, §7.9). The only exception is a hose outlet PRV that NFPA 14 §7.2.1 itself requires.

## 1. Symbol library (`drawing/symbolLibrary.ts`)

```ts
interface SymbolDef {
  name: string;               // AutoCAD block name, e.g. 'FP-VLV-OSY-TS'
  category: 'head' | 'valve' | 'device' | 'fitting' | 'equipment' | 'annotation';
  label: string;              // legend text, e.g. 'BUTTERFLY VALVE, INDICATING, WITH TAMPER SWITCH'
  reference: string;          // e.g. 'NFPA 170 §5.2 / NFPA 13 §16.9.3'
  geometry: DrawEntity[];     // unit block: 1 unit = 1 paper mm; the x axis runs along the pipe (flow →)
  ports: { x: number; y: number; dirDeg: number }[]; // pipe connection points (in-line items: [-L/2, 0] and [L/2, 0])
  attributes: { tag: string; prompt: string; x: number; y: number; height: number; visible: boolean }[];
}
```

- **Origin and ports:** the insertion point is on the pipe centreline. In-line items have two ports on the x axis, so the pipe is broken at the ports and never drawn through the body.
- **Plotted size:** plan symbols are about 4–6 mm long on paper. They are inserted at `scale = sheet scale`, so they plot at the same size at 1:50 or 1:100. Schematic and detail sheets keep today's sizing, derived from the pipe outside diameter.
- **Attributes on every block:** `TAG`, `SIZE`, `MODEL`, `REMARKS`.
  - Heads add `K`, `TEMP` and `ORIENT`.
  - Only `TAG` is visible on plans. `SIZE` is also visible on valves.
- **Blocks (about 45):**
  - **Heads (NFPA 170 style):** `FP-SPK-PENDENT`, `FP-SPK-UPRIGHT`, `FP-SPK-SIDEWALL`, `FP-SPK-CONCEALED`, `FP-SPK-DRYPENDENT`, `FP-SPK-OPEN`.
  - **Valves:**
    - `FP-VLV-OSY` (OS&Y gate);
    - `FP-VLV-OSY-TS` (OS&Y gate with a supervisory tamper switch on the yoke: the zone control valve);
    - `FP-VLV-CHK` (swing check);
    - `FP-VLV-ALM` (alarm check, with retard chamber);
    - `FP-VLV-PRV` (pressure reducing);
    - `FP-VLV-RLF` (relief);
    - `FP-VLV-BALL`;
    - `FP-VLV-GLOBE`;
    - `FP-VLV-ANGLE`;
    - `FP-VLV-HOSE25` (2½" hose valve);
    - `FP-VLV-HOSE15` (1½" with reducer and cap);
    - `FP-VLV-ITD` (inspector's test and drain, with sight glass and orifice);
    - `FP-VLV-BALLDRIP`.
  - **Devices:**
    - `FP-DEV-FS` (vane flow switch);
    - `FP-DEV-TS` (tamper switch, for valves without a built-in switch);
    - `FP-DEV-PS` (pressure switch);
    - `FP-DEV-PG` (gauge with ¼" gauge valve);
    - `FP-DEV-FM` (flow meter);
    - `FP-DEV-STR` (Y strainer);
    - `FP-DEV-FLEX` (flexible coupling);
    - `FP-DEV-FDC-WALL` and `FP-DEV-FDC-FREE` (Siamese, inlets shown);
    - `FP-DEV-FHC` (fire hose cabinet);
    - `FP-DEV-BELL` (water motor gong / electric bell).
  - **Fittings and line symbols:**
    - `FP-FIT-RED-CON` and `FP-FIT-RED-ECC` (reducers);
    - `FP-FIT-CAP`;
    - `FP-FIT-UNION`;
    - `FP-FIT-FLANGE`;
    - `FP-RISER-UP`, `FP-RISER-DN`, `FP-RISER-THRU` (riser symbols on plans);
    - `FP-PIPE-BREAK`.

    The elbows, tees and couplings at every joint are sub-project 9.
  - **Equipment:**
    - `FP-EQ-PUMP-ES` (end suction), `FP-EQ-PUMP-SC` (split case), `FP-EQ-PUMP-VT` (vertical turbine) and `FP-EQ-JOCKEY`, in schematic form;
    - `FP-EQ-CTRL` (controller);
    - `FP-EQ-AGENT-NOZ` and `FP-EQ-AGENT-CYL`;
    - `FP-EQ-EXT` (extinguisher).

    Plan rectangles of the pumps, tank and pump room stay as drawn geometry, because they are sized to the real equipment.
  - **Annotation:** `FP-TAG` (tag bubble), `FP-LEVEL` (level marker), `FP-SECTION` (section mark), `FP-NORTH`.
- The existing functions in `symbols.ts` (`gateValve`, `checkValve`, …; `butterflyValve` is removed) keep their signatures but emit an insert of the matching block. Every existing caller therefore produces blocks without changes.

## 2. Drawing model

- **`DrawEntity`:** a new kind:

  ```ts
  { kind: 'insert'; layer: string; block: string; x: number; y: number; rotationDeg: number; scale: number; attrs: Record<string, string> }
  ```

- **`Drawing.blocks`:** a new field holding the `SymbolDef` of every block the drawing uses.
- **Builder:** a new method `DrawingBuilder.insert(block, x, y, rotationDeg, attrs, scale?)`. The default scale is the sheet scale.
- **`expandInsert(e, def)`:** turns an insert into plain entities, used by:
  - the SVG preview;
  - `entitiesBBox`;
  - the label placer, for collision boxes;
  - `subsetDrawing`.

  What the app shows is what AutoCAD shows.
- **`OverlayPrimitive`:** a new kind `'symbol'`, with `{ center, rotationDeg, block, attrs, sizeM }`, in level drawing units.
  - The level canvas (Konva) draws its expanded geometry.
  - The sprinkler plan sheets and the level model DXF turn it into an `insert`.

## 3. Placement and connection rules

**Shared rule: in-line items.**
- Every valve or device that sits on a pipe is placed at its modelled point, rotated to the direction of that segment.
- The pipe is broken between the item's two ports.
- When several items share a leg, they are spaced along it in their modelled order, with at least 1.5 × the symbol length between them, and never past the leg's end.
- A symbol that can't fit is a test failure, not a silent overlap.

**Floor plans** (`floorPipingOverlay`, sprinkler plan sheets FP-11x):
- **Heads:** each head gets the block for its orientation (pendent, upright, dry pendent, open, sidewall), with `TAG`, `K`, `TEMP` and `ORIENT`.
- **Floor valve:** `FP-RISER-THRU` (or `-UP` at the top) at the riser point in the stair, with the stack tag.
- **Zone control valve assembly**, along the feed leg from the riser, in the order of the trim:
  1. `FP-VLV-OSY-TS` (ZCV + TS in one block, `TAG ZCV-L1`, `SIZE`);
  2. `FP-DEV-FS` (`FS-L1`);
  3. `FP-DEV-PG` on a short side stub (`PG-L1`);
  4. `FP-VLV-ITD` on a side branch, with a drain line to `FP-RISER-DN` marked "TO DRAIN RISER" (`TD-L1`, size per NFPA 13 Table 16.10.4.2).
- **PRV variant (last option only):** when the riser strategy is `prv` and the floor has a PRV, the assembly instead reads gauge, then `FP-VLV-PRV`, then gauge, then the ZCV, with `FP-VLV-RLF` on a side branch to drain.
- **Standpipe:** at the stair, `FP-RISER-THRU` / `-UP` / `-DN` according to the stack, plus `FP-VLV-HOSE25` at the landing, rotated to face out of the stair. Offsets between floors are drawn with riser up and riser down symbols at their ends.
- **Agents:** nozzles `FP-EQ-AGENT-NOZ`, cylinders `FP-EQ-AGENT-CYL`.
- **Extinguishers:** `FP-EQ-EXT`.

**Feed main and FDC** (`feedMainOverlay`, plan sheets, level DXF):
- **Riser isolation:** an `FP-VLV-OSY` at the base of every standpipe, on the riser side of the tie-in.
- **Zone mains:** an `FP-VLV-OSY` on each zone main.
- **FDC line:**
  - `FP-DEV-FDC-WALL` at the FDC point, on the outer wall, facing out, with `TAG FDC`, `SIZE` and the inlet count;
  - then `FP-VLV-BALLDRIP` at the low point next to the FDC;
  - then `FP-VLV-CHK`, its arrow pointing towards the system;
  - no valve between the FDC and the check valve (NFPA 14 §6.4).
- **Pump room outlet:** `FP-RISER-UP` where the main leaves the pump room.

**System riser diagram FP-201:** a symbol schematic replaces the text trim rows.
- **Per standpipe stack:**
  - an `FP-VLV-OSY` riser isolation valve at the base;
  - an `FP-VLV-CHK` on the FDC branch;
  - `FP-DEV-FDC-WALL` with `FP-VLV-BALLDRIP`.
- **Per floor:**
  - `FP-VLV-HOSE25`;
  - the floor control valve assembly drawn in elevation: OSY-TS, FS, PG, ITD with the drain to the drain riser, and the PRV and relief variant where present;
  - the floor tag and elevation with `FP-LEVEL`.
- **Booster zones:** booster sets and express risers as today, with symbols.
- **Drain riser:** drawn alongside, with an indirect waste at the bottom.

**Pump room plans, schematic, standpipe and detail sheets** (FP-101…FP-107, FP-202, FP-3xx):
- All valves and devices become inserts through the `symbols.ts` functions.
- **Pump room:** the discharge and test valves become OS&Y gate valves. The valve kind `'butterfly'` is replaced by `'gate'` in `pumpRoomDesigner` and the equivalent lengths. Valve lengths come from the OS&Y face-to-face dimension, so the room is re-laid out with them.
- Pumps on the schematic become `FP-EQ-PUMP-*`; controllers become `FP-EQ-CTRL`.

## 4. Legend sheet FP-001

The new first sheet is **"FP-001 LEGEND, SYMBOLS, ABBREVIATIONS & GENERAL NOTES"**. It holds:
- every block used in the set, drawn as an insert with its label and reference, grouped by category;
- the line types and layers, with their lineweights;
- the abbreviations (ZCV, TS, FS, PG, TD, ITD, FDC, OS&Y, PRV, CV, BD, FHV, CL, FFL, TYP, NTS, …);
- the general notes: the NFPA editions, listed and approved devices, the valve supervision method, the pressure test of 200 psi for 2 h (NFPA 13 §25.2.1), and the sign-off.

The existing per-sheet legend box `drawSymbolLegend` lists only the symbols that sheet uses, built from the library.

## 5. DXF writer: AutoCAD 2000 (AC1015)

`writeDxf(drawing, opts?: { ltScale?: number })` now writes AC1015 ASCII. The R12 writer is removed: the DWG converter accepts R2000, and the converter's test fixture is updated to match.

- **HEADER:**
  - `$ACADVER AC1015`;
  - `$INSUNITS 4` (mm), or the model DXF's own units;
  - `$LWDISPLAY 1`;
  - `$LTSCALE`, `$HANDSEED`;
  - `$EXTMIN` / `$EXTMAX`.
- **CLASSES:** empty.
- **TABLES:**
  - VPORT, LTYPE (CONTINUOUS, DASHED, HIDDEN, CENTER, PHANTOM), LAYER, STYLE (Standard, arial), VIEW, UCS, APPID (ACAD), DIMSTYLE (Standard);
  - BLOCK_RECORD, with every table entry carrying a handle and its owner.
  - Each layer has its colour, its linetype, and lineweight group code 370 = `lineweightMm × 100`.
- **BLOCKS:**
  - `*Model_Space`, and `*Paper_Space` + `*Paper_Space0…n` for each sheet layout;
  - one block per used `SymbolDef`, with its geometry on layer `0` (it takes the insert's layer) and an `ATTDEF` per attribute.
- **ENTITIES:**
  - `insert` → `INSERT` with group 66 = 1, then one `ATTRIB` per attribute (value from `attrs`, else empty), then `SEQEND`;
  - the other kinds as today (LWPOLYLINE for polylines, plus LINE, CIRCLE, ARC, TEXT, SOLID).
- **Paper space:**
  - each sheet becomes one layout named by its sheet number (`FP-101`), with the paper size in mm;
  - one `VIEWPORT` shows the sheet's model-space frame at 1 : scale, centred;
  - the title block stays in model space, inside the frame, as today, so the layout plots the whole sheet.
- **OBJECTS:** the root DICTIONARY, `ACAD_GROUP`, and `ACAD_LAYOUT` with a `LAYOUT` per layout (Model plus the sheets), plus `ACAD_PLOTSETTINGS` and `ACAD_PLOTSTYLENAME` (Normal).
- **Handles** are hexadecimal, unique and increasing; `$HANDSEED` holds the next free handle.
- **Text** stays 7-bit with the transliteration (`2½` → `2-1/2`). `%%c`, `%%d` and `%%p` are kept.

**Validation:** the tests write the sheet set, a level model DXF and the package DXFs, then run `python3 -c "import ezdxf; ezdxf.readfile(...); doc.audit()"`. They require:
- zero audit errors;
- the expected numbers of INSERTs and ATTRIBs;
- one layout per sheet;
- the layer lineweights.

## 6. Tests (red first)

`__tests__/fireShopSymbols.test.ts`:
1. **Library:**
   - block names are unique and match `^FP-[A-Z0-9-]+$`;
   - every block has geometry, a `TAG` attribute and a label;
   - in-line blocks have two ports on the x axis, symmetric about the origin.
2. **Floor plan, on the routing fixture:**
   - `FP-VALVE` has no circle primitives;
   - there is one symbol per trim item, with the expected blocks;
   - each in-line symbol lies on a pipe segment (≤ 1 drawing unit) and is rotated parallel to it (≤ 1°);
   - the order along the feed leg from the riser is ZCV, FS, PG, TD;
   - no two in-line symbols overlap;
   - there is one head symbol per head, with the block matching its orientation and the `K` / `TEMP` attributes set.
3. **Feed main:**
   - the FDC block sits at the FDC point;
   - along the FDC line, the ball drip comes before the check valve, and the check valve's rotation points towards the tie-in;
   - there is no valve between the FDC and the check;
   - there is an OS&Y at each standpipe base.
4. **PRV floor:** a gauge, the PRV, a gauge, then the ZCV, with the relief on a side branch.
5. **FP-201:** for every floor, the inserts OSY-TS, FS and ITD and a hose valve; the FDC with check and ball drip at the base.
6. **FP-001:**
   - it exists and is the first sheet;
   - it contains every block used anywhere in the set;
   - the abbreviation table includes ZCV, ITD and FDC.
7. **DXF:**
   - the header says AC1015;
   - ezdxf reads it and its audit is clean;
   - INSERT count = insert entities, ATTRIB count = attributes;
   - one layout per sheet;
   - the FP-PIPE-MAIN lineweight is 70.
8. **Valve choice and PRVs:**
   - no butterfly valve or block anywhere in the sheet set or the pump room model;
   - a fixture solved by booster zones has no PRV symbol on any sheet or plan;
   - a fixture that reaches step 3 has PRVs only on the floors listed in step 3.
9. **SVG preview:** an expanded insert renders, and the preview's bounding box includes the symbol.

The existing tests that assert `AC1009` are updated to `AC1015`. The tests that count circles on `FP-VALVE` change to count symbols.

## 7. UI

- **Level canvas:** draws symbol primitives at their real size, with the layer toggles as today.
- **Drawings tab:** FP-001 appears first.
- **Export:** "Export DXF" and the package now write AutoCAD 2000 with blocks and layouts. The README mentions the layouts and `ATTEXT` / `DATAEXTRACTION` for the counts.

## Out of scope (sub-project 9)

- Elbows, tees and couplings at every joint.
- Grooved or threaded joints by size.
- Centreline elevations.
- Cut lengths.
- Hangers.
- The bill of materials.
