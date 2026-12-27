/**
 * Distances that set out the sprinklers of a room: head to head and end head to wall, along and across the lines
 * (working plan content of NFPA 13-2019 §27.1.3; limits of §10.2.5). Lines with the same pattern are listed once.
 */
import type { SprinklerHead } from './floorTypes';
import { roomFrame } from './sprinklerLayout';

type P = [number, number];

export interface SpacingChain {
  /** Wall, heads in order, wall: drawing units. */
  points: P[];
  /** Same pattern found on other lines, best place first; each has the same number of points. */
  alternatives: P[][];
}

export interface RoomSpacing {
  along: SpacingChain[];
  across: SpacingChain[];
  /** Largest head to head distance along (S) and across (L) the lines, m; twice the wall distance when larger. */
  s: number;
  l: number;
}

/** First hit of the ray from p along unit d with the room outline: distance in drawing units. */
function toWall(p: P, d: P, poly: number[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i += 2) {
    const ax = poly[i];
    const ay = poly[i + 1];
    const ex = poly[(i + 2) % poly.length] - ax;
    const ey = poly[(i + 3) % poly.length] - ay;
    const det = d[0] * ey - d[1] * ex;
    if (Math.abs(det) < 1e-9) continue;
    const t = ((ax - p[0]) * ey - (ay - p[1]) * ex) / det;
    const k = ((ax - p[0]) * d[1] - (ay - p[1]) * d[0]) / det;
    if (t > 0 && k >= -1e-9 && k <= 1 + 1e-9) best = Math.min(best, t);
  }
  return best;
}

export function roomSpacing(polygon: number[], heads: readonly SprinklerHead[], metresPerUnit: number): RoomSpacing {
  const angle = roomFrame(polygon, metresPerUnit).angleRad;
  const tol = 0.05 / metresPerUnit;
  const run = (d: P): { chains: SpacingChain[]; max: number } => {
    const n: P = [-d[1], d[0]];
    const rows: { v: number; heads: P[] }[] = [];
    for (const h of heads) {
      const v = h.x * n[0] + h.y * n[1];
      const row = rows.find((r) => Math.abs(r.v - v) < tol);
      if (row) row.heads.push([h.x, h.y]);
      else rows.push({ v, heads: [[h.x, h.y]] });
    }
    const u = (p: P): number => p[0] * d[0] + p[1] * d[1];
    const patterns = new Map<string, P[][]>();
    let max = 0;
    for (const r of rows) {
      r.heads.sort((p, q) => u(p) - u(q));
      const first = r.heads[0];
      const last = r.heads[r.heads.length - 1];
      const w0 = toWall(first, [-d[0], -d[1]], polygon);
      const w1 = toWall(last, d, polygon);
      if (!Number.isFinite(w0) || !Number.isFinite(w1)) continue; // head outside the room: reported by the layout check
      max = Math.max(max, 2 * w0, 2 * w1);
      for (let i = 1; i < r.heads.length; i++) max = Math.max(max, u(r.heads[i]) - u(r.heads[i - 1]));
      const pts: P[] = [[first[0] - d[0] * w0, first[1] - d[1] * w0], ...r.heads, [last[0] + d[0] * w1, last[1] + d[1] * w1]];
      const key = pts.map((p) => Math.round(u(p) / tol)).join();
      patterns.set(key, [...(patterns.get(key) ?? []), pts]);
    }
    const chains = [...patterns.values()].map((q) => ({ points: q[0], alternatives: q.slice(1) })).sort((p, q) => q.points.length - p.points.length);
    return { chains, max: max * metresPerUnit };
  };
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const a = run([c, s]);
  const b = run([-s, c]);
  return { along: a.chains, across: b.chains, s: a.max, l: b.max };
}
