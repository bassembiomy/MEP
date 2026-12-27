/** Walls and columns read from the layers of the floor plans, and the floor slabs. */
import type { DxfEntity } from '../../store/projectStore';
import { type BimElement, type BimLevel, type V2, box } from './bimTypes';
import { cleanLoop } from './geom2';
import type { ToWorld } from './fromHvac';

const WALL = /wall|حائط|حوائط|partition|muro|murs?\b|wand|brick|masonry|block ?work|shear/i;
const COLUMN = /col(?:umn|s|\b|-|_)|عمود|اعمدة|أعمدة/i;
const NOT = /hatch|patt|text|dim|grid|centre|center/i;
export const isWallLayer = (n: string): boolean => WALL.test(n) && !NOT.test(n) && !COLUMN.test(n);
export const isColumnLayer = (n: string): boolean => COLUMN.test(n) && !NOT.test(n);

export function boxOf(entities: readonly DxfEntity[]): { x0: number; y0: number; x1: number; y1: number } | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number, y: number): void => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const e of entities) {
    if (e.type === 'LINE') { add(e.x ?? 0, e.y ?? 0); add(e.points?.[0] ?? 0, e.points?.[1] ?? 0); }
    else if (e.type === 'LWPOLYLINE' && e.points) for (let i = 0; i + 1 < e.points.length; i += 2) add(e.points[i], e.points[i + 1]);
    else if (e.type === 'CIRCLE') { const r = e.radius ?? 0; add((e.x ?? 0) - r, (e.y ?? 0) - r); add((e.x ?? 0) + r, (e.y ?? 0) + r); }
  }
  return x0 <= x1 ? { x0, y0, x1, y1 } : null;
}
export type Line = [V2, V2];
export function linesOf(e: DxfEntity, at: ToWorld): Line[] {
  if (e.type === 'LINE' && e.points) return [[at(e.x ?? 0, e.y ?? 0), at(e.points[0], e.points[1])]];
  if (e.type !== 'LWPOLYLINE' || !e.points) return [];
  const p = Array.from({ length: Math.floor(e.points.length / 2) }, (_, i) => at(e.points![2 * i], e.points![2 * i + 1]));
  const out = p.slice(1).map((q, i): Line => [p[i], q]);
  return out;
}

export function planElements(level: BimLevel, entities: readonly DxfEntity[], at: ToWorld): { elements: BimElement[]; walls: Line[] } {
  const elements: BimElement[] = [];
  const walls: Line[] = [];
  const top = level.elev + level.height - level.slab;
  const base = { disc: 'BUILDING' as const, levelId: level.id, ref: 'Architectural drawing' };
  const seen = new Set<string>();
  let n = 0;
  for (const e of entities) {
    const layer = e.layer ?? '';
    if (isColumnLayer(layer)) {
      let pts: V2[] = [];
      if (e.type === 'CIRCLE') pts = Array.from({ length: 16 }, (_, i) => at((e.x ?? 0) + (e.radius ?? 0) * Math.cos((i * Math.PI) / 8), (e.y ?? 0) + (e.radius ?? 0) * Math.sin((i * Math.PI) / 8)));
      else if (e.type === 'LWPOLYLINE' && e.points && e.points.length >= 8) pts = Array.from({ length: e.points.length / 2 }, (_, i) => at(e.points![2 * i], e.points![2 * i + 1]));
      pts = cleanLoop(pts);
      const w = Math.max(...pts.map((q) => q[0])) - Math.min(...pts.map((q) => q[0]));
      const d = Math.max(...pts.map((q) => q[1])) - Math.min(...pts.map((q) => q[1]));
      if (pts.length >= 4 && w > 0.1 && d > 0.1 && w < 4 && d < 4) elements.push({ ...base, id: `B-${level.id}-col-${elements.length}`, system: 'COLUMN', cat: 'column', family: 'Concrete column', type: `${Math.round(w * 1000)}x${Math.round(d * 1000)}`, parts: [{ k: 'prism', pts, z0: level.elev, z1: top }], nets: ['B'] });
    } else if (isWallLayer(layer)) for (const [a, b] of linesOf(e, at)) {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 0.05) continue;
      const key = [a, b].map((q) => q.map((v) => v.toFixed(2)).join()).sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      walls.push([a, b]);
      // the plan shows the two faces of a wall: each is a thin panel
      if (n++ < 6000) elements.push({ ...base, id: `B-${level.id}-w${n}`, system: 'WALL', cat: 'wall', family: 'Wall face', type: `${l.toFixed(2)} m`, parts: [box((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, l, 0.01, level.elev, top, (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI)], nets: ['B'] });
    }
  }
  return { elements, walls };
}
