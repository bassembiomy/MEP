import { routeOrthogonalSupply } from './ducts/orthogonalRoute';
import { sizeDuctAcoustically, verifyDuctSectionAcoustics } from './acousticDuctEngine';
import { DiffuserPos } from './diffuserPlacer';
import { getPolygonCentroid, calculateOptimalIndoorUnitPos } from './geometry';
import { DuctSegment } from '../store/projectStore';
import { DuctLocationCategory, AcousticSensitivity, DuctSectionCategory } from './types';

export interface RouteDuctAcousticOptions {
  targetNc?: number;
  locationCategory?: DuctLocationCategory;
  acousticSensitivity?: AcousticSensitivity;
  enhancedPerformance?: boolean;
  zoneName?: string;
  ductShape?: 'rectangular' | 'round';
}

/** Return duct with one bend; its first leg is at right angles to the supply main. */
function squareReturn(unit: { x: number; y: number }, grille: { x: number; y: number }, supply: readonly DuctSegment[]): number[] {
  const [ux, uy, gx, gy] = [Math.round(unit.x), Math.round(unit.y), Math.round(grille.x), Math.round(grille.y)];
  if (Math.abs(gx - ux) < 4 || Math.abs(gy - uy) < 4) return [ux, uy, gx, gy];
  const alongX = !supply.length || supply[0].points[1] === supply[0].points[3];
  return alongX ? [ux, uy, ux, gy, gx, gy] : [ux, uy, gx, uy, gx, gy];
}

export function routeDucts(
  points: number[],
  diffusers: DiffuserPos[],
  units: 'imperial' | 'metric',
  zoneId: string,
  customUnitPos?: { x: number; y: number },
  systemType: string = 'concealed',
  outdoorUnitPos?: { x: number; y: number },
  acousticOptions: RouteDuctAcousticOptions = {}
): { ducts: DuctSegment[]; unitPos: { x: number; y: number } } {
  // Non-ducted systems (High Wall, standard Cassette) do not use supply duct networks
  if (systemType === 'high-wall' || systemType === 'cassette') {
    return { ducts: [], unitPos: customUnitPos || { x: 0, y: 0 } };
  }

  const supplyDiffusers = diffusers.filter((d) => d.type === 'supply' || !d.type);
  const returnDiffusers = diffusers.filter((d) => d.type === 'return');

  if (points.length < 6 || (supplyDiffusers.length === 0 && returnDiffusers.length === 0)) {
    return { ducts: [], unitPos: { x: 0, y: 0 } };
  }

  const {
    targetNc = 32,
    locationCategory = 'above-suspended-ceiling',
    enhancedPerformance = false,
    zoneName = 'Zone',
    ductShape = 'rectangular'
  } = acousticOptions;

  // 1. Determine Indoor Unit Position (FCU / AHU / RTU Entry)
  let unitPos = customUnitPos;
  if (!unitPos || (unitPos.x === 0 && unitPos.y === 0)) {
    unitPos = calculateOptimalIndoorUnitPos(points, outdoorUnitPos);
  }

  const centroid = getPolygonCentroid(points);
  const ducts: DuctSegment[] = [];
  const fixedHeight = units === 'imperial' ? 10 : 8;

  // 2. Square supply route: the main duct follows a sheet axis, branches leave it at 90 degrees.
  // Size labels are always in inches; the drawings write them in the units of the project.
  routeOrthogonalSupply(unitPos, supplyDiffusers).forEach((section, i) => {
    const isTrunk = section.type === 'trunk';
    const sectionCategory: DuctSectionCategory = isTrunk ? 'trunk' : 'runout';
    const size = sizeDuctAcoustically(section.cfm, { locationCategory, targetNc, sectionCategory, shape: ductShape, fixedHeightIn: fixedHeight, enhancedPerformance });
    const diameterIn = ductShape === 'round' ? size.diameterIn : undefined;
    const areaSqFt = ductShape === 'round' ? (Math.PI * Math.pow(size.diameterIn / 2, 2)) / 144 : (size.widthIn * size.heightIn) / 144;
    const base = {
      id: `duct-${section.type}-${zoneId}-${i}`,
      type: section.type,
      widthIn: size.widthIn,
      heightIn: size.heightIn,
      diameterIn,
      shape: ductShape,
      cfm: section.cfm,
      velocityFpm: Math.round(section.cfm / Math.max(0.1, areaSqFt)),
      sectionCategory
    };
    ducts.push({
      ...base,
      points: section.points,
      areaSqFt: Math.round(areaSqFt * 1000) / 1000,
      sizeLabel: ductShape === 'round' ? `Ø${size.diameterIn}"` : `${size.widthIn}"x${size.heightIn}"`,
      acousticVerification: verifyDuctSectionAcoustics(base, { zoneName, targetNc, locationCategory, enhancedPerformance })
    });
  });

  // 6. For Ducted Systems (Concealed, Packaged, AHU, VRF), add dedicated Return Air ductwork
  const isDuctedSystem = systemType === 'concealed' || systemType === 'packaged' || systemType === 'ahu' || systemType === 'vrf';
  if (isDuctedSystem) {
    if (returnDiffusers.length > 0) {
      returnDiffusers.forEach((rd, rIdx) => {
        const returnSizing = sizeDuctAcoustically(rd.cfm, {
          locationCategory,
          targetNc,
          sectionCategory: 'return',
          shape: ductShape,
          fixedHeightIn: fixedHeight,
          enhancedPerformance,
          frictionRateTarget: 0.08
        });

        const retLabel = ductShape === 'round'
          ? `Ø${returnSizing.diameterIn}" (R)`
          : `${returnSizing.widthIn}"x${returnSizing.heightIn}" (R)`;

        const ductId = `duct-return-${zoneId}-${rIdx}`;
        const retAreaSqFt = (returnSizing.widthIn * returnSizing.heightIn) / 144;
        const retVelocity = Math.round(rd.cfm / Math.max(0.1, retAreaSqFt));

        const retVerification = verifyDuctSectionAcoustics(
          {
            id: ductId,
            type: 'return',
            widthIn: returnSizing.widthIn,
            heightIn: returnSizing.heightIn,
            diameterIn: ductShape === 'round' ? returnSizing.diameterIn : undefined,
            shape: ductShape,
            cfm: rd.cfm,
            velocityFpm: retVelocity,
            sectionCategory: 'return'
          },
          {
            zoneName,
            targetNc,
            locationCategory,
            enhancedPerformance
          }
        );

        ducts.push({
          id: ductId,
          type: 'return',
          points: squareReturn(unitPos, rd, ducts),
          widthIn: returnSizing.widthIn,
          heightIn: returnSizing.heightIn,
          diameterIn: ductShape === 'round' ? returnSizing.diameterIn : undefined,
          shape: ductShape,
          areaSqFt: Math.round(retAreaSqFt * 1000) / 1000,
          cfm: rd.cfm,
          velocityFpm: retVelocity,
          sizeLabel: retLabel,
          sectionCategory: 'return',
          acousticVerification: retVerification
        });
      });
    } else {
      const totalFlow = supplyDiffusers.reduce((sum, d) => sum + d.cfm, 0);
      const returnFlow = Math.round(totalFlow * 0.9);

      const returnSizing = sizeDuctAcoustically(returnFlow, {
        locationCategory,
        targetNc,
        sectionCategory: 'return',
        shape: ductShape,
        fixedHeightIn: fixedHeight,
        enhancedPerformance,
        frictionRateTarget: 0.08
      });

      const retLabel = ductShape === 'round'
        ? `Ø${returnSizing.diameterIn}" (R)`
        : `${returnSizing.widthIn}"x${returnSizing.heightIn}" (R)`;

      // The return intake is at the unit, at right angles to the supply duct, on the side of the room centre
      const supplyAlongX = !ducts.length || ducts[0].points[1] === ducts[0].points[3];
      const toward = (k: 'x' | 'y'): number => unitPos[k] + (Math.sign(centroid[k] - unitPos[k]) || 1) * Math.max(30, Math.abs(centroid[k] - unitPos[k]) * 0.35);
      const [retEndX, retEndY] = supplyAlongX ? [unitPos.x, Math.round(toward('y'))] : [Math.round(toward('x')), unitPos.y];

      const ductId = `duct-return-${zoneId}`;
      const retAreaSqFt = (returnSizing.widthIn * returnSizing.heightIn) / 144;
      const retVelocity = Math.round(returnFlow / Math.max(0.1, retAreaSqFt));

      const retVerification = verifyDuctSectionAcoustics(
        {
          id: ductId,
          type: 'return',
          widthIn: returnSizing.widthIn,
          heightIn: returnSizing.heightIn,
          diameterIn: ductShape === 'round' ? returnSizing.diameterIn : undefined,
          shape: ductShape,
          cfm: returnFlow,
          velocityFpm: retVelocity,
          sectionCategory: 'return'
        },
        {
          zoneName,
          targetNc,
          locationCategory,
          enhancedPerformance
        }
      );

      ducts.push({
        id: ductId,
        type: 'return',
        points: [unitPos.x, unitPos.y, retEndX, retEndY],
        widthIn: returnSizing.widthIn,
        heightIn: returnSizing.heightIn,
        diameterIn: ductShape === 'round' ? returnSizing.diameterIn : undefined,
        shape: ductShape,
        areaSqFt: Math.round(retAreaSqFt * 1000) / 1000,
        cfm: returnFlow,
        velocityFpm: retVelocity,
        sizeLabel: retLabel,
        sectionCategory: 'return',
        acousticVerification: retVerification
      });
    }
  }

  return { ducts, unitPos };
}
