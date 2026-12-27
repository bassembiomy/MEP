/** Puts an imported floor plan on the HVAC canvas at its real size: canvas pixels, y down, top left corner at 0,0. */
import type { BoundingBox, DxfEntity } from '../../store/projectStore';

export const CAD_UNITS = [
  { id: 'mm', label: 'Millimetres', metres: 0.001 },
  { id: 'cm', label: 'Centimetres', metres: 0.01 },
  { id: 'm', label: 'Metres', metres: 1 },
  { id: 'in', label: 'Inches', metres: 0.0254 },
  { id: 'ft', label: 'Feet', metres: 0.3048 }
] as const;
export type CadUnit = (typeof CAD_UNITS)[number]['id'];
export const metresOf = (u: CadUnit): number => CAD_UNITS.find((q) => q.id === u)!.metres;

/** $INSUNITS codes. */
const INSUNITS: Record<number, CadUnit> = { 1: 'in', 2: 'ft', 4: 'mm', 5: 'cm', 6: 'm' };

/** Unit of the file. `sure` is false when the file does not say, or says something that gives an impossible building. */
export function guessCadUnit(insUnits: number | null, bbox: BoundingBox): { unit: CadUnit; sure: boolean } {
  const size = Math.max(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY);
  const plausible = (u: CadUnit): boolean => size * metresOf(u) >= 3 && size * metresOf(u) <= 1000;
  const named = insUnits === null ? undefined : INSUNITS[insUnits];
  if (named && plausible(named)) return { unit: named, sure: true };
  const order: CadUnit[] = ['mm', 'm', 'cm', 'ft', 'in'];
  // a building is mostly 8 to 250 m long
  const usual = order.find((u) => size * metresOf(u) >= 8 && size * metresOf(u) <= 250);
  return { unit: usual ?? order.find(plausible) ?? 'mm', sure: false };
}

/** Points of a plan times f and fy, moved by dx and dy. */
export function mapPlan(entities: readonly DxfEntity[], f: number, fy: number, dx: number, dy: number): DxfEntity[] {
  return entities.map((e) => ({
    ...e,
    ...(e.x === undefined ? {} : { x: e.x * f + dx }),
    ...(e.y === undefined ? {} : { y: e.y * fy + dy }),
    ...(e.radius === undefined ? {} : { radius: e.radius * f }),
    ...(e.points ? { points: e.points.map((v, i) => (i % 2 === 0 ? v * f + dx : v * fy + dy)) } : {})
  }));
}

/** CAD coordinates (y up) to canvas pixels. */
export function placeUnderlay(entities: readonly DxfEntity[], bbox: BoundingBox, unit: CadUnit, pxPerMetre: number): { entities: DxfEntity[]; bbox: BoundingBox } {
  const f = metresOf(unit) * pxPerMetre;
  return {
    entities: mapPlan(entities, f, -f, -bbox.minX * f, bbox.maxY * f),
    bbox: { minX: 0, minY: 0, maxX: (bbox.maxX - bbox.minX) * f, maxY: (bbox.maxY - bbox.minY) * f }
  };
}

/** The user corrects the unit: the plan is resized about its corner. */
export function rescaleUnderlay(entities: readonly DxfEntity[], bbox: BoundingBox, from: CadUnit, to: CadUnit): { entities: DxfEntity[]; bbox: BoundingBox } {
  const f = metresOf(to) / metresOf(from);
  return { entities: mapPlan(entities, f, f, 0, 0), bbox: { minX: bbox.minX * f, minY: bbox.minY * f, maxX: bbox.maxX * f, maxY: bbox.maxY * f } };
}
