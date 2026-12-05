# Plan: sub-project 8 (shop-drawing symbols as AutoCAD blocks, AutoCAD 2000 DXF)

**Spec:** `docs/superpowers/specs/2026-12-05-fire-shop-drawing-symbols-design.md`

**Red test:** `engine/__tests__/fireShopSymbols.test.ts`, written by Opus, must pass at the end. All other `fire*.test.ts` must keep passing. Where an existing test asserts the old behaviour (`AC1009`, circles on `FP-VALVE` / `FP-SPKR`, `'butterfly'` valves), it is updated to the new behaviour with its intent kept.

**User decisions:**
- OS&Y gate valves everywhere instead of butterfly valves.
- PRVs only as the last option: strategy step 3, already the engine's order. The drawings must never add a PRV that the riser did not choose.

## File ownership
- **Task A:**
  - `drawing/symbolLibrary.ts` (new), `drawing/drawingTypes.ts`, `drawing/drawingBuilder.ts`, `drawing/symbols.ts`, `drawing/svgRenderer.ts`, `drawing/subsetDrawing.ts`, `drawing/sheetKit.ts` (placer boxes for inserts);
  - `pumpRoomDesigner.ts`, `fpTypes.ts` and `standards/*` (butterfly → gate);
  - the sheet files that call `butterflyValve`;
  - `project/fireProjectTypes.ts` (`OverlayPrimitive` `'symbol'`);
  - `fire/project/FireLevelCanvas.tsx` (draws symbol primitives).
- **Task B:**
  - `drawing/dxfWriter.ts`;
  - the AC1009 assertions in `fireDrawingKernel`, `fireDrawingSheets`, `firePumpRoomDetailsDrawings` and `main/__tests__/dwgExport.test.ts`.
- **Task C:**
  - `floor/floorPipingOverlay.ts`, `riser/riserPlanOverlay.ts`, `routing/feedMainOverlay.ts`, `agent/agentOverlay.ts`;
  - `drawing/sheetSprinklerPlan.ts`, `export/levelModelDxf.ts`;
  - `drawing/sheetSystemRiser.ts` (symbol riser), `drawing/sheetLegend.ts` (new FP-001), `drawing/sheets.ts`;
  - `export/exportPackage.ts` (README).

Task A goes first. Tasks B and C then run in parallel, since their files don't overlap. Task D comes last.

## Task A (Sonnet): library, drawing model, OS&Y instead of butterfly
1. `symbolLibrary.ts`:
   - `SymbolDef` as in spec §1;
   - `SYMBOLS` with every block the test lists, `symbolDef(name)` (throws on an unknown name), and `expandInsert(e)`.
   - Geometry is in unit blocks, 1 unit = 1 paper mm, with the x axis along the pipe and flow towards +x.
   - In-line items have ports `[-L/2, 0]` and `[L/2, 0]`.
   - Heads have the attributes `K`, `TEMP` and `ORIENT`.
   - Each `label` is legend text; each `reference` cites NFPA 170 plus the governing NFPA clause.
   - Draw the symbols in the NFPA 170 / US MEP style:
     - OS&Y: bow-tie, yoke, rising stem, handwheel;
     - OS&Y-TS: the same, plus a TS box on the yoke with a leader;
     - check: bow-tie with an arrow and a filled half;
     - alarm check: check plus a retard chamber;
     - PRV: bow-tie with a diaphragm dome and an arrow;
     - relief: angle body with a spring;
     - ITD: angle valve with a sight-glass rectangle and an orifice mark;
     - ball drip: a small angle valve with a ball;
     - flow switch: an "FS" circle on a stem across the pipe;
     - gauge: a circle with a needle on a gauge cock;
     - FDC wall: two inlet circles on a plate with a wall line;
     - hose valve: angle valve with a cap;
     - heads: pendent is a circle with a solid centre dot; upright is a circle with a cross; sidewall is a semicircle with its flat side to the wall; concealed is a circle in a square; dry pendent is a pendent with a "D"; open is an open circle with a dashed ring;
     - riser up / down / thru: the usual circle with an arrow or a dot.
2. `drawingTypes.ts`:
   - the `insert` entity: `{ kind: 'insert'; layer; block; x; y; rotationDeg; scale; attrs }`;
   - `Drawing.blocks?: SymbolDef[]`.
3. `DrawingBuilder`:
   - `insert(block, x, y, rotationDeg, attrs, scale = this.scale)`;
   - `build()` fills `blocks` with the used defs;
   - `entitiesBBox` expands inserts;
   - text placer collision boxes include inserts.
4. `symbols.ts`: every valve and device function keeps its signature but emits `insert` with `scale = size(od) / unitLength`. `butterflyValve` is deleted; its callers use `gateValve`. Pump drawing functions on the schematic use `FP-EQ-PUMP-*`.
5. Butterfly → OS&Y in the engine:
   - `pumpRoomDesigner` uses valve kind `'gate'`, with lengths from the OS&Y face-to-face table (add `gateValveLengthMm` in `standards/pipeData.ts` if missing);
   - equivalent lengths use `gate-valve`;
   - sheet notes and schedules never say "butterfly";
   - the standpipe sheet legend shows the OS&Y.
6. `svgRenderer` and `subsetDrawing` expand inserts. ATTRIB text is rendered only when the attribute is visible.
7. `OverlayPrimitive` gets `kind: 'symbol'`, with `block`, `center`, `rotationDeg`, `attrs` and `sizeM` (metres per symbol unit). `FireLevelCanvas` draws the expanded geometry in level units.
8. **Acceptance:**
   - section 1 of the red test passes;
   - `npm run typecheck` (once the test's later sections compile), the build, and every other fire test pass (update butterfly / circle assertions with the same intent).

## Task B (Sonnet): AutoCAD 2000 DXF writer
1. Rewrite `writeDxf(drawing, opts?: { ltScale?: number })` as AC1015 ASCII, per spec §5:
   - HEADER (`$ACADVER`, `$INSUNITS`, `$LWDISPLAY`, `$LTSCALE`, `$HANDSEED`, `$EXTMIN` / `$EXTMAX`), CLASSES;
   - TABLES: VPORT, LTYPE, LAYER with 370 lineweight, STYLE, VIEW, UCS, APPID, DIMSTYLE, BLOCK_RECORD;
   - BLOCKS: `*Model_Space`, `*Paper_Space`, `*Paper_Space0..n`, and the symbol blocks with ATTDEF;
   - ENTITIES: INSERT + ATTRIB + SEQEND, LWPOLYLINE, LINE, CIRCLE, ARC, TEXT, SOLID;
   - a VIEWPORT per layout;
   - OBJECTS: the root dictionary, ACAD_GROUP, ACAD_LAYOUT with LAYOUT objects, ACAD_PLOTSETTINGS, ACAD_PLOTSTYLENAME.
2. Handles are unique hex values with correct owners (330 group codes), and subclass markers (100) are in place.
3. Keep `cleanText` and its transliteration, including the `2½` → `2-1/2` rule.
4. Validate with `python3 -I` and ezdxf: `readfile` and `audit()` must show 0 errors. Check the sheet set, a level model DXF and the pump room details.
5. Update the AC1009 test assertions to AC1015, including the main-process DWG converter test fixture.
6. **Acceptance:** the DXF section of the red test passes, as soon as Task C makes the inserts exist; validate earlier with a hand-built drawing that holds a few inserts.

## Task C (Sonnet): placement, FP-201 symbol riser, FP-001 legend
1. **`floorPipingOverlay`:**
   - **Heads:** a symbol per head, using the head rules' orientation, with attributes `TAG` (head label), `K`, `TEMP` and `ORIENT`.
   - **Trim:**
     - `FP-VLV-OSY-TS` and `FP-DEV-FS` in-line on the feed leg, rotated to the segment;
     - `FP-DEV-PG` on a short perpendicular stub;
     - `FP-VLV-ITD` on a side branch, with a drain line (`FP-PIPE-DRAIN`) to `FP-RISER-DN` marked "TO DRAIN RISER".
     - Items are spaced ≥ 1.5 × symbol length along the leg, never past its end, and in the trim order.
   - **The circle placeholders go.**
2. **`riserPlanOverlay`:**
   - riser symbols `FP-RISER-THRU` / `-UP` / `-DN` and `FP-VLV-HOSE25` at the landing;
   - **PRV variant:** only when the riser's floor valve on that level has `prv`. The assembly then reads gauge, PRV, gauge from the riser, before the ZCV, with `FP-VLV-RLF` on a side branch to drain.
   - **The circles go.** Update `fireSystemRiser.test.ts` block 2 / 5 assertions that expect a standpipe circle, with the same intent.
3. **`feedMainOverlay`:**
   - `FP-DEV-FDC-WALL` at the FDC point (`TAG FDC`, `SIZE`, `INLETS` in `REMARKS`);
   - `FP-VLV-BALLDRIP` and `FP-VLV-CHK` on the FDC line, the check rotated along the flow (FDC → system);
   - `FP-VLV-OSY` at the riser isolation and zone isolation valves;
   - `FP-RISER-UP` at the pump room outlet.
4. **`agentOverlay`:** nozzles and cylinders become symbols.
5. **`sheetSprinklerPlan` and `levelModelDrawing`:** symbol primitives become `insert` entities, with scale from `sizeM` and the sheet scale (or `1 / mpu` for the model DXF).
6. **`sheetSystemRiser` (FP-201):**
   - **per stack:** an `FP-VLV-OSY` riser isolation valve at the base, and the FDC branch with `FP-DEV-FDC-WALL`, `FP-VLV-BALLDRIP` and `FP-VLV-CHK`;
   - **per floor:** an `FP-VLV-HOSE25`, and the floor control valve assembly in elevation (OSY-TS, FS, PG, ITD to the drain riser; the PRV + RLF variant only where the floor valve has `prv`);
   - an `FP-LEVEL` marker with name and elevation;
   - the drain riser alongside;
   - text trim rows are replaced by the symbols, with tags as attributes.
7. **`sheetLegend.ts` (FP-001), added first in `generateFireDrawings`:**
   - every used non-annotation block, with its label and reference, grouped by category;
   - the line types and layers, with lineweights;
   - an abbreviations table that includes ZCV, TS, FS, PG, TD, ITD, FDC, OS&Y, PRV, CV, BD, FHV, CL, FFL, TYP, NTS;
   - general notes: the NFPA editions, listed devices, valve supervision, the 200 psi 2 h hydrostatic test (NFPA 13 §25.2.1).

   Make `drawSymbolLegend` list the sheet's own used blocks from the library.
8. **The package README:** layouts per sheet, blocks with attributes, and `DATAEXTRACTION` for counts.
9. **Acceptance:** the whole red test passes, together with every fire test, the typecheck and the build.

## Task D (Opus): review, e2e, push, PR body
- Review the symbols visually: FP-001, FP-201, a floor plan, FP-104, FP-202. Check the DXF in ezdxf, the layouts and the attributes.
- **Playwright on `tower7.mepfire`:**
  - the level canvas shows symbols;
  - the Drawings tab shows FP-001 first;
  - the export package's DXFs read clean in ezdxf;
  - no console errors.
- Commit, push, and add a sub-project 8 section to the PR body.
