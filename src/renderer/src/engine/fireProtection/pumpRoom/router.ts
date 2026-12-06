/**
 * Orthogonal A* router on a 50 mm grid for the pump room (sub-project 9). The grid lines are the multiples of 50 mm plus
 * the coordinates of every anchor, obstacle edge, outline corner and existing pipe corner, so off-grid anchors and
 * obstacle boundaries are exact. Costs: 1 per metre, 1.5 per bend, 3 per crossing of a pipe already placed (pipes run
 * at two elevations), 50 per node run along an existing pipe. Deterministic: ties break on insertion order.
 */
import type { Rect } from '../fpTypes';
import type { Pt } from './geom';
import { bounds, insideTol } from './geom';

export const GRID_MM = 50;
const BEND_COST = 1.5;
const CROSS_COST = 3;
const OVERLAP_COST = 50;

export interface PlacedSeg {
  a: Pt;
  b: Pt;
}

export interface RouteRequest {
  /** First node of the route. */
  start: Pt;
  /** Initial direction (unit axis vector); absent = any. */
  startDir?: Pt;
  /** Single destination node ... */
  end?: Pt;
  /** ... or any node satisfying the predicate (checked on grid nodes). */
  goal?: (p: Pt) => boolean;
  /** Extra grid coordinates (anchors of the pipe). */
  anchors: Pt[];
}

export interface RouterContext {
  /** Outline already shrunk by half the pipe OD plus the wall clearance. */
  region: Pt[];
  /** Hard obstacles (open rectangles, already grown). */
  obstacles: Rect[];
  /** Pipe segments already placed: crossing costs and overlap costs. */
  placed: PlacedSeg[];
  /** Segments of the pipe(s) being joined, free to touch. */
  extraCoords?: Pt[];
}

interface Grid {
  xs: number[];
  ys: number[];
  nx: number;
  ny: number;
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

function uniqSorted(v: number[]): number[] {
  const s = [...v].map(r3).sort((a, b) => a - b);
  const out: number[] = [];
  for (const x of s) if (out.length === 0 || x - out[out.length - 1] > 1e-6) out.push(x);
  return out;
}

class Heap {
  private f: number[] = [];
  private id: number[] = [];
  private seq: number[] = [];
  private n = 0;
  private counter = 0;
  push(f: number, id: number): void {
    let i = this.n++;
    this.f[i] = f;
    this.id[i] = id;
    this.seq[i] = this.counter++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.less(i, p)) {
        this.swap(i, p);
        i = p;
      } else break;
    }
  }
  pop(): { f: number; id: number } | null {
    if (this.n === 0) return null;
    const top = { f: this.f[0], id: this.id[0] };
    this.n--;
    if (this.n > 0) {
      this.f[0] = this.f[this.n];
      this.id[0] = this.id[this.n];
      this.seq[0] = this.seq[this.n];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.n && this.less(l, m)) m = l;
        if (r < this.n && this.less(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }
  private less(a: number, b: number): boolean {
    return this.f[a] < this.f[b] - 1e-12 || (Math.abs(this.f[a] - this.f[b]) <= 1e-12 && this.seq[a] < this.seq[b]);
  }
  private swap(a: number, b: number): void {
    [this.f[a], this.f[b]] = [this.f[b], this.f[a]];
    [this.id[a], this.id[b]] = [this.id[b], this.id[a]];
    [this.seq[a], this.seq[b]] = [this.seq[b], this.seq[a]];
  }
}

const DIRS: Pt[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const dirIndex = (d: Pt): number => (Math.abs(d[0]) >= Math.abs(d[1]) ? (d[0] >= 0 ? 0 : 2) : d[1] >= 0 ? 1 : 3);

/** Route one pipe; null when no orthogonal route exists. The returned points start at `start` and end at a goal node. */
export function route(ctx: RouterContext, req: RouteRequest): Pt[] | null {
  const bb = bounds(ctx.region);
  const x0 = Math.floor(bb.minX / GRID_MM) * GRID_MM, x1 = Math.ceil(bb.maxX / GRID_MM) * GRID_MM;
  const y0 = Math.floor(bb.minY / GRID_MM) * GRID_MM, y1 = Math.ceil(bb.maxY / GRID_MM) * GRID_MM;
  const xv: number[] = [], yv: number[] = [];
  for (let x = x0; x <= x1 + 1e-6; x += GRID_MM) xv.push(x);
  for (let y = y0; y <= y1 + 1e-6; y += GRID_MM) yv.push(y);
  const addPt = (p: Pt): void => {
    xv.push(p[0]);
    yv.push(p[1]);
  };
  req.anchors.forEach(addPt);
  addPt(req.start);
  if (req.end) addPt(req.end);
  ctx.region.forEach(addPt);
  (ctx.extraCoords ?? []).forEach(addPt);
  for (const o of ctx.obstacles) {
    xv.push(o.x, o.x + o.w);
    yv.push(o.y, o.y + o.h);
  }
  for (const s of ctx.placed) {
    addPt(s.a);
    addPt(s.b);
  }
  const grid: Grid = { xs: uniqSorted(xv).filter((x) => x >= x0 - 1e-6 && x <= x1 + 1e-6), ys: uniqSorted(yv).filter((y) => y >= y0 - 1e-6 && y <= y1 + 1e-6), nx: 0, ny: 0 };
  grid.nx = grid.xs.length;
  grid.ny = grid.ys.length;
  const { xs, ys, nx, ny } = grid;
  const N = nx * ny;
  if (N > 900000) return null;
  const xi = new Map<number, number>(), yi = new Map<number, number>();
  xs.forEach((x, i) => xi.set(x, i));
  ys.forEach((y, j) => yi.set(y, j));
  const ix = (x: number): number => xi.get(r3(x)) ?? -1;
  const iy = (y: number): number => yi.get(r3(y)) ?? -1;

  // node and edge occupancy
  const nodeOk = new Uint8Array(N);
  const edgeH = new Uint8Array(N); // edge (i,j)→(i+1,j) usable
  const edgeV = new Uint8Array(N); // edge (i,j)→(i,j+1) usable
  const strictlyIn = (x: number, y: number): boolean => {
    for (const o of ctx.obstacles) if (x > o.x + 1e-6 && x < o.x + o.w - 1e-6 && y > o.y + 1e-6 && y < o.y + o.h - 1e-6) return true;
    return false;
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x = xs[i], y = ys[j];
      const k = j * nx + i;
      nodeOk[k] = !strictlyIn(x, y) && insideTol([x, y], ctx.region, 0.5) ? 1 : 0;
    }
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (!nodeOk[k]) continue;
      if (i + 1 < nx && nodeOk[k + 1]) {
        const mx = (xs[i] + xs[i + 1]) / 2, my = ys[j];
        edgeH[k] = !strictlyIn(mx, my) && insideTol([mx, my], ctx.region, 0.5) ? 1 : 0;
      }
      if (j + 1 < ny && nodeOk[k + nx]) {
        const mx = xs[i], my = (ys[j] + ys[j + 1]) / 2;
        edgeV[k] = !strictlyIn(mx, my) && insideTol([mx, my], ctx.region, 0.5) ? 1 : 0;
      }
    }
  }
  // existing pipes: 1 = horizontal run, 2 = vertical run
  const mark = new Uint8Array(N);
  for (const s of ctx.placed) {
    const { a, b } = s;
    if (Math.abs(a[1] - b[1]) < 1e-6) {
      const j = iy(a[1]);
      if (j < 0) continue;
      const lo = Math.min(a[0], b[0]), hi = Math.max(a[0], b[0]);
      for (let i = 0; i < nx; i++) if (xs[i] >= lo - 1e-6 && xs[i] <= hi + 1e-6) mark[j * nx + i] |= 1;
    } else if (Math.abs(a[0] - b[0]) < 1e-6) {
      const i = ix(a[0]);
      if (i < 0) continue;
      const lo = Math.min(a[1], b[1]), hi = Math.max(a[1], b[1]);
      for (let j = 0; j < ny; j++) if (ys[j] >= lo - 1e-6 && ys[j] <= hi + 1e-6) mark[j * nx + i] |= 2;
    }
  }

  const si = ix(req.start[0]), sj = iy(req.start[1]);
  if (si < 0 || sj < 0) return null;
  const sNode = sj * nx + si;
  let goalNode = -1;
  if (req.end) {
    const ei = ix(req.end[0]), ej = iy(req.end[1]);
    if (ei < 0 || ej < 0) return null;
    goalNode = ej * nx + ei;
  }
  // an anchor may sit on a node that was refused (it lies on the boundary of a grown obstacle): release it and its edges
  const edgeOk = (ax: number, ay: number, bx: number, by: number): number => {
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    return !strictlyIn(mx, my) && insideTol([mx, my], ctx.region, 0.5) ? 1 : 0;
  };
  for (const k of goalNode >= 0 ? [sNode, goalNode] : [sNode]) {
    nodeOk[k] = 1;
    const i = k % nx, j = (k / nx) | 0;
    if (i + 1 < nx && nodeOk[k + 1]) edgeH[k] = edgeOk(xs[i], ys[j], xs[i + 1], ys[j]);
    if (i > 0 && nodeOk[k - 1]) edgeH[k - 1] = edgeOk(xs[i - 1], ys[j], xs[i], ys[j]);
    if (j + 1 < ny && nodeOk[k + nx]) edgeV[k] = edgeOk(xs[i], ys[j], xs[i], ys[j + 1]);
    if (j > 0 && nodeOk[k - nx]) edgeV[k - nx] = edgeOk(xs[i], ys[j - 1], xs[i], ys[j]);
  }
  const isGoal = (k: number): boolean => (goalNode >= 0 ? k === goalNode : !!req.goal && req.goal([xs[k % nx], ys[(k / nx) | 0]]));
  const gx = goalNode >= 0 ? xs[goalNode % nx] : 0;
  const gy = goalNode >= 0 ? ys[(goalNode / nx) | 0] : 0;
  const h = (k: number): number => (goalNode >= 0 ? (Math.abs(xs[k % nx] - gx) + Math.abs(ys[(k / nx) | 0] - gy)) / 1000 : 0);

  const S = N * 4;
  const g = new Float64Array(S).fill(Infinity);
  const from = new Int32Array(S).fill(-1);
  const closed = new Uint8Array(S);
  const heap = new Heap();
  const startDirs = req.startDir ? [dirIndex(req.startDir)] : [0, 1, 2, 3];
  for (const d of startDirs) {
    const st = sNode * 4 + d;
    g[st] = 0;
    heap.push(h(sNode), st);
  }
  let found = -1;
  for (;;) {
    const top = heap.pop();
    if (!top) break;
    const st = top.id;
    if (closed[st]) continue;
    closed[st] = 1;
    const k = (st / 4) | 0, d = st % 4;
    if (isGoal(k)) {
      found = st;
      break;
    }
    const i = k % nx, j = (k / nx) | 0;
    for (let nd = 0; nd < 4; nd++) {
      if (nd === (d + 2) % 4) continue;
      let ni = i, nj = j, ok = false;
      if (nd === 0 && i + 1 < nx) {
        ok = edgeH[k] === 1;
        ni = i + 1;
      } else if (nd === 2 && i > 0) {
        ok = edgeH[k - 1] === 1;
        ni = i - 1;
      } else if (nd === 1 && j + 1 < ny) {
        ok = edgeV[k] === 1;
        nj = j + 1;
      } else if (nd === 3 && j > 0) {
        ok = edgeV[k - nx] === 1;
        nj = j - 1;
      }
      if (!ok) continue;
      const nk = nj * nx + ni;
      const ns = nk * 4 + nd;
      if (closed[ns]) continue;
      let c = Math.hypot(xs[ni] - xs[i], ys[nj] - ys[j]) / 1000;
      if (nd !== d) c += BEND_COST;
      const mk = mark[nk];
      if (mk) {
        const horiz = nd === 0 || nd === 2;
        if (horiz ? mk & 1 : mk & 2) c += OVERLAP_COST;
        else if (horiz ? mk & 2 : mk & 1) c += CROSS_COST;
      }
      const ng = g[st] + c;
      if (ng < g[ns] - 1e-12) {
        g[ns] = ng;
        from[ns] = st;
        heap.push(ng + h(nk), ns);
      }
    }
  }
  if (found < 0) return null;
  const nodes: Pt[] = [];
  for (let st = found; st >= 0; st = from[st]) {
    const k = (st / 4) | 0;
    nodes.push([xs[k % nx], ys[(k / nx) | 0]]);
  }
  nodes.reverse();
  return nodes;
}
