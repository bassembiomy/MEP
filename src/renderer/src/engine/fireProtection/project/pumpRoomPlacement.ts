/**
 * Pump room & tank placement on the project's level drawings (sub-project 2): rect corners, tank wall,
 * given pump room size, suction route and the overlay primitives drawn on the levels.
 *
 * Room frame (millimetres, as the pump-room engine): origin at the end of the tank wall, x away from the tank
 * wall into the room, y along the tank wall. Right-handed (x cross y = +z) unless `mirror`, then left-handed.
 * With the default tank wall (edge 3) and no mirror the frame is the rect's own (u, v) frame.
 */
import type { FireDesignResult, PipeSegment2D, TankPlacement } from '../fpTypes';
import type { FireProject, Id, Level, OverlayLayer, OverlayPrimitive, RectEdge, RectPlacement, SuctionRoute } from './fireProjectTypes';
import { resolveLevel } from './fireProjectModel';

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
  const k = resolveTankWall(p);
  const l = levelOf(p, pr.levelId);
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

function roomFrame(p: FireProject): RoomFrame | null {
  const pr = p.pumpRoom;
  const corners = roomCorners(p);
  if (!pr.rect || !pr.levelId || !corners) return null;
  const mpu = mpuOf(p, pr.levelId);
  const k = resolveTankWall(p);
  const A = pt(corners, k);
  const B = pt(corners, (k + 1) % 4);
  const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
  const d: V = { x: (B.x - A.x) / len, y: (B.y - A.y) / len };
  const n: V = { x: -d.y, y: d.x }; // left of the edge direction = into the anticlockwise polygon
  const origin = pr.mirror ? A : B;
  const ex = n;
  const ey: V = pr.mirror ? d : { x: -d.x, y: -d.y };
  const to = (xMm: number, yMm: number): V => ({
    x: origin.x + (xMm / 1000 / mpu) * ex.x + (yMm / 1000 / mpu) * ey.x,
    y: origin.y + (xMm / 1000 / mpu) * ex.y + (yMm / 1000 / mpu) * ey.y
  });
  return { levelId: pr.levelId, mpu, origin, ex, ey, wallA: A, wallB: B, wallDir: d, to };
}

/** The pump-room frame (room millimetres → drawing units of the pump-room level); null until the room is drawn. */
export function pumpRoomFrame(p: FireProject): RoomFrame | null {
  return roomFrame(p);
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
  const f = roomFrame(p);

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
    const drawn = roomCorners(p)!;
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
      out.push({ kind: 'polyline', levelId: L, layer: PIPE_LAYER[s.service], points: flat(s.points) });
    }
    for (const s of room.sensingLines) {
      out.push({ kind: 'polyline', levelId: L, layer: 'FP-PIPE-SENSING', points: flat(s.points) });
    }

    // valves: a small circle plus the tag shifted towards the room centre (keeps the tag inside the room)
    for (const v of room.valves) {
      const q = f.to(v.x, v.y);
      out.push({ kind: 'circle', levelId: L, layer: 'FP-VALVE', center: q, radius: mm(Math.max(70, v.sizeIn * 12)) });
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
    const wallLine = (o: { x: number; y: number; widthMm: number; wall: 'east' | 'north' | 'south' }): number[] => {
      const h = o.widthMm / 2;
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
