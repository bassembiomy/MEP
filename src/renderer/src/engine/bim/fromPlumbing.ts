/** Plumbing families: fixtures, water pipes with drops, sloped drains, stacks and vents, chambers, tanks, pumps, sump pits. */
import { toFixture } from '../plumbing/clearStacks';
import { FIXTURES, dfuOf, tableSet, wsfuOf } from '../plumbing/codes';
import { roofTankFloor } from '../plumbing/design';
import { SUMP_SLOPE, sumpPoint, chamberPoints, interceptorPoint, plantPoint, sewerPoint, trapPoint } from '../plumbing/drainage';
import { TANK_FAMILIES, balancePipes, roundTanks } from '../plumbing/plantRoom';
import { tankParts } from './tankFamily';
import { DRAIN_GAP, INLET, IN_GROUND, drainRoots, dropPoint, falls, inletPoint, onFixture, placeKey as key, port, riserPoint, shaftOf, stackPoint } from '../plumbing/floors';
import type { Fixture, FloorPipe, MainPipe, PipePick, PlantBlock, PlantLayout, PlumbingDesign, PlumbingProject, Point, Riser, Shaft } from '../plumbing/plTypes';
import { type BimElement, type BimLevel, type LevelZones, type ModelNote, type Part, type V3, box, rod } from './bimTypes';
import type { ToWorld } from './fromHvac';
import { drainLabel } from '../plumbing/pipes';
import { type PipeEdge, type PipeMaterial, buildPipes, steelOd } from './pipeFamilies';

/** Corners of a turned rectangle. */
const rectPts = (x: number, y: number, w: number, d: number, deg: number): [number, number][] => {
  const a = (deg * Math.PI) / 180;
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([u, v]) => [x + (u * w * Math.cos(a) - v * d * Math.sin(a)) / 2, y + (u * w * Math.sin(a) + v * d * Math.cos(a)) / 2]);
};
/** The pipes of one line put in order from its start. */
function inOrder(m: readonly MainPipe[], from: Point): MainPipe[] {
  const rest = [...m];
  const out: MainPipe[] = [];
  let at = from;
  const d = (q: Point): number => Math.hypot(q.x - at.x, q.y - at.y);
  while (rest.length) {
    const i = rest.reduce((k, q, j) => (Math.min(d(q.a), d(q.b)) < Math.min(d(rest[k].a), d(rest[k].b)) ? j : k), 0);
    const q = rest.splice(i, 1)[0];
    out.push(d(q.a) <= d(q.b) ? q : { ...q, a: q.b, b: q.a });
    at = out[out.length - 1].b;
  }
  return out;
}
interface Floor { level: BimLevel; zones: LevelZones; at: ToWorld; below: { level: BimLevel; zones: LevelZones } | null; index: number }
const COPPER: Record<number, number> = { 0.5: 15.9, 0.75: 22.2, 1: 28.6, 1.25: 34.9, 1.5: 41.3, 2: 54, 2.5: 66.7, 3: 79.4, 4: 104.8, 6: 155.6 };
/** Outside diameter, m. PPR and uPVC carry it in their label. */
/** Shaft as it is drawn on the plans, m. */
const SHAFT_W = 0.7;
const SHAFT_D = 0.6;

export function pipeOd(q: Pick<PipePick, 'sizeIn' | 'label'>, m: PipeMaterial): number {
  if (m === 'steel') return steelOd(q.sizeIn);
  if (m === 'copper') return (COPPER[q.sizeIn] ?? q.sizeIn * 25.4 + 3) / 1000;
  return (parseFloat(q.label.replace(/[^\d.]/g, '')) || q.sizeIn * 25.4) / 1000;
}
const HOT_INS = 0.019;

/** Depth of the water pipes of a level: cold above hot. */
export function waterDepth(p: PlumbingProject, d: PlumbingDesign, storey: number): { depth: number; cold: number; hot: number } {
  const st = d.storeys[storey];
  const m = p.settings.pipe;
  const max = (list: Pick<PipePick, 'sizeIn' | 'label'>[]): number => list.reduce((a, q) => Math.max(a, pipeOd(q, m)), 0);
  const f = d.floorPipes[st.levelId] ?? [];
  const first = d.storeys.find((q) => q.levelId === st.levelId)!.index === storey;
  const mains = first && d.mains.some((q) => q.levelId === st.levelId && q.service === 'cold') ? [d.water.transferMain, ...d.water.zones.map((z) => z.main)].filter((q): q is PipePick => !!q) : [];
  const cold = max([...f.filter((q) => q.service === 'cold'), ...mains]);
  const hot = max(f.filter((q) => q.service === 'hot'));
  return { cold, hot, depth: cold + (hot ? hot + 2 * HOT_INS + 0.03 : 0) };
}

/** Space under the slab that the drains of the storey above take, m. */
export function drainDepth(d: PlumbingDesign, storey: number): number {
  const st = d.storeys[storey];
  const pipes = st ? d.floorPipes[st.levelId] ?? [] : [];
  return Math.max(0, ...[...new Set(pipes.filter((q) => q.service === 'drain' || q.service === 'garage').map((q) => `${q.service}|${q.shaftId}`))].map((k) => {
    const mine = pipes.filter((q) => `${q.service}|${q.shaftId}` === k);
    return DRAIN_GAP + mine.reduce((m, q) => Math.max(m, pipeOd(q, 'upvc')), 0) * 1.2 + Math.max(0, ...falls(mine).values());
  }));
}

function fixtureParts(f: Fixture, x: number, y: number, z: number): Part[] {
  const { w, d } = FIXTURES[f.type] as unknown as { w: number; d: number };
  const turn = -f.rot;
  const a = (turn * Math.PI) / 180;
  /** Box in fixture axes: v towards the user. */
  const b = (u: number, v: number, bw: number, bd: number, z0: number, z1: number): Part => box(x + u * Math.cos(a) + v * Math.sin(a), y + u * Math.sin(a) - v * Math.cos(a), bw, bd, z + z0, z + z1, turn);
  switch (f.type) {
    case 'wc': return [b(0, -d / 2 + 0.09, w, 0.18, 0.38, 0.78), b(0, 0.09, w * 0.6, d - 0.25, 0, 0.36), b(0, 0.09, w * 0.95, d - 0.2, 0.36, 0.42)];
    case 'wcv': case 'bidet': return [b(0, 0, w * 0.6, d - 0.05, 0, 0.34), b(0, 0.02, w * 0.95, d - 0.04, 0.34, 0.4), ...(f.type === 'wcv' ? [b(0.06, -d / 2 + 0.05, 0.12, 0.08, 0.4, 0.82)] : [])];
    case 'urinal': return [b(0, -d / 4, w, d / 2, 0.55, 1.15), b(0, 0, w, d, 0.55, 0.7)];
    case 'lav': return [b(0, 0, w, d, 0.7, 0.85), b(0, -d / 6, 0.18, 0.18, 0, 0.7), b(0, -d / 2 + 0.05, 0.05, 0.05, 0.85, 1)];
    case 'shower': return [b(0, 0, w, d, 0, 0.08), b(0, -d / 2 + 0.03, 0.03, 0.03, 1.1, 2.05), b(0, -d / 2 + 0.18, 0.2, 0.33, 2.03, 2.06), b(0, -d / 2 + 0.03, 0.26, 0.06, 1.06, 1.14)];
    case 'bath': return [b(0, 0, w, d, 0, 0.55), b(0, -d / 2 + 0.05, 0.26, 0.08, 0.55, 0.7)];
    case 'sink': return [b(0, 0, w, d, 0.72, 0.9), b(0, 0, w - 0.04, d - 0.04, 0, 0.72), b(0, -d / 2 + 0.06, 0.05, 0.05, 0.9, 1.15)];
    case 'heater': return [b(0, 0, w, d, 1.75, 2.4)];
    case 'hose': return [b(0, 0, 0.08, 0.1, 0.55, 0.65)];
    case 'fd': case 'gd': case 'rd': return [b(0, 0, w, d, -0.02, 0.005), b(0, 0, w * 0.6, d * 0.6, -0.12, -0.02)];
    case 'mop': return [b(0, 0, w, d, 0, 0.6), b(0, -d / 2 + 0.05, 0.26, 0.1, 0.6, 0.95)];
    default: return [b(0, 0, w, d, 0, f.type === 'df' ? 0.95 : 0.85)];
  }
}

export function plumbingElements(p: PlumbingProject, d: PlumbingDesign, floors: readonly Floor[], notes: ModelNote[]): BimElement[] {
  const out: BimElement[] = [];
  if (!floors.length) return out;
  const mat = p.settings.pipe as PipeMaterial;
  const first = floors[0];
  const last = floors[floors.length - 1];
  const ground = floors.find((f) => !d.storeys[f.index].below) ?? first;
  /** Height of the plumbing project to the building model, storey by storey. */
  const mapZ = (z: number): number => {
    const f = [...floors].reverse().find((q) => d.storeys[q.index].z <= z + 0.01) ?? first;
    return f.level.elev + (z - d.storeys[f.index].z);
  };
  const set = tableSet(p.code, p.settings);
  /** Services that a fixture must be connected to. */
  const needs = (t: Fixture['type']): string => [...(wsfuOf(t, false, set)[0] > 0 || (t === 'heater' && p.settings.hot === 'local') ? ['cold'] : []), ...(p.settings.hot !== 'none' && wsfuOf(t, false, set)[1] > 0 ? ['hot'] : []), ...(dfuOf(t, false, set) > 0 ? ['drain'] : [])].join(' ');
  const waterZ = (f: Floor): { cold: number; hot: number } => {
    const b = f.zones.bands.find((q) => q.band === 'water');
    const w = waterDepth(p, d, f.index);
    const mid = b?.z ?? f.level.elev + 0.3;
    return { cold: mid + w.depth / 2 - w.cold / 2, hot: mid - w.depth / 2 + w.hot / 2 + HOT_INS };
  };
  const V = (f: Floor, q: Point, z: number): V3 => { const [x, y] = f.at(q.x, q.y); return [x, y, z]; };
  const zoneOf = (storey: number): number => Math.max(0, d.water.zones.findIndex((z) => z.storeys.includes(storey)));
  /** Risers of several pressure zones stand side by side in the shaft. */
  const riserAt = (shaftId: string, service: 'cold' | 'hot', zone: number): Point => {
    const s = p.shafts.find((q) => q.id === shaftId)!;
    const r = riserPoint(s, service);
    return { x: r.x, y: zone && service === 'hot' ? s.y - 0.14 - 0.13 * zone : r.y - 0.13 * zone };
  };

  /** Height of the low end of the drains of a floor at a stack. */
  const rootZ = (f: Floor, shaftId: string, service: 'drain' | 'garage' = 'drain'): number => {
    const mine = (d.floorPipes[d.storeys[f.index].levelId] ?? []).filter((q) => q.service === service && q.shaftId === shaftId);
    return (f.below ? f.below.zones.soffit : f.level.elev - IN_GROUND) - DRAIN_GAP - mine.reduce((m, q) => Math.max(m, pipeOd(q, 'upvc')), 0) / 2 - Math.max(0, ...falls(mine).values());
  };

  for (const f of floors) {
    const st = d.storeys[f.index];
    const l = p.levels.find((q) => q.id === st.levelId)!;
    const elev = f.level.elev;
    const pipes = d.floorPipes[l.id] ?? [];
    const base = { disc: 'PLUMBING' as const, levelId: f.level.id };
    const netOf = (service: string, shaftId: string): string => `P-${f.level.id}-${service}-${shaftId}`;
    const wz = waterZ(f);
    for (const q of l.fixtures) {
      // with central hot water nothing is connected to a room heater
      if (q.type === 'heater' && p.settings.hot === 'central') continue;
      const [x, y] = f.at(q.x, q.y);
      const sh = p.shafts.length ? shaftOf(q, p.shafts).id : '';
      const def = FIXTURES[q.type];
      const drain = q.type === 'fd' || q.type === 'gd' || q.type === 'rd';
      out.push({ ...base, id: `P-${f.level.id}-fx-${q.id}`, system: q.type === 'rd' ? 'STORM' : q.type === 'gd' ? 'GARAGE-DRAIN' : 'SANITARY', cat: drain ? 'drain' : 'fixture', family: def.label, type: def.tag, parts: fixtureParts(q, x, y, elev), nets: [netOf('cold', sh), netOf('hot', sh), netOf('drain', sh), netOf('garage', ''), `P-fx-${q.id}`, ...(q.type === 'rd' ? ['P-storm'] : [])], ref: 'Typical fixture dimensions; rough-in from the approved submittal', props: { Tag: def.tag, ...(needs(q.type) ? { Needs: needs(q.type) } : {}), ...(q.type === 'heater' ? { Heater: 1 } : {}) } });
    }
    for (const service of ['cold', 'hot'] as const) {
      for (const shaftId of new Set(pipes.filter((q) => q.service === service).map((q) => q.shaftId))) {
        const mine = pipes.filter((q) => q.service === service && q.shaftId === shaftId);
        const z = wz[service];
        const edges: PipeEdge[] = mine.map((q, i) => ({ id: `${i}`, a: V(f, q.a, z), b: V(f, q.b, z), od: pipeOd(q, mat), nominalIn: q.sizeIn, label: q.label, props: { 'Flow L/s': Math.round(q.flow * 100) / 100 } }));
        const valves: BimElement[] = [];
        /** From the run under the ceiling, down in the wall, through the stop valve into the body. */
        const connect = (fx: Fixture, q: FloorPipe, from: Point): void => {
          const k = INLET[fx.type];
          if (!k || edges.some((e) => e.id === `d-${fx.id}`)) return;
          const e = { od: pipeOd(q, mat), nominalIn: q.sizeIn, label: q.label, props: { Fixture: FIXTURES[fx.type].tag } };
          const [down, inlet] = [dropPoint(fx, service), inletPoint(fx, service)];
          if (Math.hypot(down.x - from.x, down.y - from.y) > 0.01) edges.push({ id: `w-${fx.id}`, a: V(f, from, z), b: V(f, down, z), ...e });
          edges.push({ id: `d-${fx.id}`, a: V(f, down, z), b: V(f, down, elev + k.z), ...e }, { id: `i-${fx.id}`, a: V(f, down, elev + k.z), b: V(f, inlet, elev + k.z), ...e });
          if (k.body !== k.z) edges.push({ id: `u-${fx.id}`, a: V(f, inlet, elev + k.z), b: V(f, inlet, elev + k.body), ...e });
          if (['shower', 'bath', 'mop', 'hose', 'urinal', 'wcv'].includes(fx.type)) return;
          const side = down.x === inlet.x && down.y === inlet.y ? 0 : 1 / Math.hypot(inlet.x - down.x, inlet.y - down.y);
          const on = (t: number): V3 => V(f, { x: down.x + (inlet.x - down.x) * side * t, y: down.y + (inlet.y - down.y) * side * t }, elev + k.z);
          valves.push({ ...base, id: `P-${f.level.id}-${service[0]}v-${fx.id}`, system: service === 'cold' ? 'COLD-WATER' : 'HOT-WATER', cat: 'valve', family: 'Stop valve of a fixture', type: q.label, parts: [rod(on(0.085), on(0.125), e.od * 0.8)], nets: [netOf(service, shaftId), `P-fx-${fx.id}`], ref: 'IPC 606.2, shutoff valve on each fixture supply', props: { Fixture: FIXTURES[fx.type].tag } });
        };
        for (const fx of l.fixtures) {
          if (service === 'hot' && fx.type === 'heater') continue;
          const at = port(fx, service);
          const q = mine.find((e) => Math.hypot(at.x - e.b.x, at.y - e.b.y) < 0.01);
          if (q) connect(fx, q, at);
        }
        const zone = zoneOf(f.index);
        const shaft = p.shafts.find((q) => q.id === shaftId);
        const main = mine.reduce<FloorPipe | null>((m, q) => (!m || q.idMm > m.idMm ? q : m), null);
        if (shaft && main && zone && (service === 'cold' || p.settings.hot === 'central')) edges.push({ id: 'riser-link', a: V(f, riserAt(shaftId, service, zone), z), b: V(f, riserPoint(shaft, service), z), od: pipeOd(main, mat), nominalIn: main.sizeIn, label: main.label });
        // local heaters feed the hot pipes from their own height
        if (service === 'hot' && p.settings.hot === 'local') for (const h of l.fixtures.filter((q) => q.type === 'heater')) {
          const a = port(h, 'hot');
          const e = mine.find((q) => Math.hypot(q.a.x - a.x, q.a.y - a.y) < 0.01);
          if (e) connect(h, e, a);
        }
        out.push(...valves);
        out.push(...buildPipes(edges, { prefix: `P-${f.level.id}-${service[0]}w-${shaftId}-`, disc: 'PLUMBING', system: service === 'cold' ? 'COLD-WATER' : 'HOT-WATER', levelId: f.level.id, material: mat, nets: [netOf(service, shaftId), `P-riser-${service}`], soffit: f.zones.soffit, ...(service === 'hot' ? { ins: HOT_INS } : {}) }));
      }
    }
    // drains hang under the slab of their floor, or lie in the ground below the lowest one
    const under = f.below ? f.below.zones.soffit : elev - IN_GROUND;
    for (const service of ['drain', 'garage'] as const) {
      for (const shaftId of new Set(pipes.filter((q) => q.service === service).map((q) => q.shaftId))) {
        const mine = pipes.filter((q) => q.service === service && q.shaftId === shaftId);
        const rise = falls(mine);
        const root = rootZ(f, shaftId, service);
        const zAt = (q: Point): number => root + (rise.get(key(q)) ?? 0);
        const edges: PipeEdge[] = mine.map((q, i) => ({ id: `${i}`, a: V(f, q.a, zAt(q.a)), b: V(f, q.b, zAt(q.b)), od: pipeOd(q, 'upvc'), nominalIn: q.sizeIn, label: q.label, props: { 'Fixture units': q.units } }));
        for (const fx of l.fixtures) {
          const at = service === 'garage' ? { x: fx.x, y: fx.y } : port(fx, 'drain');
          const e = mine.find((q) => Math.hypot(q.b.x - at.x, q.b.y - at.y) < 0.002);
          if (!e || (service === 'garage') !== (fx.type === 'gd')) continue;
          const trap = FIXTURES[fx.type].trapIn || e.sizeIn;
          const top = elev + (fx.type === 'urinal' ? 0.62 : fx.type === 'fd' || fx.type === 'gd' ? -0.05 : 0.03);
          const w = { od: Math.min(pipeOd(e, 'upvc'), Math.max(0.05, trap * 0.0275)), nominalIn: trap, label: `Ø${Math.round(Math.min(pipeOd(e, 'upvc'), Math.max(0.05, trap * 0.0275)) * 1000)}`, props: { Fixture: FIXTURES[fx.type].tag } };
          edges.push({ id: `d-${fx.id}`, a: V(f, e.b, top), b: V(f, e.b, zAt(e.b)), ...w });
          // the waste of a wall fixture leaves through the wall
          if (fx.type === 'urinal') edges.push({ id: `o-${fx.id}`, a: V(f, onFixture(fx, 0, 0.06 - 0.5 * FIXTURES.urinal.d), top), b: V(f, e.b, top), ...w });
        }
        if (service === 'garage' && (d.drainage.sumps[0] || d.drainage.interceptor)) {
          const at = d.drainage.interceptor ? trapPoint(p) : plantPoint(p, 'sump');
          const e = mine.find((q) => key(q.a) === key(at)) ?? mine[0];
          edges.push({ id: 'to-sump', a: V(f, at, zAt(at)), b: V(f, at, first.level.elev - 0.6), od: pipeOd(e, 'upvc'), nominalIn: e.sizeIn, label: e.label });
        }
        out.push(...buildPipes(edges, { prefix: `P-${f.level.id}-${service}-${shaftId}-`, disc: 'PLUMBING', system: service === 'garage' ? 'GARAGE-DRAIN' : 'DRAINAGE', levelId: f.level.id, material: 'upvc', nets: [netOf(service, shaftId), 'P-stack'], ...(f.below ? { soffit: under } : {}) }));
      }
    }
  }
  const sys = { disc: 'PLUMBING' as const };
  const disc: PipeEdge[] = [];
  // water risers of each pressure zone
  /** Heights of the ends of the pieces of a riser: the branch of each storey leaves at the height of its runs. */
  const riserHeights = (r: Riser): number[] => {
    if (!r.segments.length) return [];
    return [mapZ(r.segments[0].from), ...r.segments.map((g) => { const f = floors.find((q) => q.index === g.storey); return f && (d.floorPipes[d.storeys[g.storey].levelId] ?? []).some((q) => q.service === r.service) ? waterZ(f)[r.service] : mapZ(g.to); })];
  };
  d.water.zones.forEach((z, zi) => z.risers.forEach((r) => {
    const s = p.shafts.find((q) => q.tag === r.shaftTag);
    if (!s) return;
    const at = riserAt(s.id, r.service, zi);
    const h = riserHeights(r);
    const edges = r.segments.map((g, i): PipeEdge => ({ id: `${i}`, a: V(first, at, h[i]), b: V(first, at, h[i + 1]), od: pipeOd(g, mat), nominalIn: g.sizeIn, label: g.label, props: { Source: 1, Zone: z.tag, 'Flow L/s': Math.round(g.flow * 100) / 100 } }));
    const levelNets = floors.map((f) => `P-${f.level.id}-${r.service}-${s.id}`);
    out.push(...buildPipes(edges, { prefix: `P-riser-${z.tag}-${r.service}-${s.tag}-`, ...sys, system: r.service === 'cold' ? 'COLD-WATER' : 'HOT-WATER', levelId: first.level.id, material: mat, nets: [`P-riser-${r.service}`, ...levelNets], ...(r.service === 'hot' ? { ins: HOT_INS } : {}) }));
  }));
  // stacks with their vents
  const shaftNotes = new Map<string, string>();
  /** Freest place in the shaft for a vent: away from the risers, the stacks and the branches of every floor. */
  const ventPlace = (s: Shaft, stack: Point, od: number, vod: number): Point => {
    const pipesNear = (drain: boolean): { a: Point; b: Point; r: number }[] => p.levels.flatMap((l) => (d.floorPipes[l.id] ?? []).filter((q) => q.shaftId === s.id && (q.service === 'drain') === drain).map((q) => ({ a: q.a, b: q.b, r: q.idMm / 1350 })));
    const near = pipesNear(false);
    // drain branches belong to the same stack; the vent keeps off them where it can
    const drains = pipesNear(true);
    for (const q of d.mains) {
      if (q.levelId === last.level.id || q.levelId === p.levels[p.levels.length - 1].id || !['cold', 'hot', 'return'].includes(q.service) || Math.hypot(q.b.x - s.x, q.b.y - s.y) > 0.7) continue;
      near.push({ a: q.a, b: q.b, r: 0.05 });
      // its link to a riser of the lower zones: along y, then along x
      d.water.zones.forEach((v, z) => { if (v.kind !== 'booster' && z) return; const to = riserAt(s.id, q.service === 'cold' ? 'cold' : 'hot', z); const c = { x: q.b.x, y: to.y }; near.push({ a: q.b, b: c, r: 0.05 }, { a: c, b: to, r: 0.05 }); });
    }
    const risers = d.water.zones.flatMap((_, z) => [riserAt(s.id, 'cold', z), ...(p.settings.hot === 'central' ? [riserAt(s.id, 'hot', z), { x: riserPoint(s, 'return').x, y: riserAt(s.id, 'hot', z).y }] : [])]).map((q) => ({ ...q, r: q.x > s.x ? 0.035 : 0.055 })).map((q) => ({ a: q, b: q, r: q.r }));
    const spots = [...risers, ...d.drainage.stacks.filter((q) => q.shaftTag === s.tag).map((q) => ({ ...stackPoint(s, q.kind === 'waste'), r: od / 2 })).map((q) => ({ a: q, b: q, r: q.r }))];
    const gap = (q: Point, list: typeof near): number => Math.min(...list.map((e) => { const n = e.a.x === e.b.x && e.a.y === e.b.y ? e.a : { x: Math.min(Math.max(q.x, Math.min(e.a.x, e.b.x)), Math.max(e.a.x, e.b.x)), y: Math.min(Math.max(q.y, Math.min(e.a.y, e.b.y)), Math.max(e.a.y, e.b.y)) }; return Math.hypot(n.x - q.x, n.y - q.y) - e.r - vod / 2; }));
    // its links to the stack pass the risers as well
    const bodies = p.levels.flatMap((l) => l.fixtures.filter((f) => Math.hypot(f.x - s.x, f.y - s.y) < 2));
    const room = (q: Point): number => Math.min(...bodies.map((f) => toFixture(f, q) - vod / 2), gap(q, [...near, ...spots]), ...[0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map((t) => gap({ x: q.x + (stack.x - q.x) * t, y: q.y + (stack.y - q.y) * t }, risers)));
    const spread = Array.from({ length: 41 }, (_, i) => (i - 20) * 0.02);
    const all = spread.flatMap((x) => spread.map((y) => ({ x: s.x + x, y: s.y + y }))).map((q) => ({ q, r: Math.min(room(q), 0.05), own: drains.length ? Math.min(gap(q, drains), 0) : 0, far: Math.hypot(q.x - stack.x, q.y - stack.y) }));
    const outside = (q: Point): number => Math.max(0, Math.abs(q.x - s.x) + vod / 2 - SHAFT_W / 2) + Math.max(0, Math.abs(q.y - s.y) + vod / 2 - SHAFT_D / 2);
    const best = all.sort((u, v) => v.r - u.r || v.own - u.own || outside(u.q) - outside(v.q) || u.far - v.far)[0].q;
    // the clear size that all the pipes need, with 50 mm to the walls
    const half = (k: 'x' | 'y', add: number): number => Math.max(...[...spots.map((q) => Math.abs(q.a[k] - s[k]) + q.r), Math.abs(best[k] - s[k]) + vod / 2]) + add;
    const [w, h] = [half('x', 0.05), half('y', 0.05)].map((v) => Math.ceil(v * 20) / 10);
    if (w > SHAFT_W + 0.1 || h > SHAFT_D + 0.1) shaftNotes.set(s.tag, `Shaft ${s.tag} needs a clear size of ${w.toFixed(1)} x ${h.toFixed(1)} m for the risers of ${d.water.zones.length} pressure zones, the stack and its vent.`);
    return best;
  };
  const chambers = d.drainage.chambers;
  const zGround = ground.level.elev;
  const chamberAt = chamberPoints(p);
  const inv = (tag: string): number => zGround + (chambers.find((c) => c.tag === tag)?.invert ?? -1);
  const roof = d.storeys[last.index].use === 'roof' ? last.level.elev : last.level.elev + last.level.height;
  const drains = d.mains.filter((m) => m.service === 'drain' && !d.drainage.sumps.some((q) => q.tag === m.to));
  let run: typeof drains = [];
  const runs: (typeof drains)[] = [];
  for (const m of drains) {
    const prev = run[run.length - 1];
    if (prev && Math.hypot(prev.b.x - m.a.x, prev.b.y - m.a.y) < 1e-6 && prev.to === m.to) run.push(m);
    else runs.push((run = [m]));
  }
  d.drainage.stacks.forEach((st, i) => {
    const shaft = p.shafts.find((q) => q.tag === st.shaftTag);
    if (!shaft) return;
    const at = stackPoint(shaft, st.kind === 'waste');
    const mine = runs.find((r) => Math.hypot(r[0].a.x - at.x, r[0].a.y - at.y) < 0.01);
    const slope = 0.01;
    const len = mine?.reduce((a, m) => a + Math.hypot(m.a.x - m.b.x, m.a.y - m.b.y), 0) ?? 0;
    const zb = (mine ? inv(mine[0].to ?? '') : zGround - 1) + 0.05 + (len + 0.001) * slope;
    const pick = { sizeIn: st.sizeIn, label: `Ø${Math.round(st.sizeIn * 25.4)}` };
    const od = pipeOd({ sizeIn: st.sizeIn, label: mine?.[0].label ?? pick.label }, 'upvc');
    const top = roof + 0.3;
    const edges: PipeEdge[] = [{ id: 's', a: V(first, at, zb), b: V(first, at, top), od, nominalIn: st.sizeIn, label: `Ø${Math.round(od * 1000)}`, props: { Source: 1, Tag: st.tag, 'Fixture units': st.units } }];
    let z = zb;
    mine?.forEach((m, j) => { const e = z - Math.hypot(m.a.x - m.b.x, m.a.y - m.b.y) * slope; edges.push({ id: `m${j}`, a: V(ground, m.a, z), b: V(ground, m.b, e), od: pipeOd({ sizeIn: st.baseIn, label: m.label }, 'upvc'), nominalIn: st.baseIn, label: m.label, props: { To: m.to ?? '' } }); z = e; });
    const lowest = Math.min(...st.loads.map((q) => q.storey), last.index);
    const nets = ['P-stack', 'P-site'];
    out.push(...buildPipes(edges, { prefix: `P-${st.tag}-${i}-`, ...sys, system: 'DRAINAGE', levelId: first.level.id, material: 'upvc', nets }));
    if (st.ventIn) {
      const vz = (floors.find((f) => f.index === lowest) ?? first).level.elev;
      const vod = (Math.round(st.ventIn * 25.4) + (st.ventIn > 2 ? 10 : 0)) / 1000;
      const vp = ventPlace(shaft, at, od, vod);
      const vl = `Ø${Math.round(vod * 1000)} vent`;
      out.push(...buildPipes([{ id: 'v', a: V(first, vp, vz + 0.9), b: V(first, vp, roof - 0.6), od: vod, nominalIn: st.ventIn, label: vl }, { id: 'v0', a: V(first, vp, vz + 0.9), b: V(first, at, vz + 0.75), od: vod, nominalIn: st.ventIn, label: vl }, { id: 'v1', a: V(first, vp, roof - 0.6), b: V(first, at, roof - 0.45), od: vod, nominalIn: st.ventIn, label: vl }], { prefix: `P-${st.tag}-${i}-vent-`, ...sys, system: 'DRAINAGE', levelId: first.level.id, material: 'upvc', nets }));
    }
  });
  for (const text of shaftNotes.values()) notes.push({ status: 'WARN', text });
  chambers.forEach((c, i) => {
    const q = chamberAt[i] ?? c;
    const [x, y] = ground.at(q.x, q.y);
    const side = Number(c.size.match(/\d+/)?.[0] ?? 600);
    const w = side > 10 ? side / 1000 : side;
    const zi = zGround + c.invert;
    const zt = zGround + c.ground;
    out.push({ ...sys, id: `P-${c.tag}`, system: 'DRAINAGE', cat: 'chamber', family: 'Inspection chamber with cover', type: c.size, levelId: ground.level.id, parts: [box(x, y, w + 0.3, w + 0.3, zi - 0.15, zt - 0.05), box(x, y, 0.6, 0.6, zt - 0.05, zt)], nets: ['P-site'], ref: 'Drainage design, chamber schedule', props: { Tag: c.tag, 'Invert m': Math.round(zi * 1000) / 1000, 'Depth m': Math.round(c.depth * 100) / 100 } });
    const n = chamberAt[i + 1] ?? sewerPoint(p);
    const od = pipeOd({ sizeIn: c.next.sizeIn, label: '' }, 'upvc');
    out.push(...buildPipes([{ id: 'n', a: V(ground, q, zi + od / 2), b: V(ground, n, zGround + c.next.invertEnd + od / 2), od, nominalIn: c.next.sizeIn, label: `Ø${Math.round(od * 1000)}`, props: { Slope: `${c.next.slope}%` } }], { prefix: `P-${c.tag}-`, ...sys, system: 'DRAINAGE', levelId: ground.level.id, material: 'upvc', nets: ['P-site'] }));
  });
  d.drainage.sumps.forEach((q, i) => {
    const at = sumpPoint(p, d.drainage.sumps, i);
    const [x, y] = first.at(at.x, at.y);
    const z0 = first.level.elev - q.depth;
    const net = ['P-stack', 'P-site', ...floors.map((f) => `P-${f.level.id}-garage-`)];
    const g = { ...sys, system: q.kind === 'garage' ? 'GARAGE-DRAIN' as const : 'DRAINAGE' as const, levelId: first.level.id, nets: net, ref: 'Drainage design, sump pit' };
    out.push({ ...g, id: `P-${q.tag}`, cat: 'chamber', family: 'Sump pit with two submersible pumps', type: `${q.length}x${q.width}x${q.depth} m`, parts: [box(x, y, q.length + 0.4, q.width + 0.4, z0 - 0.2, z0), ...([[-1, 0], [1, 0], [0, -1], [0, 1]] as const).map(([u, v]) => box(x + (u * (q.length + 0.2)) / 2, y + (v * (q.width + 0.2)) / 2, u ? 0.2 : q.length + 0.4, u ? q.width : 0.2, z0, first.level.elev))], props: { Tag: q.tag } });
    for (const s of [-1, 1]) out.push({ ...g, id: `P-${q.tag}-p${s}`, cat: 'pump', family: 'Submersible drainage pump', type: `${q.pumps.flowEach.toFixed(1)} L/s, ${q.pumps.headM.toFixed(0)} m`, parts: [rod([x + (s * q.length) / 4, y, z0], [x + (s * q.length) / 4, y, z0 + 0.5], 0.13)], props: { Tag: q.pumps.tag } });
    if (q.kind === 'sewage') {
      // stacks of the floors below ground, and the drain to the pit under the lowest floor
      const flow = d.mains.filter((m) => m.to === q.tag);
      const rise = new Map([[key(at), z0 + q.depth - q.inletDepth]]);
      for (let n = -1; n !== rise.size; ) { n = rise.size; for (const m of flow) if (rise.has(key(m.b)) && !rise.has(key(m.a))) rise.set(key(m.a), rise.get(key(m.b))! + ((Math.abs(m.a.x - m.b.x) + Math.abs(m.a.y - m.b.y)) * SUMP_SLOPE) / 100); }
      const edges: PipeEdge[] = flow.map((m, j) => ({ id: `${j}`, a: V(first, m.a, rise.get(key(m.a)) ?? z0), b: V(first, m.b, rise.get(key(m.b)) ?? z0), od: pipeOd({ sizeIn: m.sizeIn!, label: m.label }, 'upvc'), nominalIn: m.sizeIn!, label: m.label, props: { To: q.tag } }));
      const heights = new Map<string, { at: Point; z: number[]; od: number; nominalIn: number; label: string }>();
      for (const f of floors.filter((e) => d.storeys[e.index].below)) for (const r of drainRoots(d.floorPipes[d.storeys[f.index].levelId] ?? [])) {
        const e = r.pipes.reduce((m, o) => ((o.sizeIn ?? 0) > (m.sizeIn ?? 0) ? o : m));
        const own = heights.get(key(r.at)) ?? { at: r.at, z: [rise.get(key(r.at)) ?? z0], od: 0, nominalIn: 0, label: '' };
        if (pipeOd(e, 'upvc') > own.od) Object.assign(own, { od: pipeOd(e, 'upvc'), nominalIn: e.sizeIn, label: e.label });
        own.z.push(rootZ(f, r.shaftId));
        heights.set(key(r.at), own);
      }
      for (const [k, h] of heights) { h.z.sort((a, b) => a - b); h.z.slice(1).forEach((t, j) => t - h.z[j] > 0.01 && edges.push({ id: `s-${k}-${j}`, a: V(first, h.at, t), b: V(first, h.at, h.z[j]), od: h.od, nominalIn: h.nominalIn, label: h.label, props: { To: q.tag } })); }
      out.push(...buildPipes(edges, { prefix: `P-${q.tag}-in-`, ...sys, system: 'DRAINAGE', levelId: first.level.id, material: 'upvc', nets: net }));
    }
    const mine = d.mains.filter((m) => m.service === 'pumped' && m.label.startsWith(q.tag));
    if (!mine.length) return;
    const od = pipeOd({ sizeIn: q.dischargeIn, label: '' }, 'upvc');
    const zp = ground === first ? zGround - 0.45 : (floors[floors.indexOf(ground) - 1].zones.beamBottom - 0.15);
    const e = { od, nominalIn: q.dischargeIn, label: `Ø${Math.round(od * 1000)}`, props: { Tag: q.tag } };
    const end = mine[mine.length - 1];
    const edges: PipeEdge[] = [{ id: 'up', a: V(first, mine[0].a, z0 + 0.5), b: V(first, mine[0].a, zp), ...e }, ...mine.map((m, j): PipeEdge => ({ id: `m${j}`, a: V(ground, m.a, zp), b: V(ground, m.b, zp), ...e })), { id: 'dn', a: V(ground, end.b, zp), b: V(ground, end.b, Math.min(zp - 0.1, inv(end.to ?? '') + 0.4)), ...e }];
    out.push(...buildPipes(edges, { prefix: `P-${q.tag}-`, ...sys, system: g.system, levelId: first.level.id, material: 'upvc', nets: net }));
  });
  // headers from the plant to the shafts
  const W = d.water;
  const allCold = p.shafts.flatMap((s) => floors.flatMap((q) => [`P-${q.level.id}-cold-${s.id}`, `P-${q.level.id}-hot-${s.id}`]));
  const nets = ['P-riser-cold', 'P-riser-hot', 'P-plant', ...allCold];
  const floorOf = (levelId: string): Floor => floors.find((f) => d.storeys[f.index].levelId === levelId) ?? first;
  /** Height of the main pipes on the level of the plant: under the slab, or on supports on the roof. */
  const mainZ = (f: Floor, l: PlantLayout | null | undefined, k: number): number => (l?.kind === 'roof' ? f.level.elev + 0.5 + k * 0.2 : waterZ(f).cold);
  const main = (label: string, service: MainPipe['service'], zone: number, pick: { od: number; nominalIn: number; label: string }, l: PlantLayout | null, from: { at: Point; z: number }[], ends: { at: Point; z: number }[] = [], lane = 0): void => {
    const mine = d.mains.filter((m) => m.service === service && m.label === label);
    if (!mine.length) return;
    const f = floorOf(mine[0].levelId);
    const z = mainZ(f, l, lane) - (service === 'cold' || l?.kind === 'roof' ? 0 : pick.od + 0.1);
    const e = { ...pick, props: { Service: label.split(' ')[0] } };
    const edges: PipeEdge[] = mine.map((m, i) => ({ id: `${i}`, a: V(f, m.a, z), b: V(f, m.b, z), ...e }));
    [...from, ...ends].forEach((q, i) => Math.abs(q.z - z) > 0.03 && edges.push({ id: `n${i}`, a: V(f, q.at, q.z), b: V(f, q.at, z), ...e }));
    if (zone >= 0) for (const s of p.shafts) {
      const end = mine.map((m) => m.b).filter((q) => Math.abs(q.x - s.x) < 0.6 && Math.abs(Math.abs(q.y - s.y) - 0.3) < 0.02)[0];
      if (!end) continue;
      const to = service === 'return' ? { x: riserPoint(s, 'return').x, y: riserAt(s.id, 'hot', zone).y } : riserAt(s.id, service as 'cold' | 'hot', zone);
      edges.push({ id: `l-${s.id}`, a: V(f, end, z), b: V(f, { x: end.x, y: to.y }, z), ...e }, { id: `m-${s.id}`, a: V(f, { x: end.x, y: to.y }, z), b: V(f, to, z), ...e });
      const reach = W.zones[zone].risers.filter((r) => r.shaftTag === s.tag && r.service === (service === 'return' ? 'hot' : service)).flatMap(riserHeights);
      if (service === 'return') {
        // the return riser joins the hot riser at its far end
        const far = reach.reduce((a, q) => (Math.abs(q - z) > Math.abs(a - z) ? q : a), reach[0] ?? z);
        if (Math.abs(far - z) > 0.1) edges.push({ id: `v-${s.id}`, a: V(f, to, z), b: V(f, to, far), ...e }, { id: `j-${s.id}`, a: V(f, to, far), b: V(f, riserAt(s.id, 'hot', zone), far), ...e });
        continue;
      }
      const near = reach.reduce((a, q) => (Math.abs(q - z) < Math.abs(a - z) ? q : a), reach[0] ?? z);
      if (Math.abs(near - z) > 0.05 && !(Math.min(...reach) < z && Math.max(...reach) > z)) edges.push({ id: `v-${s.id}`, a: V(f, to, z), b: V(f, to, near), ...e });
    }
    out.push(...buildPipes(edges, { prefix: `P-main-${label.replace(/[^\w]+/g, '-')}-${service}-`, ...sys, system: service === 'cold' ? 'COLD-WATER' : 'HOT-WATER', levelId: f.level.id, material: mat, nets, ...(service === 'cold' ? {} : { ins: HOT_INS }), ...(l?.kind === 'roof' ? {} : { soffit: f.zones.soffit }) }));
  };
  const pickOf = (q: Pick<PipePick, 'sizeIn' | 'label'>): { od: number; nominalIn: number; label: string } => ({ od: pipeOd(q, mat), nominalIn: q.sizeIn, label: q.label });
  const OUT_Z = 1.2;
  if (W.transfer && W.transferMain) {
    const l = d.plant.ground;
    const b = l?.blocks.find((q) => q.tag === W.transfer!.tag);
    const f = floorOf(l?.levelId ?? p.levels[0].id);
    main(`TP ${W.transferMain.label}`, 'cold', -1, pickOf(W.transferMain), l, b?.placed ? [{ at: b.out, z: f.level.elev + OUT_Z }] : []);
    // the riser of the transfer pumps and its run over the roof into the tank
    const s = p.shafts[0];
    const end = d.mains.filter((m) => m.service === 'cold' && m.label === `TP ${W.transferMain!.label}`).map((m) => m.b).find((q) => s && Math.abs(q.x - s.x) < 0.6 && Math.abs(Math.abs(q.y - s.y) - 0.3) < 0.02);
    const fill = s ? inOrder(d.mains.filter((m) => m.service === 'cold' && m.label.startsWith('FILL ')), s) : [];
    if (s && end && fill.length && d.plant.roof) {
      const r = d.plant.roof;
      const zf = mainZ(f, l, 0);
      const zr = last.level.elev + 0.65;
      const tankZ = mapZ(roofTankFloor(p, d.storeys)) + r.tank.base;
      const rim = tankZ + r.tank.height - 0.12;
      const e = { ...pickOf(W.transferMain), props: { Service: 'TP' } };
      const out0 = Math.sign(end.y - s.y);
      // beside the drains and fixtures of the floors that it passes
      const drains = p.levels.flatMap((q) => (d.floorPipes[q.id] ?? []).filter((w) => w.service === 'drain').map((w) => ({ ...w, r: w.idMm / 1700 })));
      const fixtures = p.levels.flatMap((q) => q.fixtures.filter((w) => Math.hypot(w.x - end.x, w.y - end.y) < 2));
      const own = 0.03;
      const room = (q: Point): number => Math.min(0.03, ...fixtures.map((w) => toFixture(w, q) - own), ...drains.map((w) => {
        const [dx, dy] = [w.b.x - w.a.x, w.b.y - w.a.y];
        const t = Math.min(1, Math.max(0, ((q.x - w.a.x) * dx + (q.y - w.a.y) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(q.x - w.a.x - t * dx, q.y - w.a.y - t * dy) - w.r - own;
      }));
      const up = [0.06, 0.12, 0.18, 0.24, 0.3, 0.4].map((v) => ({ x: end.x, y: end.y + out0 * v })).reduce((m, q) => (room(q) > room(m) + 0.001 ? q : m));
      const t = fill[fill.length - 1].b;
      const a = fill[0].a;
      const n = Math.hypot(r.body.x - t.x, r.body.y - t.y) || 1;
      const side = (r.body.rot * Math.PI) / 180;
      // straight into the wall behind the riser
      const dirs = [[Math.cos(side), Math.sin(side)], [-Math.sin(side), Math.cos(side)]].flatMap(([u, v]) => [[u, v], [-u, -v]]);
      const dir = dirs.reduce((m, q) => { const hit = (w: number[]): boolean => { const k = { x: t.x + w[0] * 0.3, y: t.y + w[1] * 0.3 }; const [dx, dy] = [k.x - r.body.x, k.y - r.body.y]; return Math.abs(dx * Math.cos(side) + dy * Math.sin(side)) < r.body.w / 2 && Math.abs(-dx * Math.sin(side) + dy * Math.cos(side)) < r.body.d / 2; }; return hit(q) && !hit(m) ? q : m; }, [(r.body.x - t.x) / n, (r.body.y - t.y) / n]);
      const edges: PipeEdge[] = [
        { id: 'in', a: V(f, end, zf), b: V(f, up, zf), ...e }, { id: 'up', a: V(f, up, zf), b: V(last, up, zr), ...e },
        { id: 'x', a: V(last, up, zr), b: V(last, { x: up.x, y: a.y }, zr), ...e }, { id: 'y', a: V(last, { x: up.x, y: a.y }, zr), b: V(last, a, zr), ...e },
        ...fill.map((m, i): PipeEdge => ({ id: `f${i}`, a: V(last, m.a, zr), b: V(last, m.b, zr), ...e })),
        { id: 'top', a: V(last, t, zr), b: V(last, t, rim), ...e }, { id: 'into', a: V(last, t, rim), b: V(last, { x: t.x + dir[0] * 0.3, y: t.y + dir[1] * 0.3 }, rim), ...e }
      ].filter((q) => Math.hypot(q.a[0] - q.b[0], q.a[1] - q.b[1], q.a[2] - q.b[2]) > 0.01);
      out.push(...buildPipes(edges, { prefix: 'P-transfer-', ...sys, system: 'COLD-WATER', levelId: last.level.id, material: mat, nets }));
    }
  }
  W.zones.forEach((z, zi) => {
    const l = z.kind === 'booster' ? d.plant.ground : d.plant.roof;
    if (!l) return;
    const f = floorOf(l.levelId);
    const e0 = l.kind === 'roof' ? last.level.elev : f.level.elev;
    const b = l.blocks.find((q) => q.tag === z.pumps?.tag);
    const h = l.blocks.find((q) => q.tag === z.heater?.tag);
    const floorZ = l.kind === 'roof' ? mapZ(roofTankFloor(p, d.storeys)) + l.tank.base : 0;
    const from = b?.placed ? [{ at: b.out, z: e0 + OUT_Z }] : z.pumps ? [] : [{ at: l.outlet, z: floorZ + 0.2 }];
    main(`${z.tag} ${z.main.label}`, 'cold', zi, pickOf(z.main), l, from, [], zi % 3);
    const hot = z.risers.filter((r) => r.service === 'hot').flatMap((r) => r.segments);
    if (!z.heater || !h?.placed || !hot.length) return;
    const big = hot.reduce((a, q) => (q.idMm > a.idMm ? q : a));
    main(`${h.tag} FEED ${big.label}`, 'cold', -1, pickOf(big), l, from.map((q) => ({ ...q })), [{ at: h.suction, z: e0 + 0.4 }], zi % 3);
    main(`${h.tag} ${big.label}`, 'hot', zi, pickOf(big), l, [{ at: h.out, z: e0 + 1.6 }], [], 1 + (zi % 3));
    main(`${z.heater.pump.tag} ${z.heater.returnLabel}`, 'return', zi, { od: pipeOd({ sizeIn: 0.75, label: z.heater.returnLabel }, mat), nominalIn: 0.75, label: z.heater.returnLabel }, l, [{ at: { x: h.out.x + 0.15, y: h.out.y }, z: e0 + 0.7 }], [], [2, 4, 7][zi % 3]);
  });
  for (const l of [d.plant.ground, d.plant.roof]) if (l) {
    const f = floorOf(l.levelId);
    const roofed = l.kind === 'roof';
    const e0 = roofed ? last.level.elev : f.level.elev;
    const tf = roofed ? mapZ(roofTankFloor(p, d.storeys)) : e0;
    const buried = !roofed && !!p.site.plant?.ground?.buried;
    const z0 = buried ? e0 - l.tank.height - (l.tank.material === 'reinforced-concrete' ? 0.2 : 0.06) : tf + l.tank.base;
    const g = { ...sys, levelId: (roofed ? last : f).level.id, nets: ['P-plant'] };
    const deg = l.body.rot;
    const [cx, cy] = f.at(l.body.x, l.body.y);
    const t = l.tank;
    const fam = TANK_FAMILIES[t.material];
    const parts: Part[] = t.round
      ? roundTanks(l).flatMap((q) => { const [x, y] = f.at(q.x, q.y); return [rod([x, y, z0 - t.base], [x, y, z0 - 0.01], q.dia / 2 + 0.05), rod([x, y, z0], [x, y, z0 + t.height], q.dia / 2), rod([x, y, z0 + t.height], [x, y, z0 + t.height + 0.08], 0.25)]; })
      : tankParts(rectPts(l.body.x, l.body.y, l.body.w, l.body.d, deg).map(([x, y]) => f.at(x, y)), { material: t.material, wall: t.wall, z0, height: t.height, base: buried ? 0 : t.base, compartments: t.compartments, module: fam.module });
    // the stand of a raised roof tank
    if (roofed && tf - e0 > 0.15) for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1]]) { const c = Math.cos((deg * Math.PI) / 180); const s = -Math.sin((deg * Math.PI) / 180); const [a, b] = [(u * (l.body.w - 0.3)) / 2, (v * (l.body.d - 0.3)) / 2]; parts.push(box(cx + a * c - b * s, cy + a * s + b * c, 0.3, 0.3, e0, tf, -deg)); }
    out.push({ ...g, id: `P-${t.tag}`, system: 'SANITARY', cat: 'tank', family: `Water tank, ${fam.name}`, type: `${t.volumeM3.toFixed(1)} m3, ${t.round ? `${t.round} round tanks` : `${t.length}x${t.width} m`}, water ${t.depth.toFixed(2)} m`, parts, ref: `Water demand calculation. ${fam.note}`, props: { Tag: t.tag, Material: fam.name, 'Volume m3': t.volumeM3, Compartments: t.compartments, Position: l.drawn ? 'Room drawn by the designer' : 'Automatic' } });
    const pick = pickOf(l.suctionPipe);
    const zs = e0 + 0.25;
    const zo = z0 + 0.2;
    const e1 = { ...pick, props: { Service: 'Suction' } };
    const low = l.suction.map((q, i): PipeEdge => ({ id: `${i}`, a: V(f, q.a, zs), b: V(f, q.b, zs), ...e1 }));
    balancePipes(l).forEach((q, i) => low.push({ id: `q${i}`, a: V(f, q.a, zo), b: V(f, q.b, zo), ...e1 }));
    // a raised tank: the outlet drops beside its wall
    const wall = (q: Point): Point | null => {
      const a = (deg * Math.PI) / 180;
      const [u, v] = [(q.x - l.body.x) * Math.cos(a) + (q.y - l.body.y) * Math.sin(a), -(q.x - l.body.x) * Math.sin(a) + (q.y - l.body.y) * Math.cos(a)];
      const [du, dv] = [Math.abs(u) - l.body.w / 2, Math.abs(v) - l.body.d / 2];
      if (Math.max(du, dv) > 0.2 || Math.min(du, dv) > 0) return null;
      const [x, y] = du > dv ? [Math.sign(u) * (l.body.w / 2 - 0.05), v] : [u, Math.sign(v) * (l.body.d / 2 - 0.05)];
      return { x: l.body.x + x * Math.cos(a) - y * Math.sin(a), y: l.body.y + x * Math.sin(a) + y * Math.cos(a) };
    };
    if (Math.abs(zo - zs) > 0.06) {
      const ends = l.suction.flatMap((q) => [q.a, q.b]);
      ends.filter((q) => ends.filter((t) => Math.hypot(t.x - q.x, t.y - q.y) < 0.01).length === 1).forEach((q, i) => { const w = wall(q); if (w) low.push({ id: `o${i}`, a: V(f, q, zs), b: V(f, q, zo), ...e1 }, { id: `w${i}`, a: V(f, q, zo), b: V(f, w, zo), ...e1 }); });
    }
    const turnBy = (b: PlantBlock, q: Point, n: number): Point => { const a = (b.rot * Math.PI) / 180; return { x: q.x - Math.sin(a) * n, y: q.y + Math.cos(a) * n }; };
    for (const b of l.blocks) {
      if (!b.placed) continue;
      const set = [W.transfer, ...W.zones.map((z) => z.pumps)].find((q) => q?.tag === b.tag);
      const zone = W.zones.find((z) => z.heater?.tag === b.tag);
      b.items.forEach((q, i) => {
        const [x, y] = f.at(q.x, q.y);
        const id = `P-${b.tag}-${i}`;
        if (b.kind === 'heater') out.push({ ...g, id, system: 'HOT-WATER', cat: 'equipment', family: 'Storage water heater', type: `${Math.round((zone?.heater?.storageL ?? 0) / b.items.length)} L`, parts: [rod([x, y, e0], [x, y, e0 + 0.1], q.dia / 2 - 0.05), rod([x, y, e0 + 0.1], [x, y, e0 + 1.85], q.dia / 2)], ref: 'ASHRAE Handbook, HVAC Applications; size typical, confirm with the submittal', props: { Tag: b.tag, 'Power kW': zone?.heater?.powerKw ?? 0 } });
        else if (q.vessel) out.push({ ...g, id, system: 'SANITARY', cat: 'equipment', family: 'Pressure vessel with membrane', type: `${set?.vesselL ?? 0} L`, parts: [rod([x, y, e0 + 0.15], [x, y, e0 + 1.55], q.dia / 2), rod([x, y, e0], [x, y, e0 + 0.15], q.dia / 3)], ref: 'Volume from the design; size typical, confirm with the submittal', props: { Tag: b.tag } });
        else out.push({ ...g, id, system: 'SANITARY', cat: 'pump', family: 'Vertical multistage pump on plinth', type: `${(set?.flowEach ?? 0).toFixed(1)} L/s, ${(set?.headM ?? 0).toFixed(0)} m, ${set?.motorKw ?? 0} kW`, parts: [box(x, y, 0.4, 0.5, e0, e0 + 0.1, -b.rot), rod([x, y, e0 + 0.1], [x, y, e0 + 0.95], 0.11), box(x, y, 0.16, 0.3, e0 + 0.14, e0 + 0.34, -b.rot)], ref: 'Pump duty from the design; size typical, confirm with the submittal', props: { Tag: b.tag } });
      });
      if (b.kind === 'heater' && zone && b.items.length > 1) {
        // headers of the heaters, with a branch to each one
        const segs = zone.risers.filter((r) => r.service === 'hot').flatMap((r) => r.segments);
        const op = segs.length ? pickOf(segs.reduce((a, q) => (q.idMm > a.idMm ? q : a))) : pickOf(zone.main);
        for (const [service, from, z, dir] of [['cold', b.suction, e0 + 0.4, -1], ['hot', b.out, e0 + 1.6, 1]] as const) {
          let at: Point = from;
          const edges = b.items.flatMap((q, i): PipeEdge[] => { const n = turnBy(b, q, dir * (0.13 + q.dia / 2)); const e = { ...op, props: { Service: b.tag } }; const r = [{ id: `h${i}`, a: V(f, at, z), b: V(f, n, z), ...e }, { id: `b${i}`, a: V(f, n, z), b: V(f, turnBy(b, q, dir * (q.dia / 2 - 0.03)), z), ...e }]; at = n; return r; });
          out.push(...buildPipes(edges, { prefix: `P-${b.tag}-${service}-`, ...g, system: service === 'hot' ? 'HOT-WATER' : 'COLD-WATER', material: mat, ...(service === 'hot' ? { ins: HOT_INS } : {}) }));
        }
      }
      if (b.kind !== 'pumps' || !set) continue;
      // headers of the set, a branch to and from each pump
      const zp = e0 + 0.24;
      const items = b.items.filter((q) => !q.vessel);
      const [sv, ov] = [-0.5, b.d - 0.77];
      const vessel = b.items.find((q) => q.vessel);
      const mains = W.transfer === set ? W.transferMain! : W.zones.find((z) => z.pumps === set)!.main;
      const op = pickOf(mains);
      const small = { ...op, od: Math.min(op.od, 0.063) };
      let s0 = b.suction;
      let o0 = b.out;
      items.forEach((q, i) => {
        const [si, oi] = [turnBy(b, q, sv), turnBy(b, q, ov)];
        low.push({ id: `s-${b.tag}-${i}`, a: V(f, s0, zs), b: V(f, si, zs), ...pick, props: { Service: 'Suction' } });
        const e = { ...small, props: { Service: b.tag } };
        const outs: PipeEdge[] = [{ id: `h${i}`, a: V(f, o0, e0 + OUT_Z), b: V(f, oi, e0 + OUT_Z), ...op, props: { Service: b.tag } }, { id: `u${i}`, a: V(f, oi, zp), b: V(f, oi, e0 + OUT_Z), ...e }, { id: `p${i}`, a: V(f, turnBy(b, q, 0.12), zp), b: V(f, oi, zp), ...e }];
        disc.push(...outs.map((k) => ({ ...k, id: `${b.tag}-${k.id}` })));
        low.push({ id: `b-${b.tag}-${i}`, a: V(f, si, zs), b: V(f, si, zp), ...small, props: { Service: 'Suction' } }, { id: `c-${b.tag}-${i}`, a: V(f, si, zp), b: V(f, turnBy(b, q, -0.12), zp), ...small, props: { Service: 'Suction' } });
        [s0, o0] = [si, oi];
      });
      if (vessel) disc.push({ id: `${b.tag}-v`, a: V(f, o0, e0 + OUT_Z), b: V(f, turnBy(b, vessel, Math.max(vessel.dia / 2 - 0.05, 0.1)), e0 + OUT_Z), ...small, props: { Service: b.tag } });
    }
    const real = (q: PipeEdge): boolean => Math.hypot(q.a[0] - q.b[0], q.a[1] - q.b[1], q.a[2] - q.b[2]) > 0.02;
    out.push(...buildPipes(low.filter(real), { prefix: `P-suction-${l.kind}-`, ...g, system: 'COLD-WATER', material: mat }));
    out.push(...buildPipes(disc.splice(0).filter(real), { prefix: `P-discharge-${l.kind}-`, ...g, system: 'COLD-WATER', material: mat }));
    if (l.problems.length) notes.push(...l.problems.map((q) => ({ status: 'WARN' as const, text: `${t.tag}: ${q}` })));
  }
  // a main pipe may touch the plant only where it ends there
  for (const e of out) if (/^P-(main|transfer)-/.test(e.id) && !/-(n\d+|top|into)(-|$)|support/.test(e.id)) e.nets = e.nets.filter((q) => q !== 'P-plant');
  // rain water: drain, pipe under the roof slab, leader, drain round the building
  const storm = d.drainage.storm;
  if (storm) {
    const label = drainLabel(storm.leaderIn);
    const od = pipeOd({ sizeIn: storm.leaderIn, label }, 'upvc');
    const drain = d.mains.filter((m) => m.service === 'storm');
    // inverts from the outfall upwards at the fall of the design
    const fall = Math.max(1, p.settings.sewerSlope) / 100;
    const long = new Map<string, number>();
    for (const m of [...drain].reverse()) long.set(key(m.a), (long.get(key(m.b)) ?? 0) + Math.hypot(m.a.x - m.b.x, m.a.y - m.b.y));
    for (let again = true; again; ) { again = false; for (const m of drain) { const v = (long.get(key(m.b)) ?? 0) + Math.hypot(m.a.x - m.b.x, m.a.y - m.b.y); if (Math.abs((long.get(key(m.a)) ?? 0) - v) > 1e-6) { long.set(key(m.a), v); again = true; } } }
    const far = Math.max(0, ...long.values());
    const top = zGround + p.settings.siteLevel - 0.45;
    const z = (q: Point): number => top - (far - (long.get(key(q)) ?? 0)) * fall;
    const roofF = floors.find((f) => d.storeys[f.index].use === 'roof') ?? last;
    const under = (roofF.below?.zones.soffit ?? roofF.level.elev - 0.25) - 0.08 - od / 2;
    const net = ['P-storm', 'P-site'];
    const auto = d.leaders.some((q) => q.id.startsWith('auto-'));
    for (const q of d.leaders) {
      const c = { x: q.at.x, y: q.drain.y };
      const [l1, l2] = [Math.abs(q.drain.x - c.x), Math.abs(c.y - q.at.y)];
      const e = { od, nominalIn: storm.leaderIn, label, props: { Tag: q.tag } };
      const edges: PipeEdge[] = [
        { id: 'd', a: V(roofF, q.drain, roofF.level.elev - 0.02), b: V(roofF, q.drain, under), ...e }, { id: 'h1', a: V(roofF, q.drain, under), b: V(roofF, c, under - l1 * 0.01), ...e }, { id: 'h2', a: V(roofF, c, under - l1 * 0.01), b: V(roofF, q.at, under - (l1 + l2) * 0.01), ...e },
        { id: 'v', a: V(roofF, q.at, under - (l1 + l2) * 0.01), b: V(ground, q.at, z(q.at)), ...e }
      ].filter((k) => Math.hypot(k.a[0] - k.b[0], k.a[1] - k.b[1], k.a[2] - k.b[2]) > 0.01);
      out.push(...buildPipes(edges, { prefix: `P-${q.tag}-`, ...sys, system: 'STORM', levelId: roofF.level.id, material: 'upvc', nets: net }));
      if (q.id.startsWith('auto-')) { const [x, y] = roofF.at(q.drain.x, q.drain.y); out.push({ ...sys, id: `P-${q.tag}-rd`, system: 'STORM', cat: 'drain', family: 'Roof drain with dome strainer', type: label, levelId: roofF.level.id, parts: [rod([x, y, roofF.level.elev - 0.02], [x, y, roofF.level.elev + 0.03], 0.15), rod([x, y, roofF.level.elev + 0.03], [x, y, roofF.level.elev + 0.13], 0.1, 0.03)], nets: net, ref: 'Storm water design', props: { Tag: q.tag } }); }
    }
    const edges = drain.map((m, i): PipeEdge => { const o = pipeOd({ sizeIn: m.sizeIn ?? 4, label: drainLabel(m.sizeIn ?? 4) }, 'upvc'); return { id: `${i}`, a: V(ground, m.a, z(m.a)), b: V(ground, m.b, z(m.b)), od: o, nominalIn: m.sizeIn ?? 4, label: `Ø${Math.round(o * 1000)}`, props: { Slope: `${(fall * 100).toFixed(1)}%` } }; });
    out.push(...buildPipes(edges, { prefix: 'P-storm-', ...sys, system: 'STORM', levelId: ground.level.id, material: 'upvc', nets: net }));
    notes.push({ status: 'INFO', text: `Rain water: ${d.leaders.length} leaders ${label}${auto ? ' at automatic places, because the roof plan has no roof drains' : ''}. The outfall is at ${(top - far * fall - zGround).toFixed(2)} m from the ground floor. Confirm the storm sewer level on site.` });
  }
  // sand trap and oil interceptor on the way to the sump
  const oi = d.drainage.interceptor;
  if (oi) {
    const trap = trapPoint(p);
    const at = interceptorPoint(p, oi.length);
    const e0 = first.level.elev;
    const net = ['P-stack', 'P-site', ...floors.map((f) => `P-${f.level.id}-garage-`)];
    const g = { ...sys, system: 'GARAGE-DRAIN' as const, levelId: first.level.id, nets: net };
    const pit = (q: Point, w: number, h: number, depth: number): Part[] => { const [x, y] = first.at(q.x, q.y); const t = 0.15; return [box(x, y, w + 2 * t, h + 2 * t, e0 - depth - t, e0 - depth), box(x, y - (h + t) / 2, w + 2 * t, t, e0 - depth, e0 - 0.05), box(x, y + (h + t) / 2, w + 2 * t, t, e0 - depth, e0 - 0.05), box(x - (w + t) / 2, y, t, h, e0 - depth, e0 - 0.05), box(x + (w + t) / 2, y, t, h, e0 - depth, e0 - 0.05), box(x, y, w + 2 * t, h + 2 * t, e0 - 0.05, e0)]; };
    out.push({ ...g, id: 'P-sand-trap', cat: 'chamber', family: 'Sand trap', type: `${oi.sandTrap} mm`, parts: pit(trap, 0.6, 0.6, 0.9), ref: 'IPC 1003.4 or UPC 1017', props: { Tag: 'ST-1' } }, { ...g, id: `P-${oi.tag}`, cat: 'chamber', family: 'Oil interceptor', type: `${oi.volumeM3.toFixed(1)} m3`, parts: pit(at, oi.length, oi.width, oi.depth + 0.5), ref: 'IPC 1003.4 or UPC 1017', props: { Tag: oi.tag } });
    const m = inOrder(d.mains.filter((q) => q.service === 'garage'), trap);
    const size = m[0]?.sizeIn ?? 4;
    const od = pipeOd({ sizeIn: size, label: drainLabel(size) }, 'upvc');
    let z = e0 - 0.55;
    out.push(...buildPipes(m.map((q, i): PipeEdge => { const a = z; z -= Math.hypot(q.a.x - q.b.x, q.a.y - q.b.y) * 0.01; return { id: `${i}`, a: V(first, q.a, a), b: V(first, q.b, z), od, nominalIn: size, label: `Ø${Math.round(od * 1000)}` }; }), { prefix: 'P-oi-', ...g, material: 'upvc' }));
  }
  return out;
}
