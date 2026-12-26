/** Orthogonal pipe trees on a floor plan: every fixture joins the nearest point of the tree that starts at the shaft. */
import type { Point } from './plTypes';

export interface RouteTarget extends Point { id: string }
/** a is the shaft side. */
export interface RouteEdge { a: Point; b: Point; ids: string[] }

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const same = (p: Point, q: Point): boolean => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
const key = (p: Point): string => `${r3(p.x)},${r3(p.y)}`;

export function routeTree(rootIn: Point, guides: readonly Point[], targets: readonly RouteTarget[]): RouteEdge[] {
  const root = { x: r3(rootIn.x), y: r3(rootIn.y) };
  const segs: { a: Point; b: Point }[] = [];
  const add = (a: Point, b: Point): void => {
    if (!same(a, b)) segs.push({ a, b });
  };
  const nearest = (p: Point): { q: Point; d: number; flat: boolean | null } => {
    let best = { q: root, d: Math.abs(p.x - root.x) + Math.abs(p.y - root.y), flat: null as boolean | null };
    for (const s of segs) {
      const q = { x: Math.min(Math.max(p.x, Math.min(s.a.x, s.b.x)), Math.max(s.a.x, s.b.x)), y: Math.min(Math.max(p.y, Math.min(s.a.y, s.b.y)), Math.max(s.a.y, s.b.y)) };
      const d = Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
      if (d < best.d - 1e-9) best = { q, d, flat: s.a.y === s.b.y };
    }
    return best;
  };
  const join = (p: Point, from: { q: Point; flat: boolean | null }): void => {
    const { q } = from;
    const flat = from.flat ?? Math.abs(p.x - q.x) >= Math.abs(p.y - q.y);
    const c = flat ? { x: p.x, y: q.y } : { x: q.x, y: p.y };
    add(q, c);
    add(c, p);
  };
  // the guided main first, in the order nearest to the end reached
  let at: Point = root;
  const g = guides.map((p) => ({ x: r3(p.x), y: r3(p.y) }));
  while (g.length) {
    const i = g.reduce((m, p, j) => (Math.hypot(p.x - at.x, p.y - at.y) < Math.hypot(g[m].x - at.x, g[m].y - at.y) ? j : m), 0);
    const [p] = g.splice(i, 1);
    join(p, { q: at, flat: null });
    at = p;
  }
  const open = targets.map((t) => ({ id: t.id, x: r3(t.x), y: r3(t.y) }));
  const ends = new Map<string, Point>();
  while (open.length) {
    let bi = 0;
    let bn = nearest(open[0]);
    for (let i = 1; i < open.length; i++) {
      const n = nearest(open[i]);
      if (n.d < bn.d) [bi, bn] = [i, n];
    }
    const [t] = open.splice(bi, 1);
    join(t, bn);
    ends.set(t.id, t);
  }
  // graph: split at every point that lies on a segment
  const points = new Map<string, Point>([[key(root), root]]);
  for (const s of segs) for (const p of [s.a, s.b]) points.set(key(p), p);
  const next = new Map<string, Set<string>>();
  const link = (p: string, q: string): void => {
    if (p === q) return;
    (next.get(p) ?? next.set(p, new Set()).get(p)!).add(q);
    (next.get(q) ?? next.set(q, new Set()).get(q)!).add(p);
  };
  for (const s of segs) {
    const flat = s.a.y === s.b.y;
    const on = [...points.values()]
      .filter((p) => (flat ? Math.abs(p.y - s.a.y) < 1e-6 && p.x >= Math.min(s.a.x, s.b.x) - 1e-6 && p.x <= Math.max(s.a.x, s.b.x) + 1e-6 : Math.abs(p.x - s.a.x) < 1e-6 && p.y >= Math.min(s.a.y, s.b.y) - 1e-6 && p.y <= Math.max(s.a.y, s.b.y) + 1e-6))
      .sort((p, q) => (flat ? p.x - q.x : p.y - q.y));
    for (let i = 1; i < on.length; i++) link(key(on[i - 1]), key(on[i]));
  }
  const parent = new Map<string, string>([[key(root), '']]);
  const queue = [key(root)];
  for (let i = 0; i < queue.length; i++) for (const n of next.get(queue[i]) ?? []) {
    if (parent.has(n)) continue;
    parent.set(n, queue[i]);
    queue.push(n);
  }
  const load = new Map<string, string[]>();
  for (const [id, p] of ends) for (let k = key(p); parent.get(k); k = parent.get(k)!) load.set(k, [...(load.get(k) ?? []), id]);
  const edges = [...load].map(([k, ids]) => ({ a: points.get(parent.get(k)!)!, b: points.get(k)!, ids }));
  // straight pieces with the same load become one pipe
  for (let i = 0; i < edges.length; ) {
    const e = edges[i];
    const follow = edges.filter((q) => same(q.a, e.b));
    const f = follow[0];
    if (follow.length === 1 && f.ids.length === e.ids.length && ((e.a.x === e.b.x && f.a.x === f.b.x) || (e.a.y === e.b.y && f.a.y === f.b.y))) {
      e.b = f.b;
      edges.splice(edges.indexOf(f), 1);
      i = 0;
    } else i++;
  }
  return edges;
}

export const lengthOf = (e: { a: Point; b: Point }): number => Math.abs(e.a.x - e.b.x) + Math.abs(e.a.y - e.b.y);
/** Edges from the root to the farthest-loaded end, for the critical path. */
export function pathTo(edges: readonly RouteEdge[], id: string): RouteEdge[] {
  return edges.filter((e) => e.ids.includes(id));
}
