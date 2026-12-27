/** Finds the plumbing fixtures of an architectural plan from the names and sizes of its blocks. */
import type { DxfEntity } from '../../store/projectStore';
import { FIXTURES } from '../plumbing/codes';
import type { FixtureType } from '../plumbing/plTypes';
import { centreOf, inside, type FoundRoom } from './rooms';
import { ROOM_KINDS } from './kinds';

/** Fixture types with their block names and the possible side lengths, m. */
const NAMES: [FixtureType, RegExp, [min: number, max: number]][] = [
  ['urinal', /urinal|مبول/i, [0.2, 0.8]],
  ['bidet', /bidet|بيديه|شطاف/i, [0.25, 0.8]],
  ['wc', /(?:^|[^a-z])w\.?c(?![a-z])|toilet|water ?closet|commode|closet.*(?:seat|tank)|مرحاض|قاعدة/i, [0.3, 0.95]],
  ['dw', /dish.?wash|(?:^|[^a-z])dw(?![a-z])/i, [0.4, 0.8]],
  ['wm', /wash(?:ing|er)?.?mach|clothes.?wash|laundry.?mach|(?:^|[^a-z])wm(?![a-z])|غسالة/i, [0.4, 0.9]],
  ['bath', /bath.?tub|(?:^|[^a-z])(?:tub|bath|jacuzzi)(?![a-z])|بانيو/i, [0.6, 2.2]],
  ['shower', /shower|(?:^|[^a-z])shwr(?![a-z])|دش/i, [0.6, 1.8]],
  ['mop', /mop|service.?sink|janitor/i, [0.3, 1]],
  ['sink', /kitchen.?sink|sink.*(?:kit|double|bowl|drain)|(?:^|[^a-z])(?:ks|sink)(?![a-z])|مجلى/i, [0.35, 1.7]],
  ['lav', /lav|basin|(?:^|[^a-z])(?:wb|whb|lvt)(?![a-z])|vanity|حوض/i, [0.25, 1.6]],
  ['df', /drink|water.?cooler/i, [0.2, 0.8]],
  ['heater', /water.?heater|(?:^|[^a-z])(?:ewh|heater|geyser)(?![a-z])|سخان/i, [0.2, 0.9]],
  ['fd', /floor.?drain|(?:^|[^a-z])(?:fd|gully|gulley)(?![a-z])/i, [0.05, 0.5]]
];
const SANITARY = /sanit|plumb|fixt|toilet|wc|صحي/i;
/** These lie in the floor or hang free of a side. */
const NO_BACK = new Set<FixtureType>(['fd', 'gd', 'rd']);

export function fixtureOfName(name: string): FixtureType | null {
  // bound references put the file name before the block name
  const n = name.replace(/^.*(?:\$\d+\$|\|)/, '').replace(/[_-]+/g, ' ');
  return NAMES.find(([, r]) => r.test(n))?.[0] ?? null;
}

export interface BlockGroup { name: string; count: number; w: number; d: number; guess: FixtureType | null }
interface Box { name: string; layer: string; x: number; y: number; c: [number, number][] }

const boxesOf = (blocks: readonly DxfEntity[], k: number): Box[] =>
  blocks.map((b) => {
    const c = [0, 2, 4, 6].map((i): [number, number] => [b.points![i] * k, b.points![i + 1] * k]);
    return { name: b.text ?? '', layer: b.layer ?? '0', c, x: (c[0][0] + c[2][0]) / 2, y: (c[0][1] + c[2][1]) / 2 };
  });
const sizeOf = (b: Box): [number, number] => [Math.hypot(b.c[1][0] - b.c[0][0], b.c[1][1] - b.c[0][1]), Math.hypot(b.c[2][0] - b.c[1][0], b.c[2][1] - b.c[1][1])];
const fits = (type: FixtureType, b: Box): boolean => {
  const [lo, hi] = NAMES.find(([t]) => t === type)?.[2] ?? [0.05, 2.5];
  const [w, d] = sizeOf(b);
  return Math.min(w, d) >= Math.min(lo, 0.3) && Math.max(w, d) <= hi && Math.max(w, d) >= lo;
};

/** Block names that are, or may be, fixtures: known names first, then unknown blocks in wet rooms and on sanitary layers. */
export function blockGroups(blocks: readonly DxfEntity[], metresPerUnit: number, rooms: readonly FoundRoom[]): BlockGroup[] {
  const wet = rooms.filter((r) => ['bathroom', 'toilet', 'kitchen', 'laundry'].includes(r.kind)).map((r) => r.polygon.map((v) => v * metresPerUnit));
  const out = new Map<string, BlockGroup>();
  for (const b of boxesOf(blocks, metresPerUnit)) {
    const [w, d] = sizeOf(b);
    if (Math.max(w, d) > 2.5 || Math.max(w, d) < 0.05 || /door|window|باب|شباك/i.test(b.name)) continue;
    const type = fixtureOfName(b.name);
    const guess = type && fits(type, b) ? type : null;
    if (!guess && !SANITARY.test(b.layer) && !wet.some((r) => inside(r, b.x, b.y))) continue;
    const g = out.get(b.name) ?? { name: b.name, count: 0, w: Math.round(w * 100) / 100, d: Math.round(d * 100) / 100, guess };
    g.count++;
    g.guess ??= guess;
    out.set(b.name, g);
  }
  return [...out.values()].sort((a, b) => Number(!a.guess) - Number(!b.guess) || b.count - a.count);
}

export interface FoundFixture { type: FixtureType; x: number; y: number; rot: number }

/** Fixtures in metres, y down as on the plumbing canvas. The back is the side next to a wall of the room. */
export function placeFixtures(blocks: readonly DxfEntity[], metresPerUnit: number, types: Readonly<Record<string, FixtureType | null>>, rooms: readonly FoundRoom[]): FoundFixture[] {
  const polys = rooms.map((r) => r.polygon.map((v) => v * metresPerUnit));
  const out: FoundFixture[] = [];
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  // the largest box first, so that a fixture nested in a fixture block does not count twice
  const list = boxesOf(blocks, metresPerUnit).filter((b) => types[b.name]).sort((a, b) => sizeOf(b)[0] * sizeOf(b)[1] - sizeOf(a)[0] * sizeOf(a)[1]);
  const taken: { type: FixtureType; c: number[] }[] = [];
  for (const b of list) {
    const type = types[b.name]!;
    const corners = b.c.flat();
    if (taken.some((t) => t.type === type && inside(t.c, b.x, b.y))) continue;
    taken.push({ type, c: corners });
    if (NO_BACK.has(type)) {
      out.push({ type, x: r3(b.x), y: r3(b.y), rot: 0 });
      continue;
    }
    const poly = polys.find((p) => inside(p, b.x, b.y));
    const [w, d] = sizeOf(b);
    const def = FIXTURES[type];
    // the back of a long fixture follows its shape: narrow for a closet, wide for a bath
    const wideBack = def.w > def.d * 1.15 ? true : def.d > def.w * 1.15 ? false : null;
    const sides = [0, 1, 2, 3].map((i) => {
      const [p, q] = [b.c[i], b.c[(i + 1) % 4]];
      const [mx, my] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const L = Math.hypot(mx - b.x, my - b.y) || 1;
      const [nx, ny] = [(mx - b.x) / L, (my - b.y) / L];
      const own = i % 2 === 0 ? w : d;
      const other = i % 2 === 0 ? d : w;
      const wrong = wideBack !== null && Math.abs(own - other) > 0.1 * Math.max(own, other) && own > other !== wideBack;
      return { mx, my, nx, ny, gap: (poly ? gapTo(poly, mx, my, nx, ny) : 1) + (wrong ? 5 : 0) };
    });
    const s = sides.reduce((a, q) => (q.gap < a.gap - 0.01 ? q : a));
    const rot = (Math.atan2(s.nx, -s.ny) * 180) / Math.PI;
    out.push({ type, x: r3(s.mx - (s.nx * def.d) / 2), y: r3(s.my - (s.ny * def.d) / 2), rot: (Math.round(((rot % 360) + 360) * 10) / 10) % 360 });
  }
  return out;
}

/** Way from a side of the block straight out to the wall. */
function gapTo(poly: readonly number[], x: number, y: number, nx: number, ny: number): number {
  let best = 4;
  // start inside the block: its back can lie on or behind the wall face
  const [ox, oy] = [x - 0.15 * nx, y - 0.15 * ny];
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const [ex, ey] = [poly[i] - poly[j], poly[i + 1] - poly[j + 1]];
    const k = nx * ey - ny * ex;
    if (Math.abs(k) < 1e-9) continue;
    const t = ((poly[j] - ox) * ey - (poly[j + 1] - oy) * ex) / k;
    const u = ((poly[j] - ox) * ny - (poly[j + 1] - oy) * nx) / k;
    if (t >= 0 && u >= 0 && u <= 1) best = Math.min(best, Math.max(0, t - 0.15));
  }
  return best;
}

/** Rooms on the plan that are pipe shafts. */
export const shaftPoints = (rooms: readonly FoundRoom[], metresPerUnit: number): { x: number; y: number; name: string }[] =>
  rooms.filter((r) => r.kind === 'shaft').map((r) => {
    const c = centreOf(r.polygon);
    return { x: Math.round(c.x * metresPerUnit * 1000) / 1000, y: Math.round(c.y * metresPerUnit * 1000) / 1000, name: r.name || ROOM_KINDS.shaft.label };
  });
