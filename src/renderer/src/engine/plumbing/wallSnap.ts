/** Puts the back of a fixture against the nearest wall line of the floor plan. */
import type { DxfEntity } from '../../store/projectStore';
import type { PlUnderlay, Point } from './plTypes';

export type Seg = [number, number, number, number];

export function wallSegments(u: PlUnderlay | null): Seg[] {
  if (!u) return [];
  const out: Seg[] = [];
  const add = (a: number, b: number, c: number, d: number): void => {
    if (Math.hypot(c - a, d - b) >= 0.6) out.push([a, b, c, d]);
  };
  for (const e of visible(u)) {
    const q = e.points ?? [];
    if (e.type === 'LINE') add(e.x ?? 0, e.y ?? 0, q[0], q[1]);
    else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') for (let i = 2; i + 1 < q.length; i += 2) add(q[i - 2], q[i - 1], q[i], q[i + 1]);
  }
  return out;
}
export const visible = (u: PlUnderlay): DxfEntity[] => u.entities.filter((e) => u.layers[e.layer || '0']?.visible !== false);

/** Point on the wall and the rotation of a fixture that stands on the pointer side of it. */
export function snapToWall(p: Point, walls: readonly Seg[], reach: number): (Point & { rot: number }) | null {
  let best: (Point & { rot: number }) | null = null;
  let bd = reach;
  for (const [x1, y1, x2, y2] of walls) {
    const L2 = (x2 - x1) ** 2 + (y2 - y1) ** 2;
    const t = ((p.x - x1) * (x2 - x1) + (p.y - y1) * (y2 - y1)) / L2;
    if (t < 0 || t > 1) continue;
    const q = { x: x1 + t * (x2 - x1), y: y1 + t * (y2 - y1) };
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d >= bd || d < 1e-4) continue;
    bd = d;
    const rot = (Math.atan2(-(p.x - q.x), p.y - q.y) * 180) / Math.PI;
    best = { ...q, rot: Math.round((((rot % 360) + 360) % 360) * 10) / 10 % 360 };
  }
  return best;
}
