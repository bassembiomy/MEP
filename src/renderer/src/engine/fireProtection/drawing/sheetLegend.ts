/**
 * FP-001 — Legend, symbols, abbreviations & general notes (first sheet of the set, NTS). Lists every non-annotation
 * library block the other sheets insert (drawn as the real block, with its legend label and reference), grouped by
 * category; the line types and layers with their lineweights; the abbreviations; and the general notes.
 * NFPA 170-2021 (symbols), NFPA 13-2019 §25.2.1 (hydrostatic test), NFPA 13-2019 §16.9 (valve supervision).
 */
import { FP_LAYERS, entitiesBBox } from './drawingBuilder';
import type { SymbolCategory } from './drawingTypes';
import { type Ctx, CW, FRAME, PX, PY, TBLK, drawNotes, drawTable, measureTable, sheetTitle, sortBlocks, wrapText } from './sheetKit';
import { symbolDef } from './symbolLibrary';

const CATEGORY_TITLE: Record<SymbolCategory, string> = {
  head: 'SPRINKLERS',
  valve: 'VALVES',
  device: 'DEVICES',
  fitting: 'FITTINGS, RISER SYMBOLS AND PIPE BREAK',
  equipment: 'EQUIPMENT',
  annotation: 'ANNOTATION'
};

/** Abbreviations of the set (alphabetical). */
export const ABBREVIATIONS: [string, string][] = [
  ['BD', 'BALL DRIP (AUTOMATIC DRAIN VALVE)'],
  ['BP', 'BOOSTER PUMP (SERIES)'],
  ['CL', 'CENTRE LINE'],
  ['CV', 'CHECK VALVE'],
  ['DN', 'DOWN / DROP'],
  ['DR', 'DRAIN RISER'],
  ['FDC', 'FIRE DEPARTMENT CONNECTION'],
  ['FFL', 'FINISHED FLOOR LEVEL'],
  ['FHV', 'FIRE HOSE VALVE'],
  ['FS', 'WATERFLOW (VANE) SWITCH'],
  ['FV', 'FLOOR VALVE (RISER POINT OF A FLOOR)'],
  ['GPM', 'US GALLONS PER MINUTE'],
  ['HV', 'HOSE VALVE (2-1/2 IN)'],
  ['ITD', "INSPECTOR'S TEST AND DRAIN"],
  ['K', 'SPRINKLER K-FACTOR (GPM / PSI^0.5)'],
  ['NTS', 'NOT TO SCALE'],
  ['OS&Y', 'OUTSIDE SCREW AND YOKE (GATE VALVE)'],
  ['PG', 'PRESSURE GAUGE'],
  ['PRV', 'PRESSURE REDUCING VALVE'],
  ['PSI', 'POUNDS PER SQUARE INCH (GAUGE)'],
  ['RIV', 'RISER ISOLATION VALVE'],
  ['RV', 'RELIEF VALVE'],
  ['SP', 'STANDPIPE'],
  ['TD', 'TEST AND DRAIN'],
  ['TS', 'TAMPER (SUPERVISORY) SWITCH'],
  ['TYP', 'TYPICAL'],
  ['XR', 'EXPRESS RISER'],
  ['ZCV', 'ZONE (FLOOR) CONTROL VALVE'],
  ['ZIV', 'ZONE ISOLATION VALVE']
];

/** General notes of the set. */
export const GENERAL_NOTES: string[] = [
  'DESIGN AND INSTALLATION TO NFPA 13-2019 (SPRINKLERS), NFPA 14-2019 (STANDPIPES), NFPA 20-2019 (FIRE PUMPS), NFPA 22-2018 (TANKS), NFPA 24-2019 (PRIVATE MAINS), NFPA 25-2020 (INSPECTION, TESTING AND MAINTENANCE), NFPA 72-2019 (SUPERVISORY AND WATERFLOW SIGNALS), NFPA 2001-2018 / NFPA 12-2018 (GASEOUS AGENTS) AND NFPA 10-2022 (EXTINGUISHERS). SYMBOLS FOLLOW NFPA 170-2021.',
  'ALL VALVES, DEVICES, SPRINKLERS AND PIPING SHALL BE LISTED AND APPROVED FOR FIRE PROTECTION SERVICE (UL / FM) AND INSTALLED PER THEIR LISTING. SUBSTITUTIONS REQUIRE THE APPROVAL OF THE ENGINEER AND THE AUTHORITY HAVING JURISDICTION.',
  'VALVE SUPERVISION: EVERY CONTROL VALVE IS AN INDICATING OS&Y GATE VALVE (OR LISTED INDICATING VALVE) SUPERVISED IN THE OPEN POSITION BY A TAMPER SWITCH REPORTING TO THE FIRE ALARM PANEL (NFPA 13-2019 §16.9.3, §16.9.4; NFPA 72). EACH FLOOR HAS A ZONE CONTROL VALVE ASSEMBLY: OS&Y VALVE WITH TAMPER SWITCH, WATERFLOW SWITCH (ZCV, TS, FS), PRESSURE GAUGE (PG) AND INSPECTOR\'S TEST AND DRAIN (ITD) DISCHARGING TO THE DRAIN RISER (NFPA 13-2019 §16.9-§16.14).',
  'PRESSURE REDUCING VALVES (PRV) ARE USED ONLY WHERE NO SINGLE ZONE AND NO SERIES BOOSTER ZONE KEEPS EVERY COMPONENT AT OR BELOW 175 PSI STATIC (NFPA 14-2019 §7.2.3, §7.9). A FLOOR PRV IS FITTED WITH GAUGES ON BOTH SIDES AND A RELIEF VALVE DISCHARGING TO DRAIN (NFPA 13-2019 §16.11).',
  'THE FDC LINE HAS NO VALVE BETWEEN THE FDC AND ITS CHECK VALVE; A BALL DRIP DRAINS THE LINE BETWEEN THEM (NFPA 14-2019 §6.4; NFPA 13-2019 §16.12.3).',
  'HYDROSTATIC TEST: ALL NEW SYSTEM PIPING SHALL BE TESTED AT 200 PSI (OR 50 PSI ABOVE THE MAXIMUM STATIC PRESSURE WHERE THAT EXCEEDS 150 PSI) FOR 2 HOURS WITHOUT LEAKAGE (NFPA 13-2019 §25.2.1).',
  'PIPE SIZES ARE NOMINAL (INCHES). ELEVATIONS ARE IN METRES FROM THE GROUND FLOOR FFL. DIMENSIONS ON PLANS ARE IN MILLIMETRES UNLESS NOTED. THIS SET IS A DESIGN SET: THE CONTRACTOR SHALL PREPARE SHOP DRAWINGS (FITTINGS, CUT LENGTHS, HANGERS) AND VERIFY ALL FIELD DIMENSIONS BEFORE FABRICATION.',
  'EVERY SYMBOL IS A BLOCK WITH ATTRIBUTES TAG, SIZE, MODEL AND REMARKS (HEADS ADD K, TEMP AND ORIENT): THE DWG / DXF CAN BE QUANTIFIED WITH DATAEXTRACTION OR ATTEXT.',
  'DESIGN BY THE FIRE PROTECTION ENGINEER OF RECORD; CHECKED AND APPROVED BY ______________________   DATE ____________   AHJ APPROVAL ______________________'
];

const LINETYPE_TEXT: Record<string, string> = { CONTINUOUS: 'CONTINUOUS', DASHED: 'DASHED', HIDDEN: 'HIDDEN', CENTER: 'CENTRE', PHANTOM: 'PHANTOM' };

/**
 * Draw FP-001. `blocks` are the library blocks used by the other sheets, `layers` the layer names those sheets use.
 * Annotation blocks (tag bubble, level marker, section mark, north arrow) are not listed.
 */
export function drawLegendSheet(c: Ctx, blocks: string[], layers: string[]): void {
  const { b, sheet } = c;
  const s = sheet.scale;
  const X = (v: number): number => PX(c, v);
  const Y = (v: number): number => PY(c, v);
  sheetTitle(c, 32, 572, 'LEGEND, SYMBOLS, ABBREVIATIONS & GENERAL NOTES', 'NOT TO SCALE');
  // left-aligned text as centred text whose symmetric box stays inside the frame (the sheet containment rule)
  const ltext = (x: number, y: number, h: number, str: string): void => {
    const cx = Math.max(x + (CW * h * str.length) / 2, FRAME.x0 + 2 + 0.6 * h * str.length);
    b.text('FP-ANNO', X(cx), Y(y), h, str, { align: 'center', vAlign: 'middle' });
  };

  // ── symbols by category, flowing over columns ──────────────────────────────────────────────
  const names = sortBlocks(blocks);
  const colW = 182;
  const x0 = 24;
  const yTop = 550;
  const yBottom = 20;
  const rowH = 11.5;
  const hdrH = 8;
  const th = 2.3;
  const maxChars = Math.floor((colW - 30) / (CW * th));
  let col = 0;
  let y = yTop;
  const ensure = (need: number): void => {
    if (y - need < yBottom && col < 1) {
      col++;
      y = yTop;
    }
  };
  let lastCat: SymbolCategory | null = null;
  ltext(x0, yTop + 5, 3.2, 'SYMBOLS (NFPA 170) - BLOCKS USED IN THIS SET');
  for (const n of names) {
    const d = symbolDef(n);
    if (d.category !== lastCat) {
      ensure(hdrH + rowH);
      const xh = x0 + col * colW;
      ltext(xh, y - hdrH / 2, 2.8, CATEGORY_TITLE[d.category]);
      b.line('FP-TABL', X(xh), Y(y - hdrH + 1), X(xh + colW - 6), Y(y - hdrH + 1));
      y -= hdrH;
      lastCat = d.category;
    }
    const bb = entitiesBBox([{ kind: 'insert', layer: 'FP-VALV', block: n, x: 0, y: 0, rotationDeg: 0, scale: 1, attrs: {} }]);
    const rh = Math.max(rowH, bb.maxY - bb.minY + 4, 2 * Math.max(Math.abs(bb.minY), Math.abs(bb.maxY)) + 3);
    ensure(rh);
    const xr = x0 + col * colW;
    const yc = y - rh / 2;
    b.insert(n, X(xr + 12), Y(yc), 0, { TAG: '', SIZE: '', MODEL: '', REMARKS: '' }, s);
    const label = wrapText(d.label, maxChars).slice(0, 2);
    const ref = wrapText(d.reference, Math.floor((colW - 30) / (CW * 1.8))).slice(0, 1);
    const lines = [...label.map((t) => ({ t, h: th })), ...ref.map((t) => ({ t, h: 1.8 }))];
    const total = lines.reduce((a, l) => a + l.h * 1.35, 0);
    let yy = yc + total / 2;
    lines.forEach((l) => {
      yy -= (l.h * 1.35) / 2;
      ltext(xr + 26, yy, l.h, l.t);
      yy -= (l.h * 1.35) / 2;
    });
    y -= rh;
  }

  // ── line types and layers ───────────────────────────────────────────────────────────────────
  const xm = 392;
  const used = FP_LAYERS.filter((l) => layers.includes(l.name) && !/^FP-(TBLK|TABL|ANNO|DIMS)$/.test(l.name));
  const lw = 5.5;
  let ym = 560;
  ltext(xm, ym, 3.2, 'LINE TYPES AND LAYERS');
  ym -= 7;
  const lthh = 2.1;
  ltext(xm, ym, lthh, 'SAMPLE');
  ltext(xm + 34, ym, lthh, 'LAYER');
  ltext(xm + 68, ym, lthh, 'DESCRIPTION');
  ltext(xm + 128, ym, lthh, 'WEIGHT / TYPE');
  b.line('FP-TABL', X(xm), Y(ym - 2.5), X(xm + 154), Y(ym - 2.5));
  ym -= 6;
  for (const l of used) {
    b.line(l.name, X(xm), Y(ym), X(xm + 28), Y(ym));
    ltext(xm + 34, ym, lthh, l.name);
    ltext(xm + 68, ym, lthh, l.description.toUpperCase().slice(0, 34));
    ltext(xm + 128, ym, lthh, `${l.lineweightMm.toFixed(2)} MM ${LINETYPE_TEXT[l.linetype] ?? l.linetype}`);
    ym -= lw;
  }

  // ── abbreviations ───────────────────────────────────────────────────────────────────────────
  const rows: string[][] = [['ABBR.', 'MEANING'], ...ABBREVIATIONS.map(([a, m]) => [a, m])];
  const cols = [20, 94];
  const tbl = measureTable(cols, rows, { th: 2.1, title: 'ABBREVIATIONS' });
  const yAbbr = Math.min(ym - 6, 560);
  if (yAbbr - tbl.h > 24) drawTable(c, xm, yAbbr, cols, rows, { th: 2.1, title: 'ABBREVIATIONS' });
  else {
    const half = Math.ceil(ABBREVIATIONS.length / 2);
    const r1: string[][] = [['ABBR.', 'MEANING'], ...ABBREVIATIONS.slice(0, half).map(([a, m]) => [a, m])];
    const r2: string[][] = [['ABBR.', 'MEANING'], ...ABBREVIATIONS.slice(half).map(([a, m]) => [a, m])];
    const cw = [14, 52];
    drawTable(c, xm, yAbbr, cw, r1, { th: 1.9, title: 'ABBREVIATIONS' });
    drawTable(c, xm + 70, yAbbr, cw, r2, { th: 1.9, title: 'ABBREVIATIONS (CONT.)' });
  }

  // ── general notes ───────────────────────────────────────────────────────────────────────────
  const xn = 655;
  drawNotes(c, xn, TBLK.y1 + 484, FRAME.x1 - xn - 4, 'GENERAL NOTES', GENERAL_NOTES, 2.0);
}
