/**
 * User overrides of the pump room layout (sub-project 9): move and rotate equipment together with its attached trim,
 * and describe which pipes must be re-routed and how (the rigid ends that travel with an item and the routed middle).
 *
 * Attached trim (NFPA 20, fixed to the item and never routed):
 *  - fire pump: the suction straight run (OS&Y valve, tamper switch, gauge, eccentric reducer, straight pipe, §4.14.6)
 *    and the discharge chain (concentric increaser, gauge, circulation relief, check valve, OS&Y valve);
 *  - jockey pump: its discharge check and isolation valve, and the suction isolation valve when it sits on the final run;
 *  - controller: its sensing line connection. Fuel tank: its bund. Doors, louvers and sleeves snap to the outline.
 */
import type { EquipmentOverride, PipeSegment2D, PlacedEquipment, PlacedValve, PumpRoomLayout, Rect } from '../fpTypes';
import { gateValveLengthMm } from '../standards/pipeData';
import type { Pt } from './geom';
import { dist, distToSeg, rectCentre } from './geom';

export interface Move {
  tag: string;
  rot: 0 | 90 | 180 | 270;
  c0: Pt;
  c1: Pt;
  map: (p: Pt) => Pt;
  dir: (d: Pt) => Pt;
}

export interface RouteSpec {
  id: string;
  /** Rigid points from the pipe start to the first routed node (the last one is the route's start). */
  prefix: Pt[];
  /** Fixed departure direction of the route from its start (unit axis vector). */
  leave?: Pt;
  /** Rigid points from the last routed node to the pipe end (the first one is the route's end). Empty with a goal. */
  suffix: Pt[];
  goal?: { pipes: string[]; fallback: Pt } | { trench: true } | { wall: 'north' };
  /** Item whose footprint the prefix must leave before routing (stub out of its pad). */
  own?: Rect;
  /** Controller whose working space this pipe may enter (its own sensing line). */
  ownCtrl?: string;
  /** Pipes this one joins, so touching them is free. */
  touches: string[];
  /** Points of the pipe before the change (valve positions along it keep their distance from the start). */
  oldPoints: Pt[];
  /** Valves attached to the pipe's rigid ends (they travelled with the item). */
  attached: Set<string>;
  sizeIn: number;
  service: PipeSegment2D['service'];
}

export interface OverrideResult {
  layout: PumpRoomLayout;
  moves: Map<string, Move>;
  /** Tags of the equipment that was moved or rotated (equipment and openings). */
  customized: string[];
  specs: RouteSpec[];
  /** Door / louver tags overridden: 'DOOR-n' / 'LVR-n' with their requested move (snapped to the outline later). */
  openingMoves: Map<string, EquipmentOverride>;
}

const unit = (a: Pt, b: Pt): Pt => {
  const l = dist(a, b) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
};
const add = (p: Pt, d: Pt, t: number): Pt => [p[0] + d[0] * t, p[1] + d[1] * t];

function makeMove(tag: string, c0: Pt, o: EquipmentOverride): Move {
  const c1: Pt = [c0[0] + o.dxMm, c0[1] + o.dyMm];
  const rot = o.rotDeg;
  const rotate = (v: Pt): Pt => {
    switch (rot) {
      case 90:
        return [-v[1], v[0]];
      case 180:
        return [-v[0], -v[1]];
      case 270:
        return [v[1], -v[0]];
      default:
        return [v[0], v[1]];
    }
  };
  return {
    tag,
    rot,
    c0,
    c1,
    map: (p) => {
      const r = rotate([p[0] - c0[0], p[1] - c0[1]]);
      return [c1[0] + r[0], c1[1] + r[1]];
    },
    dir: rotate
  };
}

function moveRect(r: Rect, m: Move): Rect {
  const swap = m.rot === 90 || m.rot === 270;
  const w = swap ? r.h : r.w, h = swap ? r.w : r.h;
  return { x: m.c1[0] - w / 2, y: m.c1[1] - h / 2, w, h };
}

/** A valve sits on the segment a–b (within `tol`). */
const onSeg = (v: PlacedValve, a: Pt, b: Pt, tol = 1): boolean => distToSeg([v.x, v.y], a, b) <= tol;

/** A chain without an isolation valve still leaves the pump's pad as a rigid stub of this length. */
const MIN_CHAIN_MM = 500;

interface Chain {
  /** Nozzle and the unit direction pointing away from the pump along the chain. */
  nozzle: Pt;
  out: Pt;
  len: number;
  valves: PlacedValve[];
  pipe: PipeSegment2D;
}

/** The rigid suction run of a pump: from its nozzle back to the outermost isolation valve on the final straight segment. */
function suctionChain(room: PumpRoomLayout, nozzle: Pt, isolation: PlacedValve['kind'], service: PlacedValve['service'], maxLen: number): Chain | null {
  const pipe = room.pipes.find((q) => q.points.length >= 2 && dist(q.points[q.points.length - 1], nozzle) <= 1 && (q.service === 'suction' || q.service === 'jockey'));
  if (!pipe) return null;
  const prev = pipe.points[pipe.points.length - 2];
  const out = unit(nozzle, prev);
  const segLen = dist(prev, nozzle);
  const cand = room.valves.filter((v) => v.service === service && v.kind === isolation && onSeg(v, prev, nozzle) && dist([v.x, v.y], nozzle) <= Math.min(maxLen, segLen));
  if (cand.length === 0) return { nozzle, out, len: Math.min(segLen, MIN_CHAIN_MM), valves: [], pipe };
  const far = cand.reduce((a, b) => (dist([b.x, b.y], nozzle) > dist([a.x, a.y], nozzle) ? b : a));
  const len = dist([far.x, far.y], nozzle);
  const valves = room.valves.filter((v) => v.service === service && v.kind !== 'flexible-coupling' && v.kind !== 'sensing-check' && alongBox(v, nozzle, out, len, 400));
  return { nozzle, out, len, valves, pipe };
}

function alongBox(v: PlacedValve, origin: Pt, dir: Pt, len: number, perp: number): boolean {
  const dx = v.x - origin[0], dy = v.y - origin[1];
  const t = dx * dir[0] + dy * dir[1];
  const s = -dx * dir[1] + dy * dir[0];
  return t >= -1 && t <= len + 1 && Math.abs(s) <= perp;
}

/** The rigid discharge chain: from the nozzle to just beyond the outermost isolation valve on the first straight segment. */
function dischargeChain(room: PumpRoomLayout, nozzle: Pt, isolation: PlacedValve['kind'], service: PlacedValve['service'], maxLen: number, tail: (v: PlacedValve) => number): Chain | null {
  const pipe = room.pipes.find((q) => q.points.length >= 2 && dist(q.points[0], nozzle) <= 1 && (q.service === 'discharge' || q.service === 'jockey'));
  if (!pipe) return null;
  const next = pipe.points[1];
  const out = unit(nozzle, next);
  const segLen = dist(nozzle, next);
  const cand = room.valves.filter((v) => v.service === service && v.kind === isolation && onSeg(v, nozzle, next) && dist([v.x, v.y], nozzle) <= Math.min(maxLen, segLen));
  if (cand.length === 0) return { nozzle, out, len: Math.min(segLen, MIN_CHAIN_MM), valves: [], pipe };
  const far = cand.reduce((a, b) => (dist([b.x, b.y], nozzle) > dist([a.x, a.y], nozzle) ? b : a));
  const len = Math.min(segLen, dist([far.x, far.y], nozzle) + tail(far));
  const valves = room.valves.filter((v) => v.service === service && v.kind !== 'sensing-check' && alongBox(v, nozzle, out, len, 400));
  return { nozzle, out, len, valves, pipe };
}

/** Pipe that passes through p (not `exclude`). */
function pipeThrough(room: PumpRoomLayout, p: Pt, exclude: string, filter: (q: PipeSegment2D) => boolean): PipeSegment2D | undefined {
  return room.pipes.find((q) => q.id !== exclude && filter(q) && q.points.some((a, i) => i + 1 < q.points.length && distToSeg(p, a, q.points[i + 1]) <= 1));
}

export function applyOverrides(base: PumpRoomLayout, overrides: Record<string, EquipmentOverride>): OverrideResult {
  const keys = Object.keys(overrides).sort();
  const room: PumpRoomLayout = {
    ...base,
    equipment: base.equipment.map((e) => ({ ...e })),
    valves: base.valves.map((v) => ({ ...v })),
    pipes: base.pipes.map((q) => ({ ...q, points: q.points.map((p) => [p[0], p[1]] as Pt) })),
    sensingLines: base.sensingLines.map((s) => ({ ...s, points: s.points.map((p) => [p[0], p[1]] as Pt), checkValves: s.checkValves.map((c) => ({ ...c })) })),
    doors: base.doors.map((d) => ({ ...d })),
    louvers: base.louvers.map((d) => ({ ...d })),
    penetrations: base.penetrations.map((q) => ({ ...q }))
  };
  const identity = (o: EquipmentOverride): boolean => o.dxMm === 0 && o.dyMm === 0 && o.rotDeg === 0;
  const moves = new Map<string, Move>();
  const openingMoves = new Map<string, EquipmentOverride>();
  const customized: string[] = [];
  const specs: RouteSpec[] = [];
  const attachedValves = new Map<string, Set<string>>();

  // chains are measured on the untouched layout
  const chains = new Map<string, { suc: Chain | null; dis: Chain | null }>();
  for (const e of base.equipment) {
    if (e.kind === 'fire-pump' && e.suctionNozzle && e.dischargeNozzle) {
      chains.set(e.tag, {
        suc: suctionChain(base, [e.suctionNozzle.x, e.suctionNozzle.y], 'os&y-gate', 'suction', 6000),
        dis: dischargeChain(base, [e.dischargeNozzle.x, e.dischargeNozzle.y], 'os&y-gate', 'discharge', 4000, (v) => gateValveLengthMm(v.sizeIn) / 2 + 150)
      });
    } else if (e.kind === 'jockey-pump' && e.suctionNozzle && e.dischargeNozzle) {
      chains.set(e.tag, {
        suc: suctionChain(base, [e.suctionNozzle.x, e.suctionNozzle.y], 'ball-valve', 'jockey', 2000),
        dis: dischargeChain(base, [e.dischargeNozzle.x, e.dischargeNozzle.y], 'ball-valve', 'jockey', 1500, () => 150)
      });
    }
  }

  const idxOf = new Map<string, PlacedEquipment>();
  room.equipment.forEach((e) => idxOf.set(e.tag, e));
  const baseIdx = new Map<string, PlacedEquipment>();
  base.equipment.forEach((e) => baseIdx.set(e.tag, e));

  for (const key of keys) {
    const o = overrides[key];
    if (!o || identity(o)) continue;
    const eq = idxOf.get(key);
    if (/^(DOOR|LVR)-\d+$/.test(key)) {
      openingMoves.set(key, o);
      customized.push(key);
      continue;
    }
    if (!eq || eq.kind === 'drain-pit' || eq.kind === 'transfer-switch') continue;
    const old = baseIdx.get(key)!;
    const m = makeMove(key, rectCentre(old.rect), o);
    moves.set(key, m);
    customized.push(key);
    eq.rect = moveRect(old.rect, m);
    if (old.pad) eq.pad = moveRect(old.pad, m);
    if (old.suctionNozzle) {
      const q = m.map([old.suctionNozzle.x, old.suctionNozzle.y]);
      eq.suctionNozzle = { x: q[0], y: q[1], sizeIn: old.suctionNozzle.sizeIn };
    }
    if (old.dischargeNozzle) {
      const q = m.map([old.dischargeNozzle.x, old.dischargeNozzle.y]);
      eq.dischargeNozzle = { x: q[0], y: q[1], sizeIn: old.dischargeNozzle.sizeIn };
    }
    if (m.rot !== 0) eq.rotDeg = (((old.rotDeg ?? 0) + m.rot) % 360) as 0 | 90 | 180 | 270;
    // attached trim travels with the item
    const ch = chains.get(key);
    const att = new Set<string>();
    for (const c of [ch?.suc, ch?.dis]) {
      if (!c) continue;
      for (const v of c.valves) {
        const nv = room.valves.find((q) => q.tag === v.tag)!;
        const p = m.map([v.x, v.y]);
        nv.x = Math.round(p[0]);
        nv.y = Math.round(p[1]);
        nv.angleDeg = (((v.angleDeg + m.rot) % 360) + 360) % 360;
        att.add(v.tag);
      }
    }
    attachedValves.set(key, att);
  }
  customized.sort();

  const ownerMoved = (tag: string | undefined): Move | undefined => (tag ? moves.get(tag) : undefined);
  const mapPt = (tag: string | undefined, p: Pt): Pt => {
    const m = ownerMoved(tag);
    return m ? m.map(p) : p;
  };
  const mapDir = (tag: string | undefined, d: Pt): Pt => {
    const m = ownerMoved(tag);
    return m ? m.dir(d) : d;
  };
  const rigid = (c: Chain | null | undefined, tag: string): { nozzle: Pt; out: Pt; far: Pt } | null => {
    if (!c) return null;
    const nozzle = mapPt(tag, c.nozzle);
    const out = mapDir(tag, c.out);
    return { nozzle, out, far: add(nozzle, out, c.len) };
  };
  const attachedOf = (tag: string): Set<string> => attachedValves.get(tag) ?? new Set();
  const jockeyAt = (p: Pt, which: 'suctionNozzle' | 'dischargeNozzle'): PlacedEquipment | undefined =>
    base.equipment.find((e) => e.kind === 'jockey-pump' && e[which] && dist([e[which]!.x, e[which]!.y], p) <= 1);
  const dieselPumps = base.equipment.filter((e) => e.kind === 'fire-pump' && /\bDiesel\b/.test(e.label) && !/booster/i.test(e.label));

  for (const q of base.pipes) {
    const pts = q.points;
    let spec: RouteSpec | null = null;
    const common = { id: q.id, oldPoints: pts, sizeIn: q.sizeIn, service: q.service, touches: [] as string[] };
    const suc = /^SUC-(.+)$/.exec(q.id);
    const dis = /^DIS-(.+)$/.exec(q.id);
    const drn = /^DRN-(.+)$/.exec(q.id);
    const sns = /^SNS-(.+)$/.exec(q.id);
    const fuel = /^FUEL-(\d+)$/.exec(q.id);
    const exh = /^EXH-(\d+)$/.exec(q.id);
    if (suc && baseIdx.get(suc[1])?.kind === 'fire-pump' && moves.has(suc[1])) {
      const tag = suc[1];
      const r = rigid(chains.get(tag)?.suc, tag)!;
      spec = {
        ...common,
        prefix: [pts[0]],
        leave: unit(pts[0], pts[1]),
        suffix: [r.far, r.nozzle],
        goal: undefined,
        attached: attachedOf(tag),
        touches: []
      };
    } else if (dis && baseIdx.get(dis[1])?.kind === 'fire-pump' && moves.has(dis[1])) {
      const tag = dis[1];
      const r = rigid(chains.get(tag)?.dis, tag)!;
      const end = pts[pts.length - 1];
      const hdr = pipeThrough(base, end, q.id, (x) => /^HDR-/.test(x.id));
      spec = { ...common, prefix: [r.nozzle, r.far], leave: r.out, suffix: [], goal: { pipes: hdr ? [hdr.id] : [], fallback: end }, attached: attachedOf(tag), touches: hdr ? [hdr.id] : [] };
    } else if (drn && moves.has(drn[1])) {
      const tag = drn[1];
      const e = baseIdx.get(tag)!;
      const start = mapPt(tag, pts[0]);
      spec = {
        ...common,
        prefix: [start],
        leave: mapDir(tag, unit(pts[0], pts[1])),
        suffix: [],
        goal: { trench: true },
        own: (idxOf.get(tag) ?? e).pad ?? (idxOf.get(tag) ?? e).rect,
        attached: new Set(),
        touches: []
      };
    } else if (sns) {
      const line = base.sensingLines.find((s) => s.controllerTag === sns[1]);
      const pumpTag = line?.pumpTag;
      const ctrl = idxOf.get(sns[1]);
      if (line && ctrl && (moves.has(sns[1]) || (pumpTag && moves.has(pumpTag)))) {
        // the tap travels with its pump only when it sits on the pump's own discharge chain
        const dch = pumpTag ? chains.get(pumpTag)?.dis : null;
        const onChain = !!dch && alongBox({ x: pts[0][0], y: pts[0][1] } as PlacedValve, dch.nozzle, dch.out, dch.len, 400);
        const tap = onChain ? mapPt(pumpTag, pts[0]) : pts[0];
        const front = ctrl.kind === 'controller' ? controllerFrontOf(ctrl) : ([-1, 0] as Pt);
        const face: Pt = faceCentre(ctrl.rect, front);
        const stub = add(face, front, 300);
        spec = {
          ...common,
          prefix: [tap],
          suffix: [stub, face],
          attached: new Set(),
          ownCtrl: sns[1],
          touches: base.pipes.filter((x) => x.id === `DIS-${pumpTag}` || x.id === `JKY-D${pumpTag}`).map((x) => x.id)
        };
        // the discharge pipe of the pump (any service) the tap sits on
        const host = pipeThrough(base, pts[0], q.id, (x) => x.service === 'discharge' || x.service === 'jockey');
        if (host) spec.touches = [host.id];
      }
    } else if (/^JKY-S/.test(q.id)) {
      const j = jockeyAt(pts[pts.length - 1], 'suctionNozzle');
      if (j && moves.has(j.tag)) {
        const r = rigid(chains.get(j.tag)?.suc, j.tag)!;
        const host = pipeThrough(base, pts[0], q.id, (x) => x.service === 'suction');
        spec = { ...common, prefix: [pts[0]], suffix: [r.far, r.nozzle], attached: attachedOf(j.tag), touches: host ? [host.id] : [] };
      }
    } else if (/^JKY-D/.test(q.id)) {
      const j = jockeyAt(pts[0], 'dischargeNozzle');
      if (j && moves.has(j.tag)) {
        const r = rigid(chains.get(j.tag)?.dis, j.tag)!;
        const end = pts[pts.length - 1];
        const hdr = pipeThrough(base, end, q.id, (x) => /^(HDR-|OUT-)/.test(x.id));
        spec = { ...common, prefix: [r.nozzle, r.far], leave: r.out, suffix: [], goal: { pipes: hdr ? [hdr.id] : [], fallback: end }, attached: attachedOf(j.tag), touches: hdr ? [hdr.id] : [] };
      }
    } else if (fuel) {
      const k = Number(fuel[1]) - 1;
      const eng = dieselPumps[k];
      const ft = baseIdx.get(`FT-${k + 1}`);
      if (eng && ft && (moves.has(eng.tag) || moves.has(ft.tag))) {
        const start = mapPt(ft.tag, pts[0]);
        const lv = mapDir(ft.tag, unit(pts[0], pts[1]));
        const end = mapPt(eng.tag, pts[pts.length - 1]);
        const arr = mapDir(eng.tag, unit(pts[pts.length - 2], pts[pts.length - 1]));
        spec = { ...common, prefix: [start, add(start, lv, 150)], leave: lv, suffix: [add(end, arr, -150), end], attached: new Set(), touches: [], own: idxOf.get(ft.tag)!.pad };
      }
    } else if (exh) {
      const eng = dieselPumps[Number(exh[1]) - 1];
      if (eng && moves.has(eng.tag)) {
        const start = mapPt(eng.tag, pts[0]);
        const lv = mapDir(eng.tag, unit(pts[0], pts[1]));
        spec = { ...common, prefix: [start, add(start, lv, 150)], leave: lv, suffix: [], goal: { wall: 'north' }, attached: new Set(), touches: [] };
      }
    }
    if (spec) specs.push(spec);
  }

  // the JKY-S taps follow the suction pipes: when a main suction pipe is re-routed, a jockey tap that left it is re-routed too
  const rerouted = new Set(specs.map((s) => s.id));
  for (const q of base.pipes) {
    if (!/^JKY-S/.test(q.id) || rerouted.has(q.id)) continue;
    const tapHost = pipeThrough(base, q.points[0], q.id, (x) => x.service === 'suction');
    if (tapHost && rerouted.has(tapHost.id)) {
      const j = jockeyAt(q.points[q.points.length - 1], 'suctionNozzle');
      const r = j ? rigid(chains.get(j.tag)?.suc, j.tag) : null;
      specs.push({
        id: q.id,
        oldPoints: q.points,
        sizeIn: q.sizeIn,
        service: q.service,
        prefix: [q.points[0]],
        suffix: r ? [r.far, r.nozzle] : [q.points[q.points.length - 1]],
        attached: new Set(),
        touches: [tapHost.id]
      });
    }
  }
  specs.sort((a, b) => ORDER(a.id) - ORDER(b.id) || (a.id < b.id ? -1 : 1));

  // doors and louvers keep their record; the outline step snaps the overridden ones (kept in `openingMoves`)
  return { layout: room, moves, customized, specs, openingMoves };
}

function ORDER(id: string): number {
  if (id.startsWith('SUC-')) return 0;
  if (id.startsWith('DIS-')) return 1;
  if (id.startsWith('JKY-')) return 2;
  if (id.startsWith('DRN-')) return 3;
  if (id.startsWith('FUEL-')) return 4;
  if (id.startsWith('EXH-')) return 5;
  if (id.startsWith('SNS-')) return 6;
  return 7;
}

function controllerFrontOf(e: PlacedEquipment): Pt {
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

function faceCentre(r: Rect, front: Pt): Pt {
  const c = rectCentre(r);
  if (front[0] < 0) return [r.x, c[1]];
  if (front[0] > 0) return [r.x + r.w, c[1]];
  if (front[1] < 0) return [c[0], r.y];
  return [c[0], r.y + r.h];
}

