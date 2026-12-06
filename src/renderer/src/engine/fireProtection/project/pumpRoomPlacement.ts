/**
 * Pump room & tank placement on the project's level drawings (sub-project 2): rect corners, tank wall,
 * given pump room size, suction route and the overlay primitives drawn on the levels.
 *
 * Room frame (millimetres, as the pump-room engine): origin at the end of the tank wall, x away from the tank
 * wall into the room, y along the tank wall. Right-handed (x cross y = +z) unless `mirror`, then left-handed.
 * With the default tank wall (edge 3) and no mirror the frame is the rect's own (u, v) frame.
 */
import type { FireDesignResult, LayoutPose, PipeSegment2D, TankPlacement, ValveKind } from '../fpTypes';
import type { FireProject, Id, Level, OverlayLayer, OverlayPrimitive, RectEdge, RectPlacement, SuctionRoute } from './fireProjectTypes';
import { resolveLevel } from './fireProjectModel';
import { alignAngleDeg, alignInverse, alignMap, alignScale, flatToPts, resolveEdge } from './pumpRoomGeometry';
import type { Pt } from '../pumpRoom/geom';
import { givenSizeForEdge, poseFrame } from '../pumpRoom/pumpRoomFrame';

type V = { x: number; y: number };

const dot = (a: V, b: V): number => a.x * b.x + a.y * b.y;
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Level drawing scale (metres per drawing unit); 0.001 when the level has no drawing. */
function mpuOf(p: FireProject, levelId: Id): number {
  return resolveLevel(p, levelId).drawing?.metresPerUnit ?? 0.001;
}

function levelOf(p: FireProject, levelId: Id): Level | undefined {
  return p.levels.find((l) => l.id === levelId);
}

/** Corners c0..c3 (flat [x0, y0, …], drawing units): c1 = c0 + L·u, c2 = c1 + W·v, c3 = c0 + W·v. */
export function rectCorners(r: RectPlacement, metresPerUnit: number): number[] {
  const c = Math.cos(r.angleRad);
  const s = Math.sin(r.angleRad);
  const l = r.lengthM / metresPerUnit;
  const w = r.widthM / metresPerUnit;
  const c0 = { x: r.origin.x, y: r.origin.y };
  const c1 = { x: c0.x + l * c, y: c0.y + l * s };
  const c2 = { x: c1.x - w * s, y: c1.y + w * c };
  const c3 = { x: c0.x - w * s, y: c0.y + w * c };
  return [c0.x, c0.y, c1.x, c1.y, c2.x, c2.y, c3.x, c3.y];
}

function pt(corners: number[], i: number): V {
  return { x: corners[2 * i], y: corners[2 * i + 1] };
}

function roomCorners(p: FireProject): number[] | null {
  const pr = p.pumpRoom;
  if (!pr.rect || !pr.levelId) return null;
  return rectCorners(pr.rect, mpuOf(p, pr.levelId));
}

function tankCorners(p: FireProject): number[] | null {
  if (!p.tank) return null;
  return rectCorners(p.tank.rect, mpuOf(p, p.tank.levelId));
}

/** The pump room polygon on the level, in level drawing units (the room polygon mapped through the alignment); null until drawn. */
export function roomPolygonUnits(p: FireProject): Pt[] | null {
  const pr = p.pumpRoom;
  if (!pr.levelId) return null;
  if (pr.roomPolygon && pr.roomPolygon.length >= 6) return flatToPts(pr.roomPolygon).map(alignMap(pr.alignment));
  const c = roomCorners(p);
  return c ? flatToPts(c) : null;
}

/** The tank outline on the level, in level drawing units: the polygon (mapped when drawn on the pump room drawing), else the rect. */
export function tankPolygonUnits(p: FireProject): Pt[] | null {
  const t = p.tank;
  if (!t) return null;
  if (t.polygon && t.polygon.length >= 6) {
    const pts = flatToPts(t.polygon);
    return t.onPumpRoomDrawing ? pts.map(alignMap(p.pumpRoom.alignment)) : pts;
  }
  return flatToPts(tankCorners(p)!);
}

const mmPts = (pts: Pt[], mpu: number): Pt[] => pts.map(([x, y]) => [x * mpu * 1000, y * mpu * 1000] as Pt);

/** Tank wall: the override, else the room edge whose midpoint is nearest the tank centre (levels ignored), else edge 3. */
export function resolveTankWall(p: FireProject): RectEdge {
  const pr = p.pumpRoom;
  if (pr.tankWall !== 'auto') return pr.tankWall;
  const room = roomCorners(p);
  const tank = tankCorners(p);
  if (!room || !tank) return 3;
  const centre: V = { x: 0, y: 0 };
  for (let i = 0; i < 4; i++) {
    centre.x += tank[2 * i] / 4;
    centre.y += tank[2 * i + 1] / 4;
  }
  let best: RectEdge = 3;
  let bestD = Infinity;
  for (const k of [0, 1, 2, 3] as RectEdge[]) {
    const a = pt(room, k);
    const b = pt(room, (k + 1) % 4);
    const d = Math.hypot((a.x + b.x) / 2 - centre.x, (a.y + b.y) / 2 - centre.y);
    if (d < bestD - 1e-9) {
      bestD = d;
      best = k;
    }
  }
  return best;
}

/** Placement override, else level elevation < 0 → underground, roof level → elevated-roof, else ground. */
export function resolveTankPlacement(p: FireProject): TankPlacement {
  const t = p.tank;
  if (!t) return 'ground';
  if (t.placement !== 'auto') return t.placement;
  const l = levelOf(p, t.levelId);
  if (l && l.elevationM < 0) return 'underground';
  if (l && l.isRoof) return 'elevated-roof';
  return 'ground';
}

/** Pump room size handed to the engine: length ⟂ the tank wall, width along it, clear height. null until drawn. */
export function givenPumpRoomDims(p: FireProject): { lengthMm: number; widthMm: number; clearHeightMm: number } | null {
  const pr = p.pumpRoom;
  if (!pr.rect || !pr.levelId) return null;
  const l = levelOf(p, pr.levelId);
  const poly = roomPolygonUnits(p);
  if (pr.roomPolygon && poly) {
    const mpu = mpuOf(p, pr.levelId);
    const polyMm = mmPts(poly, mpu);
    const tankU = tankPolygonUnits(p);
    const edge = resolveEdge(poly, tankU ?? undefined, mpu, pr.tankWallEdge);
    const size = givenSizeForEdge(polyMm, edge);
    const clear = pr.clearHeightM ?? (l ? l.floorToFloorM - 0.5 : 3.0);
    return { lengthMm: size.lengthMm, widthMm: size.widthMm, clearHeightMm: Math.round(clear * 1000) };
  }
  const k = resolveTankWall(p);
  const horizontalIsLength = k === 1 || k === 3; // edges 1 and 3 are the width sides → the room length is perpendicular to them
  const lengthM = horizontalIsLength ? pr.rect.lengthM : pr.rect.widthM;
  const widthM = horizontalIsLength ? pr.rect.widthM : pr.rect.lengthM;
  const clearM = pr.clearHeightM ?? (l ? l.floorToFloorM - 0.5 : 3.0);
  return { lengthMm: Math.round(lengthM * 1000), widthMm: Math.round(widthM * 1000), clearHeightMm: Math.round(clearM * 1000) };
}

export interface RoomFrame {
  levelId: Id;
  mpu: number;
  origin: V;
  ex: V;
  ey: V;
  /** Tank wall A→B endpoints and unit direction (drawing units). */
  wallA: V;
  wallB: V;
  wallDir: V;
  to: (xMm: number, yMm: number) => V;
}

function roomFrame(p: FireProject, pose?: LayoutPose): RoomFrame | null {
  const pr = p.pumpRoom;
  if (!pr.rect || !pr.levelId) return null;
  const mpu = mpuOf(p, pr.levelId);
  const poly = roomPolygonUnits(p);
  if (!poly) return null;
  const tankU = tankPolygonUnits(p) ?? undefined;
  const stored = pose ?? pr.layoutPose ?? undefined;
  const edge = stored && stored.edge >= 0 && stored.edge < poly.length ? stored.edge : resolveEdge(poly, tankU, mpu, pr.tankWallEdge);
  const f = poseFrame(mmPts(poly, mpu), { edge, mirror: stored ? stored.mirror : pr.mirror, offsetMm: stored ? stored.offsetMm : 0 });
  const unit = 1000 * mpu;
  const A = poly[edge];
  const B = poly[(edge + 1) % poly.length];
  const len = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
  const origin: V = { x: f.origin[0] / unit, y: f.origin[1] / unit };
  const ex: V = { x: f.ex[0], y: f.ex[1] };
  const ey: V = { x: f.ey[0], y: f.ey[1] };
  const to = (xMm: number, yMm: number): V => ({
    x: origin.x + (xMm / 1000 / mpu) * ex.x + (yMm / 1000 / mpu) * ey.x,
    y: origin.y + (xMm / 1000 / mpu) * ex.y + (yMm / 1000 / mpu) * ey.y
  });
  return {
    levelId: pr.levelId,
    mpu,
    origin,
    ex,
    ey,
    wallA: { x: A[0], y: A[1] },
    wallB: { x: B[0], y: B[1] },
    wallDir: { x: (B[0] - A[0]) / len, y: (B[1] - A[1]) / len },
    to
  };
}

/** The pump-room frame (room millimetres → drawing units of the pump-room level) of the laid out pose; null until the room is drawn. */
export function pumpRoomFrame(p: FireProject, pose?: LayoutPose): RoomFrame | null {
  return roomFrame(p, pose);
}

/** Suction route tank → pump room, drawn on the pump-room level; null when the pump room or the tank is missing. */
export function suctionRoute(p: FireProject): SuctionRoute | null {
  const t = p.tank;
  const f = roomFrame(p);
  const tank = tankCorners(p);
  if (!t || !f || !tank) return null;
  const sameLevel = t.levelId === f.levelId;
  const wallLen = Math.hypot(f.wallB.x - f.wallA.x, f.wallB.y - f.wallA.y);

  if (sameLevel) {
    // adjacent: a tank edge parallel to the tank wall, ≤ 0.6 m away (perpendicular), overlapping ≥ 1.0 m
    let best: { gap: number; mid: number; edge: [V, V] } | null = null;
    for (let i = 0; i < 4; i++) {
      const a = pt(tank, i);
      const b = pt(tank, (i + 1) % 4);
      const el = Math.hypot(b.x - a.x, b.y - a.y);
      if (el === 0) continue;
      const dir: V = { x: (b.x - a.x) / el, y: (b.y - a.y) / el };
      if (Math.abs(dot(dir, f.wallDir)) < 0.999) continue;
      const nrm: V = { x: -f.wallDir.y, y: f.wallDir.x };
      const gap = Math.abs(dot({ x: a.x - f.wallA.x, y: a.y - f.wallA.y }, nrm)) * f.mpu;
      if (gap > 0.6 + 1e-9) continue;
      const ta = dot({ x: a.x - f.wallA.x, y: a.y - f.wallA.y }, f.wallDir);
      const tb = dot({ x: b.x - f.wallA.x, y: b.y - f.wallA.y }, f.wallDir);
      const lo = Math.max(0, Math.min(ta, tb));
      const hi = Math.min(wallLen, Math.max(ta, tb));
      if ((hi - lo) * f.mpu < 1.0 - 1e-9) continue;
      if (!best || gap < best.gap) best = { gap, mid: (lo + hi) / 2, edge: [a, b] };
    }
    if (best) {
      const onWall: V = { x: f.wallA.x + best.mid * f.wallDir.x, y: f.wallA.y + best.mid * f.wallDir.y };
      const nrm: V = { x: -f.wallDir.y, y: f.wallDir.x };
      const off = dot({ x: best.edge[0].x - f.wallA.x, y: best.edge[0].y - f.wallA.y }, nrm);
      const onTank: V = { x: onWall.x + off * nrm.x, y: onWall.y + off * nrm.y };
      return { adjacent: true, points: [onTank.x, onTank.y, onWall.x, onWall.y], lengthM: 0, elbows90: 0 };
    }
  }

  // remote: from the midpoint of the tank edge nearest the tank-wall midpoint, L-shaped (along y, then along x) in the room frame
  const wallMid: V = { x: (f.wallA.x + f.wallB.x) / 2, y: (f.wallA.y + f.wallB.y) / 2 };
  let start: V = pt(tank, 0);
  let bestD = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = pt(tank, i);
    const b = pt(tank, (i + 1) % 4);
    const m: V = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const d = Math.hypot(m.x - wallMid.x, m.y - wallMid.y);
    if (d < bestD - 1e-9) {
      bestD = d;
      start = m;
    }
  }
  const delta: V = { x: wallMid.x - start.x, y: wallMid.y - start.y };
  const dy = dot(delta, f.ey);
  const dx = dot(delta, f.ex);
  const corner: V = { x: start.x + dy * f.ey.x, y: start.y + dy * f.ey.y };
  const horizontalM = (Math.abs(dx) + Math.abs(dy)) * f.mpu;
  const tl = levelOf(p, t.levelId);
  const pl = levelOf(p, f.levelId);
  const vertical = tl && pl ? Math.abs(tl.elevationM + t.floorOffsetM - pl.elevationM) : 0;
  return {
    adjacent: false,
    points: [start.x, start.y, corner.x, corner.y, wallMid.x, wallMid.y],
    lengthM: r3(horizontalM + vertical),
    elbows90: 2 + (sameLevel ? 0 : 2)
  };
}

// ---------------------------------------------------------------------------------------------
// overlay
// ---------------------------------------------------------------------------------------------

const VALVE_SYMBOL_M = 0.06;
const VALVE_BLOCK: Record<ValveKind, string> = {
  'os&y-gate': 'FP-VLV-OSY',
  check: 'FP-VLV-CHK',
  relief: 'FP-VLV-RLF',
  'circulation-relief': 'FP-VLV-RLF',
  'flow-meter': 'FP-DEV-FM',
  'pressure-gauge': 'FP-DEV-PG',
  'eccentric-reducer': 'FP-FIT-RED-ECC',
  'concentric-increaser': 'FP-FIT-RED-CON',
  'hose-valve': 'FP-VLV-HOSE25',
  'ball-valve': 'FP-VLV-BALL',
  'flexible-coupling': 'FP-DEV-FLEX',
  'tamper-switch': 'FP-DEV-TS',
  'sensing-check': 'FP-VLV-CHK'
};

const PIPE_LAYER: Record<PipeSegment2D['service'], OverlayLayer> = {
  suction: 'FP-PIPE-SUCTION',
  discharge: 'FP-PIPE-DISCHARGE',
  jockey: 'FP-PIPE-DISCHARGE',
  test: 'FP-PIPE-TEST',
  relief: 'FP-PIPE-TEST',
  drain: 'FP-PIPE-DRAIN',
  sensing: 'FP-PIPE-SENSING',
  fuel: 'FP-ROOM',
  exhaust: 'FP-ROOM'
};

/** Pump room and tank drawn on the levels (drawing units, one primitive list for all levels; each carries its levelId). */
export function pumpRoomOverlay(p: FireProject, result: FireDesignResult): OverlayPrimitive[] {
  const out: OverlayPrimitive[] = [];
  const room = result.room;
  const f = roomFrame(p, room.pose);

  if (f) {
    const L = f.levelId;
    const mm = (v: number): number => v / 1000 / f.mpu;
    const flat = (pts: [number, number][]): number[] => pts.flatMap(([x, y]) => {
      const q = f.to(x, y);
      return [q.x, q.y];
    });
    const rectPoly = (r: { x: number; y: number; w: number; h: number }): number[] =>
      flat([[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]]);
    const text = (layer: OverlayLayer, x: number, y: number, s: string, heightMm: number, dashed?: boolean): void => {
      const q = f.to(x, y);
      out.push({ kind: 'text', levelId: L, layer, center: q, text: s, height: mm(heightMm), ...(dashed ? { dashed: true } : {}) });
    };

    // FP-ROOM: the drawn room and its title
    const drawn = roomPolygonUnits(p)!.flatMap(([x, y]) => [x, y]);
    out.push({ kind: 'polygon', levelId: L, layer: 'FP-ROOM', points: drawn });
    const cx = room.lengthMm / 2;
    const cy = room.widthMm / 2;
    text('FP-ROOM', cx, cy, `FIRE PUMP ROOM — ${room.fireRatingHours} h rated (IBC §913.2.1)`, 300);

    // FP-EQUIP: equipment, pads and tags
    for (const e of room.equipment) {
      if (e.pad) out.push({ kind: 'polygon', levelId: L, layer: 'FP-EQUIP', points: rectPoly(e.pad) });
      out.push({ kind: 'polygon', levelId: L, layer: 'FP-EQUIP', points: rectPoly(e.rect) });
      text('FP-EQUIP', e.rect.x + e.rect.w / 2, e.rect.y + e.rect.h / 2, e.tag, 200);
    }

    // pipes by service (+ sensing lines)
    for (const s of room.pipes) {
      out.push({ kind: 'polyline', levelId: L, layer: PIPE_LAYER[s.service], points: flat(s.points), ...(s.unrouted ? { dashed: true } : {}) });
    }
    for (const s of room.sensingLines) {
      out.push({ kind: 'polyline', levelId: L, layer: 'FP-PIPE-SENSING', points: flat(s.points) });
    }

    // valves: a small circle plus the tag shifted towards the room centre (keeps the tag inside the room)
    for (const v of room.valves) {
      const q = f.to(v.x, v.y);
      // library block at the valve, turned to the pipe run through it (the frame may be rotated or mirrored on the level)
      const run = f.to(v.x + Math.cos((v.angleDeg * Math.PI) / 180), v.y + Math.sin((v.angleDeg * Math.PI) / 180));
      out.push({
        kind: 'symbol',
        levelId: L,
        layer: 'FP-VALVE',
        block: VALVE_BLOCK[v.kind],
        center: q,
        rotationDeg: (Math.atan2(run.y - q.y, run.x - q.x) * 180) / Math.PI,
        sizeM: VALVE_SYMBOL_M,
        attrs: { TAG: v.tag, SIZE: `${v.sizeIn}"`, REMARKS: v.service.toUpperCase() }
      });
      const dx = cx - v.x;
      const dy = cy - v.y;
      const n = Math.hypot(dx, dy) || 1;
      text('FP-VALVE', v.x + (dx / n) * 180, v.y + (dy / n) * 180, v.tag, 150);
    }

    // FP-PIPE-DRAIN: trench (one rectangle per segment) and drainage sump
    const tw = room.trench.widthMm / 2;
    const path = room.trench.path;
    for (let i = 0; i + 1 < path.length; i++) {
      const [x0, y0] = path[i];
      const [x1, y1] = path[i + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len === 0) continue;
      const nx = (-(y1 - y0) / len) * tw;
      const ny = ((x1 - x0) / len) * tw;
      out.push({
        kind: 'polygon',
        levelId: L,
        layer: 'FP-PIPE-DRAIN',
        points: flat([[x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny]])
      });
    }
    out.push({ kind: 'polygon', levelId: L, layer: 'FP-PIPE-DRAIN', points: rectPoly(room.drainageSump.rect) });

    // doors and louvers: lines on their walls (x / y is the opening centre on the wall)
    const wallLine = (o: { x: number; y: number; widthMm: number; wall: 'east' | 'north' | 'south'; edge?: number }): number[] => {
      const h = o.widthMm / 2;
      if (o.edge !== undefined && room.outline && room.outline.length >= 3) {
        const a = room.outline[o.edge % room.outline.length];
        const b = room.outline[(o.edge + 1) % room.outline.length];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const dx = ((b[0] - a[0]) / l) * h;
        const dy = ((b[1] - a[1]) / l) * h;
        return flat([[o.x - dx, o.y - dy], [o.x + dx, o.y + dy]]);
      }
      if (o.wall === 'east') return flat([[room.lengthMm, o.y - h], [room.lengthMm, o.y + h]]);
      const y = o.wall === 'north' ? room.widthMm : 0;
      return flat([[o.x - h, y], [o.x + h, y]]);
    };
    for (const d of room.doors) out.push({ kind: 'line', levelId: L, layer: 'FP-ROOM', points: wallLine(d) });
    for (const lv of room.louvers) out.push({ kind: 'line', levelId: L, layer: 'FP-ROOM', points: wallLine(lv), dashed: true });

    // FP-DIM: room length and width, lines 500 mm outside the room
    const dimLine = (a: [number, number], b: [number, number]): void => {
      out.push({ kind: 'line', levelId: L, layer: 'FP-DIM', points: flat([a, b]) });
    };
    dimLine([0, -500], [room.lengthMm, -500]);
    text('FP-DIM', room.lengthMm / 2, -800, `${(room.lengthMm / 1000).toFixed(2)} m`, 250);
    dimLine([room.lengthMm + 500, 0], [room.lengthMm + 500, room.widthMm]);
    text('FP-DIM', room.lengthMm + 900, room.widthMm / 2, `${(room.widthMm / 1000).toFixed(2)} m`, 250);

    // FP-MIN: minimum room, only when the drawn room is too small
    if (!room.fit.fits) {
      const { minLengthMm: ml, minWidthMm: mw } = room.fit;
      out.push({ kind: 'polygon', levelId: L, layer: 'FP-MIN', points: flat([[0, 0], [ml, 0], [ml, mw], [0, mw]]), dashed: true });
      text('FP-MIN', ml / 2, mw + 300, `MINIMUM ROOM ${(ml / 1000).toFixed(2)} × ${(mw / 1000).toFixed(2)} m (NFPA 20 §4.14 / NFPA 70 §110.26)`, 250, true);
    }
  }

  // suction route (pump-room level)
  const route = suctionRoute(p);
  if (route && f) {
    out.push({ kind: 'polyline', levelId: f.levelId, layer: 'FP-PIPE-SUCTION', points: route.points });
  }

  // tank
  const t = p.tank;
  const tc = tankCorners(p);
  if (t && tc) {
    const tank = result.tank;
    const mpu = mpuOf(p, t.levelId);
    const L = t.levelId;
    const mm = (v: number): number => v / 1000 / mpu;
    const c0 = pt(tc, 0);
    const c1 = pt(tc, 1);
    const c3 = pt(tc, 3);
    const lenU = Math.hypot(c1.x - c0.x, c1.y - c0.y) || 1;
    const lenV = Math.hypot(c3.x - c0.x, c3.y - c0.y) || 1;
    const u: V = { x: (c1.x - c0.x) / lenU, y: (c1.y - c0.y) / lenU };
    const v: V = { x: (c3.x - c0.x) / lenV, y: (c3.y - c0.y) / lenV };
    const centre: V = { x: (tc[0] + tc[4]) / 2, y: (tc[1] + tc[5]) / 2 };
    // long axis a (along the rect's longer side) and short axis b
    const a = lenU >= lenV ? u : v;
    const b = lenU >= lenV ? v : u;
    // origin corner = the end of the internal outline nearest the pump room's tank wall (pump-room wall / south, as the engine)
    let ex = a;
    let ey = b;
    let originAtLow = { a: -1, b: -1 };
    if (f) {
      const wm: V = { x: (f.wallA.x + f.wallB.x) / 2 - centre.x, y: (f.wallA.y + f.wallB.y) / 2 - centre.y };
      const sa = dot(wm, a) >= 0 ? 1 : -1;
      const sb = dot(wm, b) >= 0 ? 1 : -1;
      ex = { x: -sa * a.x, y: -sa * a.y };
      ey = { x: -sb * b.x, y: -sb * b.y };
      originAtLow = { a: sa, b: sb };
    } else {
      originAtLow = { a: -1, b: -1 };
    }
    const Lu = tank.internalLengthM * 1000;
    const Wu = tank.internalWidthM * 1000;
    const o: V = {
      x: centre.x + originAtLow.a * mm(Lu / 2) * a.x + originAtLow.b * mm(Wu / 2) * b.x,
      y: centre.y + originAtLow.a * mm(Lu / 2) * a.y + originAtLow.b * mm(Wu / 2) * b.y
    };
    const T = (x: number, y: number): V => ({
      x: o.x + mm(x) * ex.x + mm(y) * ey.x,
      y: o.y + mm(x) * ex.y + mm(y) * ey.y
    });
    const flatT = (pts: [number, number][]): number[] => pts.flatMap(([x, y]) => {
      const q = T(x, y);
      return [q.x, q.y];
    });

    if (t.polygon && t.polygon.length >= 6) {
      out.push({ kind: 'polygon', levelId: L, layer: 'FP-TANK', points: tankPolygonUnits(p)!.flatMap(([x, y]) => [x, y]) });
    }
    out.push({ kind: 'polygon', levelId: L, layer: 'FP-TANK', points: flatT([[0, 0], [Lu, 0], [Lu, Wu], [0, Wu]]) });
    // compartment dividers
    const n = tank.compartments;
    const divMm = tank.wallThicknessMm;
    const Lc = (Lu - (n - 1) * divMm) / n;
    for (let c = 1; c < n; c++) {
      const x = c * Lc + (c - 0.5) * divMm;
      out.push({ kind: 'line', levelId: L, layer: 'FP-TANK', points: flatT([[x, 0], [x, Wu]]) });
    }
    // sump pits at the pump-room wall (one per main pump), clamped inside the tank
    const nPumps = result.pumps.mainPumps.length;
    const pitL = Math.min(tank.sump.pitLengthMm, Lu);
    const pitW = Math.min(tank.sump.pitWidthMm, Wu);
    for (let i = 0; i < nPumps; i++) {
      const yc = Math.min(Math.max(((i + 1) / (nPumps + 1)) * Wu, pitW / 2), Wu - pitW / 2);
      out.push({
        kind: 'polygon',
        levelId: L,
        layer: 'FP-TANK',
        points: flatT([[0, yc - pitW / 2], [pitL, yc - pitW / 2], [pitL, yc + pitW / 2], [0, yc + pitW / 2]])
      });
    }
    // manholes / manways
    for (const op of tank.access.openings) {
      const xc = Math.min(Math.max(op.x, 0), Lu);
      const yc = Math.min(Math.max(op.y, 0), Wu);
      out.push({ kind: 'circle', levelId: L, layer: 'FP-TANK', center: T(xc, yc), radius: mm(op.sizeMm / 2) });
    }
    const perCompartment = tank.providedEffectiveM3 / n;
    out.push({
      kind: 'text',
      levelId: L,
      layer: 'FP-TANK',
      center: T(Lu / 2, Wu / 2),
      text: `FIRE WATER TANK ${n} × ${perCompartment.toFixed(0)} m³ (${tank.material})`,
      height: mm(300)
    });
    // FP-DIM: tank internal size, outside the internal outline
    out.push({ kind: 'line', levelId: L, layer: 'FP-DIM', points: flatT([[0, -500], [Lu, -500]]) });
    out.push({
      kind: 'text',
      levelId: L,
      layer: 'FP-DIM',
      center: T(Lu / 2, -800),
      text: `${tank.internalLengthM.toFixed(2)} × ${tank.internalWidthM.toFixed(2)} m, eff. depth ${tank.effectiveDepthM.toFixed(2)} m`,
      height: mm(250)
    });
    // FP-MIN: minimum tank footprint (square anchored at the tank origin)
    if (!tank.fit.fits) {
      const s = Math.sqrt(tank.fit.minFootprintM2) / mpu;
      const q1: V = { x: c0.x + s * u.x, y: c0.y + s * u.y };
      const q2: V = { x: q1.x + s * v.x, y: q1.y + s * v.y };
      const q3: V = { x: c0.x + s * v.x, y: c0.y + s * v.y };
      out.push({ kind: 'polygon', levelId: L, layer: 'FP-MIN', points: [c0.x, c0.y, q1.x, q1.y, q2.x, q2.y, q3.x, q3.y], dashed: true });
      out.push({
        kind: 'text',
        levelId: L,
        layer: 'FP-MIN',
        center: { x: (c0.x + q2.x) / 2, y: (c0.y + q2.y) / 2 },
        text: `MINIMUM TANK SPACE ≥ ${tank.fit.minFootprintM2.toFixed(1)} m²`,
        height: mm(250),
        dashed: true
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// pump room workspace: the layout on the pump room drawing (sub-project 9 UI)
// ---------------------------------------------------------------------------------------------

/** Room frame (mm) ↔ pump room drawing units (the drawing the room polygon is drawn on; the level drawing when there is none). */
export interface FrameDrawingMap {
  levelId: Id;
  /** Pump room drawing units per metre. */
  unitsPerM: number;
  /** Room frame mm → pump room drawing units. */
  toDrawing: (xMm: number, yMm: number) => [number, number];
  /** Pump room drawing units → room frame mm. */
  fromDrawing: (x: number, y: number) => [number, number];
}

export function frameDrawingMap(p: FireProject, pose?: LayoutPose): FrameDrawingMap | null {
  const f = roomFrame(p, pose);
  if (!f) return null;
  const al = p.pumpRoom.alignment;
  const inv = alignInverse(al);
  const fwd = alignMap(al);
  return {
    levelId: f.levelId,
    unitsPerM: 1 / (f.mpu * alignScale(al)),
    toDrawing: (x, y) => {
      const q = f.to(x, y);
      return inv([q.x, q.y]);
    },
    fromDrawing: (x, y) => {
      const l = fwd([x, y]);
      const dx = l[0] - f.origin.x;
      const dy = l[1] - f.origin.y;
      return [(dx * f.ex.x + dy * f.ex.y) * f.mpu * 1000, (dx * f.ey.x + dy * f.ey.y) * f.mpu * 1000];
    }
  };
}

/**
 * The pump room / tank overlay of the pump room level, mapped from level drawing units onto the pump room drawing
 * (the inverse of the alignment). Symbol sizes stay in metres: scale them with `unitsPerM`.
 */
export function pumpRoomDrawingOverlay(p: FireProject, result: FireDesignResult): { prims: OverlayPrimitive[]; unitsPerM: number } | null {
  const m = frameDrawingMap(p, result.room.pose);
  if (!m) return null;
  const al = p.pumpRoom.alignment;
  const inv = alignInverse(al);
  const s = alignScale(al) || 1;
  const rot = alignAngleDeg(al);
  const flat = (pts: number[]): number[] => {
    const out: number[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) out.push(...inv([pts[i], pts[i + 1]]));
    return out;
  };
  const prims: OverlayPrimitive[] = [];
  for (const o of pumpRoomOverlay(p, result)) {
    if (o.levelId !== m.levelId) continue;
    const q: OverlayPrimitive = { ...o };
    if (o.points) q.points = flat(o.points);
    if (o.center) {
      const c = inv([o.center.x, o.center.y]);
      q.center = { x: c[0], y: c[1] };
    }
    if (o.radius !== undefined) q.radius = o.radius / s;
    if (o.height !== undefined) q.height = o.height / s;
    if (o.rotationDeg !== undefined) q.rotationDeg = o.rotationDeg - rot;
    prims.push(q);
  }
  return { prims, unitsPerM: m.unitsPerM };
}
