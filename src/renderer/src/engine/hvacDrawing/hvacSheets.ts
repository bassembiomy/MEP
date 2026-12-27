/** HVAC drawing set: M-001 legend and criteria, M-101..103 plans, M-501 details, M-601 schedules. */
import { DrawingBuilder } from '../fireProtection/drawing/drawingBuilder';
import type { Drawing, SheetInfo } from '../fireProtection/drawing/drawingTypes';
import { type SheetCtx, type Tbl, PX, PY, arrowLine, autoCols, drawNotes, drawSymbolLegend, drawTable, fitsSheet, notesHeight, packTables, wrapText } from '../fireProtection/drawing/sheetKit';
import { titleBlock } from '../fireProtection/drawing/symbols';
import { catalogOf, ductQuantities, flowForDisplay, flowUnit, heatText, pressureText, requiredEsp, supplyFlow } from './hvacData';
import { drawFittingDetails, drawHvacDetails } from './hvacDetails';
import { fittingSchedule } from '../ducts/ductGeometry';
import { mmPerPixel, zoneDuctGeometry } from './components';
import { HVAC_SYMBOLS, M_LAYERS, layerName, renameLayers } from './hvacKit';
import { GARAGE_BASES, STAIR_BASES, type Stair, type StairResult, designGarage, designStair } from '../smoke/smokeControl';
import { fToC } from '../units';
import { designCondensate } from '../hvacCondensate';
import { designChilledWater } from '../chilledWater/chwDesign';
import { drawChilledWaterSheets } from './chwSheets';
import { type HvacDrawingInput, type HvacPlanLevel, type PlanModel, drawDuctPlan, drawChilledWaterPlan, drawEquipmentPlan, drawSettingOutPlan, pickHvacScale, planModel } from './hvacPlan';
import { outdoorUnitsOf, sizeText, terminalKey, terminalsOf, unitsOf } from './tags';

export type { HvacDrawingInput } from './hvacPlan';

const GAP = 5000;
const STANDARDS = 'ASHRAE 62.1 / ASHRAE HANDBOOK FUNDAMENTALS / SMACNA / IMC';

export interface HvacSetInput {
  project: HvacDrawingInput['project'];
  /** Lowest level first. */
  levels: HvacPlanLevel[];
}

/** One set for the building: plans per level (three sheets each), then details and schedules. */
export function generateHvacDrawings(input: HvacSetInput | HvacDrawingInput, date = new Date().toISOString().slice(0, 10)): Drawing {
  const levels = ('levels' in input ? input.levels : [{ name: '', zones: input.zones, background: input.background }])
    .map((l) => ({ ...l, zones: l.zones.filter((z) => z.points.length >= 6) }))
    .filter((l) => l.zones.length > 0);
  if (levels.length === 0) throw new Error('Draw at least one room before making HVAC sheets.');
  const several = levels.length > 1;
  // in the schedules a room is named with its level
  const m = planModel({ project: input.project, zones: levels.flatMap((l) => l.zones.map((z) => (several ? { ...z, name: `${l.name} - ${z.name}` } : z))) });
  const b = new DrawingBuilder(`HVAC - ${input.project.name}`, M_LAYERS);
  const sheets: SheetInfo[] = [];
  let ox = 0;
  const open = (number: string, title: string, scale: number, scaleText = `1:${scale}`): SheetCtx => {
    const sheet: SheetInfo = { number, title, scale, paper: 'A1', paperWidthMm: 841, paperHeightMm: 594, originX: ox, originY: 0 };
    ox += 841 * scale + GAP;
    sheets.push(sheet);
    titleBlock(b, sheet, { project: input.project.name, projectNumber: input.project.number ?? '', drawingTitle: title, sheetNumber: number, scaleText, date, drawnBy: input.project.designer ?? '', checkedBy: '', standards: STANDARDS });
    return { b, sheet };
  };
  drawFrontSheet(open('M-001', 'HVAC LEGEND, DESIGN CRITERIA & GENERAL NOTES', 10, 'NTS'), m);
  const condensate = designCondensate(levels.map((l, i) => ({ id: String(i), zones: l.zones })), input.project);
  const elevation = (l: (typeof levels)[number], i: number): number => ('elevation' in l && typeof l.elevation === 'number' ? l.elevation : i * 3.5);
  const chw = designChilledWater(levels.map((l, i) => ({ id: String(i), zones: l.zones, elevation: elevation(l, i) })), input.project);
  let sheetNo = 101;
  for (const level of levels) {
    const lm = planModel({ project: input.project, zones: level.zones, background: level.background }, m.zones);
    if (condensate) lm.condensate = { design: condensate, level: condensate.levels[levels.indexOf(level)], lowest: condensate.levels.findIndex((q) => q.drops.length) === levels.indexOf(level) };
    const scale = pickHvacScale(lm);
    const plan = (title: string, draw: (c: SheetCtx, model: PlanModel) => unknown): void => {
      draw(open(`M-${sheetNo++}`, several ? `${title} - ${level.name.toUpperCase()}` : title, scale), lm);
    };
    if (level.zones.some((z) => z.ducts.length > 0 || terminalsOf(z).length > 0)) plan('DUCTWORK LAYOUT PLAN', drawDuctPlan);
    if (level.zones.some((z) => terminalsOf(z).length > 0 || z.systemType === 'cassette')) plan('AIR TERMINAL SETTING-OUT PLAN', drawSettingOutPlan);
    if (level.zones.some((z) => unitsOf(z).length > 0)) plan('EQUIPMENT & REFRIGERANT PIPING PLAN', drawEquipmentPlan);
    const pipes = chw?.levels[levels.indexOf(level)];
    if (chw && pipes?.units.length) {
      const last = chw.settings.place === 'roof' ? chw.levels.reduce((a, l, i) => (l.units.length ? i : a), 0) : chw.levels.findIndex((l) => l.units.length);
      lm.chilledWater = { design: chw, level: pipes, plantHere: levels.indexOf(level) === last };
      plan('CHILLED WATER PIPING PLAN', drawChilledWaterPlan);
    }
  }
  drawHvacDetails(open('M-501', 'HVAC INSTALLATION DETAILS', 10, '1:10'), m);
  if (m.zones.some((z) => z.ducts.length > 0)) drawFittingDetails(open('M-502', 'DUCT FITTING DETAILS', 10, '1:10'));
  let page = 1;
  drawSchedules(open('M-601', 'HVAC SCHEDULES', 10, 'NTS'), m, () => open(`M-601${String.fromCharCode(64 + page++)}`, `HVAC SCHEDULES (${page})`, 10, 'NTS'));
  drawSmokeSheets(open, input.project);
  if (chw) drawChilledWaterSheets(open, chw, levels.map((l, i) => ({ name: l.name || 'FLOOR', elevation: elevation(l, i) })));
  return renameLayers(b.build(sheets));
}

/** M-701: garage ventilation and stair pressurization, only when the project has them. */
function drawSmokeSheets(open: (number: string, title: string, scale: number, scaleText?: string) => SheetCtx, p: HvacDrawingInput['project']): void {
  const tables = smokeTables(p);
  if (!tables.length) return;
  let n = 1;
  const next = (): SheetCtx => open(n === 1 ? 'M-701' : `M-701${String.fromCharCode(63 + n)}`, `GARAGE VENTILATION & STAIR PRESSURIZATION${n++ === 1 ? '' : ' (CONT.)'}`, 10, 'NTS');
  let { page, y } = packTables(next(), tables, next);
  const notes = [
    'Exhaust fans, supply fans and their cables need a secondary power supply. Start them from the fire alarm system, with a manual switch at the fire command centre (SCDF Fire Code 7.4.3).',
    'Smoke exhaust fans shall run at 250 deg C for 2 hours, or longer where the local authority requires it (SCDF Fire Code 7.4.3h).',
    'Fresh air intakes shall be at least 5 m from exhaust discharges (SCDF Fire Code 7.4.3d).',
    'Stop the stair fan on smoke in its air intake. Fit a pressure sensor and a relief damper or a variable speed drive.',
    'Measure the pressure, the door opening force and the air velocity through open doors on site, with all systems running.',
    'Fan pressures are design allowances. Calculate them again for the installed ducts.',
    'The limits come from the code named in the tables. Confirm them with the local civil defence before construction.'
  ];
  if (!fitsSheet(28, y, 600, notesHeight(28, 600, notes, 3))) { page = next(); y = 574; }
  y -= drawNotes(page, 28, y, 600, 'NOTES', notes, 3) + 14;
  const stairs = p.smoke?.stairs ?? [];
  stairs.forEach((s, i) => {
    // five diagrams side by side on a sheet
    if (i > 0 && i % 5 === 0) y = 0;
    if (y < 190) { page = next(); y = 566; }
    drawStairDiagram(page, 60 + (i % 5) * 118, y, s, `SPF-${i + 1}`, designStair(s, p.units === 'metric' ? p.outdoorDb : fToC(p.outdoorDb)));
  });
}

/** Principle of one pressurized stair, 160 mm high on paper, not to scale. Long stairs are drawn with a break. */
function drawStairDiagram(c: SheetCtx, x: number, top: number, s: Stair, tag: string, r: StairResult): void {
  const b = c.b;
  const X = (v: number): number => PX(c, x + v);
  const Y = (v: number): number => PY(c, top - v);
  const line = (x1: number, y1: number, x2: number, y2: number, layer = 'M-DUCT-SUPL'): void => b.line(layer, X(x1), Y(y1), X(x2), Y(y2));
  const text = (tx: number, ty: number, t: string, h = 2.5, align: 'left' | 'center' = 'left'): void => b.text('FP-ANNO', X(tx), Y(ty), h, t, { align });
  text(20, 4, `${tag}  ${s.name.toUpperCase()}`, 3.5, 'center');
  // fan on the roof and the supply shaft
  b.circle('M-DUCT-SUPL', X(-8), Y(18), 5 * c.sheet.scale);
  text(-8, 19, 'M', 3, 'center');
  text(2, 13, `${r.fanM3s.toFixed(2)} m3/s, ${s.fanPa} Pa, ${r.fanKw} kW`);
  line(-11, 23, -11, 146);
  line(-5, 23, -5, 146);
  line(-11, 146, -5, 146);
  // stair
  const shown = Math.min(s.storeys, 6);
  const cut = s.storeys > shown;
  const h = 126 / shown;
  b.rect('M-DETL', X(0), Y(150), 40 * c.sheet.scale, 126 * c.sheet.scale);
  for (let i = 0; i < shown; i++) {
    const y0 = 24 + i * h;
    const base = y0 + h;
    const storey = i < shown - 1 || !cut ? s.storeys - i : 1;
    if (i > 0) line(0, y0, 40, y0, 'M-DETL');
    for (let k = 0; k < 6; k++) { line(6 + k * 3, base - (k * h) / 9, 6 + k * 3, base - ((k + 1) * h) / 9, 'M-DETL'); line(6 + k * 3, base - ((k + 1) * h) / 9, 9 + k * 3, base - ((k + 1) * h) / 9, 'M-DETL'); }
    line(38, base, 38, base - h * 0.55, 'M-DETL');
    text(43, base - 2, i === shown - 1 && cut ? `STOREY 1 (${s.storeys} IN ALL)` : `STOREY ${storey}`, 2.5);
    if (i % Math.max(1, Math.round((s.storeys / s.injections) * (shown / s.storeys))) === 0) arrowLine(b, [X(-5), Y(y0 + h / 2)], [X(3), Y(y0 + h / 2)], c.sheet.scale, 'M-DUCT-SUPL');
  }
  text(43, 27, `RELIEF ${r.reliefM2.toFixed(2)} m2`);
  text(43, 32, `${r.minPa.toFixed(0)} - ${r.maxPa.toFixed(0)} Pa, DOORS CLOSED`);
  text(0, 156, `${s.injections} INJECTION POINTS, ${r.injectionM3s.toFixed(2)} m3/s EACH. NOT TO SCALE.`);
}

export function smokeTables(p: HvacDrawingInput['project']): Tbl[] {
  const out: Tbl[] = [];
  const f = (v: number, d = 2): string => v.toFixed(d);
  const summer = p.units === 'metric' ? p.outdoorDb : fToC(p.outdoorDb);
  const garages = (p.smoke?.garages ?? []).map((g) => ({ g, r: designGarage(g) }));
  const stairs = (p.smoke?.stairs ?? []).map((s) => ({ s, r: designStair(s, summer) }));
  if (garages.length) {
    out.push(...chunk('GARAGE VENTILATION', ['GARAGE', 'AREA\nm2', 'HEIGHT\nm', 'DAILY\nm3/s', 'SMOKE\nm3/s', 'SMOKE\nACH', 'BASIS'], garages.map(({ g, r }) => [g.name.toUpperCase(), String(g.areaM2), f(g.heightM), f(r.dailyM3s), f(r.smokeM3s), String(g.smokeAch), GARAGE_BASES[g.basis].ref.toUpperCase()])));
    out.push(...chunk('GARAGE FANS', ['TAG', 'SERVICE', 'QTY', 'AIRFLOW\nm3/s', 'PRESSURE\nPa', 'MOTOR\nkW'], garages.flatMap(({ g, r }, i) => {
      const n = String(Math.max(1, Math.round(g.exhaustFans)));
      return [[`EF-G${i + 1}`, `${g.name.toUpperCase()} SMOKE EXHAUST`, n, f(r.fanM3s), String(g.fanPa), String(r.fanKw)], ...(r.supplyM3s ? [[`SF-G${i + 1}`, `${g.name.toUpperCase()} SUPPLY`, n, f(r.supplyM3s / Number(n)), String(g.fanPa), String(r.supplyFanKw)]] : [])];
    })));
  }
  if (stairs.length) {
    out.push(...chunk('STAIR PRESSURIZATION', ['TAG', 'STAIR', 'STOREYS', 'PRESSURE\nPa', 'LIMIT\nPa', 'LEAKAGE\nm3/s', 'OPEN DOORS\nm3/s', 'DOOR FORCE\nN', 'BASIS'], stairs.map(({ s, r }, i) => [`SPF-${i + 1}`, s.name.toUpperCase(), String(s.storeys), `${f(r.minPa, 0)} - ${f(r.maxPa, 0)}`, f(r.limitPa, 0), f(r.leakM3s), f(r.openM3s), f(r.forceN, 0), STAIR_BASES[s.basis].ref.toUpperCase()])));
    out.push(...chunk('STAIR FANS', ['TAG', 'AIRFLOW\nm3/s', 'PRESSURE\nPa', 'MOTOR\nkW', 'INJECTION\nPOINTS', 'EACH\nm3/s', 'RELIEF DAMPER\nm2'], stairs.map(({ s, r }, i) => [`SPF-${i + 1}`, f(r.fanM3s), String(s.fanPa), String(r.fanKw), String(s.injections), f(r.injectionM3s), f(r.reliefM2)])));
  }
  return out;
}

const mk = (title: string, rows: string[][], th = 3): Tbl => ({ title, rows, th, cols: autoCols(rows, th) });

function drawFrontSheet(c: SheetCtx, m: PlanModel): void {
  const { project: p, metric } = m;
  const t = metric ? 'deg C' : 'deg F';
  const lg = drawSymbolLegend(c, 28, 574, 92, { blocks: HVAC_SYMBOLS.map((s) => s.name).filter((n) => n !== 'M-NORTH'), lines: [['M-DUCT-SUPL', 'SUPPLY AIR DUCT'], ['M-DUCT-RETN', 'RETURN AIR DUCT'], ['FP-CNTR', 'DUCT CENTRE LINE'], ['M-REFG-PIPE', 'REFRIGERANT LINE SET'], ['M-CNDS-PIPE', 'CONDENSATE DRAIN']] });
  const layers = mk('LAYERS', [['LAYER', 'DESCRIPTION', 'LINEWEIGHT'], ...M_LAYERS.map((l) => [layerName(l.name), l.description.toUpperCase(), `${l.lineweightMm.toFixed(2)} mm`])], 2.5);
  drawTable(c, 28, 574 - lg.h - 8, layers.cols, layers.rows, { title: layers.title, th: layers.th });
  const row = (k: string, v: string | number | undefined, unit = ''): string[] => [k, v === undefined ? 'ASSUMED, SEE M-601' : `${v} ${unit}`.trim()];
  const criteria = mk('DESIGN CRITERIA', [
    ['ITEM', 'VALUE'],
    row('LOCATION', p.location || 'NOT ENTERED'),
    row('OUTDOOR DRY BULB', p.outdoorDb, t),
    row('OUTDOOR WET BULB', p.outdoorWb, t),
    row('INDOOR DRY BULB', p.indoorDb, t),
    row('INDOOR RELATIVE HUMIDITY', p.indoorRh, '%'),
    row('OUTDOOR AIR', 'ASHRAE 62.1 VENTILATION RATE PROCEDURE'),
    row('DUCT FRICTION', metric ? '0.8 Pa/m MAX. (SUPPLY)' : '0.10 in.w.g./100 ft MAX. (SUPPLY)')
  ]);
  const cr = drawTable(c, 240, 574, criteria.cols, criteria.rows, { title: criteria.title, th: criteria.th });
  const abbr = mk('ABBREVIATIONS', [['ABBR.', 'MEANING'], ['AHU', 'AIR HANDLING UNIT'], ['CU', 'CONDENSING UNIT'], ['ESP', 'EXTERNAL STATIC PRESSURE'], ['FCU', 'FAN COIL / INDOOR UNIT'], ['NC', 'NOISE CRITERION'], ['OA', 'OUTDOOR AIR'], ['RG', 'RETURN GRILLE'], ['RTU', 'PACKAGED ROOFTOP UNIT'], ['SA', 'SUPPLY AIR'], ['SD', 'SUPPLY DIFFUSER'], ['VD', 'VOLUME DAMPER']]);
  drawTable(c, 240, 574 - cr.h - 8, abbr.cols, abbr.rows, { title: abbr.title, th: abbr.th });
  drawNotes(c, 460, 574, 362, 'GENERAL NOTES', [
    'Read these drawings with the architectural, structural, electrical and fire protection drawings. Report conflicts before work starts.',
    'Check all dimensions on site. Do not scale from the drawings.',
    'Submit equipment, air terminals, dampers and insulation for approval before ordering.',
    'Construct, seal and support ductwork to SMACNA HVAC Duct Construction Standards.',
    'Insulate supply ducts, and return ducts in unconditioned space. Insulation needs a continuous vapour barrier.',
    'Provide access doors at fire dampers, control dampers and duct mounted devices.',
    'Install fire dampers where ducts cross fire rated walls and floors, and smoke dampers where the building code requires them (IMC 607).',
    'Connect ducts to fans and units with flexible connectors.',
    'Provide a trap and an accessible cleanout on every condensate drain (IMC 307.2).',
    'Test, adjust and balance air systems and submit a report. Design airflows are on the plans and schedules.',
    'Pressure test refrigerant piping with dry nitrogen, evacuate it and charge it to the manufacturer\'s instructions.',
    'Provide power supply, isolator and controls to each unit to the manufacturer\'s data.',
    'Issued for review. A licensed engineer must check and approve these drawings before construction.'
  ], 3);
}

export function scheduleTables(m: PlanModel): Tbl[] {
  const { project, metric, zones } = m;
  const u = flowUnit(project.units).toUpperCase();
  const heat = metric ? 'kW' : 'MBH';
  const pa = metric ? 'Pa' : 'IN.WG';
  const flow = (cfm: number): string => String(flowForDisplay(cfm, project.units));
  const area = (ft2: number): string => (metric ? (ft2 * 0.092903).toFixed(1) : ft2.toFixed(0));
  const out: Tbl[] = [];

  const units: string[][] = [];
  for (const z of zones) {
    const e = catalogOf(z);
    const esp = requiredEsp(z, project);
    const supply = supplyFlow(z, m.loads.get(z.id)!);
    const tags = m.tags.get(z.id)!;
    tags.forEach((tag) => units.push([tag, z.name.toUpperCase(), (z.systemType ?? 'concealed').toUpperCase(), e ? `${e.manufacturer} ${e.model}`.toUpperCase() : z.catalogModel?.toUpperCase() ?? 'TO BE SELECTED', flow(supply / tags.length), e ? heatText(e.totalCapacityBtuPerHour, metric) : '-', e ? heatText(e.sensibleCapacityBtuPerHour, metric) : '-', esp === null ? '-' : pressureText(esp, metric), e && e.maxRatedEspInWg > 0 ? pressureText(e.maxRatedEspInWg, metric) : '-', e ? e.electricalKw.toFixed(2) : '-', e ? [e.dimensionsIn.width, e.dimensionsIn.depth, e.dimensionsIn.height].map((v) => Math.round(v * 25.4)).join('x') : '-']));
  }
  if (units.length) out.push(...chunk('INDOOR / PACKAGED UNIT SCHEDULE', ['TAG', 'ROOM', 'TYPE', 'MODEL (BASIS OF DESIGN)', `SUPPLY\n${u}`, `TOTAL\n${heat}`, `SENSIBLE\n${heat}`, `ESP REQ.\n${pa}`, `ESP MAX.\n${pa}`, 'POWER\nkW', 'W x D x H\nmm'], units));

  const cus = zones.flatMap((z) => m.cuTags.get(z.id)!.map((tag, i) => [tag, z.name.toUpperCase(), outdoorUnitsOf(z).length === unitsOf(z).length ? m.tags.get(z.id)![i] : m.tags.get(z.id)!.join(', ')]));
  if (cus.length) out.push(...chunk('CONDENSING UNIT SCHEDULE', ['TAG', 'ROOM', 'SERVES'], cus.map((r) => [r[0], r[1], wrapText(r[2], 30).join('\n')])));

  const terminals = zones.flatMap((z) => terminalsOf(z));
  const rows = [...m.marks].map(([key, mark]) => {
    const list = terminals.filter((d) => terminalKey(d) === key);
    const flows = list.map((d) => flowForDisplay(d.cfm, project.units));
    const lo = Math.min(...flows);
    const hi = Math.max(...flows);
    const nc = Math.max(...list.map((d) => d.actualNc ?? 0));
    const dp = Math.max(...list.map((d) => d.deltaPInWg ?? 0));
    return [mark, key[0] === 'R' ? 'RETURN GRILLE' : 'SUPPLY DIFFUSER', sizeText(list[0].size, metric), lo === hi ? String(lo) : `${lo} - ${hi}`, nc ? String(nc) : '-', dp ? pressureText(dp, metric) : '-', String(list.length)];
  });
  if (rows.length) out.push(...chunk('AIR TERMINAL SCHEDULE', ['MARK', 'TYPE', 'FACE SIZE', `AIRFLOW\n${u}`, 'MAX. NC', `MAX. DP\n${pa}`, 'QTY'], rows));

  const ducts = ductQuantities(zones, project).map((d) => [d.service, sizeText(d.sizeLabel, metric), `${d.thicknessMm.toFixed(2)} mm / ${d.gauge} GA`, d.lengthM.toFixed(1), d.areaM2.toFixed(1)]);
  if (ducts.length) out.push(...chunk('DUCT QUANTITIES', ['SERVICE', 'SIZE', 'SHEET THICKNESS', 'LENGTH\nm', 'SURFACE\nm2'], ducts));

  const k = mmPerPixel(project);
  const side = (mm: number): string => String(metric ? Math.round(mm) : Math.round(mm / 25));
  const fittings = fittingSchedule(zones.map((z) => zoneDuctGeometry(z, project, (x, y) => [x * k, y * k])), side).map((r) => [r.service, r.item, `${r.size.replace(/DIA /g, '%%c')}`, String(r.count), r.lengthM ? r.lengthM.toFixed(1) : '-']);
  if (fittings.length) out.push(...chunk('DUCT FITTINGS AND ACCESSORIES', ['SERVICE', 'ITEM', `SIZE\n${metric ? 'mm' : 'in'}`, 'QTY', 'TOTAL LENGTH\nm'], fittings));

  const load = zones.map((z) => {
    const l = m.loads.get(z.id)!;
    return [z.name.toUpperCase(), area(l.area), String(l.occupants), heatText(l.sensibleLoad, metric), heatText(l.latentLoad, metric), heatText(l.totalLoad, metric), flow(l.supplyCfm), flow(l.vozCfm), flow(l.exhaustCfm)];
  });
  out.push(...chunk('COOLING LOAD & VENTILATION SUMMARY', ['ROOM', `AREA\n${metric ? 'm2' : 'ft2'}`, 'PEOPLE', `SENSIBLE\n${heat}`, `LATENT\n${heat}`, `TOTAL\n${heat}`, `REQ. SUPPLY\n${u}`, `OUTDOOR AIR\n${u}`, `EXHAUST\n${u}`], load));
  return out;
}

/** Long schedules are cut into parts of 30 rows, so that each part fits a sheet. */
function chunk(title: string, head: string[], rows: string[][]): Tbl[] {
  const n = Math.ceil(rows.length / 30);
  return Array.from({ length: n }, (_, i) => mk(n > 1 ? `${title} (${i + 1} OF ${n})` : title, [head, ...rows.slice(i * 30, (i + 1) * 30)]));
}

function drawSchedules(c: SheetCtx, m: PlanModel, nextPage: () => SheetCtx): void {
  let { page, y } = packTables(c, scheduleTables(m), nextPage);
  const byText = new Map<string, string[]>();
  for (const z of m.zones) for (const a of m.loads.get(z.id)!.assumptions) byText.set(a, [...(byText.get(a) ?? []), z.name]);
  // selections the engineer has to look at
  const warnings = m.zones.flatMap((z) => {
    const e = catalogOf(z);
    const need = m.loads.get(z.id)!.totalLoad;
    const n = unitsOf(z).length;
    if (!e || !n || need <= 0) return [];
    const ratio = (e.totalCapacityBtuPerHour * n) / need;
    const esp = requiredEsp(z, m.project);
    return [
      ...(ratio > 1.5 || ratio < 1 ? [`CHECK SELECTION - ${z.name}: installed capacity is ${ratio.toFixed(1)} times the calculated load.`] : []),
      ...(esp !== null && esp > e.maxRatedEspInWg ? [`CHECK SELECTION - ${z.name}: required external static pressure is above the unit's rated maximum.`] : [])
    ];
  });
  const notes = [
    ...warnings,
    'Duct quantities are the straight joints between fittings, without insulation or waste. Fittings are counted in their own schedule.',
    'Loads are a preliminary peak estimate, not an hourly simulation. Verify them before equipment is ordered.',
    'Unit models are the basis of design. Capacity and fan data come from the application catalogue; confirm them with the manufacturer at the design conditions.',
    ...[...byText].map(([a, names]) => `Assumed (${names.length === m.zones.length ? 'all rooms' : names.join(', ')}): ${a}`)
  ];
  if (!fitsSheet(28, y, 600, notesHeight(28, 600, notes, 3))) {
    page = nextPage();
    y = 574;
  }
  drawNotes(page, 28, y, 600, 'NOTES AND ASSUMPTIONS', notes, 3);
}
