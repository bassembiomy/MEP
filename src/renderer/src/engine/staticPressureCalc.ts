import {
  PressureLossSegment,
  CriticalPathResult,
  FanOperatingPointResult,
  BranchBalancingItem,
  EquipmentCatalogItem,
  DiffuserCatalogItem,
  DuctTypeItem
} from './types';
import { STANDARD_FITTING_LOSSES } from './hvacCatalogs';
import type { DuctSegment } from '../store/projectStore';
import type { DiffuserPos } from './diffuserPlacer';
import { equivalentDiameter, frictionRate } from './ducts/ductPressureCalculator';
import { traceDuctPath, type PathStep } from './ducts/ductPath';

/**
 * Air density in lb/ft³ at standard sea level conditions (70°F, 29.92 in.Hg) = 0.075 lb/ft³
 */
export const STANDARD_AIR_DENSITY = 0.075;

/**
 * Calculates velocity pressure (in. wg) from air velocity (FPM) and relative density
 */
export function calculateVelocityPressure(velocityFpm: number, airDensityRatio: number = 1.0): number {
  if (velocityFpm <= 0) return 0;
  return Math.pow(velocityFpm / 4005, 2) * airDensityRatio;
}

/**
 * Calculates straight duct friction loss (in. wg)
 */
export function calculateStraightDuctLoss(
  cfm: number,
  widthIn: number,
  heightIn: number,
  lengthFt: number,
  frictionRatePer100Ft: number = 0.10
): { deltaPInWg: number; velocityFpm: number; velocityPressureInWg: number } {
  if (cfm <= 0 || widthIn <= 0 || heightIn <= 0 || lengthFt <= 0) {
    return { deltaPInWg: 0, velocityFpm: 0, velocityPressureInWg: 0 };
  }

  const areaSqFt = (widthIn * heightIn) / 144;
  const velocityFpm = cfm / areaSqFt;
  const velocityPressureInWg = calculateVelocityPressure(velocityFpm);
  const deltaPInWg = (frictionRatePer100Ft * lengthFt) / 100;

  return {
    deltaPInWg: Math.round(deltaPInWg * 1000) / 1000,
    velocityFpm: Math.round(velocityFpm),
    velocityPressureInWg: Math.round(velocityPressureInWg * 1000) / 1000
  };
}

/**
 * Calculates fitting dynamic loss (in. wg) using K-factor
 */
export function calculateFittingLoss(
  fittingKey: string,
  velocityFpm: number,
  airDensityRatio: number = 1.0
): { deltaPInWg: number; velocityPressureInWg: number; lossCoefficientK: number } {
  const fittingDef = STANDARD_FITTING_LOSSES[fittingKey];
  const velocityPressure = calculateVelocityPressure(velocityFpm, airDensityRatio);

  if (!fittingDef) {
    return { deltaPInWg: 0, velocityPressureInWg: velocityPressure, lossCoefficientK: 0 };
  }

  let deltaP = 0;
  if (fittingDef.fixedLossInWg !== undefined && fittingDef.fixedLossInWg > 0) {
    deltaP = fittingDef.fixedLossInWg;
  } else {
    deltaP = fittingDef.lossCoefficientK * velocityPressure;
  }

  return {
    deltaPInWg: Math.round(deltaP * 1000) / 1000,
    velocityPressureInWg: Math.round(velocityPressure * 1000) / 1000,
    lossCoefficientK: fittingDef.lossCoefficientK
  };
}

/** Pressure drop of a supply terminal: its own catalog value, else interpolated from the catalog at its airflow. */
function terminalLoss(dif: DiffuserPos, catalog: DiffuserCatalogItem[]): number {
  if (dif.deltaPInWg !== undefined && dif.deltaPInWg > 0) return dif.deltaPInWg;
  const item = catalog.find((c) => c.maxCfm >= dif.cfm) || catalog[catalog.length - 1];
  const t = [...(item?.performanceTable ?? [])].sort((a, b) => a.cfm - b.cfm);
  if (t.length === 0) return 0.035;
  if (dif.cfm <= t[0].cfm) return t[0].deltaPInWg;
  for (let i = 0; i + 1 < t.length; i++) {
    if (dif.cfm <= t[i + 1].cfm) {
      const f = (dif.cfm - t[i].cfm) / (t[i + 1].cfm - t[i].cfm);
      return t[i].deltaPInWg + f * (t[i + 1].deltaPInWg - t[i].deltaPInWg);
    }
  }
  return t[t.length - 1].deltaPInWg;
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Straight friction (actual, from size and airflow) and fittings of a traced path, added to `out`. Returns the loss. */
function addPathSegments(steps: PathStep<DuctSegment>[], pxPerFt: number, start: number, prefix: string, out: PressureLossSegment[]): number {
  let cumulative = start;
  steps.forEach(({ duct, length }, i) => {
    const lenFt = Math.max(1, length / pxPerFt);
    const round = duct.shape === 'round' && duct.diameterIn;
    const de = round ? (duct.diameterIn as number) : equivalentDiameter(duct.widthIn, duct.heightIn);
    const area = round ? (Math.PI * de * de) / 576 : (duct.widthIn * duct.heightIn) / 144;
    const velocity = area > 0 ? duct.cfm / area : 0;
    const loss = (frictionRate(duct.cfm, de) * lenFt) / 100;
    cumulative += loss;
    out.push({
      id: `${prefix}-${duct.id}`,
      type: 'straight-duct',
      name: `${duct.type === 'return' ? 'Return' : duct.type.toUpperCase()} Duct ${round ? `Ø${de}"` : `${duct.widthIn}"x${duct.heightIn}"`} (${Math.round(lenFt)} ft)`,
      cfm: duct.cfm,
      velocityFpm: Math.round(velocity),
      velocityPressureInWg: r3(calculateVelocityPressure(velocity)),
      lengthFt: Math.round(lenFt * 10) / 10,
      deltaPInWg: r3(loss),
      cumulativePInWg: r3(cumulative)
    });
    if (i === 0) return;
    // a branch leaves through a take-off; the trunk goes on through a reducer
    const key = duct.type === 'branch' ? 'branch-tee' : 'reducer';
    const fit = calculateFittingLoss(key, velocity);
    cumulative += fit.deltaPInWg;
    out.push({
      id: `${prefix.replace('duct', 'fit')}-${duct.id}`,
      type: 'fitting',
      name: STANDARD_FITTING_LOSSES[key].name,
      cfm: duct.cfm,
      velocityFpm: Math.round(velocity),
      velocityPressureInWg: fit.velocityPressureInWg,
      lossCoefficientK: fit.lossCoefficientK,
      deltaPInWg: fit.deltaPInWg,
      cumulativePInWg: r3(cumulative)
    });
  });
  return cumulative - start;
}

/**
 * Pressure loss of every supply path (unit, ducts really passed, terminal) and of the return path; the largest supply
 * path plus the return is the critical path. `scale` is drawing pixels per FOOT (see units.pixelsPerFoot).
 */
export function solveDirectedNetworkStaticPressure(
  ducts: DuctSegment[],
  diffusers: DiffuserPos[],
  diffuserCatalog: DiffuserCatalogItem[],
  _ductType: DuctTypeItem,
  scale: number = 10,
  safetyMarginPct: number = 0.15
): CriticalPathResult {
  const supplyDucts = ducts.filter((d) => d.type === 'trunk' || d.type === 'branch');
  const returnDucts = ducts.filter((d) => d.type === 'return');
  const terminals = diffusers.filter((d) => d.type !== 'return' && d.type !== 'exhaust');
  if (supplyDucts.length === 0 || terminals.length === 0) {
    return {
      pathId: 'empty-path',
      terminalId: '',
      supplySegments: [],
      returnSegments: [],
      totalSupplyDeltaPInWg: 0,
      totalReturnDeltaPInWg: 0,
      diffuserDeltaPInWg: 0,
      accessoriesDeltaPInWg: 0,
      totalLossInWg: 0,
      marginInWg: 0,
      espRequiredInWg: 0
    };
  }
  const tolerance = Math.max(1.5, scale * 0.5);
  const filter = calculateFittingLoss('filter-merv8', 800);

  const pathResults = terminals.map((dif, idx) => {
    const supplySegments: PressureLossSegment[] = [{
      id: `seg-filter-${idx}`,
      type: 'accessory',
      name: 'MERV 8 Pleated Air Filter',
      cfm: dif.cfm,
      velocityFpm: 800,
      velocityPressureInWg: filter.velocityPressureInWg,
      deltaPInWg: filter.deltaPInWg,
      cumulativePInWg: r3(filter.deltaPInWg)
    }];
    let cumulativeP = filter.deltaPInWg;
    cumulativeP += addPathSegments(traceDuctPath(supplyDucts, dif.x, dif.y, tolerance), scale, cumulativeP, 'seg-duct', supplySegments);
    const diffuserDeltaP = terminalLoss(dif, diffuserCatalog);
    cumulativeP += diffuserDeltaP;
    supplySegments.push({
      id: `seg-terminal-${dif.id}`,
      type: 'diffuser',
      name: `Supply Diffuser Terminal (${dif.size || '9"x9"'})`,
      cfm: dif.cfm,
      velocityFpm: 650,
      velocityPressureInWg: calculateVelocityPressure(650),
      deltaPInWg: r3(diffuserDeltaP),
      cumulativePInWg: r3(cumulativeP)
    });
    return { terminalId: dif.id, supplySegments, totalSupplyLoss: r3(cumulativeP), diffuserLoss: r3(diffuserDeltaP), terminalCfm: dif.cfm };
  });
  const pathLosses = Object.fromEntries(pathResults.map((p) => [p.terminalId, p.totalSupplyLoss]));

  // Find the critical supply path (highest pressure loss)
  pathResults.sort((a, b) => b.totalSupplyLoss - a.totalSupplyLoss);
  const criticalSupply = pathResults[0];

  // 4. Return Air Path Calculation
  const returnSegments: PressureLossSegment[] = [];
  let returnCumulativeP = 0;

  // Return grille loss (~0.025 in. wg)
  const returnGrilleLoss = 0.025;
  returnCumulativeP += returnGrilleLoss;
  returnSegments.push({
    id: 'seg-ret-grille',
    type: 'grille',
    name: 'Return Air Eggcrate Grille (500 FPM)',
    cfm: criticalSupply.terminalCfm,
    velocityFpm: 500,
    velocityPressureInWg: calculateVelocityPressure(500),
    deltaPInWg: returnGrilleLoss,
    cumulativePInWg: returnCumulativeP
  });

  if (returnDucts.length > 0) {
    // return ducts are drawn from the unit outwards; the longest-loss run counts
    let worst: PressureLossSegment[] = [];
    let worstLoss = -1;
    for (const rd of returnDucts) {
      const n = rd.points.length;
      const segs: PressureLossSegment[] = [];
      const loss = addPathSegments(traceDuctPath(returnDucts, rd.points[n - 2], rd.points[n - 1], tolerance), scale, returnCumulativeP, 'seg-ret-duct', segs);
      if (loss > worstLoss) {
        worstLoss = loss;
        worst = segs;
      }
    }
    returnCumulativeP += Math.max(0, worstLoss);
    returnSegments.push(...worst);
  } else {
    // Plenum return allowance (~0.03 in. wg for plenum wall openings / transfers)
    const plenumLoss = 0.030;
    returnCumulativeP += plenumLoss;
    returnSegments.push({
      id: 'seg-ret-plenum',
      type: 'straight-duct',
      name: 'Ceiling Plenum Return Resistance',
      cfm: criticalSupply.terminalCfm,
      velocityFpm: 200,
      velocityPressureInWg: calculateVelocityPressure(200),
      lengthFt: 15,
      deltaPInWg: plenumLoss,
      cumulativePInWg: returnCumulativeP
    });
  }

  const totalRawLoss = criticalSupply.totalSupplyLoss + returnCumulativeP;
  const marginInWg = Math.round(totalRawLoss * safetyMarginPct * 1000) / 1000;
  const espRequiredInWg = Math.round((totalRawLoss + marginInWg) * 1000) / 1000;

  return {
    pathId: `critical-path-${criticalSupply.terminalId}`,
    terminalId: criticalSupply.terminalId,
    supplySegments: criticalSupply.supplySegments,
    returnSegments,
    totalSupplyDeltaPInWg: criticalSupply.totalSupplyLoss,
    totalReturnDeltaPInWg: Math.round(returnCumulativeP * 1000) / 1000,
    diffuserDeltaPInWg: criticalSupply.diffuserLoss,
    accessoriesDeltaPInWg: filter.deltaPInWg,
    totalLossInWg: Math.round(totalRawLoss * 1000) / 1000,
    marginInWg,
    espRequiredInWg,
    pathLossesInWg: pathLosses
  };
}

/**
 * Evaluates the equipment fan operating point against required ESP and design CFM
 */
export function evaluateFanOperatingPoint(
  equipment: EquipmentCatalogItem,
  designCfm: number,
  espRequiredInWg: number
): FanOperatingPointResult {
  const warnings: string[] = [];

  // Non-ducted systems (High Wall, standard Cassette) have zero external duct resistance requirement
  if (!equipment.capabilities.supportsDuctNetwork || !equipment.capabilities.hasExternalStaticPressure) {
    return {
      isValid: true,
      operatingCfm: designCfm,
      operatingEspInWg: 0,
      fanMarginInWg: 0,
      percentageOverDesignCfm: 0,
      powerKwEstimate: equipment.electricalKw * 0.15,
      warningMessages: []
    };
  }

  const maxRatedEsp = equipment.maxRatedEspInWg || 0.40;

  // 1. Direct check: Is required ESP within maximum rated ESP?
  if (espRequiredInWg > maxRatedEsp) {
    warnings.push(
      `Required ESP (${espRequiredInWg.toFixed(2)} in.wg) exceeds unit maximum rated static pressure (${maxRatedEsp.toFixed(2)} in.wg).`
    );
  }

  // 2. Tabular fan curve evaluation
  let fanMaxEspAtDesignCfm = maxRatedEsp;
  let powerKw = equipment.electricalKw * 0.20;

  if (equipment.fanPerformance.table && equipment.fanPerformance.table.length > 0) {
    const table = equipment.fanPerformance.table;
    const sorted = [...table].sort((a, b) => a.cfm - b.cfm);

    if (designCfm <= sorted[0].cfm) {
      fanMaxEspAtDesignCfm = sorted[0].espInWg;
      powerKw = sorted[0].powerKw || powerKw;
    } else if (designCfm >= sorted[sorted.length - 1].cfm) {
      fanMaxEspAtDesignCfm = sorted[sorted.length - 1].espInWg;
      powerKw = sorted[sorted.length - 1].powerKw || powerKw;
      if (designCfm > equipment.maxCfm) {
        warnings.push(`Design CFM (${designCfm}) exceeds fan maximum CFM limit (${equipment.maxCfm}).`);
      }
    } else {
      // Linear interpolation between tabular points
      for (let i = 0; i < sorted.length - 1; i++) {
        if (designCfm >= sorted[i].cfm && designCfm <= sorted[i + 1].cfm) {
          const t = (designCfm - sorted[i].cfm) / (sorted[i + 1].cfm - sorted[i].cfm);
          fanMaxEspAtDesignCfm = sorted[i].espInWg + t * (sorted[i + 1].espInWg - sorted[i].espInWg);
          if (sorted[i].powerKw && sorted[i + 1].powerKw) {
            powerKw = sorted[i].powerKw! + t * (sorted[i + 1].powerKw! - sorted[i].powerKw!);
          }
          break;
        }
      }
    }
  }

  const fanMargin = fanMaxEspAtDesignCfm - espRequiredInWg;
  const isValid = fanMargin >= -0.02; // Small tolerance for boundary conditions

  if (fanMargin < 0 && !warnings.some(w => w.includes('exceeds'))) {
    warnings.push(
      `Fan static pressure at ${designCfm} CFM (${fanMaxEspAtDesignCfm.toFixed(2)} in.wg) is insufficient for calculated ESP (${espRequiredInWg.toFixed(2)} in.wg).`
    );
  }

  return {
    isValid,
    operatingCfm: designCfm,
    operatingEspInWg: Math.round(espRequiredInWg * 1000) / 1000,
    fanMarginInWg: Math.round(fanMargin * 1000) / 1000,
    percentageOverDesignCfm: 0,
    powerKwEstimate: Math.round(powerKw * 100) / 100,
    warningMessages: warnings
  };
}

/**
 * Balancing dampers: each one takes up the difference between its own path loss and the critical path
 */
export function calculateBranchBalancingSchedule(
  criticalPath: CriticalPathResult,
  diffusers: DiffuserPos[]
): BranchBalancingItem[] {
  const losses = criticalPath.pathLossesInWg;
  const terminals = diffusers.filter((d) => losses?.[d.id] !== undefined);
  if (!losses || terminals.length <= 1) return [];
  const maxLoss = Math.max(...terminals.map((d) => losses[d.id]));
  return terminals.map((dif) => {
    const pathLoss = losses[dif.id];
    const deficit = maxLoss - pathLoss;
    return {
      branchId: `branch-damper-${dif.id}`,
      terminalId: dif.id,
      branchFlowCfm: dif.cfm,
      branchResistanceInWg: r3(pathLoss),
      pressureDeficitInWg: r3(deficit),
      recommendedDamperSetting: deficit > 0.01 ? `Throttle +${deficit.toFixed(2)} in.wg` : 'Full Open (Critical)'
    };
  });
}
