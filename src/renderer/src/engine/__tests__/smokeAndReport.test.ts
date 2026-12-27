/** Garage and stair fans, moist air, altitude, project review, calculation report and workbook. */
import { read } from 'xlsx';
import { verification } from '../report/verification';
import { designGarage, designStair, newGarage, newStair, stairLimits } from '../smoke/smokeControl';
import { calculateZoneLoad } from '../loadCalc';
import { reviewHvac, roomAir } from '../report/hvacReview';
import { evaluate, hvacCalcReport, hvacWorkbook, workbookBytes } from '../report/hvacReport';
import { generateHvacDrawings } from '../hvacDrawing/hvacSheets';
import { parseHvacProject, serializeHvacProject, emptyLevel } from '../hvacProject/hvacProjectFile';
import type { ProjectMetadata, Zone } from '../../store/projectStore';

const assert = (c: boolean, m: string): void => { if (!c) throw new Error(`Assertion failed: ${m}`); };
const near = (a: number, b: number, tol: number, m: string): void => assert(Math.abs(a - b) <= tol * Math.max(1e-9, Math.abs(b)), `${m}: ${a} vs ${b}`);

for (const v of verification()) assert(v.ok, `${v.item}: ${v.program} vs published ${v.published}`);

// garage: 1000 m² x 3 m, 0.75 cfm/ft² = 3.81 L/s·m², 10 air changes
const g = newGarage('g', 1);
const gr = designGarage(g);
near(gr.dailyM3s, 3.81, 0.001, 'IMC rate');
near(gr.smokeM3s, 3000 * 10 / 3600, 1e-9, 'smoke rate');
near(gr.fanM3s * 2, gr.smokeM3s, 1e-9, 'the larger rate sizes the fans');
near(designGarage({ ...g, basis: 'nfpa88a' }).dailyM3s, 5.08, 1e-9, 'NFPA 88A rate');
assert(designGarage({ ...g, openingM2: 25 }).supplyM3s === 0 && designGarage({ ...g, openingM2: 24.9 }).supplyM3s > 0, '2.5 % openings replace the supply fan');
assert(designGarage({ ...g, exhaustFans: 1 }).checks.some((c) => c.status === 'FAIL'), 'one fan fails');

// stair
const s = newStair('s', 1, 10, 3.3, 24);
const r = designStair(s, 38);
assert(r.checks.every((c) => c.status === 'PASS'), `default stair passes: ${JSON.stringify(r.checks)}`);
near(r.fanM3s, (r.leakM3s + 3 * 2.1) * 1.1, 1e-9, 'fan = leakage + open doors + duct leakage');
near(designStair({ ...s, winterC: 24 }, 24).maxPa, r.minPa, 1e-9, 'no stack effect without a temperature difference');
near(stairLimits({ ...s, basis: 'nfpa92' }).min, 12.45, 0.001, 'NFPA 92 sprinklered');
const tall = designStair({ ...s, storeys: 60, winterC: -10 }, 38);
assert(tall.maxPa > tall.limitPa && tall.checks[0].status === 'FAIL', 'a tall cold stair fails and says so');
assert(designStair({ ...s, basis: 'scdf', openDoors: 1 }, 38).checks.some((c) => c.status === 'FAIL' && c.ref.includes('7.2.3')), 'SCDF needs three open doors');

// altitude: same load without outdoor air, more air volume
const p: ProjectMetadata = { name: '=1+1', location: 'Cairo', units: 'metric', scale: 32.8084, outdoorDb: 38, outdoorWb: 24, indoorDb: 24 };
const z: Zone = { id: 'z', name: '=A1', points: [0, 0, 400, 0, 400, 250, 0, 250], spaceTypeId: 'office', ceilingHeight: 3, occupants: 12, diffusers: [], ducts: [] };
const sea = calculateZoneLoad(z, p);
const high = calculateZoneLoad(z, { ...p, altitude: 2250 });
assert(JSON.stringify(calculateZoneLoad(z, { ...p, altitude: 0 })) === JSON.stringify(sea), 'altitude 0 changes nothing');
near(high.thermalCfm, sea.thermalCfm / 0.7603, 0.01, 'thin air needs more volume');
assert(high.totalLoad < sea.totalLoad + sea.parts.oaLatent, 'load at altitude is sensible');
near(Object.values(sea.parts).reduce((a, n) => a + n, 0), sea.totalLoad, 0.001, 'the parts add up to the load');
const hand = calculateZoneLoad({ ...z, manualCoolingOverride: 9000 }, p);
assert(hand.parts.walls === 0 && hand.parts.oa > 0, 'a load entered by hand has no parts of its own');
const air = roomAir(sea, p)!;
assert(air.rh > 40 && air.rh < 65, `office humidity ${air.rh}`);
const crowd = roomAir(calculateZoneLoad({ ...z, occupants: 90 }, p), p)!;
assert(crowd.rh > air.rh + 3, 'a crowded room is more humid');

// review, report, workbook, drawing, file
const smoke = { garages: [g], stairs: [s] };
const levels = [{ name: 'Ground', zones: [z, { ...z, id: 'h', name: 'Hand <b>', manualCoolingOverride: 9000 }] }];
const project = { ...p, smoke };
const rev = reviewHvac(project, levels);
assert(rev.items.some((i) => i.title === 'Altitude' && i.status === 'WARN') && rev.items.some((i) => i.title === 'Air system' && i.status === 'FAIL'), 'review finds the gaps');
assert(rev.entered > 0.2 && rev.entered < 0.9, 'entered share');
assert(reviewHvac({ ...p, outdoorWb: 45 }, levels).items.some((i) => i.status === 'FAIL' && i.title === 'Outdoor wet bulb'), 'wet bulb above dry bulb');
const html = hvacCalcReport(project, levels, '2026-01-01');
assert(html.includes('Hand &lt;b&gt;') && !html.includes('Hand <b>') && !/NaN|undefined|Infinity/.test(html), 'report text');
for (const t of ['Garage 1', 'Stair 1', 'Program verification', 'Voz']) assert(html.includes(t), `report has ${t}`);
const book = hvacWorkbook(project, levels);
const loads = book[0].rows;
const last = loads[loads.length - 1];
const total = last[last.length - 2];
near(typeof total === 'object' ? evaluate(loads, total.f) : 0, sea.totalLoad + hand.totalLoad, 0.001, 'workbook total');
for (const units of ['metric', 'imperial'] as const) assert(!/NaN|undefined/.test(hvacCalcReport({ ...project, units, outdoorDb: units === 'metric' ? 38 : 100, indoorDb: units === 'metric' ? 24 : 75, outdoorWb: undefined }, levels)), units);
const text = JSON.stringify(generateHvacDrawings({ project, levels }, '2026-01-01').sheets.map((q) => q.number));
assert(text.includes('M-701'), `sheet M-701: ${text}`);
assert(!JSON.stringify(generateHvacDrawings({ project: p, levels }, '2026-01-01').sheets.map((q) => q.number)).includes('M-701'), 'no sheet without garages and stairs');
const file = parseHvacProject(serializeHvacProject({ project, levels: [{ ...emptyLevel('a', 'Ground', 0), zones: levels[0].zones }], activeLevelId: 'a' }));
assert(JSON.stringify(file.project.smoke) === JSON.stringify(smoke), 'saved with the project');
void workbookBytes(book).then((bytes) => {
  const wb = read(bytes, { type: 'array' });
  assert(wb.SheetNames.join() === 'Loads,Air,Units,Garages,Stairs,Building peak,Review', wb.SheetNames.join());
  assert(wb.Sheets.Loads.B2.t === 's' && !wb.Sheets.Loads.B2.f && wb.Sheets.Loads.B2.v === '=A1', 'a room name is never a formula');
  near(wb.Sheets.Garages.G2.v as number, gr.designM3s, 1e-6, 'garage formula');
  near(wb.Sheets.Stairs.I2.v as number, r.fanM3s, 1e-6, 'stair formula');
  console.log('smokeAndReport: ALL PASSED');
}).catch((e) => { console.error(e); process.exit(1); });
