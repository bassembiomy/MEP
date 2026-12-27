/** Ducts and units beside a sprinkler that hang lower than its deflector keep a part of the floor dry. */
import type { BimElement, ModelNote, V2 } from './bimTypes';
import { boundsOf } from './bimTypes';
import { polyDist, segDist } from './geom2';

/** NFPA 13-2019 Table 10.2.7.1.2, standard spray: from this distance to the side of the obstruction (m), the deflector may be so far above its bottom (m). */
const BEAM: readonly (readonly [number, number])[] = [[0, 0], [0.3, 0.065], [0.45, 0.09], [0.6, 0.14], [0.75, 0.19], [0.9, 0.24], [1.1, 0.3], [1.2, 0.35], [1.4, 0.415], [1.5, 0.45], [1.7, 0.5], [1.8, 0.6], [2, 0.75], [2.1, 0.875]];
export const SPRAY_REF = 'NFPA 13-2019 Table 10.2.7.1.2';
export const allowedAbove = (distance: number): number => BEAM.reduce((a, [d, b]) => (distance >= d - 1e-6 ? b : a), 0);

const HANGS = new Set(['duct', 'duct-fitting', 'flex-duct', 'damper', 'unit']);
/** What can stand in the spray: bodies of the air system that hang at the ceiling. */
export const sprayBlocks = (elements: readonly BimElement[]): BimElement[] => elements.filter((e) => e.disc === 'HVAC' && HANGS.has(e.cat));

function side(e: BimElement, p: V2): { d: number; bottom: number } {
  let d = Infinity;
  for (const q of e.parts) d = Math.min(d, q.k === 'prism' ? polyDist(p, q.pts) : Math.max(0, segDist(p, [q.a[0], q.a[1]], [q.b[0], q.b[1]]) - q.r));
  return { d, bottom: boundsOf(e.parts)[2] };
}

/** The first body that blocks the spray of a deflector at this height. Bodies over the deflector and those that stand on the floor below 1.5 m do not count. */
export function blockedBy(p: V2, deflector: number, floor: number, blocks: readonly BimElement[]): BimElement | null {
  for (const e of blocks) {
    const b = boundsOf(e.parts);
    if (b[2] >= deflector || b[5] < deflector - 0.6 || b[2] < floor + 1.5) continue;
    if (p[0] < b[0] - 2.3 || p[0] > b[3] + 2.3 || p[1] < b[1] - 2.3 || p[1] > b[4] + 2.3) continue;
    const { d, bottom } = side(e, p);
    if (deflector - bottom > allowedAbove(d) + 0.005) return e;
  }
  return null;
}

export const deflectorOf = (e: BimElement): number => boundsOf(e.parts)[2];

type Sprayed = { elements: readonly BimElement[]; levels: readonly { id: string; name: string; elev: number }[]; rooms: readonly { levelId: string; pts: V2[] }[] };
/** Sprinklers with something in their spray, with what it is. */
export function blockedHeads(m: Sprayed): { head: BimElement; by: BimElement }[] {
  const out: { head: BimElement; by: BimElement }[] = [];
  for (const l of m.levels) {
    const heads = m.elements.filter((e) => e.cat === 'sprinkler' && e.levelId === l.id);
    if (!heads.length) continue;
    const blocks = sprayBlocks(m.elements.filter((e) => e.levelId === l.id));
    const at = (e: BimElement): V2 => { const q = e.parts[0]; return q.k === 'rod' ? [q.a[0], q.a[1]] : [0, 0]; };
    const rooms = m.rooms.filter((r) => r.levelId === l.id);
    const roomOf = (p: V2): number => rooms.findIndex((r) => polyDist(p, r.pts) === 0);
    for (const h of heads) {
      const p = at(h);
      const room = roomOf(p);
      // a duct behind the wall of the room is in no one's way
      const near = blocks.filter((e) => { const b = boundsOf(e.parts); return room < 0 || roomOf([(b[0] + b[3]) / 2, (b[1] + b[4]) / 2]) === room; });
      const by = blockedBy(p, deflectorOf(h), l.elev, near);
      if (by) out.push({ head: h, by });
    }
  }
  return out;
}

export function sprayNotes(m: Sprayed): ModelNote[] {
  const notes: ModelNote[] = [];
  const all = blockedHeads(m);
  for (const l of m.levels) {
    const dry = all.filter((q) => q.head.levelId === l.id);
    if (dry.length) notes.push({ status: 'WARN', text: `${l.name}: ${dry.length} sprinkler${dry.length > 1 ? 's have' : ' has'} a duct or unit in the spray, lower than the deflector and too near. Coordinate automatically moves the heads that have a free place within their spacing; for the others raise the duct above the ceiling, move the head, or place heads on both sides of an obstruction up to 1.2 m wide.`, ref: SPRAY_REF });
  }
  return notes;
}
