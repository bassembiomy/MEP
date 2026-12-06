/**
 * PR-* checks of the pump room editor (sub-project 9), in room frame millimetres. Every failure is its own check entry
 * with a `location`; an id without failures yields one passing entry. The outline is never grown: a room that is too
 * small simply fails these checks.
 *
 * Reference strings are the ones the engine's existing room checks already cite (pumpRoomDesigner.ts); the two that are
 * new are marked in `REF` below.
 */
import type { DesignCheck, PipeSegment2D, PlacedEquipment, PlacedValve, PumpRoomLayout, Rect } from '../fpTypes';
import { outsideDiameterMm } from '../standards/pipeData';
import type { Pt } from './geom';
import {
  dist,
  distToBoundary,
  growRect,
  insideTol,
  nearestOnSeg,
  pointAt,
  rectCentre,
  rectGap,
  rectInsidePoly,
  rectIntersection,
  rectsOverlap,
  segClipRect
} from './geom';

export const REF = {
  inside: 'NFPA 20-2019 §4.14.1 / NFPA 70-2020 §110.26',
  clearPump: 'NFPA 20-2019 §4.12.3 (access around pumps and drivers, ≥ 900 mm used)',
  clearCtrl: 'NFPA 70-2020 §110.26(A) / NFPA 20-2019 §10.3.1 (≥ 1000 mm)',
  /** New wording, chapter level only (no clause number): the engine cites none for controller protection against water. */
  ctrlSpray: 'NFPA 20-2019 Chapter 10 (electric drive controllers: location and protection against water)',
  suctStraight: 'NFPA 20-2019 §4.14.6 (straight run upstream of eccentric reducer / pump flange)',
  suctReducer: 'NFPA 20-2019 §4.14.6 (straight run upstream of eccentric reducer / pump flange)',
  overlap: 'NFPA 20-2019 §4.12.3 (access around pumps and drivers, ≥ 900 mm used)',
  door: 'IBC 2021 §913.2.1 / NFPA 20-2019 §4.12.1',
  route: '',
  /** New: composed from the engine's existing citations NFPA 20-2019 §4.14.3 and NFPA 22 (tank connections). */
  tankWall: 'NFPA 20-2019 §4.14.3 / NFPA 22 (tank connections)'
};

export const CLEAR_PUMP_MM = 900;
export const CTRL_DEPTH_MM = 1000;
export const CTRL_MIN_WIDTH_MM = 762;
const SPRAY_MARGIN_MM = 100;
const SPRAY_RELIEF_MM = 600;
const EXIT_PATH_MM = 900;

/** Unit front direction of a controller (−x as laid out, rotated by the user's rotation). */
export function controllerFront(e: PlacedEquipment): Pt {
  switch (e.rotDeg ?? 0) {
    case 90:
      return [0, -1];
    case 180:
      return [1, 0];
    case 270:
      return [0, 1];
    default:
      return [-1, 0];
  }
}

/** NFPA 70 §110.26(A) working space: 1000 mm deep in front of the panel, as wide as the panel (at least 762 mm). */
export function controllerWorkspace(e: PlacedEquipment): Rect {
  const r = e.rect;
  const [fx, fy] = controllerFront(e);
  if (fx !== 0) {
    const w = Math.max(r.h, CTRL_MIN_WIDTH_MM);
    const cy = r.y + r.h / 2;
    return { x: fx < 0 ? r.x - CTRL_DEPTH_MM : r.x + r.w, y: cy - w / 2, w: CTRL_DEPTH_MM, h: w };
  }
  const w = Math.max(r.w, CTRL_MIN_WIDTH_MM);
  const cx = r.x + r.w / 2;
  return { x: cx - w / 2, y: fy < 0 ? r.y - CTRL_DEPTH_MM : r.y + r.h, w, h: CTRL_DEPTH_MM };
}

/** Centre of a door / louver opening and its inward unit normal on the outline. */
export function openingCentre(o: { x: number; y: number; widthMm: number; wall: 'east' | 'north' | 'south'; edge?: number }): Pt {
  if (o.edge !== undefined) return [o.x, o.y];
  return o.wall === 'east' ? [o.x, o.y] : [o.x + o.widthMm / 2, o.y];
}

export interface Opening {
  centre: Pt;
  /** Unit direction along the wall, and the unit inward normal. */
  along: Pt;
  inward: Pt;
  widthMm: number;
}

/** Geometry of a door: legacy openings sit on the x-axis walls of the rectangle frame; edge openings on an outline edge. */
export function openingOf(o: { x: number; y: number; widthMm: number; wall: 'east' | 'north' | 'south'; edge?: number }, poly: Pt[]): Opening {
  if (o.edge !== undefined && o.edge >= 0 && o.edge < poly.length) {
    const a = poly[o.edge], b = poly[(o.edge + 1) % poly.length];
    const l = dist(a, b) || 1;
    const along: Pt = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    return { centre: [o.x, o.y], along, inward: [-along[1], along[0]], widthMm: o.widthMm };
  }
  const c = openingCentre(o);
  if (o.wall === 'south') return { centre: c, along: [1, 0], inward: [0, 1], widthMm: o.widthMm };
  if (o.wall === 'north') return { centre: c, along: [1, 0], inward: [0, -1], widthMm: o.widthMm };
  return { centre: c, along: [0, 1], inward: [-1, 0], widthMm: o.widthMm };
}

/** Swing area of a door: the opening width along the wall, half of it deep. */
export function doorSwing(op: Opening): Rect {
  const h = op.widthMm / 2;
  const pts: Pt[] = [
    [op.centre[0] - op.along[0] * h, op.centre[1] - op.along[1] * h],
    [op.centre[0] + op.along[0] * h, op.centre[1] + op.along[1] * h],
    [op.centre[0] + op.along[0] * h + op.inward[0] * h, op.centre[1] + op.along[1] * h + op.inward[1] * h],
    [op.centre[0] - op.along[0] * h + op.inward[0] * h, op.centre[1] - op.along[1] * h + op.inward[1] * h]
  ];
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

const BODY_KINDS = new Set<PlacedEquipment['kind']>(['fire-pump', 'jockey-pump', 'controller', 'fuel-tank', 'transfer-switch', 'drain-pit']);
const MAINT_KINDS = new Set<PlacedEquipment['kind']>(['fire-pump', 'jockey-pump', 'fuel-tank']);

/** Pipes the checks look at (everything but the drawn-through-wall stubs is handled by the wall band). */
const wallBand = (room: PumpRoomLayout): number => {
  const west = room.penetrations.filter((q) => q.wall === 'west').map((q) => -2 * q.x);
  return Math.max(room.wallThicknessMm, ...west) + 1;
};

interface Violation {
  id: string;
  detail: string;
  loc: Pt;
}

const rnd = (p: Pt): { x: number; y: number } => ({ x: Math.round(p[0]), y: Math.round(p[1]) });

function nearestPair(a: Rect, b: Rect): Pt {
  const cb = rectCentre(b);
  const pa: Pt = [Math.max(a.x, Math.min(cb[0], a.x + a.w)), Math.max(a.y, Math.min(cb[1], a.y + a.h))];
  const pb: Pt = [Math.max(b.x, Math.min(pa[0], b.x + b.w)), Math.max(b.y, Math.min(pa[1], b.y + b.h))];
  return [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2];
}

function suctionStretch(room: PumpRoomLayout, e: PlacedEquipment): { pipe: PipeSegment2D | undefined; len: number; start: Pt | null; ok: boolean } {
  const pipe = room.pipes.find((q) => q.id === `SUC-${e.tag}`);
  const nz = e.suctionNozzle;
  if (!pipe || !nz || pipe.points.length < 2) return { pipe, len: 0, start: null, ok: false };
  const pts = pipe.points;
  const last = pts[pts.length - 1];
  if (dist(last, [nz.x, nz.y]) > 1) return { pipe, len: 0, start: null, ok: false };
  let i = pts.length - 1;
  const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1];
  while (i - 1 >= 1) {
    const ex = pts[i - 1][0] - pts[i - 2][0], ey = pts[i - 1][1] - pts[i - 2][1];
    if (Math.abs(dx * ey - dy * ex) < 1e-6 * (Math.hypot(dx, dy) * Math.hypot(ex, ey) + 1) && dx * ex + dy * ey > 0) i--;
    else break;
  }
  return { pipe, len: dist(pts[i - 1], last), start: pts[i - 1], ok: true };
}

/** Walls are routed outside the shrunk outline; the exit path flood fill uses a 100 mm grid. */
function exitPathFailures(room: PumpRoomLayout, poly: Pt[], bodies: PlacedEquipment[]): Violation[] {
  const out: Violation[] = [];
  if (room.doors.length === 0) return out;
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
  const G = 100;
  const nx = Math.ceil((x1 - x0) / G) + 1, ny = Math.ceil((y1 - y0) / G) + 1;
  if (nx * ny > 400000) return out;
  const half = EXIT_PATH_MM / 2;
  const blocks = bodies.map((e) => growRect(e.pad ?? e.rect, half));
  const free = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const p: Pt = [x0 + i * G, y0 + j * G];
      if (!insideTol(p, poly, 1)) continue;
      let blocked = false;
      for (const b of blocks) {
        if (p[0] > b.x + 1e-6 && p[0] < b.x + b.w - 1e-6 && p[1] > b.y + 1e-6 && p[1] < b.y + b.h - 1e-6) {
          blocked = true;
          break;
        }
      }
      if (!blocked) free[j * nx + i] = 1;
    }
  }
  const seen = new Uint8Array(nx * ny);
  const queue: number[] = [];
  for (const d of room.doors) {
    const op = openingOf(d, poly);
    const p: Pt = [op.centre[0] + op.inward[0] * half, op.centre[1] + op.inward[1] * half];
    const ci = Math.round((p[0] - x0) / G), cj = Math.round((p[1] - y0) / G);
    for (let dj = -2; dj <= 2; dj++) {
      for (let di = -2; di <= 2; di++) {
        const i = ci + di, j = cj + dj;
        if (i >= 0 && i < nx && j >= 0 && j < ny && free[j * nx + i] && !seen[j * nx + i]) {
          seen[j * nx + i] = 1;
          queue.push(j * nx + i);
        }
      }
    }
  }
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q];
    const i = k % nx, j = Math.floor(k / nx);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj;
      if (a < 0 || a >= nx || b < 0 || b >= ny) continue;
      const m = b * nx + a;
      if (free[m] && !seen[m]) {
        seen[m] = 1;
        queue.push(m);
      }
    }
  }
  for (const e of bodies.filter((b) => b.kind === 'fire-pump' || b.kind === 'jockey-pump' || b.kind === 'controller')) {
    const ring = growRect(e.pad ?? e.rect, half + 2 * G);
    let ok = false;
    for (let j = Math.max(0, Math.floor((ring.y - y0) / G)); j <= Math.min(ny - 1, Math.ceil((ring.y + ring.h - y0) / G)) && !ok; j++) {
      for (let i = Math.max(0, Math.floor((ring.x - x0) / G)); i <= Math.min(nx - 1, Math.ceil((ring.x + ring.w - x0) / G)); i++) {
        if (seen[j * nx + i]) {
          ok = true;
          break;
        }
      }
    }
    if (!ok) out.push({ id: 'PR-DOOR', detail: `${e.tag} cannot be reached from the door along a ${EXIT_PATH_MM} mm wide path`, loc: rectCentre(e.rect) });
  }
  return out;
}

export interface PumpRoomCheckContext {
  /** True: the tank wall edge touches / faces the tank polygon; false: remote tank; null: no tank drawn. */
  tankTouches: boolean | null;
  tankWallEdge: number;
}

/** All PR-* violations by id. */
function violations(room: PumpRoomLayout, poly: Pt[], _ctx: PumpRoomCheckContext): Violation[] {
  const v: Violation[] = [];
  const bodies = room.equipment.filter((e) => BODY_KINDS.has(e.kind));
  const band = wallBand(room);

  // PR-INSIDE: footprints, pads and pipes
  for (const e of bodies) {
    if (!rectInsidePoly(e.rect, poly, 1)) v.push({ id: 'PR-INSIDE', detail: `${e.tag} footprint is not inside the room outline`, loc: rectCentre(e.rect) });
    if (e.pad && !rectInsidePoly(e.pad, poly, 1)) v.push({ id: 'PR-INSIDE', detail: `${e.tag} pad is not inside the room outline`, loc: rectCentre(e.pad) });
  }
  for (const q of room.pipes) {
    if (q.unrouted) continue;
    let bad: Pt | null = null;
    for (let i = 0; i < q.points.length && !bad; i++) {
      const a = q.points[i];
      const b = q.points[Math.min(i + 1, q.points.length - 1)];
      const n = Math.max(1, Math.ceil(dist(a, b) / 100));
      for (let k = 0; k <= n; k++) {
        const p: Pt = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        if (!insideTol(p, poly, band)) {
          bad = p;
          break;
        }
      }
    }
    if (bad) v.push({ id: 'PR-INSIDE', detail: `${q.id} leaves the room outline`, loc: bad });
  }

  // PR-CLEAR-PUMP: ≥ 900 mm between pump / jockey / fuel tank pads and between those pads and the outline
  const maint = bodies.filter((e) => MAINT_KINDS.has(e.kind));
  for (let i = 0; i < maint.length; i++) {
    const a = maint[i];
    const ra = a.pad ?? a.rect;
    for (let j = i + 1; j < maint.length; j++) {
      const b = maint[j];
      const rb = b.pad ?? b.rect;
      const gap = rectGap(ra, rb);
      if (gap < CLEAR_PUMP_MM - 1) v.push({ id: 'PR-CLEAR-PUMP', detail: `${a.tag} to ${b.tag}: ${gap.toFixed(0)} mm clear (required ${CLEAR_PUMP_MM} mm)`, loc: nearestPair(ra, rb) });
    }
    if (rectInsidePoly(ra, poly, 1)) {
      // nearest boundary distance over the four edges and corners of the pad
      let best = Infinity;
      let at: Pt = rectCentre(ra);
      const corners: Pt[] = [[ra.x, ra.y], [ra.x + ra.w, ra.y], [ra.x + ra.w, ra.y + ra.h], [ra.x, ra.y + ra.h]];
      const sides: [Pt, Pt][] = corners.map((c, k) => [c, corners[(k + 1) % 4]]);
      for (let k = 0; k < poly.length; k++) {
        const pa = poly[k], pb = poly[(k + 1) % poly.length];
        for (const [sa, sb] of sides) {
          for (const [p, s0, s1] of [[pa, sa, sb], [pb, sa, sb]] as [Pt, Pt, Pt][]) {
            const q = nearestOnSeg(p, s0, s1);
            const d = dist(p, q);
            if (d < best) {
              best = d;
              at = p;
            }
          }
          for (const [p, s0, s1] of [[sa, pa, pb], [sb, pa, pb]] as [Pt, Pt, Pt][]) {
            const q = nearestOnSeg(p, s0, s1);
            const d = dist(p, q);
            if (d < best) {
              best = d;
              at = q;
            }
          }
        }
      }
      if (best < CLEAR_PUMP_MM - 1) v.push({ id: 'PR-CLEAR-PUMP', detail: `${a.tag} pad is ${best.toFixed(0)} mm from the wall (required ${CLEAR_PUMP_MM} mm)`, loc: at });
    }
  }

  // PR-CLEAR-CTRL and PR-CTRL-SPRAY
  const ctrls = bodies.filter((e) => e.kind === 'controller');
  for (const c of ctrls) {
    const ws = controllerWorkspace(c);
    if (!rectInsidePoly(ws, poly, 1)) v.push({ id: 'PR-CLEAR-CTRL', detail: `${c.tag} working space is not inside the room outline`, loc: rectCentre(ws) });
    for (const e of bodies) {
      if (e === c) continue;
      for (const r of [e.rect, ...(e.pad ? [e.pad] : [])]) {
        const x = rectIntersection(ws, r);
        if (x) {
          v.push({ id: 'PR-CLEAR-CTRL', detail: `${e.tag} stands in the working space of ${c.tag} (NFPA 70 §110.26(A): ${CTRL_DEPTH_MM} mm deep, free of equipment)`, loc: rectCentre(x) });
          break;
        }
      }
    }
    for (const q of room.pipes) {
      if (q.service === 'sensing' && q.id === `SNS-${c.tag}`) continue;
      for (let i = 0; i + 1 < q.points.length; i++) {
        const t = segClipRect(q.points[i], q.points[i + 1], ws);
        if (t) {
          const m = (t[0] + t[1]) / 2;
          v.push({
            id: 'PR-CLEAR-CTRL',
            detail: `${q.id} crosses the working space of ${c.tag}`,
            loc: [q.points[i][0] + (q.points[i + 1][0] - q.points[i][0]) * m, q.points[i][1] + (q.points[i + 1][1] - q.points[i][1]) * m]
          });
          break;
        }
      }
    }
    // spray: a pipe passing over the controller, or a relief discharge near it
    const over = growRect(c.rect, SPRAY_MARGIN_MM);
    for (const q of room.pipes) {
      if (q.id === `SNS-${c.tag}`) continue;
      for (let i = 0; i + 1 < q.points.length; i++) {
        const t = segClipRect(q.points[i], q.points[i + 1], over);
        if (t) {
          const m = (t[0] + t[1]) / 2;
          v.push({
            id: 'PR-CTRL-SPRAY',
            detail: `${q.id} runs over ${c.tag}: a joint or leak would spray the controller`,
            loc: [q.points[i][0] + (q.points[i + 1][0] - q.points[i][0]) * m, q.points[i][1] + (q.points[i + 1][1] - q.points[i][1]) * m]
          });
          break;
        }
      }
    }
    for (const val of room.valves) {
      if ((val.kind === 'relief' || val.kind === 'circulation-relief') && dist([val.x, val.y], rectCentre(c.rect)) < SPRAY_RELIEF_MM + Math.max(c.rect.w, c.rect.h) / 2) {
        v.push({ id: 'PR-CTRL-SPRAY', detail: `${val.tag} (relief discharge) is within ${SPRAY_RELIEF_MM} mm of ${c.tag}`, loc: [val.x, val.y] });
      }
    }
  }

  // PR-SUCT-STRAIGHT and PR-SUCT-REDUCER
  for (const e of room.equipment.filter((q) => q.kind === 'fire-pump' && q.suctionNozzle)) {
    const nz = e.suctionNozzle!;
    const need = 10 * outsideDiameterMm(nz.sizeIn);
    const st = suctionStretch(room, e);
    const here: Pt = [nz.x, nz.y];
    if (!st.ok) {
      v.push({ id: 'PR-SUCT-STRAIGHT', detail: `${e.tag}: the suction pipe does not end at the suction nozzle`, loc: here });
      v.push({ id: 'PR-SUCT-REDUCER', detail: `${e.tag}: no suction pipe reaches the nozzle, so there is no eccentric reducer`, loc: here });
      continue;
    }
    if (st.len < need - 1) {
      v.push({ id: 'PR-SUCT-STRAIGHT', detail: `${e.tag}: straight suction pipe ${st.len.toFixed(0)} mm before the nozzle, required 10 × OD = ${need.toFixed(0)} mm`, loc: here });
    }
    const pts = st.pipe!.points;
    const a = st.start!, b = pts[pts.length - 1];
    const red = room.valves.find((q: PlacedValve) => q.service === 'suction' && q.kind === 'eccentric-reducer' && dist(nearestOnSeg([q.x, q.y], a, b), [q.x, q.y]) <= 1 && dist([q.x, q.y], b) <= st.len);
    if (!red) v.push({ id: 'PR-SUCT-REDUCER', detail: `${e.tag}: no eccentric reducer (flat on top) on the straight suction run`, loc: here });
  }

  // PR-OVERLAP: footprints and pads of different items, and controller working spaces
  const areas: { tag: string; r: Rect }[] = [];
  for (const e of bodies) {
    areas.push({ tag: e.tag, r: e.rect });
    if (e.pad) areas.push({ tag: e.tag, r: e.pad });
  }
  for (const c of ctrls) areas.push({ tag: `${c.tag} working space`, r: controllerWorkspace(c) });
  const seen = new Set<string>();
  for (let i = 0; i < areas.length; i++) {
    for (let j = i + 1; j < areas.length; j++) {
      const a = areas[i], b = areas[j];
      const ta = a.tag.split(' ')[0], tb = b.tag.split(' ')[0];
      if (ta === tb) continue;
      const wsPair = a.tag.endsWith('working space') && !b.tag.endsWith('working space');
      const wsPair2 = b.tag.endsWith('working space') && !a.tag.endsWith('working space');
      if (wsPair || wsPair2) continue; // equipment in a working space is reported by PR-CLEAR-CTRL
      if (!rectsOverlap(a.r, b.r, 1)) continue;
      const key = [ta, tb].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const x = rectIntersection(a.r, b.r)!;
      v.push({ id: 'PR-OVERLAP', detail: `${a.tag} overlaps ${b.tag}`, loc: rectCentre(x) });
    }
  }

  // PR-DOOR
  if (room.doors.length === 0) {
    v.push({ id: 'PR-DOOR', detail: 'the room has no door', loc: rectCentre({ x: poly[0][0], y: poly[0][1], w: 0, h: 0 }) });
  }
  room.doors.forEach((d, k) => {
    const op = openingOf(d, poly);
    const h = op.widthMm / 2;
    const e0: Pt = [op.centre[0] - op.along[0] * h, op.centre[1] - op.along[1] * h];
    const e1: Pt = [op.centre[0] + op.along[0] * h, op.centre[1] + op.along[1] * h];
    if (distToBoundary(op.centre, poly) > 1 || distToBoundary(e0, poly) > 1 || distToBoundary(e1, poly) > 1) {
      v.push({ id: 'PR-DOOR', detail: `door DOOR-${k + 1} is not on a wall of the outline`, loc: op.centre });
      return;
    }
    const sw = doorSwing(op);
    for (const e of bodies) {
      const hit = rectIntersection(sw, e.pad ?? e.rect);
      if (hit) v.push({ id: 'PR-DOOR', detail: `the swing of DOOR-${k + 1} is blocked by ${e.tag}`, loc: rectCentre(hit) });
    }
  });
  v.push(...exitPathFailures(room, poly, bodies));

  // PR-ROUTE
  for (const q of room.pipes) {
    if (q.unrouted) {
      const m = pointAt(q.points, 0).p;
      const end = q.points[q.points.length - 1];
      v.push({ id: 'PR-ROUTE', detail: `${q.id} could not be routed inside the outline; it is drawn as a straight dashed line`, loc: [(m[0] + end[0]) / 2, (m[1] + end[1]) / 2] });
    }
  }
  return v;
}

const TITLES: Record<string, string> = {
  'PR-INSIDE': 'Equipment, pads and pipes inside the room outline',
  'PR-CLEAR-PUMP': 'Clearance around pumps and equipment pads',
  'PR-CLEAR-CTRL': 'Controller working space',
  'PR-CTRL-SPRAY': 'Controller not under a pipe joint or relief discharge',
  'PR-SUCT-STRAIGHT': 'Straight suction pipe before the pump',
  'PR-SUCT-REDUCER': 'Eccentric reducer on the pump suction',
  'PR-OVERLAP': 'No overlap of footprints, pads and working spaces',
  'PR-DOOR': 'Door, door swing and exit path',
  'PR-ROUTE': 'Every pipe routed',
  'PR-TANK-WALL': 'Tank wall faces the tank'
};
const REFS: Record<string, string> = {
  'PR-INSIDE': REF.inside,
  'PR-CLEAR-PUMP': REF.clearPump,
  'PR-CLEAR-CTRL': REF.clearCtrl,
  'PR-CTRL-SPRAY': REF.ctrlSpray,
  'PR-SUCT-STRAIGHT': REF.suctStraight,
  'PR-SUCT-REDUCER': REF.suctReducer,
  'PR-OVERLAP': REF.overlap,
  'PR-DOOR': REF.door,
  'PR-ROUTE': REF.route,
  'PR-TANK-WALL': REF.tankWall
};
const ORDER = ['PR-INSIDE', 'PR-CLEAR-PUMP', 'PR-CLEAR-CTRL', 'PR-CTRL-SPRAY', 'PR-SUCT-STRAIGHT', 'PR-SUCT-REDUCER', 'PR-OVERLAP', 'PR-DOOR', 'PR-ROUTE', 'PR-TANK-WALL'];

/** The PR-* checks of a laid-out pump room (outline = polygon in frame mm). */
export function checkPumpRoom(room: PumpRoomLayout, poly: Pt[], ctx: PumpRoomCheckContext): DesignCheck[] {
  const vs = violations(room, poly, ctx);
  const checks: DesignCheck[] = [];
  for (const id of ORDER) {
    if (id === 'PR-TANK-WALL') {
      const detail =
        ctx.tankTouches === null
          ? 'No tank is drawn: the suction pipes start at the tank wall edge (edge ' + ctx.tankWallEdge + ')'
          : ctx.tankTouches
            ? `Tank wall edge ${ctx.tankWallEdge} faces the tank polygon (≤ 0.6 m, ≥ 1 m overlap): the suction pipes pass straight through it`
            : `Tank wall edge ${ctx.tankWallEdge} does not touch the tank polygon (limit 0.6 m gap, 1 m overlap): the suction route from the tank is added to the suction piping`;
      checks.push({ id, title: TITLES[id], reference: REFS[id], status: ctx.tankTouches === false ? 'warn' : 'pass', detail });
      continue;
    }
    const mine = vs.filter((x) => x.id === id);
    if (mine.length === 0) {
      checks.push({ id, title: TITLES[id], reference: REFS[id], status: 'pass', detail: passDetail(id, room) });
    } else {
      for (const m of mine) checks.push({ id, title: TITLES[id], reference: REFS[id], status: 'fail', detail: m.detail, location: rnd(m.loc) });
    }
  }
  return checks;
}

function passDetail(id: string, room: PumpRoomLayout): string {
  switch (id) {
    case 'PR-INSIDE':
      return `${room.equipment.length} equipment footprints, their pads and ${room.pipes.length} pipes lie inside the outline (or its wall)`;
    case 'PR-CLEAR-PUMP':
      return `at least ${CLEAR_PUMP_MM} mm between pump, jockey and fuel tank pads and to the walls`;
    case 'PR-CLEAR-CTRL':
      return `${CTRL_DEPTH_MM} mm deep working space in front of every controller is free of pipes and equipment`;
    case 'PR-CTRL-SPRAY':
      return 'no pipe runs over a controller and no relief discharge is near one';
    case 'PR-SUCT-STRAIGHT':
      return 'every suction pipe ends in a straight run of at least 10 × its outside diameter';
    case 'PR-SUCT-REDUCER':
      return 'an eccentric reducer (flat on top) sits on the straight run of every suction pipe';
    case 'PR-OVERLAP':
      return 'no footprints, pads or working spaces overlap';
    case 'PR-DOOR':
      return `${room.doors.length} door(s) on the outline with a clear swing and a ${EXIT_PATH_MM} mm wide path to every pump and controller`;
    default:
      return `all ${room.pipes.length} pipes are routed`;
  }
}

/** Failed clearance-type checks (pump clearance, controller space, overlap, door): the fitter's penalty count. */
export function clearanceFailures(room: PumpRoomLayout, poly: Pt[]): number {
  return violations(room, poly, { tankTouches: null, tankWallEdge: 0 }).filter((x) => /^PR-(CLEAR-PUMP|CLEAR-CTRL|OVERLAP|DOOR)$/.test(x.id)).length;
}

/** Equipment whose footprint or pad is not inside the outline: the fitter's main penalty count. */
export function outsideCount(room: PumpRoomLayout, poly: Pt[]): number {
  let n = 0;
  for (const e of room.equipment) {
    if (!BODY_KINDS.has(e.kind)) continue;
    if (!rectInsidePoly(e.rect, poly, 1) || (e.pad && !rectInsidePoly(e.pad, poly, 1))) n++;
  }
  return n;
}
