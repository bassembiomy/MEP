import { SteppedDuctSection } from './steppedDuctRouter';

/**
 * Calculates duct friction loss in in. w.g. / 100 ft using the standard ASHRAE duct friction equation
 * frictionLossPer100Ft = 0.109136 * (CFM^1.9) / (De^5.02)
 */
export function calculateFrictionRatePer100Ft(cfm: number, equivalentDiameterIn: number): number {
  return parseFloat(frictionRate(cfm, equivalentDiameterIn).toFixed(3));
}

/** Friction of galvanised duct (in. w.g. / 100 ft), not rounded. The only friction relation in the HVAC engines. */
export function frictionRate(cfm: number, equivalentDiameterIn: number): number {
  if (cfm <= 0 || equivalentDiameterIn <= 0) return 0;
  return (0.109136 * Math.pow(cfm, 1.9)) / Math.pow(equivalentDiameterIn, 5.02);
}

/** Smallest equivalent round diameter (in) that keeps the friction rate at or below the target. */
export function diameterForFriction(cfm: number, targetPer100Ft: number): number {
  return Math.pow((0.109136 * Math.pow(Math.max(0, cfm), 1.9)) / Math.max(0.01, targetPer100Ft), 1 / 5.02);
}

/** Huebscher equivalent round diameter of a rectangular duct (in). */
export function equivalentDiameter(widthIn: number, heightIn: number): number {
  if (widthIn <= 0 || heightIn <= 0) return 0;
  return (1.3 * Math.pow(widthIn * heightIn, 0.625)) / Math.pow(widthIn + heightIn, 0.25);
}

/**
 * Calculates total section friction loss given length in feet
 */
export function calculateDuctFrictionLoss(section: SteppedDuctSection): number {
  const dx = section.endPoint.x - section.startPoint.x;
  const dy = section.endPoint.y - section.startPoint.y;
  const lengthFt = Math.hypot(dx, dy);

  return parseFloat(((section.frictionLossPer100Ft * lengthFt) / 100).toFixed(4));
}
