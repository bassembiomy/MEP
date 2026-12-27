/** Plan geometry helpers: convex pieces of outlines, overlap tests, distances. */
import type { V2 } from './bimTypes';

export const areaOf = (p: readonly V2[]): number => p.reduce((a, q, i) => { const n = p[(i + 1) % p.length]; return a + q[0] * n[1] - n[0] * q[1]; }, 0) / 2;

export function cleanLoop(pts: readonly V2[]): V2[] {
  const out: V2[] = [];
  for (const p of pts) if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-5) out.push(p);
  while (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-5) out.pop();
  return areaOf(out) < 0 ? out.reverse() : out;
}
const cross = (a: V2, b: V2, c: V2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export const isConvex = (p: readonly V2[]): boolean => p.every((_, i) => cross(p[i], p[(i + 1) % p.length], p[(i + 2) % p.length]) > -1e-9);

/** Nearest point of an outline to p, moved `into` metres inside. */
export function pointIn(p: V2, o: readonly V2[], into: number): { at: V2; d: number } {
  const c: V2 = [o.reduce((a, v) => a + v[0], 0) / o.length, o.reduce((a, v) => a + v[1], 0) / o.length];
  let best = { at: p, d: Infinity };
  o.forEach((v, i) => {
    const w = o[(i + 1) % o.length];
    const l2 = (w[0] - v[0]) ** 2 + (w[1] - v[1]) ** 2;
    const s = l2 < 1e-9 ? 0 : Math.min(1, Math.max(0, ((p[0] - v[0]) * (w[0] - v[0]) + (p[1] - v[1]) * (w[1] - v[1])) / l2));
    const e: V2 = [v[0] + (w[0] - v[0]) * s, v[1] + (w[1] - v[1]) * s];
    const d = Math.hypot(e[0] - p[0], e[1] - p[1]);
    if (d >= best.d) return;
    const m = Math.hypot(c[0] - e[0], c[1] - e[1]) || 1;
    best = { d, at: [e[0] + ((c[0] - e[0]) * Math.min(into, m)) / m, e[1] + ((c[1] - e[1]) * Math.min(into, m)) / m] };
  });
  return best;
}

/** Triangle indexes of a simple counter-clockwise outline (ear clipping). */
export function triangulate(p: readonly V2[]): [number, number, number][] {
  const idx = p.map((_, i) => i);
  const out: [number, number, number][] = [];
  let guard = p.length * p.length;
  while (idx.length > 3 && guard-- > 0) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const [a, b, c] = [idx[(i + idx.length - 1) % idx.length], idx[i], idx[(i + 1) % idx.length]];
      if (cross(p[a], p[b], p[c]) <= 1e-12) continue;
      if (idx.some((k) => k !== a && k !== b && k !== c && cross(p[a], p[b], p[k]) > 1e-12 && cross(p[b], p[c], p[k]) > 1e-12 && cross(p[c], p[a], p[k]) > 1e-12)) continue;
      out.push([a, b, c]);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) idx.splice(0, 1);
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}
export const convexPieces = (pts: readonly V2[]): V2[][] => {
  const p = cleanLoop(pts);
  if (p.length < 3) return [];
  return isConvex(p) ? [p] : triangulate(p).map((t) => t.map((i) => p[i]));
};

/** Depth to which two convex outlines overlap (positive), or minus their gap along the best axis. */
export function overlap2(a: readonly V2[], b: readonly V2[]): number {
  let best = Infinity;
  for (const poly of [a, b]) for (let i = 0; i < poly.length; i++) {
    const [p, q] = [poly[i], poly[(i + 1) % poly.length]];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < 1e-9) continue;
    const [nx, ny] = [(q[1] - p[1]) / l, -(q[0] - p[0]) / l];
    let [a0, a1, b0, b1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const v of a) { const d = v[0] * nx + v[1] * ny; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
    for (const v of b) { const d = v[0] * nx + v[1] * ny; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
    best = Math.min(best, Math.min(a1 - b0, b1 - a0));
  }
  return best;
}
export function segDist(p: V2, a: V2, b: V2): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const l = dx * dx + dy * dy;
  const t = l ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
export function inside(p: V2, poly: readonly V2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [a, b] = [poly[i], poly[j]];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
/** 0 inside, else the distance to the outline. */
export const polyDist = (p: V2, poly: readonly V2[]): number => (inside(p, poly) ? 0 : poly.reduce((m, q, i) => Math.min(m, segDist(p, q, poly[(i + 1) % poly.length])), Infinity));
/** Place along p-q (0..1) where it crosses a-b. */
export function crossAt(p: V2, q: V2, a: V2, b: V2): number | null {
  const [rx, ry, sx, sy] = [q[0] - p[0], q[1] - p[1], b[0] - a[0], b[1] - a[1]];
  const d = rx * sy - ry * sx;
  if (Math.abs(d) < 1e-12) return null;
  const t = ((a[0] - p[0]) * sy - (a[1] - p[1]) * sx) / d;
  const u = ((a[0] - p[0]) * ry - (a[1] - p[1]) * rx) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}
