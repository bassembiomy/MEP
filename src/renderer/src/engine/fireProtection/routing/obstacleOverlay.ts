/**
 * Obstacles of a level as an overlay (sub-project 7, spec §7): hatched outline on FP-OBST (dashed outline for the soft
 * obstacles the router only penalises), with the obstacle kind as a label on the larger ones. Hidden by default on the
 * level canvas, drawn on the model DXF.
 */
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id, OverlayPrimitive } from '../project/fireProjectTypes';
import { polygonArea } from '../project/levelGeometry';
import { levelObstacles } from './obstacles';

const LABEL_MIN_M2 = 1.5;
const MAX_HATCH = 40;

function hatch(poly: number[], spacing: number): number[][] {
  const pts: [number, number][] = [];
  for (let i = 0; i + 1 < poly.length; i += 2) pts.push([poly[i], poly[i + 1]]);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const out: number[][] = [];
  const step = Math.max(spacing, (maxX - minX + (maxY - minY)) / MAX_HATCH);
  for (let k = minX - maxY + step; k < maxX - minY; k += step) {
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      const f1 = x1 - y1 - k, f2 = x2 - y2 - k;
      if ((f1 < 0 && f2 >= 0) || (f1 >= 0 && f2 < 0)) xs.push(x1 + (f1 / (f1 - f2)) * (x2 - x1));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i] - k, xs[i + 1], xs[i + 1] - k]);
  }
  return out;
}

export function obstacleOverlay(p: FireProject, levelId: Id): OverlayPrimitive[] {
  const mpu = resolveLevel(p, levelId).drawing?.metresPerUnit ?? 0.001;
  const out: OverlayPrimitive[] = [];
  for (const o of levelObstacles(p, levelId)) {
    out.push({ kind: 'polygon', levelId, layer: 'FP-OBST', points: o.polygon, ...(o.hard ? {} : { dashed: true }) });
    for (const seg of hatch(o.polygon, 0.5 / mpu)) out.push({ kind: 'line', levelId, layer: 'FP-OBST', points: seg });
    if (Math.abs(polygonArea(o.polygon)) * mpu * mpu >= LABEL_MIN_M2) {
      let cx = 0, cy = 0;
      const n = o.polygon.length / 2;
      for (let i = 0; i < n; i++) { cx += o.polygon[2 * i]; cy += o.polygon[2 * i + 1]; }
      out.push({ kind: 'text', levelId, layer: 'FP-OBST', center: { x: cx / n, y: cy / n }, text: `NO PIPING: ${o.kind.toUpperCase()}`, height: 0.25 / mpu });
    }
  }
  return out;
}
