/** Snapping and closing of a room outline while it is drawn. Distances are in canvas pixels. */
import type { DxfEntity, DxfLayerInfo, ProjectMetadata, Zone } from '../store/projectStore';

export type P = { x: number; y: number };

/** Corners the pointer can catch: floor plan end points on visible layers, then corners of other rooms. */
export function snapCorners(entities: readonly DxfEntity[], layers: Record<string, DxfLayerInfo>, zones: readonly Zone[]): number[] {
  const out: number[] = [];
  for (const e of entities) {
    if (layers[e.layer || '0']?.visible === false || !e.points) continue;
    if (e.type === 'LINE') out.push(e.x ?? 0, e.y ?? 0);
    for (const v of e.points) out.push(v);
  }
  for (const z of zones) for (const v of z.points) out.push(v);
  return out;
}

/** Drawing grid: 0.1 m or 0.5 ft. */
export const gridStep = (project: ProjectMetadata): number => (project.units === 'metric' ? 0.1 : 0.5) * project.scale;

/** Nearest corner within `reach`, else the drawing grid. */
export function snapPointer(p: P, corners: readonly number[], reach: number, step: number): P & { corner: boolean } {
  let best = -1;
  let d = reach * reach;
  for (let i = 0; i + 1 < corners.length; i += 2) {
    const q = (corners[i] - p.x) ** 2 + (corners[i + 1] - p.y) ** 2;
    if (q <= d) {
      d = q;
      best = i;
    }
  }
  if (best >= 0) return { x: corners[best], y: corners[best + 1], corner: true };
  return { x: Math.round(p.x / step) * step, y: Math.round(p.y / step) * step, corner: false };
}

/** Outline ready for a room: no repeated points, no closing point. Null when it is not an area. */
export function closedOutline(points: readonly number[], tolerance: number): number[] | null {
  const out: number[] = [];
  const same = (i: number, x: number, y: number): boolean => Math.hypot(out[i] - x, out[i + 1] - y) <= tolerance;
  for (let i = 0; i + 1 < points.length; i += 2) if (out.length === 0 || !same(out.length - 2, points[i], points[i + 1])) out.push(points[i], points[i + 1]);
  while (out.length > 2 && same(0, out[out.length - 2], out[out.length - 1])) out.length -= 2;
  if (out.length < 6) return null;
  let area = 0;
  for (let i = 0; i < out.length; i += 2) {
    const j = (i + 2) % out.length;
    area += out[i] * out[j + 1] - out[j] * out[i + 1];
  }
  return Math.abs(area) / 2 > tolerance * tolerance ? out : null;
}
