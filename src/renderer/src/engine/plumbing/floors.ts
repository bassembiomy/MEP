/** Storeys of the building, fixture counts and the pipes of each floor plan. */
import { FIXTURES, branchDrainIn, dfuOf, minSlope, tableSet, wsfuOf } from './codes';
import { drainForFlow, plantPoint, trapPoint } from './drainage';
import { drainLabel, drainIdMm, drainVelocity, flowOf, pickWater } from './pipes';
import type { Fixture, FixtureType, FloorPipe, PipeService, PlLevel, PlumbingProject, Point, Shaft, Storey } from './plTypes';
import { type RouteTarget, lengthOf, routeTree } from './routing';

/** Storeys, lowest first. The first level that is not below ground has its floor at 0. */
export function storeysOf(p: Pick<PlumbingProject, 'levels'>): Storey[] {
  const out: Storey[] = [];
  for (const l of p.levels) {
    for (let i = 0; i < Math.max(1, Math.round(l.count)); i++) {
      out.push({ index: out.length, levelId: l.id, label: l.count > 1 ? `${l.name} (${i + 1} of ${l.count})` : l.name, z: 0, ftf: l.floorToFloor, below: l.below, use: l.use, publicUse: l.publicUse });
    }
  }
  const ground = Math.max(0, out.findIndex((s) => !s.below));
  for (let i = ground + 1; i < out.length; i++) out[i].z = out[i - 1].z + out[i - 1].ftf;
  for (let i = ground - 1; i >= 0; i--) out[i].z = out[i + 1].z - out[i].ftf;
  if (out.length && out.every((s) => s.below)) out.reduceRight((z, s) => (s.z = z - s.ftf), 0);
  return out;
}

export const countsOf = (l: PlLevel): Partial<Record<FixtureType, number>> => {
  if (l.fixtures.length === 0) return l.quantities;
  const out: Partial<Record<FixtureType, number>> = {};
  for (const f of l.fixtures) out[f.type] = (out[f.type] ?? 0) + 1;
  return out;
};

export const VIRTUAL_SHAFT: Shaft = { id: 'virtual', tag: 'SH-1', x: 0, y: 0 };
export const shaftsOf = (p: Pick<PlumbingProject, 'shafts'>): Shaft[] => (p.shafts.length ? p.shafts : [VIRTUAL_SHAFT]);

export function shaftOf(f: Point & { shaftId?: string }, shafts: readonly Shaft[]): Shaft {
  const own = shafts.find((s) => s.id === f.shaftId);
  if (own) return own;
  return shafts.reduce((b, s) => (Math.abs(s.x - f.x) + Math.abs(s.y - f.y) < Math.abs(b.x - f.x) + Math.abs(b.y - f.y) ? s : b), shafts[0]);
}

export interface Loads { cold: number; hot: number; total: number; dfu: number; soilDfu: number; valveUnits: number; hasWc: boolean; types: Set<FixtureType> }
const emptyLoads = (): Loads => ({ cold: 0, hot: 0, total: 0, dfu: 0, soilDfu: 0, valveUnits: 0, hasWc: false, types: new Set() });

function addLoad(l: Loads, t: FixtureType, n: number, pub: boolean, set: 'IPC' | 'UPC'): void {
  if (n <= 0) return;
  const [c, h, tot] = wsfuOf(t, pub, set);
  const d = dfuOf(t, pub, set) * n;
  l.cold += c * n;
  l.hot += h * n;
  l.total += tot * n;
  l.dfu += d;
  if (FIXTURES[t].soil) l.soilDfu += d;
  if (t === 'wcv' || t === 'urinal') l.valveUnits += tot * n;
  if (t === 'wc' || t === 'wcv') l.hasWc = true;
  l.types.add(t);
}

/** Loads of one storey of a level per shaft id. Quantities without a plan are shared equally by the shafts. */
export function levelLoads(p: PlumbingProject, l: PlLevel): Map<string, Loads> {
  const set = tableSet(p.code, p.settings);
  const shafts = shaftsOf(p);
  const out = new Map(shafts.map((s) => [s.id, emptyLoads()]));
  if (l.fixtures.length) for (const f of l.fixtures) addLoad(out.get(shaftOf(f, shafts).id)!, f.type, 1, l.publicUse, set);
  else for (const [t, n] of Object.entries(l.quantities) as [FixtureType, number][]) for (const s of shafts) addLoad(out.get(s.id)!, t, n / shafts.length, l.publicUse, set);
  return out;
}

/** Connection points at the back of a fixture: cold in the wall on the right, hot before the wall on the left, so that the runs stay apart. */
export function port(f: Fixture, service: PipeService): Point {
  const def = FIXTURES[f.type];
  const a = (f.rot * Math.PI) / 180;
  const [u, v] = service === 'drain' ? [0, f.type === 'fd' || f.type === 'gd' || f.type === 'rd' ? 0 : 0.25 * def.d] : service === 'hot' ? [-0.1, 0.08 - 0.5 * def.d] : [0.1, -0.12 - 0.5 * def.d];
  return { x: f.x + u * Math.cos(a) - v * Math.sin(a), y: f.y + u * Math.sin(a) + v * Math.cos(a) };
}

const RISERS: Record<PipeService, [number, number]> = { cold: [0.12, -0.14], hot: [-0.12, -0.03], return: [-0.3, -0.03], drain: [-0.05, 0.13], garage: [0, 0] };
/** Places in the shaft. Branches along the shaft walls and down from the cold riser pass the stack with free space. */
export const riserPoint = (s: Shaft, service: PipeService): Point => ({ x: Math.round((s.x + RISERS[service][0]) * 1000) / 1000, y: Math.round((s.y + RISERS[service][1]) * 1000) / 1000 });
/** The waste stack of a two-pipe system stands beside the soil stack. */
export const WASTE_BESIDE = 0.3;
export const stackPoint = (s: Shaft, waste: boolean): Point => { const q = riserPoint(s, 'drain'); return { x: Math.round((q.x + (waste ? WASTE_BESIDE : 0)) * 1000) / 1000, y: q.y }; };

export function floorPipes(p: PlumbingProject, l: PlLevel): FloorPipe[] {
  if (l.fixtures.length === 0) return [];
  const set = tableSet(p.code, p.settings);
  const s = p.settings;
  const out: FloorPipe[] = [];
  const by = new Map(l.fixtures.map((f) => [f.id, f]));
  const heaters = l.fixtures.filter((f) => f.type === 'heater');
  const units = (ids: string[], k: 0 | 1): number => ids.reduce((a, id) => a + wsfuOf(by.get(id)!.type, l.publicUse, set)[k], 0);
  const valve = (ids: string[]): boolean => {
    const t = ids.reduce((a, id) => a + wsfuOf(by.get(id)!.type, l.publicUse, set)[2], 0);
    return ids.reduce((a, id) => a + (['wcv', 'urinal'].includes(by.get(id)!.type) ? wsfuOf(by.get(id)!.type, l.publicUse, set)[2] : 0), 0) > t / 2;
  };
  const water = (service: 'cold' | 'hot', shaft: Shaft, root: Point, list: Fixture[], guides: Point[], load: (ids: string[]) => number): void => {
    const targets: RouteTarget[] = list.map((f) => ({ id: f.id, ...port(f, service) }));
    for (const e of routeTree(root, guides, targets)) {
      const u = load(e.ids);
      const one = e.ids.length === 1; // a fixture connection: code minimum and velocity
      const flow = flowOf(u, service === 'cold' && valve(e.ids));
      const min = Math.max(...e.ids.map((id) => FIXTURES[by.get(id)!.type].supplyIn));
      out.push({ service, shaftId: shaft.id, a: e.a, b: e.b, length: lengthOf(e), flow, units: u, slope: 0, ends: e.ids.length, fixtureId: one ? e.ids[0] : undefined, ...pickWater(flow, s.pipe, service === 'hot' ? s.hotVelocity : s.coldVelocity, min, one ? Infinity : undefined) });
    }
  };
  const nearestHeater = (f: Fixture): Fixture => heaters.reduce((b, h) => (Math.hypot(h.x - f.x, h.y - f.y) < Math.hypot(b.x - f.x, b.y - f.y) ? h : b), heaters[0]);
  const wantsHot = l.fixtures.filter((f) => wsfuOf(f.type, l.publicUse, set)[1] > 0);
  // a heater takes the cold water of the fixtures it serves
  const heaterUnits = new Map(heaters.map((h) => [h.id, units(wantsHot.filter((f) => nearestHeater(f).id === h.id).map((f) => f.id), 1)]));
  for (const shaft of p.shafts) {
    const mine = l.fixtures.filter((f) => shaftOf(f, p.shafts).id === shaft.id);
    const guides = (service: 'water' | 'drain'): Point[] => l.guides.filter((g) => g.service === service && shaftOf(g, p.shafts).id === shaft.id);
    const coldList = mine.filter((f) => wsfuOf(f.type, l.publicUse, set)[0] > 0 || (f.type === 'heater' && s.hot === 'local'));
    water('cold', shaft, riserPoint(shaft, 'cold'), coldList, guides('water'), (ids) => units(ids, 0) + ids.reduce((a, id) => a + (heaterUnits.get(id) ?? 0), 0));
    if (s.hot === 'central') water('hot', shaft, riserPoint(shaft, 'hot'), mine.filter((f) => wantsHot.includes(f)), guides('water').map((g) => ({ x: g.x, y: g.y - 0.15 })), (ids) => units(ids, 1));
    const drains = mine.filter((f) => dfuOf(f.type, l.publicUse, set) > 0);
    // two-pipe: water closets and urinals keep away from the waste line
    const groups = s.drainage === 'two-pipe' ? [drains.filter((f) => FIXTURES[f.type].soil), drains.filter((f) => !FIXTURES[f.type].soil)] : [drains];
    groups.forEach((list, gi) => {
      const root = riserPoint(shaft, 'drain');
      for (const e of routeTree({ x: root.x + gi * WASTE_BESIDE, y: root.y }, guides('drain').map((g) => ({ x: g.x, y: g.y + gi * 0.25 })), list.map((f) => ({ id: f.id, ...port(f, 'drain') })))) {
        const u = e.ids.reduce((a, id) => a + dfuOf(by.get(id)!.type, l.publicUse, set), 0);
        const min = Math.max(...e.ids.map((id) => FIXTURES[by.get(id)!.type].trapIn), 1.5);
        const sizeIn = branchDrainIn(u, min, set) ?? 10;
        const slope = minSlope(sizeIn, set);
        out.push({ service: 'drain', shaftId: shaft.id, a: e.a, b: e.b, length: lengthOf(e), flow: 0, units: u, slope, ends: e.ids.length, sizeIn, label: drainLabel(sizeIn), idMm: drainIdMm(sizeIn), velocity: drainVelocity(sizeIn, slope), lossPaPerM: 0 });
      }
    });
  }
  const gd = l.fixtures.filter((f) => f.type === 'gd');
  if (gd.length) {
    // every drain gets its share of the garage flow, and no less than 1 L/s
    const all = p.levels.reduce((a, q) => a + q.count * q.fixtures.filter((f) => f.type === 'gd').length, 0);
    const share = Math.max(1, (s.garageFlow + (s.rampArea * s.rainfall) / 3600) / all);
    for (const e of routeTree(p.levels.some((q) => q.use === 'garage' && q.areaM2 > 0) ? trapPoint(p) : plantPoint(p, 'sump'), l.guides.filter((g) => g.service === 'drain'), gd.map((f) => ({ id: f.id, x: f.x, y: f.y })))) {
      const flow = share * e.ids.length;
      const sizeIn = drainForFlow(flow, 1, 4);
      out.push({ service: 'garage', shaftId: '', a: e.a, b: e.b, length: lengthOf(e), flow, units: 0, slope: 1, ends: e.ids.length, sizeIn, label: drainLabel(sizeIn), idMm: drainIdMm(sizeIn), velocity: drainVelocity(sizeIn, 1), lossPaPerM: 0 });
    }
  }
  if (s.hot === 'local' && p.shafts.length) {
    for (const h of heaters) {
      const list = wantsHot.filter((f) => nearestHeater(f).id === h.id);
      water('hot', shaftOf(h, p.shafts), port(h, 'hot'), list, [], (ids) => units(ids, 1));
    }
  }
  return out;
}

/** Friction from the riser to the worst outlet of a floor, bar, with 30 % for fittings. */
export function floorLoss(pipes: readonly FloorPipe[], shaftId: string): number {
  const cold = pipes.filter((q) => q.service === 'cold' && q.shaftId === shaftId);
  if (cold.length === 0) return 0.05;
  const k = (q: Point): string => `${q.x},${q.y}`;
  const loss = new Map<string, number>();
  const at = (q: Point): number => {
    const known = loss.get(k(q));
    if (known !== undefined) return known;
    const e = cold.find((c) => k(c.b) === k(q));
    const v = e ? at(e.a) + (1.3 * e.lossPaPerM * e.length) / 1e5 : 0;
    loss.set(k(q), v);
    return v;
  };
  return Math.max(...cold.map((c) => at(c.b)));
}
