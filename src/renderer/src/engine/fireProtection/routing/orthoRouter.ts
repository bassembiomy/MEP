/**
 * Orthogonal pipe router (sub-project 7, spec §2): A* on a grid in the level's routing frame.
 * The u axis follows the longest edge of the largest sprinklered room (`roomFrame`), so routes stay parallel to the
 * walls. Cells are 0.25 m (0.5 m when the grid would exceed 120 000 cells). Passable cells are inside the level's
 * rooms (never outside the building, never in a hard obstacle). Cost per metre: corridor 1.0, other sprinklered room
 * 1.6, unsprinklered room × 3, undrawn space inside the building envelope 4, soft obstacle × 4, + 0.5 within 0.3 m of a room edge; penalties: 2.0 per room-boundary
 * crossing (wall sleeve), 1.5 per bend (elbow). The search is multi-target: any cell of the target set is a goal, and
 * the result is an exactly orthogonal polyline (corners only) that ends ON the target geometry.
 *
 * Usage: `createRouter(p, levelId, opts?)` once per level, `router.targets()` to collect goal pipes / points, then
 * `router.route(from, targets, { pass })` as often as needed. Task B (feed main) passes `extraPassable` (pump room),
 * `extraHard` (tank) and `allowStart`.
 */
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id } from '../project/fireProjectTypes';
import { pointInPolygon, polygonArea } from '../project/levelGeometry';
import { roomFrame } from '../floor/sprinklerLayout';
import { levelObstacles } from './obstacles';
import type { Obstacle } from './routingTypes';

export const COST_CORRIDOR = 1.0;
export const COST_ROOM = 1.6;
export const COST_UNSPRINKLERED_FACTOR = 3;
export const COST_SOFT_FACTOR = 4;
export const COST_NEAR_EDGE = 0.5;
export const NEAR_EDGE_M = 0.3;
export const COST_CROSSING = 2.0;
/** Undrawn space between the drawn rooms and stairs (inside their convex hull): last-resort passage. */
export const COST_UNDRAWN = 4.0;
export const COST_BEND = 1.5;
/** Extra cost of entering the zone of a pipe that is only crossed (`crossOnly`). */
export const COST_PIPE_CROSSING = 3.0;
const COST_ESCAPE = 4.0;
const ESCAPE_M = 1.0;
const MAX_CELLS = 120_000;
const CELL_M = 0.25;

export interface RouterOptions {
  /** Extra passable polygons (e.g. the placed pump room), drawing units, with their cost per metre. */
  extraPassable?: { polygon: number[]; cost: number }[];
  /** Extra hard obstacles (e.g. the tank), drawing units. */
  extraHard?: number[][];
  /** A route that starts inside this polygon may traverse it (even when it is outside the building or a hard obstacle). */
  allowStart?: number[];
}

export interface RouteOptions {
  /** Ids of hard obstacles (see `router.obstacles`) that are passable for this route only (the FV's own stair). */
  pass?: string[];
  /** Pipes (drawing-unit polylines) the route must keep off, except next to its start (the row being connected). */
  keepOff?: number[][];
  /** Like `keepOff`, with one cell of margin on each side (pipes already placed: keeps the new pipe off their hangers). */
  keepClear?: number[][];
  /**
   * Pipes (drawing-unit polylines, orthogonal in the routing frame) the route may only cross at right angles (they run at
   * another elevation): the cells within one cell of such a pipe are passable only for a move perpendicular to it, with a
   * crossing penalty. Runs along them stay blocked. Put head positions in `keepClear` to keep them fully blocked.
   */
  crossOnly?: number[][];
}

export interface RouteResult {
  /** Orthogonal polyline in drawing units, [x0, y0, x1, y1, …]; first point = `from`, last point = the tie point on the target. */
  points: number[];
  tie: { x: number; y: number };
  lengthM: number;
  cost: number;
}

export interface RoutingFrame {
  /** Drawing-unit origin and u-axis angle of the frame. */
  origin: { x: number; y: number };
  angleRad: number;
  metresPerUnit: number;
  cellM: number;
  nu: number;
  nv: number;
}

export interface TargetSet {
  /** Add a pipe (drawing-unit polyline [x0, y0, x1, y1, …]). */
  addPolyline(points: number[]): void;
  /** Add a point goal (e.g. the floor valve). */
  addPoint(x: number, y: number): void;
  readonly size: number;
}

export interface Router {
  frame: RoutingFrame;
  obstacles: Obstacle[];
  targets(): TargetSet;
  route(from: { x: number; y: number }, targets: TargetSet, o?: RouteOptions): RouteResult | null;
  /** True when no hard-obstacle cell lies on the straight segment a → b (drawing units). */
  segmentClear(a: { x: number; y: number }, b: { x: number; y: number }, pass?: string[]): boolean;
  /** True when the point lies in a passable (in-building, non-hard) cell. */
  pointFree(pt: { x: number; y: number }): boolean;
}

type V = { u: number; v: number };
const DIRS: ReadonlyArray<readonly [number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];

class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size(): number { return this.k.length; }
  push(key: number, val: number): void {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p];
      i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop(): { key: number; val: number } {
    const k = this.k, v = this.v;
    const key = k[0], val = v[0];
    const lk = k.pop()!, lv = v.pop()!;
    const n = k.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c];
        i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return { key, val };
  }
}

function segSegHit(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number | null {
  // earliest parameter t∈[0,1] along a→b where it touches c→d (collinear overlap: start of the overlap), else null
  const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
  const den = rx * sy - ry * sx;
  const qx = cx - ax, qy = cy - ay;
  const len = Math.hypot(rx, ry);
  if (len < 1e-12) return null;
  const E = 1e-6;
  if (Math.abs(den) < 1e-12 * len * Math.max(1e-9, Math.hypot(sx, sy))) {
    // parallel: collinear?
    if (Math.abs(qx * ry - qy * rx) / len > 1e-4) return null;
    const t0 = (qx * rx + qy * ry) / (len * len);
    const t1 = ((dx - ax) * rx + (dy - ay) * ry) / (len * len);
    const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(1, Math.max(t0, t1));
    return lo <= hi + E ? lo : null;
  }
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  const tl = E / len;
  const ul = E / Math.hypot(sx, sy);
  if (t < -tl || t > 1 + tl || u < -ul || u > 1 + ul) return null;
  return Math.max(0, Math.min(1, t));
}

function convexHull(points: V[]): V[] {
  const p = [...points].sort((a, b) => a.u - b.u || a.v - b.v);
  if (p.length < 3) return p;
  const cross = (o: V, a: V, b: V): number => (a.u - o.u) * (b.v - o.v) - (a.v - o.v) * (b.u - o.u);
  const lower: V[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: V[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): { d: number; x: number; y: number } {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  const x = ax + t * dx, y = ay + t * dy;
  return { d: Math.hypot(px - x, py - y), x, y };
}

export function createRouter(p: FireProject, levelId: Id, opts: RouterOptions = {}): Router {
  const rl = resolveLevel(p, levelId);
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const obstacles = levelObstacles(p, levelId);
  const hardObs: { id: string; polygon: number[] }[] = obstacles.filter((o) => o.hard).map((o) => ({ id: o.id, polygon: o.polygon }));
  (opts.extraHard ?? []).forEach((poly, i) => hardObs.push({ id: `extra-hard-${i}`, polygon: poly }));

  // ── frame: u along the longest edge of the largest sprinklered room ──
  const ranked = (rl.rooms.filter((r) => r.protection === 'sprinkler' && r.polygon.length >= 6).length > 0
    ? rl.rooms.filter((r) => r.protection === 'sprinkler' && r.polygon.length >= 6)
    : rl.rooms.filter((r) => r.polygon.length >= 6)
  ).sort((a, b) => polygonArea(b.polygon) - polygonArea(a.polygon));
  const rf = ranked.length > 0 ? roomFrame(ranked[0].polygon, mpu) : { origin: { x: 0, y: 0 }, angleRad: 0 };
  const cosA = Math.cos(rf.angleRad), sinA = Math.sin(rf.angleRad);
  const O = rf.origin;
  const toV = (x: number, y: number): V => ({ u: ((x - O.x) * cosA + (y - O.y) * sinA) * mpu, v: (-(x - O.x) * sinA + (y - O.y) * cosA) * mpu });
  const fromV = (u: number, v: number): { x: number; y: number } => ({
    x: O.x + (u * cosA - v * sinA) / mpu,
    y: O.y + (u * sinA + v * cosA) / mpu
  });
  const polyV = (poly: number[]): number[] => {
    const out: number[] = [];
    for (let i = 0; i + 1 < poly.length; i += 2) {
      const q = toV(poly[i], poly[i + 1]);
      out.push(q.u, q.v);
    }
    return out;
  };

  const allPolys: number[][] = [
    ...rl.rooms.map((r) => r.polygon),
    ...rl.stairAreas.map((s) => s.polygon),
    ...(opts.extraPassable ?? []).map((e) => e.polygon),
    ...(opts.allowStart ? [opts.allowStart] : [])
  ].filter((q) => q.length >= 6);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const poly of allPolys) {
    const q = polyV(poly);
    for (let i = 0; i < q.length; i += 2) {
      minU = Math.min(minU, q[i]); maxU = Math.max(maxU, q[i]);
      minV = Math.min(minV, q[i + 1]); maxV = Math.max(maxV, q[i + 1]);
    }
  }
  if (!(minU < Infinity)) { minU = 0; maxU = 1; minV = 0; maxV = 1; }
  minU -= 1; maxU += 1; minV -= 1; maxV += 1;
  let cellM = CELL_M;
  while (((maxU - minU) / cellM + 2) * ((maxV - minV) / cellM + 2) > MAX_CELLS) cellM *= 2;
  const gu0 = Math.floor(minU / cellM) * cellM;
  const gv0 = Math.floor(minV / cellM) * cellM;
  const nu = Math.ceil((maxU - gu0) / cellM) + 1;
  const nv = Math.ceil((maxV - gv0) / cellM) + 1;
  const N = nu * nv;
  const cellI = (u: number): number => Math.floor((u - gu0) / cellM);
  const cellJ = (v: number): number => Math.floor((v - gv0) / cellM);
  const inGrid = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < nu && j < nv;
  const cu = (i: number): number => gu0 + (i + 0.5) * cellM;
  const cv = (j: number): number => gv0 + (j + 0.5) * cellM;

  // ── grids ──
  const cost = new Float32Array(N); // 0 = outside the building
  const roomIdx = new Int16Array(N).fill(-1);
  const hard = new Uint8Array(N);
  let minCost = Infinity;

  const forCellsInPoly = (q: number[], fn: (c: number, i: number, j: number) => void): void => {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (let i = 0; i < q.length; i += 2) {
      a = Math.min(a, q[i]); b = Math.max(b, q[i]);
      c = Math.min(c, q[i + 1]); d = Math.max(d, q[i + 1]);
    }
    const i0 = Math.max(0, cellI(a)), i1 = Math.min(nu - 1, cellI(b));
    const j0 = Math.max(0, cellJ(c)), j1 = Math.min(nv - 1, cellJ(d));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) if (pointInPolygon(cu(i), cv(j), q)) fn(j * nu + i, i, j);
    }
  };
  const edgeDist = (q: number[], x: number, y: number): number => {
    let best = Infinity;
    const n = q.length / 2;
    for (let k = 0; k < n; k++) {
      const m = (k + 1) % n;
      best = Math.min(best, distToSegment(x, y, q[2 * k], q[2 * k + 1], q[2 * m], q[2 * m + 1]).d);
    }
    return best;
  };

  rl.rooms.forEach((room, idx) => {
    if (room.polygon.length < 6) return;
    const q = polyV(room.polygon);
    const base = room.roomTypeId === 'corridor' ? COST_CORRIDOR : room.protection === 'sprinkler' ? COST_ROOM : COST_CORRIDOR * COST_UNSPRINKLERED_FACTOR;
    forCellsInPoly(q, (c, i, j) => {
      if (cost[c] > 0) return;
      cost[c] = base + (edgeDist(q, cu(i), cv(j)) <= NEAR_EDGE_M ? COST_NEAR_EDGE : 0);
      roomIdx[c] = idx;
    });
  });
  // undrawn space inside the building envelope (convex hull of the rooms and stairs), e.g. between a room and its stair
  {
    const pts: V[] = [];
    for (const poly of [...rl.rooms.map((r) => r.polygon), ...rl.stairAreas.map((q) => q.polygon)]) {
      if (poly.length < 6) continue;
      const q = polyV(poly);
      for (let i = 0; i < q.length; i += 2) pts.push({ u: q[i], v: q[i + 1] });
    }
    const hull = convexHull(pts);
    if (hull.length >= 3) {
      forCellsInPoly(hull.flatMap((h) => [h.u, h.v]), (c) => {
        if (cost[c] === 0) cost[c] = COST_UNDRAWN;
      });
    }
  }
  (opts.extraPassable ?? []).forEach((e, k) => {
    if (e.polygon.length < 6) return;
    forCellsInPoly(polyV(e.polygon), (c) => {
      cost[c] = e.cost;
      roomIdx[c] = 1000 + k;
    });
  });
  for (const o of obstacles) {
    if (o.hard) continue;
    forCellsInPoly(polyV(o.polygon), (c) => {
      if (cost[c] > 0) cost[c] *= COST_SOFT_FACTOR;
    });
  }
  for (let c = 0; c < N; c++) if (cost[c] > 0 && cost[c] < minCost) minCost = cost[c];
  if (!(minCost < Infinity)) minCost = 1;
  minCost = Math.min(minCost, 1);

  /** Conservative raster of a polygon: cells whose centre is inside plus every cell an edge passes through. */
  const rasterHard = (poly: number[]): Int32Array => {
    const q = polyV(poly);
    const set = new Set<number>();
    forCellsInPoly(q, (c) => set.add(c));
    const n = q.length / 2;
    for (let k = 0; k < n; k++) {
      const m = (k + 1) % n;
      const ax = q[2 * k], ay = q[2 * k + 1], bx = q[2 * m], by = q[2 * m + 1];
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (cellM / 3)));
      for (let s = 0; s <= steps; s++) {
        const i = cellI(ax + ((bx - ax) * s) / steps), j = cellJ(ay + ((by - ay) * s) / steps);
        if (inGrid(i, j)) set.add(j * nu + i);
      }
    }
    return Int32Array.from(set);
  };
  const hardCells = new Map<string, Int32Array>();
  for (const o of hardObs) {
    const cells = rasterHard(o.polygon);
    hardCells.set(o.id, cells);
    for (const c of cells) if (hard[c] < 255) hard[c]++;
  }
  const allowStartCells = opts.allowStart && opts.allowStart.length >= 6 ? rasterHard(opts.allowStart) : null;
  const allowStartV = opts.allowStart && opts.allowStart.length >= 6 ? polyV(opts.allowStart) : null;

  // ── target sets ──
  class Targets implements TargetSet {
    mark = new Uint8Array(N);
    segs: number[] = []; // frame metres: ax, ay, bx, by
    pts: number[] = []; // frame metres: x, y
    bi0 = Infinity; bi1 = -Infinity; bj0 = Infinity; bj1 = -Infinity;
    size = 0;
    private markCell(u: number, v: number): void {
      const i = cellI(u), j = cellJ(v);
      if (!inGrid(i, j)) return;
      const c = j * nu + i;
      if (!this.mark[c]) { this.mark[c] = 1; this.size++; }
      this.bi0 = Math.min(this.bi0, i); this.bi1 = Math.max(this.bi1, i);
      this.bj0 = Math.min(this.bj0, j); this.bj1 = Math.max(this.bj1, j);
    }
    addPoint(x: number, y: number): void {
      const q = toV(x, y);
      this.pts.push(q.u, q.v);
      this.markCell(q.u, q.v);
    }
    addPolyline(points: number[]): void {
      const q = polyV(points);
      for (let k = 0; k + 3 < q.length; k += 2) {
        const ax = q[k], ay = q[k + 1], bx = q[k + 2], by = q[k + 3];
        if (Math.hypot(bx - ax, by - ay) < 1e-9) continue;
        this.segs.push(ax, ay, bx, by);
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (cellM / 2)));
        for (let s = 0; s <= steps; s++) this.markCell(ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps);
      }
      if (q.length === 2) this.addPoint(points[0], points[1]);
    }
    /** Nearest target feature to (u, v) in frame metres. */
    closest(u: number, v: number): { u: number; v: number; d: number; onPoint: boolean } | null {
      let best: { u: number; v: number; d: number; onPoint: boolean } | null = null;
      for (let k = 0; k < this.segs.length; k += 4) {
        const r = distToSegment(u, v, this.segs[k], this.segs[k + 1], this.segs[k + 2], this.segs[k + 3]);
        if (!best || r.d < best.d) best = { u: r.x, v: r.y, d: r.d, onPoint: false };
      }
      for (let k = 0; k < this.pts.length; k += 2) {
        const d = Math.hypot(u - this.pts[k], v - this.pts[k + 1]);
        if (!best || d < best.d - 1e-9) best = { u: this.pts[k], v: this.pts[k + 1], d, onPoint: true };
      }
      return best;
    }
    /** Earliest contact of the polyline (frame metres) with the targets: distance along it and the point. */
    firstContact(poly: number[], startOk = 0): { s: number; seg: number; u: number; v: number } | null {
      let acc = 0;
      let best: { s: number; seg: number; u: number; v: number } | null = null;
      for (let i = 0; i + 3 < poly.length; i += 2) {
        const ax = poly[i], ay = poly[i + 1], bx = poly[i + 2], by = poly[i + 3];
        const len = Math.hypot(bx - ax, by - ay);
        if (len < 1e-12) continue;
        let tBest = Infinity;
        for (let k = 0; k < this.segs.length; k += 4) {
          const t = segSegHit(ax, ay, bx, by, this.segs[k], this.segs[k + 1], this.segs[k + 2], this.segs[k + 3]);
          if (t !== null && acc + t * len >= startOk && t < tBest) tBest = t;
        }
        for (let k = 0; k < this.pts.length; k += 2) {
          const r = distToSegment(this.pts[k], this.pts[k + 1], ax, ay, bx, by);
          if (r.d <= 1e-3) {
            const t = Math.hypot(r.x - ax, r.y - ay) / len;
            if (acc + t * len >= startOk && t < tBest) tBest = t;
          }
        }
        if (tBest < Infinity) {
          best = { s: acc + tBest * len, seg: i / 2, u: ax + (bx - ax) * tBest, v: ay + (by - ay) * tBest };
          break;
        }
        acc += len;
      }
      return best;
    }
  }

  // ── search state ──
  const stamp = new Uint32Array(N * 5);
  const gArr = new Float64Array(N * 5);
  const parent = new Int32Array(N * 5);
  let runId = 0;
  const allow = new Uint32Array(N);
  const keep = new Uint32Array(N);
  let routeStamp = 0;
  const crossStamp = new Uint32Array(N);
  const crossAx = new Uint8Array(N); // 1 = pipe runs along u, 2 = along v, 3 = both (blocked)

  function cleanPolyline(pts: V[]): V[] {
    let out: V[] = [];
    for (const q of pts) {
      const last = out[out.length - 1];
      if (!last || Math.hypot(last.u - q.u, last.v - q.v) > 1e-9) out.push(q);
    }
    let changed = true;
    while (changed && out.length >= 3) {
      changed = false;
      const next: V[] = [out[0]];
      for (let i = 1; i < out.length - 1; i++) {
        const a = next[next.length - 1], b = out[i], c = out[i + 1];
        const cr = (b.u - a.u) * (c.v - b.v) - (b.v - a.v) * (c.u - b.u);
        const scale = Math.hypot(b.u - a.u, b.v - a.v) * Math.hypot(c.u - b.u, c.v - b.v);
        if (scale < 1e-12 || Math.abs(cr) <= 1e-9 * Math.max(1, scale)) { changed = true; continue; } // collinear / spike
        next.push(b);
      }
      next.push(out[out.length - 1]);
      out = next;
    }
    return out;
  }

  const polyLen = (pts: V[]): number => {
    let l = 0;
    for (let i = 0; i + 1 < pts.length; i++) l += Math.hypot(pts[i + 1].u - pts[i].u, pts[i + 1].v - pts[i].v);
    return l;
  };

  function route(from: { x: number; y: number }, tgt: TargetSet, o: RouteOptions = {}): RouteResult | null {
    const T = tgt as Targets;
    if (T.size === 0) return null;
    const s0 = toV(from.x, from.y);
    const si = cellI(s0.u), sj = cellJ(s0.v);
    if (!inGrid(si, sj)) return null;

    // trivial: the start is already on the target geometry
    const near = T.closest(s0.u, s0.v);
    if (near && near.d <= 1e-4) return { points: [from.x, from.y], tie: { x: from.x, y: from.y }, lengthM: 0, cost: 0 };

    runId++;
    routeStamp++;
    const rs = routeStamp;
    const markAllow = (cells: Int32Array): void => { for (const c of cells) allow[c] = rs; };
    for (const id of o.pass ?? []) {
      const cells = hardCells.get(id);
      if (cells) markAllow(cells);
    }
    if (allowStartCells && allowStartV && pointInPolygon(s0.u, s0.v, allowStartV)) markAllow(allowStartCells);
    const startCell = sj * nu + si;
    const blockAlong = (poly: number[], r: number): void => {
      const q = polyV(poly);
      for (let k = 0; k + 3 < q.length; k += 2) {
        const steps = Math.max(1, Math.ceil(Math.hypot(q[k + 2] - q[k], q[k + 3] - q[k + 1]) / (cellM / 2)));
        for (let s = 0; s <= steps; s++) {
          const ci = cellI(q[k] + ((q[k + 2] - q[k]) * s) / steps), cj = cellJ(q[k + 1] + ((q[k + 3] - q[k + 1]) * s) / steps);
          for (let dj = -r; dj <= r; dj++) {
            for (let di = -r; di <= r; di++) {
              const i = ci + di, j = cj + dj;
              if (!inGrid(i, j) || (i === si && j === sj)) continue;
              keep[j * nu + i] = rs;
            }
          }
        }
      }
    };
    for (const poly of o.crossOnly ?? []) {
      const q = polyV(poly);
      for (let k = 0; k + 3 < q.length; k += 2) {
        const du = q[k + 2] - q[k], dv = q[k + 3] - q[k + 1];
        const len = Math.hypot(du, dv);
        if (len < 1e-9) continue;
        const code = Math.abs(du) >= Math.abs(dv) ? 1 : 2;
        const steps = Math.max(1, Math.ceil(len / (cellM / 2)));
        for (let sI = 0; sI <= steps; sI++) {
          const ci = cellI(q[k] + (du * sI) / steps), cj = cellJ(q[k + 1] + (dv * sI) / steps);
          for (let dj = -1; dj <= 1; dj++) {
            for (let di = -1; di <= 1; di++) {
              const i = ci + di, j = cj + dj;
              if (!inGrid(i, j) || (i === si && j === sj)) continue;
              const c = j * nu + i;
              if (crossStamp[c] === rs) crossAx[c] |= code;
              else { crossStamp[c] = rs; crossAx[c] = code; }
            }
          }
        }
      }
    }
    for (const poly of o.keepOff ?? []) blockAlong(poly, 0);
    for (const poly of o.keepClear ?? []) blockAlong(poly, 1);
    const escR = Math.max(1, Math.round(ESCAPE_M / cellM));
    const passable = (c: number): boolean => keep[c] !== rs && (allow[c] === rs || (cost[c] > 0 && hard[c] === 0));
    const cellCost = (c: number, i: number, j: number): number => {
      if (cost[c] > 0 && (hard[c] === 0 || allow[c] === rs)) return cost[c];
      if (allow[c] === rs) return COST_CORRIDOR;
      return Math.abs(i - si) <= escR && Math.abs(j - sj) <= escR ? COST_ESCAPE : -1;
    };
    const isGoal = (c: number): boolean => T.mark[c] === 1 && passable(c);

    const heap = new MinHeap();
    const hOf = (i: number, j: number): number => {
      const du = i < T.bi0 ? T.bi0 - i : i > T.bi1 ? i - T.bi1 : 0;
      const dv = j < T.bj0 ? T.bj0 - j : j > T.bj1 ? j - T.bj1 : 0;
      return (du + dv) * cellM * minCost;
    };
    const s4 = startCell * 5 + 4;
    stamp[s4] = runId; gArr[s4] = 0; parent[s4] = -1;
    heap.push(hOf(si, sj), s4);
    let goal = -1;
    let goalCost = 0;
    while (heap.size > 0) {
      const { key, val } = heap.pop();
      const c = (val / 5) | 0, dir = val - c * 5;
      const g = gArr[val];
      const j = (c / nu) | 0, i = c - j * nu;
      if (key > g + hOf(i, j) + 1e-9) continue; // stale
      if (isGoal(c)) { goal = val; goalCost = g; break; }
      for (let d = 0; d < 4; d++) {
        const ni = i + DIRS[d][0], nj = j + DIRS[d][1];
        if (!inGrid(ni, nj)) continue;
        const nc = nj * nu + ni;
        if (keep[nc] === rs) continue;
        const inCross = crossStamp[nc] === rs;
        if (inCross) {
          const ax = crossAx[nc];
          if (ax === 3 || (ax === 1 && d < 2) || (ax === 2 && d >= 2)) continue; // along the pipe (or at a corner): blocked
        }
        const cb = cellCost(nc, ni, nj);
        if (cb < 0) continue;
        const ca = cellCost(c, i, j);
        let step = cellM * ((ca < 0 ? COST_ESCAPE : ca) + cb) * 0.5;
        if (roomIdx[c] !== roomIdx[nc]) step += COST_CROSSING;
        if (inCross && crossStamp[c] !== rs) step += COST_PIPE_CROSSING;
        if (dir !== 4 && dir !== d) step += COST_BEND;
        const ns = nc * 5 + d;
        const ng = g + step;
        if (stamp[ns] === runId && gArr[ns] <= ng) continue;
        stamp[ns] = runId; gArr[ns] = ng; parent[ns] = val;
        heap.push(ng + hOf(ni, nj), ns);
      }
    }
    if (goal < 0) return null;

    // ── cells → corner list ──
    const seq: number[] = [];
    for (let st = goal; st >= 0; st = parent[st]) seq.push((st / 5) | 0);
    seq.reverse();
    const C: V[] = [];
    for (let k = 0; k < seq.length; k++) {
      const c = seq[k], j = (c / nu) | 0, i = c - j * nu;
      const pt = { u: cu(i), v: cv(j) };
      if (k > 0 && k < seq.length - 1) {
        const pc = seq[k - 1], nc = seq[k + 1];
        const pj = (pc / nu) | 0, pi = pc - pj * nu, nj = (nc / nu) | 0, ni = nc - nj * nu;
        if (i - pi === ni - i && j - pj === nj - j) continue; // straight through
      }
      C.push(pt);
    }
    const m = C.length - 1;
    const last = C[m];
    const gt = T.closest(last.u, last.v)!;

    const horizontal = (k: number): boolean => Math.abs(C[k].v - C[k + 1].v) < 1e-9;
    const build = (forceEnd: V | null): V[] => {
      if (m === 0) {
        const t = forceEnd ?? { u: gt.u, v: gt.v };
        return [s0, { u: t.u, v: s0.v }, t];
      }
      const f: number[] = [];
      for (let k = 0; k < m; k++) f.push(horizontal(k) ? C[k].v : C[k].u);
      f[0] = horizontal(0) ? s0.v : s0.u;
      if (forceEnd) {
        const lk = m - 1;
        if (lk === 0) {
          const hz = horizontal(0);
          const sPerp = hz ? s0.v : s0.u, tPerp = hz ? forceEnd.v : forceEnd.u;
          if (Math.abs(sPerp - tPerp) < 1e-6) return [s0, forceEnd];
          return hz ? [s0, { u: forceEnd.u, v: s0.v }, forceEnd] : [s0, { u: s0.u, v: forceEnd.v }, forceEnd];
        }
        f[lk] = horizontal(lk) ? forceEnd.v : forceEnd.u;
      }
      const pts: V[] = [s0];
      for (let k = 1; k < m; k++) {
        pts.push(horizontal(k - 1) ? { u: f[k], v: f[k - 1] } : { u: f[k - 1], v: f[k] });
      }
      const lk = m - 1;
      if (forceEnd) pts.push(forceEnd);
      else {
        const dirSign = horizontal(lk) ? Math.sign(C[m].u - C[lk].u) : Math.sign(C[m].v - C[lk].v);
        const ext = 1.2 * cellM * dirSign;
        pts.push(horizontal(lk) ? { u: C[m].u + ext, v: f[lk] } : { u: f[lk], v: C[m].v + ext });
      }
      return pts;
    };

    let path: V[] | null = null;
    if (m > 0 && !gt.onPoint) {
      const ext = build(null);
      const flat = ext.flatMap((q) => [q.u, q.v]);
      const hit = T.firstContact(flat, 1e-6);
      if (hit) {
        const cut: V[] = ext.slice(0, hit.seg + 1);
        cut.push({ u: hit.u, v: hit.v });
        path = cut;
      }
    }
    if (!path) path = build({ u: gt.u, v: gt.v });
    // the exact path may touch the targets earlier than planned: truncate at the first contact
    {
      const flat = path.flatMap((q) => [q.u, q.v]);
      const hit = T.firstContact(flat, 1e-6);
      if (hit && hit.s < polyLen(path) - 1e-6) {
        const cut: V[] = path.slice(0, hit.seg + 1);
        cut.push({ u: hit.u, v: hit.v });
        path = cut;
      }
    }
    path = cleanPolyline(path);
    if (path.length < 2) path = [s0, s0];
    const points = path.flatMap((q) => {
      const w = fromV(q.u, q.v);
      return [w.x, w.y];
    });
    const lastP = path[path.length - 1];
    const tie = fromV(lastP.u, lastP.v);
    // the first point is the caller's own start, exactly
    points[0] = from.x;
    points[1] = from.y;
    return { points, tie, lengthM: polyLen(path), cost: goalCost };
  }

  function segmentClear(a: { x: number; y: number }, b: { x: number; y: number }, pass: string[] = []): boolean {
    const passed = new Set<number>();
    for (const id of pass) for (const c of hardCells.get(id) ?? []) passed.add(c);
    const qa = toV(a.x, a.y), qb = toV(b.x, b.y);
    const steps = Math.max(1, Math.ceil(Math.hypot(qb.u - qa.u, qb.v - qa.v) / (cellM / 3)));
    for (let s = 0; s <= steps; s++) {
      const i = cellI(qa.u + ((qb.u - qa.u) * s) / steps), j = cellJ(qa.v + ((qb.v - qa.v) * s) / steps);
      if (inGrid(i, j) && hard[j * nu + i] > 0 && !passed.has(j * nu + i)) return false;
    }
    return true;
  }

  function pointFree(pt: { x: number; y: number }): boolean {
    const q = toV(pt.x, pt.y);
    const i = cellI(q.u), j = cellJ(q.v);
    if (!inGrid(i, j)) return false;
    const c = j * nu + i;
    return cost[c] > 0 && hard[c] === 0;
  }

  return {
    frame: { origin: { x: O.x, y: O.y }, angleRad: rf.angleRad, metresPerUnit: mpu, cellM, nu, nv },
    obstacles,
    targets: () => new Targets(),
    route,
    segmentClear,
    pointFree
  };
}
