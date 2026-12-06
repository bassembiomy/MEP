/**
 * Feed main and FDC overlay of a level (sub-project 7, spec §7), in drawing units: the feed main and zone mains on
 * FP-FEED with size tags, the riser isolation / zone isolation valves, the ball drip and the check valve on FP-VALVE with
 * their tags, and the FDC symbol with the text `FDC 2 x 2½" (4")`. Drawn only while the system riser is fresh and only
 * on the level that holds the feed main. NFPA 14-2019 §6.3.5.1, §6.4.
 */
import { PLAN_UNIT_M, sizeTag } from '../floor/floorPipingOverlay';
import { symbolDef } from '../drawing/symbolLibrary';
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id, OverlayPrimitive } from '../project/fireProjectTypes';

const TAG_H_M = 0.2;

type P2 = { x: number; y: number };

/** Polyline (flat x,y list) with cumulative lengths; helpers to find a point, a direction and to cut port spans out. */
class Poly {
  readonly pts: P2[] = [];
  readonly cum: number[] = [0];
  constructor(flat: number[]) {
    for (let i = 0; i + 1 < flat.length; i += 2) this.pts.push({ x: flat[i], y: flat[i + 1] });
    for (let i = 1; i < this.pts.length; i++) this.cum.push(this.cum[i - 1] + Math.hypot(this.pts[i].x - this.pts[i - 1].x, this.pts[i].y - this.pts[i - 1].y));
  }
  get length(): number {
    return this.cum[this.cum.length - 1] ?? 0;
  }
  /** Closest point on the polyline: distance, arc length, direction (deg) of its segment. */
  nearest(q: P2): { d: number; s: number; dirDeg: number } {
    let best = { d: Infinity, s: 0, dirDeg: 0 };
    for (let i = 0; i + 1 < this.pts.length; i++) {
      const a = this.pts[i];
      const b = this.pts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const L2 = dx * dx + dy * dy;
      if (L2 < 1e-12) continue;
      const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / L2));
      const d = Math.hypot(q.x - (a.x + t * dx), q.y - (a.y + t * dy));
      if (d < best.d) best = { d, s: this.cum[i] + t * Math.sqrt(L2), dirDeg: (Math.atan2(dy, dx) * 180) / Math.PI };
    }
    return best;
  }
  pointAt(s: number): P2 {
    const t = Math.max(0, Math.min(this.length, s));
    for (let i = 0; i + 1 < this.pts.length; i++) {
      if (t <= this.cum[i + 1] + 1e-9) {
        const L = this.cum[i + 1] - this.cum[i];
        const f = L > 0 ? (t - this.cum[i]) / L : 0;
        return { x: this.pts[i].x + (this.pts[i + 1].x - this.pts[i].x) * f, y: this.pts[i].y + (this.pts[i + 1].y - this.pts[i].y) * f };
      }
    }
    return this.pts[this.pts.length - 1];
  }
  /** Sub-polylines left after removing the arc-length intervals. */
  pieces(cuts: [number, number][]): number[][] {
    const keep: [number, number][] = [];
    let cursor = 0;
    for (const [c0, c1] of [...cuts].sort((a, b) => a[0] - b[0])) {
      if (c0 > cursor + 1e-6) keep.push([cursor, c0]);
      cursor = Math.max(cursor, c1);
    }
    if (this.length > cursor + 1e-6) keep.push([cursor, this.length]);
    return keep.map(([a, b]) => {
      const flat: number[] = [];
      const p0 = this.pointAt(a);
      flat.push(p0.x, p0.y);
      for (let i = 1; i + 1 < this.pts.length; i++) if (this.cum[i] > a + 1e-6 && this.cum[i] < b - 1e-6) flat.push(this.pts[i].x, this.pts[i].y);
      const p1 = this.pointAt(b);
      flat.push(p1.x, p1.y);
      return flat;
    });
  }
}

/** Longest segment of a flat polyline: midpoint and direction (unit), drawing units. */
function longestRun(points: number[]): { x: number; y: number; dx: number; dy: number; len: number } | null {
  let best: { x: number; y: number; dx: number; dy: number; len: number } | null = null;
  for (let i = 0; i + 3 < points.length; i += 2) {
    const ax = points[i], ay = points[i + 1], bx = points[i + 2], by = points[i + 3];
    const len = Math.hypot(bx - ax, by - ay);
    if (len > 1e-9 && (!best || len > best.len)) best = { x: (ax + bx) / 2, y: (ay + by) / 2, dx: (bx - ax) / len, dy: (by - ay) / len, len };
  }
  return best;
}

const portHalfM = (block: string): number => {
  const xs = symbolDef(block).ports.map((q) => q.x);
  return ((Math.max(...xs) - Math.min(...xs)) * PLAN_UNIT_M) / 2;
};

export function feedMainOverlay(p: FireProject, levelId: Id): OverlayPrimitive[] {
  const sr = p.generated.riser;
  if (!sr || p.generated.stale || !sr.feedMain || sr.feedMain.levelId !== levelId) return [];
  const fm = sr.feedMain;
  const mpu = resolveLevel(p, levelId).drawing?.metresPerUnit ?? 0.001;
  const u = (m: number): number => m / mpu;
  const out: OverlayPrimitive[] = [];
  const sym = (block: string, at: P2, rotationDeg: number, attrs: Record<string, string>, layer: OverlayPrimitive['layer'] = 'FP-VALVE'): OverlayPrimitive => ({
    kind: 'symbol',
    levelId,
    layer,
    block,
    center: { x: at.x, y: at.y },
    rotationDeg,
    attrs,
    sizeM: PLAN_UNIT_M
  });

  // symbols on the polylines: each sits on its pipe, rotated along it, with its port span cut out of the pipe
  const polys = fm.segments.map((s) => ({ seg: s, poly: new Poly(s.points), cuts: [] as [number, number][] }));
  const tol = u(0.05);
  const onPipe = (at: P2, role?: string): { e: (typeof polys)[number]; s: number; dirDeg: number } | null => {
    let best: { e: (typeof polys)[number]; s: number; dirDeg: number; d: number } | null = null;
    for (const e of polys) {
      if (role && e.seg.role !== role) continue;
      const n = e.poly.nearest(at);
      if (n.d <= tol && (!best || n.d < best.d)) best = { e, s: n.s, dirDeg: n.dirDeg, d: n.d };
    }
    return best;
  };
  const inlineOn = (block: string, at: P2, attrs: Record<string, string>, role?: string, _flowOnly = false): void => {
    const hit = onPipe(at, role);
    const rot = hit ? hit.dirDeg : 0;
    out.push(sym(block, at, rot, attrs));
    if (hit) {
      const h = u(portHalfM(block));
      hit.e.cuts.push([hit.s - h, hit.s + h]);
    }
  };

  // FDC at the wall: the block faces out of the building, its pipe port toward the system along the FDC line
  const f = fm.fdc;
  const fdcLine = polys.find((e) => e.seg.role === 'fdc');
  let fdcDir = 0;
  if (fdcLine && fdcLine.poly.pts.length >= 2) {
    const a = fdcLine.poly.pts[0];
    const b = fdcLine.poly.pts[1];
    fdcDir = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    fdcLine.cuts.push([0, u(0.5)]);
  }
  out.push(sym('FP-DEV-FDC-WALL', { x: f.x, y: f.y }, fdcDir, { TAG: 'FDC', SIZE: sizeTag(f.sizeIn), REMARKS: `${f.inlets} x ${sizeTag(2.5)} INLETS` }));
  // ball drip then check valve at their modelled points on the FDC line; short tags when the line is short
  const roomy = !!fdcLine && fdcLine.poly.length >= u(1.6);
  for (const v of fm.valves) {
    let at = { x: v.x, y: v.y };
    if (v.kind === 'ball-drip') inlineOn('FP-VLV-BALLDRIP', at, roomy ? { TAG: v.tag, SIZE: sizeTag(v.sizeIn) } : { TAG: 'BD', SIZE: '', REMARKS: v.tag }, 'fdc');
    else if (v.kind === 'check') inlineOn('FP-VLV-CHK', at, roomy ? { TAG: v.tag, SIZE: sizeTag(v.sizeIn) } : { TAG: 'CV', SIZE: sizeTag(v.sizeIn), REMARKS: v.tag }, 'fdc', true);
    else if (v.kind === 'riser-isolation' || v.kind === 'zone-isolation') inlineOn('FP-VLV-OSY', at, { TAG: v.tag, SIZE: sizeTag(v.sizeIn), REMARKS: 'SUPERVISED OPEN' });
  }
  const main = polys.find((e) => e.seg.role === 'main');
  if (main && main.poly.pts.length > 0) {
    const o = main.poly.pts[0];
    const dir = main.poly.pts.length > 1 ? (Math.atan2(main.poly.pts[1].y - o.y, main.poly.pts[1].x - o.x) * 180) / Math.PI : 0;
    out.push(sym('FP-RISER-UP', o, dir + 180, { TAG: 'PUMP RM', SIZE: sizeTag(fm.sizeIn) }));
    main.cuts.push([0, u(0.22)]);
  }

  for (const e of polys) {
    const pieces = e.poly.pieces(e.cuts);
    let run: ReturnType<typeof longestRun> = null;
    for (const flat of pieces) {
      out.push({ kind: 'polyline', levelId, layer: 'FP-FEED', points: flat });
      const r = longestRun(flat);
      if (r && (!run || r.len > run.len)) run = r;
    }
    if (run && run.len * mpu >= 0.8) {
      // size tag beside the run (above a horizontal run, to the right of a vertical one)
      const nx = -run.dy, ny = run.dx;
      const side = ny < 0 || (ny === 0 && nx < 0) ? -1 : 1;
      out.push({
        kind: 'text',
        levelId,
        layer: 'FP-SIZE',
        center: { x: run.x + side * nx * u(TAG_H_M * 0.9), y: run.y + side * ny * u(TAG_H_M * 0.9) },
        text: `${e.seg.role === 'main' ? 'FM' : e.seg.role === 'zone-main' ? 'ZM' : 'FDC'} ${sizeTag(e.seg.sizeIn)}`,
        height: u(TAG_H_M * 0.8)
      });
    }
  }
  return out;
}
