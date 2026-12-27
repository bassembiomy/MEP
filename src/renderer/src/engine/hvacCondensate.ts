/** Condensate drains: one riser for the building, a sloped pipe tree on each level, sizes from the connected cooling load. */
import type { HvacLevel } from './hvacProject/hvacProjectFile';
import type { ProjectMetadata, Zone } from '../store/projectStore';
import { isPointInPolygon } from './geometry';
import { mmPerPixel, unitShape, unitTurn } from './hvacDrawing/components';
import { catalogOf, zoneLoads } from './hvacDrawing/hvacData';
import { unitsOf } from './hvacDrawing/tags';
import { routeTree } from './plumbing/routing';

interface XY { x: number; y: number }
/** IMC Table 307.2.2: largest connected cooling load (tons) of each nominal size (in). The metric pipe has at least that bore. */
export const CONDENSATE_TABLE: readonly { tons: number; sizeIn: number; mm: number }[] = [
  { tons: 20, sizeIn: 0.75, mm: 25 }, { tons: 40, sizeIn: 1, mm: 32 }, { tons: 90, sizeIn: 1.25, mm: 40 }, { tons: 125, sizeIn: 1.5, mm: 50 }, { tons: 250, sizeIn: 2, mm: 63 }
];
export const condensateSize = (tons: number): (typeof CONDENSATE_TABLE)[number] => CONDENSATE_TABLE.find((q) => tons <= q.tons + 1e-9) ?? CONDENSATE_TABLE[CONDENSATE_TABLE.length - 1];
/** IMC 307.2.1: not less than 1 percent. */
export const CONDENSATE_FALL = 0.01;

export interface CondensatePipe {
  /** Riser side first; canvas units. */
  a: XY;
  b: XY;
  tons: number;
  sizeIn: number;
  mm: number;
  /** Pipe length from each end to the riser, m. */
  toA: number;
  toB: number;
}
export interface CondensateDrop { zoneId: string; index: number; at: XY; /** Pipe length to the riser, m. */ run: number; tons: number; /** How the water leaves the unit. */ lift: 'gravity' | 'built-in pump' | 'drain pump' }
export interface CondensateLevel { levelId: string; pipes: CondensatePipe[]; drops: CondensateDrop[]; tons: number }
export interface CondensateDesign {
  riser: XY;
  /** Chosen by the user, a wet room of the plan, or outside the wall. */
  source: 'user' | 'wet-room' | 'outside';
  levels: CondensateLevel[];
  /** Riser below each level with units, from the top down. */
  tons: number;
  sizeIn: number;
  mm: number;
}

/** Air handlers and rooftop units stand on a floor or a roof and drain through their own trap to a drain beside them. */
export const drainsToRiser = (z: Zone): boolean => z.systemType !== 'packaged' && z.systemType !== 'ahu' && unitsOf(z).length > 0;
const WET = /toilet|bath|w\.?c|wash|pantry|kitchen|laundry|service|janitor|shaft|حمام|مطبخ|دورة/i;
const pts = (z: Zone): XY[] => Array.from({ length: Math.floor(z.points.length / 2) }, (_, i) => ({ x: z.points[2 * i], y: z.points[2 * i + 1] }));

/** Drain connection: on the short side with the refrigerant pipes, at the other corner. */
export function drainPort(z: Zone, u: XY, project: ProjectMetadata): XY {
  const k = mmPerPixel(project);
  const { w, ratio } = unitShape(z);
  const a = (unitTurn(z, u) * Math.PI) / 180;
  const at = (x: number, y: number): XY => ({ x: u.x + (x * Math.cos(a) - y * Math.sin(a)) / k, y: u.y - (x * Math.sin(a) + y * Math.cos(a)) / k });
  if (z.systemType === 'cassette' || z.systemType === 'high-wall') return at(-w / 2 + 60, w * ratio * 0.3);
  return at(-w / 2 - 125, -w * ratio * 0.4);
}

function riserPlace(zones: readonly Zone[], ports: readonly XY[], project: ProjectMetadata): Pick<CondensateDesign, 'riser' | 'source'> {
  if (project.condensateRiser) return { riser: project.condensateRiser, source: 'user' };
  const k = mmPerPixel(project);
  const mean = { x: ports.reduce((a, q) => a + q.x, 0) / ports.length, y: ports.reduce((a, q) => a + q.y, 0) / ports.length };
  /** Longest run to the place. */
  const d = (q: XY): number => Math.max(...ports.map((p) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y)));
  // the corner of a wet room, 200 mm off both walls
  const wet = zones.filter((z) => WET.test(z.name) || z.spaceTypeId.startsWith('toilet')).flatMap((z) => {
    const xs = pts(z).map((q) => q.x);
    const ys = pts(z).map((q) => q.y);
    const n = 200 / k;
    return [[Math.min(...xs) + n, Math.min(...ys) + n], [Math.max(...xs) - n, Math.min(...ys) + n], [Math.max(...xs) - n, Math.max(...ys) - n], [Math.min(...xs) + n, Math.max(...ys) - n]].map(([x, y]) => ({ x, y })).filter((q) => isPointInPolygon(q.x, q.y, z.points));
  }).sort((a, b) => d(a) - d(b))[0];
  if (wet) return { riser: wet, source: 'wet-room' };
  // outside, on the face nearest to the units
  const xs = zones.flatMap((z) => pts(z).map((q) => q.x));
  const ys = zones.flatMap((z) => pts(z).map((q) => q.y));
  const o = 350 / k;
  const riser = [{ x: Math.min(...xs) - o, y: mean.y }, { x: Math.max(...xs) + o, y: mean.y }, { x: mean.x, y: Math.min(...ys) - o }, { x: mean.x, y: Math.max(...ys) + o }].sort((a, b) => d(a) - d(b))[0];
  return { riser, source: 'outside' };
}

/** Places of the riser along the outside of the building, nearest to the present one first. */
export function riserPlaces(levels: readonly Pick<HvacLevel, 'id' | 'zones'>[], project: ProjectMetadata, perSide = 7): XY[] {
  const now = designCondensate(levels, project)?.riser;
  const all = levels.flatMap((l) => l.zones.flatMap(pts));
  if (!now || !all.length) return [];
  const [x0, x1, y0, y1] = [Math.min(...all.map((q) => q.x)), Math.max(...all.map((q) => q.x)), Math.min(...all.map((q) => q.y)), Math.max(...all.map((q) => q.y))];
  const o = 350 / mmPerPixel(project);
  return Array.from({ length: perSide }, (_, i) => (i + 0.5) / perSide).flatMap((t) => {
    const [x, y] = [Math.round(x0 + t * (x1 - x0)), Math.round(y0 + t * (y1 - y0))];
    return [{ x, y: y0 - o }, { x, y: y1 + o }, { x: x0 - o, y }, { x: x1 + o, y }];
  }).sort((a, b) => Math.hypot(a.x - now.x, a.y - now.y) - Math.hypot(b.x - now.x, b.y - now.y));
}

export function designCondensate(levels: readonly Pick<HvacLevel, 'id' | 'zones'>[], project: ProjectMetadata): CondensateDesign | null {
  const k = mmPerPixel(project) / 1000;
  const units = levels.map((l) => l.zones.filter(drainsToRiser).flatMap((z) => {
    const u = unitsOf(z);
    const tons = catalogOf(z)?.nominalTons ?? zoneLoads(z, project).totalLoad / 12000 / u.length;
    return u.map((q, index) => ({ z, index, tons, at: drainPort(z, q, project) }));
  }));
  const all = units.flat();
  if (!all.length) return null;
  const { riser, source } = riserPlace(levels.flatMap((l) => l.zones), all.map((q) => q.at), project);
  const m = (q: XY): XY => ({ x: q.x * k, y: q.y * k });
  const px = (q: XY): XY => ({ x: q.x / k, y: q.y / k });
  const out = levels.map((l, i): CondensateLevel => {
    const list = units[i];
    if (!list.length) return { levelId: l.id, pipes: [], drops: [], tons: 0 };
    const edges = routeTree(m(riser), [], list.map((q, j) => ({ id: String(j), ...m(q.at) })));
    // length to the riser, edge by edge from it
    const key = (q: XY): string => `${Math.round(q.x * 500)},${Math.round(q.y * 500)}`;
    const far = new Map([[key(m(riser)), 0]]);
    for (let again = true; again; ) {
      again = false;
      for (const e of edges) if (far.has(key(e.a)) && !far.has(key(e.b))) { far.set(key(e.b), far.get(key(e.a))! + Math.hypot(e.a.x - e.b.x, e.a.y - e.b.y)); again = true; }
    }
    const pipes = edges.map((e): CondensatePipe => {
      const tons = e.ids.reduce((a, id) => a + list[Number(id)].tons, 0);
      const s = condensateSize(tons);
      return { a: px(e.a), b: px(e.b), tons, sizeIn: s.sizeIn, mm: s.mm, toA: far.get(key(e.a)) ?? 0, toB: far.get(key(e.b)) ?? 0 };
    });
    const drops = list.map((q): CondensateDrop => ({ zoneId: q.z.id, index: q.index, at: q.at, run: far.get(key(m(q.at))) ?? Math.abs(m(q.at).x - m(riser).x) + Math.abs(m(q.at).y - m(riser).y), tons: q.tons, lift: q.z.systemType === 'cassette' ? 'built-in pump' : q.z.systemType === 'high-wall' ? 'drain pump' : 'gravity' }));
    return { levelId: l.id, pipes, drops, tons: list.reduce((a, q) => a + q.tons, 0) };
  });
  const tons = out.reduce((a, q) => a + q.tons, 0);
  const s = condensateSize(tons);
  // a riser serves several floors: not less than 32 mm in practice
  const mm = Math.max(s.mm, out.filter((q) => q.drops.length).length > 1 ? 32 : s.mm);
  return { riser, source, levels: out, tons, sizeIn: Math.max(s.sizeIn, mm === 32 ? 1 : 0), mm };
}
