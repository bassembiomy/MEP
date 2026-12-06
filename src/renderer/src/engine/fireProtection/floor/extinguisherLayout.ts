/**
 * Portable extinguisher layout on the level drawing (sub-project 10, spec 2026-12-06 §3.2, §4.2).
 *
 * Units are placed on the real room polygons, wall-mounted (inset 0.15 m), with a walking-distance check:
 *  - walkable floor = a 0.5 m grid over the room and stair polygons; walking distance is the octile (8-connected) metric;
 *  - rooms that share an edge (within 0.2 m) are connected along it, because doors are not drawn. Every check text states
 *    this assumption: the walking paths must be confirmed on the architectural plan;
 *  - candidates sit along every room wall every 1 m, with a bonus near exits (stair areas) and in corridors / lobbies
 *    (NFPA 10-2022 §6.1.3: conspicuous, readily accessible, along normal paths of travel, near exits);
 *  - greedy set cover (lazy evaluation, coarse grid) → repair on the 0.5 m grid → per-room area rule
 *    (NFPA 10-2022 Table 6.2.1.1: max floor area per extinguisher, ≤ 11 250 ft²);
 *  - travel limits per room come from the existing zone design (Class A 75 ft Table 6.2.1.1, Class B 30 / 50 ft
 *    Table 6.3.1.1), so the hazard logic is not duplicated.
 * Everything is deterministic (ties: gain, exit / corridor bonus, reading order).
 *
 * This module must not import fireProjectModel (the model imports it for the edit functions).
 */
import { designExtinguisherZone } from '../extinguisherDesigner';
import type { DesignCheck, ExtinguisherHazard, ExtinguisherZoneDesign, ExtinguisherZoneInput, HazardClass } from '../fpTypes';
import type { FireProject, Id, Level, LevelExtinguisher, OverlayPrimitive, Room, StairArea } from '../project/fireProjectTypes';
import { pointInPolygon, polygonAreaM2, polygonBounds } from '../project/levelGeometry';
import { findRoomType } from '../project/roomTypes';
import {
  FE_CATALOG,
  FE_HEAVY_LB,
  FE_HEAVY_MOUNT_TOP_MAX_MM,
  FE_LIGHT_MOUNT_TOP_MAX_MM,
  FE_MAX_AREA_PER_UNIT_FT2,
  FE_MIN_BOTTOM_CLEARANCE_MM,
  FE_TRAVEL_A_FT
} from '../standards/nfpa10';

const M_TO_FT = 3.28084;
const M2_TO_FT2 = 10.7639;
const FT_TO_M = 0.3048;
/** Plotted size of a plan symbol, m per block unit (same as the other level overlays). */
const PLAN_UNIT_M = 0.1;

// ── constants (spec §4.2)
export const FE_FINE_CELL_M = 0.5;
export const FE_INSET_M = 0.15;
export const FE_SNAP_M = 0.6;
const CAND_STEP_M = 1.0;
const TOUCH_GAP_M = 0.2;
const MIN_SHARED_EDGE_M = 0.5;
const EXIT_NEAR_M = 1.5;
const MIN_WALL_CLEAR_M = 0.1;

/** Octile weights: straight 29, diagonal 41 (√2 · 29 = 41.01). */
const WS = 29;
const WD = 41;
const RING = 160;
/** A re-evaluated top within this share of the best remaining bound is taken at once (lazy greedy). */
const LAZY_TOLERANCE = 0.7;
/** Most candidates evaluated by the coarse cover; more are thinned out in reading order. */
const MAX_COVER_CANDIDATES = 700;
const INF = 0x3fffffff;
const OFFS_DX = [1, -1, 0, 0, 1, 1, -1, -1];
const OFFS_DY = [0, 0, 1, -1, 1, -1, 1, -1];
const MOVE_W = [WS, WS, WS, WS, WD, WD, WD, WD];

export const FE_ASSUMPTION =
  'Rooms that share an edge (within 0.2 m) are taken as connected along it because doors are not drawn on the level plan; confirm the actual walking paths on the architectural plan.';

// ───────────────────────────────────────── requirement per room ─────────────────────────────────────────

const round2 = (v: number): number => Math.round(v * 100) / 100;

export function extHazard(h: HazardClass): ExtinguisherHazard {
  if (h === 'light') return 'light';
  if (h.startsWith('ordinary')) return 'ordinary';
  return 'extra';
}

/** The extinguisher zone input of one room (one zone per room, as the tree mapping always did). */
export function roomZoneInput(room: Room, mpu: number, floorId: string, id: string): ExtinguisherZoneInput {
  const b = polygonBounds(room.polygon);
  const dx = (b.maxX - b.minX) * mpu;
  const dy = (b.maxY - b.minY) * mpu;
  const rt = findRoomType(room.roomTypeId);
  return {
    id,
    name: room.name,
    floorId,
    hazard: extHazard(room.hazard),
    lengthM: round2(Math.max(dx, dy)),
    widthM: round2(Math.min(dx, dy)),
    classA: true,
    classB: 'none',
    deepLayerSurfaceM2: 0,
    classC: rt?.classC ?? false,
    sensitiveElectronics: rt?.sensitiveElectronics ?? false,
    classD: false,
    dMetal: '',
    fryers: 0,
    maxFryerOilLb: 0,
    mounting: 'bracket'
  };
}

const zoneMemo = new Map<string, ExtinguisherZoneDesign>();
function designMemo(z: ExtinguisherZoneInput): ExtinguisherZoneDesign {
  const key = `${z.hazard}|${z.classC}|${z.sensitiveElectronics}|${z.lengthM}|${z.widthM}`;
  let d = zoneMemo.get(key);
  if (!d) {
    if (zoneMemo.size > 4000) zoneMemo.clear();
    d = designExtinguisherZone(z);
    zoneMemo.set(key, d);
  }
  return d;
}

interface RoomReq {
  room: Room;
  /** Walking travel limit of the room, ft. */
  travelFt: number;
  /** Max floor area per unit, ft² (≤ 11 250). */
  maxAreaFt2: number;
  areaM2: number;
  unitId: string;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  valid: boolean;
}

interface Ctx {
  owner: Level;
  mpu: number;
  name: string;
  rooms: Room[];
  stairs: StairArea[];
  reqs: RoomReq[];
  fine: Grid | null;
  auto: LevelExtinguisher[] | null;
}

const ctxCache = new WeakMap<Room[], Ctx>();

function ownerOf(p: FireProject, levelId: Id): Level {
  const l = p.levels.find((x) => x.id === levelId);
  if (!l) throw new Error(`Unknown level "${levelId}".`);
  return l.typicalOf ? (p.levels.find((x) => x.id === l.typicalOf) ?? l) : l;
}

function getCtx(p: FireProject, levelId: Id): Ctx {
  const owner = ownerOf(p, levelId);
  const mpu = owner.drawing?.metresPerUnit ?? 0.001;
  const hit = ctxCache.get(owner.rooms);
  if (hit && hit.stairs === owner.stairAreas && hit.mpu === mpu && hit.name === owner.name && hit.owner.id === owner.id) {
    hit.owner = owner; // systems / stored layout are read live; the cached geometry depends on rooms, stairs, scale and name only
    return hit;
  }
  const reqs: RoomReq[] = owner.rooms.map((room, i) => {
    const valid = room.polygon.length >= 6;
    const areaM2 = valid ? polygonAreaM2(room.polygon, mpu) : 0;
    const d = valid ? designMemo(roomZoneInput(room, mpu, owner.id, `Z${i + 1}`)) : null;
    const travelFt = d && d.maxTravelFt > 0 ? d.maxTravelFt : FE_TRAVEL_A_FT;
    const maxAreaFt2 = d && d.maxAreaPerUnitFt2 !== null && d.maxAreaPerUnitFt2 > 0 ? d.maxAreaPerUnitFt2 : FE_MAX_AREA_PER_UNIT_FT2;
    return {
      room,
      travelFt,
      maxAreaFt2,
      areaM2,
      unitId: d?.selectedUnitId ?? 'ABC-10',
      bounds: valid ? polygonBounds(room.polygon) : { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      valid
    };
  });
  const ctx: Ctx = { owner, mpu, name: owner.name, rooms: owner.rooms, stairs: owner.stairAreas, reqs, fine: null, auto: null };
  ctxCache.set(owner.rooms, ctx);
  return ctx;
}

// ───────────────────────────────────────── walking grid ─────────────────────────────────────────

interface Grid {
  cellM: number;
  cellU: number;
  x0: number;
  y0: number;
  nx: number;
  ny: number;
  /** Per cell: −1 void, 0…R−1 room, R… stair. */
  owner: Int32Array;
  /** Bit k set = move k allowed. */
  nb: Uint8Array;
  offs: Int32Array;
  links: Map<number, number[]>;
  R: number;
  dist: Int32Array;
  /** Polygon adjacency (rooms 0…R−1, stairs R…): N × N, 1 = shared edge. */
  touch: Uint8Array;
  N: number;
}

interface Poly {
  flat: number[];
  /** Index in reqs (rooms) or R + stair index. */
  idx: number;
}

function polysOf(ctx: Ctx): Poly[] {
  const out: Poly[] = [];
  ctx.rooms.forEach((r, i) => {
    if (r.polygon.length >= 6) out.push({ flat: r.polygon, idx: i });
  });
  ctx.stairs.forEach((s, k) => {
    if (s.polygon.length >= 6) out.push({ flat: s.polygon, idx: ctx.rooms.length + k });
  });
  return out;
}

function buildGrid(ctx: Ctx, cellM: number): Grid | null {
  const polys = polysOf(ctx);
  if (polys.length === 0) return null;
  const R = ctx.rooms.length;
  const N = R + ctx.stairs.length;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const bbs = polys.map((q) => polygonBounds(q.flat));
  for (const b of bbs) {
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }
  let cm = cellM;
  let cellU = cm / ctx.mpu;
  // keep the grid below ~2.5 M cells
  while (Math.ceil((maxX - minX) / cellU) * Math.ceil((maxY - minY) / cellU) > 2_500_000) {
    cm *= 1.5;
    cellU = cm / ctx.mpu;
  }
  const nx = Math.max(1, Math.ceil((maxX - minX) / cellU));
  const ny = Math.max(1, Math.ceil((maxY - minY) / cellU));
  const owner = new Int32Array(nx * ny).fill(-1);
  polys.forEach((q, qi) => {
    const b = bbs[qi];
    const i0 = Math.max(0, Math.floor((b.minX - minX) / cellU));
    const i1 = Math.min(nx - 1, Math.floor((b.maxX - minX) / cellU));
    const j0 = Math.max(0, Math.floor((b.minY - minY) / cellU));
    const j1 = Math.min(ny - 1, Math.floor((b.maxY - minY) / cellU));
    for (let j = j0; j <= j1; j++) {
      const cy = minY + (j + 0.5) * cellU;
      for (let i = i0; i <= i1; i++) {
        const c = j * nx + i;
        if (owner[c] !== -1) continue;
        if (pointInPolygon(minX + (i + 0.5) * cellU, cy, q.flat)) owner[c] = q.idx;
      }
    }
  });

  // touching polygons (shared edge within 0.2 m, ≥ 0.5 m long)
  const touch = new Uint8Array(N * N);
  const links = new Map<number, number[]>();
  const grid: Grid = {
    cellM: cm,
    cellU,
    x0: minX,
    y0: minY,
    nx,
    ny,
    owner,
    nb: new Uint8Array(nx * ny),
    offs: Int32Array.from(OFFS_DX.map((dx, k) => dx + OFFS_DY[k] * nx)),
    links,
    R,
    dist: new Int32Array(nx * ny).fill(INF),
    touch,
    N
  };
  const tol = TOUCH_GAP_M / ctx.mpu;
  const minOv = MIN_SHARED_EDGE_M / ctx.mpu;
  const samples: { a: number; b: number; x: number; y: number }[] = [];
  for (let qa = 0; qa < polys.length; qa++) {
    const A = polys[qa];
    const ba = bbs[qa];
    for (let qb = qa + 1; qb < polys.length; qb++) {
      const B = polys[qb];
      const bb = bbs[qb];
      if (ba.maxX + tol < bb.minX || bb.maxX + tol < ba.minX || ba.maxY + tol < bb.minY || bb.maxY + tol < ba.minY) continue;
      const na = A.flat.length / 2;
      const nb = B.flat.length / 2;
      for (let ia = 0; ia < na; ia++) {
        const ax = A.flat[2 * ia];
        const ay = A.flat[2 * ia + 1];
        const ja = (ia + 1) % na;
        const dxA = A.flat[2 * ja] - ax;
        const dyA = A.flat[2 * ja + 1] - ay;
        const lenA = Math.hypot(dxA, dyA);
        if (lenA < 1e-9) continue;
        const ux = dxA / lenA;
        const uy = dyA / lenA;
        for (let ib = 0; ib < nb; ib++) {
          const bx0 = B.flat[2 * ib];
          const by0 = B.flat[2 * ib + 1];
          const jb = (ib + 1) % nb;
          const bx1 = B.flat[2 * jb];
          const by1 = B.flat[2 * jb + 1];
          const lenB = Math.hypot(bx1 - bx0, by1 - by0);
          if (lenB < 1e-9) continue;
          // parallel (< ~1°)
          if (Math.abs(ux * (by1 - by0) - uy * (bx1 - bx0)) / lenB > 0.02) continue;
          const perp0 = Math.abs(ux * (by0 - ay) - uy * (bx0 - ax));
          const perp1 = Math.abs(ux * (by1 - ay) - uy * (bx1 - ax));
          if (perp0 > tol + 1e-9 || perp1 > tol + 1e-9) continue;
          const t0 = (bx0 - ax) * ux + (by0 - ay) * uy;
          const t1 = (bx1 - ax) * ux + (by1 - ay) * uy;
          const lo = Math.max(0, Math.min(t0, t1));
          const hi = Math.min(lenA, Math.max(t0, t1));
          const ov = hi - lo;
          if (ov < Math.min(minOv, 0.5 * Math.min(lenA, lenB)) - 1e-9) continue;
          touch[A.idx * N + B.idx] = 1;
          touch[B.idx * N + A.idx] = 1;
          const n = Math.max(1, Math.ceil(ov / cellU));
          for (let s = 0; s < n; s++) {
            const t = lo + ((s + 0.5) / n) * ov;
            samples.push({ a: A.idx, b: B.idx, x: ax + ux * t, y: ay + uy * t });
          }
        }
      }
    }
  }

  const allowed = (oa: number, ob: number): boolean => oa >= 0 && ob >= 0 && (oa === ob || touch[oa * N + ob] === 1);
  const nbm = grid.nb;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      const oc = owner[c];
      if (oc < 0) continue;
      let m = 0;
      for (let k = 0; k < 8; k++) {
        const ni = i + OFFS_DX[k];
        const nj = j + OFFS_DY[k];
        if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
        const on = owner[nj * nx + ni];
        if (!allowed(oc, on)) continue;
        if (k >= 4) {
          // no corner cutting
          const o1 = owner[j * nx + ni];
          const o2 = owner[nj * nx + i];
          if (!allowed(oc, o1) || !allowed(oc, o2) || !allowed(o1, on) || !allowed(o2, on)) continue;
        }
        m |= 1 << k;
      }
      nbm[c] = m;
    }
  }

  // bridge small gaps between touching polygons
  const nearestOwned = (x: number, y: number, o: number): number => {
    const ci = Math.floor((x - minX) / cellU);
    const cj = Math.floor((y - minY) / cellU);
    let best = -1;
    let bd = Infinity;
    for (let dj = -2; dj <= 2; dj++) {
      for (let di = -2; di <= 2; di++) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
        const c = j * nx + i;
        if (owner[c] !== o) continue;
        const d = Math.hypot(minX + (i + 0.5) * cellU - x, minY + (j + 0.5) * cellU - y);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
    }
    return best;
  };
  const addLink = (a: number, b: number, w: number): void => {
    const la = links.get(a);
    if (la) la.push(b, w);
    else links.set(a, [b, w]);
  };
  for (const s of samples) {
    const a = nearestOwned(s.x, s.y, s.a);
    const b = nearestOwned(s.x, s.y, s.b);
    if (a < 0 || b < 0 || a === b) continue;
    const ai = a % nx;
    const aj = (a - ai) / nx;
    const bi = b % nx;
    const bj = (b - bi) / nx;
    if (Math.abs(ai - bi) <= 1 && Math.abs(aj - bj) <= 1) continue; // already neighbours
    const w = Math.min(RING - 10, Math.max(WS, Math.round((Math.hypot(ai - bi, aj - bj)) * WS)));
    addLink(a, b, w);
    addLink(b, a, w);
  }
  return grid;
}

function fineGrid(ctx: Ctx): Grid | null {
  if (!ctx.fine) ctx.fine = buildGrid(ctx, FE_FINE_CELL_M);
  return ctx.fine;
}

const ring: number[][] = Array.from({ length: RING }, () => []);

/**
 * Bounded Dial (bucket) Dijkstra from the given seeds (cell, start offset). Fills `g.dist`; the touched cells are returned
 * and must be reset with `reset()` by the caller.
 */
function dijkstra(g: Grid, seedCells: number[], seedD: number[], maxD: number, touched: number[]): void {
  const { dist, nb, offs, links } = g;
  const hasLinks = links.size > 0;
  let pending = 0;
  let d = INF;
  for (let s = 0; s < seedCells.length; s++) {
    const c = seedCells[s];
    const d0 = seedD[s];
    if (d0 > maxD || d0 >= dist[c]) continue;
    if (dist[c] === INF) touched.push(c);
    dist[c] = d0;
    ring[d0 % RING].push(c);
    pending++;
    if (d0 < d) d = d0;
  }
  while (pending > 0) {
    const bucket = ring[d % RING];
    for (let q = 0; q < bucket.length; q++) {
      const c = bucket[q];
      pending--;
      if (dist[c] !== d) continue;
      const m = nb[c];
      if (m !== 0) {
        for (let k = 0; k < 8; k++) {
          if ((m & (1 << k)) === 0) continue;
          const n = c + offs[k];
          const nd = d + MOVE_W[k];
          if (nd < dist[n] && nd <= maxD) {
            if (dist[n] === INF) touched.push(n);
            dist[n] = nd;
            ring[nd % RING].push(n);
            pending++;
          }
        }
      }
      if (hasLinks) {
        const lk = links.get(c);
        if (lk) {
          for (let k = 0; k < lk.length; k += 2) {
            const n = lk[k];
            const nd = d + lk[k + 1];
            if (nd < dist[n] && nd <= maxD) {
              if (dist[n] === INF) touched.push(n);
              dist[n] = nd;
              ring[nd % RING].push(n);
              pending++;
            }
          }
        }
      }
    }
    bucket.length = 0;
    d++;
  }
}

function resetDist(g: Grid, touched: number[]): void {
  for (let i = 0; i < touched.length; i++) g.dist[touched[i]] = INF;
  touched.length = 0;
}

/** Nearest walkable cell (3 × 3 around the point), preferring cells of room `prefer`; offset in distance units. */
function snapCell(g: Grid, x: number, y: number, prefer: number): { cell: number; d0: number } | null {
  const ci = Math.floor((x - g.x0) / g.cellU);
  const cj = Math.floor((y - g.y0) / g.cellU);
  let best = -1;
  let bd = Infinity;
  for (let pass = 0; pass < 2 && best < 0; pass++) {
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) continue;
        const c = j * g.nx + i;
        const o = g.owner[c];
        if (o < 0 || (pass === 0 && prefer >= 0 && o !== prefer)) continue;
        const d = Math.hypot(g.x0 + (i + 0.5) * g.cellU - x, g.y0 + (j + 0.5) * g.cellU - y);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
    }
  }
  if (best < 0) return null;
  return { cell: best, d0: Math.min(RING - 1, Math.round((bd / g.cellU) * WS)) };
}

// ───────────────────────────────────────── candidates ─────────────────────────────────────────

interface Cand {
  x: number;
  y: number;
  room: number;
  bonus: number;
  /** Reading-order rank (room, y, x). */
  order: number;
  /** Free-standing / column mounted: only in rooms deeper than the travel distance from every wall. */
  interior?: boolean;
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function edgeDist(px: number, py: number, poly: number[]): number {
  let best = Infinity;
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    best = Math.min(best, segDist(px, py, poly[2 * i], poly[2 * i + 1], poly[2 * j], poly[2 * j + 1]));
  }
  return best;
}

function signedArea(poly: number[]): number {
  let s = 0;
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    s += poly[2 * i] * poly[2 * j + 1] - poly[2 * j] * poly[2 * i + 1];
  }
  return s / 2;
}

function genCandidates(ctx: Ctx): Cand[] {
  const out: Cand[] = [];
  const inset = FE_INSET_M / ctx.mpu;
  const clear = MIN_WALL_CLEAR_M / ctx.mpu;
  const step = CAND_STEP_M / ctx.mpu;
  const exitR = EXIT_NEAR_M / ctx.mpu;
  ctx.reqs.forEach((rq, ri) => {
    if (!rq.valid) return;
    const poly = rq.room.polygon;
    const ccw = signedArea(poly) >= 0;
    const corridor = rq.room.roomTypeId === 'corridor' ? 1 : 0;
    const n = poly.length / 2;
    const mine: Cand[] = [];
    const push = (x: number, y: number): void => {
      if (!pointInPolygon(x, y, poly)) return;
      if (edgeDist(x, y, poly) < clear) return;
      let bonus = corridor;
      for (const s of ctx.stairs) {
        if (s.polygon.length < 6) continue;
        if (pointInPolygon(x, y, s.polygon) || edgeDist(x, y, s.polygon) <= exitR) {
          bonus += 2;
          break;
        }
      }
      mine.push({ x, y, room: ri, bonus, order: 0 });
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = poly[2 * i];
      const ay = poly[2 * i + 1];
      const dx = poly[2 * j] - ax;
      const dy = poly[2 * j + 1] - ay;
      const len = Math.hypot(dx, dy);
      if (len < 0.3 / ctx.mpu) continue;
      const nxn = (ccw ? -dy : dy) / len;
      const nyn = (ccw ? dx : -dx) / len;
      const cnt = Math.max(1, Math.round(len / step));
      for (let k = 0; k < cnt; k++) {
        const t = (k + 0.5) / cnt;
        push(ax + dx * t + nxn * inset, ay + dy * t + nyn * inset);
      }
    }
    // rooms deeper than the travel distance from every wall (e.g. a 60 m hall): wall units cannot reach the middle, so
    // interior points (columns, free-standing stands) are added on a 2 m lattice
    {
      const lat = 2 / ctx.mpu;
      const reachU = (rq.travelFt * FT_TO_M - 1.0) / ctx.mpu;
      const b = rq.bounds;
      const inner: { x: number; y: number }[] = [];
      let deep = false;
      for (let y = b.minY + lat / 2; y < b.maxY; y += lat) {
        for (let x = b.minX + lat / 2; x < b.maxX; x += lat) {
          if (!pointInPolygon(x, y, poly)) continue;
          const ed = edgeDist(x, y, poly);
          if (ed > reachU) deep = true;
          if (ed >= 1.0 / ctx.mpu) inner.push({ x, y });
        }
      }
      if (deep) for (const q of inner) mine.push({ x: q.x, y: q.y, room: ri, bonus: 0, order: 0, interior: true });
    }
    if (mine.length === 0) {
      // degenerate room: a point inside it
      const b = rq.bounds;
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      if (pointInPolygon(cx, cy, poly)) mine.push({ x: cx, y: cy, room: ri, bonus: corridor, order: 0 });
      else if (poly.length >= 6) mine.push({ x: (poly[0] + poly[2] + poly[4]) / 3, y: (poly[1] + poly[3] + poly[5]) / 3, room: ri, bonus: corridor, order: 0 });
    }
    out.push(...mine);
  });
  out.sort((a, b) => a.room - b.room || a.y - b.y || a.x - b.x);
  out.forEach((c, i) => (c.order = i));
  return out;
}

// ───────────────────────────────────────── placement ─────────────────────────────────────────

/** Reading order of a room set: room index, then y, then x. */
function readingSort<T extends { x: number; y: number; roomIdx: number }>(arr: T[]): T[] {
  return arr.sort((a, b) => (a.roomIdx < 0 ? 1e9 : a.roomIdx) - (b.roomIdx < 0 ? 1e9 : b.roomIdx) || a.y - b.y || a.x - b.x);
}

function limitInt(travelFt: number, cellM: number, marginM: number): number {
  const m = Math.max(travelFt * FT_TO_M - marginM, travelFt * FT_TO_M * 0.6);
  return Math.floor((m / cellM) * WS);
}

/** Heap of candidate indices ordered by gain desc, bonus desc, reading order asc. */
class CandHeap {
  private a: number[] = [];
  constructor(
    private readonly gain: Float64Array,
    private readonly cands: Cand[]
  ) {}
  get size(): number {
    return this.a.length;
  }
  private better(i: number, j: number): boolean {
    const gi = this.gain[i];
    const gj = this.gain[j];
    if (gi !== gj) return gi > gj;
    const bi = this.cands[i].bonus;
    const bj = this.cands[j].bonus;
    if (bi !== bj) return bi > bj;
    return this.cands[i].order < this.cands[j].order;
  }
  push(i: number): void {
    const a = this.a;
    a.push(i);
    let k = a.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (!this.better(a[k], a[p])) break;
      [a[k], a[p]] = [a[p], a[k]];
      k = p;
    }
  }
  top(): number {
    return this.a[0];
  }
  pop(): number {
    const a = this.a;
    const t = a[0];
    const last = a.pop() as number;
    if (a.length > 0) {
      a[0] = last;
      this.down();
    }
    return t;
  }
  /** Largest stored gain among the two children of the root (an upper bound of every other candidate). */
  secondBound(): number {
    const a = this.a;
    return Math.max(a.length > 1 ? this.gain[a[1]] : 0, a.length > 2 ? this.gain[a[2]] : 0);
  }
  /** The key of the top changed (only ever decreases): restore the order. */
  fixTop(): void {
    this.down();
  }
  private down(): void {
    const a = this.a;
    let k = 0;
    const n = a.length;
    for (;;) {
      const l = 2 * k + 1;
      const r = l + 1;
      let m = k;
      if (l < n && this.better(a[l], a[m])) m = l;
      if (r < n && this.better(a[r], a[m])) m = r;
      if (m === k) break;
      [a[k], a[m]] = [a[m], a[k]];
      k = m;
    }
  }
}

/** Greedy cover on a coarse grid (lazy evaluation). Returns the selected candidate indices in selection order. */
function coverStage(ctx: Ctx, cands: Cand[]): number[] {
  let reqArea = 0;
  for (const q of ctx.reqs) reqArea += q.areaM2;
  const cellM = reqArea <= 3000 ? 1.0 : reqArea <= 12000 ? 1.5 : 2.0;
  const g = buildGrid(ctx, cellM);
  if (!g) return [];
  const R = ctx.rooms.length;
  const margin = 0.5 * g.cellM + 0.3;
  const lim = new Int32Array(R);
  let maxLim = 0;
  for (let r = 0; r < R; r++) {
    lim[r] = limitInt(ctx.reqs[r].travelFt, g.cellM, margin);
    maxLim = Math.max(maxLim, lim[r]);
  }
  const n = g.nx * g.ny;
  // required cells: room cells; covered flag = 1 for everything else
  const covered = new Uint8Array(n);
  let remaining = 0;
  for (let c = 0; c < n; c++) {
    if (g.owner[c] >= 0 && g.owner[c] < R) remaining++;
    else covered[c] = 1;
  }
  // row prefix of required cells (upper bound of the gain: Euclidean disc)
  const stride = g.nx + 1;
  const pre = new Int32Array(g.ny * stride);
  for (let j = 0; j < g.ny; j++) {
    let s = 0;
    for (let i = 0; i < g.nx; i++) {
      if (!covered[j * g.nx + i]) s++;
      pre[j * stride + i + 1] = s;
    }
  }
  const Rc = Math.ceil(maxLim / WS) + 2;
  const bound = (ci: number, cj: number): number => {
    let s = 0;
    for (let dj = -Rc; dj <= Rc; dj++) {
      const j = cj + dj;
      if (j < 0 || j >= g.ny) continue;
      const half = Math.floor(Math.sqrt(Rc * Rc - dj * dj));
      const i0 = Math.max(0, ci - half);
      const i1 = Math.min(g.nx - 1, ci + half);
      if (i1 >= i0) s += pre[j * stride + i1 + 1] - pre[j * stride + i0];
    }
    return s;
  };
  // snap + dedupe by cell
  const cellOf = new Int32Array(cands.length).fill(-1);
  const offOf = new Int32Array(cands.length);
  const byCell = new Map<number, number>();
  cands.forEach((cd, i) => {
    const s = snapCell(g, cd.x, cd.y, cd.room);
    if (!s) return;
    cellOf[i] = s.cell;
    offOf[i] = s.d0;
    const prev = byCell.get(s.cell);
    if (prev === undefined || cd.bonus > cands[prev].bonus || (cd.bonus === cands[prev].bonus && s.d0 < offOf[prev])) byCell.set(s.cell, i);
  });
  let list = [...byCell.values()].sort((a, b) => a - b);
  if (list.length > MAX_COVER_CANDIDATES) {
    const stride = Math.ceil(list.length / MAX_COVER_CANDIDATES);
    list = list.filter((_, k) => k % stride === 0);
  }
  const gain = new Float64Array(cands.length);
  const stamp = new Int32Array(cands.length).fill(-1);
  const heap = new CandHeap(gain, cands);
  for (const i of list) {
    const c = cellOf[i];
    gain[i] = bound(c % g.nx, (c - (c % g.nx)) / g.nx);
    heap.push(i);
  }
  const touched: number[] = [];
  /** Cells a candidate can cover (within the travel limit of their room); filled by its first evaluation. */
  const reach: (Int32Array | undefined)[] = new Array(cands.length);
  const evaluate = (i: number, mark: boolean): number => {
    let cells = reach[i];
    if (!cells) {
      dijkstra(g, [cellOf[i]], [offOf[i]], maxLim, touched);
      const tmp: number[] = [];
      for (let t = 0; t < touched.length; t++) {
        const c = touched[t];
        const o = g.owner[c];
        if (o >= 0 && o < R && g.dist[c] <= lim[o]) tmp.push(c);
      }
      resetDist(g, touched);
      cells = Int32Array.from(tmp);
      reach[i] = cells;
    }
    let cnt = 0;
    for (let t = 0; t < cells.length; t++) {
      const c = cells[t];
      if (covered[c]) continue;
      cnt++;
      if (mark) covered[c] = 1;
    }
    return cnt;
  };
  const picked: number[] = [];
  let round = 0;
  while (heap.size > 0 && remaining > 0) {
    const t = heap.top();
    if (gain[t] <= 0) break;
    if (stamp[t] === round) {
      heap.pop();
      const got = evaluate(t, true);
      remaining -= got;
      picked.push(t);
      round++;
      continue;
    }
    gain[t] = evaluate(t, false);
    stamp[t] = round;
    if (gain[t] > 0 && gain[t] >= LAZY_TOLERANCE * heap.secondBound()) {
      heap.pop();
      remaining -= evaluate(t, true);
      picked.push(t);
      round++;
      continue;
    }
    heap.fixTop();
  }
  return picked;
}

interface FinePlacement {
  /** Candidate indices of the units, in selection order. */
  units: number[];
}

/** Repair on the 0.5 m grid, then the per-room area rule. */
function refineStage(ctx: Ctx, cands: Cand[], picked: number[]): FinePlacement {
  const units = [...picked];
  const g = fineGrid(ctx);
  const R = ctx.rooms.length;
  if (g) {
    const lim = new Int32Array(R);
    let maxLim = 0;
    for (let r = 0; r < R; r++) {
      lim[r] = limitInt(ctx.reqs[r].travelFt, g.cellM, 0);
      maxLim = Math.max(maxLim, lim[r]);
    }
    const n = g.nx * g.ny;
    const best = new Int32Array(n).fill(INF);
    const candSnap: ({ cell: number; d0: number } | null)[] = cands.map((cd) => snapCell(g, cd.x, cd.y, cd.room));
    const touched: number[] = [];
    const applyUnit = (i: number): void => {
      const s = candSnap[i];
      if (!s) return;
      dijkstra(g, [s.cell], [s.d0], maxLim, touched);
      for (let t = 0; t < touched.length; t++) {
        const c = touched[t];
        if (g.dist[c] < best[c]) best[c] = g.dist[c];
      }
      resetDist(g, touched);
    };
    for (const i of units) applyUnit(i);
    const cellCands = new Map<number, number[]>();
    candSnap.forEach((s, i) => {
      if (!s) return;
      const l = cellCands.get(s.cell);
      if (l) l.push(i);
      else cellCands.set(s.cell, [i]);
    });
    const skip = new Uint8Array(n);
    const isUncovered = (c: number): boolean => {
      const o = g.owner[c];
      return o >= 0 && o < R && !skip[c] && best[c] > lim[o];
    };
    let ptr = 0;
    for (let iter = 0; iter < 600; iter++) {
      while (ptr < n && !isUncovered(ptr)) ptr++;
      if (ptr >= n) break;
      const u = ptr;
      const uo = g.owner[u];
      // candidates reachable from the uncovered cell within its limit
      dijkstra(g, [u], [0], lim[uo], touched);
      const reach: { i: number; d: number }[] = [];
      let gx = 0;
      let gy = 0;
      let gn = 0;
      const seen = new Set<number>();
      for (let t = 0; t < touched.length; t++) {
        const c = touched[t];
        if (isUncovered(c) && g.dist[c] <= lim[g.owner[c]]) {
          gx += g.x0 + ((c % g.nx) + 0.5) * g.cellU;
          gy += g.y0 + (Math.floor(c / g.nx) + 0.5) * g.cellU;
          gn++;
        }
        const l = cellCands.get(c);
        if (!l) continue;
        for (const i of l) {
          if (seen.has(i)) continue;
          const d = g.dist[c] + (candSnap[i] as { d0: number }).d0;
          if (d <= lim[uo]) {
            seen.add(i);
            reach.push({ i, d });
          }
        }
      }
      resetDist(g, touched);
      if (gn > 0) {
        gx /= gn;
        gy /= gn;
      }
      let chosen = -1;
      if (reach.length > 0) {
        reach.sort((a, b) => Math.hypot(cands[a.i].x - gx, cands[a.i].y - gy) - Math.hypot(cands[b.i].x - gx, cands[b.i].y - gy) || cands[a.i].order - cands[b.i].order);
        let bestGain = -1;
        for (const r of reach.slice(0, 8)) {
          const s = candSnap[r.i] as { cell: number; d0: number };
          dijkstra(g, [s.cell], [s.d0], maxLim, touched);
          let cnt = 0;
          for (let t = 0; t < touched.length; t++) {
            const c = touched[t];
            if (isUncovered(c) && g.dist[c] <= lim[g.owner[c]]) cnt++;
          }
          resetDist(g, touched);
          const better =
            cnt > bestGain ||
            (cnt === bestGain && chosen >= 0 && (cands[r.i].bonus > cands[chosen].bonus || (cands[r.i].bonus === cands[chosen].bonus && cands[r.i].order < cands[chosen].order)));
          if (better) {
            bestGain = cnt;
            chosen = r.i;
          }
        }
      } else {
        // nothing reaches the cell (e.g. an area without wall candidates): the nearest candidate of its room
        const cx = g.x0 + ((u % g.nx) + 0.5) * g.cellU;
        const cy = g.y0 + (Math.floor(u / g.nx) + 0.5) * g.cellU;
        let bd = Infinity;
        cands.forEach((cd, i) => {
          if (cd.room !== uo || !candSnap[i]) return;
          const d = Math.hypot(cd.x - cx, cd.y - cy);
          if (d < bd - 1e-9) {
            bd = d;
            chosen = i;
          }
        });
      }
      if (chosen < 0) {
        skip[u] = 1;
        continue;
      }
      units.push(chosen);
      applyUnit(chosen);
      if (isUncovered(u)) skip[u] = 1;
    }
  }
  // area rule per connected region (farthest-point sampling); a room without a unit is fine when it is covered
  for (const grp of areaGroups(ctx)) {
    const inGroup = new Set(grp.rooms);
    const need = Math.max(1, Math.ceil(grp.areaFt2 / grp.maxAreaFt2 - 1e-9));
    const mine = cands.map((c, i) => ({ c, i })).filter((q) => inGroup.has(q.c.room));
    if (mine.length === 0) continue;
    const have = (): number[] => units.filter((i) => inGroup.has(cands[i].room));
    while (have().length < need) {
      const cur = have();
      let pick = -1;
      let bestD = -1;
      for (const q of mine) {
        if (cur.includes(q.i)) continue;
        let d = Infinity;
        for (const u of cur) d = Math.min(d, Math.hypot(cands[u].x - q.c.x, cands[u].y - q.c.y));
        if (cur.length === 0) d = q.c.bonus;
        if (d > bestD + 1e-9 || (Math.abs(d - bestD) <= 1e-9 && pick >= 0 && q.c.order < cands[pick].order)) {
          bestD = d;
          pick = q.i;
        }
      }
      if (pick < 0) break;
      units.push(pick);
    }
  }
  return { units };
}

function tagFor(ctx: Ctx, n: number): string {
  return `FE-${ctx.name.trim()}-${String(n).padStart(2, '0')}`;
}

function roomIndexAt(ctx: Ctx, x: number, y: number): number {
  for (let i = 0; i < ctx.reqs.length; i++) {
    const q = ctx.reqs[i];
    if (!q.valid) continue;
    const b = q.bounds;
    if (x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) continue;
    if (pointInPolygon(x, y, q.room.polygon)) return i;
  }
  return -1;
}

/** Recomputes roomId from the polygons, sorts in reading order and renumbers the tags. */
function normalise(ctx: Ctx, units: LevelExtinguisher[]): LevelExtinguisher[] {
  const rows = units.map((u) => {
    const ri = roomIndexAt(ctx, u.x, u.y);
    return { u, roomIdx: ri, x: u.x, y: u.y };
  });
  readingSort(rows);
  return rows.map((r, k) => ({ ...r.u, roomId: r.roomIdx >= 0 ? ctx.reqs[r.roomIdx].room.id : null, tag: tagFor(ctx, k + 1) }));
}

function autoUnits(ctx: Ctx): LevelExtinguisher[] {
  if (ctx.auto) return ctx.auto;
  const cands = genCandidates(ctx);
  let units: LevelExtinguisher[] = [];
  if (cands.length > 0) {
    const picked = coverStage(ctx, cands);
    const fin = refineStage(ctx, cands, picked);
    const uniq = [...new Set(fin.units)];
    const raw: LevelExtinguisher[] = uniq.map((i) => ({
      id: '',
      tag: '',
      x: cands[i].x,
      y: cands[i].y,
      roomId: ctx.reqs[cands[i].room].room.id,
      unitId: ctx.reqs[cands[i].room].unitId,
      manual: false
    }));
    units = normalise(ctx, raw).map((u, k) => ({ ...u, id: `fe-auto-${k + 1}` }));
  }
  ctx.auto = units;
  return units;
}

interface AreaGroup {
  rooms: number[];
  maxAreaFt2: number;
  areaFt2: number;
  names: string;
  centroid: { x: number; y: number };
}

/**
 * Connected walkable regions (rooms joined through shared edges, directly or through a stair area), grouped by the
 * governing max floor area per unit. The area rule (NFPA 10-2022 Table 6.2.1.1) applies per group.
 */
function areaGroups(ctx: Ctx): AreaGroup[] {
  const g = fineGrid(ctx);
  const R = ctx.rooms.length;
  const N = g ? g.N : R;
  const parent = Array.from({ length: N }, (_, i) => i);
  const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a])));
  if (g) for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) if (g.touch[a * N + b]) parent[find(a)] = find(b);
  const map = new Map<string, number[]>();
  ctx.reqs.forEach((q, i) => {
    if (!q.valid) return;
    const key = `${find(i)}|${q.maxAreaFt2}`;
    const l = map.get(key);
    if (l) l.push(i);
    else map.set(key, [i]);
  });
  return [...map.values()]
    .map((rooms) => {
      let area = 0;
      let cx = 0;
      let cy = 0;
      for (const i of rooms) {
        const q = ctx.reqs[i];
        area += q.areaM2 * M2_TO_FT2;
        cx += ((q.bounds.minX + q.bounds.maxX) / 2) * q.areaM2;
        cy += ((q.bounds.minY + q.bounds.maxY) / 2) * q.areaM2;
      }
      const tot = rooms.reduce((s, i) => s + ctx.reqs[i].areaM2, 0) || 1;
      return {
        rooms,
        maxAreaFt2: ctx.reqs[rooms[0]].maxAreaFt2,
        areaFt2: area,
        names: rooms.map((i) => ctx.reqs[i].room.name).slice(0, 3).join(', ') + (rooms.length > 3 ? ` +${rooms.length - 3}` : ''),
        centroid: { x: cx / tot, y: cy / tot }
      };
    })
    .sort((a, b) => a.rooms[0] - b.rooms[0]);
}

const hasExtinguisherSystem = (l: Level): boolean => l.systems.some((s) => s.kind === 'extinguishers');

// ───────────────────────────────────────── public API ─────────────────────────────────────────

/** The automatic layout of the owner level (computed live, whatever the stored layout or systems). */
export function autoPlaceExtinguishers(p: FireProject, levelId: Id): LevelExtinguisher[] {
  return autoUnits(getCtx(p, levelId)).map((u) => ({ ...u }));
}

/**
 * The units of a level: the stored layout once the user edited it, otherwise the automatic layout (only while the owner
 * level has an extinguishers system). Covered (typical) levels return their owner's units. `roomId` is recomputed from the
 * polygons, tags are `FE-<level name>-nn` in reading order.
 */
export function levelExtinguishers(p: FireProject, levelId: Id): LevelExtinguisher[] {
  const ctx = getCtx(p, levelId);
  const stored = ctx.owner.extinguisherLayout;
  if (stored) return normalise(ctx, stored.units);
  if (!hasExtinguisherSystem(ctx.owner)) return [];
  return autoUnits(ctx).map((u) => ({ ...u }));
}

/** Units after an edit: roomId recomputed, reading order, renumbered tags (used by the model's edit functions). */
export function normaliseExtinguishers(p: FireProject, levelId: Id, units: LevelExtinguisher[]): LevelExtinguisher[] {
  return normalise(getCtx(p, levelId), units);
}

/** Default unit type for a new unit at `pt`: the selection of the room that contains it. */
export function defaultExtinguisherUnitId(p: FireProject, levelId: Id, pt: { x: number; y: number }): string {
  const ctx = getCtx(p, levelId);
  const i = roomIndexAt(ctx, pt.x, pt.y);
  return i >= 0 ? ctx.reqs[i].unitId : (ctx.reqs.find((q) => q.valid)?.unitId ?? 'ABC-10');
}

/**
 * Snaps a point to the nearest room wall within 0.6 m, inset 0.15 m into the room; with no wall in reach the point is kept.
 */
export function snapExtinguisherToWall(p: FireProject, levelId: Id, pt: { x: number; y: number }): { x: number; y: number } {
  const ctx = getCtx(p, levelId);
  const reach = FE_SNAP_M / ctx.mpu;
  const inset = FE_INSET_M / ctx.mpu;
  let bd = Infinity;
  let bx = 0;
  let by = 0;
  let bnx = 0;
  let bny = 0;
  let bRoom = -1;
  ctx.reqs.forEach((rq, ri) => {
    if (!rq.valid) return;
    const b = rq.bounds;
    if (pt.x < b.minX - reach || pt.x > b.maxX + reach || pt.y < b.minY - reach || pt.y > b.maxY + reach) return;
    const poly = rq.room.polygon;
    const ccw = signedArea(poly) >= 0;
    const n = poly.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = poly[2 * i];
      const ay = poly[2 * i + 1];
      const dx = poly[2 * j] - ax;
      const dy = poly[2 * j + 1] - ay;
      const l2 = dx * dx + dy * dy;
      if (l2 < 1e-18) continue;
      const t = Math.max(0, Math.min(1, ((pt.x - ax) * dx + (pt.y - ay) * dy) / l2));
      const qx = ax + t * dx;
      const qy = ay + t * dy;
      const d = Math.hypot(pt.x - qx, pt.y - qy);
      if (d < bd - 1e-9) {
        const len = Math.sqrt(l2);
        bd = d;
        bx = qx;
        by = qy;
        bnx = (ccw ? -dy : dy) / len;
        bny = (ccw ? dx : -dx) / len;
        bRoom = ri;
      }
    }
  });
  if (bRoom < 0 || bd > reach) return { x: pt.x, y: pt.y };
  const poly = ctx.reqs[bRoom].room.polygon;
  let x = bx + bnx * inset;
  let y = by + bny * inset;
  if (!pointInPolygon(x, y, poly)) {
    x = bx - bnx * inset;
    y = by - bny * inset;
    if (!pointInPolygon(x, y, poly)) return { x: pt.x, y: pt.y };
  }
  return { x, y };
}

export function extinguisherMountTopMm(unitId: string): number | null {
  const u = FE_CATALOG.find((q) => q.id === unitId);
  if (!u) return null;
  return u.wheeled ? u.heightMm : u.grossWeightLb <= FE_HEAVY_LB ? 1200 : 1000;
}

// ───────────────────────────────────────── coverage check ─────────────────────────────────────────

export interface ExtinguisherGap {
  /** Lower-left corner and size, drawing units. */
  x: number;
  y: number;
  w: number;
  h: number;
  roomId: Id;
}

export interface ExtinguisherCoverage {
  gaps: ExtinguisherGap[];
  checks: DesignCheck[];
  /** Worst walking distance (ft) from a room cell to the nearest unit, over the cells that a unit can reach. */
  worstFt: number;
}

const f1 = (v: number): string => v.toFixed(1);

/**
 * Walking-distance check of the level's units (0.5 m grid, octile metric, touching rooms connected). Checks:
 * fe-walk-travel, fe-area-per-unit, fe-outside-room, fe-mounting; every failing check carries `location`.
 */
export function extinguisherCoverage(p: FireProject, levelId: Id): ExtinguisherCoverage {
  const ctx = getCtx(p, levelId);
  const units = levelExtinguishers(p, levelId);
  const lvName = ctx.name;
  const R = ctx.rooms.length;
  const checks: DesignCheck[] = [];
  const gaps: ExtinguisherGap[] = [];
  let worstFt = 0;
  if (!ctx.reqs.some((q) => q.valid)) return { gaps, checks, worstFt };
  const mk = (id: string, title: string, reference: string, status: DesignCheck['status'], detail: string, location?: { x: number; y: number }): void => {
    checks.push({ id, title: `${title} — ${lvName}`, reference, status, detail: `${detail} ${FE_ASSUMPTION}`, ...(location ? { location } : {}) });
  };

  // ── walking travel
  const g = fineGrid(ctx);
  let failTravel = false;
  let travelDetail = '';
  let travelLoc: { x: number; y: number } | undefined;
  if (g) {
    const n = g.nx * g.ny;
    const lim = new Int32Array(R);
    for (let r = 0; r < R; r++) lim[r] = limitInt(ctx.reqs[r].travelFt, g.cellM, 0);
    const seedC: number[] = [];
    const seedD: number[] = [];
    for (const u of units) {
      if (u.roomId === null) continue;
      const ri = ctx.rooms.findIndex((r) => r.id === u.roomId);
      const s = snapCell(g, u.x, u.y, ri);
      if (!s) continue;
      seedC.push(s.cell);
      seedD.push(s.d0);
    }
    const touched: number[] = [];
    dijkstra(g, seedC, seedD, INF - 1, touched);
    const toFt = (d: number): number => (d / WS) * g.cellM * M_TO_FT;
    let worstD = 0;
    const bad = new Uint8Array(n);
    let badCells = 0;
    let unreachable = 0;
    let worstBad = -1;
    let worstBadD = -1;
    for (let c = 0; c < n; c++) {
      const o = g.owner[c];
      if (o < 0 || o >= R) continue;
      const d = g.dist[c];
      if (d < INF && d > worstD) worstD = d;
      if (d > lim[o]) {
        bad[c] = 1;
        badCells++;
        if (d === INF) unreachable++;
        const key = d === INF ? INF : d;
        if (key > worstBadD) {
          worstBadD = key;
          worstBad = c;
        }
      }
    }
    resetDist(g, touched);
    worstFt = toFt(worstD);
    // merge the uncovered cells into rectangles (row runs of one room, extended while the run repeats)
    interface Rect {
      o: number;
      i0: number;
      i1: number;
      j0: number;
      j1: number;
      cells: number[];
    }
    const rects: Rect[] = [];
    let open = new Map<string, Rect>();
    for (let j = 0; j < g.ny; j++) {
      const next = new Map<string, Rect>();
      let i = 0;
      while (i < g.nx) {
        const c = j * g.nx + i;
        if (!bad[c]) {
          i++;
          continue;
        }
        const o = g.owner[c];
        let e = i;
        while (e + 1 < g.nx && bad[j * g.nx + e + 1] && g.owner[j * g.nx + e + 1] === o) e++;
        const key = `${o}:${i}:${e}`;
        const prev = open.get(key);
        if (prev && prev.j1 === j - 1) {
          prev.j1 = j;
          next.set(key, prev);
        } else {
          const r: Rect = { o, i0: i, i1: e, j0: j, j1: j, cells: [] };
          rects.push(r);
          next.set(key, r);
        }
        i = e + 1;
      }
      open = next;
    }
    let worstRect: Rect | null = null;
    for (const r of rects) {
      const rq = ctx.reqs[r.o];
      const b = rq.bounds;
      const x = Math.max(b.minX, g.x0 + r.i0 * g.cellU);
      const y = Math.max(b.minY, g.y0 + r.j0 * g.cellU);
      const x1 = Math.min(b.maxX, g.x0 + (r.i1 + 1) * g.cellU);
      const y1 = Math.min(b.maxY, g.y0 + (r.j1 + 1) * g.cellU);
      if (x1 <= x || y1 <= y) continue;
      gaps.push({ x, y, w: x1 - x, h: y1 - y, roomId: rq.room.id });
      if (worstBad >= 0) {
        const wi = worstBad % g.nx;
        const wj = (worstBad - wi) / g.nx;
        if (wi >= r.i0 && wi <= r.i1 && wj >= r.j0 && wj <= r.j1 && g.owner[worstBad] === r.o) worstRect = r;
      }
    }
    gaps.sort((a, b) => a.y - b.y || a.x - b.x);
    if (badCells > 0) {
      failTravel = true;
      const cellM2 = g.cellM * g.cellM;
      const wr = worstRect as Rect | null;
      const rq = worstBad >= 0 ? ctx.reqs[g.owner[worstBad]] : null;
      if (wr) {
        const b = ctx.reqs[wr.o].bounds;
        travelLoc = {
          x: (Math.max(b.minX, g.x0 + wr.i0 * g.cellU) + Math.min(b.maxX, g.x0 + (wr.i1 + 1) * g.cellU)) / 2,
          y: (Math.max(b.minY, g.y0 + wr.j0 * g.cellU) + Math.min(b.maxY, g.y0 + (wr.j1 + 1) * g.cellU)) / 2
        };
      } else if (worstBad >= 0) {
        travelLoc = { x: g.x0 + ((worstBad % g.nx) + 0.5) * g.cellU, y: g.y0 + (Math.floor(worstBad / g.nx) + 0.5) * g.cellU };
      }
      const worstTxt =
        worstBadD >= INF || units.length === 0
          ? `no extinguisher can be reached from ${rq ? `"${rq.room.name}"` : 'part of the floor'}`
          : `worst walking distance ${f1(toFt(worstBadD))} ft (${f1(toFt(worstBadD) * FT_TO_M)} m) in "${rq?.room.name}" against ${rq?.travelFt} ft allowed`;
      travelDetail = `${gaps.length} gap area(s) totalling ${f1(badCells * cellM2)} m² are beyond the allowed walking travel distance to the nearest extinguisher (${unreachable > 0 ? `${f1(unreachable * cellM2)} m² unreachable; ` : ''}${worstTxt}).`;
    } else {
      travelDetail = `All ${f1(ctx.reqs.reduce((s, q) => s + q.areaM2, 0))} m² of room floor is within the allowed walking travel distance of a unit; worst ${f1(worstFt)} ft (${f1(worstFt * FT_TO_M)} m) against ${Math.max(...ctx.reqs.filter((q) => q.valid).map((q) => q.travelFt))} ft at most (Class A 75 ft, Class B 30 / 50 ft).`;
    }
  }
  // units that are not on a wall (rooms deeper than the travel distance from every wall)
  const freeStanding = units.filter((u) => {
    const q = ctx.reqs.find((r) => r.room.id === u.roomId);
    return !!q && edgeDist(u.x, u.y, q.room.polygon) * ctx.mpu > 0.5;
  });
  if (freeStanding.length > 0) {
    travelDetail += ` ${freeStanding.length} unit(s) are away from the walls (the room is deeper than the travel distance from every wall): mount them on columns or free-standing stands along the path of travel (NFPA 10-2022 §6.1.3).`;
  }
  mk(
    'fe-walk-travel',
    'Walking travel distance to the nearest extinguisher',
    'NFPA 10-2022 Table 6.2.1.1, Table 6.3.1.1; §6.1.3 (conspicuous, along normal paths of travel, near exits)',
    failTravel ? 'fail' : 'pass',
    travelDetail,
    travelLoc
  );

  // ── area per unit (per connected walkable region, grouped by the governing max area per unit)
  const perRoom = new Map<Id, number>();
  for (const u of units) if (u.roomId !== null) perRoom.set(u.roomId, (perRoom.get(u.roomId) ?? 0) + 1);
  const groups = areaGroups(ctx);
  const short: { name: string; have: number; need: number; maxArea: number; at: { x: number; y: number } }[] = [];
  for (const grp of groups) {
    const have = grp.rooms.reduce((s, i) => s + (perRoom.get(ctx.reqs[i].room.id) ?? 0), 0);
    const need = Math.max(1, Math.ceil(grp.areaFt2 / grp.maxAreaFt2 - 1e-9));
    if (have < need) short.push({ name: grp.names, have, need, maxArea: grp.maxAreaFt2, at: grp.centroid });
  }
  mk(
    'fe-area-per-unit',
    'Floor area per extinguisher',
    'NFPA 10-2022 Table 6.2.1.1 (max floor area per extinguisher, not more than 11 250 ft²)',
    short.length ? 'fail' : 'pass',
    short.length
      ? `${short.length} connected region(s) have fewer units than the area rule needs: ${short
          .slice(0, 6)
          .map((s) => `[${s.name}] ${s.have} of ${s.need} (≤ ${Math.round(s.maxArea)} ft² each)`)
          .join('; ')}${short.length > 6 ? '; …' : ''}.`
      : `Each of the ${groups.length} connected region(s) has at least ceil(region area / max area per unit) units (max ${FE_MAX_AREA_PER_UNIT_FT2} ft² per extinguisher; the limit of the selected unit applies).`,
    short.length ? short[0].at : undefined
  );

  // ── units outside every room
  const outside = units.filter((u) => u.roomId === null);
  mk(
    'fe-outside-room',
    'Extinguishers inside a room',
    'NFPA 10-2022 §6.1.3 (located along normal paths of travel, conspicuous and accessible)',
    outside.length ? 'fail' : 'pass',
    outside.length
      ? `${outside.length} unit(s) are outside every room (${outside.slice(0, 6).map((u) => u.tag).join(', ')}); move them onto a wall.`
      : `All ${units.length} unit(s) are inside a room.`,
    outside.length ? { x: outside[0].x, y: outside[0].y } : undefined
  );

  // ── mounting height
  let mountOk = true;
  const tops = new Set<number>();
  let minBottom = Infinity;
  let badUnit: LevelExtinguisher | null = null;
  for (const u of units) {
    const ut = FE_CATALOG.find((q) => q.id === u.unitId);
    const top = extinguisherMountTopMm(u.unitId);
    if (!ut || top === null) {
      mountOk = false;
      badUnit = badUnit ?? u;
      continue;
    }
    tops.add(top);
    const lim = ut.wheeled ? Infinity : ut.grossWeightLb <= FE_HEAVY_LB ? FE_LIGHT_MOUNT_TOP_MAX_MM : FE_HEAVY_MOUNT_TOP_MAX_MM;
    const bottom = top - ut.heightMm;
    if (!ut.wheeled) minBottom = Math.min(minBottom, bottom);
    if (top > lim || (!ut.wheeled && bottom < FE_MIN_BOTTOM_CLEARANCE_MM)) {
      mountOk = false;
      badUnit = badUnit ?? u;
    }
  }
  mk(
    'fe-mounting',
    'Mounting height and bottom clearance',
    'NFPA 10-2022 §6.1.3.8',
    mountOk ? 'pass' : 'fail',
    units.length === 0
      ? 'No units on the level.'
      : `top of unit at ${[...tops].sort((a, b) => a - b).join(' / ')} mm (limits ${FE_LIGHT_MOUNT_TOP_MAX_MM} mm for ≤ ${FE_HEAVY_LB} lb, ${FE_HEAVY_MOUNT_TOP_MAX_MM} mm above); bottom clearance ≥ ${Number.isFinite(minBottom) ? minBottom : '-'} mm (min ${FE_MIN_BOTTOM_CLEARANCE_MM} mm).`,
    badUnit ? { x: badUnit.x, y: badUnit.y } : undefined
  );
  return { gaps, checks, worstFt };
}

// ───────────────────────────────────────── overlay ─────────────────────────────────────────

/** Level-canvas / DXF overlay: an FP-EQ-EXT symbol per unit (layer FP-EXT) and the walking-travel gaps (FP-EXT-GAP). */
export function extinguisherOverlay(p: FireProject, levelId: Id): OverlayPrimitive[] {
  const ctx = getCtx(p, levelId);
  if (!ctx.owner.extinguisherLayout && !hasExtinguisherSystem(ctx.owner)) return [];
  const units = levelExtinguishers(p, levelId);
  const out: OverlayPrimitive[] = [];
  for (const u of units) {
    const ut = FE_CATALOG.find((q) => q.id === u.unitId);
    const top = extinguisherMountTopMm(u.unitId);
    out.push({
      kind: 'symbol',
      levelId,
      layer: 'FP-EXT',
      block: 'FP-EQ-EXT',
      center: { x: u.x, y: u.y },
      rotationDeg: 0,
      sizeM: PLAN_UNIT_M,
      attrs: {
        TAG: u.tag,
        UNIT: u.unitId,
        RATING: ut?.ratingText ?? '',
        REMARKS: top === null ? '' : `TOP ${top} MM AFF`
      }
    });
  }
  const cov = extinguisherCoverage(p, levelId);
  for (const gp of cov.gaps) {
    out.push({
      kind: 'polygon',
      levelId,
      layer: 'FP-EXT-GAP',
      points: [gp.x, gp.y, gp.x + gp.w, gp.y, gp.x + gp.w, gp.y + gp.h, gp.x, gp.y + gp.h]
    });
  }
  return out;
}
