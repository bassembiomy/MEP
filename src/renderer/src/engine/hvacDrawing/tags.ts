/** Equipment and terminal tags, the same on the canvas, the plans and the schedules. */
import type { Diffuser, Zone } from '../../store/projectStore';

type Pos = { x: number; y: number };
export const ductless = (z: Zone): boolean => (z.systemType === 'cassette' || z.systemType === 'high-wall') && z.ducts.length === 0;
/** Cassettes and wall units can be stored as terminals of the room: then those are the units. */
export const unitTerminals = (z: Zone): Diffuser[] => (ductless(z) ? z.diffusers.filter((d) => d.type !== 'return' && d.type !== 'exhaust') : []);
export const unitsOf = (z: Zone): Pos[] => (unitTerminals(z).length ? unitTerminals(z) : z.unitPositions?.length ? z.unitPositions : z.unitPos ? [z.unitPos] : []);
/** Chilled water units have no condensing unit. */
export const outdoorUnitsOf = (z: Zone): Pos[] => (z.systemType === 'fcu' || z.systemType === 'ahu' ? [] : z.outdoorUnitPositions?.length ? z.outdoorUnitPositions : z.outdoorUnitPos ? [z.outdoorUnitPos] : []);

const two = (n: number): string => String(n).padStart(2, '0');

/** Indoor unit tags of every zone, numbered through the whole project. */
export function unitTags(zones: readonly Zone[]): Map<string, string[]> {
  const next: Record<string, number> = {};
  return new Map(
    zones.map((z) => {
      const p = z.systemType === 'packaged' ? 'RTU' : z.systemType === 'ahu' ? 'AHU' : 'FCU';
      return [z.id, unitsOf(z).map(() => `${p}-${two((next[p] = (next[p] ?? 0) + 1))}`)];
    })
  );
}

export function outdoorTags(zones: readonly Zone[]): Map<string, string[]> {
  let n = 0;
  return new Map(zones.map((z) => [z.id, z.systemType === 'packaged' ? [] : outdoorUnitsOf(z).map(() => `CU-${two(++n)}`)]));
}

export const isReturn = (d: Diffuser): boolean => d.type === 'return' || d.type === 'exhaust';
/** Terminals drawn as air devices: the outlet of a cassette or wall unit is the unit itself. */
export const terminalsOf = (z: Zone): Diffuser[] => (ductless(z) ? [] : z.diffusers.filter((d) => d.type !== 'cassette' && d.type !== 'high-wall'));

/** One type mark per kind and size: SD-1, SD-2, RG-1. */
export function terminalMarks(zones: readonly Zone[]): Map<string, string> {
  const marks = new Map<string, string>();
  const count = { SD: 0, RG: 0 };
  for (const z of zones) {
    for (const d of terminalsOf(z)) {
      const key = terminalKey(d);
      const p = isReturn(d) ? 'RG' : 'SD';
      if (!marks.has(key)) marks.set(key, `${p}-${++count[p]}`);
    }
  }
  return marks;
}
export const terminalKey = (d: Diffuser): string => `${isReturn(d) ? 'R' : 'S'}|${d.size}`;

/** '12"x10" (R)' in the project's units; metric sizes are the nominal 25 mm per inch. */
export function sizeText(label: string, metric: boolean): string {
  const n = [...label.replace(/\(.*?\)/g, '').matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  if (n.length === 0) return label;
  const round = /[øØ⌀]|round/i.test(label);
  // projects saved by older versions hold some duct sizes in millimetres, without an inch mark
  const inMm = !/["\u2033]|in/.test(label) && Math.max(...n) > 60;
  const v = n.slice(0, 2).map((q) => (inMm ? (metric ? q : Math.round(q / 25)) : metric ? Math.round(q * 25) : q));
  return `${round ? '%%c' : ''}${v.join('x')}${metric ? '' : ' in'}`;
}
