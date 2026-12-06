/**
 * Feed main and FDC hookup (sub-project 7, spec §5 and §6): routes the pump-room discharge to the base of every
 * standpipe riser on the pump-room level (a greedy Steiner-like tree in the corridors), the booster zone mains to the
 * express risers, and the fire department connection line with its ball drip and check valve. Also routes the standpipe
 * offsets between levels. Pure; called from `generateSystemRiser`.
 *
 * NFPA 14-2019 §6.3.5.1 (riser isolation valves), §6.4 (FDC), §7.3 (riser offsets), §7.6 (sizes);
 * NFPA 13-2019 §16.12.5 (no shutoff between the FDC and the system), §28.2.2.1 (Hazen-Williams).
 */
import { designFireProtectionSystem } from '../fireProtectionEngine';
import type { DesignCheck, FireDesignResult } from '../fpTypes';
import { fittingsEquivalentFt, hazenWilliamsPsiPerFt } from '../hydraulics';
import { resolveLevel } from '../project/fireProjectModel';
import { pumpRoomFrame, roomPolygonUnits, tankPolygonUnits } from '../project/pumpRoomPlacement';
import type { FireProject, Id, StairArea } from '../project/fireProjectTypes';
import { pointInPolygon } from '../project/levelGeometry';
import { treeToFireInput } from '../project/treeToFireInput';
import { standpipeAnchor } from '../riser/riserPlanOverlay';
import type { FeedMain, StandpipeStack, SystemRiser } from '../riser/riserTypes';
import { internalDiameterIn } from '../standards/pipeData';
import { createRouter, type RouteResult, type Router, type TargetSet } from './orthoRouter';

type V = { x: number; y: number };

const FT_PER_M = 3.28084;
const HW_C = 120;
const XR_STEP_M = 0.35;
const OFFSET_MIN_M = 0.3;
const ROOT_INSET_M = 0.6;
const RISER_VALVE_M = 1.0;
const FDC_MIN_FROM_OUTLET_M = 3;
const FDC_SAMPLE_M = 0.5;
const FDC_TRIES = 8;
/** Shortest automatic FDC line: room for the wall sleeve, the ball drip and the check valve on a shop drawing. */
const FDC_MIN_LINE_M = 2.5;
const HYDRANT_LIMIT_M = 30.5;

const f1 = (v: number): string => v.toFixed(1);
const key = (x: number, y: number): string => `${Math.round(x * 10)}:${Math.round(y * 10)}`;

function pairsOf(points: number[]): V[] {
  const out: V[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) out.push({ x: points[i], y: points[i + 1] });
  return out;
}

function polyLenUnits(points: number[]): number {
  let l = 0;
  for (let i = 0; i + 3 < points.length; i += 2) l += Math.hypot(points[i + 2] - points[i], points[i + 3] - points[i + 1]);
  return l;
}

/** Point at arc length `s` (drawing units) along a polyline, clamped to its ends. */
function pointAlong(points: number[], s: number): V {
  let acc = 0;
  for (let i = 0; i + 3 < points.length; i += 2) {
    const ax = points[i], ay = points[i + 1], bx = points[i + 2], by = points[i + 3];
    const l = Math.hypot(bx - ax, by - ay);
    if (l > 1e-12 && acc + l >= s) {
      const t = Math.max(0, (s - acc) / l);
      return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t };
    }
    acc += l;
  }
  return { x: points[points.length - 2], y: points[points.length - 1] };
}

function ownerOf(p: FireProject, levelId: Id) {
  const rl = resolveLevel(p, levelId);
  return p.levels.find((l) => l.id === rl.ownerId) ?? rl.level;
}

function stairByTag(p: FireProject, levelId: Id, tag: string): StairArea | undefined {
  return resolveLevel(p, levelId).stairAreas.find((s) => s.tag === tag && s.polygon.length >= 6);
}

// ---------------------------------------------------------------------------------------------
// standpipe offsets (spec §5)
// ---------------------------------------------------------------------------------------------

/** Offsets of every stack: where the anchor moves more than 0.3 m between two consecutive levels. */
export function standpipeOffsets(p: FireProject, stacks: StandpipeStack[]): StandpipeStack[] {
  const routers = new Map<Id, Router>();
  const routerOf = (levelId: Id): Router => {
    let r = routers.get(levelId);
    if (!r) {
      r = createRouter(p, levelId);
      routers.set(levelId, r);
    }
    return r;
  };
  return stacks.map((st) => {
    const offsets: StandpipeStack['offsets'] = [];
    for (let i = 0; i + 1 < st.levelIds.length; i++) {
      const lo = st.levelIds[i];
      const hi = st.levelIds[i + 1];
      const sLo = stairByTag(p, lo, st.tag);
      const sHi = stairByTag(p, hi, st.tag);
      if (!sLo || !sHi) continue;
      const mpuLo = resolveLevel(p, lo).drawing?.metresPerUnit ?? 0.001;
      const mpuHi = resolveLevel(p, hi).drawing?.metresPerUnit ?? 0.001;
      const a = standpipeAnchor(ownerOf(p, lo), sLo);
      const bRaw = standpipeAnchor(ownerOf(p, hi), sHi);
      const b = { x: (bRaw.x * mpuHi) / mpuLo, y: (bRaw.y * mpuHi) / mpuLo };
      if (Math.hypot(b.x - a.x, b.y - a.y) * mpuLo <= OFFSET_MIN_M) continue;
      let points: number[] | null = null;
      try {
        const r = routerOf(lo);
        const t = r.targets();
        t.addPoint(b.x, b.y);
        const res = r.route(a, t, { pass: r.obstacles.filter((o) => o.kind === 'stair').map((o) => o.id) });
        if (res && res.points.length >= 4) points = [...res.points.slice(0, -2), b.x, b.y];
        else if (res && res.points.length === 2) points = [a.x, a.y, b.x, b.y];
      } catch {
        points = null;
      }
      offsets.push({ levelId: lo, points: points ?? [a.x, a.y, b.x, a.y, b.x, b.y] });
    }
    return { ...st, offsets };
  });
}

// ---------------------------------------------------------------------------------------------
// feed main (spec §6)
// ---------------------------------------------------------------------------------------------

export interface FeedMainResult {
  feedMain: FeedMain | null;
  /** The feed checks (`feed-*`, `fdc-*`), also when the feed main is null (then only `feed-route`, warn). */
  checks: DesignCheck[];
}

const WARN_NO_ROUTE = (detail: string): FeedMainResult => ({
  feedMain: null,
  checks: [
    {
      id: 'feed-route',
      title: 'Feed main from the pump room',
      reference: 'NFPA 14-2019 §7.6; NFPA 20-2019 §4.16',
      status: 'warn',
      detail
    }
  ]
});

/**
 * Shortest distances (m) from `root` along polylines joined at shared vertices (ties are inserted before the call), and a
 * walker that returns the fittings on the path to a node: bends are 90° elbows, nodes where three or more runs meet are tees.
 */
function treeDistances(polys: number[][], root: V, mpu: number): { dist: Map<string, number>; fittings: (k: string) => { elbows: number; tees: number } } {
  const adj = new Map<string, { to: string; w: number }[]>();
  const at = new Map<string, V>();
  const add = (a: V, b: V): void => {
    const w = Math.hypot(b.x - a.x, b.y - a.y) * mpu;
    const ka = key(a.x, a.y), kb = key(b.x, b.y);
    at.set(ka, a);
    at.set(kb, b);
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    if (!adj.get(ka)!.some((e) => e.to === kb)) {
      adj.get(ka)!.push({ to: kb, w });
      adj.get(kb)!.push({ to: ka, w });
    }
  };
  for (const pl of polys) {
    const q = pairsOf(pl);
    for (let i = 0; i + 1 < q.length; i++) add(q[i], q[i + 1]);
  }
  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const done = new Set<string>();
  dist.set(key(root.x, root.y), 0);
  for (;;) {
    let best: string | null = null;
    for (const [k, d] of dist) if (!done.has(k) && (best === null || d < dist.get(best)!)) best = k;
    if (best === null) break;
    done.add(best);
    for (const e of adj.get(best) ?? []) {
      const nd = dist.get(best)! + e.w;
      if (nd < (dist.get(e.to) ?? Infinity)) {
        dist.set(e.to, nd);
        prev.set(e.to, best);
      }
    }
  }
  const fittings = (k: string): { elbows: number; tees: number } => {
    const path: string[] = [k];
    while (prev.has(path[path.length - 1])) path.push(prev.get(path[path.length - 1])!);
    let elbows = 0, tees = 0;
    for (let i = 1; i + 1 < path.length; i++) {
      if ((adj.get(path[i])?.length ?? 0) >= 3) {
        tees++;
        continue;
      }
      const a = at.get(path[i - 1])!, b = at.get(path[i])!, c = at.get(path[i + 1])!;
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) > 1e-6 * Math.max(1, Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y))) elbows++;
    }
    return { elbows, tees };
  };
  return { dist, fittings };
}

/** Insert `pt` (on a segment of `poly`, within tolerance) as a vertex; returns the new polyline or null. */
function splitAt(poly: number[], pt: V, tol: number): number[] | null {
  for (let i = 0; i + 3 < poly.length; i += 2) {
    const ax = poly[i], ay = poly[i + 1], bx = poly[i + 2], by = poly[i + 3];
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-12) continue;
    const t = Math.max(0, Math.min(1, ((pt.x - ax) * dx + (pt.y - ay) * dy) / l2));
    const qx = ax + dx * t, qy = ay + dy * t;
    if (Math.hypot(pt.x - qx, pt.y - qy) <= tol) {
      if (t <= 1e-9 || t >= 1 - 1e-9) return poly; // already a vertex
      return [...poly.slice(0, i + 2), pt.x, pt.y, ...poly.slice(i + 2)];
    }
  }
  return null;
}

export function routeFeedMain(p: FireProject, riser: SystemRiser): FeedMainResult {
  const pr = p.pumpRoom;
  if (!pr.rect || !pr.levelId) return WARN_NO_ROUTE('Place the pump room to route the feed main');
  const levelId = pr.levelId;
  const frame0 = pumpRoomFrame(p);
  if (!frame0) return WARN_NO_ROUTE('Place the pump room to route the feed main');
  const rl = resolveLevel(p, levelId);
  const mpu = rl.drawing?.metresPerUnit ?? 0.001;
  const u = (m: number): number => m / mpu;
  const owner = ownerOf(p, levelId);

  // The pump-room design with the booster outlets of the new zones (the riser is not stored in the project yet).
  const designed = ((): { room: FireDesignResult['room']; fdc: SystemRiser['fdc'] } | null => {
    try {
      const draft: FireProject = { ...p, status: 'finished', generated: { riser, stale: false } };
      const res = designFireProtectionSystem(treeToFireInput(draft));
      return { room: res.room, fdc: res.standpipe?.fdc ?? riser.fdc };
    } catch {
      return null;
    }
  })();
  if (!designed) return WARN_NO_ROUTE('The pump room design is not available; the feed main cannot be routed');
  const room = designed.room;
  const frame = pumpRoomFrame(p, room.pose) ?? frame0; // the laid out pose of the drawn outline (sub-project 9)
  const fdcDesign = designed.fdc;

  const stacks = riser.standpipes
    .filter((s) => s.levelIds.includes(levelId))
    .map((s) => ({ stack: s, stair: stairByTag(p, levelId, s.tag) }))
    .filter((x): x is { stack: StandpipeStack; stair: StairArea } => !!x.stair);
  if (stacks.length === 0 || !fdcDesign) {
    return WARN_NO_ROUTE(`No standpipe riser on level "${rl.level.name}": nothing to feed from the pump room level`);
  }

  const roomPoly = (roomPolygonUnits(p) ?? []).flatMap(([x, y]) => [x, y]);
  const tankPoly = p.tank && p.tank.levelId === levelId ? (tankPolygonUnits(p) ?? []).flatMap(([x, y]) => [x, y]) : null;
  const router = createRouter(p, levelId, {
    extraPassable: [{ polygon: roomPoly, cost: 1.0 }],
    extraHard: tankPoly ? [tankPoly] : [],
    allowStart: roomPoly
  });
  const stairPass = (st: StairArea): string[] => router.obstacles.filter((o) => o.id === `stair-${st.id}`).map((o) => o.id);

  /** Outlet on the discharge wall and the root point 0.6 m inside the room, along the room axis (the tree starts there). */
  const leg = (x: number, y: number): { out: V; root: V } => ({ out: frame.to(x, y), root: frame.to(x, y - ROOT_INSET_M * 1000) });

  const zoneOfFeed = riser.zones.find((z) => z.levelIds.includes(levelId)) ?? riser.zones[0];
  const sizeIn = Math.max(4, ...stacks.map((s) => s.stack.sizeIn));

  // fresh floor piping of the feed level: keep the feed main and the FDC line off the sprinkler pipes and heads
  const fpAvoid = ((): { pipes: number[][]; heads: number[][] } => {
    const fp = owner.generated.floorPiping && !owner.generated.stale ? owner.generated.floorPiping : null;
    const pipes: number[][] = [];
    const heads: number[][] = [];
    if (!fp) return { pipes, heads };
    const nearAnchor = (x: number, y: number): boolean => stacks.some((s) => {
      const a = standpipeAnchor(owner, s.stair);
      return Math.hypot(a.x - x, a.y - y) * mpu < 2;
    });
    for (const sys of fp.systems) {
      const byId = new Map(sys.nodes.map((n) => [n.id, n]));
      for (const sg of sys.segments) {
        if (sg.role === 'drop') continue;
        const a = byId.get(sg.from), b = byId.get(sg.to);
        if (!a || !b || nearAnchor(a.x, a.y) || nearAnchor(b.x, b.y)) continue;
        pipes.push([a.x, a.y, b.x, b.y]);
      }
      for (const n of sys.nodes) if (n.kind === 'head') heads.push([n.x, n.y, n.x, n.y]);
    }
    return { pipes, heads };
  })();
  /**
   * Route keeping off the heads and `avoid`, crossing floor pipes only at right angles (different elevation); falls back to
   * (2) ignoring the floor pipes, (3) `avoid` only, (4) nothing.
   */
  const routeClear = (from: V, tg: TargetSet, pass: string[] | undefined, avoid: number[][]): RouteResult | null => {
    const heads = [...fpAvoid.heads, ...avoid];
    const tiers: { clear: number[][]; cross?: number[][] }[] = [{ clear: heads, cross: fpAvoid.pipes }, { clear: heads }, { clear: avoid }, { clear: [] }];
    for (const t of tiers) {
      const r = router.route(from, tg, { pass, keepClear: t.clear.length > 0 ? t.clear : undefined, crossOnly: t.cross && t.cross.length > 0 ? t.cross : undefined });
      if (r) return r;
    }
    return null;
  };

  interface Tree {
    polys: number[][];
    /** Connected terminals: stack tag → route polyline index in `polys`. */
    terminal: Map<string, number>;
    failed: string[];
  }
  /** Greedy tree: repeatedly connect the cheapest remaining terminal to the tree. */
  const growTree = (rootLeg: number[], terminals: { tag: string; at: V; stair: StairArea }[], avoid: number[][]): Tree => {
    const tree: Tree = { polys: [rootLeg], terminal: new Map(), failed: [] };
    const tg: TargetSet = router.targets();
    tg.addPolyline(rootLeg);
    const remaining = [...terminals];
    while (remaining.length > 0) {
      let bestI = -1;
      let res: RouteResult | null = null;
      for (let i = 0; i < remaining.length; i++) {
        const t = remaining[i];
        const pass = stairPass(t.stair);
        const r = routeClear(t.at, tg, pass, avoid);
        if (r && (!res || r.cost < res.cost)) {
          res = r;
          bestI = i;
        }
      }
      if (!res) {
        tree.failed.push(...remaining.map((t) => t.tag));
        break;
      }
      const i = bestI;
      const t = remaining.splice(i, 1)[0];
      // join: the tie point becomes a vertex of the polyline it lies on
      for (let k = 0; k < tree.polys.length; k++) {
        const split = splitAt(tree.polys[k], res.tie, u(0.02));
        if (split) {
          tree.polys[k] = split;
          break;
        }
      }
      const pts = res.points.length >= 4 ? res.points : [t.at.x, t.at.y];
      tree.polys.push(pts);
      tree.terminal.set(t.tag, tree.polys.length - 1);
      if (pts.length >= 4) tg.addPolyline(pts);
    }
    return tree;
  };

  // ── zone-1 tree: outlet → every stack base anchor on this level ──────────────────────────────
  const o1 = leg(room.systemOutlet.x, room.systemOutlet.y);
  const rootLeg1 = [o1.out.x, o1.out.y, o1.root.x, o1.root.y];
  const anchors = stacks.map((s) => ({ tag: s.stack.tag, at: standpipeAnchor(owner, s.stair), stair: s.stair }));
  const tree1 = growTree(rootLeg1, anchors, []);

  const segments: FeedMain['segments'] = [];
  const valves: FeedMain['valves'] = [];
  let n = 0;
  const addSeg = (role: FeedMain['segments'][number]['role'], size: number, points: number[]): void => {
    if (points.length < 4) return;
    segments.push({ id: `FM-${++n}`, role, sizeIn: size, points });
  };
  tree1.polys.forEach((pl) => addSeg('main', sizeIn, pl));

  // riser isolation valve at the base of each riser, 1 m along its last leg
  const failedTags = new Set(tree1.failed);
  for (const a of anchors) {
    if (failedTags.has(a.tag)) continue;
    const idx = tree1.terminal.get(a.tag);
    const pl = idx !== undefined ? tree1.polys[idx] : null;
    const at = pl && pl.length >= 4 ? pointAlong(pl, Math.min(u(RISER_VALVE_M), polyLenUnits(pl) * 0.5)) : a.at;
    valves.push({ tag: `RIV-${a.tag}`, kind: 'riser-isolation', sizeIn: stacks.find((s) => s.stack.tag === a.tag)!.stack.sizeIn, x: at.x, y: at.y });
  }

  // ── booster zone mains: zone outlet → express riser position (anchor + 0.35 m × rank along u) ──────
  const higher = riser.zones.filter((z) => z.index > zoneOfFeed.index);
  const placed: number[][] = [...tree1.polys];
  const zoneUnreachable: string[] = [];
  higher.forEach((z, k) => {
    const zo = room.zoneOutlets.find((q) => q.zoneIndex === z.index);
    if (!zo) return;
    const zl = leg(zo.x, zo.y);
    const rootLeg = [zl.out.x, zl.out.y, zl.root.x, zl.root.y];
    const terms = stacks.map((s) => {
      const a = standpipeAnchor(owner, s.stair);
      return { tag: `${s.stack.tag}/XR${z.index}`, at: { x: a.x + u(XR_STEP_M * (k + 1)), y: a.y }, stair: s.stair };
    });
    const t = growTree(rootLeg, terms, placed);
    for (const pl of t.polys) addSeg('zone-main', zo.sizeIn, pl);
    placed.push(...t.polys);
    zoneUnreachable.push(...t.failed);
    const mid = pointAlong(rootLeg, polyLenUnits(rootLeg) / 2);
    valves.push({ tag: `ZIV-${z.index}`, kind: 'zone-isolation', sizeIn: zo.sizeIn, x: mid.x, y: mid.y });
  });

  // ── FDC: point, line to the zone-1 tree, ball drip then check valve ──────────────────────────────
  const fdcPt = routeFdc();
  function routeFdc(): { at: V; manual: boolean; points: number[] } | null {
    const tg = router.targets();
    for (const pl of tree1.polys) tg.addPolyline(pl);
    const tryAt = (at: V, manual: boolean): { at: V; manual: boolean; points: number[] } | null => {
      const res = routeClear(at, tg, undefined, []);
      if (!res) return null;
      const pts = res.points.length >= 4 ? res.points : [at.x, at.y, res.tie.x, res.tie.y];
      return { at, manual, points: pts };
    };
    if (p.fdc && p.fdc.levelId === levelId) {
      const r = tryAt({ x: p.fdc.x, y: p.fdc.y }, true);
      if (r) return r;
    }
    // automatic: sample points on the outline of the level's rooms and the pump room, exterior side only
    const polys = [...rl.rooms.map((r) => r.polygon), ...rl.stairAreas.map((s) => s.polygon), roomPoly].filter((q) => q.length >= 6);
    const outlines = [...rl.rooms.map((r) => r.polygon), roomPoly].filter((q) => q.length >= 6);
    const insideAny = (x: number, y: number): boolean => polys.some((q) => pointInPolygon(x, y, q));
    const step = u(FDC_SAMPLE_M);
    const off = u(0.4);
    const cands: { at: V; d: number }[] = [];
    for (const poly of outlines) {
      const q = pairsOf(poly);
      for (let i = 0; i < q.length; i++) {
        const a = q[i], b = q[(i + 1) % q.length];
        const l = Math.hypot(b.x - a.x, b.y - a.y);
        if (l < 1e-9) continue;
        const nx = -(b.y - a.y) / l, ny = (b.x - a.x) / l;
        const cnt = Math.max(1, Math.round(l / step));
        for (let k = 0; k <= cnt; k++) {
          const x = a.x + ((b.x - a.x) * k) / cnt, y = a.y + ((b.y - a.y) * k) / cnt;
          const sideA = insideAny(x + nx * off, y + ny * off);
          const sideB = insideAny(x - nx * off, y - ny * off);
          if (sideA === sideB) continue; // interior wall (both sides built) or free-standing
          cands.push({ at: { x, y }, d: Math.hypot(x - o1.out.x, y - o1.out.y) * mpu });
        }
      }
    }
    cands.sort((a, b) => a.d - b.d);
    // First choice: the nearest wall point whose line leaves room for the hookup; then any reachable point
    let fallback: { at: V; manual: boolean; points: number[] } | null = null;
    for (const minD of [FDC_MIN_FROM_OUTLET_M, 0]) {
      let tries = 0;
      for (const c of cands) {
        if (c.d < minD) continue;
        if (++tries > FDC_TRIES * 3) break;
        const r = tryAt(c.at, false);
        if (!r) continue;
        if (polyLenUnits(r.points) * mpu >= FDC_MIN_LINE_M) return r;
        fallback ??= r;
      }
    }
    return fallback;
  }

  const fdcSize = Math.max(4, fdcDesign.pipeSizeIn);
  let fdcOk = false;
  let fdcAt: V = fdcPt?.at ?? o1.out;
  if (fdcPt) {
    fdcOk = true;
    const totalU = polyLenUnits(fdcPt.points);
    addSeg('fdc', fdcSize, fdcPt.points);
    // Ball drip at the low point inside the wall, the check valve beyond it (NFPA 13 §16.12.5, NFPA 14 §6.4)
    const dripAt = pointAlong(fdcPt.points, Math.min(u(0.8), totalU * 0.3));
    const chkAt = pointAlong(fdcPt.points, Math.min(u(1.8), totalU * 0.7));
    valves.push({ tag: 'BD-FDC', kind: 'ball-drip', sizeIn: 0.75, x: dripAt.x, y: dripAt.y });
    valves.push({ tag: 'CV-FDC', kind: 'check', sizeIn: fdcSize, x: chkAt.x, y: chkAt.y });
    valves.push({ tag: 'FDC', kind: 'fdc', sizeIn: fdcSize, x: fdcPt.at.x, y: fdcPt.at.y });
    fdcAt = fdcPt.at;
  }

  // ── lengths and friction ───────────────────────────────────────────────────────────────────────
  const td = treeDistances(tree1.polys, o1.out, mpu);
  const reached = anchors.filter((a) => !failedTags.has(a.tag)).map((a) => ({ k: key(a.at.x, a.at.y), d: td.dist.get(key(a.at.x, a.at.y)) ?? 0 }));
  const far = reached.reduce<{ k: string; d: number } | null>((m, r) => (!m || r.d > m.d ? r : m), null);
  const farthest = far?.d ?? 0;
  const fit = far ? td.fittings(far.k) : { elbows: 0, tees: 0 };

  const z1 = riser.zones[0];
  const idIn = internalDiameterIn(sizeIn, 'sch40');
  const eq = fittingsEquivalentFt({ 'elbow-90': fit.elbows, 'tee-branch': fit.tees, 'gate-valve': 1 }, { nominalIn: sizeIn, schedule: 'sch40', c: HW_C });
  const eqFt = farthest * FT_PER_M + eq.eqFt;
  const frictionPsi = hazenWilliamsPsiPerFt(z1.demandFlowGpm, idIn, HW_C) * eqFt;
  const marginPsi = z1.pump.ratedNetPressurePsi + riser.suction.at100Psi - z1.demandPsiAtPump;

  const checks: DesignCheck[] = [];
  const unreachable = [...tree1.failed, ...zoneUnreachable];
  checks.push({
    id: 'feed-route',
    title: 'Feed main from the pump room to the risers',
    reference: 'NFPA 14-2019 §7.6, §6.3 (supply piping to each standpipe); NFPA 20-2019 §4.16',
    status: unreachable.length === 0 ? 'pass' : 'fail',
    detail:
      unreachable.length === 0
        ? `${sizeIn}" feed main routed orthogonally around the obstacles from the pump room outlet to ${anchors.length} standpipe riser${anchors.length === 1 ? '' : 's'} on ${rl.level.name} (${f1(farthest)} m to the farthest riser)${
            higher.length > 0 ? `, with ${higher.length} booster zone main${higher.length === 1 ? '' : 's'} to the express risers` : ''
          }`
        : `No route from the pump room to: ${unreachable.join(', ')}. Open a path or remove the no-go area`
  });
  const rivCount = valves.filter((v) => v.kind === 'riser-isolation').length;
  checks.push({
    id: 'feed-riser-valves',
    title: 'Riser isolation valves',
    reference: 'NFPA 14-2019 §6.3.5.1 (listed indicating valves, supervised open)',
    status: rivCount === anchors.length ? 'pass' : 'fail',
    detail: `${rivCount} supervised indicating isolation valve${rivCount === 1 ? '' : 's'} at the base of ${rivCount === 1 ? 'the' : 'each'} standpipe riser${
      higher.length > 0 ? `; ${higher.length} zone isolation valve${higher.length === 1 ? '' : 's'} on the booster zone main${higher.length === 1 ? '' : 's'}` : ''
    }`
  });
  const hyd = fdcDesign.distanceToHydrantM;
  checks.push({
    id: 'fdc-hookup',
    title: 'Fire department connection hookup',
    reference: 'NFPA 14-2019 §6.4; NFPA 13-2019 §16.12.5; IFC 912',
    status: fdcOk ? 'pass' : 'fail',
    detail: fdcOk
      ? `${fdcDesign.inlets} x 2½" inlets, ${fdcSize}" line to the feed main with an automatic ball drip then a check valve and no shutoff valve between the FDC and the system; inlets ${Math.round(fdcDesign.heightAboveGradeMm / 25.4)} in above grade (18-48 in), signage "STANDPIPE AND AUTOSPKR"; hydrant ${f1(hyd)} m away${hyd <= HYDRANT_LIMIT_M ? ' (within 100 ft)' : ' (more than 100 ft: move the FDC or add a hydrant)'}`
      : 'The FDC could not be connected to the feed main: move the FDC point or open a path'
  });
  checks.push({
    id: 'feed-friction',
    title: 'Feed main friction loss',
    reference: 'NFPA 14-2019 §7.6; NFPA 13-2019 §28.2.2.1 (Hazen-Williams, C 120); NFPA 13-2019 Table 28.2.3.1.1 (equivalent lengths)',
    status: frictionPsi <= marginPsi + 1e-9 ? 'pass' : 'warn',
    detail: `${f1(frictionPsi)} psi over ${f1(farthest)} m of ${sizeIn}" pipe plus fittings (${fit.elbows} elbows, ${fit.tees} tee${fit.tees === 1 ? '' : 's'}, 1 riser isolation valve = ${f1(eq.eqFt)} ft equivalent, ${eq.desc}; total ${f1(eqFt)} ft) at ${Math.round(z1.demandFlowGpm)} gpm to the farthest riser vs ${f1(marginPsi)} psi pressure margin (rated net ${z1.pump.ratedNetPressurePsi} psi + suction ${Math.round(riser.suction.at100Psi)} psi - demand ${f1(z1.demandPsiAtPump)} psi)${
      frictionPsi <= marginPsi + 1e-9 ? '' : ': upsize the feed main'
    }`
  });

  const feedMain: FeedMain = {
    levelId,
    sizeIn,
    segments,
    valves,
    fdc: { x: fdcAt.x, y: fdcAt.y, inlets: fdcDesign.inlets, sizeIn: fdcSize, manual: !!fdcPt?.manual },
    lengthToFarthestRiserM: farthest,
    checks
  };
  return { feedMain, checks };
}
