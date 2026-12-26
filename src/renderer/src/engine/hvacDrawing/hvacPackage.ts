/** Files of the HVAC export package. */
import type { Drawing } from '../fireProtection/drawing/drawingTypes';
import { writeDxf } from '../fireProtection/drawing/dxfWriter';
import { CTB_NAME, monochromeCtb } from '../fireProtection/drawing/plotStyle';
import { cleanFileName } from '../fireProtection/export/exportPackage';

export function buildHvacPackage(drawing: Drawing, projectName: string, extra: { name: string; data: string | Uint8Array }[] = []): { name: string; data: string | Uint8Array }[] {
  const dxf = `${cleanFileName(projectName || 'PROJECT')}_HVAC_SHEETS.dxf`;
  const readme = [
    `HVAC DRAWINGS - ${projectName}`,
    '',
    'FILES',
    `  sheets/${dxf}`,
    '      Sheet set in millimetres, with one paper-space layout per sheet:',
    ...drawing.sheets.map((s) => `      ${s.number}  ${s.title}`),
    ...(extra.length ? ['  calculations/', '      Calculation report (open it in a browser and print it to PDF) and the Excel workbook.'] : []),
    `  plot/${CTB_NAME}`,
    '      Plot style table: all colours black, layer lineweights, grey background at 50 %.',
    '',
    'PLOTTING',
    `  Copy plot/${CTB_NAME} once into the AutoCAD "Plot Styles" folder (command STYLESMANAGER opens it), then open the drawing.`,
    '  Every layout names this plot style, the "DWG To PDF.pc3" plotter and its full-bleed ISO A1 paper, scale 1:1.',
    '',
    'AUTOCAD',
    '  Layers follow the US National CAD Standard (M-DUCT-SUPL, M-HVAC-SDFF ...). The list is on sheet M-001.',
    '  Diffusers, grilles, dampers and units are blocks with the attributes TAG, SIZE, FLOW and MODEL: use DATAEXTRACTION for counts.',
    '  Dimensions are DIMENSION objects and hatches are HATCH objects.',
    '',
    'CHECK BEFORE USE',
    '  The drawings are issued for review. A licensed engineer must check and approve them. See the notes on sheet M-601.',
    ''
  ].join('\r\n');
  return [
    { name: `sheets/${dxf}`, data: writeDxf(drawing) },
    { name: `plot/${CTB_NAME}`, data: monochromeCtb() },
    ...extra,
    { name: 'README.txt', data: readme }
  ];
}
