/** Hourly building load, chilled water design, its sheets, prices and model parts. */
import { DEFAULT_OPERATION, blockLoad, gainToLoad, roomProfile } from '../hourlyLoad';
import { calculateZoneLoad } from '../loadCalc';
import { MAX_FRICTION, designChilledWater, insulationFor, pipeFor, waterDensity } from '../chilledWater/chwDesign';
import { plantLayout } from '../chilledWater/plantLayout';
import { generateHvacDrawings } from '../hvacDrawing/hvacSheets';
import { evaluate, hvacCalcReport, hvacWorkbook } from '../report/hvacReport';
import { estimateSystem } from '../pricing/estimate';
import { newGarage, newStair } from '../smoke/smokeControl';
import { box, boundsOf, type BimElement } from '../bim/bimTypes';
import { freePlace } from '../bim/fromPlant';
import { buildPipes, withOffsets } from '../bim/pipeFamilies';
import { textCollisions } from './textCollisions';
import type { ProjectMetadata, Zone } from '../../store/projectStore';

const assert = (c: boolean, m: string): void => { if (!c) throw new Error(`Assertion failed: ${m}`); };
const near = (a: number, b: number, tol: number, m: string): void => assert(Math.abs(a - b) <= tol * Math.max(1e-9, Math.abs(b)), `${m}: ${a} vs ${b}`);

// no heat is lost in the storage of a room
const pulse = Array.from({ length: 24 }, (_, h) => (h === 12 ? 100 : 0));
for (const mass of ['light', 'medium', 'heavy'] as const) for (const kind of ['sun', 'wall', 'roof', 'people'] as const) near(gainToLoad(pulse, kind, mass).reduce((a, b) => a + b, 0), 100, 1e-9, `${kind} ${mass}`);

const project = { name: 'T', location: 'Cairo', units: 'metric', scale: 32.8, outdoorDb: 38, outdoorWb: 24, indoorDb: 24, latitude: 30 } as unknown as ProjectMetadata;
const room = (id: string, x: number, side: 'east' | 'west', o: Partial<Zone> = {}): Zone => ({ id, name: `Room ${id}`, points: [x, 0, x + 320, 0, x + 320, 240, x, 240], spaceTypeId: 'office', ceilingHeight: 3, occupants: 8, diffusers: [], ducts: [], exteriorSides: [side], glazingRatio: 0.5, glassShgc: 0.4, roofExposed: false, systemType: 'fcu', catalogModel: '42CE-08 (2 Ton FCU)', unitPos: { x: x + 160, y: 60 }, ...o }) as unknown as Zone;
const east = room('e', 0, 'east');
const west = room('w', 400, 'west');

// rooms that look east and west peak at different hours: the building peak is below the sum
const b = blockLoad([east, west], project);
assert(b.diversity < 0.97 && b.diversity > 0.6, `diversity ${b.diversity}`);
near(b.peak, Math.max(...roomProfile(east, project).coil.map((r, m) => Math.max(...r.map((v, h) => v + roomProfile(west, project).coil[m][h])))), 1e-9, 'largest sum at one hour');
const hourOf = (z: Zone): number => blockLoad([z], project).hour;
assert(hourOf(east) < hourOf(west), `east ${hourOf(east)} before west ${hourOf(west)}`);
for (const z of [east, west]) assert(blockLoad([z], project).peak <= calculateZoneLoad(z, project).totalLoad * 3.412142 * 1.03, 'the hourly peak of a room is not above its design load');
assert(blockLoad([east], { ...project, operation: { ...DEFAULT_OPERATION, togetherPct: 50 } }).peak < blockLoad([east], project).peak, 'fewer gains together');
near(blockLoad([{ ...east, manualCoolingOverride: 5000 }], project).peak, 5000 * 3.412142, 0.001, 'a load entered by hand');

// density of water from published tables, kg/m³ (Kell)
for (const [t, r] of [[4, 999.97], [7, 999.9], [20, 998.21], [45, 990.21]]) assert(Math.abs(waterDensity(t) - r) < 0.02, `density at ${t}: ${waterDensity(t)}`);

// chilled water, three floors
const floors = [0, 1, 2].map((i) => ({ id: `l${i}`, name: `Floor ${i}`, elevation: i * 3.5, zones: [east, west].map((z) => ({ ...z, id: `${z.id}${i}`, name: `${z.name}${i}` })) }));
const d = designChilledWater(floors, project)!;
near(d.coilFlow, (6 * 24000 / 3412.142) / (4.19 * 5.5), 0.01, 'flow of all coils');
near(d.risers[0].pipe.flow, d.coilFlow, 1e-9, 'the first riser part carries all');
near(d.risers[2].pipe.flow, d.coilFlow / 3, 1e-9, 'the last one a third');
assert(d.risers.map((r) => r.to).join() === '2,1,0', 'a roof plant feeds from the top');
assert(designChilledWater(floors, { ...project, chilledWater: { place: 'ground' } })!.risers.map((r) => r.to).join() === '0,1,2', 'a plant on the ground feeds from below');
assert(d.levels.flatMap((l) => l.pipes).every((p) => p.paPerM <= MAX_FRICTION), 'friction limit');
assert(d.index.lossKpa === Math.max(...d.levels.flatMap((l) => l.units).map((u) => u.lossKpa)), 'index circuit');
near(d.headKpa, d.losses.reduce((a, q) => a + q.kpa, 0) * 1.1, 1e-9, 'head adds up');
near(d.plantKw, (d.block.peak / 3412.142) * 1.1, 1e-9, 'plant on the building peak with 10 %');
assert(d.pumps.total === 3 && d.chillerKw * 2 >= d.plantKw, 'two chillers, three pumps');
assert(insulationFor(168, 5) >= insulationFor(27, 7), 'larger and colder pipe, thicker insulation');
assert(pipeFor(0.0001).dn === 20 && pipeFor(0.1).dn >= 200, 'pipe sizes');
assert(designChilledWater([{ id: 'x', elevation: 0, zones: [{ ...east, systemType: 'cassette' } as Zone] }], project) === null, 'no plant without coils');
const moved = designChilledWater(floors, { ...project, chilledWater: { riser: { x: 360, y: 120 } } })!;
assert(moved.riser.x === 360 && moved.checks.some((c) => c.title === 'Riser position' && c.status === 'PASS'), 'riser set by the user');
const lay = plantLayout(d);
const blocks = [...lay.chillers, ...lay.pumps, lay.tank];
blocks.forEach((p, i) => blocks.slice(i + 1).forEach((q) => assert(Math.abs(p.x - q.x) >= (p.w + q.w) / 2 || Math.abs(p.y - q.y) >= (p.d + q.d) / 2, `${p.tag} stands on ${q.tag}`)));

const sized = plantLayout(designChilledWater(floors, { ...project, chilledWater: { chillerSize: { w: 2.2, d: 5.1, h: 2.5 }, pumpSize: { w: 0.8, d: 1.6, h: 1.1 } } })!);
assert(sized.chillers[0].w === 2.2 && sized.chillers[0].h === 2.5 && sized.pumps[0].d === 1.6, 'sizes of the selected products');
near(sized.chillers[1].x - sized.chillers[0].x - 2.2, 1.5, 1e-9, 'way between large chillers');
assert(sized.pumps[1].x - sized.pumps[0].x >= 1.5 && sized.tank.y > sized.pumps[0].y + 0.8, 'large pumps stand free');

// sheets, for each plant place
for (const place of ['roof', 'ground'] as const) {
  const dr = generateHvacDrawings({ project: { ...project, chilledWater: { place } }, levels: floors }, '2026-01-01');
  const no = dr.sheets.map((s) => s.number);
  assert(no.includes('M-801') && no.includes('M-802') && dr.sheets.filter((s) => s.title.startsWith('CHILLED WATER PIPING PLAN')).length === 3, `sheets ${no.join()}`);
  const hits = textCollisions(dr);
  assert(hits.length === 0, `texts over each other: ${JSON.stringify(hits.slice(0, 3))}`);
}

// report, workbook and prices
const html = hvacCalcReport(project, floors, '2026-01-01');
assert(html.includes('Peak of the building') && html.includes('Pump head, circuit of'), 'report sections');
const book = hvacWorkbook(project, floors);
const head = book.find((s) => s.name === 'Pump head')!;
near(evaluate(head.rows, (head.rows[head.rows.length - 1][1] as { f: string }).f), d.headKpa, 0.001, 'head in the workbook');
const flows = book.find((s) => s.name === 'Chilled water')!;
near(evaluate(flows.rows, (flows.rows[flows.rows.length - 1][3] as { f: string }).f), d.coilFlow, 0.005, 'flow in the workbook');
const withFans = { ...project, smoke: { garages: [newGarage('g', 1)], stairs: [newStair('s', 1, 10, 3.3, 24)] } };
const zones = floors.flatMap((l) => l.zones);
const e = estimateSystem(zones, withFans, '2026-01-01', floors);
assert(e.plant.some((q) => q.key.startsWith('chw|chiller')) && e.plant.some((q) => q.key.startsWith('fan|Stair')) && !e.complete, 'plant needs quotations');
const quotes = Object.fromEntries(e.plant.map((q) => [q.key, 1000]));
const priced = estimateSystem(zones, { ...withFans, pricing: { quotes } } as ProjectMetadata, '2026-01-01', floors);
near(priced.direct.mid - e.direct.mid, e.plant.reduce((a, q) => a + q.qty * 1000, 0), 1e-9, 'quotations are in the total');
near(e.lines.filter((l) => /^chw\d/.test(l.key)).reduce((a, l) => a + l.qty, 0), d.lengths.reduce((a, q) => a + q.m, 0) * 1.1, 0.1, 'pipe metres with waste');


// a chilled water unit has no condensing unit, even when the room kept the place of one
const kept = [{ ...floors[0], zones: floors[0].zones.map((z) => ({ ...z, outdoorUnitPos: { x: 100, y: -60 } })) }];
const refrigerant = (levels: typeof floors): number => generateHvacDrawings({ project, levels }, '2026-01-01').entities.filter((q) => q.layer === 'M-REFG-PIPE').length;
assert(refrigerant(kept) === refrigerant([floors[0]]), 'no refrigerant pipe to a fan coil');

// a pipe steps to its left on the plan, and comes back
const straight = { id: 'x', a: [0, 0, 3] as [number, number, number], b: [6, 0, 3] as [number, number, number], od: 0.06, nominalIn: 2, label: 'DN 50' };
const bent = withOffsets({ 'T-x': [{ from: 2, to: 4, dz: 0, side: 0.3 }] }, () => buildPipes([straight], { prefix: 'T-', disc: 'HVAC', system: 'CHILLED-WATER', levelId: 'l', material: 'steel', nets: [] }));
const all = boundsOf(bent.flatMap((q) => q.parts));
assert(Math.abs(all[4] - 0.33) < 0.02 && all[1] > -0.06 && all[5] < 3.06 && Math.abs(all[3] - 6) < 0.05, `side step ${all.map((v) => v.toFixed(2)).join()}`);

// equipment without a place of its own goes beside what stands there; a place set by the user stays
const part = (id: string, x: number): BimElement => ({ id, disc: 'HVAC', system: 'HVAC-EQUIPMENT', cat: 'outdoor-unit', family: '', type: '', levelId: 'l', nets: [id], ref: '', parts: [box(x, 0, 2, 2, 0, 2)] });
const make = (x: number, y: number): BimElement[] => { const q = part('chiller', x); return [{ ...q, parts: [box(x, y, 2, 2, 0, 2)] }]; };
const free = freePlace(make, [part('tank', 0.5)], null, false);
assert(Math.hypot(...free.moved) > 1 && Math.hypot(...free.moved) < 4, `moved ${free.moved.join()}`);
assert(freePlace(make, [part('tank', 0.5)], null, true).moved.join() === '0,0', 'the place of the user stays');

// a vertical pipe steps aside and comes back
const drop = withOffsets({ 'T-v': [{ from: 1, to: 2, dz: 0, xy: [0.1, 0] }] }, () => buildPipes([{ ...straight, id: 'v', b: [0, 0, 0] }], { prefix: 'T-', disc: 'PLUMBING', system: 'COLD-WATER', levelId: 'l', material: 'steel', nets: [] }));
const dropBox = boundsOf(drop.flatMap((q) => q.parts));
assert(Math.abs(dropBox[3] - 0.13) < 0.02 && dropBox[0] > -0.06, `vertical step ${dropBox.map((v) => v.toFixed(2)).join()}`);
console.log('chilled water: all checks passed');
