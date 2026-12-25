/**
 * Runs the air distribution engine on a drawn zone: drawing pixels to feet and project units to IP on the way in,
 * feet back to pixels on the way out.
 */
import type { ProjectMetadata, Zone } from '../store/projectStore';
import { convertDesignResultToZonePayload, executeAirDistributionDesign, type AirDistributionDesignResult } from './airDistributionEngine';
import { calculateZoneLoad, zoneLoadInIp } from './loadCalc';
import { pixelsPerFoot } from './units';
import { withReturnAir } from './hvacEdit/moveParts';

const ODU_CLEARANCE_FT = 4;
const ODU_SPACING_FT = 5;

export function designAirDistributionForZone(zone: Zone, project: ProjectMetadata): {
  design: AirDistributionDesignResult;
  payload: ReturnType<typeof convertDesignResultToZonePayload> & { systemType: NonNullable<Zone['systemType']> };
} {
  const px = pixelsPerFoot(project);
  // this engine always designs ductwork: a cassette or wall unit cannot carry it
  const systemType = zone.systemType === 'cassette' || zone.systemType === 'high-wall' ? 'concealed' : zone.systemType || 'concealed';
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
    systemType,
    mountingWallSide: 'east',
    maxAvailableCeilingDepthIn: 14,
    ...(zone.exteriorSides ? { exteriorWalls: zone.exteriorSides.map((side) => ({ side, glassRatio: zone.glazingRatio ?? 0 })) } : {})
  });

  const ft = convertDesignResultToZonePayload(design);
  const p = <T extends { x: number; y: number }>(q: T): T => ({ ...q, x: Math.round(q.x * px), y: Math.round(q.y * px) });
  // a packaged unit has its condenser on board
  const outdoorUnitPositions = (systemType === 'packaged' ? [] : design.serviceZones).map((_, i) => ({
    x: Math.round(minX + (ODU_SPACING_FT / 2 + i * ODU_SPACING_FT) * px),
    y: Math.round(maxY + ODU_CLEARANCE_FT * px)
  }));
  const payload = {
      ...ft,
      systemType,
      diffusers: ft.diffusers.map((d) => ({ ...d, ...p(d) })),
      ducts: ft.ducts.map((d) => ({ ...d, points: d.points.map((v) => Math.round(v * px)) })) as typeof ft.ducts,
      unitPos: p(ft.unitPos),
      unitPositions: ft.unitPositions.map((q) => p(q)),
      outdoorUnitPositions,
      outdoorUnitPos: outdoorUnitPositions[0]
  };
  // return grilles get their own ductwork unless the project takes return air through the ceiling void
  const built = withReturnAir({ ...zone, ...payload }, project, zone.returnAir ?? project.returnAir ?? 'ducted');
  return { design, payload: { ...payload, ducts: built.ducts as typeof ft.ducts } };
}
