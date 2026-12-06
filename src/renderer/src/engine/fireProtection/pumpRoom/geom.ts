/**
 * Small planar geometry helpers for the pump room editor (sub-project 9). Millimetres, points as [x, y].
 */
import type { Rect } from '../fpTypes';

export type Pt = [number, number];

export const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Signed area (positive = anticlockwise). */
export function signedArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

export function bounds(poly: Pt[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of poly) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

/** Distance from a point to the segment a–b. */
export function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Nearest point on the segment a–b. */
export function nearestOnSeg(p: Pt, a: Pt, b: Pt): Pt {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return [a[0] + t * dx, a[1] + t * dy];
}

export function distToBoundary(p: Pt, poly: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) best = Math.min(best, distToSeg(p, poly[i], poly[(i + 1) % poly.length]));
  return best;
}

/** Ray-casting point-in-polygon (boundary counts as outside; use `insideTol`). */
export function pointInPoly(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Inside the polygon, or on / within `tol` of its boundary. */
export function insideTol(p: Pt, poly: Pt[], tol: number): boolean {
  return pointInPoly(p, poly) || distToBoundary(p, poly) <= tol;
}

/** Proper (interior) crossing of the segments a–b and c–d. */
export function segCross(a: Pt, b: Pt, c: Pt, d: Pt, eps = 1e-6): boolean {
  const o = (p: Pt, q: Pt, r: Pt): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}

export const rectPts = (r: Rect): Pt[] => [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
export const rectCentre = (r: Rect): Pt => [r.x + r.w / 2, r.y + r.h / 2];
export const growRect = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });

/** Rectangle inside the polygon (corners on or within `tol` of it, and no polygon edge or vertex cuts into the rectangle). */
export function rectInsidePoly(r: Rect, poly: Pt[], tol = 1): boolean {
  const c = rectPts(r);
  if (!c.every((p) => insideTol(p, poly, tol))) return false;
  const s = growRect(r, -tol);
  if (s.w <= 0 || s.h <= 0) return true;
  if (poly.some(([x, y]) => x > s.x && x < s.x + s.w && y > s.y && y < s.y + s.h)) return false;
  const sc = rectPts(s);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    for (let k = 0; k < 4; k++) if (segCross(a, b, sc[k], sc[(k + 1) % 4])) return false;
  }
  return true;
}

/** True when the interiors of two rectangles overlap by more than `tol`. */
export function rectsOverlap(a: Rect, b: Rect, tol = 0): boolean {
  return a.x + tol < b.x + b.w && b.x + tol < a.x + a.w && a.y + tol < b.y + b.h && b.y + tol < a.y + a.h;
}

/** Intersection rectangle of two rectangles (null when they do not overlap). */
export function rectIntersection(a: Rect, b: Rect): Rect | null {
  const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** Gap between two rectangles (0 when they touch or overlap). */
export function rectGap(a: Rect, b: Rect): number {
  const gx = Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w));
  const gy = Math.max(0, b.y - (a.y + a.h), a.y - (b.y + b.h));
  return Math.hypot(gx, gy);
}

/** True when the segment a–b passes through the open interior of r (sampled, as the acceptance test does). */
export function segHitsRect(a: Pt, b: Pt, r: Rect): boolean {
  // exact: clip the segment to the rectangle (Liang–Barsky) and keep a positive-length piece
  const dx = b[0] - a[0], dy = b[1] - a[1];
  let t0 = 0, t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q > 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (!clip(-dx, a[0] - r.x) || !clip(dx, r.x + r.w - a[0]) || !clip(-dy, a[1] - r.y) || !clip(dy, r.y + r.h - a[1])) return false;
  return t1 - t0 > 1e-9;
}

export function polyLength(pts: Pt[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]);
  return l;
}

/** Point at arc distance d along a polyline (clamped to its ends) and the unit direction there. */
export function pointAt(pts: Pt[], d: number): { p: Pt; dir: Pt } {
  let rem = Math.max(0, d);
  for (let i = 1; i < pts.length; i++) {
    const l = dist(pts[i - 1], pts[i]);
    if (rem <= l + 1e-9 || i === pts.length - 1) {
      const t = l === 0 ? 0 : Math.min(1, rem / l);
      const dir: Pt = l === 0 ? [1, 0] : [(pts[i][0] - pts[i - 1][0]) / l, (pts[i][1] - pts[i - 1][1]) / l];
      return { p: [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t], dir };
    }
    rem -= l;
  }
  return { p: pts[0], dir: [1, 0] };
}

/** Arc distance of a point from the start of a polyline (the point is projected onto it); null when farther than `tol`. */
export function arcDistanceOf(pts: Pt[], p: Pt, tol: number): number | null {
  let acc = 0;
  let best: { d: number; s: number } | null = null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const q = nearestOnSeg(p, a, b);
    const d = dist(p, q);
    if (d <= tol && (!best || d < best.d - 1e-9)) best = { d, s: acc + dist(a, q) };
    acc += dist(a, b);
  }
  return best ? best.s : null;
}

/** Drop repeated points and the middle point of collinear triples. */
export function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    if (out.length > 0 && dist(out[out.length - 1], p) < 1e-6) continue;
    out.push([p[0], p[1]]);
    while (out.length >= 3) {
      const a = out[out.length - 3], b = out[out.length - 2], c = out[out.length - 1];
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      const dotp = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
      if (Math.abs(cross) < 1e-6 && dotp > 0) out.splice(out.length - 2, 1);
      else break;
    }
  }
  return out;
}

/** Miter offset of an anticlockwise polygon: positive d moves the boundary outwards, negative inwards. */
export function offsetPolygon(poly: Pt[], d: number): Pt[] {
  const n = poly.length;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = poly[(i + n - 1) % n], p1 = poly[i], p2 = poly[(i + 1) % n];
    const e0 = [p1[0] - p0[0], p1[1] - p0[1]], e1 = [p2[0] - p1[0], p2[1] - p1[1]];
    const l0 = Math.hypot(e0[0], e0[1]) || 1, l1 = Math.hypot(e1[0], e1[1]) || 1;
    // outward normals of an anticlockwise polygon: the right-hand side of each edge
    const n0 = [e0[1] / l0, -e0[0] / l0], n1 = [e1[1] / l1, -e1[0] / l1];
    const bx = n0[0] + n1[0], by = n0[1] + n1[1];
    const k = 1 + n0[0] * n1[0] + n0[1] * n1[1];
    if (k < 1e-6) {
      out.push([p1[0] + n0[0] * d, p1[1] + n0[1] * d]);
    } else {
      const s = Math.sign(d || 1) * Math.min(Math.abs(d) / k, Math.abs(d) * 6);
      out.push([p1[0] + bx * s, p1[1] + by * s]);
    }
  }
  return out;
}

/** Parameter range [t0, t1] of the segment a–b inside the open rectangle r (null when it only touches or misses). */
export function segClipRect(a: Pt, b: Pt, r: Rect): [number, number] | null {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  let t0 = 0, t1 = 1;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q > 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (!clip(-dx, a[0] - r.x) || !clip(dx, r.x + r.w - a[0]) || !clip(-dy, a[1] - r.y) || !clip(dy, r.y + r.h - a[1])) return null;
  return t1 - t0 > 1e-9 ? [t0, t1] : null;
}
