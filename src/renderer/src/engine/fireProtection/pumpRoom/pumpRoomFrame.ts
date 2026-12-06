/**
 * Pump room frame (sub-project 9): the engine's room coordinates (mm) on the drawn polygon, exactly as the legacy
 * rectangle frame of project/pumpRoomPlacement.ts defines it.
 *
 * The polygon is anticlockwise, in level millimetres. For the tank wall edge A → B (edge i = point i → point i + 1):
 *  - origin = B, x = the left normal of A → B (into the room), y = the reverse edge direction;
 *  - with `mirror`: origin = A and y = the edge direction (the frame is left-handed).
 * `offsetMm` moves the origin along y.
 */
import type { LayoutPose } from '../fpTypes';
import type { Pt } from './geom';
import { bounds, dist, signedArea } from './geom';

export interface PoseFrame {
  origin: Pt;
  ex: Pt;
  ey: Pt;
  /** Length of the tank wall edge, mm. */
  edgeLength: number;
}

export function poseFrame(poly: Pt[], pose: LayoutPose): PoseFrame {
  const n = poly.length;
  const A = poly[((pose.edge % n) + n) % n];
  const B = poly[(((pose.edge + 1) % n) + n) % n];
  const len = dist(A, B) || 1;
  const d: Pt = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
  const ex: Pt = [-d[1], d[0]];
  const ey: Pt = pose.mirror ? d : [-d[0], -d[1]];
  const o = pose.mirror ? A : B;
  const origin: Pt = [o[0] + pose.offsetMm * ey[0], o[1] + pose.offsetMm * ey[1]];
  return { origin, ex, ey, edgeLength: len };
}

export const toFrame = (f: PoseFrame, p: Pt): Pt => {
  const dx = p[0] - f.origin[0], dy = p[1] - f.origin[1];
  return [dx * f.ex[0] + dy * f.ex[1], dx * f.ey[0] + dy * f.ey[1]];
};

export const toLevel = (f: PoseFrame, p: Pt): Pt => [f.origin[0] + p[0] * f.ex[0] + p[1] * f.ey[0], f.origin[1] + p[0] * f.ex[1] + p[1] * f.ey[1]];

/** Polygon (level mm) in the frame of a pose. Anticlockwise polygons stay anticlockwise unless mirrored. */
export function polygonInFrame(poly: Pt[], pose: LayoutPose): Pt[] {
  const f = poseFrame(poly, pose);
  const out = poly.map((p) => toFrame(f, p));
  // keep the frame polygon anticlockwise (mirror flips the sense)
  return signedArea(out) < 0 ? out.reverse() : out;
}

const clean = (v: number): number => (Math.abs(v) < 1e-6 ? 0 : Math.round(v * 1000) / 1000);

/** The polygon's bounding box in the frame of (edge, mirror) with no offset. */
export function frame0Bounds(poly: Pt[], edge: number, mirror: boolean): { minX: number; minY: number; maxX: number; maxY: number } {
  const f = poseFrame(poly, { edge, mirror, offsetMm: 0 });
  const b = bounds(poly.map((p) => toFrame(f, p)));
  return { minX: clean(b.minX), minY: clean(b.minY), maxX: clean(b.maxX), maxY: clean(b.maxY) };
}

/** Offset that puts the polygon's lowest y on the frame's y = 0 (the legacy rectangle: 0). */
export function baseOffsetMm(poly: Pt[], edge: number, mirror: boolean): number {
  return frame0Bounds(poly, edge, mirror).minY;
}

/** Room size handed to the engine for a tank wall edge: length ⟂ the edge (x), width along it (y), whole mm. */
export function givenSizeForEdge(poly: Pt[], edge: number): { lengthMm: number; widthMm: number } {
  const b = frame0Bounds(poly, edge, false);
  return { lengthMm: Math.round(Math.max(b.maxX, 0)), widthMm: Math.round(b.maxY - b.minY) };
}

/** Tank edge facing a room edge: parallel, ≤ 600 mm apart, overlapping ≥ 1000 mm (the suction route's adjacency rule). */
export function edgeTouchesTank(poly: Pt[], edge: number, tank: Pt[]): boolean {
  const n = poly.length;
  const A = poly[edge], B = poly[(edge + 1) % n];
  const len = dist(A, B);
  if (len === 0) return false;
  const d: Pt = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
  const nrm: Pt = [-d[1], d[0]];
  for (let i = 0; i < tank.length; i++) {
    const a = tank[i], b = tank[(i + 1) % tank.length];
    const el = dist(a, b);
    if (el === 0) continue;
    const dir: Pt = [(b[0] - a[0]) / el, (b[1] - a[1]) / el];
    if (Math.abs(dir[0] * d[0] + dir[1] * d[1]) < 0.999) continue;
    const gap = Math.abs((a[0] - A[0]) * nrm[0] + (a[1] - A[1]) * nrm[1]);
    if (gap > 600 + 1e-6) continue;
    const ta = (a[0] - A[0]) * d[0] + (a[1] - A[1]) * d[1];
    const tb = (b[0] - A[0]) * d[0] + (b[1] - A[1]) * d[1];
    const lo = Math.max(0, Math.min(ta, tb));
    const hi = Math.min(len, Math.max(ta, tb));
    if (hi - lo >= 1000 - 1e-6) return true;
  }
  return false;
}

/** The legacy automatic tank wall: the room edge whose midpoint is nearest the tank centre (edge 3 of a four-sided room without a tank). */
export function nearestEdge(poly: Pt[], tank: Pt[] | undefined): number {
  const n = poly.length;
  if (!tank || tank.length === 0) {
    if (n === 4) return 3;
    let best = 0, bl = -1;
    for (let i = 0; i < n; i++) {
      const l = dist(poly[i], poly[(i + 1) % n]);
      if (l > bl + 1e-9) {
        bl = l;
        best = i;
      }
    }
    return best;
  }
  const cx = tank.reduce((s, p) => s + p[0], 0) / tank.length;
  const cy = tank.reduce((s, p) => s + p[1], 0) / tank.length;
  let best = 0, bd = Infinity;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const d = Math.hypot((a[0] + b[0]) / 2 - cx, (a[1] + b[1]) / 2 - cy);
    if (d < bd - 1e-9) {
      bd = d;
      best = i;
    }
  }
  return best;
}

/** Candidate tank wall edges in the order the fitter tries them (the legacy automatic edge first). */
export function candidateEdges(poly: Pt[], tankWallEdge: number | 'auto', tank: Pt[] | undefined): number[] {
  const n = poly.length;
  if (typeof tankWallEdge === 'number' && tankWallEdge >= 0 && tankWallEdge < n) return [tankWallEdge];
  const primary = nearestEdge(poly, tank);
  const touching: number[] = [];
  if (tank && tank.length >= 3) for (let i = 0; i < n; i++) if (edgeTouchesTank(poly, i, tank)) touching.push(i);
  if (touching.length > 0) return touching.includes(primary) ? [primary, ...touching.filter((i) => i !== primary)] : touching;
  const rest: number[] = [];
  for (let i = 0; i < n; i++) if (i !== primary && dist(poly[i], poly[(i + 1) % n]) > 2000) rest.push(i);
  return [primary, ...rest];
}
