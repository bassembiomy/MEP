import { SMACNA_GAUGE_TABLE } from './knowledgeBase';
import { diameterForFriction, equivalentDiameter, frictionRate as ductFriction } from './ducts/ductPressureCalculator';

export interface DuctSize {
  widthIn: number;
  heightIn: number;
  equivalentRoundIn: number;
  velocityFpm: number;
  frictionRateInWgPer100Ft: number;
  aspectRatio: number;
  thicknessMm: number;
  gauge: number;
  isVelocityAcceptable: boolean;
}

/**
 * Sizes a rectangular duct using the Equal Friction method.
 * Sizing is in standard 2-inch increments with aspect ratio control.
 */
export function sizeDuct(
  cfm: number,
  frictionRate: number = 0.10,
  fixedHeight: number = 10,
  maxVelocityFpm: number = 1300
): DuctSize {
  if (cfm <= 0) {
    return {
      widthIn: 6,
      heightIn: fixedHeight,
      equivalentRoundIn: 0,
      velocityFpm: 0,
      frictionRateInWgPer100Ft: 0,
      aspectRatio: 1.0,
      thicknessMm: 0.55,
      gauge: 26,
      isVelocityAcceptable: true
    };
  }

  // 1. Equivalent round diameter for the friction target
  const De = diameterForFriction(cfm, frictionRate);

  // 2. Width in 2-inch steps for the given height; the height grows only to keep the aspect ratio
  const widthFor = (h: number): number => {
    let w = 6;
    while (w < 200 && equivalentDiameter(w, h) < De) w += 2;
    return w;
  };
  let H = fixedHeight;
  let width = widthFor(H);
  while (width / H > 3.5 && H < 24) {
    H += 2;
    width = widthFor(H);
  }
  const actualDe = equivalentDiameter(width, H);

  // 3. Calculate velocity (FPM) = CFM / Area (sqft)
  const areaSqFt = (width * H) / 144;
  const velocityFpm = Math.round(cfm / areaSqFt);

  // 4. Look up SMACNA gauge and thickness
  const maxDim = Math.max(width, H);
  const gaugeInfo = SMACNA_GAUGE_TABLE.find(g => maxDim <= g.maxDimension) || SMACNA_GAUGE_TABLE[SMACNA_GAUGE_TABLE.length - 1];

  return {
    widthIn: width,
    heightIn: H,
    equivalentRoundIn: Math.round(actualDe * 10) / 10,
    velocityFpm,
    frictionRateInWgPer100Ft: Math.round(ductFriction(cfm, actualDe) * 1000) / 1000,
    aspectRatio: Math.round((Math.max(width, H) / Math.min(width, H)) * 10) / 10,
    thicknessMm: gaugeInfo.thicknessMm,
    gauge: gaugeInfo.gauge,
    isVelocityAcceptable: velocityFpm <= maxVelocityFpm
  };
}

/**
 * Sizes a rectangular duct using the Constant Velocity method.
 */
export function sizeDuctConstantVelocity(
  cfm: number,
  targetVelocityFpm: number = 1000,
  fixedHeight: number = 10
): DuctSize {
  if (cfm <= 0) {
    return sizeDuct(0, 0.1, fixedHeight);
  }

  // Area required in sqft = CFM / targetVelocity
  const reqAreaSqFt = cfm / targetVelocityFpm;
  const reqAreaSqIn = reqAreaSqFt * 144;

  let H = fixedHeight;
  let width = Math.ceil(reqAreaSqIn / H / 2) * 2; // Nearest 2 inches
  width = Math.max(6, width);

  while (width / H > 3.5 && H < 24) {
    H += 2;
    width = Math.ceil(reqAreaSqIn / H / 2) * 2;
    width = Math.max(6, width);
  }

  const actualAreaSqFt = (width * H) / 144;
  const actualVelocityFpm = Math.round(cfm / actualAreaSqFt);
  
  // Back-calculate equivalent round diameter & friction rate
  const De = equivalentDiameter(width, H);
  const frictionRate = ductFriction(cfm, De);

  const maxDim = Math.max(width, H);
  const gaugeInfo = SMACNA_GAUGE_TABLE.find(g => maxDim <= g.maxDimension) || SMACNA_GAUGE_TABLE[SMACNA_GAUGE_TABLE.length - 1];

  return {
    widthIn: width,
    heightIn: H,
    equivalentRoundIn: Math.round(De * 10) / 10,
    velocityFpm: actualVelocityFpm,
    frictionRateInWgPer100Ft: Math.round(frictionRate * 1000) / 1000,
    aspectRatio: Math.round((Math.max(width, H) / Math.min(width, H)) * 10) / 10,
    thicknessMm: gaugeInfo.thicknessMm,
    gauge: gaugeInfo.gauge,
    isVelocityAcceptable: actualVelocityFpm <= targetVelocityFpm * 1.15
  };
}

/**
 * Sizes a round duct for a given airflow.
 */
export function sizeRoundDuct(
  cfm: number,
  frictionRate: number = 0.10,
  maxVelocityFpm: number = 1500
): { diameterIn: number; velocityFpm: number; isVelocityAcceptable: boolean } {
  if (cfm <= 0) return { diameterIn: 6, velocityFpm: 0, isVelocityAcceptable: true };

  const De = diameterForFriction(cfm, frictionRate);
  const diameterIn = Math.max(6, Math.ceil(De / 2) * 2); // 2-inch increments (6, 8, 10, 12, 14, 16...)

  const areaSqFt = (Math.PI * Math.pow(diameterIn / 2, 2)) / 144;
  const velocityFpm = Math.round(cfm / areaSqFt);

  return {
    diameterIn,
    velocityFpm,
    isVelocityAcceptable: velocityFpm <= maxVelocityFpm
  };
}

/**
 * Metric duct sizing helper
 */
export function sizeDuctMetric(
  flowLps: number,
  targetFrictionPaM: number = 1.0,
  fixedHeightMm: number = 250
): {
  widthMm: number;
  heightMm: number;
  velocityMs: number;
  thicknessMm: number;
} {
  const cfm = flowLps * 2.119;
  const frictionRate = targetFrictionPaM * 0.1224; // 1 Pa/m = 0.1224 in. w.g. per 100 ft
  const fixedHeightIn = fixedHeightMm / 25.4;

  const size = sizeDuct(cfm, frictionRate, fixedHeightIn);

  return {
    widthMm: Math.round((size.widthIn * 25.4) / 25) * 25, // Round to nearest 25 mm
    heightMm: Math.round((size.heightIn * 25.4) / 25) * 25,
    velocityMs: Math.round((size.velocityFpm * 0.00508) * 10) / 10,
    thicknessMm: size.thicknessMm
  };
}
