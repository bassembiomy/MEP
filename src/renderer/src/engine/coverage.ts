/**
 * Does the conditioned air reach the whole floor of a room? The floor is sampled, and a spot counts as served when an
 * air device can blow to it in a straight line (not through a wall) within its reach:
 *  - ducted diffuser: its catalogue throw to 50 fpm (T50), which is the terminal velocity the ADPI method works with;
 *  - cassette: DUCTLESS_REACH, four ways;
 *  - wall unit: DUCTLESS_REACH, in front of the wall it hangs on, over a width equal to that reach (louvre swing).
 * A reach read from the maker's data sheet (zone.unitReachFt) replaces the assumed one.
 */
import type { Diffuser, ProjectMetadata, Zone } from '../store/projectStore';
import { catalogOf } from './hvacDrawing/hvacData';
import { isReturn, ductless, unitsOf } from './hvacDrawing/tags';
import { wallTurn } from './hvacDrawing/components';
import { isPointInPolygon } from './geometry';
import { pixelsPerFoot } from './units';

export interface Spot {
  x: number;
  y: number;
}
export type Reaching = Spot & {
  /** How far the air carries, in drawing pixels. */
  reach: number;
  /** Direction a wall unit blows in; other devices blow all round. */
  front?: Spot;
};

/**
 * Reach to 50 fpm in feet where the maker's figure was not entered. Published charts stop at a higher velocity (Carrier
 * 40VMF cassettes: 0.6-0.8 m/s at 2.1-2.4 m from the centre; Lennox VWMB018/024 wall units: 1.0 ft/s at 16 ft); velocity
 * in a free jet falls with distance, which gives 19 ft for those wall units and
 * 16 ft for the smallest of those cassettes.
 */
export const DUCTLESS_REACH = { cassette: 16, wallSmall: 16, wallLarge: 19 } as const;
const WALL_SMALL_CFM = 400;
/** A diffuser saved without its throw. */
const DEFAULT_T50_FT = 10;
/** Share of the floor that has to be served; the rest is corners behind columns and the like. */
export const COVERAGE_TARGET = 0.95;

export interface Coverage {
  /** Served share of the floor, 0-1. */
  ratio: number;
  /** Middle of every unserved area, largest first, with its size. */
  gaps: (Spot & { areaFt2: number })[];
  /** Every unserved sample and the sample spacing, to shade them on the plan. */
  open: Spot[];
  step: number;
  devices: Reaching[];
}

export const unitReachFt = (z: Pick<Zone, 'systemType' | 'unitReachFt'>, unitCfm: number): number =>
  z.unitReachFt && z.unitReachFt > 0 ? z.unitReachFt : z.systemType === 'cassette' ? DUCTLESS_REACH.cassette : unitCfm <= WALL_SMALL_CFM ? DUCTLESS_REACH.wallSmall : DUCTLESS_REACH.wallLarge;

/** Direction into the room from the wall nearest to a wall unit. */
export function frontOf(z: Zone, u: Spot): Spot {
  const a = (wallTurn(z, u) * Math.PI) / 180;
  return { x: Math.round(Math.sin(a) * 1e4) / 1e4, y: Math.round(Math.cos(a) * 1e4) / 1e4 };
}

/** Everything in a designed room that blows air into it. */
export function reachingDevices(z: Zone, project: Pick<ProjectMetadata, 'scale' | 'units'>): Reaching[] {
  const px = pixelsPerFoot(project);
  if (z.systemType === 'cassette' || z.systemType === 'high-wall') {
    if (!ductless(z)) return [];
    const reach = unitReachFt(z, catalogOf(z)?.nominalCfm ?? Infinity) * px;
    return unitsOf(z).map((u) => ({ x: u.x, y: u.y, reach, ...(z.systemType === 'high-wall' ? { front: frontOf(z, u) } : {}) }));
  }
  return z.diffusers.filter((d) => !isReturn(d)).map((d: Diffuser) => ({ x: d.x, y: d.y, reach: (d.throwT50Ft || DEFAULT_T50_FT) * px }));
}

const crosses = (a: Spot, b: Spot, points: readonly number[]): boolean => {
  const side = (p: Spot, q: Spot, r: Spot): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  for (let i = 0; i < points.length; i += 2) {
    const c = { x: points[i], y: points[i + 1] };
    const d = { x: points[(i + 2) % points.length], y: points[(i + 3) % points.length] };
    if (side(a, b, c) * side(a, b, d) < -1e-6 && side(c, d, a) * side(c, d, b) < -1e-6) return true;
  }
  return false;
};

export interface Floor {
  points: readonly number[];
  step: number;
  spots: Spot[];
}
/** Samples of the floor, about 1.5 ft apart (coarser in a hall). */
export function floorOf(points: readonly number[], px: number, most = 1500): Floor {
  const xs = points.filter((_, i) => i % 2 === 0);
  const ys = points.filter((_, i) => i % 2 === 1);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const step = Math.max(Math.min(1.5 * px, (x1 - x0) / 6, (y1 - y0) / 6), Math.sqrt(((x1 - x0) * (y1 - y0)) / most), 1e-6);
  const nx = Math.max(1, Math.round((x1 - x0) / step));
  const ny = Math.max(1, Math.round((y1 - y0) / step));
  const spots: Spot[] = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const s = { x: x0 + ((i + 0.5) * (x1 - x0)) / nx, y: y0 + ((j + 0.5) * (y1 - y0)) / ny };
    if (isPointInPolygon(s.x, s.y, points as number[])) spots.push(s);
  }
  return { points, step, spots };
}

export function serves(d: Reaching, s: Spot, floor: Pick<Floor, 'points'>): boolean {
  const [dx, dy] = [s.x - d.x, s.y - d.y];
  if (d.front) {
    const ahead = dx * d.front.x + dy * d.front.y;
    const aside = Math.abs(dx * d.front.y - dy * d.front.x);
    if (ahead < 0 || ahead > d.reach || aside > d.reach / 2) return false;
  } else {
    // a four-way device blows square to its faces, so it serves a square module
    if (Math.max(Math.abs(dx), Math.abs(dy)) > d.reach) return false;
  }
  return !crosses(d, s, floor.points);
}

export const servedShare = (devices: readonly Reaching[], floor: Floor): number =>
  floor.spots.length ? floor.spots.filter((s) => devices.some((d) => serves(d, s, floor))).length / floor.spots.length : 1;

/** Coverage of a room as it stands, wherever its parts were put. Null when nothing blows into it. */
export function coverageOf(z: Zone, project: Pick<ProjectMetadata, 'scale' | 'units'>): Coverage | null {
  const devices = reachingDevices(z, project);
  if (!devices.length || z.points.length < 6) return null;
  const px = pixelsPerFoot(project);
  const floor = floorOf(z.points, px);
  const open = floor.spots.filter((s) => !devices.some((d) => serves(d, s, floor)));
  const left = new Set(open);
  const gaps: Coverage['gaps'] = [];
  for (const first of open) {
    if (!left.delete(first)) continue;
    const group = [first];
    for (const g of group) for (const o of left) if (Math.hypot(o.x - g.x, o.y - g.y) < floor.step * 1.6) { left.delete(o); group.push(o); }
    const mid = { x: group.reduce((a, g) => a + g.x, 0) / group.length, y: group.reduce((a, g) => a + g.y, 0) / group.length };
    const near = group.reduce((a, g) => (Math.hypot(g.x - mid.x, g.y - mid.y) < Math.hypot(a.x - mid.x, a.y - mid.y) ? g : a));
    gaps.push({ x: near.x, y: near.y, areaFt2: (group.length * floor.step ** 2) / px ** 2 });
  }
  gaps.sort((a, b) => b.areaFt2 - a.areaFt2);
  return { ratio: floor.spots.length ? 1 - open.length / floor.spots.length : 1, gaps, open, step: floor.step, devices };
}
