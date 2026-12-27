/** Files of the plumbing export package. */
import type { Drawing } from '../../fireProtection/drawing/drawingTypes';
import { writeDxf } from '../../fireProtection/drawing/dxfWriter';
import { CTB_NAME, monochromeCtb } from '../../fireProtection/drawing/plotStyle';
import { cleanFileName } from '../../fireProtection/export/exportPackage';
import { CODES, codeBasis } from '../codes';
import type { PlumbingDesign, PlumbingProject } from '../plTypes';

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Calculation report, printable from a browser. */
export function calcReport(p: PlumbingProject, d: PlumbingDesign, date = new Date().toISOString().slice(0, 10)): string {
  const table = (head: string[], rows: string[][]): string => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const pressures = d.water.zones.flatMap((z) => z.pressures.map((q) => [z.tag, d.storeys[q.storey].label, d.storeys[q.storey].z.toFixed(2), q.staticBar.toFixed(2), q.residualBar.toFixed(2), q.needBar.toFixed(2), q.prv ? 'PRV' : 'OK']));
  const risers = d.water.zones.flatMap((z) => z.risers.flatMap((r) => r.segments.map((q) => [z.tag, r.shaftTag, r.service, d.storeys[q.storey].label, q.units.toFixed(1), q.flow.toFixed(2), q.label, q.velocity.toFixed(2), q.lossPaPerM.toFixed(0), q.length.toFixed(1)])));
  const floor = p.levels.flatMap((l) => (d.floorPipes[l.id] ?? []).map((q) => [l.name, q.service, q.units.toFixed(1), q.flow.toFixed(2), q.label, q.velocity.toFixed(2), q.slope ? `${q.slope} %` : `${q.lossPaPerM.toFixed(0)} Pa/m`, q.length.toFixed(2)]));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(p.name)} - plumbing calculations</title><style>
body{font:10pt/1.4 Arial,sans-serif;color:#111;max-width:190mm;margin:10mm auto}h1{font-size:16pt}h2{font-size:12pt;margin:6mm 0 2mm;break-after:avoid}
table{border-collapse:collapse;width:100%;margin-bottom:3mm}th,td{border:1px solid #999;padding:1mm 2mm;text-align:left;vertical-align:top;font-size:9pt}th{background:#eee}thead{display:table-header-group}tr{break-inside:avoid}
.note{border:1px solid #111;padding:3mm}@page{size:A4;margin:12mm}</style></head><body>
<h1>Plumbing calculations</h1>
${table(['Project', 'Number', 'Location', 'Prepared by', 'Date'], [[p.name, p.number, p.location, p.designer, date]])}
<p class="note"><strong>Code:</strong> ${esc(codeBasis(p.code, p.settings))}. ${esc(CODES[p.code].note)} Issued for review. A licensed engineer must check and approve these calculations.</p>
<h2>Checks</h2>${table(['Result', 'Check', 'Detail', 'Reference'], d.checks.map((c) => [c.status, c.title, c.detail, c.ref]))}
${d.calc.map((s) => `<h2>${esc(s.title)}</h2>${table(['Item', 'Basis', 'Result'], s.rows.map((r) => [r.item, r.basis, r.value]))}`).join('\n')}
<h2>Pressure on each floor, bar</h2>${table(['Zone', 'Floor', 'Level, m', 'Static', 'At flow', 'Needed', 'Result'], pressures)}
<h2>Risers</h2>${table(['Zone', 'Shaft', 'Service', 'To floor', 'Units', 'L/s', 'Size', 'm/s', 'Pa/m', 'm'], risers)}
${floor.length ? `<h2>Floor pipes</h2>${table(['Level', 'Service', 'Units', 'L/s', 'Size', 'm/s', 'Loss or fall', 'm'], floor)}` : ''}
</body></html>`;
}

export function buildPlumbingPackage(drawing: Drawing, p: PlumbingProject, d: PlumbingDesign): { name: string; data: string | Uint8Array }[] {
  const dxf = `${cleanFileName(p.name || 'PROJECT')}_PLUMBING_SHEETS.dxf`;
  const readme = [
    `PLUMBING DRAWINGS - ${p.name}`, '', `CODE: ${codeBasis(p.code, p.settings)}`, ...(CODES[p.code].note ? [CODES[p.code].note] : []), '', 'FILES',
    `  sheets/${dxf}`, '      Sheet set in millimetres, with one paper-space layout per sheet:', ...drawing.sheets.map((s) => `      ${s.number}  ${s.title}`),
    '  calculations/plumbing_calculations.html', '      Calculation report. Open it in a browser and print it to PDF.',
    `  plot/${CTB_NAME}`, '      Plot style table: all colours black, layer lineweights, grey background at 50 %.', '',
    'PLOTTING', `  Copy plot/${CTB_NAME} once into the AutoCAD "Plot Styles" folder (command STYLESMANAGER opens it), then open the drawing.`,
    '  Every layout names this plot style, the "DWG To PDF.pc3" plotter and its full-bleed ISO A1 paper, scale 1:1.', '',
    'AUTOCAD', '  Layers follow the US National CAD Standard (P-DOMW-COLD, P-SANR-PIPE ...). The list is on sheet P-001.',
    '  Fixtures, valves and pumps are blocks with the attribute TAG: use DATAEXTRACTION for counts.', '',
    'CHECK BEFORE USE', '  The drawings are issued for review. A licensed engineer must check and approve them. See the review notes on the last sheet.', ''
  ].join('\r\n');
  return [
    { name: `sheets/${dxf}`, data: writeDxf(drawing) },
    { name: 'calculations/plumbing_calculations.html', data: calcReport(p, d) },
    { name: `plot/${CTB_NAME}`, data: monochromeCtb() },
    { name: 'README.txt', data: readme }
  ];
}
