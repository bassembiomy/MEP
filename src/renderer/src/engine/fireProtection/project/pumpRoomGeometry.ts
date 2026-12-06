/**
 * Pure geometry of the pump room polygon, tank polygon and the pump room drawing alignment (sub-project 9).
 * No project access here, so the model functions and the placement helpers can both use it.
 */
import type { DrawingAlignment, RectPlacement } from './fireProjectTypes';
import type { Pt } from '../pumpRoom/geom';
import { bounds, signedArea } from '../pumpRoom/geom';
import { candidateEdges, poseFrame, toFrame } from '../pumpRoom/pumpRoomFrame';

export const flatToPts = (f: number[]): Pt[] => Array.from({ length: Math.floor(f.length / 2) }, (_, i) => [f[2 * i], f[2 * i + 1]] as Pt);
export const ptsToFlat = (p: Pt[]): number[] => p.flatMap(([x, y]) => [x, y]);

/** Flat polygon, anticlockwise (reversed when drawn clockwise). */
export function normalizeCcw(flat: number[]): number[] {
  const pts = flatToPts(flat);
  return signedArea(pts) < 0 ? ptsToFlat([...pts].reverse()) : [...flat];
}

/**
 * Rotation + translation z' = m·z + t from two point pairs: the angle from the pairs' directions, the first pair pinned,
 * |m| = the units ratio `a.scale` (never the picked distances, so the room keeps its real size). Identity when the
 * points coincide.
 */
function similarity(a: DrawingAlignment): { mr: number; mi: number; tx: number; ty: number } | null {
  const fx = a.from[1].x - a.from[0].x, fy = a.from[1].y - a.from[0].y;
  const tx = a.to[1].x - a.to[0].x, ty = a.to[1].y - a.to[0].y;
  if (Math.hypot(fx, fy) < 1e-9 || Math.hypot(tx, ty) < 1e-9) return null;
  const ang = Math.atan2(ty, tx) - Math.atan2(fy, fx);
  const k = a.scale && a.scale > 0 ? a.scale : 1;
  const mr = k * Math.cos(ang);
  const mi = k * Math.sin(ang);
  return { mr, mi, tx: a.to[0].x - (mr * a.from[0].x - mi * a.from[0].y), ty: a.to[0].y - (mi * a.from[0].x + mr * a.from[0].y) };
}

/** Pump room drawing → level drawing coordinates (identity without an alignment). */
export function alignMap(a: DrawingAlignment | null): (p: Pt) => Pt {
  const s = a ? similarity(a) : null;
  if (!s) return (p) => [p[0], p[1]];
  return (p) => [s.mr * p[0] - s.mi * p[1] + s.tx, s.mi * p[0] + s.mr * p[1] + s.ty];
}

/** Level → pump room drawing coordinates. */
export function alignInverse(a: DrawingAlignment | null): (p: Pt) => Pt {
  const s = a ? similarity(a) : null;
  if (!s) return (p) => [p[0], p[1]];
  const d = s.mr * s.mr + s.mi * s.mi;
  return (p) => {
    const x = p[0] - s.tx, y = p[1] - s.ty;
    return [(s.mr * x + s.mi * y) / d, (-s.mi * x + s.mr * y) / d];
  };
}

/** Rotation of the alignment, degrees (counter-clockwise); 0 without one. */
export function alignAngleDeg(a: DrawingAlignment | null): number {
  const s = a ? similarity(a) : null;
  return s ? (Math.atan2(s.mi, s.mr) * 180) / Math.PI : 0;
}

/** Scale of the alignment (level units per pump room drawing unit); 1 without one. */
export function alignScale(a: DrawingAlignment | null): number {
  const s = a ? similarity(a) : null;
  return s ? Math.hypot(s.mr, s.mi) : 1;
}

/** Corners c0..c3 of a rect placement in drawing units. */
export function rectToPts(r: RectPlacement, mpu: number): Pt[] {
  const c = Math.cos(r.angleRad), s = Math.sin(r.angleRad);
  const l = r.lengthM / mpu, w = r.widthM / mpu;
  const c0: Pt = [r.origin.x, r.origin.y];
  const c1: Pt = [c0[0] + l * c, c0[1] + l * s];
  const c2: Pt = [c1[0] - w * s, c1[1] + w * c];
  const c3: Pt = [c0[0] - w * s, c0[1] + w * c];
  return [c0, c1, c2, c3];
}

/**
 * The bounding rectangle of `target` (level drawing units) with u along the tank wall edge of `frame` (the room polygon and
 * its edge index): the frame of that edge (origin at its end, x into the room, y against the edge direction), as a
 * RectPlacement. Without a frame the rectangle is axis aligned.
 */
export function boundingRect(target: Pt[], mpu: number, frame: { poly: Pt[]; edge: number } | null): RectPlacement {
  if (!frame) {
    const b = bounds(target);
    return { origin: { x: b.minX, y: b.minY }, angleRad: 0, lengthM: (b.maxX - b.minX) * mpu, widthM: (b.maxY - b.minY) * mpu };
  }
  const mm = (p: Pt[]): Pt[] => p.map(([x, y]) => [x * mpu * 1000, y * mpu * 1000] as Pt);
  const f = poseFrame(mm(frame.poly), { edge: frame.edge, mirror: false, offsetMm: 0 });
  const b = bounds(mm(target).map((p) => toFrame(f, p)));
  const o: Pt = [f.origin[0] + b.minX * f.ex[0] + b.minY * f.ey[0], f.origin[1] + b.minX * f.ex[1] + b.minY * f.ey[1]];
  return {
    origin: { x: o[0] / (mpu * 1000), y: o[1] / (mpu * 1000) },
    angleRad: Math.atan2(f.ex[1], f.ex[0]),
    lengthM: (b.maxX - b.minX) / 1000,
    widthM: (b.maxY - b.minY) / 1000
  };
}

/** The tank wall edge the model uses for a room polygon (level units) and an optional tank polygon: the chosen one, else the automatic one. */
export function resolveEdge(roomUnits: Pt[], tankUnits: Pt[] | undefined, mpu: number, tankWallEdge: 'auto' | number): number {
  const mm = (p: Pt[]): Pt[] => p.map(([x, y]) => [x * mpu * 1000, y * mpu * 1000] as Pt);
  return candidateEdges(mm(roomUnits), tankWallEdge, tankUnits ? mm(tankUnits) : undefined)[0] ?? 0;
}
