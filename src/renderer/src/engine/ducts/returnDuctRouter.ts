import { EquipmentServiceZone } from '../zoning/zonePartitioner';
import { CoordinatedAirTerminal } from '../terminals/terminalPlacer';
import { SteppedDuctSection } from './steppedDuctRouter';

export function routeReturnDucts(
  zone: EquipmentServiceZone,
  returnTerminals: CoordinatedAirTerminal[] = []
): SteppedDuctSection[] {
  const ducts: SteppedDuctSection[] = [];
  const eqPos = zone.equipmentPosition;
  const returnCfm = zone.returnCfm || Math.round(zone.supplyCfm * 0.88);

  // Return air comes through the ceiling void. The unit has a 3 ft return collar at right angles to the supply side,
  // on the side of the return grilles, so that it never lies on the supply duct.
  const alongX = eqPos.wallSide === 'north' || eqPos.wallSide === 'south';
  const k = alongX ? 'x' : 'y';
  const mean = returnTerminals.length ? returnTerminals.reduce((a, t) => a + t.position[k], 0) / returnTerminals.length : eqPos[k] - 1;
  const off = mean > eqPos[k] ? 3 : -3;
  const start = { x: eqPos.x + (alongX ? off : 0), y: eqPos.y + (alongX ? 0 : off) };
  ducts.push({
    id: `RDS-${zone.unitTag}-1`,
    unitId: zone.id,
    designControlMode: 'ai',
    systemType: 'return',
    role: 'main-trunk',
    startPoint: { x: parseFloat(start.x.toFixed(2)), y: parseFloat(start.y.toFixed(2)) },
    endPoint: { x: parseFloat(eqPos.x.toFixed(2)), y: parseFloat(eqPos.y.toFixed(2)) },
    airflowCfm: returnCfm,
    shape: 'rectangular',
    widthIn: 24,
    heightIn: 12,
    velocityFpm: 750,
    allowableVelocityFpm: 850,
    frictionLossPer100Ft: 0.05,
    fittingLossInWg: 0.015,
    totalSectionLossInWg: 0.02,
    ncRating: 22,
    connectedDiffuserCount: returnTerminals.length,
    connectedDiffusers: returnTerminals.map((t) => t.id),
    childDuctIds: []
  });

  return ducts;
}
