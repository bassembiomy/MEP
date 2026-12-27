/**
 * Duct route of one unit. The air leaves on one face: either one straight main with branches at right angles, or a short
 * main to a header across it. The shortest route without a clash wins; a turn of the unit counts as extra length.
 * Drawing pixels; `mm` is the size of one pixel.
 */
import { isPointInPolygon } from '../geometry';
import { type RouteSection, type RouteTerminal, routeOrthogonalSupply } from '../ducts/orthogonalRoute';

export interface Pos {
  x: number;
  y: number;
}
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface PlacedTerminal extends RouteTerminal {
  id: string;
  /** Half of the face. */
  half: number;
}
export interface Section extends RouteSection {
  /** Half of the duct width. */
  half: number;
}
export interface UnitSpace {
  /** Half length across the air stream and half depth along it. */
  halfWidth: number;
  halfDepth: number;
}
export type Dir = [number, number];
export const DIRS: readonly Dir[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export interface Clash {
  key: string;
  text: string;
}

const EPS = 0.5;
export const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 - EPS && b.x0 < a.x1 - EPS && a.y0 < b.y1 - EPS && b.y0 < a.y1 - EPS;
export const boxAt = (p: Pos, halfX: number, halfY = halfX): Box => ({ x0: p.x - halfX, y0: p.y - halfY, x1: p.x + halfX, y1: p.y + halfY });
export const grow = (b: Box, m: number): Box => ({ x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m });
export const unitBox = (u: Pos, s: UnitSpace, dir: Dir): Box => (dir[0] ? boxAt(u, s.halfDepth, s.halfWidth) : boxAt(u, s.halfWidth, s.halfDepth));
export const bandOf = (s: Section): Box => {
  const [x0, y0, x1, y1] = s.points;
  const along = x0 === x1 ? 'y' : 'x';
  return { x0: Math.min(x0, x1) - (along === 'y' ? s.half : 0), x1: Math.max(x0, x1) + (along === 'y' ? s.half : 0), y0: Math.min(y0, y1) - (along === 'x' ? s.half : 0), y1: Math.max(y0, y1) + (along === 'x' ? s.half : 0) };
};
/** The room contains the box: its corners, and no wall of the room runs through it. */
export function boxInRoom(b: Box, room: readonly number[]): boolean {
  const q = { x0: b.x0 + EPS, y0: b.y0 + EPS, x1: b.x1 - EPS, y1: b.y1 - EPS };
  const points = room as number[];
  if (![[q.x0, q.y0], [q.x1, q.y0], [q.x1, q.y1], [q.x0, q.y1]].every(([x, y]) => isPointInPolygon(x, y, points))) return false;
  const n = points.length;
  for (let i = 0; i < n; i += 2) {
    const [ax, ay, bx, by] = [points[i], points[i + 1], points[(i + 2) % n], points[(i + 3) % n]];
    // the part of the wall within the box (Liang-Barsky)
    let [t0, t1] = [0, 1];
    for (const [d, from, lo, hi] of [[bx - ax, ax, q.x0, q.x1], [by - ay, ay, q.y0, q.y1]]) {
      if (Math.abs(d) < 1e-9) {
        if (from <= lo || from >= hi) t1 = -1;
        continue;
      }
      const [p, r] = [(lo - from) / d, (hi - from) / d].sort((u, v) => u - v);
      t0 = Math.max(t0, p);
      t1 = Math.min(t1, r);
    }
    if (t1 - t0 > 1e-6) return false;
  }
  return true;
}

const shares = (a: Section, b: Section): boolean => [0, 2].some((i) => [0, 2].some((j) => Math.abs(a.points[i] - b.points[j]) < 1 && Math.abs(a.points[i + 1] - b.points[j + 1]) < 1));
const touches = (s: Section, p: Pos, r: number): boolean => [0, 2].some((i) => Math.hypot(s.points[i] - p.x, s.points[i + 1] - p.y) <= r);
export const lengthOf = (s: Pick<RouteSection, 'points'>): number => Math.abs(s.points[2] - s.points[0]) + Math.abs(s.points[3] - s.points[1]);

export interface RouteInput {
  id: string;
  unit: Pos;
  space: UnitSpace;
  terminals: readonly PlacedTerminal[];
  /** Terminals the ducts must not lie on, without those they feed. */
  others: readonly { id: string; box: Box }[];
  units: readonly { id: string; box: Box }[];
  room: readonly number[];
  mm: number;
  /** Half duct width in pixels for a section. */
  half: (s: RouteSection, index: number, list: readonly RouteSection[]) => number;
  what: 'supply' | 'return';
}

/** Everything wrong with a route: nothing here can be built or drawn properly. */
export function routeClashes(q: RouteInput, sections: readonly Section[], dir: Dir): Clash[] {
  const out: Clash[] = [];
  const add = (kind: string, id: string, text: string): void => {
    if (!out.some((c) => c.key === `${kind}|${id}`)) out.push({ key: `${kind}|${id}`, text });
  };
  const gap = 40 / q.mm;
  const own = unitBox(q.unit, q.space, dir);
  const near = 130 / q.mm;
  sections.forEach((s, i) => {
    const band = bandOf(s);
    if (!boxInRoom(band, q.room)) add('duct-room', q.id, 'The duct would leave the room');
    if (!touches(s, q.unit, 1) && overlaps(grow(band, gap), own)) add('duct-unit', q.id, 'The duct would run into its unit');
    for (const u of q.units) if (overlaps(band, u.box)) add('duct-other-unit', u.id, 'The duct would run into another unit');
    for (const o of q.others) if (overlaps(band, o.box)) add('duct-terminal', o.id, 'The duct would cover a diffuser or grille');
    for (const t of q.terminals) if (!touches(s, t, near) && overlaps(band, boxAt(t, t.half))) add('duct-terminal', t.id, 'The diffuser is too close to a duct');
    for (const r of sections.slice(i + 1)) if (!shares(s, r) && overlaps(grow(band, gap), bandOf(r))) add('duct-duct', q.id, 'Two branches would overlap');
  });
  // room for the canvas connector and the transition, and for the take-off of a branch
  const straight = 420 / q.mm;
  for (const s of sections) {
    if (touches(s, q.unit, 1) && lengthOf(s) < q.space.halfDepth + straight - EPS) add('duct-short', q.id, 'Too close to the unit');
    if (s.type === 'branch') {
      const end = q.terminals.find((t) => Math.hypot(t.x - s.points[2], t.y - s.points[3]) <= near);
      const main = sections.find((m) => m.type === 'trunk' && touches(m, { x: s.points[0], y: s.points[1] }, 1));
      if (end && lengthOf(s) < (main?.half ?? 0) + end.half + 150 / q.mm) add('duct-terminal', end.id, 'The diffuser is too close to a duct');
    }
  }
  return out;
}

export interface UnitRoute {
  dir: Dir;
  sections: Section[];
  clashes: Clash[];
  cost: number;
}

/** Best route for one unit. `keep`: the direction the unit faces now. `soft`: extra length for ducts in the way. */
export function planUnitRoute(q: RouteInput, keep: Dir | null, dirs: readonly Dir[] = DIRS, soft: (s: readonly Section[]) => number = () => 0): UnitRoute | null {
  if (!q.terminals.length) return null;
  const u = { x: Math.round(q.unit.x), y: Math.round(q.unit.y) };
  const min = Math.ceil(q.space.halfDepth + 420 / q.mm);
  const cfm = q.terminals.reduce((a, t) => a + t.cfm, 0);
  let best: UnitRoute | null = null;
  const consider = (dir: Dir, raw: RouteSection[]): void => {
    const sections = raw.map((s, i): Section => ({ ...s, half: q.half(s, i, raw) }));
    const clashes = routeClashes(q, sections, dir);
    const turned = keep && (keep[0] !== dir[0] || keep[1] !== dir[1]);
    const bends = raw.filter((s) => s.type === 'trunk').some((s) => (s.points[0] === s.points[2]) !== !dir[0]);
    const cost = clashes.length * 1e6 + sections.reduce((a, s) => a + lengthOf(s), 0) + ((turned ? 3000 : 0) + (bends ? 1500 : 0)) / q.mm + soft(sections);
    if (!best || cost < best.cost - 1e-6) best = { dir, sections, clashes, cost };
  };
  for (const dir of dirs) {
    const axis = dir[0] ? 'x' : 'y';
    const sign = dir[0] || dir[1];
    const along = q.terminals.map((t) => (t[axis] - u[axis]) * sign);
    if (along.every((a) => a >= min - 1)) consider(dir, routeOrthogonalSupply(u, q.terminals, 4, axis));
    for (const h of new Set([min, ...along.filter((a) => a > min).map(Math.round)])) {
      const head = axis === 'x' ? { x: u.x + h * sign, y: u.y } : { x: u.x, y: u.y + h * sign };
      const rest = routeOrthogonalSupply(head, q.terminals, 4, axis === 'x' ? 'y' : 'x');
      if (rest.some((s) => s.type === 'trunk')) consider(dir, [{ type: 'trunk', points: [u.x, u.y, head.x, head.y], cfm, offAxis: 0 }, ...rest]);
    }
  }
  return best;
}
