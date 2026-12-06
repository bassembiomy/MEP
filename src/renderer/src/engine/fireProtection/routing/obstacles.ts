/**
 * Routing obstacles of a level (sub-project 7, spec §1): stairs, shafts, lift hoistways, electrical rooms,
 * gas-protected / IT rooms, the entities of the DXF layers the user picked and the hand-drawn no-go areas.
 * Every polygon is grown by the project's clearance. Pure.
 */
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id } from '../project/fireProjectTypes';
import type { Obstacle } from './routingTypes';

export const DEFAULT_CLEARANCE_M = 0.15;
const STRIP_WIDTH_M = 0.2;
const CIRCLE_SIDES = 16;
const CLOSE_TOL_UNITS = 1;

/** Offset a simple polygon outward by `d` (mitre joins, limited). Works for either winding. */
export function growPolygon(poly: number[], d: number): number[] {
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i + 1 < poly.length; i += 2) {
    const q = { x: poly[i], y: poly[i + 1] };
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(last.x - q.x, last.y - q.y) > 1e-9) pts.push(q);
  }
  if (pts.length > 1 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) <= 1e-9) pts.pop();
  const n = pts.length;
  if (n < 3 || d === 0) return pts.flatMap((q) => [q.x, q.y]);
  let a2 = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a2 += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  const sign = a2 >= 0 ? 1 : -1; // outward normal of an edge (dx, dy) is (dy, −dx) for CCW
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i + n - 1) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const l1 = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
    const l2 = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
    const n1 = { x: (sign * (p1.y - p0.y)) / l1, y: (-sign * (p1.x - p0.x)) / l1 };
    const n2 = { x: (sign * (p2.y - p1.y)) / l2, y: (-sign * (p2.x - p1.x)) / l2 };
    const k = Math.max(0.25, 1 + n1.x * n2.x + n1.y * n2.y);
    out.push(p1.x + ((n1.x + n2.x) * d) / k, p1.y + ((n1.y + n2.y) * d) / k);
  }
  return out;
}

function strip(ax: number, ay: number, bx: number, by: number, half: number): number[] {
  const len = Math.hypot(bx - ax, by - ay);
  if (len < 1e-9) return [];
  const ux = (bx - ax) / len;
  const uy = (by - ay) / len;
  const nx = -uy * half;
  const ny = ux * half;
  return [ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny];
}

const MM_REASON = {
  stair: 'Exit stair kept clear; only standpipe / FCVA piping inside (NFPA 14 §7.3.2, IBC 1023.5)',
  shaft: 'Shaft / void',
  lift: 'No piping in the hoistway unless it serves the elevator (ASME A17.1 §2.8.1)',
  electrical: 'Dedicated electrical space above equipment (NFPA 70 §110.26(E))',
  agent: 'Water piping kept out of gas-protected and IT rooms where possible'
} as const;

export function levelObstacles(p: FireProject, levelId: Id): Obstacle[] {
  const rl = resolveLevel(p, levelId);
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const clearanceM = p.routing?.clearanceM ?? DEFAULT_CLEARANCE_M;
  const g = clearanceM / mpu;
  const out: Obstacle[] = [];
  const add = (id: string, kind: Obstacle['kind'], poly: number[], hard: boolean, reason: string): void => {
    if (poly.length < 6) return;
    out.push({ id, kind, polygon: growPolygon(poly, g), hard, reason });
  };

  for (const s of rl.stairAreas) add(`stair-${s.id}`, 'stair', s.polygon, true, MM_REASON.stair);
  for (const r of rl.rooms) {
    if (r.roomTypeId === 'shaft') add(`shaft-${r.id}`, 'shaft', r.polygon, true, MM_REASON.shaft);
    else if (r.roomTypeId === 'lift') add(`lift-${r.id}`, 'lift', r.polygon, true, MM_REASON.lift);
    else if (r.roomTypeId === 'electrical' || r.roomTypeId === 'transformer') add(`electrical-${r.id}`, 'electrical', r.polygon, true, MM_REASON.electrical);
    else if (r.protection === 'clean-agent-fm200' || r.protection === 'co2' || r.roomTypeId === 'data-center' || r.roomTypeId === 'telecom') {
      add(`agent-room-${r.id}`, 'agent-room', r.polygon, false, MM_REASON.agent);
    }
  }

  const layers = new Set(p.routing?.obstacleLayers ?? []);
  if (layers.size > 0 && rl.drawing) {
    const half = STRIP_WIDTH_M / 2 / mpu;
    let k = 0;
    for (const e of rl.drawing.entities) {
      if (!e.layer || !layers.has(e.layer)) continue;
      const reason = `Obstacle on layer ${e.layer}`;
      const pts = e.points ?? [];
      if (e.type === 'CIRCLE' && typeof e.x === 'number' && typeof e.y === 'number' && (e.radius ?? 0) > 0) {
        const poly: number[] = [];
        for (let i = 0; i < CIRCLE_SIDES; i++) {
          const a = (2 * Math.PI * i) / CIRCLE_SIDES;
          poly.push(e.x + e.radius! * Math.cos(a), e.y + e.radius! * Math.sin(a));
        }
        add(`layer-${e.layer}-${k++}`, 'layer', poly, true, reason);
      } else if ((e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && pts.length >= 8) {
        const n = pts.length;
        const closed = Math.hypot(pts[0] - pts[n - 2], pts[1] - pts[n - 1]) <= CLOSE_TOL_UNITS;
        if (closed) add(`layer-${e.layer}-${k++}`, 'layer', pts.slice(0, n - 2), true, reason);
        else for (let i = 0; i + 3 < n; i += 2) add(`layer-${e.layer}-${k++}`, 'layer', strip(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], half), true, reason);
      } else if ((e.type === 'LINE' || e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') && pts.length >= 4) {
        for (let i = 0; i + 3 < pts.length; i += 2) add(`layer-${e.layer}-${k++}`, 'layer', strip(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], half), true, reason);
      }
    }
  }

  for (const a of rl.noGoAreas) add(`no-go-${a.id}`, 'no-go', a.polygon, true, `No-go area ${a.label}`);
  return out;
}
