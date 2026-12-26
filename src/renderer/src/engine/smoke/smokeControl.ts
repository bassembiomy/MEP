/**
 * Garage ventilation with smoke clearance, and stair pressurization. SI units.
 * Stair method: NIST Handbook 141, Design of Smoke Management Systems, equations 2.5a, 2.8 and section 4.5.
 */
import type { ProjectMetadata } from '../../store/projectStore';
import { mmPerPixel } from '../hvacDrawing/components';

/** Orifice flow Q = KF·A·√ΔP, m³/s, m², Pa (Handbook 141 eq. 2.5a, C = 0.65). */
const KF = 0.839;
/** Stack effect b = KS·(1/To - 1/Ti), Pa/m. */
const KS = 3460;
const PA_PER_INWG = 249.089;
const LS_M2_PER_CFM_FT2 = 5.08;

export type GarageBasis = 'imc' | 'nfpa88a' | 'custom';
export interface GarageZone {
  id: string;
  name: string;
  areaM2: number;
  heightM: number;
  basis: GarageBasis;
  /** Daily ventilation, air changes per hour, for the custom basis. */
  dailyAch: number;
  /** Smoke clearance, air changes per hour. */
  smokeAch: number;
  /** CO and NO2 detection lets the fans run slow. */
  detectors: boolean;
  /** Free area of the openings to outside, m²; 0 = mechanical supply. */
  openingM2: number;
  exhaustFans: number;
  fanPa: number;
  /** First fan on the plan, canvas units, and its level; automatic when absent. */
  at?: { x: number; y: number };
  levelId?: string;
}
export type StairBasis = 'ibc' | 'nfpa92' | 'scdf' | 'custom';
export type Tightness = 'tight' | 'average' | 'loose';
export interface Stair {
  id: string;
  name: string;
  /** Fan and supply shaft on the plan, canvas units; automatic when absent. */
  at?: { x: number; y: number };
  storeys: number;
  storeyM: number;
  doorsPerStorey: number;
  doorW: number;
  doorH: number;
  /** Crack area round one closed door, m². */
  crackM2: number;
  /** Stair wall to the building, m² per storey. */
  wallM2: number;
  tightness: Tightness;
  /** Outside wall of the building per stair, m² per storey. */
  facadeM2: number;
  basis: StairBasis;
  sprinklered: boolean;
  /** Limits of the custom basis, Pa. */
  minPa: number;
  maxPa: number;
  openDoors: number;
  openVelocity: number;
  closerN: number;
  /** Knob to the edge of the door, m. */
  knobM: number;
  winterC: number;
  indoorC: number;
  injections: number;
  fanPa: number;
}
export interface SmokeProject { garages: GarageZone[]; stairs: Stair[] }
export interface SmokeCheck { status: 'PASS' | 'WARN' | 'FAIL'; title: string; detail: string; ref: string }

export const GARAGE_BASES: Record<GarageBasis, { label: string; ref: string }> = {
  imc: { label: 'IMC, 0.75 cfm/ft²', ref: 'IMC 404 and Table 403.3.1.1' },
  nfpa88a: { label: 'NFPA 88A, 1 cfm/ft²', ref: 'NFPA 88A 6.3.1' },
  custom: { label: 'Air changes you enter', ref: 'Entered by the designer' }
};
export const STAIR_BASES: Record<StairBasis, { label: string; ref: string }> = {
  ibc: { label: 'IBC, 25 to 87 Pa', ref: 'IBC 909.20.5' },
  nfpa92: { label: 'NFPA 92', ref: 'NFPA 92 Table 4.4.2.1.1' },
  scdf: { label: 'Singapore SCDF, 50 Pa', ref: 'SCDF Fire Code 7.2.2' },
  custom: { label: 'Limits you enter', ref: 'Entered by the designer' }
};
/** Leakage area over wall area, Handbook 141 Table C.1. */
export const STAIR_WALL: Record<Tightness, number> = { tight: 0.14e-4, average: 0.11e-3, loose: 0.35e-3 };
export const FACADE_WALL: Record<Tightness, number> = { tight: 0.7e-4, average: 0.21e-3, loose: 0.42e-3 };

export const newGarage = (id: string, n: number): GarageZone => ({ id, name: `Garage ${n}`, areaM2: 1000, heightM: 3, basis: 'imc', dailyAch: 6, smokeAch: 10, detectors: true, openingM2: 0, exhaustFans: 2, fanPa: 400 });
export const newStair = (id: string, n: number, storeys: number, storeyM: number, indoorC: number): Stair => ({
  id, name: `Stair ${n}`, storeys, storeyM, doorsPerStorey: 1, doorW: 1, doorH: 2.1, crackM2: 0.024, wallM2: 50, tightness: 'average', facadeM2: 300, basis: 'ibc', sprinklered: true,
  minPa: 25, maxPa: 87, openDoors: 3, openVelocity: 1, closerN: 45, knobM: 0.07, winterC: 8, indoorC, injections: Math.max(1, Math.ceil(storeys / 3)), fanPa: 350
});

export const MOTORS = [0.37, 0.55, 0.75, 1.1, 1.5, 2.2, 3, 4, 5.5, 7.5, 11, 15, 18.5, 22, 30, 37, 45, 55, 75, 90, 110, 132, 160, 200];
const FAN_EFFICIENCY = 0.6;
/** Motor for a fan of `m3s` at `pa`, with 15 % reserve, next standard size, kW. */
export const motorKw = (m3s: number, pa: number): number => {
  const need = ((m3s * pa) / FAN_EFFICIENCY / 1000) * 1.15;
  return MOTORS.find((k) => k >= need) ?? Math.ceil(need);
};
const r = (n: number, d = 1): string => n.toFixed(d);

export interface GarageResult {
  volumeM3: number;
  dailyM3s: number;
  smokeM3s: number;
  /** Larger of the two: the fan size. */
  designM3s: number;
  standbyM3s: number;
  fanM3s: number;
  fanKw: number;
  supplyM3s: number;
  supplyFanKw: number;
  smokeZones: number;
  checks: SmokeCheck[];
}
/** Mechanical supply stays below the exhaust, so that fumes do not go into the building. */
export const SUPPLY_SHARE = 0.9;

export function designGarage(g: GarageZone): GarageResult {
  const volumeM3 = g.areaM2 * g.heightM;
  const perAch = volumeM3 / 3600;
  const dailyM3s = g.basis === 'custom' ? g.dailyAch * perAch : (g.areaM2 * LS_M2_PER_CFM_FT2 * (g.basis === 'imc' ? 0.75 : 1)) / 1000;
  const smokeM3s = g.smokeAch * perAch;
  const designM3s = Math.max(dailyM3s, smokeM3s);
  const fans = Math.max(1, Math.round(g.exhaustFans));
  const fanM3s = designM3s / fans;
  const natural = g.openingM2 >= 0.025 * g.areaM2;
  const supplyM3s = natural ? 0 : designM3s * SUPPLY_SHARE;
  const checks: SmokeCheck[] = [
    { status: 'PASS', title: 'Daily ventilation', detail: `${r(dailyM3s, 2)} m³/s, ${r(dailyM3s / perAch)} air changes per hour`, ref: GARAGE_BASES[g.basis].ref },
    g.smokeAch >= 9
      ? { status: 'PASS', title: 'Smoke clearance', detail: `${r(g.smokeAch)} air changes per hour, 9 or more`, ref: 'SCDF Fire Code 7.4.3b' }
      : { status: 'WARN', title: 'Smoke clearance', detail: `${r(g.smokeAch)} air changes per hour is below 9. Confirm the rate with the civil defence.`, ref: 'SCDF Fire Code 7.4.3b' },
    fans >= 2
      ? { status: 'PASS', title: 'One fan out of service', detail: `${fans} exhaust fans: ${Math.round((100 * (fans - 1)) / fans)} % of the air stays`, ref: 'SCDF Fire Code 7.4.3' }
      : { status: 'FAIL', title: 'One fan out of service', detail: 'One exhaust fan: its failure stops all smoke exhaust. Use two or more.', ref: 'SCDF Fire Code 7.4.3' },
    natural
      ? { status: 'PASS', title: 'Make-up air', detail: `Openings ${r(g.openingM2)} m², at least 2.5 % of the floor`, ref: 'SCDF Fire Code 7.4.3e' }
      : { status: 'PASS', title: 'Make-up air', detail: `${g.openingM2 > 0 ? `Openings are below 2.5 % of the floor (${r(0.025 * g.areaM2)} m²). ` : ''}Mechanical supply ${r(supplyM3s, 2)} m³/s, ${SUPPLY_SHARE * 100} % of the exhaust`, ref: 'Design value' },
    ...(g.detectors ? [{ status: 'PASS' as const, title: 'CO and NO2 control', detail: `Never below ${r((g.areaM2 * LS_M2_PER_CFM_FT2 * 0.05) / 1000, 2)} m³/s (0.05 cfm/ft²)`, ref: 'IMC 404.2' }] : []),
    ...(g.areaM2 > 2000 ? [{ status: 'WARN' as const, title: 'Smoke zones', detail: `${Math.ceil(g.areaM2 / 2000)} zones of 2000 m² or less when jet fans are used`, ref: 'SCDF Fire Code 7.4' }] : []),
    ...(g.heightM < 3 ? [{ status: 'WARN' as const, title: 'Headroom for jet fans', detail: `${r(g.heightM, 2)} m: a jet fan system needs 3 m, so plan a ducted system`, ref: 'SCDF Fire Code 7.4' }] : [])
  ];
  return {
    volumeM3, dailyM3s, smokeM3s, designM3s, standbyM3s: g.detectors ? (g.areaM2 * LS_M2_PER_CFM_FT2 * 0.05) / 1000 : dailyM3s, fanM3s, fanKw: motorKw(fanM3s, g.fanPa),
    supplyM3s, supplyFanKw: supplyM3s ? motorKw(supplyM3s / fans, g.fanPa) : 0, smokeZones: Math.ceil(g.areaM2 / 2000), checks
  };
}

/** Pa: least and most pressure across the closed stair doors. */
export function stairLimits(s: Stair): { min: number; max: number; forceN: number } {
  const max = (n: number): number => Math.min(n, maxDoorPa(s, s.basis === 'scdf' ? 110 : 133));
  const forceN = s.basis === 'scdf' ? 110 : 133;
  if (s.basis === 'ibc') return { min: 0.1 * PA_PER_INWG, max: max(0.35 * PA_PER_INWG), forceN };
  if (s.basis === 'nfpa92') return { min: (s.sprinklered ? 0.05 : 0.1) * PA_PER_INWG, max: max(Infinity), forceN };
  if (s.basis === 'scdf') return { min: 50, max: max(Infinity), forceN };
  return { min: s.minPa, max: max(s.maxPa), forceN };
}
/** Total force to open a door at the knob, N (eq. 2.8). */
export const doorForce = (w: number, h: number, knob: number, pa: number, closerN: number): number => closerN + (w * w * h * pa) / (2 * (w - knob));
const maxDoorPa = (s: Stair, forceN: number): number => Math.max(0, ((forceN - s.closerN) * 2 * (s.doorW - s.knobM)) / (s.doorW * s.doorW * s.doorH));

/** Pressure at the far end of the stair and leakage through the closed doors and walls. Areas per storey. */
export function stairLeakage(o: { storeys: number; heightM: number; stairM2: number; facadeM2: number; outdoorC: number; indoorC: number; startPa: number }): { endPa: number; m3s: number } {
  // in summer the stack effect goes down the stair: the lowest pressure is then at the other end, with the same spread
  const b = Math.abs(KS * (1 / (o.outdoorC + 273.15) - 1 / (o.indoorC + 273.15)));
  const endPa = o.startPa + (b * o.heightM) / (1 + (o.stairM2 / o.facadeM2) ** 2);
  const d = endPa - o.startPa;
  // mean of √ΔP over the height
  const mean = d < 1e-6 ? Math.sqrt(o.startPa) : ((2 / 3) * (endPa ** 1.5 - o.startPa ** 1.5)) / d;
  return { endPa, m3s: KF * o.storeys * o.stairM2 * mean };
}

export interface StairResult {
  heightM: number;
  minPa: number;
  maxPa: number;
  limitPa: number;
  leakM3s: number;
  openM3s: number;
  /** Fan duty with 10 % for leakage of the supply duct. */
  fanM3s: number;
  fanKw: number;
  reliefM2: number;
  forceN: number;
  injectionM3s: number;
  season: 'winter' | 'summer';
  checks: SmokeCheck[];
}
export const STAIR_DUCT_LEAK = 1.1;

export function designStair(s: Stair, summerC: number): StairResult {
  const heightM = s.storeys * s.storeyM;
  const lim = stairLimits(s);
  const stairM2 = s.wallM2 * STAIR_WALL[s.tightness] + s.doorsPerStorey * s.crackM2;
  const facadeM2 = Math.max(1e-6, s.facadeM2 * FACADE_WALL[s.tightness]);
  const run = (outdoorC: number): { endPa: number; m3s: number } => stairLeakage({ storeys: s.storeys, heightM, stairM2, facadeM2, outdoorC, indoorC: s.indoorC, startPa: lim.min });
  const winter = run(s.winterC);
  const summer = run(summerC);
  const season = winter.endPa >= summer.endPa ? 'winter' : 'summer';
  const worst = season === 'winter' ? winter : summer;
  const doorM2 = s.doorW * s.doorH;
  const openM3s = s.openDoors * doorM2 * s.openVelocity;
  const fanM3s = (worst.m3s + openM3s) * STAIR_DUCT_LEAK;
  const reliefM2 = openM3s / (KF * Math.sqrt(Math.max(1, lim.max)));
  const forceN = doorForce(s.doorW, s.doorH, s.knobM, worst.endPa, s.closerN);
  const apart = s.storeys / Math.max(1, s.injections);
  const scdfForce = s.basis === 'scdf' ? 'SCDF Fire Code 7.2.2c' : 'NFPA 101, 7.2.1.4.5';
  const checks: SmokeCheck[] = [
    worst.endPa <= lim.max + 0.01
      ? { status: 'PASS', title: 'Pressure over the height', detail: `${r(lim.min)} to ${r(worst.endPa)} Pa with all doors closed, limit ${r(lim.max)} Pa`, ref: STAIR_BASES[s.basis].ref }
      : { status: 'FAIL', title: 'Pressure over the height', detail: `Stack effect raises ${r(lim.min)} Pa to ${r(worst.endPa)} Pa, above ${r(lim.max)} Pa. Divide the stair into zones, or use a lighter door closer.`, ref: STAIR_BASES[s.basis].ref },
    { status: forceN <= lim.forceN + 0.01 ? 'PASS' : 'FAIL', title: 'Force to open a door', detail: `${Math.round(forceN)} N, limit ${lim.forceN} N`, ref: scdfForce },
    s.basis === 'scdf' && (s.openDoors < 3 || s.openVelocity < 1)
      ? { status: 'FAIL', title: 'Air through open doors', detail: `${s.openDoors} doors at ${r(s.openVelocity, 2)} m/s. Two storey doors and the discharge door need 1.0 m/s.`, ref: 'SCDF Fire Code 7.2.3' }
      : s.openDoors === 0
        ? { status: 'WARN', title: 'Air through open doors', detail: 'No open door in the design. The stair loses its pressure when a door is opened.', ref: 'Design value' }
        : { status: 'PASS', title: 'Air through open doors', detail: `${s.openDoors} doors at ${r(s.openVelocity, 2)} m/s need ${r(openM3s, 2)} m³/s`, ref: s.basis === 'scdf' ? 'SCDF Fire Code 7.2.3' : 'Design value, the 1.0 m/s of SCDF 7.2.3' },
    s.injections === 1 && s.storeys > 8
      ? { status: 'WARN', title: 'Air injection', detail: `One injection point for ${s.storeys} storeys. Above 8 storeys use several points.`, ref: 'NIST Handbook 141, 4.1' }
      : apart > 3
        ? { status: 'WARN', title: 'Air injection', detail: `A point every ${r(apart)} storeys. Above 3 storeys check the flow in the shaft.`, ref: 'NIST Handbook 141, 4.1' }
        : { status: 'PASS', title: 'Air injection', detail: `${s.injections} points, every ${r(apart)} storeys`, ref: 'NIST Handbook 141, 4.1' }
  ];
  return { heightM, minPa: lim.min, maxPa: worst.endPa, limitPa: lim.max, leakM3s: worst.m3s, openM3s, fanM3s, fanKw: motorKw(fanM3s, s.fanPa), reliefM2, forceN, injectionM3s: fanM3s / Math.max(1, s.injections), season, checks };
}

/** Places of the fans, canvas units: as set by the user, else garage fans inside the first corner and stair fans outside the last. */
export function fanPlaces(p: ProjectMetadata, levels: readonly { zones: readonly { points: number[] }[] }[]): { garages: { x: number; y: number }[]; stairs: { x: number; y: number }[] } {
  const k = mmPerPixel(p) / 1000;
  const pts = levels.flatMap((l) => l.zones.flatMap((z) => z.points));
  const xs = pts.filter((_, i) => i % 2 === 0);
  const ys = pts.filter((_, i) => i % 2 === 1);
  const [x0, x1, y0] = xs.length ? [Math.min(...xs), Math.max(...xs), Math.min(...ys)] : [0, 0, 0];
  return {
    garages: (p.smoke?.garages ?? []).map((g, i) => g.at ?? { x: x0 + (1.2 + i * 6) / k, y: y0 + 1 / k }),
    stairs: (p.smoke?.stairs ?? []).map((q, i) => q.at ?? { x: x1 + (1.8 + i * 2.5) / k, y: y0 + 1.2 / k })
  };
}
