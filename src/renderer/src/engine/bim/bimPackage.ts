/** Everything the coordinator issues, in one package. */
import type { Drawing } from '../fireProtection/drawing/drawingTypes';
import { writeDxf } from '../fireProtection/drawing/dxfWriter';
import { CTB_NAME, monochromeCtb } from '../fireProtection/drawing/plotStyle';
import { cleanFileName } from '../fireProtection/export/exportPackage';
import { makeZip } from '../fireProtection/export/zipWriter';
import type { BimSettings } from './bimLevels';
import type { BimModel } from './bimTypes';
import type { ClashGroup } from './clash';
import { writeDxf3d } from './dxf3d';
import { writeBimIfc } from './ifc';
import { clashBcf, clashCsv, clashReportHtml, openingsCsv } from './report';

export function bimPackage(drawing: Drawing, m: BimModel, clashes: readonly ClashGroup[], set: BimSettings): { name: string; data: string | Uint8Array }[] {
  const name = cleanFileName(m.name || 'BUILDING');
  const readme = [
    `COORDINATION PACKAGE - ${m.name}`, '', 'FILES',
    `  sheets/${name}_COORDINATION.dxf`, '      2D and 3D sheets in millimetres, one paper-space layout per sheet:', ...drawing.sheets.map((s) => `      ${s.number}  ${s.title}`),
    `  model/${name}.ifc`, '      IFC4 model in metres, for Revit, Navisworks, ArchiCAD and BIM viewers.',
    `  model/${name}_3D.dxf`, '      3D solids in millimetres, a layer per system, for AutoCAD.',
    '  clashes/clash_report.html', '      Report with a picture of each clash. Open it in a browser and print it to PDF.',
    '  clashes/clashes.bcfzip', '      The same clashes in BCF 2.1. The parts are named by their GUIDs in the IFC file.',
    '  clashes/clashes.csv, openings.csv', '      Tables for a spreadsheet.',
    `  plot/${CTB_NAME}`, '      Plot style table: black lines with the lineweights of the layers.', '',
    `RESULT: ${clashes.length} clashes, ${m.notes.filter((n) => n.status === 'FAIL').length} levels without enough height.`, ...m.notes.filter((n) => n.status !== 'INFO').map((n) => `  ${n.status}  ${n.text}`), '',
    'Issued for coordination. A licensed engineer must check and approve these drawings before construction.', ''
  ].join('\r\n');
  return [
    { name: 'README.txt', data: readme },
    { name: `sheets/${name}_COORDINATION.dxf`, data: writeDxf(drawing) },
    { name: `model/${name}.ifc`, data: writeBimIfc(m) },
    { name: `model/${name}_3D.dxf`, data: writeDxf3d(m) },
    { name: 'clashes/clash_report.html', data: clashReportHtml(m, clashes, set) },
    { name: 'clashes/clashes.bcfzip', data: makeZip(clashBcf(m, clashes)) },
    { name: 'clashes/clashes.csv', data: clashCsv(m, clashes) },
    { name: 'clashes/openings.csv', data: openingsCsv(m) },
    { name: `plot/${CTB_NAME}`, data: monochromeCtb() }
  ];
}
