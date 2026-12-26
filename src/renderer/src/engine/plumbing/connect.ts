/** Which fixtures of a level have their pipes, and what is missing for the others. */
import { FIXTURES, dfuOf, tableSet, wsfuOf } from './codes';
import { INLET, dropPoint, heaterOf, onFixture, port } from './floors';
import type { Fixture, FloorPipe, PlLevel, PlumbingProject, Point } from './plTypes';

export interface LevelLinks {
  /** Fixtures that need the service, and those that have it. */
  cold: [need: number, have: number];
  hot: [need: number, have: number];
  drain: [need: number, have: number];
  /** Fixtures without a pipe that they need. */
  open: string[];
  noShaft: boolean;
  noHeater: boolean;
  /** Heaters that serve no fixture. */
  idle: string[];
}

export function levelLinks(p: PlumbingProject, l: PlLevel, pipes: readonly FloorPipe[]): LevelLinks {
  const set = tableSet(p.code, p.settings);
  const ends = { cold: new Set<string>(), hot: new Set<string>(), drain: new Set<string>() };
  const key = (q: Point): string => `${Math.round(q.x * 200)},${Math.round(q.y * 200)}`;
  for (const q of pipes) if (q.service === 'cold' || q.service === 'hot' || q.service === 'drain') { ends[q.service].add(key(q.a)); ends[q.service].add(key(q.b)); }
  const has = (f: Fixture, s: 'cold' | 'hot' | 'drain'): boolean => {
    const q = port(f, s);
    return [0, 0.0025, -0.0025].some((dx) => [0, 0.0025, -0.0025].some((dy) => ends[s].has(key({ x: q.x + dx, y: q.y + dy }))));
  };
  const local = p.settings.hot === 'local';
  const heaters = l.fixtures.filter((f) => f.type === 'heater');
  const busy = new Set(l.fixtures.map((f) => heaterOf(l, f, l.publicUse, set)?.id));
  const idle = heaters.filter((h) => !local || !busy.has(h.id)).map((h) => h.id);
  const out: LevelLinks = { cold: [0, 0], hot: [0, 0], drain: [0, 0], open: [], noShaft: l.fixtures.length > 0 && !p.shafts.length, noHeater: false, idle };
  for (const f of l.fixtures) {
    if (idle.includes(f.id)) continue;
    const need = { cold: wsfuOf(f.type, l.publicUse, set)[0] > 0 || f.type === 'heater', hot: p.settings.hot !== 'none' && wsfuOf(f.type, l.publicUse, set)[1] > 0, drain: dfuOf(f.type, l.publicUse, set) > 0 };
    let ok = true;
    for (const s of ['cold', 'hot', 'drain'] as const) if (need[s]) { out[s][0]++; if (has(f, s)) out[s][1]++; else ok = false; }
    if (!ok) out.open.push(f.id);
  }
  out.noHeater = local && !heaters.length && out.hot[0] > 0;
  return out;
}

/** Fixtures farther apart than this get their own heater, m. */
const REACH = 5;
/** Heaters for a level without them: over a water closet or a washer where there is one, else on the same wall beside a fixture. */
export function placeHeaters(p: PlumbingProject, l: PlLevel, id: () => string): Fixture[] {
  const set = tableSet(p.code, p.settings);
  const far = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
  const rest = l.fixtures.filter((f) => wsfuOf(f.type, l.publicUse, set)[1] > 0 && !l.fixtures.some((h) => h.type === 'heater' && far(h, f) <= REACH));
  const { w, d } = FIXTURES.heater;
  const out: Fixture[] = [];
  while (rest.length) {
    const group = [rest.shift()!];
    for (let i = rest.length - 1; i >= 0; i--) if (far(rest[i], group[0]) <= REACH) group.push(...rest.splice(i, 1));
    const low = l.fixtures.filter((f) => ['wc', 'wcv', 'bidet', 'wm', 'dw'].includes(f.type) && group.some((g) => far(f, g) <= REACH / 2));
    const at = (f: Fixture, u: number): Fixture => { const q = onFixture(f, u, d / 2 - FIXTURES[f.type].d / 2); return { id: id(), type: 'heater', x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000, rot: f.rot }; };
    const tall = [...l.fixtures.filter((f) => ['shower', 'heater'].includes(f.type)), ...out];
    const spots = [...low.map((f) => at(f, 0)), ...group.filter((f) => f.type !== 'shower').flatMap((f) => [1, -1].map((s) => at(f, (s * (FIXTURES[f.type].w + w)) / 2 + s * 0.05))), at(group[0], 0)];
    const clear = spots.filter((s) => tall.every((f) => far(f, s) > (Math.max(FIXTURES[f.type].w, FIXTURES[f.type].d) + w) / 2));
    const cost = (s: Fixture): number => group.reduce((a, g) => a + far(g, s), 0);
    const best = (clear.length ? clear : spots).reduce((a, b) => (cost(b) < cost(a) ? b : a));
    // a hand's width to the side where a drop of the heater would run in the drop of a fixture
    const drops = [...l.fixtures.filter((f) => INLET[f.type]), ...out].flatMap((f) => (['cold', 'hot'] as const).map((k) => ({ ...dropPoint(f, k), k })));
    const meets = (q: Fixture): number => (['cold', 'hot'] as const).reduce((a, k) => { const m = dropPoint(q, k); return a + drops.filter((v) => Math.hypot(v.x - m.x, v.y - m.y) < (v.k === k ? 0.045 : 0.07)).length; }, 0);
    const slide = (u: number): Fixture => { const q = onFixture(best, u, 0); return { ...best, x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 }; };
    out.push([0, 0.07, -0.07, 0.12, -0.12].map(slide).reduce((a, b) => (meets(b) < meets(a) ? b : a)));
  }
  return out;
}
