/** Stacks, risers and rain leaders run through every floor: none of them may pass through a fixture. */
import { FIXTURES } from './codes';
import { WASTE_BESIDE, dropPoint, riserPoint } from './floors';
import type { Fixture, PlumbingProject, Point, Shaft } from './plTypes';

/** Half of a stack with its hubs, and the room to work on it, m. */
const PIPE = 0.1;

/** Distance from a point to the outline of a fixture, 0 inside it. */
export function toFixture(f: Fixture, q: Point): number {
  const a = (f.rot * Math.PI) / 180;
  const [dx, dy] = [q.x - f.x, q.y - f.y];
  const [u, v] = [dx * Math.cos(a) + dy * Math.sin(a), -dx * Math.sin(a) + dy * Math.cos(a)];
  const { w, d } = FIXTURES[f.type];
  return Math.hypot(Math.max(0, Math.abs(u) - w / 2), Math.max(0, Math.abs(v) - d / 2));
}

const DRAINS = new Set(['fd', 'rd', 'gd']);
/** The first fixture that a vertical pipe at one of these points runs through. */
export function inTheWay(p: PlumbingProject, points: readonly Point[], clear = PIPE): { fixture: Fixture; level: string } | null {
  for (const l of p.levels) for (const f of l.fixtures) if (!(l.use === 'roof' && f.type === 'rd') && points.some((q) => toFixture(f, q) < (DRAINS.has(f.type) ? clear + 0.05 : clear) || (!DRAINS.has(f.type) && (['cold', 'hot'] as const).some((v) => { const t = dropPoint(f, v); return Math.hypot(t.x - q.x, t.y - q.y) < clear + 0.02; })))) return { fixture: f, level: l.name };
  return null;
}

/** Places of the vertical pipes of a shaft. */
export function shaftPoints(p: PlumbingProject, s: Shaft): Point[] {
  const drain = riserPoint(s, 'drain');
  return [riserPoint(s, 'cold'), drain, ...(p.settings.hot === 'central' ? [riserPoint(s, 'hot'), riserPoint(s, 'return')] : []), ...(p.settings.drainage === 'two-pipe' ? [{ x: drain.x + WASTE_BESIDE, y: drain.y }] : [])];
}

/** Nearest place, within 2 m, where the pipes of the shaft pass every floor beside the fixtures. */
export function freeShaft(p: PlumbingProject, s: Shaft): Point | null {
  const others = p.shafts.filter((q) => q.id !== s.id);
  for (let r = 0.1; r <= 2; r += 0.1) for (let k = 0; k < 16; k++) {
    const q = { x: Math.round((s.x + r * Math.cos((k * Math.PI) / 8)) * 100) / 100, y: Math.round((s.y + r * Math.sin((k * Math.PI) / 8)) * 100) / 100 };
    if (!others.some((o) => Math.hypot(o.x - q.x, o.y - q.y) < 1) && !inTheWay(p, shaftPoints(p, { ...s, ...q }))) return q;
  }
  return null;
}

export const blockedShafts = (p: PlumbingProject): { shaft: Shaft; fixture: Fixture; level: string }[] => p.shafts.flatMap((shaft) => { const hit = inTheWay(p, shaftPoints(p, shaft)); return hit ? [{ shaft, ...hit }] : []; });

/** The project with the blocked shafts at their nearest free places. */
export function withFreeShafts(p: PlumbingProject): PlumbingProject {
  return blockedShafts(p).reduce((q, { shaft }) => { const to = freeShaft(q, shaft); return to ? { ...q, shafts: q.shafts.map((s) => (s.id === shaft.id ? { ...s, ...to } : s)) } : q; }, p);
}
