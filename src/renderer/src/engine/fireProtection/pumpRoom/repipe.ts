/**
 * Re-pipe (sub-project 9): route the pipes whose end equipment was moved, inside the outline, on a 50 mm grid.
 *
 * Only the pipes in `specs` change; their ids are kept. A pipe is its rigid ends (the trim attached to the pump,
 * fixed per NFPA 20) plus a routed middle. Valves that are not attached keep their distance from the start of their
 * pipe. A pipe that cannot be routed is drawn straight and dashed, and fails PR-ROUTE. Deterministic.
 */
import type { EquipmentOverride, PipeSegment2D, PlacedEquipment, PlacedValve, PumpRoomLayout, Rect, SensingLine } from '../fpTypes';
import { outsideDiameterMm } from '../standards/pipeData';
import type { OverrideResult, RouteSpec } from './applyOverrides';
import { controllerWorkspace, doorSwing, openingOf } from './checkPumpRoom';
import type { Pt } from './geom';
import { arcDistanceOf, dist, distToBoundary, distToSeg, growRect, insideTol, nearestOnSeg, offsetPolygon, pointAt, polyLength, simplify } from './geom';
import type { PlacedSeg } from './router';
import { route } from './router';

const WALL_CLEAR_MM = 50;
const BODY_KINDS = new Set<PlacedEquipment['kind']>(['fire-pump', 'jockey-pump', 'controller', 'fuel-tank', 'transfer-switch', 'drain-pit']);

const segsOf = (pts: Pt[]): PlacedSeg[] => pts.slice(1).map((b, i) => ({ a: pts[i], b }));

function advance(p: Pt, dir: Pt, stop: (q: Pt) => boolean, maxMm = 4000): Pt {
  let q: Pt = [p[0], p[1]];
  for (let t = 0; t <= maxMm && !stop(q); t += 5) q = [p[0] + dir[0] * t, p[1] + dir[1] * t];
  return [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10];
}

function strictlyInside(p: Pt, r: Rect): boolean {
  return p[0] > r.x + 1e-6 && p[0] < r.x + r.w - 1e-6 && p[1] > r.y + 1e-6 && p[1] < r.y + r.h - 1e-6;
}

/** Hard obstacles for a pipe of outside diameter `od`: pads and footprints grown by 100 mm and the pipe radius, controller working spaces, door swings. */
export function obstaclesFor(layout: PumpRoomLayout, poly: Pt[], od: number, ownCtrl?: string): Rect[] {
  const g = 100 + od / 2;
  const out: Rect[] = [];
  for (const e of layout.equipment) {
    if (!BODY_KINDS.has(e.kind)) continue;
    out.push(growRect(e.pad ?? e.rect, g));
    if (e.kind === 'controller' && e.tag !== ownCtrl) out.push(controllerWorkspace(e));
  }
  for (const d of layout.doors) out.push(doorSwing(openingOf(d, poly)));
  return out;
}

export function repipe(res: OverrideResult, poly: Pt[]): PumpRoomLayout {
  const layout = res.layout;
  const done = new Set<string>();
  const pending = new Set(res.specs.map((s) => s.id));
  const pipeIdx = (id: string): number => layout.pipes.findIndex((q) => q.id === id);

  for (const spec of res.specs) {
    const k = pipeIdx(spec.id);
    if (k < 0) continue;
    const od = outsideDiameterMm(spec.sizeIn);
    const region = offsetPolygon(poly, -(od / 2 + WALL_CLEAR_MM));
    const obstacles = obstaclesFor(layout, poly, od, spec.ownCtrl);
    const placed: PlacedSeg[] = [];
    for (const q of layout.pipes) {
      if (q.id === spec.id || spec.touches.includes(q.id)) continue;
      if (pending.has(q.id) && !done.has(q.id)) continue;
      if (q.unrouted) continue;
      placed.push(...segsOf(q.points));
    }

    const prefix: Pt[] = spec.prefix.map((p) => [p[0], p[1]]);
    let start = prefix[prefix.length - 1];
    // sensing taps follow their host pipe
    if (spec.id.startsWith('SNS-') && spec.touches.length > 0) {
      const host = layout.pipes.find((q) => q.id === spec.touches[0]);
      if (host && arcDistanceOf(host.points, start, 1) === null) {
        let best: Pt = start;
        let bd = Infinity;
        for (let i = 1; i < host.points.length; i++) {
          const q = nearestOnSeg(start, host.points[i - 1], host.points[i]);
          const d = dist(q, start);
          if (d < bd) {
            bd = d;
            best = q;
          }
        }
        prefix[prefix.length - 1] = best;
        start = best;
      }
    }
    if (spec.leave) {
      if (spec.own) {
        const grown = growRect(spec.own, 100 + od / 2 + 5);
        start = advance(start, spec.leave, (q) => !strictlyInside(q, grown));
        prefix.push(start);
      }
      if (!insideTol(start, region, 0.5)) {
        start = advance(start, spec.leave, (q) => insideTol(q, region, 0));
        prefix.push(start);
      }
    } else if (!insideTol(start, region, 0.5)) {
      // a start outside the region without a direction: step to the nearest region point
      let best: Pt = start, bd = Infinity;
      for (let i = 0; i < region.length; i++) {
        const q = nearestOnSeg(start, region[i], region[(i + 1) % region.length]);
        const d = dist(q, start);
        if (d < bd) {
          bd = d;
          best = q;
        }
      }
      start = best;
      prefix.push(start);
    }

    const anchors: Pt[] = [...prefix, ...spec.suffix];
    let goalPred: ((p: Pt) => boolean) | undefined;
    let end: Pt | undefined = spec.suffix.length > 0 ? spec.suffix[0] : undefined;
    let fallbackEnd: Pt = spec.suffix.length > 0 ? spec.suffix[spec.suffix.length - 1] : start;
    if (spec.goal && 'pipes' in spec.goal) {
      const targets = spec.goal.pipes.map((id) => layout.pipes.find((q) => q.id === id)).filter((q): q is PipeSegment2D => !!q);
      fallbackEnd = spec.goal.fallback;
      if (targets.length > 0) goalPred = (p) => targets.some((t) => t.points.some((a, i) => i + 1 < t.points.length && distToSeg(p, a, t.points[i + 1]) <= 1e-3));
      else end = spec.goal.fallback;
      anchors.push(spec.goal.fallback);
    } else if (spec.goal && 'trench' in spec.goal) {
      const path = layout.trench.path;
      goalPred = (p) => path.some((a, i) => i + 1 < path.length && distToSeg(p, a, path[i + 1]) <= 1e-3);
      fallbackEnd = path[Math.min(1, path.length - 1)];
      anchors.push(...path);
    } else if (spec.goal && 'wall' in spec.goal) {
      const edges = region.map((a, i): [Pt, Pt] => [a, region[(i + 1) % region.length]]);
      const north = edges.filter(([a, b]) => {
        const l = dist(a, b) || 1;
        const nrm: Pt = [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; // outward normal of an anticlockwise ring
        return nrm[1] > 0.7;
      });
      goalPred = (p) => north.some(([a, b]) => distToSeg(p, a, b) <= 0.5);
      fallbackEnd = [start[0], start[1] + 1000];
    }

    let mid: Pt[] | null;
    if (end && dist(start, end) < 1e-6) mid = [start];
    else mid = route({ region, obstacles, placed }, { start, startDir: spec.leave, end, goal: goalPred, anchors });

    let pts: Pt[];
    let unrouted = false;
    if (mid) {
      pts = simplify([...prefix.slice(0, -1), ...mid, ...spec.suffix.slice(spec.suffix.length > 0 && dist(mid[mid.length - 1], spec.suffix[0]) < 1e-6 ? 1 : 0)]);
      if (spec.goal && 'wall' in spec.goal) {
        // through the wall: continue north to the outline and its thickness
        const last = pts[pts.length - 1];
        const exit = advance(last, [0, 1], (q) => !insideTol(q, poly, 0) || false, 20000);
        pts = simplify([...pts, [last[0], exit[1] + layout.wallThicknessMm]]);
      }
    } else {
      pts = [prefix[0], fallbackEnd];
      unrouted = true;
    }
    const oldPts = spec.oldPoints;
    layout.pipes[k] = { ...layout.pipes[k], points: pts, ...(unrouted ? { unrouted: true } : {}) };
    if (!unrouted) delete layout.pipes[k].unrouted;
    done.add(spec.id);

    relocateValves(layout, spec, oldPts, pts, unrouted);
    if (spec.id.startsWith('SNS-')) updateSensingLine(layout, spec, oldPts, pts);
  }
  return layout;
}

/** Valves of a re-routed pipe that are not attached trim keep their distance from the start of the pipe. */
function relocateValves(layout: PumpRoomLayout, spec: RouteSpec, oldPts: Pt[], newPts: Pt[], unrouted: boolean): void {
  if (unrouted || spec.id.startsWith('SNS-')) return;
  const total = polyLength(newPts);
  for (const v of layout.valves) {
    if (spec.attached.has(v.tag) || v.service !== spec.service || v.kind === 'sensing-check') continue;
    const s = arcDistanceOf(oldPts, [v.x, v.y], 1);
    if (s === null) continue;
    const q = pointAt(newPts, Math.min(s, Math.max(0, total - 1)));
    v.x = Math.round(q.p[0]);
    v.y = Math.round(q.p[1]);
    v.angleDeg = (Math.atan2(q.dir[1], q.dir[0]) * 180) / Math.PI;
  }
}

/** Sensing line: record and its two check valves (0.3 m from the tap and 1.5 m further, ≥ 1.5 m apart, NFPA 20 §4.32). */
function updateSensingLine(layout: PumpRoomLayout, spec: RouteSpec, oldPts: Pt[], newPts: Pt[]): void {
  const ctrl = spec.id.slice(4);
  const line = layout.sensingLines.find((s: SensingLine) => s.controllerTag === ctrl);
  if (!line) return;
  const len = polyLength(newPts);
  const d1 = Math.min(300, len * 0.14), d2 = len >= 2100 ? 1800 : Math.max(d1, len * 0.86);
  const a = pointAt(newPts, d1), b = pointAt(newPts, d2);
  line.points = newPts;
  line.lengthMm = len;
  line.checkValves = [a.p, b.p].map((p) => ({ x: Math.round(p[0]), y: Math.round(p[1]) }));
  line.checkValveSpacingMm = Math.round(d2 - d1);
  const checks = layout.valves.filter((v: PlacedValve) => v.kind === 'sensing-check' && arcDistanceOf(oldPts, [v.x, v.y], 1) !== null);
  checks.forEach((v, i) => {
    const q = i === 0 ? a : b;
    v.x = Math.round(q.p[0]);
    v.y = Math.round(q.p[1]);
    v.angleDeg = (Math.atan2(q.dir[1], q.dir[0]) * 180) / Math.PI;
  });
}

// ──────────────────────────── outline: wall ends, openings ────────────────────────────

/** First crossing of the ray p + t·d (t > 0) with the outline where it leaves the polygon. */
function exitPoint(p: Pt, d: Pt, poly: Pt[]): Pt | null {
  let best: { t: number; q: Pt } | null = null;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const den = d[0] * ey - d[1] * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / den;
    const u = ((a[0] - p[0]) * d[1] - (a[1] - p[1]) * d[0]) / den;
    if (t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9 && (!best || t < best.t)) best = { t, q: [p[0] + d[0] * t, p[1] + d[1] * t] };
  }
  return best ? best.q : null;
}

/** Nearest point of the outline to p, with its edge index. */
function nearestOnOutline(p: Pt, poly: Pt[]): { q: Pt; edge: number } {
  let best = { q: poly[0], edge: 0, d: Infinity };
  for (let i = 0; i < poly.length; i++) {
    const q = nearestOnSeg(p, poly[i], poly[(i + 1) % poly.length]);
    const d = dist(p, q);
    if (d < best.d - 1e-9) best = { q, edge: i, d };
  }
  return { q: best.q, edge: best.edge };
}

/**
 * Wall ends and openings on the outline (spec §3.4): a pipe that ends in a wall of the drawn rectangle but not in a wall of
 * the outline is cut at the outline and continues through the wall; its penetration moves with it. Doors and louvers that
 * are off the outline, and the ones the user moved, snap to the nearest outline edge.
 */
export function fitToOutline(layout: PumpRoomLayout, poly: Pt[], openingMoves: Map<string, EquipmentOverride>): void {
  const wallT = layout.wallThicknessMm;
  const band = Math.max(wallT, ...layout.penetrations.filter((q) => q.wall === 'west').map((q) => -2 * q.x)) + 1;
  const moveHose = (from: Pt, delta: Pt): void => {
    for (const v of layout.valves) if (v.kind === 'hose-valve' && dist([v.x, v.y], from) <= 400) {
      v.x = Math.round(v.x + delta[0]);
      v.y = Math.round(v.y + delta[1]);
    }
  };
  for (const pen of layout.penetrations) {
    for (const q of layout.pipes) {
      if (q.service !== pen.service || q.unrouted || q.points.length < 2) continue;
      for (const atStart of [false, true]) {
        const n = q.points.length;
        const e = atStart ? q.points[0] : q.points[n - 1];
        const prev = atStart ? q.points[1] : q.points[n - 2];
        if (dist(e, [pen.x, pen.y]) > wallT + 400) continue;
        if (distToBoundary(e, poly) <= band) continue; // already in a wall of the outline
        const len = dist(prev, e);
        if (len < 1e-6) continue;
        const dir: Pt = [(e[0] - prev[0]) / len, (e[1] - prev[1]) / len];
        const x = exitPoint(prev, dir, poly);
        if (!x) continue;
        const ne: Pt = [x[0] + dir[0] * wallT, x[1] + dir[1] * wallT];
        const idx = atStart ? 0 : n - 1;
        const old = q.points[idx];
        q.points[idx] = ne;
        pen.x = x[0] + (dir[0] * wallT) / 2;
        pen.y = x[1] + (dir[1] * wallT) / 2;
        moveHose(old, [ne[0] - old[0], ne[1] - old[1]]);
        if (q.id === 'OUT-1') layout.systemOutlet = { ...layout.systemOutlet, x: ne[0], y: ne[1] };
        const zo = /^HDR-Z(\d+)$/.exec(q.id);
        if (zo) layout.zoneOutlets = layout.zoneOutlets.map((z) => (z.zoneIndex === Number(zo[1]) ? { ...z, x: ne[0], y: ne[1] } : z));
      }
    }
  }

  const fitOpening = (o: { x: number; y: number; widthMm: number; wall: 'east' | 'north' | 'south'; edge?: number }, move: EquipmentOverride | undefined): void => {
    const op = openingOf(o, poly);
    const h = op.widthMm / 2;
    const valid = (c: Pt): boolean => {
      const e0: Pt = [c[0] - op.along[0] * h, c[1] - op.along[1] * h];
      const e1: Pt = [c[0] + op.along[0] * h, c[1] + op.along[1] * h];
      return distToBoundary(c, poly) <= 1 && distToBoundary(e0, poly) <= 1 && distToBoundary(e1, poly) <= 1;
    };
    if (!move && valid(op.centre)) return;
    const want: Pt = move ? [op.centre[0] + move.dxMm, op.centre[1] + move.dyMm] : op.centre;
    const near = nearestOnOutline(want, poly);
    const a = poly[near.edge], b = poly[(near.edge + 1) % poly.length];
    const el = dist(a, b);
    const along: Pt = [(b[0] - a[0]) / (el || 1), (b[1] - a[1]) / (el || 1)];
    let t = (near.q[0] - a[0]) * along[0] + (near.q[1] - a[1]) * along[1];
    const lo = Math.min(h + 100, el / 2), hi = Math.max(el - h - 100, el / 2);
    t = Math.max(lo, Math.min(hi, t));
    o.x = a[0] + along[0] * t;
    o.y = a[1] + along[1] * t;
    o.edge = near.edge;
  };
  layout.doors.forEach((d, i) => fitOpening(d, openingMoves.get(`DOOR-${i + 1}`)));
  layout.louvers.forEach((d, i) => fitOpening(d, openingMoves.get(`LVR-${i + 1}`)));
}

