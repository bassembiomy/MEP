/**
 * Pipe families: turns centre lines in space into cut pipes, elbows, tees, crosses, reducers, couplings and hangers.
 * Centre-to-end sizes: ASME B16.9 (butt weld, 1.5 x nominal) over 2 in, ASME B16.3 (threaded, class 150) up to 2 in.
 */
import { outsideDiameterMm } from '../fireProtection/standards/pipeData';
import { type BimElement, type Discipline, type Part, type SystemId, type V3, dist3, lerp, rod } from './bimTypes';

export type PipeMaterial = 'steel' | 'ppr' | 'copper' | 'upvc';
export interface PipeEdge { id: string; a: V3; b: V3; /** Outside diameter, m. */ od: number; nominalIn: number; label: string; props?: Record<string, string | number> }

const B16_3: Record<number, number> = { 0.5: 1.12, 0.75: 1.31, 1: 1.5, 1.25: 1.75, 1.5: 1.94, 2: 2.25 };
export const PIPE_STANDARD: Record<PipeMaterial, string> = {
  steel: 'Pipe ASME B36.10M, fittings ASME B16.9 / B16.3', ppr: 'Pipe DIN 8077, fittings DIN 16962 (centre-to-end from the outside diameter, confirm with the maker)',
  copper: 'Tube ASTM B88, fittings ASME B16.22', upvc: 'Pipe EN 1329-1, swept fittings (centre-to-end from the outside diameter, confirm with the maker)'
};
const NAMES: Record<PipeMaterial, string> = { steel: 'Steel', ppr: 'PPR', copper: 'Copper', upvc: 'uPVC' };

/** Centre of a 90 degree elbow to its end, m. */
export function elbowCentreToEnd(m: PipeMaterial, nominalIn: number, od: number): number {
  if (m === 'steel') return ((B16_3[nominalIn] ?? 1.5 * nominalIn) * 25.4) / 1000;
  return m === 'upvc' ? od * 1.2 : od;
}
/** Largest hanger distance, m, with its source. */
export function hangerSpacing(m: PipeMaterial, nominalIn: number): { m: number; ref: string } {
  if (m === 'steel') return nominalIn <= 1.25 ? { m: 3.66, ref: 'NFPA 13 hanger spacing, steel pipe 1 to 1-1/4 in: 12 ft' } : { m: 4.57, ref: 'NFPA 13 hanger spacing, steel pipe 1-1/2 in and larger: 15 ft' };
  if (m === 'copper') return nominalIn <= 1.25 ? { m: 1.83, ref: 'IPC Table 308.5, copper up to 1-1/4 in: 6 ft' } : { m: 3.05, ref: 'IPC Table 308.5, copper 1-1/2 in and larger: 10 ft' };
  if (m === 'ppr') return nominalIn <= 1 ? { m: 0.81, ref: 'IPC Table 308.5, PP pipe up to 1 in: 32 in' } : { m: 1.22, ref: 'IPC Table 308.5, PP pipe 1-1/4 in and larger: 4 ft' };
  return { m: 1.22, ref: 'IPC Table 308.5, PVC pipe: 4 ft' };
}
export const steelOd = (nominalIn: number): number => {
  try { return outsideDiameterMm(nominalIn) / 1000; } catch { return (nominalIn * 25.4 + 8) / 1000; }
};

export interface PipeOptions {
  prefix: string;
  disc: Discipline;
  system: SystemId;
  levelId: string;
  material: PipeMaterial;
  nets: string[];
  ins?: number;
  /** Underside of the slab the hangers fix to; no hangers when absent. */
  soffit?: number;
}

let offsets: Record<string, readonly { from: number; to: number; dz: number; side?: number; xy?: [number, number] }[]> = {};
/** Pipes built inside `fn` step up or down where the coordinator asked for it. */
export function withOffsets<T>(map: typeof offsets, fn: () => T): T {
  const old = offsets;
  offsets = map;
  try { return fn(); } finally { offsets = old; }
}
/** Id of the pipe that a cut piece belongs to. */
export const pipeIdOf = (id: string): string => id.replace(/~.*$/, '');

function stepped(e: PipeEdge, prefix: string): PipeEdge[] {
  const list = offsets[`${prefix}${e.id}`];
  const l = dist3(e.a, e.b);
  if (!list?.length ) return [e];
  const upright = Math.hypot(e.a[0] - e.b[0], e.a[1] - e.b[1]) < 0.01;
  if (!upright && Math.abs(e.a[2] - e.b[2]) > 0.02) return [e];
  const pts: V3[] = [e.a];
  let end = 0.05;
  for (const o of [...list].sort((p, q) => p.from - q.from)) {
    const [s, t] = [Math.max(end, o.from), Math.min(l - 0.05, o.to)];
    if (t - s < 0.05) continue;
    const [p, q] = [lerp(e.a, e.b, s / l), lerp(e.a, e.b, t / l)];
    if (upright !== !!o.xy) continue;
    const [x, y] = o.xy ?? [(-(e.b[1] - e.a[1]) / l) * (o.side ?? 0), ((e.b[0] - e.a[0]) / l) * (o.side ?? 0)];
    pts.push(p, [p[0] + x, p[1] + y, p[2] + o.dz], [q[0] + x, q[1] + y, q[2] + o.dz], q);
    end = t + 0.05;
  }
  pts.push(e.b);
  return pts.slice(1).map((q, i) => ({ ...e, id: `${e.id}~${i}`, a: pts[i], b: q }));
}

const unit = (a: V3, b: V3): V3 => { const l = dist3(a, b) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l]; };
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const go = (p: V3, d: V3, t: number): V3 => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
const mm = (v: number): number => Math.round(v * 1000);

/** A pipe that ends on the side of another one needs a tee there: the other pipe is cut at that point. */
function withTees(list: PipeEdge[]): PipeEdge[] {
  const ends = list.flatMap((e) => [e.a, e.b]).sort((p, q) => p[0] - q[0]);
  const from = (x: number): number => { let [lo, hi] = [0, ends.length]; while (lo < hi) { const m = (lo + hi) >> 1; if (ends[m][0] < x) lo = m + 1; else hi = m; } return lo; };
  return list.flatMap((e) => {
    const l = dist3(e.a, e.b);
    if (l < 0.02) return [e];
    const cuts: number[] = [];
    const [x1, y0, y1, z0, z1] = [Math.max(e.a[0], e.b[0]) + 0.003, Math.min(e.a[1], e.b[1]) - 0.003, Math.max(e.a[1], e.b[1]) + 0.003, Math.min(e.a[2], e.b[2]) - 0.003, Math.max(e.a[2], e.b[2]) + 0.003];
    for (let i = from(Math.min(e.a[0], e.b[0]) - 0.003); i < ends.length && ends[i][0] <= x1; i++) {
      const p = ends[i];
      if (p[1] < y0 || p[1] > y1 || p[2] < z0 || p[2] > z1) continue;
      const t = ((p[0] - e.a[0]) * (e.b[0] - e.a[0]) + (p[1] - e.a[1]) * (e.b[1] - e.a[1]) + (p[2] - e.a[2]) * (e.b[2] - e.a[2])) / (l * l);
      if (t * l > 0.008 && (1 - t) * l > 0.008 && dist3(lerp(e.a, e.b, t), p) < 0.003) cuts.push(t);
    }
    if (!cuts.length) return [e];
    const all = [0, ...cuts.sort((p, q) => p - q).filter((t, i, k) => !i || (t - k[i - 1]) * l > 0.008), 1];
    return all.slice(1).map((t, i) => ({ ...e, id: i ? `${e.id}~t${i}` : e.id, a: i ? lerp(e.a, e.b, all[i]) : e.a, b: t === 1 ? e.b : lerp(e.a, e.b, t) }));
  });
}

export function buildPipes(input: readonly PipeEdge[], o: PipeOptions): BimElement[] {
  const out: BimElement[] = [];
  const nodes: V3[] = [];
  const index = new Map<string, number>();
  const node = (p: V3): number => {
    const key = (q: V3): string => q.map((v) => Math.round(v * 250)).join(',');
    for (const dx of [0, -1, 1]) for (const dy of [0, -1, 1]) for (const dz of [0, -1, 1]) {
      const i = index.get(key([p[0] + dx * 0.004, p[1] + dy * 0.004, p[2] + dz * 0.004]));
      if (i !== undefined && dist3(nodes[i], p) < 0.004) return i;
    }
    index.set(key(p), nodes.length);
    return nodes.push(p) - 1;
  };
  type E = PipeEdge & { n: [number, number]; cut: [number, number]; len: number };
  const edges: E[] = [];
  for (const e of withTees(input.flatMap((q) => stepped(q, o.prefix)))) {
    const n: [number, number] = [node(e.a), node(e.b)];
    if (n[0] === n[1]) continue;
    const [a, b] = [nodes[n[0]], nodes[n[1]]];
    edges.push({ ...e, a, b, n, cut: [0, 0], len: dist3(a, b) });
  }
  const at = new Map<number, { e: E; end: 0 | 1; d: V3 }[]>();
  for (const e of edges) for (const end of [0, 1] as const) {
    const list = at.get(e.n[end]) ?? [];
    list.push({ e, end, d: end ? unit(e.b, e.a) : unit(e.a, e.b) });
    at.set(e.n[end], list);
  }
  const ref = PIPE_STANDARD[o.material];
  const put = (id: string, cat: BimElement['cat'], family: string, type: string, parts: Part[], props?: BimElement['props'], r = ref): void => {
    out.push({ id: `${o.prefix}${id}`, disc: o.disc, system: o.system, cat, family, type, levelId: o.levelId, parts, ref: r, nets: o.nets, ...(o.ins ? { ins: o.ins } : {}), ...(props ? { props } : {}) });
  };
  const M = NAMES[o.material];
  for (const [i, ends] of at) {
    if (ends.length < 2) continue;
    const p = nodes[i];
    const big = ends.reduce((m, q) => (q.e.od > m.e.od ? q : m));
    const c = elbowCentreToEnd(o.material, big.e.nominalIn, big.e.od);
    const cut = (q: (typeof ends)[number], t: number): number => (q.e.cut[q.end] = Math.min(t, q.e.len * 0.45));
    const name = ends.map((q) => q.e.id).sort()[0] + `-n${i}`;
    const socket = (r: number): number => r * (o.material === 'steel' ? 1.12 : 1.2);
    if (ends.length === 2) {
      const [q, w] = ends;
      const cos = dot(q.d, w.d);
      if (cos < -0.996) {
        if (Math.abs(q.e.od - w.e.od) > 0.002) {
          const [l, s] = q.e.od > w.e.od ? [q, w] : [w, q];
          const t = l.e.od * 0.6;
          const [x, y] = [cut(l, t), cut(s, t)];
          put(name, 'pipe-fitting', `${M} concentric reducer`, `${l.e.label} x ${s.e.label}`, [rod(go(p, l.d, x), go(p, s.d, y), l.e.od / 2, s.e.od / 2)]);
        } else put(name, 'pipe-fitting', `${M} coupling`, q.e.label, [rod(go(p, q.d, Math.min(0.03, q.e.len / 4)), go(p, w.d, Math.min(0.03, w.e.len / 4)), socket(q.e.od / 2))]);
        continue;
      }
      const turn = Math.PI - Math.acos(Math.max(-1, Math.min(1, cos)));
      const t = Math.min(c * Math.tan(Math.min(turn, 2.9) / 2), q.e.len * 0.45, w.e.len * 0.45);
      cut(q, t);
      cut(w, t);
      const [a, b] = [go(p, q.d, t), go(p, w.d, t)];
      // the bend: a curve that is tangent to both pipes
      const steps = 6;
      const curve = Array.from({ length: steps + 1 }, (_, k) => lerp(lerp(a, p, k / steps), lerp(p, b, k / steps), k / steps));
      const r = big.e.od / 2;
      const parts = curve.slice(1).map((v, k) => rod(curve[k], v, r));
      const s = Math.min(t * 0.3, r);
      parts.push(rod(a, go(a, q.d, -s), socket(r)), rod(b, go(b, w.d, -s), socket(r)));
      const deg = Math.round((turn * 180) / Math.PI);
      put(name, 'pipe-fitting', `${M} elbow ${deg > 80 ? '90' : deg > 35 ? '45' : deg} deg`, big.e.label, parts, { 'Centre to end mm': mm(t), 'Angle deg': deg });
      continue;
    }
    const parts = ends.map((q) => rod(p, go(p, q.d, cut(q, c * 0.9)), socket(q.e.od / 2)));
    put(name, 'pipe-fitting', `${M} ${ends.length === 3 ? 'tee' : ends.length === 4 ? 'cross' : 'manifold'}`, [...new Set(ends.map((q) => q.e.label))].join(' x '), parts, { 'Centre to end mm': mm(c * 0.9) });
  }
  for (const e of edges) {
    const d = unit(e.a, e.b);
    const [a, b] = [go(e.a, d, e.cut[0]), go(e.b, d, -e.cut[1])];
    const len = dist3(a, b);
    if (len > 0.005) {
      const slope = Math.hypot(d[0], d[1]) > 0.2 ? Math.abs(d[2] / Math.hypot(d[0], d[1])) * 100 : 0;
      put(e.id, 'pipe', `${M} pipe`, e.label, [rod(a, b, e.od / 2)], { 'Length m': Math.round(len * 1000) / 1000, 'Outside diameter mm': Math.round(e.od * 10000) / 10, ...(slope > 0.05 ? { 'Slope %': Math.round(slope * 100) / 100 } : {}), 'Cut start m': Math.round(e.cut[0] * 1000) / 1000, 'Cut end m': Math.round(e.cut[1] * 1000) / 1000, ...e.props });
    }
    if (o.soffit === undefined || Math.abs(d[2]) > 0.2 || len < 0.9) continue;
    const h = hangerSpacing(o.material, e.nominalIn);
    const n = Math.max(1, Math.ceil(len / h.m));
    for (let k = 0; k < n; k++) {
      const q = lerp(a, b, (k + 0.5) / n);
      if (o.soffit - q[2] < e.od || o.soffit - q[2] > 3) continue;
      const r = e.od / 2 + (o.ins ?? 0);
      put(`${e.id}-h${k}`, 'support', 'Clevis hanger with threaded rod', `${e.label}, M10`, [rod(go(q, d, -0.015), go(q, d, 0.015), r + 0.004), rod([q[0], q[1], q[2] + r], [q[0], q[1], o.soffit], 0.005)], { 'Spacing m': Math.round((len / n) * 100) / 100 }, h.ref);
    }
  }
  return out;
}
