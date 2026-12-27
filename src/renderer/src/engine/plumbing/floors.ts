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

/** The heater that serves a fixture: the nearest one of the level. */
export function heaterOf(l: Pick<PlLevel, 'fixtures'>, f: Fixture, pub: boolean, set: 'IPC' | 'UPC'): Fixture | undefined {
  if (wsfuOf(f.type, pub, set)[1] <= 0) return undefined;
  const d = (h: Fixture): number => Math.hypot(h.x - f.x, h.y - f.y);
  return l.fixtures.reduce<Fixture | undefined>((b, h) => (h.type === 'heater' && (!b || d(h) < d(b)) ? h : b), undefined);
}
/** Loads of one storey of a level per shaft id. Quantities without a plan are shared equally by the shafts. */
export function levelLoads(p: PlumbingProject, l: PlLevel): Map<string, Loads> {
  const set = tableSet(p.code, p.settings);
  const shafts = shaftsOf(p);
  const out = new Map(shafts.map((s) => [s.id, emptyLoads()]));
  if (l.fixtures.length) for (const f of l.fixtures) {
    const own = out.get(shaftOf(f, shafts).id)!;
    addLoad(own, f.type, 1, l.publicUse, set);
    // the water of a room heater comes from the riser of the heater
    const h = p.settings.hot === 'local' ? heaterOf(l, f, l.publicUse, set) : undefined;
    const via = h && out.get(shaftOf(h, shafts).id)!;
    const [c, hot, tot] = wsfuOf(f.type, l.publicUse, set);
    if (!via || via === own) continue;
    own.total += c - tot;
    own.hot -= hot;
    via.total += hot;
    via.hot += hot;
    via.types.add('heater');
  }
  else for (const [t, n] of Object.entries(l.quantities) as [FixtureType, number][]) for (const s of shafts) addLoad(out.get(s.id)!, t, n / shafts.length, l.publicUse, set);
  return out;
}

/** Place on the plan of a point in the axes of the fixture: u to its right, v towards the user. */
export function onFixture(f: Fixture, u: number, v: number): Point {
  const a = (f.rot * Math.PI) / 180;
  return { x: f.x + u * Math.cos(a) - v * Math.sin(a), y: f.y + u * Math.sin(a) + v * Math.cos(a) };
}
/** Supply pipes go down in the wall, this far behind the back of the fixture, m. */
const IN_WALL = 0.12;
/** Cold on the right, hot on the left; a tap with one pipe has it in the middle. */
// a heater has its connections farther apart, so that it can hang right over a fixture
const side = (f: Fixture, service: 'cold' | 'hot'): number => (f.type === 'hose' || f.type === 'df' ? 0 : (service === 'hot' ? -1 : 1) * (f.type === 'heater' ? 0.15 : 0.1));
/** End of the runs of a level at a fixture: cold in the wall, hot before the wall, so that the runs stay apart; the waste outlet of the body for drains. */
export function port(f: Fixture, service: PipeService): Point {
  const def = FIXTURES[f.type];
  if (service === 'drain') return onFixture(f, 0, f.type === 'fd' || f.type === 'gd' || f.type === 'rd' ? 0 : f.type === 'urinal' ? -0.5 * def.d - 0.06 : f.type === 'lav' ? -def.d / 6 : 0.25 * def.d);
  return onFixture(f, side(f, service === 'hot' ? 'hot' : 'cold'), (service === 'hot' ? 0.08 : -IN_WALL) - 0.5 * def.d);
}
/** Where a supply goes down in the wall. */
export const dropPoint = (f: Fixture, service: 'cold' | 'hot'): Point => onFixture(f, side(f, service), -IN_WALL - 0.5 * FIXTURES[f.type].d);
/** How the supply enters the body: depth behind the back, height of the stop valve or mixer, height of the inlet of the body, m. */
export const INLET: Partial<Record<FixtureType, { in: number; z: number; body: number }>> = {
  wc: { in: 0.08, z: 0.2, body: 0.4 }, wcv: { in: 0.06, z: 0.75, body: 0.75 }, urinal: { in: 0.05, z: 1.1, body: 1.1 }, lav: { in: 0.07, z: 0.55, body: 0.72 }, shower: { in: 0.03, z: 1.1, body: 1.1 },
  bath: { in: 0.05, z: 0.65, body: 0.65 }, bidet: { in: 0.05, z: 0.2, body: 0.2 }, sink: { in: 0.07, z: 0.55, body: 0.55 }, dw: { in: 0.04, z: 0.4, body: 0.4 }, wm: { in: 0.04, z: 0.75, body: 0.75 },
  mop: { in: 0.05, z: 0.9, body: 0.9 }, hose: { in: 0.05, z: 0.6, body: 0.6 }, df: { in: 0.04, z: 0.6, body: 0.6 }, heater: { in: 0.1, z: 1.7, body: 1.77 }
};
export const inletPoint = (f: Fixture, service: 'cold' | 'hot'): Point => onFixture(f, side(f, service), (INLET[f.type]?.in ?? 0.05) - 0.5 * FIXTURES[f.type].d);

/** Last piece of every supply on the plan: from the end of the run through the wall into the fixture. */
export function connections(l: PlLevel, pipes: readonly FloorPipe[]): { service: 'cold' | 'hot'; fixtureId: string; a: Point; b: Point }[] {
  const near = (p: Point, q: Point): boolean => Math.abs(p.x - q.x) < 0.002 && Math.abs(p.y - q.y) < 0.002;
  return l.fixtures.flatMap((f) => (['cold', 'hot'] as const).flatMap((service) => {
    const at = port(f, service);
    if (!pipes.some((q) => q.service === service && (near(q.a, at) || near(q.b, at)))) return [];
    return [{ service, fixtureId: f.id, a: service === 'cold' ? at : dropPoint(f, service), b: inletPoint(f, service) }];
  }));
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
  const nearestHeater = (f: Fixture): Fixture | undefined => heaterOf(l, f, l.publicUse, set);
  const wantsHot = l.fixtures.filter((f) => wsfuOf(f.type, l.publicUse, set)[1] > 0);
  // a heater takes the cold water of the fixtures it serves
  const heaterUnits = new Map(heaters.map((h) => [h.id, units(wantsHot.filter((f) => nearestHeater(f)?.id === h.id).map((f) => f.id), 1)]));
  for (const shaft of p.shafts) {
    const mine = l.fixtures.filter((f) => shaftOf(f, p.shafts).id === shaft.id);
    const guides = (service: 'water' | 'drain'): Point[] => l.guides.filter((g) => g.service === service && shaftOf(g, p.shafts).id === shaft.id);
    const coldList = mine.filter((f) => wsfuOf(f.type, l.publicUse, set)[0] > 0 || (f.type === 'heater' && s.hot === 'local' && heaterUnits.get(f.id)! > 0));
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
      const list = wantsHot.filter((f) => nearestHeater(f)?.id === h.id);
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

/** Name of a place on the plan, to the millimetre. */
export const placeKey = (q: Point): string => `${q.x.toFixed(3)},${q.y.toFixed(3)}`;
/** Height of the points of a drain tree above its lowest end, m. */
export function falls(mine: readonly FloorPipe[]): Map<string, number> {
  const rise = new Map<string, number>();
  const child = new Set(mine.map((q) => placeKey(q.b)));
  for (const q of mine) if (!child.has(placeKey(q.a))) rise.set(placeKey(q.a), 0);
  for (let again = true; again; ) {
    again = false;
    for (const q of mine) if (rise.has(placeKey(q.a)) && !rise.has(placeKey(q.b))) { rise.set(placeKey(q.b), rise.get(placeKey(q.a))! + (q.length * q.slope) / 100); again = true; }
  }
  return rise;
}
/** Drains hang this far under the slab, or lie this deep in the ground when nothing is below, m. */
export const DRAIN_GAP = 0.06;
export const IN_GROUND = 0.35;
/** Depth of the low end of a drain tree under the finished floor, to the centre of the pipe, m. */
export const rootDepth = (mine: readonly FloorPipe[]): number => IN_GROUND + DRAIN_GAP + Math.max(0, ...mine.map((q) => drainOd(q.sizeIn))) / 2 + Math.max(0, ...falls(mine).values());
/** Outside diameter of a drain, m. */
const drainOd = (sizeIn: number): number => (parseFloat(drainLabel(sizeIn).replace(/[^\d.]/g, '')) || sizeIn * 25.4) / 1000;
/** The drains of a level by the stack that they run to. */
export function drainRoots(pipes: readonly FloorPipe[]): { shaftId: string; at: Point; pipes: FloorPipe[] }[] {
  return [...new Set(pipes.filter((q) => q.service === 'drain').map((q) => q.shaftId))].flatMap((shaftId) => {
    const mine = pipes.filter((q) => q.service === 'drain' && q.shaftId === shaftId);
    const ends = new Set(mine.map((q) => placeKey(q.b)));
    const starts = [...new Map(mine.filter((q) => !ends.has(placeKey(q.a))).map((q) => [placeKey(q.a), q.a])).values()];
    return starts.map((at) => {
      const from = new Set([placeKey(at)]);
      const own: FloorPipe[] = [];
      for (let n = -1; n !== own.length; ) { n = own.length; for (const q of mine) if (from.has(placeKey(q.a)) && !own.includes(q)) { own.push(q); from.add(placeKey(q.b)); } }
      return { shaftId, at, pipes: own };
    });
  });
}
