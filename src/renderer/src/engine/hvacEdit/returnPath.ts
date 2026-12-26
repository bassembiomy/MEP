/** Return ducts for rooms where the first place of the grilles leaves no way for them: the grilles move, or one larger grille takes the air of several. */
import type { Diffuser, ProjectMetadata, Zone } from '../../store/projectStore';
import { boxAt, boxInRoom, overlaps } from './plan';
import { mmPerPixel, terminalWidthMm } from '../hvacDrawing/components';
import { ductless, isReturn, unitsOf } from '../hvacDrawing/tags';
import { layoutClashes, ownership, reroute } from './moveParts';

interface Spot { x: number; y: number }
/** 400 fpm through a grille with 80 % free area. */
const FACE_FPM = 320;
const FACES = [12, 15, 18, 24];
const MOST_TRIES = 70;

/** Return grilles that no return duct touches. */
export function looseReturns(z: Zone, project: ProjectMetadata): Diffuser[] {
  if (ductless(z) || !z.ducts.some((d) => d.type !== 'return')) return [];
  const near = 130 / mmPerPixel(project);
  const ducts = z.ducts.filter((d) => d.type === 'return');
  return z.diffusers.filter((t) => isReturn(t) && !ducts.some((d) => d.points.some((_, k) => k % 2 === 0 && Math.hypot(d.points[k] - t.x, d.points[k + 1] - t.y) <= near)));
}

/** Units of a ducted room that have no return grille of their own. */
export function unitsWithoutReturn(z: Zone, project: ProjectMetadata): number {
  const own = ownership(z, project);
  const served = new Set(z.diffusers.filter(isReturn).map((d) => own.terminals.get(d.id)));
  return unitsOf(z).filter((_, i) => !served.has(i) && !z.freeReturn?.includes(i)).length;
}

/** A ducted room without return grilles, or with grilles that lack their duct. */
export function lacksReturn(z: Zone, project: ProjectMetadata): boolean {
  if (ductless(z) || !z.ducts.some((d) => d.type !== 'return')) return false;
  if (!z.diffusers.some(isReturn)) return unitsWithoutReturn(z, project) > 0;
  return (z.returnAir ?? project.returnAir ?? 'ducted') === 'ducted' && looseReturns(z, project).length > 0;
}

/** Floor standing units that no return duct reaches take the room air through the grille in their own casing: a ceiling grille cannot feed them. */
export function withFreeReturns(z: Zone, project: ProjectMetadata): Zone {
  if (!['packaged', 'ahu'].includes(z.systemType ?? '')) return z;
  // a stub at the unit that no diffuser is connected to is no supply duct
  const reach = 300 / mmPerPixel(project);
  const blows = z.diffusers.filter((d) => !isReturn(d));
  const stub = blows.length > 0 && !z.ducts.some((d) => d.type === 'branch' || (d.type !== 'return' && blows.some((t) => d.points.some((_, k) => k % 2 === 0 && Math.hypot(d.points[k] - t.x, d.points[k + 1] - t.y) <= reach + terminalWidthMm(t.size) / 2 / mmPerPixel(project)))));
  if (stub || !z.ducts.some((d) => d.type !== 'return')) {
    // not even a supply duct fits: the units blow straight into the room
    const cfm = z.diffusers.filter((d) => !isReturn(d)).reduce((a, d) => a + d.cfm, 0) || z.freeSupply;
    return cfm && unitsOf(z).length ? { ...z, diffusers: [], ducts: [], freeSupply: cfm, freeReturn: unitsOf(z).map((_, i) => i) } : z;
  }
  if (z.freeSupply) return withFreeReturns({ ...z, freeSupply: undefined }, project);
  if ((z.returnAir ?? project.returnAir ?? 'ducted') !== 'ducted') return z;
  const own = ownership(z, project);
  const loose = new Set(looseReturns(z, project).map((d) => d.id));
  const left = z.diffusers.filter((d) => !loose.has(d.id));
  const fed = new Set(left.filter(isReturn).map((d) => own.terminals.get(d.id)));
  const free = unitsOf(z).flatMap((_, i) => (fed.has(i) ? [] : [i]));
  if (!free.length) return z.freeReturn ? { ...z, freeReturn: undefined } : z;
  // pieces of a return duct that end nowhere go with the grilles
  const ducts = z.ducts.filter((d) => d.type !== 'return' || !free.includes(own.ducts.get(d.id) ?? -1));
  return { ...z, diffusers: left, ducts, freeReturn: free };
}

/** The room with its return air drawn: grilles where there are none, and their ducts. The supply stays as it is; also for rooms arranged by hand. */
export function completeReturn(z: Zone, project: ProjectMetadata): Zone {
  if (z.isDiffusersLocked || z.isDuctLocked || !lacksReturn(z, project)) return z;
  if (z.diffusers.some(isReturn)) return withFreeReturns(ducted(z, project), project);
  const own = ownership(z, project);
  const units = unitsOf(z);
  // return air of 90 % of the supply, as in new designs; the rest leaves as exhaust and leakage
  const added = units.flatMap((u, i): Diffuser[] => {
    const cfm = Math.round(z.diffusers.filter((d) => own.terminals.get(d.id) === i).reduce((a, d) => a + d.cfm, 0) * 0.9);
    const face = FACES.find((f) => f >= Math.sqrt((cfm / FACE_FPM) * 144)) ?? 24;
    return cfm > 0 ? [{ id: `RAG-${z.id}-${i + 1}`, x: u.x, y: u.y, cfm, size: `${face}"x${face}"`, type: 'return', throwT50Ft: 0, deltaPInWg: 0.025 }] : [];
  });
  let out = z;
  for (const g of added) {
    const from = { ...out, diffusers: [...out.diffusers, g] };
    const i = added.indexOf(g);
    let next = (z.returnAir ?? project.returnAir ?? 'ducted') === 'ducted' ? place(from, project, i, [g], 'ducted') : from;
    if (next === from) next = place(from, project, i, [g], 'plenum');
    if (next !== from) out = next;
  }
  return withFreeReturns(out, project);
}

/** Return ducts that leave the room or meet a unit, and grilles under a supply duct. */
export const badReturns = (z: Zone, project: ProjectMetadata): number => layoutClashes(z, project).filter((c) => c.key.startsWith('return-') || (c.key.startsWith('duct-terminal|') && z.diffusers.some((d) => isReturn(d) && c.key.endsWith(`|${d.id}`)))).length;

/** The room with a duct to every return grille where one fits; the same room when none does. */
export function withReturnDucts(z: Zone, project: ProjectMetadata): Zone {
  if (z.manualLayout || z.isDiffusersLocked || z.isDuctLocked || (z.returnAir ?? project.returnAir ?? 'ducted') !== 'ducted') return z;
  return ducted(z, project);
}

function ducted(z: Zone, project: ProjectMetadata): Zone {
  let out = z;
  for (let i = 0; i < unitsOf(z).length; i++) {
    const own = ownership(out, project);
    const mine = out.diffusers.filter((d) => isReturn(d) && own.terminals.get(d.id) === i);
    const loose = new Set(looseReturns(out, project).map((d) => d.id));
    if (mine.some((d) => loose.has(d.id)) || (mine.length && badReturns(out, project))) {
      const next = place(out, project, i, mine, 'ducted');
      // no way for a duct: the grille at least leaves the place under a supply duct, and the ceiling void takes the air
      out = next === out && badReturns(out, project) ? place(out, project, i, mine, 'plenum') : next;
    }
  }
  return out;
}

function place(z: Zone, project: ProjectMetadata, unit: number, mine: Diffuser[], by: 'ducted' | 'plenum'): Zone {
  const mm = mmPerPixel(project);
  const u = unitsOf(z)[unit];
  const flow = mine.reduce((a, d) => a + d.cfm, 0);
  const rest = z.diffusers.filter((d) => !mine.includes(d));
  const before = layoutClashes(z, project).length;
  const half = (size: string): number => terminalWidthMm(size) / 2 / mm;
  const xs = z.points.filter((_, k) => k % 2 === 0);
  const ys = z.points.filter((_, k) => k % 2 === 1);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const least = Math.max(1, Math.ceil(flow / (FACE_FPM * 4)));
  const units = unitsOf(z);
  for (const n of [...new Set([mine.length, least])].filter((q) => q <= 2 && q >= least)) {
    const cfm = Math.round(flow / n);
    const need = Math.sqrt((cfm / FACE_FPM) * 144);
    const old = Math.max(...mine.map((d) => terminalWidthMm(d.size) / 25.4));
    const face = FACES.find((f) => f >= need && (n < mine.length || f >= old - 2)) ?? 24;
    const size = `${face}"x${face}"`;
    const h = half(size);
    const step = Math.max(300 / mm, (x1 - x0) / 24, (y1 - y0) / 24);
    const spots: { p: Spot; cost: number }[] = [];
    // lines through the unit first: a straight duct needs the least room
    const line = (from: number, to: number, on: number): number[] => { const q = [on]; for (let v = from + h + 100 / mm; v <= to - h - 100 / mm; v += step) q.push(v); return q; };
    for (const x of line(x0, x1, u.x)) for (const y of line(y0, y1, u.y)) {
      const p = { x: Math.round(x), y: Math.round(y) };
      const b = boxAt(p, h);
      if (!boxInRoom(boxAt(p, h + 50 / mm), z.points) || rest.some((d) => overlaps(b, boxAt(d, half(d.size) + 100 / mm)))) continue;
      if (units.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < h + 600 / mm)) continue;
      // away from the supply, near the place it had
      const gap = Math.min(...rest.filter((d) => !isReturn(d)).map((d) => Math.hypot(d.x - p.x, d.y - p.y)));
      spots.push({ p, cost: Math.max(0, 1500 / mm - gap) * 4 + Math.min(...mine.map((d) => Math.hypot(d.x - p.x, d.y - p.y))) + (p.x === u.x || p.y === u.y ? 0 : 500 / mm) });
    }
    spots.sort((a, b) => a.cost - b.cost);
    // spread over the room instead of many next to each other
    const chosen: Spot[] = [];
    for (const apart of [1200, 600, 0]) for (const { p } of spots) if (chosen.length < MOST_TRIES && !chosen.includes(p) && chosen.every((q) => Math.hypot(p.x - q.x, p.y - q.y) * mm >= apart)) chosen.push(p);
    const sets: Spot[][] = n === 1 ? chosen.map((p) => [p]) : chosen.slice(0, 14).flatMap((p, a) => chosen.slice(a + 1, 14).filter((q) => Math.hypot(p.x - q.x, p.y - q.y) * mm > 1200).map((q) => [p, q])).slice(0, MOST_TRIES);
    for (const set of sets) {
      const made = set.map((p, k): Diffuser => ({ ...mine[k], ...p, cfm, size }));
      const next = { ...z, diffusers: [...rest, ...made] };
      const own = ownership(z, project);
      made.forEach((d) => own.terminals.set(d.id, unit));
      const routed = reroute(next, project, own, [unit], false, by);
      // the supply stays as it is
      const zone = { ...next, ducts: [...z.ducts.filter((d) => d.type !== 'return' || own.ducts.get(d.id) !== unit), ...routed.ducts.filter((d) => d.type === 'return' && own.ducts.get(d.id) === unit && !z.ducts.includes(d))] };
      if ((by === 'plenum' || !looseReturns(zone, project).some((d) => made.some((q) => q.id === d.id))) && layoutClashes(zone, project).length <= before && !badReturns(zone, project)) return zone;
    }
  }
  return z;
}
