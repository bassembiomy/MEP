import { SteppedDuctSection } from './steppedDuctRouter';

/** Absolute roughness of galvanised steel duct, medium smooth, ft (ASHRAE Fundamentals, Duct Design, Table 1). */
const ROUGHNESS_FT = 0.0003;

/** Duct friction in in. w.g. / 100 ft, rounded to 0.001. */
export function calculateFrictionRatePer100Ft(cfm: number, equivalentDiameterIn: number): number {
  return parseFloat(frictionRate(cfm, equivalentDiameterIn).toFixed(3));
}

/**
 * Friction of galvanised duct (in. w.g. / 100 ft), not rounded. The only friction relation in the HVAC engines:
 * Darcy equation with the Altshul-Tsal friction factor and standard air (ASHRAE Fundamentals, Duct Design, Eq. 19 to 21).
 */
export function frictionRate(cfm: number, equivalentDiameterIn: number): number {
  if (cfm <= 0 || equivalentDiameterIn <= 0) return 0;
  const d = equivalentDiameterIn;
  const velocity = cfm / ((Math.PI * d * d) / 576);
  const reynolds = 8.56 * d * velocity;
  const f0 = 0.11 * Math.pow((12 * ROUGHNESS_FT) / d + 68 / reynolds, 0.25);
  const f = f0 >= 0.018 ? f0 : 0.85 * f0 + 0.0028;
  return ((12 * f * 100) / d) * 0.075 * Math.pow(velocity / 1097, 2);
}

/** Smallest equivalent round diameter (in) that keeps the friction rate at or below the target. */
export function diameterForFriction(cfm: number, targetPer100Ft: number): number {
  if (cfm <= 0) return 0;
  const target = Math.max(0.01, targetPer100Ft);
  let lo = 0.5;
  let hi = 400;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (frictionRate(cfm, mid) > target) lo = mid;
    else hi = mid;
  }
  return hi;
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
