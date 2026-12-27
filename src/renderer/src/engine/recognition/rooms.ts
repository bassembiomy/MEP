/**
 * Finds the rooms of an architectural plan: the wall lines are drawn on a fine grid, the door openings are closed,
 * and every enclosed area becomes a polygon that lies on the wall faces. Works in the units of the drawing.
 */
import type { DxfEntity } from '../../store/projectStore';
import { kindOf, nameIn, type RoomKind } from './kinds';

export interface PlanInput {
  entities: readonly DxfEntity[];
  /** Boxes of the inserted blocks (cadExplode). Furniture inside them is not a wall. */
  blocks?: readonly DxfEntity[];
  metresPerUnit: number;
  isVisible?: (layer: string) => boolean;
  /** Layers that hold the walls; chosen from their names when absent. */
  wallLayers?: readonly string[];
}
export interface FoundRoom {
  polygon: number[];
  name: string;
  kind: RoomKind;
  areaM2: number;
  /** Why the user has to look at this room. */
  check?: 'several names' | 'no name';
}
export interface FoundPlan {
  rooms: FoundRoom[];
  wallLayers: string[];
  /** The layers were chosen by name; false = all lines were used. */
  byName: boolean;
  /** Rooms named on the plan whose walls do not close. */
  open: { name: string; x: number; y: number }[];
}

type Seg = [x1: number, y1: number, x2: number, y2: number];
interface Piece { s: Seg; layer: string; box: boolean }

const WALL = /wall|حائط|حوائط|partition|muro|murs?\b|wand|brick|masonry|block ?work|conc|shear/i;
const WITH_WALL = /glaz|window|wind\b|\bwin|curtain|glass|col(?:umn|s|\b|-|_)|عمود|شباك|شبابيك|facade|railing|parapet/i;
const NOT_WALL = /dim|text|anno|note|hatch|patt|furn|grid|axis|axes|bubble|title|frame|defpoint|sanit|plumb|fixt|equip|floor|tile|ceil|rcp|level|symb|tree|plant|car\b|elec|light|people|stair|door|swing|head|ovhd|hidden|dash|leader|area|site|road|فرش|ابعاد|أبعاد|صحي|كتابة|محاور|باب|ابواب/i;
const OPENING = /door|window|wind|باب|شباك|\bdr\b|\bwd\b/i;

/** Lines that can be walls, by their layer names. */
export function guessWallLayers(layers: readonly string[]): string[] {
  const walls = layers.filter((l) => WALL.test(l) && !/patt|hatch|text|dim|anno|iden|finish|tile/i.test(l));
  return walls.length ? layers.filter((l) => walls.includes(l) || (WITH_WALL.test(l) && !/patt|hatch|text|dim|anno|iden|grid/i.test(l))) : [];
}

interface Door { c: [number, number]; a: [number, number]; b: [number, number] }

/** A quarter circle of the size of a door leaf. */
function doorOf(p: readonly number[]): Door | null {
  const n = p.length / 2;
  if (n < 5) return null;
  const m = Math.floor(n / 2) * 2;
  const [ax, ay, bx, by, cx, cy] = [p[0], p[1], p[m], p[m + 1], p[p.length - 2], p[p.length - 1]];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-6) return null;
  const [a2, b2, c2] = [ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy];
  const x = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
  const y = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  const r = Math.hypot(ax - x, ay - y);
  if (r < 0.4 || r > 1.6) return null;
  for (let i = 0; i < p.length; i += 2) if (Math.abs(Math.hypot(p[i] - x, p[i + 1] - y) - r) > 0.03 * r) return null;
  const sweep = Math.acos(Math.max(-1, Math.min(1, ((ax - x) * (cx - x) + (ay - y) * (cy - y)) / (r * r))));
  return sweep > 0.7 && sweep < 1.85 ? { c: [x, y], a: [ax, ay], b: [cx, cy] } : null;
}

/** The walls on a grid of square cells. */
class Grid {
  readonly w: number;
  readonly h: number;
  readonly wall: Uint8Array;
  constructor(readonly x0: number, readonly y0: number, x1: number, y1: number, readonly cell: number) {
    this.w = Math.ceil((x1 - x0) / cell) + 1;
    this.h = Math.ceil((y1 - y0) / cell) + 1;
    this.wall = new Uint8Array(this.w * this.h);
  }
  at(x: number, y: number): number {
    const i = Math.floor((x - this.x0) / this.cell);
    const j = Math.floor((y - this.y0) / this.cell);
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? -1 : j * this.w + i;
  }
  /** Every cell that the line crosses, joined by their sides. */
  line([x1, y1, x2, y2]: Seg): void {
    let [i, j] = [Math.floor((x1 - this.x0) / this.cell), Math.floor((y1 - this.y0) / this.cell)];
    const [ie, je] = [Math.floor((x2 - this.x0) / this.cell), Math.floor((y2 - this.y0) / this.cell)];
    const [dx, dy] = [x2 - x1, y2 - y1];
    const [si, sj] = [Math.sign(ie - i), Math.sign(je - j)];
    const next = (k: number, s: number, o: number, a: number, d: number): number => (s === 0 ? Infinity : (o + (k + (s > 0 ? 1 : 0)) * this.cell - a) / d);
    for (let n = Math.abs(ie - i) + Math.abs(je - j); n >= 0; n--) {
      if (i >= 0 && j >= 0 && i < this.w && j < this.h) this.wall[j * this.w + i] = 1;
      if (j === je || (i !== ie && next(i, si, this.x0, x1, dx) < next(j, sj, this.y0, y1, dy))) i += si;
      else j += sj;
    }
  }
}

/** Point in a flat polygon. */
export function inside(poly: readonly number[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) if (poly[i + 1] > y !== poly[j + 1] > y && x < ((poly[j] - poly[i]) * (y - poly[i + 1])) / (poly[j + 1] - poly[i + 1]) + poly[i]) hit = !hit;
  return hit;
}
export function areaOf(poly: readonly number[]): number {
  let a = 0;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) a += poly[j] * poly[i + 1] - poly[i] * poly[j + 1];
  return Math.abs(a) / 2;
}
/** Middle of the largest circle, roughly: a point that is surely inside. */
export function centreOf(poly: readonly number[]): { x: number; y: number } {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < poly.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, poly[i]), Math.min(y0, poly[i + 1]), Math.max(x1, poly[i]), Math.max(y1, poly[i + 1])];
  let best = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  let bd = -1;
  for (let i = 1; i < 16; i++) {
    for (let j = 1; j < 16; j++) {
      const [x, y] = [x0 + ((x1 - x0) * i) / 16, y0 + ((y1 - y0) * j) / 16];
      if (!inside(poly, x, y)) continue;
      const d = edgeDistance(poly, x, y);
      if (d > bd * 1.02) [bd, best] = [d, { x, y }];
    }
  }
  return best;
}
export function edgeDistance(poly: readonly number[], x: number, y: number): number {
  let d = Infinity;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) d = Math.min(d, toSeg(x, y, [poly[j], poly[j + 1], poly[i], poly[i + 1]]));
  return d;
}
function toSeg(x: number, y: number, [x1, y1, x2, y2]: Seg): number {
  const L = (x2 - x1) ** 2 + (y2 - y1) ** 2;
  const t = L ? Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / L)) : 0;
  return Math.hypot(x - x1 - t * (x2 - x1), y - y1 - t * (y2 - y1));
}

/** Outline of the cells of a mask (its largest loop), in cells. */
function outline(mask: Uint8Array, w: number, h: number): number[] {
  const next = new Map<number, number[]>();
  const id = (i: number, j: number): number => j * (w + 1) + i;
  const add = (a: number, b: number): void => void (next.get(a)?.push(b) ?? next.set(a, [b]));
  const on = (i: number, j: number): boolean => i >= 0 && j >= 0 && i < w && j < h && mask[j * w + i] === 1;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (!on(i, j)) continue;
      if (!on(i, j - 1)) add(id(i, j), id(i + 1, j));
      if (!on(i + 1, j)) add(id(i + 1, j), id(i + 1, j + 1));
      if (!on(i, j + 1)) add(id(i + 1, j + 1), id(i, j + 1));
      if (!on(i - 1, j)) add(id(i, j + 1), id(i, j));
    }
  }
  let best: number[] = [];
  let area = 0;
  for (const [start, list] of next) {
    while (list.length) {
      const loop: number[] = [];
      let at = start;
      do {
        loop.push(at % (w + 1), Math.floor(at / (w + 1)));
        at = next.get(at)!.pop()!;
      } while (at !== start && next.get(at)!.length);
      const a = areaOf(loop);
      if (a > area) [best, area] = [loop, a];
    }
  }
  return best;
}

/** Douglas-Peucker on a closed outline. */
function simplify(p: number[], tol: number): number[] {
  const n = p.length / 2;
  const keep = new Uint8Array(n);
  const far = (from: number, to: number, seg: Seg): [number, number] => {
    let [k, d] = [-1, 0];
    for (let i = from + 1; i < to; i++) {
      const q = toSeg(p[2 * (i % n)], p[2 * (i % n) + 1], seg);
      if (q > d) [k, d] = [i, q];
    }
    return [k, d];
  };
  // two corners that are certain: the farthest point from the first, and the farthest from that
  const pole = (k: number): number => far(k, k + n, [p[2 * k], p[2 * k + 1], p[2 * k], p[2 * k + 1]])[0] % n;
  const a = pole(0);
  const b = pole(a);
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
  keep[lo] = keep[hi] = 1;
  const stack: [number, number][] = [[lo, hi], [hi, lo + n]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const [k, d] = far(i, j, [p[2 * (i % n)], p[2 * (i % n) + 1], p[2 * (j % n)], p[2 * (j % n) + 1]]);
    if (d <= tol) continue;
    keep[k % n] = 1;
    stack.push([i, k], [k, j]);
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(p[2 * i], p[2 * i + 1]);
  return out;
}

/** Moves the edges of a rough outline onto the wall lines and takes the corners where they meet. */
function onWalls(p: number[], walls: readonly Seg[], cell: number): number[] {
  const n = p.length / 2;
  const lines = Array.from({ length: n }, (_, i): Seg => {
    const j = (i + 1) % n;
    const [x1, y1, x2, y2] = [p[2 * i], p[2 * i + 1], p[2 * j], p[2 * j + 1]];
    const L = Math.hypot(x2 - x1, y2 - y1);
    const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2];
    let best: Seg = [x1, y1, x2, y2];
    let bd = 2.6 * cell;
    for (const s of walls) {
      const l = Math.hypot(s[2] - s[0], s[3] - s[1]);
      const [ux, uy] = [(s[2] - s[0]) / l, (s[3] - s[1]) / l];
      if (Math.abs(ux * (y2 - y1) - uy * (x2 - x1)) > Math.max(0.05 * L, 1.6 * cell)) continue;
      const t = (mx - s[0]) * ux + (my - s[1]) * uy;
      if (t < -L / 2 || t > l + L / 2) continue;
      const d = Math.abs((mx - s[0]) * uy - (my - s[1]) * ux);
      if (d < bd - 1e-6) [bd, best] = [d, s];
    }
    return best;
  });
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const [a, b] = [lines[(i + n - 1) % n], lines[i]];
    const [x, y] = [p[2 * i], p[2 * i + 1]];
    const [ax, ay, bx, by] = [a[2] - a[0], a[3] - a[1], b[2] - b[0], b[3] - b[1]];
    const k = ax * by - ay * bx;
    const push = (u: number, v: number): void => {
      if (out.length < 2 || Math.hypot(u - out[out.length - 2], v - out[out.length - 1]) > 0.02) out.push(u, v);
    };
    const foot = (s: Seg): [number, number] => {
      const L = (s[2] - s[0]) ** 2 + (s[3] - s[1]) ** 2;
      const t = ((x - s[0]) * (s[2] - s[0]) + (y - s[1]) * (s[3] - s[1])) / L;
      return [s[0] + t * (s[2] - s[0]), s[1] + t * (s[3] - s[1])];
    };
    if (Math.abs(k) > 0.17 * Math.hypot(ax, ay) * Math.hypot(bx, by)) {
      const t = ((b[0] - a[0]) * by - (b[1] - a[1]) * bx) / k;
      const q: [number, number] = [a[0] + t * ax, a[1] + t * ay];
      if (Math.hypot(q[0] - x, q[1] - y) < 5 * cell) {
        push(...q);
        continue;
      }
    }
    push(...foot(a));
    push(...foot(b));
  }
  // corners on a straight line say nothing
  const m = out.length / 2;
  const clean: number[] = [];
  for (let i = 0; i < m; i++) {
    const [a, c] = [(i + m - 1) % m, (i + 1) % m];
    if (toSeg(out[2 * i], out[2 * i + 1], [out[2 * a], out[2 * a + 1], out[2 * c], out[2 * c + 1]]) > 0.015) clean.push(out[2 * i], out[2 * i + 1]);
  }
  return clean;
}

export function findRooms(input: PlanInput): FoundPlan {
  const k = input.metresPerUnit;
  const seen = (l: string): boolean => input.isVisible?.(l) !== false;
  const pieces: Piece[] = [];
  const doors: Door[] = [];
  const texts: { x: number; y: number; t: string }[] = [];
  for (const e of input.entities) {
    const layer = e.layer || '0';
    if (!seen(layer)) continue;
    const q = (e.points ?? []).map((v) => v * k);
    if (e.type === 'TEXT' || e.type === 'MTEXT') {
      const t = nameIn(e.text ?? '');
      if (t) texts.push({ x: (e.x ?? 0) * k, y: (e.y ?? 0) * k, t });
    } else if (e.type === 'LINE') pieces.push({ s: [(e.x ?? 0) * k, (e.y ?? 0) * k, q[0], q[1]], layer, box: false });
    else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
      const door = doorOf(q);
      if (door) {
        doors.push(door);
        continue;
      }
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < q.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, q[i]), Math.min(y0, q[i + 1]), Math.max(x1, q[i]), Math.max(y1, q[i + 1])];
      const box = Math.max(x1 - x0, y1 - y0) < 1.2;
      for (let i = 2; i + 1 < q.length; i += 2) pieces.push({ s: [q[i - 2], q[i - 1], q[i], q[i + 1]], layer, box });
    }
  }

  const layers = [...new Set(pieces.map((q) => q.layer))];
  const lengthOn = (set: Set<string>): number => pieces.reduce((a, { s, layer }) => a + (set.has(layer) ? Math.hypot(s[2] - s[0], s[3] - s[1]) : 0), 0);
  let chosen = new Set(input.wallLayers ?? guessWallLayers(layers));
  let byName = !input.wallLayers;
  if (!input.wallLayers && lengthOn(new Set([...chosen].filter((l) => WALL.test(l)))) < 10) {
    chosen = new Set(layers.filter((l) => !NOT_WALL.test(l)));
    if (chosen.size === 0) chosen = new Set(layers);
    byName = false;
  }
  const result: FoundPlan = { rooms: [], wallLayers: layers.filter((l) => chosen.has(l)), byName, open: [] };

  // furniture and sanitary blocks are not walls, unless the walls have their own layers
  const boxes = byName ? [] : (input.blocks ?? []).filter((b) => !OPENING.test(b.text ?? '') && !WALL.test(b.text ?? '')).map((b) => b.points!.map((v) => v * k)).filter((b) => Math.max(Math.hypot(b[2] - b[0], b[3] - b[1]), Math.hypot(b[4] - b[2], b[5] - b[3])) < 3.5)
    .map((b) => [Math.min(b[0], b[2], b[4], b[6]) - 0.01, Math.min(b[1], b[3], b[5], b[7]) - 0.01, Math.max(b[0], b[2], b[4], b[6]) + 0.01, Math.max(b[1], b[3], b[5], b[7]) + 0.01]);
  const inBox = (s: Seg): boolean => boxes.some((b) => s[0] >= b[0] && s[0] <= b[2] && s[1] >= b[1] && s[1] <= b[3] && s[2] >= b[0] && s[2] <= b[2] && s[3] >= b[1] && s[3] <= b[3]);
  const used = pieces.filter((q) => chosen.has(q.layer) && Math.hypot(q.s[2] - q.s[0], q.s[3] - q.s[1]) > 0.005 && !inBox(q.s));
  const walls: Seg[] = used.map((q) => q.s);
  if (walls.length === 0) return result;

  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of walls) [x0, y0, x1, y1] = [Math.min(x0, s[0], s[2]), Math.min(y0, s[1], s[3]), Math.max(x1, s[0], s[2]), Math.max(y1, s[1], s[3])];
  const cell = Math.max(0.04, Math.max(x1 - x0, y1 - y0) / 3000);
  const g = new Grid(x0 - 0.5, y0 - 0.5, x1 + 0.5, y1 + 0.5, cell);
  for (const s of walls) g.line(s);
  const open = Uint8Array.from(g.wall);

  // ── openings ───────────────────────────────────────────────────────
  const close: Seg[] = [];
  const nearWall = ([x, y]: [number, number], hinge: [number, number]): boolean => walls.some((s) => toSeg(x, y, s) < 0.12 && toSeg(hinge[0], hinge[1], s) > 0.3);
  for (const d of doors) {
    const [a, b] = [nearWall(d.a, d.c), nearWall(d.b, d.c)];
    if (a || !b) close.push([...d.c, ...d.a]);
    if (b || !a) close.push([...d.c, ...d.b]);
  }
  const jambs = used.filter(({ s, box }) => {
    const L = Math.hypot(s[2] - s[0], s[3] - s[1]);
    return !box && L >= 0.05 && L <= 0.45;
  }).map((q) => q.s);
  const free = (x: number, y: number): boolean => {
    const c = g.at(x, y);
    return c >= 0 && open[c] === 0;
  };
  for (const s of jambs) {
    const L = Math.hypot(s[2] - s[0], s[3] - s[1]);
    const [nx, ny] = [(s[3] - s[1]) / L, -(s[2] - s[0]) / L];
    const [mx, my] = [(s[0] + s[2]) / 2, (s[1] + s[3]) / 2];
    for (const sign of [1, -1]) {
      let d = 1.6 * cell;
      while (d <= 2.05 && free(mx + sign * nx * d, my + sign * ny * d)) d += cell / 2;
      if (d < 0.5 || d > 2.05) continue;
      const [hx, hy] = [mx + sign * nx * d, my + sign * ny * d];
      const facing = jambs.some((q) => q !== s && Math.hypot((q[0] + q[2]) / 2 - hx, (q[1] + q[3]) / 2 - hy) < 0.12 && Math.abs((q[2] - q[0]) * nx + (q[3] - q[1]) * ny) < 0.05);
      if (!facing && d > 1.15) continue;
      const r = d + cell;
      for (const [x, y] of [[s[0], s[1]], [s[2], s[3]]]) close.push([x, y, x + sign * nx * r, y + sign * ny * r]);
    }
  }
  // walls drawn as one line: two loose ends in line with each other
  const count = new Map<string, number>();
  const key = (x: number, y: number): string => `${Math.round(x / 0.03)},${Math.round(y / 0.03)}`;
  for (const s of walls) for (const q of [key(s[0], s[1]), key(s[2], s[3])]) count.set(q, (count.get(q) ?? 0) + 1);
  const ends = walls.filter((s) => Math.hypot(s[2] - s[0], s[3] - s[1]) > 0.45).flatMap((s) => {
    const L = Math.hypot(s[2] - s[0], s[3] - s[1]);
    const [ux, uy] = [(s[2] - s[0]) / L, (s[3] - s[1]) / L];
    return [{ x: s[0], y: s[1], ux: -ux, uy: -uy }, { x: s[2], y: s[3], ux, uy }].filter((q) => count.get(key(q.x, q.y)) === 1);
  });
  if (ends.length < 4000) {
    for (const a of ends) {
      let hit: Seg | null = null;
      let bd = 1.6;
      for (const b of ends) {
        const d = (b.x - a.x) * a.ux + (b.y - a.y) * a.uy;
        if (d > 0.4 && d < bd && Math.abs((b.x - a.x) * a.uy - (b.y - a.y) * a.ux) < 0.06 && a.ux * b.ux + a.uy * b.uy < -0.99) [bd, hit] = [d, [a.x, a.y, b.x, b.y]];
      }
      if (hit) close.push(hit);
    }
  }
  for (const s of close) g.line(s);
  const guides = [...walls, ...close].filter((s) => Math.hypot(s[2] - s[0], s[3] - s[1]) > 0.02);

  // ── enclosed areas ─────────────────────────────────────────────────
  const { w, h, wall } = g;
  const label = new Int32Array(w * h);
  // distance to the walls in cells, city blocks with diagonals
  const dist = new Float32Array(w * h);
  for (let i = 0; i < dist.length; i++) dist[i] = wall[i] ? 0 : 1e6;
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
    const c = j * w + i;
    dist[c] = Math.min(dist[c], dist[c - 1] + 1, dist[c - w] + 1, dist[c - w - 1] + 1.4, dist[c - w + 1] + 1.4);
  }
  for (let j = h - 2; j > 0; j--) for (let i = w - 2; i > 0; i--) {
    const c = j * w + i;
    dist[c] = Math.min(dist[c], dist[c + 1] + 1, dist[c + w] + 1, dist[c + w + 1] + 1.4, dist[c + w - 1] + 1.4);
  }
  const queue = new Int32Array(w * h);
  const found: { room: FoundRoom; id: number; m: number[] }[] = [];
  let id = 0;
  for (let c0 = 0; c0 < label.length; c0++) {
    if (wall[c0] || label[c0]) continue;
    id++;
    let [head, tail, wide] = [0, 0, 0];
    let [i0, j0, i1, j1] = [w, h, 0, 0];
    queue[tail++] = c0;
    label[c0] = id;
    while (head < tail) {
      const c = queue[head++];
      const [i, j] = [c % w, Math.floor(c / w)];
      if (i < i0) i0 = i;
      if (i > i1) i1 = i;
      if (j < j0) j0 = j;
      if (j > j1) j1 = j;
      if (dist[c] > wide) wide = dist[c];
      for (const q of [i > 0 ? c - 1 : -1, i < w - 1 ? c + 1 : -1, j > 0 ? c - w : -1, j < h - 1 ? c + w : -1]) {
        if (q >= 0 && !wall[q] && !label[q]) {
          label[q] = id;
          queue[tail++] = q;
        }
      }
    }
    const area = tail * cell * cell;
    const half = wide * cell;
    // the outside, the gap between two wall lines, a window frame
    if (i0 === 0 || j0 === 0 || area < 0.2 || half < 0.18 || (half < 0.35 && area > 24 * half * half)) continue;

    // swing lines of doors leave a slit: grow and shrink by two cells
    const pad = 4;
    const [mw, mh] = [i1 - i0 + 1 + 2 * pad, j1 - j0 + 1 + 2 * pad];
    let mask = new Uint8Array(mw * mh);
    for (let q = 0; q < tail; q++) mask[(Math.floor(queue[q] / w) - j0 + pad) * mw + (queue[q] % w) - i0 + pad] = 1;
    const step = (grow: 0 | 1): void => {
      const out = Uint8Array.from(mask);
      for (let j = 1; j < mh - 1; j++) for (let i = 1; i < mw - 1; i++) {
        const c = j * mw + i;
        if (mask[c] !== grow && (mask[c - 1] === grow || mask[c + 1] === grow || mask[c - mw] === grow || mask[c + mw] === grow)) out[c] = grow;
      }
      mask = out;
    };
    step(1);
    step(1);
    step(0);
    step(0);
    const rough = simplify(outline(mask, mw, mh), 1.5).map((v, n) => (n % 2 ? g.y0 + (v + j0 - pad) * cell : g.x0 + (v + i0 - pad) * cell));
    if (rough.length < 6) continue;
    const poly = onWalls(rough, guides, cell);
    const exact = areaOf(poly);
    const m = poly.length >= 6 && Math.abs(exact - areaOf(rough)) < 0.1 * area + 0.3 ? poly : rough;
    found.push({ id, m, room: { polygon: m.map((v) => v / k), name: '', kind: 'other', areaM2: areaOf(m), check: 'no name' } });
  }

  // ── names ──────────────────────────────────────────────────────────
  const names = new Map<number, string[]>();
  for (const t of texts) {
    // a text starts left of its room when the room is small: try its place, then a little to the right and up
    const at = [[0, 0], [0.25, 0.1], [0.25, -0.1], [0.5, 0]].map(([dx, dy]) => found.find((f) => inside(f.m, t.x + dx, t.y + dy))).find(Boolean);
    if (at) names.set(at.id, [...(names.get(at.id) ?? []), t.t]);
    else if (kindOf(t.t) !== 'other') result.open.push({ name: t.t, x: t.x / k, y: t.y / k });
  }
  let blank = 0;
  for (const f of found) {
    const all = names.get(f.id) ?? [];
    const known = all.filter((t) => kindOf(t) !== 'other');
    const kinds = [...new Set(known.map(kindOf))];
    if (known.length) {
      f.room.kind = kindOf(known[0]);
      f.room.name = kinds.length === 1 ? known[0] : kinds.map((q) => known.find((t) => kindOf(t) === q)).join(' / ');
      f.room.check = kinds.length > 1 ? 'several names' : undefined;
    } else {
      f.room.name = all[0] ?? `Room ${++blank}`;
      f.room.check = all[0] ? undefined : 'no name';
    }
  }
  result.rooms = found.map((f) => f.room);
  return result;
}
