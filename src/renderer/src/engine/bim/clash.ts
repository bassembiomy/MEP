/** Clash test: exact distances between the solids of different systems, grouped to the places a coordinator has to solve. */
import type { ClashStatus } from './bimLevels';
import { type HiddenLineView, hiddenLineView, project, viewFrom } from './mesh';
import { type BimElement, type BimModel, type Part, type SystemId, type V2, type V3, SYSTEMS, boundsOf, boxOfElement, lerp } from './bimTypes';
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
/** Solids of an element without its insulation, or with a cover of the given thickness. */
export const bareSolids = (e: BimElement, ins = 0): Solid[] => solids({ ...e, ins });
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
/** Services may stand close to these. */
const NEAR_OK = new Set(['fixture', 'column', 'air-terminal', 'sprinkler']);
const share = (a: BimElement, b: BimElement): boolean => a.nets.some((n) => b.nets.includes(n));

/** Two pipes of one service that start at the same point: a joint. */
const meet = (a: BimElement, b: BimElement): boolean => {
  const [p, q] = [a.parts[0], b.parts[0]];
  return a.cat === 'pipe' && b.cat === 'pipe' && p.k === 'rod' && q.k === 'rod' && [p.a, p.b].some((u) => [q.a, q.b].some((v) => Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]) < 0.02));
};

const CELL = 1.5;
/** Solids of an element. Elements are not changed after they are made, so the solids are worked out once. */
const known = new WeakMap<readonly Part[], { ins: number; items: Item[] }>();
function itemsOf(e: BimElement): Item[] {
  const ins = e.ins ?? 0;
  const old = known.get(e.parts);
  if (old && old.ins === ins && old.items.every((it) => it.e === e)) return old.items;
  const items = old && old.ins === ins ? old.items.map((it) => ({ ...it, e })) : solids(e).map((s) => ({ e, s, b: boxOfSolid(s) }));
  known.set(e.parts, { ins, items });
  return items;
}

/** The solids that were added so far, by place. `add` tests a new element against them. */
class ClashGrid {
  readonly items: Item[] = [];
  readonly best = new Map<string, Clash>();
  private readonly cells = new Map<number, number[]>();
  /** Last search that met an item, so that one in several cells is tested once. */
  private readonly met: number[] = [];
  private search = 0;
  constructor(private readonly clearance: number, private readonly tolerance: number) {}

  /** `keep`: the element stays and later ones are tested against it. `test`: false only stores it. */
  add(e: BimElement, keep = true, test = true): void {
    if (SKIP.has(e.cat)) return;
    const g = this.clearance;
    for (const it of itemsOf(e)) {
      const b = it.b;
      const mark = ++this.search;
      const near: number[] = [];
      const i = this.items.length;
      const [x0, x1, y0, y1, z0, z1] = [Math.floor((b[0] - g) / CELL), Math.floor((b[3] + g) / CELL), Math.floor((b[1] - g) / CELL), Math.floor((b[4] + g) / CELL), Math.floor((b[2] - g) / CELL), Math.floor((b[5] + g) / CELL)];
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
        // one number for each cell, up to 98 km from the origin
        const key = ((x + 65536) * 131072 + (y + 65536)) * 65536 + (z + 32768);
        const list = this.cells.get(key);
        if (list) {
          if (test) for (const j of list) if (this.met[j] !== mark) { this.met[j] = mark; near.push(j); }
          if (keep) list.push(i);
        } else if (keep) this.cells.set(key, [i]);
      }
      for (const j of near) {
        const q = this.items[j];
        const c = q.b;
        if (b[0] - g > c[3] || c[0] - g > b[3] || b[1] - g > c[4] || c[1] - g > b[4] || b[2] - g > c[5] || c[2] - g > b[5]) continue;
        if (q.e === e || share(q.e, e) || (q.e.system === e.system && meet(q.e, e))) continue;
        this.pair(it, q);
      }
      if (keep) { this.items.push(it); this.met.push(0); }
    }
  }

  private pair(it: Item, q: Item): void {
    const g = this.clearance;
    const { gap, at } = gapOf(it.s, q.s);
    const fixture = NEAR_OK.has(it.e.cat) || NEAR_OK.has(q.e.cat);
    const kind: ClashKind | null = gap < -this.tolerance ? 'hard' : gap < g - 0.002 && !fixture && gap >= 0 ? 'clearance' : null;
    if (!kind) return;
    const [a, b] = it.e.id < q.e.id ? [it.e, q.e] : [q.e, it.e];
    const key = `${a.id}|${b.id}`;
    const depth = kind === 'hard' ? -gap : g - gap;
    const old = this.best.get(key);
    if (!old || (old.kind !== 'hard' && kind === 'hard') || (old.kind === kind && depth > old.depth)) this.best.set(key, { a, b, kind, depth, at });
  }
}

/** Parts that are in place already, to test new parts against them again and again while a route is looked for. */
export class PlacedParts {
  private readonly grid: ClashGrid;
  constructor(parts: readonly BimElement[], private readonly clearance: number) {
    this.grid = new ClashGrid(clearance, 0.01);
    for (const e of parts) this.grid.add(e, true, false);
  }
  add(parts: readonly BimElement[]): void { for (const e of parts) this.grid.add(e, true, false); }
  /** Number of pairs that clash with a part of `set`; `own`: pairs within the set count too. `limit`: stop there, the set is no better. */
  count(set: readonly BimElement[], own: boolean, limit = Infinity): number {
    this.grid.best.clear();
    for (const e of set) { this.grid.add(e, false); if (this.grid.best.size >= limit) return limit; }
    if (own) {
      const inner = new ClashGrid(this.clearance, 0.01);
      for (const e of set) inner.add(e);
      for (const [k, c] of inner.best) this.grid.best.set(k, c);
    }
    return this.grid.best.size;
  }
}

export function findClashes(m: BimModel, o: ClashOptions): Clash[] {
  const tol = o.tolerance ?? 0.01;
  const grid = new ClashGrid(o.clearance, tol);
  for (const e of m.elements) grid.add(e);
  const { items, best } = grid;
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
  SLAB: 0, COLUMN: 0, WALL: 0, DRAINAGE: 1, 'GARAGE-DRAIN': 1, STORM: 1, CONDENSATE: 1, SANITARY: 1, 'HVAC-EQUIPMENT': 2, SUPPLY: 3, RETURN: 4, 'FIRE-PUMP': 4, 'CHILLED-WATER': 5, STANDPIPE: 5, SPRINKLER: 6, AGENT: 6, 'HOT-WATER': 7, 'COLD-WATER': 7, REFRIGERANT: 8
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
  const near = m.elements.filter((e) => e === c.a || e === c.b || (e.cat !== 'slab' && e.cat !== 'wall' && e.cat !== 'support' && ((b) => [0, 1, 2].every((k) => b[k] < c.at[k] + R && b[k + 3] > c.at[k] - R))(boxOfElement(e))));
  const make = (az: number): HiddenLineView => {
    const w = viewFrom(az, 30);
    const p = project(w, c.at);
    const h = width * ratio;
    return hiddenLineView(near, w, { pixels: 420, box: [p[0] - width / 2, p[1] - h / 2, p[0] + width / 2, p[1] + h / 2] });
  };
  const len = (v: HiddenLineView, e: BimElement): number => v.lines.filter((l) => l.e === e).reduce((a, l) => a + Math.hypot(l.pts[1][0] - l.pts[0][0], l.pts[1][1] - l.pts[0][1]), 0);
  return [35, 125, 215, 305].map(make).map((v) => ({ v, s: Math.min(len(v, c.a), len(v, c.b)) })).reduce((a, q) => (q.s > a.s * 1.15 ? q : a)).v;
}
