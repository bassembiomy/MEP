/**
 * Riser / floor control valve point placement (sub-project 3). Pure.
 * The riser sits inside a stair area: auto = the stair nearest the area-weighted centroid of the sprinklered
 * rooms (or the stair with the same tag as another level's riser), 0.3 m inside the stair wall.
 */
import type { FireProject, Id, Level } from '../project/fireProjectTypes';
import { pointInPolygon } from '../project/levelGeometry';
import { resolveLevel } from '../project/fireProjectModel';
import type { RiserPoint } from './floorTypes';

type Pt = { x: number; y: number };

const RISER_INSET_M = 0.3;
const TIE_M = 1e-6;

/** Id of the first stair area whose polygon contains the point, or null. */
export function riserInStair(level: Pick<Level, 'stairAreas'>, pt: Pt): Id | null {
  for (const s of level.stairAreas) {
    if (s.polygon.length >= 6 && pointInPolygon(pt.x, pt.y, s.polygon)) return s.id;
  }
  return null;
}

/** Shoelace area and centroid of a polygon (drawing units). */
function polyCentroid(poly: number[]): { area: number; x: number; y: number } {
  const n = poly.length / 2;
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const x0 = poly[2 * i];
    const y0 = poly[2 * i + 1];
    const x1 = poly[2 * ((i + 1) % n)];
    const y1 = poly[2 * ((i + 1) % n) + 1];
    const cr = x0 * y1 - x1 * y0;
    a2 += cr;
    cx += (x0 + x1) * cr;
    cy += (y0 + y1) * cr;
  }
  if (Math.abs(a2) < 1e-12) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      sx += poly[2 * i];
      sy += poly[2 * i + 1];
    }
    return { area: 0, x: n ? sx / n : 0, y: n ? sy / n : 0 };
  }
  return { area: Math.abs(a2) / 2, x: cx / (3 * a2), y: cy / (3 * a2) };
}

function vertexMean(poly: number[]): Pt {
  const n = poly.length / 2;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += poly[2 * i];
    sy += poly[2 * i + 1];
  }
  return { x: sx / n, y: sy / n };
}

/** Closest point on the polygon boundary to (px, py) and its distance. */
function closestOnBoundary(poly: number[], px: number, py: number): { x: number; y: number; d: number } {
  const n = poly.length / 2;
  let best = { x: poly[0], y: poly[1], d: Infinity };
  for (let i = 0; i < n; i++) {
    const x0 = poly[2 * i];
    const y0 = poly[2 * i + 1];
    const x1 = poly[2 * ((i + 1) % n)];
    const y1 = poly[2 * ((i + 1) % n) + 1];
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - x0) * dx + (py - y0) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = x0 + t * dx;
    const qy = y0 + t * dy;
    const d = Math.hypot(px - qx, py - qy);
    if (d < best.d) best = { x: qx, y: qy, d };
  }
  return best;
}

/**
 * Riser point of a level (owner content via resolveLevel): the manual one when set, otherwise computed.
 * Null when there are no sprinklered rooms or no stair areas.
 */
export function autoRiserPoint(p: FireProject, levelId: Id): RiserPoint | null {
  const rl = resolveLevel(p, levelId);
  const owner = p.levels.find((l) => l.id === rl.ownerId) ?? rl.level;
  if (owner.riser?.manual) return owner.riser;

  const sprinklered = rl.rooms.filter((r) => r.protection === 'sprinkler' && r.polygon.length >= 6);
  if (sprinklered.length === 0 || rl.stairAreas.length === 0) return null;

  const mpu = rl.drawing?.metresPerUnit ?? 0.001;

  let wsum = 0;
  let cx = 0;
  let cy = 0;
  for (const r of sprinklered) {
    const c = polyCentroid(r.polygon);
    wsum += c.area;
    cx += c.x * c.area;
    cy += c.y * c.area;
  }
  if (wsum <= 0) {
    const c0 = polyCentroid(sprinklered[0].polygon);
    cx = c0.x;
    cy = c0.y;
  } else {
    cx /= wsum;
    cy /= wsum;
  }

  // Same stair tag as the riser of another level, when it exists here.
  let stair = undefined as (typeof rl.stairAreas)[number] | undefined;
  for (const other of p.levels) {
    if (other.id === owner.id || other.id === levelId) continue;
    const r = other.riser ?? other.generated.floorPiping?.riser ?? null;
    if (!r) continue;
    const otherStairs = resolveLevel(p, other.id).stairAreas;
    const tag = otherStairs.find((s) => s.id === r.stairId)?.tag;
    if (tag === undefined) continue;
    const here = rl.stairAreas.find((s) => s.tag === tag);
    if (here) {
      stair = here;
      break;
    }
  }
  if (!stair) {
    let bestD = Infinity;
    for (const s of rl.stairAreas) {
      if (s.polygon.length < 6) continue;
      const d = closestOnBoundary(s.polygon, cx, cy).d * mpu;
      if (d < bestD - TIE_M) {
        bestD = d;
        stair = s;
      }
    }
  }
  if (!stair) return null;

  const cp = closestOnBoundary(stair.polygon, cx, cy);
  const sc = vertexMean(stair.polygon);
  const vx = sc.x - cp.x;
  const vy = sc.y - cp.y;
  const vl = Math.hypot(vx, vy);
  const step = RISER_INSET_M / mpu;
  const x = vl > 1e-12 ? cp.x + (vx / vl) * Math.min(step, vl) : cp.x;
  const y = vl > 1e-12 ? cp.y + (vy / vl) * Math.min(step, vl) : cp.y;
  return { stairId: stair.id, x, y, manual: false };
}
