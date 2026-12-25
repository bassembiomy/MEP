/** Plumbing drawing set. */
import { TANK_FAMILIES } from '../plantRoom';
import { DrawingBuilder } from '../../fireProtection/drawing/drawingBuilder';
import type { Drawing, SheetInfo } from '../../fireProtection/drawing/drawingTypes';
import { type SheetCtx, type Tbl, drawNotes, drawSymbolLegend, drawTable, fitsSheet, notesHeight, packTables, wrapText } from '../../fireProtection/drawing/sheetKit';
import { titleBlock } from '../../fireProtection/drawing/symbols';
import { CODES, FIXTURES, clause, codeBasis, dfuOf, tableSet, wsfuOf } from '../codes';
import { range } from '../design';
import { countsOf } from '../floors';
import { PIPE_NAMES, drainLabel } from '../pipes';
import type { FixtureType, PlumbingDesign, PlumbingProject, PumpSet } from '../plTypes';
import { groundCells, pumpRoomCells, typicalCells } from './plDetails';
import { type CellSpec, P_LAYERS, P_SYMBOLS, type PlSheetData, cellScale, chunk, drawCells, layerName, lvl, mk, renameLayers } from './plKit';
import { drawDrainPlan, drawProfile, drawSitePlan, drawWaterPlan, hasDrains, hasWater, planScale, profileScale, siteScale } from './plPlans';
import { drainPages, drawDrainRiser, drawWaterRiser, waterPages } from './plRisers';

const GAP = 5000;

export function generatePlumbingDrawings(p: PlumbingProject, d: PlumbingDesign, date = new Date().toISOString().slice(0, 10)): Drawing {
  if (d.water.totalUnits === 0) throw new Error('Enter or place fixtures before making plumbing sheets.');
  const x: PlSheetData = { p, d };
  const b = new DrawingBuilder(`PLUMBING - ${p.name}`, P_LAYERS);
  const sheets: SheetInfo[] = [];
  let ox = 0;
  const open = (number: string, title: string, scale: number, scaleText = `1:${scale}`): SheetCtx => {
    const sheet: SheetInfo = { number, title, scale, paper: 'A1', paperWidthMm: 841, paperHeightMm: 594, originX: ox, originY: 0 };
    ox += 841 * scale + GAP;
    sheets.push(sheet);
    titleBlock(b, sheet, { project: p.name, projectNumber: p.number, drawingTitle: title, sheetNumber: number, scaleText, date, drawnBy: p.designer, checkedBy: '', standards: codeBasis(p.code, p.settings) });
    return { b, sheet };
  };
  drawFront(open('P-001', 'LEGEND, DESIGN CRITERIA & GENERAL NOTES', 10, 'NTS'), x);
  let no = 101;
  for (const l of p.levels) if (p.shafts.length && hasWater(x, l)) drawWaterPlan(open(`P-${no++}`, `WATER SUPPLY PLAN - ${l.name.toUpperCase()}`, planScale(x, l)), x, l);
  no = 201;
  for (const l of p.levels) if (hasDrains(x, l)) drawDrainPlan(open(`P-${no++}`, `DRAINAGE PLAN - ${l.name.toUpperCase()}`, planScale(x, l)), x, l);
  if (d.drainage.chambers.length && d.drainage.stacks.length) {
    drawSitePlan(open('P-301', 'OUTSIDE DRAINAGE PLAN', siteScale(x)), x);
    const [s, v] = profileScale(x);
    drawProfile(open('P-302', 'OUTSIDE DRAINAGE LONGITUDINAL SECTION', s, `H 1:${s} V 1:${v}`), x, v);
  }
  no = 401;
  for (const list of waterPages(x)) drawWaterRiser(open(`P-${no++}`, 'WATER RISER DIAGRAM', 10, 'NTS'), x, list);
  drainPages(x).forEach((list, i) => drawDrainRiser(open(`P-${no++}`, 'DRAINAGE RISER DIAGRAM', 10, 'NTS'), x, list, i === 0));
  no = 501;
  const details = (title: string, cells: CellSpec[], cols: number): void => {
    for (let i = 0; i < cells.length; i += cols * 2) {
      const part = cells.slice(i, i + cols * 2);
      const s = cellScale(part, cols);
      drawCells(open(`P-${no++}`, title, s), part, cols);
    }
  };
  details('WATER TANKS AND PUMPS', pumpRoomCells(x), 2);
  details('SUMP PIT, INTERCEPTOR AND CHAMBER', groundCells(x), 2);
  details('INSTALLATION DETAILS', typicalCells(x), 3);
  let page = 0;
  const next = (): SheetCtx => open(page === 0 ? 'P-601' : `P-601${String.fromCharCode(64 + page)}`, `SCHEDULES AND CALCULATIONS${page ? ` (${page + 1})` : ''}`, 10, 'NTS');
  const nextPage = (): SheetCtx => {
    page++;
    return next();
  };
  const start = next();
  const end = packTables(start, scheduleTables(x), nextPage);
  const notes = [
    ...d.checks.filter((q) => q.status !== 'PASS').map((q) => `${q.status === 'FAIL' ? 'TO CORRECT' : 'REVIEW'} - ${q.title}: ${q.detail}`),
    'Water use per person, storage time, rainfall, garage flow and chamber sizes are design assumptions, not code values.',
    'Pump heads and motor sizes are for selection. Confirm them with the curves of the chosen manufacturer.',
    'Issued for review. A licensed engineer must check and approve these drawings before submission and construction.'
  ];
  let { page: c, y } = end;
  if (!fitsSheet(28, y, 600, notesHeight(28, 600, notes, 3))) {
    c = nextPage();
    y = 574;
  }
  drawNotes(c, 28, y, 600, 'REVIEW NOTES', notes, 3);
  return renameLayers(b.build(sheets));
}

function drawFront(c: SheetCtx, x: PlSheetData): void {
  const { p, d } = x;
  const s = p.settings;
  const used = new Set<string>(p.levels.flatMap((l) => (Object.entries(countsOf(l)) as [FixtureType, number][]).filter(([, n]) => n > 0).map(([t]) => `P-FIXT-${FIXTURES[t].tag}`)));
  const lg = drawSymbolLegend(c, 28, 574, 92, {
    blocks: P_SYMBOLS.map((q) => q.name).filter((n) => used.has(n) || n.startsWith('P-VALV') || n === 'P-PUMP'),
    lines: [['P-DOMW-COLD', 'COLD WATER'], ['P-DOMW-HOTW', 'HOT WATER'], ['P-SANR-PIPE', 'SOIL AND WASTE'], ['P-SANR-VENT', 'VENT'], ['P-SANR-PUMP', 'PUMPED DISCHARGE'], ['P-STRM-PIPE', 'RAIN WATER']]
  });
  const layers = mk('LAYERS', [['LAYER', 'DESCRIPTION', 'LINEWEIGHT'], ...P_LAYERS.map((l) => [layerName(l.name), l.description.toUpperCase(), `${l.lineweightMm.toFixed(2)} mm`])], 2.5);
  if (574 - lg.h - 8 > 200) drawTable(c, 28, 574 - lg.h - 8, layers.cols, layers.rows, { title: layers.title, th: layers.th });
  const criteria = mk('DESIGN CRITERIA', [
    ['ITEM', 'VALUE'],
    ['CODE', wrapText(codeBasis(p.code, s), 38).join('\n')],
    ['LOCATION', p.location.toUpperCase() || 'NOT ENTERED'],
    ['FLOORS', `${d.storeys.filter((q) => !q.below).length} ABOVE, ${d.storeys.filter((q) => q.below).length} BELOW GROUND`],
    ['POPULATION', String(d.water.people)],
    ['WATER USE', `${s.litresPerPerson} L PER PERSON A DAY`],
    ['STORAGE', `${s.storageDays} DAY(S)`],
    ['HIGHEST STATIC PRESSURE', `${s.maxStaticBar} bar`],
    ['WATER VELOCITY', `COLD ${s.coldVelocity} m/s, HOT ${s.hotVelocity} m/s MAX.`],
    ['WATER PIPE', PIPE_NAMES[s.pipe].toUpperCase()],
    ['DRAIN PIPE', 'uPVC, OUTSIDE DIAMETER'],
    ['HOT WATER', s.hot === 'none' ? 'NONE' : `${s.hot === 'central' ? 'CENTRAL PLANT' : 'ELECTRIC HEATERS'}, ${s.hotTemp} C`],
    ['RAINFALL', `${s.rainfall} mm/h`]
  ]);
  const cr = drawTable(c, 240, 574, criteria.cols, criteria.rows, { title: criteria.title, th: criteria.th });
  const abbr = mk('ABBREVIATIONS', [['ABBR.', 'MEANING'], ['BP', 'BOOSTER PUMP'], ['CL', 'COVER LEVEL'], ['CWS', 'COLD WATER SUPPLY'], ['DFU', 'DRAINAGE FIXTURE UNIT'], ['GWT', 'GROUND WATER TANK'], ['HWS', 'HOT WATER SUPPLY'], ['IC', 'INSPECTION CHAMBER'], ['IL', 'INVERT LEVEL'], ['RL', 'RAIN LEADER'], ['RWT', 'ROOF WATER TANK'], ['SH', 'SHAFT'], ['SWS', 'SOIL AND WASTE STACK'], ['TP', 'TRANSFER PUMP'], ['VTR', 'VENT THROUGH ROOF'], ['WSFU', 'WATER SUPPLY FIXTURE UNIT'], ['Z', 'PRESSURE ZONE']]);
  drawTable(c, 240, 574 - cr.h - 8, abbr.cols, abbr.rows, { title: abbr.title, th: abbr.th });
  const note = CODES[p.code].note;
  drawNotes(c, 460, 574, 362, 'GENERAL NOTES', [
    ...(note ? [note] : []),
    'Read these drawings with the architectural, structural, HVAC, fire protection and electrical drawings. Report conflicts before work starts.',
    'Check all dimensions and levels on site. Do not scale from the drawings.',
    'All materials in contact with drinking water must be approved for it.',
    'Submit pipes, valves, fixtures, pumps, heaters and tanks for approval before ordering.',
    'Test water pipes at 1.5 times the working pressure, not less than the pressure in the code, before they are covered.',
    'Test drains with water before they are covered (3 m head, or as the code asks).',
    'Flush and disinfect the water system and the tanks before use.',
    'Protect every outlet with an air gap or a backflow preventer.',
    `Keep the water pressure at the outlets below ${s.maxStaticBar} bar (${clause(p.code, s, 'pressure')}).`,
    `Lay drains to the falls on the plans (${clause(p.code, s, 'slope')}).`,
    `Vent every trap (${clause(p.code, s, 'vent')}).`,
    'Pass pipes through walls and floors in sleeves; seal fire rated penetrations with approved material.',
    'Support pipes to the manufacturer\'s spacing; keep plastic pipe free to expand.',
    'Issued for review. A licensed engineer must check and approve these drawings before submission and construction.'
  ], 3);
}

const n1 = (v: number): string => v.toFixed(1);
export function scheduleTables(x: PlSheetData): Tbl[] {
  const { p, d } = x;
  const w = d.water;
  const g = d.drainage;
  const set = tableSet(p.code, p.settings);
  const out: Tbl[] = [];
  const pumps: [PumpSet, string][] = [
    ...(w.transfer ? [[w.transfer, 'GROUND TANK ROOM'] as [PumpSet, string]] : []),
    ...w.zones.filter((z) => z.pumps).map((z) => [z.pumps!, z.kind === 'booster' ? 'GROUND TANK ROOM' : 'ROOF'] as [PumpSet, string]),
    ...w.zones.filter((z) => z.heater).map((z) => [z.heater!.pump, z.kind === 'booster' ? 'GROUND TANK ROOM' : 'ROOF'] as [PumpSet, string]),
    ...g.sumps.map((q) => [q.pumps, 'LOWEST LEVEL'] as [PumpSet, string])
  ];
  if (pumps.length) out.push(...chunk('PUMP SCHEDULE', ['TAG', 'SERVICE', 'LOCATION', 'DUTY +\nSTANDBY', 'FLOW EACH\nL/s', 'HEAD\nm', 'MOTOR\nkW', 'VESSEL\nL'], pumps.map(([q, at]) => [q.tag, q.service.toUpperCase(), at, `${q.duty} + ${q.standby}`, q.flowEach.toFixed(2), n1(q.headM), String(q.motorKw), q.vesselL ? String(q.vesselL) : '-'])));
  out.push(mk('TANK SCHEDULE', [['TAG', 'MATERIAL', 'NET VOLUME\nm3', 'LENGTH x WIDTH x WATER DEPTH\nm', 'COMPARTMENTS', 'OVERFLOW', 'DRAIN'], ...[w.ground, ...(w.roof ? [w.roof] : [])].map((t) => [t.tag, TANK_FAMILIES[t.material].name.toUpperCase(), n1(t.volumeM3), t.round ? `${t.round} TANKS, ${t.depth.toFixed(2)} DEEP` : `${t.length.toFixed(2)} x ${t.width.toFixed(2)} x ${t.depth.toFixed(2)}`, String(t.compartments), drainLabel(t.overflowIn), drainLabel(t.drainIn)])]));
  out.push(mk('PRESSURE ZONES', [['ZONE', 'SUPPLY', 'FLOORS', 'WSFU', 'FLOW\nL/s', 'MAIN', 'MAX. STATIC\nbar', 'MIN. FLOW PRESSURE\nbar'], ...w.zones.map((z) => [z.tag, z.kind === 'gravity' ? 'GRAVITY, ROOF TANK' : z.kind === 'booster' ? 'BOOSTER, GROUND TANK' : 'BOOSTER, ROOF TANK', wrapText(range(d, z.storeys).toUpperCase(), 34).join('\n'), n1(z.units), z.flow.toFixed(2), z.main.label, Math.max(...z.pressures.map((q) => q.staticBar)).toFixed(2), Math.min(...z.pressures.map((q) => q.residualBar)).toFixed(2)])]));
  const heat = w.zones.filter((z) => z.heater).map((z) => [z.heater!.tag, z.tag, String(z.heater!.storageL), z.heater!.powerKw.toFixed(0), z.heater!.recoveryLph.toFixed(0), z.heater!.returnLabel]);
  if (heat.length) out.push(mk('CENTRAL WATER HEATERS', [['TAG', 'ZONE', 'STORAGE\nL', 'POWER\nkW', 'RECOVERY\nL/h', 'RETURN'], ...heat]));
  if (w.localHeaters.length) out.push(mk('ELECTRIC WATER HEATERS', [['SERVES', 'SIZE\nL', 'POWER\nkW', 'QTY'], ...w.localHeaters.map((h) => [h.type.toUpperCase(), String(h.litres), String(h.kw), String(h.qty)])]));
  const counts = new Map<string, [FixtureType, boolean, number]>();
  for (const st of d.storeys) {
    const l = p.levels.find((q) => q.id === st.levelId)!;
    for (const [t, n] of Object.entries(countsOf(l)) as [FixtureType, number][]) {
      if (n > 0) counts.set(`${t}${l.publicUse}`, [t, l.publicUse, (counts.get(`${t}${l.publicUse}`)?.[2] ?? 0) + n]);
    }
  }
  out.push(mk('FIXTURE SCHEDULE', [['TAG', 'FIXTURE', 'USE', 'QTY', 'WSFU\nCOLD / HOT / TOTAL', 'DFU', 'TRAP'], ...[...counts.values()].map(([t, pub, n]) => {
    const u = wsfuOf(t, pub, set);
    return [FIXTURES[t].tag, FIXTURES[t].label.toUpperCase(), pub ? 'PUBLIC' : 'PRIVATE', String(Math.round(n)), u[2] ? u.map((q) => +q.toFixed(2)).join(' / ') : '-', String(dfuOf(t, pub, set) || '-'), FIXTURES[t].trapIn ? drainLabel(FIXTURES[t].trapIn) : '-'];
  })]));
  if (g.stacks.length) out.push(...chunk('STACK SCHEDULE', ['TAG', 'SHAFT', 'DFU', 'STACK', 'VENT', 'BUILDING\nDRAIN'], g.stacks.map((q) => [q.tag, q.shaftTag, n1(q.units), drainLabel(q.sizeIn), drainLabel(q.ventIn), drainLabel(q.baseIn)])));
  if (g.chambers.length && g.stacks.length) out.push(...chunk('INSPECTION CHAMBERS', ['TAG', 'COVER\nm', 'INVERT\nm', 'DEPTH\nm', 'SIZE\nmm', 'DFU', 'PIPE OUT', 'FALL\n%', 'LENGTH\nm', 'FULL FLOW VELOCITY\nm/s'], g.chambers.map((q) => [q.tag, lvl(q.ground), lvl(q.invert), q.depth.toFixed(2), q.size, q.units.toFixed(0), drainLabel(q.next.sizeIn), String(q.next.slope), n1(q.next.length), q.next.velocity.toFixed(2)])));
  const len = new Map<string, number>();
  for (const l of p.levels) for (const q of d.floorPipes[l.id] ?? []) {
    const k = `${q.service === 'cold' ? 'COLD WATER' : q.service === 'hot' ? 'HOT WATER' : 'SOIL AND WASTE'}|${q.label}`;
    len.set(k, (len.get(k) ?? 0) + q.length * l.count);
  }
  for (const z of w.zones) for (const r of z.risers) for (const q of r.segments) {
    const k = `${r.service === 'cold' ? 'COLD WATER' : 'HOT WATER'}|${q.label}`;
    len.set(k, (len.get(k) ?? 0) + q.length);
  }
  for (const q of g.stacks) for (const [k, v] of [[`SOIL AND WASTE|${drainLabel(q.sizeIn)}`, q.height], [`VENT|${drainLabel(q.ventIn)}`, q.height]] as const) len.set(k, (len.get(k) ?? 0) + v);
  const num = (k: string): number => parseFloat(k.replace(/^.*\D(?=\d+$)/, ''));
  const rows = [...len].sort(([a], [b]) => a.split('|')[0].localeCompare(b.split('|')[0]) || num(a) - num(b)).map(([k, v]) => [...k.split('|'), String(Math.ceil(v))]);
  if (rows.length) out.push(...chunk('PIPE QUANTITIES', ['SERVICE', 'SIZE', 'LENGTH\nm'], rows));
  const calc = d.calc.filter((q) => ['Design basis', 'Storage tanks', 'Water demand', 'Rain water', 'Garage drainage'].includes(q.title) || q.title.includes('sump'));
  out.push(...chunk('CALCULATION SUMMARY', ['ITEM', 'BASIS', 'RESULT'], calc.flatMap((q) => q.rows.map((r) => [r.item.toUpperCase(), wrapText(r.basis, 44).join('\n'), wrapText(r.value, 44).join('\n')])), 18));
  return out;
}
