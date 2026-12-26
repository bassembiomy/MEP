/**
 * Chilled water system of the fan coils and air handlers: pipes, pumps, chillers, expansion tank and insulation. Air
 * cooled chillers, two-way valves, one variable speed pump for each chiller and one spare. SI units; pressures in kPa.
 */
import type { ProjectMetadata, Zone } from '../../store/projectStore';
import { mmPerPixel, unitShape, unitTurn } from '../hvacDrawing/components';
import { catalogOf, zoneLoads } from '../hvacDrawing/hvacData';
import { unitsOf } from '../hvacDrawing/tags';
import { type BlockLoad, blockLoad } from '../hourlyLoad';
import { pathTo, routeTree } from '../plumbing/routing';
import { MOTORS } from '../smoke/smokeControl';
import { BTUH_PER_W } from '../units';

interface XY { x: number; y: number }
export interface ChwSettings {
  supplyC: number;
  returnC: number;
  chillers: number;
  /** One more chiller than the load needs. */
  spareChiller: boolean;
  place: 'roof' | 'ground';
  /** Riser and plant, canvas units; automatic when absent. */
  riser?: XY;
  plant?: XY;
  coilKpa: number;
  valveKpa: number;
  chillerKpa: number;
  /** Fittings and valves, percent of the straight pipe. */
  fittingsPct: number;
  marginPct: number;
  /** Size of the selected chiller and pump, m; typical when absent. */
  chillerSize?: UnitSize;
  pumpSize?: UnitSize;
}
/** Width, length and height, m. */
export interface UnitSize { w: number; d: number; h: number }
export const CHW_DEFAULTS: ChwSettings = { supplyC: 7, returnC: 12.5, chillers: 2, spareChiller: false, place: 'roof', coilKpa: 30, valveKpa: 30, chillerKpa: 50, fittingsPct: 50, marginPct: 10 };
/** Strainer, air separator and the valves at the pump. */
const PUMP_SET_KPA = 25;

/** Steel pipe, ASME B36.10M schedule 40 (standard weight from DN 300), mm. */
export const STEEL: readonly { dn: number; inch: number; od: number; id: number }[] = [
  [20, 0.75, 26.7, 20.9], [25, 1, 33.4, 26.6], [32, 1.25, 42.2, 35.1], [40, 1.5, 48.3, 40.9], [50, 2, 60.3, 52.5], [65, 2.5, 73, 62.7], [80, 3, 88.9, 77.9], [100, 4, 114.3, 102.3],
  [125, 5, 141.3, 128.2], [150, 6, 168.3, 154.1], [200, 8, 219.1, 202.7], [250, 10, 273, 254.5], [300, 12, 323.8, 304.8], [350, 14, 355.6, 336.6], [400, 16, 406.4, 387.4]
].map(([dn, inch, od, id]) => ({ dn, inch, od, id }));

/** Water density, kg/m³ (Kell), and viscosity, Pa·s (Vogel). */
export const waterDensity = (t: number): number => (999.83952 + 16.945176 * t - 7.9870401e-3 * t ** 2 - 46.170461e-6 * t ** 3 + 105.56302e-9 * t ** 4 - 280.54253e-12 * t ** 5) / (1 + 16.87985e-3 * t);
export const waterViscosity = (t: number): number => 2.414e-5 * 10 ** (247.8 / (t + 133.15));
/** Friction, Pa/m: Darcy-Weisbach with the Swamee-Jain factor, steel roughness 0.046 mm. */
export function frictionPaPerM(m3s: number, idMm: number, tC = 10): number {
  if (m3s <= 0) return 0;
  const d = idMm / 1000;
  const v = m3s / ((Math.PI * d * d) / 4);
  const rho = waterDensity(tC);
  const re = (rho * v * d) / waterViscosity(tC);
  const f = re < 2300 ? 64 / re : 0.25 / Math.log10(4.6e-5 / d / 3.7 + 5.74 / re ** 0.9) ** 2;
  return (f / d) * ((rho * v * v) / 2);
}
export const velocityIn = (m3s: number, idMm: number): number => m3s / ((Math.PI * (idMm / 1000) ** 2) / 4);
/** 4 ft of water per 100 ft above DN 50; 4 ft/s to DN 50 (customary ASHRAE design range). */
export const MAX_FRICTION = 392;
export const MAX_SMALL_VELOCITY = 1.2;
export function pipeFor(m3s: number, tC = 10): (typeof STEEL)[number] {
  return STEEL.find((p) => frictionPaPerM(m3s, p.id, tC) <= MAX_FRICTION && (p.dn > 50 || velocityIn(m3s, p.id) <= MAX_SMALL_VELOCITY)) ?? STEEL[STEEL.length - 1];
}

/** Air around the pipes that the insulation must keep dry: plant and ceiling void in a humid summer. */
export const INSULATION_AIR = { c: 32, rh: 80 };
const RUBBER_K = 0.038; // W/m·K, flexible elastomeric foam
const SURFACE_H = 9; // W/m²·K
/** Thinnest rubber insulation with its surface above the dew point of that air, mm. */
export function insulationFor(odMm: number, waterC: number): number {
  const g = Math.log(INSULATION_AIR.rh / 100) + (17.62 * INSULATION_AIR.c) / (243.12 + INSULATION_AIR.c);
  const dew = (243.12 * g) / (17.62 - g);
  const r1 = odMm / 2000;
  for (const t of [19, 25, 32, 40, 50]) {
    const r2 = r1 + t / 1000;
    const w = (INSULATION_AIR.c - waterC) / (Math.log(r2 / r1) / RUBBER_K + 1 / (SURFACE_H * r2)); // W/m per 2 pi
    if (INSULATION_AIR.c - w / (SURFACE_H * r2) >= dew) return t;
  }
  return 65;
}

export interface ChwPipe { a: XY; b: XY; /** L/s. */ flow: number; dn: number; lengthM: number; paPerM: number; velocity: number }
export interface ChwUnit { zoneId: string; name: string; index: number; at: XY; kw: number; flow: number; /** Loop loss of this unit from the plant and back, kPa. */ lossKpa: number }
export interface ChwLevel { levelId: string; pipes: ChwPipe[]; units: ChwUnit[]; flow: number }
export interface ChwRiserPart { from: number; to: number; pipe: ChwPipe }
export interface ChwLoss { item: string; kpa: number }
export interface ChwDesign {
  settings: ChwSettings;
  riser: XY;
  plant: XY;
  levels: ChwLevel[];
  /** Between levels, by index in the list of levels; the plant end first. */
  risers: ChwRiserPart[];
  /** Riser to the plant. */
  main: ChwPipe;
  block: BlockLoad;
  /** Coils connected, kW, and plant duty with the margin. */
  connectedKw: number;
  plantKw: number;
  chillerKw: number;
  chillersTotal: number;
  /** L/s through the plant at the building peak, and through all coils together. */
  plantFlow: number;
  coilFlow: number;
  index: ChwUnit;
  losses: ChwLoss[];
  headKpa: number;
  pumps: { total: number; flow: number; headM: number; motorKw: number };
  volumeL: number;
  bufferL: number;
  expansion: { tankL: number; fillKpa: number; maxKpa: number; grownL: number };
  insulationMm: number;
  /** DN to metres of pipe, supply and return together. */
  lengths: { dn: number; m: number }[];
  checks: { status: 'PASS' | 'WARN' | 'FAIL'; title: string; detail: string }[];
}

export const usesChilledWater = (z: Zone): boolean => (z.systemType === 'fcu' || z.systemType === 'ahu') && unitsOf(z).length > 0;
/** Coil connection: on the short side of the unit, clear of the drain. */
export function coilPort(z: Zone, u: XY, project: ProjectMetadata): XY {
  const k = mmPerPixel(project);
  const { w, ratio } = unitShape(z);
  const a = (unitTurn(z, u) * Math.PI) / 180;
  const x = -w / 2 - 230;
  const y = w * ratio * 0.15;
  return { x: u.x + (x * Math.cos(a) - y * Math.sin(a)) / k, y: u.y - (x * Math.sin(a) + y * Math.cos(a)) / k };
}
/** Litres of water in a metre of pipe. */
const litres = (idMm: number): number => (Math.PI * (idMm / 1000) ** 2 * 1000) / 4;
/** Water for a stable chiller, L per kW of one chiller: about 3 US gallons per ton. */
const MIN_VOLUME = 3.2;
const round = (v: number, step: number): number => Math.ceil(v / step - 1e-9) * step;

export interface ChwSource { id: string; zones: Zone[]; elevation: number }
export function designChilledWater(levels: readonly ChwSource[], project: ProjectMetadata): ChwDesign | null {
  const s: ChwSettings = { ...CHW_DEFAULTS, ...project.chilledWater };
  const k = mmPerPixel(project) / 1000;
  // floors without rooms have no part in the system
  const order = levels.filter((l) => l.zones.length).sort((a, b) => a.elevation - b.elevation);
  const zones = order.flatMap((l) => l.zones.filter(usesChilledWater));
  if (!zones.length) return null;
  const dT = Math.max(1, s.returnC - s.supplyC);
  const tm = (s.returnC + s.supplyC) / 2;
  const lps = (kw: number): number => (kw / (4.19 * waterDensity(tm) * dT)) * 1000;
  const lists = order.map((l) => l.zones.filter(usesChilledWater).flatMap((z) => {
    const u = unitsOf(z);
    const rated = (catalogOf(z)?.totalCapacityBtuPerHour ?? 0) / BTUH_PER_W / 1000;
    const kw = rated || zoneLoads(z, project).totalLoad / BTUH_PER_W / 1000 / u.length;
    return u.map((q, index) => ({ zoneId: z.id, name: z.name, index, at: coilPort(z, q, project), kw, flow: lps(kw), lossKpa: 0 }));
  }));
  const all = lists.flat();
  const every = levels.flatMap((l) => l.zones).flatMap((z) => Array.from({ length: Math.floor(z.points.length / 2) }, (_, i) => ({ x: z.points[2 * i], y: z.points[2 * i + 1] })));
  const box = { x0: Math.min(...every.map((q) => q.x)), x1: Math.max(...every.map((q) => q.x)), y0: Math.min(...every.map((q) => q.y)), y1: Math.max(...every.map((q) => q.y)) };
  const mean = { x: all.reduce((a, q) => a + q.at.x, 0) / all.length, y: all.reduce((a, q) => a + q.at.y, 0) / all.length };
  // a riser outside the wall nearest to the units, clear of the condensate riser, until the user puts it in the shaft
  const out = 0.6 / k;
  const ry = mean.y + 1.2 / k;
  const riser = s.riser ?? [{ x: box.x0 - out, y: ry }, { x: box.x1 + out, y: ry }].sort((a, b) => Math.abs(a.x - mean.x) - Math.abs(b.x - mean.x))[0];
  const plant = s.plant ?? (s.place === 'roof' ? { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 } : { x: riser.x + (riser.x < mean.x ? -1 : 1) * (5 / k), y: riser.y });
  const pipe = (a: XY, b: XY, flow: number, lengthM: number): ChwPipe => {
    const p = pipeFor(flow / 1000, tm);
    return { a, b, flow, dn: p.dn, lengthM, paPerM: frictionPaPerM(flow / 1000, p.id, tm), velocity: velocityIn(flow / 1000, p.id) };
  };
  const m = (q: XY): XY => ({ x: q.x * k, y: q.y * k });
  const px = (q: XY): XY => ({ x: q.x / k, y: q.y / k });
  const dist = (a: XY, b: XY): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  /** Supply and return, with fittings, kPa. */
  const loop = (p: Pick<ChwPipe, 'lengthM' | 'paPerM'>): number => (2 * p.lengthM * p.paPerM * (1 + s.fittingsPct / 100)) / 1000;
  const out2 = order.map((l, i): ChwLevel => {
    const list = lists[i];
    if (!list.length) return { levelId: l.id, pipes: [], units: [], flow: 0 };
    const edges = routeTree(m(riser), [], list.map((q, j) => ({ id: String(j), ...m(q.at) })));
    const made = new Map(edges.map((e) => [e, pipe(px(e.a), px(e.b), e.ids.reduce((a, id) => a + list[Number(id)].flow, 0), Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y))]));
    list.forEach((q, j) => { q.lossKpa = pathTo(edges, String(j)).reduce((a, e) => a + loop(made.get(e)!), 0); });
    return { levelId: l.id, pipes: [...made.values()], units: list, flow: list.reduce((a, q) => a + q.flow, 0) };
  });
  const coilFlow = all.reduce((a, q) => a + q.flow, 0);
  // riser parts: the plant is above the top level or beside the lowest one
  const storey = order.length > 1 ? Math.max(2.5, order[order.length - 1].elevation - order[order.length - 2].elevation) : Math.max(...order.flatMap((l) => l.zones.map((z) => z.ceilingHeight * (project.units === 'imperial' ? 0.3048 : 1)))) + 0.8;
  const roofAt = order[order.length - 1].elevation + storey;
  const seq = s.place === 'roof' ? order.map((_, i) => order.length - 1 - i) : order.map((_, i) => i);
  const risers: ChwRiserPart[] = [];
  const upTo = new Map<number, number>();
  let gone = 0;
  let sum = 0;
  seq.forEach((i, n) => {
    const flow = coilFlow - gone;
    const prev = n ? order[seq[n - 1]].elevation : s.place === 'roof' ? roofAt - storey + 0.01 : order[0].elevation;
    const len = n ? Math.abs(order[i].elevation - prev) : s.place === 'roof' ? 1 : 0.5;
    if (flow > 1e-6) { const p = pipe(riser, riser, flow, len); risers.push({ from: n ? seq[n - 1] : -1, to: i, pipe: p }); sum += loop(p); }
    upTo.set(i, sum);
    gone += out2[i].flow;
  });
  const main = pipe(riser, plant, coilFlow, dist(m(riser), m(plant)) + 3);
  out2.forEach((l, i) => l.units.forEach((q) => { q.lossKpa += upTo.get(i)! + loop(main) + s.coilKpa + s.valveKpa; }));
  const index = all.reduce((a, q) => (q.lossKpa > a.lossKpa ? q : a), all[0]);
  const losses: ChwLoss[] = [
    { item: `Straight pipe and fittings to ${index.name}, supply and return`, kpa: index.lossKpa - s.coilKpa - s.valveKpa },
    { item: 'Cooling coil', kpa: s.coilKpa }, { item: 'Control and balancing valve', kpa: s.valveKpa }, { item: 'Chiller evaporator', kpa: s.chillerKpa }, { item: 'Strainer, air separator and pump valves', kpa: PUMP_SET_KPA }
  ];
  const headKpa = losses.reduce((a, q) => a + q.kpa, 0) * 1.1;

  const block = blockLoad(zones, project);
  const connectedKw = all.reduce((a, q) => a + q.kw, 0);
  const plantKw = (block.peak / BTUH_PER_W / 1000) * (1 + s.marginPct / 100);
  const n = Math.max(1, Math.round(s.chillers));
  const plantFlow = lps(plantKw);
  const each = plantFlow / n;
  const need = ((each / 1000) * headKpa) / 0.65 * 1.15; // pump efficiency 0.65, 15 % reserve
  const pumps = { total: n + 1, flow: each, headM: headKpa / 9.81, motorKw: MOTORS.find((q) => q >= need) ?? Math.ceil(need) };

  const parts = [...out2.flatMap((l) => l.pipes), ...risers.map((r) => r.pipe), main];
  const lengths = STEEL.map(({ dn }) => ({ dn, m: parts.filter((p) => p.dn === dn).reduce((a, p) => a + 2 * p.lengthM, 0) })).filter((q) => q.m > 0);
  const volumeL = lengths.reduce((a, q) => a + q.m * litres(STEEL.find((p) => p.dn === q.dn)!.id), 0) + connectedKw * 0.15 + plantKw * 0.4; // coils and evaporators, typical
  const bufferL = round(Math.max(0, (plantKw / n) * MIN_VOLUME - volumeL), 100);
  // diaphragm tank: filled cold, water at 45 °C when the plant stands in summer
  const water = volumeL + bufferL;
  const grownL = water * (waterDensity(s.supplyC) / waterDensity(45) - 1 - 3 * 11.7e-6 * (45 - s.supplyC));
  const heightM = s.place === 'roof' ? 2 : roofAt - order[0].elevation;
  const fillKpa = heightM * 9.81 + 50;
  const maxKpa = fillKpa + 150;
  const tankL = round(grownL / (1 - (fillKpa + 101.3) / (maxKpa + 101.3)), 5);
  const insulationMm = Math.max(...lengths.map((q) => insulationFor(STEEL.find((p) => p.dn === q.dn)!.od, s.supplyC)));

  const checks: ChwDesign['checks'] = [];
  const check = (ok: boolean, title: string, good: string, bad: string, status: 'WARN' | 'FAIL' = 'WARN'): void => { checks.push({ status: ok ? 'PASS' : status, title, detail: ok ? good : bad }); };
  const fast = parts.filter((p) => p.paPerM > MAX_FRICTION + 1);
  check(!fast.length, 'Pipe friction', `At most ${Math.round(Math.max(...parts.map((p) => p.paPerM)))} Pa/m, limit ${MAX_FRICTION}.`, `${fast.length} pipes are larger than DN 400. Divide the plant.`, 'FAIL');
  check(connectedKw >= block.peak / BTUH_PER_W / 1000, 'Coils against the building peak', `${connectedKw.toFixed(0)} kW of coils for a peak of ${(block.peak / BTUH_PER_W / 1000).toFixed(0)} kW.`, `The coils (${connectedKw.toFixed(0)} kW) are smaller than the building peak. Choose larger units.`, 'FAIL');
  check(connectedKw <= 2 * block.rooms / BTUH_PER_W / 1000, 'Coil sizes', 'Not more than twice the room peaks.', 'The units are more than twice the room peaks. Choose smaller units: pipes, pumps and price follow the units.');
  check(dT >= 5 && dT <= 9, 'Water temperature difference', `${dT.toFixed(1)} K.`, `${dT.toFixed(1)} K. Usual coils are selected for 5 to 9 K. Confirm the coil capacity with the maker.`);
  check(n > 1 || s.spareChiller, 'Service with one chiller out', s.spareChiller ? 'A spare chiller takes over.' : `${Math.round((100 * (n - 1)) / n)} % of the plant stays in service.`, 'One chiller only: no cooling when it is out of service.');
  check(headKpa <= 400, 'Pump head', `${(headKpa / 9.81).toFixed(1)} m.`, `${(headKpa / 9.81).toFixed(1)} m is high. Move the riser or the plant nearer to the units.`);
  check(s.riser !== undefined, 'Riser position', 'Set by the user.', 'Automatic, outside the wall. Drag it to the shaft on the plan.');
  return {
    settings: s, riser, plant, levels: levels.map((l) => out2[order.indexOf(l)] ?? { levelId: l.id, pipes: [], units: [], flow: 0 }), risers: risers.map((r) => ({ ...r, from: r.from < 0 ? -1 : levels.indexOf(order[r.from]), to: levels.indexOf(order[r.to]) })), main, block, connectedKw, plantKw,
    chillerKw: round(plantKw / n, 5), chillersTotal: n + (s.spareChiller ? 1 : 0), plantFlow, coilFlow, index, losses, headKpa, pumps, volumeL, bufferL, expansion: { tankL, fillKpa, maxKpa, grownL }, insulationMm, lengths, checks
  };
}
