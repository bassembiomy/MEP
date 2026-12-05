/**
 * Level drawing geometry: $INSUNITS → metres, two-point calibration, polygon area / bounds /
 * containment / overlap, and DXF label lookup. Polygons are flat [x0, y0, x1, y1, …] in drawing units.
 */
import type { DxfEntity } from '../../../store/projectStore';

type Pt = { x: number; y: number };

export function insUnitsToMetres(code: number | null): { metresPerUnit: number; scaleSource: 'insunits' | 'assumed' } {
  switch (code) {
    case 1:
      return { metresPerUnit: 0.0254, scaleSource: 'insunits' };
    case 2:
      return { metresPerUnit: 0.3048, scaleSource: 'insunits' };
    case 4:
      return { metresPerUnit: 0.001, scaleSource: 'insunits' };
    case 5:
      return { metresPerUnit: 0.01, scaleSource: 'insunits' };
    case 6:
      return { metresPerUnit: 1, scaleSource: 'insunits' };
    default:
      return { metresPerUnit: 0.001, scaleSource: 'assumed' };
  }
}

export function calibrationMetresPerUnit(a: Pt, b: Pt, realLengthM: number): number {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(d > 0)) throw new Error('Calibration line has zero length.');
  if (!(realLengthM > 0)) throw new Error('Real length must be greater than zero.');
  return realLengthM / d;
}

export function polygonArea(poly: number[]): number {
  let sum = 0;
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    sum += poly[2 * i] * poly[2 * j + 1] - poly[2 * j] * poly[2 * i + 1];
  }
  return Math.abs(sum) / 2;
}

export function polygonAreaM2(poly: number[], metresPerUnit: number): number {
  return polygonArea(poly) * metresPerUnit * metresPerUnit;
}

export function polygonBounds(poly: number[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < poly.length; i += 2) {
    if (poly[i] < minX) minX = poly[i];
    if (poly[i] > maxX) maxX = poly[i];
    if (poly[i + 1] < minY) minY = poly[i + 1];
    if (poly[i + 1] > maxY) maxY = poly[i + 1];
  }
  return { minX, minY, maxX, maxY };
}

/** Ray casting (boundary points are not specially handled). */
export function pointInPolygon(x: number, y: number, poly: number[]): boolean {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[2 * i];
    const yi = poly[2 * i + 1];
    const xj = poly[2 * j];
    const yj = poly[2 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function onSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number, eps: number): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(px - ax, py - ay) <= eps;
  const dist = Math.abs(dx * (py - ay) - dy * (px - ax)) / len;
  if (dist > eps) return false;
  const t = ((px - ax) * dx + (py - ay) * dy) / (len * len);
  return t >= -eps / len && t <= 1 + eps / len;
}

function onBoundary(px: number, py: number, poly: number[], eps: number): boolean {
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (onSegment(px, py, poly[2 * i], poly[2 * i + 1], poly[2 * j], poly[2 * j + 1], eps)) return true;
  }
  return false;
}

function strictlyInside(px: number, py: number, poly: number[], eps: number): boolean {
  return pointInPolygon(px, py, poly) && !onBoundary(px, py, poly, eps);
}

/** True when the segments cross at a point strictly inside both (non-collinear, no endpoint touching). */
function properCross(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
  eps: number
): boolean {
  const r1x = bx - ax;
  const r1y = by - ay;
  const r2x = dx - cx;
  const r2y = dy - cy;
  const denom = r1x * r2y - r1y * r2x;
  const scale = Math.hypot(r1x, r1y) * Math.hypot(r2x, r2y);
  if (Math.abs(denom) <= 1e-12 * scale) return false; // parallel / collinear
  const t = ((cx - ax) * r2y - (cy - ay) * r2x) / denom;
  const u = ((cx - ax) * r1y - (cy - ay) * r1x) / denom;
  const te = eps / (Math.hypot(r1x, r1y) || 1);
  const ue = eps / (Math.hypot(r2x, r2y) || 1);
  return t > te && t < 1 - te && u > ue && u < 1 - ue;
}

/** Interior overlap only: shared edges and touching corners are not overlaps. */
export function polygonsOverlap(a: number[], b: number[]): boolean {
  if (a.length < 6 || b.length < 6) return false;
  const ba = polygonBounds(a);
  const bb = polygonBounds(b);
  const size = Math.max(ba.maxX - ba.minX, ba.maxY - ba.minY, bb.maxX - bb.minX, bb.maxY - bb.minY, 1e-12);
  const eps = 1e-9 * size;
  if (ba.maxX <= bb.minX + eps || bb.maxX <= ba.minX + eps || ba.maxY <= bb.minY + eps || bb.maxY <= ba.minY + eps) {
    return false;
  }
  const na = a.length / 2;
  const nb = b.length / 2;

  // (a) proper edge crossing
  for (let i = 0; i < na; i++) {
    const i2 = (i + 1) % na;
    for (let j = 0; j < nb; j++) {
      const j2 = (j + 1) % nb;
      if (properCross(a[2 * i], a[2 * i + 1], a[2 * i2], a[2 * i2 + 1], b[2 * j], b[2 * j + 1], b[2 * j2], b[2 * j2 + 1], eps)) {
        return true;
      }
    }
  }
  // (b) vertex strictly inside the other
  for (let i = 0; i < na; i++) if (strictlyInside(a[2 * i], a[2 * i + 1], b, eps)) return true;
  for (let j = 0; j < nb; j++) if (strictlyInside(b[2 * j], b[2 * j + 1], a, eps)) return true;
  // (c) edge midpoints strictly inside the other
  for (let i = 0; i < na; i++) {
    const i2 = (i + 1) % na;
    if (strictlyInside((a[2 * i] + a[2 * i2]) / 2, (a[2 * i + 1] + a[2 * i2 + 1]) / 2, b, eps)) return true;
  }
  for (let j = 0; j < nb; j++) {
    const j2 = (j + 1) % nb;
    if (strictlyInside((b[2 * j] + b[2 * j2]) / 2, (b[2 * j + 1] + b[2 * j2 + 1]) / 2, a, eps)) return true;
  }
  // (d) identical as vertex sets
  if (na === nb) {
    const key = (p: number[]) =>
      Array.from({ length: p.length / 2 }, (_, k) => `${Math.round(p[2 * k] / eps)},${Math.round(p[2 * k + 1] / eps)}`).sort().join('|');
    if (key(a) === key(b)) return true;
  }
  return false;
}

/** Strip MTEXT formatting codes and collapse whitespace. */
export function cleanDxfText(s: string): string {
  return s
    .replace(/\\[Pp]/g, ' ')
    .replace(/\\[fFcCHhWwQqTtAa][^;]*;/g, '')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\([\\{}])/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** First TEXT/MTEXT entity positioned inside the polygon, cleaned; null when none. */
export function findLabelInside(poly: number[], entities: DxfEntity[]): string | null {
  for (const e of entities) {
    if ((e.type !== 'TEXT' && e.type !== 'MTEXT') || typeof e.x !== 'number' || typeof e.y !== 'number' || !e.text) continue;
    if (pointInPolygon(e.x, e.y, poly)) {
      const label = cleanDxfText(e.text);
      if (label) return label;
    }
  }
  return null;
}
