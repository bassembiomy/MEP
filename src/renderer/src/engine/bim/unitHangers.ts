/** Threaded rods of ceiling units stand beside the pipes and ducts above them: a rod in the way slides along the side of the unit. */
import type { BimElement, Part, V2 } from './bimTypes';
import { PlacedParts } from './clash';
import { polyDist } from './geom2';

export function clearRods(elements: BimElement[]): void {
  const hung = elements.map((e, i) => ({ e, i })).filter(({ e }) => e.cat === 'unit' && e.parts[0].k === 'prism' && e.parts.some((q) => q.k === 'rod' && q.r < 0.012));
  if (!hung.length) return;
  const units = new Set(hung.map((h) => h.e));
  const others = new PlacedParts(elements.filter((e) => !units.has(e) && e.cat !== 'wall' && e.cat !== 'support' && e.cat !== 'slab'), 0.01);
  for (const { e, i } of hung) {
    const body = e.parts[0];
    if (body.k !== 'prism') continue;
    const free = (part: Part): boolean => !others.count([{ ...e, nets: [], parts: [part] }], false, 1);
    let moved = false;
    const parts = e.parts.map((part): Part => {
      if (part.k !== 'rod' || part.r >= 0.012 || Math.hypot(part.a[0] - part.b[0], part.a[1] - part.b[1]) > 0.001 || free(part)) return part;
      const off = polyDist([part.a[0], part.a[1]], body.pts);
      // places beside every side of the unit, the nearest first
      const spots = body.pts.flatMap((p, n): V2[] => {
        const q = body.pts[(n + 1) % body.pts.length];
        const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (l < 0.2) return [];
        const [u, v] = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
        return Array.from({ length: Math.floor((l - 0.08) / 0.05) + 1 }, (_, k) => 0.04 + k * 0.05).flatMap((t) => [off, -off].map((o): V2 => [p[0] + u * t - v * o, p[1] + v * t + u * o]));
      }).filter((q) => polyDist(q, body.pts) > 0.005).sort((p, q) => Math.hypot(p[0] - part.a[0], p[1] - part.a[1]) - Math.hypot(q[0] - part.a[0], q[1] - part.a[1]));
      for (const at of spots) {
        if (Math.hypot(at[0] - part.a[0], at[1] - part.a[1]) > 0.45) break;
        const next: typeof part = { ...part, a: [at[0], at[1], part.a[2]], b: [at[0], at[1], part.b[2]] };
        if (free({ ...next, r: part.r + 0.015 })) { moved = true; return next; }
      }
      return part;
    });
    if (moved) elements[i] = { ...e, parts };
  }
}
