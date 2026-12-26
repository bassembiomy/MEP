/**
 * Turns duct centre lines into the parts a sheet metal shop makes: straight joints, radius or vaned elbows, reducers,
 * 45 degree entry take-offs, end caps, canvas connectors and flexible duct. The canvas, the sheets and the schedule of
 * fittings all read the same parts. Everything is in millimetres; the y direction does not matter.
 */
export type Pt = [number, number];
export type DuctService = 'supply' | 'return';
export type PieceKind = 'straight' | 'elbow' | 'vaned-elbow' | 'reducer' | 'take-off' | 'end-cap' | 'open-end' | 'connector' | 'flex' | 'spigot';

export interface DuctRun {
  id: string;
  service: DuctService;
  /** Branches get a volume damper where they leave the main duct. */
  branch: boolean;
  points: Pt[];
  widthMm: number;
  heightMm: number;
  round?: boolean;
}
export interface UnitBox {
  x: number;
  y: number;
  halfX: number;
  halfY: number;
}
export interface TerminalBox {
  x: number;
  y: number;
  half: number;
  service: DuctService;
}
export interface DuctPiece {
  kind: PieceKind;
  service: DuctService;
  ductId: string;
  /** Closed outline, for the fill. */
  outline: Pt[];
  /** Sheet metal edges. */
  walls: Pt[][];
  /** Flanges, vanes, gores and ribs. */
  detail: Pt[][];
  widthMm: number;
  heightMm: number;
  toWidthMm?: number;
  toHeightMm?: number;
  diameterMm?: number;
  angleDeg?: number;
  lengthMm: number;
  round?: boolean;
}
export interface DamperAt {
  ductId: string;
  x: number;
  y: number;
  dir: Pt;
  widthMm: number;
  heightMm: number;
}
export interface DuctGeometry {
  pieces: DuctPiece[];
  dampers: DamperAt[];
  centres: { service: DuctService; points: Pt[] }[];
}

/** Sheet metal rules. Radius elbows: centre line radius 1.5 W, 1.0 W where space is short, else a square elbow with vanes. */
export const DUCT_RULES = {
  elbowRatios: [1.5, 1] as const,
  taperDeg: 15,
  unitTaperDeg: 30,
  connectorMm: 150,
  jointMm: 1200,
  spiralJointMm: 3000,
  flangeMm: 20,
  flexMm: 1200,
  flexMinMm: 300,
  flexMaxDiaMm: 350,
  vaneRadiusMm: 50,
  vanePitchMm: 60
};
const FLEX_SIZES = [100, 125, 150, 160, 200, 250, 300, 315, 350, 400, 450, 500];

const add = (p: Pt, d: Pt, t: number): Pt => [p[0] + d[0] * t, p[1] + d[1] * t];
const left = (d: Pt): Pt => [-d[1], d[0]];
const dist = (p: Pt, q: Pt): number => Math.hypot(p[0] - q[0], p[1] - q[1]);
const tan = (deg: number): number => Math.tan((deg * Math.PI) / 180);

/** Round duct with the same friction loss (ASHRAE), taken up to a flexible duct size. */
export function flexDiameter(widthMm: number, heightMm: number, round = false): number {
  const d = round ? widthMm : (1.3 * (widthMm * heightMm) ** 0.625) / (widthMm + heightMm) ** 0.25;
  return FLEX_SIZES.find((s) => s >= d - 6) ?? Math.ceil(d / 50) * 50;
}

interface Edge {
  run: DuctRun;
  a: number;
  b: number;
  dir: Pt;
  len: number;
  /** Straight duct goes from `from` to `to`, measured from the start node. */
  from: number;
  to: number;
}

export function buildDuctGeometry(runs: readonly DuctRun[], units: readonly UnitBox[], terminals: readonly TerminalBox[], tolerance = 60): DuctGeometry {
  const out: DuctGeometry = { pieces: [], dampers: [], centres: [] };
  for (const service of ['supply', 'return'] as const) buildService(out, runs.filter((r) => r.service === service), units, terminals.filter((t) => t.service === service), tolerance);
  return out;
}

function network(runs: readonly DuctRun[], tolerance: number): { nodes: Pt[]; edges: Edge[] } {
  const nodes: Pt[] = [];
  const node = (p: Pt): number => {
    const i = nodes.findIndex((n) => dist(n, p) <= tolerance);
    return i >= 0 ? i : nodes.push(p) - 1;
  };
  const raw = runs.flatMap((run) => run.points.slice(1).map((q, i) => ({ run, a: node(run.points[i]), b: node(q) }))).filter((e) => e.a !== e.b);
  const byPair = new Map<string, Edge>();
  for (const e of raw) {
    // a duct that passes a junction is cut there
    const A = nodes[e.a];
    const B = nodes[e.b];
    const l = dist(A, B);
    const d: Pt = [(B[0] - A[0]) / l, (B[1] - A[1]) / l];
    const on = nodes
      .map((n, i) => ({ i, t: (n[0] - A[0]) * d[0] + (n[1] - A[1]) * d[1], off: Math.abs((n[0] - A[0]) * d[1] - (n[1] - A[1]) * d[0]) }))
      .filter((n) => n.off <= tolerance && n.t > tolerance && n.t < l - tolerance && n.i !== e.a && n.i !== e.b)
      .sort((p, q) => p.t - q.t);
    const chain = [e.a, ...on.map((n) => n.i), e.b];
    for (let i = 1; i < chain.length; i++) {
      const key = [chain[i - 1], chain[i]].sort((p, q) => p - q).join('-');
      const old = byPair.get(key);
      if (old && old.run.widthMm * old.run.heightMm >= e.run.widthMm * e.run.heightMm) continue;
      byPair.set(key, { run: e.run, a: chain[i - 1], b: chain[i], dir: [0, 0], len: 0, from: 0, to: 0 });
    }
  }
  return { nodes, edges: [...byPair.values()] };
}

function buildService(out: DuctGeometry, runs: readonly DuctRun[], units: readonly UnitBox[], terminals: readonly TerminalBox[], tolerance: number): void {
  if (!runs.length) return;
  const { nodes, edges } = network(runs, tolerance);
  const unitAt = (i: number): UnitBox | undefined => units.find((u) => Math.abs(nodes[i][0] - u.x) <= u.halfX + 1 && Math.abs(nodes[i][1] - u.y) <= u.halfY + 1);
  const terminalAt = (i: number): TerminalBox | undefined => terminals.find((t) => dist(nodes[i], [t.x, t.y]) <= tolerance * 1.5);

  // walk away from the units, so that every duct knows its upstream side
  const seen = new Set<number>();
  const done = new Set<Edge>();
  const order: Edge[] = [];
  const walk = (start: number): void => {
    const queue = [start];
    seen.add(start);
    while (queue.length) {
      const n = queue.shift()!;
      for (const e of edges) {
        if (done.has(e) || (e.a !== n && e.b !== n)) continue;
        if (e.b === n) [e.a, e.b] = [e.b, e.a];
        done.add(e);
        order.push(e);
        if (!seen.has(e.b)) {
          seen.add(e.b);
          queue.push(e.b);
        }
      }
    }
  };
  nodes.forEach((_, i) => unitAt(i) && !seen.has(i) && walk(i));
  for (const e of edges) if (!done.has(e)) walk(e.a);
  for (const e of order) {
    const [A, B] = [nodes[e.a], nodes[e.b]];
    e.len = dist(A, B);
    e.dir = [(B[0] - A[0]) / e.len, (B[1] - A[1]) / e.len];
    e.to = e.len;
  }

  const service = runs[0].service;
  const piece = (kind: PieceKind, e: Edge, p: Omit<DuctPiece, 'kind' | 'service' | 'ductId' | 'widthMm' | 'heightMm' | 'round'> & Partial<DuctPiece>): void => {
    out.pieces.push({ kind, service, ductId: e.run.id, widthMm: e.run.widthMm, heightMm: e.run.heightMm, round: e.run.round, ...p });
  };
  const at = (e: Edge, t: number, side = 0): Pt => add(add(nodes[e.a], e.dir, t), left(e.dir), side);
  const flange = (e: Edge, t: number, w = e.run.widthMm): Pt[] => [at(e, t, -w / 2 - DUCT_RULES.flangeMm), at(e, t, w / 2 + DUCT_RULES.flangeMm)];
  /** Taper along an edge; returns the end of it. */
  const taper = (e: Edge, t: number, from: { w: number; h: number }, deg: number, room: number): number => {
    const { widthMm: w, heightMm: h } = e.run;
    if (Math.abs(from.w - w) < 12 && Math.abs(from.h - h) < 12) return t;
    const length = Math.max(60, Math.min(Math.max(150, Math.max(Math.abs(from.w - w) / 2, Math.abs(from.h - h) / 2) / tan(deg)), room));
    const [a1, a2, b1, b2] = [at(e, t, from.w / 2), at(e, t, -from.w / 2), at(e, t + length, w / 2), at(e, t + length, -w / 2)];
    piece('reducer', e, { outline: [a1, b1, b2, a2], walls: [[a1, b1], [a2, b2]], detail: [flange(e, t, from.w), flange(e, t + length)], widthMm: from.w, heightMm: from.h, toWidthMm: w, toHeightMm: h, lengthMm: length });
    return t + length;
  };
  const damper = (e: Edge): void => {
    const half = Math.min(e.run.widthMm / 2, 150);
    const t = e.from + 60 + half * 0.6;
    if (service !== 'supply' || !e.run.branch || t + half > e.len) return;
    const [x, y] = at(e, t);
    out.dampers.push({ ductId: e.run.id, x, y, dir: e.dir, widthMm: e.run.widthMm, heightMm: e.run.heightMm });
  };
  /** Straight length kept free at the far end for what comes there. */
  const reserve = (e: Edge): number => (order.some((o) => o.a === e.b) ? e.len * 0.4 : Math.min(e.len * 0.4, (terminalAt(e.b)?.half ?? 0) + 150));

  for (const e of order) {
    const box = unitAt(e.a);
    if (!box || order.some((p) => p.b === e.a)) continue;
    const N = nodes[e.a];
    const reach = Math.min(...([0, 1] as const).map((k) => (Math.abs(e.dir[k]) < 1e-6 ? Infinity : ((k ? box.halfY : box.halfX) - Math.sign(e.dir[k]) * (N[k] - (k ? box.y : box.x))) / Math.abs(e.dir[k]))));
    if (reach >= e.len - 50) {
      e.from = e.to = e.len;
      continue;
    }
    const face = 2 * (Math.abs(e.dir[0]) > Math.abs(e.dir[1]) ? box.halfY : box.halfX) * 0.8;
    const w = service === 'supply' ? Math.max(face, 100) : e.run.widthMm;
    const free = e.len - reach;
    const c = Math.min(DUCT_RULES.connectorMm, free * 0.3);
    const [a1, a2, b1, b2] = [at(e, reach, w / 2), at(e, reach, -w / 2), at(e, reach + c, w / 2), at(e, reach + c, -w / 2)];
    const folds = Array.from({ length: 5 }, (_, i): Pt[] => [at(e, reach + (c * (i + 0.5)) / 5, -w / 2), at(e, reach + (c * (i + 0.5)) / 5, w / 2)]);
    piece('connector', e, { outline: [a1, b1, b2, a2], walls: [[a1, b1], [a2, b2]], detail: [...folds, flange(e, reach + c, w)], widthMm: w, lengthMm: c });
    e.from = taper(e, reach + c, { w, h: e.run.heightMm }, DUCT_RULES.unitTaperDeg, (free - c) * 0.4);
  }

  const arcs = new Map<Edge, Pt[]>();
  for (const p of order) {
    const { widthMm: W, heightMm: H } = p.run;
    const outs = order.filter((e) => e.a === p.b && e !== p);
    const terminal = terminalAt(p.b);
    const turn = (e: Edge): number => (Math.acos(Math.max(-1, Math.min(1, p.dir[0] * e.dir[0] + p.dir[1] * e.dir[1]))) * 180) / Math.PI;
    const straight = outs.filter((e) => turn(e) < 10).sort((e, f) => f.run.widthMm - e.run.widthMm)[0];
    const sides = outs.filter((e) => e !== straight);

    if (!straight && sides.length === 1 && !terminal && turn(sides[0]) < 150) {
      const e = sides[0];
      const deg = turn(e);
      const room = Math.min(p.to - p.from - 40, e.len - reserve(e) - 60);
      const ratio = p.run.round ? 1.5 : DUCT_RULES.elbowRatios.find((r) => r * W * tan(deg / 2) <= room);
      const s = p.dir[0] * e.dir[1] - p.dir[1] * e.dir[0] > 0 ? 1 : -1;
      const n: Pt = [left(p.dir)[0] * s, left(p.dir)[1] * s];
      const R = (ratio ?? 0.5) * W;
      const t = R * tan(deg / 2);
      const start = add(nodes[p.b], p.dir, -t);
      const end = add(nodes[p.b], e.dir, t);
      const C = add(start, n, R);
      const ray = (f: number): Pt => {
        const q = (f * deg * Math.PI) / 180;
        return [-n[0] * Math.cos(q) + p.dir[0] * Math.sin(q), -n[1] * Math.cos(q) + p.dir[1] * Math.sin(q)];
      };
      const steps = Math.max(4, Math.round(deg / 6));
      const arc = (r: number): Pt[] => Array.from({ length: steps + 1 }, (_, i) => add(C, ray(i / steps), r));
      p.to = p.len - t;
      const joints = [flange(p, p.to), [add(end, left(e.dir), -W / 2 - DUCT_RULES.flangeMm), add(end, left(e.dir), W / 2 + DUCT_RULES.flangeMm)]];
      if (ratio) {
        const [inner, outer] = [arc(R - W / 2), arc(R + W / 2)];
        const gores = p.run.round ? [0.125, 0.375, 0.625, 0.875].map((f): Pt[] => [add(C, ray(f), R - W / 2), add(C, ray(f), R + W / 2)]) : [];
        piece('elbow', p, { outline: [...outer, ...[...inner].reverse()], walls: [inner, outer], detail: [...joints, ...gores], angleDeg: deg, lengthMm: (R * deg * Math.PI) / 180 });
        arcs.set(e, arc(R));
      } else {
        const heel = add(C, ray(0.5), W / Math.cos((deg * Math.PI) / 360));
        const throat = C;
        const count = Math.max(2, Math.min(12, Math.round(dist(heel, throat) / DUCT_RULES.vanePitchMm) - 1));
        const r = Math.min(DUCT_RULES.vaneRadiusMm, W / 5);
        const vanes = Array.from({ length: count }, (_, i): Pt[] => {
          const c = add(throat, ray(0.5), (dist(heel, throat) * (i + 1)) / (count + 1) - r);
          return Array.from({ length: 5 }, (__, j) => add(c, ray(j / 4), r));
        });
        const corners = [add(start, n, -W / 2), heel, add(end, n, 0)] as Pt[];
        corners[2] = add(C, ray(1), W);
        piece('vaned-elbow', p, { outline: [...corners, throat], walls: [corners], detail: [...joints, ...vanes], angleDeg: deg, lengthMm: 2 * t });
        arcs.set(e, [start, nodes[p.b], end]);
      }
      e.from = taper(e, t, { w: W, h: H }, DUCT_RULES.taperDeg, Math.max(60, (e.len - t - reserve(e)) * 0.6));
      damper(e);
      continue;
    }

    // take-offs: the upstream side opens at 45 degrees
    let past = 0;
    for (const e of sides) {
      const { widthMm: w } = e.run;
      const deg = turn(e);
      const sin = Math.max(0.35, Math.sin((deg * Math.PI) / 180));
      const wall = W / 2 / sin;
      const shoe = deg > 60 && deg < 120 && !e.run.round ? Math.min(Math.max(100, w / 4), Math.max(0, e.len - wall - reserve(e) - 60)) : 0;
      const collar = shoe || Math.min(100, Math.max(20, e.len - wall - 60));
      // side of the branch that looks upstream
      const up = left(e.dir)[0] * p.dir[0] + left(e.dir)[1] * p.dir[1] < 0 ? 1 : -1;
      const slope = (deg > 60 && deg < 120 ? Math.cos((deg * Math.PI) / 180) / sin : 0) * (w / 2);
      const foot = [at(e, wall + slope, up * (w / 2 + shoe)), at(e, wall - slope, -up * (w / 2))] as const;
      const head = [at(e, wall + collar, up * (w / 2)), at(e, wall + collar, -up * (w / 2))] as const;
      piece('take-off', e, { outline: [foot[0], head[0], head[1], foot[1]], walls: [[foot[0], head[0]], [foot[1], head[1]]], detail: [flange(e, wall + collar)], angleDeg: deg, lengthMm: collar });
      e.from = Math.min(wall + collar, e.len);
      damper(e);
      past = Math.max(past, w / 2 / sin + 100);
    }
    if (straight) {
      const e = straight;
      const room = e.len - reserve(e);
      const ext = Math.min(past, room * 0.6);
      p.to = p.len + ext;
      e.from = taper(e, ext, { w: W, h: H }, DUCT_RULES.taperDeg, Math.max(60, room - ext));
      continue;
    }
    if (sides.length) {
      p.to = p.len + Math.max(past, terminal ? terminal.half + 50 : 0);
    } else if (terminal) {
      const D = flexDiameter(W, H, p.run.round);
      const edge = p.len - terminal.half;
      const hasDamper = out.dampers.some((d) => d.ductId === p.run.id);
      const keep = hasDamper ? 60 + Math.min(W, 300) : 150;
      const spigot = Math.min(200, Math.max(120, Math.abs(W - D) / 2 / tan(30)));
      const flex = Math.min(DUCT_RULES.flexMm, edge - p.from - keep - spigot);
      if (D <= DUCT_RULES.flexMaxDiaMm && flex >= DUCT_RULES.flexMinMm) {
        const s0 = edge - flex;
        p.to = s0 - spigot;
        const q = [at(p, p.to, W / 2), at(p, s0, D / 2), at(p, s0, -D / 2), at(p, p.to, -W / 2)];
        piece('spigot', p, { outline: q, walls: [[q[0], q[1]], [q[3], q[2]]], detail: [flange(p, p.to), [q[1], q[2]]], diameterMm: D, lengthMm: spigot });
        const ribs = Math.max(4, Math.round(flex / 75));
        const wave = (side: number): Pt[] => Array.from({ length: ribs * 2 + 1 }, (_, i) => at(p, s0 + (flex * i) / (ribs * 2), side * (D / 2 + (i % 2 ? 14 : -6))));
        const [w1, w2] = [wave(1), wave(-1)];
        piece('flex', p, { outline: [...w1, ...[...w2].reverse()], walls: [w1, w2], detail: Array.from({ length: ribs }, (_, i): Pt[] => [w1[2 * i + 1], w2[2 * i + 1]]), diameterMm: D, lengthMm: flex });
      } else p.to = Math.max(p.from, edge);
      continue;
    }
    const end = [at(p, p.to, -W / 2), at(p, p.to, W / 2)];
    if (service === 'supply' || sides.length) piece('end-cap', p, { outline: [], walls: [end], detail: [flange(p, p.to)], lengthMm: 0 });
    else {
      const mesh = Array.from({ length: 6 }, (_, i): Pt[] => [at(p, p.to - (i % 2 ? 40 : 0), -W / 2 + (W * i) / 6), at(p, p.to - (i % 2 ? 0 : 40), -W / 2 + (W * (i + 1)) / 6)]);
      piece('open-end', p, { outline: [], walls: [end], detail: mesh, lengthMm: 0 });
    }
  }

  for (const e of order) {
    const { widthMm: w, round } = e.run;
    const l = e.to - e.from;
    if (l > 1) {
      const [a1, a2, b1, b2] = [at(e, e.from, w / 2), at(e, e.from, -w / 2), at(e, e.to, w / 2), at(e, e.to, -w / 2)];
      const step = round ? DUCT_RULES.spiralJointMm : DUCT_RULES.jointMm;
      const joints = Array.from({ length: Math.max(0, Math.ceil((l - 200) / step) - 1) }, (_, i) => flange(e, e.from + step * (i + 1)));
      piece('straight', e, { outline: [a1, b1, b2, a2], walls: [[a1, b1], [a2, b2]], detail: joints, lengthMm: l });
    }
    // centre line: from the main duct or the bend to the far end
    const bend = arcs.get(e);
    const box = unitAt(e.a);
    const first = bend ? bend[bend.length - 1] : box ? add(nodes[e.a], e.dir, Math.min(e.len, Math.max(0, Math.abs(e.dir[0]) > Math.abs(e.dir[1]) ? box.halfX : box.halfY))) : nodes[e.a];
    if (bend) out.centres.push({ service, points: bend });
    const next = [...arcs].find(([o]) => o.a === e.b)?.[1];
    out.centres.push({ service, points: [first, next ? next[0] : nodes[e.b]] });
  }
}

export interface FittingRow {
  service: string;
  item: string;
  size: string;
  count: number;
  lengthM: number;
}

const NAMES: Partial<Record<PieceKind, string>> = {
  elbow: 'RADIUS ELBOW', 'vaned-elbow': 'SQUARE ELBOW WITH TURNING VANES', reducer: 'REDUCER', 'take-off': '45 DEG ENTRY TAKE-OFF', 'end-cap': 'END CAP',
  connector: 'CANVAS CONNECTOR AT UNIT', spigot: 'SPIGOT TO FLEXIBLE DUCT', flex: 'FLEXIBLE DUCT, INSULATED'
};

/** Schedule of fittings. `side` writes a duct side in the units of the project. */
export function fittingSchedule(geometry: readonly DuctGeometry[], side: (mm: number) => string): FittingRow[] {
  const rows = new Map<string, FittingRow>();
  const count = (service: string, item: string, size: string, mm = 0): void => {
    const key = `${service}|${item}|${size}`;
    const r = rows.get(key) ?? { service, item, size, count: 0, lengthM: 0 };
    r.count++;
    r.lengthM += mm / 1000;
    rows.set(key, r);
  };
  const rect = (w: number, h: number, round?: boolean): string => (round ? `DIA ${side(w)}` : `${side(w)}x${side(h)}`);
  for (const g of geometry) {
    for (const p of g.pieces) {
      const name = NAMES[p.kind];
      if (!name) continue;
      const own = rect(p.widthMm, p.heightMm, p.round);
      const size = p.kind === 'flex' ? `DIA ${side(p.diameterMm!)}` : p.kind === 'spigot' ? `${own} / DIA ${side(p.diameterMm!)}` : p.kind === 'reducer' ? `${own} / ${rect(p.toWidthMm!, p.toHeightMm!, p.round)}` : own;
      const bend = p.kind === 'elbow' || p.kind === 'vaned-elbow' ? `${name} ${Math.round(p.angleDeg!)} DEG` : p.kind === 'take-off' && p.round ? 'CONICAL TAKE-OFF' : name;
      count(p.service.toUpperCase(), bend, size, p.kind === 'flex' ? p.lengthMm : 0);
    }
    for (const d of g.dampers) count('SUPPLY', 'VOLUME DAMPER (VD)', rect(d.widthMm, d.heightMm));
  }
  const names = [...Object.values(NAMES), 'VOLUME DAMPER (VD)'] as string[];
  const rank = (r: FittingRow): number => names.findIndex((n) => r.item.startsWith(n));
  return [...rows.values()].sort((a, b) => b.service.localeCompare(a.service) || rank(a) - rank(b) || b.size.localeCompare(a.size, undefined, { numeric: true }));
}
