/** Pipe trees on the plan round everything that is in the way: the shortest way with few bends from a riser to each unit. */
import { type BimElement, type Part, type V2, type V3, boundsOf } from './bimTypes';
import { pointIn } from './geom2';

const STEP = 0.1;
/** Length one bend is worth, m. */
const BEND = 0.6;
/** Fall over which one map of the obstacles is used, m. */
const LAYER = 0.02;
const DIRS: V2[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];

/** A place where a unit may be joined, best first by `cost`. */
export interface Target { at: V2; cost: number }
export interface Branch { /** Turn in which it joined the tree. */ order: number; /** Points from the tree to the target, with the height of each. */ points: V3[]; target: Target }

export const inside = ([x, y]: V2, o: readonly V2[]): boolean => o.reduce((a, [px, py], i) => { const [qx, qy] = o[(i + 1) % o.length]; return py > y !== qy > y && x < px + ((y - py) * (qx - px)) / (qy - py) ? !a : a; }, false);

/** Marks the squares that a pipe of radius `r` at height `z` may not use because of this part. */
function mark(part: Part, z: number, r: number, each: (x0: number, y0: number, x1: number, y1: number, hit: (x: number, y: number) => boolean) => void): void {
  if (part.k === 'prism') {
    if (part.z0 - r >= z || part.z1 + r <= z) return;
    const xs = part.pts.map((p) => p[0]);
    const ys = part.pts.map((p) => p[1]);
    each(Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r, (x, y) => inside([x, y], part.pts) || pointIn([x, y], part.pts, 0).d < r);
    return;
  }
  const R = Math.max(part.r, (part as { r2?: number }).r2 ?? 0) + r;
  let [a, b] = [part.a, part.b];
  if (Math.max(a[2], b[2]) + R <= z || Math.min(a[2], b[2]) - R >= z) return;
  const dz = b[2] - a[2];
  if (Math.abs(dz) > 0.001) {
    // only the piece near this height
    const [t0, t1] = [(z - R - a[2]) / dz, (z + R - a[2]) / dz].sort((p, q) => p - q);
    const on = (t: number): V3 => { const k = Math.min(1, Math.max(0, t)); return [part.a[0] + (part.b[0] - part.a[0]) * k, part.a[1] + (part.b[1] - part.a[1]) * k, part.a[2] + dz * k]; };
    [a, b] = [on(t0), on(t1)];
  }
  const near = Math.abs(dz) > 0.001 ? 0 : Math.abs(a[2] - z);
  const reach = Math.sqrt(Math.max(0, R * R - near * near));
  const [ux, uy] = [b[0] - a[0], b[1] - a[1]];
  const l2 = ux * ux + uy * uy;
  each(Math.min(a[0], b[0]) - reach, Math.min(a[1], b[1]) - reach, Math.max(a[0], b[0]) + reach, Math.max(a[1], b[1]) + reach, (x, y) => {
    const t = l2 ? Math.min(1, Math.max(0, ((x - a[0]) * ux + (y - a[1]) * uy) / l2)) : 0;
    return Math.hypot(x - a[0] - ux * t, y - a[1] - uy * t) < reach;
  });
}

/** A map of the free squares of a level, for pipes of one size. */
export class RouteMap {
  private readonly layers = new Map<number, Uint8Array>();
  private readonly nx: number;
  private readonly ny: number;
  private readonly parts: { part: Part; z0: number; z1: number; ins: number }[];
  constructor(others: readonly BimElement[], private readonly root: V2, private readonly box: { x0: number; y0: number; x1: number; y1: number }, private readonly radius: number) {
    // the squares are centred on the riser, so that the first pipe leaves it straight
    this.box = { ...box, x0: root[0] - Math.ceil((root[0] - box.x0) / STEP) * STEP, y0: root[1] - Math.ceil((root[1] - box.y0) / STEP) * STEP };
    this.nx = Math.ceil((box.x1 - this.box.x0) / STEP) + 1;
    this.ny = Math.ceil((box.y1 - this.box.y0) / STEP) + 1;
    // pipes go through walls in sleeves
    this.parts = others.filter((e) => e.cat !== 'wall').flatMap((e) => e.parts.map((part) => { const b = boundsOf([part]); const ins = e.ins ?? 0; return { part, ins, z0: b[2] - ins, z1: b[5] + ins }; }));
  }
  private layer(z: number): Uint8Array {
    const k = Math.floor(z / LAYER);
    const old = this.layers.get(k);
    if (old) return old;
    const map = new Uint8Array(this.nx * this.ny);
    const mid = (k + 0.5) * LAYER;
    const r = this.radius + LAYER / 2;
    for (const q of this.parts) if (q.z0 - r < mid && q.z1 + r > mid) mark(q.part, mid, r + q.ins, (x0, y0, x1, y1, hit) => {
      const [i0, i1] = [Math.max(0, Math.ceil((x0 - this.box.x0) / STEP)), Math.min(this.nx - 1, Math.floor((x1 - this.box.x0) / STEP))];
      const [j0, j1] = [Math.max(0, Math.ceil((y0 - this.box.y0) / STEP)), Math.min(this.ny - 1, Math.floor((y1 - this.box.y0) / STEP))];
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (!map[j * this.nx + i] && hit(this.box.x0 + i * STEP, this.box.y0 + j * STEP)) map[j * this.nx + i] = 1;
    });
    this.layers.set(k, map);
    return map;
  }
  private cell([x, y]: V2): number {
    const [i, j] = [Math.round((x - this.box.x0) / STEP), Math.round((y - this.box.y0) / STEP)];
    return i < 0 || j < 0 || i >= this.nx || j >= this.ny ? -1 : j * this.nx + i;
  }
  at(c: number): V2 { return [this.box.x0 + (c % this.nx) * STEP, this.box.y0 + Math.floor(c / this.nx) * STEP]; }
  /** Centre of the square of a point. */
  snap(p: V2): V2 | null { const c = this.cell(p); return c < 0 ? null : this.at(c); }

  /**
   * A tree from the riser at height `z`, rising by `fall` per metre. Every unit has its list of places; `fits` says whether the
   * end pieces from the pipe at that place into the unit are free. Null when a unit cannot be reached.
   */
  tree(z: number, fall: number, units: readonly Target[][], fits: (unit: number, p: V3) => boolean, budget = 40): Branch[] | null {
    const start = this.cell(this.root);
    if (start < 0 || this.layer(z)[start]) return null;
    const run = new Map<number, number>([[start, 0]]);
    const out: (Branch | null)[] = units.map(() => null);
    const left = new Set(units.keys());
    const tried = units.map(() => new Set<number>());
    let order = 0;
    let tests = budget * units.length;
    while (left.size) {
      const goals = new Map<number, { unit: number; target: Target }[]>();
      for (const u of left) for (const target of units[u]) { const c = this.cell(target.at); if (c >= 0 && !tried[u].has(c)) goals.set(c, [...(goals.get(c) ?? []), { unit: u, target }]); }
      const found = this.nearest(z, fall, run, goals, (u, c, h) => {
        tried[u].add(c);
        return tests-- > 0 && fits(u, [...this.at(c), h]);
      });
      if (!found) return null;
      const cells = found.path;
      // the squares of the new branch join the tree
      let s = run.get(cells[0])!;
      const points: V3[] = [];
      cells.forEach((c, i) => {
        if (i) { s += STEP; run.set(c, s); }
        const p: V3 = [...this.at(c), z + s * fall];
        const [a, b] = [points[points.length - 2], points[points.length - 1]];
        if (a && b && Math.abs((b[0] - a[0]) * (p[1] - b[1]) - (b[1] - a[1]) * (p[0] - b[0])) < 1e-9) points[points.length - 1] = p; else points.push(p);
      });
      out[found.unit] = { order: order++, points, target: found.target };
      left.delete(found.unit);
    }
    return out as Branch[];
  }

  private nearest(z: number, fall: number, tree: ReadonlyMap<number, number>, goals: ReadonlyMap<number, { unit: number; target: Target }[]>, fits: (unit: number, cell: number, h: number) => boolean): { path: number[]; unit: number; target: Target } | null {
    const N = this.nx * this.ny;
    const cost = new Float32Array(N * 4).fill(Infinity);
    const from = new Int32Array(N * 4).fill(-1);
    const length = new Float32Array(N * 4);
    // buckets of equal cost: a queue without a heap
    const buckets: number[][] = [];
    const push = (s: number, c: number): void => { const k = Math.round(c / STEP); (buckets[k] ??= []).push(s); };
    for (const [c, s] of tree) for (let d = 0; d < 4; d++) { cost[c * 4 + d] = 0; length[c * 4 + d] = s; push(c * 4 + d, 0); }
    // a goal ends the search once its own cost is reached
    const ends: { s: number; unit: number; target: Target }[][] = [];
    for (let k = 0; k < Math.max(buckets.length, ends.length); k++) {
      for (const e of ends[k] ?? []) {
        const c = e.s >> 2;
        if (!fits(e.unit, c, z + length[e.s] * fall)) continue;
        const path: number[] = [];
        for (let s = e.s; s >= 0; s = from[s]) if (path[0] !== s >> 2) path.unshift(s >> 2);
        return { path, unit: e.unit, target: e.target };
      }
      const list = buckets[k] ?? [];
      for (let q = 0; q < list.length; q++) {
        const s = list[q];
        if (Math.round(cost[s] / STEP) !== k) continue;
        const [c, d] = [s >> 2, s & 3];
        for (const g of goals.get(c) ?? []) { const e = Math.max(k + 1, Math.round((cost[s] + g.target.cost) / STEP)); (ends[e] ??= []).push({ s, ...g }); }
        const map = this.layer(z + length[s] * fall);
        const [i, j] = [c % this.nx, Math.floor(c / this.nx)];
        for (let t = 0; t < 4; t++) {
          if (t === (d + 2) % 4 && cost[s] > 0) continue;
          const [a, b] = [i + DIRS[t][0], j + DIRS[t][1]];
          if (a < 0 || b < 0 || a >= this.nx || b >= this.ny) continue;
          const n = b * this.nx + a;
          if (map[n] || tree.has(n)) continue;
          const v = cost[s] + STEP + (t !== d && cost[s] > 0 ? BEND : 0);
          if (v < cost[n * 4 + t] - 1e-6) { cost[n * 4 + t] = v; from[n * 4 + t] = s; length[n * 4 + t] = length[s] + STEP; push(n * 4 + t, v); }
        }
      }
    }
    return null;
  }
}

export interface TreePipe { a: V3; b: V3; /** Units it serves. */ units: number[] }
/** The straight pipes of a tree, cut at every branch. */
export function treePipes(tree: readonly Branch[]): TreePipe[] {
  const near = (a: V3, b: V3): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;
  /** Way along a branch to a point of it, or -1. */
  const along = (q: Branch, p: V3): number => {
    let s = 0;
    for (let i = 1; i < q.points.length; i++) {
      const [a, b] = [q.points[i - 1], q.points[i]];
      const [da, db, l] = [Math.hypot(p[0] - a[0], p[1] - a[1]), Math.hypot(p[0] - b[0], p[1] - b[1]), Math.hypot(b[0] - a[0], b[1] - a[1])];
      if (da + db < l + 0.001) return s + da;
      s += l;
    }
    return q.points.length === 1 && near(q.points[0], p) ? 0 : -1;
  };
  const list = tree.map((q, unit) => ({ q, unit })).sort((a, b) => a.q.order - b.q.order);
  const root = list[0]?.q.points[0];
  const kids = list.map(() => [] as { s: number; k: number }[]);
  list.forEach(({ q }, k) => {
    if (near(q.points[0], root)) return;
    const on = list.slice(0, k).findIndex((o) => along(o.q, q.points[0]) > 0.001);
    if (on >= 0) kids[on].push({ s: along(list[on].q, q.points[0]), k });
  });
  const served = (k: number): number[] => [list[k].unit, ...kids[k].flatMap((c) => served(c.k))];
  return list.flatMap(({ q, unit }, k) => {
    const out: TreePipe[] = [];
    let s = 0;
    for (let i = 1; i < q.points.length; i++) {
      const [a, b] = [q.points[i - 1], q.points[i]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const cuts = [...new Set([0, ...kids[k].map((c) => Math.round((c.s - s) * 1000) / 1000).filter((v) => v > 0.001 && v < l - 0.001), l])].sort((x, y) => x - y);
      const on = (t: number): V3 => [a[0] + ((b[0] - a[0]) * t) / l, a[1] + ((b[1] - a[1]) * t) / l, a[2] + ((b[2] - a[2]) * t) / l];
      for (let c = 1; c < cuts.length; c++) out.push({ a: on(cuts[c - 1]), b: on(cuts[c]), units: [unit, ...kids[k].filter((e) => e.s >= s + cuts[c] - 0.002).flatMap((e) => served(e.k))] });
      s += l;
    }
    return out;
  });
}

/** Places round a unit and under it where a pipe can turn into it, nearest to its connection first. */
export function unitTargets(outline: readonly V2[], port: V2, clear: number): Target[] {
  const [xs, ys] = [outline.map((p) => p[0]), outline.map((p) => p[1])];
  const m = clear + 0.35;
  const out: Target[] = [];
  for (let x = Math.min(...xs) - m; x <= Math.max(...xs) + m; x += STEP) for (let y = Math.min(...ys) - m; y <= Math.max(...ys) + m; y += STEP) {
    const { d, at } = pointIn([x, y], outline, 0);
    const within = inside([x, y], outline);
    if (within ? d > 0.04 : d > clear && d < m && outline.every((v) => Math.hypot(v[0] - at[0], v[1] - at[1]) > 0.04)) out.push({ at: [x, y], cost: Math.hypot(x - port[0], y - port[1]) * 0.5 });
  }
  return out;
}

export interface EndPieces { up: [V3, V3] | null; into: [V3, V3] | null }
/** The ways from a pipe at p into a unit whose connection is at height `port`: straight in, or up or down beside or inside its outline. */
export function endPieces(p: V3, body: Extract<Part, { k: 'prism' }>, port: number): EndPieces[] {
  const [x, y, h] = p;
  if (inside([x, y], body.pts)) return [{ up: [[x, y, port], p], into: null }];
  const { at } = pointIn([x, y], body.pts, 0.03);
  const level: EndPieces = { up: null, into: [[...at, h], p] };
  const drop: EndPieces = { up: [[x, y, port], p], into: [[...at, port], [x, y, port]] };
  return Math.abs(h - port) <= 0.03 ? [level] : h > body.z0 + 0.02 && h < body.z1 - 0.02 ? [level, drop] : [drop];
}
