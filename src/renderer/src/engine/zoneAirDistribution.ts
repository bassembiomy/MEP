/**
 * Runs the air distribution engine on a drawn zone: drawing pixels to feet and project units to IP on the way in,
 * feet back to pixels on the way out.
 */
import type { ProjectMetadata, Zone } from '../store/projectStore';
import { convertDesignResultToZonePayload, executeAirDistributionDesign, type AirDistributionDesignResult } from './airDistributionEngine';
import { calculateZoneLoad, zoneLoadInIp } from './loadCalc';
import { pixelsPerFoot } from './units';

const ODU_CLEARANCE_FT = 4;
const ODU_SPACING_FT = 5;

export function designAirDistributionForZone(zone: Zone, project: ProjectMetadata): {
  design: AirDistributionDesignResult;
  payload: ReturnType<typeof convertDesignResultToZonePayload>;
} {
  const px = pixelsPerFoot(project);
  const load = zoneLoadInIp(calculateZoneLoad(zone, project), project.units);
  let minX = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < zone.points.length; i += 2) {
    minX = Math.min(minX, zone.points[i]);
    maxY = Math.max(maxY, zone.points[i + 1]);
  }
  const design = executeAirDistributionDesign({
    roomName: zone.name || 'Conditioned Space',
    roomPolygon: zone.points.map((v) => v / px),
    roomAreaSqFt: load.area,
    sensibleLoadBtu: load.sensibleLoad,
    totalLoadBtu: load.totalLoad,
    requiredCfm: load.supplyCfm,
    requiredOaCfm: load.vozCfm,
    occupancyCount: load.occupants,
    systemType: zone.systemType || 'concealed',
    mountingWallSide: 'east',
    maxAvailableCeilingDepthIn: 14,
    ...(zone.exteriorSides ? { exteriorWalls: zone.exteriorSides.map((side) => ({ side, glassRatio: zone.glazingRatio ?? 0 })) } : {})
  });

  const ft = convertDesignResultToZonePayload(design);
  const p = <T extends { x: number; y: number }>(q: T): T => ({ ...q, x: Math.round(q.x * px), y: Math.round(q.y * px) });
  const outdoorUnitPositions = design.serviceZones.map((_, i) => ({
    x: Math.round(minX + (ODU_SPACING_FT / 2 + i * ODU_SPACING_FT) * px),
    y: Math.round(maxY + ODU_CLEARANCE_FT * px)
  }));
  return {
    design,
    payload: {
      ...ft,
      diffusers: ft.diffusers.map((d) => ({ ...d, ...p(d) })),
      ducts: ft.ducts.map((d) => ({ ...d, points: d.points.map((v) => Math.round(v * px)) })) as typeof ft.ducts,
      unitPos: p(ft.unitPos),
      unitPositions: ft.unitPositions.map((q) => p(q)),
      outdoorUnitPositions,
      outdoorUnitPos: outdoorUnitPositions[0]
    }
  };
}
