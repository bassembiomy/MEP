/** Numbers printed on the HVAC sheets, read from the same engines as the panels. */
import type { DuctSegment, ProjectMetadata, Zone } from '../../store/projectStore';
import { STANDARD_DIFFUSER_CATALOG, STANDARD_DUCT_TYPES, STANDARD_EQUIPMENT_CATALOG } from '../hvacCatalogs';
import { SMACNA_GAUGE_TABLE } from '../knowledgeBase';
import { type LoadResult, calculateZoneLoad, zoneLoadInIp } from '../loadCalc';
import { solveDirectedNetworkStaticPressure } from '../staticPressureCalc';
import type { EquipmentCatalogItem } from '../types';
import { isReturn } from './tags';
import { mmPerPixel, zoneDuctGeometry } from './components';
import { BTUH_PER_W, pixelsPerFoot } from '../units';
export { flowForDisplay, flowUnit, pixelsPerFoot } from '../units';

export type ZoneLoads = LoadResult;
/** Loads in Btu/h, CFM and square feet. */
export const zoneLoads = (z: Zone, project: ProjectMetadata): ZoneLoads => zoneLoadInIp(calculateZoneLoad(z, project), project.units);

export const heatText = (btuh: number, metric: boolean): string => (metric ? (btuh / BTUH_PER_W / 1000).toFixed(1) : (btuh / 1000).toFixed(1));
export const pressureText = (inWg: number, metric: boolean): string => (metric ? String(Math.round(inWg * 249.089)) : inWg.toFixed(2));

export const catalogOf = (z: Zone): EquipmentCatalogItem | undefined => STANDARD_EQUIPMENT_CATALOG.find((e) => e.model === z.catalogModel);

/** Design supply airflow: what the terminals deliver, or the calculated need when the room has no design yet. */
export const supplyFlow = (z: Zone, load: ZoneLoads): number => z.diffusers.filter((d) => !isReturn(d)).reduce((a, d) => a + d.cfm, 0) || z.freeSupply || load.supplyCfm;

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

/** Straight sheet metal duct by service and size, between the fittings (no waste). */
export function ductQuantities(zones: readonly Zone[], project: ProjectMetadata): DuctQuantity[] {
  const k = mmPerPixel(project);
  const rows = new Map<string, DuctQuantity>();
  const straight = new Map<DuctSegment, number>();
  for (const z of zones) {
    const lengths = new Map<string, number>();
    for (const p of zoneDuctGeometry(z, project, (x, y) => [x * k, y * k]).pieces) if (p.kind === 'straight') lengths.set(p.ductId, (lengths.get(p.ductId) ?? 0) + p.lengthMm / 1000);
    for (const d of z.ducts) if (lengths.has(d.id)) straight.set(d, lengths.get(d.id)!);
  }
  for (const [d, l] of straight) {
    const service = d.type === 'return' ? 'RETURN' : 'SUPPLY';
    const sizeLabel = d.sizeLabel.replace(/\s*\(R\)/, '');
    const key = `${service}|${sizeLabel}`;
    const g = SMACNA_GAUGE_TABLE.find((r) => Math.max(d.widthIn, d.heightIn) <= r.maxDimension)!;
    const row = rows.get(key) ?? { service, sizeLabel, gauge: g.gauge, thicknessMm: g.thicknessMm, lengthM: 0, areaM2: 0 };
    row.lengthM += l;
    row.areaM2 += l * (d.shape === 'round' && d.diameterIn ? Math.PI * d.diameterIn : 2 * (d.widthIn + d.heightIn)) * 0.025;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.service.localeCompare(a.service) || b.areaM2 / b.lengthM - a.areaM2 / a.lengthM);
}
