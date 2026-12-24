/**
 * Unit boundary of the HVAC engines. Every engine below the load calculation works in IP units (ft, CFM, Btu/h,
 * in. w.g.); a metric project is converted here and nowhere else.
 */
import type { ProjectMetadata, Zone } from '../store/projectStore';

export type UnitSystem = ProjectMetadata['units'];

export const FT_PER_M = 3.28084;
export const FT2_PER_M2 = FT_PER_M * FT_PER_M;
export const CFM_PER_LPS = 2.11888;
export const BTUH_PER_W = 3.412142;
/** W/m²·K in one Btu/h·ft²·°F. */
export const U_SI_PER_IP = 5.678263;
/** Default drawing scale: 10 px per foot in both unit systems. */
export const DEFAULT_PX_PER_FT = 10;

/** Drawing pixels per foot (project.scale is px/ft or px/m). */
export function pixelsPerFoot(project: Pick<ProjectMetadata, 'scale' | 'units'>): number {
  const s = project.scale > 0 ? project.scale : DEFAULT_PX_PER_FT * (project.units === 'metric' ? FT_PER_M : 1);
  return project.units === 'metric' ? s / FT_PER_M : s;
}

export const fToC = (f: number): number => (f - 32) / 1.8;
export const cToF = (c: number): number => c * 1.8 + 32;

/** Airflow stored in CFM, as shown to the user. */
export const flowForDisplay = (cfm: number, units: UnitSystem): number => Math.round(units === 'metric' ? cfm / CFM_PER_LPS : cfm);
export const flowUnit = (units: UnitSystem): string => (units === 'metric' ? 'L/s' : 'CFM');

const round = (v: number, d: number): number => Math.round(v * 10 ** d) / 10 ** d;

/** Convert the values a user typed for a zone when the project changes unit system. Drawing points stay the same. */
export function convertZoneToUnits(zone: Zone, to: UnitSystem): Zone {
  const len = to === 'metric' ? 1 / FT_PER_M : FT_PER_M;
  const flow = to === 'metric' ? 1 / CFM_PER_LPS : CFM_PER_LPS;
  const heat = to === 'metric' ? 1 / BTUH_PER_W : BTUH_PER_W;
  return {
    ...zone,
    ceilingHeight: round(zone.ceilingHeight * len, 2),
    ...(zone.manualCfmOverride !== undefined ? { manualCfmOverride: Math.round(zone.manualCfmOverride * flow) } : {}),
    ...(zone.manualCoolingOverride !== undefined ? { manualCoolingOverride: Math.round(zone.manualCoolingOverride * heat) } : {})
  };
}

function convertBuilding(b: NonNullable<ProjectMetadata['building']>, to: UnitSystem): ProjectMetadata['building'] {
  const u = to === 'metric' ? U_SI_PER_IP : 1 / U_SI_PER_IP;
  const conv = (v: number | undefined, f: number, digits: number): number | undefined => (v === undefined ? undefined : round(v * f, digits));
  return { ...b, uWall: conv(b.uWall, u, 4), uRoof: conv(b.uRoof, u, 4), uGlass: conv(b.uGlass, u, 4), dailyRange: conv(b.dailyRange, to === 'metric' ? 1 / 1.8 : 1.8, 1) };
}

/** Project fields after a unit change. The drawing scale is converted, so the geometry keeps its real size. */
export function convertProjectToUnits(project: ProjectMetadata, to: UnitSystem): Partial<ProjectMetadata> {
  if (project.units === to) return {};
  const t = to === 'metric' ? fToC : cToF;
  return {
    units: to,
    outdoorDb: round(t(project.outdoorDb), 1),
    indoorDb: round(t(project.indoorDb), 1),
    ...(project.outdoorWb !== undefined ? { outdoorWb: round(t(project.outdoorWb), 1) } : {}),
    ...(project.building ? { building: convertBuilding(project.building, to) } : {}),
    scale: round(to === 'metric' ? project.scale * FT_PER_M : project.scale / FT_PER_M, 4)
  };
}
