/**
 * NFPA 13-2019 sprinkler head layout per room and live checks (pure, immutable).
 * Spec: docs/superpowers/specs/2026-12-05-fire-sprinkler-layout-and-floor-piping-design.md (Section 1).
 * Internally everything is computed in the room frame, in metres; heads in/out are in drawing units.
 */
import type { FireDesignInput } from '../fpTypes';
import { HAZARD_DESIGN } from '../standards/nfpa13';
import { pointInPolygon } from '../project/levelGeometry';
import type { Id, Room, SprinklerSystemKind } from '../project/fireProjectTypes';
import type { HeadOrientation, HeadRules, HeadTempRating, HeadViolation, RoomFrame, SprinklerHead } from './floorTypes';

const FT_M = 0.3048;
const FT2_M2 = 0.09290304;
const SAMPLE_STEP = 0.5;
const EPS = 1e-9;

type P2 = [number, number];

// ─────────────────────────────── Frame ───────────────────────────────

export function roomFrame(polygon: number[], metresPerUnit: number): RoomFrame {
  const n = polygon.length / 2;
  let best = -1;
  let angle = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dx = (polygon[2 * j] - polygon[2 * i]) * metresPerUnit;
    const dy = (polygon[2 * j + 1] - polygon[2 * i + 1]) * metresPerUnit;
    const len = Math.hypot(dx, dy);
    if (len > best + EPS) {
      best = len;
      angle = Math.atan2(dy, dx);
    }
  }
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = polygon[2 * i];
    const y = polygon[2 * i + 1];
    const u = x * c + y * s;
    const v = -x * s + y * c;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  if (n === 0) return { origin: { x: 0, y: 0 }, angleRad: 0, lengthU: 0, lengthV: 0, metresPerUnit };
  return {
    origin: { x: minU * c - minV * s, y: minU * s + minV * c },
    angleRad: angle,
    lengthU: (maxU - minU) * metresPerUnit,
    lengthV: (maxV - minV) * metresPerUnit,
    metresPerUnit
  };
}

function toFrame(f: RoomFrame, x: number, y: number): P2 {
  const c = Math.cos(f.angleRad);
  const s = Math.sin(f.angleRad);
  const dx = x - f.origin.x;
  const dy = y - f.origin.y;
  return [(dx * c + dy * s) * f.metresPerUnit, (-dx * s + dy * c) * f.metresPerUnit];
}

function fromFrame(f: RoomFrame, u: number, v: number): { x: number; y: number } {
  const c = Math.cos(f.angleRad);
  const s = Math.sin(f.angleRad);
  const uu = u / f.metresPerUnit;
  const vv = v / f.metresPerUnit;
  return { x: f.origin.x + uu * c - vv * s, y: f.origin.y + uu * s + vv * c };
}

function polyToFrame(f: RoomFrame, polygon: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < polygon.length; i += 2) {
    const [u, v] = toFrame(f, polygon[i], polygon[i + 1]);
    out.push(u, v);
  }
  return out;
}

// ─────────────────────────────── Rules ───────────────────────────────

export function headRulesFor(room: Room, systemType: SprinklerSystemKind | null, settings: FireDesignInput): HeadRules {
  const hz = HAZARD_DESIGN[room.hazard];
  const o = room.headOverrides ?? {};
  const isExtra = room.hazard === 'extra-1' || room.hazard === 'extra-2';
  const tempRating: HeadTempRating =
    o.tempRating ?? (['mechanical', 'kitchen', 'laundry', 'bakery'].includes(room.roomTypeId) ? 'intermediate' : 'ordinary');
  const orientation: HeadOrientation =
    o.orientation ??
    (systemType === 'dry' || systemType === 'preaction' ? 'upright' : systemType === 'deluge' ? 'open-upright' : 'pendent');
  return {
    hazard: room.hazard,
    maxCoverageM2: Math.min(o.coverageFt2 ?? hz.maxCoverageFt2, hz.maxCoverageFt2) * FT2_M2,
    maxSpacingM: Math.min(o.spacingFt ?? hz.maxSpacingFt, hz.maxSpacingFt) * FT_M,
    minWallM: 0.102,
    minSeparationM: 1.83,
    k: o.k ?? (isExtra ? 8.0 : settings.sprinklerK),
    tempRating,
    orientation,
    densityGpmFt2: o.densityGpmFt2 ?? hz.densityGpmFt2,
    designAreaFt2: o.designAreaFt2 ?? hz.areaFt2
  };
}

// ─────────────────────────────── Reach / sample points ───────────────────────────────

interface Sample { u: number; v: number; i: number; j: number }

function samplePoints(frame: RoomFrame, poly: number[]): Sample[] {
  const out: Sample[] = [];
  const nu = Math.ceil(frame.lengthU / SAMPLE_STEP - 1e-9);
  const nv = Math.ceil(frame.lengthV / SAMPLE_STEP - 1e-9);
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const u = 0.25 + i * SAMPLE_STEP;
      const v = 0.25 + j * SAMPLE_STEP;
      if (pointInPolygon(u, v, poly)) out.push({ u, v, i, j });
    }
  }
  return out;
}

function reached(p: Sample, heads: P2[], smax: number): boolean {
  const h = smax / 2 + EPS;
  return heads.some((g) => Math.abs(g[0] - p.u) <= h && Math.abs(g[1] - p.v) <= h);
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function boundaryDist(px: number, py: number, poly: number[]): number {
  const n = poly.length / 2;
  let d = Infinity;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    d = Math.min(d, segDist(px, py, poly[2 * i], poly[2 * i + 1], poly[2 * j], poly[2 * j + 1]));
  }
  return d;
}

// ─────────────────────────────── Layout ───────────────────────────────

/** Even rows of heads over the whole room; a room whose shape breaks that pattern gets its own rows in every part of it. */
export function layoutRoomHeads(room: Room, metresPerUnit: number, rules: HeadRules): SprinklerHead[] {
  const even = evenHeads(room, metresPerUnit, rules);
  if (!even.length || !checkRoomHeads(room, even, metresPerUnit, rules).length) return even;
  const frame = roomFrame(room.polygon, metresPerUnit);
  const poly = polyToFrame(frame, room.polygon);
  const smax = rules.maxSpacingM;
  const corners: P2[] = Array.from({ length: poly.length / 2 }, (_, i) => [poly[2 * i], poly[2 * i + 1]]);
  const box = (list: P2[]): [number, number, number, number] => [Math.min(...list.map((q) => q[0])), Math.min(...list.map((q) => q[1])), Math.max(...list.map((q) => q[0])), Math.max(...list.map((q) => q[1]))];
  // the room as one part, and cut into strips at its corners along either side
  const cuts = (k: 0 | 1): number[] => corners.map((q) => q[k]).sort((a, b) => a - b).filter((v, i, l) => !i || v - l[i - 1] > 0.6);
  const strips = (k: 0 | 1): ReturnType<typeof box>[] => {
    const at = cuts(k);
    return at.slice(1).flatMap((hi, i) => {
      const part = clipHalfPlane(clipHalfPlane(corners, k ? 0 : 1, k ? 1 : 0, i + 2 === at.length ? Infinity : hi), k ? 0 : -1, k ? -1 : 0, i ? -at[i] : Infinity);
      return part.length < 3 ? [] : [box(part)];
    });
  };
  const inside = (u: number, v: number): boolean => pointInPolygon(u, v, poly) && boundaryDist(u, v, poly) >= rules.minWallM + 0.02;
  /** Head of one cell: its middle, or the middle of what the room leaves of it. */
  const headOf = (u0: number, v0: number, u1: number, v1: number): P2 | null => {
    const free: P2[] = [];
    const N = 12;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const q: P2 = [u0 + ((i + 0.5) * (u1 - u0)) / N, v0 + ((j + 0.5) * (v1 - v0)) / N];
      if (pointInPolygon(q[0], q[1], poly)) free.push(q);
    }
    if (free.length < 3) return null;
    const mid: P2 = free.length === N * N ? [(u0 + u1) / 2, (v0 + v1) / 2] : [free.reduce((a, q) => a + q[0], 0) / free.length, free.reduce((a, q) => a + q[1], 0) / free.length];
    if (inside(mid[0], mid[1])) return mid;
    const good = free.filter((q) => inside(q[0], q[1]));
    return good.length ? good.reduce((a, q) => (Math.hypot(q[0] - mid[0], q[1] - mid[1]) < Math.hypot(a[0] - mid[0], a[1] - mid[1]) ? q : a)) : null;
  };
  const faults = (list: SprinklerHead[]): number => checkRoomHeads(room, list, metresPerUnit, rules).reduce((a, q) => a + Math.max(1, q.headIds.length), 0);
  let best = { heads: even, n: faults(even) };
  const sets = [[box(corners)], strips(0), strips(1)];
  for (let more = 0; more <= 4 && best.n; more++) {
    for (const parts of sets) for (let mu = 0; mu <= more; mu++) {
      const mv = more - mu;
      const pts = parts.flatMap(([u0, v0, u1, v1]) => {
        const [lu, lv] = [u1 - u0, v1 - v0];
        let [nu, nv, least] = [1, 1, Infinity];
        for (let a = Math.max(1, Math.ceil(lu / smax - EPS)); a <= Math.ceil(lu / smax) + 12; a++) {
          const b = Math.max(1, Math.ceil(lv / smax - EPS), Math.ceil((lu * lv) / (a * rules.maxCoverageM2) - EPS));
          if (a * b < least || (a * b === least && Math.abs(lu / a - lv / b) < Math.abs(lu / nu - lv / nv))) [nu, nv, least] = [a, b, a * b];
        }
        nu += mu;
        nv += mv;
        return Array.from({ length: nu * nv }, (_, i) => { const [a, b] = [i % nu, Math.floor(i / nu)]; return headOf(u0 + (a * lu) / nu, v0 + (b * lv) / nv, u0 + ((a + 1) * lu) / nu, v0 + ((b + 1) * lv) / nv); }).filter((q): q is P2 => q !== null);
      });
      if (!pts.length) continue;
      const heads = asHeads(room, frame, pts);
      const n = faults(heads);
      if (n < best.n || (n === best.n && heads.length < best.heads.length)) best = { heads, n };
    }
  }
  if (best.n) {
    // a head too close to a slanted wall steps back from it
    const pts = best.heads.map((h): P2 => {
      const p = toFrame(frame, h.x, h.y) as P2;
      if (inside(p[0], p[1])) return p;
      for (let d = 0.02; d < 1; d += 0.02) for (let a = 0; a < 24; a++) {
        const q: P2 = [p[0] + d * Math.cos((a * Math.PI) / 12), p[1] + d * Math.sin((a * Math.PI) / 12)];
        if (inside(q[0], q[1])) return q;
      }
      return p;
    });
    const heads = asHeads(room, frame, pts);
    if (faults(heads) < best.n) return heads;
  }
  return best.heads;
}

function asHeads(room: Room, frame: RoomFrame, pts: P2[]): SprinklerHead[] {
  return pts.map((p, n) => {
    const { x, y } = fromFrame(frame, p[0], p[1]);
    // Snap to 1e-3 drawing units to strip trig round-off noise.
    return { id: `${room.id}-h${n + 1}`, x: Math.round(x * 1e3) / 1e3, y: Math.round(y * 1e3) / 1e3, manual: false };
  });
}

function evenHeads(room: Room, metresPerUnit: number, rules: HeadRules): SprinklerHead[] {
  if (room.polygon.length < 6) return [];
  const frame = roomFrame(room.polygon, metresPerUnit);
  const poly = polyToFrame(frame, room.polygon);
  const smax = rules.maxSpacingM;

  // Grid count: smallest nx·ny, ties → closer Sx/Sy.
  let bestNx = 0, bestNy = 0, bestN = Infinity, bestDiff = Infinity;
  for (let nx = 1; nx <= 200; nx++) {
    const sx = frame.lengthU / nx;
    if (sx > smax + EPS) continue;
    for (let ny = 1; ny <= 200; ny++) {
      const sy = frame.lengthV / ny;
      if (sy > smax + EPS || sx * sy > rules.maxCoverageM2 + EPS) continue;
      const total = nx * ny;
      const diff = Math.abs(sx - sy);
      if (total < bestN || (total === bestN && diff < bestDiff - 1e-12)) {
        bestN = total; bestDiff = diff; bestNx = nx; bestNy = ny;
      }
    }
  }
  if (bestN === Infinity) {
    bestNx = Math.max(1, Math.min(200, Math.ceil(frame.lengthU / smax)));
    bestNy = Math.max(1, Math.min(200, Math.ceil(frame.lengthV / smax)));
  }
  const sx = frame.lengthU / bestNx;
  const sy = frame.lengthV / bestNy;

  const pts: P2[] = [];
  for (let j = 0; j < bestNy; j++) {
    for (let i = 0; i < bestNx; i++) {
      const u = (i + 0.5) * sx;
      const v = (j + 0.5) * sy;
      if (pointInPolygon(u, v, poly)) pts.push([u, v]);
    }
  }

  // Gap fill.
  const samples = samplePoints(frame, poly);
  for (let pass = 0; pass < 3; pass++) {
    const open = samples.filter((p) => !reached(p, pts, smax));
    if (open.length === 0) break;
    const byKey = new Map<string, Sample>();
    for (const p of open) byKey.set(`${p.i},${p.j}`, p);
    const seen = new Set<string>();
    const clusters: Sample[][] = [];
    for (const p of open) {
      const k = `${p.i},${p.j}`;
      if (seen.has(k)) continue;
      const cl: Sample[] = [];
      const stack = [p];
      seen.add(k);
      while (stack.length) {
        const q = stack.pop()!;
        cl.push(q);
        for (let di = -1; di <= 1; di++) {
          for (let dj = -1; dj <= 1; dj++) {
            if (!di && !dj) continue;
            const nk = `${q.i + di},${q.j + dj}`;
            const nb = byKey.get(nk);
            if (nb && !seen.has(nk)) {
              seen.add(nk);
              stack.push(nb);
            }
          }
        }
      }
      clusters.push(cl);
    }
    for (const cl of clusters) {
      const cu = cl.reduce((a, p) => a + p.u, 0) / cl.length;
      const cv = cl.reduce((a, p) => a + p.v, 0) / cl.length;
      const minDist = (u: number, v: number) => pts.reduce((m, g) => Math.min(m, Math.hypot(g[0] - u, g[1] - v)), Infinity);
      if (pointInPolygon(cu, cv, poly) && minDist(cu, cv) >= rules.minSeparationM) {
        pts.push([cu, cv]);
      } else {
        let far = cl[0];
        let farD = -1;
        for (const p of cl) {
          const d = minDist(p.u, p.v);
          if (d > farD) { farD = d; far = p; }
        }
        pts.push([far.u, far.v]);
      }
    }
  }

  return asHeads(room, frame, pts);
}

// ─────────────────────────────── Coverage (Voronoi) ───────────────────────────────

/** Sutherland–Hodgman clip of a (possibly concave) polygon by the half-plane a·p ≤ c. */
function clipHalfPlane(poly: P2[], ax: number, ay: number, c: number): P2[] {
  const out: P2[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    const dp = ax * p[0] + ay * p[1] - c;
    const dq = ax * q[0] + ay * q[1] - c;
    const pin = dp <= 0;
    const qin = dq <= 0;
    if (pin) out.push(p);
    if (pin !== qin) {
      const t = dp / (dp - dq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

function shoelace(poly: P2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

export function headCoveragesM2(room: Room, heads: SprinklerHead[], metresPerUnit: number): Record<Id, number> {
  const out: Record<Id, number> = {};
  if (room.polygon.length < 6) return out;
  const frame = roomFrame(room.polygon, metresPerUnit);
  const poly = polyToFrame(frame, room.polygon);
  const inside = heads
    .map((h) => ({ id: h.id, p: toFrame(frame, h.x, h.y) }))
    .filter((h) => pointInPolygon(h.p[0], h.p[1], poly));
  const base: P2[] = [];
  for (let i = 0; i < poly.length; i += 2) base.push([poly[i], poly[i + 1]]);
  for (const h of inside) {
    let cell = base;
    for (const g of inside) {
      if (g === h) continue;
      const ax = 2 * (g.p[0] - h.p[0]);
      const ay = 2 * (g.p[1] - h.p[1]);
      if (ax === 0 && ay === 0) continue;
      const c = g.p[0] ** 2 + g.p[1] ** 2 - h.p[0] ** 2 - h.p[1] ** 2;
      cell = clipHalfPlane(cell, ax, ay, c);
      if (cell.length < 3) break;
    }
    out[h.id] = cell.length < 3 ? 0 : shoelace(cell);
  }
  return out;
}

// ─────────────────────────────── Checks ───────────────────────────────

const f2 = (n: number) => n.toFixed(2);

export function checkRoomHeads(room: Room, heads: SprinklerHead[], metresPerUnit: number, rules: HeadRules): HeadViolation[] {
  const out: HeadViolation[] = [];
  if (room.polygon.length < 6) return out;
  const frame = roomFrame(room.polygon, metresPerUnit);
  const poly = polyToFrame(frame, room.polygon);
  const fh = heads.map((h) => ({ h, p: toFrame(frame, h.x, h.y) }));
  const inside = fh.filter((e) => pointInPolygon(e.p[0], e.p[1], poly));
  const viol = (code: HeadViolation['code'], headIds: Id[], detail: string, reference: string) =>
    out.push({ code, roomId: room.id, headIds: [...new Set(headIds)], detail, reference });
  const nearestId = (u: number, v: number): Id | null => {
    let best: Id | null = null;
    let bd = Infinity;
    for (const e of inside) {
      const d = Math.hypot(e.p[0] - u, e.p[1] - v);
      if (d < bd) { bd = d; best = e.h.id; }
    }
    return best;
  };

  // HEAD_OUTSIDE_ROOM
  const outside = fh.filter((e) => !pointInPolygon(e.p[0], e.p[1], poly));
  if (outside.length) {
    viol('HEAD_OUTSIDE_ROOM', outside.map((e) => e.h.id), `${outside.length} head(s) lie outside the room polygon`, 'NFPA 13-2019 §9.5.1');
  }

  // WALL_MIN
  const wallBad = inside
    .map((e) => ({ e, d: boundaryDist(e.p[0], e.p[1], poly) }))
    .filter((x) => x.d < rules.minWallM - EPS);
  if (wallBad.length) {
    const m = Math.min(...wallBad.map((x) => x.d));
    viol('WALL_MIN', wallBad.map((x) => x.e.h.id), `Head ${f2(m)} m from a wall; minimum ${f2(rules.minWallM)} m (4 in)`, 'NFPA 13-2019 §10.2.5.2.3');
  }

  // HEAD_MIN_SEPARATION
  {
    const ids: Id[] = [];
    let m = Infinity;
    for (let i = 0; i < fh.length; i++) {
      for (let j = i + 1; j < fh.length; j++) {
        const d = Math.hypot(fh[i].p[0] - fh[j].p[0], fh[i].p[1] - fh[j].p[1]);
        if (d < rules.minSeparationM - EPS) {
          ids.push(fh[i].h.id, fh[j].h.id);
          m = Math.min(m, d);
        }
      }
    }
    if (ids.length) viol('HEAD_MIN_SEPARATION', ids, `Heads ${f2(m)} m apart; minimum ${f2(rules.minSeparationM)} m (6 ft)`, 'NFPA 13-2019 §10.2.5.3');
  }

  // COVERAGE_MAX
  {
    const cov = headCoveragesM2(room, heads, metresPerUnit);
    const bad = Object.entries(cov).filter(([, a]) => a > rules.maxCoverageM2 + 1e-6);
    if (bad.length) {
      const m = Math.max(...bad.map(([, a]) => a));
      viol('COVERAGE_MAX', bad.map(([id]) => id), `Head covers ${f2(m)} m²; maximum ${f2(rules.maxCoverageM2)} m²`, 'NFPA 13-2019 §9.5.2 / §10.2.4.2');
    }
  }

  // Reach: UNCOVERED_AREA / WALL_MAX / SPACING_MAX
  const hp: P2[] = inside.map((e) => e.p);
  const open = samplePoints(frame, poly).filter((p) => !reached(p, hp, rules.maxSpacingM));
  if (open.length) {
    const cheb = (p: Sample) => hp.reduce((m, g) => Math.min(m, Math.max(Math.abs(g[0] - p.u), Math.abs(g[1] - p.v))), Infinity);
    const unc: Sample[] = [];
    const wall: Sample[] = [];
    const spac: Sample[] = [];
    for (const p of open) {
      if (cheb(p) > rules.maxSpacingM + EPS) unc.push(p);
      else if (boundaryDist(p.u, p.v, poly) <= 0.5 + EPS) wall.push(p);
      else spac.push(p);
    }
    const ids = (ps: Sample[]) => ps.map((p) => nearestId(p.u, p.v)).filter((x): x is Id => x !== null);
    if (unc.length) {
      const worst = Math.max(...unc.map(cheb));
      const w = worst === Infinity ? 'no head in the room' : `${f2(worst)} m from the nearest head`;
      viol('UNCOVERED_AREA', ids(unc), `${unc.length} sample point(s) beyond ${f2(rules.maxSpacingM)} m of any head (worst: ${w})`, 'NFPA 13-2019 §9.5.2');
    }
    if (wall.length) {
      viol('WALL_MAX', ids(wall), `${wall.length} point(s) within 0.5 m of a wall are farther than ${f2(rules.maxSpacingM / 2)} m from a head (max distance to wall S/2)`, 'NFPA 13-2019 §10.2.5.2.1');
    }
    if (spac.length) {
      viol('SPACING_MAX', ids(spac), `${spac.length} point(s) are not within ${f2(rules.maxSpacingM / 2)} m of a head on both axes (max spacing ${f2(rules.maxSpacingM)} m)`, 'NFPA 13-2019 §10.2.5.1');
    }
  }
  return out;
}
