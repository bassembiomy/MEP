/**
 * Tank rooms: the tank in its material and the pump sets and heaters, arranged inside the outline that the user draws.
 * Plans, details, the 3D model and the canvas all read this one layout.
 */
import { FIXTURES } from './codes';
import { buildingBox } from './drainage';
import { pickWater } from './pipes';
import type { PlantBlock, PlantChoice, PlantKind, PlantLayout, PlumbingProject, Point, PumpSet, Storey, Tank, TankMaterial, WaterDesign } from './plTypes';

interface Family { name: string; short: string; module: number; wall: number; base: number; freeboard: number; clear: number; maxHeight: number; note: string }
/** Module, wall, plinth, freeboard, service space around the tank and greatest height, m. Catalogue sizes differ: confirm with the submittal. */
export const TANK_FAMILIES: Record<TankMaterial, Family> = {
  'reinforced-concrete': { name: 'Reinforced concrete', short: 'RC', module: 0.25, wall: 0.2, base: 0, freeboard: 0.4, clear: 0, maxHeight: 4, note: 'Lining approved for drinking water' },
  'grp-sectional': { name: 'GRP sectional panels', short: 'GRP', module: 0.5, wall: 0.05, base: 0.3, freeboard: 0.3, clear: 0.6, maxHeight: 4, note: 'BS EN 13280, panels of 1 m and 0.5 m on plinths' },
  'steel-bolted': { name: 'Pressed steel, bolted', short: 'STEEL', module: 1.22, wall: 0.05, base: 0.3, freeboard: 0.3, clear: 0.6, maxHeight: 4.88, note: 'BS 1564, panels of 1.22 m, coating approved for drinking water' },
  stainless: { name: 'Stainless steel panels', short: 'SS', module: 0.5, wall: 0.05, base: 0.3, freeboard: 0.3, clear: 0.6, maxHeight: 4, note: 'AISI 316 panels on plinths' },
  polyethylene: { name: 'Polyethylene, round', short: 'PE', module: 0, wall: 0.02, base: 0.1, freeboard: 0.2, clear: 0.5, maxHeight: 2.5, note: 'Drinking water grade, protected from the sun' }
};
export const TANK_MATERIALS = Object.keys(TANK_FAMILIES) as TankMaterial[];
/** Working space in front of pumps and heaters, and between bodies, m. */
const AISLE = 0.8;
const GAP = 0.1;
/** Free height above the cover, m. */
export const COVER_SPACE = 0.5;
const ROOF_SLAB = 0.2;
const PITCH = 0.7;

const up = (v: number, step: number): number => Math.ceil(v / step - 1e-9) * step;
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

export function choiceOf(p: PlumbingProject, k: PlantKind): PlantChoice {
  const c = p.site.plant?.[k];
  const outline = c?.outline && c.outline.length >= 6 && c.outline.every(Number.isFinite) ? c.outline : null;
  return { levelId: null, tank: null, rot: null, depth: null, buried: false, ...c, outline, material: c?.material && c.material in TANK_FAMILIES ? c.material : 'reinforced-concrete' };
}
/** The level that holds the plant. */
export const plantLevel = (p: PlumbingProject, k: PlantKind): PlumbingProject['levels'][number] =>
  k === 'roof' ? p.levels[p.levels.length - 1] : p.levels.find((l) => l.id === choiceOf(p, 'ground').levelId && l.count === 1) ?? p.levels[0];
export const roomPoints = (c: { outline: number[] | null }): Point[] => (c.outline ?? []).flatMap((v, i, a) => (i % 2 ? [] : [{ x: v, y: a[i + 1] }]));
export function centroid(pts: readonly Point[]): Point {
  let [a, x, y] = [0, 0, 0];
  pts.forEach((q, i) => { const n = pts[(i + 1) % pts.length]; const c = q.x * n.y - n.x * q.y; a += c; x += (q.x + n.x) * c; y += (q.y + n.y) * c; });
  return Math.abs(a) < 1e-9 ? pts[0] : { x: x / (3 * a), y: y / (3 * a) };
}
export const areaOfRoom = (pts: readonly Point[]): number => Math.abs(pts.reduce((a, q, i) => { const n = pts[(i + 1) % pts.length]; return a + q.x * n.y - n.x * q.y; }, 0)) / 2;

/** Water depth that the room height allows, m. */
export function maxDepth(p: PlumbingProject, k: PlantKind, material: TankMaterial, buried: boolean): number {
  const f = TANK_FAMILIES[material];
  if (k === 'roof' || buried) return f.maxHeight - f.freeboard;
  const ftf = plantLevel(p, k).floorToFloor;
  return Math.min(f.maxHeight, ftf - 0.5 - COVER_SPACE - f.base - (material === 'reinforced-concrete' ? ROOF_SLAB : 0)) - f.freeboard;
}

type Size = Pick<Tank, 'length' | 'width' | 'depth' | 'compartments' | 'material' | 'height' | 'wall' | 'base' | 'round'>;
/** Sizes of the material that hold the volume, the preferred one first. */
export function tankSizes(material: TankMaterial, volumeM3: number, prefer: number, limit: number, fixed: number | null): Size[] {
  const f = TANK_FAMILIES[material];
  const comp = volumeM3 > 10 ? 2 : 1;
  const top = Math.max(0.5, limit);
  if (material === 'polyethylene') {
    const depth = r3(Math.min(fixed ?? 1.8, top));
    const out: Size[] = [];
    for (let n = comp; n <= 24; n++) {
      const d = up(Math.sqrt((4 * volumeM3) / n / (Math.PI * depth)), 0.05);
      if (d > 2.4 && n < 24) continue;
      for (const rows of [1, 2]) {
        const cols = n / rows;
        if (!Number.isInteger(cols) || (rows === 2 && n < 4)) continue;
        out.push({ length: r3(cols * (d + 0.2) - 0.2), width: r3(rows * (d + 0.2) - 0.2), depth, compartments: n, material, height: r3(depth + f.freeboard), wall: f.wall, base: f.base, round: n });
      }
      if (out.length > 7) break;
    }
    return out;
  }
  const step = material === 'steel-bolted' ? 1.22 : 0.5;
  // panels give whole heights; concrete may have any
  const depths: number[] = [];
  if (material === 'reinforced-concrete') depths.push(...(fixed ? [Math.min(fixed, top)] : [prefer, 2, 2.5, 3, 1.5, 3.5, 1, 0.75].map((d) => Math.min(d, top))));
  else {
    const hs = Array.from({ length: 10 }, (_, i) => (i + 1) * step).filter((h) => h >= 1 && h - f.freeboard <= top + 1e-9);
    const want = (fixed ?? prefer) + f.freeboard;
    depths.push(...(hs.length ? hs : [step]).sort((a, b) => Math.abs(a - want) - Math.abs(b - want)).slice(0, fixed ? 1 : 8).map((h) => r3(h - f.freeboard)));
  }
  const out: Size[] = [];
  for (const depth of new Set(depths)) {
    const area = volumeM3 / depth;
    const start = Math.max(1, up(Math.sqrt(area / 1.5), f.module));
    const widths = [start];
    for (let i = 1; i < 60; i++) for (const w of [start + i * f.module, start - i * f.module]) if (w >= Math.max(1, f.module) - 1e-9 && w <= Math.sqrt(area) + f.module && w >= Math.sqrt(area / 6)) widths.push(w);
    for (const w of widths) out.push({ length: r3(Math.max(1, f.module, up(area / w, f.module))), width: r3(w), depth: r3(depth), compartments: comp, material, height: r3(depth + f.freeboard), wall: f.wall, base: f.base, round: 0 });
  }
  return out;
}

const vesselDia = (l: number): number => Math.max(0.35, r3(Math.sqrt((4 * l) / 1000 / (Math.PI * 1.4))));
interface Unit { tag: string; kind: 'pumps' | 'heater'; w: number; d: number; items: { u: number; v: number; dia: number; vessel?: boolean }[]; suction: [number, number]; out: [number, number] }
/** Pump sets and heaters that stand beside the tank, with their sizes. */
export function plantUnits(w: WaterDesign, k: PlantKind): Unit[] {
  const pumps = (s: PumpSet): Unit => {
    const n = s.duty + s.standby;
    const dia = s.vesselL > 0 ? vesselDia(s.vesselL) : 0;
    const row = 0.3 + n * PITCH;
    const width = r3(row + (dia ? dia + 0.3 : 0.2));
    const d = r3(Math.max(1.3, dia + 0.4 + (dia > 0.6 ? 0.05 : 0)));
    return { tag: s.tag, kind: 'pumps', w: width, d, items: [...Array.from({ length: n }, (_, i) => ({ u: 0.3 + PITCH / 2 + i * PITCH, v: 0.65, dia: 0.24 })), ...(dia ? [{ u: r3(row + 0.1 + dia / 2), v: r3(Math.max(0.65, 0.35 + dia / 2)), dia, vessel: true }] : [])], suction: [0.1, 0.15], out: [0.1, r3(d - 0.12)] };
  };
  const heater = (tag: string, litres: number): Unit => {
    const n = Math.max(1, Math.ceil(litres / 2000));
    const dia = r3(Math.sqrt((4 * litres) / n / 1000 / (Math.PI * 1.6)) + 0.16);
    return { tag, kind: 'heater', w: r3(n * (dia + 0.2) + 0.2), d: r3(dia + 0.5), items: Array.from({ length: n }, (_, i) => ({ u: r3(0.2 + dia / 2 + i * (dia + 0.2)), v: r3(0.25 + dia / 2), dia })), suction: [0.1, 0.12], out: [0.1, r3(dia + 0.38)] };
  };
  const mine = w.zones.filter((z) => (z.kind === 'booster') === (k === 'ground'));
  return [...(k === 'ground' && w.transfer ? [pumps(w.transfer)] : []), ...mine.flatMap((z) => (z.pumps ? [pumps(z.pumps)] : [])), ...mine.flatMap((z) => (z.heater ? [heater(z.heater.tag, z.heater.storageL)] : []))];
}

// ── geometry in the frame of the room ──
interface Rect { x0: number; y0: number; x1: number; y1: number }
const hits = (a: Rect, b: Rect, gap = 0): boolean => a.x0 < b.x1 + gap - 1e-6 && b.x0 < a.x1 + gap - 1e-6 && a.y0 < b.y1 + gap - 1e-6 && b.y0 < a.y1 + gap - 1e-6;
const grow = (r: Rect, d: number): Rect => ({ x0: r.x0 - d, y0: r.y0 - d, x1: r.x1 + d, y1: r.y1 + d });
export function insideRoom(q: Point, poly: readonly Point[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if (poly[i].y > q.y !== poly[j].y > q.y && q.x < ((poly[j].x - poly[i].x) * (q.y - poly[i].y)) / (poly[j].y - poly[i].y) + poly[i].x) c = !c;
  return c;
}
/** The rectangle lies in the outline; touching the walls is allowed. */
function rectIn(r0: Rect, poly: readonly Point[]): boolean {
  const r = grow(r0, -0.004);
  if (![[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]].every(([x, y]) => insideRoom({ x, y }, poly))) return false;
  return poly.every((a, i) => {
    const b = poly[(i + 1) % poly.length];
    // clip the wall by the rectangle
    let [t0, t1] = [0, 1];
    for (const [p, q] of [[a.x - b.x, a.x - r.x0], [b.x - a.x, r.x1 - a.x], [a.y - b.y, a.y - r.y0], [b.y - a.y, r.y1 - a.y]]) {
      if (Math.abs(p) < 1e-12) { if (q < 0) return true; } else if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
    }
    return t0 > t1;
  });
}
interface Put { unit: Unit; body: Rect; front: Rect; turn: 0 | 90 | 180 | 270 }
/** Local (u, v) of a unit in its body for each turn; the front looks to +y, -x, -y, +x. */
const local = (q: Put, u: number, v: number): Point => {
  const { body: b } = q;
  switch (q.turn) {
    case 0: return { x: b.x0 + u, y: b.y0 + v };
    case 90: return { x: b.x1 - v, y: b.y0 + u };
    case 180: return { x: b.x1 - u, y: b.y1 - v };
    default: return { x: b.x0 + v, y: b.y1 - u };
  }
};
function putAt(unit: Unit, turn: Put['turn'], x: number, y: number): Put {
  const [w, h] = turn % 180 ? [unit.d, unit.w] : [unit.w, unit.d];
  const body = { x0: x, y0: y, x1: x + w, y1: y + h };
  const front = turn === 0 ? { ...body, y0: body.y1, y1: body.y1 + AISLE } : turn === 180 ? { ...body, y1: body.y0, y0: body.y0 - AISLE } : turn === 90 ? { ...body, x1: body.x0, x0: body.x0 - AISLE } : { ...body, x0: body.x1, x1: body.x1 + AISLE };
  return { unit, turn, body, front };
}

function placeUnits(units: readonly Unit[], tank: Rect, clear: number, poly: readonly Point[], all: boolean, avoid: readonly Rect[] = []): (Put | null)[] | null {
  const done: Put[] = [];
  const out: (Put | null)[] = [];
  const keep = grow(tank, Math.max(clear, GAP));
  const [xs, ys] = [[...new Set(poly.map((q) => r3(q.x)))], [...new Set(poly.map((q) => r3(q.y)))]];
  for (const unit of units) {
    let best: Put | null = null;
    let cost = Infinity;
    for (const turn of [0, 180, 90, 270] as const) {
      const [w, h] = turn % 180 ? [unit.d, unit.w] : [unit.w, unit.d];
      const spots = (a: number[], lo: 'x0' | 'y0', hi: 'x1' | 'y1', s: number): number[] => [...a.flatMap((v) => [v, v - s]), ...[keep, ...done.flatMap((q) => [grow(q.body, GAP), q.front])].flatMap((r) => [r[hi], r[lo] - s, r[lo], r[hi] - s])];
      for (const x of new Set(spots(xs, 'x0', 'x1', w).map(r3))) for (const y of new Set(spots(ys, 'y0', 'y1', h).map(r3))) {
        const q = putAt(unit, turn, x, y);
        if (hits(q.body, keep) || hits(q.front, tank)) continue;
        if (avoid.some((o) => hits(o, q.body))) continue;
        if (done.some((o) => hits(o.body, q.body, GAP) || hits(o.front, q.body) || hits(q.front, o.body))) continue;
        const s = local(q, ...unit.suction);
        const c = Math.max(0, tank.x0 - s.x, s.x - tank.x1) + Math.max(0, tank.y0 - s.y, s.y - tank.y1);
        if (c >= cost || !rectIn(q.body, poly) || !rectIn(q.front, poly)) continue;
        // sets stand with their back to a wall or to the tank
        const { x0, y0, x1, y1 } = q.body;
        const back = turn === 0 ? { x0, x1, y0: y0 - 0.06, y1: y0 - 0.02 } : turn === 180 ? { x0, x1, y0: y1 + 0.02, y1: y1 + 0.06 } : turn === 90 ? { y0, y1, x0: x1 + 0.02, x1: x1 + 0.06 } : { y0, y1, x0: x0 - 0.06, x1: x0 - 0.02 };
        const loose = rectIn(back, poly) && !hits(back, keep) ? 2.5 : 0;
        if (c + loose < cost) [best, cost] = [q, c + loose];
      }
    }
    if (!best && all) return null;
    if (best) done.push(best);
    out.push(best);
  }
  return out;
}

/** Shortest pipes with few bends on a raster, round the bodies, from any source to each port in turn. */
function suctionPipes(poly: readonly Point[], solids: readonly Rect[], sources: { at: Point; to: Point }[][], ports: readonly Point[], busy: readonly { a: Point; b: Point }[] = []): { a: Point; b: Point }[] {
  const also = busy.length ? sources.flat().map((q) => q.at) : [];
  const bx = { x0: Math.min(...poly.map((q) => q.x)), y0: Math.min(...poly.map((q) => q.y)), x1: Math.max(...poly.map((q) => q.x)), y1: Math.max(...poly.map((q) => q.y)) };
  const cell = Math.max(0.1, Math.sqrt(((bx.x1 - bx.x0) * (bx.y1 - bx.y0)) / 12000));
  const xs = [...new Set([...Array.from({ length: Math.floor((bx.x1 - bx.x0) / cell) }, (_, i) => r3(bx.x0 + (i + 0.5) * cell)), ...[...ports, ...also].map((q) => r3(q.x))])].sort((a, b) => a - b);
  const ys = [...new Set([...Array.from({ length: Math.floor((bx.y1 - bx.y0) / cell) }, (_, i) => r3(bx.y0 + (i + 0.5) * cell)), ...[...ports, ...also].map((q) => r3(q.y))])].sort((a, b) => a - b);
  const [nx, ny] = [xs.length, ys.length];
  const free = new Uint8Array(nx * ny);
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const q = { x: xs[i], y: ys[j] };
    if (!solids.some((r) => q.x > r.x0 - 0.02 && q.x < r.x1 + 0.02 && q.y > r.y0 - 0.02 && q.y < r.y1 + 0.02) && insideRoom(q, poly)) free[j * nx + i] = 1;
  }
  const near = (a: readonly number[], v: number): number => a.reduce((b, q, i) => (Math.abs(q - v) < Math.abs(a[b] - v) ? i : b), 0);
  // a lane that another pipe uses costs more
  const lane = new Uint8Array(nx * ny * 2);
  for (const { a, b } of busy) for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const flat = Math.abs(a.y - b.y) < 0.01;
    if (flat ? Math.abs(ys[j] - a.y) < 0.17 && xs[i] > Math.min(a.x, b.x) - 0.17 && xs[i] < Math.max(a.x, b.x) + 0.17 : Math.abs(xs[i] - a.x) < 0.17 && ys[j] > Math.min(a.y, b.y) - 0.17 && ys[j] < Math.max(a.y, b.y) + 0.17) lane[(j * nx + i) * 2 + (flat ? 0 : 1)] = 5;
  }
  const net = new Set<number>();
  const out: { a: Point; b: Point }[] = [];
  const TURN = 6;
  const search = (from: ReadonlyMap<number, Point | null>, goals: ReadonlySet<number>): void => {
    const n = nx * ny;
    const dist = new Int32Array(n * 2).fill(1 << 29);
    const prev = new Int32Array(n * 2).fill(-1);
    const bucket: number[][] = [[]];
    for (const c of from.keys()) for (const d of [0, 1]) { dist[c * 2 + d] = 0; bucket[0].push(c * 2 + d); }
    let end = -1;
    for (let k = 0; k < bucket.length && end < 0; k++) for (const s of bucket[k] ?? []) {
      if (dist[s] !== k) continue;
      const c = s >> 1;
      const d = s & 1;
      if (goals.has(c)) { end = s; break; }
      const [i, j] = [c % nx, Math.floor(c / nx)];
      const go = (t: number, v: number): void => { if (v < dist[t]) { dist[t] = v; prev[t] = s; (bucket[v] ??= []).push(t); } };
      go(c * 2 + (1 - d), k + TURN);
      for (const e of [-1, 1]) {
        const [a, b] = d ? [i, j + e] : [i + e, j];
        if (a < 0 || b < 0 || a >= nx || b >= ny || !free[b * nx + a]) continue;
        const len = Math.max(1, Math.round((d ? Math.abs(ys[b] - ys[j]) : Math.abs(xs[a] - xs[i])) / cell));
        go((b * nx + a) * 2 + d, k + len + lane[(b * nx + a) * 2 + d]);
      }
    }
    if (end < 0) return;
    const path: Point[] = [];
    let first = end;
    for (let s = end; s >= 0; s = prev[s]) {
      const c = s >> 1;
      net.add(c);
      first = s;
      const q = { x: xs[c % nx], y: ys[Math.floor(c / nx)] };
      const l = path[path.length - 1];
      if (l && l.x === q.x && l.y === q.y) continue;
      const m = path[path.length - 2];
      if (m && ((m.x === l.x && l.x === q.x) || (m.y === l.y && l.y === q.y))) path[path.length - 1] = q;
      else path.push(q);
    }
    const stub = from.get(first >> 1);
    if (stub) path.push(stub);
    path.reverse();
    for (let i = 1; i < path.length; i++) if (Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y) > 1e-6) out.push({ a: path[i - 1], b: path[i] });
  };
  const cellOf = (q: Point): number => near(ys, q.y) * nx + near(xs, q.x);
  const src = sources.map((list) => new Map(list.map((q) => [cellOf(q.at), { x: q.to.x === q.at.x ? xs[near(xs, q.at.x)] : q.to.x, y: q.to.y === q.at.y ? ys[near(ys, q.at.y)] : q.to.y }] as [number, Point]).filter(([c]) => free[c])));
  ports.forEach((q, i) => {
    const goal = new Set([cellOf(q)]);
    search(i === 0 && src[0].size ? src[0] : new Map([...net].map((c) => [c, null])), goal);
  });
  // the other compartments join the header
  if (net.size) for (const s of src.slice(1)) if (s.size) search(s, new Set(net));
  return out;
}

const turnOf = (pts: readonly Point[]): number => {
  let best = 0;
  let rot = 0;
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > best + 1e-6) { best = l; rot = Math.atan2(b.y - a.y, b.x - a.x); }
  });
  while (rot > Math.PI / 4 + 1e-9) rot -= Math.PI / 2;
  while (rot <= -Math.PI / 4 + 1e-9) rot += Math.PI / 2;
  return Math.abs(rot) < 1e-6 ? 0 : rot;
};

const PREFER: Record<PlantKind, number> = { ground: 2, roof: 1.5 };

/** The room size found for a water design, to find it once. */
const compact = new WeakMap<WaterDesign, { k: PlantKind; key: string; grown: number }[]>();
/** The tank room `k`. `at` is the marked place, used while no room is drawn. */
export function layoutPlant(p: PlumbingProject, w: WaterDesign, storeys: readonly Storey[], k: PlantKind, at: Point): PlantLayout | null {
  const base = k === 'ground' ? w.ground : w.roof;
  if (!base || !storeys.length) return null;
  const c = choiceOf(p, k);
  const f = TANK_FAMILIES[c.material];
  const units = plantUnits(w, k);
  const limit = maxDepth(p, k, c.material, c.buried);
  const sizes = tankSizes(c.material, base.volumeM3, PREFER[k], limit, c.depth);
  const problems: string[] = [];
  const outer = (s: Size): [number, number] => [s.length + 2 * s.wall, s.width + 2 * s.wall];
  let room = roomPoints(c);
  const drawn = room.length > 2;
  let size = sizes[0];
  let body: Rect;
  let puts: (Put | null)[];
  let rot = 0;
  let F = (q: Point): Point => q;
  let G = (q: Point): Point => q;
  if (!drawn && units.length > 3) {
    // many sets: the smallest room of a handy shape that takes them all
    const near = compact.get(w);
    const need = units.reduce((a, u) => a + (u.w + 0.3) * (u.d + AISLE), 0);
    const [L, W] = outer(size);
    const row = units.reduce((a, u) => a + u.w + 0.3, 0.3);
    if (row > Math.max(L * 1.4, 10)) {
      const area = (L + 2 * f.clear) * (W + 2 * f.clear) + need;
      const known = near?.find((q) => q.k === k && q.key === JSON.stringify({ ...c, levelId: null }));
      for (const grown of known ? [known.grown] : [1, 1.15, 1.3, 1.5, 1.75, 2]) {
        const a = Math.ceil(Math.sqrt(area * grown * 1.5) * 4) / 4;
        const b = Math.ceil(((area * grown) / a) * 4) / 4;
        const [x0, y0] = [r3(at.x - a / 2), r3(at.y - 0.5)];
        const outline = [x0, y0, r3(x0 + a), y0, r3(x0 + a), r3(y0 + b), x0, r3(y0 + b)];
        const got = layoutPlant({ ...p, site: { ...p.site, plant: { ...p.site.plant, [k]: { ...p.site.plant?.[k], outline } } } }, w, storeys, k, at);
        if (got && got.blocks.every((q) => q.placed)) {
          if (!known) compact.set(w, [...(near ?? []), { k, key: JSON.stringify({ ...c, levelId: null }), grown }]);
          return { ...got, drawn: false };
        }
      }
    }
  }
  if (!drawn) {
    // a room of the needed size around the marked place: sets in one row, the tank behind them
    const [L, W] = outer(size);
    const row = units.reduce((a, u) => a + u.w + 0.3, 0.3);
    const width = Math.max(L + 2 * f.clear, row, 2);
    const d = Math.max(0, ...units.map((u) => u.d));
    const x0 = r3(at.x - width / 2);
    const y0 = r3(at.y - 0.5);
    const top = units.length ? y0 + AISLE + d + 0.5 : y0 + 0.5;
    let x = at.x - row / 2 + 0.3;
    puts = units.map((u) => { const q = putAt(u, 180, r3(x), r3(y0 + AISLE + d - u.d)); x += u.w + 0.3; return q; });
    body = { x0: r3(at.x - L / 2), y0: r3(top + f.clear), x1: r3(at.x + L / 2), y1: r3(top + f.clear + W) };
    room = [{ x: x0, y: y0 }, { x: r3(x0 + width), y: y0 }, { x: r3(x0 + width), y: r3(body.y1 + f.clear) }, { x: x0, y: r3(body.y1 + f.clear) }];
  } else {
    rot = turnOf(room);
    const [co, si] = [Math.cos(rot), Math.sin(rot)];
    F = (q) => ({ x: q.x * co + q.y * si, y: -q.x * si + q.y * co });
    G = (q) => ({ x: r3(q.x * co - q.y * si), y: r3(q.x * si + q.y * co) });
    const poly = room.map(F);
    const own = c.tank ? F(c.tank) : null;
    const rots = c.rot === null ? [0, 90] : [c.rot];
    const free = Math.max(0, f.clear);
    type Found = { size: Size; body: Rect; puts: (Put | null)[] };
    let found = null as Found | null;
    let partial = null as Found | null;
    let score = -1;
    const xs = [...new Set(poly.map((q) => r3(q.x)))];
    const ys = [...new Set(poly.map((q) => r3(q.y)))];
    const need = units.reduce((a, u) => a + u.w * (u.d + AISLE * 0.5), 0);
    const area = areaOfRoom(room);
    // drains, fixtures and shafts of the level stay free; a room without such a place is laid out all the same and says so
    const level = plantLevel(p, k);
    const parts = [...level.fixtures.map((q) => ({ q: F(q), r: 0.25 })), ...p.shafts.map((q) => ({ q: F(q), r: 0.45 }))].filter(({ q }) => insideRoom(q, poly)).map(({ q, r }) => ({ x0: q.x - r, y0: q.y - r, x1: q.x + r, y1: q.y + r }));
    let tries = 0;
    for (const avoid of parts.length ? [parts, []] : [[]]) {
    if (found) break;
    tries = 0;
    search: for (const s of sizes) {
      const [L, W] = outer(s);
      if ((L + 2 * free) * (W + 2 * free) + need * 0.6 > area && partial) continue;
      for (const r of rots) {
        const [a, b] = r ? [W, L] : [L, W];
        const spots: Point[] = own ? [{ x: own.x - a / 2, y: own.y - b / 2 }] : ys.flatMap((y) => [y + free, y - b - free].flatMap((yy) => xs.flatMap((x) => [x + free, x - a - free].map((xx) => ({ x: xx, y: yy })))));
        for (const q of spots) {
          const t = { x0: r3(q.x), y0: r3(q.y), x1: r3(q.x + a), y1: r3(q.y + b) };
          if (!rectIn(grow(t, free), poly) && !(own && rectIn(t, poly))) continue;
          if (!own && avoid.some((o) => hits(o, t))) continue;
          if (++tries > 400 && (partial || avoid.length)) break search;
          const u = placeUnits(units, t, f.clear, poly, true, avoid);
          if (u) { found = { size: s, body: t, puts: u }; break search; }
          if (!avoid.length && (score < 0 || tries < 25)) {
            const part = placeUnits(units, t, f.clear, poly, false)!;
            const n = part.filter(Boolean).length;
            if (n > score) [score, partial] = [n, { size: s, body: t, puts: part }];
          }
        }
      }
    }
    }
    const got = found ?? partial;
    if (got) ({ size, body, puts } = got);
    else {
      const m = own ?? F(centroid(room));
      const [L, W] = outer(size);
      const [a, b] = c.rot === 90 ? [W, L] : [L, W];
      body = { x0: m.x - a / 2, y0: m.y - b / 2, x1: m.x + a / 2, y1: m.y + b / 2 };
      puts = units.map(() => null);
      problems.push(`The tank (${f.name}) of ${base.volumeM3} m3 does not fit in the room of ${area.toFixed(1)} m2${own ? ' at this place' : ''}. ${own ? 'Move it or let the program place it' : `It needs about ${((L + 2 * free) * (W + 2 * free)).toFixed(1)} m2 at ${size.depth.toFixed(2)} m water depth, and the pumps need ${(need * 1.4).toFixed(1)} m2`}.`);
    }
    if (got && f.clear && own && !rectIn(grow(got.body, f.clear), poly)) problems.push(`Keep ${f.clear * 1000} mm free around the tank (${f.name}) for assembly and repair.`);
    const lost = units.filter((_, i) => !puts[i]).map((u) => u.tag);
    if (got && lost.length) problems.push(`No free place for ${lost.join(', ')} with ${AISLE * 1000} mm working space in front. Enlarge the room, use a deeper tank or move the tank.`);
  }
  if (limit < 0.5 || (c.depth && c.depth > limit + 0.005)) problems.push(`The room height allows ${Math.max(0, limit).toFixed(2)} m of water with ${COVER_SPACE * 1000} mm above the cover.`);
  if (c.buried && units.some((u) => u.kind === 'pumps')) problems.push('Pumps above a buried tank work with suction lift. Fit foot valves and priming, or lower the pump room.');
  if (c.material === 'polyethylene' && size.round > 8) problems.push(`${size.round} polyethylene tanks are needed. A sectional or concrete tank suits this volume better.`);

  const ok = puts.filter((q): q is Put => !!q);
  const poly = drawn ? room.map(F) : room;
  // outlets: 0.12 m in front of the tank sides, one range for each compartment
  const turned = body.x1 - body.x0 < body.y1 - body.y0;
  const sources = Array.from({ length: size.round ? 1 : size.compartments }, (_, i) => {
    const list: { at: Point; to: Point }[] = [];
    const n = size.round ? 1 : size.compartments;
    const [lo, hi] = turned ? [body.y0, body.y1] : [body.x0, body.x1];
    const [a, b] = [lo + ((hi - lo) * i) / n + 0.35, lo + ((hi - lo) * (i + 1)) / n - 0.35];
    const e = 0.12;
    for (let v = a; v <= b + 1e-9; v += 0.1) {
      if (turned) list.push({ at: { x: body.x0 - e, y: v }, to: { x: body.x0, y: v } }, { at: { x: body.x1 + e, y: v }, to: { x: body.x1, y: v } });
      else list.push({ at: { x: v, y: body.y0 - e }, to: { x: v, y: body.y0 } }, { at: { x: v, y: body.y1 + e }, to: { x: v, y: body.y1 } });
    }
    const [c0, c1] = turned ? [body.x0, body.x1] : [body.y0, body.y1];
    for (let v = c0 + 0.35; v <= c1 - 0.35 + 1e-9; v += 0.1) for (const [end, side] of [[0, -1], [n - 1, 1]] as const) {
      if (end !== i) continue;
      const x = side < 0 ? lo : hi;
      list.push(turned ? { at: { x: v, y: x + side * e }, to: { x: v, y: x } } : { at: { x: x + side * e, y: v }, to: { x, y: v } });
    }
    return list;
  });
  // the back lane of a set stays free for its header
  const solids = [body, ...ok.map((q) => { const [a, b] = [local(q, 0.25, 0.3), local(q, q.unit.w, q.unit.d)]; return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) }; })];
  const first = ok.filter((q) => q.unit.kind === 'pumps');
  const pipes = first.length ? suctionPipes(poly, solids, sources, first.map((q) => local(q, ...q.unit.suction))) : [];
  const shaft = p.shafts[0] ? F(p.shafts[0]) : { x: body.x0, y: body.y0 };
  const outlet = sources.flat().filter((q) => insideRoom(q.at, poly)).reduce<Point | null>((a, q) => (!a || Math.hypot(q.at.x - shaft.x, q.at.y - shaft.y) < Math.hypot(a.x - shaft.x, a.y - shaft.y) ? q.at : a), null) ?? { x: body.x0, y: (body.y0 + body.y1) / 2 };
  const flow = (k === 'ground' && w.transfer ? w.transfer.flowEach * w.transfer.duty : 0) + w.zones.filter((z) => z.pumps && (z.kind === 'booster') === (k === 'ground')).reduce((a, z) => a + z.flow, 0);
  const deg = (rot * 180) / Math.PI;
  const blocks = units.map((u, i): PlantBlock => {
    const q = puts[i];
    const g = (a: number, b: number): Point => (q ? G(local(q, a, b)) : G(outlet));
    const m = q ? G({ x: (q.body.x0 + q.body.x1) / 2, y: (q.body.y0 + q.body.y1) / 2 }) : G(outlet);
    return { tag: u.tag, kind: u.kind, ...m, rot: deg + (q?.turn ?? 0), w: u.w, d: u.d, items: u.items.map((t) => ({ ...g(t.u, t.v), dia: t.dia, ...(t.vessel ? { vessel: true } : {}) })), suction: g(...u.suction), out: g(...u.out), placed: !!q };
  });
  const [bw, bd] = turned ? [body.y1 - body.y0, body.x1 - body.x0] : [body.x1 - body.x0, body.y1 - body.y0];
  return {
    kind: k, levelId: plantLevel(p, k).id, drawn, room, rot: deg, tank: { ...base, ...size },
    body: { ...G({ x: (body.x0 + body.x1) / 2, y: (body.y0 + body.y1) / 2 }), rot: deg + (turned ? 90 : 0), w: r3(bw), d: r3(bd) },
    blocks, suction: pipes.map((q) => ({ a: G(q.a), b: G(q.b) })), suctionPipe: pickWater(Math.max(flow, 0.2), p.settings.pipe, 1.2, 1), outlet: G(outlet), problems
  };
}
/** Pipes from the plant to their targets, round its tank and sets. `null` when the straight pipes are already clear. */
export function roundPlant(l: PlantLayout, straight: readonly { a: Point; b: Point }[], from: Point, targets: readonly Point[], busy: readonly { a: Point; b: Point }[], own?: PlantBlock): { a: Point; b: Point }[] | null {
  const cover = (b: { x: number; y: number; rot: number; w: number; d: number }): Rect => {
    const a = (b.rot * Math.PI) / 180;
    const [w, d] = [Math.abs(b.w * Math.cos(a)) + Math.abs(b.d * Math.sin(a)), Math.abs(b.w * Math.sin(a)) + Math.abs(b.d * Math.cos(a))];
    return grow({ x0: b.x - w / 2, y0: b.y - d / 2, x1: b.x + w / 2, y1: b.y + d / 2 }, 0.08);
  };
  const solids = [cover(l.body), ...l.blocks.filter((b) => b.placed).map(cover)];
  const out = (q: Point): boolean => !solids.some((r) => q.x > r.x0 && q.x < r.x1 && q.y > r.y0 && q.y < r.y1);
  const clear = straight.every(({ a, b }) => { const n = Math.ceil(Math.hypot(a.x - b.x, a.y - b.y) / 0.1); return Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / Math.max(1, n), y: a.y + ((b.y - a.y) * i) / Math.max(1, n) })).every((q) => out(q) || Math.hypot(q.x - from.x, q.y - from.y) < 0.35 || targets.some((t) => Math.hypot(q.x - t.x, q.y - t.y) < 0.35)); });
  if (clear) return null;
  // the way out of its own set: away from the body
  const free = (q: Point, body?: { x: number; y: number; rot: number; w: number; d: number }): { at: Point; to: Point }[] => {
    if (out(q)) return [{ at: q, to: q }];
    const a = ((body?.rot ?? l.rot) * Math.PI) / 180;
    return [[-Math.sin(a), Math.cos(a)], [Math.sin(a), -Math.cos(a)], [Math.cos(a), Math.sin(a)], [-Math.cos(a), -Math.sin(a)]].flatMap(([u, v]) => {
      for (let t = 0.05; t < 0.32; t += 0.05) { const at = { x: r3(q.x + u * t), y: r3(q.y + v * t) }; if (out(at) && out({ x: at.x - u * 0.03, y: at.y - v * 0.03 })) return [{ at, to: q }]; }
      return [];
    }).sort((m, n) => Math.hypot(m.at.x - q.x, m.at.y - q.y) - Math.hypot(n.at.x - q.x, n.at.y - q.y));
  };
  const start = free(from, own);
  const ends = targets.map((t) => free(t)[0]);
  if (!start.length || ends.some((e) => !e)) return null;
  const all = [...l.room, from, ...targets, ...solids.flatMap((r) => [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y1 }])];
  const [x0, x1, y0, y1] = [Math.min(...all.map((q) => q.x)) - 1.5, Math.max(...all.map((q) => q.x)) + 1.5, Math.min(...all.map((q) => q.y)) - 1.5, Math.max(...all.map((q) => q.y)) + 1.5];
  const pipes = suctionPipes([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], solids, [start], ends.map((e) => e.at), busy.length ? busy : [{ a: { x: x0 - 9, y: y0 - 9 }, b: { x: x0 - 9, y: y0 - 8 } }]);
  if (!pipes.length) return null;
  return [...pipes, ...ends.flatMap((e) => (Math.hypot(e.at.x - e.to.x, e.at.y - e.to.y) > 0.01 ? [{ a: e.at, b: e.to }] : []))];
}
/** Balance pipes between round tanks that stand beside each other. */
export function balancePipes(l: PlantLayout): { a: Point; b: Point }[] {
  const t = roundTanks(l);
  return t.flatMap((a, i) => t.slice(i + 1).filter((b) => Math.hypot(a.x - b.x, a.y - b.y) < a.dia + 0.21).map((b) => {
    const k = a.dia / 2 / Math.hypot(a.x - b.x, a.y - b.y);
    return { a: { x: r3(a.x + (b.x - a.x) * k), y: r3(a.y + (b.y - a.y) * k) }, b: { x: r3(b.x + (a.x - b.x) * k), y: r3(b.y + (a.y - b.y) * k) } };
  }));
}
/** Centres of the round tanks. */
export function roundTanks(l: PlantLayout): (Point & { dia: number })[] {
  const t = l.tank;
  if (!t.round) return [];
  const rows = t.width > t.length / t.round * 1.5 && t.round > 3 ? 2 : 1;
  const cols = t.round / rows;
  const dia = (t.length + 0.2) / cols - 0.2;
  const a = (l.body.rot * Math.PI) / 180;
  return Array.from({ length: t.round }, (_, i) => {
    const u = ((i % cols) - (cols - 1) / 2) * (dia + 0.2);
    const v = (Math.floor(i / cols) - (rows - 1) / 2) * (dia + 0.2);
    return { x: r3(l.body.x + u * Math.cos(a) - v * Math.sin(a)), y: r3(l.body.y + u * Math.sin(a) + v * Math.cos(a)), dia: r3(dia) };
  });
}

/** Drains and fixtures of the level that the tank or a set would cover. */
function covered(l: PlantLayout, p: PlumbingProject): string[] {
  const level = p.levels.find((q) => q.id === l.levelId);
  const over = (q: Point, b: { x: number; y: number; rot: number; w: number; d: number }, r: number): boolean => {
    const a = (-b.rot * Math.PI) / 180;
    const [dx, dy] = [q.x - b.x, q.y - b.y];
    return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) < b.w / 2 + r && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) < b.d / 2 + r;
  };
  const solid = [l.body, ...l.blocks.filter((b) => b.placed)];
  return [...(level?.fixtures ?? []).filter((q) => solid.some((b) => over(q, b, 0.2))).map((q) => FIXTURES[q.type].label.toLowerCase()), ...p.shafts.filter((q) => solid.some((b) => over(q, b, 0.4))).map((q) => `shaft ${q.tag}`)];
}
/** The tank room; one that the program places by itself keeps off drains, fixtures and shafts. */
export function placePlant(p: PlumbingProject, w: WaterDesign, storeys: readonly Storey[], k: PlantKind, at: Point): PlantLayout | null {
  const first = layoutPlant(p, w, storeys, k, at);
  if (!first) return null;
  const hit = covered(first, p);
  if (!hit.length) return first;
  if (!first.drawn && !p.site[k === 'ground' ? 'groundTank' : 'roofTank']) {
    const box = buildingBox(p);
    const span = (r: PlantLayout): [number, number, number, number] => [Math.min(...r.room.map((q) => q.x)), Math.min(...r.room.map((q) => q.y)), Math.max(...r.room.map((q) => q.x)), Math.max(...r.room.map((q) => q.y))];
    const own = span(first);
    const steps = Array.from({ length: 25 }, (_, i) => (i - 12) * 0.5);
    const moves = steps.flatMap((dx) => steps.map((dy) => ({ dx, dy }))).sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
    for (const { dx, dy } of moves) {
      if (own[0] + dx < Math.min(box.x0, own[0]) - 1e-6 || own[1] + dy < Math.min(box.y0, own[1]) - 1e-6 || own[2] + dx > Math.max(box.x1, own[2]) + 1e-6 || own[3] + dy > Math.max(box.y1, own[3]) + 1e-6) continue;
      const go = (q: Point): Point => ({ x: q.x + dx, y: q.y + dy });
      if (covered({ ...first, body: { ...first.body, ...go(first.body) }, blocks: first.blocks.map((b) => ({ ...b, ...go(b) })) }, p).length) continue;
      const next = layoutPlant(p, w, storeys, k, go(at));
      if (next && !covered(next, p).length) return next;
    }
  }
  return { ...first, problems: [...first.problems, `The tank or its pumps stand on: ${[...new Set(hit)].join(', ')}. Move the tank or the part.`] };
}
