/** Chilled water pipes, the chiller plant, and the fans of garages and stairs in the building model. */
import type { ProjectMetadata, Zone } from '../../store/projectStore';
import { type ChwDesign, type ChwPipe, STEEL, pipeFor } from '../chilledWater/chwDesign';
import { plantLayout } from '../chilledWater/plantLayout';
import { mmPerPixel } from '../hvacDrawing/components';
import type { HvacLevel } from '../hvacProject/hvacProjectFile';
import { designGarage, designStair, fanPlaces } from '../smoke/smokeControl';
import { type BimElement, type Part, type V2, type V3, box, boundsOf, dist3, lerp, rod } from './bimTypes';
import { pointIn } from './geom2';
import { PlacedParts } from './clash';
import { unitHeight } from './fromHvac';
import type { ChwRoute } from './bimLevels';
import type { LevelZones } from './bimTypes';
import { type PipeEdge, buildPipes } from './pipeFamilies';
import { type EndPieces, RouteMap, endPieces, treePipes, unitTargets } from './routeTree';

type ToWorld = (x: number, y: number) => V2;
interface Floor { elev: number; id: string; slabTop: number }
const steel = (dn: number): (typeof STEEL)[number] => STEEL.find((p) => p.dn === dn)!;
const REF = 'Darcy-Weisbach sizing, ASME B36.10M schedule 40';
/** Supply and return, centre to centre. */
export const chwGap = (d: ChwDesign): number => Math.max(...[d.main, ...d.risers.map((r) => r.pipe)].map((p) => steel(p.dn).od)) / 1000 + (2 * d.insulationMm) / 1000 + 0.04;
/** Height the two pipes of a level take, m. */
export function chwDepth(d: ChwDesign, levelId: string): number {
  const pipes = d.levels.find((l) => l.levelId === levelId)?.pipes ?? [];
  return pipes.length ? 2 * (Math.max(...pipes.map((p) => steel(p.dn).od)) / 1000 + (2 * d.insulationMm) / 1000 + 0.03) : 0;
}

const edge = (id: string, a: V3, b: V3, dn: number, props: PipeEdge['props'] = {}): PipeEdge => ({ id, a, b, od: steel(dn).od / 1000, nominalIn: steel(dn).inch, label: `DN ${dn}`, props });
const pipeProps = (p: ChwPipe): PipeEdge['props'] => ({ 'Flow L/s': Number(p.flow.toFixed(2)), 'Friction Pa/m': Math.round(p.paPerM) });

/** Steps to the side of the straight route through the units, m, nearest first. */
const SIDE = [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1];
const SHIFTS: V2[] = SIDE.flatMap((x) => SIDE.map((y): V2 => [x, y])).sort((p, q) => Math.hypot(...p) - Math.hypot(...q));

/** Pipes of one level above the ceiling, at the height and beside the line of the units where the fewest clashes are. Returns that height for the riser. */
export function chwLevelElements(l: HvacLevel, d: ChwDesign, others: readonly BimElement[], floor: Floor, zones: LevelZones, at: ToWorld, quick = false, fixed?: ChwRoute): { parts: BimElement[]; route: ChwRoute } | null {
  const mine = d.levels.find((q) => q.levelId === l.id);
  if (!mine?.units.length) return null;
  const gap = chwDepth(d, l.id) / 2;
  const s = chwGap(d) / 2;
  const ceiling = zones.ceiling ?? floor.elev + 2.6;
  const S = zones.bands.find((q) => q.band === 'supply')?.z ?? zones.beamBottom - 0.2;
  const portZ = (z: Zone): number => { const { h } = unitHeight(z); return z.systemType === 'ahu' ? floor.elev + 0.1 + h / 2 : Math.min(S, zones.beamBottom - 0.03 - h / 2); };
  // the riser stands at its place: a route beside the units needs a link to it
  const [rx, ry] = at(d.riser.x, d.riser.y);
  const main = Math.max(...mine.pipes.map((p) => p.dn));
  const lines = (['Supply', 'Return'] as const).map((line, n) => ({ line, n, o: n ? -s : s }));
  const key = (v: number): string => String(Math.round(v));
  /** Pipes of one line, with the net of the unit that each may touch. `turn`: the connection of a unit runs along y first. */
  const route = ({ z, dx, dy, turn, under, own }: ChwRoute, { line, n, o }: (typeof lines)[number]): { edges: PipeEdge[]; nets: Map<string, string[]> } => {
    if (own) return { edges: own[line].edges, nets: new Map(own[line].nets) };
    const h = z + n * gap;
    const V = (q: { x: number; y: number }, zz: number): V3 => { const [x, y] = at(q.x, q.y); const [sx, sy] = side(q); return [x + o + sx, y + o + sy, zz]; };
    const side = (q: { x: number; y: number }): V2 => [dx[key(q.x)] ?? 0, dy[key(q.y)] ?? 0];
    const nets = new Map<string, string[]>();
    const edges = mine.pipes.map((p, i) => edge(`${i}`, V(p.a, h), V(p.b, h), p.dn, { Line: line, ...pipeProps(p) }));
    const steps = (name: string, run: V3[], dn: number, props: PipeEdge['props'], net: string[]): void => [0, 1].forEach((k) => {
      if (Math.hypot(run[k + 1][0] - run[k][0], run[k + 1][1] - run[k][1]) > 0.01) { edges.push(edge(`${name}_${k}`, run[k], run[k + 1], dn, props)); nets.set(`${name}_${k}`, net); }
    });
    // the pipes of a unit may touch it
    if (![...Object.values(dx), ...Object.values(dy)].some(Boolean)) for (const e of edges) nets.set(e.id, mine.units.filter((u) => { const [x, y] = at(u.at.x, u.at.y); return [e.a, e.b].some((v) => Math.hypot(v[0] - o - x, v[1] - o - y) < 0.02); }).map((u) => `H-${u.zoneId}-cd`));
    mine.units.forEach((u, i) => {
      const net = [`H-${u.zoneId}-cd`];
      const to = portZ(l.zones.find((q) => q.id === u.zoneId)!) + (n ? 0.06 : -0.06);
      const dn = pipeFor(u.flow / 1000).dn;
      const props = { Line: line, Room: u.name, 'Flow L/s': Number(u.flow.toFixed(2)) };
      const [ux, uy] = at(u.at.x, u.at.y);
      const [sx, sy] = side(u.at);
      const coil = others.filter((e) => e.cat === 'unit' && e.nets.includes(`H-${u.zoneId}-cd`)).flatMap((e) => (e.parts[0].k === 'prism' ? [pointIn([ux + o, uy + o], e.parts[0].pts, 0.03)] : [])).sort((p, q) => p.d - q.d)[0];
      if (under && coil && coil.d < 0.8) {
        // the ducts take the side of the unit: the pipes run at their own height and turn into it from there
        steps(`v${i}`, [[ux + o + sx, uy + o + sy, h], turn ? [ux + o + sx, uy + o, h] : [ux + o, uy + o + sy, h], [ux + o, uy + o, h]], dn, props, net);
        if (coil.d > 0.005) { edges.push(edge(`c${i}`, [ux + o, uy + o, h], [...coil.at, h], dn, props)); nets.set(`c${i}`, net); }
        if (Math.abs(to - h) > 0.03) { edges.push(edge(`u${i}`, [...coil.at, h], [...coil.at, to], dn, props)); nets.set(`u${i}`, net); }
        return;
      }
      if (Math.abs(to - h) > 0.03) { edges.push(edge(`u${i}`, V(u.at, h), V(u.at, to), dn, props)); nets.set(`u${i}`, net); }
      // from the pipe beside the unit to its coil
      steps(`v${i}`, [[ux + o + sx, uy + o + sy, to], turn ? [ux + o + sx, uy + o, to] : [ux + o, uy + o + sy, to], [ux + o, uy + o, to]], dn, props, net);
      if (coil && coil.d > 0.005 && coil.d < 0.8) { edges.push(edge(`c${i}`, [ux + o, uy + o, to], [...coil.at, to], dn, props)); nets.set(`c${i}`, net); }
    });
    const [sx, sy] = side(d.riser);
    steps('link', [[rx + o, ry + o, h], [rx + o + sx, ry + o, h], [rx + o + sx, ry + o + sy, h]], main, { Line: line }, []);
    return { edges, nets };
  };
  const ins = d.insulationMm / 1000;
  const common = { disc: 'HVAC' as const, system: 'CHILLED-WATER' as const, levelId: floor.id, ins };
  const r = gap / 2;
  const low = ceiling + r + 0.02;
  const high = Math.max(low, zones.beamBottom - 0.03 - gap - r);
  const band = zones.bands.find((q) => q.band === 'refrigerant')?.z;
  const steps = Math.min(9, Math.floor((high - low) / 0.05));
  const heights = [...(band === undefined ? [] : [Math.min(high, Math.max(low, band - r))]), high, ...Array.from({ length: steps + 1 }, (_, i) => low + ((high - low) * i) / Math.max(1, steps))];
  // the space under a hung unit stays free for its removal
  const access = others.flatMap((e): BimElement[] => {
    const q = e.parts[0];
    return e.cat === 'unit' && e.props?.['Hanging access'] && q.k === 'prism' && q.z0 - ceiling > 0.07 ? [{ ...e, id: `${e.id}-access`, ins: 0, parts: [{ k: 'prism', pts: q.pts, z0: ceiling + 0.02, z1: q.z0 - 0.02 }] }] : [];
  });
  const placed = new PlacedParts([...others, ...access], 0.025);
  // the search tests bare pipes; fittings and hangers come with the chosen route
  const bare = (way: ChwRoute): BimElement[] => lines.flatMap((q) => {
    const { edges, nets } = route(way, q);
    return edges.map((e): BimElement => ({ ...common, id: `${q.line}${e.id}`, cat: 'pipe', family: '', type: '', nets: ['H-chw', ...(nets.get(e.id) ?? [])], ref: '', parts: [rod(e.a, e.b, e.od / 2)] }));
  });
  const points = [d.riser, ...mine.units.map((u) => u.at), ...mine.pipes.flatMap((p) => [p.a, p.b])];
  const [xs, ys] = [[...new Set(points.map((p) => key(p.x)))], [...new Set(points.map((p) => key(p.y)))]];
  const all = (names: string[], v: number): Record<string, number> => Object.fromEntries(names.map((k) => [k, v]));
  let best: { way: ChwRoute; n: number } = { way: { z: heights[0], dx: all(xs, 0), dy: all(ys, 0), turn: false }, n: Infinity };
  const test = (way: ChwRoute): boolean => {
    const n = placed.count(bare(way), false, best.n);
    if (n < best.n) best = { way, n };
    return !n;
  };
  if (fixed) best = { way: fixed, n: 0 };
  else search: for (const shift of quick ? SHIFTS.slice(0, 1) : SHIFTS) for (const turn of shift[0] && shift[1] ? [false, true] : [false]) for (const z of heights) {
    if (test({ z, dx: all(xs, shift[0]), dy: all(ys, shift[1]), turn })) break search;
  }
  for (const z of heights) if (best.n && !fixed && !quick) test({ ...best.way, z, under: true });
  // then each line of pipes on its own steps to the side that is best for it
  if (!quick) for (let pass = 0; pass < 2 && best.n; pass++) {
    const had: number = best.n;
    for (const axis of ['dx', 'dy'] as const) for (const k of axis === 'dx' ? xs : ys) for (const v of SIDE) if (best.n) test({ ...best.way, [axis]: { ...best.way[axis], [k]: v } });
    for (const z of heights) if (best.n) test({ ...best.way, z });
    if (best.n === had) break;
  }
  /** The pipes of a route with their fittings and hangers. */
  const fitted = (way: ChwRoute): BimElement[] => lines.flatMap((q) => {
    const { edges, nets } = route(way, q);
    const prefix = `H-chw-${l.id}-${q.line[0]}-`;
    return buildPipes(edges, { ...common, prefix, material: 'steel', nets: ['H-chw'], soffit: zones.soffit }).map((e) => ({ ...e, nets: [...e.nets, ...(nets.get(e.id.slice(prefix.length).split(/[-~]/)[0]) ?? [])], ref: REF }));
  });
  // still not free: each pipe finds its own way round what is there, the return after the supply
  let done = fitted(best.way);
  let left = quick || fixed ? 0 : placed.count(done, false);
  if (left) {
    const bodies = mine.units.map((u) => { const p = at(u.at.x, u.at.y); return others.filter((e) => e.cat === 'unit' && e.nets.includes(`H-${u.zoneId}-cd`)).flatMap((e) => (e.parts[0].k === 'prism' ? [e.parts[0]] : [])).sort((a, b) => pointIn(p, a.pts, 0).d - pointIn(p, b.pts, 0).d)[0]; });
    const spots: V2[] = [[rx, ry], ...bodies.flatMap((b) => b?.pts ?? [])];
    const ends = (k: 0 | 1): [number, number] => [Math.min(...spots.map((q) => q[k])) - 1.5, Math.max(...spots.map((q) => q[k])) + 1.5];
    const [[x0, x1], [y0, y1]] = [ends(0), ends(1)];
    const total = mine.units.reduce((a, u) => a + u.flow, 0);
    const wide = steel(main).od / 2000 + ins + 0.035;
    const make = (list: readonly BimElement[], o: number): RouteMap => new RouteMap(list, [rx + o, ry + o], { x0, y0, x1, y1 }, wide);
    const around = [...others, ...access];
    const first = make(around, s);
    const targets = mine.units.map((u, i) => (bodies[i] ? unitTargets(bodies[i].pts, at(u.at.x, u.at.y), wide) : []));
    if (bodies.every(Boolean)) ways: for (const z of heights) for (const swap of [false, true]) {
      const own: NonNullable<ChwRoute['own']> = {};
      let list = around;
      for (const { line, n, o } of swap ? [...lines].reverse() : lines) {
        const second = Object.keys(own).length > 0;
        const free = second ? new PlacedParts(list, 0.025) : placed;
        const nets = new Map<string, string[]>();
        const edges: PipeEdge[] = [];
        const dn = mine.units.map((u) => pipeFor(u.flow / 1000).dn);
        const way = new Map<number, EndPieces>();
        const map = second || n ? make(list, o) : first;
        const fits = (i: number, p: V3): boolean => {
          const port = portZ(l.zones.find((q) => q.id === mine.units[i].zoneId)!) + (n ? 0.06 : -0.06);
          const e = endPieces(p, bodies[i], port).find((c) => !free.count([c.up, c.into].flatMap((q, k): BimElement[] => (q ? [{ ...common, id: `t${k}`, cat: 'pipe', family: '', type: '', nets: [`H-${mine.units[i].zoneId}-cd`], ref: '', parts: [rod(q[0], q[1], steel(dn[i]).od / 2000)] }] : [])), false, 1));
          if (e) way.set(i, e);
          return !!e;
        };
        // at its height of the riser, or where that is blocked at another one with a step at the riser
        const level = z + n * gap;
        let h = level;
        let tree: ReturnType<RouteMap['tree']> = null;
        for (const v of second ? [level, ...heights.flatMap((q) => [q, q + gap])] : [level]) { way.clear(); tree = map.tree(v, 0, targets, fits); h = v; if (tree) break; }
        if (!tree) break;
        if (Math.abs(h - level) > 0.01) edges.push(edge('step', [rx + o, ry + o, level], [rx + o, ry + o, h], main, { Line: line }));
        treePipes(tree).forEach((q, i) => {
          const flow = q.units.reduce((a, u) => a + mine.units[u].flow, 0);
          edges.push(edge(`${i}`, q.a, q.b, flow > total - 0.001 ? main : pipeFor(flow / 1000).dn, { Line: line, 'Flow L/s': Number(flow.toFixed(2)) }));
        });
        for (const [i, e] of way) for (const [name, q] of [['u', e.up], ['c', e.into]] as const) if (q) {
          edges.push(edge(`${name}${i}`, q[1], q[0], dn[i], { Line: line, Room: mine.units[i].name }));
          nets.set(`${name}${i}`, [`H-${mine.units[i].zoneId}-cd`]);
        }
        own[line] = { edges, nets: [...nets] };
        list = [...list, ...edges.map((e): BimElement => ({ ...common, id: `own-${e.id}`, cat: 'pipe', family: '', type: '', nets: [], ref: '', parts: [rod(e.a, e.b, e.od / 2)] }))];
      }
      if (!own.Supply || !own.Return) continue;
      const parts = fitted({ ...best.way, z, own });
      const n = placed.count(parts, false, left);
      if (n < left) { left = n; done = parts; best = { way: { ...best.way, z, own }, n }; }
      if (!left) break ways;
    }
  }
  return { parts: done, route: best.way };
}

/** Riser, mains and plant. `heights`: supply pipe height of each level. */
export function chwPlantElements(d: ChwDesign, project: ProjectMetadata, levels: readonly HvacLevel[], heights: ReadonlyMap<string, number>, at: ToWorld, roof: Floor, ground: Floor, [mx, my]: V2 = [0, 0]): BimElement[] {
  const k = mmPerPixel(project) / 1000;
  const onRoof = d.settings.place === 'roof';
  const base = onRoof ? roof.slabTop : ground.elev;
  const levelId = onRoof ? roof.id : ground.id;
  const s = chwGap(d) / 2;
  const gap = 2 * s;
  const lay = plantLayout(d);
  const ins = d.insulationMm / 1000;
  const P = (x: number, y: number): V2 => { const [a, b] = at(d.plant.x + x / k, d.plant.y + y / k); return [a + mx, b + my]; };
  const z0 = base + 0.45;
  const out: BimElement[] = [];
  const common = { disc: 'HVAC' as const, levelId, nets: ['H-chw'], ref: 'Typical dimensions, confirm with the approved submittal' };
  const entered = { ref: 'Dimensions entered from the product data' };
  for (const b of [...lay.chillers, ...lay.pumps]) {
    const [x, y] = P(b.x, b.y);
    const ch = b.tag.startsWith('CH-');
    out.push({ ...common, ...((ch ? d.settings.chillerSize : d.settings.pumpSize) ? entered : {}), id: `H-chp-${b.tag}`, system: 'HVAC-EQUIPMENT', cat: ch ? 'outdoor-unit' : 'pump', family: ch ? 'Air cooled chiller on plinth' : 'Chilled water pump on inertia base', type: ch ? `${d.chillerKw} kW` : `${d.pumps.flow.toFixed(1)} L/s, ${d.pumps.headM.toFixed(0)} m`, parts: [box(x, y, b.w, b.d, base + 0.15, base + b.h), box(x, y, b.w + 0.2, b.d + 0.2, base, base + 0.15)], props: { Tag: b.tag, ...(ch ? {} : { 'Motor kW': d.pumps.motorKw }) } });
  }
  const [tx, ty] = P(lay.tank.x, lay.tank.y);
  out.push({ ...common, id: 'H-chp-ET-1', system: 'HVAC-EQUIPMENT', cat: 'tank', family: 'Diaphragm expansion tank', type: `${d.expansion.tankL} L`, parts: [rod([tx, ty, base], [tx, ty, base + 0.05], 0.15), rod([tx, ty, base + 0.05], [tx, ty, base + 0.4], 0.25)], props: { Tag: 'ET-1' } });
  const eachDn = pipeFor(d.pumps.flow / 1000).dn;
  const riserAt = at(d.riser.x, d.riser.y);
  const [ex] = P(lay.entry, 0);
  const plantY = P(0, 0)[1];
  (['supply', 'return', 'pump'] as const).forEach((service) => {
    const o = service === 'return' ? -s : service === 'supply' ? s : 0;
    const z = service === 'supply' ? z0 : z0 + gap;
    const edges = lay.runs.filter((r) => r.service === service).map((r, i) => {
      const V = ([x, y]: [number, number]): V3 => { const [a, b] = P(x, y); return [a + (service === 'pump' ? 0 : o), b + (service === 'pump' ? 0 : o), z]; };
      return edge(`p${i}`, V(r.a), V(r.b), r.dn === 'main' ? d.main.dn : eachDn, { Line: service === 'pump' ? 'Pump discharge' : service });
    });
    if (service !== 'pump') {
      // riser, then along the wall and across to the plant
      const [rx, ry] = [riserAt[0] + o, riserAt[1] + o];
      if (Math.abs(ry - plantY - o) > 0.05) edges.push(edge('m1', [rx, ry, z], [rx, plantY + o, z], d.main.dn, { Line: service, ...pipeProps(d.main) }));
      if (Math.abs(rx - ex - o) > 0.05) edges.push(edge('m2', [rx, plantY + o, z], [ex + o, plantY + o, z], d.main.dn, { Line: service, ...pipeProps(d.main) }));
      let from = z;
      d.risers.forEach((r, i) => {
        const l = levels[r.to];
        const h = heights.get(l?.id ?? '');
        if (h === undefined) return;
        const to = h + (service === 'return' ? chwDepth(d, l.id) / 2 : 0);
        edges.push(edge(`r${i}`, [rx, ry, from], [rx, ry, to], r.pipe.dn, { Line: service, Tag: 'CHW riser', ...pipeProps(r.pipe) }));
        from = to;
      });
    }
    out.push(...buildPipes(edges, { prefix: `H-chp-${service}-`, disc: 'HVAC', system: 'CHILLED-WATER', levelId, material: 'steel', nets: ['H-chw'], ins }).map((e) => ({ ...e, ref: REF })));
  });
  // the expansion tank is connected to the return pipe, on the suction side of the pumps
  const top: V3 = [tx, ty, base + 0.4];
  let near: V3 | null = null;
  for (const e of out) if (e.cat === 'pipe' && e.id.startsWith('H-chp-return-p')) for (const q of e.parts) if (q.k === 'rod') {
    const l2 = (q.b[0] - q.a[0]) ** 2 + (q.b[1] - q.a[1]) ** 2 || 1;
    const c = lerp(q.a, q.b, Math.min(1, Math.max(0, ((tx - q.a[0]) * (q.b[0] - q.a[0]) + (ty - q.a[1]) * (q.b[1] - q.a[1])) / l2)));
    if (!near || dist3(c, top) < dist3(near, top)) near = c;
  }
  if (near) {
    const up: V3 = [tx, ty, near[2]];
    out.push({ ...common, id: 'H-chp-ET-1-line', system: 'CHILLED-WATER', cat: 'pipe', family: 'Steel pipe', type: 'DN25', parts: [rod(top, up, 0.017), ...(dist3(up, near) > 0.01 ? [rod(up, near, 0.017)] : [])], props: { Line: 'expansion tank' } });
  }
  return out;
}

/** Garage fans under the beams and stair fans on the roof with their supply shaft. */
export interface PlacedFan { name: string; fixed: boolean; garage: boolean; make: (dx: number, dy: number) => BimElement[] }
export function smokeElements(project: ProjectMetadata, levels: readonly { level: HvacLevel; floor: Floor; soffit: number }[], at: ToWorld, summerC: number, /** Level with a garage name, for garages without a level of their own. */ garage?: { floor: Floor; soffit: number }): PlacedFan[] {
  const smoke = project.smoke;
  if (!smoke || !levels.length) return [];
  const k = mmPerPixel(project) / 1000;
  const places = fanPlaces(project, levels.map((q) => q.level));
  const fansOut: PlacedFan[] = [];
  const base = { disc: 'HVAC' as const, ref: 'Typical dimensions, confirm with the approved submittal' };
  smoke.garages.forEach((g, i) => fansOut.push({ name: `The fans of ${g.name}`, fixed: !!g.at, garage: true, make: (dx, dy) => {
    const out: BimElement[] = [];
    const from = (a: number, b: number): V2 => { const [u, v] = at(a, b); return [u + dx, v + dy]; };
    const r = designGarage(g);
    const on = levels.find((q) => q.level.id === g.levelId) ?? garage ?? levels[0];
    const p = places.garages[i];
    const n = Math.max(1, Math.round(g.exhaustFans));
    const fans: [string, number, number, string][] = [['EF', r.fanM3s, r.fanKw, 'smoke exhaust'], ...(r.supplyM3s ? [['SF', r.supplyM3s / n, r.supplyFanKw, 'supply'] as [string, number, number, string]] : [])];
    fans.forEach(([tag, q, kw, use], row) => {
      const dia = Math.max(0.35, Math.sqrt(q / 10 / (Math.PI / 4)));
      for (let j = 0; j < n; j++) {
        const [x, y] = from(p.x + (row * (dia * 1.2 + 1.5)) / k, p.y + (j * (dia + 0.6)) / k);
        const z = on.soffit - 0.45 - dia / 2;
        out.push({ ...base, id: `H-smk-${g.id}-${tag}${j}`, system: 'HVAC-EQUIPMENT', cat: 'equipment', family: `Axial fan, garage ${use}`, type: `${q.toFixed(2)} m³/s, ${g.fanPa} Pa`, levelId: on.floor.id, parts: [rod([x - dia * 0.6, y, z], [x + dia * 0.6, y, z], dia / 2)], nets: [`H-smk-${g.id}`], props: { Tag: `${tag}-G${i + 1}`, 'Motor kW': kw } });
      }
    });
    return out;
  } }));
  const top = levels[levels.length - 1];
  smoke.stairs.forEach((q, i) => fansOut.push({ name: `The fan of ${q.name}`, fixed: !!q.at, garage: false, make: (dx, dy) => {
    const out: BimElement[] = [];
    const from = (a: number, b: number): V2 => { const [u, v] = at(a, b); return [u + dx, v + dy]; };
    const r = designStair(q, summerC);
    const [x, y] = from(places.stairs[i].x, places.stairs[i].y);
    const a = Math.max(0.3, Math.ceil(Math.sqrt(r.fanM3s / 8) * 20) / 20); // 8 m/s in the shaft
    const roof = top.floor.slabTop;
    out.push({ ...base, id: `H-smk-${q.id}-fan`, system: 'HVAC-EQUIPMENT', cat: 'outdoor-unit', family: 'Stair pressurization fan', type: `${r.fanM3s.toFixed(2)} m³/s, ${q.fanPa} Pa`, levelId: top.floor.id, parts: [box(x, y, a * 1.8, a * 1.6, roof + 0.3, roof + 0.3 + a * 1.5)], nets: [`H-smk-${q.id}`], props: { Tag: `SPF-${i + 1}`, 'Motor kW': r.fanKw } });
    out.push({ ...base, id: `H-smk-${q.id}-shaft`, system: 'SUPPLY', cat: 'duct', family: 'Vertical supply duct of the stair', type: `${Math.round(a * 1000)}x${Math.round(a * 1000)}`, levelId: top.floor.id, parts: [box(x, y, a, a, levels[0].floor.elev + 0.5, roof + 0.3)], nets: [`H-smk-${q.id}`], ref: 'About 8 m/s in the shaft, program value', props: { Tag: `SPF-${i + 1}` } });
    return out;
  } }));
  return fansOut;
}

/** The parts at the nearest free place, for equipment that the user has not placed. `make` builds them moved by x, y in metres; `inside`: stay on the plan of the building. */
export function freePlace(make: (dx: number, dy: number) => BimElement[], others: readonly BimElement[], inside: Rect | null, fixed: boolean): { parts: BimElement[]; moved: V2 } {
  const first = make(0, 0);
  const placed = new PlacedParts(others, 0.025);
  let best = { parts: first, n: placed.count(first, false), moved: [0, 0] as V2 };
  if (fixed || !best.n) return best;
  const tries: V2[] = [];
  for (let x = -18; x <= 18; x += 0.5) for (let y = -18; y <= 18; y += 0.5) if ((x || y) && (inside || Math.hypot(x, y) < 2.6 || (x % 1.5 === 0 && y % 1.5 === 0))) tries.push([x, y]);
  // small steps for a small roof
  for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) if (i % 5 || j % 5) tries.push([i / 10, j / 10]);
  tries.sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
  const units = first.filter((e) => e.system === 'HVAC-EQUIPMENT');
  // a plant that hangs over the edge of a small roof may not hang over it any more than it does
  const over = (x: number, y: number): number => (inside ? units.reduce((a, e) => { const b = boundsOf(e.parts); return Math.max(a, inside.x0 - b[0] - x, inside.y0 - b[1] - y, b[3] + x - inside.x1, b[4] + y - inside.y1); }, 0) : 0);
  const hangs = over(0, 0);
  let left = 60;
  for (const [x, y] of tries) {
    const equipment = units.map((e) => ({ ...e, parts: e.parts.map((q) => shifted(q, x, y)) }));
    if (over(x, y) > hangs + 1e-6) continue;
    if (placed.count(equipment, false, 1)) continue;
    const parts = make(x, y);
    const n = placed.count(parts, false, best.n);
    if (n < best.n) best = { parts, n, moved: [x, y] };
    if (!n || !--left) break;
  }
  return best;
}
export interface Rect { x0: number; y0: number; x1: number; y1: number }
const shifted = (q: Part, x: number, y: number): Part => (q.k === 'prism' ? { ...q, pts: q.pts.map(([a, b]): V2 => [a + x, b + y]) } : { ...q, a: [q.a[0] + x, q.a[1] + y, q.a[2]], b: [q.b[0] + x, q.b[1] + y, q.b[2]] });
