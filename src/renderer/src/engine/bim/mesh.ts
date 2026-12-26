/** Triangles and visible edges of the solids; views without hidden lines for the sheets and the clash report. */
import { type BimElement, type Part, type V2, type V3, boxOfElement } from './bimTypes';
import { cleanLoop, isConvex, triangulate } from './geom2';

export interface Mesh {
  v: V3[];
  /** Closed faces, counter-clockwise from outside. */
  faces: number[][];
}
const SIDES = 12;

export function partMesh(p: Part, sides = SIDES): Mesh {
  if (p.k === 'prism') {
    let pts = p.pts;
    let zb = p.zb;
    let zt = p.zt;
    const area = pts.reduce((a, q, i) => { const n = pts[(i + 1) % pts.length]; return a + q[0] * n[1] - n[0] * q[1]; }, 0);
    if (zb || zt) { if (area < 0) { pts = [...pts].reverse(); zb = zb && [...zb].reverse(); zt = zt && [...zt].reverse(); } } else pts = cleanLoop(pts);
    const n = pts.length;
    if (n < 3) return { v: [], faces: [] };
    const v: V3[] = [...pts.map((q, i): V3 => [q[0], q[1], zb?.[i] ?? p.z0]), ...pts.map((q, i): V3 => [q[0], q[1], zt?.[i] ?? p.z1])];
    const caps = isConvex(pts) && !zb && !zt ? [pts.map((_, i) => i)] : triangulate(pts as V2[]);
    return { v, faces: [...caps.map((c) => [...c].reverse()), ...caps.map((c) => c.map((i) => i + n)), ...pts.map((_, i) => [i, (i + 1) % n, ((i + 1) % n) + n, i + n])] };
  }
  const d: V3 = [p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]];
  const l = Math.hypot(...d) || 1;
  const w: V3 = [d[0] / l, d[1] / l, d[2] / l];
  const h: V3 = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const u0 = cross(h, w);
  const ul = Math.hypot(...u0);
  const u: V3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul];
  const t = cross(w, u);
  const ring = (c: V3, r: number): V3[] => Array.from({ length: sides }, (_, i) => { const a = (2 * Math.PI * i) / sides; return [0, 1, 2].map((k) => c[k] + r * (Math.cos(a) * u[k] + Math.sin(a) * t[k])) as V3; });
  const idx = Array.from({ length: sides }, (_, i) => i);
  return { v: [...ring(p.a, p.r), ...ring(p.b, p.r2 ?? p.r)], faces: [[...idx].reverse(), idx.map((i) => i + sides), ...idx.map((i) => [i, (i + 1) % sides, ((i + 1) % sides) + sides, i + sides])] };
}

export interface View { /** Direction the viewer looks, and up on the sheet, as unit vectors. */ right: V3; up: V3; back: V3 }
const D = Math.PI / 180;
/** Parallel view from an azimuth (degrees, 0 = from the south, counter-clockwise) and a height angle. 35.26 = isometric. */
export function viewFrom(azimuth: number, height: number): View {
  const [a, e] = [azimuth * D, height * D];
  const back: V3 = [Math.sin(a) * Math.cos(e), -Math.cos(a) * Math.cos(e), Math.sin(e)];
  const right: V3 = [Math.cos(a), Math.sin(a), 0];
  const up: V3 = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]];
  return { right, up, back };
}
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const project = (w: View, p: V3): V3 => [dot(p, w.right), dot(p, w.up), dot(p, w.back)];

export interface ViewLine { e: BimElement; pts: [V2, V2] }
export interface HiddenLineView { lines: ViewLine[]; faces: { e: BimElement; pts: V2[]; shade: number; depth: number }[]; box: [number, number, number, number] }

/** Part of a line inside a window, as fractions of its length. */
export function trimSpan(p: readonly number[], q: readonly number[], box: readonly number[]): [number, number] | null {
  let [a, b] = [0, 1];
  const [d, e] = [q[0] - p[0], q[1] - p[1]];
  for (const [m, r] of [[-d, p[0] - box[0]], [d, box[2] - p[0]], [-e, p[1] - box[1]], [e, box[3] - p[1]]]) {
    if (Math.abs(m) < 1e-12) { if (r < 0) return null; continue; }
    const t = r / m;
    if (m < 0) a = Math.max(a, t); else b = Math.min(b, t);
  }
  return a < b ? [a, b] : null;
}

/** Edges that can be seen: a depth image of all faces, then every sharp or outline edge is tested along its length. */
export function hiddenLineView(elements: readonly BimElement[], w: View, o: { pixels?: number; sides?: number; faces?: boolean; clip?: [number, number, number, number, number, number]; /** Only this window of the view. */ box?: HiddenLineView['box'] } = {}): HiddenLineView {
  type F = { v: V3[]; n: V3; e: BimElement };
  const all: { e: BimElement; edges: { a: V3; b: V3 }[] }[] = [];
  const front: F[] = [];
  let box: HiddenLineView['box'] = [Infinity, Infinity, -Infinity, -Infinity];
  // a part beside the window draws nothing and hides nothing; the margin covers the pixels around the edge
  const rim = o.box ? (Math.max(o.box[2] - o.box[0], o.box[3] - o.box[1]) / (o.pixels ?? 1600)) * 8 : 0;
  const beside = (q: readonly V3[]): boolean => !!o.box && (q.every((v) => v[0] < o.box![0] - rim) || q.every((v) => v[0] > o.box![2] + rim) || q.every((v) => v[1] < o.box![1] - rim) || q.every((v) => v[1] > o.box![3] + rim));
  for (const e of elements) {
    if (o.clip) { const b = boxOfElement(e); if ([0, 1, 2].some((k) => b[k] > o.clip![k + 3] || b[k + 3] < o.clip![k])) continue; }
    const edges: { a: V3; b: V3 }[] = [];
    for (const p of e.parts) {
      const m = partMesh(p, o.sides ?? SIDES);
      const q = m.v.map((v) => project(w, v));
      if (beside(q)) continue;
      const seen = new Map<string, { a: number; b: number; n: V3 }>();
      for (const f of m.faces) {
        let n: V3 = [0, 0, 0];
        for (let i = 0; i < f.length; i++) { const [a, b] = [m.v[f[i]], m.v[f[(i + 1) % f.length]]]; n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])]; }
        const l = Math.hypot(...n);
        if (l < 1e-12) continue;
        n = [n[0] / l, n[1] / l, n[2] / l];
        const facing = dot(n, w.back) > 1e-6;
        if (facing) front.push({ v: f.map((i) => q[i]), n, e });
        for (let i = 0; i < f.length; i++) {
          const [a, b] = [f[i], f[(i + 1) % f.length]];
          const key = a < b ? `${a},${b}` : `${b},${a}`;
          const old = seen.get(key);
          if (!old) { seen.set(key, { a, b, n }); continue; }
          const o1 = dot(old.n, w.back) > 1e-6;
          // outline of the solid, or a sharp edge on its visible side
          if (o1 !== facing || ((o1 || facing) && dot(old.n, n) < 0.8)) edges.push({ a: q[a], b: q[b] });
        }
      }
    }
    if (!o.box) for (const x of edges) for (const v of [x.a, x.b]) { box[0] = Math.min(box[0], v[0]); box[1] = Math.min(box[1], v[1]); box[2] = Math.max(box[2], v[0]); box[3] = Math.max(box[3], v[1]); }
    all.push({ e, edges });
  }
  if (o.box) {
    box = o.box;
    for (const q of all) q.edges = q.edges.flatMap(({ a, b }) => {
      const t = trimSpan(a, b, box);
      const at = (k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
      return t ? [{ a: at(t[0]), b: at(t[1]) }] : [];
    });
  }
  if (!(box[0] < box[2])) return { lines: [], faces: [], box: [0, 0, 1, 1] };
  const N = o.pixels ?? 1600;
  const px = Math.max(box[2] - box[0], box[3] - box[1]) / N || 1;
  const [W, H] = [Math.ceil((box[2] - box[0]) / px) + 3, Math.ceil((box[3] - box[1]) / px) + 3];
  const z = new Float32Array(W * H).fill(-1e9);
  const X = (v: number): number => (v - box[0]) / px + 1;
  const Y = (v: number): number => (v - box[1]) / px + 1;
  for (const f of front) for (let i = 1; i + 1 < f.v.length; i++) {
    const [a, b, c] = [f.v[0], f.v[i], f.v[i + 1]];
    const [x0, y0, x1, y1, x2, y2] = [X(a[0]), Y(a[1]), X(b[0]), Y(b[1]), X(c[0]), Y(c[1])];
    const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (Math.abs(den) < 1e-9) continue;
    const [ya, yb] = [Math.max(0, Math.ceil(Math.min(y0, y1, y2))), Math.min(H - 1, Math.floor(Math.max(y0, y1, y2)))];
    const [xa, xb] = [Math.max(0, Math.ceil(Math.min(x0, x1, x2))), Math.min(W - 1, Math.floor(Math.max(x0, x1, x2)))];
    if (xa > xb) continue;
    const [ds, dt] = [(y1 - y2) / den, (y2 - y0) / den];
    for (let y = ya; y <= yb; y++) {
      // the part of the row inside the triangle, one pixel wider: a long thin face fills little of its box
      let [lo, hi] = [xa, xb];
      const s0 = ((y1 - y2) * (xa - x2) + (x2 - x1) * (y - y2)) / den;
      const t0 = ((y2 - y0) * (xa - x2) + (x0 - x2) * (y - y2)) / den;
      for (let k = 0; k < 3; k++) {
        const v = k === 0 ? s0 : k === 1 ? t0 : 1 - s0 - t0;
        const m = k === 0 ? ds : k === 1 ? dt : -ds - dt;
        if (Math.abs(m) < 1e-9) continue;
        const at = xa + (-1e-6 - v) / m;
        if (m > 0) { if (at - 1 > lo) lo = Math.floor(at) - 1; } else if (at + 1 < hi) hi = Math.ceil(at) + 1;
      }
      if (lo < xa) lo = xa;
      if (hi > xb) hi = xb;
      for (let x = lo; x <= hi; x++) {
        const s = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / den;
        const t = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / den;
        if (s < -1e-6 || t < -1e-6 || s + t > 1 + 1e-6) continue;
        const d = s * a[2] + t * b[2] + (1 - s - t) * c[2];
        if (d > z[y * W + x]) z[y * W + x] = d;
      }
    }
  }
  const lines: ViewLine[] = [];
  const free = (x: number, y: number, d: number): boolean => {
    // seen when any pixel around is not nearer: edges lie on the border of their own faces
    const [u, v] = [Math.round(X(x)), Math.round(Y(y))];
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const k = (v + j) * W + u + i; if (u + i < 0 || v + j < 0 || u + i >= W || v + j >= H || z[k] <= d + px * 1.5) return true; }
    return false;
  };
  for (const { e, edges } of all) for (const { a, b } of edges) {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < px * 0.5) continue;
    const n = Math.max(2, Math.ceil(l / px / 2));
    const at = (t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    let from: number | null = null;
    for (let i = 0; i <= n; i++) {
      const p = at(Math.min(1, (i + 0.5) / n));
      const ok = i < n && free(p[0], p[1], p[2]);
      if (ok && from === null) from = i / n;
      if (!ok && from !== null) { const [p1, q1] = [at(from), at(i / n)]; if ((i / n - from) * l > px * 1.5) lines.push({ e, pts: [[p1[0], p1[1]], [q1[0], q1[1]]] }); from = null; }
    }
  }
  const light: V3 = [0.4, -0.5, 0.77];
  const faces = o.faces ? front.map((f) => ({ e: f.e, pts: f.v.map((v): V2 => [v[0], v[1]]), shade: 0.55 + 0.45 * Math.max(0, dot(f.n, light)), depth: f.v.reduce((m, v) => m + v[2], 0) / f.v.length })).sort((p, q) => p.depth - q.depth) : [];
  return { lines, faces, box };
}
