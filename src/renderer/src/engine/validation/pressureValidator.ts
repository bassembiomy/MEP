import { EquipmentServiceZone } from '../zoning/zonePartitioner';
import { SteppedDuctSection } from '../ducts/steppedDuctRouter';
import { traceDuctPath } from '../ducts/ductPath';
import { ValidationPointResult } from './airflowValidator';
import { StandardsProfile, ASHRAE_PROFILE } from '../standards/designStandards';

const TERMINAL_DROP = 0.04;
const RETURN_GRILLE_DROP = 0.05;

/** ESP a unit needs: its longest supply path, its longest return path, terminal and grille, plus the safety margin. */
export function zoneRequiredEsp(zone: EquipmentServiceZone, ducts: SteppedDuctSection[], profile: StandardsProfile = ASHRAE_PROFILE): number {
  const longest = (supply: boolean): number => {
    const own = ducts
      .filter((d) => d.unitId === zone.id && (d.systemType === 'supply') === supply && d.systemType !== 'outdoor-air')
      .map((d) => ({ d, id: d.id, points: [d.startPoint.x, d.startPoint.y, d.endPoint.x, d.endPoint.y] }));
    return Math.max(0, ...own.map((o) => traceDuctPath(own, o.points[2], o.points[3], 0.5).reduce((sum, s) => {
      const len = Math.hypot(s.duct.points[2] - s.duct.points[0], s.duct.points[3] - s.duct.points[1]);
      return sum + s.duct.d.fittingLossInWg + (s.duct.d.frictionLossPer100Ft * Math.min(len, s.length)) / 100;
    }, 0)));
  };
  const raw = longest(true) + longest(false) + TERMINAL_DROP + RETURN_GRILLE_DROP;
  return parseFloat((raw * (1 + profile.tolerances.staticPressureSafetyMarginPercent / 100)).toFixed(3));
}

export function validateCriticalPathPressure(
  zones: EquipmentServiceZone[],
  ducts: SteppedDuctSection[],
  profile: StandardsProfile = ASHRAE_PROFILE
): ValidationPointResult {
  // every unit has its own fan: the one with the least spare pressure governs
  const units = zones.map((z) => ({ available: z.espInWg, required: zoneRequiredEsp(z, ducts, profile) }));
  const worst = units.reduce((m, u) => (u.available - u.required < m.available - m.required ? u : m), units[0] ?? { available: 0, required: 0 });
  const marginPercent = profile.tolerances.staticPressureSafetyMarginPercent;
  const totalWithSafetyMargin = worst.required;
  const availableEsp = worst.available;
  const passed = totalWithSafetyMargin <= availableEsp;

  return {
    pointIndex: 7,
    pointName: 'Static Pressure & ESP Margin',
    status: passed ? 'PASS' : 'WARNING',
    metric: `Critical Path Total: ${totalWithSafetyMargin.toFixed(3)} in. wg (incl ${marginPercent}% margin) vs Available Fan ESP: ${availableEsp.toFixed(2)} in. wg`,
    criteria: 'Total Critical Path Loss + Safety Margin <= Equipment Rated ESP',
    message: passed
      ? `Equipment fan ESP (${availableEsp} in. wg) provides ${(availableEsp - totalWithSafetyMargin).toFixed(3)} in. wg excess static pressure margin`
      : `Critical path pressure loss ${totalWithSafetyMargin} in. wg exceeds fan ESP ${availableEsp} in. wg (upsize ducts or select high-static unit)`
  };
}
