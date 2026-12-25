/** Plumbing families: fixtures, water pipes with drops, sloped drains, stacks and vents, chambers, tanks, pumps, sump pits. */
import { FIXTURES } from '../plumbing/codes';
import { roofTankFloor } from '../plumbing/design';
import { chamberPoints, plantPoint, sewerPoint } from '../plumbing/drainage';
import { port, riserPoint, shaftOf } from '../plumbing/floors';
import type { Fixture, FloorPipe, PipePick, PlumbingDesign, PlumbingProject, Point, Tank } from '../plumbing/plTypes';
import { type BimElement, type BimLevel, type LevelZones, type ModelNote, type Part, type V3, box, rod } from './bimTypes';
import type { ToWorld } from './fromHvac';
import { type PipeEdge, type PipeMaterial, buildPipes, steelOd } from './pipeFamilies';

interface Floor { level: BimLevel; zones: LevelZones; at: ToWorld; below: { level: BimLevel; zones: LevelZones } | null; index: number }
const COPPER: Record<number, number> = { 0.5: 15.9, 0.75: 22.2, 1: 28.6, 1.25: 34.9, 1.5: 41.3, 2: 54, 2.5: 66.7, 3: 79.4, 4: 104.8, 6: 155.6 };
/** Outside diameter, m. PPR and uPVC carry it in their label. */
export function pipeOd(q: Pick<PipePick, 'sizeIn' | 'label'>, m: PipeMaterial): number {
  if (m === 'steel') return steelOd(q.sizeIn);
  if (m === 'copper') return (COPPER[q.sizeIn] ?? q.sizeIn * 25.4 + 3) / 1000;
  return (parseFloat(q.label.replace(/[^\d.]/g, '')) || q.sizeIn * 25.4) / 1000;
}
const HOT_INS = 0.019;
/** Height of the supply outlet above the floor, m. */
const OUTLET: Partial<Record<Fixture['type'], number>> = { wc: 0.2, wcv: 0.75, urinal: 1.1, lav: 0.55, shower: 1.1, bath: 0.65, bidet: 0.2, sink: 0.55, dw: 0.4, wm: 0.9, mop: 0.9, hose: 0.6, df: 0.6, heater: 1.7 };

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

/** Height of the points of a drain tree above its lowest end, m. */
function falls(mine: readonly FloorPipe[]): Map<string, number> {
  const rise = new Map<string, number>();
  const child = new Set(mine.map((q) => key(q.b)));
  for (const q of mine) if (!child.has(key(q.a))) rise.set(key(q.a), 0);
  for (let again = true; again; ) {
    again = false;
    for (const q of mine) if (rise.has(key(q.a)) && !rise.has(key(q.b))) { rise.set(key(q.b), rise.get(key(q.a))! + (q.length * q.slope) / 100); again = true; }
  }
  return rise;
}
const key = (q: Point): string => `${q.x.toFixed(3)},${q.y.toFixed(3)}`;
const DRAIN_GAP = 0.06;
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
    case 'wcv': case 'bidet': return [b(0, 0, w * 0.6, d - 0.05, 0, 0.34), b(0, 0.02, w * 0.95, d, 0.34, 0.4)];
    case 'urinal': return [b(0, -d / 4, w, d / 2, 0.55, 1.15), b(0, 0, w, d, 0.55, 0.7)];
    case 'lav': return [b(0, 0, w, d, 0.7, 0.85), b(0, -d / 6, 0.18, 0.18, 0, 0.7), b(0, -d / 2 + 0.05, 0.05, 0.05, 0.85, 1)];
    case 'shower': return [b(0, 0, w, d, 0, 0.08), b(0, -d / 2 + 0.03, 0.03, 0.03, 0.9, 2.05), b(0, -d / 2 + 0.18, 0.2, 0.2, 2.03, 2.06)];
    case 'bath': return [b(0, 0, w, d, 0, 0.55)];
    case 'sink': return [b(0, 0, w, d, 0.72, 0.9), b(0, -d / 2 + 0.06, 0.05, 0.05, 0.9, 1.15)];
    case 'heater': return [b(0, 0, w, d, 1.75, 2.4)];
    case 'hose': return [b(0, 0, 0.08, 0.1, 0.55, 0.65)];
    case 'fd': case 'gd': case 'rd': return [b(0, 0, w, d, -0.02, 0.005), b(0, 0, w * 0.6, d * 0.6, -0.12, -0.02)];
    default: return [b(0, 0, w, d, f.type === 'mop' ? 0.3 : 0, f.type === 'df' ? 0.95 : 0.85)];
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
    return { x: r.x, y: r.y - 0.16 * zone };
  };

  for (const f of floors) {
    const st = d.storeys[f.index];
    const l = p.levels.find((q) => q.id === st.levelId)!;
    const elev = f.level.elev;
    const pipes = d.floorPipes[l.id] ?? [];
    const base = { disc: 'PLUMBING' as const, levelId: f.level.id };
    const netOf = (service: string, shaftId: string): string => `P-${f.level.id}-${service}-${shaftId}`;
    const wz = waterZ(f);
    const byId = new Map(l.fixtures.map((q) => [q.id, q]));
    for (const q of l.fixtures) {
      const [x, y] = f.at(q.x, q.y);
      const sh = p.shafts.length ? shaftOf(q, p.shafts).id : '';
      const def = FIXTURES[q.type];
      const drain = q.type === 'fd' || q.type === 'gd' || q.type === 'rd';
      out.push({ ...base, id: `P-${f.level.id}-fx-${q.id}`, system: q.type === 'rd' ? 'STORM' : q.type === 'gd' ? 'GARAGE-DRAIN' : 'SANITARY', cat: drain ? 'drain' : 'fixture', family: def.label, type: def.tag, parts: fixtureParts(q, x, y, elev), nets: [netOf('cold', sh), netOf('hot', sh), netOf('drain', sh), netOf('garage', ''), `P-fx-${q.id}`], ref: 'Typical fixture dimensions; rough-in from the approved submittal', props: { Tag: def.tag } });
    }
    for (const service of ['cold', 'hot'] as const) {
      for (const shaftId of new Set(pipes.filter((q) => q.service === service).map((q) => q.shaftId))) {
        const mine = pipes.filter((q) => q.service === service && q.shaftId === shaftId);
        const z = wz[service];
        const edges: PipeEdge[] = mine.map((q, i) => ({ id: `${i}`, a: V(f, q.a, z), b: V(f, q.b, z), od: pipeOd(q, mat), nominalIn: q.sizeIn, label: q.label, props: { 'Flow L/s': Math.round(q.flow * 100) / 100 } }));
        for (const q of mine) {
          const fx = q.fixtureId ? byId.get(q.fixtureId) : undefined;
          if (!fx) continue;
          const at = port(fx, service);
          if (Math.hypot(at.x - q.b.x, at.y - q.b.y) > 0.01 || edges.some((e) => e.id === `d-${fx.id}`)) continue;
          edges.push({ id: `d-${fx.id}`, a: V(f, q.b, z), b: V(f, q.b, elev + (OUTLET[fx.type] ?? 0.6)), od: pipeOd(q, mat), nominalIn: q.sizeIn, label: q.label, props: { Fixture: FIXTURES[fx.type].tag } });
        }
        const zone = zoneOf(f.index);
        const shaft = p.shafts.find((q) => q.id === shaftId);
        const main = mine.reduce<FloorPipe | null>((m, q) => (!m || q.idMm > m.idMm ? q : m), null);
        if (shaft && main && zone && (service === 'cold' || p.settings.hot === 'central')) edges.push({ id: 'riser-link', a: V(f, riserAt(shaftId, service, zone), z), b: V(f, riserPoint(shaft, service), z), od: pipeOd(main, mat), nominalIn: main.sizeIn, label: main.label });
        // local heaters feed the hot pipes from their own height
        if (service === 'hot' && p.settings.hot === 'local') for (const h of l.fixtures.filter((q) => q.type === 'heater')) {
          const a = port(h, 'hot');
          const e = mine.find((q) => Math.hypot(q.a.x - a.x, q.a.y - a.y) < 0.01);
          if (e) edges.push({ id: `h-${h.id}`, a: V(f, a, elev + 1.75), b: V(f, a, z), od: pipeOd(e, mat), nominalIn: e.sizeIn, label: e.label });
        }
        out.push(...buildPipes(edges, { prefix: `P-${f.level.id}-${service[0]}w-${shaftId}-`, disc: 'PLUMBING', system: service === 'cold' ? 'COLD-WATER' : 'HOT-WATER', levelId: f.level.id, material: mat, nets: [netOf(service, shaftId), `P-riser-${service}`], soffit: f.zones.soffit, ...(service === 'hot' ? { ins: HOT_INS } : {}) }));
      }
    }
    // drains hang under the slab of their floor, or lie in the ground below the lowest one
    const under = f.below ? f.below.zones.soffit : elev - 0.35;
    for (const service of ['drain', 'garage'] as const) {
      for (const shaftId of new Set(pipes.filter((q) => q.service === service).map((q) => q.shaftId))) {
        const mine = pipes.filter((q) => q.service === service && q.shaftId === shaftId);
        const rise = falls(mine);
        const big = mine.reduce((m, q) => Math.max(m, pipeOd(q, 'upvc')), 0);
        const root = under - DRAIN_GAP - big / 2 - Math.max(0, ...rise.values());
        const zAt = (q: Point): number => root + (rise.get(key(q)) ?? 0);
        const edges: PipeEdge[] = mine.map((q, i) => ({ id: `${i}`, a: V(f, q.a, zAt(q.a)), b: V(f, q.b, zAt(q.b)), od: pipeOd(q, 'upvc'), nominalIn: q.sizeIn, label: q.label, props: { 'Fixture units': q.units } }));
        for (const fx of l.fixtures) {
          const at = service === 'garage' ? { x: fx.x, y: fx.y } : port(fx, 'drain');
          const e = mine.find((q) => key(q.b) === key(at));
          if (!e || (service === 'garage') !== (fx.type === 'gd')) continue;
          const trap = FIXTURES[fx.type].trapIn || e.sizeIn;
          edges.push({ id: `d-${fx.id}`, a: V(f, at, elev - 0.02), b: V(f, at, zAt(at)), od: Math.min(pipeOd(e, 'upvc'), Math.max(0.05, trap * 0.0275)), nominalIn: trap, label: e.label, props: { Fixture: FIXTURES[fx.type].tag } });
        }
        if (service === 'garage' && d.drainage.sumps[0]) {
          const at = plantPoint(p, 'sump');
          const e = mine.find((q) => key(q.a) === key(at)) ?? mine[0];
          edges.push({ id: 'to-sump', a: V(f, at, zAt(at)), b: V(f, at, first.level.elev - 0.6), od: pipeOd(e, 'upvc'), nominalIn: e.sizeIn, label: e.label });
        }
        out.push(...buildPipes(edges, { prefix: `P-${f.level.id}-${service}-${shaftId}-`, disc: 'PLUMBING', system: service === 'garage' ? 'GARAGE-DRAIN' : 'DRAINAGE', levelId: f.level.id, material: 'upvc', nets: [netOf(service, shaftId), 'P-stack'], ...(f.below ? { soffit: under } : {}) }));
      }
    }
  }
  const sys = { disc: 'PLUMBING' as const };
  // water risers of each pressure zone
  d.water.zones.forEach((z, zi) => z.risers.forEach((r) => {
    const s = p.shafts.find((q) => q.tag === r.shaftTag);
    if (!s) return;
    const at = riserAt(s.id, r.service, zi);
    const edges = r.segments.map((g, i): PipeEdge => ({ id: `${i}`, a: V(first, at, mapZ(g.from)), b: V(first, at, mapZ(g.to)), od: pipeOd(g, mat), nominalIn: g.sizeIn, label: g.label, props: { Zone: z.tag, 'Flow L/s': Math.round(g.flow * 100) / 100 } }));
    const levelNets = floors.map((f) => `P-${f.level.id}-${r.service}-${s.id}`);
    out.push(...buildPipes(edges, { prefix: `P-riser-${z.tag}-${r.service}-${s.tag}-`, ...sys, system: r.service === 'cold' ? 'COLD-WATER' : 'HOT-WATER', levelId: first.level.id, material: mat, nets: [`P-riser-${r.service}`, ...levelNets], ...(r.service === 'hot' ? { ins: HOT_INS } : {}) }));
  }));
  // stacks with their vents
  const chambers = d.drainage.chambers;
  const zGround = ground.level.elev;
  const chamberAt = chamberPoints(p);
  const inv = (tag: string): number => zGround + (chambers.find((c) => c.tag === tag)?.invert ?? -1);
  const roof = d.storeys[last.index].use === 'roof' ? last.level.elev : last.level.elev + last.level.height;
  const drains = d.mains.filter((m) => m.service === 'drain');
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
    const at = { x: shaft.x + (st.kind === 'waste' ? 0.25 : 0), y: shaft.y + 0.2 };
    const mine = runs.find((r) => Math.hypot(r[0].a.x - at.x, r[0].a.y - at.y) < 0.01);
    const slope = 0.01;
    const len = mine?.reduce((a, m) => a + Math.hypot(m.a.x - m.b.x, m.a.y - m.b.y), 0) ?? 0;
    const zb = (mine ? inv(mine[0].to ?? '') : zGround - 1) + 0.05 + (len + 0.001) * slope;
    const pick = { sizeIn: st.sizeIn, label: `Ø${Math.round(st.sizeIn * 25.4)}` };
    const od = pipeOd({ sizeIn: st.sizeIn, label: mine?.[0].label ?? pick.label }, 'upvc');
    const top = roof + 0.3;
    const edges: PipeEdge[] = [{ id: 's', a: V(first, at, zb), b: V(first, at, top), od, nominalIn: st.sizeIn, label: `Ø${Math.round(od * 1000)}`, props: { Tag: st.tag, 'Fixture units': st.units } }];
    let z = zb;
    mine?.forEach((m, j) => { const e = z - Math.hypot(m.a.x - m.b.x, m.a.y - m.b.y) * slope; edges.push({ id: `m${j}`, a: V(ground, m.a, z), b: V(ground, m.b, e), od: pipeOd({ sizeIn: st.baseIn, label: m.label }, 'upvc'), nominalIn: st.baseIn, label: m.label, props: { To: m.to ?? '' } }); z = e; });
    const lowest = Math.min(...st.loads.map((q) => q.storey), last.index);
    const nets = ['P-stack', 'P-site'];
    out.push(...buildPipes(edges, { prefix: `P-${st.tag}-${i}-`, ...sys, system: 'DRAINAGE', levelId: first.level.id, material: 'upvc', nets }));
    if (st.ventIn) {
      const vz = (floors.find((f) => f.index === lowest) ?? first).level.elev;
      const vp = { x: at.x, y: at.y + 0.24 };
      const vod = (Math.round(st.ventIn * 25.4) + (st.ventIn > 2 ? 10 : 0)) / 1000;
      const vl = `Ø${Math.round(vod * 1000)} vent`;
      out.push(...buildPipes([{ id: 'v', a: V(first, vp, vz + 0.9), b: V(first, vp, roof - 0.6), od: vod, nominalIn: st.ventIn, label: vl }, { id: 'v0', a: V(first, vp, vz + 0.9), b: V(first, at, vz + 0.75), od: vod, nominalIn: st.ventIn, label: vl }, { id: 'v1', a: V(first, vp, roof - 0.6), b: V(first, at, roof - 0.45), od: vod, nominalIn: st.ventIn, label: vl }], { prefix: `P-${st.tag}-${i}-vent-`, ...sys, system: 'DRAINAGE', levelId: first.level.id, material: 'upvc', nets }));
    }
  });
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
    const at = plantPoint(p, 'sump');
    const [x, y] = first.at(at.x + (q.length + 0.5) * i, at.y);
    const z0 = first.level.elev - q.depth;
    const net = ['P-stack', 'P-site', ...floors.map((f) => `P-${f.level.id}-garage-`)];
    const g = { ...sys, system: q.kind === 'garage' ? 'GARAGE-DRAIN' as const : 'DRAINAGE' as const, levelId: first.level.id, nets: net, ref: 'Drainage design, sump pit' };
    out.push({ ...g, id: `P-${q.tag}`, cat: 'chamber', family: 'Sump pit with two submersible pumps', type: `${q.length}x${q.width}x${q.depth} m`, parts: [box(x, y, q.length + 0.4, q.width + 0.4, z0 - 0.2, z0), ...([[-1, 0], [1, 0], [0, -1], [0, 1]] as const).map(([u, v]) => box(x + (u * (q.length + 0.2)) / 2, y + (v * (q.width + 0.2)) / 2, u ? 0.2 : q.length + 0.4, u ? q.width : 0.2, z0, first.level.elev))], props: { Tag: q.tag } });
    for (const s of [-1, 1]) out.push({ ...g, id: `P-${q.tag}-p${s}`, cat: 'pump', family: 'Submersible drainage pump', type: `${q.pumps.flowEach.toFixed(1)} L/s, ${q.pumps.headM.toFixed(0)} m`, parts: [rod([x + (s * q.length) / 4, y, z0], [x + (s * q.length) / 4, y, z0 + 0.5], 0.13)], props: { Tag: q.pumps.tag } });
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
  const heads = [...(W.transfer ? [{ tag: 'TP', pick: W.transferMain!, zone: -1 }] : []), ...W.zones.map((z, i) => ({ tag: z.tag, pick: z.main, zone: i }))];
  for (const h of heads) {
    const mine = d.mains.filter((m) => m.service === 'cold' && m.label.startsWith(`${h.tag} `));
    if (!mine.length) continue;
    const isLow = mine[0].levelId === p.levels[0].id;
    const f = isLow ? first : last;
    // headers of different services lie side by side on the plan
    const z = isLow ? waterZ(f).cold : f.level.elev + 0.35;
    const od = pipeOd(h.pick, mat);
    const e = { od, nominalIn: h.pick.sizeIn, label: h.pick.label, props: { Service: h.tag } };
    const edges = mine.map((m, i): PipeEdge => ({ id: `${i}`, a: V(f, m.a, z), b: V(f, m.b, z), ...e }));
    const nets = ['P-riser-cold', 'P-plant'];
    for (const s of p.shafts) {
      const end = mine.map((m) => m.b).filter((q) => Math.abs(q.x - s.x) < 0.6 && Math.abs(Math.abs(q.y - s.y) - 0.3) < 0.02)[0];
      if (!end) continue;
      const to = h.zone >= 0 ? riserAt(s.id, 'cold', h.zone) : { x: end.x, y: end.y + Math.sign(end.y - s.y) * 0.06 };
      if (h.zone >= 0) {
        edges.push({ id: `l-${s.id}`, a: V(f, end, z), b: V(f, { x: end.x, y: to.y }, z), ...e }, { id: `m-${s.id}`, a: V(f, { x: end.x, y: to.y }, z), b: V(f, to, z), ...e });
        const reach = W.zones[h.zone].risers.filter((r) => r.shaftTag === s.tag && r.service === 'cold').flatMap((r) => r.segments.flatMap((g) => [mapZ(g.from), mapZ(g.to)]));
        const near = reach.reduce((a, q) => (Math.abs(q - z) < Math.abs(a - z) ? q : a), reach[0] ?? z);
        if (Math.abs(near - z) > 0.05 && !(Math.min(...reach) < z && Math.max(...reach) > z)) edges.push({ id: `v-${s.id}`, a: V(f, to, z), b: V(f, to, near), ...e });
      } else if (W.roof) edges.push({ id: `tl-${s.id}`, a: V(f, end, z), b: V(f, to, z), ...e }, { id: `tp-${s.id}`, a: V(f, to, z), b: V(last, to, mapZ(roofTankFloor(p, d.storeys)) + W.roof.depth), ...e });
    }
    out.push(...buildPipes(edges, { prefix: `P-main-${h.tag}-`, ...sys, system: 'COLD-WATER', levelId: f.level.id, material: mat, nets: [...nets, ...p.shafts.flatMap((s) => floors.map((q) => `P-${q.level.id}-cold-${s.id}`))], ...(isLow ? { soffit: f.zones.soffit } : {}) }));
  }
  const tank = (t: Tank, at: Point, f: Floor, z: number): void => {
    const [x, y] = f.at(at.x, at.y);
    out.push({ ...sys, id: `P-${t.tag}`, system: 'SANITARY', cat: 'tank', family: `Water tank, ${t.compartments} compartments`, type: `${t.volumeM3.toFixed(0)} m3, ${t.length}x${t.width}x${t.depth} m`, levelId: f.level.id, parts: [box(x - t.length / 2 - 0.6, y, t.length + 0.3, t.width + 0.3, z, z + t.depth + 0.3)], nets: ['P-plant'], ref: 'Water demand calculation; the tank position is schematic', props: { Tag: t.tag } });
  };
  const pumps = (q: PlumbingDesign['water']['transfer'], at: Point, f: Floor, i: number, z: number): void => {
    if (!q) return;
    for (let j = 0; j < q.duty + q.standby; j++) {
      const [x, y] = f.at(at.x + 0.4 + j * 0.6, at.y + 0.8 + i * 1.1);
      out.push({ ...sys, id: `P-${q.tag}-${j}`, system: 'SANITARY', cat: 'pump', family: 'Vertical multistage pump on plinth', type: `${q.flowEach.toFixed(1)} L/s, ${q.headM.toFixed(0)} m, ${q.motorKw} kW`, levelId: f.level.id, parts: [box(x, y, 0.4, 0.5, z, z + 0.1), rod([x, y, z + 0.1], [x, y, z + 0.95], 0.11), box(x, y, 0.3, 0.16, z + 0.12, z + 0.28)], nets: ['P-plant'], ref: 'Pump duty from the design; size typical, confirm with the submittal', props: { Tag: q.tag } });
    }
  };
  const gt = plantPoint(p, 'groundTank');
  tank(W.ground, gt, first, first.level.elev);
  pumps(W.transfer, gt, first, 0, first.level.elev);
  W.zones.forEach((z, i) => z.kind === 'booster' && pumps(z.pumps, gt, first, i + 1, first.level.elev));
  if (W.roof) {
    const rt = plantPoint(p, 'roofTank');
    tank(W.roof, rt, last, mapZ(roofTankFloor(p, d.storeys)));
    W.zones.forEach((z, i) => z.kind === 'roof-booster' && pumps(z.pumps, rt, last, i, last.level.elev));
  }
  if (d.drainage.storm) notes.push({ status: 'WARN', text: `${d.drainage.storm.leaders} storm water leaders are in the drainage design but have no place on the plans, so they are not in the model.` });
  if (d.drainage.interceptor) notes.push({ status: 'WARN', text: `Interceptor ${d.drainage.interceptor.tag} has no place on the plans, so it is not in the model.` });
  if (W.zones.some((z) => z.heater)) notes.push({ status: 'WARN', text: 'Central water heaters have no place on the plans, so they are not in the model.' });
  return out;
}
