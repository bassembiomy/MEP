/**
 * Export package (sub-project 6): the sheet set DXF, one model DXF per level (with the architectural background),
 * the IFC4 model and a README. The files are plain text; zip them with makeZip().
 * Spec: docs/superpowers/specs/2026-12-05-fire-cad-bim-export-design.md
 */
import { writeDxf } from '../drawing/dxfWriter';
import { CTB_NAME, monochromeCtb } from '../drawing/plotStyle';
import { generateFireDrawings } from '../drawing/sheets';
import type { DrawingExtras } from '../drawing/sheets';
import type { FireDesignResult } from '../fpTypes';
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject } from '../project/fireProjectTypes';
import { writeIfc } from './ifcWriter';
import { levelModelDrawing, pumpRoomModelDrawing } from './levelModelDxf';

/** File-name safe text: only [A-Za-z0-9_.-]. */
export function cleanFileName(s: string): string {
  const c = s.trim().replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '');
  return c.length > 0 ? c : 'unnamed';
}

export function buildExportPackage(
  p: FireProject,
  fireResult: FireDesignResult | null,
  extras: DrawingExtras
): { name: string; data: string | Uint8Array }[] {
  const number = cleanFileName(p.info.number || p.info.name || 'PROJECT');
  const files: { name: string; data: string | Uint8Array }[] = [{ name: `plot/${CTB_NAME}`, data: monochromeCtb() }];

  if (fireResult) {
    files.push({ name: `sheets/${number}_FIRE_SHEETS.dxf`, data: writeDxf(generateFireDrawings(fireResult, extras)) });
  }

  const levels = [...p.levels].sort((a, b) => a.elevationM - b.elevationM);
  const unitLines: string[] = [];
  levels.forEach((l, i) => {
    const name = `levels/${String(i + 1).padStart(2, '0')}_${cleanFileName(l.name)}.dxf`;
    const d = levelModelDrawing(p, l.id, { background: true, fireResult });
    const rl = resolveLevel(p, l.id);
    const mpu = rl.drawing?.metresPerUnit ?? 0.001;
    files.push({ name, data: writeDxf(d, { ltScale: 0.001 / mpu }) });
    unitLines.push(`  ${name.padEnd(34)} ${l.name} (elevation ${l.elevationM.toFixed(2)} m): 1 drawing unit = ${mpu} m`);
  });

  const prDrawing = pumpRoomModelDrawing(p, fireResult);
  if (prDrawing) {
    const mpu = p.pumpRoom.drawing?.metresPerUnit ?? 0.001;
    files.push({ name: 'pumproom/PumpRoom-model.dxf', data: writeDxf(prDrawing, { ltScale: 0.001 / mpu }) });
    unitLines.push(`  ${'pumproom/PumpRoom-model.dxf'.padEnd(34)} Pump room drawing: 1 drawing unit = ${mpu} m`);
  }

  const ifcName = `model/${number}.ifc`;
  files.push({ name: ifcName, data: writeIfc(p, fireResult) });

  const readme = [
    `${p.info.name || 'Fire protection design'}  (project ${p.info.number || '-'})`,
    `Designer: ${p.info.designer || '-'}`,
    'Fire protection CAD / BIM export package',
    '',
    'FILES',
    ...(fireResult ? [`  sheets/${number}_FIRE_SHEETS.dxf   Sheet set (pump room, tank, schedules, details), millimetre model space, one sheet frame per drawing.`] : []),
    '  levels/NN_<level>.dxf             One model DXF per level, NN = order by ascending elevation. Fire layers FP-* plus the',
    '                                    architectural background on layers A-BKGD-<original layer> (grey, can be frozen).',
    ...(prDrawing
      ? [
          '  pumproom/PumpRoom-model.dxf       The pump room on its own drawing: the architect\'s enlarged plan as grey background (A-BKGD-*) plus the',
          '                                    laid out pump room, pipes, valves (blocks) and tank, in that drawing\'s coordinates and units.'
        ]
      : []),
    `  ${ifcName}                  IFC4 (Reference View) model: storeys, pipes, sprinklers, standpipes, hose valves, agent nozzles`,
    '                                    and cylinders, pump room equipment and the fire water tank, with property sets.',
    `  plot/${CTB_NAME}                 Plot style table: all colours black, layer lineweights, grey background at 50 %.`,
    '  README.txt                        This file.',
    '',
    'UNITS AND COORDINATES',
    '  Level DXF files keep the coordinates and units of the architect\'s level drawing: no scaling, no shift.',
    ...unitLines,
    '  All levels are assumed to share ONE ORIGIN (the same drawing origin), as in architectural practice.',
    '  The IFC model is in metres; x, y = drawing units x metres per unit, z relative to each storey (storey elevation in metres).',
    '',
    'PLOTTING',
    `  Copy plot/${CTB_NAME} once into the AutoCAD "Plot Styles" folder (command STYLESMANAGER opens it), then open the drawing.`,
    '  Every layout already names this plot style, the "DWG To PDF.pc3" plotter and its full-bleed ISO paper size, scale 1:1.',
    '',
    'AUTOCAD (AUTOCAD 2000 / AC1015 DXF)',
    '  Dimensions are DIMENSION objects (dimension style FP-MEP-<scale>) and hatches are HATCH objects (ANSI31): both can be edited.',
    '  Every symbol is a BLOCK named FP-<category>-<name> (see sheet FP-001 for the list) with the attributes TAG, SIZE, MODEL and',
    '  REMARKS; sprinkler heads add K, TEMP and ORIENT. The block takes the layer it is inserted on.',
    '  The sheet set DXF has one paper-space LAYOUT per sheet (FP-001, FP-101 ... FP-3xx), each with a viewport on its sheet frame;',
    '  plot from the layout tab. Layer lineweights are real (e.g. FP-PIPE-MAIN 0.70 mm).',
    '  Counts: run DATAEXTRACTION (or ATTEXT) on the INSERTs: block name = item, attributes = tag, size, K, temperature, orientation.',
    '  Attach a level DXF as an XREF (XATTACH) at insertion point 0,0,0, scale 1, rotation 0 (origin to origin).',
    '  Freeze the A-BKGD-* layers if the architect\'s own plan is already in the drawing.',
    '',
    'REVIT',
    '  Link CAD (Insert > Link CAD): choose the level DXF, positioning "Auto - Origin to Origin", Colors "Preserve",',
    '  Import units "Auto-Detect" (or the units above), and place it on the matching level.',
    '  Link IFC (Insert > Link IFC): choose model/*.ifc. GlobalIds are stable between re-exports, so reloading the link updates elements in place.',
    '  Open IFC converts the model to native Revit elements (pipes, equipment) if a native copy is required.',
    ''
  ].join('\r\n');
  files.push({ name: 'README.txt', data: readme });
  return files;
}
