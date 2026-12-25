/** Clash test: exact distances between the solids of different systems, grouped to the places a coordinator has to solve. */
import type { ClashStatus } from './bimLevels';
import { type HiddenLineView, hiddenLineView, project, viewFrom } from './mesh';
import { type BimElement, type BimModel, type Part, type SystemId, type V2, type V3, SYSTEMS, boundsOf, lerp } from './bimTypes';
import { convexPieces, inside, overlap2, polyDist } from './geom2';

export type ClashKind = 'hard' | 'clearance' | 'access';
export interface Clash { a: BimElement; b: BimElement; kind: ClashKind; /** Overlap, or missing clearance, m. */ depth: number; at: V3 }
export interface ClashGroup {
  key: string;
  tag: string;
  kind: ClashKind;
  levelId: string;
  room: string;
  at: V3;
  a: BimElement;
  b: BimElement;
  count: number;
  depth: number;
  status: ClashStatus;
  note: string;
  advice: string;
}
export interface ClashOptions { /** Free gap between insulated faces, m. */ clearance: number; /** Overlaps smaller than this are tolerance, m. */ tolerance?: number }

type Solid = { k: 'p'; pts: V2[]; z0: number; z1: number } | { k: 'r'; a: V3; b: V3; r: number };
interface Item { e: BimElement; s: Solid; b: [number, number, number, number, number, number] }

function solids(e: BimElement): Solid[] {
  const g = e.ins ?? 0;
  return e.parts.flatMap((p: Part): Solid[] => {
    if (p.k === 'rod') return [{ k: 'r', a: p.a, b: p.b, r: Math.max(p.r, p.r2 ?? 0) + g }];
    return convexPieces(p.pts).map((pts) => ({ k: 'p', pts, z0: Math.min(p.z0, ...(p.zb ?? [])) - g, z1: Math.max(p.z1, ...(p.zt ?? [])) + g }));
  });
}
const boxOfSolid = (s: Solid): Item['b'] => boundsOf([s.k === 'p' ? { k: 'prism', pts: s.pts, z0: s.z0, z1: s.z1 } : { k: 'rod', a: s.a, b: s.b, r: s.r }]);

function rods(p: V3, q: V3, a: V3, b: V3): { d: number; at: V3 } {
  const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const w = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const dot = (m: number[], n: number[]): number => m[0] * n[0] + m[1] * n[1] + m[2] * n[2];
  const [A, B, C, D, E] = [dot(u, u), dot(u, v), dot(v, v), dot(u, w), dot(v, w)];
  const cl = (t: number): number => Math.min(1, Math.max(0, t));
  const den = A * C - B * B;
  let s = den > 1e-12 ? cl((B * E - C * D) / den) : 0;
  let t = C > 1e-12 ? cl((B * s + E) / C) : 0;
  s = A > 1e-12 ? cl((B * t - D) / A) : 0;
  t = C > 1e-12 ? cl((B * s + E) / C) : 0;
  const [x, y] = [lerp(p, q, s), lerp(a, b, t)];
  return { d: Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]), at: lerp(x, y, 0.5) };
}
/** Free distance between two solids, m; negative = overlap. */
export function gapOf(s: Solid, t: Solid): { gap: number; at: V3 } {
  if (s.k === 'r' && t.k === 'r') { const m = rods(s.a, s.b, t.a, t.b); return { gap: m.d - s.r - t.r, at: m.at }; }
  if (s.k === 'p' && t.k === 'p') {
    const dz = Math.min(s.z1 - t.z0, t.z1 - s.z0);
    const o = overlap2(s.pts, t.pts);
    const all = [...s.pts.filter((q) => inside(q, t.pts)), ...t.pts.filter((q) => inside(q, s.pts))];
    const [bs, bt] = [boxOfSolid(s), boxOfSolid(t)];
    const mid = (i: number): number => (Math.max(bs[i], bt[i]) + Math.min(bs[i + 3], bt[i + 3])) / 2;
    const at: V3 = all.length ? [all.reduce((m, q) => m + q[0], 0) / all.length, all.reduce((m, q) => m + q[1], 0) / all.length, mid(2)] : [mid(0), mid(1), mid(2)];
    if (dz > 0 && o > 0) return { gap: -Math.min(dz, o), at };
    return { gap: Math.hypot(Math.min(0, dz), Math.min(0, o)), at };
  }
  const [p, r] = (s.k === 'p' ? [s, t] : [t, s]) as [Extract<Solid, { k: 'p' }>, Extract<Solid, { k: 'r' }>];
  // the distance to a convex body along a line has one minimum
  const f = (u: number): number => { const q = lerp(r.a, r.b, u); return Math.hypot(polyDist([q[0], q[1]], p.pts), Math.max(0, p.z0 - q[2], q[2] - p.z1)); };
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 40; i++) { const [m, n] = [lo + (hi - lo) / 3, hi - (hi - lo) / 3]; if (f(m) <= f(n)) hi = n; else lo = m; }
  const u = (lo + hi) / 2;
  const d = f(u);
  const q = lerp(r.a, r.b, u);
  // axis inside the body: the way out is at least the radius plus the way to the nearest horizontal face
  const deep = d < 1e-6 ? Math.min(q[2] - p.z0, p.z1 - q[2]) : 0;
  return { gap: d - r.r - Math.max(0, deep), at: q };
}

const SKIP = new Set(['support', 'wall', 'slab']);
const share = (a: BimElement, b: BimElement): boolean => a.nets.some((n) => b.nets.includes(n));

export function findClashes(m: BimModel, o: ClashOptions): Clash[] {
  const tol = o.tolerance ?? 0.01;
  const items: Item[] = [];
  for (const e of m.elements) if (!SKIP.has(e.cat)) for (const s of solids(e)) items.push({ e, s, b: boxOfSolid(s) });
  const cell = 1.5;
  const grid = new Map<string, number[]>();
  const best = new Map<string, Clash>();
  const g = o.clearance;
  items.forEach((it, i) => {
    const near = new Set<number>();
    const r = [0, 1, 2].map((k) => [Math.floor((it.b[k] - g) / cell), Math.floor((it.b[k + 3] + g) / cell)]);
    for (let x = r[0][0]; x <= r[0][1]; x++) for (let y = r[1][0]; y <= r[1][1]; y++) for (let z = r[2][0]; z <= r[2][1]; z++) {
      const key = `${x},${y},${z}`;
      const list = grid.get(key);
      if (list) { for (const j of list) near.add(j); list.push(i); } else grid.set(key, [i]);
    }
    for (const j of near) {
      const q = items[j];
      if (q.e === it.e || share(q.e, it.e)) continue;
      if ([0, 1, 2].some((k) => it.b[k] - g > q.b[k + 3] || q.b[k] - g > it.b[k + 3])) continue;
      const { gap, at } = gapOf(it.s, q.s);
      const fixture = [it.e, q.e].some((e) => e.cat === 'fixture' || e.cat === 'column' || e.cat === 'air-terminal' || e.cat === 'sprinkler');
      const kind: ClashKind | null = gap < -tol ? 'hard' : gap < g - 0.002 && !fixture && gap >= 0 ? 'clearance' : null;
      if (!kind) continue;
      const [a, b] = it.e.id < q.e.id ? [it.e, q.e] : [q.e, it.e];
      const key = `${a.id}|${b.id}`;
      const depth = kind === 'hard' ? -gap : g - gap;
      const old = best.get(key);
      if (!old || (old.kind !== 'hard' && kind === 'hard') || (old.kind === kind && depth > old.depth)) best.set(key, { a, b, kind, depth, at });
    }
  });
  // horizontal services inside a slab
  const slabs = m.elements.filter((e) => e.cat === 'slab').map((e) => ({ e, b: boundsOf(e.parts) }));
  for (const it of items) {
    if (it.e.disc === 'BUILDING' || ['fixture', 'drain', 'chamber', 'tank', 'pump', 'equipment', 'unit', 'outdoor-unit', 'pipe-fitting', 'sprinkler'].includes(it.e.cat)) continue;
    if (it.s.k === 'r' && Math.abs(it.s.a[2] - it.s.b[2]) > 0.5 * Math.hypot(it.s.a[0] - it.s.b[0], it.s.a[1] - it.s.b[1])) continue;
    if (it.e.family.startsWith('Vertical')) continue;
    for (const { e, b } of slabs) {
      const d = Math.min(it.b[5] - b[2], b[5] - it.b[2]);
      if (d < tol * 2 || it.b[0] > b[3] || it.b[3] < b[0] || it.b[1] > b[4] || it.b[4] < b[1]) continue;
      const key = `${it.e.id}|${e.id}`;
      if (!best.has(key)) best.set(key, { a: it.e, b: e, kind: 'hard', depth: d, at: [(it.b[0] + it.b[3]) / 2, (it.b[1] + it.b[4]) / 2, (b[2] + b[5]) / 2] });
    }
  }
  // the space under a hung unit is its way out
  const units = m.elements.filter((e) => e.cat === 'unit' && e.props?.['Hanging access']);
  for (const u of units) {
    const p = u.parts[0];
    const z = m.zones.find((q) => q.levelId === u.levelId);
    if (p.k !== 'prism' || !z) continue;
    const s: Solid = { k: 'p', pts: p.pts, z0: (z.ceiling ?? p.z0 - 0.5) + 0.02, z1: p.z0 - 0.02 };
    if (s.z1 - s.z0 < 0.03) continue;
    const b = boxOfSolid(s);
    for (const it of items) {
      if (it.e === u || share(it.e, u) || [0, 1, 2].some((k) => it.b[k] > b[k + 3] || it.b[k + 3] < b[k])) continue;
      const { gap, at } = gapOf(s, it.s);
      const key = `${u.id}|${it.e.id}`;
      if (gap < -tol && !best.has(key) && !best.has(`${it.e.id}|${u.id}`)) best.set(key, { a: u, b: it.e, kind: 'access', depth: -gap, at });
    }
  }
  return [...best.values()];
}

/** Who gives way: gravity pipes and large ducts stay, small pressure pipes move. */
const RANK: Record<SystemId, number> = {
  SLAB: 0, COLUMN: 0, WALL: 0, DRAINAGE: 1, 'GARAGE-DRAIN': 1, STORM: 1, CONDENSATE: 1, SANITARY: 1, 'HVAC-EQUIPMENT': 2, SUPPLY: 3, RETURN: 4, 'FIRE-PUMP': 4, STANDPIPE: 5, SPRINKLER: 6, AGENT: 6, 'HOT-WATER': 7, 'COLD-WATER': 7, REFRIGERANT: 8
};
const label = (e: BimElement): string => `${SYSTEMS[e.system].name.toLowerCase()} ${e.cat.replace('-', ' ')} ${e.type}`;

function adviceFor(c: Clash, clearance: number): string {
  if (c.kind === 'access') return `Move the ${label(c.b)} out of the space below the unit, so that the unit can be taken down (IMC 306.1).`;
  const [stay, move] = RANK[c.a.system] <= RANK[c.b.system] ? [c.a, c.b] : [c.b, c.a];
  const need = Math.ceil(((c.kind === 'hard' ? c.depth + clearance : c.depth) * 1000) / 10) * 10;
  if (stay.cat === 'column') return `Shift the ${label(move)} ${need} mm beside the column.`;
  if (stay.cat === 'slab') return `Lower the ${label(move)} ${need} mm, clear of the slab.`;
  if (move.cat === 'sprinkler' || move.cat === 'air-terminal' || stay.cat === 'air-terminal') return `Shift the ${label(move.cat === 'air-terminal' || move.cat === 'sprinkler' ? move : stay)} ${need} mm on the ceiling plan and check its spacing again.`;
  const a = boundsOf(stay.parts, stay.ins);
  const b = boundsOf(move.parts, move.ins);
  const vertical = b[5] - b[2] > 3 * Math.max(b[3] - b[0], b[4] - b[1]) || a[5] - a[2] > 3 * Math.max(a[3] - a[0], a[4] - a[1]);
  if (vertical) return `Shift the ${label(move)} ${need} mm on the plan, clear of the ${label(stay)}.`;
  const down = Math.max(0, b[5] - a[2]) + clearance;
  const up = Math.max(0, a[5] - b[2]) + clearance;
  const [dir, d] = down <= up ? ['Lower', down] : ['Raise', up];
  return `${dir} the ${label(move)} ${Math.ceil((d * 1000) / 10) * 10} mm at the crossing (two offsets), or change the height of its layer. The ${label(stay)} stays.`;
}

const MERGE = 1.5;
/** Clashes of the same two networks at one place are one item for the report. */
export function groupClashes(m: BimModel, clashes: readonly Clash[], review: Record<string, { status: ClashStatus; note?: string }>, clearance: number): ClashGroup[] {
  const sets = new Map<string, Clash[][]>();
  for (const c of clashes) {
    const pair = `${[c.a.nets[0] + c.a.system, c.b.nets[0] + c.b.system].sort().join('~')}|${c.kind}`;
    const list = sets.get(pair) ?? sets.set(pair, []).get(pair)!;
    const hits = list.filter((g) => g.some((q) => Math.hypot(q.at[0] - c.at[0], q.at[1] - c.at[1], q.at[2] - c.at[2]) < MERGE));
    if (hits.length) { hits[0].push(c); for (const h of hits.slice(1)) { hits[0].push(...h); list.splice(list.indexOf(h), 1); } } else list.push([c]);
  }
  const order = new Map(m.levels.map((l, i) => [l.id, i]));
  const levelAt = (z: number): string => ([...m.levels].reverse().find((l) => l.elev <= z + 0.01) ?? m.levels[0]).id;
  const rank = { hard: 0, access: 1, clearance: 2 };
  const out = [...sets.values()].flat().map((g): ClashGroup => {
    const top = g.reduce((a, c) => (c.depth > a.depth ? c : a));
    const key = g.map((c) => `${c.a.id}|${c.b.id}`).sort()[0];
    const levelId = levelAt(top.at[2]);
    const r = review[key];
    return { key, tag: '', kind: top.kind, levelId, room: m.rooms.find((q) => q.levelId === levelId && inside([top.at[0], top.at[1]], q.pts))?.name ?? '', at: top.at, a: top.a, b: top.b, count: g.length, depth: top.depth, status: r?.status ?? 'new', note: r?.note ?? '', advice: adviceFor(top, clearance) };
  });
  out.sort((p, q) => rank[p.kind] - rank[q.kind] || order.get(p.levelId)! - order.get(q.levelId)! || q.depth - p.depth || p.key.localeCompare(q.key));
  out.forEach((g, i) => (g.tag = `CL-${String(i + 1).padStart(3, '0')}`));
  return out;
}

/** 3D picture of the place of a clash, 2.4 m wide, from the side where most of it can be seen. */
export function clashView(m: BimModel, c: ClashGroup, width = 2.4, ratio = 94 / 129): HiddenLineView {
  const R = width * 0.75;
  const near = m.elements.filter((e) => e === c.a || e === c.b || (e.cat !== 'slab' && e.cat !== 'wall' && e.cat !== 'support' && ((b) => [0, 1, 2].every((k) => b[k] < c.at[k] + R && b[k + 3] > c.at[k] - R))(boundsOf(e.parts))));
  const make = (az: number): HiddenLineView => {
    const w = viewFrom(az, 30);
    const p = project(w, c.at);
    const h = width * ratio;
    return hiddenLineView(near, w, { pixels: 420, box: [p[0] - width / 2, p[1] - h / 2, p[0] + width / 2, p[1] + h / 2] });
  };
  const len = (v: HiddenLineView, e: BimElement): number => v.lines.filter((l) => l.e === e).reduce((a, l) => a + Math.hypot(l.pts[1][0] - l.pts[0][0], l.pts[1][1] - l.pts[0][1]), 0);
  return [35, 125, 215, 305].map(make).map((v) => ({ v, s: Math.min(len(v, c.a), len(v, c.b)) })).reduce((a, q) => (q.s > a.s * 1.15 ? q : a)).v;
}
