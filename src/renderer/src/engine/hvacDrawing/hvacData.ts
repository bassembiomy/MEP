/** Numbers printed on the HVAC sheets, read from the same engines as the panels. */
import type { DuctSegment, ProjectMetadata, Zone } from '../../store/projectStore';
import { STANDARD_DIFFUSER_CATALOG, STANDARD_DUCT_TYPES, STANDARD_EQUIPMENT_CATALOG } from '../hvacCatalogs';
import { SMACNA_GAUGE_TABLE } from '../knowledgeBase';
import { type LoadResult, calculateZoneLoad, zoneLoadInIp } from '../loadCalc';
import { solveDirectedNetworkStaticPressure } from '../staticPressureCalc';
import type { EquipmentCatalogItem } from '../types';
import { isReturn } from './tags';
import { BTUH_PER_W, pixelsPerFoot } from '../units';
export { flowForDisplay, flowUnit, pixelsPerFoot } from '../units';

export type ZoneLoads = LoadResult;
/** Loads in Btu/h, CFM and square feet. */
export const zoneLoads = (z: Zone, project: ProjectMetadata): ZoneLoads => zoneLoadInIp(calculateZoneLoad(z, project), project.units);

export const heatText = (btuh: number, metric: boolean): string => (metric ? (btuh / BTUH_PER_W / 1000).toFixed(1) : (btuh / 1000).toFixed(1));
export const pressureText = (inWg: number, metric: boolean): string => (metric ? String(Math.round(inWg * 249.089)) : inWg.toFixed(2));

export const catalogOf = (z: Zone): EquipmentCatalogItem | undefined => STANDARD_EQUIPMENT_CATALOG.find((e) => e.model === z.catalogModel);

/** Design supply airflow: what the terminals deliver, or the calculated need when the room has no design yet. */
export const supplyFlow = (z: Zone, load: ZoneLoads): number => z.diffusers.filter((d) => !isReturn(d)).reduce((a, d) => a + d.cfm, 0) || load.supplyCfm;

/** External static pressure the longest duct run needs, in. w.g.; null without ductwork. */
export function requiredEsp(z: Zone, project: ProjectMetadata): number | null {
  if (!z.ducts.some((d) => d.type !== 'return')) return null;
  return solveDirectedNetworkStaticPressure(z.ducts, z.diffusers, STANDARD_DIFFUSER_CATALOG, STANDARD_DUCT_TYPES[0], pixelsPerFoot(project)).espRequiredInWg;
}

export interface DuctQuantity {
  service: string;
  sizeLabel: string;
  gauge: number;
  thicknessMm: number;
  lengthM: number;
  areaM2: number;
}

/** Straight duct by service and size (centre line length, no fittings or waste). */
export function ductQuantities(zones: readonly Zone[], project: ProjectMetadata): DuctQuantity[] {
  const ftPerPx = 1 / pixelsPerFoot(project);
  const rows = new Map<string, DuctQuantity>();
  const length = (d: DuctSegment): number => {
    let l = 0;
    for (let i = 0; i + 3 < d.points.length; i += 2) l += Math.hypot(d.points[i + 2] - d.points[i], d.points[i + 3] - d.points[i + 1]);
    return l * ftPerPx * 0.3048;
  };
  for (const d of zones.flatMap((z) => z.ducts)) {
    const service = d.type === 'return' ? 'RETURN' : 'SUPPLY';
    const sizeLabel = d.sizeLabel.replace(/\s*\(R\)/, '');
    const key = `${service}|${sizeLabel}`;
    const g = SMACNA_GAUGE_TABLE.find((r) => Math.max(d.widthIn, d.heightIn) <= r.maxDimension)!;
    const row = rows.get(key) ?? { service, sizeLabel, gauge: g.gauge, thicknessMm: g.thicknessMm, lengthM: 0, areaM2: 0 };
    const l = length(d);
    row.lengthM += l;
    row.areaM2 += l * (d.shape === 'round' && d.diameterIn ? Math.PI * d.diameterIn : 2 * (d.widthIn + d.heightIn)) * 0.025;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.service.localeCompare(a.service) || b.areaM2 / b.lengthM - a.areaM2 / a.lengthM);
}
