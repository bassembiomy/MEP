/**
 * Feed main and FDC overlay of a level (sub-project 7, spec §7), in drawing units: the feed main and zone mains on
 * FP-FEED with size tags, the riser isolation / zone isolation valves, the ball drip and the check valve on FP-VALVE with
 * their tags, and the FDC symbol with the text `FDC 2 x 2½" (4")`. Drawn only while the system riser is fresh and only
 * on the level that holds the feed main. NFPA 14-2019 §6.3.5.1, §6.4.
 */
import { sizeTag } from '../floor/floorPipingOverlay';
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id, OverlayPrimitive } from '../project/fireProjectTypes';

const VALVE_R_M = 0.12;
const TAG_H_M = 0.2;
const FDC_HALF_M = 0.3;

/** Longest segment of a polyline: midpoint and direction (unit), drawing units. */
function longestRun(points: number[]): { x: number; y: number; dx: number; dy: number; len: number } | null {
  let best: { x: number; y: number; dx: number; dy: number; len: number } | null = null;
  for (let i = 0; i + 3 < points.length; i += 2) {
    const ax = points[i], ay = points[i + 1], bx = points[i + 2], by = points[i + 3];
    const len = Math.hypot(bx - ax, by - ay);
    if (len > 1e-9 && (!best || len > best.len)) best = { x: (ax + bx) / 2, y: (ay + by) / 2, dx: (bx - ax) / len, dy: (by - ay) / len, len };
  }
  return best;
}

export function feedMainOverlay(p: FireProject, levelId: Id): OverlayPrimitive[] {
  const sr = p.generated.riser;
  if (!sr || p.generated.stale || !sr.feedMain || sr.feedMain.levelId !== levelId) return [];
  const fm = sr.feedMain;
  const mpu = resolveLevel(p, levelId).drawing?.metresPerUnit ?? 0.001;
  const u = (m: number): number => m / mpu;
  const out: OverlayPrimitive[] = [];

  for (const s of fm.segments) {
    out.push({ kind: 'polyline', levelId, layer: 'FP-FEED', points: s.points });
    const run = longestRun(s.points);
    if (run && run.len * mpu >= 0.8) {
      // size tag beside the run (above a horizontal run, to the right of a vertical one)
      const nx = -run.dy, ny = run.dx;
      const side = ny < 0 || (ny === 0 && nx < 0) ? -1 : 1;
      out.push({
        kind: 'text',
        levelId,
        layer: 'FP-SIZE',
        center: { x: run.x + side * nx * u(TAG_H_M * 0.9), y: run.y + side * ny * u(TAG_H_M * 0.9) },
        text: `${s.role === 'main' ? 'FM' : s.role === 'zone-main' ? 'ZM' : 'FDC'} ${sizeTag(s.sizeIn)}`,
        height: u(TAG_H_M * 0.8)
      });
    }
  }

  for (const v of fm.valves) {
    if (v.kind === 'fdc') continue;
    out.push({ kind: 'circle', levelId, layer: 'FP-VALVE', center: { x: v.x, y: v.y }, radius: u(VALVE_R_M) });
    out.push({
      kind: 'text',
      levelId,
      layer: 'FP-VALVE',
      center: { x: v.x, y: v.y - u(VALVE_R_M + TAG_H_M * 0.8) },
      text: v.tag,
      height: u(TAG_H_M * 0.8)
    });
  }

  // FDC: a square with a diagonal cross (wall-mounted connection) and its label
  const f = fm.fdc;
  const h = u(FDC_HALF_M);
  out.push({ kind: 'polygon', levelId, layer: 'FP-VALVE', points: [f.x - h, f.y - h, f.x + h, f.y - h, f.x + h, f.y + h, f.x - h, f.y + h] });
  out.push({ kind: 'line', levelId, layer: 'FP-VALVE', points: [f.x - h, f.y - h, f.x + h, f.y + h] });
  out.push({ kind: 'line', levelId, layer: 'FP-VALVE', points: [f.x - h, f.y + h, f.x + h, f.y - h] });
  out.push({
    kind: 'text',
    levelId,
    layer: 'FP-VALVE',
    center: { x: f.x, y: f.y + u(FDC_HALF_M + TAG_H_M * 1.1) },
    text: `FDC ${f.inlets} x ${sizeTag(2.5)} (${sizeTag(f.sizeIn)})`,
    height: u(TAG_H_M)
  });
  return out;
}
