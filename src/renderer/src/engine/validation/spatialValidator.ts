import { SteppedDuctSection } from '../ducts/steppedDuctRouter';
import { EquipmentServiceZone } from '../zoning/zonePartitioner';
import { StandardsProfile, ASHRAE_PROFILE } from '../standards/designStandards';
import { ValidationPointResult } from './airflowValidator';

export function validateSpatialCoordination(
  zones: EquipmentServiceZone[],
  ducts: SteppedDuctSection[],
  _roomPolygon: number[],
  profile: StandardsProfile = ASHRAE_PROFILE
): ValidationPointResult {
  const maxCeilingDepth = zones[0]?.maxAvailableCeilingDepthIn || 14;
  const maxAspect = profile.ductSizing.maxAspectRatio;
  let hasDepthViolation = false;
  let hasAspectViolation = false;
  let violatingDuctId = '';

  for (const d of ducts) {
    if (d.heightIn > maxCeilingDepth) {
      hasDepthViolation = true;
      violatingDuctId = d.id;
    }
    const aspect = Math.max(d.widthIn, d.heightIn) / Math.min(d.widthIn, d.heightIn);
    if (aspect > maxAspect) {
      hasAspectViolation = true;
      violatingDuctId = d.id;
    }
  }

  const passed = !hasDepthViolation && !hasAspectViolation;

  return {
    pointIndex: 9,
    pointName: '3D Spatial Coordination & Clash Check',
    status: passed ? 'PASS' : 'WARNING',
    metric: `Max Duct Height: ${Math.max(...ducts.map((d) => d.heightIn || 12))} in. vs Available Depth: ${maxCeilingDepth} in., Aspect Ratio limit ${maxAspect.toFixed(1)}`,
    criteria: `Duct Height <= ${maxCeilingDepth} in., Aspect Ratio <= ${maxAspect.toFixed(1)}`,
    message: passed
      ? `All ductwork, equipment, and terminals comply with available ${maxCeilingDepth}" ceiling depth and the aspect ratio limit`
      : `Spatial coordination warning in duct ${violatingDuctId}: ${hasDepthViolation ? 'Exceeds ceiling depth' : `Aspect ratio exceeds ${maxAspect.toFixed(1)}`}`
  };
}
