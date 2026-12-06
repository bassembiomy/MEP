/**
 * Zone control valve assembly (sub-project 9, spec §7): ONE model for the floor plan, the riser plan and FP-201.
 *
 * The assembly is built per level and sprinkler system after the riser, because a PRV is the riser's decision. It starts
 * at the floor valve node and runs inside the stair, away from the feed leg; where the straight depth is short it bends 90
 * degrees along the longest free direction instead of squeezing the items. Items sit in the NFPA 13-2019 flow order:
 *   ZCV (+ tamper switch on it), [gauge, PRV, gauge, relief valve on PRV floors only,] check valve, waterflow switch,
 *   system gauge, inspector's test and drain (downstream of the flow switch).
 * Spacing comes from `standards/trimSpacing.ts` (data, each value with its source). Nothing here draws a view that
 * moves an item: every view reads these positions.
 */
import type { DesignCheck } from '../fpTypes';
import { calculatePipeSegment } from '../hydraulics';
import { symbolDef } from '../drawing/symbolLibrary';
import { resolveLevel } from '../project/fireProjectModel';
import type { FireProject, Id, OverlayPrimitive } from '../project/fireProjectTypes';
import { pointInPolygon } from '../project/levelGeometry';
import { checkValveLengthMm, formatPipeSize, gateValveLengthMm, nextLargerSize, outsideDiameterMm } from '../standards/pipeData';
import { TRIM_SPACING } from '../standards/trimSpacing';
import { drainSizeIn, levelTag } from './valveTrim';
import type { FloorNetwork, FloorSystemPiping, TrimComponent, TrimKind } from './floorTypes';

/** Metres per symbol unit on plans: a 5-unit in-line valve is 0.5 m long, i.e. 5 mm plotted at 1:100. Shared by every plan overlay. */
export const PLAN_UNIT_M = 0.1;

/** `1½"` from formatPipeSize's `DN40 (1½")`. */
export function sizeTag(nominalIn: number): string {
  const m = /\((.*)\)/.exec(formatPipeSize(nominalIn));
  return m ? m[1] : `${nominalIn}"`;
}

export type AssemblyKind = 'control-valve' | 'tamper-switch' | 'prv' | 'pressure-gauge' | 'check-valve' | 'flow-switch' | 'test-drain' | 'relief-valve';

export interface AssemblyItem {
  tag: string;
  kind: AssemblyKind;
  sizeIn: number;
  /** Drawing units: the in-line centre, or the tip of the side branch for gauges, ITD and relief valve. */
  x: number;
  y: number;
  /** Distance from path[0] along the path, mm. */
  sMm: number;
  /** In-line body length, mm (0 for branch items). */
  lengthMm: number;
  /** Gauges, ITD and RV sit on a side branch at sMm. */
  branch: boolean;
  reference: string;
}

export interface ZoneAssembly {
  levelId: Id;
  systemId: Id;
  metresPerUnit: number;
  /** Drawing units; path[0] at the floor valve node, bends allowed. */
  path: [number, number][];
  items: AssemblyItem[];
  checks: DesignCheck[];
  /** Feed size, in. */
  feedIn: number;
  /**
   * Where the floor piping leaves the assembly: the downstream end of the path, after the flow switch and the ITD branch
   * (the control valve and the flow switch see all floor flow). `sMm` = path length.
   */
  feedConnection?: { x: number; y: number; sMm: number };
  /** Orthogonal connector pipe from `feedConnection` to the far node of the floor feed leg's first segment, drawing units. */
  connector?: [number, number][];
  /** The floor segment the connector replaces (the feed leg's first segment out of the floor valve node). */
  feedSegmentId?: Id;
  /** Test orifice K (smallest K on the floor). */
  orificeK: number;
  /** End of the ITD drain run (the drain riser marker), drawing units; null without an ITD. */
  drainAt: [number, number] | null;
  /** PRV set pressure, psi, on PRV floors. */
  prvSetPsi?: number;
}

// ─────────────────────────────── references ───────────────────────────────

const REF = {
  zcv: 'NFPA 13-2019 §16.9.3, §16.9.3.3 (indicating, supervised control valve)',
  ts: 'NFPA 13-2019 §16.9.3.3 (supervisory switch on the control valve); NFPA 72',
  cv: 'NFPA 13-2019 §16.15.2.2 / Figure A.16.15.2.2 (check valve where a sprinkler system is fed from a standpipe, combined system) and the floor control assembly requirement §16.9.3',
  fs: 'NFPA 13-2019 §16.11 (vane-type waterflow alarm switch); NFPA 72',
  pg: 'NFPA 13-2019 §16.13 (system-side pressure gauge)',
  prv: 'NFPA 13-2019 §16.11 (pressure-regulating valve: indicating control valve on the inlet, gauges on its inlet and outlet, relief valve on its outlet)',
  pgIn: 'NFPA 13-2019 §16.11 (gauge on the PRV inlet)',
  pgOut: 'NFPA 13-2019 §16.11 (gauge on the PRV outlet)',
  rv: 'NFPA 13-2019 §16.11 (relief valve on the PRV outlet, discharging to drain)',
  itd: (k: number): string => `NFPA 13-2019 §16.14.1.3, Table 16.10.4.2 (combined inspector's test and drain, sight glass, orifice K ${k})`
};

// ─────────────────────────────── geometry helpers ───────────────────────────────

type P2 = [number, number];
const GAUGE_IN = 0.25;
const RV_IN = 0.5;
const FS_BODY_MM = 150;
const START_MM = 250;
const EDGE_M = 0.05;
const MIN_SEG_M = 0.1;
const MAX_SEGS = 5;
const STUB_MM = 220;
const ITD_BRANCH_MM = 450;
const RV_BRANCH_MM = 450;
const BEND_BRANCH_MM = 100;
const BEND_BODY_MM = 50;
const ACCESS_OUT_M = 0.3;

/** Distance (m) one can walk from a point along a unit direction before leaving the polygon (capped). */
export function depthInside(poly: number[], mpu: number, x: number, y: number, dx: number, dy: number, cap: number): number {
  const step = 0.05;
  let d = 0;
  while (d < cap && pointInPolygon(x + (dx * (d + step)) / mpu, y + (dy * (d + step)) / mpu, poly)) d += step;
  return d;
}

function boundaryDistance(x: number, y: number, poly: number[]): number {
  let best = Infinity;
  const n = poly.length / 2;
  for (let i = 0; i < n; i++) {
    const ax = poly[2 * i], ay = poly[2 * i + 1];
    const bx = poly[2 * ((i + 1) % n)], by = poly[2 * ((i + 1) % n) + 1];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return best;
}

/** Cumulative path length at every vertex, mm. */
function cumulativeMm(path: P2[], mpu: number): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++) out.push(out[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]) * mpu * 1000);
  return out;
}

/** Point and unit direction at a distance (mm) along the path, clamped to its ends. */
function locate(path: P2[], mpu: number, sMm: number): { x: number; y: number; dx: number; dy: number } {
  if (path.length < 2) return { x: path[0]?.[0] ?? 0, y: path[0]?.[1] ?? 0, dx: 1, dy: 0 };
  const cum = cumulativeMm(path, mpu);
  let i = 1;
  while (i < path.length - 1 && sMm > cum[i]) i++;
  const a = path[i - 1], b = path[i];
  const L = cum[i] - cum[i - 1];
  const t = L > 1e-9 ? Math.max(0, Math.min(1, (sMm - cum[i - 1]) / L)) : 0;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, dx: (b[0] - a[0]) / len, dy: (b[1] - a[1]) / len };
}

/** Distances (mm) of the interior bends from path[0]. */
export function interiorBendsMm(path: P2[], mpu: number): number[] {
  const cum = cumulativeMm(path, mpu);
  return cum.slice(1, path.length - 1);
}

function buildPath(start: P2, d0: P2, mpu: number, stair: number[] | null): P2[] {
  const free = (c: P2, d: P2): number => (stair ? depthInside(stair, mpu, c[0], c[1], d[0], d[1], 12) : 12) - EDGE_M;
  const turn = (c: P2, d: P2): { dir: P2; lenM: number } => {
    const l: P2 = [-d[1], d[0]];
    const r: P2 = [d[1], -d[0]];
    const dl = free(c, l), dr = free(c, r);
    return dl >= dr ? { dir: l, lenM: dl } : { dir: r, lenM: dr };
  };
  const pts: P2[] = [start];
  let cur = start;
  let dir = d0;
  let lastDir = d0;
  for (let guard = 0; guard < 12 && pts.length < MAX_SEGS + 1; guard++) {
    let lenM = free(cur, dir);
    if (lenM < MIN_SEG_M) {
      const t = turn(cur, dir);
      if (t.lenM < MIN_SEG_M) break;
      dir = t.dir;
      lenM = t.lenM;
    }
    cur = [cur[0] + (dir[0] * lenM) / mpu, cur[1] + (dir[1] * lenM) / mpu];
    pts.push(cur);
    lastDir = dir;
    const t = turn(cur, dir);
    if (t.lenM < MIN_SEG_M) break;
    dir = t.dir;
  }
  // beyond the last wall-limited run the pipe goes on (outside the stair) so that no item ever runs out of pipe
  pts.push([cur[0] + (lastDir[0] * 10) / mpu, cur[1] + (lastDir[1] * 10) / mpu]);
  return pts;
}

// ─────────────────────────────── building the assembly ───────────────────────────────

interface Spec {
  tag: string;
  kind: AssemblyKind;
  sizeIn: number;
  lengthMm: number;
  branch: boolean;
  offsetMm: number;
  reference: string;
}

const INLINE_KINDS = new Set<AssemblyKind>(['control-valve', 'prv', 'check-valve', 'flow-switch']);
const VALVE_KINDS = new Set<AssemblyKind>(['control-valve', 'prv', 'check-valve']);

/** Minimum centre-to-centre distance (mm) between two items of the assembly, from the spacing data (spec §7.2). */
function minCentreMm(a: { kind: AssemblyKind; sizeIn: number; lengthMm: number }, b: { kind: AssemblyKind; sizeIn: number; lengthMm: number }): number {
  const S = TRIM_SPACING;
  const ia = INLINE_KINDS.has(a.kind), ib = INLINE_KINDS.has(b.kind);
  let need = 0;
  if (ia && ib) need = (a.lengthMm + b.lengthMm) / 2 + outsideDiameterMm(Math.max(a.sizeIn, b.sizeIn)) + S.bodyGapMm.value;
  else if (ia) need = a.lengthMm / 2 + S.gaugeFromValveMm.value;
  else if (ib) need = b.lengthMm / 2 + S.gaugeFromValveMm.value;
  else need = S.gaugeFromValveMm.value;
  const fsPair = (a.kind === 'flow-switch' && (VALVE_KINDS.has(b.kind) || b.kind === 'test-drain')) || (b.kind === 'flow-switch' && (VALVE_KINDS.has(a.kind) || a.kind === 'test-drain'));
  if (fsPair) need = Math.max(need, S.fsFromValveMm.value);
  if ((a.kind === 'flow-switch' && b.kind === 'test-drain') || (b.kind === 'flow-switch' && a.kind === 'test-drain')) need = Math.max(need, S.itdAfterFsMm.value);
  return need;
}

function bendNeedMm(spec: { kind: AssemblyKind; sizeIn: number; lengthMm: number }): number {
  const S = TRIM_SPACING;
  if (spec.kind === 'flow-switch') return Math.max(S.fsFromFittingMinMm.value, S.fsFromFittingDiameters.value * spec.sizeIn * 25.4);
  if (INLINE_KINDS.has(spec.kind)) return spec.lengthMm / 2 + BEND_BODY_MM;
  return BEND_BRANCH_MM;
}

/** Valve face-to-face length; a size without a catalogue row (3½") takes the next larger size's body. */
function bodyMm(table: (nominalIn: number) => number, sizeIn: number): number {
  try {
    return table(sizeIn);
  } catch {
    return table(nextLargerSize(sizeIn));
  }
}

export interface BuiltAssembly {
  feedConnection: { x: number; y: number; sMm: number };
  connector: [number, number][];
  feedSegmentId?: Id;
  path: P2[];
  items: AssemblyItem[];
  feedIn: number;
  orificeK: number;
  drainAt: P2 | null;
}

/**
 * Geometry of one assembly: the path from the floor valve node, then every item in flow order at the smallest distance that
 * meets every spacing rule. `net` carries the floor valve node, the feed leg and the heads; `prv` is set on PRV floors.
 */
export function buildFloorAssembly(net: FloorNetwork, levelName: string, stairPolygon: number[] | null, prv: { setPsi: number } | null): BuiltAssembly | null {
  const mpu = net.metresPerUnit ?? 1;
  const fv = net.nodes.find((n) => n.kind === 'fcva');
  if (!fv) return null;
  const tag = levelTag(levelName);
  const feeds = net.segments.filter((s) => s.to === fv.id && s.role !== 'drop');
  const feedIn = feeds.length > 0 ? Math.max(...feeds.map((s) => s.nominalIn)) : 2;
  const heads = net.nodes.filter((n) => n.kind === 'head');
  const orificeK = heads.length > 0 ? Math.min(...heads.map((h) => h.k ?? 5.6)) : 5.6;

  // away from the feed leg, snapped to the nearest axis
  let fx = 1, fy = 0;
  const feedSeg = feeds[0];
  const from = feedSeg ? net.nodes.find((n) => n.id === feedSeg.from) : undefined;
  if (from) {
    const l = Math.hypot(from.x - fv.x, from.y - fv.y);
    if (l > 1e-9) { fx = (from.x - fv.x) / l; fy = (from.y - fv.y) / l; }
  }
  const d0: P2 = Math.abs(fx) >= Math.abs(fy) ? [fx >= 0 ? -1 : 1, 0] : [0, fy >= 0 ? -1 : 1];
  const full = buildPath([fv.x, fv.y], d0, mpu, stairPolygon);
  const bends = interiorBendsMm(full, mpu);

  const gate = bodyMm(gateValveLengthMm, feedIn);
  const specs: Spec[] = [
    { tag: `ZCV-${tag}`, kind: 'control-valve', sizeIn: feedIn, lengthMm: gate, branch: false, offsetMm: 0, reference: REF.zcv },
    ...(prv
      ? ([
          { tag: `PG-${tag}-IN`, kind: 'pressure-gauge', sizeIn: GAUGE_IN, lengthMm: 0, branch: true, offsetMm: STUB_MM, reference: REF.pgIn },
          { tag: `PRV-${tag}`, kind: 'prv', sizeIn: feedIn, lengthMm: gate, branch: false, offsetMm: 0, reference: REF.prv },
          { tag: `PG-${tag}-OUT`, kind: 'pressure-gauge', sizeIn: GAUGE_IN, lengthMm: 0, branch: true, offsetMm: STUB_MM, reference: REF.pgOut },
          { tag: `RV-${tag}`, kind: 'relief-valve', sizeIn: RV_IN, lengthMm: 0, branch: true, offsetMm: RV_BRANCH_MM, reference: REF.rv }
        ] as Spec[])
      : []),
    { tag: `CV-${tag}`, kind: 'check-valve', sizeIn: feedIn, lengthMm: bodyMm(checkValveLengthMm, feedIn), branch: false, offsetMm: 0, reference: REF.cv },
    { tag: `FS-${tag}`, kind: 'flow-switch', sizeIn: feedIn, lengthMm: FS_BODY_MM, branch: false, offsetMm: 0, reference: REF.fs },
    { tag: `PG-${tag}`, kind: 'pressure-gauge', sizeIn: GAUGE_IN, lengthMm: 0, branch: true, offsetMm: STUB_MM, reference: REF.pg },
    { tag: `TD-${tag}`, kind: 'test-drain', sizeIn: drainSizeIn(feedIn), lengthMm: 0, branch: true, offsetMm: ITD_BRANCH_MM, reference: REF.itd(orificeK) }
  ];

  // stations: the smallest distance from the riser meeting every rule against the items already placed
  const placed: { spec: Spec; s: number }[] = [];
  for (const sp of specs) {
    let s = placed.length === 0 ? sp.lengthMm / 2 + START_MM : 0;
    for (const q of placed) s = Math.max(s, q.s + minCentreMm(q.spec, sp));
    const need = bendNeedMm(sp);
    for (let again = true, guard = 0; again && guard < 20; guard++) {
      again = false;
      for (const b of bends) {
        if (Math.abs(s - b) < need - 1e-9 && s < b + need) {
          s = b + need;
          again = true;
        }
      }
    }
    placed.push({ spec: sp, s });
  }

  // path ends 100 mm after the last item
  const last = placed[placed.length - 1];
  const endMm = last.s + Math.max(last.spec.lengthMm / 2, 0) + 250;
  const cum = cumulativeMm(full, mpu);
  const path: P2[] = [full[0]];
  for (let i = 1; i < full.length; i++) {
    if (cum[i] < endMm - 1e-6) path.push(full[i]);
    else {
      const e = locate(full, mpu, endMm);
      path.push([e.x, e.y]);
      break;
    }
  }

  const items: AssemblyItem[] = [];
  let drainAt: P2 | null = null;
  const room = (x: number, y: number, nx: number, ny: number): number => (stairPolygon ? depthInside(stairPolygon, mpu, x, y, nx, ny, 1.5) : 1.5);
  for (const { spec, s } of placed) {
    const at = locate(path, mpu, s);
    let x = at.x, y = at.y;
    if (spec.branch) {
      const left: P2 = [-at.dy, at.dx];
      const right: P2 = [at.dy, -at.dx];
      const n = room(at.x, at.y, left[0], left[1]) >= room(at.x, at.y, right[0], right[1]) ? left : right;
      x = at.x + (n[0] * spec.offsetMm) / (1000 * mpu);
      y = at.y + (n[1] * spec.offsetMm) / (1000 * mpu);
      if (spec.kind === 'test-drain') drainAt = [x + (at.dx * 700) / (1000 * mpu), y + (at.dy * 700) / (1000 * mpu)];
    }
    items.push({ tag: spec.tag, kind: spec.kind, sizeIn: spec.sizeIn, x, y, sMm: s, lengthMm: spec.lengthMm, branch: spec.branch, reference: spec.reference });
    if (spec.kind === 'control-valve') {
      items.push({ tag: `TS-${tag}`, kind: 'tamper-switch', sizeIn: 0, x, y, sMm: s, lengthMm: 0, branch: false, reference: REF.ts });
    }
  }
  // floor connection: the downstream end of the path; a connector pipe runs from it to the feed leg's far node, offset to the
  // roomier side so that it does not lie on the assembly
  const endAt = locate(path, mpu, endMm);
  const fc = { x: endAt.x, y: endAt.y, sMm: pathLengthMm(path, mpu) };
  let connector: P2[] = [];
  if (from) {
    const left: P2 = [-endAt.dy, endAt.dx];
    const right: P2 = [endAt.dy, -endAt.dx];
    const n = room(endAt.x, endAt.y, left[0], left[1]) >= room(endAt.x, endAt.y, right[0], right[1]) ? left : right;
    const off = 900 / (1000 * mpu);
    const p1: P2 = [fc.x + n[0] * off, fc.y + n[1] * off];
    const t = (from.x - p1[0]) * endAt.dx + (from.y - p1[1]) * endAt.dy;
    const p2: P2 = [p1[0] + endAt.dx * t, p1[1] + endAt.dy * t];
    connector = [[fc.x, fc.y], p1, p2, [from.x, from.y]];
    connector = connector.filter((q, i) => i === 0 || Math.hypot(q[0] - connector[i - 1][0], q[1] - connector[i - 1][1]) > 1e-9);
  }
  return { path, items, feedIn, orificeK, drainAt, feedConnection: fc, connector, feedSegmentId: feedSeg?.id };
}

const TRIM_KINDS = new Set<AssemblyKind>(['control-valve', 'tamper-switch', 'check-valve', 'flow-switch', 'pressure-gauge', 'test-drain']);

/** The floor-stage trim list (no PRV yet) of a built assembly, in flow order. */
export function trimComponents(items: AssemblyItem[]): TrimComponent[] {
  return items.filter((i) => TRIM_KINDS.has(i.kind)).map((i) => ({ tag: i.tag, kind: i.kind as TrimKind, sizeIn: i.sizeIn, x: i.x, y: i.y, reference: i.reference }));
}

// ─────────────────────────────── friction loss ───────────────────────────────

/**
 * Friction loss of the floor-stage assembly, psi: the control valve (gate) and the check valve (swing check) at their
 * equivalent lengths (NFPA 13-2019 Table 28.2.3.1.1) plus the path pipe, Hazen-Williams (NFPA 13-2019 §28.2) at the floor
 * demand flow. A PRV adds `prvLossPsi` at the riser stage.
 */
export function assemblyLossPsi(args: { pathLengthMm: number; feedIn: number; schedule: 'sch10' | 'sch40'; c: number; flowGpm: number }): number {
  if (!(args.flowGpm > 0)) return 0;
  const row = calculatePipeSegment({
    fromNode: 'RISER',
    toNode: 'FV',
    description: 'zone control valve assembly',
    flowAddedGpm: 0,
    totalFlowGpm: args.flowGpm,
    startPressurePsi: 0,
    run: {
      pipe: { nominalIn: args.feedIn, schedule: args.schedule, c: args.c },
      lengthFt: args.pathLengthMm / 304.8,
      elevationRiseFt: 0,
      fittings: { 'gate-valve': 1, 'swing-check': 1 }
    }
  });
  return row.pfPsi;
}

/** Friction loss of the PRV alone, psi, added at the riser stage where the PRV is known (swing-check equivalent length). */
export function prvLossPsi(args: { feedIn: number; schedule: 'sch10' | 'sch40'; c: number; flowGpm: number }): number {
  if (!(args.flowGpm > 0)) return 0;
  return calculatePipeSegment({
    fromNode: 'PRV-IN',
    toNode: 'PRV-OUT',
    description: 'pressure-regulating valve',
    flowAddedGpm: 0,
    totalFlowGpm: args.flowGpm,
    startPressurePsi: 0,
    run: { pipe: { nominalIn: args.feedIn, schedule: args.schedule, c: args.c }, lengthFt: 0, elevationRiseFt: 0, fittings: { 'swing-check': 1 } }
  }).pfPsi;
}

export function pathLengthMm(path: P2[], mpu: number): number {
  const c = cumulativeMm(path, mpu);
  return c[c.length - 1] ?? 0;
}

// ─────────────────────────────── plan view primitives ───────────────────────────────

const deg = (r: number): number => (r * 180) / Math.PI;
/** Angle folded into (-90, 90] so handwheels and tags stay on the upper side of the pipe. */
const fold180 = (a: number): number => {
  let r = ((a % 180) + 180) % 180;
  if (r > 90) r -= 180;
  return r;
};

const BLOCK: Record<AssemblyKind, string> = {
  'control-valve': 'FP-VLV-OSY-TS',
  'tamper-switch': '',
  prv: 'FP-VLV-PRV',
  'pressure-gauge': 'FP-DEV-PG',
  'check-valve': 'FP-VLV-CHK',
  'flow-switch': 'FP-DEV-FS',
  'test-drain': 'FP-VLV-ITD',
  'relief-valve': 'FP-VLV-RLF'
};

const isPrvPart = (i: AssemblyItem): boolean => i.kind === 'prv' || i.kind === 'relief-valve' || /-(IN|OUT)$/.test(i.tag);

export interface AssemblyOverlay {
  /** Path pipe, ZCV, CV, FS, system gauge, ITD and its drain: drawn by floorPipingOverlay. */
  core: OverlayPrimitive[];
  /** Gauges, PRV and relief valve of PRV floors: drawn by riserPlanOverlay. */
  prv: OverlayPrimitive[];
  /** Every symbol of both parts in flow order. */
  symbols: OverlayPrimitive[];
  drainAt: P2 | null;
}

/** The plan view of an assembly, from its model positions only. */
export function assemblyOverlay(a: ZoneAssembly): AssemblyOverlay {
  const mpu = a.metresPerUnit;
  const u = (m: number): number => m / mpu;
  const levelId = a.levelId;
  const core: OverlayPrimitive[] = [];
  const prv: OverlayPrimitive[] = [];
  const symbols: OverlayPrimitive[] = [];
  if (a.path.length < 2 || a.items.length === 0) return { core, prv, symbols, drainAt: a.drainAt };
  const items = a.items.filter((i) => i.kind !== 'tamper-switch').sort((x, y) => x.sMm - y.sMm);
  const inline = items.filter((i) => INLINE_KINDS.has(i.kind));
  const spanUnits = (block: string): number => {
    const xs = symbolDef(block).ports.map((q) => q.x);
    return Math.max(...xs) - Math.min(...xs);
  };
  // plotted size: the standard symbol, scaled down only where neighbouring bodies are closer than the symbol is long
  const sizeOf = (i: AssemblyItem): number => {
    let pitch = Infinity;
    for (const q of inline) if (q !== i) pitch = Math.min(pitch, Math.abs(q.sMm - i.sMm) / 1000);
    return Math.min(PLAN_UNIT_M, (0.9 * pitch) / spanUnits(BLOCK[i.kind]));
  };
  const cuts: { s0: number; s1: number }[] = [{ s0: 0, s1: 220 }]; // the pipe ends at the floor valve riser symbol
  const sym = (layer: OverlayPrimitive['layer'], block: string, at: { x: number; y: number }, rotationDeg: number, attrs: Record<string, string>, sizeM: number): OverlayPrimitive => ({
    kind: 'symbol',
    levelId,
    layer,
    block,
    center: { x: at.x, y: at.y },
    rotationDeg,
    attrs,
    sizeM
  });
  const line = (layer: OverlayPrimitive['layer'], p: { x: number; y: number }, q: { x: number; y: number }): OverlayPrimitive => ({ kind: 'line', levelId, layer, points: [p.x, p.y, q.x, q.y] });
  const feed = sizeTag(a.feedIn);

  for (const it of items) {
    const into = isPrvPart(it) ? prv : core;
    const at = locate(a.path, mpu, it.sMm);
    const flowDeg = deg(Math.atan2(at.dy, at.dx));
    const dir = { x: at.dx, y: at.dy };
    if (!it.branch) {
      const size = sizeOf(it);
      const half = (spanUnits(BLOCK[it.kind]) * size * 1000) / 2;
      cuts.push({ s0: it.sMm - half, s1: it.sMm + half });
      let attrs: Record<string, string> = { TAG: it.tag, SIZE: feed };
      if (it.kind === 'control-valve') attrs = { ...attrs, REMARKS: 'SUPERVISED OPEN' };
      if (it.kind === 'prv') attrs = { ...attrs, REMARKS: `SET ${a.prvSetPsi ?? ''} PSI` };
      if (it.kind === 'flow-switch') attrs = { TAG: it.tag, SIZE: sizeTag(it.sizeIn) };
      const flows = it.kind === 'prv' || it.kind === 'check-valve';
      const s = sym('FP-VALVE', BLOCK[it.kind], { x: it.x, y: it.y }, flows ? flowDeg : fold180(flowDeg), attrs, size);
      into.push(s);
      symbols.push(s);
      continue;
    }
    // side branch: stub from the pipe to the item at the tip
    const base = { x: at.x, y: at.y };
    const tip = { x: it.x, y: it.y };
    const bl = Math.hypot(tip.x - base.x, tip.y - base.y);
    const nrm = bl > 1e-9 ? { x: (tip.x - base.x) / bl, y: (tip.y - base.y) / bl } : { x: -dir.y, y: dir.x };
    const nDeg = deg(Math.atan2(nrm.y, nrm.x));
    into.push(line('FP-PIPE-BRANCH', base, tip));
    if (it.kind === 'pressure-gauge') {
      const s = sym('FP-VALVE', BLOCK[it.kind], tip, nDeg - 90, { TAG: it.tag, SIZE: '1/4"', REMARKS: '0-300 PSI' }, PLAN_UNIT_M);
      into.push(s);
      symbols.push(s);
    } else {
      const s =
        it.kind === 'test-drain'
          ? sym('FP-VALVE', BLOCK[it.kind], tip, nDeg, { TAG: it.tag, SIZE: sizeTag(it.sizeIn), REMARKS: `ORIFICE K ${a.orificeK}` }, PLAN_UNIT_M)
          : sym('FP-VALVE', BLOCK[it.kind], tip, nDeg, { TAG: it.tag, SIZE: sizeTag(it.sizeIn), REMARKS: 'SET 175 PSI' }, PLAN_UNIT_M);
      into.push(s);
      symbols.push(s);
      // drain run parallel to the pipe, downstream, to the drain marker
      const d0 = { x: tip.x + dir.x * u(0.4), y: tip.y + dir.y * u(0.4) };
      const d1 = { x: d0.x + dir.x * u(0.3), y: d0.y + dir.y * u(0.3) };
      into.push(line('FP-PIPE-DRAIN', d0, d1));
      into.push(sym('FP-PIPE-DRAIN', 'FP-RISER-DN', d1, 0, { TAG: '' }, PLAN_UNIT_M));
      into.push({ kind: 'text', levelId, layer: 'FP-PIPE-DRAIN', center: { x: d1.x + nrm.x * u(0.3), y: d1.y + nrm.y * u(0.3) }, text: it.kind === 'test-drain' ? 'TO DRAIN RISER' : 'TO DRAIN', height: u(0.14) });
    }
  }
  // path pipe between the in-line bodies
  const total = pathLengthMm(a.path, mpu);
  const merged: { s0: number; s1: number }[] = [];
  for (const c of cuts.sort((x, y) => x.s0 - y.s0)) {
    const l = merged[merged.length - 1];
    if (l && c.s0 <= l.s1 + 1e-6) l.s1 = Math.max(l.s1, c.s1);
    else merged.push({ ...c });
  }
  const pieces: [number, number][] = [];
  let cursor = 0;
  for (const c of merged) {
    if (c.s0 > cursor + 1e-6) pieces.push([cursor, c.s0]);
    cursor = Math.max(cursor, c.s1);
  }
  if (total > cursor + 1e-6) pieces.push([cursor, total]);
  const cum = cumulativeMm(a.path, mpu);
  let longest: { p: { x: number; y: number }; q: { x: number; y: number }; len: number } | null = null;
  for (const [s0, s1] of pieces) {
    const pts: number[] = [];
    const A = locate(a.path, mpu, s0);
    pts.push(A.x, A.y);
    for (let i = 1; i < a.path.length - 1; i++) if (cum[i] > s0 + 1e-6 && cum[i] < s1 - 1e-6) pts.push(a.path[i][0], a.path[i][1]);
    const B = locate(a.path, mpu, s1);
    pts.push(B.x, B.y);
    core.push({ kind: 'polyline', levelId, layer: 'FP-PIPE-MAIN', points: pts });
    if (!longest || s1 - s0 > longest.len) longest = { p: A, q: B, len: s1 - s0 };
  }
  if (a.connector && a.connector.length >= 2) {
    // the floor feed leaves the assembly downstream of the flow switch: connector from the floor connection to the feed leg
    core.push({ kind: 'polyline', levelId, layer: 'FP-PIPE-MAIN', points: a.connector.flat() });
  }
  if (longest && longest.len >= 600) {
    core.push({ kind: 'text', levelId, layer: 'FP-SIZE', center: { x: (longest.p.x + longest.q.x) / 2, y: (longest.p.y + longest.q.y) / 2 }, text: feed, height: u(0.15) });
  }
  return { core, prv, symbols, drainAt: a.drainAt };
}

// ─────────────────────────────── checks ───────────────────────────────

export interface AssemblyCheckOptions {
  /** The riser chose a PRV for this floor valve. */
  prvRequired: boolean;
  /** The floor is fed from a combined standpipe / sprinkler riser. */
  combinedRiser: boolean;
  /** Stair polygon (drawing units) for ZCV-ACCESS. */
  stairPolygon?: number[] | null;
  /** False when the project has no drain riser to receive the ITD drain. */
  drainRiser?: boolean;
}

const EXPECT_PLAIN: AssemblyKind[] = ['control-valve', 'check-valve', 'flow-switch', 'pressure-gauge', 'test-drain'];
const EXPECT_PRV: AssemblyKind[] = ['control-valve', 'pressure-gauge', 'prv', 'pressure-gauge', 'relief-valve', 'check-valve', 'flow-switch', 'pressure-gauge', 'test-drain'];

function sortedItems(a: ZoneAssembly): AssemblyItem[] {
  return a.items
    .map((i, k) => ({ i, k }))
    .sort((x, y) => x.i.sMm - y.i.sMm || x.k - y.k)
    .map((x) => x.i);
}

export function zoneAssemblyChecks(a: ZoneAssembly, o: AssemblyCheckOptions): DesignCheck[] {
  const S = TRIM_SPACING;
  const mpu = a.metresPerUnit;
  const checks: DesignCheck[] = [];
  const seq = sortedItems(a);
  const zcv = a.items.find((i) => i.kind === 'control-valve');
  const at = (i: AssemblyItem | undefined): { x: number; y: number } => ({ x: i?.x ?? a.path[0]?.[0] ?? 0, y: i?.y ?? a.path[0]?.[1] ?? 0 });
  const lt = zcv ? zcv.tag.replace(/^ZCV-/, '') : '';
  const where = lt ? ` (${lt})` : '';

  // ZCV-ORDER
  {
    const problems: { text: string; item?: AssemblyItem }[] = [];
    let locOverride: { x: number; y: number } | undefined;
    const hasPrv = a.items.some((i) => i.kind === 'prv');
    if (o.prvRequired && !hasPrv) problems.push({ text: 'the riser chose a PRV for this floor valve but the assembly has none' });
    if (!o.prvRequired && (hasPrv || a.items.some((i) => i.kind === 'relief-valve'))) problems.push({ text: 'a PRV or relief valve is present although the riser did not choose a PRV', item: a.items.find((i) => i.kind === 'prv' || i.kind === 'relief-valve') });
    const want = (o.prvRequired ? EXPECT_PRV : EXPECT_PLAIN).filter((k) => k !== 'check-valve' || a.items.some((i) => i.kind === 'check-valve'));
    const got = seq.filter((i) => i.kind !== 'tamper-switch');
    if (got.map((i) => i.kind).join(',') !== want.join(',')) {
      let bad = got.find((i, k) => i.kind !== want[k]);
      if (!bad) bad = got[got.length - 1];
      problems.push({ text: `flow order is ${got.map((i) => i.tag).join(' > ')}; expected ${want.join(' > ')}`, item: bad });
    }
    const fcPoint = a.feedConnection;
    if (a.path.length >= 2) {
      const fsI = a.items.find((i) => i.kind === 'flow-switch');
      const cvI = a.items.find((i) => i.kind === 'check-valve');
      const late = Math.max(...a.items.filter((i) => i.kind !== 'tamper-switch').map((i) => i.sMm), 0);
      if (!fcPoint) problems.push({ text: 'the assembly has no floor connection downstream of it', item: zcv });
      else if ((fsI && fcPoint.sMm < fsI.sMm) || (cvI && fcPoint.sMm < cvI.sMm) || (zcv && fcPoint.sMm < zcv.sMm) || fcPoint.sMm < late - 1e-6) {
        problems.push({ text: `the floor connection (${fcPoint.sMm.toFixed(0)} mm) is upstream of the assembly items: the floor branch must leave downstream of the control valve, check valve, flow switch and test connection` });
        locOverride = { x: fcPoint.x, y: fcPoint.y };
      }
    }
    const ts = a.items.find((i) => i.kind === 'tamper-switch');
    if (!ts || !zcv || Math.hypot(ts.x - zcv.x, ts.y - zcv.y) * mpu > 0.001) problems.push({ text: 'the tamper switch is not on the control valve', item: ts ?? zcv });
    checks.push({
      id: 'ZCV-ORDER',
      title: `Zone control valve assembly order${where}`,
      reference: 'NFPA 13-2019 §16.9.3, §16.11, §16.14.1.3, §16.15.2.2 (flow order: control valve, [PRV with gauges and relief valve,] check valve, waterflow switch, gauge, inspector\'s test and drain)',
      status: problems.length === 0 ? 'pass' : 'fail',
      detail: problems.length === 0 ? `${got.map((i) => i.tag).join(' > ')}; tamper switch on the control valve; ITD downstream of the flow switch.` : problems.map((p) => p.text).join('; '),
      location: locOverride ?? at(problems.find((p) => p.item)?.item ?? zcv)
    });
  }

  // ZCV-CHECK
  {
    const cv = a.items.find((i) => i.kind === 'check-valve');
    checks.push({
      id: 'ZCV-CHECK',
      title: `Check valve in the floor control assembly${where}`,
      reference: REF.cv,
      status: cv || !o.combinedRiser ? 'pass' : 'fail',
      detail: cv ? `${cv.tag} ${sizeTag(cv.sizeIn)} downstream of the control valve.` : o.combinedRiser ? 'A floor fed from a combined standpipe / sprinkler riser has no check valve in its control assembly.' : 'Not a combined riser: a check valve is not required here.',
      location: at(cv ?? zcv)
    });
  }

  // ZCV-SPACING
  {
    const viol: { text: string; item: AssemblyItem }[] = [];
    const inl = a.items.filter((i) => INLINE_KINDS.has(i.kind)).sort((x, y) => x.sMm - y.sMm);
    for (let i = 0; i + 1 < inl.length; i++) {
      const gap = inl[i + 1].sMm - inl[i].sMm - (inl[i].lengthMm + inl[i + 1].lengthMm) / 2;
      const need = outsideDiameterMm(Math.max(inl[i].sizeIn, inl[i + 1].sizeIn)) + S.bodyGapMm.value;
      if (gap < need - 0.5) viol.push({ text: `${inl[i].tag} to ${inl[i + 1].tag}: clear gap ${gap.toFixed(0)} mm, required ${need.toFixed(0)} mm (${S.bodyGapMm.source})`, item: inl[i + 1] });
    }
    const fs = a.items.find((i) => i.kind === 'flow-switch');
    if (fs) {
      for (const v of a.items.filter((i) => VALVE_KINDS.has(i.kind) || i.kind === 'test-drain')) {
        const d = Math.abs(fs.sMm - v.sMm);
        if (d < S.fsFromValveMm.value - 0.5) viol.push({ text: `${fs.tag} is ${d.toFixed(0)} mm from ${v.tag}, required ${S.fsFromValveMm.value} mm (${S.fsFromValveMm.source})`, item: fs });
      }
      const fit = Math.max(S.fsFromFittingMinMm.value, S.fsFromFittingDiameters.value * fs.sizeIn * 25.4);
      for (const b of interiorBendsMm(a.path, mpu)) {
        const d = Math.abs(fs.sMm - b);
        if (d < fit - 0.5) viol.push({ text: `${fs.tag} is ${d.toFixed(0)} mm from a bend, required ${fit.toFixed(0)} mm (${S.fsFromFittingDiameters.source})`, item: fs });
      }
      const itd = a.items.find((i) => i.kind === 'test-drain');
      if (itd && itd.sMm - fs.sMm < S.itdAfterFsMm.value - 0.5) viol.push({ text: `${itd.tag} is ${(itd.sMm - fs.sMm).toFixed(0)} mm downstream of ${fs.tag}, required ${S.itdAfterFsMm.value} mm (${S.itdAfterFsMm.source})`, item: itd });
    }
    for (const g of a.items.filter((i) => i.kind === 'pressure-gauge')) {
      for (const v of inl) {
        const d = Math.abs(g.sMm - v.sMm) - v.lengthMm / 2;
        if (d < S.gaugeFromValveMm.value - 0.5) viol.push({ text: `${g.tag} is ${d.toFixed(0)} mm from the body of ${v.tag}, required ${S.gaugeFromValveMm.value} mm (${S.gaugeFromValveMm.source})`, item: g });
      }
    }
    checks.push({
      id: 'ZCV-SPACING',
      title: `Zone control valve assembly spacing${where}`,
      reference: 'NFPA 13-2019 §16.11 and the listing / installation instructions of each device (distances are data in standards/trimSpacing.ts; verify against the selected product)',
      status: viol.length === 0 ? 'pass' : 'fail',
      detail: viol.length === 0 ? `Every distance meets the spacing data: body gap pipe OD + ${S.bodyGapMm.value} mm, flow switch ${S.fsFromValveMm.value} mm from valves and ${S.fsFromFittingMinMm.value} mm / ${S.fsFromFittingDiameters.value} diameters from bends, gauges ${S.gaugeFromValveMm.value} mm from valve bodies, ITD ${S.itdAfterFsMm.value} mm after the flow switch.` : viol.map((v) => v.text).join('; '),
      location: at(viol[0]?.item ?? zcv)
    });
  }

  // ZCV-ACCESS
  {
    let status: DesignCheck['status'] = 'warn';
    let detail = 'No stair polygon supplied: access not evaluated.';
    if (zcv && o.stairPolygon && o.stairPolygon.length >= 6) {
      const inside = pointInPolygon(zcv.x, zcv.y, o.stairPolygon);
      const d = boundaryDistance(zcv.x, zcv.y, o.stairPolygon) * mpu;
      status = inside || d <= ACCESS_OUT_M ? 'pass' : 'fail';
      detail = inside ? `${zcv.tag} is inside the stair; mount the handwheel between 0.6 m and 2.1 m above the floor (drawing note).` : `${zcv.tag} is ${d.toFixed(2)} m outside the stair (limit ${ACCESS_OUT_M} m).`;
    } else if (!zcv) {
      status = 'fail';
      detail = 'The assembly has no control valve.';
    }
    checks.push({
      id: 'ZCV-ACCESS',
      title: `Zone control valve accessible from the stair${where}`,
      reference: 'NFPA 13-2019 §16.9.3 (control valves accessible, indicating, supervised)',
      status,
      detail,
      location: at(zcv)
    });
  }

  // ZCV-DRAIN
  {
    const itd = a.items.find((i) => i.kind === 'test-drain');
    const want = drainSizeIn(a.feedIn);
    const problems: string[] = [];
    if (!itd) problems.push('no inspector\'s test and drain');
    else if (Math.abs(itd.sizeIn - want) > 1e-9) problems.push(`${itd.tag} is ${sizeTag(itd.sizeIn)}, Table 16.10.4.2 gives ${sizeTag(want)} for a ${sizeTag(a.feedIn)} feed`);
    if (itd && !a.drainAt) problems.push('the ITD drain has no run to the drain riser');
    if (o.drainRiser === false) problems.push('the project has no drain riser');
    checks.push({
      id: 'ZCV-DRAIN',
      title: `Inspector's test and drain to the drain riser${where}`,
      reference: 'NFPA 13-2019 §16.14.1.3, Table 16.10.4.2',
      status: problems.length === 0 ? 'pass' : 'fail',
      detail: problems.length === 0 ? `${itd!.tag} ${sizeTag(itd!.sizeIn)} (Table 16.10.4.2 for a ${sizeTag(a.feedIn)} feed), drain run to the drain riser.` : problems.join('; '),
      location: at(itd ?? zcv)
    });
  }

  // ZCV-VIEWS
  {
    const problems: string[] = [];
    let bad: AssemblyItem | undefined;
    if (a.path.length >= 2) {
      const sy = assemblyOverlay(a).symbols;
      const drawn = a.items.filter((i) => i.kind !== 'tamper-switch').sort((x, y) => x.sMm - y.sMm);
      const byTag = new Map(sy.filter((s) => s.attrs?.TAG).map((s) => [s.attrs!.TAG, s]));
      for (const i of drawn) {
        const s = byTag.get(i.tag);
        if (!s || !s.center) {
          problems.push(`${i.tag} is not drawn`);
          bad ??= i;
        } else if (Math.hypot(s.center.x - i.x, s.center.y - i.y) * mpu > 0.001) {
          problems.push(`${i.tag} is drawn ${(Math.hypot(s.center.x - i.x, s.center.y - i.y) * mpu * 1000).toFixed(1)} mm from the model`);
          bad ??= i;
        }
      }
      const order = sy.map((s) => s.attrs?.TAG).filter((t): t is string => !!t && t !== '' && drawn.some((i) => i.tag === t));
      if (order.join(',') !== drawn.map((i) => i.tag).join(',')) problems.push(`drawn order ${order.join(' > ')} differs from the model ${drawn.map((i) => i.tag).join(' > ')}`);
    }
    checks.push({
      id: 'ZCV-VIEWS',
      title: `Plan view and riser diagram agree with the assembly model${where}`,
      reference: 'NFPA 13-2019 §16.9 (one design of the floor control assembly in every drawing)',
      status: problems.length === 0 ? 'pass' : 'fail',
      detail: problems.length === 0 ? 'Every symbol is at its model position (within 1 mm) and in the model order.' : problems.join('; '),
      location: at(bad ?? zcv)
    });
  }
  return checks;
}

// ─────────────────────────────── per level and system ───────────────────────────────

const memo = new WeakMap<object, Map<string, ZoneAssembly>>();

function emptyAssembly(levelId: Id, systemId: Id, mpu: number): ZoneAssembly {
  return { levelId, systemId, metresPerUnit: mpu, path: [], items: [], checks: [], feedIn: 2, orificeK: 5.6, drainAt: null };
}

/**
 * The assembly of a level (an owner or a covered level: tags use that level's own tag) and sprinkler system, built after the
 * riser: a PRV is present exactly when the riser's floor valve for that level has one.
 */
export function zoneValveAssembly(p: FireProject, levelId: Id, systemId: Id): ZoneAssembly {
  let m = memo.get(p);
  if (!m) memo.set(p, (m = new Map()));
  const key = `${levelId}|${systemId}`;
  const hit = m.get(key);
  if (hit) return hit;
  const built = buildFor(p, levelId, systemId);
  m.set(key, built);
  return built;
}

function buildFor(p: FireProject, levelId: Id, systemId: Id): ZoneAssembly {
  const rl = resolveLevel(p, levelId);
  const owner = p.levels.find((l) => l.id === rl.ownerId) ?? rl.level;
  const fp = owner.generated.floorPiping;
  const sys: FloorSystemPiping | undefined = fp?.systems.find((s) => s.systemId === systemId);
  const mpu = sys?.metresPerUnit ?? 1;
  if (!fp || !sys) return emptyAssembly(levelId, systemId, mpu);
  const stair = rl.stairAreas.find((s) => s.id === fp.riser.stairId)?.polygon ?? null;
  const systemName = owner.systems.find((x) => x.id === systemId)?.name ?? systemId;
  const sr = p.generated.riser && !p.generated.stale ? p.generated.riser : null;
  const prv = sr?.floorValves.find((f) => f.levelId === levelId && f.systemName === systemName)?.prv ?? null;
  const b = buildFloorAssembly(sys, rl.level.name, stair, prv);
  if (!b) return emptyAssembly(levelId, systemId, mpu);
  const a: ZoneAssembly = { levelId, systemId, metresPerUnit: mpu, path: b.path, items: b.items, checks: [], feedIn: b.feedIn, orificeK: b.orificeK, drainAt: b.drainAt, feedConnection: b.feedConnection, connector: b.connector, feedSegmentId: b.feedSegmentId, prvSetPsi: prv?.setPsi };
  a.checks = zoneAssemblyChecks(a, { prvRequired: !!prv, combinedRiser: sr ? sr.standpipes.length > 0 : true, stairPolygon: stair, drainRiser: sr ? !!sr.drainRiser : undefined });
  return a;
}

/** The same checks with the level whose drawing their `location` is in (a covered level has its owner's drawing). */
export function allZoneAssemblyChecksByLevel(p: FireProject): { levelId: Id; check: DesignCheck }[] {
  const out: { levelId: Id; check: DesignCheck }[] = [];
  for (const l of p.levels) {
    const owner = (l.typicalOf !== null ? p.levels.find((o) => o.id === l.typicalOf) : null) ?? l;
    const fp = owner.generated.floorPiping;
    if (!fp || owner.generated.stale) continue;
    for (const s of fp.systems) for (const check of zoneValveAssembly(p, l.id, s.systemId).checks) out.push({ levelId: l.id, check });
  }
  return out;
}

/** ZCV-* checks of every floor control assembly of the project (the Checks tab). Empty without floor piping. */
export function allZoneAssemblyChecks(p: FireProject): DesignCheck[] {
  return allZoneAssemblyChecksByLevel(p).map((x) => x.check);
}
